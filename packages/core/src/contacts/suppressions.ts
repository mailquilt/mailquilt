import {
  formatSuppressionCsvHeader,
  formatSuppressionCsvRows,
} from "@repo/domain";
import type {
  OrganizationId,
  ProviderConnectionId,
  SendFailed,
  SuppressionCsvRow,
  SuppressionId,
  SuppressionNotFound,
  SuppressionNotRemovable,
  SuppressionPage,
  SuppressionReason,
  SuppressionsAdded,
} from "@repo/domain";
import { Cause, Context, Effect, Option, Stream } from "effect";

import { scrubLogText } from "../observability/log-scrub.ts";
import {
  bucketCount,
  captureTelemetry,
} from "../observability/telemetry-port.ts";
import {
  CurrentOrganization,
  currentOrganizationId,
} from "../organizations/current-organization.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import { SesProvider } from "../providers/ses/ses-provider.ts";
import type { SesSettings } from "../providers/ses/ses-provider.ts";
import { enqueueProviderSuppressionSync } from "../providers/suppression-sync-service.ts";
import { Queue } from "../queue/queue.ts";
import { catchNonInterruptCause } from "../shared/catch-non-interrupt.ts";
import { SyncSesTenantSuppressions } from "./sync-ses-tenant-suppressions-job.ts";

const SUPPRESSION_EXPORT_BATCH_SIZE = 2000;

const SUPPRESSION_RECONCILE_BATCH_SIZE = 100;

const SES_SUPPRESSION_SYNC_CONCURRENCY = 5;

/** Which page of Suppressions to list (ADR 0008). */
export interface SuppressionFilter {
  readonly after?: SuppressionId;
  readonly before?: SuppressionId;
  readonly reason?: SuppressionReason;
  readonly search?: string;
}

/** Which Suppressions to include in a streaming CSV export. */
export interface SuppressionExportFilter {
  readonly reason?: SuppressionReason;
  readonly search?: string;
}

/** One cursor batch of Suppressions for streaming CSV export. */
export interface SuppressionExportBatch {
  readonly nextCursor: SuppressionId | null;
  readonly rows: readonly SuppressionCsvRow[];
}

/** Port: the Suppressions of the Organization a request acts in. */
export class Suppressions extends Context.Service<
  Suppressions,
  {
    /** One page of the Suppressions, newest first. */
    readonly page: (
      filter: SuppressionFilter
    ) => Effect.Effect<SuppressionPage, never, CurrentOrganization>;
    /** One cursor batch of matching Suppressions, newest first, for CSV export. */
    readonly exportBatch: (
      filter: SuppressionExportFilter,
      after: SuppressionId | undefined,
      limit: number
    ) => Effect.Effect<SuppressionExportBatch, never, CurrentOrganization>;
    /**
     * Suppresses each address by hand (`manual`), in one statement, counting
     * each once whatever its case. An address already Suppressed keeps its
     * Suppression and reason; `addedEmails` contains only newly inserted rows.
     */
    readonly add: (emails: readonly string[]) => Effect.Effect<
      {
        readonly addedEmails: readonly string[];
        readonly result: SuppressionsAdded;
      },
      never,
      CurrentOrganization
    >;
    /**
     * Looks up the active Suppression reason for `email` (including
     * GDPR-erased keyed-hash rows whose plaintext `email` is `null`).
     */
    readonly reasonByEmail?: (
      email: string
    ) => Effect.Effect<SuppressionReason | null, never, CurrentOrganization>;
    /** Removes a Suppression added by hand. One from a bounce or complaint stays. */
    readonly remove: (
      id: SuppressionId
    ) => Effect.Effect<
      void,
      SuppressionNotFound | SuppressionNotRemovable,
      CurrentOrganization
    >;
    /**
     * Removes a Suppression added by hand and returns the removed email
     * address so callers can perform best-effort provider tenant suppression
     * cleanup.
     */
    readonly removeReturningEmail?: (
      id: SuppressionId
    ) => Effect.Effect<
      string,
      SuppressionNotFound | SuppressionNotRemovable,
      CurrentOrganization
    >;
  }
>()("@repo/core/Suppressions") {}

const findCurrentSuppressionReason = (
  suppressions: Suppressions["Service"],
  emailAddress: string
) =>
  Effect.gen(function* lookupSuppressionReason() {
    if (suppressions.reasonByEmail !== undefined) {
      return yield* suppressions.reasonByEmail(emailAddress);
    }

    const targetLower = emailAddress.toLowerCase();
    let after: SuppressionId | undefined;

    for (;;) {
      const batch = yield* suppressions.exportBatch(
        { search: emailAddress },
        after,
        SUPPRESSION_RECONCILE_BATCH_SIZE
      );

      for (const row of batch.rows) {
        if (row.email !== null && row.email.toLowerCase() === targetLower) {
          return row.reason;
        }
      }

      if (batch.nextCursor === null || batch.nextCursor === after) {
        return null;
      }

      after = batch.nextCursor;
    }
  });

