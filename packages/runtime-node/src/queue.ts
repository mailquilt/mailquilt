import { setTimeout as sleepMs } from "node:timers/promises";

import type {
  AddressVerifier,
  Automations,
  BillingAccounts,
  CampaignDispatchLane,
  Campaigns,
  Confirmations,
  ContactEventPartitions,
  ContactEvents,
  ContactImports,
  DeliveryEventPartitions,
  DeliveryFeedback,
  DeploymentMode,
  EventRetention,
  ImapClient,
  IncomingWebhooks,
  Integrations,
  LettermintProvider,
  MailgunProvider,
  OnboardingEmails,
  OperationalRetention,
  OperatorPostalAddress,
  Organizations,
  PostmarkProvider,
  ProviderConnections,
  ProviderSetupSessions,
  PublicPagesUrl,
  PublicUrl,
  QueueMessage,
  SecurityEvents,
  SecurityLogRetention,
  SendGridProvider,
  SesProvider,
  SignedTokens,
  SmtpBounceMailboxes,
  SmtpProvider,
  SendingDomains,
  Storage,
  SystemMailer,
  TransactionalMessages,
} from "@repo/core";
import {
  BatchDeferred,
  BatchStillSending,
  CampaignDispatchLaneResolver,
  createContactEventPartitions,
  createDeliveryEventPartitions,
  dispatchDueSesHealthPolls,
  dispatchDueSmtpBouncePolls,
  dispatchDueSunsetPolicies,
  dispatchTombstonedOrganizationPurges,
  handleQueueMessage,
  ImageCache,
  maintainBillingLifecycle,
  maintainContactEventPartitions,
  maintainDeliveryEventPartitions,
  maintainOnboardingLifecycleEmails,
  OutboundWebhookDeliveryDeferred,
  OutboundWebhooks,
  OutboundWebhookSender,
  ProviderSuppressionSyncDeferred,
  pruneAbandonedContactImports,
  pruneExpiredCampaignRecipients,
  pruneExpiredContactEventIdempotencyKeys,
  pruneExpiredIncomingWebhookSamples,
  pruneExpiredRateLimits,
  pruneExpiredSecurityEvents,
  pruneExpiredSetupSessions,
  pruneExpiredSnsMessages,
  pruneExpiredTransactionalIdempotencyKeys,
  pruneOperationalRetention,
  pruneOverflowIncomingWebhookDeliveries,
  Queue,
  QUEUE_RETRIES,
  QUEUE_RETRY_DELAY_SECONDS,
  RateLimiter,
  redactExpiredTransactionalBodies,
  recordQueueJobMetrics,
  scrubLogText,
  QueueMessageSchema,
  queueRetryDelaySeconds,
  Scheduler,
  SEND_BATCH_SIZE,
  SendingDomainReadyCache,
  sendTelemetryHeartbeat,
  SignupPageCache,
  SunsetPolicies,
  Telemetry,
  TelemetryRuntimeInfo,
  TelemetrySnapshot,
  TrackingDomainCache,
} from "@repo/core";
import {
  MAX_OUTBOUND_WEBHOOK_ATTEMPTS,
  MIN_EMAILS_PER_MINUTE,
} from "@repo/domain";
import type { OrganizationId } from "@repo/domain";
import { SEND_TIMEOUT_SECONDS } from "@repo/providers/smtp";
import { SQL } from "bun";
import {
  Cause,
  Config,
  Context,
  DateTime,
  Effect,
  Exit,
  Function as Fn,
  Layer,
  Option,
  pipe,
  Redacted,
  Schema,
  Scope,
} from "effect";
import type { Dns } from "effect/net";
import { SqlClient } from "effect/sql";
import { fromBunSql, PgBoss } from "pg-boss";
import type {
  BamEvent,
  BamStatusSummary,
  ConstructorOptions,
  UpdateOptions,
  Warning,
  WorkOptions,
} from "pg-boss";

import {
  readDatabaseDirectUrl,
  readDatabasePrepare,
  resolveDirectDatabaseUrl,
} from "./database-config.ts";

type BossDatabase = NonNullable<ConstructorOptions["db"]>;

export const TRANSACTIONAL_QUEUE = "send-transactional";

export const AUTOMATION_QUEUE = "send-automation";

export const CAMPAIGN_SCALE_QUEUE = "send-campaign-scale";

export const CAMPAIGN_QUEUE = "send-campaign";

export const WEBHOOK_FEEDBACK_QUEUE = "webhook-feedback";

export const OUTBOUND_WEBHOOKS_QUEUE = "outbound-webhooks";

export const PROVIDER_SUPPRESSION_SYNC_QUEUE = "provider-suppression-sync";

export const POLL_SES_HEALTH_QUEUE = "poll-ses-health";

export const SES_HEALTH_SCHEDULER_QUEUE = "schedule-ses-health-polls";

export const POLL_SMTP_BOUNCES_QUEUE = "poll-smtp-bounces";

export const SMTP_BOUNCE_SCHEDULER_QUEUE = "schedule-smtp-bounce-polls";

export const PRUNE_SNS_MESSAGES_QUEUE = "prune-sns-messages";

/**
 * Legacy v0.3.0 queue kept as a drain-only worker so pre-upgrade in-flight or
 * scheduled jobs complete cleanly across zero-downtime upgrades.
 */
export const LEGACY_MESSAGES_QUEUE = "mailquilt";

const MAINTENANCE_QUEUE = "maintenance";

export const RUN_SUNSET_POLICIES_QUEUE = "run-sunset-policies";

export const RUN_SUNSET_POLICY_ORG_QUEUE = "run-sunset-policy-org";

export const PURGE_ORGANIZATION_QUEUE = "purge-organization";

export const TRANSACTIONAL_QUEUE_CONCURRENCY = 8;

export const AUTOMATION_QUEUE_CONCURRENCY = 8;

export const CAMPAIGN_SCALE_QUEUE_CONCURRENCY = 8;

export const CAMPAIGN_QUEUE_CONCURRENCY = 4;

export const TRANSACTIONAL_QUEUE_GROUP_CONCURRENCY = 4;

export const AUTOMATION_QUEUE_GROUP_CONCURRENCY = 4;

export const CAMPAIGN_SCALE_QUEUE_GROUP_CONCURRENCY = 4;

export const CAMPAIGN_QUEUE_GROUP_CONCURRENCY = 2;

export const MIN_QUEUE_CONCURRENCY = 1;

export const MAX_QUEUE_CONCURRENCY = 64;

export const QUEUE_INSERT_CHUNK_SIZE = 500;

export const BULK_CONFIRMATION_PRIORITY = -10;

const COMPLETED_JOB_DELETE_AFTER_SECONDS = 300;

const QUEUE_MAINTENANCE_INTERVAL_SECONDS = 300;

export const POLL_SMTP_BOUNCES_QUEUE_CONCURRENCY = 2;

export const WEBHOOK_FEEDBACK_QUEUE_CONCURRENCY = 8;

export const WEBHOOK_FEEDBACK_QUEUE_GROUP_CONCURRENCY = 4;

export const OUTBOUND_WEBHOOKS_QUEUE_CONCURRENCY = 8;

export const OUTBOUND_WEBHOOKS_QUEUE_GROUP_CONCURRENCY = 4;

export const PROVIDER_SUPPRESSION_SYNC_QUEUE_CONCURRENCY = 4;

export const PROVIDER_SUPPRESSION_SYNC_QUEUE_GROUP_CONCURRENCY = 2;

export const POLL_SES_HEALTH_QUEUE_CONCURRENCY = 2;

export const POLL_SES_HEALTH_QUEUE_GROUP_CONCURRENCY = 1;

export const SES_HEALTH_SCHEDULER_QUEUE_CONCURRENCY = 1;

export const POLL_SMTP_BOUNCES_QUEUE_GROUP_CONCURRENCY = 1;

export const SMTP_BOUNCE_SCHEDULER_QUEUE_CONCURRENCY = 1;

export const PRUNE_SNS_MESSAGES_QUEUE_CONCURRENCY = 1;

export const LEGACY_MESSAGES_QUEUE_CONCURRENCY = 1;

export const MAINTENANCE_QUEUE_CONCURRENCY = 1;

export const RUN_SUNSET_POLICIES_QUEUE_CONCURRENCY = 1;

export const RUN_SUNSET_POLICY_ORG_QUEUE_CONCURRENCY = 4;

export const RUN_SUNSET_POLICY_ORG_QUEUE_GROUP_CONCURRENCY = 1;

export const PURGE_ORGANIZATION_QUEUE_CONCURRENCY = 2;

export const PURGE_ORGANIZATION_QUEUE_GROUP_CONCURRENCY = 1;

const WHOLE_NUMBER = /^(?:0|[1-9]\d*)$/u;

export const DEFAULT_QUEUE_POOL_MAX = 5;

export const MIN_QUEUE_POOL_MAX = 2;

export const MAX_QUEUE_POOL_MAX = 50;

export const DEFAULT_QUEUE_LISTEN_NOTIFY = true;

export const BACKGROUND_QUEUE_POLLING_INTERVAL_SECONDS = 30;

const MARGIN_SECONDS = 300;

const MINUTE_SECONDS = 60;

const LONGEST_SLOT_WAIT_SECONDS = MINUTE_SECONDS / MIN_EMAILS_PER_MINUTE;

// WARNING: pg-boss retries a job it thinks expired while the first attempt may still be sending, so a batch's deadline covers every email in it waiting for its slot at the slowest sending rate and then taking its longest.
const BATCH_EXPIRES_IN_SECONDS =
  SEND_BATCH_SIZE * (LONGEST_SLOT_WAIT_SECONDS + SEND_TIMEOUT_SECONDS) +
  MARGIN_SECONDS;

const TRANSACTIONAL_EXPIRES_IN_SECONDS =
  LONGEST_SLOT_WAIT_SECONDS + SEND_TIMEOUT_SECONDS + MARGIN_SECONDS;

// WARNING: without a heartbeat, a batch whose worker was killed mid-send waits out its expiry, over an hour and a half, before another worker retries it (ADR 0014).
const HEARTBEAT_SECONDS = 30;

const EVERY_DAY_AT_3_UTC = "0 3 * * *";

const EVERY_DAY_AT_4_UTC = "0 4 * * *";

const EVERY_HOUR = "0 * * * *";

const EVERY_TWO_MINUTES = "*/2 * * * *";

const EVERY_FIFTEEN_MINUTES = "*/15 * * * *";

export const TRANSACTIONAL_QUEUE_OPTIONS = {
  deleteAfterSeconds: COMPLETED_JOB_DELETE_AFTER_SECONDS,
  expireInSeconds: TRANSACTIONAL_EXPIRES_IN_SECONDS,
  heartbeatSeconds: HEARTBEAT_SECONDS,
  retryBackoff: true,
  retryDelay: QUEUE_RETRY_DELAY_SECONDS,
  retryDelayMax: queueRetryDelaySeconds(QUEUE_RETRIES),
  retryLimit: QUEUE_RETRIES,
};

export const AUTOMATION_QUEUE_OPTIONS = {
  deleteAfterSeconds: COMPLETED_JOB_DELETE_AFTER_SECONDS,
  expireInSeconds: TRANSACTIONAL_EXPIRES_IN_SECONDS,
  heartbeatSeconds: HEARTBEAT_SECONDS,
  retryBackoff: true,
  retryDelay: QUEUE_RETRY_DELAY_SECONDS,
  retryDelayMax: queueRetryDelaySeconds(QUEUE_RETRIES),
  retryLimit: QUEUE_RETRIES,
};

export const CAMPAIGN_SCALE_QUEUE_OPTIONS = {
  deleteAfterSeconds: COMPLETED_JOB_DELETE_AFTER_SECONDS,
  expireInSeconds: BATCH_EXPIRES_IN_SECONDS,
  heartbeatSeconds: HEARTBEAT_SECONDS,
  retryBackoff: true,
  retryDelay: QUEUE_RETRY_DELAY_SECONDS,
  retryDelayMax: queueRetryDelaySeconds(QUEUE_RETRIES),
  retryLimit: QUEUE_RETRIES,
};

export const CAMPAIGN_QUEUE_OPTIONS = {
  deleteAfterSeconds: COMPLETED_JOB_DELETE_AFTER_SECONDS,
  expireInSeconds: BATCH_EXPIRES_IN_SECONDS,
  heartbeatSeconds: HEARTBEAT_SECONDS,
  retryBackoff: true,
  retryDelay: QUEUE_RETRY_DELAY_SECONDS,
  retryDelayMax: queueRetryDelaySeconds(QUEUE_RETRIES),
  retryLimit: QUEUE_RETRIES,
};

