import type { BillingUsageAlert, OrganizationSoftQuotaAlert } from "@repo/core";
import {
  billingUsagePeriodFor,
  hasReachedSoftSendQuota,
  hasReachedUsageThreshold,
  monthlySendLimitFor,
  organizationLimitFor,
  perOrganizationMonthlySendLimitFor,
} from "@repo/domain";
import type { BillingStatus, OrganizationId, Plan } from "@repo/domain";
import { eq, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import {
  Cause,
  Clock,
  DateTime,
  Duration,
  Effect,
  Option,
  Schedule,
  Semaphore,
} from "effect";

import { compareAscii } from "../../helpers/compare-ascii.ts";
import { billingAccounts, organizations } from "../../schema.ts";
import { decodePlan, decodeStatus, toSafeCount } from "./shared.ts";
import type { BillingSharedQueries, RawBillingAccountRow } from "./shared.ts";
import type { BillingUsageAlerts } from "./usage-alerts.ts";

export const DEFAULT_USAGE_FLUSH_INTERVAL = Duration.millis(500);

const USAGE_SHUTDOWN_FLUSH_TIMEOUT = Duration.seconds(5);

export const DEFAULT_BILLING_GUARD_CACHE_TTL = Duration.seconds(20);

const MAX_PENDING_USAGE_ENTRIES = 50_000;

const MAX_BILLING_GUARD_CACHE_ENTRIES = 10_000;

const USAGE_FLUSH_CHUNK_SIZE = 500;

interface PendingUsageDelta {
  readonly accountRow: RawBillingAccountRow;
  readonly billingAccountId: string;
  delta: number;
  latestNow: DateTime.Utc;
  readonly limits: {
    readonly betaMonthlyLimit: number | null;
    readonly extraBurstBlocks: number;
    readonly extraVolumeBlocks: number;
    readonly plan: Plan;
    readonly status: BillingStatus;
  };
  readonly monthlyHardSendQuota: number | null;
  readonly monthlySoftSendQuota: number | null;
  readonly organizationId: OrganizationId;
  readonly organizationName: string;
  readonly periodEnd: Date;
  readonly periodStart: Date;
  readonly plan: Plan;
}

export interface CachedBillingGuard {
  readonly accountRow: RawBillingAccountRow | null;
  readonly billingAccountId: string | null;
  readonly combinedAllowance: number;
  combinedSentCount: number;
  readonly expiresAtMs: number;
  firstSendRecorded: boolean;
  hasOrgSentCount: boolean;
  readonly hasUsageSnapshot: boolean;
  readonly limits: {
    readonly betaMonthlyLimit: number | null;
    readonly extraBurstBlocks: number;
    readonly extraVolumeBlocks: number;
    readonly plan: Plan;
    readonly status: BillingStatus;
  } | null;
  readonly monthlyHardSendQuota: number | null;
  readonly monthlySoftSendQuota: number | null;
  readonly organizationName: string;
  orgSentCount: number;
  orgSoftQuotaAlertSent: boolean;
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

const crossedUsageThreshold = (
  previousCount: number,
  nextCount: number,
  limit: number
) => {
  if (limit <= 0) {
    return true;
  }

  const crossed75 =
    isUnder75Percent(previousCount, limit) &&
    !isUnder75Percent(nextCount, limit);

  const crossed100 = previousCount < limit && nextCount >= limit;

  return crossed75 || crossed100;
};

const shouldBroadcastAccountInvalidation = (input: {
  readonly combinedAllowance: number;
  readonly combinedSentCount: number;
  readonly delta: number;
  readonly monthlyHardSendQuota: number | null;
  readonly orgSentCount: number;
  readonly perOrgAllowance: number | null;
}) => {
  if (input.monthlyHardSendQuota !== null) {
    return true;
  }

  const previousCombined = Math.max(0, input.combinedSentCount - input.delta);

  if (
    crossedUsageThreshold(
      previousCombined,
      input.combinedSentCount,
      input.combinedAllowance
    )
  ) {
    return true;
  }

  if (input.perOrgAllowance !== null) {
    const previousOrg = Math.max(0, input.orgSentCount - input.delta);

    if (
      crossedUsageThreshold(
        previousOrg,
        input.orgSentCount,
        input.perOrgAllowance
      )
    ) {
      return true;
    }
  }

  return false;
};

interface FlushedUsageRow {
  readonly alert80SentAt: Date | null;
  readonly alert100SentAt: Date | null;
  readonly billingAccountId: string;
  readonly liveBetaMonthlyLimit?: number | null | undefined;
  readonly liveExtraBurstBlocks?: number | string | null | undefined;
  readonly liveExtraVolumeBlocks?: number | string | null | undefined;
  readonly liveMonthlyHardSendQuota?:
    | bigint
    | number
    | string
    | null
    | undefined;
  readonly liveMonthlySoftSendQuota?:
    | bigint
    | number
    | string
    | null
    | undefined;
  readonly liveOrganizationId?: string | null | undefined;
  readonly liveOrganizationName?: string | null | undefined;
  readonly liveOwnerUserId?: string | null | undefined;
  readonly livePlan?: string | undefined;
  readonly liveStatus?: string | undefined;
  readonly organizationId: string;
  readonly orgSoftQuotaAlertSentAt: Date | null;
  readonly otherSentCount: string | number;
  readonly periodStart: Date;
  readonly sentCount: string | number;
}

const resolveLiveQuota = (
  orgDetached: boolean,
  liveValue: bigint | number | string | null | undefined,
  fallbackValue: number | null
) => {
  if (orgDetached) {
    return null;
  }

  if (liveValue === undefined) {
    return fallbackValue;
  }

  return liveValue === null ? null : toSafeCount(liveValue);
};

const resolveLiveFlushedEntry = (
  entry: PendingUsageDelta,
  row: FlushedUsageRow
) =>
  Effect.gen(function* resolveLiveEntry() {
    const plan =
      row.livePlan === undefined
        ? entry.plan
        : yield* decodePlan(row.livePlan).pipe(Effect.orDie);

    const status =
      row.liveStatus === undefined
        ? entry.limits.status
        : yield* decodeStatus(row.liveStatus).pipe(Effect.orDie);

    const betaMonthlyLimit =
      row.liveBetaMonthlyLimit === undefined
        ? entry.limits.betaMonthlyLimit
        : row.liveBetaMonthlyLimit;

    const extraBurstBlocks =
      row.liveExtraBurstBlocks === undefined
        ? entry.limits.extraBurstBlocks
        : toSafeCount(row.liveExtraBurstBlocks);

    const extraVolumeBlocks =
      row.liveExtraVolumeBlocks === undefined
        ? entry.limits.extraVolumeBlocks
        : toSafeCount(row.liveExtraVolumeBlocks);

    const ownerUserId =
      row.liveOwnerUserId === undefined
        ? entry.accountRow.ownerUserId
        : row.liveOwnerUserId;

    const orgDetached = row.liveOrganizationId === null;

    const organizationName =
      row.liveOrganizationName === undefined ||
      row.liveOrganizationName === null
        ? entry.organizationName
        : row.liveOrganizationName;

    const monthlyHardSendQuota = resolveLiveQuota(
      orgDetached,
      row.liveMonthlyHardSendQuota,
      entry.monthlyHardSendQuota
    );

    const monthlySoftSendQuota = resolveLiveQuota(
      orgDetached,
      row.liveMonthlySoftSendQuota,
      entry.monthlySoftSendQuota
    );

    const limits = {
      betaMonthlyLimit,
      extraBurstBlocks,
      extraVolumeBlocks,
      plan,
      status,
    };

    const accountRow: RawBillingAccountRow = {
      ...entry.accountRow,
      betaMonthlyLimit,
      extraBurstBlocks,
      extraVolumeBlocks,
      ownerUserId,
      plan,
      status,
    };

    return {
      ...entry,
      accountRow,
      limits,
      monthlyHardSendQuota,
      monthlySoftSendQuota,
      organizationName,
      plan,
    } satisfies PendingUsageDelta;
  });

const combineAlerts = (
  planAlert: Option.Option<BillingUsageAlert>,
  softAlert: Option.Option<OrganizationSoftQuotaAlert>,
  plan: Plan,
  status: BillingStatus
) => {
  if (Option.isSome(planAlert)) {
    return Option.isSome(softAlert)
      ? Option.some<BillingUsageAlert>({
          ...planAlert.value,
          orgSoftQuotaAlert: softAlert.value,
        })
      : planAlert;
  }

  if (Option.isSome(softAlert)) {
    return Option.some<BillingUsageAlert>({
      allowance: softAlert.value.softSendQuota,
      organizationName: softAlert.value.organizationName,
      orgSoftQuotaAlert: softAlert.value,
      ownerEmails: softAlert.value.ownerEmails,
      plan,
      scope: "organization",
      sentCount: softAlert.value.sentCount,
      softBufferLimit:
        softAlert.value.hardSendQuota ?? softAlert.value.softSendQuota,
      status,
      threshold: "org_soft_quota",
    });
  }

  return Option.none<BillingUsageAlert>();
};

const mergeExistingGuardSnapshot = (
  snapshot: CachedBillingGuard,
  existing: CachedBillingGuard | undefined,
  nowMs: number,
  periodStart: Date
) => {
  if (
    existing === undefined ||
    nowMs >= existing.expiresAtMs ||
    !existing.hasUsageSnapshot ||
    existing.billingAccountId !== snapshot.billingAccountId ||
    existing.periodStart === null ||
    existing.periodStart.getTime() !== periodStart.getTime()
  ) {
    return;
  }

  snapshot.combinedSentCount = Math.max(
    existing.combinedSentCount,
    snapshot.combinedSentCount
  );

  if (existing.hasOrgSentCount && snapshot.hasOrgSentCount) {
    snapshot.orgSentCount = Math.max(
      existing.orgSentCount,
      snapshot.orgSentCount
    );
  }

  snapshot.firstSendRecorded =
    existing.firstSendRecorded || snapshot.firstSendRecorded;

  if (existing.monthlySoftSendQuota === snapshot.monthlySoftSendQuota) {
    snapshot.orgSoftQuotaAlertSent =
      existing.orgSoftQuotaAlertSent || snapshot.orgSoftQuotaAlertSent;
  }
};

export const logDroppedRequeue = (dropped: {
  readonly droppedDelta: number;
  readonly droppedEntries: number;
}) =>
  dropped.droppedEntries > 0
    ? Effect.logWarning(
        "Dropped buffered billing_usage_periods updates because pending buffer reached capacity",
        {
          droppedDelta: dropped.droppedDelta,
          droppedEntries: dropped.droppedEntries,
          maxEntries: MAX_PENDING_USAGE_ENTRIES,
        }
      )
    : Effect.void;

export const makeBillingUsageFlusher = (deps: {
  readonly coalesceUsage: boolean;
  readonly db: EffectPgDatabase;
  readonly flushInterval: Duration.Duration;
  readonly guardCacheTtlMs: number;
  readonly onInvalidateAccount?:
    | ((billingAccountId: string) => void)
    | undefined;
  readonly shared: BillingSharedQueries;
  readonly usageAlerts: BillingUsageAlerts;
}) =>
  Effect.gen(function* billingUsageFlusher() {
    const {
      coalesceUsage,
      db,
      flushInterval,
      guardCacheTtlMs,
      onInvalidateAccount,
      shared,
      usageAlerts,
    } = deps;

    const guardCache = new Map<string, CachedBillingGuard>();
    const pendingUsage = new Map<string, PendingUsageDelta>();
    const inFlightUsage = new Map<string, PendingUsageDelta>();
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

    const invalidateAccountCacheLocal = (billingAccountId: string) => {
      for (const [orgId, entry] of guardCache) {
        if (entry.billingAccountId === billingAccountId) {
          guardCache.delete(orgId);
        }
      }
    };

    const invalidateAccountCache = (billingAccountId: string) => {
      invalidateAccountCacheLocal(billingAccountId);
      onInvalidateAccount?.(billingAccountId);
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
          cached.orgSentCount = cached.hasOrgSentCount
            ? Math.max(cached.orgSentCount, input.orgSentCount)
            : input.orgSentCount;
          cached.hasOrgSentCount = true;
        }
      }
    };

    const pendingDeltaForOrg = (
      billingAccountId: string,
      organizationId: string,
      periodStart: Date
    ) => {
      const key = usageKeyOf(billingAccountId, organizationId, periodStart);

      return (
        (pendingUsage.get(key)?.delta ?? 0) +
        (inFlightUsage.get(key)?.delta ?? 0)
      );
    };

    const addInFlightUsage = (key: string, entry: PendingUsageDelta) => {
      const existing = inFlightUsage.get(key);

      if (existing === undefined) {
        inFlightUsage.set(key, { ...entry });
      } else {
        existing.delta += entry.delta;

        if (DateTime.isGreaterThan(entry.latestNow, existing.latestNow)) {
          existing.latestNow = entry.latestNow;
        }
      }
    };

    const removeInFlightUsage = (key: string, delta: number) => {
      const existing = inFlightUsage.get(key);

      if (existing === undefined) {
        return;
      }

      const remaining = existing.delta - delta;

      if (remaining > 0) {
        existing.delta = remaining;
      } else {
        inFlightUsage.delete(key);
      }
    };

    const clearEntriesInFlight = (entries: readonly PendingUsageDelta[]) => {
      for (const entry of entries) {
        removeInFlightUsage(
          usageKeyOf(
            entry.billingAccountId,
            entry.organizationId,
            entry.periodStart
          ),
          entry.delta
        );
      }
    };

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

      for (const entry of inFlightUsage.values()) {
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
        if (!entry.hasOrgSentCount) {
          return false;
        }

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

      if (
        entry.monthlyHardSendQuota !== null ||
        (entry.monthlySoftSendQuota !== null && !entry.orgSoftQuotaAlertSent)
      ) {
        if (!entry.hasOrgSentCount) {
          return false;
        }

        const effectiveOrg =
          entry.orgSentCount +
          pendingDeltaForOrg(
            entry.billingAccountId,
            organizationId,
            entry.periodStart
          ) +
          extraDelta;

        if (
          entry.monthlyHardSendQuota !== null &&
          !isUnder75Percent(effectiveOrg, entry.monthlyHardSendQuota)
        ) {
          return false;
        }

        if (
          entry.monthlySoftSendQuota !== null &&
          !entry.orgSoftQuotaAlertSent &&
          !isUnder75Percent(effectiveOrg, entry.monthlySoftSendQuota)
        ) {
          return false;
        }
      }

      return true;
    };

    const loadUsageGuardSnapshot = (
      organizationId: OrganizationId,
      now: DateTime.Utc
    ) =>
      Effect.gen(function* loadGuardSnapshot() {
        const nowMs = yield* Clock.currentTimeMillis;

        const [joined] = yield* db
          .select({
            account: billingAccounts,
            monthlyHardSendQuota: organizations.monthlyHardSendQuota,
            monthlySoftSendQuota: organizations.monthlySoftSendQuota,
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
            hasOrgSentCount: false,
            hasUsageSnapshot: true,
            limits: null,
            monthlyHardSendQuota: null,
            monthlySoftSendQuota: null,
            organizationName: "",
            orgSentCount: 0,
            orgSoftQuotaAlertSent: false,
            periodEnd: null,
            periodStart: null,
            perOrgAllowance: null,
            plan: null,
            readOnly: false,
          };

          setCachedGuard(organizationId, unlinked);

          return unlinked;
        }

        const {
          account,
          monthlyHardSendQuota,
          monthlySoftSendQuota,
          organizationName,
          rankIndex,
        } = joined;

        const plan = yield* decodePlan(account.plan).pipe(Effect.orDie);
        const status = yield* decodeStatus(account.status).pipe(Effect.orDie);

        const limits = {
          betaMonthlyLimit: account.betaMonthlyLimit,
          extraBurstBlocks: account.extraBurstBlocks,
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

        const needsOrgRow =
          perOrgAllowance !== null ||
          monthlyHardSendQuota !== null ||
          monthlySoftSendQuota !== null;

        const orgUsage = needsOrgRow
          ? yield* shared.orgPeriodUsageRow(
              account.id,
              organizationId,
              period.periodStart
            )
          : undefined;

        const combinedSentCount = yield* shared.sumSentCountForAccountPeriod(
          account.id,
          period.periodStart
        );

        const orgSentCount = needsOrgRow ? toSafeCount(orgUsage?.sentCount) : 0;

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
          hasOrgSentCount: needsOrgRow,
          hasUsageSnapshot: true,
          limits,
          monthlyHardSendQuota,
          monthlySoftSendQuota,
          organizationName,
          orgSentCount,
          orgSoftQuotaAlertSent:
            orgUsage?.orgSoftQuotaAlertSentAt !== null &&
            orgUsage?.orgSoftQuotaAlertSentAt !== undefined,
          periodEnd: period.periodEnd,
          periodStart: period.periodStart,
          perOrgAllowance,
          plan,
          readOnly,
        };

        mergeExistingGuardSnapshot(
          snapshot,
          guardCache.get(organizationId),
          nowMs,
          period.periodStart
        );

        setCachedGuard(organizationId, snapshot);

        return snapshot;
      });

    const requeuePendingUsageChunk = (chunk: readonly PendingUsageDelta[]) => {
      let droppedEntries = 0;
      let droppedDelta = 0;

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
        } else {
          droppedEntries += 1;
          droppedDelta += entry.delta;
        }
      }

      return { droppedDelta, droppedEntries };
    };

    const markSoftQuotaAlertSentInCache = (organizationId: string) => {
      const cached = guardCache.get(organizationId);

      if (cached !== undefined) {
        cached.orgSoftQuotaAlertSent = true;
      }
    };

    const claimAndDispatchAlertForFlushedRow = (
      entry: PendingUsageDelta,
      row: {
        readonly alert80SentAt: Date | null;
        readonly alert100SentAt: Date | null;
        readonly orgSoftQuotaAlertSentAt: Date | null;
        readonly otherSentCount: string | number;
        readonly sentCount: string | number;
      }
    ) =>
      Effect.gen(function* evaluateFlushedAlert() {
        // WARNING: only claim 80%/100% alerts in a background flush when SystemMailer is available to deliver them; otherwise guardCache now holds the >=80% count so the next synchronous send claims and emails the alert without dropping it.
        if (!usageAlerts.hasSystemMailer) {
          return;
        }

        const orgSentCount = toSafeCount(row.sentCount);

        const combinedSentCount =
          orgSentCount + toSafeCount(row.otherSentCount);

        const perOrgAllowance = perOrganizationMonthlySendLimitFor(
          entry.limits
        );

        const combinedAllowance = monthlySendLimitFor(entry.limits);
        const nowDate = DateTime.toDateUtc(entry.latestNow);

        let planAlert: Option.Option<BillingUsageAlert> = Option.none();

        if (perOrgAllowance === null) {
          if (
            row.alert100SentAt === null &&
            hasReachedUsageThreshold(combinedSentCount, combinedAllowance, 100)
          ) {
            planAlert = yield* usageAlerts.claimAccountScopeAlert({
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
            planAlert = yield* usageAlerts.claimAccountScopeAlert({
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
          planAlert = yield* usageAlerts.claimAgencyUsageAlert({
            account: entry.accountRow,
            alert100SentAt: row.alert100SentAt,
            alert80SentAt: row.alert80SentAt,
            combinedAllowance,
            combinedSentCount,
            nowDate,
            organizationId: entry.organizationId,
            organizationName: entry.organizationName,
            orgSentCount,
            periodEnd: entry.periodEnd,
            periodStart: entry.periodStart,
            perOrgAllowance,
            plan: entry.plan,
          });
        }

        let softAlert: Option.Option<OrganizationSoftQuotaAlert> =
          Option.none();

        if (
          row.orgSoftQuotaAlertSentAt === null &&
          entry.monthlySoftSendQuota !== null &&
          hasReachedSoftSendQuota(orgSentCount, entry.monthlySoftSendQuota)
        ) {
          softAlert = yield* usageAlerts.claimOrganizationSoftQuotaAlert({
            accountRow: entry.accountRow,
            hardSendQuota: entry.monthlyHardSendQuota,
            nowDate,
            organizationId: entry.organizationId,
            organizationName: entry.organizationName,
            orgSentCount,
            periodStart: entry.periodStart,
            softSendQuota: entry.monthlySoftSendQuota,
          });

          if (Option.isSome(softAlert)) {
            markSoftQuotaAlertSentInCache(entry.organizationId);
          }
        }

        const claimed = combineAlerts(
          planAlert,
          softAlert,
          entry.plan,
          entry.limits.status
        );

        if (Option.isSome(claimed)) {
          yield* usageAlerts.dispatchClaimedAlertBestEffort(claimed.value);
        }
      });

    const flushPendingUsage = flushSemaphore.withPermits(1)(
      Effect.uninterruptibleMask((restore) =>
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

          for (const [key, entry] of pendingUsage) {
            addInFlightUsage(key, entry);
          }

          pendingUsage.clear();

          const flushState = {
            currentChunkSettled: false,
            nextOffset: 0,
          };

          yield* restore(
            Effect.gen(function* flushUsageChunks() {
              for (
                ;
                flushState.nextOffset < batch.length;
                flushState.nextOffset += USAGE_FLUSH_CHUNK_SIZE
              ) {
                flushState.currentChunkSettled = false;

                const chunk = batch.slice(
                  flushState.nextOffset,
                  flushState.nextOffset + USAGE_FLUSH_CHUNK_SIZE
                );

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

                let cleared = false;

                const clearChunkInFlight = () => {
                  if (cleared) {
                    return;
                  }

                  cleared = true;

                  for (const [key, entry] of entryByKey) {
                    removeInFlightUsage(key, entry.delta);
                  }
                };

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
                  .execute<FlushedUsageRow>(sql`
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
                      alert_100_sent_at as "alert100SentAt",
                      org_soft_quota_alert_sent_at as "orgSoftQuotaAlertSentAt"
                  )
                  select
                    u."billingAccountId",
                    u."organizationId",
                    u."periodStart",
                    u."sentCount",
                    u."alert80SentAt",
                    u."alert100SentAt",
                    u."orgSoftQuotaAlertSentAt",
                    ba.plan as "livePlan",
                    ba.status as "liveStatus",
                    ba.beta_monthly_limit as "liveBetaMonthlyLimit",
                    ba.extra_burst_blocks as "liveExtraBurstBlocks",
                    ba.extra_volume_blocks as "liveExtraVolumeBlocks",
                    ba.owner_user_id as "liveOwnerUserId",
                    o.id as "liveOrganizationId",
                    o.name as "liveOrganizationName",
                    o.monthly_soft_send_quota as "liveMonthlySoftSendQuota",
                    o.monthly_hard_send_quota as "liveMonthlyHardSendQuota",
                    (
                      coalesce((
                        select sum(u2."sentCount")::bigint
                        from upserted u2
                        where u2."billingAccountId" = u."billingAccountId"
                          and u2."periodStart" = u."periodStart"
                          and u2."organizationId" <> u."organizationId"
                      ), 0)::bigint
                      + coalesce((
                        select sum(other.sent_count)::bigint
                        from billing_usage_periods other
                        where other.billing_account_id = u."billingAccountId"
                          and other.period_start = u."periodStart"
                          and other.organization_id <> u."organizationId"
                          and not exists (
                            select 1
                            from upserted u2
                            where u2."billingAccountId" = other.billing_account_id
                              and u2."organizationId" = other.organization_id
                              and u2."periodStart" = other.period_start
                          )
                      ), 0)::bigint
                    )::bigint as "otherSentCount"
                  from upserted u
                  inner join billing_accounts ba
                    on ba.id = u."billingAccountId"
                  left join organizations o
                    on o.id = u."organizationId"
                    and o.billing_account_id = u."billingAccountId"
                `)
                  .pipe(
                    Effect.map(({ rows }) => rows),
                    Effect.orDie,
                    Effect.catchCause((cause) => {
                      if (Cause.hasInterrupts(cause)) {
                        return Effect.failCause(cause);
                      }

                      return Effect.uninterruptible(
                        Effect.sync(() => {
                          const dropped = requeuePendingUsageChunk(chunk);
                          clearChunkInFlight();
                          flushState.currentChunkSettled = true;

                          return dropped;
                        })
                      ).pipe(
                        Effect.flatMap((dropped) =>
                          logDroppedRequeue(dropped).pipe(
                            Effect.andThen(
                              Effect.logWarning(
                                "Failed to flush coalesced billing_usage_periods updates"
                              )
                            ),
                            Effect.as([])
                          )
                        )
                      );
                    })
                  );

                // WARNING: sync guardCache and drop inFlightUsage in one synchronous step so concurrent under-75% checks never observe a window where deltas disappeared.
                yield* Effect.sync(() => {
                  for (const row of flushedRows) {
                    const key = usageKeyOf(
                      row.billingAccountId,
                      row.organizationId,
                      row.periodStart
                    );

                    const entry = entryByKey.get(key);

                    if (entry !== undefined) {
                      const orgSentCount = toSafeCount(row.sentCount);

                      syncGuardCacheAfterSend({
                        billingAccountId: entry.billingAccountId,
                        combinedSentCount:
                          orgSentCount + toSafeCount(row.otherSentCount),
                        organizationId: entry.organizationId,
                        orgSentCount,
                        periodStart: entry.periodStart,
                        recordFirstSend: false,
                      });
                    }
                  }

                  clearChunkInFlight();
                  flushState.currentChunkSettled = true;
                });

                const accountsToInvalidate = new Set<string>();

                yield* Effect.forEach(
                  flushedRows,
                  (row) => {
                    const key = usageKeyOf(
                      row.billingAccountId,
                      row.organizationId,
                      row.periodStart
                    );

                    const entry = entryByKey.get(key);

                    if (entry === undefined) {
                      return Effect.void;
                    }

                    return Effect.gen(function* evaluateLiveFlushedRow() {
                      const liveEntry = yield* resolveLiveFlushedEntry(
                        entry,
                        row
                      );

                      const orgSentCount = toSafeCount(row.sentCount);

                      const combinedSentCount =
                        orgSentCount + toSafeCount(row.otherSentCount);

                      if (
                        shouldBroadcastAccountInvalidation({
                          combinedAllowance: monthlySendLimitFor(
                            liveEntry.limits
                          ),
                          combinedSentCount,
                          delta: liveEntry.delta,
                          monthlyHardSendQuota: liveEntry.monthlyHardSendQuota,
                          orgSentCount,
                          perOrgAllowance: perOrganizationMonthlySendLimitFor(
                            liveEntry.limits
                          ),
                        })
                      ) {
                        accountsToInvalidate.add(liveEntry.billingAccountId);
                      }

                      yield* claimAndDispatchAlertForFlushedRow(liveEntry, row);
                    });
                  },
                  { discard: true }
                ).pipe(
                  Effect.ensuring(
                    Effect.sync(() => {
                      for (const billingAccountId of accountsToInvalidate) {
                        invalidateAccountCache(billingAccountId);
                      }
                    })
                  ),
                  Effect.catchCause((cause) =>
                    Cause.hasInterrupts(cause)
                      ? Effect.failCause(cause)
                      : Effect.logWarning(
                          "Failed to evaluate billing usage alert after coalesced flush"
                        )
                  )
                );
              }
            })
          ).pipe(
            Effect.onInterrupt(() =>
              Effect.suspend(() => {
                const remaining = batch.slice(
                  flushState.currentChunkSettled
                    ? flushState.nextOffset + USAGE_FLUSH_CHUNK_SIZE
                    : flushState.nextOffset
                );

                if (remaining.length === 0) {
                  return Effect.void;
                }

                const dropped = requeuePendingUsageChunk(remaining);
                clearEntriesInFlight(remaining);

                return logDroppedRequeue(dropped);
              })
            )
          );
        })
      )
    );

    if (coalesceUsage) {
      // WARNING: register the shutdown drain before forkScoped so LIFO scope close interrupts the periodic loop first (waiting for any in-flight flush to unwind) and then drains remaining deltas within USAGE_SHUTDOWN_FLUSH_TIMEOUT.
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
      now: DateTime.Utc,
      pending?: {
        readonly entry: PendingUsageDelta;
        readonly key: string;
      }
    ) =>
      Effect.gen(function* recordOrgAcceptedSends() {
        const delta = Math.trunc(count);

        let inFlightReleased = false;

        const releaseInFlight = () => {
          if (inFlightReleased || pending === undefined) {
            return;
          }

          inFlightReleased = true;
          removeInFlightUsage(pending.key, pending.entry.delta);
        };

        if (!(delta > 0)) {
          releaseInFlight();

          return Option.none<BillingUsageAlert>();
        }

        let shouldRequeue = coalesceUsage || pending !== undefined;

        let requeueEntry: PendingUsageDelta | undefined =
          pending === undefined
            ? undefined
            : {
                ...pending.entry,
                delta,
                latestNow: DateTime.isGreaterThan(now, pending.entry.latestNow)
                  ? now
                  : pending.entry.latestNow,
              };

        const requeueAndRelease = () => {
          if (!shouldRequeue) {
            releaseInFlight();

            return Effect.void;
          }

          shouldRequeue = false;

          const dropped =
            requeueEntry === undefined
              ? { droppedDelta: 0, droppedEntries: 0 }
              : requeuePendingUsageChunk([requeueEntry]);

          releaseInFlight();

          return logDroppedRequeue(dropped);
        };

        const committed = yield* Effect.gen(function* upsertDirectUsage() {
          const [joined] = yield* db
            .select({
              account: billingAccounts,
              monthlyHardSendQuota: organizations.monthlyHardSendQuota,
              monthlySoftSendQuota: organizations.monthlySoftSendQuota,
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
            shouldRequeue = false;
            releaseInFlight();

            return null;
          }

          const {
            account,
            monthlyHardSendQuota,
            monthlySoftSendQuota,
            organizationName,
          } = joined;

          const plan = yield* decodePlan(account.plan).pipe(Effect.orDie);
          const status = yield* decodeStatus(account.status).pipe(Effect.orDie);

          const limits = {
            betaMonthlyLimit: account.betaMonthlyLimit,
            extraBurstBlocks: account.extraBurstBlocks,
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

          if (coalesceUsage) {
            requeueEntry = {
              accountRow: account,
              billingAccountId: account.id,
              delta,
              latestNow: now,
              limits,
              monthlyHardSendQuota,
              monthlySoftSendQuota,
              organizationId,
              organizationName,
              periodEnd: period.periodEnd,
              periodStart: period.periodStart,
              plan,
            };
          }

          const nowDate = DateTime.toDateUtc(now);

          return yield* db
            .transaction(() =>
              Effect.gen(function* commitDirectUsage() {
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

                return yield* db
                  .execute<{
                    readonly alert80SentAt: Date | null;
                    readonly alert100SentAt: Date | null;
                    readonly orgSoftQuotaAlertSentAt: Date | null;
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
                      alert_100_sent_at as "alert100SentAt",
                      org_soft_quota_alert_sent_at as "orgSoftQuotaAlertSentAt"
                  )
                  select
                    u."sentCount",
                    u."alert80SentAt",
                    u."alert100SentAt",
                    u."orgSoftQuotaAlertSentAt",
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
              })
            )
            .pipe(
              Effect.map(({ rows }) => {
                shouldRequeue = false;
                const [incremented] = rows;

                if (incremented === undefined) {
                  releaseInFlight();

                  return null;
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

                releaseInFlight();

                if (
                  shouldBroadcastAccountInvalidation({
                    combinedAllowance: monthlySendLimitFor(limits),
                    combinedSentCount,
                    delta,
                    monthlyHardSendQuota,
                    orgSentCount,
                    perOrgAllowance: perOrganizationMonthlySendLimitFor(limits),
                  })
                ) {
                  invalidateAccountCache(account.id);
                }

                return {
                  account,
                  combinedSentCount,
                  incremented,
                  limits,
                  monthlyHardSendQuota,
                  monthlySoftSendQuota,
                  nowDate,
                  organizationName,
                  orgSentCount,
                  period,
                  plan,
                };
              }),
              Effect.orDie
            );
        }).pipe(Effect.onError(requeueAndRelease));

        if (committed === null) {
          return Option.none<BillingUsageAlert>();
        }

        const {
          account,
          combinedSentCount,
          incremented,
          limits,
          monthlyHardSendQuota,
          monthlySoftSendQuota,
          nowDate,
          organizationName,
          orgSentCount,
          period,
          plan,
        } = committed;

        const perOrgAllowance = perOrganizationMonthlySendLimitFor(limits);
        const combinedAllowance = monthlySendLimitFor(limits);

        let planAlert: Option.Option<BillingUsageAlert> = Option.none();

        if (perOrgAllowance === null) {
          if (
            incremented.alert100SentAt === null &&
            hasReachedUsageThreshold(combinedSentCount, combinedAllowance, 100)
          ) {
            planAlert = yield* usageAlerts.claimAccountScopeAlert({
              accountRow: account,
              allowance: combinedAllowance,
              nowDate,
              periodStart: period.periodStart,
              plan,
              sentCount: combinedSentCount,
              threshold: 100,
            });
          } else if (
            incremented.alert80SentAt === null &&
            hasReachedUsageThreshold(combinedSentCount, combinedAllowance, 80)
          ) {
            planAlert = yield* usageAlerts.claimAccountScopeAlert({
              accountRow: account,
              allowance: combinedAllowance,
              nowDate,
              periodStart: period.periodStart,
              plan,
              sentCount: combinedSentCount,
              threshold: 80,
            });
          }
        } else {
          planAlert = yield* usageAlerts.claimAgencyUsageAlert({
            account,
            alert100SentAt: incremented.alert100SentAt,
            alert80SentAt: incremented.alert80SentAt,
            combinedAllowance,
            combinedSentCount,
            nowDate,
            organizationId,
            organizationName,
            orgSentCount,
            periodEnd: period.periodEnd,
            periodStart: period.periodStart,
            perOrgAllowance,
            plan,
          });
        }

        let softAlert: Option.Option<OrganizationSoftQuotaAlert> =
          Option.none();

        if (
          incremented.orgSoftQuotaAlertSentAt === null &&
          monthlySoftSendQuota !== null &&
          hasReachedSoftSendQuota(orgSentCount, monthlySoftSendQuota)
        ) {
          softAlert = yield* usageAlerts.claimOrganizationSoftQuotaAlert({
            accountRow: account,
            hardSendQuota: monthlyHardSendQuota,
            nowDate,
            organizationId,
            organizationName,
            orgSentCount,
            periodStart: period.periodStart,
            softSendQuota: monthlySoftSendQuota,
          });

          if (Option.isSome(softAlert)) {
            markSoftQuotaAlertSentInCache(organizationId);
          }
        }

        return combineAlerts(planAlert, softAlert, plan, limits.status);
      });

    const bufferPendingUsage = (
      entry: PendingUsageDelta,
      key: string,
      organizationId: OrganizationId,
      delta: number,
      now: DateTime.Utc
    ) =>
      Effect.gen(function* storePendingUsage() {
        const tryMergePending = () => {
          const existing = pendingUsage.get(key);

          if (existing === undefined) {
            return false;
          }

          existing.delta += delta;

          if (DateTime.isGreaterThan(now, existing.latestNow)) {
            existing.latestNow = now;
          }

          return true;
        };

        if (tryMergePending()) {
          return Option.none<BillingUsageAlert>();
        }

        if (pendingUsage.size >= MAX_PENDING_USAGE_ENTRIES) {
          yield* flushPendingUsage;

          if (tryMergePending()) {
            return Option.none<BillingUsageAlert>();
          }

          if (pendingUsage.size >= MAX_PENDING_USAGE_ENTRIES) {
            return yield* recordAcceptedSendsForOrgDirect(
              organizationId,
              delta,
              now
            );
          }
        }

        pendingUsage.set(key, entry);

        return Option.none<BillingUsageAlert>();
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

        const outsideCachedPeriod =
          nowDate.getTime() < snapshot.periodStart.getTime() ||
          nowDate.getTime() >= snapshot.periodEnd.getTime();

        if (outsideCachedPeriod) {
          guardCache.delete(organizationId);

          return yield* recordAcceptedSendsForOrgDirect(
            organizationId,
            delta,
            now
          );
        }

        if (
          !snapshot.firstSendRecorded ||
          snapshot.monthlyHardSendQuota !== null ||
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
            addInFlightUsage(key, pending);
            pendingUsage.delete(key);
          }

          return yield* recordAcceptedSendsForOrgDirect(
            organizationId,
            totalDelta,
            now,
            pending === undefined ? undefined : { entry: pending, key }
          );
        }

        const key = usageKeyOf(
          snapshot.billingAccountId,
          organizationId,
          snapshot.periodStart
        );

        return yield* bufferPendingUsage(
          {
            accountRow: snapshot.accountRow,
            billingAccountId: snapshot.billingAccountId,
            delta,
            latestNow: now,
            limits: snapshot.limits,
            monthlyHardSendQuota: snapshot.monthlyHardSendQuota,
            monthlySoftSendQuota: snapshot.monthlySoftSendQuota,
            organizationId,
            organizationName: snapshot.organizationName,
            periodEnd: snapshot.periodEnd,
            periodStart: snapshot.periodStart,
            plan: snapshot.plan,
          },
          key,
          organizationId,
          delta,
          now
        );
      });

    return {
      flushPendingUsage,
      getCachedGuard,
      invalidateAccountCache,
      invalidateAccountCacheLocal,
      isCachedEntryUnder75,
      loadUsageGuardSnapshot,
      recordAcceptedSendsForOrg,
      setCachedGuard,
    };
  });

export type BillingUsageFlusher = Effect.Success<
  ReturnType<typeof makeBillingUsageFlusher>
>;
