import {
  currentOrganizationId,
  currentUserId,
  McpOAuthStore,
} from "@repo/core";
import {
  BillingAccountIdSchema,
  BillingStatusSchema,
  McpGrantNotFound,
  McpOAuthCodeIdSchema,
  McpOAuthGrant,
  McpOAuthGrantIdSchema,
  McpOAuthScopes,
  newMcpOAuthCodeId,
  newMcpOAuthGrantId,
  OrganizationIdSchema,
  organizationLimitFor,
  PlanSchema,
  RoleSchema,
  UserIdSchema,
} from "@repo/domain";
import { and, desc, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import { requireActingRole } from "../helpers/require-acting-role.ts";
import {
  billingAccounts,
  mcpOAuthCodes,
  mcpOAuthTokens,
  members,
  organizations,
  users,
} from "../schema.ts";

const decodeScopes = Schema.decodeUnknownEffect(McpOAuthScopes);
const decodeBillingStatus = Schema.decodeUnknownEffect(BillingStatusSchema);
const decodeBillingPlan = Schema.decodeUnknownEffect(PlanSchema);
const decodeRole = Schema.decodeUnknownEffect(RoleSchema);
const decodeGrant = Schema.decodeUnknownEffect(McpOAuthGrant);
const decodeGrants = Schema.decodeUnknownEffect(Schema.Array(McpOAuthGrant));

const toGrantObject = (row: {
  readonly accessTokenExpiresAt: Date;
  readonly clientHost: string;
  readonly clientId: string;
  readonly clientName: string;
  readonly createdAt: Date;
  readonly id: string;
  readonly lastUsedAt: Date | null;
  readonly refreshTokenExpiresAt: Date;
  readonly revokedAt: Date | null;
  readonly scopes: readonly string[];
  readonly userEmail: string | null;
  readonly userId: string;
}) => ({
  accessTokenExpiresAt: DateTime.fromDateUnsafe(row.accessTokenExpiresAt),
  clientHost: row.clientHost,
  clientId: row.clientId,
  clientName: row.clientName,
  createdAt: DateTime.fromDateUnsafe(row.createdAt),
  id: row.id,
  lastUsedAt:
    row.lastUsedAt === null ? null : DateTime.fromDateUnsafe(row.lastUsedAt),
  refreshTokenExpiresAt: DateTime.fromDateUnsafe(row.refreshTokenExpiresAt),
  revokedAt:
    row.revokedAt === null ? null : DateTime.fromDateUnsafe(row.revokedAt),
  scopes: row.scopes,
  userEmail: row.userEmail,
  userId: row.userId,
});

/** Postgres implementation of `McpOAuthStore` (ADR 0044). */
export const McpOAuthStoreLive = Layer.effect(
  McpOAuthStore,
  Effect.gen(function* mcpOAuthRepository() {
    const db = yield* Database;
    const random = yield* SecureRandom.SecureRandom;
    const withRandom = Effect.provideService(SecureRandom.SecureRandom, random);

    return {
      consumeAuthorizationCode: (input) =>
        Effect.gen(function* consumeCode() {
          const nowDate = DateTime.toDateUtc(input.now);

          const [row] = yield* db
            .update(mcpOAuthCodes)
            .set({ usedAt: nowDate })
            .where(
              and(
                eq(mcpOAuthCodes.codeHash, input.codeHash),
                eq(mcpOAuthCodes.clientId, input.clientId),
                eq(mcpOAuthCodes.redirectUri, input.redirectUri),
                eq(mcpOAuthCodes.codeChallenge, input.codeChallenge),
                isNull(mcpOAuthCodes.usedAt),
                gt(mcpOAuthCodes.expiresAt, nowDate)
              )
            )
            .returning({
              clientHost: mcpOAuthCodes.clientHost,
              clientId: mcpOAuthCodes.clientId,
              clientName: mcpOAuthCodes.clientName,
              codeChallenge: mcpOAuthCodes.codeChallenge,
              id: mcpOAuthCodes.id,
              organizationId: mcpOAuthCodes.organizationId,
              redirectUri: mcpOAuthCodes.redirectUri,
              scopes: mcpOAuthCodes.scopes,
              userId: mcpOAuthCodes.userId,
            })
            .pipe(Effect.orDie);

          if (row === undefined) {
            return Option.none();
          }

          const [membership] = yield* db
            .select({
              suspendedAt: organizations.suspendedAt,
            })
            .from(members)
            .innerJoin(
              organizations,
              eq(organizations.id, members.organizationId)
            )
            .innerJoin(users, eq(users.id, members.userId))
            .where(
              and(
                eq(members.organizationId, row.organizationId),
                eq(members.userId, row.userId),
                isNull(organizations.deletingAt),
                isNull(organizations.suspendedAt),
                or(
                  eq(organizations.requireTwoFactor, false),
                  eq(users.twoFactorEnabled, true)
                )
              )
            )
            .limit(1)
            .pipe(Effect.orDie);

          if (membership === undefined) {
            return Option.none();
          }

          const scopes = yield* decodeScopes(row.scopes).pipe(Effect.orDie);

          return Option.some({
            clientHost: row.clientHost,
            clientId: row.clientId,
            clientName: row.clientName,
            codeChallenge: row.codeChallenge,
            id: McpOAuthCodeIdSchema.make(row.id),
            organizationId: OrganizationIdSchema.make(row.organizationId),
            redirectUri: row.redirectUri,
            scopes,
            userId: UserIdSchema.make(row.userId),
          });
        }),

      createAuthorizationCode: (input) =>
        Effect.gen(function* insertAuthorizationCode() {
          const id = yield* withRandom(newMcpOAuthCodeId);

          yield* db
            .insert(mcpOAuthCodes)
            .values({
              clientHost: input.clientHost,
              clientId: input.clientId,
              clientName: input.clientName,
              codeChallenge: input.codeChallenge,
              codeHash: input.codeHash,
              expiresAt: DateTime.toDateUtc(input.expiresAt),
              id,
              organizationId: input.organizationId,
              redirectUri: input.redirectUri,
              scopes: [...input.scopes],
              userId: input.userId,
            })
            .pipe(Effect.orDie);

          return id;
        }),

      createTokenGrant: (input) =>
        Effect.gen(function* insertTokenGrant() {
          const id = yield* withRandom(newMcpOAuthGrantId);

          yield* db
            .insert(mcpOAuthTokens)
            .values({
              accessTokenExpiresAt: DateTime.toDateUtc(
                input.accessTokenExpiresAt
              ),
              accessTokenHash: input.accessTokenHash,
              clientHost: input.clientHost,
              clientId: input.clientId,
              clientName: input.clientName,
              id,
              organizationId: input.organizationId,
              refreshTokenExpiresAt: DateTime.toDateUtc(
                input.refreshTokenExpiresAt
              ),
              refreshTokenHash: input.refreshTokenHash,
              scopes: [...input.scopes],
              userId: input.userId,
            })
            .pipe(Effect.orDie);

          return id;
        }),

      exchangeAuthorizationCodeForGrant: (input) =>
        Effect.gen(function* exchangeCodeAtomically() {
          const nowDate = DateTime.toDateUtc(input.now);
          const grantId = yield* withRandom(newMcpOAuthGrantId);

          return yield* db
            .transaction(() =>
              Effect.gen(function* exchangeCodeInTx() {
                const [candidate] = yield* db
                  .select({
                    organizationId: mcpOAuthCodes.organizationId,
                    userId: mcpOAuthCodes.userId,
                  })
                  .from(mcpOAuthCodes)
                  .where(
                    and(
                      eq(mcpOAuthCodes.codeHash, input.codeHash),
                      eq(mcpOAuthCodes.clientId, input.clientId),
                      eq(mcpOAuthCodes.redirectUri, input.redirectUri),
                      eq(mcpOAuthCodes.codeChallenge, input.codeChallenge),
                      isNull(mcpOAuthCodes.usedAt),
                      gt(mcpOAuthCodes.expiresAt, nowDate)
                    )
                  )
                  .limit(1)
                  .pipe(Effect.orDie);

                if (candidate === undefined) {
                  return Option.none();
                }

                // WARNING: lock `organizations` FOR SHARE first (parent-first, serializing with `MembersLive.remove`/`leave` and `OrganizationTransfersLive.accept` FOR NO KEY UPDATE), then lock `members` FOR KEY SHARE and `users` FOR SHARE, then burn `mcp_oauth_codes.used_at` before eligibility checks so rejected codes cannot be replayed if suspension or 2FA temporarily clears (S15-1).
                const [org] = yield* db
                  .select({
                    deletingAt: organizations.deletingAt,
                    id: organizations.id,
                    requireTwoFactor: organizations.requireTwoFactor,
                    suspendedAt: organizations.suspendedAt,
                  })
                  .from(organizations)
                  .where(eq(organizations.id, candidate.organizationId))
                  .for("share")
                  .pipe(Effect.orDie);

                const [membership] = yield* db
                  .select({
                    id: members.id,
                  })
                  .from(members)
                  .where(
                    and(
                      eq(members.organizationId, candidate.organizationId),
                      eq(members.userId, candidate.userId)
                    )
                  )
                  .for("key share")
                  .limit(1)
                  .pipe(Effect.orDie);

                const [user] = yield* db
                  .select({
                    twoFactorEnabled: users.twoFactorEnabled,
                  })
                  .from(users)
                  .where(eq(users.id, candidate.userId))
                  .for("share")
                  .limit(1)
                  .pipe(Effect.orDie);

                const [row] = yield* db
                  .update(mcpOAuthCodes)
                  .set({ usedAt: nowDate })
                  .where(
                    and(
                      eq(mcpOAuthCodes.codeHash, input.codeHash),
                      eq(
                        mcpOAuthCodes.organizationId,
                        candidate.organizationId
                      ),
                      eq(mcpOAuthCodes.userId, candidate.userId),
                      eq(mcpOAuthCodes.clientId, input.clientId),
                      eq(mcpOAuthCodes.redirectUri, input.redirectUri),
                      eq(mcpOAuthCodes.codeChallenge, input.codeChallenge),
                      isNull(mcpOAuthCodes.usedAt),
                      gt(mcpOAuthCodes.expiresAt, nowDate)
                    )
                  )
                  .returning({
                    clientHost: mcpOAuthCodes.clientHost,
                    clientId: mcpOAuthCodes.clientId,
                    clientName: mcpOAuthCodes.clientName,
                    codeChallenge: mcpOAuthCodes.codeChallenge,
                    id: mcpOAuthCodes.id,
                    organizationId: mcpOAuthCodes.organizationId,
                    redirectUri: mcpOAuthCodes.redirectUri,
                    scopes: mcpOAuthCodes.scopes,
                    userId: mcpOAuthCodes.userId,
                  })
                  .pipe(Effect.orDie);

                if (
                  row === undefined ||
                  org === undefined ||
                  org.deletingAt !== null ||
                  org.suspendedAt !== null ||
                  membership === undefined ||
                  user === undefined ||
                  (org.requireTwoFactor && !user.twoFactorEnabled)
                ) {
                  return Option.none();
                }

                const scopes = yield* decodeScopes(row.scopes).pipe(
                  Effect.orDie
                );

                yield* db
                  .insert(mcpOAuthTokens)
                  .values({
                    accessTokenExpiresAt: DateTime.toDateUtc(
                      input.accessTokenExpiresAt
                    ),
                    accessTokenHash: input.accessTokenHash,
                    clientHost: row.clientHost,
                    clientId: row.clientId,
                    clientName: row.clientName,
                    id: grantId,
                    organizationId: row.organizationId,
                    refreshTokenExpiresAt: DateTime.toDateUtc(
                      input.refreshTokenExpiresAt
                    ),
                    refreshTokenHash: input.refreshTokenHash,
                    scopes: [...scopes],
                    userId: row.userId,
                  })
                  .pipe(Effect.orDie);

                return Option.some({
                  clientHost: row.clientHost,
                  clientId: row.clientId,
                  clientName: row.clientName,
                  codeChallenge: row.codeChallenge,
                  id: McpOAuthCodeIdSchema.make(row.id),
                  organizationId: OrganizationIdSchema.make(row.organizationId),
                  redirectUri: row.redirectUri,
                  scopes,
                  userId: UserIdSchema.make(row.userId),
                });
              })
            )
            .pipe(Effect.orDie);
        }),

      findActiveGrantByAccessTokenHash: (accessTokenHash, now) =>
        Effect.gen(function* findActiveGrant() {
          const nowDate = DateTime.toDateUtc(now);

          const [row] = yield* db
            .select({
              billingAccountId: organizations.billingAccountId,
              billingExtraOrganizations: billingAccounts.extraOrganizations,
              billingId: billingAccounts.id,
              billingPlan: billingAccounts.plan,
              billingStatus: billingAccounts.status,
              clientHost: mcpOAuthTokens.clientHost,
              clientId: mcpOAuthTokens.clientId,
              clientName: mcpOAuthTokens.clientName,
              id: mcpOAuthTokens.id,
              memberRole: members.role,
              organizationId: mcpOAuthTokens.organizationId,
              organizationName: organizations.name,
              rankIndex: sql<number>`case when ${billingAccounts.id} is null or ${billingAccounts.status} in ('read_only', 'trialing', 'beta') then 0 else (
                select count(*)::int
                from organizations as sibling
                where sibling.billing_account_id = ${organizations.billingAccountId}
                  and (sibling.created_at, sibling.id) < (${organizations.createdAt}, ${organizations.id})
              ) end`,
              requireTwoFactor: organizations.requireTwoFactor,
              scopes: mcpOAuthTokens.scopes,
              suspendedAt: organizations.suspendedAt,
              twoFactorEnabled: users.twoFactorEnabled,
              userId: mcpOAuthTokens.userId,
            })
            .from(mcpOAuthTokens)
            .innerJoin(users, eq(users.id, mcpOAuthTokens.userId))
            .innerJoin(
              members,
              and(
                eq(members.organizationId, mcpOAuthTokens.organizationId),
                eq(members.userId, mcpOAuthTokens.userId)
              )
            )
            .innerJoin(
              organizations,
              eq(organizations.id, mcpOAuthTokens.organizationId)
            )
            .leftJoin(
              billingAccounts,
              eq(billingAccounts.id, organizations.billingAccountId)
            )
            .where(
              and(
                eq(mcpOAuthTokens.accessTokenHash, accessTokenHash),
                isNull(mcpOAuthTokens.revokedAt),
                gt(mcpOAuthTokens.accessTokenExpiresAt, nowDate),
                isNull(organizations.deletingAt)
              )
            )
            .limit(1)
            .pipe(Effect.orDie);

          if (row === undefined) {
            return Option.none();
          }

          const scopes = yield* decodeScopes(row.scopes).pipe(Effect.orDie);
          const role = yield* decodeRole(row.memberRole).pipe(Effect.orDie);
          let billingReadOnly = false;

          if (row.billingId !== null && row.billingStatus !== null) {
            if (row.billingStatus === "read_only") {
              billingReadOnly = true;
            } else {
              const status = yield* decodeBillingStatus(row.billingStatus).pipe(
                Effect.orDie
              );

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
            billingAccountId:
              row.billingAccountId === null
                ? null
                : BillingAccountIdSchema.make(row.billingAccountId),
            billingReadOnly,
            clientHost: row.clientHost,
            clientId: row.clientId,
            clientName: row.clientName,
            id: McpOAuthGrantIdSchema.make(row.id),
            organizationId: OrganizationIdSchema.make(row.organizationId),
            organizationName: row.organizationName,
            requireTwoFactor: row.requireTwoFactor,
            role,
            scopes,
            suspended: row.suspendedAt !== null,
            twoFactorEnabled: row.twoFactorEnabled,
            userId: UserIdSchema.make(row.userId),
          });
        }),

      listOrganizationGrants: Effect.gen(function* listOrgMcpGrants() {
        const organizationId = yield* currentOrganizationId;

        const rows = yield* db
          .select({
            accessTokenExpiresAt: mcpOAuthTokens.accessTokenExpiresAt,
            clientHost: mcpOAuthTokens.clientHost,
            clientId: mcpOAuthTokens.clientId,
            clientName: mcpOAuthTokens.clientName,
            createdAt: mcpOAuthTokens.createdAt,
            id: mcpOAuthTokens.id,
            lastUsedAt: mcpOAuthTokens.lastUsedAt,
            refreshTokenExpiresAt: mcpOAuthTokens.refreshTokenExpiresAt,
            revokedAt: mcpOAuthTokens.revokedAt,
            scopes: mcpOAuthTokens.scopes,
            userEmail: users.email,
            userId: mcpOAuthTokens.userId,
          })
          .from(mcpOAuthTokens)
          .leftJoin(users, eq(users.id, mcpOAuthTokens.userId))
          .where(eq(mcpOAuthTokens.organizationId, organizationId))
          .orderBy(desc(mcpOAuthTokens.createdAt), desc(mcpOAuthTokens.id))
          .limit(100)
          .pipe(Effect.orDie);

        return yield* decodeGrants(rows.map(toGrantObject)).pipe(Effect.orDie);
      }),

      revokeByTokenHash: (tokenHash, now, clientId) => {
        const nowDate = DateTime.toDateUtc(now);

        const conditions = [
          isNull(mcpOAuthTokens.revokedAt),
          or(
            eq(mcpOAuthTokens.accessTokenHash, tokenHash),
            eq(mcpOAuthTokens.refreshTokenHash, tokenHash)
          ),
        ];

        if (clientId !== undefined && clientId !== "") {
          conditions.push(eq(mcpOAuthTokens.clientId, clientId));
        }

        return db
          .update(mcpOAuthTokens)
          .set({ revokedAt: nowDate })
          .where(and(...conditions))
          .pipe(Effect.asVoid, Effect.orDie);
      },

      revokeOrganizationGrant: (id) =>
        Effect.gen(function* revokeGrant() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;
          const nowDate = DateTime.toDateUtc(yield* DateTime.now);

          return yield* db
            .transaction(() =>
              Effect.gen(function* revokeInsideTransaction() {
                yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "admin",
                  "share"
                );

                const [revoked] = yield* db
                  .update(mcpOAuthTokens)
                  .set({ revokedAt: nowDate })
                  .where(
                    and(
                      eq(mcpOAuthTokens.organizationId, organizationId),
                      eq(mcpOAuthTokens.id, id),
                      isNull(mcpOAuthTokens.revokedAt)
                    )
                  )
                  .returning({
                    accessTokenExpiresAt: mcpOAuthTokens.accessTokenExpiresAt,
                    clientHost: mcpOAuthTokens.clientHost,
                    clientId: mcpOAuthTokens.clientId,
                    clientName: mcpOAuthTokens.clientName,
                    createdAt: mcpOAuthTokens.createdAt,
                    id: mcpOAuthTokens.id,
                    lastUsedAt: mcpOAuthTokens.lastUsedAt,
                    refreshTokenExpiresAt: mcpOAuthTokens.refreshTokenExpiresAt,
                    revokedAt: mcpOAuthTokens.revokedAt,
                    scopes: mcpOAuthTokens.scopes,
                    userId: mcpOAuthTokens.userId,
                  })
                  .pipe(Effect.orDie);

                if (revoked === undefined) {
                  return yield* new McpGrantNotFound();
                }

                const [ownerUser] = yield* db
                  .select({ email: users.email })
                  .from(users)
                  .where(eq(users.id, revoked.userId))
                  .limit(1)
                  .pipe(Effect.orDie);

                return yield* decodeGrant(
                  toGrantObject({
                    ...revoked,
                    userEmail: ownerUser?.email ?? null,
                  })
                ).pipe(Effect.orDie);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      rotateRefreshToken: (input) =>
        Effect.gen(function* rotateGrant() {
          const nowDate = DateTime.toDateUtc(input.now);

          const [row] = yield* db
            .update(mcpOAuthTokens)
            .set({
              accessTokenExpiresAt: DateTime.toDateUtc(
                input.nextAccessTokenExpiresAt
              ),
              accessTokenHash: input.nextAccessTokenHash,
              lastUsedAt: nowDate,
              previousRefreshTokenHash: input.refreshTokenHash,
              refreshTokenExpiresAt: DateTime.toDateUtc(
                input.nextRefreshTokenExpiresAt
              ),
              refreshTokenHash: input.nextRefreshTokenHash,
            })
            .where(
              and(
                eq(mcpOAuthTokens.refreshTokenHash, input.refreshTokenHash),
                eq(mcpOAuthTokens.clientId, input.clientId),
                isNull(mcpOAuthTokens.revokedAt),
                gt(mcpOAuthTokens.refreshTokenExpiresAt, nowDate),
                sql`exists (select 1 from members inner join organizations on organizations.id = members.organization_id inner join users on users.id = members.user_id where members.organization_id = ${mcpOAuthTokens.organizationId} and members.user_id = ${mcpOAuthTokens.userId} and organizations.suspended_at is null and (organizations.require_two_factor = false or users.two_factor_enabled = true))`
              )
            )
            .returning({
              clientHost: mcpOAuthTokens.clientHost,
              clientId: mcpOAuthTokens.clientId,
              clientName: mcpOAuthTokens.clientName,
              id: mcpOAuthTokens.id,
              organizationId: mcpOAuthTokens.organizationId,
              scopes: mcpOAuthTokens.scopes,
              userId: mcpOAuthTokens.userId,
            })
            .pipe(Effect.orDie);

          if (row === undefined) {
            yield* db
              .update(mcpOAuthTokens)
              .set({ revokedAt: nowDate })
              .where(
                and(
                  eq(
                    mcpOAuthTokens.previousRefreshTokenHash,
                    input.refreshTokenHash
                  ),
                  eq(mcpOAuthTokens.clientId, input.clientId),
                  isNull(mcpOAuthTokens.revokedAt)
                )
              )
              .pipe(Effect.asVoid, Effect.orDie);

            return Option.none();
          }

          const scopes = yield* decodeScopes(row.scopes).pipe(Effect.orDie);

          return Option.some({
            clientHost: row.clientHost,
            clientId: row.clientId,
            clientName: row.clientName,
            id: McpOAuthGrantIdSchema.make(row.id),
            organizationId: OrganizationIdSchema.make(row.organizationId),
            scopes,
            userId: UserIdSchema.make(row.userId),
          });
        }),

      touchGrantLastUsed: (id, at) => {
        const timestamp = DateTime.toDateUtc(at);

        return db
          .update(mcpOAuthTokens)
          .set({ lastUsedAt: timestamp })
          .where(
            and(
              eq(mcpOAuthTokens.id, id),
              or(
                isNull(mcpOAuthTokens.lastUsedAt),
                lt(mcpOAuthTokens.lastUsedAt, timestamp)
              )
            )
          )
          .pipe(Effect.asVoid, Effect.orDie);
      },
    };
  })
);