const MAINTENANCE_EXPIRES_IN_SECONDS = 3600;

export const MAINTENANCE_QUEUE_OPTIONS = {
  deleteAfterSeconds: COMPLETED_JOB_DELETE_AFTER_SECONDS,
  expireInSeconds: MAINTENANCE_EXPIRES_IN_SECONDS,
  heartbeatSeconds: HEARTBEAT_SECONDS,
  retryBackoff: true,
  retryDelay: QUEUE_RETRY_DELAY_SECONDS,
  retryDelayMax: queueRetryDelaySeconds(QUEUE_RETRIES),
  retryLimit: QUEUE_RETRIES,
};

export const RUN_SUNSET_POLICIES_QUEUE_OPTIONS = {
  deleteAfterSeconds: COMPLETED_JOB_DELETE_AFTER_SECONDS,
  heartbeatSeconds: HEARTBEAT_SECONDS,
  policy: "singleton" as const,
  retryBackoff: true,
  retryDelay: QUEUE_RETRY_DELAY_SECONDS,
  retryDelayMax: queueRetryDelaySeconds(QUEUE_RETRIES),
  retryLimit: QUEUE_RETRIES,
};

export const RUN_SUNSET_POLICY_ORG_QUEUE_OPTIONS = {
  deleteAfterSeconds: COMPLETED_JOB_DELETE_AFTER_SECONDS,
  expireInSeconds: MAINTENANCE_EXPIRES_IN_SECONDS,
  heartbeatSeconds: HEARTBEAT_SECONDS,
  policy: "stately" as const,
  retryBackoff: true,
  retryDelay: QUEUE_RETRY_DELAY_SECONDS,
  retryDelayMax: queueRetryDelaySeconds(QUEUE_RETRIES),
  retryLimit: QUEUE_RETRIES,
};

export const PURGE_ORGANIZATION_QUEUE_OPTIONS = {
  deleteAfterSeconds: COMPLETED_JOB_DELETE_AFTER_SECONDS,
  expireInSeconds: MAINTENANCE_EXPIRES_IN_SECONDS,
  heartbeatSeconds: HEARTBEAT_SECONDS,
  policy: "stately" as const,
  retryBackoff: true,
  retryDelay: QUEUE_RETRY_DELAY_SECONDS,
  retryDelayMax: queueRetryDelaySeconds(QUEUE_RETRIES),
  retryLimit: QUEUE_RETRIES,
};

export const POLL_SMTP_BOUNCES_QUEUE_OPTIONS = {
  deleteAfterSeconds: COMPLETED_JOB_DELETE_AFTER_SECONDS,
  heartbeatSeconds: HEARTBEAT_SECONDS,
  policy: "stately" as const,
  retryBackoff: true,
  retryDelay: QUEUE_RETRY_DELAY_SECONDS,
  retryDelayMax: queueRetryDelaySeconds(QUEUE_RETRIES),
  retryLimit: QUEUE_RETRIES,
};

export const WEBHOOK_FEEDBACK_QUEUE_OPTIONS = {
  deleteAfterSeconds: COMPLETED_JOB_DELETE_AFTER_SECONDS,
  expireInSeconds: TRANSACTIONAL_EXPIRES_IN_SECONDS,
  heartbeatSeconds: HEARTBEAT_SECONDS,
  retryBackoff: true,
  retryDelay: QUEUE_RETRY_DELAY_SECONDS,
  retryDelayMax: queueRetryDelaySeconds(QUEUE_RETRIES),
  retryLimit: QUEUE_RETRIES,
};

export const OUTBOUND_WEBHOOKS_QUEUE_OPTIONS = {
  deleteAfterSeconds: COMPLETED_JOB_DELETE_AFTER_SECONDS,
  expireInSeconds: TRANSACTIONAL_EXPIRES_IN_SECONDS,
  heartbeatSeconds: HEARTBEAT_SECONDS,
  retryBackoff: true,
  retryDelay: QUEUE_RETRY_DELAY_SECONDS,
  retryDelayMax: queueRetryDelaySeconds(MAX_OUTBOUND_WEBHOOK_ATTEMPTS - 1),
  retryLimit: MAX_OUTBOUND_WEBHOOK_ATTEMPTS - 1,
};

export const PROVIDER_SUPPRESSION_SYNC_QUEUE_OPTIONS = {
  deleteAfterSeconds: COMPLETED_JOB_DELETE_AFTER_SECONDS,
  expireInSeconds: TRANSACTIONAL_EXPIRES_IN_SECONDS,
  heartbeatSeconds: HEARTBEAT_SECONDS,
  retryBackoff: true,
  retryDelay: QUEUE_RETRY_DELAY_SECONDS,
  retryDelayMax: queueRetryDelaySeconds(QUEUE_RETRIES),
  retryLimit: QUEUE_RETRIES,
};

export const POLL_SES_HEALTH_QUEUE_OPTIONS = {
  deleteAfterSeconds: COMPLETED_JOB_DELETE_AFTER_SECONDS,
  heartbeatSeconds: HEARTBEAT_SECONDS,
  policy: "stately" as const,
  retryBackoff: true,
  retryDelay: QUEUE_RETRY_DELAY_SECONDS,
  retryDelayMax: queueRetryDelaySeconds(QUEUE_RETRIES),
  retryLimit: QUEUE_RETRIES,
};

export const SES_HEALTH_SCHEDULER_QUEUE_OPTIONS = {
  deleteAfterSeconds: COMPLETED_JOB_DELETE_AFTER_SECONDS,
  heartbeatSeconds: HEARTBEAT_SECONDS,
  retryBackoff: true,
  retryDelay: QUEUE_RETRY_DELAY_SECONDS,
  retryDelayMax: queueRetryDelaySeconds(QUEUE_RETRIES),
  retryLimit: QUEUE_RETRIES,
};

export const SMTP_BOUNCE_SCHEDULER_QUEUE_OPTIONS = {
  deleteAfterSeconds: COMPLETED_JOB_DELETE_AFTER_SECONDS,
  heartbeatSeconds: HEARTBEAT_SECONDS,
  retryBackoff: true,
  retryDelay: QUEUE_RETRY_DELAY_SECONDS,
  retryDelayMax: queueRetryDelaySeconds(QUEUE_RETRIES),
  retryLimit: QUEUE_RETRIES,
};

export const PRUNE_SNS_MESSAGES_QUEUE_OPTIONS = {
  deleteAfterSeconds: COMPLETED_JOB_DELETE_AFTER_SECONDS,
  heartbeatSeconds: HEARTBEAT_SECONDS,
  retryBackoff: true,
  retryDelay: QUEUE_RETRY_DELAY_SECONDS,
  retryDelayMax: queueRetryDelaySeconds(QUEUE_RETRIES),
  retryLimit: QUEUE_RETRIES,
};

const encodeMessage = Schema.encodeEffect(QueueMessageSchema);

const decodeMessage = Schema.decodeUnknownEffect(QueueMessageSchema);

const isDeferred = (cause: Cause.Cause<unknown>) => {
  const error = Cause.squash(cause);

  return (
    error instanceof BatchDeferred ||
    error instanceof BatchStillSending ||
    error instanceof OutboundWebhookDeliveryDeferred ||
    error instanceof ProviderSuppressionSyncDeferred
  );
};

const isTagged = Schema.is(Schema.Struct({ _tag: Schema.String }));

const PlainErrorObjectSchema = Schema.Struct({
  code: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
  name: Schema.optional(Schema.String),
});

const decodePlainErrorObject = Schema.decodeUnknownOption(
  PlainErrorObjectSchema
);

const serializeObjectError = (value: BossErrorEvent) => {
  let serialized: string | undefined;

  try {
    serialized = JSON.stringify(value);
  } catch {
    serialized = undefined;
  }

  return serialized !== undefined && serialized !== "{}"
    ? scrubLogText(serialized)
    : undefined;
};

const formatPlainErrorObject = (value: BossErrorEvent) => {
  const parsed = decodePlainErrorObject(value);

  if (Option.isSome(parsed)) {
    const name = parsed.value.name?.trim() ?? "";
    const code = parsed.value.code?.trim() ?? "";
    const message = parsed.value.message?.trim() ?? "";
    const label = name.length > 0 ? name : code;

    if (message.length > 0) {
      return scrubLogText(label.length > 0 ? `${label}: ${message}` : message);
    }

    const serialized = serializeObjectError(value);

    if (serialized !== undefined) {
      return serialized;
    }

    return label.length > 0 ? scrubLogText(label) : "Unknown error";
  }

  return serializeObjectError(value) ?? "Unknown error";
};

const isPlainErrorEvent = Schema.is(
  Schema.Struct({
    code: Schema.optional(Schema.String),
    detail: Schema.optional(Schema.String),
    message: Schema.optional(Schema.String),
    name: Schema.optional(Schema.String),
  })
);

const failureReason = (cause: Cause.Cause<unknown>) => {
  const error = Cause.squash(cause);

  if (isTagged(error)) {
    if (error instanceof Error && error.message.length > 0) {
      return scrubLogText(`${error._tag}: ${error.message}`);
    }

    return error._tag;
  }

  if (error instanceof Error) {
    return error.message.length > 0
      ? scrubLogText(`${error.name}: ${error.message}`)
      : error.name;
  }

  if (isPlainErrorEvent(error)) {
    return formatPlainErrorObject(error);
  }

  return scrubLogText(String(error));
};

/** Error payload emitted by pg-boss's `"error"` event (an `Error` or plain error object). */
export type BossErrorEvent =
  | Error
  | {
      readonly code?: string | undefined;
      readonly detail?: string | undefined;
      readonly message?: string | undefined;
      readonly name?: string | undefined;
    };

/** Warning payload emitted by pg-boss's `"warning"` event. */
export type BossWarningEvent = Warning;

const WarningTypeSchema = Schema.Struct({
  type: Schema.optional(Schema.String),
});

const decodeWarningType = Schema.decodeUnknownOption(WarningTypeSchema);

const serializeWarningData = (warning: BossWarningEvent) => {
  let serialized: string | undefined;

  try {
    serialized = JSON.stringify(warning.data);
  } catch {
    serialized = undefined;
  }

  return serialized !== undefined && serialized !== "{}"
    ? scrubLogText(serialized)
    : undefined;
};

const warningTypeOf = (warning: BossWarningEvent) =>
  Option.match(decodeWarningType(warning.data), {
    onNone: () => Option.none<string>(),
    onSome: (parsed) => {
      const type = parsed.type?.trim() ?? "";

      return type.length > 0 ? Option.some(scrubLogText(type)) : Option.none();
    },
  });

export const logBossError = (error: BossErrorEvent) =>
  Effect.logError("The queue hit an error").pipe(
    Effect.annotateLogs({
      reason: failureReason(Cause.fail(error)),
    })
  );

export const logBossWarning = (warning: BossWarningEvent) => {
  const detail = serializeWarningData(warning);
  const warningType = warningTypeOf(warning);

  let logged = Effect.logWarning("The queue emitted a warning").pipe(
    Effect.annotateLogs("reason", scrubLogText(warning.message))
  );

  if (detail !== undefined) {
    logged = Effect.annotateLogs(logged, "detail", detail);
  }

  if (Option.isSome(warningType)) {
    logged = Effect.annotateLogs(logged, "warningType", warningType.value);
  }

  return logged;
};

/**
 * Maximum time `QueueWorkersLive` waits for in-flight jobs during graceful
 * shutdown (and `acquireBoss` waits if `QueueWorkersLive` was not stopped
 * first). Once `QueueWorkersLive` drains or aborts timed-out worker fibers,
 * `acquireBoss` calls `boss.stop({ graceful: false })` so shutdown never waits
 * a second 20s timeout. Combined sequential worst-case drain in `all` mode:
 * workers (20s) + HTTP (10s) + tracking (15s) + queue SQL close (5s) + billing
 * (5s) + System Mailer (10s) + Redis (2s) + automations/API keys (5s) = 72s,
 * comfortably inside the 90s `stop_grace_period` across all Compose files.
 */
export const BOSS_STOP_TIMEOUT_MS = 20_000;

const WORKER_ABORT_SETTLE_MS = 500;

