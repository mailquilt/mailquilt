import {
  isSuppressionSyncSupportedProvider,
  MAX_SUPPRESSION_SYNC_ERROR_LENGTH,
} from "@repo/domain";
import type { OrganizationId, ProviderConnection } from "@repo/domain";
import { Cause, DateTime, Duration, Effect, Option } from "effect";

import { scrubLogText } from "../observability/log-scrub.ts";
import type { CurrentOrganization } from "../organizations/current-organization.ts";
import {
  QUEUE_RETRIES,
  Queue,
  queueRetryDelaySeconds,
} from "../queue/queue.ts";
import { Scheduler } from "../queue/scheduler.ts";
import { catchNonInterruptCause } from "../shared/catch-non-interrupt.ts";
import { MailgunProvider } from "./mailgun/mailgun-provider.ts";
import { PostmarkProvider } from "./postmark/postmark-provider.ts";
import { ProviderConnections } from "./provider-connections.ts";
import type { ProviderConnectionWithCredentials } from "./provider.ts";
import { SendGridProvider } from "./sendgrid/sendgrid-provider.ts";
import { SesProvider } from "./ses/ses-provider.ts";
import { SyncProviderSuppression } from "./suppression-sync-job.ts";
import { ProviderSuppressionSyncDeferred } from "./suppression-sync.ts";
import type {
  ProviderSuppressionReason,
  PushProviderSuppressionInput,
} from "./suppression-sync.ts";

const truncateSyncError = (detail: string) => {
  const scrubbed = scrubLogText(detail).trim();

  if (scrubbed.length <= MAX_SUPPRESSION_SYNC_ERROR_LENGTH) {
    return scrubbed;
  }

  return `${scrubbed.slice(0, MAX_SUPPRESSION_SYNC_ERROR_LENGTH - 1)}…`;
};

const isEligibleForSync = (
  connection: ProviderConnection,
  reason: ProviderSuppressionReason
) => {
  if (
    connection.provider === "smtp" ||
    connection.provider === "lettermint" ||
    !isSuppressionSyncSupportedProvider(connection.provider)
  ) {
    return false;
  }

  if (!connection.suppressionSync.enabled) {
    return false;
  }

  if (reason === "unsubscribe") {
    return connection.suppressionSync.includeUnsubscribes;
  }

  return true;
};

/**
 * Best-effort enqueue of durable `SyncProviderSuppression` jobs for every
 * eligible BYO provider connection in `CurrentOrganization`. Never fails or
 * blocks the caller (e.g. `/unsubscribe`, `/preferences`, API, or webhook).
 */
export const enqueueProviderSuppressionSync = (
  organizationId: OrganizationId,
  reason: ProviderSuppressionReason,
  emails: readonly string[]
) =>
  Effect.gen(function* enqueueSuppressionSyncJobs() {
    if (emails.length === 0) {
      return;
    }

    const connectionsOpt = yield* Effect.serviceOption(ProviderConnections);
    const queueOpt = yield* Effect.serviceOption(Queue);

    if (Option.isNone(connectionsOpt) || Option.isNone(queueOpt)) {
      return;
    }

    const seen = new Set<string>();
    const uniqueEmails: string[] = [];

    for (const raw of emails) {
      const trimmed = raw.trim();

      if (trimmed === "") {
        continue;
      }

      const key = trimmed.toLowerCase();

      if (!seen.has(key)) {
        seen.add(key);
        uniqueEmails.push(trimmed);
      }
    }

    if (uniqueEmails.length === 0) {
      return;
    }

    const allConnections = yield* connectionsOpt.value.all;

    const eligible = allConnections.filter((connection) =>
      isEligibleForSync(connection, reason)
    );

    if (eligible.length === 0) {
      return;
    }

    const messages: SyncProviderSuppression[] = [];

    for (const connection of eligible) {
      for (const email of uniqueEmails) {
        messages.push(
          new SyncProviderSuppression({
            email,
            organizationId,
            providerConnectionId: connection.id,
            reason,
          })
        );
      }
    }

    yield* queueOpt.value.enqueue(messages);
  }).pipe(
    catchNonInterruptCause((cause) =>
      Effect.logWarning(
        "Best-effort provider suppression sync enqueue failed; local suppression remains enforced"
      ).pipe(
        Effect.annotateLogs({
          cause: scrubLogText(Cause.pretty(cause)),
          reason,
        })
      )
    )
  );

/**
 * Enqueues durable `SyncProviderSuppression` jobs for a batch of
 * `{ email, reason }` entries (for example hard bounces and complaints from
 * provider feedback), grouping by reason so each connection receives the most
 * severe reason per address (`complaint` > `hard-bounce`).
 */
