import {
  BillingAccounts,
  currentOrganizationId,
  PublicUrl,
  sendBillingUsageAlertEmail,
  SystemMailer,
} from "@repo/core";
import type {
  AppliedBillingWebhookResult,
  BillingUsageAlert,
  BillingWebhookEvent,
  DueReadOnlyReminder,
  HighVolumeVerificationTransition,
  PurgedBillingOrganization,
} from "@repo/core";
import {
  AgencyOrganizationUsage,
  BillingAccount,
  BillingAccountIdSchema,
  BillingAccountNotFound,
  BillingAccountReadOnly,
  BillingIntervalSchema,
  BillingPlanChangeNotAllowed,
  BillingStatusSchema,
  billingUsagePeriodFor,
  hasReachedUsageThreshold,
  HighVolumeVerificationRequired,
  InstanceBillingAccount,
  monthlySendLimitFor,
  newBillingAccountId,
  newMemberId,
  newOrganizationId,
  Organization,
  OrganizationBillingUsage,
  OrganizationIdSchema,
  organizationLimitFor,
  OrganizationLimitReached,
  PAST_DUE_GRACE_DAYS,
  perOrganizationMonthlySendLimitFor,
  PlanSchema,
  PlanVolumeLimitReached,
  READ_ONLY_RETENTION_DAYS,
  softBufferLimitFor,
  TRIAL_DURATION_DAYS,
  TRIAL_EXTENSION_DAYS,
  TrialExtensionNotEligible,
  UserIdSchema,
} from "@repo/domain";
import type {
  BillingStatus,
  OrganizationId,
  Plan,
  ReadOnlyReminderDay,
} from "@repo/domain";
import { and, asc, desc, eq, gt, inArray, lte, sql } from "drizzle-orm";
import {
  Cause,
  Clock,
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  pipe,
  Schedule,
  Schema,
  Semaphore,
} from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import { deleteOrganizationRows } from "../helpers/delete-organization-rows.ts";
import {
  automations,
  billingAccounts,
  billingUsagePeriods,
  billingWebhookEvents,
  campaigns,
  members,
  organizations,
  users,
} from "../schema.ts";

const DAY_MILLIS = 86_400_000;

const toSafeCount = (value: bigint | number | string | null | undefined) => {
  if (value === null || value === undefined) {
    return 0;
  }

  const parsed = Number(value);

  return Number.isSafeInteger(parsed) ? parsed : 0;
};

const decodeAgencyOrganizationUsage = Schema.decodeUnknownEffect(
  AgencyOrganizationUsage
);

const decodeOrganizationBillingUsage = Schema.decodeUnknownEffect(
  OrganizationBillingUsage
);

const decodeBillingAccount = Schema.decodeUnknownEffect(BillingAccount);

const decodeInstanceBillingAccount = Schema.decodeUnknownEffect(
  InstanceBillingAccount
);

const decodeOrganization = Schema.decodeUnknownEffect(Organization);

const decodeBillingInterval = Schema.decodeUnknownEffect(BillingIntervalSchema);

const decodePlan = Schema.decodeUnknownEffect(PlanSchema);

const decodeStatus = Schema.decodeUnknownEffect(BillingStatusSchema);

const toNullableUtc = (date: Date | null) =>
  date === null ? null : DateTime.fromDateUnsafe(date);

const addDaysDate = (now: DateTime.Utc, days: number) =>
  DateTime.toDateUtc(DateTime.addDuration(now, Duration.days(days)));

interface RawBillingAccountRow {
  readonly betaMonthlyLimit: number | null;
  readonly billingInterval: string;
  readonly createdAt: Date;
  readonly deleteAfter: Date | null;
  readonly extraOrganizations: number;
  readonly extraVolumeBlocks: number;
  readonly firstSendAt: Date | null;
  readonly graceEndsAt: Date | null;
  readonly highVolumeVerificationRequestedAt: Date | null;
  readonly highVolumeVerifiedAt: Date | null;
  readonly id: string;
  readonly ownerUserId: string | null;
  readonly plan: string;
  readonly provider: string;
  readonly providerCustomerId: string | null;
  readonly providerSubscriptionId: string | null;
  readonly readOnlyLastReminderDay: number | null;
  readonly readOnlySince: Date | null;
  readonly status: string;
  readonly trialEndsAt: Date | null;
  readonly trialExtendedAt: Date | null;
  readonly updatedAt: Date;
}

const buildBillingAccountPayload = (
  row: RawBillingAccountRow,
  organizationCount: number
) =>
  Effect.gen(function* buildPayload() {
    const plan = yield* decodePlan(row.plan);
    const status = yield* decodeStatus(row.status);

    const limitsInput = {
      betaMonthlyLimit: row.betaMonthlyLimit,
      extraVolumeBlocks: row.extraVolumeBlocks,
      plan,
      status,
    };

    return {
      betaMonthlyLimit: row.betaMonthlyLimit,
      billingInterval: row.billingInterval,
      createdAt: DateTime.fromDateUnsafe(row.createdAt),
      deleteAfter: toNullableUtc(row.deleteAfter),
      extraOrganizations: row.extraOrganizations,
      extraVolumeBlocks: row.extraVolumeBlocks,
      firstSendAt: toNullableUtc(row.firstSendAt),
      graceEndsAt: toNullableUtc(row.graceEndsAt),
      hasProviderCustomer: row.providerCustomerId !== null,
      hasProviderSubscription: row.providerSubscriptionId !== null,
      highVolumeVerificationRequestedAt: toNullableUtc(
        row.highVolumeVerificationRequestedAt
      ),
      highVolumeVerifiedAt: toNullableUtc(row.highVolumeVerifiedAt),
      id: row.id,
      monthlySendLimit: monthlySendLimitFor(limitsInput),
      organizationCount,
      organizationLimit: organizationLimitFor(
        plan,
        row.extraOrganizations,
        status
      ),
      ownerUserId: row.ownerUserId,
      perOrganizationMonthlySendLimit:
        perOrganizationMonthlySendLimitFor(limitsInput),
      plan,
      provider: row.provider,
      readOnlySince: toNullableUtc(row.readOnlySince),
      status,
      trialEndsAt: toNullableUtc(row.trialEndsAt),
      trialExtendedAt: toNullableUtc(row.trialExtendedAt),
      updatedAt: DateTime.fromDateUnsafe(row.updatedAt),
    };
  });

const decodeInstanceRow = (
  row: RawBillingAccountRow,
  organizationCount: number,
  ownerEmail: string | null,
  sentCount: number
) =>
  Effect.gen(function* toInstanceDto() {
    const base = yield* buildBillingAccountPayload(row, organizationCount);

    return yield* decodeInstanceBillingAccount({
      ...base,
      monthlyAllowance: base.monthlySendLimit,
      ownerEmail,
      providerCustomerId: row.providerCustomerId,
      providerSubscriptionId: row.providerSubscriptionId,
      sentCount,
    });
  });

const dueReminderDayFor = (readOnlySince: Date, now: DateTime.Utc) => {
  const elapsedMillis = DateTime.toEpochMillis(now) - readOnlySince.getTime();
  const elapsedDays = Math.floor(elapsedMillis / DAY_MILLIS);

  if (elapsedDays >= 29) {
    return 29 satisfies ReadOnlyReminderDay;
  }

  if (elapsedDays >= 23) {
    return 23 satisfies ReadOnlyReminderDay;
  }

  return 1 satisfies ReadOnlyReminderDay;
};

const normalizedAddOnsForPlan = (
  plan: Plan,
  extraOrganizations: number,
  extraVolumeBlocks: number
) => ({
  extraOrganizations: plan === "agency" ? extraOrganizations : 0,
  extraVolumeBlocks: plan === "pro" ? 0 : extraVolumeBlocks,
});

const betaUpdateFor = (
  existing: RawBillingAccountRow,
  input: {
    readonly betaMonthlyLimit: number | null;
    readonly enabled: boolean;
  },
  now: DateTime.Utc
) => {
  const nowDate = DateTime.toDateUtc(now);

  if (input.enabled) {
    return {
      betaMonthlyLimit: input.betaMonthlyLimit,
      deleteAfter: null,
      graceEndsAt: null,
      readOnlyLastReminderDay: null,
      readOnlySince: null,
      status: "beta" as const,
      updatedAt: nowDate,
    };
  }

  if (existing.providerSubscriptionId !== null) {
    return {
      betaMonthlyLimit: null,
      deleteAfter: null,
      graceEndsAt: null,
      readOnlyLastReminderDay: null,
      readOnlySince: null,
      status: "active" as const,
      updatedAt: nowDate,
    };
  }

  if (
    existing.trialEndsAt !== null &&
    existing.trialEndsAt.getTime() > nowDate.getTime()
  ) {
    return {
      betaMonthlyLimit: null,
      deleteAfter: null,
      graceEndsAt: null,
      readOnlyLastReminderDay: null,
      readOnlySince: null,
      status: "trialing" as const,
      updatedAt: nowDate,
    };
  }

  return {
    betaMonthlyLimit: null,
    deleteAfter: addDaysDate(now, READ_ONLY_RETENTION_DAYS),
    graceEndsAt: null,
    readOnlyLastReminderDay: null,
    readOnlySince: nowDate,
    status: "read_only" as const,
    updatedAt: nowDate,
  };
};

type ActivationWebhookEvent = Extract<
  BillingWebhookEvent,
  {
    readonly _tag:
      | "checkout_completed"
      | "subscription_active"
      | "subscription_updated";
  }
>;

type PastDueWebhookEvent = Extract<
  BillingWebhookEvent,
  { readonly _tag: "subscription_past_due" }
>;

type CanceledWebhookEvent = Extract<
  BillingWebhookEvent,
  { readonly _tag: "subscription_canceled" }
>;

const DEFAULT_USAGE_FLUSH_INTERVAL = Duration.millis(500);

const USAGE_SHUTDOWN_FLUSH_TIMEOUT = Duration.seconds(5);

const DEFAULT_BILLING_GUARD_CACHE_TTL = Duration.seconds(20);

const MAX_PENDING_USAGE_ENTRIES = 50_000;

const MAX_BILLING_GUARD_CACHE_ENTRIES = 10_000;

const USAGE_FLUSH_CHUNK_SIZE = 500;

const compareAscii = (a: string, b: string) => {
  if (a < b) {
    return -1;
  }

  return a > b ? 1 : 0;
};

interface PendingUsageDelta {
  readonly accountRow: RawBillingAccountRow;
  readonly billingAccountId: string;
  delta: number;
  latestNow: DateTime.Utc;
  readonly limits: {
    readonly betaMonthlyLimit: number | null;
    readonly extraVolumeBlocks: number;
    readonly plan: Plan;
    readonly status: BillingStatus;
  };
  readonly organizationId: OrganizationId;
  readonly organizationName: string;
  readonly periodEnd: Date;
  readonly periodStart: Date;
  readonly plan: Plan;
}

interface CachedBillingGuard {
  readonly accountRow: RawBillingAccountRow | null;
  readonly billingAccountId: string | null;
  readonly combinedAllowance: number;
  combinedSentCount: number;
  readonly expiresAtMs: number;
  firstSendRecorded: boolean;
  readonly hasUsageSnapshot: boolean;
  readonly limits: {
    readonly betaMonthlyLimit: number | null;
    readonly extraVolumeBlocks: number;
    readonly plan: Plan;
    readonly status: BillingStatus;
  } | null;
  readonly organizationName: string;
  orgSentCount: number;
  readonly periodEnd: Date | null;
  readonly periodStart: Date | null;
  readonly perOrgAllowance: number | null;
  readonly plan: Plan | null;
  readonly readOnly: boolean;
}

const usageKeyOf = (
  billingAccountId: string,
  organizationId: string,
  periodStart: Date
) => `${billingAccountId}\0${organizationId}\0${periodStart.toISOString()}`;