/**
 * Bounded shutdown timeout for enqueue-only `api` replicas that run no active
 * queue workers, LISTEN connections, or maintenance timers.
 */
export const ENQUEUE_ONLY_BOSS_STOP_TIMEOUT_MS = 2000;

/**
 * Session statements applied to every connection opened by the short-lived
 * `pg-boss` migration pool so schema creation, upgrades, and BAM
 * `CREATE INDEX CONCURRENTLY` builds are never aborted by the role's 30s
 * `statement_timeout` (SQLSTATE `57014`).
 */
export const PG_BOSS_MIGRATION_SESSION_STATEMENTS = [
  "SET statement_timeout = 0",
  "SET idle_in_transaction_session_timeout = 0",
] as const;

const PG_BOSS_REINDEX_LOCK_TIMEOUT = "5s";

const PG_BOSS_REINDEX_STATEMENT_TIMEOUT = "10min";

const PG_BOSS_REINDEX_MAX_INDEX_BYTES = 2 * 1024 * 1024 * 1024;

const MIGRATION_BAM_INTERVAL_SECONDS = 10;

const MIGRATION_POOL_MAX = 2;

const BAM_DRAIN_POLL_INTERVAL_MS = 100;

const SQL_CLOSE_TIMEOUT_SECONDS = 5;

const SQL_CONNECTION_TIMEOUT_SECONDS = 10;

const SQL_IDLE_TIMEOUT_SECONDS = 60;

const parseQueueInteger = (options: {
  readonly defaultValue: number;
  readonly max: number;
  readonly min: number;
  readonly name: string;
  readonly raw: string | undefined;
}) => {
  const trimmed = options.raw?.trim() ?? "";

  if (trimmed === "") {
    return Effect.succeed(options.defaultValue);
  }

  if (!WHOLE_NUMBER.test(trimmed)) {
    return Effect.die(
      new Error(
        `${options.name} must be a whole number from ${options.min} to ${options.max}.`
      )
    );
  }

  const value = Number(trimmed);

  if (
    !Number.isSafeInteger(value) ||
    value < options.min ||
    value > options.max
  ) {
    return Effect.die(
      new Error(
        `${options.name} must be a whole number from ${options.min} to ${options.max}.`
      )
    );
  }

  return Effect.succeed(value);
};

const parseQueueListenNotify = (raw: string | undefined) => {
  const normalized = raw?.trim().toLowerCase() ?? "";

  if (normalized === "" || normalized === "true" || normalized === "1") {
    return Effect.succeed(true);
  }

  if (normalized === "false" || normalized === "0") {
    return Effect.succeed(false);
  }

  return Effect.die(
    new Error('QUEUE_LISTEN_NOTIFY must be "true", "false", "1", or "0".')
  );
};

/**
 * Reads and validates `QUEUE_POOL_MAX` (default 5, range 2..50),
 * `QUEUE_LISTEN_NOTIFY` (default `true`), and per-queue worker concurrencies
 * (`QUEUE_CONCURRENCY_TRANSACTIONAL`, `QUEUE_CONCURRENCY_AUTOMATION`,
 * `QUEUE_CONCURRENCY_CAMPAIGN_SCALE`, `QUEUE_CONCURRENCY_CAMPAIGN`, range
 * 1..64) from the environment.
 */
export const readQueueConfig = Effect.gen(function* queueConfig() {
  const rawPoolMax = yield* Config.option(Config.String("QUEUE_POOL_MAX")).pipe(
    Effect.orDie
  );

  const rawListenNotify = yield* Config.option(
    Config.String("QUEUE_LISTEN_NOTIFY")
  ).pipe(Effect.orDie);

  const rawTransactionalConcurrency = yield* Config.option(
    Config.String("QUEUE_CONCURRENCY_TRANSACTIONAL")
  ).pipe(Effect.orDie);

  const rawAutomationConcurrency = yield* Config.option(
    Config.String("QUEUE_CONCURRENCY_AUTOMATION")
  ).pipe(Effect.orDie);

  const rawCampaignScaleConcurrency = yield* Config.option(
    Config.String("QUEUE_CONCURRENCY_CAMPAIGN_SCALE")
  ).pipe(Effect.orDie);

  const rawCampaignConcurrency = yield* Config.option(
    Config.String("QUEUE_CONCURRENCY_CAMPAIGN")
  ).pipe(Effect.orDie);

  const poolMax = yield* parseQueueInteger({
    defaultValue: DEFAULT_QUEUE_POOL_MAX,
    max: MAX_QUEUE_POOL_MAX,
    min: MIN_QUEUE_POOL_MAX,
    name: "QUEUE_POOL_MAX",
    raw: Option.getOrUndefined(rawPoolMax),
  });

  const listenNotify = yield* parseQueueListenNotify(
    Option.getOrUndefined(rawListenNotify)
  );

  const transactional = yield* parseQueueInteger({
    defaultValue: TRANSACTIONAL_QUEUE_CONCURRENCY,
    max: MAX_QUEUE_CONCURRENCY,
    min: MIN_QUEUE_CONCURRENCY,
    name: "QUEUE_CONCURRENCY_TRANSACTIONAL",
    raw: Option.getOrUndefined(rawTransactionalConcurrency),
  });

  const automation = yield* parseQueueInteger({
    defaultValue: AUTOMATION_QUEUE_CONCURRENCY,
    max: MAX_QUEUE_CONCURRENCY,
    min: MIN_QUEUE_CONCURRENCY,
    name: "QUEUE_CONCURRENCY_AUTOMATION",
    raw: Option.getOrUndefined(rawAutomationConcurrency),
  });

  const campaignScale = yield* parseQueueInteger({
    defaultValue: CAMPAIGN_SCALE_QUEUE_CONCURRENCY,
    max: MAX_QUEUE_CONCURRENCY,
    min: MIN_QUEUE_CONCURRENCY,
    name: "QUEUE_CONCURRENCY_CAMPAIGN_SCALE",
    raw: Option.getOrUndefined(rawCampaignScaleConcurrency),
  });

  const campaign = yield* parseQueueInteger({
    defaultValue: CAMPAIGN_QUEUE_CONCURRENCY,
    max: MAX_QUEUE_CONCURRENCY,
    min: MIN_QUEUE_CONCURRENCY,
    name: "QUEUE_CONCURRENCY_CAMPAIGN",
    raw: Option.getOrUndefined(rawCampaignConcurrency),
  });

  return {
    concurrency: {
      automation,
      campaign,
      campaignScale,
      transactional,
    },
    listenNotify,
    poolMax,
  };
});

/**
 * Startup validation layer that fails fast on invalid `QUEUE_POOL_MAX`,
 * `QUEUE_LISTEN_NOTIFY`, or `QUEUE_CONCURRENCY_*` values before boot
 * migrations run.
 */
export const QueueConfigFromEnv = Layer.effectDiscard(readQueueConfig);

interface RuntimeBossOptions {
  readonly maintenanceIntervalSeconds?: number;
  readonly registerInstance?: boolean;
  readonly schedule?: boolean;
  readonly supervise?: boolean;
  readonly useListenNotify?: boolean;
}

interface RuntimeBossConstructorOptions {
  readonly db: BossDatabase;
  readonly maintenanceIntervalSeconds: number;
  readonly migrate: false;
  registerInstance?: boolean;
  readonly reindex: false;
  schedule?: boolean;
  supervise?: boolean;
  readonly useListenNotify: boolean;
}

const createRuntimeBossOptions = (
  db: BossDatabase,
  options?: RuntimeBossOptions
) => {
  const resolved: RuntimeBossConstructorOptions = {
    db,
    maintenanceIntervalSeconds:
      options?.maintenanceIntervalSeconds ?? QUEUE_MAINTENANCE_INTERVAL_SECONDS,
    migrate: false,
    reindex: false,
    useListenNotify: options?.useListenNotify ?? DEFAULT_QUEUE_LISTEN_NOTIFY,
  };

  if (options?.registerInstance !== undefined) {
    resolved.registerInstance = options.registerInstance;
  }

  if (options?.schedule !== undefined) {
    resolved.schedule = options.schedule;
  }

  if (options?.supervise !== undefined) {
    resolved.supervise = options.supervise;
  }

  return resolved;
};

const createMigrationBossOptions = (connectionString: string) =>
  ({
    application_name: "mailquilt-queue-migrate",
    bamIntervalSeconds: MIGRATION_BAM_INTERVAL_SECONDS,
    connectionString,
    max: MIGRATION_POOL_MAX,
    migrate: true,
    registerInstance: false,
    reindex: false,
    schedule: false,
    supervise: false,
  }) as const;

export interface BossMigrationLifecycle {
  readonly getBamStatus: PgBoss["getBamStatus"];
  readonly getDb: PgBoss["getDb"];
  readonly isBamWorking: PgBoss["isBamWorking"];
  readonly onBam: (listener: (event: BamEvent) => void) => void;
  readonly onError: (listener: (error: BossErrorEvent) => void) => void;
  readonly start: () => Promise<void>;
  readonly stop: PgBoss["stop"];
}

const hasIncompleteBam = (statuses: readonly BamStatusSummary[]) =>
  statuses.some((entry) => entry.status !== "completed" && entry.count > 0);

const waitForBamDrain = (
  instance: BossMigrationLifecycle,
  getFailure: () => Error | undefined
) =>
  Effect.gen(function* drainBam() {
    let drained = false;

    while (!drained) {
      const failure = getFailure();

      if (failure !== undefined) {
        return yield* Effect.die(failure);
      }

      const statuses = yield* Effect.promise(() => instance.getBamStatus());

      if (
        statuses.some(
          (entry) => String(entry.status) === "rejected" && entry.count > 0
        )
      ) {
        return yield* Effect.die(
          new Error(
            "pg-boss background migration was rejected and cannot drain"
          )
        );
      }

      if (!hasIncompleteBam(statuses) && !instance.isBamWorking()) {
        drained = true;
      } else {
        yield* Effect.tryPromise({
          catch: () => null,
          try: (signal) =>
            sleepMs(BAM_DRAIN_POLL_INTERVAL_MS, undefined, { signal }),
        }).pipe(Effect.ignore);
      }
    }
  });

/**
 * Installs or migrates the `pgboss` schema and drains any queued BAM async
 * index builds with `statement_timeout` and `idle_in_transaction_session_timeout`
 * cleared on every connection in the migration pool, then closes the pool.
 */
export const runPgBossMigration = <T extends BossMigrationLifecycle>(
  create: () => T
) =>
  Effect.gen(function* executeBossMigration() {
    const context = yield* Effect.context<never>();
    const runFork = Effect.runForkWith(context);

    let bamFailure: Error | undefined;

    yield* Effect.acquireUseRelease(
      Effect.promise(async () => {
        const instance = create();

        instance.onError((error) => {
          runFork(logBossError(error));
        });
        instance.onBam((event) => {
          if (event.status === "failed" || event.status === "rejected") {
            bamFailure = new Error(
              `pg-boss background migration "${event.name}" ${event.status}: ${event.error ?? "unknown error"}`
            );
          }
        });

        const db = instance.getDb();

        if (db.setSessionStatements === undefined) {
          throw new Error(
            "pg-boss database adapter does not support setSessionStatements"
          );
        }

        await db.setSessionStatements([
          ...PG_BOSS_MIGRATION_SESSION_STATEMENTS,
        ]);

        return instance;
      }),
      (instance) =>
        Effect.gen(function* startAndDrain() {
          yield* Effect.promise(() => instance.start());
          yield* waitForBamDrain(instance, () => bamFailure);
        }),
      (instance) =>
        Effect.promise(() => instance.stop({ close: true, graceful: false }))
    );
  });

/**
 * Installs or migrates the `pgboss` schema on `DATABASE_DIRECT_URL` (falling
 * back to `DATABASE_URL`) with `statement_timeout` cleared, drains any pending
 * BAM async index builds, and closes its dedicated connection pool afterwards.
 */
export const migratePgBoss = Effect.gen(function* runPgBossMigrate() {
  const url = yield* resolveDirectDatabaseUrl;

  yield* runPgBossMigration(() => {
    const instance = new PgBoss(
      createMigrationBossOptions(Redacted.value(url))
    );

    return {
      getBamStatus: instance.getBamStatus.bind(instance),
      getDb: instance.getDb.bind(instance),
      isBamWorking: instance.isBamWorking.bind(instance),
      onBam: (listener) => {
        instance.on("bam", listener);
      },
      onError: (listener) => {
        instance.on("error", listener);
      },
      start: async () => {
        await instance.start();
      },
      stop: instance.stop.bind(instance),
    };
  });
});

