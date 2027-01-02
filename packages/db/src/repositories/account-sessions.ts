import { AccountSessions } from "@repo/core";
import {
  BillingStatusSchema,
  organizationLimitFor,
  PlanSchema,
  RoleSchema,
  UserIdSchema,
} from "@repo/domain";
import { and, eq, gt, isNotNull, isNull, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Option, Schema } from "effect";

import { Database } from "../database.ts";
import {
  accounts,
  billingAccounts,
  members,
  organizations,
  sessions,
  users,
} from "../schema.ts";

const decodeRole = Schema.decodeUnknownEffect(RoleSchema);

const decodeBillingStatus = Schema.decodeUnknownEffect(BillingStatusSchema);

const decodeBillingPlan = Schema.decodeUnknownEffect(PlanSchema);

/**
 * Postgres repository for active Better Auth session lookup, step-up
 * re-authentication checks, and refreshing active sessions' `created_at`
 * timestamps.
 */
export const AccountSessionsLive = Layer.effect(
  AccountSessions,
  Effect.gen(function* accountSessionsRepository() {
    const db = yield* Database;

    return {
      findActiveByToken: (token) =>
        db
          .select({
            createdAt: sessions.createdAt,
            email: users.email,
            expiresAt: sessions.expiresAt,
            instanceAdmin: users.instanceAdmin,
            ipAddress: sessions.ipAddress,
            sessionId: sessions.id,
            token: sessions.token,
            twoFactorEnabled: users.twoFactorEnabled,
            userId: users.id,
          })
          .from(sessions)
          .innerJoin(users, eq(users.id, sessions.userId))
          .where(
            and(eq(sessions.token, token), gt(sessions.expiresAt, sql`now()`))
          )
          .limit(1)
          .pipe(
            Effect.map(([row]) =>
              row === undefined
                ? Option.none()
                : Option.some({
                    createdAt: DateTime.fromDateUnsafe(row.createdAt),
                    email: row.email,
                    expiresAt: DateTime.fromDateUnsafe(row.expiresAt),
                    instanceAdmin: row.instanceAdmin,
                    ipAddress: row.ipAddress,
                    sessionId: row.sessionId,
                    token: row.token,
                    twoFactorEnabled: row.twoFactorEnabled,
                    userId: UserIdSchema.make(row.userId),
                  })
            ),
            Effect.orDie
          ),

      findActiveByTokenForOrganization: (token, organizationId, options) =>
        Effect.gen(function* lookupSessionWithOrganizationAccess() {
          if (options?.checkBillingReadOnly) {
            const [row] = yield* db
              .select({
                billingExtraOrganizations: billingAccounts.extraOrganizations,
                billingId: billingAccounts.id,
                billingPlan: billingAccounts.plan,
                billingStatus: billingAccounts.status,
                createdAt: sessions.createdAt,
                email: users.email,
                expiresAt: sessions.expiresAt,
                instanceAdmin: users.instanceAdmin,
                ipAddress: sessions.ipAddress,
                organizationName: organizations.name,
                rankIndex: sql<number>`case when ${billingAccounts.id} is null or ${billingAccounts.status} in ('read_only', 'trialing', 'beta') then 0 else (
                  select count(*)::int
                  from organizations as sibling
                  where sibling.billing_account_id = ${organizations.billingAccountId}
                    and (sibling.created_at, sibling.id) < (${organizations.createdAt}, ${organizations.id})
                ) end`,
                requireTwoFactor: organizations.requireTwoFactor,
                role: members.role,
                sessionId: sessions.id,
                suspendedAt: organizations.suspendedAt,
                token: sessions.token,
                twoFactorEnabled: users.twoFactorEnabled,
                userId: users.id,
              })
              .from(sessions)
              .innerJoin(users, eq(users.id, sessions.userId))
              .leftJoin(
                members,
                and(
                  eq(members.userId, users.id),
                  eq(members.organizationId, organizationId)
                )
              )
              .leftJoin(
                organizations,
                and(
                  eq(organizations.id, members.organizationId),
                  isNull(organizations.deletingAt)
                )
              )
              .leftJoin(
                billingAccounts,
                eq(billingAccounts.id, organizations.billingAccountId)
              )
              .where(
                and(
                  eq(sessions.token, token),
                  gt(sessions.expiresAt, sql`now()`)
                )
              )
              .limit(1)
              .pipe(Effect.orDie);

            if (row === undefined) {
              return Option.none();
            }

            if (row.role === null || row.organizationName === null) {
              return Option.some({
                createdAt: DateTime.fromDateUnsafe(row.createdAt),
                email: row.email,
                expiresAt: DateTime.fromDateUnsafe(row.expiresAt),
                instanceAdmin: row.instanceAdmin,
                ipAddress: row.ipAddress,
                organizationAccess: {
                  billingReadOnly: false,
                  organizationId,
                  role: null,
                  suspended: false,
                },
                sessionId: row.sessionId,
                token: row.token,
                twoFactorEnabled: row.twoFactorEnabled,
                userId: UserIdSchema.make(row.userId),
              });
            }

            const role = yield* decodeRole(row.role).pipe(Effect.orDie);
            const suspended = row.suspendedAt !== null;

            let billingReadOnly = false;

            if (row.billingId !== null && row.billingStatus !== null) {
              if (row.billingStatus === "read_only") {
                billingReadOnly = true;
              } else {
                const status = yield* decodeBillingStatus(
                  row.billingStatus
                ).pipe(Effect.orDie);

                if (status !== "trialing" && status !== "beta") {
                  const plan = yield* decodeBillingPlan(row.billingPlan).pipe(
                    Effect.orDie
                  );

                  const limit = organizationLimitFor(
                    plan,
                    row.billingExtraOrganizations ?? 0,
                    status
                  );

                  billingReadOnly = Number(row.rankIndex) >= limit;
                }
              }
            }

            return Option.some({
              createdAt: DateTime.fromDateUnsafe(row.createdAt),
              email: row.email,
              expiresAt: DateTime.fromDateUnsafe(row.expiresAt),
              instanceAdmin: row.instanceAdmin,
              ipAddress: row.ipAddress,
              organizationAccess: {
                billingReadOnly,
                organizationId,
                organizationName: row.organizationName ?? undefined,
                requireTwoFactor: row.requireTwoFactor === true,
                role,
                suspended,
              },
              sessionId: row.sessionId,
              token: row.token,
              twoFactorEnabled: row.twoFactorEnabled,
              userId: UserIdSchema.make(row.userId),
            });
          }

          const [row] = yield* db
            .select({
              createdAt: sessions.createdAt,
              email: users.email,
              expiresAt: sessions.expiresAt,
              instanceAdmin: users.instanceAdmin,
              ipAddress: sessions.ipAddress,
              organizationName: organizations.name,
              requireTwoFactor: organizations.requireTwoFactor,
              role: members.role,
              sessionId: sessions.id,
              suspendedAt: organizations.suspendedAt,
              token: sessions.token,
              twoFactorEnabled: users.twoFactorEnabled,
              userId: users.id,
            })
            .from(sessions)
            .innerJoin(users, eq(users.id, sessions.userId))
            .leftJoin(
              members,
              and(
                eq(members.userId, users.id),
                eq(members.organizationId, organizationId)
              )
            )
            .leftJoin(
              organizations,
              and(
                eq(organizations.id, members.organizationId),
                isNull(organizations.deletingAt)
              )
            )
            .where(
              and(eq(sessions.token, token), gt(sessions.expiresAt, sql`now()`))
            )
            .limit(1)
            .pipe(Effect.orDie);

          if (row === undefined) {
            return Option.none();
          }

          const role =
            row.role === null || row.organizationName === null
              ? null
              : yield* decodeRole(row.role).pipe(Effect.orDie);

          return Option.some({
            createdAt: DateTime.fromDateUnsafe(row.createdAt),
            email: row.email,
            expiresAt: DateTime.fromDateUnsafe(row.expiresAt),
            instanceAdmin: row.instanceAdmin,
            ipAddress: row.ipAddress,
            organizationAccess: {
              organizationId,
              organizationName: row.organizationName ?? undefined,
              requireTwoFactor: row.requireTwoFactor === true,
              role,
              suspended: row.suspendedAt !== null,
            },
            sessionId: row.sessionId,
            token: row.token,
            twoFactorEnabled: row.twoFactorEnabled,
            userId: UserIdSchema.make(row.userId),
          });
        }),

      findCredentialPasswordHash: (userId) =>
        db
          .select({ password: accounts.password })
          .from(accounts)
          .where(
            and(
              eq(accounts.userId, userId),
              eq(accounts.providerId, "credential"),
              isNotNull(accounts.password)
            )
          )
          .limit(1)
          .pipe(
            Effect.map(([row]) =>
              row === undefined || row.password === null || row.password === ""
                ? Option.none()
                : Option.some(row.password)
            ),
            Effect.orDie
          ),

      getStepUpAuthMethods: (userId) =>
        Effect.gen(function* readStepUpAuthMethods() {
          const [rows, userRows] = yield* Effect.all([
            db
              .select({
                password: accounts.password,
                providerId: accounts.providerId,
              })
              .from(accounts)
              .where(eq(accounts.userId, userId))
              .pipe(Effect.orDie),
            db
              .select({ twoFactorEnabled: users.twoFactorEnabled })
              .from(users)
              .where(eq(users.id, userId))
              .limit(1)
              .pipe(Effect.orDie),
          ]);

          const hasPassword = rows.some(
            (row) =>
              row.providerId === "credential" &&
              row.password !== null &&
              row.password !== ""
          );

          const providers = new Set<"google" | "github">();

          for (const row of rows) {
            if (row.providerId === "google" || row.providerId === "github") {
              providers.add(row.providerId);
            }
          }

          return {
            hasPassword,
            socialProviders: [...providers].toSorted(),
            twoFactorEnabled: userRows[0]?.twoFactorEnabled === true,
          };
        }),

      refreshSessionCreatedAt: ({ now, sessionId, userId }) => {
        const nowDate = DateTime.toDateUtc(now);

        return db
          .update(sessions)
          .set({ createdAt: nowDate, updatedAt: nowDate })
          .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)))
          .returning({ id: sessions.id })
          .pipe(
            Effect.map((rows) => rows.length > 0),
            Effect.orDie
          );
      },
    };
  })
);