/**
 * Returns `true` when `emailAddress` currently has an active row in the
 * Organization's `Suppressions` table.
 */
export const isEmailCurrentlySuppressed = (emailAddress: string) =>
  Effect.gen(function* checkEmailStillSuppressed() {
    const suppressionsOpt = yield* Effect.serviceOption(Suppressions);

    if (Option.isNone(suppressionsOpt)) {
      return true;
    }

    const reason = yield* findCurrentSuppressionReason(
      suppressionsOpt.value,
      emailAddress
    );

    return reason !== null;
  });

const syncManualSuppressionsToSesTenants = (
  action: "add" | "remove",
  emails: readonly string[]
) =>
  Effect.gen(function* syncToSesTenants() {
    if (emails.length === 0) {
      return;
    }

    const connectionsOpt = yield* Effect.serviceOption(ProviderConnections);
    const sesOpt = yield* Effect.serviceOption(SesProvider);
    const suppressionsOpt = yield* Effect.serviceOption(Suppressions);

    if (
      Option.isNone(connectionsOpt) ||
      Option.isNone(sesOpt) ||
      Option.isNone(suppressionsOpt)
    ) {
      return;
    }

    const ses = sesOpt.value;
    const suppressions = suppressionsOpt.value;
    const putDestination = ses.putSuppressedDestination;
    const deleteDestination = ses.deleteSuppressedDestination;

    if (
      (action === "add" && putDestination === undefined) ||
      (action === "remove" && deleteDestination === undefined)
    ) {
      return;
    }

    const allConnections = yield* connectionsOpt.value.all;

    const eligibleSesConnections = allConnections.filter(
      (connection) =>
        connection.provider === "ses" && connection.suppressionSync.enabled
    );

    if (eligibleSesConnections.length === 0) {
      return;
    }

    const seenEmails = new Set<string>();
    const uniqueEmails: string[] = [];

    for (const email of emails) {
      const trimmed = email.trim();

      if (trimmed === "") {
        continue;
      }

      const key = trimmed.toLowerCase();

      if (!seenEmails.has(key)) {
        seenEmails.add(key);
        uniqueEmails.push(trimmed);
      }
    }

    if (uniqueEmails.length === 0) {
      return;
    }

    const openedTargets: {
      readonly connectionId: ProviderConnectionId;
      readonly settings: SesSettings;
    }[] = [];

    for (const connection of eligibleSesConnections) {
      const opened = yield* connectionsOpt.value
        .withCredentials(connection.id)
        .pipe(Effect.option);

      if (
        Option.isNone(opened) ||
        opened.value.provider !== "ses" ||
        !opened.value.connection.suppressionSync.enabled
      ) {
        continue;
      }

      openedTargets.push({
        connectionId: connection.id,
        settings: {
          account: opened.value.connection.ses,
          credentials: opened.value.credentials,
        },
      });
    }

    if (openedTargets.length === 0) {
      return;
    }

    yield* Effect.forEach(
      uniqueEmails,
      (emailAddress) =>
        Effect.gen(function* reconcileAndSyncEmail() {
          const currentReason = yield* findCurrentSuppressionReason(
            suppressions,
            emailAddress
          );

          if (action === "add" && currentReason === null) {
            return;
          }

          if (action === "remove" && currentReason !== null) {
            return;
          }

          const sesReason =
            currentReason === "complaint" ? "COMPLAINT" : "BOUNCE";

          for (const target of openedTargets) {
            let call: Effect.Effect<void, SendFailed> = Effect.void;

            if (action === "add" && putDestination !== undefined) {
              call = putDestination(target.settings, {
                emailAddress,
                reason: sesReason,
              });
            } else if (action === "remove" && deleteDestination !== undefined) {
              call = deleteDestination(target.settings, emailAddress);
            }

            yield* call.pipe(
              Effect.catchTag("SendFailed", (error) =>
                Effect.logWarning(
                  "Best-effort SES tenant suppression sync skipped",
                  {
                    action,
                    detail: scrubLogText(error.detail),
                    providerConnectionId: target.connectionId,
                  }
                )
              )
            );
          }
        }),
      { concurrency: SES_SUPPRESSION_SYNC_CONCURRENCY, discard: true }
    );
  });

/** One page of the Organization's Suppressions, newest first. */
export const listSuppressions = (filter: SuppressionFilter) =>
  Effect.gen(function* listOrganizationSuppressions() {
    const suppressions = yield* Suppressions;

    return yield* suppressions.page(filter);
  });

/**
 * Exports matching Suppressions as an RFC 4180 CSV byte stream with
 * spreadsheet formula-injection escaping. Fetches the first batch eagerly
 * before returning the stream, then lazily streams remaining cursor pages via
 * `Stream.paginate` so peak memory stays O(batch size).
 */
