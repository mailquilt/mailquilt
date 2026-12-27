import type {
  AppliedBillingWebhookResult,
  BillingAccounts,
  BillingWebhookEvent,
} from "@repo/core";
import {
  BillingAccountIdSchema,
  organizationLimitFor,
  PAST_DUE_GRACE_DAYS,
  READ_ONLY_RETENTION_DAYS,
  UserIdSchema,
} from "@repo/domain";
import { and, asc, eq } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Effect } from "effect";

import {
  billingAccounts,
  billingWebhookEvents,
  organizations,
} from "../../schema.ts";
import {
  addDaysDate,
  decodeBillingInterval,
  decodePlan,
  normalizedAddOnsForPlan,
} from "./shared.ts";
import type { BillingSharedQueries, RawBillingAccountRow } from "./shared.ts";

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

const isMismatchedSubscription = (
  target: RawBillingAccountRow,
  event: { readonly providerSubscriptionId: string | null }
) =>
  target.providerSubscriptionId !== null &&
  event.providerSubscriptionId !== target.providerSubscriptionId;

const shouldIgnoreActivationWebhook = (
  target: RawBillingAccountRow,
  event: ActivationWebhookEvent
) => {
  if (
    event._tag === "subscription_updated" &&
    target.providerSubscriptionId === null
  ) {
    return true;
  }

  const hasLiveSubscription =
    target.providerSubscriptionId !== null &&
    (target.status === "active" || target.status === "past_due");

  return (
    isMismatchedSubscription(target, event) &&
    (event._tag === "subscription_updated" || hasLiveSubscription)
  );
};

const isStaleWebhookEvent = (
  target: RawBillingAccountRow,
  event: { readonly occurredAt: DateTime.Utc }
) =>
  target.lastWebhookOccurredAt !== null &&
  DateTime.toEpochMillis(event.occurredAt) <
    target.lastWebhookOccurredAt.getTime();

const isEqualTimestampReactivationOfCanceledSubscription = (
  target: RawBillingAccountRow,
  event: ActivationWebhookEvent
) =>
  target.status === "read_only" &&
  target.providerSubscriptionId !== null &&
  target.providerSubscriptionId === event.providerSubscriptionId &&
  target.lastWebhookOccurredAt !== null &&
  DateTime.toEpochMillis(event.occurredAt) <=
    target.lastWebhookOccurredAt.getTime();

const nextWebhookOccurredAt = (
  target: RawBillingAccountRow,
  event: { readonly occurredAt: DateTime.Utc }
) => {
  const eventDate = DateTime.toDateUtc(event.occurredAt);

  if (target.lastWebhookOccurredAt === null) {
    return eventDate;
  }

  return eventDate.getTime() >= target.lastWebhookOccurredAt.getTime()
    ? eventDate
    : target.lastWebhookOccurredAt;
};

interface WebhookHandlerOutcome {
  readonly invalidateAccountId: string | null;
  readonly result: AppliedBillingWebhookResult;
}

const ignoredOutcome = () =>
  ({
    invalidateAccountId: null,
    result: {
      notification: null,
      status: "ignored",
    },
  }) satisfies WebhookHandlerOutcome;

