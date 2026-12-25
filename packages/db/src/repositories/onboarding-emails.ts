import { OnboardingEmails } from "@repo/core";
import type {
  OnboardingRecipient,
  StalledFirstSendEmailClaim,
  StalledSetupEmailClaim,
  TrialEndingEmailClaim,
} from "@repo/core";
import { UserIdSchema } from "@repo/domain";
import type { OnboardingEmailKind } from "@repo/domain";
import {
  and,
  asc,
  count,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lte,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { DateTime, Duration, Effect, Layer, Option } from "effect";

import { Database } from "../database.ts";
import {
  billingAccounts,
  members,
  onboardingEmailPreferences,
  onboardingLifecycleEmails,
  organizations,
  providerConnections,
  sendingDomains,
  users,
} from "../schema.ts";

const WELCOME_LOOKBACK_DAYS = 7;

const STALLED_SETUP_MIN_AGE_HOURS = 24;

const STALLED_SETUP_MAX_AGE_HOURS = 48;

const STALLED_FIRST_SEND_MIN_AGE_HOURS = 72;

const STALLED_FIRST_SEND_MAX_AGE_HOURS = 96;

const DAY_MS = 86_400_000;

const TRIAL_ENDING_DAY_10_REMAINING_MS = 5 * DAY_MS;

const TRIAL_ENDING_DAY_13_REMAINING_MS = 2 * DAY_MS;

const subtractDuration = (now: DateTime.Utc, duration: Duration.Duration) =>
  DateTime.toDateUtc(DateTime.subtractDuration(now, duration));

/**
 * Postgres implementation of `OnboardingEmails`. Uses composite primary-key
 * `INSERT ... ON CONFLICT DO NOTHING` claims so overlapping sweeps, retries,
 * and restarts never send duplicate onboarding emails.
 */
export const OnboardingEmailsLive = Layer.effect(
  OnboardingEmails,
  Effect.gen(function* onboardingEmailsRepo() {
    const db = yield* Database;

    const claimSendRecord = (input: {
      readonly emailKind: OnboardingEmailKind;
      readonly nowDate: Date;
      readonly scopeId: string;
      readonly userId: string;
    }) =>
      db
        .insert(onboardingLifecycleEmails)
        .values({
          emailKind: input.emailKind,
          scopeId: input.scopeId,
          sentAt: input.nowDate,
          userId: input.userId,
        })
        .onConflictDoNothing({
          target: [
            onboardingLifecycleEmails.userId,
            onboardingLifecycleEmails.emailKind,
            onboardingLifecycleEmails.scopeId,
          ],
        })
        .returning({ userId: onboardingLifecycleEmails.userId })
        .pipe(
          Effect.map((rows) => rows.length > 0),
          Effect.orDie
        );

    const isOptedIn = (userId: string) =>
      db
        .select({ enabled: onboardingEmailPreferences.enabled })
        .from(onboardingEmailPreferences)
        .where(eq(onboardingEmailPreferences.userId, userId))
        .pipe(
          Effect.map(([row]) => row?.enabled ?? true),
          Effect.orDie
        );

    const countOrganizationsForAccount = (billingAccountId: string) =>
      db
        .select({ value: count() })
        .from(organizations)
        .where(
          and(
            eq(organizations.billingAccountId, billingAccountId),
            isNull(organizations.suspendedAt)
          )
        )
        .pipe(
          Effect.map(([row]) => Number(row?.value ?? 0)),
          Effect.orDie
        );

    const verifiedOwnersForBillingAccount = (
      billingAccountId: string,
      ownerUserId: string | null
    ) =>
      Effect.gen(function* collectVerifiedOwners() {
        if (ownerUserId !== null) {
          const [primary] = yield* db
            .select({
              email: users.email,
              emailVerified: users.emailVerified,
              id: users.id,
            })
            .from(users)
            .where(eq(users.id, ownerUserId))
            .pipe(Effect.orDie);

          return primary !== undefined && primary.emailVerified
            ? [
                {
                  email: primary.email,
                  userId: UserIdSchema.make(primary.id),
                },
              ]
            : [];
        }

        const seen = new Set<string>();
        const recipients: OnboardingRecipient[] = [];

        const orgOwners = yield* db
          .select({
            email: users.email,
            id: users.id,
          })
          .from(organizations)
          .innerJoin(members, eq(members.organizationId, organizations.id))
          .innerJoin(users, eq(users.id, members.userId))
          .where(
            and(
              eq(organizations.billingAccountId, billingAccountId),
              isNull(organizations.suspendedAt),
              eq(members.role, "owner"),
              eq(users.emailVerified, true)
            )
          )
          .orderBy(asc(members.createdAt), asc(members.id))
          .pipe(Effect.orDie);

        for (const row of orgOwners) {
          if (!seen.has(row.id)) {
            seen.add(row.id);
            recipients.push({
              email: row.email,
              userId: UserIdSchema.make(row.id),
            });
          }
        }

        return recipients;
      });

    return {
      claimDueStalledNoOrgEmails: (now) =>
        db
          .transaction(() =>
            Effect.gen(function* claimStalledNoOrg() {
              const nowDate = DateTime.toDateUtc(now);

              const maxCreatedAt = subtractDuration(
                now,
                Duration.hours(STALLED_SETUP_MIN_AGE_HOURS)
              );

              const minCreatedAt = subtractDuration(
                now,
                Duration.hours(STALLED_SETUP_MAX_AGE_HOURS)
              );

              const candidates = yield* db
                .select({
                  email: users.email,
                  enabled: onboardingEmailPreferences.enabled,
                  userId: users.id,
                })
                .from(users)
                .leftJoin(
                  onboardingEmailPreferences,
                  eq(onboardingEmailPreferences.userId, users.id)
                )
                .where(
                  and(
                    eq(users.emailVerified, true),
                    eq(users.instanceAdmin, false),
                    lte(users.createdAt, maxCreatedAt),
                    gte(users.createdAt, minCreatedAt),
                    sql`not exists (
                      select 1 from members
                      where members.user_id = ${users.id}
                    )`,
                    sql`not exists (
                      select 1 from billing_accounts
                      where billing_accounts.owner_user_id = ${users.id}
                    )`,
                    sql`not exists (
                      select 1 from invitations
                      where lower(invitations.email) = lower(${users.email})
                        and invitations.accepted_at is null
                        and invitations.revoked_at is null
                        and invitations.expires_at > ${nowDate}
                    )`
                  )
                )
                .orderBy(asc(users.createdAt), asc(users.id))
                .pipe(Effect.orDie);

              const claimed: OnboardingRecipient[] = [];

              for (const candidate of candidates) {
                if (candidate.enabled === false) {
                  continue;
                }

                const didClaim = yield* claimSendRecord({
                  emailKind: "stalled_no_org",
                  nowDate,
                  scopeId: "",
                  userId: candidate.userId,
                });

                if (!didClaim) {
                  continue;
                }

                claimed.push({
                  email: candidate.email,
                  userId: UserIdSchema.make(candidate.userId),
                });
              }

              return claimed;
            })
          )
          .pipe(Effect.orDie),

      claimDueStalledFirstSendEmails: (now) =>
        db
          .transaction(() =>
            Effect.gen(function* claimStalledFirstSend() {
              const nowDate = DateTime.toDateUtc(now);

              const maxCreatedAt = subtractDuration(
                now,
                Duration.hours(STALLED_FIRST_SEND_MIN_AGE_HOURS)
              );

              const minCreatedAt = subtractDuration(
                now,
                Duration.hours(STALLED_FIRST_SEND_MAX_AGE_HOURS)
              );

              const orgRows = yield* db
                .select({
                  id: organizations.id,
                  name: organizations.name,
                })
                .from(organizations)
                .leftJoin(
                  billingAccounts,
                  eq(billingAccounts.id, organizations.billingAccountId)
                )
                .where(
                  and(
                    isNull(organizations.suspendedAt),
                    lte(organizations.createdAt, maxCreatedAt),
                    gte(organizations.createdAt, minCreatedAt),
                    or(
                      isNull(billingAccounts.status),
                      ne(billingAccounts.status, "read_only")
                    )
                  )
                )
                .orderBy(asc(organizations.createdAt), asc(organizations.id))
                .pipe(Effect.orDie);

              const claimed: StalledFirstSendEmailClaim[] = [];

              for (const org of orgRows) {
                const [providerCountRow] = yield* db
                  .select({ value: count() })
                  .from(providerConnections)
                  .where(eq(providerConnections.organizationId, org.id))
                  .pipe(Effect.orDie);

                if (Number(providerCountRow?.value ?? 0) === 0) {
                  continue;
                }

                const [readyDomainRow] = yield* db
                  .select({ value: count() })
                  .from(sendingDomains)
                  .where(
                    and(
                      eq(sendingDomains.organizationId, org.id),
                      sql`${sendingDomains.lastCheck}->>'status' in ('ready', 'warning')`
                    )
                  )
                  .pipe(Effect.orDie);

                if (Number(readyDomainRow?.value ?? 0) === 0) {
                  continue;
                }

                const [sendActivity] = yield* db
                  .execute<{ readonly has_sent: boolean }>(sql`
                    select (
                      exists (
                        select 1 from campaigns
                        where organization_id = ${org.id}
                          and (
                            sending_started_at is not null
                            or status in ('preparing', 'sending', 'paused', 'sent', 'cancelled')
                          )
                      )
                      or exists (
                        select 1 from transactional_messages
                        where organization_id = ${org.id}
                          and status = 'sent'
                      )
                      or exists (
                        select 1 from billing_usage_periods
                        where organization_id = ${org.id}
                          and sent_count > 0
                      )
                    ) as has_sent
                  `)
                  .pipe(
                    Effect.map(({ rows }) => rows),
                    Effect.orDie
                  );

                if (sendActivity?.has_sent === true) {
                  continue;
                }

                const adminMembers = yield* db
                  .select({
                    email: users.email,
                    enabled: onboardingEmailPreferences.enabled,
                    userId: users.id,
                  })
                  .from(members)
                  .innerJoin(users, eq(users.id, members.userId))
                  .leftJoin(
                    onboardingEmailPreferences,
                    eq(onboardingEmailPreferences.userId, users.id)
                  )
                  .where(
                    and(
                      eq(members.organizationId, org.id),
                      inArray(members.role, ["owner", "admin"]),
                      eq(users.emailVerified, true)
                    )
                  )
                  .orderBy(asc(members.createdAt), asc(members.id))
                  .pipe(Effect.orDie);

                for (const recipient of adminMembers) {
                  if (recipient.enabled === false) {
                    continue;
                  }

                  const didClaim = yield* claimSendRecord({
                    emailKind: "stalled_first_send",
                    nowDate,
                    scopeId: org.id,
                    userId: recipient.userId,
                  });

                  if (!didClaim) {
                    continue;
                  }

                  claimed.push({
                    email: recipient.email,
                    organizationName: org.name,
                    userId: UserIdSchema.make(recipient.userId),
                  });
                }
              }

              return claimed;
            })
          )
          .pipe(Effect.orDie),

      claimDueStalledSetupEmails: (now) =>
        db
          .transaction(() =>
            Effect.gen(function* claimStalled() {
              const nowDate = DateTime.toDateUtc(now);

              const maxCreatedAt = subtractDuration(
                now,
                Duration.hours(STALLED_SETUP_MIN_AGE_HOURS)
              );

              const minCreatedAt = subtractDuration(
                now,
                Duration.hours(STALLED_SETUP_MAX_AGE_HOURS)
              );

              const orgRows = yield* db
                .select({
                  billingStatus: billingAccounts.status,
                  id: organizations.id,
                  name: organizations.name,
                })
                .from(organizations)
                .leftJoin(
                  billingAccounts,
                  eq(billingAccounts.id, organizations.billingAccountId)
                )
                .where(
                  and(
                    isNull(organizations.suspendedAt),
                    lte(organizations.createdAt, maxCreatedAt),
                    gte(organizations.createdAt, minCreatedAt),
                    or(
                      isNull(billingAccounts.status),
                      ne(billingAccounts.status, "read_only")
                    )
                  )
                )
                .orderBy(asc(organizations.createdAt), asc(organizations.id))
                .pipe(Effect.orDie);

              const claimed: StalledSetupEmailClaim[] = [];

              for (const org of orgRows) {
                const [providerCountRow] = yield* db
                  .select({ value: count() })
                  .from(providerConnections)
                  .where(eq(providerConnections.organizationId, org.id))
                  .pipe(Effect.orDie);

                const hasProvider = Number(providerCountRow?.value ?? 0) > 0;

                const [readyDomainRow] = yield* db
                  .select({ value: count() })
                  .from(sendingDomains)
                  .where(
                    and(
                      eq(sendingDomains.organizationId, org.id),
                      sql`${sendingDomains.lastCheck}->>'status' in ('ready', 'warning')`
                    )
                  )
                  .pipe(Effect.orDie);

                const hasReadyDomain = Number(readyDomainRow?.value ?? 0) > 0;

                if (hasProvider && hasReadyDomain) {
                  continue;
                }

                const adminMembers = yield* db
                  .select({
                    email: users.email,
                    enabled: onboardingEmailPreferences.enabled,
                    userId: users.id,
                  })
                  .from(members)
                  .innerJoin(users, eq(users.id, members.userId))
                  .leftJoin(
                    onboardingEmailPreferences,
                    eq(onboardingEmailPreferences.userId, users.id)
                  )
                  .where(
                    and(
                      eq(members.organizationId, org.id),
                      inArray(members.role, ["owner", "admin"]),
                      eq(users.emailVerified, true)
                    )
                  )
                  .orderBy(asc(members.createdAt), asc(members.id))
                  .pipe(Effect.orDie);

                for (const recipient of adminMembers) {
                  if (recipient.enabled === false) {
                    continue;
                  }

                  const didClaim = yield* claimSendRecord({
                    emailKind: "stalled_setup",
                    nowDate,
                    scopeId: org.id,
                    userId: recipient.userId,
                  });

                  if (!didClaim) {
                    continue;
                  }

                  claimed.push({
                    email: recipient.email,
                    missingDomain: !hasReadyDomain,
                    missingProvider: !hasProvider,
                    organizationName: org.name,
                    userId: UserIdSchema.make(recipient.userId),
                  });
                }
              }

              return claimed;
            })
          )
          .pipe(Effect.orDie),

      claimDueTrialEndingEmails: (now) =>
        db
          .transaction(() =>
            Effect.gen(function* claimTrialEnding() {
              const nowDate = DateTime.toDateUtc(now);
              const nowMillis = nowDate.getTime();

              const maxTrialEndsAt = new Date(
                nowMillis + TRIAL_ENDING_DAY_10_REMAINING_MS
              );

              const accounts = yield* db
                .select({
                  id: billingAccounts.id,
                  ownerUserId: billingAccounts.ownerUserId,
                  trialEndsAt: billingAccounts.trialEndsAt,
                })
                .from(billingAccounts)
                .where(
                  and(
                    eq(billingAccounts.status, "trialing"),
                    gt(billingAccounts.trialEndsAt, nowDate),
                    lte(billingAccounts.trialEndsAt, maxTrialEndsAt)
                  )
                )
                .orderBy(
                  asc(billingAccounts.trialEndsAt),
                  asc(billingAccounts.id)
                )
                .pipe(Effect.orDie);

              const claimed: TrialEndingEmailClaim[] = [];

              for (const account of accounts) {
                if (account.trialEndsAt === null) {
                  continue;
                }

                const orgCount = yield* countOrganizationsForAccount(
                  account.id
                );

                if (orgCount === 0) {
                  continue;
                }

                const remainingMs = account.trialEndsAt.getTime() - nowMillis;

                const isDay13 = remainingMs <= TRIAL_ENDING_DAY_13_REMAINING_MS;
                const daysLeft = Math.max(1, Math.ceil(remainingMs / DAY_MS));

                const emailKind: "trial_ending_day_10" | "trial_ending_day_13" =
                  isDay13 ? "trial_ending_day_13" : "trial_ending_day_10";

                const owners = yield* verifiedOwnersForBillingAccount(
                  account.id,
                  account.ownerUserId
                );

                for (const owner of owners) {
                  const optedIn = yield* isOptedIn(owner.userId);

                  if (!optedIn) {
                    continue;
                  }

                  const didClaim = yield* claimSendRecord({
                    emailKind,
                    nowDate,
                    scopeId: account.id,
                    userId: owner.userId,
                  });

                  if (!didClaim) {
                    continue;
                  }

                  claimed.push({
                    daysLeft,
                    email: owner.email,
                    emailKind,
                    userId: owner.userId,
                  });
                }
              }

              return claimed;
            })
          )
          .pipe(Effect.orDie),

      claimDueWelcomeEmails: (now) =>
        db
          .transaction(() =>
            Effect.gen(function* claimWelcome() {
              const nowDate = DateTime.toDateUtc(now);

              const since = subtractDuration(
                now,
                Duration.days(WELCOME_LOOKBACK_DAYS)
              );

              const candidates = yield* db
                .select({
                  email: users.email,
                  enabled: onboardingEmailPreferences.enabled,
                  userId: users.id,
                })
                .from(users)
                .leftJoin(
                  onboardingEmailPreferences,
                  eq(onboardingEmailPreferences.userId, users.id)
                )
                .where(
                  and(
                    eq(users.emailVerified, true),
                    eq(users.instanceAdmin, false),
                    gte(users.createdAt, since)
                  )
                )
                .orderBy(asc(users.createdAt), asc(users.id))
                .pipe(Effect.orDie);

              const claimed: OnboardingRecipient[] = [];

              for (const candidate of candidates) {
                if (candidate.enabled === false) {
                  continue;
                }

                const didClaim = yield* claimSendRecord({
                  emailKind: "welcome",
                  nowDate,
                  scopeId: "",
                  userId: candidate.userId,
                });

                if (!didClaim) {
                  continue;
                }

                claimed.push({
                  email: candidate.email,
                  userId: UserIdSchema.make(candidate.userId),
                });
              }

              return claimed;
            })
          )
          .pipe(Effect.orDie),

      claimWelcomeCandidate: (userId, now) =>
        db
          .transaction(() =>
            Effect.gen(function* claimOneWelcome() {
              const [row] = yield* db
                .select({
                  email: users.email,
                  emailVerified: users.emailVerified,
                  enabled: onboardingEmailPreferences.enabled,
                })
                .from(users)
                .leftJoin(
                  onboardingEmailPreferences,
                  eq(onboardingEmailPreferences.userId, users.id)
                )
                .where(eq(users.id, userId))
                .pipe(Effect.orDie);

              if (
                row === undefined ||
                !row.emailVerified ||
                row.enabled === false
              ) {
                return Option.none<OnboardingRecipient>();
              }

              const didClaim = yield* claimSendRecord({
                emailKind: "welcome",
                nowDate: DateTime.toDateUtc(now),
                scopeId: "",
                userId,
              });

              if (!didClaim) {
                return Option.none<OnboardingRecipient>();
              }

              return Option.some<OnboardingRecipient>({
                email: row.email,
                userId,
              });
            })
          )
          .pipe(Effect.orDie),

      getPreference: (userId) =>
        db
          .select({ enabled: onboardingEmailPreferences.enabled })
          .from(users)
          .leftJoin(
            onboardingEmailPreferences,
            eq(onboardingEmailPreferences.userId, users.id)
          )
          .where(eq(users.id, userId))
          .pipe(
            Effect.map(([row]) =>
              row === undefined
                ? Option.none<boolean>()
                : Option.some(row.enabled ?? true)
            ),
            Effect.orDie
          ),

      setPreference: (userId, enabled, now) => {
        const nowDate = DateTime.toDateUtc(now);
        const unsubscribedAt = enabled ? null : nowDate;

        return db
          .transaction(() =>
            Effect.gen(function* writePreference() {
              const [existingUser] = yield* db
                .select({ id: users.id })
                .from(users)
                .where(eq(users.id, userId))
                .for("key share")
                .pipe(Effect.orDie);

              if (existingUser === undefined) {
                return false;
              }

              yield* db
                .insert(onboardingEmailPreferences)
                .values({
                  enabled,
                  unsubscribedAt,
                  updatedAt: nowDate,
                  userId,
                })
                .onConflictDoUpdate({
                  set: {
                    enabled,
                    unsubscribedAt,
                    updatedAt: nowDate,
                  },
                  target: onboardingEmailPreferences.userId,
                })
                .pipe(Effect.orDie);

              return true;
            })
          )
          .pipe(Effect.orDie);
      },
    };
  })
);
