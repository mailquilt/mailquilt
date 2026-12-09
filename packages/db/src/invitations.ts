import { currentOrganizationId, currentUserId, Invitations } from "@repo/core";
import {
  Invitation,
  InvitationAlreadyExists,
  InvitationEmailMismatch,
  InvitationNotFound,
  InvitationPreview,
  MemberAlreadyExists,
  newInvitationId,
  newMemberId,
  Organization,
} from "@repo/domain";
import { and, desc, eq, gt, isNull, lte, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "./database.ts";
import { requireActingRole } from "./require-acting-role.ts";
import { invitations, members, organizations, users } from "./schema.ts";

const decodeInvitation = Schema.decodeUnknownEffect(Invitation);

const decodeInvitations = Schema.decodeUnknownEffect(Schema.Array(Invitation));

const decodeInvitationPreview = Schema.decodeUnknownEffect(InvitationPreview);

const decodeOrganization = Schema.decodeUnknownEffect(Organization);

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

    return {
      accept: (invitationId, userId) =>
        Effect.gen(function* acceptOrganizationInvitation() {
          const now = DateTime.toDateUtc(yield* DateTime.now);

          return yield* db
            .transaction(() =>
              Effect.gen(function* acceptInsideTransaction() {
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

                const [user] = yield* db
                  .select({ email: users.email })
                  .from(users)
                  .where(eq(users.id, userId))
                  .pipe(Effect.orDie);

                if (
                  user === undefined ||
                  user.email.toLowerCase() !== row.email.toLowerCase()
                ) {
                  return yield* new InvitationEmailMismatch();
                }

                const [existingMember] = yield* db
                  .select({ id: members.id })
                  .from(members)
                  .where(
                    and(
                      eq(members.organizationId, row.organizationId),
                      eq(members.userId, userId)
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
                    id: organizations.id,
                    name: organizations.name,
                    postalAddress: organizations.postalAddress,
                    suspendedAt: organizations.suspendedAt,
                    suspendedReason: organizations.suspendedReason,
                    trackingDomain: organizations.trackingDomain,
                  })
                  .from(organizations)
                  .where(eq(organizations.id, row.organizationId))
                  .pipe(Effect.orDie);

                if (organization === undefined) {
                  return yield* Effect.die(
                    new Error("Organization disappeared while accepting invite")
                  );
                }

                return yield* decodeOrganization({
                  ...organization,
                  role: row.role,
                  suspendedAt:
                    organization.suspendedAt === null
                      ? null
                      : DateTime.fromDateUnsafe(organization.suspendedAt),
                }).pipe(Effect.orDie);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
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

          yield* db
            .transaction(() =>
              Effect.gen(function* revokeInsideTransaction() {
                yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "owner",
                  "share"
                );

                const updated = yield* db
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
                  .returning({ id: invitations.id })
                  .pipe(Effect.orDie);

                if (updated.length === 0) {
                  return yield* new InvitationNotFound();
                }
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),
    };
  })
);
