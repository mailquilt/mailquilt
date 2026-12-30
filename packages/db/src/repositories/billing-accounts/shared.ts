import {
  AgencyOrganizationUsage,
  BillingAccount,
  BillingIntervalSchema,
  BillingStatusSchema,
  billingUsagePeriodFor,
  hasReachedUsageThreshold,
  InstanceBillingAccount,
  monthlySendLimitFor,
  Organization,
  OrganizationBillingUsage,
  organizationLimitFor,
  perOrganizationMonthlySendLimitFor,
  PlanSchema,
  planSupportsExtraBurstBlocks,
  planSupportsExtraOrganizations,
  planSupportsExtraVolumeBlocks,
  READ_ONLY_RETENTION_DAYS,
} from "@repo/domain";
import type { BillingStatus, Plan, ReadOnlyReminderDay } from "@repo/domain";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Duration, Effect, Schema } from "effect";

import {
  automations,
  billingUsagePeriods,
  campaigns,
  members,
  organizations,
  users,
} from "../../schema.ts";

const DAY_MILLIS = 86_400_000;

/**
 * Sentinel `billing_usage_periods.organization_id` holding Agency combined-pool
 * 80%/100% alert timestamps (`sent_count = 0`) so combined alerts never stamp or
 * suppress per-Organization alert rows.
 */
export const AGENCY_COMBINED_ALERT_ORG_ID = "__agency_combined__";

export const toSafeCount = (
  value: bigint | number | string | null | undefined
) => {
  if (value === null || value === undefined) {
    return 0;
  }

  const parsed = Number(value);

  return Number.isSafeInteger(parsed) ? parsed : 0;
};

export const decodeAgencyOrganizationUsage = Schema.decodeUnknownEffect(
  AgencyOrganizationUsage
);

export const decodeOrganizationBillingUsage = Schema.decodeUnknownEffect(
  OrganizationBillingUsage
);

export const decodeBillingAccount = Schema.decodeUnknownEffect(BillingAccount);

const decodeInstanceBillingAccount = Schema.decodeUnknownEffect(
  InstanceBillingAccount
);

export const decodeOrganization = Schema.decodeUnknownEffect(Organization);

export const decodeBillingInterval = Schema.decodeUnknownEffect(
  BillingIntervalSchema
);

export const decodePlan = Schema.decodeUnknownEffect(PlanSchema);

export const decodeStatus = Schema.decodeUnknownEffect(BillingStatusSchema);

export const toNullableUtc = (date: Date | null) =>
  date === null ? null : DateTime.fromDateUnsafe(date);

export const addDaysDate = (now: DateTime.Utc, days: number) =>
  DateTime.toDateUtc(DateTime.addDuration(now, Duration.days(days)));