export interface QueueBoss {
  readonly getReindexCommands?: PgBoss["getReindexCommands"];
  readonly insert: PgBoss["insert"];
  readonly markWorkersDrained?: () => void;
  readonly offWork: PgBoss["offWork"];
  readonly schedule: PgBoss["schedule"];
  readonly upsert: PgBoss["upsert"];
  readonly work: PgBoss["work"];
}

export class Boss extends Context.Service<Boss, QueueBoss>()(
  "@repo/runtime-node/Boss"
) {}

export interface BossLifecycle {
  readonly createQueue: PgBoss["createQueue"];
  readonly on: {
    (event: "error", listener: (error: BossErrorEvent) => void): void;
    (event: "warning", listener: (warning: BossWarningEvent) => void): void;
  };
  readonly start: () => Promise<void>;
  readonly stop: PgBoss["stop"];
  readonly updateQueue: PgBoss["updateQueue"];
}

const toUpdateQueueOptions = (
  options:
    | (typeof TRANSACTIONAL_QUEUE_OPTIONS & { readonly notify: boolean })
    | (typeof AUTOMATION_QUEUE_OPTIONS & { readonly notify: boolean })
    | (typeof CAMPAIGN_SCALE_QUEUE_OPTIONS & { readonly notify: boolean })
    | (typeof CAMPAIGN_QUEUE_OPTIONS & { readonly notify: boolean })
    | (typeof WEBHOOK_FEEDBACK_QUEUE_OPTIONS & { readonly notify: boolean })
    | (typeof OUTBOUND_WEBHOOKS_QUEUE_OPTIONS & { readonly notify: boolean })
    | (typeof PROVIDER_SUPPRESSION_SYNC_QUEUE_OPTIONS & {
        readonly notify: boolean;
      })
    | (typeof POLL_SES_HEALTH_QUEUE_OPTIONS & { readonly notify: boolean })
    | (typeof SES_HEALTH_SCHEDULER_QUEUE_OPTIONS & { readonly notify: boolean })
    | (typeof POLL_SMTP_BOUNCES_QUEUE_OPTIONS & { readonly notify: boolean })
    | (typeof SMTP_BOUNCE_SCHEDULER_QUEUE_OPTIONS & {
        readonly notify: boolean;
      })
    | (typeof PRUNE_SNS_MESSAGES_QUEUE_OPTIONS & { readonly notify: boolean })
    | (typeof MAINTENANCE_QUEUE_OPTIONS & { readonly notify: boolean })
    | (typeof RUN_SUNSET_POLICIES_QUEUE_OPTIONS & { readonly notify: boolean })
    | (typeof RUN_SUNSET_POLICY_ORG_QUEUE_OPTIONS & {
        readonly notify: boolean;
      })
    | (typeof PURGE_ORGANIZATION_QUEUE_OPTIONS & {
        readonly notify: boolean;
      })
) => {
  if (!("policy" in options)) {
    return options;
  }

  const base = {
    deleteAfterSeconds: options.deleteAfterSeconds,
    heartbeatSeconds: options.heartbeatSeconds,
    notify: options.notify,
    retryBackoff: options.retryBackoff,
    retryDelay: options.retryDelay,
    retryDelayMax: options.retryDelayMax,
    retryLimit: options.retryLimit,
  };

  if ("expireInSeconds" in options) {
    return {
      ...base,
      expireInSeconds: options.expireInSeconds,
    };
  }

  return base;
};

export const acquireBoss = <T extends BossLifecycle>(
  create: () => T,
  options?: {
    readonly enqueueOnly?: boolean;
    readonly listenNotify?: boolean;
    readonly workersDrained?: { value: boolean };
  }
) =>
  Effect.gen(function* setupBoss() {
    const context = yield* Effect.context<never>();
    const runFork = Effect.runForkWith(context);
    const enqueueOnly = options?.enqueueOnly ?? false;
    const listenNotify = options?.listenNotify ?? DEFAULT_QUEUE_LISTEN_NOTIFY;
    const workersDrained = options?.workersDrained ?? { value: false };

    const boss = yield* Effect.acquireRelease(
      Effect.promise(async () => {
        const instance = create();

        instance.on("error", (error) => {
          runFork(logBossError(error));
        });
        instance.on("warning", (warning) => {
          runFork(logBossWarning(warning));
        });

        await instance.start();

        return instance;
      }),
      (instance) =>
        Effect.promise(() =>
          instance.stop(
            workersDrained.value
              ? { graceful: false }
              : {
                  graceful: true,
                  timeout: enqueueOnly
                    ? ENQUEUE_ONLY_BOSS_STOP_TIMEOUT_MS
                    : BOSS_STOP_TIMEOUT_MS,
                }
          )
        )
    );

    yield* Effect.forEach(
      [
        [
          TRANSACTIONAL_QUEUE,
          { ...TRANSACTIONAL_QUEUE_OPTIONS, notify: listenNotify },
        ],
        [
          AUTOMATION_QUEUE,
          { ...AUTOMATION_QUEUE_OPTIONS, notify: listenNotify },
        ],
        [
          CAMPAIGN_SCALE_QUEUE,
          { ...CAMPAIGN_SCALE_QUEUE_OPTIONS, notify: listenNotify },
        ],
        [CAMPAIGN_QUEUE, { ...CAMPAIGN_QUEUE_OPTIONS, notify: listenNotify }],
        [
          WEBHOOK_FEEDBACK_QUEUE,
          { ...WEBHOOK_FEEDBACK_QUEUE_OPTIONS, notify: listenNotify },
        ],
        [
          OUTBOUND_WEBHOOKS_QUEUE,
          { ...OUTBOUND_WEBHOOKS_QUEUE_OPTIONS, notify: listenNotify },
        ],
        [
          PROVIDER_SUPPRESSION_SYNC_QUEUE,
          { ...PROVIDER_SUPPRESSION_SYNC_QUEUE_OPTIONS, notify: listenNotify },
        ],
        [
          POLL_SES_HEALTH_QUEUE,
          { ...POLL_SES_HEALTH_QUEUE_OPTIONS, notify: listenNotify },
        ],
        [
          SES_HEALTH_SCHEDULER_QUEUE,
          { ...SES_HEALTH_SCHEDULER_QUEUE_OPTIONS, notify: listenNotify },
        ],
        [
          POLL_SMTP_BOUNCES_QUEUE,
          { ...POLL_SMTP_BOUNCES_QUEUE_OPTIONS, notify: listenNotify },
        ],
        [
          SMTP_BOUNCE_SCHEDULER_QUEUE,
          { ...SMTP_BOUNCE_SCHEDULER_QUEUE_OPTIONS, notify: listenNotify },
        ],
        [
          PRUNE_SNS_MESSAGES_QUEUE,
          { ...PRUNE_SNS_MESSAGES_QUEUE_OPTIONS, notify: listenNotify },
        ],
        [
          LEGACY_MESSAGES_QUEUE,
          { ...CAMPAIGN_QUEUE_OPTIONS, notify: listenNotify },
        ],
        [
          MAINTENANCE_QUEUE,
          { ...MAINTENANCE_QUEUE_OPTIONS, notify: listenNotify },
        ],
        [
          RUN_SUNSET_POLICIES_QUEUE,
          { ...RUN_SUNSET_POLICIES_QUEUE_OPTIONS, notify: listenNotify },
        ],
        [
          RUN_SUNSET_POLICY_ORG_QUEUE,
          { ...RUN_SUNSET_POLICY_ORG_QUEUE_OPTIONS, notify: listenNotify },
        ],
        [
          PURGE_ORGANIZATION_QUEUE,
          { ...PURGE_ORGANIZATION_QUEUE_OPTIONS, notify: listenNotify },
        ],
      ] as const,
      ([name, queueOptions]) => {
        const createQueue = Effect.promise(() =>
          boss.createQueue(name, queueOptions)
        );

        return enqueueOnly
          ? createQueue
          : createQueue.pipe(
              Effect.andThen(
                Effect.promise(() =>
                  boss.updateQueue(name, toUpdateQueueOptions(queueOptions))
                )
              )
            );
      },
      { concurrency: "unbounded", discard: true }
    );

    return boss;
  });

const createBossSqlOptions = (options: {
  readonly directUrl: Option.Option<Redacted.Redacted<string>>;
  readonly poolMax: number;
  readonly prepare: boolean;
  readonly url: Redacted.Redacted<string>;
}) => ({
  connection: { application_name: "mailquilt-queue" },
  connectionTimeout: SQL_CONNECTION_TIMEOUT_SECONDS,
  idleTimeout: SQL_IDLE_TIMEOUT_SECONDS,
  max: options.poolMax,
  prepare: Option.isSome(options.directUrl) ? true : options.prepare,
  url: Redacted.value(
    Option.isSome(options.directUrl) ? options.directUrl.value : options.url
  ),
});

const splitSqlStatements = (script: string) => {
  const statements: string[] = [];
  let start = 0;
  let inSingleQuote = false;
  let inDollarQuote = false;

  for (let index = 0; index < script.length; index += 1) {
    const ch = script[index];

    if (inDollarQuote) {
      if (ch === "$" && script[index + 1] === "$") {
        inDollarQuote = false;
        index += 1;
      }

      continue;
    }

    if (inSingleQuote) {
      if (ch === "'") {
        if (script[index + 1] === "'") {
          index += 1;
        } else {
          inSingleQuote = false;
        }
      }

      continue;
    }

    if (ch === "'") {
      inSingleQuote = true;
      continue;
    }

    if (ch === "$" && script[index + 1] === "$") {
      inDollarQuote = true;
      index += 1;
      continue;
    }

    if (ch === ";") {
      const stmt = script.slice(start, index).trim();

      if (stmt.length > 0) {
        statements.push(stmt);
      }

      start = index + 1;
    }
  }

  const tail = script.slice(start).trim();

  if (tail.length > 0) {
    statements.push(tail);
  }

  return statements;
};

const runUnpreparedStatements = (
  sql: SqlClient.SqlClient,
  statements: readonly string[]
) =>
  Effect.gen(function* executeSequentialStatements() {
    const allRows: unknown[] = [];

    for (const statement of statements) {
      const rows = yield* sql.unsafe(statement).unprepared;

      for (const row of rows) {
        allRows.push(row);
      }
    }

    return allRows;
  });

const createSqlClientBossDb = (
  sql: SqlClient.SqlClient,
  context: Context.Context<never>
) =>
  ({
    executeSql: (text: string, values?: unknown[]) => {
      const hasValues = values !== undefined && values.length > 0;

      if (!hasValues) {
        const statements = splitSqlStatements(text);

        if (statements.length > 1) {
          const first = statements[0]?.toUpperCase();
          const last = statements.at(-1)?.toUpperCase();

          const operation =
            first === "BEGIN" && last === "COMMIT"
              ? sql.withTransaction(
                  runUnpreparedStatements(sql, statements.slice(1, -1))
                )
              : runUnpreparedStatements(sql, statements);

          return Effect.runPromiseWith(context)(operation).then((rows) => ({
            rows,
          }));
        }
      }

      return Effect.runPromiseWith(context)(sql.unsafe(text, values)).then(
        (rows) => ({
          rows: [...rows],
        })
      );
    },
  }) satisfies BossDatabase;

