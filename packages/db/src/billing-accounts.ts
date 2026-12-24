import { BillingAccounts, currentOrganizationId } from "@repo/core";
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
import type { OrganizationId, Plan, ReadOnlyReminderDay } from "@repo/domain";
import { and, asc, desc, eq, gt, inArray, lte, sql } from "drizzle-orm";
import {
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  pipe,
  Schema,
} from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "./database.ts";
import { deleteOrganizationRows } from "./delete-organization-rows.ts";
import {
  automations,
  billingAccounts,
  billingUsagePeriods,
  billingWebhookEvents,
  campaigns,
  members,
  organizations,
  users,
} from "./schema.ts";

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

/**
 * Postgres repository for hosted Billing Accounts and atomic webhook replay
 * deduplication (ADR 0028). Keeps strict per-Organization tenant isolation
 * intact (ADR 0007): only billing administration, aggregate limits, and
 * expiration purges operate at the Billing Account level.
 */
export const BillingAccountsLive = Layer.effect(
  BillingAccounts,
  Effect.gen(function* billingAccountsRepository() {
    const db = yield* Database;
    const random = yield* SecureRandom.SecureRandom;

    const withRandom = Effect.provideService(SecureRandom.SecureRandom, random);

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

        const ownerEmails = yield* ownerEmailsForOrganizationAndBillingAccount(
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
          .set({ status: "paused", updatedAt: nowDate })
          .where(
            and(
              inArray(campaigns.organizationId, orgIds),
              eq(campaigns.status, "sending")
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
        const [row] = yield* db
          .select({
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
          return false;
        }

        if (row.status === "read_only") {
          return true;
        }

        const status = yield* decodeStatus(row.status).pipe(Effect.orDie);

        if (status === "trialing" || status === "beta") {
          return false;
        }

        const plan = yield* decodePlan(row.plan).pipe(Effect.orDie);

        const limit = organizationLimitFor(
          plan,
          row.extraOrganizations,
          status
        );

        return Number(row.rankIndex) >= limit;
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
                eq(billingAccounts.providerCustomerId, event.providerCustomerId)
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
        const existingPlan = yield* decodePlan(target.plan).pipe(Effect.orDie);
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

    const recordAcceptedSendsForOrg = (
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
            hasReachedUsageThreshold(combinedSentCount, combinedAllowance, 100)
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

              return yield* decodeOrganization({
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
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      forCurrentOrganization: (now, actingUserId) =>
        Effect.gen(function* readCurrentOrgBilling() {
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

      isCurrentOrganizationReadOnly: Effect.gen(function* currentOrgReadOnly() {
        const organizationId = yield* currentOrganizationId;

        return yield* isOrganizationAccessReadOnly(organizationId);
      }),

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

          const [joined] = yield* db
            .select({ account: billingAccounts })
            .from(organizations)
            .innerJoin(
              billingAccounts,
              eq(billingAccounts.id, organizations.billingAccountId)
            )
            .where(eq(organizations.id, organizationId))
            .pipe(Effect.orDie);

          if (joined === undefined) {
            return;
          }

          const { account } = joined;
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

          if (perOrgAllowance !== null) {
            const orgUsage = yield* orgPeriodUsageRow(
              account.id,
              organizationId,
              period.periodStart
            );

            const orgSentCount = toSafeCount(orgUsage?.sentCount);

            const perOrgLimit =
              mode === "campaign"
                ? perOrgAllowance
                : softBufferLimitFor(perOrgAllowance);

            if (orgSentCount >= perOrgLimit) {
              return yield* new PlanVolumeLimitReached({
                allowance: perOrgAllowance,
                limit: perOrgLimit,
                plan,
                scope: "organization",
                sentCount: orgSentCount,
              });
            }
          }

          const combinedSentCount = yield* sumSentCountForAccountPeriod(
            account.id,
            period.periodStart
          );

          const combinedLimit =
            mode === "campaign"
              ? combinedAllowance
              : softBufferLimitFor(combinedAllowance);

          if (combinedSentCount >= combinedLimit) {
            return yield* new PlanVolumeLimitReached({
              allowance: combinedAllowance,
              limit: combinedLimit,
              plan,
              scope: "account",
              sentCount: combinedSentCount,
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

                if (orgRow === undefined || orgRow.billingAccountId === null) {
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

                return Option.some(
                  yield* decodeBillingAccount(payload).pipe(Effect.orDie)
                );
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

              return yield* decodeBillingAccount(payload).pipe(Effect.orDie);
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

              if (
                event._tag === "checkout_completed" ||
                event._tag === "subscription_active" ||
                event._tag === "subscription_updated"
              ) {
                return yield* applyActivationWebhook(
                  target,
                  event,
                  now,
                  nowDate
                );
              }

              if (event._tag === "subscription_past_due") {
                return yield* applyPastDueWebhook(target, event, now, nowDate);
              }

              return yield* applyCanceledWebhook(target, event, now, nowDate);
            })
          )
          .pipe(Effect.orDie),

      listAll: (now) =>
        Effect.gen(function* listAllBillingAccounts() {
          const rows = yield* db
            .select({
              account: billingAccounts,
              ownerEmail: users.email,
            })
            .from(billingAccounts)
            .leftJoin(users, eq(users.id, billingAccounts.ownerUserId))
            .orderBy(desc(billingAccounts.createdAt), desc(billingAccounts.id))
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

              return yield* decodeInstanceRow(
                updated,
                count,
                ownerEmail,
                sentCount
              ).pipe(Effect.orDie);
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
              } else if (!verified && previous.highVolumeVerifiedAt !== null) {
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
              purged.push({
                billingAccountId,
                imageKeys: removed.value,
                organizationId,
              });
            }
          }

          return purged;
        }),
    };
  })
);
