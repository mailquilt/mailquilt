import {
  currentOrganizationId,
  currentRole,
  CurrentUser,
  Organizations,
} from "@repo/core";
import {
  InsufficientRole,
  newMemberId,
  newOrganizationId,
  Organization,
  OrganizationNotFound,
  RoleSchema,
} from "@repo/domain";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { Effect, Layer, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "./database.ts";
import { campaignLists, members, organizations, users } from "./schema.ts";

const decodeOrganization = Schema.decodeUnknownEffect(Organization);

const decodeRole = Schema.decodeUnknownEffect(RoleSchema);

/**
 * Organizations and their members in Postgres. A failed query is a defect:
 * the request fails with a 500 rather than answering with partial data.
 */
export const OrganizationsLive = Layer.effect(
  Organizations,
  Effect.gen(function* organizationsRepository() {
    const db = yield* Database;
    const random = yield* SecureRandom.SecureRandom;

    const withRandom = Effect.provideService(SecureRandom.SecureRandom, random);

    return {
      create: (owner, name) =>
        db
          .transaction((tx) =>
            Effect.gen(function* createWithOwner() {
              const id = yield* withRandom(newOrganizationId);
              const memberId = yield* withRandom(newMemberId);

              yield* tx.insert(organizations).values({ id, name });
              yield* tx.insert(members).values({
                id: memberId,
                organizationId: id,
                role: "owner",
                userId: owner,
              });

              return yield* decodeOrganization({
                id,
                name,
                postalAddress: null,
                role: "owner",
                trackingDomain: null,
              });
            })
          )
          .pipe(Effect.orDie),

      current: Effect.gen(function* currentOrganization() {
        const organizationId = yield* currentOrganizationId;
        const role = yield* currentRole;

        const [row] = yield* db
          .select({
            id: organizations.id,
            name: organizations.name,
            postalAddress: organizations.postalAddress,
            trackingDomain: organizations.trackingDomain,
          })
          .from(organizations)
          .where(eq(organizations.id, organizationId));

        return yield* decodeOrganization({ ...row, role });
      }).pipe(Effect.orDie),

      listFor: (user) =>
        db
          .select({
            id: organizations.id,
            name: organizations.name,
            postalAddress: organizations.postalAddress,
            role: members.role,
            trackingDomain: organizations.trackingDomain,
          })
          .from(members)
          .innerJoin(
            organizations,
            eq(organizations.id, members.organizationId)
          )
          .where(eq(members.userId, user))
          .orderBy(asc(members.createdAt), asc(members.id))
          .pipe(
            Effect.flatMap(Effect.forEach((row) => decodeOrganization(row))),
            Effect.orDie
          ),

      updatePostalAddress: (postalAddress) =>
        Effect.gen(function* updatePostalAddress() {
          const organizationId = yield* currentOrganizationId;
          const role = yield* currentRole;

          const [row] = yield* db
            .update(organizations)
            .set({ postalAddress, updatedAt: sql`now()` })
            .where(eq(organizations.id, organizationId))
            .returning({
              id: organizations.id,
              name: organizations.name,
              postalAddress: organizations.postalAddress,
              trackingDomain: organizations.trackingDomain,
            });

          return yield* decodeOrganization({ ...row, role });
        }).pipe(Effect.orDie),

      updateTrackingDomain: (trackingDomain) =>
        Effect.gen(function* updateTrackingDomain() {
          const organizationId = yield* currentOrganizationId;
          const role = yield* currentRole;

          const [row] = yield* db
            .update(organizations)
            .set({ trackingDomain, updatedAt: sql`now()` })
            .where(eq(organizations.id, organizationId))
            .returning({
              id: organizations.id,
              name: organizations.name,
              postalAddress: organizations.postalAddress,
              trackingDomain: organizations.trackingDomain,
            });

          return yield* decodeOrganization({ ...row, role });
        }).pipe(Effect.orDie),

      trackingDomain: Effect.gen(function* currentOrganizationTrackingDomain() {
        const organizationId = yield* currentOrganizationId;

        const [row] = yield* db
          .select({ trackingDomain: organizations.trackingDomain })
          .from(organizations)
          .where(eq(organizations.id, organizationId));

        return row?.trackingDomain ?? null;
      }).pipe(Effect.orDie),

      roleOf: (user, organization) =>
        db
          .select({ role: members.role })
          .from(members)
          .where(
            and(
              eq(members.userId, user),
              eq(members.organizationId, organization)
            )
          )
          .pipe(
            Effect.flatMap(([row]) =>
              row === undefined
                ? Effect.succeed(Option.none())
                : decodeRole(row.role).pipe(Effect.map(Option.some))
            ),
            Effect.orDie
          ),

      ownerEmails: Effect.gen(function* currentOrganizationOwnerEmails() {
        const organizationId = yield* currentOrganizationId;

        const [organization] = yield* db
          .select({ name: organizations.name })
          .from(organizations)
          .where(eq(organizations.id, organizationId));

        const owners = yield* db
          .select({ email: users.email })
          .from(members)
          .innerJoin(users, eq(users.id, members.userId))
          .where(
            and(
              eq(members.organizationId, organizationId),
              eq(members.role, "owner")
            )
          )
          .orderBy(asc(members.createdAt), asc(members.id));

        return {
          organizationName: organization?.name ?? "",
          ownerEmails: owners.map((row) => row.email),
        };
      }).pipe(Effect.orDie),

      ownerAlertTargetsForUser: (user) =>
        Effect.gen(function* userOrganizationOwnerAlertTargets() {
          const memberships = yield* db
            .select({
              organizationId: organizations.id,
              organizationName: organizations.name,
            })
            .from(members)
            .innerJoin(
              organizations,
              eq(organizations.id, members.organizationId)
            )
            .where(eq(members.userId, user))
            .orderBy(asc(members.createdAt), asc(members.id));

          if (memberships.length === 0) {
            return [];
          }

          const organizationIds = memberships.map(
            (membership) => membership.organizationId
          );

          const owners = yield* db
            .select({
              email: users.email,
              organizationId: members.organizationId,
            })
            .from(members)
            .innerJoin(users, eq(users.id, members.userId))
            .where(
              and(
                inArray(members.organizationId, organizationIds),
                eq(members.role, "owner")
              )
            )
            .orderBy(asc(members.createdAt), asc(members.id));

          const emailsByOrg = new Map<string, string[]>();

          for (const owner of owners) {
            const list = emailsByOrg.get(owner.organizationId);

            if (list === undefined) {
              emailsByOrg.set(owner.organizationId, [owner.email]);
            } else {
              list.push(owner.email);
            }
          }

          return memberships.map((membership) => ({
            organizationName: membership.organizationName,
            ownerEmails: emailsByOrg.get(membership.organizationId) ?? [],
          }));
        }).pipe(Effect.orDie),

      remove: Effect.gen(function* removeOrganization() {
        const organizationId = yield* currentOrganizationId;
        const actor = yield* CurrentUser;

        return yield* db
          .transaction(() =>
            Effect.gen(function* removeInsideTransaction() {
              const [organization] = yield* db
                .select({
                  id: organizations.id,
                  name: organizations.name,
                })
                .from(organizations)
                .where(eq(organizations.id, organizationId))
                .for("update")
                .pipe(Effect.orDie);

              if (organization === undefined) {
                return yield* new OrganizationNotFound();
              }

              const [actorMember] = yield* db
                .select({ role: members.role })
                .from(members)
                .where(
                  and(
                    eq(members.organizationId, organizationId),
                    eq(members.userId, actor.id)
                  )
                )
                .pipe(Effect.orDie);

              if (actorMember === undefined) {
                return yield* new OrganizationNotFound();
              }

              if (actorMember.role !== "owner") {
                return yield* new InsufficientRole({ required: "owner" });
              }

              const owners = yield* db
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

              yield* db
                .delete(campaignLists)
                .where(eq(campaignLists.organizationId, organizationId))
                .pipe(Effect.orDie);

              yield* db
                .delete(organizations)
                .where(eq(organizations.id, organizationId))
                .pipe(Effect.orDie);

              return {
                organizationName: organization.name,
                ownerEmails: owners.map((row) => row.email),
              };
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die));
      }),
    };
  })
);