const makeBossLive = (options?: { readonly enqueueOnly?: boolean }) => {
  const enqueueOnly = options?.enqueueOnly ?? false;

  return Layer.effect(
    Boss,
    Effect.gen(function* startBoss() {
      const { listenNotify, poolMax } = yield* readQueueConfig;

      let db: BossDatabase;

      if (enqueueOnly) {
        const sql = yield* SqlClient.SqlClient;

        const baseContext = Context.omit(Scope.Scope)(
          yield* Effect.context<never>()
        );

        db = createSqlClientBossDb(sql, baseContext);
      } else {
        const directUrl = yield* readDatabaseDirectUrl;
        const prepare = yield* readDatabasePrepare;

        const url = Option.isSome(directUrl)
          ? directUrl.value
          : yield* Config.Redacted("DATABASE_URL");

        const sqlOptions = createBossSqlOptions({
          directUrl,
          poolMax,
          prepare,
          url,
        });

        const sql = yield* Effect.acquireRelease(
          Effect.sync(() => new SQL(sqlOptions)),
          (client) =>
            Effect.promise(() =>
              client.close({ timeout: SQL_CLOSE_TIMEOUT_SECONDS })
            ).pipe(Effect.ignore)
        );

        db = fromBunSql(sql);
      }

      const runtimeOptions = enqueueOnly
        ? createRuntimeBossOptions(db, {
            registerInstance: false,
            schedule: false,
            supervise: false,
            useListenNotify: false,
          })
        : createRuntimeBossOptions(db, {
            useListenNotify: listenNotify,
          });

      const workersDrained = { value: false };

      return yield* acquireBoss(
        () => {
          const instance = new PgBoss(runtimeOptions);

          return {
            createQueue: instance.createQueue.bind(instance),
            getReindexCommands: instance.getReindexCommands.bind(instance),
            insert: instance.insert.bind(instance),
            markWorkersDrained: () => {
              workersDrained.value = true;
            },
            offWork: instance.offWork.bind(instance),
            on: instance.on.bind(instance),
            schedule: instance.schedule.bind(instance),
            start: async () => {
              await instance.start();
            },
            stop: instance.stop.bind(instance),
            updateQueue: instance.updateQueue.bind(instance),
            upsert: instance.upsert.bind(instance),
            work: instance.work.bind(instance),
          };
        },
        { enqueueOnly, listenNotify, workersDrained }
      );
    })
  );
};

interface QueueJobPayload {
  readonly data: typeof QueueMessageSchema.Encoded;
  group?: { readonly id: string };
  priority?: number;
  singletonKey?: string;
  singletonSeconds?: number;
  startAfter?: Date;
}

const queueFor = (
  message: QueueMessage,
  resolveLane: (
    organizationId: OrganizationId
  ) => Effect.Effect<CampaignDispatchLane>
) => {
  if (
    message._tag === "SendTransactionalMessage" ||
    message._tag === "SendConfirmationEmail"
  ) {
    return Effect.succeed(TRANSACTIONAL_QUEUE);
  }

  if (message._tag === "AdvanceAutomationRun") {
    return Effect.succeed(AUTOMATION_QUEUE);
  }

  if (
    message._tag === "ProcessProviderFeedback" ||
    message._tag === "SyncSesTenantSuppressions"
  ) {
    return Effect.succeed(WEBHOOK_FEEDBACK_QUEUE);
  }

  if (message._tag === "DeliverOutboundWebhook") {
    return Effect.succeed(OUTBOUND_WEBHOOKS_QUEUE);
  }

  if (message._tag === "SyncProviderSuppression") {
    return Effect.succeed(PROVIDER_SUPPRESSION_SYNC_QUEUE);
  }

  if (message._tag === "PollSesAccountHealth") {
    return Effect.succeed(POLL_SES_HEALTH_QUEUE);
  }

  if (message._tag === "PollSmtpBounceMailbox") {
    return Effect.succeed(POLL_SMTP_BOUNCES_QUEUE);
  }

  if (message._tag === "RunSunsetPolicyForOrganization") {
    return Effect.succeed(RUN_SUNSET_POLICY_ORG_QUEUE);
  }

  if (message._tag === "PurgeOrganization") {
    return Effect.succeed(PURGE_ORGANIZATION_QUEUE);
  }

  if (
    message._tag === "SendCampaignBatch" ||
    message._tag === "PrepareCampaignSnapshot"
  ) {
    if (message.lane === "scale") {
      return Effect.succeed(CAMPAIGN_SCALE_QUEUE);
    }

    if (message.lane === "standard") {
      return Effect.succeed(CAMPAIGN_QUEUE);
    }

    return Effect.map(resolveLane(message.organizationId), (lane) =>
      lane === "scale" ? CAMPAIGN_SCALE_QUEUE : CAMPAIGN_QUEUE
    );
  }

  if (
    message._tag === "StartScheduledCampaign" ||
    message._tag === "EvaluateCampaignAbTest" ||
    message._tag === "EvaluateCampaignSample" ||
    message._tag === "AdvanceCampaignWarmup"
  ) {
    return Effect.map(resolveLane(message.organizationId), (lane) =>
      lane === "scale" ? CAMPAIGN_SCALE_QUEUE : CAMPAIGN_QUEUE
    );
  }

  return Effect.succeed(CAMPAIGN_QUEUE);
};

interface Job {
  readonly message: QueueMessage;
  readonly startAfter?: Date;
}

export const PgBossQueueLive = Layer.effectContext(
  Effect.gen(function* pgBossQueue() {
    const boss = yield* Boss;
    const sql = yield* SqlClient.SqlClient;

    const layerLaneResolver = yield* Effect.serviceOption(
      CampaignDispatchLaneResolver
    );

    const insert = (jobs: readonly Job[]) =>
      Effect.gen(function* insertJobs() {
        if (jobs.length === 0) {
          return;
        }

        const callLaneResolver = yield* Effect.serviceOption(
          CampaignDispatchLaneResolver
        );

        const activeResolver = Option.isSome(callLaneResolver)
          ? callLaneResolver
          : layerLaneResolver;

        const resolveLane = (organizationId: OrganizationId) =>
          Option.match(activeResolver, {
            onNone: () => Effect.succeed("standard" as const),
            onSome: (resolver) => resolver.laneFor(organizationId),
          });

        const encoded = yield* pipe(
          jobs,
          Effect.forEach(({ message, startAfter }) =>
            Effect.gen(function* encodeAndRoute() {
              const data = yield* encodeMessage(message);
              const queue = yield* queueFor(message, resolveLane);

              const payload: QueueJobPayload = {
                data,
                group: { id: message.organizationId },
              };

              if (
                message._tag === "SendConfirmationEmail" &&
                message.bulk === true
              ) {
                payload.priority = BULK_CONFIRMATION_PRIORITY;
              }

              if (
                message._tag === "PollSmtpBounceMailbox" ||
                message._tag === "PollSesAccountHealth"
              ) {
                payload.singletonKey = message.providerConnectionId;
              }

              if (
                message._tag === "RunSunsetPolicyForOrganization" ||
                message._tag === "PurgeOrganization"
              ) {
                payload.singletonKey = message.organizationId;
              }

              if (message._tag === "EvaluateCampaignAbTest") {
                payload.singletonKey = `ab-eval:${message.campaignId}:${DateTime.formatIso(message.evaluateAt)}`;
              }

              if (message._tag === "EvaluateCampaignSample") {
                payload.singletonKey = `sample-eval:${message.campaignId}:${DateTime.formatIso(message.evaluateAt)}`;
              }

              if (message._tag === "AdvanceCampaignWarmup") {
                payload.singletonKey = `${message.campaignId}:${message.expectedDay}:${DateTime.formatIso(message.sliceAt)}`;
              }

              if (startAfter !== undefined) {
                payload.startAfter = startAfter;
              }

              const upsert =
                message._tag === "EvaluateCampaignAbTest" ||
                message._tag === "EvaluateCampaignSample" ||
                message._tag === "AdvanceCampaignWarmup";

              return {
                payload,
                queue,
                upsert,
              };
            })
          )
        );

        // WARNING: the fiber's context holds an open transaction's connection; pg-boss's statement must run with it to join that transaction.
        const context = yield* Effect.context<never>();

        const db = {
          executeSql: (text: string, values?: unknown[]) =>
            Effect.runPromiseWith(context)(sql.unsafe(text, values)).then(
              (rows) => ({ rows: [...rows] })
            ),
        };

        const queuesToInsert = [
          TRANSACTIONAL_QUEUE,
          AUTOMATION_QUEUE,
          CAMPAIGN_SCALE_QUEUE,
          CAMPAIGN_QUEUE,
          WEBHOOK_FEEDBACK_QUEUE,
          OUTBOUND_WEBHOOKS_QUEUE,
          PROVIDER_SUPPRESSION_SYNC_QUEUE,
          POLL_SES_HEALTH_QUEUE,
          POLL_SMTP_BOUNCES_QUEUE,
          RUN_SUNSET_POLICY_ORG_QUEUE,
          PURGE_ORGANIZATION_QUEUE,
        ] as const;

        for (const queueName of queuesToInsert) {
          const matching = encoded.filter((entry) => entry.queue === queueName);

          const payloads = matching
            .filter((entry) => !entry.upsert)
            .map((entry) => entry.payload);

          for (
            let offset = 0;
            offset < payloads.length;
            offset += QUEUE_INSERT_CHUNK_SIZE
          ) {
            const chunk = payloads.slice(
              offset,
              offset + QUEUE_INSERT_CHUNK_SIZE
            );

            yield* Effect.promise(() => boss.insert(queueName, chunk, { db }));
          }

          for (const entry of matching) {
            if (!entry.upsert) {
              continue;
            }

            const { data, group, singletonKey, startAfter } = entry.payload;
            const upsertOptions: UpdateOptions = { db };

            if (group !== undefined) {
              upsertOptions.group = group;
            }

            if (singletonKey !== undefined) {
              upsertOptions.singletonKey = singletonKey;
            }

            if (startAfter !== undefined) {
              upsertOptions.startAfter = startAfter;
            }

            yield* Effect.promise(() =>
              boss.upsert(queueName, data, upsertOptions)
            );
          }
        }
      }).pipe(Effect.orDie);

    return Context.make(Queue, {
      enqueue: (messages) => insert(messages.map((message) => ({ message }))),
    }).pipe(
      Context.add(Scheduler, {
        schedule: (message, at) =>
          insert([{ message, startAfter: DateTime.toDateUtc(at) }]),
        scheduleMany: (entries) =>
          insert(
            entries.map(({ at, message }) => ({
              message,
              startAfter: DateTime.toDateUtc(at),
            }))
          ),
      })
    );
  })
);

/**
 * Builds the pg-boss `Queue` and `Scheduler` layer. Set `enqueueOnly: true`
 * for `MAILQUILT_RUNTIME_MODE=api` replicas so pg-boss skips `LISTEN`,
 * supervision, scheduling, instance registration, and `updateQueue`.
 */
export const makePgBossLive = (options?: { readonly enqueueOnly?: boolean }) =>
  PgBossQueueLive.pipe(Layer.provideMerge(makeBossLive(options)));

/**
 * pg-boss, and the Queue and Scheduler on it: a scheduled message is a job
 * that starts after its time (ADR 0017). Needs the app's `SqlClient`, so
 * queued messages join its transactions.
 */
export const PgBossLive = makePgBossLive();

type WorkerPorts =
  | AddressVerifier
  | Automations
  | BillingAccounts
  | Campaigns
  | Confirmations
  | ContactEventPartitions
  | ContactEvents
  | ContactImports
  | DeliveryEventPartitions
  | DeliveryFeedback
  | DeploymentMode
  | Dns.Dns
  | EventRetention
  | ImapClient
  | IncomingWebhooks
  | Integrations
  | LettermintProvider
  | MailgunProvider
  | OnboardingEmails
  | OperationalRetention
  | OperatorPostalAddress
  | Organizations
  | PostmarkProvider
  | ProviderConnections
  | ProviderSetupSessions
  | PublicPagesUrl
  | PublicUrl
  | Queue
  | Scheduler
  | SecurityEvents
  | SecurityLogRetention
  | SendGridProvider
  | SendingDomains
  | SesProvider
  | SignedTokens
  | SmtpBounceMailboxes
  | SmtpProvider
  | Storage
  | SystemMailer
  | TransactionalMessages;

export interface NodeQueueJob {
  readonly data: unknown;
  readonly id: string;
  readonly retryCount: number;
}

const classifyQueueJobOutcome = (exit: Exit.Exit<unknown, unknown>) => {
  if (Exit.isSuccess(exit)) {
    return "completed" as const;
  }

  if (Cause.hasInterruptsOnly(exit.cause)) {
    return "interrupted" as const;
  }

  if (isDeferred(exit.cause)) {
    return "deferred" as const;
  }

  return "failed" as const;
};

const withQueueJobMetrics = <A, E, R>(
  queueName: string,
  effect: Effect.Effect<A, E, R>
) =>
  Effect.suspend(() => {
    const startedAt = performance.now();

    return effect.pipe(
      Effect.onExit((exit) =>
        recordQueueJobMetrics({
          durationMs: Math.max(0, performance.now() - startedAt),
          outcome: classifyQueueJobOutcome(exit),
          queue: queueName,
        })
      )
    );
  });

