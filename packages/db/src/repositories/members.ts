import { currentOrganizationId, currentUserId, Members } from "@repo/core";
import {
  LastOwnerRequired,
  Member,
  MemberNotFound,
  OrganizationNotFound,
  RoleSchema,
} from "@repo/domain";
import { and, asc, eq, ne } from "drizzle-orm";
import { DateTime, Effect, Layer, Schema } from "effect";

import { Database } from "../database.ts";
import { requireActingRole } from "../helpers/require-acting-role.ts";
import { revokeMemberMcpOAuthCredentials } from "../helpers/revoke-member-mcp-oauth.ts";
import { billingAccounts, members, organizations, users } from "../schema.ts";

const decodeMember = Schema.decodeUnknownEffect(Member);

const decodeMembers = Schema.decodeUnknownEffect(Schema.Array(Member));

const decodeRole = Schema.decodeUnknownEffect(RoleSchema);

interface MemberRow {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly role: string;
  readonly createdAt: Date;
}

const toMember = (row: MemberRow) => ({
  createdAt: DateTime.fromDateUnsafe(row.createdAt),
  email: row.email,
  id: row.id,
  name: row.name.trim() === "" ? null : row.name,
  role: row.role,
});

/** Organization members and role changes in Postgres. */
export const MembersLive = Layer.effect(
  Members,
  Effect.gen(function* membersRepository() {
    const db = yield* Database;

    const billingAccountOwnerUserId = (organizationId: string) =>
      db
        .select({ ownerUserId: billingAccounts.ownerUserId })
        .from(organizations)
        .innerJoin(
          billingAccounts,
          eq(billingAccounts.id, organizations.billingAccountId)
        )
        .where(eq(organizations.id, organizationId))
        .limit(1)
        .pipe(
          Effect.map(([row]) => row?.ownerUserId ?? null),
          Effect.orDie
        );

    const hasRemainingOwner = (
      organizationId: string,
      departingUserId: string,
      requireTwoFactor: boolean
    ) =>
      Effect.gen(function* checkRemainingOwners() {
        const remainingOwners = yield* db
          .select({
            twoFactorEnabled: users.twoFactorEnabled,
            userId: members.userId,
          })
          .from(members)
          .innerJoin(users, eq(users.id, members.userId))
          .where(
            and(
              eq(members.organizationId, organizationId),
              eq(members.role, "owner"),
              ne(members.userId, departingUserId)
            )
          )
          .for("share", { of: users })
          .pipe(Effect.orDie);

        if (remainingOwners.length === 0) {
          return false;
        }

        if (requireTwoFactor) {
          return remainingOwners.some((owner) => owner.twoFactorEnabled);
        }

        return true;
      });

    return {
      list: Effect.gen(function* listOrganizationMembers() {
        const organizationId = yield* currentOrganizationId;

        const rows = yield* db
          .select({
            createdAt: members.createdAt,
            email: users.email,
            id: members.id,
            name: users.name,
            role: members.role,
          })
          .from(members)
          .innerJoin(users, eq(users.id, members.userId))
          .where(eq(members.organizationId, organizationId))
          .orderBy(asc(members.createdAt), asc(members.id))
          .pipe(Effect.orDie);

        return yield* decodeMembers(rows.map(toMember)).pipe(Effect.orDie);
      }),

      remove: (memberId) =>
        Effect.gen(function* removeOrganizationMember() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* removeInsideTransaction() {
                const { requireTwoFactor } = yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "owner",
                  "no key update"
                );

                const [target] = yield* db
                  .select({
                    email: users.email,
                    id: members.id,
                    role: members.role,
                    userId: members.userId,
                  })
                  .from(members)
                  .innerJoin(users, eq(users.id, members.userId))
                  .where(
                    and(
                      eq(members.organizationId, organizationId),
                      eq(members.id, memberId)
                    )
                  )
                  .pipe(Effect.orDie);

                if (target === undefined) {
                  return yield* new MemberNotFound();
                }

                const billingOwnerId =
                  yield* billingAccountOwnerUserId(organizationId);

                if (
                  (billingOwnerId !== null &&
                    target.userId === billingOwnerId) ||
                  (target.role === "owner" &&
                    !(yield* hasRemainingOwner(
                      organizationId,
                      target.userId,
                      requireTwoFactor
                    )))
                ) {
                  return yield* new LastOwnerRequired();
                }

                yield* db
                  .delete(members)
                  .where(
                    and(
                      eq(members.organizationId, organizationId),
                      eq(members.id, memberId)
                    )
                  )
                  .pipe(Effect.orDie);

                yield* revokeMemberMcpOAuthCredentials(
                  db,
                  organizationId,
                  target.userId
                );

                return { email: target.email };
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      leave: Effect.gen(function* leaveCurrentOrganization() {
        const organizationId = yield* currentOrganizationId;
        const actorId = yield* currentUserId;

        return yield* db
          .transaction(() =>
            Effect.gen(function* leaveInsideTransaction() {
              const { requireTwoFactor, role } = yield* requireActingRole(
                db,
                organizationId,
                actorId,
                "member",
                "no key update"
              ).pipe(Effect.catchTag("InsufficientRole", Effect.die));

              const billingOwnerId =
                yield* billingAccountOwnerUserId(organizationId);

              if (
                (billingOwnerId !== null && actorId === billingOwnerId) ||
                (role === "owner" &&
                  !(yield* hasRemainingOwner(
                    organizationId,
                    actorId,
                    requireTwoFactor
                  )))
              ) {
                return yield* new LastOwnerRequired();
              }

              const [target] = yield* db
                .select({
                  email: users.email,
                  id: members.id,
                })
                .from(members)
                .innerJoin(users, eq(users.id, members.userId))
                .where(
                  and(
                    eq(members.organizationId, organizationId),
                    eq(members.userId, actorId)
                  )
                )
                .limit(1)
                .pipe(Effect.orDie);

              if (target === undefined) {
                return yield* new OrganizationNotFound();
              }

              yield* db
                .delete(members)
                .where(
                  and(
                    eq(members.organizationId, organizationId),
                    eq(members.id, target.id)
                  )
                )
                .pipe(Effect.orDie);

              yield* revokeMemberMcpOAuthCredentials(
                db,
                organizationId,
                actorId
              );

              return { email: target.email };
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die));
      }),

      updateRole: (memberId, role) =>
        Effect.gen(function* updateOrganizationMemberRole() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* updateInsideTransaction() {
                const { requireTwoFactor } = yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "owner",
                  "no key update"
                );

                const [target] = yield* db
                  .select({
                    id: members.id,
                    role: members.role,
                    userId: members.userId,
                  })
                  .from(members)
                  .where(
                    and(
                      eq(members.organizationId, organizationId),
                      eq(members.id, memberId)
                    )
                  )
                  .pipe(Effect.orDie);

                if (target === undefined) {
                  return yield* new MemberNotFound();
                }

                if (role !== "owner") {
                  const billingOwnerId =
                    yield* billingAccountOwnerUserId(organizationId);

                  if (
                    (billingOwnerId !== null &&
                      target.userId === billingOwnerId) ||
                    (target.role === "owner" &&
                      !(yield* hasRemainingOwner(
                        organizationId,
                        target.userId,
                        requireTwoFactor
                      )))
                  ) {
                    return yield* new LastOwnerRequired();
                  }
                }

                const previousRole = yield* decodeRole(target.role).pipe(
                  Effect.orDie
                );

                const changed = previousRole !== role;

                if (changed) {
                  yield* db
                    .update(members)
                    .set({ role })
                    .where(
                      and(
                        eq(members.organizationId, organizationId),
                        eq(members.id, memberId)
                      )
                    )
                    .pipe(Effect.orDie);
                }

                const [updated] = yield* db
                  .select({
                    createdAt: members.createdAt,
                    email: users.email,
                    id: members.id,
                    name: users.name,
                    role: members.role,
                  })
                  .from(members)
                  .innerJoin(users, eq(users.id, members.userId))
                  .where(
                    and(
                      eq(members.organizationId, organizationId),
                      eq(members.id, memberId)
                    )
                  )
                  .pipe(Effect.orDie);

                if (updated === undefined) {
                  return yield* Effect.die(
                    new Error("Updated member disappeared inside transaction")
                  );
                }

                const member = yield* decodeMember(toMember(updated)).pipe(
                  Effect.orDie
                );

                return { changed, member, previousRole };
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),
    };
  })
);