export const exportSuppressions = (filter: SuppressionExportFilter) =>
  Effect.gen(function* exportOrganizationSuppressions() {
    const suppressions = yield* Suppressions;
    const organization = yield* CurrentOrganization;

    const firstBatch = yield* suppressions.exportBatch(
      filter,
      undefined,
      SUPPRESSION_EXPORT_BATCH_SIZE
    );

    return Stream.suspend(() => {
      const initialChunks: string[] = [formatSuppressionCsvHeader()];

      if (firstBatch.rows.length > 0) {
        initialChunks.push(formatSuppressionCsvRows(firstBatch.rows));
      }

      const tailPages =
        firstBatch.rows.length === 0 || firstBatch.nextCursor === null
          ? Stream.empty
          : Stream.paginate(firstBatch.nextCursor, (cursor) =>
              suppressions
                .exportBatch(filter, cursor, SUPPRESSION_EXPORT_BATCH_SIZE)
                .pipe(
                  Effect.provideService(CurrentOrganization, organization),
                  Effect.orDie,
                  Effect.map((batch) => {
                    if (batch.rows.length === 0) {
                      return [[], Option.none<SuppressionId>()] as const;
                    }

                    return [
                      [formatSuppressionCsvRows(batch.rows)],
                      batch.nextCursor === null
                        ? Option.none<SuppressionId>()
                        : Option.some(batch.nextCursor),
                    ] as const;
                  })
                )
            );

      return Stream.fromIterable(initialChunks).pipe(
        Stream.concat(tailPages),
        Stream.encodeText
      );
    });
  });

/**
 * Executes a queued `SyncSesTenantSuppressions` job inside
 * `CurrentOrganization`, best-effort adding or deleting manual suppressions
 * on any SES Provider Connection with downstream suppression sync enabled
 * (both tenant-scoped and account-level connections).
 */
export const syncSesTenantSuppressions = (message: SyncSesTenantSuppressions) =>
  syncManualSuppressionsToSesTenants(message.action, message.emails);

const enqueueSesTenantSuppressionSync = (
  organizationId: OrganizationId,
  action: "add" | "remove",
  emails: readonly string[]
) =>
  Effect.gen(function* dispatchSesTenantSuppressionSync() {
    if (emails.length === 0) {
      return;
    }

    const connectionsOpt = yield* Effect.serviceOption(ProviderConnections);

    if (Option.isNone(connectionsOpt)) {
      return;
    }

    const allConnections = yield* connectionsOpt.value.all;

    const hasEligibleSes = allConnections.some(
      (connection) =>
        connection.provider === "ses" && connection.suppressionSync.enabled
    );

    if (!hasEligibleSes) {
      return;
    }

    const queueOpt = yield* Effect.serviceOption(Queue);

    if (Option.isSome(queueOpt)) {
      yield* queueOpt.value.enqueue([
        new SyncSesTenantSuppressions({
          action,
          emails: [...emails],
          organizationId,
        }),
      ]);

      return;
    }

    const organization = yield* CurrentOrganization;

    yield* syncManualSuppressionsToSesTenants(action, emails).pipe(
      Effect.provideService(CurrentOrganization, organization),
      Effect.catchCause((cause) =>
        Effect.logWarning("Best-effort SES suppression sync failed", {
          action,
          cause: scrubLogText(Cause.pretty(cause)),
        })
      ),
      Effect.forkDetach
    );
  }).pipe(
    catchNonInterruptCause((cause) =>
      Effect.logWarning(
        "Best-effort SES suppression sync enqueue failed; local suppression change remains committed",
        {
          action,
          cause: scrubLogText(Cause.pretty(cause)),
        }
      )
    )
  );

/** Suppresses addresses by hand in the Organization this request acts in. */
export const addSuppressions = (emails: readonly string[]) =>
  Effect.gen(function* addOrganizationSuppressions() {
    const suppressions = yield* Suppressions;
    const organizationId = yield* currentOrganizationId;
    const { addedEmails, result } = yield* suppressions.add(emails);

    if (addedEmails.length > 0) {
      yield* enqueueProviderSuppressionSync(
        organizationId,
        "manual",
        addedEmails
      );
    }

    if (result.added > 0) {
      yield* captureTelemetry({
        event: "suppressions_added_manually",
        organizationId,
        properties: { count_bucket: bucketCount(result.added) },
      });
    }

    return result;
  });

/** Removes a Suppression a member added. */
export const removeSuppression = (id: SuppressionId) =>
  Effect.gen(function* removeOrganizationSuppression() {
    const suppressions = yield* Suppressions;
    const organizationId = yield* currentOrganizationId;

    if (suppressions.removeReturningEmail !== undefined) {
      const removedEmail = yield* suppressions.removeReturningEmail(id);

      yield* enqueueSesTenantSuppressionSync(organizationId, "remove", [
        removedEmail,
      ]);

      return;
    }

    return yield* suppressions.remove(id);
  });