const consumeQueueJob = (job: NodeQueueJob, queueName: string) => {
  const attempt = job.retryCount + 1;

  return decodeMessage(job.data).pipe(
    Effect.matchEffect({
      onFailure: (error) =>
        recordQueueJobMetrics({
          durationMs: 0,
          outcome: "failed",
          queue: queueName,
        }).pipe(
          Effect.andThen(
            Effect.logError(
              "A queue message didn't decode; it was dropped"
            ).pipe(
              Effect.annotateLogs({
                attempt,
                jobId: job.id,
                queue: queueName,
                reason: scrubLogText(error.message),
              })
            )
          )
        ),
      onSuccess: (decoded) =>
        withQueueJobMetrics(
          queueName,
          handleQueueMessage(decoded, attempt).pipe(
            Effect.tapCause((cause) => {
              const annotations = {
                attempt,
                jobId: job.id,
                messageType: decoded._tag,
                organizationId: decoded.organizationId,
                queue: queueName,
                reason: failureReason(cause),
              };

              if (Cause.hasInterruptsOnly(cause)) {
                return Effect.logWarning(
                  "A queue message was interrupted; pg-boss will deliver it again"
                ).pipe(Effect.annotateLogs(annotations));
              }

              if (isDeferred(cause)) {
                return Effect.logWarning(
                  "A queue message was deferred; pg-boss will deliver it again"
                ).pipe(Effect.annotateLogs(annotations));
              }

              return Effect.logError(
                "A queue message failed; pg-boss will deliver it again"
              ).pipe(Effect.annotateLogs(annotations));
            }),
            Effect.onInterrupt(() =>
              Effect.logWarning(
                "A queue message was interrupted; pg-boss will deliver it again"
              ).pipe(
                Effect.annotateLogs({
                  attempt,
                  jobId: job.id,
                  messageType: decoded._tag,
                  organizationId: decoded.organizationId,
                  queue: queueName,
                })
              )
            )
          )
        ),
    })
  );
};

/**
 * Does the work each job from pg-boss asks for. A message that doesn't decode
 * never will, so it's logged and resolved (dropped) without retrying. A job
 * whose work fails is logged with structured context and fails so pg-boss
 * retries it.
 */
export const consumeQueueJobs = (
  jobs: readonly NodeQueueJob[],
  queueName: string = CAMPAIGN_QUEUE
) =>
  Effect.forEach(jobs, (job) => consumeQueueJob(job, queueName), {
    discard: true,
  });

const runMaintenanceTask = <A, E, R>(
  task: string,
  jobId: string,
  effect: Effect.Effect<A, E, R>
) =>
  Effect.exit(
    effect.pipe(
      Effect.onInterrupt(() =>
        Effect.logWarning("A maintenance job was interrupted").pipe(
          Effect.annotateLogs({
            jobId,
            queue: MAINTENANCE_QUEUE,
            task,
          })
        )
      )
    )
  ).pipe(
    Effect.flatMap((exit) => {
      if (Exit.isSuccess(exit)) {
        return Effect.succeed(Option.none<Cause.Cause<E>>());
      }

      if (Cause.hasInterruptsOnly(exit.cause)) {
        return Effect.failCause(exit.cause);
      }

      return Effect.logError("A maintenance task failed").pipe(
        Effect.annotateLogs({
          jobId,
          queue: MAINTENANCE_QUEUE,
          reason: failureReason(exit.cause),
          task,
        }),
        Effect.as(Option.some(exit.cause))
      );
    })
  );

const closeSqlOnAbort = (client: SQL) => () => {
  client.close({ timeout: 0 }).catch(Fn.constVoid);
};

const runReindexStatement = (
  client: SQL,
  execute: () => Promise<void>,
  signal: AbortSignal
) => {
  const onAbort = closeSqlOnAbort(client);

  if (signal.aborted) {
    onAbort();

    return Promise.reject(
      signal.reason instanceof Error
        ? signal.reason
        : new Error("REINDEX aborted")
    );
  }

  signal.addEventListener("abort", onAbort, { once: true });

  return execute().finally(() => {
    signal.removeEventListener("abort", onAbort);
  });
};

/**
 * Queries `pg-boss` for bloated job indexes (and stale `*_ccnew` stubs) and
 * executes its `REINDEX INDEX CONCURRENTLY` maintenance statements out-of-band
 * on a short-lived non-transactional Postgres connection with
 * `statement_timeout = 0` and a bounded `lock_timeout`. Per-statement failures
 * (such as a busy lock) are logged and skipped without blocking other rebuilds
 * or failing daily maintenance.
 */
export const reindexPgBossIndexes = (options: {
  readonly force?: boolean;
  readonly getReindexCommands: PgBoss["getReindexCommands"];
  readonly jobId?: string;
  readonly lockTimeout?: string;
  readonly maxIndexBytes?: number;
  readonly prepare?: boolean;
  readonly url: string;
}) =>
  Effect.gen(function* runPgBossReindex() {
    const reindexOptions = {
      force: options.force ?? false,
      maxIndexBytes: options.maxIndexBytes ?? PG_BOSS_REINDEX_MAX_INDEX_BYTES,
    };

    const commands = yield* Effect.tryPromise({
      catch: (cause) =>
        cause instanceof Error ? cause : new Error(String(cause)),
      try: () => options.getReindexCommands(reindexOptions),
    });

    if (commands.length === 0) {
      return { executed: 0, failed: 0 };
    }

    const lockTimeout = options.lockTimeout ?? PG_BOSS_REINDEX_LOCK_TIMEOUT;

    return yield* Effect.acquireUseRelease(
      Effect.sync(
        () =>
          new SQL({
            connection: { application_name: "mailquilt-queue-reindex" },
            connectionTimeout: SQL_CONNECTION_TIMEOUT_SECONDS,
            idleTimeout: SQL_IDLE_TIMEOUT_SECONDS,
            max: 1,
            prepare: options.prepare ?? true,
            url: options.url,
          })
      ),
      (client) =>
        Effect.acquireUseRelease(
          Effect.tryPromise({
            catch: (cause) =>
              cause instanceof Error ? cause : new Error(String(cause)),
            try: () => client.reserve(),
          }),
          (reserved) =>
            Effect.gen(function* executeReindexCommands() {
              // WARNING: bound statement_timeout below MAINTENANCE_EXPIRES_IN_SECONDS so a stalled REINDEX INDEX CONCURRENTLY never outlives pg-boss's job deadline, while lock_timeout fails fast if a lock is busy.
              yield* Effect.tryPromise({
                catch: (cause) =>
                  cause instanceof Error ? cause : new Error(String(cause)),
                try: () =>
                  reserved.unsafe(
                    "SELECT set_config('statement_timeout', $1, false)",
                    [PG_BOSS_REINDEX_STATEMENT_TIMEOUT]
                  ),
              });

              yield* Effect.tryPromise({
                catch: (cause) =>
                  cause instanceof Error ? cause : new Error(String(cause)),
                try: () =>
                  reserved.unsafe(
                    "SET idle_in_transaction_session_timeout = 0"
                  ),
              });

              yield* Effect.tryPromise({
                catch: (cause) =>
                  cause instanceof Error ? cause : new Error(String(cause)),
                try: () =>
                  reserved.unsafe(
                    "SELECT set_config('lock_timeout', $1, false)",
                    [lockTimeout]
                  ),
              });

              let executed = 0;
              let failed = 0;

              for (const command of commands) {
                const exit = yield* Effect.exit(
                  Effect.tryPromise({
                    catch: (cause) =>
                      cause instanceof Error ? cause : new Error(String(cause)),
                    try: (signal) =>
                      runReindexStatement(
                        client,
                        () => reserved.unsafe(command).then(Fn.constVoid),
                        signal
                      ),
                  })
                );

                if (Exit.isSuccess(exit)) {
                  executed += 1;
                } else if (Cause.hasInterruptsOnly(exit.cause)) {
                  return yield* Effect.failCause(exit.cause);
                } else {
                  failed += 1;

                  let logged = Effect.logWarning(
                    "Skipped pg-boss index maintenance statement"
                  ).pipe(
                    Effect.annotateLogs({
                      queue: MAINTENANCE_QUEUE,
                      reason: failureReason(exit.cause),
                      task: "reindexPgBossIndexes",
                    })
                  );

                  if (options.jobId !== undefined) {
                    logged = Effect.annotateLogs(
                      logged,
                      "jobId",
                      options.jobId
                    );
                  }

                  yield* logged;
                }
              }

              return { executed, failed };
            }),
          (reserved) =>
            Effect.try(() => {
              reserved.release();
            }).pipe(Effect.ignore)
        ),
      (client) =>
        Effect.promise(() =>
          client.close({ timeout: SQL_CLOSE_TIMEOUT_SECONDS })
        ).pipe(Effect.ignore)
    );
  });

export const maintainPgBossIndexes = (jobId: string) =>
  Effect.gen(function* runOutOfBandReindex() {
    const boss = yield* Effect.serviceOption(Boss);

    if (Option.isNone(boss) || boss.value.getReindexCommands === undefined) {
      return;
    }

    const target = yield* Effect.gen(function* resolveReindexTarget() {
      const directUrl = yield* readDatabaseDirectUrl;
      const prepare = yield* readDatabasePrepare;

      const url = Option.isSome(directUrl)
        ? directUrl.value
        : yield* Config.Redacted("DATABASE_URL");

      return {
        prepare: Option.isSome(directUrl) ? true : prepare,
        url,
      };
    }).pipe(
      Effect.map(Option.some),
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.failCause(cause)
          : Effect.succeed(Option.none())
      )
    );

    if (Option.isNone(target)) {
      return;
    }

    const exit = yield* Effect.exit(
      reindexPgBossIndexes({
        getReindexCommands: boss.value.getReindexCommands,
        jobId,
        prepare: target.value.prepare,
        url: Redacted.value(target.value.url),
      }).pipe(
        Effect.onInterrupt(() =>
          Effect.logWarning("A maintenance job was interrupted").pipe(
            Effect.annotateLogs({
              jobId,
              queue: MAINTENANCE_QUEUE,
              task: "reindexPgBossIndexes",
            })
          )
        )
      )
    );

    if (Exit.isSuccess(exit)) {
      return;
    }

    if (Cause.hasInterruptsOnly(exit.cause)) {
      return yield* Effect.failCause(exit.cause);
    }

    yield* Effect.logWarning("pg-boss index maintenance failed").pipe(
      Effect.annotateLogs({
        jobId,
        queue: MAINTENANCE_QUEUE,
        reason: failureReason(exit.cause),
        task: "reindexPgBossIndexes",
      })
    );
  });

/**
 * Runs daily maintenance tasks independently so a failure in one does not skip
 * the other. Each failure is logged with scrubbed details, and the job fails
 * if either task failed so pg-boss retries it.
 */