export interface RawBillingAccountRow {
  readonly betaMonthlyLimit: number | null;
  readonly billingInterval: string;
  readonly createdAt: Date;
  readonly deleteAfter: Date | null;
  readonly extraBurstBlocks: number;
  readonly extraOrganizations: number;
  readonly extraVolumeBlocks: number;
  readonly firstSendAt: Date | null;
  readonly graceEndsAt: Date | null;
  readonly highVolumeVerificationRequestedAt: Date | null;
  readonly highVolumeVerifiedAt: Date | null;
  readonly id: string;
  readonly lastWebhookOccurredAt: Date | null;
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

export const buildBillingAccountPayload = (
  row: RawBillingAccountRow,
  organizationCount: number
) =>
  Effect.gen(function* buildPayload() {
    const plan = yield* decodePlan(row.plan);
    const status = yield* decodeStatus(row.status);

    const limitsInput = {
      betaMonthlyLimit: row.betaMonthlyLimit,
      extraBurstBlocks: row.extraBurstBlocks,
      extraVolumeBlocks: row.extraVolumeBlocks,
      plan,
      status,
    };

    return {
      betaMonthlyLimit: row.betaMonthlyLimit,
      billingInterval: row.billingInterval,
      createdAt: DateTime.fromDateUnsafe(row.createdAt),
      deleteAfter: toNullableUtc(row.deleteAfter),
      extraBurstBlocks: row.extraBurstBlocks,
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

/**
 * Single redaction boundary for non-Billing-Account-owner callers (client-org
 * owners, members, and API keys) so sibling Organization totals, add-ons, and
 * account-wide timestamps are never exposed.
 */
export const redactBillingAccountPayloadForNonOwner = <
  T extends {
    readonly betaMonthlyLimit: number | null;
    readonly extraBurstBlocks: number;
    readonly extraOrganizations: number;
    readonly extraVolumeBlocks: number;
    readonly firstSendAt: DateTime.Utc | null;
    readonly highVolumeVerificationRequestedAt: DateTime.Utc | null;
    readonly highVolumeVerifiedAt: DateTime.Utc | null;
    readonly monthlySendLimit: number;
    readonly organizationCount: number;
    readonly organizationLimit: number;
    readonly ownerUserId: string | null;
    readonly perOrganizationMonthlySendLimit: number | null;
    readonly plan: Plan;
    readonly status: BillingStatus;
  },
>(
  payload: T,
  isBillingAccountOwner: boolean
) => {
  if (isBillingAccountOwner) {
    return payload;
  }

  const preserveSingleOrgAddOns =
    payload.plan !== "agency" &&
    payload.perOrganizationMonthlySendLimit === null &&
    payload.organizationCount <= 1;

  const monthlySendLimit = preserveSingleOrgAddOns
    ? monthlySendLimitFor({
        betaMonthlyLimit: payload.betaMonthlyLimit,
        extraBurstBlocks: payload.extraBurstBlocks,
        extraVolumeBlocks: payload.extraVolumeBlocks,
        plan: payload.plan,
        status: payload.status,
      })
    : (payload.perOrganizationMonthlySendLimit ??
      monthlySendLimitFor({
        betaMonthlyLimit: payload.betaMonthlyLimit,
        extraBurstBlocks: 0,
        extraVolumeBlocks: 0,
        plan: payload.plan,
        status: payload.status,
      }));

  return {
    ...payload,
    extraBurstBlocks: preserveSingleOrgAddOns ? payload.extraBurstBlocks : 0,
    extraOrganizations: 0,
    extraVolumeBlocks: preserveSingleOrgAddOns ? payload.extraVolumeBlocks : 0,
    firstSendAt: null,
    highVolumeVerificationRequestedAt: null,
    highVolumeVerifiedAt: null,
    monthlySendLimit,
    organizationCount: 1,
    organizationLimit: 1,
    ownerUserId: null,
  };
};

export const decodeInstanceRow = (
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

export const dueReminderDayFor = (readOnlySince: Date, now: DateTime.Utc) => {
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

export const normalizedAddOnsForPlan = (
  plan: Plan,
  extraOrganizations: number,
  extraBurstBlocks: number,
  extraVolumeBlocks: number
) => ({
  extraBurstBlocks: planSupportsExtraBurstBlocks(plan) ? extraBurstBlocks : 0,
  extraOrganizations: planSupportsExtraOrganizations(plan)
    ? extraOrganizations
    : 0,
  extraVolumeBlocks: planSupportsExtraVolumeBlocks(plan)
    ? extraVolumeBlocks
    : 0,
});

export const betaUpdateFor = (
  existing: RawBillingAccountRow,
  input: {
    readonly betaMonthlyLimit: number | null;
    readonly enabled: boolean;
  },
  now: DateTime.Utc
) => {
  const nowDate = DateTime.toDateUtc(now);

  if (input.enabled) {
    const clearSubscription =
      existing.status === "read_only" || existing.status === "past_due";

    const clampedTrialEndsAt =
      clearSubscription &&
      existing.trialEndsAt !== null &&
      existing.trialEndsAt.getTime() > nowDate.getTime()
        ? nowDate
        : existing.trialEndsAt;

    return {
      betaMonthlyLimit: input.betaMonthlyLimit,
      deleteAfter: null,
      graceEndsAt: null,
      providerSubscriptionId: clearSubscription
        ? null
        : existing.providerSubscriptionId,
      readOnlyLastReminderDay: null,
      readOnlySince: null,
      status: "beta" as const,
      trialEndsAt: clampedTrialEndsAt,
      updatedAt: nowDate,
    };
  }

  if (existing.status === "read_only") {
    const preservePair =
      existing.readOnlySince !== null && existing.deleteAfter !== null;

    return {
      betaMonthlyLimit: null,
      deleteAfter: preservePair
        ? existing.deleteAfter
        : addDaysDate(now, READ_ONLY_RETENTION_DAYS),
      graceEndsAt: null,
      readOnlyLastReminderDay: preservePair
        ? existing.readOnlyLastReminderDay
        : null,
      readOnlySince: preservePair ? existing.readOnlySince : nowDate,
      status: "read_only" as const,
      updatedAt: nowDate,
    };
  }

  if (existing.status === "past_due" && existing.graceEndsAt !== null) {
    return {
      betaMonthlyLimit: null,
      deleteAfter: null,
      graceEndsAt: existing.graceEndsAt,
      readOnlyLastReminderDay: null,
      readOnlySince: null,
      status: "past_due" as const,
      updatedAt: nowDate,
    };
  }

  if (
    (existing.status === "beta" || existing.status === "active") &&
    existing.providerSubscriptionId !== null
  ) {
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
    existing.providerCustomerId === null &&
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

export const makeBillingSharedQueries = (db: EffectPgDatabase) => {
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
        orgSoftQuotaAlertSentAt: billingUsagePeriods.orgSoftQuotaAlertSentAt,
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

  const ownerEmailsForBillingAccount = (ownerUserId: string | null) =>
    Effect.gen(function* collectOwnerEmails() {
      if (ownerUserId === null) {
        return [];
      }

      const [primary] = yield* db
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, ownerUserId))
        .pipe(Effect.orDie);

      return primary === undefined ? [] : [primary.email];
    });

  const clearAlertsBelowNewThresholds = (
    accountRow: RawBillingAccountRow,
    now: DateTime.Utc
  ) =>
    Effect.gen(function* resetClearedUsageAlerts() {
      const plan = yield* decodePlan(accountRow.plan).pipe(Effect.orDie);

      const status = yield* decodeStatus(accountRow.status).pipe(Effect.orDie);

      const limits = {
        betaMonthlyLimit: accountRow.betaMonthlyLimit,
        extraBurstBlocks: accountRow.extraBurstBlocks,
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
        if (!hasReachedUsageThreshold(combinedSent, combinedAllowance, 100)) {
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

        if (!hasReachedUsageThreshold(combinedSent, combinedAllowance, 80)) {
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
            and (
              organization_id = ${AGENCY_COMBINED_ALERT_ORG_ID}
              or sent_count < ${perOrgAllowance}
            )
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
            and (
              organization_id = ${AGENCY_COMBINED_ALERT_ORG_ID}
              or sent_count * 5 < ${perOrgAllowance} * 4
            )
            and alert_80_sent_at is not null
        `)
          .pipe(Effect.orDie);
      }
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

  return {
    clearAlertsBelowNewThresholds,
    countOrganizations,
    orgPeriodUsageRow,
    ownerEmailsForBillingAccount,
    ownerEmailsForOrganizationAndBillingAccount,
    pauseActiveSendsForBillingAccounts,
    pauseActiveSendsForOrganizations,
    sumSentCountForAccountPeriod,
  };
};

export type BillingSharedQueries = ReturnType<typeof makeBillingSharedQueries>;
