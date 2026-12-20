import { BillingAccounts, currentOrganizationId } from "@repo/core";
import type {
  AppliedBillingWebhookResult,
  BillingWebhookEvent,
  DueReadOnlyReminder,
  PurgedBillingOrganization,
} from "@repo/core";
import {
  BillingAccount,
  BillingAccountIdSchema,
  BillingAccountNotFound,
  BillingAccountReadOnly,
  BillingPlanChangeNotAllowed,
  BillingStatusSchema,
  InstanceBillingAccount,
  monthlySendLimitFor,
  newBillingAccountId,
  newMemberId,
  newOrganizationId,
  Organization,
  OrganizationIdSchema,
  organizationLimitFor,
  OrganizationLimitReached,
  PAST_DUE_GRACE_DAYS,
  perOrganizationMonthlySendLimitFor,
  PlanSchema,
  READ_ONLY_RETENTION_DAYS,
  TRIAL_DURATION_DAYS,
} from "@repo/domain";
import type { Plan, ReadOnlyReminderDay } from "@repo/domain";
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
  billingWebhookEvents,
  campaigns,
  members,
  organizations,
  users,
} from "./schema.ts";

const DAY_MILLIS = 86_400_000;

const decodeBillingAccount = Schema.decodeUnknownEffect(BillingAccount);

const decodeInstanceBillingAccount = Schema.decodeUnknownEffect(
  InstanceBillingAccount
);

const decodeOrganization = Schema.decodeUnknownEffect(Organization);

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
  readonly graceEndsAt: Date | null;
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
      graceEndsAt: toNullableUtc(row.graceEndsAt),
      hasProviderCustomer: row.providerCustomerId !== null,
      hasProviderSubscription: row.providerSubscriptionId !== null,
      highVolumeVerifiedAt: toNullableUtc(row.highVolumeVerifiedAt),
      id: row.id,
      monthlySendLimit: monthlySendLimitFor(limitsInput),
      organizationCount,
      organizationLimit: organizationLimitFor(plan, row.extraOrganizations),
      ownerUserId: row.ownerUserId,
      perOrganizationMonthlySendLimit:
        perOrganizationMonthlySendLimitFor(limitsInput),
      plan,
      provider: row.provider,
      readOnlySince: toNullableUtc(row.readOnlySince),
      status,
      trialEndsAt: toNullableUtc(row.trialEndsAt),
      updatedAt: DateTime.fromDateUnsafe(row.updatedAt),
    };
  });

