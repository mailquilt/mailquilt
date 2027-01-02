import {
  BILLING_CONCURRENT_UPDATE_DETAIL,
  currentOrganizationId,
} from "@repo/core";
import type {
  BillingAccounts,
  DueReadOnlyReminder,
  HighVolumeVerificationTransition,
  InstanceBillingAccountFilter,
  PurgedBillingOrganization,
  SendVolumeGateMode,
} from "@repo/core";
import {
  BillingAccountIdSchema,
  BillingAccountNotFound,
  BillingAccountReadOnly,
  BillingPlanChangeNotAllowed,
  billingUsagePeriodFor,
  DEFAULT_SNOOZE_PRESETS_DAYS,
  HighVolumeVerificationRequired,
  InstanceBillingAccountPage,
  newBillingAccountId,
  newMemberId,
  newOrganizationId,
  OrganizationIdSchema,
  organizationLimitFor,
  OrganizationLimitReached,
  planSupportsExtraBurstBlocks,
  planSupportsExtraOrganizations,
  planSupportsExtraVolumeBlocks,
  PlanVolumeLimitReached,
  READ_ONLY_RETENTION_DAYS,
  requiresHighVolumeVerification,
  softBufferLimitFor,
  TRIAL_DURATION_DAYS,
  TRIAL_EXTENSION_DAYS,
  TrialExtensionNotEligible,
  UserIdSchema,
} from "@repo/domain";
import type {
  AgencyOrganizationUsage,
  BillingAccount,
  BillingAccountId,
  BillingStatus,
  OnboardingGoal,
  OrganizationId,
  UserId,
} from "@repo/domain";
import { and, asc, eq, gt, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { Clock, DateTime, Effect, Option, pipe } from "effect";
import { SecureRandom } from "effect/crypto";

import { tombstoneOrganizationInTx } from "../../helpers/delete-organization-rows.ts";
import { escapeLikePattern } from "../../helpers/like-pattern.ts";
import {
  newestFirstPage,
  withRepeatableReadReadOnly,
} from "../../helpers/newest-first-page.ts";
import { evictOrganizationSuppressionHashKey } from "../../helpers/suppression-hash.ts";
import {
  billingAccounts,
  members,
  organizations,
  users,
} from "../../schema.ts";
import { makeBillingOrganizationsHealthMethods } from "./organizations-health.ts";
import {
  addDaysDate,
  betaUpdateFor,
  buildBillingAccountPayload,
  decodeAgencyOrganizationUsage,
  decodeBillingAccount,
  decodeInstanceRow,
  decodeOrganization,
  decodeOrganizationBillingUsage,
  decodePlan,
  decodeStatus,
  dueReminderDayFor,
  normalizedAddOnsForPlan,
  redactBillingAccountPayloadForNonOwner,
  toNullableUtc,
  toSafeCount,
} from "./shared.ts";
import type { BillingSharedQueries } from "./shared.ts";
import type { BillingUsageFlusher } from "./usage-flusher.ts";

const isOrganizationRankReadOnly = (
  status: BillingStatus,
  rankIndex: number,
  organizationLimit: number
) =>
  status === "read_only" ||
  (status !== "trialing" &&
    status !== "beta" &&
    rankIndex >= organizationLimit);

export const buildCurrentOrgUsagePayload = (input: {
  readonly combinedAllowance: number;
  readonly combinedSentCount: number | null;
  readonly effectiveAllowance: number;
  readonly highVolumeVerificationRequestedAt: DateTime.Utc | null;
  readonly isBillingAccountOwner: boolean;
  readonly isSingleOrgSummary: boolean;
  readonly orgAlert100: DateTime.Utc | null;
  readonly orgAlert80: DateTime.Utc | null;
  readonly organizationBreakdown: readonly AgencyOrganizationUsage[] | null;
  readonly orgSentCount: number;
  readonly periodEndUtc: DateTime.Utc;
  readonly periodStartUtc: DateTime.Utc;
}) => {
  if (input.isSingleOrgSummary) {
    return {
      alert80SentAt: input.isBillingAccountOwner ? input.orgAlert80 : null,
      alert100SentAt: input.isBillingAccountOwner ? input.orgAlert100 : null,
      combinedAllowance: null,
      combinedSentCount: null,
      combinedSoftBufferLimit: null,
      highVolumeVerificationRequestedAt: input.isBillingAccountOwner
        ? input.highVolumeVerificationRequestedAt
        : null,
      monthlyAllowance: input.combinedAllowance,
      organizationBreakdown: null,
      periodEnd: input.periodEndUtc,
      periodStart: input.periodStartUtc,
      sentCount: input.isBillingAccountOwner
        ? (input.combinedSentCount ?? 0)
        : input.orgSentCount,
      softBufferLimit: softBufferLimitFor(input.combinedAllowance),
    };
  }

  return {
    alert80SentAt: input.isBillingAccountOwner ? input.orgAlert80 : null,
    alert100SentAt: input.isBillingAccountOwner ? input.orgAlert100 : null,
    combinedAllowance: input.isBillingAccountOwner
      ? input.combinedAllowance
      : null,
    combinedSentCount: input.isBillingAccountOwner
      ? input.combinedSentCount
      : null,
    combinedSoftBufferLimit: input.isBillingAccountOwner
      ? softBufferLimitFor(input.combinedAllowance)
      : null,
    highVolumeVerificationRequestedAt: input.isBillingAccountOwner
      ? input.highVolumeVerificationRequestedAt
      : null,
    monthlyAllowance: input.effectiveAllowance,
    organizationBreakdown: input.organizationBreakdown,
    periodEnd: input.periodEndUtc,
    periodStart: input.periodStartUtc,
    sentCount: input.orgSentCount,
    softBufferLimit: softBufferLimitFor(input.effectiveAllowance),
  };
};

const loadTwoFactorEnforcingOrganization = (
  db: EffectPgDatabase,
  input: {
    readonly actingUserId: UserId;
    readonly billingAccountId: string;
    readonly isBillingAccountOwner: boolean;
    readonly isSingleOrgSummary: boolean;
  }
) =>
  Effect.gen(function* findEnforcingOrg() {
    if (!input.isBillingAccountOwner && input.isSingleOrgSummary) {
      return null;
    }

    const [row] = input.isBillingAccountOwner
      ? yield* db
          .select({
            id: organizations.id,
            name: organizations.name,
          })
          .from(organizations)
          .where(
            and(
              eq(organizations.billingAccountId, input.billingAccountId),
              eq(organizations.requireTwoFactor, true)
            )
          )
          .orderBy(asc(organizations.createdAt), asc(organizations.id))
          .limit(1)
          .pipe(Effect.orDie)
      : yield* db
          .select({
            id: organizations.id,
            name: organizations.name,
          })
          .from(organizations)
          .innerJoin(
            members,
            and(
              eq(members.organizationId, organizations.id),
              eq(members.userId, input.actingUserId)
            )
          )
          .where(
            and(
              eq(organizations.billingAccountId, input.billingAccountId),
              eq(organizations.requireTwoFactor, true)
            )
          )
          .orderBy(asc(organizations.createdAt), asc(organizations.id))
          .limit(1)
          .pipe(Effect.orDie);

    return row === undefined
      ? null
      : {
          id: OrganizationIdSchema.make(row.id),
          name: row.name,
        };
  });

const loadAccountWideAlerts = (
  db: EffectPgDatabase,
  billingAccountId: string,
  periodStart: Date,
  orgAlert80: DateTime.Utc | null,
  orgAlert100: DateTime.Utc | null
) =>
  Effect.gen(function* readAccountWideAlerts() {
    if (orgAlert80 !== null && orgAlert100 !== null) {
      return { orgAlert100, orgAlert80 };
    }

    const { rows: accountAlertRows } = yield* db
      .execute<{
        readonly alert_100_sent_at: Date | null;
        readonly alert_80_sent_at: Date | null;
      }>(sql`
        select
          max(alert_80_sent_at) as alert_80_sent_at,
          max(alert_100_sent_at) as alert_100_sent_at
        from billing_usage_periods
        where billing_account_id = ${billingAccountId}
          and period_start = ${periodStart}
      `)
      .pipe(Effect.orDie);

    const [accountAlertRow] = accountAlertRows;

    return {
      orgAlert100:
        orgAlert100 ??
        toNullableUtc(accountAlertRow?.alert_100_sent_at ?? null),
      orgAlert80:
        orgAlert80 ?? toNullableUtc(accountAlertRow?.alert_80_sent_at ?? null),
    };
  });

const hasConvergedPlanUpdate = (
  existing: typeof billingAccounts.$inferSelect,
  input: {
    readonly billingInterval: string;
    readonly extraBurstBlocks: number;
    readonly extraOrganizations: number;
    readonly extraVolumeBlocks: number;
    readonly plan: string;
  }
) =>
  existing.providerSubscriptionId !== null &&
  (existing.status === "active" || existing.status === "past_due") &&
  existing.plan === input.plan &&
  existing.billingInterval === input.billingInterval &&
  existing.extraOrganizations === input.extraOrganizations &&
  existing.extraBurstBlocks === input.extraBurstBlocks &&
  existing.extraVolumeBlocks === input.extraVolumeBlocks;

const matchesExpectedPlanState = (
  existing: typeof billingAccounts.$inferSelect,
  expected: {
    readonly billingInterval: string;
    readonly extraBurstBlocks: number;
    readonly extraOrganizations: number;
    readonly extraVolumeBlocks: number;
    readonly plan: string;
    readonly providerSubscriptionId: string;
    readonly status: string;
  }
) =>
  existing.billingInterval === expected.billingInterval &&
  existing.extraBurstBlocks === expected.extraBurstBlocks &&
  existing.extraOrganizations === expected.extraOrganizations &&
  existing.extraVolumeBlocks === expected.extraVolumeBlocks &&
  existing.plan === expected.plan &&
  existing.providerSubscriptionId === expected.providerSubscriptionId &&
  existing.status === expected.status;

const exceedsSendLimit = (
  currentCount: number,
  limit: number,
  intendedCount: number
) =>
  currentCount >= limit ||
  (intendedCount > 0 && currentCount + intendedCount > limit);

const evaluateSendVolumeLimits = (
  snapshot: {
    readonly accountRow: { readonly ownerUserId: string | null } | null;
    readonly billingAccountId: string | null;
    readonly combinedAllowance: number;
    readonly combinedSentCount: number;
    readonly monthlyHardSendQuota: number | null;
    readonly orgSentCount: number;
    readonly perOrgAllowance: number | null;
    readonly plan: BillingAccount["plan"] | null;
  },
  mode: SendVolumeGateMode,
  actingUserId: UserId | null,
  intendedCount = 0
) => {
  if (snapshot.billingAccountId === null || snapshot.plan === null) {
    return null;
  }

  if (
    snapshot.monthlyHardSendQuota !== null &&
    exceedsSendLimit(
      snapshot.orgSentCount,
      snapshot.monthlyHardSendQuota,
      intendedCount
    )
  ) {
    return new PlanVolumeLimitReached({
      allowance: snapshot.monthlyHardSendQuota,
      limit: snapshot.monthlyHardSendQuota,
      plan: snapshot.plan,
      scope: "organization",
      sentCount: snapshot.orgSentCount,
    });
  }

  if (snapshot.perOrgAllowance !== null) {
    const perOrgLimit =
      mode === "campaign"
        ? snapshot.perOrgAllowance
        : softBufferLimitFor(snapshot.perOrgAllowance);

    if (exceedsSendLimit(snapshot.orgSentCount, perOrgLimit, intendedCount)) {
      return new PlanVolumeLimitReached({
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

  if (
    exceedsSendLimit(snapshot.combinedSentCount, combinedLimit, intendedCount)
  ) {
    const ownerUserId = snapshot.accountRow?.ownerUserId ?? null;

    const isBillingAccountOwner =
      actingUserId !== null && ownerUserId === actingUserId;

    return new PlanVolumeLimitReached({
      allowance: isBillingAccountOwner ? snapshot.combinedAllowance : null,
      limit: isBillingAccountOwner ? combinedLimit : null,
      plan: snapshot.plan,
      scope: "account",
      sentCount: isBillingAccountOwner ? snapshot.combinedSentCount : null,
    });
  }

  return null;
};

const BILLING_STATUS_SEARCH_LABELS: readonly (readonly [
  BillingStatus,
  readonly string[],
])[] = [
  ["trialing", ["trial", "trialing"]],
  ["beta", ["beta"]],
  ["active", ["active"]],
  ["past_due", ["past due", "past_due"]],
  ["read_only", ["read-only", "read only", "read_only"]],
];

const buildInstanceBillingAccountFilterSql = (
  filter: InstanceBillingAccountFilter | undefined
) => {
  const predicates: SQL[] = [];

  if (filter?.status === "verification_requested") {
    const pending = and(
      isNotNull(billingAccounts.highVolumeVerificationRequestedAt),
      isNull(billingAccounts.highVolumeVerifiedAt)
    );

    if (pending !== undefined) {
      predicates.push(pending);
    }
  } else if (filter?.status !== undefined) {
    predicates.push(eq(billingAccounts.status, filter.status));
  }

  const trimmed = filter?.q?.trim().toLowerCase() ?? "";

  if (trimmed !== "") {
    const pattern = `%${escapeLikePattern(trimmed)}%`;

    const searchClauses: SQL[] = [
      sql`lower(${billingAccounts.id}) like ${pattern} escape '\\'`,
      sql`exists (
        select 1
        from ${users}
        where ${users.id} = ${billingAccounts.ownerUserId}
          and lower(${users.email}) like ${pattern} escape '\\'
      )`,
    ];

    const matchedStatuses: BillingStatus[] = [];

    for (const [status, labels] of BILLING_STATUS_SEARCH_LABELS) {
      if (labels.some((label) => label.includes(trimmed))) {
        matchedStatuses.push(status);
      }
    }

    if (matchedStatuses.length > 0) {
      searchClauses.push(
        sql`${billingAccounts.status} = any(${sql.param(matchedStatuses)}::text[])`
      );
    }

    if ("verification requested".includes(trimmed)) {
      const pending = and(
        isNotNull(billingAccounts.highVolumeVerificationRequestedAt),
        isNull(billingAccounts.highVolumeVerifiedAt)
      );

      if (pending !== undefined) {
        searchClauses.push(pending);
      }
    }

    const combinedSearch = or(...searchClauses);

    if (combinedSearch !== undefined) {
      predicates.push(combinedSearch);
    }
  }

  return predicates.length === 0 ? undefined : and(...predicates);
};

export const makeBillingAccountMethods = (deps: {
  readonly coalesceUsage: boolean;
  readonly db: EffectPgDatabase;
  readonly guardCacheTtlMs: number;
  readonly shared: BillingSharedQueries;
  readonly usageFlusher: BillingUsageFlusher;
}) =>
  Effect.gen(function* billingAccountMethods() {
    const { coalesceUsage, db, guardCacheTtlMs, shared, usageFlusher } = deps;
    const random = yield* SecureRandom.SecureRandom;

    const healthMethods = makeBillingOrganizationsHealthMethods({
      coalesceUsage,
      db,
      usageFlusher,
    });

    const withRandom = Effect.provideService(SecureRandom.SecureRandom, random);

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

    const isOrganizationAccessReadOnly = (organizationId: OrganizationId) =>
      Effect.gen(function* checkOrgReadOnly() {
        const nowMs = yield* Clock.currentTimeMillis;
        const cached = usageFlusher.getCachedGuard(organizationId, nowMs);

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
          usageFlusher.setCachedGuard(organizationId, {
            accountRow: null,
            billingAccountId: null,
            combinedAllowance: 0,
            combinedSentCount: 0,
            expiresAtMs: nowMs + guardCacheTtlMs,
            firstSendRecorded: true,
            hasOrgSentCount: false,
            hasUsageSnapshot: false,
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

        usageFlusher.setCachedGuard(organizationId, {
          accountRow: null,
          billingAccountId: row.billingAccountId,
          combinedAllowance: 0,
          combinedSentCount: 0,
          expiresAtMs: nowMs + guardCacheTtlMs,
          firstSendRecorded: true,
          hasOrgSentCount: false,
          hasUsageSnapshot: false,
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
            extraBurstBlocks: 0,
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

    return {
      createHostedOrganization: (
        ownerUserId: UserId,
        name: string,
        now: DateTime.Utc,
        onboardingGoal: OnboardingGoal | null = null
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

              const currentCount = yield* shared.countOrganizations(account.id);

              if (currentCount >= limit) {
                return yield* new OrganizationLimitReached({
                  limit,
                  plan,
                  status,
                });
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
                brandKit: null,
                id,
                grievanceOfficerContact: null,
                legalFooter: null,
                privacyNoticeUrl: null,
                name,
                onboardingGoal,
                ownBillingAccount: true,
                postalAddress: null,
                preferenceCenterShowBrandLogo: true,
                preferenceCenterShowFrequency: true,
                publicArchiveDescription: null,
                publicArchiveEnabled: false,
                publicArchiveSlug: null,
                publicArchiveTitle: null,
                publicPagesDomain: null,
                publicPagesDomainLastCheck: null,
                publicPagesDomainVerifiedAt: null,
                recipientLocale: "en",
                requireTwoFactor: false,
                role: "owner",
                snoozePresetsDays: [...DEFAULT_SNOOZE_PRESETS_DAYS],
                suspendedAt: null,
                suspendedReason: null,
                trackingDomain: null,
                trackingDomainLastCheck: null,
                trackingDomainVerifiedAt: null,
                trackingPrivacyProfile: "standard",
                transactionalBodyRetentionDays: 30,
              }).pipe(Effect.orDie);

              return { accountId: account.id, created };
            })
          )
          .pipe(
            Effect.map(({ accountId, created }) => {
              usageFlusher.invalidateAccountCache(accountId);

              return created;
            }),
            Effect.catchTag("SqlError", Effect.die)
          ),

      forCurrentOrganization: (now: DateTime.Utc, actingUserId: UserId) =>
        Effect.gen(function* readCurrentOrgBilling() {
          if (coalesceUsage) {
            yield* usageFlusher.flushPendingUsage;
          }

          const organizationId = yield* currentOrganizationId;

          const [joined] = yield* db
            .select({
              account: billingAccounts,
              organizationCount: sql<number>`(
                select count(*)::int
                from organizations as sibling
                where sibling.billing_account_id = ${billingAccounts.id}
              )`,
              ownerEmail: users.email,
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
            .leftJoin(users, eq(users.id, billingAccounts.ownerUserId))
            .where(eq(organizations.id, organizationId))
            .pipe(Effect.orDie);

          if (joined === undefined) {
            return Option.none<never>();
          }

          const isBillingAccountOwner =
            joined.account.ownerUserId !== null &&
            joined.account.ownerUserId === actingUserId;

          const actualOrgCount = toSafeCount(joined.organizationCount);

          const payload = yield* buildBillingAccountPayload(
            joined.account,
            actualOrgCount
          ).pipe(Effect.orDie);

          const organizationReadOnly = isOrganizationRankReadOnly(
            payload.status,
            toSafeCount(joined.rankIndex),
            payload.organizationLimit
          );

          const redactedPayload = redactBillingAccountPayloadForNonOwner(
            payload,
            isBillingAccountOwner
          );

          const account = yield* decodeBillingAccount({
            ...redactedPayload,
            isBillingAccountOwner,
            organizationReadOnly,
          }).pipe(Effect.orDie);

          const period = billingUsagePeriodFor(
            {
              createdAt: joined.account.createdAt,
              status: account.status,
              trialEndsAt: joined.account.trialEndsAt,
            },
            now
          );

          const orgUsageRow = yield* shared.orgPeriodUsageRow(
            joined.account.id,
            organizationId,
            period.periodStart
          );

          const orgSentCount = toSafeCount(orgUsageRow?.sentCount);
          const combinedAllowance = account.monthlySendLimit;
          const perOrgAllowance = account.perOrganizationMonthlySendLimit;

          const combinedSentCount = isBillingAccountOwner
            ? yield* shared.sumSentCountForAccountPeriod(
                joined.account.id,
                period.periodStart
              )
            : null;

          const periodStartUtc = DateTime.fromDateUnsafe(period.periodStart);
          const periodEndUtc = DateTime.fromDateUnsafe(period.periodEnd);

          const { orgAlert100, orgAlert80 } = isBillingAccountOwner
            ? yield* loadAccountWideAlerts(
                db,
                joined.account.id,
                period.periodStart,
                toNullableUtc(orgUsageRow?.alert80SentAt ?? null),
                toNullableUtc(orgUsageRow?.alert100SentAt ?? null)
              )
            : {
                orgAlert100: toNullableUtc(orgUsageRow?.alert100SentAt ?? null),
                orgAlert80: toNullableUtc(orgUsageRow?.alert80SentAt ?? null),
              };

          const showMultiOrgBreakdown =
            account.plan === "agency" ||
            (isBillingAccountOwner && actualOrgCount > 1);

          const isSingleOrgSummary =
            perOrgAllowance === null && !showMultiOrgBreakdown;

          const effectiveAllowance = perOrgAllowance ?? combinedAllowance;

          const organizationBreakdown = isSingleOrgSummary
            ? null
            : yield* loadAgencyBreakdown(
                joined.account.id,
                period.periodStart,
                effectiveAllowance,
                actingUserId,
                joined.account.ownerUserId
              );

          const usagePayload = buildCurrentOrgUsagePayload({
            combinedAllowance,
            combinedSentCount,
            effectiveAllowance,
            highVolumeVerificationRequestedAt:
              account.highVolumeVerificationRequestedAt,
            isBillingAccountOwner,
            isSingleOrgSummary,
            orgAlert100,
            orgAlert80,
            organizationBreakdown,
            orgSentCount,
            periodEndUtc,
            periodStartUtc,
          });

          const usage = yield* decodeOrganizationBillingUsage(
            usagePayload
          ).pipe(Effect.orDie);

          const twoFactorEnforcingOrganization =
            yield* loadTwoFactorEnforcingOrganization(db, {
              actingUserId,
              billingAccountId: joined.account.id,
              isBillingAccountOwner,
              isSingleOrgSummary,
            });

          return Option.some({
            account,
            ownerEmail: joined.ownerEmail,
            providerCustomerId: joined.account.providerCustomerId,
            providerSubscriptionId: joined.account.providerSubscriptionId,
            twoFactorEnforcingOrganization,
            usage,
          });
        }),

      isCurrentOrganizationReadOnly: Effect.gen(function* currentOrgReadOnly() {
        const organizationId = yield* currentOrganizationId;

        return yield* isOrganizationAccessReadOnly(organizationId);
      }),

      isOrganizationReadOnly: (organizationId: OrganizationId) =>
        isOrganizationAccessReadOnly(organizationId),

      planStatusForOrganization: (organizationId: OrganizationId) =>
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
            return Option.none<never>();
          }

          const plan = yield* decodePlan(row.plan).pipe(Effect.orDie);
          const status = yield* decodeStatus(row.status).pipe(Effect.orDie);

          return Option.some({ plan, status });
        }),

      checkSendVolume: (
        mode: SendVolumeGateMode,
        now: DateTime.Utc,
        actingUserId: UserId | null = null,
        intendedCount = 0
      ) =>
        Effect.gen(function* checkCurrentOrgSendVolume() {
          const organizationId = yield* currentOrganizationId;
          const nowDate = DateTime.toDateUtc(now);

          const requestedCount =
            Number.isFinite(intendedCount) && intendedCount > 0
              ? Math.trunc(intendedCount)
              : 0;

          if (guardCacheTtlMs > 0) {
            const nowMs = yield* Clock.currentTimeMillis;
            const cached = usageFlusher.getCachedGuard(organizationId, nowMs);

            if (
              cached !== undefined &&
              cached.hasUsageSnapshot &&
              cached.monthlyHardSendQuota === null &&
              usageFlusher.isCachedEntryUnder75(
                cached,
                organizationId,
                nowDate,
                requestedCount
              )
            ) {
              return;
            }
          }

          if (coalesceUsage) {
            yield* usageFlusher.flushPendingUsage;
          }

          const snapshot = yield* usageFlusher.loadUsageGuardSnapshot(
            organizationId,
            now
          );

          const exceeded = evaluateSendVolumeLimits(
            snapshot,
            mode,
            actingUserId,
            requestedCount
          );

          if (exceeded !== null) {
            return yield* exceeded;
          }
        }),

      recordAcceptedSend: (now: DateTime.Utc) =>
        Effect.gen(function* recordSingleAcceptedSend() {
          const organizationId = yield* currentOrganizationId;

          return yield* usageFlusher.recordAcceptedSendsForOrg(
            organizationId,
            1,
            now
          );
        }),

      recordAcceptedSends: (count: number, now: DateTime.Utc) =>
        Effect.gen(function* recordBatchedAcceptedSends() {
          const organizationId = yield* currentOrganizationId;

          return yield* usageFlusher.recordAcceptedSendsForOrg(
            organizationId,
            count,
            now
          );
        }),

      extendTrial: (input) =>
        Effect.gen(function* extendCurrentOrgTrial() {
          const organizationId = yield* currentOrganizationId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* extendTrialTx() {
                // WARNING: lock billing_accounts before organizations to match OrganizationTransfersLive.accept and avoid AB-BA deadlocks (40P01).
                const [existing] = yield* db
                  .select()
                  .from(billingAccounts)
                  .where(
                    and(
                      eq(billingAccounts.id, input.billingAccountId),
                      eq(billingAccounts.ownerUserId, input.ownerUserId)
                    )
                  )
                  .for("no key update")
                  .pipe(Effect.orDie);

                if (existing === undefined) {
                  return Option.none<BillingAccount>();
                }

                const [orgRow] = yield* db
                  .select({ id: organizations.id })
                  .from(organizations)
                  .where(
                    and(
                      eq(organizations.id, organizationId),
                      eq(organizations.billingAccountId, existing.id)
                    )
                  )
                  .for("key share")
                  .pipe(Effect.orDie);

                if (orgRow === undefined) {
                  return Option.none<BillingAccount>();
                }

                const nowDate = DateTime.toDateUtc(input.now);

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

                const orgCount = yield* shared.countOrganizations(updated.id);

                const payload = yield* buildBillingAccountPayload(
                  updated,
                  orgCount
                ).pipe(Effect.orDie);

                const decoded = yield* decodeBillingAccount({
                  ...payload,
                  isBillingAccountOwner: true,
                  organizationReadOnly: false,
                }).pipe(Effect.orDie);

                return Option.some(decoded);
              })
            )
            .pipe(
              Effect.tap((result) =>
                Effect.sync(() => {
                  if (Option.isSome(result)) {
                    usageFlusher.invalidateAccountCache(result.value.id);
                  }
                })
              ),
              Effect.catchTag("SqlError", Effect.die)
            );
        }),

      requestHighVolumeVerification: (input) =>
        Effect.gen(function* recordHighVolumeRequest() {
          const organizationId = yield* currentOrganizationId;
          const nowDate = DateTime.toDateUtc(input.now);

          const updated = yield* db
            .execute<{ readonly id: string }>(sql`
            update billing_accounts
            set
              high_volume_verification_requested_at = coalesce(
                high_volume_verification_requested_at,
                ${nowDate}
              ),
              updated_at = ${nowDate}
            where id = ${input.billingAccountId}
              and owner_user_id = ${input.ownerUserId}
              and exists (
                select 1
                from organizations
                where id = ${organizationId}
                  and billing_account_id = billing_accounts.id
              )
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

              const updatedAtChanged =
                input.expectedUpdatedAt !== undefined &&
                existing.updatedAt.getTime() !==
                  DateTime.toEpochMillis(input.expectedUpdatedAt);

              const planStateMatches =
                input.expectedPlanState !== undefined &&
                matchesExpectedPlanState(existing, input.expectedPlanState);

              if (
                updatedAtChanged &&
                !planStateMatches &&
                !hasConvergedPlanUpdate(existing, input)
              ) {
                return yield* new BillingPlanChangeNotAllowed({
                  detail: BILLING_CONCURRENT_UPDATE_DETAIL,
                });
              }

              if (
                existing.providerSubscriptionId === null ||
                (existing.status !== "active" && existing.status !== "past_due")
              ) {
                return yield* new BillingPlanChangeNotAllowed({
                  detail:
                    "Start a paid subscription through checkout before modifying plan add-ons.",
                });
              }

              if (
                input.extraOrganizations > 0 &&
                !planSupportsExtraOrganizations(input.plan)
              ) {
                return yield* new BillingPlanChangeNotAllowed({
                  detail:
                    "Extra organizations are only available on Pro, Scale, and Agency plans.",
                });
              }

              if (
                input.extraBurstBlocks > 0 &&
                !planSupportsExtraBurstBlocks(input.plan)
              ) {
                return yield* new BillingPlanChangeNotAllowed({
                  detail:
                    "Extra +1M/mo burst packs are only available on Pro and Agency plans.",
                });
              }

              if (
                input.extraVolumeBlocks > 0 &&
                !planSupportsExtraVolumeBlocks(input.plan)
              ) {
                return yield* new BillingPlanChangeNotAllowed({
                  detail:
                    "Extra 10M/mo volume blocks are only available on the Scale and Agency plans.",
                });
              }

              const addOns = normalizedAddOnsForPlan(
                input.plan,
                input.extraOrganizations,
                input.extraBurstBlocks,
                input.extraVolumeBlocks
              );

              if (
                requiresHighVolumeVerification({
                  extraBurstBlocks: addOns.extraBurstBlocks,
                  extraVolumeBlocks: addOns.extraVolumeBlocks,
                  plan: input.plan,
                }) &&
                existing.highVolumeVerifiedAt === null
              ) {
                return yield* new HighVolumeVerificationRequired({
                  detail:
                    "Purchasing volume capacity above 10M emails/month requires one-time high-volume account verification by an instance admin.",
                });
              }

              const currentCount = yield* shared.countOrganizations(
                existing.id
              );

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
                  extraBurstBlocks: addOns.extraBurstBlocks,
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

              yield* shared.clearAlertsBelowNewThresholds(updated, input.now);

              const payload = yield* buildBillingAccountPayload(
                updated,
                currentCount
              ).pipe(Effect.orDie);

              const decodedAccount = yield* decodeBillingAccount({
                ...payload,
                isBillingAccountOwner: true,
                organizationReadOnly: false,
              }).pipe(Effect.orDie);

              return decodedAccount;
            })
          )
          .pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                usageFlusher.invalidateAccountCache(input.billingAccountId);
              })
            ),
            Effect.catchTag("SqlError", Effect.die)
          ),

      listAll: (now: DateTime.Utc, filter?: InstanceBillingAccountFilter) =>
        Effect.gen(function* listAllBillingAccounts() {
          if (coalesceUsage) {
            yield* usageFlusher.flushPendingUsage;
          }

          const matching = buildInstanceBillingAccountFilterSql(filter);

          return yield* withRepeatableReadReadOnly(db, () =>
            Effect.gen(function* readBillingAccountsPage() {
              const { items, next, previous, start, total, totalCapped } =
                yield* newestFirstPage(db, {
                  cursor: {
                    after: filter?.after,
                    before: filter?.before,
                  },
                  id: billingAccounts.id,
                  matching,
                  rows: (where, order, limit) =>
                    db
                      .select({
                        account: billingAccounts,
                        id: billingAccounts.id,
                        ownerEmail: users.email,
                      })
                      .from(billingAccounts)
                      .leftJoin(
                        users,
                        eq(users.id, billingAccounts.ownerUserId)
                      )
                      .where(where)
                      .orderBy(order)
                      .limit(limit),
                  scope: sql`true`,
                  table: billingAccounts,
                });

              if (items.length === 0) {
                return new InstanceBillingAccountPage({
                  accounts: [],
                  next: null,
                  previous: null,
                  start,
                  total,
                  totalCapped,
                });
              }

              const accountIds = items.map(({ account }) => account.id);

              const countsResult = yield* db
                .execute<{
                  readonly billing_account_id: string;
                  readonly count: number;
                }>(sql`
                  select billing_account_id, count(*)::int as count
                  from organizations
                  where billing_account_id = any(${sql.param(accountIds)}::text[])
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

              for (const { account } of items) {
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

              const pairPayload = JSON.stringify(
                periodPairs.map((pair) => ({
                  billing_account_id: pair.accountId,
                  period_start: pair.periodStart.toISOString(),
                }))
              );

              const usageResult = yield* db
                .execute<{
                  readonly billing_account_id: string;
                  readonly total: string | number | null;
                }>(sql`
                  select
                    bup.billing_account_id,
                    coalesce(sum(bup.sent_count), 0)::bigint as total
                  from billing_usage_periods as bup
                  inner join jsonb_to_recordset(${pairPayload}::jsonb) as x(
                    billing_account_id text,
                    period_start text
                  )
                    on bup.billing_account_id = x.billing_account_id
                   and bup.period_start = x.period_start::timestamptz
                  group by bup.billing_account_id
                `)
                .pipe(Effect.orDie);

              const sentByAccount = new Map<string, number>();

              for (const row of usageResult.rows) {
                sentByAccount.set(
                  row.billing_account_id,
                  toSafeCount(row.total)
                );
              }

              const accounts = yield* pipe(
                items,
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

              return new InstanceBillingAccountPage({
                accounts,
                next: next === null ? null : BillingAccountIdSchema.make(next),
                previous:
                  previous === null
                    ? null
                    : BillingAccountIdSchema.make(previous),
                start,
                total,
                totalCapped,
              });
            })
          ).pipe(Effect.catchTag("SqlError", Effect.die));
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
                yield* shared.pauseActiveSendsForBillingAccounts(
                  [billingAccountId],
                  nowDate
                );
              } else if (
                updated.status === "active" ||
                updated.status === "past_due"
              ) {
                const updatedPlan = yield* decodePlan(updated.plan).pipe(
                  Effect.orDie
                );

                const limit = organizationLimitFor(
                  updatedPlan,
                  updated.extraOrganizations,
                  updated.status
                );

                const orgRows = yield* db
                  .select({ id: organizations.id })
                  .from(organizations)
                  .where(eq(organizations.billingAccountId, updated.id))
                  .orderBy(asc(organizations.createdAt), asc(organizations.id))
                  .pipe(Effect.orDie);

                if (orgRows.length > limit) {
                  yield* shared.pauseActiveSendsForOrganizations(
                    orgRows.slice(limit).map((row) => row.id),
                    nowDate
                  );
                }
              }

              yield* shared.clearAlertsBelowNewThresholds(updated, now);

              const count = yield* shared.countOrganizations(updated.id);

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

              const sentCount = yield* shared.sumSentCountForAccountPeriod(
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

              return instanceAccount;
            })
          )
          .pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                usageFlusher.invalidateAccountCache(billingAccountId);
              })
            ),
            Effect.catchTag("SqlError", Effect.die)
          ),

      setHighVolumeVerified: (
        billingAccountId: BillingAccountId,
        verified: boolean,
        now: DateTime.Utc
      ) =>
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

              const count = yield* shared.countOrganizations(updated.id);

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

              const sentCount = yield* shared.sumSentCountForAccountPeriod(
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
          .pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                usageFlusher.invalidateAccountCache(billingAccountId);
              })
            ),
            Effect.catchTag("SqlError", Effect.die)
          ),

      expireTrialsAndGracePeriods: (now: DateTime.Utc) =>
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

              yield* shared.pauseActiveSendsForBillingAccounts(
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
                transitionedIds,
              };
            })
          )
          .pipe(
            Effect.map(
              ({ expiredGraceCount, expiredTrials, transitionedIds }) => {
                for (const transitionedId of transitionedIds) {
                  usageFlusher.invalidateAccountCache(transitionedId);
                }

                return { expiredGraceCount, expiredTrials };
              }
            ),
            Effect.orDie
          ),

      claimDueReadOnlyReminders: (now: DateTime.Utc) =>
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
                .orderBy(asc(billingAccounts.id))
                .for("no key update")
                .pipe(Effect.orDie);

              const claimed: DueReadOnlyReminder[] = [];

              for (const row of candidates) {
                if (row.readOnlySince === null || row.deleteAfter === null) {
                  continue;
                }

                const orgCount = yield* shared.countOrganizations(row.id);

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

                const ownerEmails = yield* shared.ownerEmailsForBillingAccount(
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

      purgeExpiredOrganizations: (now: DateTime.Utc, enqueuePurge) =>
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
                lte(billingAccounts.deleteAfter, nowDate),
                isNull(organizations.deletingAt)
              )
            )
            .orderBy(asc(organizations.id))
            .limit(100)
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
                  // WARNING: lock billing_accounts before organizations to match OrganizationTransfersLive.accept and avoid AB-BA deadlocks (40P01).
                  const [dueAccount] = yield* db
                    .select({ id: billingAccounts.id })
                    .from(billingAccounts)
                    .where(
                      and(
                        eq(billingAccounts.id, billingAccountId),
                        eq(billingAccounts.status, "read_only"),
                        lte(billingAccounts.deleteAfter, nowDate)
                      )
                    )
                    .for("no key update")
                    .pipe(Effect.orDie);

                  if (dueAccount === undefined) {
                    return Option.none<readonly string[]>();
                  }

                  const [stillDue] = yield* db
                    .select({ id: organizations.id })
                    .from(organizations)
                    .where(
                      and(
                        eq(organizations.id, organizationId),
                        eq(organizations.billingAccountId, billingAccountId),
                        isNull(organizations.deletingAt)
                      )
                    )
                    .for("no key update")
                    .pipe(Effect.orDie);

                  if (stillDue === undefined) {
                    return Option.none<readonly string[]>();
                  }

                  yield* tombstoneOrganizationInTx(db, organizationId);

                  if (enqueuePurge !== undefined) {
                    yield* enqueuePurge(organizationId);
                  }

                  return Option.some<readonly string[]>([]);
                })
              )
              .pipe(Effect.orDie);

            if (Option.isSome(removed)) {
              evictOrganizationSuppressionHashKey(db, organizationId);
              usageFlusher.invalidateAccountCache(billingAccountId);
              purged.push({
                billingAccountId,
                imageKeys: removed.value,
                organizationId,
              });
            }
          }

          return purged;
        }),

      flushUsage: usageFlusher.flushPendingUsage,
      invalidateAccountCache: (billingAccountId: BillingAccountId) =>
        Effect.sync(() => {
          usageFlusher.invalidateAccountCache(billingAccountId);
        }),
      organizationsHealthForCurrentBillingAccount:
        healthMethods.organizationsHealthForCurrentBillingAccount,
      setOrganizationSendQuota: healthMethods.setOrganizationSendQuota,
    } satisfies Pick<
      BillingAccounts["Service"],
      | "createHostedOrganization"
      | "forCurrentOrganization"
      | "organizationsHealthForCurrentBillingAccount"
      | "setOrganizationSendQuota"
      | "isCurrentOrganizationReadOnly"
      | "isOrganizationReadOnly"
      | "planStatusForOrganization"
      | "checkSendVolume"
      | "recordAcceptedSend"
      | "recordAcceptedSends"
      | "extendTrial"
      | "requestHighVolumeVerification"
      | "updateSubscriptionPlan"
      | "listAll"
      | "setBeta"
      | "setHighVolumeVerified"
      | "expireTrialsAndGracePeriods"
      | "claimDueReadOnlyReminders"
      | "purgeExpiredOrganizations"
      | "flushUsage"
      | "invalidateAccountCache"
    >;
  });
