import { BillingAccounts } from "@repo/core";
import { Duration, Effect, Layer } from "effect";
import type { Scope } from "effect";

import { Database } from "../database.ts";
import { makeBillingAccountMethods } from "./billing-accounts/account-methods.ts";
import { makeBillingSharedQueries } from "./billing-accounts/shared.ts";
import { makeBillingUsageAlerts } from "./billing-accounts/usage-alerts.ts";
import {
  DEFAULT_BILLING_GUARD_CACHE_TTL,
  DEFAULT_USAGE_FLUSH_INTERVAL,
  makeBillingUsageFlusher,
} from "./billing-accounts/usage-flusher.ts";
import { makeBillingWebhookMethods } from "./billing-accounts/webhook-methods.ts";

/**
 * Builds the hosted Billing Accounts Postgres repository (ADR 0028).
 *
 * When `coalesceUsage` is enabled, hot-row `billing_usage_periods` send-count
 * increments under the 75% monthly threshold are coalesced in memory and
 * flushed every 500ms (and on shutdown) in deterministic ascending key order.
 * When `guardCacheTtl` > 0 (default 20s in batched mode), read-only and
 * under-75%-volume guard checks are served from a bounded per-process LRU
 * cache that bypasses immediately at >= 75% and invalidates immediately on
 * billing webhooks, plan changes, beta/verification updates, trial extensions,
 * and lifecycle transitions.
 */
export const makeBillingAccountsLive = (options?: {
  readonly coalesceUsage?: boolean | undefined;
  readonly flushInterval?: Duration.Duration | undefined;
  readonly guardCacheTtl?: Duration.Duration | undefined;
  readonly onInvalidateAccount?:
    | ((billingAccountId: string) => void)
    | undefined;
  readonly registerRemoteInvalidator?:
    | ((
        invalidateLocal: (billingAccountId: string) => void
      ) => Effect.Effect<void, never, Scope.Scope>)
    | undefined;
}) => {
  const coalesceUsage = options?.coalesceUsage ?? false;

  const flushInterval = options?.flushInterval ?? DEFAULT_USAGE_FLUSH_INTERVAL;

  const guardCacheTtlMs = Math.max(
    0,
    Duration.toMillis(options?.guardCacheTtl ?? Duration.zero)
  );

  return Layer.effect(
    BillingAccounts,
    Effect.gen(function* billingAccountsRepository() {
      const db = yield* Database;
      const shared = makeBillingSharedQueries(db);
      const usageAlerts = yield* makeBillingUsageAlerts({ db, shared });

      const usageFlusher = yield* makeBillingUsageFlusher({
        coalesceUsage,
        db,
        flushInterval,
        guardCacheTtlMs,
        onInvalidateAccount: options?.onInvalidateAccount,
        shared,
        usageAlerts,
      });

      if (options?.registerRemoteInvalidator !== undefined) {
        yield* options.registerRemoteInvalidator(
          usageFlusher.invalidateAccountCacheLocal
        );
      }

      const webhookMethods = makeBillingWebhookMethods({
        db,
        invalidateAccountCache: usageFlusher.invalidateAccountCache,
        shared,
      });

      const accountMethods = yield* makeBillingAccountMethods({
        coalesceUsage,
        db,
        guardCacheTtlMs,
        shared,
        usageFlusher,
      });

      return {
        ...accountMethods,
        ...webhookMethods,
      };
    })
  );
};

/** Hosted Billing Accounts in Postgres with immediate usage writes and no guard cache (used in tests). */
export const BillingAccountsLive = makeBillingAccountsLive({
  coalesceUsage: false,
  guardCacheTtl: Duration.zero,
});

/** Hosted Billing Accounts in Postgres with 500ms coalesced usage writes and 20s bounded guard cache. */
export const BillingAccountsBatchedLive = makeBillingAccountsLive({
  coalesceUsage: true,
  guardCacheTtl: DEFAULT_BILLING_GUARD_CACHE_TTL,
});