const decodeInstanceRow = (
  row: RawBillingAccountRow,
  organizationCount: number,
  ownerEmail: string | null
) =>
  Effect.gen(function* toInstanceDto() {
    const base = yield* buildBillingAccountPayload(row, organizationCount);

    return yield* decodeInstanceBillingAccount({
      ...base,
      ownerEmail,
      providerCustomerId: row.providerCustomerId,
      providerSubscriptionId: row.providerSubscriptionId,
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

        if (orgRows.length === 0) {
          return;
        }

        const orgIds = orgRows.map((row) => row.id);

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
      nowDate: Date
    ) =>
      Effect.gen(function* applyActivation() {
        const existingPlan = yield* decodePlan(target.plan).pipe(Effect.orDie);
        const nextPlan = event.plan ?? existingPlan;
        const nextInterval = event.billingInterval ?? target.billingInterval;

        const nextAddOns = normalizedAddOnsForPlan(
          nextPlan,
          event.extraOrganizations ?? target.extraOrganizations,
          event.extraVolumeBlocks ?? target.extraVolumeBlocks
        );

        const nextStatus =
          event._tag === "subscription_updated" ? target.status : "active";

        yield* db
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
          .pipe(Effect.orDie);

        return {
          notification: null,
          status: "processed",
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

    return {
      ensureTrialForUser: (ownerUserId, now) =>
        db
          .transaction(() =>
            Effect.gen(function* ensureUserTrial() {
              const row = yield* ensureTrialInsideTransaction(ownerUserId, now);
              const count = yield* countOrganizations(row.id);
              const payload = yield* buildBillingAccountPayload(row, count);

              return yield* decodeBillingAccount(payload);
            })
          )
          .pipe(Effect.orDie),

      createHostedOrganization: (ownerUserId, name, now) =>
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

              const limit = organizationLimitFor(
                plan,
                account.extraOrganizations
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

      forCurrentOrganization: Effect.gen(function* readCurrentOrgBilling() {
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

        const account = yield* decodeBillingAccount(payload).pipe(Effect.orDie);

        return Option.some({
          account,
          ownerEmail: joined.ownerEmail,
          providerCustomerId: joined.account.providerCustomerId,
          providerSubscriptionId: joined.account.providerSubscriptionId,
        });
      }),

      isCurrentOrganizationReadOnly: Effect.gen(function* currentOrgReadOnly() {
        const organizationId = yield* currentOrganizationId;

        const [row] = yield* db
          .select({ status: billingAccounts.status })
          .from(organizations)
          .innerJoin(
            billingAccounts,
            eq(billingAccounts.id, organizations.billingAccountId)
          )
          .where(eq(organizations.id, organizationId))
          .pipe(Effect.orDie);

        return row !== undefined && row.status === "read_only";
      }),

      isOrganizationReadOnly: (organizationId) =>
        db
          .select({ status: billingAccounts.status })
          .from(organizations)
          .innerJoin(
            billingAccounts,
            eq(billingAccounts.id, organizations.billingAccountId)
          )
          .where(eq(organizations.id, organizationId))
          .pipe(
            Effect.map(
              ([row]) => row !== undefined && row.status === "read_only"
            ),
            Effect.orDie
          ),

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
                return yield* applyActivationWebhook(target, event, nowDate);
              }

              if (event._tag === "subscription_past_due") {
                return yield* applyPastDueWebhook(target, event, now, nowDate);
              }

              return yield* applyCanceledWebhook(target, event, now, nowDate);
            })
          )
          .pipe(Effect.orDie),

      listAll: Effect.gen(function* listAllBillingAccounts() {
        const rows = yield* db
          .select({
            account: billingAccounts,
            ownerEmail: users.email,
          })
          .from(billingAccounts)
          .leftJoin(users, eq(users.id, billingAccounts.ownerUserId))
          .orderBy(desc(billingAccounts.createdAt), desc(billingAccounts.id))
          .pipe(Effect.orDie);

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

        return yield* pipe(
          rows,
          Effect.forEach(({ account, ownerEmail }) =>
            decodeInstanceRow(
              account,
              countsByAccount.get(account.id) ?? 0,
              ownerEmail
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

              const count = yield* countOrganizations(updated.id);

              const ownerEmail =
                updated.ownerUserId === null
                  ? null
                  : ((yield* db
                      .select({ email: users.email })
                      .from(users)
                      .where(eq(users.id, updated.ownerUserId))
                      .pipe(Effect.orDie))[0]?.email ?? null);

              return yield* decodeInstanceRow(updated, count, ownerEmail).pipe(
                Effect.orDie
              );
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      setHighVolumeVerified: (billingAccountId, verified, now) =>
        db
          .transaction(() =>
            Effect.gen(function* setHighVolumeInsideTransaction() {
              const nowDate = DateTime.toDateUtc(now);

              const [updated] = yield* db
                .update(billingAccounts)
                .set({
                  highVolumeVerifiedAt: verified ? nowDate : null,
                  updatedAt: nowDate,
                })
                .where(eq(billingAccounts.id, billingAccountId))
                .returning()
                .pipe(Effect.orDie);

              if (updated === undefined) {
                return yield* new BillingAccountNotFound();
              }

              const count = yield* countOrganizations(updated.id);

              const ownerEmail =
                updated.ownerUserId === null
                  ? null
                  : ((yield* db
                      .select({ email: users.email })
                      .from(users)
                      .where(eq(users.id, updated.ownerUserId))
                      .pipe(Effect.orDie))[0]?.email ?? null);

              return yield* decodeInstanceRow(updated, count, ownerEmail).pipe(
                Effect.orDie
              );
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
                .returning({ id: billingAccounts.id })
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

              return transitionedIds.length;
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