export const runMaintenanceJob = (jobId: string) =>
  Effect.gen(function* runMaintenance() {
    const partitionsFailure = yield* runMaintenanceTask(
      "maintainDeliveryEventPartitions",
      jobId,
      maintainDeliveryEventPartitions
    );

    const contactEventPartitionsFailure = yield* runMaintenanceTask(
      "maintainContactEventPartitions",
      jobId,
      maintainContactEventPartitions
    );

    const campaignRecipientsFailure = yield* runMaintenanceTask(
      "pruneExpiredCampaignRecipients",
      jobId,
      pruneExpiredCampaignRecipients
    );

    const operationalRetentionFailure = yield* runMaintenanceTask(
      "pruneOperationalRetention",
      jobId,
      pruneOperationalRetention()
    );

    const idempotencyKeysFailure = yield* runMaintenanceTask(
      "pruneExpiredContactEventIdempotencyKeys",
      jobId,
      pruneExpiredContactEventIdempotencyKeys
    );

    const pruneFailure = yield* runMaintenanceTask(
      "pruneExpiredSecurityEvents",
      jobId,
      pruneExpiredSecurityEvents
    );

    const abandonedImportsFailure = yield* runMaintenanceTask(
      "pruneAbandonedContactImports",
      jobId,
      pruneAbandonedContactImports
    );

    const setupSessionsFailure = yield* runMaintenanceTask(
      "pruneExpiredSetupSessions",
      jobId,
      pruneExpiredSetupSessions
    );

    const transactionalKeysFailure = yield* runMaintenanceTask(
      "pruneExpiredTransactionalIdempotencyKeys",
      jobId,
      pruneExpiredTransactionalIdempotencyKeys
    );

    const transactionalBodyRedactionFailure = yield* runMaintenanceTask(
      "redactExpiredTransactionalBodies",
      jobId,
      redactExpiredTransactionalBodies
    );

    const webhookSamplesFailure = yield* runMaintenanceTask(
      "pruneExpiredIncomingWebhookSamples",
      jobId,
      pruneExpiredIncomingWebhookSamples
    );

    const webhookDeliveriesFailure = yield* runMaintenanceTask(
      "pruneOverflowIncomingWebhookDeliveries",
      jobId,
      pruneOverflowIncomingWebhookDeliveries
    );

    const snsMessagesFailure = yield* runMaintenanceTask(
      "pruneExpiredSnsMessages",
      jobId,
      pruneExpiredSnsMessages
    );

    const rateLimiter = yield* Effect.serviceOption(RateLimiter);

    const rateLimitsFailure = Option.isSome(rateLimiter)
      ? yield* runMaintenanceTask(
          "pruneExpiredRateLimits",
          jobId,
          pruneExpiredRateLimits.pipe(
            Effect.provideService(RateLimiter, rateLimiter.value)
          )
        )
      : Option.none();

    const billingLifecycleFailure = yield* runMaintenanceTask(
      "maintainBillingLifecycle",
      jobId,
      maintainBillingLifecycle
    );

    const tombstonedOrganizationPurgesFailure = yield* runMaintenanceTask(
      "dispatchTombstonedOrganizationPurges",
      jobId,
      dispatchTombstonedOrganizationPurges
    );

    const onboardingLifecycleFailure = yield* runMaintenanceTask(
      "maintainOnboardingLifecycleEmails",
      jobId,
      maintainOnboardingLifecycleEmails
    );

    // WARNING: out-of-band pg-boss index maintenance is fail-open so a busy lock never blocks or retries normal daily maintenance.
    yield* maintainPgBossIndexes(jobId);

    // WARNING: telemetry heartbeat is strictly fail-open so an unreachable PostHog endpoint never fails or retries daily maintenance.
    yield* sendTelemetryHeartbeat;

    if (Option.isSome(partitionsFailure)) {
      return yield* Effect.failCause(partitionsFailure.value);
    }

    if (Option.isSome(contactEventPartitionsFailure)) {
      return yield* Effect.failCause(contactEventPartitionsFailure.value);
    }

    if (Option.isSome(campaignRecipientsFailure)) {
      return yield* Effect.failCause(campaignRecipientsFailure.value);
    }

    if (Option.isSome(operationalRetentionFailure)) {
      return yield* Effect.failCause(operationalRetentionFailure.value);
    }

    if (Option.isSome(idempotencyKeysFailure)) {
      return yield* Effect.failCause(idempotencyKeysFailure.value);
    }

    if (Option.isSome(pruneFailure)) {
      return yield* Effect.failCause(pruneFailure.value);
    }

    if (Option.isSome(abandonedImportsFailure)) {
      return yield* Effect.failCause(abandonedImportsFailure.value);
    }

    if (Option.isSome(setupSessionsFailure)) {
      return yield* Effect.failCause(setupSessionsFailure.value);
    }

    if (Option.isSome(transactionalKeysFailure)) {
      return yield* Effect.failCause(transactionalKeysFailure.value);
    }

    if (Option.isSome(transactionalBodyRedactionFailure)) {
      return yield* Effect.failCause(transactionalBodyRedactionFailure.value);
    }

    if (Option.isSome(webhookSamplesFailure)) {
      return yield* Effect.failCause(webhookSamplesFailure.value);
    }

    if (Option.isSome(webhookDeliveriesFailure)) {
      return yield* Effect.failCause(webhookDeliveriesFailure.value);
    }

    if (Option.isSome(snsMessagesFailure)) {
      return yield* Effect.failCause(snsMessagesFailure.value);
    }

    if (Option.isSome(rateLimitsFailure)) {
      return yield* Effect.failCause(rateLimitsFailure.value);
    }

    if (Option.isSome(billingLifecycleFailure)) {
      return yield* Effect.failCause(billingLifecycleFailure.value);
    }

    if (Option.isSome(tombstonedOrganizationPurgesFailure)) {
      return yield* Effect.failCause(tombstonedOrganizationPurgesFailure.value);
    }

    if (Option.isSome(onboardingLifecycleFailure)) {
      return yield* Effect.failCause(onboardingLifecycleFailure.value);
    }
  });

const workOptionsFor = (options: {
  readonly burstWhenBatchFull?: boolean | undefined;
  readonly localConcurrency: number;
  readonly localGroupConcurrency?: number | undefined;
  readonly pollingIntervalSeconds?: number | undefined;
}) => {
  const resolved: WorkOptions = {
    localConcurrency: options.localConcurrency,
  };

  if (options.burstWhenBatchFull !== undefined) {
    resolved.burstWhenBatchFull = options.burstWhenBatchFull;
  }

  if (options.localGroupConcurrency !== undefined) {
    resolved.localGroupConcurrency = options.localGroupConcurrency;
  }

  if (options.pollingIntervalSeconds !== undefined) {
    resolved.pollingIntervalSeconds = options.pollingIntervalSeconds;
  }

  return resolved;
};

/**
 * Starts consuming queued messages across all priority queues, and schedules
 * the daily maintenance job, which makes delivery events' coming partitions
 * and drops expired ones past the configured retention window. Makes coming
 * partitions once at start too, so a new install has them before its first send.
 */