export const makeBillingWebhookMethods = (deps: {
  readonly db: EffectPgDatabase;
  readonly invalidateAccountCache: (billingAccountId: string) => void;
  readonly shared: BillingSharedQueries;
}) => {
  const { db, invalidateAccountCache, shared } = deps;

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
      if (
        shouldIgnoreActivationWebhook(target, event) ||
        isStaleWebhookEvent(target, event) ||
        isEqualTimestampReactivationOfCanceledSubscription(target, event)
      ) {
        return ignoredOutcome();
      }

      const isFreshCheckoutActivation =
        target.providerSubscriptionId === null ||
        target.providerSubscriptionId !== event.providerSubscriptionId;

      if (event._tag === "checkout_completed" && !isFreshCheckoutActivation) {
        return ignoredOutcome();
      }

      const existingPlan = yield* decodePlan(target.plan).pipe(Effect.orDie);

      const nextPlan = event.plan ?? existingPlan;
      const nextInterval = event.billingInterval ?? target.billingInterval;

      const nextAddOns = isFreshCheckoutActivation
        ? { extraBurstBlocks: 0, extraOrganizations: 0, extraVolumeBlocks: 0 }
        : normalizedAddOnsForPlan(
            nextPlan,
            target.extraOrganizations,
            target.extraBurstBlocks,
            target.extraVolumeBlocks
          );

      const nextStatus =
        event._tag === "subscription_updated" ? target.status : "active";

      const lastWebhookOccurredAt = nextWebhookOccurredAt(target, event);

      const [updated] = yield* db
        .update(billingAccounts)
        .set(
          nextStatus === "active"
            ? {
                betaMonthlyLimit: null,
                billingInterval: nextInterval,
                deleteAfter: null,
                extraBurstBlocks: nextAddOns.extraBurstBlocks,
                extraOrganizations: nextAddOns.extraOrganizations,
                extraVolumeBlocks: nextAddOns.extraVolumeBlocks,
                graceEndsAt: null,
                lastWebhookOccurredAt,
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
                extraBurstBlocks: nextAddOns.extraBurstBlocks,
                extraOrganizations: nextAddOns.extraOrganizations,
                extraVolumeBlocks: nextAddOns.extraVolumeBlocks,
                lastWebhookOccurredAt,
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
        yield* shared.clearAlertsBelowNewThresholds(updated, now);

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
            yield* shared.pauseActiveSendsForOrganizations(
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
              billingInterval: yield* decodeBillingInterval(nextInterval).pipe(
                Effect.orDie
              ),
              ownerUserId:
                target.ownerUserId === null
                  ? null
                  : UserIdSchema.make(target.ownerUserId),
              plan: nextPlan,
            }
          : null;

      return {
        invalidateAccountId: target.id,
        result: {
          notification: null,
          status: "processed",
          trialConverted,
        },
      } satisfies WebhookHandlerOutcome;
    });

  const applyPastDueWebhook = (
    target: RawBillingAccountRow,
    event: PastDueWebhookEvent,
    now: DateTime.Utc,
    nowDate: Date
  ) =>
    Effect.gen(function* applyPastDue() {
      if (
        isMismatchedSubscription(target, event) ||
        isStaleWebhookEvent(target, event)
      ) {
        return ignoredOutcome();
      }

      const lastWebhookOccurredAt = nextWebhookOccurredAt(target, event);

      if (target.status === "beta") {
        let invalidateAccountId: string | null = null;

        if (target.providerSubscriptionId !== null) {
          const clampedTrialEndsAt =
            target.trialEndsAt !== null &&
            target.trialEndsAt.getTime() > nowDate.getTime()
              ? nowDate
              : target.trialEndsAt;

          yield* db
            .update(billingAccounts)
            .set({
              lastWebhookOccurredAt,
              providerCustomerId:
                event.providerCustomerId ?? target.providerCustomerId,
              providerSubscriptionId: null,
              trialEndsAt: clampedTrialEndsAt,
              updatedAt: nowDate,
            })
            .where(eq(billingAccounts.id, target.id))
            .pipe(Effect.orDie);

          invalidateAccountId = target.id;
        }

        return {
          invalidateAccountId,
          result: {
            notification: null,
            status: "ignored",
          },
        } satisfies WebhookHandlerOutcome;
      }

      if (target.status === "read_only") {
        return ignoredOutcome();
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
          lastWebhookOccurredAt,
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
          invalidateAccountId: target.id,
          result: {
            notification: null,
            status: "processed",
          },
        } satisfies WebhookHandlerOutcome;
      }

      const ownerEmails = yield* shared.ownerEmailsForBillingAccount(
        target.ownerUserId
      );

      return {
        invalidateAccountId: target.id,
        result: {
          notification: {
            _tag: "payment_failed",
            graceEndsAt: DateTime.fromDateUnsafe(graceEndsAtDate),
            ownerEmails,
          },
          status: "processed",
        },
      } satisfies WebhookHandlerOutcome;
    });

  const applyCanceledWebhook = (
    target: RawBillingAccountRow,
    event: CanceledWebhookEvent,
    now: DateTime.Utc,
    nowDate: Date
  ) =>
    Effect.gen(function* applyCanceled() {
      if (
        isMismatchedSubscription(target, event) ||
        isStaleWebhookEvent(target, event)
      ) {
        return ignoredOutcome();
      }

      const lastWebhookOccurredAt = nextWebhookOccurredAt(target, event);

      if (target.status === "beta") {
        let invalidateAccountId: string | null = null;

        if (target.providerSubscriptionId !== null) {
          const clampedTrialEndsAt =
            target.trialEndsAt !== null &&
            target.trialEndsAt.getTime() > nowDate.getTime()
              ? nowDate
              : target.trialEndsAt;

          yield* db
            .update(billingAccounts)
            .set({
              lastWebhookOccurredAt,
              providerCustomerId:
                event.providerCustomerId ?? target.providerCustomerId,
              providerSubscriptionId: null,
              trialEndsAt: clampedTrialEndsAt,
              updatedAt: nowDate,
            })
            .where(eq(billingAccounts.id, target.id))
            .pipe(Effect.orDie);

          invalidateAccountId = target.id;
        }

        return {
          invalidateAccountId,
          result: {
            notification: null,
            status: "ignored",
          },
        } satisfies WebhookHandlerOutcome;
      }

      const alreadyReadOnly =
        target.status === "read_only" &&
        target.readOnlySince !== null &&
        target.deleteAfter !== null;

      if (alreadyReadOnly) {
        return {
          invalidateAccountId: target.id,
          result: {
            notification: null,
            status: "processed",
          },
        } satisfies WebhookHandlerOutcome;
      }

      const deleteAfterDate = addDaysDate(now, READ_ONLY_RETENTION_DAYS);

      yield* db
        .update(billingAccounts)
        .set({
          betaMonthlyLimit: null,
          deleteAfter: deleteAfterDate,
          graceEndsAt: null,
          lastWebhookOccurredAt,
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

      yield* shared.pauseActiveSendsForBillingAccounts([target.id], nowDate);

      const orgCount = yield* shared.countOrganizations(target.id);

      if (orgCount === 0) {
        return {
          invalidateAccountId: target.id,
          result: {
            notification: null,
            status: "processed",
          },
        } satisfies WebhookHandlerOutcome;
      }

      const ownerEmails = yield* shared.ownerEmailsForBillingAccount(
        target.ownerUserId
      );

      return {
        invalidateAccountId: target.id,
        result: {
          notification: {
            _tag: "read_only_day_1",
            deleteAfter: DateTime.fromDateUnsafe(deleteAfterDate),
            ownerEmails,
          },
          status: "processed",
        },
      } satisfies WebhookHandlerOutcome;
    });

  return {
    applyWebhookEvent: (event: BillingWebhookEvent, now: DateTime.Utc) =>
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
                invalidateAccountId: null,
                result: {
                  notification: null,
                  status: "duplicate",
                },
              } satisfies WebhookHandlerOutcome;
            }

            if (event._tag === "ignored") {
              return ignoredOutcome();
            }

            const target = yield* resolveWebhookTargetAccount(event);

            if (target === undefined) {
              return ignoredOutcome();
            }

            if (
              event._tag === "checkout_completed" ||
              event._tag === "subscription_active" ||
              event._tag === "subscription_updated"
            ) {
              return yield* applyActivationWebhook(target, event, now, nowDate);
            }

            if (event._tag === "subscription_past_due") {
              return yield* applyPastDueWebhook(target, event, now, nowDate);
            }

            return yield* applyCanceledWebhook(target, event, now, nowDate);
          })
        )
        .pipe(
          Effect.map(({ invalidateAccountId, result }) => {
            if (invalidateAccountId !== null) {
              invalidateAccountCache(invalidateAccountId);
            }

            return result;
          }),
          Effect.orDie
        ),
  } satisfies Pick<BillingAccounts["Service"], "applyWebhookEvent">;
};
