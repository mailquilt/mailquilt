import {
  currentOrganizationId,
  currentRole,
  currentUserId,
  Organizations,
} from "@repo/core";
import {
  AddressCheckSettingsSchema,
  InstanceOrganization,
  newMemberId,
  newOrganizationId,
  Organization,
  OrganizationNotFound,
  RoleSchema,
  TrackingDomainCheck,
  TrackingDomainUnavailable,
} from "@repo/domain";
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  sql,
} from "drizzle-orm";
import { DateTime, Effect, Layer, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "./database.ts";
import { deleteOrganizationRows } from "./delete-organization-rows.ts";
import { isUniqueConstraintViolation } from "./pg-errors.ts";
import { requireActingRole } from "./require-acting-role.ts";
import {
  automations,
  campaigns,
  members,
  organizations,
  users,
} from "./schema.ts";

const decodeOrganization = Schema.decodeUnknownEffect(Organization);

const TrackingDomainCheckJson = Schema.toCodecJson(TrackingDomainCheck);
const encodeTrackingDomainCheck = Schema.encodeEffect(TrackingDomainCheckJson);

const decodeTrackingDomainCheck = Schema.decodeUnknownEffect(
  TrackingDomainCheckJson
);

const decodeAddressCheckSettings = Schema.decodeUnknownEffect(
  AddressCheckSettingsSchema
);

const decodeInstanceOrganization =
  Schema.decodeUnknownEffect(InstanceOrganization);

const decodeRole = Schema.decodeUnknownEffect(RoleSchema);

const toNullableUtc = (date: Date | null) =>
  date === null ? null : DateTime.fromDateUnsafe(date);

const decodeOrganizationRow = (row: {
  readonly id: string;
  readonly name: string;
  readonly postalAddress: string | null;
  readonly role: string;
  readonly suspendedAt: Date | null;
  readonly suspendedReason: string | null;
  readonly trackingDomain: string | null;
  readonly trackingDomainLastCheck: unknown;
  readonly trackingDomainVerifiedAt: Date | null;
}) =>
  Effect.gen(function* toOrganization() {
    const trackingDomainLastCheck =
      row.trackingDomainLastCheck === null
        ? null
        : yield* decodeTrackingDomainCheck(row.trackingDomainLastCheck);

    return yield* decodeOrganization({
      id: row.id,
      name: row.name,
      postalAddress: row.postalAddress,
      role: row.role,
      suspendedAt: toNullableUtc(row.suspendedAt),
      suspendedReason: row.suspendedReason,
      trackingDomain: row.trackingDomain,
      trackingDomainLastCheck,
      trackingDomainVerifiedAt: toNullableUtc(row.trackingDomainVerifiedAt),
    });
  });

const ORGANIZATION_COLUMNS = {
  id: organizations.id,
  name: organizations.name,
  postalAddress: organizations.postalAddress,
  suspendedAt: organizations.suspendedAt,
  suspendedReason: organizations.suspendedReason,
  trackingDomain: organizations.trackingDomain,
  trackingDomainLastCheck: organizations.trackingDomainLastCheck,
  trackingDomainVerifiedAt: organizations.trackingDomainVerifiedAt,
} as const;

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
                trackingDomainLastCheck: null,
                trackingDomainVerifiedAt: null,
              });
            })
          )
          .pipe(Effect.orDie),

      current: Effect.gen(function* currentOrganization() {
        const organizationId = yield* currentOrganizationId;
        const role = yield* currentRole;

        const [row] = yield* db
          .select(ORGANIZATION_COLUMNS)
          .from(organizations)
          .where(eq(organizations.id, organizationId))
          .pipe(Effect.orDie);

        if (row === undefined) {
          return yield* new OrganizationNotFound();
        }

        return yield* decodeOrganizationRow({ ...row, role }).pipe(
          Effect.orDie
        );
      }),

      listFor: (user) =>
        db
          .select({
            ...ORGANIZATION_COLUMNS,
            role: members.role,
          })
          .from(members)
          .innerJoin(
            organizations,
            eq(organizations.id, members.organizationId)
          )
          .where(eq(members.userId, user))
          .orderBy(asc(members.createdAt), asc(members.id))
          .pipe(
            Effect.flatMap(Effect.forEach((row) => decodeOrganizationRow(row))),
            Effect.orDie
          ),

      updateName: (name) =>
        Effect.gen(function* updateOrganizationName() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* updateNameInsideTransaction() {
                // WARNING: take `no key update` directly because the UPDATE below also acquires `no key update`, preventing a `share` -> `no key update` upgrade deadlock.
                const { role } = yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "admin",
                  "no key update"
                );

                const [row] = yield* db
                  .update(organizations)
                  .set({ name, updatedAt: sql`now()` })
                  .where(eq(organizations.id, organizationId))
                  .returning(ORGANIZATION_COLUMNS)
                  .pipe(Effect.orDie);

                if (row === undefined) {
                  return yield* new OrganizationNotFound();
                }

                return yield* decodeOrganizationRow({ ...row, role }).pipe(
                  Effect.orDie
                );
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      updatePostalAddress: (postalAddress) =>
        Effect.gen(function* updatePostalAddress() {
          const organizationId = yield* currentOrganizationId;
          const role = yield* currentRole;

          const [row] = yield* db
            .update(organizations)
            .set({ postalAddress, updatedAt: sql`now()` })
            .where(eq(organizations.id, organizationId))
            .returning(ORGANIZATION_COLUMNS)
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new OrganizationNotFound();
          }

          return yield* decodeOrganizationRow({ ...row, role }).pipe(
            Effect.orDie
          );
        }),

      updateTrackingDomain: (trackingDomain) =>
        Effect.gen(function* updateTrackingDomain() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* updateTrackingDomainInsideTransaction() {
                // WARNING: take `no key update` directly because the UPDATE below also acquires `no key update`, preventing a `share` -> `no key update` upgrade deadlock.
                const { role } = yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "admin",
                  "no key update"
                );

                const [existing] = yield* db
                  .select({ trackingDomain: organizations.trackingDomain })
                  .from(organizations)
                  .where(eq(organizations.id, organizationId))
                  .pipe(Effect.orDie);

                if (existing === undefined) {
                  return yield* new OrganizationNotFound();
                }

                const changed =
                  trackingDomain === null ||
                  existing.trackingDomain !== trackingDomain;

                const [row] = yield* db
                  .update(organizations)
                  .set(
                    changed
                      ? {
                          trackingDomain,
                          trackingDomainLastCheck: null,
                          trackingDomainVerifiedAt: null,
                          updatedAt: sql`now()`,
                        }
                      : { trackingDomain, updatedAt: sql`now()` }
                  )
                  .where(eq(organizations.id, organizationId))
                  .returning(ORGANIZATION_COLUMNS)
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

                return yield* decodeOrganizationRow({ ...row, role }).pipe(
                  Effect.orDie
                );
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      saveTrackingDomainCheck: (expectedDomain, check) =>
        Effect.gen(function* saveTrackingDomainCheck() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          const encodedCheck = yield* encodeTrackingDomainCheck(check).pipe(
            Effect.orDie
          );

          const checkedAt = DateTime.formatIso(check.checkedAt);

          const verifiedAt =
            check.status === "verified"
              ? DateTime.toDate(check.checkedAt)
              : null;

          return yield* db
            .transaction(() =>
              Effect.gen(function* saveTrackingCheckInsideTransaction() {
                const { role } = yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "admin",
                  "no key update"
                );

                const [updated] = yield* db
                  .update(organizations)
                  .set({
                    trackingDomainLastCheck: encodedCheck,
                    trackingDomainVerifiedAt: verifiedAt,
                    updatedAt: sql`now()`,
                  })
                  .where(
                    and(
                      eq(organizations.id, organizationId),
                      eq(organizations.trackingDomain, expectedDomain),
                      sql`(${organizations.trackingDomainLastCheck} is null or (${organizations.trackingDomainLastCheck}->>'checkedAt')::timestamptz <= ${checkedAt}::timestamptz)`
                    )
                  )
                  .returning(ORGANIZATION_COLUMNS)
                  .pipe(Effect.orDie);

                if (updated !== undefined) {
                  return yield* decodeOrganizationRow({
                    ...updated,
                    role,
                  }).pipe(Effect.orDie);
                }

                const [current] = yield* db
                  .select(ORGANIZATION_COLUMNS)
                  .from(organizations)
                  .where(eq(organizations.id, organizationId))
                  .pipe(Effect.orDie);

                if (current === undefined) {
                  return yield* new OrganizationNotFound();
                }

                return yield* decodeOrganizationRow({ ...current, role }).pipe(
                  Effect.orDie
                );
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      isVerifiedTrackingDomainAllowed: (hostname) =>
        db
          .select({ id: organizations.id })
          .from(organizations)
          .where(
            and(
              eq(organizations.trackingDomain, hostname),
              isNotNull(organizations.trackingDomainVerifiedAt),
              isNull(organizations.suspendedAt)
            )
          )
          .limit(1)
          .pipe(
            Effect.map((rows) => rows.length > 0),
            Effect.orDie
          ),

      addressCheckSettings: Effect.gen(
        function* currentOrganizationAddressCheckSettings() {
          const organizationId = yield* currentOrganizationId;

          const [row] = yield* db
            .select({
              addressCheckSettings: organizations.addressCheckSettings,
            })
            .from(organizations)
            .where(eq(organizations.id, organizationId))
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new OrganizationNotFound();
          }

          return yield* decodeAddressCheckSettings(
            row.addressCheckSettings
          ).pipe(Effect.orDie);
        }
      ),

      updateAddressCheckSettings: (settings) =>
        Effect.gen(function* updateOrganizationAddressCheckSettings() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* updateSettingsInsideTransaction() {
                // WARNING: take `no key update` directly because the UPDATE below also acquires `no key update`, preventing a `share` -> `no key update` upgrade deadlock.
                yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "admin",
                  "no key update"
                );

                const [row] = yield* db
                  .update(organizations)
                  .set({
                    addressCheckSettings: {
                      disposableImport: settings.disposableImport,
                      disposableSignup: settings.disposableSignup,
                      mx: settings.mx,
                      role: settings.role,
                    },
                    updatedAt: sql`now()`,
                  })
                  .where(eq(organizations.id, organizationId))
                  .returning({
                    addressCheckSettings: organizations.addressCheckSettings,
                  })
                  .pipe(Effect.orDie);

                if (row === undefined) {
                  return yield* new OrganizationNotFound();
                }

                return yield* decodeAddressCheckSettings(
                  row.addressCheckSettings
                ).pipe(Effect.orDie);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      trackingDomain: Effect.gen(function* currentOrganizationTrackingDomain() {
        const organizationId = yield* currentOrganizationId;

        const [row] = yield* db
          .select({
            trackingDomain: organizations.trackingDomain,
            trackingDomainVerifiedAt: organizations.trackingDomainVerifiedAt,
          })
          .from(organizations)
          .where(eq(organizations.id, organizationId));

        return row === undefined
          ? Option.none()
          : Option.some({
              domain: row.trackingDomain,
              verifiedAt: toNullableUtc(row.trackingDomainVerifiedAt),
            });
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

              yield* db
                .update(automations)
                .set({ status: "paused", updatedAt: sql`now()` })
                .where(
                  and(
                    eq(automations.organizationId, organizationId),
                    eq(automations.status, "active")
                  )
                )
                .pipe(Effect.orDie);

              yield* db
                .execute(sql`
                  update automation_runs
                  set status = 'paused', updated_at = now()
                  where organization_id = ${organizationId}
                    and status in ('waiting', 'running')
                `)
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
              const { organizationName } = yield* requireActingRole(
                db,
                organizationId,
                actorId,
                "owner",
                "update"
              );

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

              // WARNING: delete high-volume child tables in bounded batches inside the locked transaction so each SQL statement stays well under statement_timeout while keeping authorization, image-key capture, and rollback atomic; `members` must remain until `DELETE FROM organizations` so `members_ensure_organization_has_owner` sees the Organization removed.
              const imageKeys = yield* deleteOrganizationRows(
                db,
                organizationId
              );

              return {
                imageKeys,
                organizationName,
                ownerEmails: owners.map((row) => row.email),
              };
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die));
      }),
    };
  })
);