export const makeQueueWorkersLive = (options?: {
  readonly pollingIntervalSeconds?: number;
  readonly stopTimeoutMs?: number;
}) =>
  Layer.effectDiscard(
    Effect.gen(function* queueWorkers() {
      const boss = yield* Boss;
      const { concurrency } = yield* readQueueConfig;
      const stopTimeoutMs = options?.stopTimeoutMs ?? BOSS_STOP_TIMEOUT_MS;
      let ports = Context.add(yield* Effect.context<WorkerPorts>(), Boss, boss);

      const telemetry = yield* Effect.serviceOption(Telemetry);

      if (Option.isSome(telemetry)) {
        ports = Context.add(ports, Telemetry, telemetry.value);
      }

      const telemetryRuntime =
        yield* Effect.serviceOption(TelemetryRuntimeInfo);

      if (Option.isSome(telemetryRuntime)) {
        ports = Context.add(
          ports,
          TelemetryRuntimeInfo,
          telemetryRuntime.value
        );
      }

      const telemetrySnapshot = yield* Effect.serviceOption(TelemetrySnapshot);

      if (Option.isSome(telemetrySnapshot)) {
        ports = Context.add(ports, TelemetrySnapshot, telemetrySnapshot.value);
      }

      const laneResolver = yield* Effect.serviceOption(
        CampaignDispatchLaneResolver
      );

      if (Option.isSome(laneResolver)) {
        ports = Context.add(
          ports,
          CampaignDispatchLaneResolver,
          laneResolver.value
        );
      }

      const rateLimiter = yield* Effect.serviceOption(RateLimiter);

      if (Option.isSome(rateLimiter)) {
        ports = Context.add(ports, RateLimiter, rateLimiter.value);
      }

      const sunsetPolicies = yield* Effect.serviceOption(SunsetPolicies);

      if (Option.isSome(sunsetPolicies)) {
        ports = Context.add(ports, SunsetPolicies, sunsetPolicies.value);
      }

      const imageCache = yield* Effect.serviceOption(ImageCache);

      if (Option.isSome(imageCache)) {
        ports = Context.add(ports, ImageCache, imageCache.value);
      }

      const sendingDomainReadyCache = yield* Effect.serviceOption(
        SendingDomainReadyCache
      );

      if (Option.isSome(sendingDomainReadyCache)) {
        ports = Context.add(
          ports,
          SendingDomainReadyCache,
          sendingDomainReadyCache.value
        );
      }

      const signupPageCache = yield* Effect.serviceOption(SignupPageCache);

      if (Option.isSome(signupPageCache)) {
        ports = Context.add(ports, SignupPageCache, signupPageCache.value);
      }

      const trackingDomainCache =
        yield* Effect.serviceOption(TrackingDomainCache);

      if (Option.isSome(trackingDomainCache)) {
        ports = Context.add(
          ports,
          TrackingDomainCache,
          trackingDomainCache.value
        );
      }

      const outboundWebhooks = yield* Effect.serviceOption(OutboundWebhooks);

      if (Option.isSome(outboundWebhooks)) {
        ports = Context.add(ports, OutboundWebhooks, outboundWebhooks.value);
      }

      const outboundWebhookSender = yield* Effect.serviceOption(
        OutboundWebhookSender
      );

      if (Option.isSome(outboundWebhookSender)) {
        ports = Context.add(
          ports,
          OutboundWebhookSender,
          outboundWebhookSender.value
        );
      }

      const run = Effect.runPromiseWith(ports);

      yield* createDeliveryEventPartitions;
      yield* createContactEventPartitions;

      const registeredWorkers: {
        readonly id: string;
        readonly queueName: string;
      }[] = [];

      const shutdownAbort = new AbortController();

      const combineJobSignal = (signal: AbortSignal) =>
        AbortSignal.any([signal, shutdownAbort.signal]);

      // WARNING: wait for all in-flight worker jobs in parallel (bounded by stopTimeoutMs), abort timed-out worker fibers, and mark workers drained so acquireBoss does not wait a second BOSS_STOP_TIMEOUT_MS before flushers and Postgres pools close.
      yield* Effect.addFinalizer(() =>
        Effect.gen(function* drainQueueWorkers() {
          if (registeredWorkers.length === 0) {
            return;
          }

          const timedOut = yield* Effect.promise(async () => {
            const abortTimeout = new AbortController();

            const drainAll = Promise.allSettled(
              [...registeredWorkers]
                .toReversed()
                .map(({ id, queueName }) =>
                  boss.offWork(queueName, { id, wait: true })
                )
            );

            const timeout = sleepMs(stopTimeoutMs, "timeout" as const, {
              signal: abortTimeout.signal,
            }).catch(Fn.constVoid);

            let didTimeout = false;

            try {
              const outcome = await Promise.race([
                drainAll.then(() => "drained" as const),
                timeout,
              ]);

              didTimeout = outcome === "timeout";
            } finally {
              abortTimeout.abort();
            }

            if (didTimeout) {
              shutdownAbort.abort();

              const settleAbort = new AbortController();

              try {
                await Promise.race([
                  drainAll,
                  sleepMs(
                    Math.min(WORKER_ABORT_SETTLE_MS, stopTimeoutMs),
                    null,
                    { signal: settleAbort.signal }
                  ).catch(Fn.constVoid),
                ]);
              } finally {
                settleAbort.abort();
              }
            }

            boss.markWorkersDrained?.();

            return didTimeout;
          });

          if (timedOut) {
            yield* Effect.logWarning(
              "Timed out draining queue workers during shutdown; aborted in-flight worker fibers",
              { stopTimeoutMs }
            );
          }
        }).pipe(Effect.ignore)
      );

      const backgroundPollingIntervalSeconds =
        options?.pollingIntervalSeconds ??
        BACKGROUND_QUEUE_POLLING_INTERVAL_SECONDS;

      const registerMessageWorker = (
        queueName: string,
        workerOptions: {
          readonly burstWhenBatchFull?: boolean;
          readonly localConcurrency: number;
          readonly localGroupConcurrency?: number;
          readonly pollingIntervalSeconds?: number | undefined;
        }
      ) =>
        Effect.promise(() =>
          boss.work(
            queueName,
            workOptionsFor({
              ...workerOptions,
              pollingIntervalSeconds:
                workerOptions.pollingIntervalSeconds ??
                options?.pollingIntervalSeconds,
            }),
            async (jobs) => {
              await Promise.all(
                jobs.map((job) =>
                  run(consumeQueueJobs([job], queueName), {
                    signal: combineJobSignal(job.signal),
                  })
                )
              );
            }
          )
        ).pipe(
          Effect.tap((id) =>
            Effect.sync(() => {
              registeredWorkers.push({ id, queueName });
            })
          ),
          Effect.asVoid
        );

      // WARNING: keep batchSize at default 1 on localGroupConcurrency queues with NOTIFY; pg-boss restores excess jobs without sending NOTIFY and skips burst mode whenever fetchedCount < batchSize, stranding restored jobs for notifyPollingIntervalSeconds (30s).
      yield* registerMessageWorker(TRANSACTIONAL_QUEUE, {
        burstWhenBatchFull: true,
        localConcurrency: concurrency.transactional,
        localGroupConcurrency: Math.min(
          TRANSACTIONAL_QUEUE_GROUP_CONCURRENCY,
          concurrency.transactional
        ),
      });
      yield* registerMessageWorker(AUTOMATION_QUEUE, {
        burstWhenBatchFull: true,
        localConcurrency: concurrency.automation,
        localGroupConcurrency: Math.min(
          AUTOMATION_QUEUE_GROUP_CONCURRENCY,
          concurrency.automation
        ),
      });
      yield* registerMessageWorker(CAMPAIGN_SCALE_QUEUE, {
        burstWhenBatchFull: true,
        localConcurrency: concurrency.campaignScale,
        localGroupConcurrency: Math.min(
          CAMPAIGN_SCALE_QUEUE_GROUP_CONCURRENCY,
          concurrency.campaignScale
        ),
      });
      yield* registerMessageWorker(CAMPAIGN_QUEUE, {
        burstWhenBatchFull: true,
        localConcurrency: concurrency.campaign,
        localGroupConcurrency: Math.min(
          CAMPAIGN_QUEUE_GROUP_CONCURRENCY,
          concurrency.campaign
        ),
      });
      yield* registerMessageWorker(WEBHOOK_FEEDBACK_QUEUE, {
        burstWhenBatchFull: true,
        localConcurrency: WEBHOOK_FEEDBACK_QUEUE_CONCURRENCY,
        localGroupConcurrency: Math.min(
          WEBHOOK_FEEDBACK_QUEUE_GROUP_CONCURRENCY,
          WEBHOOK_FEEDBACK_QUEUE_CONCURRENCY
        ),
      });
      yield* registerMessageWorker(OUTBOUND_WEBHOOKS_QUEUE, {
        burstWhenBatchFull: true,
        localConcurrency: OUTBOUND_WEBHOOKS_QUEUE_CONCURRENCY,
        localGroupConcurrency: Math.min(
          OUTBOUND_WEBHOOKS_QUEUE_GROUP_CONCURRENCY,
          OUTBOUND_WEBHOOKS_QUEUE_CONCURRENCY
        ),
      });
      yield* registerMessageWorker(PROVIDER_SUPPRESSION_SYNC_QUEUE, {
        burstWhenBatchFull: true,
        localConcurrency: PROVIDER_SUPPRESSION_SYNC_QUEUE_CONCURRENCY,
        localGroupConcurrency: Math.min(
          PROVIDER_SUPPRESSION_SYNC_QUEUE_GROUP_CONCURRENCY,
          PROVIDER_SUPPRESSION_SYNC_QUEUE_CONCURRENCY
        ),
      });
      yield* registerMessageWorker(POLL_SES_HEALTH_QUEUE, {
        burstWhenBatchFull: true,
        localConcurrency: POLL_SES_HEALTH_QUEUE_CONCURRENCY,
        localGroupConcurrency: Math.min(
          POLL_SES_HEALTH_QUEUE_GROUP_CONCURRENCY,
          POLL_SES_HEALTH_QUEUE_CONCURRENCY
        ),
        pollingIntervalSeconds: backgroundPollingIntervalSeconds,
      });
      yield* registerMessageWorker(POLL_SMTP_BOUNCES_QUEUE, {
        burstWhenBatchFull: true,
        localConcurrency: POLL_SMTP_BOUNCES_QUEUE_CONCURRENCY,
        localGroupConcurrency: Math.min(
          POLL_SMTP_BOUNCES_QUEUE_GROUP_CONCURRENCY,
          POLL_SMTP_BOUNCES_QUEUE_CONCURRENCY
        ),
        pollingIntervalSeconds: backgroundPollingIntervalSeconds,
      });
      yield* registerMessageWorker(RUN_SUNSET_POLICY_ORG_QUEUE, {
        burstWhenBatchFull: true,
        localConcurrency: RUN_SUNSET_POLICY_ORG_QUEUE_CONCURRENCY,
        localGroupConcurrency: Math.min(
          RUN_SUNSET_POLICY_ORG_QUEUE_GROUP_CONCURRENCY,
          RUN_SUNSET_POLICY_ORG_QUEUE_CONCURRENCY
        ),
        pollingIntervalSeconds: backgroundPollingIntervalSeconds,
      });
      yield* registerMessageWorker(PURGE_ORGANIZATION_QUEUE, {
        burstWhenBatchFull: true,
        localConcurrency: PURGE_ORGANIZATION_QUEUE_CONCURRENCY,
        localGroupConcurrency: Math.min(
          PURGE_ORGANIZATION_QUEUE_GROUP_CONCURRENCY,
          PURGE_ORGANIZATION_QUEUE_CONCURRENCY
        ),
        pollingIntervalSeconds: backgroundPollingIntervalSeconds,
      });
      yield* registerMessageWorker(LEGACY_MESSAGES_QUEUE, {
        localConcurrency: LEGACY_MESSAGES_QUEUE_CONCURRENCY,
        pollingIntervalSeconds: backgroundPollingIntervalSeconds,
      });

      const sesHealthSchedulerId = yield* Effect.promise(() =>
        boss.work(
          SES_HEALTH_SCHEDULER_QUEUE,
          workOptionsFor({
            burstWhenBatchFull: true,
            localConcurrency: SES_HEALTH_SCHEDULER_QUEUE_CONCURRENCY,
            pollingIntervalSeconds: backgroundPollingIntervalSeconds,
          }),
          async (jobs) => {
            await Promise.all(
              jobs.map((job) =>
                run(
                  withQueueJobMetrics(
                    SES_HEALTH_SCHEDULER_QUEUE,
                    dispatchDueSesHealthPolls.pipe(
                      Effect.tapCause((cause) =>
                        Effect.logError(
                          "Failed to dispatch due Amazon SES account health polls"
                        ).pipe(
                          Effect.annotateLogs({
                            jobId: job.id,
                            queue: SES_HEALTH_SCHEDULER_QUEUE,
                            reason: failureReason(cause),
                          })
                        )
                      ),
                      Effect.asVoid
                    )
                  ),
                  { signal: combineJobSignal(job.signal) }
                )
              )
            );
          }
        )
      );

      registeredWorkers.push({
        id: sesHealthSchedulerId,
        queueName: SES_HEALTH_SCHEDULER_QUEUE,
      });

      const bounceSchedulerId = yield* Effect.promise(() =>
        boss.work(
          SMTP_BOUNCE_SCHEDULER_QUEUE,
          workOptionsFor({
            burstWhenBatchFull: true,
            localConcurrency: SMTP_BOUNCE_SCHEDULER_QUEUE_CONCURRENCY,
            pollingIntervalSeconds: backgroundPollingIntervalSeconds,
          }),
          async (jobs) => {
            await Promise.all(
              jobs.map((job) =>
                run(
                  withQueueJobMetrics(
                    SMTP_BOUNCE_SCHEDULER_QUEUE,
                    dispatchDueSmtpBouncePolls.pipe(
                      Effect.tapCause((cause) =>
                        Effect.logError(
                          "Failed to dispatch due SMTP bounce mailbox polls"
                        ).pipe(
                          Effect.annotateLogs({
                            jobId: job.id,
                            queue: SMTP_BOUNCE_SCHEDULER_QUEUE,
                            reason: failureReason(cause),
                          })
                        )
                      ),
                      Effect.asVoid
                    )
                  ),
                  { signal: combineJobSignal(job.signal) }
                )
              )
            );
          }
        )
      );

      registeredWorkers.push({
        id: bounceSchedulerId,
        queueName: SMTP_BOUNCE_SCHEDULER_QUEUE,
      });

      const pruneSnsId = yield* Effect.promise(() =>
        boss.work(
          PRUNE_SNS_MESSAGES_QUEUE,
          workOptionsFor({
            burstWhenBatchFull: true,
            localConcurrency: PRUNE_SNS_MESSAGES_QUEUE_CONCURRENCY,
            pollingIntervalSeconds: backgroundPollingIntervalSeconds,
          }),
          async (jobs) => {
            await Promise.all(
              jobs.map((job) =>
                run(
                  withQueueJobMetrics(
                    PRUNE_SNS_MESSAGES_QUEUE,
                    pruneExpiredSnsMessages.pipe(
                      Effect.tapCause((cause) =>
                        Effect.logError(
                          "Failed to prune expired SNS replay messages"
                        ).pipe(
                          Effect.annotateLogs({
                            jobId: job.id,
                            queue: PRUNE_SNS_MESSAGES_QUEUE,
                            reason: failureReason(cause),
                          })
                        )
                      ),
                      Effect.asVoid
                    )
                  ),
                  { signal: combineJobSignal(job.signal) }
                )
              )
            );
          }
        )
      );

      registeredWorkers.push({
        id: pruneSnsId,
        queueName: PRUNE_SNS_MESSAGES_QUEUE,
      });

      const maintenanceId = yield* Effect.promise(() =>
        boss.work(
          MAINTENANCE_QUEUE,
          workOptionsFor({
            burstWhenBatchFull: true,
            localConcurrency: MAINTENANCE_QUEUE_CONCURRENCY,
            pollingIntervalSeconds: backgroundPollingIntervalSeconds,
          }),
          async (jobs) => {
            await Promise.all(
              jobs.map((job) =>
                run(
                  withQueueJobMetrics(
                    MAINTENANCE_QUEUE,
                    runMaintenanceJob(job.id)
                  ),
                  { signal: combineJobSignal(job.signal) }
                )
              )
            );
          }
        )
      );

      registeredWorkers.push({
        id: maintenanceId,
        queueName: MAINTENANCE_QUEUE,
      });

      const sunsetPoliciesId = yield* Effect.promise(() =>
        boss.work(
          RUN_SUNSET_POLICIES_QUEUE,
          workOptionsFor({
            burstWhenBatchFull: true,
            localConcurrency: RUN_SUNSET_POLICIES_QUEUE_CONCURRENCY,
            pollingIntervalSeconds: backgroundPollingIntervalSeconds,
          }),
          async (jobs) => {
            await Promise.all(
              jobs.map((job) =>
                run(
                  withQueueJobMetrics(
                    RUN_SUNSET_POLICIES_QUEUE,
                    Effect.gen(function* dispatchSunsetJobs() {
                      const policiesOpt =
                        yield* Effect.serviceOption(SunsetPolicies);

                      if (Option.isNone(policiesOpt)) {
                        return;
                      }

                      const summary = yield* dispatchDueSunsetPolicies.pipe(
                        Effect.provideService(SunsetPolicies, policiesOpt.value)
                      );

                      yield* Effect.logInfo(
                        "Daily sunset policy fan-out completed"
                      ).pipe(
                        Effect.annotateLogs({
                          jobId: job.id,
                          organizationsDispatched:
                            summary.organizationsDispatched,
                          queue: RUN_SUNSET_POLICIES_QUEUE,
                        })
                      );
                    }).pipe(
                      Effect.tapCause((cause) =>
                        Effect.logError(
                          "Failed to dispatch daily sunset policies"
                        ).pipe(
                          Effect.annotateLogs({
                            jobId: job.id,
                            queue: RUN_SUNSET_POLICIES_QUEUE,
                            reason: failureReason(cause),
                          })
                        )
                      ),
                      Effect.asVoid
                    )
                  ),
                  { signal: combineJobSignal(job.signal) }
                )
              )
            );
          }
        )
      );

      registeredWorkers.push({
        id: sunsetPoliciesId,
        queueName: RUN_SUNSET_POLICIES_QUEUE,
      });

      yield* Effect.promise(() =>
        boss.schedule(SES_HEALTH_SCHEDULER_QUEUE, EVERY_HOUR, null, {
          missed: "once",
        })
      );

      yield* Effect.promise(() =>
        boss.schedule(SMTP_BOUNCE_SCHEDULER_QUEUE, EVERY_TWO_MINUTES, null, {
          missed: "once",
        })
      );

      yield* Effect.promise(() =>
        boss.schedule(PRUNE_SNS_MESSAGES_QUEUE, EVERY_FIFTEEN_MINUTES, null, {
          missed: "once",
        })
      );

      yield* Effect.promise(() =>
        boss.schedule(MAINTENANCE_QUEUE, EVERY_DAY_AT_3_UTC, null, {
          missed: "once",
        })
      );

      yield* Effect.promise(() =>
        boss.schedule(RUN_SUNSET_POLICIES_QUEUE, EVERY_DAY_AT_4_UTC, null, {
          missed: "once",
        })
      );
    })
  );

export const QueueWorkersLive = makeQueueWorkersLive();
