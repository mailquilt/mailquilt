import { currentOrganizationId, currentUserId, Invitations } from "@repo/core";
import type { InvitationId, UserId } from "@repo/domain";
import {
  AccountAlreadyExists,
  BrandKitSchema,
  Invitation,
  InvitationAlreadyExists,
  InvitationEmailMismatch,
  InvitationNotFound,
  InvitationPreview,
  MemberAlreadyExists,
  newInvitationId,
  newMemberId,
  Organization,
  PendingInvitation,
  resolveRecipientLocale,
  TrackingDomainCheck,
  UserIdSchema,
} from "@repo/domain";
import { and, desc, eq, gt, isNull, lte, ne, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { Base64Url } from "effect/encoding";

import { Database } from "../database.ts";
import { makeJsonbCodec } from "../helpers/jsonb-codec.ts";
import { requireActingRole } from "../helpers/require-acting-role.ts";
import {
  accounts,
  billingAccounts,
  invitations,
  members,
  organizations,
  sessions,
  twoFactors,
  users,
  verifications,
} from "../schema.ts";

const BETTER_AUTH_ID_BYTES = 24;

const decodeInvitation = Schema.decodeUnknownEffect(Invitation);

const decodeInvitations = Schema.decodeUnknownEffect(Schema.Array(Invitation));

const decodeInvitationPreview = Schema.decodeUnknownEffect(InvitationPreview);

const decodeBrandKit = makeJsonbCodec(BrandKitSchema).decode;

const decodePendingInvitations = Schema.decodeUnknownEffect(
  Schema.Array(PendingInvitation)
);

const decodeOrganization = Schema.decodeUnknownEffect(Organization);

const { decode: decodeTrackingDomainCheck } =
  makeJsonbCodec(TrackingDomainCheck);

interface InvitationRow {
  readonly id: string;
  readonly email: string;
  readonly role: string;
  readonly expiresAt: Date;
  readonly createdAt: Date;
}

const toInvitation = (row: InvitationRow) => ({
  createdAt: DateTime.fromDateUnsafe(row.createdAt),
  email: row.email,
  expiresAt: DateTime.fromDateUnsafe(row.expiresAt),
  id: row.id,
  role: row.role,
});

/** Organization invitations in Postgres. */
export const InvitationsLive = Layer.effect(
  Invitations,
  Effect.gen(function* invitationsRepository() {
    const db = yield* Database;
    const random = yield* SecureRandom.SecureRandom;

    const withRandom = Effect.provideService(SecureRandom.SecureRandom, random);

    const newAuthId = Effect.map(
      random.randomBytes(BETTER_AUTH_ID_BYTES),
      (bytes) => Base64Url.encode(bytes)
    );

    const isUnprovenPlaceholder = (existing: {
      readonly emailVerified: boolean;
      readonly id: string;
      readonly instanceAdmin: boolean;
      readonly twoFactorEnabled: boolean;
    }) =>
      Effect.gen(function* checkUnprovenPlaceholder() {
        if (
          existing.emailVerified ||
          existing.instanceAdmin ||
          existing.twoFactorEnabled
        ) {
          return false;
        }

        const [
          existingSessions,
          existingMembers,
          existingTwoFactors,
          existingNonCredentialAccounts,
        ] = yield* Effect.all([
          db
            .select({ id: sessions.id })
            .from(sessions)
            .where(eq(sessions.userId, existing.id))
            .limit(1)
            .pipe(Effect.orDie),
          db
            .select({ id: members.id })
            .from(members)
            .where(eq(members.userId, existing.id))
            .limit(1)
            .pipe(Effect.orDie),
          db
            .select({ id: twoFactors.id })
            .from(twoFactors)
            .where(eq(twoFactors.userId, existing.id))
            .limit(1)
            .pipe(Effect.orDie),
          db
            .select({ id: accounts.id })
            .from(accounts)
            .where(
              and(
                eq(accounts.userId, existing.id),
                ne(accounts.providerId, "credential")
              )
            )
            .limit(1)
            .pipe(Effect.orDie),
        ]);

        return (
          existingSessions.length === 0 &&
          existingMembers.length === 0 &&
          existingTwoFactors.length === 0 &&
          existingNonCredentialAccounts.length === 0
        );
      });

    const acceptExistingUserInvitation = (input: {
      readonly invitationId: InvitationId;
      readonly mode: "pending" | "token";
      readonly userId: UserId;
    }) =>
      Effect.gen(function* acceptForSignedInUser() {
        const now = DateTime.toDateUtc(yield* DateTime.now);

        return yield* db
          .transaction(() =>
            Effect.gen(function* acceptInsideTransaction() {
              const [target] = yield* db
                .select({ organizationId: invitations.organizationId })
                .from(invitations)
                .where(eq(invitations.id, input.invitationId))
                .pipe(Effect.orDie);

              if (target === undefined) {
                return yield* new InvitationNotFound();
              }

              // WARNING: lock the Organization before the invitation row to match `create` and prevent deadlocks.
              yield* db
                .select({ id: organizations.id })
                .from(organizations)
                .where(eq(organizations.id, target.organizationId))
                .for("no key update")
                .pipe(Effect.orDie);

              const [row] = yield* db
                .select({
                  acceptedAt: invitations.acceptedAt,
                  email: invitations.email,
                  expiresAt: invitations.expiresAt,
                  id: invitations.id,
                  organizationId: invitations.organizationId,
                  revokedAt: invitations.revokedAt,
                  role: invitations.role,
                })
                .from(invitations)
                .where(eq(invitations.id, input.invitationId))
                .for("no key update")
                .pipe(Effect.orDie);

              if (
                row === undefined ||
                row.acceptedAt !== null ||
                row.revokedAt !== null ||
                row.expiresAt.getTime() <= now.getTime()
              ) {
                return yield* new InvitationNotFound();
              }

              const [user] = yield* db
                .select({
                  email: users.email,
                  emailVerified: users.emailVerified,
                })
                .from(users)
                .where(eq(users.id, input.userId))
                .pipe(Effect.orDie);

              const emailMatches =
                user !== undefined &&
                user.email.toLowerCase() === row.email.toLowerCase();

              if (input.mode === "pending") {
                if (!emailMatches || !user.emailVerified) {
                  return yield* new InvitationNotFound();
                }
              } else if (!emailMatches) {
                return yield* new InvitationEmailMismatch();
              }

              const [existingMember] = yield* db
                .select({ id: members.id })
                .from(members)
                .where(
                  and(
                    eq(members.organizationId, row.organizationId),
                    eq(members.userId, input.userId)
                  )
                )
                .pipe(Effect.orDie);

              if (existingMember !== undefined) {
                return yield* new MemberAlreadyExists();
              }

              const memberId = yield* withRandom(newMemberId);

              yield* db
                .insert(members)
                .values({
                  id: memberId,
                  organizationId: row.organizationId,
                  role: row.role,
                  userId: input.userId,
                })
                .pipe(Effect.orDie);

              yield* db
                .update(invitations)
                .set({ acceptedAt: now })
                .where(eq(invitations.id, input.invitationId))
                .pipe(Effect.orDie);

              const [organization] = yield* db
                .select({
                  billingAccountOwnerUserId: billingAccounts.ownerUserId,
                  brandKit: organizations.brandKit,
                  grievanceOfficerContact:
                    organizations.grievanceOfficerContact,
                  id: organizations.id,
                  legalFooter: organizations.legalFooter,
                  name: organizations.name,
                  onboardingGoal: organizations.onboardingGoal,
                  postalAddress: organizations.postalAddress,
                  preferenceCenterShowBrandLogo:
                    organizations.preferenceCenterShowBrandLogo,
                  preferenceCenterShowFrequency:
                    organizations.preferenceCenterShowFrequency,
                  privacyNoticeUrl: organizations.privacyNoticeUrl,
                  publicArchiveDescription:
                    organizations.publicArchiveDescription,
                  publicArchiveEnabled: organizations.publicArchiveEnabled,
                  publicArchiveSlug: organizations.publicArchiveSlug,
                  publicArchiveTitle: organizations.publicArchiveTitle,
                  publicPagesDomain: organizations.publicPagesDomain,
                  publicPagesDomainLastCheck:
                    organizations.publicPagesDomainLastCheck,
                  publicPagesDomainVerifiedAt:
                    organizations.publicPagesDomainVerifiedAt,
                  recipientLocale: organizations.recipientLocale,
                  requireTwoFactor: organizations.requireTwoFactor,
                  snoozePresetsDays: organizations.snoozePresetsDays,
                  suspendedAt: organizations.suspendedAt,
                  suspendedReason: organizations.suspendedReason,
                  trackingDomain: organizations.trackingDomain,
                  trackingDomainLastCheck:
                    organizations.trackingDomainLastCheck,
                  trackingDomainVerifiedAt:
                    organizations.trackingDomainVerifiedAt,
                  trackingPrivacyProfile: organizations.trackingPrivacyProfile,
                  transactionalBodyRetentionDays:
                    organizations.transactionalBodyRetentionDays,
                })
                .from(organizations)
                .leftJoin(
                  billingAccounts,
                  eq(billingAccounts.id, organizations.billingAccountId)
                )
                .where(eq(organizations.id, row.organizationId))
                .pipe(Effect.orDie);

              if (organization === undefined) {
                return yield* Effect.die(
                  new Error("Organization disappeared while accepting invite")
                );
              }

              const trackingDomainLastCheck =
                organization.trackingDomainLastCheck === null
                  ? null
                  : yield* decodeTrackingDomainCheck(
                      organization.trackingDomainLastCheck
                    ).pipe(Effect.orDie);

              const publicPagesDomainLastCheck =
                organization.publicPagesDomainLastCheck === null
                  ? null
                  : yield* decodeTrackingDomainCheck(
                      organization.publicPagesDomainLastCheck
                    ).pipe(Effect.orDie);

              const brandKit =
                organization.brandKit === null
                  ? null
                  : yield* decodeBrandKit(organization.brandKit).pipe(
                      Effect.orDie
                    );

              return yield* decodeOrganization({
                ...organization,
                brandKit,
                ownBillingAccount:
                  organization.billingAccountOwnerUserId === input.userId,
                publicPagesDomainLastCheck,
                publicPagesDomainVerifiedAt:
                  organization.publicPagesDomainVerifiedAt === null
                    ? null
                    : DateTime.fromDateUnsafe(
                        organization.publicPagesDomainVerifiedAt
                      ),
                recipientLocale: resolveRecipientLocale(
                  organization.recipientLocale
                ),
                role: row.role,
                suspendedAt:
                  organization.suspendedAt === null
                    ? null
                    : DateTime.fromDateUnsafe(organization.suspendedAt),
                trackingDomainLastCheck,
                trackingDomainVerifiedAt:
                  organization.trackingDomainVerifiedAt === null
                    ? null
                    : DateTime.fromDateUnsafe(
                        organization.trackingDomainVerifiedAt
                      ),
              }).pipe(Effect.orDie);
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die));
      });

    return {
      accept: (invitationId, userId) =>
        acceptExistingUserInvitation({
          invitationId,
          mode: "token",
          userId,
        }),

      acceptPendingForUser: (invitationId, userId) =>
        acceptExistingUserInvitation({
          invitationId,
          mode: "pending",
          userId,
        }).pipe(
          Effect.catchTag("InvitationEmailMismatch", () =>
            Effect.fail(new InvitationNotFound())
          )
        ),

      acceptWithNewAccount: ({ invitationId, name, passwordHash }) =>
        Effect.gen(function* acceptInvitationNewAccount() {
          const now = DateTime.toDateUtc(yield* DateTime.now);

          return yield* db
            .transaction(() =>
              Effect.gen(function* acceptNewAccountInsideTransaction() {
                const [target] = yield* db
                  .select({ organizationId: invitations.organizationId })
                  .from(invitations)
                  .where(eq(invitations.id, invitationId))
                  .pipe(Effect.orDie);

                if (target === undefined) {
                  return yield* new InvitationNotFound();
                }

                // WARNING: lock the Organization before the invitation row to match `create` and prevent deadlocks.
                yield* db
                  .select({ id: organizations.id })
                  .from(organizations)
                  .where(eq(organizations.id, target.organizationId))
                  .for("no key update")
                  .pipe(Effect.orDie);

                const [row] = yield* db
                  .select({
                    acceptedAt: invitations.acceptedAt,
                    email: invitations.email,
                    expiresAt: invitations.expiresAt,
                    id: invitations.id,
                    organizationId: invitations.organizationId,
                    revokedAt: invitations.revokedAt,
                    role: invitations.role,
                  })
                  .from(invitations)
                  .where(eq(invitations.id, invitationId))
                  .for("no key update")
                  .pipe(Effect.orDie);

                if (
                  row === undefined ||
                  row.acceptedAt !== null ||
                  row.revokedAt !== null ||
                  row.expiresAt.getTime() <= now.getTime()
                ) {
                  return yield* new InvitationNotFound();
                }

                const normalizedEmail = row.email.toLowerCase();

                const existingUsers = yield* db
                  .select({
                    emailVerified: users.emailVerified,
                    id: users.id,
                    instanceAdmin: users.instanceAdmin,
                    twoFactorEnabled: users.twoFactorEnabled,
                  })
                  .from(users)
                  .where(eq(sql`lower(${users.email})`, normalizedEmail))
                  .for("update")
                  .pipe(Effect.orDie);

                for (const existing of existingUsers) {
                  if (!(yield* isUnprovenPlaceholder(existing))) {
                    return yield* new AccountAlreadyExists();
                  }

                  yield* db
                    .delete(verifications)
                    .where(eq(verifications.value, existing.id))
                    .pipe(Effect.orDie);

                  yield* db
                    .delete(users)
                    .where(eq(users.id, existing.id))
                    .pipe(Effect.orDie);
                }

                const userId = yield* newAuthId;
                const accountId = yield* newAuthId;
                const memberId = yield* withRandom(newMemberId);

                const insertedUsers = yield* db
                  .insert(users)
                  .values({
                    createdAt: now,
                    email: normalizedEmail,
                    emailVerified: true,
                    id: userId,
                    instanceAdmin: false,
                    name,
                    twoFactorEnabled: false,
                    updatedAt: now,
                  })
                  .onConflictDoNothing({ target: users.email })
                  .returning({ id: users.id })
                  .pipe(Effect.orDie);

                if (insertedUsers.length === 0) {
                  return yield* new AccountAlreadyExists();
                }

                yield* db
                  .insert(accounts)
                  .values({
                    accountId: userId,
                    createdAt: now,
                    id: accountId,
                    password: passwordHash,
                    providerId: "credential",
                    updatedAt: now,
                    userId,
                  })
                  .pipe(Effect.orDie);

                yield* db
                  .insert(members)
                  .values({
                    id: memberId,
                    organizationId: row.organizationId,
                    role: row.role,
                    userId,
                  })
                  .pipe(Effect.orDie);

                yield* db
                  .update(invitations)
                  .set({ acceptedAt: now })
                  .where(eq(invitations.id, invitationId))
                  .pipe(Effect.orDie);

                const [organization] = yield* db
                  .select({
                    brandKit: organizations.brandKit,
                    grievanceOfficerContact:
                      organizations.grievanceOfficerContact,
                    id: organizations.id,
                    legalFooter: organizations.legalFooter,
                    name: organizations.name,
                    onboardingGoal: organizations.onboardingGoal,
                    postalAddress: organizations.postalAddress,
                    preferenceCenterShowBrandLogo:
                      organizations.preferenceCenterShowBrandLogo,
                    preferenceCenterShowFrequency:
                      organizations.preferenceCenterShowFrequency,
                    privacyNoticeUrl: organizations.privacyNoticeUrl,
                    publicArchiveDescription:
                      organizations.publicArchiveDescription,
                    publicArchiveEnabled: organizations.publicArchiveEnabled,
                    publicArchiveSlug: organizations.publicArchiveSlug,
                    publicArchiveTitle: organizations.publicArchiveTitle,
                    publicPagesDomain: organizations.publicPagesDomain,
                    publicPagesDomainLastCheck:
                      organizations.publicPagesDomainLastCheck,
                    publicPagesDomainVerifiedAt:
                      organizations.publicPagesDomainVerifiedAt,
                    recipientLocale: organizations.recipientLocale,
                    requireTwoFactor: organizations.requireTwoFactor,
                    snoozePresetsDays: organizations.snoozePresetsDays,
                    suspendedAt: organizations.suspendedAt,
                    suspendedReason: organizations.suspendedReason,
                    trackingDomain: organizations.trackingDomain,
                    trackingDomainLastCheck:
                      organizations.trackingDomainLastCheck,
                    trackingDomainVerifiedAt:
                      organizations.trackingDomainVerifiedAt,
                    trackingPrivacyProfile:
                      organizations.trackingPrivacyProfile,
                    transactionalBodyRetentionDays:
                      organizations.transactionalBodyRetentionDays,
                  })
                  .from(organizations)
                  .where(eq(organizations.id, row.organizationId))
                  .pipe(Effect.orDie);

                if (organization === undefined) {
                  return yield* Effect.die(
                    new Error("Organization disappeared while accepting invite")
                  );
                }

                const trackingDomainLastCheck =
                  organization.trackingDomainLastCheck === null
                    ? null
                    : yield* decodeTrackingDomainCheck(
                        organization.trackingDomainLastCheck
                      ).pipe(Effect.orDie);

                const publicPagesDomainLastCheck =
                  organization.publicPagesDomainLastCheck === null
                    ? null
                    : yield* decodeTrackingDomainCheck(
                        organization.publicPagesDomainLastCheck
                      ).pipe(Effect.orDie);

                const brandKit =
                  organization.brandKit === null
                    ? null
                    : yield* decodeBrandKit(organization.brandKit).pipe(
                        Effect.orDie
                      );

                const decoded = yield* decodeOrganization({
                  ...organization,
                  brandKit,
                  ownBillingAccount: false,
                  publicPagesDomainLastCheck,
                  publicPagesDomainVerifiedAt:
                    organization.publicPagesDomainVerifiedAt === null
                      ? null
                      : DateTime.fromDateUnsafe(
                          organization.publicPagesDomainVerifiedAt
                        ),
                  recipientLocale: resolveRecipientLocale(
                    organization.recipientLocale
                  ),
                  role: row.role,
                  suspendedAt:
                    organization.suspendedAt === null
                      ? null
                      : DateTime.fromDateUnsafe(organization.suspendedAt),
                  trackingDomainLastCheck,
                  trackingDomainVerifiedAt:
                    organization.trackingDomainVerifiedAt === null
                      ? null
                      : DateTime.fromDateUnsafe(
                          organization.trackingDomainVerifiedAt
                        ),
                }).pipe(Effect.orDie);

                return {
                  email: normalizedEmail,
                  organization: decoded,
                  userId: UserIdSchema.make(userId),
                };
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      verifyForNewAccount: (invitationId) =>
        Effect.gen(function* verifyInvitationForNewAccount() {
          const now = DateTime.toDateUtc(yield* DateTime.now);

          const [row] = yield* db
            .select({ email: invitations.email })
            .from(invitations)
            .where(
              and(
                eq(invitations.id, invitationId),
                isNull(invitations.acceptedAt),
                isNull(invitations.revokedAt),
                gt(invitations.expiresAt, now)
              )
            )
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new InvitationNotFound();
          }

          const existingUsers = yield* db
            .select({
              emailVerified: users.emailVerified,
              id: users.id,
              instanceAdmin: users.instanceAdmin,
              twoFactorEnabled: users.twoFactorEnabled,
            })
            .from(users)
            .where(eq(sql`lower(${users.email})`, row.email.toLowerCase()))
            .pipe(Effect.orDie);

          for (const existing of existingUsers) {
            if (!(yield* isUnprovenPlaceholder(existing))) {
              return yield* new AccountAlreadyExists();
            }
          }
        }),

      create: ({ email, expiresAt, invitedBy, role }) =>
        Effect.gen(function* createOrganizationInvitation() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;
          const now = DateTime.toDateUtc(yield* DateTime.now);
          const expiresAtDate = DateTime.toDateUtc(expiresAt);
          const normalizedEmail = email.toLowerCase();

          return yield* db
            .transaction(() =>
              Effect.gen(function* createInsideTransaction() {
                const { organizationName } = yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "owner",
                  "no key update"
                );

                const [existingMember] = yield* db
                  .select({ id: members.id })
                  .from(members)
                  .innerJoin(users, eq(users.id, members.userId))
                  .where(
                    and(
                      eq(members.organizationId, organizationId),
                      eq(sql`lower(${users.email})`, normalizedEmail)
                    )
                  )
                  .pipe(Effect.orDie);

                if (existingMember !== undefined) {
                  return yield* new MemberAlreadyExists();
                }

                yield* db
                  .update(invitations)
                  .set({ revokedAt: now })
                  .where(
                    and(
                      eq(invitations.organizationId, organizationId),
                      eq(sql`lower(${invitations.email})`, normalizedEmail),
                      isNull(invitations.acceptedAt),
                      isNull(invitations.revokedAt),
                      lte(invitations.expiresAt, now)
                    )
                  )
                  .pipe(Effect.orDie);

                const [existingInvitation] = yield* db
                  .select({ id: invitations.id })
                  .from(invitations)
                  .where(
                    and(
                      eq(invitations.organizationId, organizationId),
                      eq(sql`lower(${invitations.email})`, normalizedEmail),
                      isNull(invitations.acceptedAt),
                      isNull(invitations.revokedAt)
                    )
                  )
                  .pipe(Effect.orDie);

                if (existingInvitation !== undefined) {
                  return yield* new InvitationAlreadyExists();
                }

                const id = yield* withRandom(newInvitationId);

                const [created] = yield* db
                  .insert(invitations)
                  .values({
                    createdAt: now,
                    email,
                    expiresAt: expiresAtDate,
                    id,
                    invitedByUserId: invitedBy,
                    organizationId,
                    role,
                  })
                  .returning({
                    createdAt: invitations.createdAt,
                    email: invitations.email,
                    expiresAt: invitations.expiresAt,
                    id: invitations.id,
                    role: invitations.role,
                  })
                  .pipe(Effect.orDie);

                if (created === undefined) {
                  return yield* Effect.die(
                    new Error("Created invitation was not returned")
                  );
                }

                const invitation = yield* decodeInvitation(
                  toInvitation(created)
                ).pipe(Effect.orDie);

                return { invitation, organizationName };
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      hasPendingForEmail: (email) =>
        Effect.gen(function* checkPendingForEmail() {
          const now = DateTime.toDateUtc(yield* DateTime.now);
          const normalizedEmail = email.trim().toLowerCase();

          const rows = yield* db
            .select({ id: invitations.id })
            .from(invitations)
            .where(
              and(
                eq(sql`lower(${invitations.email})`, normalizedEmail),
                isNull(invitations.acceptedAt),
                isNull(invitations.revokedAt),
                gt(invitations.expiresAt, now)
              )
            )
            .limit(1)
            .pipe(Effect.orDie);

          return rows.length > 0;
        }),

      list: Effect.gen(function* listOrganizationInvitations() {
        const organizationId = yield* currentOrganizationId;
        const now = DateTime.toDateUtc(yield* DateTime.now);

        const rows = yield* db
          .select({
            createdAt: invitations.createdAt,
            email: invitations.email,
            expiresAt: invitations.expiresAt,
            id: invitations.id,
            role: invitations.role,
          })
          .from(invitations)
          .where(
            and(
              eq(invitations.organizationId, organizationId),
              isNull(invitations.acceptedAt),
              isNull(invitations.revokedAt),
              gt(invitations.expiresAt, now)
            )
          )
          .orderBy(desc(invitations.createdAt), desc(invitations.id))
          .pipe(Effect.orDie);

        return yield* decodeInvitations(rows.map(toInvitation)).pipe(
          Effect.orDie
        );
      }),

      listPendingForUser: (userId) =>
        Effect.gen(function* listUserPendingInvitations() {
          const now = DateTime.toDateUtc(yield* DateTime.now);

          const [user] = yield* db
            .select({
              email: users.email,
              emailVerified: users.emailVerified,
            })
            .from(users)
            .where(eq(users.id, userId))
            .pipe(Effect.orDie);

          if (user === undefined || !user.emailVerified) {
            return [];
          }

          const normalizedEmail = user.email.toLowerCase();

          const rows = yield* db
            .select({
              createdAt: invitations.createdAt,
              expiresAt: invitations.expiresAt,
              id: invitations.id,
              organizationId: invitations.organizationId,
              organizationName: organizations.name,
              role: invitations.role,
            })
            .from(invitations)
            .innerJoin(
              organizations,
              eq(organizations.id, invitations.organizationId)
            )
            .where(
              and(
                eq(sql`lower(${invitations.email})`, normalizedEmail),
                isNull(invitations.acceptedAt),
                isNull(invitations.revokedAt),
                gt(invitations.expiresAt, now),
                sql`not exists (select 1 from ${members} where ${members.organizationId} = ${invitations.organizationId} and ${members.userId} = ${userId})`
              )
            )
            .orderBy(desc(invitations.createdAt), desc(invitations.id))
            .pipe(Effect.orDie);

          return yield* decodePendingInvitations(
            rows.map((row) => ({
              createdAt: DateTime.fromDateUnsafe(row.createdAt),
              expiresAt: DateTime.fromDateUnsafe(row.expiresAt),
              id: row.id,
              organizationId: row.organizationId,
              organizationName: row.organizationName,
              role: row.role,
            }))
          ).pipe(Effect.orDie);
        }),

      preview: (invitationId) =>
        Effect.gen(function* previewOrganizationInvitation() {
          const now = DateTime.toDateUtc(yield* DateTime.now);

          const [row] = yield* db
            .select({
              expiresAt: invitations.expiresAt,
              organizationName: organizations.name,
              role: invitations.role,
            })
            .from(invitations)
            .innerJoin(
              organizations,
              eq(organizations.id, invitations.organizationId)
            )
            .where(
              and(
                eq(invitations.id, invitationId),
                isNull(invitations.acceptedAt),
                isNull(invitations.revokedAt),
                gt(invitations.expiresAt, now)
              )
            )
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new InvitationNotFound();
          }

          return yield* decodeInvitationPreview({
            expiresAt: DateTime.fromDateUnsafe(row.expiresAt),
            organizationName: row.organizationName,
            role: row.role,
          }).pipe(Effect.orDie);
        }),

      resend: ({ expiresAt, invitationId, invitedBy }) =>
        Effect.gen(function* resendOrganizationInvitation() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;
          const now = DateTime.toDateUtc(yield* DateTime.now);
          const expiresAtDate = DateTime.toDateUtc(expiresAt);

          return yield* db
            .transaction(() =>
              Effect.gen(function* resendInsideTransaction() {
                const { organizationName } = yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "owner",
                  "no key update"
                );

                const [existing] = yield* db
                  .select({
                    email: invitations.email,
                    id: invitations.id,
                    role: invitations.role,
                  })
                  .from(invitations)
                  .where(
                    and(
                      eq(invitations.organizationId, organizationId),
                      eq(invitations.id, invitationId),
                      isNull(invitations.acceptedAt),
                      isNull(invitations.revokedAt),
                      gt(invitations.expiresAt, now)
                    )
                  )
                  .for("no key update")
                  .pipe(Effect.orDie);

                if (existing === undefined) {
                  return yield* new InvitationNotFound();
                }

                const normalizedEmail = existing.email.toLowerCase();

                const [existingMember] = yield* db
                  .select({ id: members.id })
                  .from(members)
                  .innerJoin(users, eq(users.id, members.userId))
                  .where(
                    and(
                      eq(members.organizationId, organizationId),
                      eq(sql`lower(${users.email})`, normalizedEmail)
                    )
                  )
                  .pipe(Effect.orDie);

                if (existingMember !== undefined) {
                  return yield* new MemberAlreadyExists();
                }

                yield* db
                  .update(invitations)
                  .set({ revokedAt: now })
                  .where(eq(invitations.id, existing.id))
                  .pipe(Effect.orDie);

                const id = yield* withRandom(newInvitationId);

                const [created] = yield* db
                  .insert(invitations)
                  .values({
                    createdAt: now,
                    email: existing.email,
                    expiresAt: expiresAtDate,
                    id,
                    invitedByUserId: invitedBy,
                    organizationId,
                    role: existing.role,
                  })
                  .returning({
                    createdAt: invitations.createdAt,
                    email: invitations.email,
                    expiresAt: invitations.expiresAt,
                    id: invitations.id,
                    role: invitations.role,
                  })
                  .pipe(Effect.orDie);

                if (created === undefined) {
                  return yield* Effect.die(
                    new Error("Resent invitation was not returned")
                  );
                }

                const invitation = yield* decodeInvitation(
                  toInvitation(created)
                ).pipe(Effect.orDie);

                return { invitation, organizationName };
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      revoke: (invitationId) =>
        Effect.gen(function* revokeOrganizationInvitation() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;
          const now = DateTime.toDateUtc(yield* DateTime.now);

          return yield* db
            .transaction(() =>
              Effect.gen(function* revokeInsideTransaction() {
                yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "owner",
                  "share"
                );

                const [updated] = yield* db
                  .update(invitations)
                  .set({ revokedAt: now })
                  .where(
                    and(
                      eq(invitations.organizationId, organizationId),
                      eq(invitations.id, invitationId),
                      isNull(invitations.acceptedAt),
                      isNull(invitations.revokedAt),
                      gt(invitations.expiresAt, now)
                    )
                  )
                  .returning({
                    email: invitations.email,
                    id: invitations.id,
                  })
                  .pipe(Effect.orDie);

                if (updated === undefined) {
                  return yield* new InvitationNotFound();
                }

                return { email: updated.email };
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),
    };
  })
);
