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

const CLAIM_BATCH_CHUNK_SIZE = 1000;

const CLAIM_SWEEP_LIMIT = 1000;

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

    const claimSendRecordsBatch = (
      claims: readonly {
        readonly emailKind: OnboardingEmailKind;
        readonly scopeId: string;
        readonly userId: string;
      }[],
      nowDate: Date
    ) =>
      Effect.gen(function* insertClaimBatch() {
        if (claims.length === 0) {
          return new Set<string>();
        }

        const claimed = new Set<string>();

        for (
          let offset = 0;
          offset < claims.length;
          offset += CLAIM_BATCH_CHUNK_SIZE
        ) {
          const chunk = claims.slice(offset, offset + CLAIM_BATCH_CHUNK_SIZE);

          const inserted = yield* db
            .insert(onboardingLifecycleEmails)
            .values(
              chunk.map((claim) => ({
                emailKind: claim.emailKind,
                scopeId: claim.scopeId,
                sentAt: nowDate,
                userId: claim.userId,
              }))
            )
            .onConflictDoNothing({
              target: [
                onboardingLifecycleEmails.userId,
                onboardingLifecycleEmails.emailKind,
                onboardingLifecycleEmails.scopeId,
              ],
            })
            .returning({
              emailKind: onboardingLifecycleEmails.emailKind,
              scopeId: onboardingLifecycleEmails.scopeId,
              userId: onboardingLifecycleEmails.userId,
            })
            .pipe(Effect.orDie);

          for (const row of inserted) {
            claimed.add(`${row.userId}\0${row.emailKind}\0${row.scopeId}`);
          }
        }

        return claimed;
      });

    const loadEligibleOrgAdmins = (orgIds: readonly string[]) =>
      orgIds.length === 0
        ? Effect.succeed(
            new Map<
              string,
              readonly { readonly email: string; readonly userId: string }[]
            >()
          )
        : db
            .select({
              email: users.email,
              enabled: onboardingEmailPreferences.enabled,
              organizationId: members.organizationId,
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
                sql`${members.organizationId} = any(${sql.param([...orgIds])}::text[])`,
                inArray(members.role, ["owner", "admin"]),
                eq(users.emailVerified, true)
              )
            )
            .orderBy(
              asc(members.organizationId),
              asc(members.createdAt),
              asc(members.id)
            )
            .pipe(
              Effect.orDie,
              Effect.map((rows) => {
                const byOrg = new Map<
                  string,
                  { readonly email: string; readonly userId: string }[]
                >();

                for (const row of rows) {
                  if (row.enabled === false) {
                    continue;
                  }

                  const list = byOrg.get(row.organizationId);

                  if (list === undefined) {
                    byOrg.set(row.organizationId, [
                      { email: row.email, userId: row.userId },
                    ]);
                  } else {
                    list.push({ email: row.email, userId: row.userId });
                  }
                }

                return byOrg;
              })
            );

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
                    sql`coalesce(${onboardingEmailPreferences.enabled}, true) = true`,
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
                    )`,
                    sql`not exists (
                      select 1 from onboarding_lifecycle_emails ole
                      where ole.user_id = ${users.id}
                        and ole.email_kind = 'stalled_no_org'
                        and ole.scope_id = ''
                    )`
                  )
                )
                .orderBy(asc(users.createdAt), asc(users.id))
                .limit(CLAIM_SWEEP_LIMIT)
                .pipe(Effect.orDie);

              const eligible = candidates.filter(
                (candidate) => candidate.enabled !== false
              );

              const claimedKeys = yield* claimSendRecordsBatch(
                eligible.map((candidate) => ({
                  emailKind: "stalled_no_org" as const,
                  scopeId: "",
                  userId: candidate.userId,
                })),
                nowDate
              );

              return eligible
                .filter((candidate) =>
                  claimedKeys.has(`${candidate.userId}\0stalled_no_org\0`)
                )
                .map((candidate) => ({
                  email: candidate.email,
                  userId: UserIdSchema.make(candidate.userId),
                }));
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
                    ),
                    sql`exists (
                      select 1 from provider_connections pc
                      where pc.organization_id = ${organizations.id}
                    )`,
                    sql`exists (
                      select 1 from sending_domains sd
                      where sd.organization_id = ${organizations.id}
                        and sd.last_check->>'status' in ('ready', 'warning')
                    )`,
                    sql`not exists (
                      select 1 from campaigns c
                      where c.organization_id = ${organizations.id}
                        and (
                          c.sending_started_at is not null
                          or c.status in ('preparing', 'sending', 'paused', 'sent', 'cancelled')
                        )
                    )`,
                    sql`not exists (
                      select 1 from transactional_messages tm
                      where tm.organization_id = ${organizations.id}
                        and tm.status = 'sent'
                    )`,
                    sql`not exists (
                      select 1 from billing_usage_periods bup
                      where bup.organization_id = ${organizations.id}
                        and bup.sent_count > 0
                    )`,
                    sql`exists (
                      select 1 from members m
                      inner join users u on u.id = m.user_id
                      left join onboarding_email_preferences p on p.user_id = u.id
                      where m.organization_id = ${organizations.id}
                        and m.role in ('owner', 'admin')
                        and u.email_verified = true
                        and coalesce(p.enabled, true) = true
                        and not exists (
                          select 1 from onboarding_lifecycle_emails ole
                          where ole.user_id = u.id
                            and ole.email_kind = 'stalled_first_send'
                            and ole.scope_id = ${organizations.id}
                        )
                    )`
                  )
                )
                .orderBy(asc(organizations.createdAt), asc(organizations.id))
                .limit(CLAIM_SWEEP_LIMIT)
                .pipe(Effect.orDie);

              const adminsByOrg = yield* loadEligibleOrgAdmins(
                orgRows.map((org) => org.id)
              );

              const pendingClaims: {
                readonly email: string;
                readonly emailKind: OnboardingEmailKind;
                readonly organizationName: string;
                readonly scopeId: string;
                readonly userId: string;
              }[] = [];

              for (const org of orgRows) {
                for (const recipient of adminsByOrg.get(org.id) ?? []) {
                  pendingClaims.push({
                    email: recipient.email,
                    emailKind: "stalled_first_send",
                    organizationName: org.name,
                    scopeId: org.id,
                    userId: recipient.userId,
                  });
                }
              }

              const claimedKeys = yield* claimSendRecordsBatch(
                pendingClaims,
                nowDate
              );

              return pendingClaims.flatMap((claim) =>
                claimedKeys.has(
                  `${claim.userId}\0stalled_first_send\0${claim.scopeId}`
                )
                  ? [
                      {
                        email: claim.email,
                        organizationName: claim.organizationName,
                        userId: UserIdSchema.make(claim.userId),
                      } satisfies StalledFirstSendEmailClaim,
                    ]
                  : []
              );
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

              const { rows: orgRows } = yield* db
                .execute<{
                  readonly has_provider: boolean;
                  readonly has_ready_domain: boolean;
                  readonly id: string;
                  readonly name: string;
                }>(sql`
                  select
                    o.id,
                    o.name,
                    exists (
                      select 1 from provider_connections pc
                      where pc.organization_id = o.id
                    ) as has_provider,
                    exists (
                      select 1 from sending_domains sd
                      where sd.organization_id = o.id
                        and sd.last_check->>'status' in ('ready', 'warning')
                    ) as has_ready_domain
                  from organizations o
                  left join billing_accounts ba on ba.id = o.billing_account_id
                  where o.suspended_at is null
                    and o.created_at <= ${maxCreatedAt}
                    and o.created_at >= ${minCreatedAt}
                    and (ba.status is null or ba.status <> 'read_only')
                    and not (
                      exists (
                        select 1 from provider_connections pc
                        where pc.organization_id = o.id
                      )
                      and exists (
                        select 1 from sending_domains sd
                        where sd.organization_id = o.id
                          and sd.last_check->>'status' in ('ready', 'warning')
                      )
                    )
                    and exists (
                      select 1 from members m
                      inner join users u on u.id = m.user_id
                      left join onboarding_email_preferences p on p.user_id = u.id
                      where m.organization_id = o.id
                        and m.role in ('owner', 'admin')
                        and u.email_verified = true
                        and coalesce(p.enabled, true) = true
                        and not exists (
                          select 1 from onboarding_lifecycle_emails ole
                          where ole.user_id = u.id
                            and ole.email_kind = 'stalled_setup'
                            and ole.scope_id = o.id
                        )
                    )
                  order by o.created_at asc, o.id asc
                  limit ${CLAIM_SWEEP_LIMIT}
                `)
                .pipe(Effect.orDie);

              const adminsByOrg = yield* loadEligibleOrgAdmins(
                orgRows.map((org) => org.id)
              );

              const pendingClaims: {
                readonly email: string;
                readonly emailKind: OnboardingEmailKind;
                readonly missingDomain: boolean;
                readonly missingProvider: boolean;
                readonly organizationName: string;
                readonly scopeId: string;
                readonly userId: string;
              }[] = [];

              for (const org of orgRows) {
                for (const recipient of adminsByOrg.get(org.id) ?? []) {
                  pendingClaims.push({
                    email: recipient.email,
                    emailKind: "stalled_setup",
                    missingDomain: !org.has_ready_domain,
                    missingProvider: !org.has_provider,
                    organizationName: org.name,
                    scopeId: org.id,
                    userId: recipient.userId,
                  });
                }
              }

              const claimedKeys = yield* claimSendRecordsBatch(
                pendingClaims,
                nowDate
              );

              return pendingClaims.flatMap((claim) =>
                claimedKeys.has(
                  `${claim.userId}\0stalled_setup\0${claim.scopeId}`
                )
                  ? [
                      {
                        email: claim.email,
                        missingDomain: claim.missingDomain,
                        missingProvider: claim.missingProvider,
                        organizationName: claim.organizationName,
                        userId: UserIdSchema.make(claim.userId),
                      } satisfies StalledSetupEmailClaim,
                    ]
                  : []
              );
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

              const day13Cutoff = new Date(
                nowMillis + TRIAL_ENDING_DAY_13_REMAINING_MS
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
                    lte(billingAccounts.trialEndsAt, maxTrialEndsAt),
                    sql`exists (
                      select 1 from organizations o
                      where o.billing_account_id = ${billingAccounts.id}
                        and o.suspended_at is null
                    )`,
                    sql`not exists (
                      select 1 from onboarding_lifecycle_emails ole
                      where ole.scope_id = ${billingAccounts.id}
                        and ole.email_kind = case
                          when ${billingAccounts.trialEndsAt} <= ${day13Cutoff}
                            then 'trial_ending_day_13'
                          else 'trial_ending_day_10'
                        end
                    )`,
                    sql`(
                      ${billingAccounts.ownerUserId} is null
                      or exists (
                        select 1 from users u
                        left join onboarding_email_preferences p
                          on p.user_id = u.id
                        where u.id = ${billingAccounts.ownerUserId}
                          and u.email_verified = true
                          and coalesce(p.enabled, true) = true
                      )
                    )`
                  )
                )
                .orderBy(
                  asc(billingAccounts.trialEndsAt),
                  asc(billingAccounts.id)
                )
                .limit(CLAIM_SWEEP_LIMIT)
                .pipe(Effect.orDie);

              if (accounts.length === 0) {
                return [];
              }

              // WARNING: only fall back to organization owners when billing_accounts.owner_user_id is null so client organization owners under an Agency billing account never receive trial-ending notices.
              const fallbackAccountIds = accounts
                .filter((account) => account.ownerUserId === null)
                .map((account) => account.id);

              const primaryOwnerIds = [
                ...new Set(
                  accounts
                    .map((account) => account.ownerUserId)
                    .filter((ownerId): ownerId is string => ownerId !== null)
                ),
              ];

              const primaryOwners =
                primaryOwnerIds.length === 0
                  ? []
                  : yield* db
                      .select({
                        email: users.email,
                        enabled: onboardingEmailPreferences.enabled,
                        id: users.id,
                      })
                      .from(users)
                      .leftJoin(
                        onboardingEmailPreferences,
                        eq(onboardingEmailPreferences.userId, users.id)
                      )
                      .where(
                        and(
                          sql`${users.id} = any(${sql.param(primaryOwnerIds)}::text[])`,
                          eq(users.emailVerified, true)
                        )
                      )
                      .pipe(Effect.orDie);

              const primaryOwnerById = new Map(
                primaryOwners.map((owner) => [owner.id, owner])
              );

              const orgOwners =
                fallbackAccountIds.length === 0
                  ? []
                  : yield* db
                      .select({
                        billingAccountId: organizations.billingAccountId,
                        email: users.email,
                        enabled: onboardingEmailPreferences.enabled,
                        id: users.id,
                      })
                      .from(organizations)
                      .innerJoin(
                        members,
                        eq(members.organizationId, organizations.id)
                      )
                      .innerJoin(users, eq(users.id, members.userId))
                      .leftJoin(
                        onboardingEmailPreferences,
                        eq(onboardingEmailPreferences.userId, users.id)
                      )
                      .where(
                        and(
                          sql`${organizations.billingAccountId} = any(${sql.param(fallbackAccountIds)}::text[])`,
                          isNull(organizations.suspendedAt),
                          eq(members.role, "owner"),
                          eq(users.emailVerified, true)
                        )
                      )
                      .orderBy(asc(members.createdAt), asc(members.id))
                      .pipe(Effect.orDie);

              const orgOwnersByAccount = new Map<
                string,
                {
                  readonly email: string;
                  readonly enabled: boolean | null;
                  readonly id: string;
                }[]
              >();

              for (const row of orgOwners) {
                if (row.billingAccountId === null) {
                  continue;
                }

                const list = orgOwnersByAccount.get(row.billingAccountId);

                if (list === undefined) {
                  orgOwnersByAccount.set(row.billingAccountId, [row]);
                } else {
                  list.push(row);
                }
              }

              const pendingClaims: {
                readonly daysLeft: number;
                readonly email: string;
                readonly emailKind:
                  | "trial_ending_day_10"
                  | "trial_ending_day_13";
                readonly scopeId: string;
                readonly userId: string;
              }[] = [];

              for (const account of accounts) {
                if (account.trialEndsAt === null) {
                  continue;
                }

                const remainingMs = account.trialEndsAt.getTime() - nowMillis;

                const isDay13 = remainingMs <= TRIAL_ENDING_DAY_13_REMAINING_MS;
                const daysLeft = Math.max(1, Math.ceil(remainingMs / DAY_MS));

                const emailKind: "trial_ending_day_10" | "trial_ending_day_13" =
                  isDay13 ? "trial_ending_day_13" : "trial_ending_day_10";

                const seen = new Set<string>();

                const ownersForAccount: {
                  readonly email: string;
                  readonly enabled: boolean | null;
                  readonly id: string;
                }[] = [];

                if (account.ownerUserId === null) {
                  for (const owner of orgOwnersByAccount.get(account.id) ??
                    []) {
                    if (!seen.has(owner.id)) {
                      seen.add(owner.id);
                      ownersForAccount.push(owner);
                    }
                  }
                } else {
                  const primary = primaryOwnerById.get(account.ownerUserId);

                  if (primary !== undefined) {
                    ownersForAccount.push(primary);
                  }
                }

                for (const owner of ownersForAccount) {
                  if (owner.enabled === false) {
                    continue;
                  }

                  pendingClaims.push({
                    daysLeft,
                    email: owner.email,
                    emailKind,
                    scopeId: account.id,
                    userId: owner.id,
                  });
                }
              }

              const claimedKeys = yield* claimSendRecordsBatch(
                pendingClaims,
                nowDate
              );

              return pendingClaims.flatMap((claim) =>
                claimedKeys.has(
                  `${claim.userId}\0${claim.emailKind}\0${claim.scopeId}`
                )
                  ? [
                      {
                        daysLeft: claim.daysLeft,
                        email: claim.email,
                        emailKind: claim.emailKind,
                        userId: UserIdSchema.make(claim.userId),
                      } satisfies TrialEndingEmailClaim,
                    ]
                  : []
              );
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
                    gte(users.createdAt, since),
                    sql`coalesce(${onboardingEmailPreferences.enabled}, true) = true`,
                    sql`not exists (
                      select 1 from onboarding_lifecycle_emails ole
                      where ole.user_id = ${users.id}
                        and ole.email_kind = 'welcome'
                        and ole.scope_id = ''
                    )`
                  )
                )
                .orderBy(asc(users.createdAt), asc(users.id))
                .limit(CLAIM_SWEEP_LIMIT)
                .pipe(Effect.orDie);

              const eligible = candidates.filter(
                (candidate) => candidate.enabled !== false
              );

              const claimedKeys = yield* claimSendRecordsBatch(
                eligible.map((candidate) => ({
                  emailKind: "welcome" as const,
                  scopeId: "",
                  userId: candidate.userId,
                })),
                nowDate
              );

              return eligible
                .filter((candidate) =>
                  claimedKeys.has(`${candidate.userId}\0welcome\0`)
                )
                .map((candidate) => ({
                  email: candidate.email,
                  userId: UserIdSchema.make(candidate.userId),
                }));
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
                .where(
                  and(eq(users.id, userId), eq(users.instanceAdmin, false))
                )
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
