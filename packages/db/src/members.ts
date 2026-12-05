import { currentOrganizationId, currentUserId, Members } from "@repo/core";
import {
  InsufficientRole,
  LastOwnerRequired,
  Member,
  MemberNotFound,
  OrganizationNotFound,
  RoleSchema,
} from "@repo/domain";
import { and, asc, eq, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Schema } from "effect";

import { Database } from "./database.ts";
import { members, organizations, users } from "./schema.ts";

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

    const countOwners = (organizationId: string) =>
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(members)
        .where(
          and(
            eq(members.organizationId, organizationId),
            eq(members.role, "owner")
          )
        )
        .pipe(
          Effect.map(([row]) => row?.count ?? 0),
          Effect.orDie
        );

    const requireActingOwner = (organizationId: string, actorUserId: string) =>
      Effect.gen(function* verifyActingOwner() {
        const [actor] = yield* db
          .select({ role: members.role })
          .from(members)
          .where(
            and(
              eq(members.organizationId, organizationId),
              eq(members.userId, actorUserId)
            )
          )
          .pipe(Effect.orDie);

        if (actor === undefined) {
          return yield* new OrganizationNotFound();
        }

        if (actor.role !== "owner") {
          return yield* new InsufficientRole({ required: "owner" });
        }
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

          yield* db
            .transaction(() =>
              Effect.gen(function* removeInsideTransaction() {
                yield* db
                  .select({ id: organizations.id })
                  .from(organizations)
                  .where(eq(organizations.id, organizationId))
                  .for("no key update")
                  .pipe(Effect.orDie);

                yield* requireActingOwner(organizationId, actorId);

                const [target] = yield* db
                  .select({ id: members.id, role: members.role })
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

                if (
                  target.role === "owner" &&
                  (yield* countOwners(organizationId)) <= 1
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
                yield* db
                  .select({ id: organizations.id })
                  .from(organizations)
                  .where(eq(organizations.id, organizationId))
                  .for("no key update")
                  .pipe(Effect.orDie);

                yield* requireActingOwner(organizationId, actorId);

                const [target] = yield* db
                  .select({ id: members.id, role: members.role })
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

                if (
                  target.role === "owner" &&
                  role !== "owner" &&
                  (yield* countOwners(organizationId)) <= 1
                ) {
                  return yield* new LastOwnerRequired();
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