const isUnder75Percent = (sentCount: number, allowance: number) =>
  sentCount * 4 < allowance * 3;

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
      const random = yield* SecureRandom.SecureRandom;
      const systemMailer = yield* Effect.serviceOption(SystemMailer);
      const publicUrl = yield* Effect.serviceOption(PublicUrl);

      const withRandom = Effect.provideService(
        SecureRandom.SecureRandom,
        random
      );

      const guardCache = new Map<string, CachedBillingGuard>();
      const pendingUsage = new Map<string, PendingUsageDelta>();
      const flushSemaphore = Semaphore.makeUnsafe(1);

      const getCachedGuard = (organizationId: string, nowMs: number) => {
        if (guardCacheTtlMs <= 0) {
          return;
        }

        const existing = guardCache.get(organizationId);

        if (existing === undefined) {
          return;
        }

        if (nowMs >= existing.expiresAtMs) {
          guardCache.delete(organizationId);

          return;
        }

        guardCache.delete(organizationId);
        guardCache.set(organizationId, existing);

        return existing;
      };

      const setCachedGuard = (
        organizationId: string,
        entry: CachedBillingGuard
      ) => {
        if (guardCacheTtlMs <= 0) {
          return;
        }

        if (guardCache.has(organizationId)) {
          guardCache.delete(organizationId);
        } else if (guardCache.size >= MAX_BILLING_GUARD_CACHE_ENTRIES) {
          const oldestKey = guardCache.keys().next().value;

          if (oldestKey !== undefined) {
            guardCache.delete(oldestKey);
          }
        }

        guardCache.set(organizationId, entry);
      };

      const invalidateAccountCache = (billingAccountId: string) => {
        for (const [orgId, entry] of guardCache) {
          if (entry.billingAccountId === billingAccountId) {
            guardCache.delete(orgId);
          }
        }
      };

      const syncGuardCacheAfterSend = (input: {
        readonly billingAccountId: string;
        readonly combinedSentCount: number;
        readonly organizationId: string;
        readonly orgSentCount: number;
        readonly periodStart: Date;
        readonly recordFirstSend: boolean;
      }) => {
        const periodMs = input.periodStart.getTime();

        for (const [orgId, cached] of guardCache) {
          if (
            !cached.hasUsageSnapshot ||
            cached.billingAccountId !== input.billingAccountId ||
            cached.periodStart === null ||
            cached.periodStart.getTime() !== periodMs
          ) {
            continue;
          }

          if (input.recordFirstSend) {
            cached.firstSendRecorded = true;
          }

          cached.combinedSentCount = Math.max(
            cached.combinedSentCount,
            input.combinedSentCount
          );

          if (orgId === input.organizationId) {
            cached.orgSentCount = Math.max(
              cached.orgSentCount,
              input.orgSentCount
            );
          }
        }
      };

      const pendingDeltaForOrg = (
        billingAccountId: string,
        organizationId: string,
        periodStart: Date
      ) =>
        pendingUsage.get(
          usageKeyOf(billingAccountId, organizationId, periodStart)
        )?.delta ?? 0;

      const pendingDeltaForAccount = (
        billingAccountId: string,
        periodStart: Date
      ) => {
        const periodMs = periodStart.getTime();
        let total = 0;

        for (const entry of pendingUsage.values()) {
          if (
            entry.billingAccountId === billingAccountId &&
            entry.periodStart.getTime() === periodMs
          ) {
            total += entry.delta;
          }
        }

        return total;
      };

      const isCachedEntryUnder75 = (
        entry: CachedBillingGuard,
        organizationId: string,
        nowDate: Date,
        extraDelta: number
      ) => {
        if (entry.billingAccountId === null) {
          return true;
        }

        if (
          !entry.hasUsageSnapshot ||
          entry.periodStart === null ||
          entry.periodEnd === null
        ) {
          return false;
        }

        if (
          nowDate.getTime() < entry.periodStart.getTime() ||
          nowDate.getTime() >= entry.periodEnd.getTime()
        ) {
          return false;
        }

        const effectiveCombined =
          entry.combinedSentCount +
          pendingDeltaForAccount(entry.billingAccountId, entry.periodStart) +
          extraDelta;

        if (!isUnder75Percent(effectiveCombined, entry.combinedAllowance)) {
          return false;
        }

        if (entry.perOrgAllowance !== null) {
          const effectiveOrg =
            entry.orgSentCount +
            pendingDeltaForOrg(
              entry.billingAccountId,
              organizationId,
              entry.periodStart
            ) +
            extraDelta;

          if (!isUnder75Percent(effectiveOrg, entry.perOrgAllowance)) {
            return false;
          }
        }

        return true;
      };

      const countOrganizations = (billingAccountId: string) =>
        db
          .execute<{ readonly count: number }>(sql`
          select count(*)::int as count
          from organizations
          where billing_account_id = ${billingAccountId}
        `)
          .pipe(
            Effect.map(({ rows }) => rows[0]?.count ?? 0),
            Effect.orDie
          );

      const sumSentCountForAccountPeriod = (
        billingAccountId: string,
        periodStart: Date
      ) =>
        db
          .execute<{ readonly total: string | number | null }>(sql`
          select coalesce(sum(sent_count), 0)::bigint as total
          from billing_usage_periods
          where billing_account_id = ${billingAccountId}
            and period_start = ${periodStart}
        `)
          .pipe(
            Effect.map(({ rows }) => toSafeCount(rows[0]?.total)),
            Effect.orDie
          );

      const orgPeriodUsageRow = (
        billingAccountId: string,
        organizationId: string,
        periodStart: Date
      ) =>
        db
          .select({
            alert80SentAt: billingUsagePeriods.alert80SentAt,
            alert100SentAt: billingUsagePeriods.alert100SentAt,
            sentCount: billingUsagePeriods.sentCount,
          })
          .from(billingUsagePeriods)
          .where(
            and(
              eq(billingUsagePeriods.billingAccountId, billingAccountId),
              eq(billingUsagePeriods.organizationId, organizationId),
              eq(billingUsagePeriods.periodStart, periodStart)
            )
          )
          .pipe(
            Effect.map(([row]) => row),
            Effect.orDie
          );

      const ownerEmailsForOrganizationAndBillingAccount = (
        organizationId: string,
        ownerUserId: string | null
      ) =>
        Effect.gen(function* collectOrgAndAccountOwnerEmails() {
          const seen = new Set<string>();
          const emails: string[] = [];

          if (ownerUserId !== null) {
            const [primary] = yield* db
              .select({ email: users.email })
              .from(users)
              .where(eq(users.id, ownerUserId))
              .pipe(Effect.orDie);

            if (primary !== undefined) {
              const lower = primary.email.toLowerCase();

              if (!seen.has(lower)) {
                seen.add(lower);
                emails.push(primary.email);
              }
            }
          }

          const orgOwners = yield* db
            .select({ email: users.email })
            .from(members)
            .innerJoin(users, eq(users.id, members.userId))
            .where(
              and(
                eq(members.organizationId, organizationId),
                eq(members.role, "owner")
              )
            )
            .orderBy(asc(members.createdAt), asc(members.id))
            .pipe(Effect.orDie);

          for (const row of orgOwners) {
            const lower = row.email.toLowerCase();

            if (!seen.has(lower)) {
              seen.add(lower);
              emails.push(row.email);
            }
          }

          return emails;
        });

      const clearAlertsBelowNewThresholds = (
        accountRow: RawBillingAccountRow,
        now: DateTime.Utc
      ) =>
        Effect.gen(function* resetClearedUsageAlerts() {
          const plan = yield* decodePlan(accountRow.plan).pipe(Effect.orDie);

          const status = yield* decodeStatus(accountRow.status).pipe(
            Effect.orDie
          );

          const limits = {
            betaMonthlyLimit: accountRow.betaMonthlyLimit,
            extraVolumeBlocks: accountRow.extraVolumeBlocks,
            plan,
            status,
          };

          const period = billingUsagePeriodFor(
            {
              createdAt: accountRow.createdAt,
              status,
              trialEndsAt: accountRow.trialEndsAt,
            },
            now
          );

          const combinedAllowance = monthlySendLimitFor(limits);
          const perOrgAllowance = perOrganizationMonthlySendLimitFor(limits);

          const combinedSent = yield* sumSentCountForAccountPeriod(
            accountRow.id,
            period.periodStart
          );

          if (perOrgAllowance === null) {
            if (
              !hasReachedUsageThreshold(combinedSent, combinedAllowance, 100)
            ) {
              yield* db
                .execute(sql`
                update billing_usage_periods
                set alert_100_sent_at = null
                where billing_account_id = ${accountRow.id}
                  and period_start = ${period.periodStart}
                  and alert_100_sent_at is not null
              `)
                .pipe(Effect.orDie);
            }

            if (
              !hasReachedUsageThreshold(combinedSent, combinedAllowance, 80)
            ) {
              yield* db
                .execute(sql`
                update billing_usage_periods
                set alert_80_sent_at = null
                where billing_account_id = ${accountRow.id}
                  and period_start = ${period.periodStart}
                  and alert_80_sent_at is not null
              `)
                .pipe(Effect.orDie);
            }

            return;
          }

          if (!hasReachedUsageThreshold(combinedSent, combinedAllowance, 100)) {
            yield* db
              .execute(sql`
              update billing_usage_periods
              set alert_100_sent_at = null
              where billing_account_id = ${accountRow.id}
                and period_start = ${period.periodStart}
                and sent_count < ${perOrgAllowance}
                and alert_100_sent_at is not null
            `)
              .pipe(Effect.orDie);
          }

          if (!hasReachedUsageThreshold(combinedSent, combinedAllowance, 80)) {
            yield* db
              .execute(sql`
              update billing_usage_periods
              set alert_80_sent_at = null
              where billing_account_id = ${accountRow.id}
                and period_start = ${period.periodStart}
                and sent_count * 5 < ${perOrgAllowance} * 4
                and alert_80_sent_at is not null
            `)
              .pipe(Effect.orDie);
          }
        });

      const loadAgencyBreakdown = (
        billingAccountId: string,
        periodStart: Date,
        perOrgAllowance: number,
        actingUserId: string,
        ownerUserId: string | null
      ) =>
        Effect.gen(function* readAgencyBreakdown() {
          const isBillingOwner =
            ownerUserId !== null && ownerUserId === actingUserId;

          const rows = isBillingOwner
            ? yield* db
                .execute<{
                  readonly id: string;
                  readonly name: string;
                  readonly sent_count: string | number | null;
                }>(sql`
                select
                  o.id,
                  o.name,
                  coalesce(u.sent_count, 0)::bigint as sent_count
                from organizations as o
                left join billing_usage_periods as u
                  on u.billing_account_id = o.billing_account_id
                  and u.organization_id = o.id
                  and u.period_start = ${periodStart}
                where o.billing_account_id = ${billingAccountId}
                order by coalesce(u.sent_count, 0) desc, o.name asc, o.id asc
              `)
                .pipe(
                  Effect.map((result) => result.rows),
                  Effect.orDie
                )
            : yield* db
                .execute<{
                  readonly id: string;
                  readonly name: string;
                  readonly sent_count: string | number | null;
                }>(sql`
                select
                  o.id,
                  o.name,
                  coalesce(u.sent_count, 0)::bigint as sent_count
                from organizations as o
                inner join members as m
                  on m.organization_id = o.id
                  and m.user_id = ${actingUserId}
                left join billing_usage_periods as u
                  on u.billing_account_id = o.billing_account_id
                  and u.organization_id = o.id
                  and u.period_start = ${periodStart}
                where o.billing_account_id = ${billingAccountId}
                order by coalesce(u.sent_count, 0) desc, o.name asc, o.id asc
              `)
                .pipe(
                  Effect.map((result) => result.rows),
                  Effect.orDie
                );

          return yield* pipe(
            rows,
            Effect.forEach((row) =>
              decodeAgencyOrganizationUsage({
                allowance: perOrgAllowance,
                organizationId: row.id,
                organizationName: row.name,
                sentCount: toSafeCount(row.sent_count),
              })
            ),
            Effect.orDie
          );
        });

      const claimAccountScopeAlert = (input: {
        readonly accountRow: RawBillingAccountRow;
        readonly allowance: number;
        readonly nowDate: Date;
        readonly periodStart: Date;
        readonly plan: Plan;
        readonly sentCount: number;
        readonly threshold: 80 | 100;
      }) =>
        db
          .transaction(() =>
            Effect.gen(function* claimAccountAlertTx() {
              yield* db
                .select({ id: billingAccounts.id })
                .from(billingAccounts)
                .where(eq(billingAccounts.id, input.accountRow.id))
                .for("no key update")
                .pipe(Effect.orDie);

              const alreadyClaimed =
                input.threshold === 100
                  ? yield* db
                      .execute<{ readonly exists: boolean }>(sql`
                      select exists(
                        select 1
                        from billing_usage_periods
                        where billing_account_id = ${input.accountRow.id}
                          and period_start = ${input.periodStart}
                          and alert_100_sent_at is not null
                      ) as exists
                    `)
                      .pipe(
                        Effect.map(({ rows }) => rows[0]?.exists === true),
                        Effect.orDie
                      )
                  : yield* db
                      .execute<{ readonly exists: boolean }>(sql`
                      select exists(
                        select 1
                        from billing_usage_periods
                        where billing_account_id = ${input.accountRow.id}
                          and period_start = ${input.periodStart}
                          and alert_80_sent_at is not null
                      ) as exists
                    `)
                      .pipe(
                        Effect.map(({ rows }) => rows[0]?.exists === true),
                        Effect.orDie
                      );

              yield* input.threshold === 100
                ? db
                    .execute(sql`
                    update billing_usage_periods
                    set
                      alert_100_sent_at = coalesce(alert_100_sent_at, ${input.nowDate}),
                      alert_80_sent_at = coalesce(alert_80_sent_at, ${input.nowDate})
                    where billing_account_id = ${input.accountRow.id}
                      and period_start = ${input.periodStart}
                      and (alert_100_sent_at is null or alert_80_sent_at is null)
                  `)
                    .pipe(Effect.orDie)
                : db
                    .execute(sql`
                    update billing_usage_periods
                    set alert_80_sent_at = coalesce(alert_80_sent_at, ${input.nowDate})
                    where billing_account_id = ${input.accountRow.id}
                      and period_start = ${input.periodStart}
                      and alert_80_sent_at is null
                  `)
                    .pipe(Effect.orDie);

              if (alreadyClaimed) {
                return Option.none<BillingUsageAlert>();
              }

              const ownerEmails = yield* ownerEmailsForBillingAccount(
                input.accountRow.id,
                input.accountRow.ownerUserId
              );

              return Option.some<BillingUsageAlert>({
                allowance: input.allowance,
                organizationName: null,
                ownerEmails,
                plan: input.plan,
                scope: "account",
                sentCount: input.sentCount,
                softBufferLimit: softBufferLimitFor(input.allowance),
                threshold: input.threshold,
              });
            })
          )
          .pipe(Effect.orDie);

      const claimAgencyCombinedAlert = (input: {
        readonly accountRow: RawBillingAccountRow;
        readonly combinedAllowance: number;
        readonly combinedSent: number;
        readonly nowDate: Date;
        readonly periodStart: Date;
        readonly perOrgAllowance: number;
        readonly plan: Plan;
        readonly threshold: 80 | 100;
      }) =>
        db
          .transaction(() =>
            Effect.gen(function* claimAgencyCombinedTx() {
              yield* db
                .select({ id: billingAccounts.id })
                .from(billingAccounts)
                .where(eq(billingAccounts.id, input.accountRow.id))
                .for("no key update")
                .pipe(Effect.orDie);

              const priorCombinedClaimed =
                input.threshold === 100
                  ? yield* db
                      .execute<{ readonly exists: boolean }>(sql`
                      select exists(
                        select 1
                        from billing_usage_periods
                        where billing_account_id = ${input.accountRow.id}
                          and period_start = ${input.periodStart}
                          and alert_100_sent_at is not null
                          and sent_count < ${input.perOrgAllowance}
                      ) as exists
                    `)
                      .pipe(
                        Effect.map(({ rows }) => rows[0]?.exists === true),
                        Effect.orDie
                      )
                  : yield* db
                      .execute<{ readonly exists: boolean }>(sql`
                      select exists(
                        select 1
                        from billing_usage_periods
                        where billing_account_id = ${input.accountRow.id}
                          and period_start = ${input.periodStart}
                          and alert_80_sent_at is not null
                          and sent_count * 5 < ${input.perOrgAllowance} * 4
                      ) as exists
                    `)
                      .pipe(
                        Effect.map(({ rows }) => rows[0]?.exists === true),
                        Effect.orDie
                      );

              const updatedCount =
                input.threshold === 100
                  ? yield* db
                      .execute<{ readonly organization_id: string }>(sql`
                      update billing_usage_periods
                      set
                        alert_100_sent_at = coalesce(alert_100_sent_at, ${input.nowDate}),
                        alert_80_sent_at = coalesce(alert_80_sent_at, ${input.nowDate})
                      where billing_account_id = ${input.accountRow.id}
                        and period_start = ${input.periodStart}
                        and alert_100_sent_at is null
                      returning organization_id
                    `)
                      .pipe(
                        Effect.map(({ rows }) => rows.length),
                        Effect.orDie
                      )
                  : yield* db
                      .execute<{ readonly organization_id: string }>(sql`
                      update billing_usage_periods
                      set alert_80_sent_at = coalesce(alert_80_sent_at, ${input.nowDate})
                      where billing_account_id = ${input.accountRow.id}
                        and period_start = ${input.periodStart}
                        and alert_80_sent_at is null
                      returning organization_id
                    `)
                      .pipe(
                        Effect.map(({ rows }) => rows.length),
                        Effect.orDie
                      );

              if (priorCombinedClaimed || updatedCount === 0) {
                return Option.none<BillingUsageAlert>();
              }

              const ownerEmails = yield* ownerEmailsForBillingAccount(
                input.accountRow.id,
                input.accountRow.ownerUserId
              );

              return Option.some<BillingUsageAlert>({
                allowance: input.combinedAllowance,
                organizationName: null,
                ownerEmails,
                plan: input.plan,
                scope: "account",
                sentCount: input.combinedSent,
                softBufferLimit: softBufferLimitFor(input.combinedAllowance),
                threshold: input.threshold,
              });
            })
          )
          .pipe(Effect.orDie);

      const claimAgencyPerOrgAlert = (input: {
        readonly accountRow: RawBillingAccountRow;
        readonly nowDate: Date;
        readonly organizationId: string;
        readonly organizationName: string;
        readonly orgSentCount: number;
        readonly periodStart: Date;
        readonly perOrgAllowance: number;
        readonly plan: Plan;
        readonly threshold: 80 | 100;
      }) =>
        Effect.gen(function* claimOrgAlert() {
          const claimed =
            input.threshold === 100
              ? yield* db
                  .execute<{ readonly organization_id: string }>(sql`
                  update billing_usage_periods
                  set
                    alert_100_sent_at = ${input.nowDate},
                    alert_80_sent_at = coalesce(alert_80_sent_at, ${input.nowDate})
                  where billing_account_id = ${input.accountRow.id}
                    and organization_id = ${input.organizationId}
                    and period_start = ${input.periodStart}
                    and alert_100_sent_at is null
                  returning organization_id
                `)
                  .pipe(
                    Effect.map(({ rows }) => rows.length > 0),
                    Effect.orDie
                  )
              : yield* db
                  .execute<{ readonly organization_id: string }>(sql`
                  update billing_usage_periods
                  set alert_80_sent_at = ${input.nowDate}
                  where billing_account_id = ${input.accountRow.id}
                    and organization_id = ${input.organizationId}
                    and period_start = ${input.periodStart}
                    and alert_80_sent_at is null
                  returning organization_id
                `)
                  .pipe(
                    Effect.map(({ rows }) => rows.length > 0),
                    Effect.orDie
                  );

          if (!claimed) {
            return Option.none<BillingUsageAlert>();
          }

          const ownerEmails =
            yield* ownerEmailsForOrganizationAndBillingAccount(
              input.organizationId,
              input.accountRow.ownerUserId
            );

          return Option.some<BillingUsageAlert>({
            allowance: input.perOrgAllowance,
            organizationName: input.organizationName,
            ownerEmails,
            plan: input.plan,
            scope: "organization",
            sentCount: input.orgSentCount,
            softBufferLimit: softBufferLimitFor(input.perOrgAllowance),
            threshold: input.threshold,
          });
        });

      const ownerEmailsForBillingAccount = (
        billingAccountId: string,
        ownerUserId: string | null
      ) =>
        Effect.gen(function* collectOwnerEmails() {
          const seen = new Set<string>();
          const emails: string[] = [];

          if (ownerUserId !== null) {
            const [primary] = yield* db
              .select({ email: users.email })
              .from(users)
              .where(eq(users.id, ownerUserId))
              .pipe(Effect.orDie);

            if (primary !== undefined) {
              const lower = primary.email.toLowerCase();

              if (!seen.has(lower)) {
                seen.add(lower);
                emails.push(primary.email);
              }
            }
          }

          const orgOwners = yield* db
            .select({ email: users.email })
            .from(organizations)
            .innerJoin(members, eq(members.organizationId, organizations.id))
            .innerJoin(users, eq(users.id, members.userId))
            .where(
              and(
                eq(organizations.billingAccountId, billingAccountId),
                eq(members.role, "owner")
              )
            )
            .orderBy(asc(members.createdAt), asc(members.id))
            .pipe(Effect.orDie);

          for (const row of orgOwners) {
            const lower = row.email.toLowerCase();

            if (!seen.has(lower)) {
              seen.add(lower);
              emails.push(row.email);
            }
          }

          return emails;
        });

      const pauseActiveSendsForOrganizations = (
        orgIds: readonly string[],
        nowDate: Date
      ) =>
        Effect.gen(function* pauseOrgSends() {
          if (orgIds.length === 0) {
            return;
          }

          yield* db
            .update(campaigns)
            .set({
              snapshotCursorContactId: sql`case when ${campaigns.status} = 'preparing' then null else ${campaigns.snapshotCursorContactId} end`,
              status: sql`case when ${campaigns.status} = 'preparing' then 'cancelled' else 'paused' end`,
              updatedAt: nowDate,
            })
            .where(
              and(
                inArray(campaigns.organizationId, orgIds),
                inArray(campaigns.status, ["preparing", "sending"])
              )
            )
            .pipe(Effect.orDie);

          yield* db
            .update(automations)
            .set({ status: "paused", updatedAt: nowDate })
            .where(
              and(
                inArray(automations.organizationId, orgIds),
                eq(automations.status, "active")
              )
            )
            .pipe(Effect.orDie);

          const orgIdList = sql.join(
            orgIds.map((id) => sql`${id}`),
            sql`, `
          );

          yield* db
            .execute(sql`
            update automation_runs
            set status = 'paused', updated_at = ${nowDate}
            where organization_id in (${orgIdList})
              and status in ('waiting', 'running')
          `)
            .pipe(Effect.orDie);
        });

      const pauseActiveSendsForBillingAccounts = (
        billingAccountIds: readonly string[],
        nowDate: Date
      ) =>
        Effect.gen(function* pauseSends() {
          if (billingAccountIds.length === 0) {
            return;
          }

          const orgRows = yield* db
            .select({ id: organizations.id })
            .from(organizations)
            .where(inArray(organizations.billingAccountId, billingAccountIds))
            .pipe(Effect.orDie);

          yield* pauseActiveSendsForOrganizations(
            orgRows.map((row) => row.id),
            nowDate
          );
        });

      const isOrganizationAccessReadOnly = (organizationId: OrganizationId) =>
        Effect.gen(function* checkOrgReadOnly() {
          const nowMs = yield* Clock.currentTimeMillis;
          const cached = getCachedGuard(organizationId, nowMs);

          if (cached !== undefined) {
            return cached.readOnly;
          }

          const [row] = yield* db
            .select({
              billingAccountId: billingAccounts.id,
              extraOrganizations: billingAccounts.extraOrganizations,
              plan: billingAccounts.plan,
              rankIndex: sql<number>`case when ${billingAccounts.status} in ('read_only', 'trialing', 'beta') then 0 else (
              select count(*)::int
              from organizations as sibling
              where sibling.billing_account_id = ${organizations.billingAccountId}
                and (sibling.created_at, sibling.id) < (${organizations.createdAt}, ${organizations.id})
            ) end`,
              status: billingAccounts.status,
            })
            .from(organizations)
            .innerJoin(
              billingAccounts,
              eq(billingAccounts.id, organizations.billingAccountId)
            )
            .where(eq(organizations.id, organizationId))
            .limit(1)
            .pipe(Effect.orDie);

          if (row === undefined) {
            setCachedGuard(organizationId, {
              accountRow: null,
              billingAccountId: null,
              combinedAllowance: 0,
              combinedSentCount: 0,
              expiresAtMs: nowMs + guardCacheTtlMs,
              firstSendRecorded: true,
              hasUsageSnapshot: false,
              limits: null,
              organizationName: "",
              orgSentCount: 0,
              periodEnd: null,
              periodStart: null,
              perOrgAllowance: null,
              plan: null,
              readOnly: false,
            });

            return false;
          }

          let readOnly = false;

          if (row.status === "read_only") {
            readOnly = true;
          } else {
            const status = yield* decodeStatus(row.status).pipe(Effect.orDie);

            if (status !== "trialing" && status !== "beta") {
              const plan = yield* decodePlan(row.plan).pipe(Effect.orDie);

              const limit = organizationLimitFor(
                plan,
                row.extraOrganizations,
                status
              );

              readOnly = Number(row.rankIndex) >= limit;
            }
          }

          setCachedGuard(organizationId, {
            accountRow: null,
            billingAccountId: row.billingAccountId,
            combinedAllowance: 0,
            combinedSentCount: 0,
            expiresAtMs: nowMs + guardCacheTtlMs,
            firstSendRecorded: true,
            hasUsageSnapshot: false,
            limits: null,
            organizationName: "",
            orgSentCount: 0,
            periodEnd: null,
            periodStart: null,
            perOrgAllowance: null,
            plan: null,
            readOnly,
          });

          return readOnly;
        });

      const ensureTrialInsideTransaction = (
        ownerUserId: string,
        now: DateTime.Utc
      ) =>
        Effect.gen(function* ensureOwnedAccount() {
          yield* db
            .select({ id: users.id })
            .from(users)
            .where(eq(users.id, ownerUserId))
            .for("no key update")
            .pipe(Effect.orDie);

          const [existing] = yield* db
            .select()
            .from(billingAccounts)
            .where(eq(billingAccounts.ownerUserId, ownerUserId))
            .orderBy(asc(billingAccounts.createdAt), asc(billingAccounts.id))
            .limit(1)
            .for("no key update")
            .pipe(Effect.orDie);

          if (existing !== undefined) {
            return existing;
          }

          const id = yield* withRandom(newBillingAccountId);
          const nowDate = DateTime.toDateUtc(now);
          const trialEndsAt = addDaysDate(now, TRIAL_DURATION_DAYS);

          const [inserted] = yield* db
            .insert(billingAccounts)
            .values({
              billingInterval: "monthly",
              createdAt: nowDate,
              extraOrganizations: 0,
              extraVolumeBlocks: 0,
              id,
              ownerUserId,
              plan: "pro",
              provider: "creem",
              status: "trialing",
              trialEndsAt,
              updatedAt: nowDate,
            })
            .returning()
            .pipe(Effect.orDie);

          if (inserted === undefined) {
            return yield* Effect.die(
              new Error("Expected inserted billing_accounts row")
            );
          }

          return inserted;
        });

      const resolveWebhookTargetAccount = (
        event: Exclude<BillingWebhookEvent, { readonly _tag: "ignored" }>
      ) =>
        Effect.gen(function* findTarget() {
          if (event.billingAccountId !== null) {
            const [byId] = yield* db
              .select()
              .from(billingAccounts)
              .where(eq(billingAccounts.id, event.billingAccountId))
              .for("no key update")
              .pipe(Effect.orDie);

            if (byId !== undefined) {
              return byId;
            }
          }

          if (event.providerSubscriptionId !== null) {
            const [bySub] = yield* db
              .select()
              .from(billingAccounts)
              .where(
                and(
                  eq(billingAccounts.provider, event.provider),
                  eq(
                    billingAccounts.providerSubscriptionId,
                    event.providerSubscriptionId
                  )
                )
              )
              .for("no key update")
              .pipe(Effect.orDie);

            if (bySub !== undefined) {
              return bySub;
            }
          }

          if (event.providerCustomerId !== null) {
            const [byCust] = yield* db
              .select()
              .from(billingAccounts)
              .where(
                and(
                  eq(billingAccounts.provider, event.provider),
                  eq(
                    billingAccounts.providerCustomerId,
                    event.providerCustomerId
                  )
                )
              )
              .for("no key update")
              .pipe(Effect.orDie);

            return byCust;
          }
        });

      const applyActivationWebhook = (
        target: RawBillingAccountRow,
        event: ActivationWebhookEvent,
        now: DateTime.Utc,
        nowDate: Date
      ) =>
        Effect.gen(function* applyActivation() {
          const existingPlan = yield* decodePlan(target.plan).pipe(
            Effect.orDie
          );

          const nextPlan = event.plan ?? existingPlan;
          const nextInterval = event.billingInterval ?? target.billingInterval;

          const isFreshCheckoutActivation =
            event._tag === "checkout_completed" ||
            target.providerSubscriptionId === null ||
            target.providerSubscriptionId !== event.providerSubscriptionId ||
            target.status === "read_only" ||
            target.status === "trialing";

          const nextAddOns = isFreshCheckoutActivation
            ? { extraOrganizations: 0, extraVolumeBlocks: 0 }
            : normalizedAddOnsForPlan(
                nextPlan,
                target.extraOrganizations,
                target.extraVolumeBlocks
              );

          const nextStatus =
            event._tag === "subscription_updated" ? target.status : "active";

          const [updated] = yield* db
            .update(billingAccounts)
            .set(
              nextStatus === "active"
                ? {
                    betaMonthlyLimit: null,
                    billingInterval: nextInterval,
                    deleteAfter: null,
                    extraOrganizations: nextAddOns.extraOrganizations,
                    extraVolumeBlocks: nextAddOns.extraVolumeBlocks,
                    graceEndsAt: null,
                    plan: nextPlan,
                    providerCustomerId: event.providerCustomerId,
                    providerSubscriptionId: event.providerSubscriptionId,
                    readOnlyLastReminderDay: null,
                    readOnlySince: null,
                    status: "active",
                    updatedAt: nowDate,
                  }
                : {
                    billingInterval: nextInterval,
                    extraOrganizations: nextAddOns.extraOrganizations,
                    extraVolumeBlocks: nextAddOns.extraVolumeBlocks,
                    plan: nextPlan,
                    providerCustomerId: event.providerCustomerId,
                    providerSubscriptionId: event.providerSubscriptionId,
                    updatedAt: nowDate,
                  }
            )
            .where(eq(billingAccounts.id, target.id))
            .returning()
            .pipe(Effect.orDie);

          if (updated !== undefined) {
            yield* clearAlertsBelowNewThresholds(updated, now);

            if (updated.status === "active" || updated.status === "past_due") {
              const limit = organizationLimitFor(
                nextPlan,
                nextAddOns.extraOrganizations,
                updated.status
              );

              const orgRows = yield* db
                .select({ id: organizations.id })
                .from(organizations)
                .where(eq(organizations.billingAccountId, updated.id))
                .orderBy(asc(organizations.createdAt), asc(organizations.id))
                .pipe(Effect.orDie);

              if (orgRows.length > limit) {
                yield* pauseActiveSendsForOrganizations(
                  orgRows.slice(limit).map((row) => row.id),
                  nowDate
                );
              }
            }
          }

          const trialConverted =
            target.status === "trialing" && nextStatus === "active"
              ? {
                  billingAccountId: BillingAccountIdSchema.make(target.id),
                  billingInterval: yield* decodeBillingInterval(
                    nextInterval
                  ).pipe(Effect.orDie),
                  ownerUserId:
                    target.ownerUserId === null
                      ? null
                      : UserIdSchema.make(target.ownerUserId),
                  plan: nextPlan,
                }
              : null;

          return {
            notification: null,
            status: "processed",
            trialConverted,
          } satisfies AppliedBillingWebhookResult;
        });

      const applyPastDueWebhook = (
        target: RawBillingAccountRow,
        event: PastDueWebhookEvent,
        now: DateTime.Utc,
        nowDate: Date
      ) =>
        Effect.gen(function* applyPastDue() {
          if (target.status === "beta" || target.status === "read_only") {
            return {
              notification: null,
              status: "ignored",
            } satisfies AppliedBillingWebhookResult;
          }

          const existingGraceEndsAt =
            target.status === "past_due" ? target.graceEndsAt : null;

          const alreadyPastDue = existingGraceEndsAt !== null;

          const graceEndsAtDate =
            existingGraceEndsAt ?? addDaysDate(now, PAST_DUE_GRACE_DAYS);

          yield* db
            .update(billingAccounts)
            .set({
              betaMonthlyLimit: null,
              deleteAfter: null,
              graceEndsAt: graceEndsAtDate,
              providerCustomerId:
                event.providerCustomerId ?? target.providerCustomerId,
              providerSubscriptionId:
                event.providerSubscriptionId ?? target.providerSubscriptionId,
              readOnlyLastReminderDay: null,
              readOnlySince: null,
              status: "past_due",
              updatedAt: nowDate,
            })
            .where(eq(billingAccounts.id, target.id))
            .pipe(Effect.orDie);

          if (alreadyPastDue) {
            return {
              notification: null,
              status: "processed",
            } satisfies AppliedBillingWebhookResult;
          }

          const ownerEmails = yield* ownerEmailsForBillingAccount(
            target.id,
            target.ownerUserId
          );

          return {
            notification: {
              _tag: "payment_failed",
              graceEndsAt: DateTime.fromDateUnsafe(graceEndsAtDate),
              ownerEmails,
            },
            status: "processed",
          } satisfies AppliedBillingWebhookResult;
        });

      const applyCanceledWebhook = (
        target: RawBillingAccountRow,
        event: CanceledWebhookEvent,
        now: DateTime.Utc,
        nowDate: Date
      ) =>
        Effect.gen(function* applyCanceled() {
          if (target.status === "beta") {
            return {
              notification: null,
              status: "ignored",
            } satisfies AppliedBillingWebhookResult;
          }

          const alreadyReadOnly =
            target.status === "read_only" &&
            target.readOnlySince !== null &&
            target.deleteAfter !== null;

          if (alreadyReadOnly) {
            return {
              notification: null,
              status: "processed",
            } satisfies AppliedBillingWebhookResult;
          }

          const deleteAfterDate = addDaysDate(now, READ_ONLY_RETENTION_DAYS);

          yield* db
            .update(billingAccounts)
            .set({
              betaMonthlyLimit: null,
              deleteAfter: deleteAfterDate,
              graceEndsAt: null,
              providerCustomerId:
                event.providerCustomerId ?? target.providerCustomerId,
              providerSubscriptionId:
                event.providerSubscriptionId ?? target.providerSubscriptionId,
              readOnlyLastReminderDay: 1,
              readOnlySince: nowDate,
              status: "read_only",
              updatedAt: nowDate,
            })
            .where(eq(billingAccounts.id, target.id))
            .pipe(Effect.orDie);

          yield* pauseActiveSendsForBillingAccounts([target.id], nowDate);

          const orgCount = yield* countOrganizations(target.id);

          if (orgCount === 0) {
            return {
              notification: null,
              status: "processed",
            } satisfies AppliedBillingWebhookResult;
          }

          const ownerEmails = yield* ownerEmailsForBillingAccount(
            target.id,
            target.ownerUserId
          );

          return {
            notification: {
              _tag: "read_only_day_1",
              deleteAfter: DateTime.fromDateUnsafe(deleteAfterDate),
              ownerEmails,
            },
            status: "processed",
          } satisfies AppliedBillingWebhookResult;
        });

      const claimAgencyUsageAlert = (input: {
        readonly account: RawBillingAccountRow;
        readonly alert100SentAt: Date | null;
        readonly alert80SentAt: Date | null;
        readonly combinedAllowance: number;
        readonly combinedSentCount: number;
        readonly nowDate: Date;
        readonly organizationId: OrganizationId;
        readonly organizationName: string;
        readonly orgSentCount: number;
        readonly periodStart: Date;
        readonly perOrgAllowance: number;
        readonly plan: Plan;
      }) =>
        Effect.gen(function* evaluateAgencyUsageAlert() {
          if (
            hasReachedUsageThreshold(
              input.combinedSentCount,
              input.combinedAllowance,
              100
            )
          ) {
            const combinedClaim = yield* claimAgencyCombinedAlert({
              accountRow: input.account,
              combinedAllowance: input.combinedAllowance,
              combinedSent: input.combinedSentCount,
              nowDate: input.nowDate,
              periodStart: input.periodStart,
              perOrgAllowance: input.perOrgAllowance,
              plan: input.plan,
              threshold: 100,
            });

            if (Option.isSome(combinedClaim)) {
              return combinedClaim;
            }
          }

          if (
            input.alert100SentAt === null &&
            hasReachedUsageThreshold(
              input.orgSentCount,
              input.perOrgAllowance,
              100
            )
          ) {
            return yield* claimAgencyPerOrgAlert({
              accountRow: input.account,
              nowDate: input.nowDate,
              organizationId: input.organizationId,
              organizationName: input.organizationName,
              orgSentCount: input.orgSentCount,
              periodStart: input.periodStart,
              perOrgAllowance: input.perOrgAllowance,
              plan: input.plan,
              threshold: 100,
            });
          }

          if (
            hasReachedUsageThreshold(
              input.combinedSentCount,
              input.combinedAllowance,
              80
            )
          ) {
            const combinedClaim = yield* claimAgencyCombinedAlert({
              accountRow: input.account,
              combinedAllowance: input.combinedAllowance,
              combinedSent: input.combinedSentCount,
              nowDate: input.nowDate,
              periodStart: input.periodStart,
              perOrgAllowance: input.perOrgAllowance,
              plan: input.plan,
              threshold: 80,
            });

            if (Option.isSome(combinedClaim)) {
              return combinedClaim;
            }
          }

          if (
            input.alert80SentAt === null &&
            hasReachedUsageThreshold(
              input.orgSentCount,
              input.perOrgAllowance,
              80
            )
          ) {
            return yield* claimAgencyPerOrgAlert({
              accountRow: input.account,
              nowDate: input.nowDate,
              organizationId: input.organizationId,
              organizationName: input.organizationName,
              orgSentCount: input.orgSentCount,
              periodStart: input.periodStart,
              perOrgAllowance: input.perOrgAllowance,
              plan: input.plan,
              threshold: 80,
            });
          }

          return Option.none<BillingUsageAlert>();
        });

      const loadUsageGuardSnapshot = (
        organizationId: OrganizationId,
        now: DateTime.Utc
      ) =>
        Effect.gen(function* loadGuardSnapshot() {
          const nowMs = yield* Clock.currentTimeMillis;

          const [joined] = yield* db
            .select({
              account: billingAccounts,
              organizationName: organizations.name,
              rankIndex: sql<number>`case when ${billingAccounts.status} in ('read_only', 'trialing', 'beta') then 0 else (
              select count(*)::int
              from organizations as sibling
              where sibling.billing_account_id = ${organizations.billingAccountId}
                and (sibling.created_at, sibling.id) < (${organizations.createdAt}, ${organizations.id})
            ) end`,
            })
            .from(organizations)
            .innerJoin(
              billingAccounts,
              eq(billingAccounts.id, organizations.billingAccountId)
            )
            .where(eq(organizations.id, organizationId))
            .pipe(Effect.orDie);

          if (joined === undefined) {
            const unlinked: CachedBillingGuard = {
              accountRow: null,
              billingAccountId: null,
              combinedAllowance: 0,
              combinedSentCount: 0,
              expiresAtMs: nowMs + guardCacheTtlMs,
              firstSendRecorded: true,
              hasUsageSnapshot: true,
              limits: null,
              organizationName: "",
              orgSentCount: 0,
              periodEnd: null,
              periodStart: null,
              perOrgAllowance: null,
              plan: null,
              readOnly: false,
            };

            setCachedGuard(organizationId, unlinked);

            return unlinked;
          }

          const { account, organizationName, rankIndex } = joined;
          const plan = yield* decodePlan(account.plan).pipe(Effect.orDie);
          const status = yield* decodeStatus(account.status).pipe(Effect.orDie);

          const limits = {
            betaMonthlyLimit: account.betaMonthlyLimit,
            extraVolumeBlocks: account.extraVolumeBlocks,
            plan,
            status,
          };

          const period = billingUsagePeriodFor(
            {
              createdAt: account.createdAt,
              status,
              trialEndsAt: account.trialEndsAt,
            },
            now
          );

          const perOrgAllowance = perOrganizationMonthlySendLimitFor(limits);
          const combinedAllowance = monthlySendLimitFor(limits);

          const orgUsage =
            perOrgAllowance === null
              ? undefined
              : yield* orgPeriodUsageRow(
                  account.id,
                  organizationId,
                  period.periodStart
                );

          const combinedSentCount = yield* sumSentCountForAccountPeriod(
            account.id,
            period.periodStart
          );

          const orgSentCount =
            perOrgAllowance === null
              ? combinedSentCount
              : toSafeCount(orgUsage?.sentCount);

          let readOnly = false;

          if (status === "read_only") {
            readOnly = true;
          } else if (status !== "trialing" && status !== "beta") {
            const limit = organizationLimitFor(
              plan,
              account.extraOrganizations,
              status
            );

            readOnly = Number(rankIndex) >= limit;
          }

          const snapshot: CachedBillingGuard = {
            accountRow: account,
            billingAccountId: account.id,
            combinedAllowance,
            combinedSentCount,
            expiresAtMs: nowMs + guardCacheTtlMs,
            firstSendRecorded: account.firstSendAt !== null,
            hasUsageSnapshot: true,
            limits,
            organizationName,
            orgSentCount,
            periodEnd: period.periodEnd,
            periodStart: period.periodStart,
            perOrgAllowance,
            plan,
            readOnly,
          };

          setCachedGuard(organizationId, snapshot);

          return snapshot;
        });

      const requeuePendingUsageChunk = (
        chunk: readonly PendingUsageDelta[]
      ) => {
        for (const entry of chunk) {
          const key = usageKeyOf(
            entry.billingAccountId,
            entry.organizationId,
            entry.periodStart
          );

          const existing = pendingUsage.get(key);

          if (existing !== undefined) {
            existing.delta += entry.delta;

            if (DateTime.isGreaterThan(entry.latestNow, existing.latestNow)) {
              existing.latestNow = entry.latestNow;
            }
          } else if (pendingUsage.size < MAX_PENDING_USAGE_ENTRIES) {
            pendingUsage.set(key, { ...entry });
          }
        }
      };

      const dispatchClaimedAlertBestEffort = (alert: BillingUsageAlert) => {
        if (Option.isNone(systemMailer)) {
          return Effect.void;
        }

        const mailer = systemMailer.value;

        return Effect.forEach(
          alert.ownerEmails,
          (to) => {
            const sendEffect = sendBillingUsageAlertEmail({
              allowance: alert.allowance,
              organizationName: alert.organizationName,
              plan: alert.plan,
              scope: alert.scope,
              sentCount: alert.sentCount,
              softBufferLimit: alert.softBufferLimit,
              threshold: alert.threshold,
              to,
            }).pipe(Effect.provideService(SystemMailer, mailer));

            return Option.isSome(publicUrl)
              ? sendEffect.pipe(
                  Effect.provideService(PublicUrl, publicUrl.value)
                )
              : sendEffect;
          },
          { discard: true }
        ).pipe(
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.failCause(cause)
              : Effect.logWarning(
                  "Failed to dispatch billing usage alert email after coalesced flush"
                )
          )
        );
      };

      const evaluateAndClaimAlertForFlushedRow = (
        entry: PendingUsageDelta,
        row: {
          readonly alert80SentAt: Date | null;
          readonly alert100SentAt: Date | null;
          readonly otherSentCount: string | number;
          readonly sentCount: string | number;
        }
      ) =>
        Effect.gen(function* evaluateFlushedAlert() {
          const orgSentCount = toSafeCount(row.sentCount);

          const combinedSentCount =
            orgSentCount + toSafeCount(row.otherSentCount);

          syncGuardCacheAfterSend({
            billingAccountId: entry.billingAccountId,
            combinedSentCount,
            organizationId: entry.organizationId,
            orgSentCount,
            periodStart: entry.periodStart,
            recordFirstSend: false,
          });

          // WARNING: only claim 80%/100% alerts in a background flush when SystemMailer is available to deliver them; otherwise guardCache now holds the >=80% count so the next synchronous send claims and emails the alert without dropping it.
          if (Option.isNone(systemMailer)) {
            return;
          }

          const perOrgAllowance = perOrganizationMonthlySendLimitFor(
            entry.limits
          );

          const combinedAllowance = monthlySendLimitFor(entry.limits);
          const nowDate = DateTime.toDateUtc(entry.latestNow);

          let claimed: Option.Option<BillingUsageAlert> = Option.none();

          if (perOrgAllowance === null) {
            if (
              row.alert100SentAt === null &&
              hasReachedUsageThreshold(
                combinedSentCount,
                combinedAllowance,
                100
              )
            ) {
              claimed = yield* claimAccountScopeAlert({
                accountRow: entry.accountRow,
                allowance: combinedAllowance,
                nowDate,
                periodStart: entry.periodStart,
                plan: entry.plan,
                sentCount: combinedSentCount,
                threshold: 100,
              });
            } else if (
              row.alert80SentAt === null &&
              hasReachedUsageThreshold(combinedSentCount, combinedAllowance, 80)
            ) {
              claimed = yield* claimAccountScopeAlert({
                accountRow: entry.accountRow,
                allowance: combinedAllowance,
                nowDate,
                periodStart: entry.periodStart,
                plan: entry.plan,
                sentCount: combinedSentCount,
                threshold: 80,
              });
            }
          } else {
            claimed = yield* claimAgencyUsageAlert({
              account: entry.accountRow,
              alert100SentAt: row.alert100SentAt,
              alert80SentAt: row.alert80SentAt,
              combinedAllowance,
              combinedSentCount,
              nowDate,
              organizationId: entry.organizationId,
              organizationName: entry.organizationName,
              orgSentCount,
              periodStart: entry.periodStart,
              perOrgAllowance,
              plan: entry.plan,
            });
          }

          if (Option.isSome(claimed)) {
            yield* dispatchClaimedAlertBestEffort(claimed.value);
          }
        });

      const flushPendingUsage = flushSemaphore.withPermits(1)(
        Effect.gen(function* flushCoalescedUsage() {
          if (pendingUsage.size === 0) {
            return;
          }

          const batch = [...pendingUsage.values()].toSorted((a, b) => {
            const accountCmp = compareAscii(
              a.billingAccountId,
              b.billingAccountId
            );

            if (accountCmp !== 0) {
              return accountCmp;
            }

            const orgCmp = compareAscii(a.organizationId, b.organizationId);

            if (orgCmp !== 0) {
              return orgCmp;
            }

            return a.periodStart.getTime() - b.periodStart.getTime();
          });

          pendingUsage.clear();

          for (
            let offset = 0;
            offset < batch.length;
            offset += USAGE_FLUSH_CHUNK_SIZE
          ) {
            const chunk = batch.slice(offset, offset + USAGE_FLUSH_CHUNK_SIZE);

            const entryByKey = new Map(
              chunk.map((entry) => [
                usageKeyOf(
                  entry.billingAccountId,
                  entry.organizationId,
                  entry.periodStart
                ),
                entry,
              ])
            );

            const payload = JSON.stringify(
              chunk.map((entry) => ({
                billing_account_id: entry.billingAccountId,
                delta: entry.delta,
                organization_id: entry.organizationId,
                period_end: entry.periodEnd.toISOString(),
                period_start: entry.periodStart.toISOString(),
              }))
            );

            const flushedRows = yield* db
              .execute<{
                readonly alert80SentAt: Date | null;
                readonly alert100SentAt: Date | null;
                readonly billingAccountId: string;
                readonly organizationId: string;
                readonly otherSentCount: string | number;
                readonly periodStart: Date;
                readonly sentCount: string | number;
              }>(sql`
              with batch as (
                select
                  x.billing_account_id,
                  x.organization_id,
                  x.period_start::timestamptz as period_start,
                  x.period_end::timestamptz as period_end,
                  x.delta::bigint as delta
                from jsonb_to_recordset(${payload}::jsonb) as x(
                  billing_account_id text,
                  organization_id text,
                  period_start text,
                  period_end text,
                  delta bigint
                )
              ),
              upserted as (
                insert into billing_usage_periods (
                  billing_account_id,
                  organization_id,
                  period_start,
                  period_end,
                  sent_count
                )
                select
                  b.billing_account_id,
                  b.organization_id,
                  b.period_start,
                  b.period_end,
                  b.delta
                from batch b
                inner join billing_accounts ba
                  on ba.id = b.billing_account_id
                order by b.billing_account_id asc, b.organization_id asc, b.period_start asc
                on conflict (billing_account_id, organization_id, period_start)
                do update set
                  sent_count = billing_usage_periods.sent_count + excluded.sent_count,
                  period_end = greatest(billing_usage_periods.period_end, excluded.period_end)
                returning
                  billing_account_id as "billingAccountId",
                  organization_id as "organizationId",
                  period_start as "periodStart",
                  sent_count as "sentCount",
                  alert_80_sent_at as "alert80SentAt",
                  alert_100_sent_at as "alert100SentAt"
              )
              select
                u."billingAccountId",
                u."organizationId",
                u."periodStart",
                u."sentCount",
                u."alert80SentAt",
                u."alert100SentAt",
                coalesce((
                  select sum(other.sent_count)::bigint
                  from billing_usage_periods other
                  where other.billing_account_id = u."billingAccountId"
                    and other.period_start = u."periodStart"
                    and other.organization_id <> u."organizationId"
                ), 0)::bigint as "otherSentCount"
              from upserted u
            `)
              .pipe(
                Effect.map(({ rows }) => rows),
                Effect.orDie,
                Effect.catchCause((cause) =>
                  Cause.hasInterruptsOnly(cause)
                    ? Effect.failCause(cause)
                    : Effect.sync(() => {
                        requeuePendingUsageChunk(chunk);
                      }).pipe(
                        Effect.andThen(
                          Effect.logWarning(
                            "Failed to flush coalesced billing_usage_periods updates"
                          )
                        ),
                        Effect.as([])
                      )
                )
              );

            yield* Effect.forEach(
              flushedRows,
              (row) => {
                const key = usageKeyOf(
                  row.billingAccountId,
                  row.organizationId,
                  row.periodStart
                );

                const entry = entryByKey.get(key);

                return entry === undefined
                  ? Effect.void
                  : evaluateAndClaimAlertForFlushedRow(entry, row);
              },
              { discard: true }
            ).pipe(
              Effect.catchCause((cause) =>
                Cause.hasInterruptsOnly(cause)
                  ? Effect.failCause(cause)
                  : Effect.logWarning(
                      "Failed to evaluate billing usage alert after coalesced flush"
                    )
              )
            );
          }
        }).pipe(Effect.uninterruptible)
      );

      if (coalesceUsage) {
        // WARNING: register the shutdown drain before forkScoped so LIFO scope close interrupts the periodic loop first (waiting for any in-flight uninterruptible flush) and then drains remaining deltas.
        yield* Effect.addFinalizer(() =>
          flushPendingUsage.pipe(
            Effect.timeoutOption(USAGE_SHUTDOWN_FLUSH_TIMEOUT),
            Effect.flatMap((completed) =>
              Option.isNone(completed)
                ? Effect.logWarning(
                    "Timed out flushing coalesced billing_usage_periods updates during shutdown"
                  )
                : Effect.void
            )
          )
        );

        yield* Effect.forkScoped(
          Effect.sleep(flushInterval).pipe(
            Effect.andThen(
              Effect.repeat(flushPendingUsage, Schedule.spaced(flushInterval))
            )
          )
        );
      }

      const recordAcceptedSendsForOrgDirect = (
        organizationId: OrganizationId,
        count: number,
        now: DateTime.Utc
      ) =>
        Effect.gen(function* recordOrgAcceptedSends() {
          const delta = Math.trunc(count);

          if (!(delta > 0)) {
            return Option.none<BillingUsageAlert>();
          }

          const [joined] = yield* db
            .select({
              account: billingAccounts,
              organizationName: organizations.name,
            })
            .from(organizations)
            .innerJoin(
              billingAccounts,
              eq(billingAccounts.id, organizations.billingAccountId)
            )
            .where(eq(organizations.id, organizationId))
            .pipe(Effect.orDie);

          if (joined === undefined) {
            return Option.none<BillingUsageAlert>();
          }

          const { account, organizationName } = joined;
          const plan = yield* decodePlan(account.plan).pipe(Effect.orDie);
          const status = yield* decodeStatus(account.status).pipe(Effect.orDie);

          const limits = {
            betaMonthlyLimit: account.betaMonthlyLimit,
            extraVolumeBlocks: account.extraVolumeBlocks,
            plan,
            status,
          };

          const period = billingUsagePeriodFor(
            {
              createdAt: account.createdAt,
              status,
              trialEndsAt: account.trialEndsAt,
            },
            now
          );

          const nowDate = DateTime.toDateUtc(now);

          if (account.firstSendAt === null) {
            yield* db
              .execute(sql`
              update billing_accounts
              set first_send_at = coalesce(first_send_at, ${nowDate})
              where id = ${account.id}
                and first_send_at is null
            `)
              .pipe(Effect.orDie);
          }

          const { rows } = yield* db
            .execute<{
              readonly alert80SentAt: Date | null;
              readonly alert100SentAt: Date | null;
              readonly otherSentCount: string | number;
              readonly sentCount: string | number;
            }>(sql`
            with upserted as (
              insert into billing_usage_periods (
                billing_account_id,
                organization_id,
                period_start,
                period_end,
                sent_count
              )
              values (
                ${account.id},
                ${organizationId},
                ${period.periodStart},
                ${period.periodEnd},
                ${delta}
              )
              on conflict (billing_account_id, organization_id, period_start)
              do update set
                sent_count = billing_usage_periods.sent_count + ${delta},
                period_end = greatest(billing_usage_periods.period_end, excluded.period_end)
              returning
                sent_count as "sentCount",
                alert_80_sent_at as "alert80SentAt",
                alert_100_sent_at as "alert100SentAt"
            )
            select
              u."sentCount",
              u."alert80SentAt",
              u."alert100SentAt",
              coalesce((
                select sum(other.sent_count)::bigint
                from billing_usage_periods other
                where other.billing_account_id = ${account.id}
                  and other.period_start = ${period.periodStart}
                  and other.organization_id <> ${organizationId}
              ), 0)::bigint as "otherSentCount"
            from upserted u
          `)
            .pipe(Effect.orDie);

          const [incremented] = rows;

          if (incremented === undefined) {
            return Option.none<BillingUsageAlert>();
          }

          const orgSentCount = toSafeCount(incremented.sentCount);

          const combinedSentCount =
            orgSentCount + toSafeCount(incremented.otherSentCount);

          syncGuardCacheAfterSend({
            billingAccountId: account.id,
            combinedSentCount,
            organizationId,
            orgSentCount,
            periodStart: period.periodStart,
            recordFirstSend: true,
          });

          const perOrgAllowance = perOrganizationMonthlySendLimitFor(limits);
          const combinedAllowance = monthlySendLimitFor(limits);

          if (perOrgAllowance === null) {
            if (
              incremented.alert100SentAt !== null &&
              incremented.alert80SentAt !== null
            ) {
              return Option.none<BillingUsageAlert>();
            }

            if (
              incremented.alert100SentAt === null &&
              hasReachedUsageThreshold(
                combinedSentCount,
                combinedAllowance,
                100
              )
            ) {
              return yield* claimAccountScopeAlert({
                accountRow: account,
                allowance: combinedAllowance,
                nowDate,
                periodStart: period.periodStart,
                plan,
                sentCount: combinedSentCount,
                threshold: 100,
              });
            }

            if (
              incremented.alert80SentAt === null &&
              hasReachedUsageThreshold(combinedSentCount, combinedAllowance, 80)
            ) {
              return yield* claimAccountScopeAlert({
                accountRow: account,
                allowance: combinedAllowance,
                nowDate,
                periodStart: period.periodStart,
                plan,
                sentCount: combinedSentCount,
                threshold: 80,
              });
            }

            return Option.none<BillingUsageAlert>();
          }

          return yield* claimAgencyUsageAlert({
            account,
            alert100SentAt: incremented.alert100SentAt,
            alert80SentAt: incremented.alert80SentAt,
            combinedAllowance,
            combinedSentCount,
            nowDate,
            organizationId,
            organizationName,
            orgSentCount,
            periodStart: period.periodStart,
            perOrgAllowance,
            plan,
          });
        });

      const recordAcceptedSendsForOrg = (
        organizationId: OrganizationId,
        count: number,
        now: DateTime.Utc
      ) =>
        Effect.gen(function* recordCoalescedOrDirect() {
          const delta = Math.trunc(count);

          if (!(delta > 0)) {
            return Option.none<BillingUsageAlert>();
          }

          if (!coalesceUsage) {
            return yield* recordAcceptedSendsForOrgDirect(
              organizationId,
              delta,
              now
            );
          }

          const nowMs = yield* Clock.currentTimeMillis;
          const cached = getCachedGuard(organizationId, nowMs);

          const snapshot =
            cached !== undefined && cached.hasUsageSnapshot
              ? cached
              : yield* loadUsageGuardSnapshot(organizationId, now);

          if (
            snapshot.billingAccountId === null ||
            snapshot.accountRow === null ||
            snapshot.periodStart === null ||
            snapshot.periodEnd === null ||
            snapshot.plan === null ||
            snapshot.limits === null
          ) {
            return Option.none<BillingUsageAlert>();
          }

          const nowDate = DateTime.toDateUtc(now);

          if (
            !snapshot.firstSendRecorded ||
            !isCachedEntryUnder75(snapshot, organizationId, nowDate, delta)
          ) {
            const key = usageKeyOf(
              snapshot.billingAccountId,
              organizationId,
              snapshot.periodStart
            );

            const pending = pendingUsage.get(key);
            let totalDelta = delta;

            if (pending !== undefined) {
              totalDelta += pending.delta;
              pendingUsage.delete(key);
            }

            return yield* recordAcceptedSendsForOrgDirect(
              organizationId,
              totalDelta,
              now
            );
          }

          const key = usageKeyOf(
            snapshot.billingAccountId,
            organizationId,
            snapshot.periodStart
          );

          const existing = pendingUsage.get(key);

          if (existing !== undefined) {
            existing.delta += delta;

            if (DateTime.isGreaterThan(now, existing.latestNow)) {
              existing.latestNow = now;
            }

            return Option.none<BillingUsageAlert>();
          }

          if (pendingUsage.size >= MAX_PENDING_USAGE_ENTRIES) {
            yield* flushPendingUsage;
          }

          pendingUsage.set(key, {
            accountRow: snapshot.accountRow,
            billingAccountId: snapshot.billingAccountId,
            delta,
            latestNow: now,
            limits: snapshot.limits,
            organizationId,
            organizationName: snapshot.organizationName,
            periodEnd: snapshot.periodEnd,
            periodStart: snapshot.periodStart,
            plan: snapshot.plan,
          });

          return Option.none<BillingUsageAlert>();
        });

      return {
        createHostedOrganization: (
          ownerUserId,
          name,
          now,
          onboardingGoal = null
        ) =>
          db
            .transaction(() =>
              Effect.gen(function* createOrgOnBillingAccount() {
                const account = yield* ensureTrialInsideTransaction(
                  ownerUserId,
                  now
                );

                if (account.status === "read_only") {
                  return yield* new BillingAccountReadOnly();
                }

                const plan = yield* decodePlan(account.plan).pipe(Effect.orDie);

                const status = yield* decodeStatus(account.status).pipe(
                  Effect.orDie
                );

                const limit = organizationLimitFor(
                  plan,
                  account.extraOrganizations,
                  status
                );

                const currentCount = yield* countOrganizations(account.id);

                if (currentCount >= limit) {
                  return yield* new OrganizationLimitReached({ limit, plan });
                }

                const id = yield* withRandom(newOrganizationId);
                const memberId = yield* withRandom(newMemberId);

                yield* db
                  .insert(organizations)
                  .values({
                    billingAccountId: account.id,
                    id,
                    name,
                    onboardingGoal,
                  })
                  .pipe(Effect.orDie);

                yield* db
                  .insert(members)
                  .values({
                    id: memberId,
                    organizationId: id,
                    role: "owner",
                    userId: ownerUserId,
                  })
                  .pipe(Effect.orDie);

                const created = yield* decodeOrganization({
                  id,
                  name,
                  onboardingGoal,
                  ownBillingAccount: true,
                  postalAddress: null,
                  role: "owner",
                  suspendedAt: null,
                  suspendedReason: null,
                  trackingDomain: null,
                  trackingDomainLastCheck: null,
                  trackingDomainVerifiedAt: null,
                }).pipe(Effect.orDie);

                invalidateAccountCache(account.id);

                return created;
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die)),

        forCurrentOrganization: (now, actingUserId) =>
          Effect.gen(function* readCurrentOrgBilling() {
            if (coalesceUsage) {
              yield* flushPendingUsage;
            }

            const organizationId = yield* currentOrganizationId;

            const [joined] = yield* db
              .select({
                account: billingAccounts,
                ownerEmail: users.email,
              })
              .from(organizations)
              .innerJoin(
                billingAccounts,
                eq(billingAccounts.id, organizations.billingAccountId)
              )
              .leftJoin(users, eq(users.id, billingAccounts.ownerUserId))
              .where(eq(organizations.id, organizationId))
              .pipe(Effect.orDie);

            if (joined === undefined) {
              return Option.none();
            }

            const count = yield* countOrganizations(joined.account.id);

            const payload = yield* buildBillingAccountPayload(
              joined.account,
              count
            ).pipe(Effect.orDie);

            const account = yield* decodeBillingAccount(payload).pipe(
              Effect.orDie
            );

            const period = billingUsagePeriodFor(
              {
                createdAt: joined.account.createdAt,
                status: account.status,
                trialEndsAt: joined.account.trialEndsAt,
              },
              now
            );

            const orgUsageRow = yield* orgPeriodUsageRow(
              joined.account.id,
              organizationId,
              period.periodStart
            );

            const orgSentCount = toSafeCount(orgUsageRow?.sentCount);
            const combinedAllowance = account.monthlySendLimit;
            const perOrgAllowance = account.perOrganizationMonthlySendLimit;

            const combinedSentCount = yield* sumSentCountForAccountPeriod(
              joined.account.id,
              period.periodStart
            );

            const usagePayload =
              perOrgAllowance === null
                ? {
                    alert80SentAt: toNullableUtc(
                      orgUsageRow?.alert80SentAt ?? null
                    ),
                    alert100SentAt: toNullableUtc(
                      orgUsageRow?.alert100SentAt ?? null
                    ),
                    combinedAllowance: null,
                    combinedSentCount: null,
                    combinedSoftBufferLimit: null,
                    highVolumeVerificationRequestedAt:
                      account.highVolumeVerificationRequestedAt,
                    monthlyAllowance: combinedAllowance,
                    organizationBreakdown: null,
                    periodEnd: DateTime.fromDateUnsafe(period.periodEnd),
                    periodStart: DateTime.fromDateUnsafe(period.periodStart),
                    sentCount: combinedSentCount,
                    softBufferLimit: softBufferLimitFor(combinedAllowance),
                  }
                : {
                    alert80SentAt: toNullableUtc(
                      orgUsageRow?.alert80SentAt ?? null
                    ),
                    alert100SentAt: toNullableUtc(
                      orgUsageRow?.alert100SentAt ?? null
                    ),
                    combinedAllowance,
                    combinedSentCount,
                    combinedSoftBufferLimit:
                      softBufferLimitFor(combinedAllowance),
                    highVolumeVerificationRequestedAt:
                      account.highVolumeVerificationRequestedAt,
                    monthlyAllowance: perOrgAllowance,
                    organizationBreakdown: yield* loadAgencyBreakdown(
                      joined.account.id,
                      period.periodStart,
                      perOrgAllowance,
                      actingUserId,
                      joined.account.ownerUserId
                    ),
                    periodEnd: DateTime.fromDateUnsafe(period.periodEnd),
                    periodStart: DateTime.fromDateUnsafe(period.periodStart),
                    sentCount: orgSentCount,
                    softBufferLimit: softBufferLimitFor(perOrgAllowance),
                  };

            const usage = yield* decodeOrganizationBillingUsage(
              usagePayload
            ).pipe(Effect.orDie);

            return Option.some({
              account,
              ownerEmail: joined.ownerEmail,
              providerCustomerId: joined.account.providerCustomerId,
              providerSubscriptionId: joined.account.providerSubscriptionId,
              usage,
            });
          }),

        isCurrentOrganizationReadOnly: Effect.gen(
          function* currentOrgReadOnly() {
            const organizationId = yield* currentOrganizationId;

            return yield* isOrganizationAccessReadOnly(organizationId);
          }
        ),

        isOrganizationReadOnly: (organizationId) =>
          isOrganizationAccessReadOnly(organizationId),

        planStatusForOrganization: (organizationId) =>
          Effect.gen(function* lookupPlanStatus() {
            const [row] = yield* db
              .select({
                plan: billingAccounts.plan,
                status: billingAccounts.status,
              })
              .from(organizations)
              .innerJoin(
                billingAccounts,
                eq(billingAccounts.id, organizations.billingAccountId)
              )
              .where(eq(organizations.id, organizationId))
              .pipe(Effect.orDie);

            if (row === undefined) {
              return Option.none();
            }

            const plan = yield* decodePlan(row.plan).pipe(Effect.orDie);
            const status = yield* decodeStatus(row.status).pipe(Effect.orDie);

            return Option.some({ plan, status });
          }),

        checkSendVolume: (mode, now) =>
          Effect.gen(function* checkCurrentOrgSendVolume() {
            const organizationId = yield* currentOrganizationId;
            const nowDate = DateTime.toDateUtc(now);

            if (guardCacheTtlMs > 0) {
              const nowMs = yield* Clock.currentTimeMillis;
              const cached = getCachedGuard(organizationId, nowMs);

              if (
                cached !== undefined &&
                cached.hasUsageSnapshot &&
                isCachedEntryUnder75(cached, organizationId, nowDate, 0)
              ) {
                return;
              }
            }

            if (coalesceUsage) {
              yield* flushPendingUsage;
            }

            const snapshot = yield* loadUsageGuardSnapshot(organizationId, now);

            if (snapshot.billingAccountId === null || snapshot.plan === null) {
              return;
            }

            if (snapshot.perOrgAllowance !== null) {
              const perOrgLimit =
                mode === "campaign"
                  ? snapshot.perOrgAllowance
                  : softBufferLimitFor(snapshot.perOrgAllowance);

              if (snapshot.orgSentCount >= perOrgLimit) {
                return yield* new PlanVolumeLimitReached({
                  allowance: snapshot.perOrgAllowance,
                  limit: perOrgLimit,
                  plan: snapshot.plan,
                  scope: "organization",
                  sentCount: snapshot.orgSentCount,
                });
              }
            }

            const combinedLimit =
              mode === "campaign"
                ? snapshot.combinedAllowance
                : softBufferLimitFor(snapshot.combinedAllowance);

            if (snapshot.combinedSentCount >= combinedLimit) {
              return yield* new PlanVolumeLimitReached({
                allowance: snapshot.combinedAllowance,
                limit: combinedLimit,
                plan: snapshot.plan,
                scope: "account",
                sentCount: snapshot.combinedSentCount,
              });
            }
          }),

        recordAcceptedSend: (now) =>
          Effect.gen(function* recordSingleAcceptedSend() {
            const organizationId = yield* currentOrganizationId;

            return yield* recordAcceptedSendsForOrg(organizationId, 1, now);
          }),

        recordAcceptedSends: (count, now) =>
          Effect.gen(function* recordBatchedAcceptedSends() {
            const organizationId = yield* currentOrganizationId;

            return yield* recordAcceptedSendsForOrg(organizationId, count, now);
          }),

        extendTrial: (now) =>
          Effect.gen(function* extendCurrentOrgTrial() {
            const organizationId = yield* currentOrganizationId;

            return yield* db
              .transaction(() =>
                Effect.gen(function* extendTrialTx() {
                  const [orgRow] = yield* db
                    .select({
                      billingAccountId: organizations.billingAccountId,
                    })
                    .from(organizations)
                    .where(eq(organizations.id, organizationId))
                    .pipe(Effect.orDie);

                  if (
                    orgRow === undefined ||
                    orgRow.billingAccountId === null
                  ) {
                    return Option.none<BillingAccount>();
                  }

                  const [existing] = yield* db
                    .select()
                    .from(billingAccounts)
                    .where(eq(billingAccounts.id, orgRow.billingAccountId))
                    .for("update")
                    .pipe(Effect.orDie);

                  if (existing === undefined) {
                    return Option.none<BillingAccount>();
                  }

                  const nowDate = DateTime.toDateUtc(now);

                  if (existing.trialExtendedAt !== null) {
                    return yield* new TrialExtensionNotEligible({
                      detail:
                        "This trial has already been extended once. Choose a plan in Billing to continue sending.",
                    });
                  }

                  if (existing.firstSendAt !== null) {
                    return yield* new TrialExtensionNotEligible({
                      detail:
                        "Trial extensions are only available before your first email is sent.",
                    });
                  }

                  const [priorSend] = yield* db
                    .execute<{ readonly has_sends: boolean }>(sql`
                    select exists (
                      select 1 from billing_usage_periods
                      where billing_account_id = ${existing.id}
                        and sent_count > 0
                    ) as has_sends
                  `)
                    .pipe(
                      Effect.map(({ rows }) => rows),
                      Effect.orDie
                    );

                  if (priorSend?.has_sends === true) {
                    return yield* new TrialExtensionNotEligible({
                      detail:
                        "Trial extensions are only available before your first email is sent.",
                    });
                  }

                  if (existing.providerSubscriptionId !== null) {
                    return yield* new TrialExtensionNotEligible({
                      detail:
                        "Accounts with a subscription cannot extend a trial.",
                    });
                  }

                  if (
                    existing.status !== "trialing" &&
                    existing.status !== "read_only"
                  ) {
                    return yield* new TrialExtensionNotEligible({
                      detail:
                        "Only active or expired read-only trials can be extended.",
                    });
                  }

                  if (
                    existing.status === "read_only" &&
                    (existing.deleteAfter === null ||
                      existing.deleteAfter.getTime() <= nowDate.getTime())
                  ) {
                    return yield* new TrialExtensionNotEligible({
                      detail:
                        "The recovery window for this expired trial has passed.",
                    });
                  }

                  const baseDate =
                    existing.trialEndsAt !== null &&
                    existing.trialEndsAt.getTime() > nowDate.getTime()
                      ? existing.trialEndsAt
                      : nowDate;

                  const newTrialEndsAt = addDaysDate(
                    DateTime.fromDateUnsafe(baseDate),
                    TRIAL_EXTENSION_DAYS
                  );

                  const [updated] = yield* db
                    .update(billingAccounts)
                    .set({
                      deleteAfter: null,
                      readOnlyLastReminderDay: null,
                      readOnlySince: null,
                      status: "trialing",
                      trialEndsAt: newTrialEndsAt,
                      trialExtendedAt: nowDate,
                      updatedAt: nowDate,
                    })
                    .where(eq(billingAccounts.id, existing.id))
                    .returning()
                    .pipe(Effect.orDie);

                  if (updated === undefined) {
                    return Option.none<BillingAccount>();
                  }

                  const orgCount = yield* countOrganizations(updated.id);

                  const payload = yield* buildBillingAccountPayload(
                    updated,
                    orgCount
                  ).pipe(Effect.orDie);

                  const decoded = yield* decodeBillingAccount(payload).pipe(
                    Effect.orDie
                  );

                  invalidateAccountCache(updated.id);

                  return Option.some(decoded);
                })
              )
              .pipe(Effect.catchTag("SqlError", Effect.die));
          }),

        requestHighVolumeVerification: (now) =>
          Effect.gen(function* recordHighVolumeRequest() {
            const organizationId = yield* currentOrganizationId;

            const [orgRow] = yield* db
              .select({ billingAccountId: organizations.billingAccountId })
              .from(organizations)
              .where(eq(organizations.id, organizationId))
              .pipe(Effect.orDie);

            if (orgRow === undefined || orgRow.billingAccountId === null) {
              return false;
            }

            const nowDate = DateTime.toDateUtc(now);

            const updated = yield* db
              .execute<{ readonly id: string }>(sql`
              update billing_accounts
              set
                high_volume_verification_requested_at = coalesce(
                  high_volume_verification_requested_at,
                  ${nowDate}
                ),
                updated_at = ${nowDate}
              where id = ${orgRow.billingAccountId}
              returning id
            `)
              .pipe(
                Effect.map(({ rows }) => rows.length > 0),
                Effect.orDie
              );

            return updated;
          }),

        updateSubscriptionPlan: (input) =>
          db
            .transaction(() =>
              Effect.gen(function* persistSubscriptionPlan() {
                const [existing] = yield* db
                  .select()
                  .from(billingAccounts)
                  .where(eq(billingAccounts.id, input.billingAccountId))
                  .for("no key update")
                  .pipe(Effect.orDie);

                if (existing === undefined) {
                  return yield* new BillingAccountNotFound();
                }

                const addOns = normalizedAddOnsForPlan(
                  input.plan,
                  input.extraOrganizations,
                  input.extraVolumeBlocks
                );

                if (
                  addOns.extraVolumeBlocks > 0 &&
                  existing.highVolumeVerifiedAt === null
                ) {
                  return yield* new HighVolumeVerificationRequired({
                    detail:
                      "Purchasing volume blocks above 10M emails/month requires one-time high-volume account verification by an instance admin.",
                  });
                }

                const currentCount = yield* countOrganizations(existing.id);

                const newLimit = organizationLimitFor(
                  input.plan,
                  addOns.extraOrganizations
                );

                if (currentCount > newLimit) {
                  return yield* new BillingPlanChangeNotAllowed({
                    detail: `This billing account currently has ${currentCount} organizations, which exceeds the ${newLimit}-organization limit for the chosen plan.`,
                  });
                }

                const nowDate = DateTime.toDateUtc(input.now);

                const [updated] = yield* db
                  .update(billingAccounts)
                  .set({
                    billingInterval: input.billingInterval,
                    extraOrganizations: addOns.extraOrganizations,
                    extraVolumeBlocks: addOns.extraVolumeBlocks,
                    plan: input.plan,
                    updatedAt: nowDate,
                  })
                  .where(eq(billingAccounts.id, input.billingAccountId))
                  .returning()
                  .pipe(Effect.orDie);

                if (updated === undefined) {
                  return yield* new BillingAccountNotFound();
                }

                yield* clearAlertsBelowNewThresholds(updated, input.now);

                const payload = yield* buildBillingAccountPayload(
                  updated,
                  currentCount
                ).pipe(Effect.orDie);

                const decodedAccount = yield* decodeBillingAccount(
                  payload
                ).pipe(Effect.orDie);

                invalidateAccountCache(input.billingAccountId);

                return decodedAccount;
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die)),

        applyWebhookEvent: (event, now) =>
          db
            .transaction(() =>
              Effect.gen(function* applyWebhookInsideTransaction() {
                const nowDate = DateTime.toDateUtc(now);

                const inserted = yield* db
                  .insert(billingWebhookEvents)
                  .values({
                    eventId: event.eventId,
                    processedAt: nowDate,
                    provider: event.provider,
                  })
                  .onConflictDoNothing()
                  .returning({ eventId: billingWebhookEvents.eventId })
                  .pipe(Effect.orDie);

                if (inserted.length === 0) {
                  return {
                    notification: null,
                    status: "duplicate",
                  } satisfies AppliedBillingWebhookResult;
                }

                if (event._tag === "ignored") {
                  return {
                    notification: null,
                    status: "ignored",
                  } satisfies AppliedBillingWebhookResult;
                }

                const target = yield* resolveWebhookTargetAccount(event);

                if (target === undefined) {
                  return {
                    notification: null,
                    status: "ignored",
                  } satisfies AppliedBillingWebhookResult;
                }

                let result: AppliedBillingWebhookResult;

                if (
                  event._tag === "checkout_completed" ||
                  event._tag === "subscription_active" ||
                  event._tag === "subscription_updated"
                ) {
                  result = yield* applyActivationWebhook(
                    target,
                    event,
                    now,
                    nowDate
                  );
                } else if (event._tag === "subscription_past_due") {
                  result = yield* applyPastDueWebhook(
                    target,
                    event,
                    now,
                    nowDate
                  );
                } else {
                  result = yield* applyCanceledWebhook(
                    target,
                    event,
                    now,
                    nowDate
                  );
                }

                if (result.status === "processed") {
                  invalidateAccountCache(target.id);
                }

                return result;
              })
            )
            .pipe(Effect.orDie),

        listAll: (now) =>
          Effect.gen(function* listAllBillingAccounts() {
            if (coalesceUsage) {
              yield* flushPendingUsage;
            }

            const rows = yield* db
              .select({
                account: billingAccounts,
                ownerEmail: users.email,
              })
              .from(billingAccounts)
              .leftJoin(users, eq(users.id, billingAccounts.ownerUserId))
              .orderBy(
                desc(billingAccounts.createdAt),
                desc(billingAccounts.id)
              )
              .pipe(Effect.orDie);

            if (rows.length === 0) {
              return [];
            }

            const countsResult = yield* db
              .execute<{
                readonly billing_account_id: string;
                readonly count: number;
              }>(sql`
              select billing_account_id, count(*)::int as count
              from organizations
              where billing_account_id is not null
              group by billing_account_id
            `)
              .pipe(Effect.orDie);

            const countsByAccount = new Map<string, number>();

            for (const row of countsResult.rows) {
              countsByAccount.set(row.billing_account_id, row.count);
            }

            const periodPairs: {
              readonly accountId: string;
              readonly periodStart: Date;
            }[] = [];

            for (const { account } of rows) {
              const status = yield* decodeStatus(account.status).pipe(
                Effect.orDie
              );

              const period = billingUsagePeriodFor(
                {
                  createdAt: account.createdAt,
                  status,
                  trialEndsAt: account.trialEndsAt,
                },
                now
              );

              periodPairs.push({
                accountId: account.id,
                periodStart: period.periodStart,
              });
            }

            const pairList = sql.join(
              periodPairs.map(
                (pair) => sql`(${pair.accountId}, ${pair.periodStart})`
              ),
              sql`, `
            );

            const usageResult = yield* db
              .execute<{
                readonly billing_account_id: string;
                readonly total: string | number | null;
              }>(sql`
              select
                billing_account_id,
                coalesce(sum(sent_count), 0)::bigint as total
              from billing_usage_periods
              where (billing_account_id, period_start) in (${pairList})
              group by billing_account_id
            `)
              .pipe(Effect.orDie);

            const sentByAccount = new Map<string, number>();

            for (const row of usageResult.rows) {
              sentByAccount.set(row.billing_account_id, toSafeCount(row.total));
            }

            return yield* pipe(
              rows,
              Effect.forEach(({ account, ownerEmail }) =>
                decodeInstanceRow(
                  account,
                  countsByAccount.get(account.id) ?? 0,
                  ownerEmail,
                  sentByAccount.get(account.id) ?? 0
                )
              ),
              Effect.orDie
            );
          }),

        setBeta: (billingAccountId, input, now) =>
          db
            .transaction(() =>
              Effect.gen(function* setBetaInsideTransaction() {
                const [existing] = yield* db
                  .select()
                  .from(billingAccounts)
                  .where(eq(billingAccounts.id, billingAccountId))
                  .for("no key update")
                  .pipe(Effect.orDie);

                if (existing === undefined) {
                  return yield* new BillingAccountNotFound();
                }

                const nowDate = DateTime.toDateUtc(now);
                const updateValues = betaUpdateFor(existing, input, now);

                const [updated] = yield* db
                  .update(billingAccounts)
                  .set(updateValues)
                  .where(eq(billingAccounts.id, billingAccountId))
                  .returning()
                  .pipe(Effect.orDie);

                if (updated === undefined) {
                  return yield* new BillingAccountNotFound();
                }

                if (updated.status === "read_only") {
                  yield* pauseActiveSendsForBillingAccounts(
                    [billingAccountId],
                    nowDate
                  );
                }

                yield* clearAlertsBelowNewThresholds(updated, now);

                const count = yield* countOrganizations(updated.id);

                const status = yield* decodeStatus(updated.status).pipe(
                  Effect.orDie
                );

                const period = billingUsagePeriodFor(
                  {
                    createdAt: updated.createdAt,
                    status,
                    trialEndsAt: updated.trialEndsAt,
                  },
                  now
                );

                const sentCount = yield* sumSentCountForAccountPeriod(
                  updated.id,
                  period.periodStart
                );

                const ownerEmail =
                  updated.ownerUserId === null
                    ? null
                    : ((yield* db
                        .select({ email: users.email })
                        .from(users)
                        .where(eq(users.id, updated.ownerUserId))
                        .pipe(Effect.orDie))[0]?.email ?? null);

                const instanceAccount = yield* decodeInstanceRow(
                  updated,
                  count,
                  ownerEmail,
                  sentCount
                ).pipe(Effect.orDie);

                invalidateAccountCache(billingAccountId);

                return instanceAccount;
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die)),

        setHighVolumeVerified: (billingAccountId, verified, now) =>
          db
            .transaction(() =>
              Effect.gen(function* setHighVolumeInsideTransaction() {
                const [previous] = yield* db
                  .select({
                    highVolumeVerificationRequestedAt:
                      billingAccounts.highVolumeVerificationRequestedAt,
                    highVolumeVerifiedAt: billingAccounts.highVolumeVerifiedAt,
                  })
                  .from(billingAccounts)
                  .where(eq(billingAccounts.id, billingAccountId))
                  .for("no key update")
                  .pipe(Effect.orDie);

                if (previous === undefined) {
                  return yield* new BillingAccountNotFound();
                }

                let transition: HighVolumeVerificationTransition = "unchanged";

                if (verified && previous.highVolumeVerifiedAt === null) {
                  transition = "approved";
                } else if (
                  !verified &&
                  previous.highVolumeVerifiedAt !== null
                ) {
                  transition = "revoked";
                } else if (
                  !verified &&
                  previous.highVolumeVerifiedAt === null &&
                  previous.highVolumeVerificationRequestedAt !== null
                ) {
                  transition = "declined";
                }

                const nowDate = DateTime.toDateUtc(now);

                const [updated] = yield* db
                  .update(billingAccounts)
                  .set(
                    verified
                      ? {
                          highVolumeVerifiedAt: nowDate,
                          updatedAt: nowDate,
                        }
                      : {
                          highVolumeVerificationRequestedAt: null,
                          highVolumeVerifiedAt: null,
                          updatedAt: nowDate,
                        }
                  )
                  .where(eq(billingAccounts.id, billingAccountId))
                  .returning()
                  .pipe(Effect.orDie);

                if (updated === undefined) {
                  return yield* new BillingAccountNotFound();
                }

                const count = yield* countOrganizations(updated.id);

                const status = yield* decodeStatus(updated.status).pipe(
                  Effect.orDie
                );

                const period = billingUsagePeriodFor(
                  {
                    createdAt: updated.createdAt,
                    status,
                    trialEndsAt: updated.trialEndsAt,
                  },
                  now
                );

                const sentCount = yield* sumSentCountForAccountPeriod(
                  updated.id,
                  period.periodStart
                );

                const ownerEmail =
                  updated.ownerUserId === null
                    ? null
                    : ((yield* db
                        .select({ email: users.email })
                        .from(users)
                        .where(eq(users.id, updated.ownerUserId))
                        .pipe(Effect.orDie))[0]?.email ?? null);

                const account = yield* decodeInstanceRow(
                  updated,
                  count,
                  ownerEmail,
                  sentCount
                ).pipe(Effect.orDie);

                invalidateAccountCache(billingAccountId);

                return { account, transition };
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die)),

        expireTrialsAndGracePeriods: (now) =>
          db
            .transaction(() =>
              Effect.gen(function* expireAccounts() {
                const nowDate = DateTime.toDateUtc(now);

                const deleteAfterDate = addDaysDate(
                  now,
                  READ_ONLY_RETENTION_DAYS
                );

                const expiredTrials = yield* db
                  .update(billingAccounts)
                  .set({
                    deleteAfter: deleteAfterDate,
                    graceEndsAt: null,
                    readOnlyLastReminderDay: null,
                    readOnlySince: nowDate,
                    status: "read_only",
                    updatedAt: nowDate,
                  })
                  .where(
                    and(
                      eq(billingAccounts.status, "trialing"),
                      lte(billingAccounts.trialEndsAt, nowDate)
                    )
                  )
                  .returning({
                    id: billingAccounts.id,
                    ownerUserId: billingAccounts.ownerUserId,
                  })
                  .pipe(Effect.orDie);

                const expiredGrace = yield* db
                  .update(billingAccounts)
                  .set({
                    deleteAfter: deleteAfterDate,
                    graceEndsAt: null,
                    readOnlyLastReminderDay: null,
                    readOnlySince: nowDate,
                    status: "read_only",
                    updatedAt: nowDate,
                  })
                  .where(
                    and(
                      eq(billingAccounts.status, "past_due"),
                      lte(billingAccounts.graceEndsAt, nowDate)
                    )
                  )
                  .returning({ id: billingAccounts.id })
                  .pipe(Effect.orDie);

                const transitionedIds = [
                  ...expiredTrials.map((row) => row.id),
                  ...expiredGrace.map((row) => row.id),
                ];

                yield* pauseActiveSendsForBillingAccounts(
                  transitionedIds,
                  nowDate
                );

                for (const transitionedId of transitionedIds) {
                  invalidateAccountCache(transitionedId);
                }

                return {
                  expiredGraceCount: expiredGrace.length,
                  expiredTrials: expiredTrials.map((row) => ({
                    billingAccountId: BillingAccountIdSchema.make(row.id),
                    ownerUserId:
                      row.ownerUserId === null
                        ? null
                        : UserIdSchema.make(row.ownerUserId),
                  })),
                };
              })
            )
            .pipe(Effect.orDie),

        claimDueReadOnlyReminders: (now) =>
          db
            .transaction(() =>
              Effect.gen(function* claimReminders() {
                const nowDate = DateTime.toDateUtc(now);

                const candidates = yield* db
                  .select({
                    deleteAfter: billingAccounts.deleteAfter,
                    id: billingAccounts.id,
                    ownerUserId: billingAccounts.ownerUserId,
                    readOnlyLastReminderDay:
                      billingAccounts.readOnlyLastReminderDay,
                    readOnlySince: billingAccounts.readOnlySince,
                  })
                  .from(billingAccounts)
                  .where(
                    and(
                      eq(billingAccounts.status, "read_only"),
                      gt(billingAccounts.deleteAfter, nowDate)
                    )
                  )
                  .for("no key update")
                  .pipe(Effect.orDie);

                const claimed: DueReadOnlyReminder[] = [];

                for (const row of candidates) {
                  if (row.readOnlySince === null || row.deleteAfter === null) {
                    continue;
                  }

                  const orgCount = yield* countOrganizations(row.id);

                  if (orgCount === 0) {
                    continue;
                  }

                  const dueDay = dueReminderDayFor(row.readOnlySince, now);

                  if (
                    row.readOnlyLastReminderDay !== null &&
                    row.readOnlyLastReminderDay >= dueDay
                  ) {
                    continue;
                  }

                  yield* db
                    .update(billingAccounts)
                    .set({
                      readOnlyLastReminderDay: dueDay,
                      updatedAt: nowDate,
                    })
                    .where(eq(billingAccounts.id, row.id))
                    .pipe(Effect.orDie);

                  const ownerEmails = yield* ownerEmailsForBillingAccount(
                    row.id,
                    row.ownerUserId
                  );

                  claimed.push({
                    billingAccountId: BillingAccountIdSchema.make(row.id),
                    day: dueDay,
                    deleteAfter: DateTime.fromDateUnsafe(row.deleteAfter),
                    ownerEmails,
                  });
                }

                return claimed;
              })
            )
            .pipe(Effect.orDie),

        purgeExpiredOrganizations: (now) =>
          Effect.gen(function* purgeExpired() {
            const nowDate = DateTime.toDateUtc(now);

            const dueOrganizations = yield* db
              .select({
                billingAccountId: billingAccounts.id,
                organizationId: organizations.id,
              })
              .from(organizations)
              .innerJoin(
                billingAccounts,
                eq(billingAccounts.id, organizations.billingAccountId)
              )
              .where(
                and(
                  eq(billingAccounts.status, "read_only"),
                  lte(billingAccounts.deleteAfter, nowDate)
                )
              )
              .orderBy(asc(organizations.id))
              .pipe(Effect.orDie);

            const purged: PurgedBillingOrganization[] = [];

            for (const target of dueOrganizations) {
              const organizationId = OrganizationIdSchema.make(
                target.organizationId
              );

              const billingAccountId = BillingAccountIdSchema.make(
                target.billingAccountId
              );

              const removed = yield* db
                .transaction(() =>
                  Effect.gen(function* purgeSingleOrganization() {
                    const [stillDue] = yield* db
                      .select({ id: organizations.id })
                      .from(organizations)
                      .innerJoin(
                        billingAccounts,
                        eq(billingAccounts.id, organizations.billingAccountId)
                      )
                      .where(
                        and(
                          eq(organizations.id, organizationId),
                          eq(billingAccounts.status, "read_only"),
                          lte(billingAccounts.deleteAfter, nowDate)
                        )
                      )
                      .for("update")
                      .pipe(Effect.orDie);

                    if (stillDue === undefined) {
                      return Option.none<readonly string[]>();
                    }

                    const imageKeys = yield* deleteOrganizationRows(
                      db,
                      organizationId
                    );

                    return Option.some<readonly string[]>(imageKeys);
                  })
                )
                .pipe(Effect.orDie);

              if (Option.isSome(removed)) {
                invalidateAccountCache(billingAccountId);
                purged.push({
                  billingAccountId,
                  imageKeys: removed.value,
                  organizationId,
                });
              }
            }

            return purged;
          }),

        flushUsage: flushPendingUsage,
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
