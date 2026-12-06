import {
  currentOrganizationId,
  currentRole,
  currentUserId,
  Organizations,
} from "@repo/core";
import {
  InstanceOrganization,
  InsufficientRole,
  newMemberId,
  newOrganizationId,
  Organization,
  OrganizationNotFound,
  RoleSchema,
  TrackingDomainUnavailable,
} from "@repo/domain";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "./database.ts";
import { isUniqueConstraintViolation } from "./pg-errors.ts";
import { campaigns, images, members, organizations, users } from "./schema.ts";

const decodeOrganization = Schema.decodeUnknownEffect(Organization);

const decodeInstanceOrganization =
  Schema.decodeUnknownEffect(InstanceOrganization);

const decodeRole = Schema.decodeUnknownEffect(RoleSchema);

const toNullableUtc = (date: Date | null) =>
  date === null ? null : DateTime.fromDateUnsafe(date);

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
          .transaction(() =>
            Effect.gen(function* createWithOwner() {
              const id = yield* withRandom(newOrganizationId);
              const memberId = yield* withRandom(newMemberId);

              yield* db.insert(organizations).values({ id, name });
              yield* db.insert(members).values({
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
                suspendedAt: null,
                suspendedReason: null,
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
            suspendedAt: organizations.suspendedAt,
            suspendedReason: organizations.suspendedReason,
            trackingDomain: organizations.trackingDomain,
          })
          .from(organizations)
          .where(eq(organizations.id, organizationId))
          .pipe(Effect.orDie);

        if (row === undefined) {
          return yield* new OrganizationNotFound();
        }

        return yield* decodeOrganization({
          ...row,
          role,
          suspendedAt: toNullableUtc(row.suspendedAt),
        }).pipe(Effect.orDie);
      }),

      listFor: (user) =>
        db
          .select({
            id: organizations.id,
            name: organizations.name,
            postalAddress: organizations.postalAddress,
            role: members.role,
            suspendedAt: organizations.suspendedAt,
            suspendedReason: organizations.suspendedReason,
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
            Effect.flatMap(
              Effect.forEach((row) =>
                decodeOrganization({
                  ...row,
                  suspendedAt: toNullableUtc(row.suspendedAt),
                })
              )
            ),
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
              suspendedAt: organizations.suspendedAt,
              suspendedReason: organizations.suspendedReason,
              trackingDomain: organizations.trackingDomain,
            })
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new OrganizationNotFound();
          }

          return yield* decodeOrganization({
            ...row,
            role,
            suspendedAt: toNullableUtc(row.suspendedAt),
          }).pipe(Effect.orDie);
        }),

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
              suspendedAt: organizations.suspendedAt,
              suspendedReason: organizations.suspendedReason,
              trackingDomain: organizations.trackingDomain,
            })
            .pipe(
              Effect.catch((error) =>
                isUniqueConstraintViolation(
                  error,
                  "organizations_tracking_domain_unique"
                )
                  ? Effect.fail(new TrackingDomainUnavailable())
                  : Effect.die(error)
              )
            );

          if (row === undefined) {
            return yield* new OrganizationNotFound();
          }

          return yield* decodeOrganization({
            ...row,
            role,
            suspendedAt: toNullableUtc(row.suspendedAt),
          }).pipe(Effect.orDie);
        }),

      trackingDomain: Effect.gen(function* currentOrganizationTrackingDomain() {
        const organizationId = yield* currentOrganizationId;

        const [row] = yield* db
          .select({ trackingDomain: organizations.trackingDomain })
          .from(organizations)
          .where(eq(organizations.id, organizationId));

        return row === undefined
          ? Option.none()
          : Option.some(row.trackingDomain);
      }).pipe(Effect.orDie),

      isSuspended: Effect.gen(function* currentOrganizationIsSuspended() {
        const organizationId = yield* currentOrganizationId;

        const [row] = yield* db
          .select({ suspendedAt: organizations.suspendedAt })
          .from(organizations)
          .where(eq(organizations.id, organizationId));

        return row !== undefined && row.suspendedAt !== null;
      }).pipe(Effect.orDie),

      listAll: db
        .select({
          createdAt: organizations.createdAt,
          id: organizations.id,
          name: organizations.name,
          postalAddress: organizations.postalAddress,
          suspendedAt: organizations.suspendedAt,
          suspendedReason: organizations.suspendedReason,
          trackingDomain: organizations.trackingDomain,
        })
        .from(organizations)
        .orderBy(desc(organizations.createdAt), desc(organizations.id))
        .pipe(
          Effect.flatMap(
            Effect.forEach((row) =>
              decodeInstanceOrganization({
                ...row,
                createdAt: DateTime.fromDateUnsafe(row.createdAt),
                suspendedAt: toNullableUtc(row.suspendedAt),
              })
            )
          ),
          Effect.orDie
        ),

      suspend: (organizationId, reason) =>
        db
          .transaction(() =>
            Effect.gen(function* suspendOrganizationRow() {
              const [existing] = yield* db
                .select({ suspendedAt: organizations.suspendedAt })
                .from(organizations)
                .where(eq(organizations.id, organizationId))
                .for("no key update")
                .pipe(Effect.orDie);

              if (existing === undefined) {
                return yield* new OrganizationNotFound();
              }

              const wasSuspended = existing.suspendedAt !== null;

              const [row] = yield* db
                .update(organizations)
                .set({
                  suspendedAt: sql`now()`,
                  suspendedReason: reason,
                  updatedAt: sql`now()`,
                })
                .where(eq(organizations.id, organizationId))
                .returning({
                  createdAt: organizations.createdAt,
                  id: organizations.id,
                  name: organizations.name,
                  postalAddress: organizations.postalAddress,
                  suspendedAt: organizations.suspendedAt,
                  suspendedReason: organizations.suspendedReason,
                  trackingDomain: organizations.trackingDomain,
                })
                .pipe(Effect.orDie);

              if (row === undefined) {
                return yield* new OrganizationNotFound();
              }

              yield* db
                .update(campaigns)
                .set({ status: "paused", updatedAt: sql`now()` })
                .where(
                  and(
                    eq(campaigns.organizationId, organizationId),
                    eq(campaigns.status, "sending")
                  )
                )
                .pipe(Effect.orDie);

              const organization = yield* decodeInstanceOrganization({
                ...row,
                createdAt: DateTime.fromDateUnsafe(row.createdAt),
                suspendedAt: toNullableUtc(row.suspendedAt),
              }).pipe(Effect.orDie);

              return { changed: !wasSuspended, organization };
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      unsuspend: (organizationId) =>
        db
          .transaction(() =>
            Effect.gen(function* unsuspendOrganizationRow() {
              const [existing] = yield* db
                .select({ suspendedAt: organizations.suspendedAt })
                .from(organizations)
                .where(eq(organizations.id, organizationId))
                .for("no key update")
                .pipe(Effect.orDie);

              if (existing === undefined) {
                return yield* new OrganizationNotFound();
              }

              const wasSuspended = existing.suspendedAt !== null;

              const [row] = yield* db
                .update(organizations)
                .set({
                  suspendedAt: null,
                  suspendedReason: null,
                  updatedAt: sql`now()`,
                })
                .where(eq(organizations.id, organizationId))
                .returning({
                  createdAt: organizations.createdAt,
                  id: organizations.id,
                  name: organizations.name,
                  postalAddress: organizations.postalAddress,
                  suspendedAt: organizations.suspendedAt,
                  suspendedReason: organizations.suspendedReason,
                  trackingDomain: organizations.trackingDomain,
                })
                .pipe(Effect.orDie);

              if (row === undefined) {
                return yield* new OrganizationNotFound();
              }

              const organization = yield* decodeInstanceOrganization({
                ...row,
                createdAt: DateTime.fromDateUnsafe(row.createdAt),
                suspendedAt: toNullableUtc(row.suspendedAt),
              }).pipe(Effect.orDie);

              return { changed: wasSuspended, organization };
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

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
        const actorId = yield* currentUserId;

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
                    eq(members.userId, actorId)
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

              const deletedImages = yield* db
                .delete(images)
                .where(eq(images.organizationId, organizationId))
                .returning({ storageKey: images.storageKey })
                .pipe(Effect.orDie);

              yield* db
                .delete(organizations)
                .where(eq(organizations.id, organizationId))
                .pipe(Effect.orDie);

              return {
                imageKeys: deletedImages.map((row) => row.storageKey),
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
