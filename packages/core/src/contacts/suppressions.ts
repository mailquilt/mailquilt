import {
  formatSuppressionCsvHeader,
  formatSuppressionCsvRows,
} from "@repo/domain";
import type {
  OrganizationId,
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
import { Queue } from "../queue/queue.ts";
import { SyncSesTenantSuppressions } from "./sync-ses-tenant-suppressions-job.ts";

const SUPPRESSION_EXPORT_BATCH_SIZE = 2000;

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

    if (Option.isNone(connectionsOpt) || Option.isNone(sesOpt)) {
      return;
    }

    const ses = sesOpt.value;
    const putDestination = ses.putSuppressedDestination;
    const deleteDestination = ses.deleteSuppressedDestination;

    if (
      (action === "add" && putDestination === undefined) ||
      (action === "remove" && deleteDestination === undefined)
    ) {
      return;
    }

    const allConnections = yield* connectionsOpt.value.all;

    const tenantSesConnections = allConnections.filter(
      (connection) =>
        connection.provider === "ses" && connection.ses.tenantName !== null
    );

    if (tenantSesConnections.length === 0) {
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

    for (const connection of tenantSesConnections) {
      const opened = yield* connectionsOpt.value
        .withCredentials(connection.id)
        .pipe(Effect.option);

      if (
        Option.isNone(opened) ||
        opened.value.provider !== "ses" ||
        opened.value.connection.ses.tenantName === null
      ) {
        continue;
      }

      const settings = {
        account: opened.value.connection.ses,
        credentials: opened.value.credentials,
      };

      yield* Effect.forEach(
        uniqueEmails,
        (emailAddress) => {
          let call: Effect.Effect<void, SendFailed> = Effect.void;

          if (action === "add" && putDestination !== undefined) {
            call = putDestination(settings, { emailAddress, reason: "BOUNCE" });
          } else if (action === "remove" && deleteDestination !== undefined) {
            call = deleteDestination(settings, emailAddress);
          }

          return call.pipe(
            Effect.catchTag("SendFailed", (error) =>
              Effect.logWarning(
                "Best-effort SES tenant suppression sync skipped",
                {
                  action,
                  detail: scrubLogText(error.detail),
                  providerConnectionId: connection.id,
                }
              )
            )
          );
        },
        { concurrency: SES_SUPPRESSION_SYNC_CONCURRENCY, discard: true }
      );
    }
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
 * on any SES Provider Connection that has a `tenantName` configured.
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

    const hasTenantSes = allConnections.some(
      (connection) =>
        connection.provider === "ses" && connection.ses.tenantName !== null
    );

    if (!hasTenantSes) {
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
        Effect.logWarning("Best-effort SES tenant suppression sync failed", {
          action,
          cause: scrubLogText(Cause.pretty(cause)),
        })
      ),
      Effect.forkDetach
    );
  });

/** Suppresses addresses by hand in the Organization this request acts in. */
export const addSuppressions = (emails: readonly string[]) =>
  Effect.gen(function* addOrganizationSuppressions() {
    const suppressions = yield* Suppressions;
    const organizationId = yield* currentOrganizationId;
    const { addedEmails, result } = yield* suppressions.add(emails);

    if (addedEmails.length > 0) {
      yield* enqueueSesTenantSuppressionSync(
        organizationId,
        "add",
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
