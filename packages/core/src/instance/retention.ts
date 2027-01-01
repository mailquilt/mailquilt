import { DEFAULT_SECURITY_LOG_RETENTION_DAYS } from "@repo/domain";
import { Context, DateTime, Effect, Option } from "effect";

import {
  EventRetention,
  eventRetentionCutoff,
} from "../delivery/event-retention.ts";
import { SecurityLogRetention } from "../security/security-log-retention.ts";

/** Rows deleted per bounded `FOR UPDATE SKIP LOCKED` operational retention chunk. */
export const OPERATIONAL_RETENTION_BATCH_SIZE = 5000;

/** Maximum chunks deleted per operational table in one daily retention run. */
export const OPERATIONAL_RETENTION_MAX_CHUNKS = 200;

/** Retention window in days for non-consent fixed-TTL operational tables (`contact_import_skipped_rows`, `billing_webhook_events`). */
export const OPERATIONAL_RETENTION_FIXED_DAYS = 90;

/** Input cutoffs and bounds for one bounded operational table retention sweep. */
export interface OperationalRetentionPruneInput {
  readonly chunkSize?: number | undefined;
  readonly confirmationRetentionCutoff?: DateTime.Utc | undefined;
  readonly eventRetentionCutoff: DateTime.Utc | null;
  readonly fixedRetentionCutoff: DateTime.Utc;
  readonly maxChunksPerTable?: number | undefined;
  readonly now: DateTime.Utc;
}

/** Per-table deleted row counts from one operational retention pruning run. */
export interface OperationalRetentionPruneResult {
  readonly automationDeliveries: number;
  readonly automationRunSteps: number;
  readonly billingWebhookEvents: number;
  readonly campaignRecipientLinkClicks: number;
  readonly confirmationDeliveries: number;
  readonly consentExpiredEvents?: number | undefined;
  readonly consentManagerWithdrawals?: number | undefined;
  readonly contactImportSkippedRows: number;
  readonly mcpApprovalRequests?: number | undefined;
  readonly mcpOAuthCodes?: number | undefined;
  readonly mcpOAuthTokens?: number | undefined;
  readonly reachedLimit: boolean;
  readonly sessions: number;
  readonly transactionalMessages: number;
  readonly verifications: number;
}

/**
 * Port: bounded chunked deletion of expired rows across high-volume
 * operational tables (`transactional_messages`, `campaign_recipient_link_clicks`,
 * terminal `automation_deliveries` & `automation_run_steps`,
 * `confirmation_deliveries`, `contact_import_skipped_rows`,
 * `billing_webhook_events`, `sessions`, and `verifications`).
 */
export class OperationalRetention extends Context.Service<
  OperationalRetention,
  {
    readonly prune: (
      input: OperationalRetentionPruneInput
    ) => Effect.Effect<OperationalRetentionPruneResult>;
  }
>()("@repo/core/OperationalRetention") {}

/**
 * Prunes expired operational table rows using `EVENT_RETENTION_MONTHS` for
 * messaging/automation history (`transactional_messages`,
 * `campaign_recipient_link_clicks`, terminal `automation_deliveries`, and
 * `automation_run_steps`), `Math.max(90, SECURITY_LOG_RETENTION_DAYS)` days for
 * `confirmation_deliveries` and `confirmation_delivery_claims`, 90 days for
 * `contact_import_skipped_rows` and `billing_webhook_events`, and `now` for
 * expired `sessions` and `verifications`. When `EVENT_RETENTION_MONTHS` is
 * `"forever"`, event-retention-governed tables are skipped while fixed-TTL
 * operational, consent log, and auth tables are still pruned.
 */
export const pruneOperationalRetention = (options?: {
  readonly chunkSize?: number | undefined;
  readonly maxChunksPerTable?: number | undefined;
}) =>
  Effect.gen(function* runOperationalRetentionPrune() {
    const retention = yield* OperationalRetention;
    const { window } = yield* EventRetention;

    const securityLogRetention =
      yield* Effect.serviceOption(SecurityLogRetention);

    const now = yield* DateTime.now;

    const eventCutoff =
      window === "forever" ? null : eventRetentionCutoff(now, window);

    const fixedCutoff = DateTime.subtract(now, {
      days: OPERATIONAL_RETENTION_FIXED_DAYS,
    });

    const confirmationDays = Math.max(
      OPERATIONAL_RETENTION_FIXED_DAYS,
      Option.isSome(securityLogRetention)
        ? securityLogRetention.value.days
        : DEFAULT_SECURITY_LOG_RETENTION_DAYS
    );

    const confirmationRetentionCutoff = DateTime.subtract(now, {
      days: confirmationDays,
    });

    return yield* retention.prune({
      chunkSize: options?.chunkSize,
      confirmationRetentionCutoff,
      eventRetentionCutoff: eventCutoff,
      fixedRetentionCutoff: fixedCutoff,
      maxChunksPerTable: options?.maxChunksPerTable,
      now,
    });
  });