export const enqueueProviderSuppressionSyncEntries = (
  organizationId: OrganizationId,
  entries: readonly {
    readonly email: string;
    readonly reason: ProviderSuppressionReason;
  }[]
) =>
  Effect.gen(function* enqueueSuppressionEntries() {
    if (entries.length === 0) {
      return;
    }

    const byEmail = new Map<
      string,
      { readonly email: string; readonly reason: ProviderSuppressionReason }
    >();

    for (const entry of entries) {
      const trimmed = entry.email.trim();

      if (trimmed === "") {
        continue;
      }

      const key = trimmed.toLowerCase();
      const existing = byEmail.get(key);

      if (existing === undefined || entry.reason === "complaint") {
        byEmail.set(key, { email: trimmed, reason: entry.reason });
      }
    }

    const byReason = new Map<ProviderSuppressionReason, string[]>();

    for (const entry of byEmail.values()) {
      const list = byReason.get(entry.reason);

      if (list === undefined) {
        byReason.set(entry.reason, [entry.email]);
      } else {
        list.push(entry.email);
      }
    }

    for (const [reason, emails] of byReason) {
      yield* enqueueProviderSuppressionSync(organizationId, reason, emails);
    }
  });

const pushToOpenedConnection = (
  opened: ProviderConnectionWithCredentials,
  input: PushProviderSuppressionInput
) =>
  Effect.gen(function* dispatchPush() {
    if (opened.provider === "ses") {
      const sesOpt = yield* Effect.serviceOption(SesProvider);

      if (Option.isNone(sesOpt) || sesOpt.value.pushSuppression === undefined) {
        return false;
      }

      yield* sesOpt.value.pushSuppression(
        {
          account: opened.connection.ses,
          credentials: opened.credentials,
        },
        input
      );

      return true;
    }

    if (opened.provider === "mailgun") {
      const mailgunOpt = yield* Effect.serviceOption(MailgunProvider);

      if (
        Option.isNone(mailgunOpt) ||
        mailgunOpt.value.pushSuppression === undefined
      ) {
        return false;
      }

      yield* mailgunOpt.value.pushSuppression(
        {
          account: opened.connection.mailgun,
          credentials: opened.credentials,
        },
        input
      );

      return true;
    }

    if (opened.provider === "postmark") {
      const postmarkOpt = yield* Effect.serviceOption(PostmarkProvider);

      if (
        Option.isNone(postmarkOpt) ||
        postmarkOpt.value.pushSuppression === undefined
      ) {
        return false;
      }

      yield* postmarkOpt.value.pushSuppression(
        {
          account: opened.connection.postmark,
          credentials: opened.credentials,
        },
        input
      );

      return true;
    }

    if (opened.provider === "sendgrid") {
      const sendgridOpt = yield* Effect.serviceOption(SendGridProvider);

      if (
        Option.isNone(sendgridOpt) ||
        sendgridOpt.value.pushSuppression === undefined
      ) {
        return false;
      }

      yield* sendgridOpt.value.pushSuppression(
        {
          credentials: opened.credentials,
        },
        input
      );

      return true;
    }

    return false;
  });

const releaseRetrySlot = (
  connections: ProviderConnections["Service"],
  providerConnectionId: SyncProviderSuppression["providerConnectionId"],
  attempt: number
) => {
  if (attempt <= 1 || connections.releaseSuppressionSyncRetry === undefined) {
    return Effect.void;
  }

  return connections.releaseSuppressionSyncRetry(providerConnectionId);
};

const shouldSkipDueToSettingsOrRemoval = (
  connections: ProviderConnections["Service"],
  opened: ProviderConnectionWithCredentials,
  message: SyncProviderSuppression,
  attempt: number,
  options?: {
    readonly isStillOptedOut?: (
      emailAddress: string
    ) => Effect.Effect<boolean, never, CurrentOrganization>;
    readonly isStillSuppressed?: (
      emailAddress: string
    ) => Effect.Effect<boolean, never, CurrentOrganization>;
  }
) =>
  Effect.gen(function* checkShouldSkip() {
    if (!isEligibleForSync(opened.connection, message.reason)) {
      const syncStillEnabled =
        opened.connection.provider !== "smtp" &&
        opened.connection.provider !== "lettermint" &&
        opened.connection.suppressionSync.enabled;

      if (syncStillEnabled) {
        yield* releaseRetrySlot(
          connections,
          message.providerConnectionId,
          attempt
        );
      }

      return true;
    }

    if (
      message.reason === "manual" &&
      options?.isStillSuppressed !== undefined
    ) {
      const stillSuppressed = yield* options.isStillSuppressed(message.email);

      if (!stillSuppressed) {
        yield* releaseRetrySlot(
          connections,
          message.providerConnectionId,
          attempt
        );

        return true;
      }
    }

    if (
      message.reason === "unsubscribe" &&
      options?.isStillOptedOut !== undefined
    ) {
      const stillOptedOut = yield* options.isStillOptedOut(message.email);

      if (!stillOptedOut) {
        const stillSuppressed =
          options.isStillSuppressed === undefined
            ? false
            : yield* options.isStillSuppressed(message.email);

        if (!stillSuppressed) {
          yield* releaseRetrySlot(
            connections,
            message.providerConnectionId,
            attempt
          );

          return true;
        }
      }
    }

    return false;
  });

const openConnectionForSync = (
  connections: ProviderConnections["Service"],
  providerConnectionId: SyncProviderSuppression["providerConnectionId"],
  attempt: number
) =>
  Effect.gen(function* loadConnectionForSync() {
    const openedResult = yield* connections
      .withCredentials(providerConnectionId)
      .pipe(
        Effect.catchTags({
          CredentialsUnreadable: () =>
            Effect.succeed({ _tag: "unreadable" as const }),
          ProviderConnectionNotFound: () =>
            Effect.succeed({ _tag: "missing" as const }),
        }),
        Effect.map((value) =>
          "_tag" in value
            ? value
            : ({ _tag: "opened" as const, value } as const)
        )
      );

    if (openedResult._tag === "missing") {
      return null;
    }

    if (openedResult._tag === "unreadable") {
      const now = yield* DateTime.now;

      if (connections.recordSuppressionSyncFailure !== undefined) {
        yield* connections.recordSuppressionSyncFailure(providerConnectionId, {
          at: now,
          error:
            "Saved provider credentials could not be decrypted while syncing a suppression.",
          retryingDelta: attempt > 1 ? -1 : 0,
        });
      }

      return null;
    }

    return openedResult.value;
  });

/**
 * Executes one queued `SyncProviderSuppression` job inside
 * `CurrentOrganization`. Updates retry failure telemetry on transient/permanent
 * errors, clears stale error telemetry on success, and honors `Retry-After`
 * delays via `Scheduler` without blocking worker threads.
 */
export const syncProviderSuppression = (
  message: SyncProviderSuppression,
  pgBossAttempt = 1,
  options?: {
    readonly isStillOptedOut?: (
      emailAddress: string
    ) => Effect.Effect<boolean, never, CurrentOrganization>;
    readonly isStillSuppressed?: (
      emailAddress: string
    ) => Effect.Effect<boolean, never, CurrentOrganization>;
  }
) =>
  Effect.gen(function* runProviderSuppressionSync() {
    const connections = yield* ProviderConnections;
    const attempt = (message.scheduledAttempt ?? 1) + (pgBossAttempt - 1);

    const opened = yield* openConnectionForSync(
      connections,
      message.providerConnectionId,
      attempt
    );

    if (opened === null) {
      return;
    }

    const skip = yield* shouldSkipDueToSettingsOrRemoval(
      connections,
      opened,
      message,
      attempt,
      options
    );

    if (skip) {
      return;
    }

    const pushResult = yield* pushToOpenedConnection(opened, {
      emailAddress: message.email,
      reason: message.reason,
    }).pipe(
      Effect.map((outcome) => ({ _tag: "ok" as const, outcome })),
      Effect.catchTag("ProviderSuppressionSyncError", (error) =>
        Effect.succeed({ _tag: "failed" as const, error })
      )
    );

    if (pushResult._tag === "ok") {
      if (pushResult.outcome) {
        if (connections.recordSuppressionSyncSuccess !== undefined) {
          yield* connections.recordSuppressionSyncSuccess(
            message.providerConnectionId,
            { wasRetry: attempt > 1 }
          );
        }
      } else {
        yield* releaseRetrySlot(
          connections,
          message.providerConnectionId,
          attempt
        );
      }

      return;
    }

    const { error } = pushResult;
    const shouldRetry = error.retryable && attempt <= QUEUE_RETRIES;
    const now = yield* DateTime.now;
    const detail = truncateSyncError(error.detail);

    let retryingDelta = 0;

    if (shouldRetry && attempt === 1) {
      retryingDelta = 1;
    } else if (!shouldRetry && attempt > 1) {
      retryingDelta = -1;
    }

    if (connections.recordSuppressionSyncFailure !== undefined) {
      yield* connections.recordSuppressionSyncFailure(
        message.providerConnectionId,
        {
          at: now,
          error: detail,
          retryingDelta,
          stillRetrying: shouldRetry,
        }
      );
    }

    yield* Effect.logWarning("Downstream provider suppression sync failed", {
      attempt,
      detail,
      providerConnectionId: message.providerConnectionId,
      reason: message.reason,
      retryAfterSeconds: error.retryAfterSeconds,
      retryable: shouldRetry,
      statusCode: error.statusCode,
    });

    if (!shouldRetry) {
      return;
    }

    if (
      error.retryAfterSeconds !== null &&
      error.retryAfterSeconds > queueRetryDelaySeconds(attempt)
    ) {
      const schedulerOpt = yield* Effect.serviceOption(Scheduler);

      if (Option.isSome(schedulerOpt)) {
        const nextAt = DateTime.addDuration(
          now,
          Duration.seconds(error.retryAfterSeconds)
        );

        yield* schedulerOpt.value.schedule(
          new SyncProviderSuppression({
            email: message.email,
            organizationId: message.organizationId,
            providerConnectionId: message.providerConnectionId,
            reason: message.reason,
            scheduledAttempt: attempt + 1,
          }),
          nextAt
        );

        return;
      }
    }

    return yield* new ProviderSuppressionSyncDeferred({
      detail,
      providerConnectionId: message.providerConnectionId,
      retryAfterSeconds: error.retryAfterSeconds,
    });
  });
