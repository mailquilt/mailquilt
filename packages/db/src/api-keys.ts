import { ApiKeys, currentOrganizationId, currentUserId } from "@repo/core";
import {
  ApiKey,
  ApiKeyIdSchema,
  ApiKeyNotFound,
  ApiKeyScopeSchema,
  newApiKeyId,
  OrganizationIdSchema,
} from "@repo/domain";
import { and, desc, eq, isNull, lt, or } from "drizzle-orm";
import { DateTime, Effect, Layer, Option, Schema } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "./database.ts";
import { requireActingRole } from "./require-acting-role.ts";
import { apiKeys } from "./schema.ts";

const decodeApiKey = Schema.decodeUnknownEffect(ApiKey);

const decodeApiKeys = Schema.decodeUnknownEffect(Schema.Array(ApiKey));

const decodeActiveApiKey = Schema.decodeUnknownEffect(
  Schema.Struct({
    id: ApiKeyIdSchema,
    organizationId: OrganizationIdSchema,
    scopes: Schema.Array(ApiKeyScopeSchema),
  })
);

interface ApiKeyRow {
  readonly id: string;
  readonly name: string;
  readonly prefix: string;
  readonly scopes: readonly string[];
  readonly lastUsedAt: Date | null;
  readonly revokedAt: Date | null;
  readonly createdAt: Date;
}

const toApiKey = (row: ApiKeyRow) => ({
  createdAt: DateTime.fromDateUnsafe(row.createdAt),
  id: row.id,
  lastUsedAt:
    row.lastUsedAt === null ? null : DateTime.fromDateUnsafe(row.lastUsedAt),
  name: row.name,
  prefix: row.prefix,
  revokedAt:
    row.revokedAt === null ? null : DateTime.fromDateUnsafe(row.revokedAt),
  scopes: row.scopes,
});

const apiKeyColumns = {
  createdAt: apiKeys.createdAt,
  id: apiKeys.id,
  lastUsedAt: apiKeys.lastUsedAt,
  name: apiKeys.name,
  prefix: apiKeys.prefix,
  revokedAt: apiKeys.revokedAt,
  scopes: apiKeys.scopes,
};

/** Organization API keys in Postgres, stored as SHA-256 hashes at rest. */
export const ApiKeysLive = Layer.effect(
  ApiKeys,
  Effect.gen(function* apiKeysRepository() {
    const db = yield* Database;
    const random = yield* SecureRandom.SecureRandom;
    const withRandom = Effect.provideService(SecureRandom.SecureRandom, random);

    return {
      create: ({ createdByUserId, name, prefix, scopes, tokenHash }) =>
        Effect.gen(function* createOrganizationApiKey() {
          const organizationId = yield* currentOrganizationId;
          const actorId = yield* currentUserId;
          const id = yield* withRandom(newApiKeyId);
          const now = DateTime.toDateUtc(yield* DateTime.now);

          return yield* db
            .transaction(() =>
              Effect.gen(function* createInsideTransaction() {
                yield* requireActingRole(
                  db,
                  organizationId,
                  actorId,
                  "admin",
                  "share"
                );

                const [created] = yield* db
                  .insert(apiKeys)
                  .values({
                    createdAt: now,
                    createdByUserId,
                    id,
                    name,
                    organizationId,
                    prefix,
                    scopes: [...scopes],
                    tokenHash,
                  })
                  .returning(apiKeyColumns)
                  .pipe(Effect.orDie);

                if (created === undefined) {
                  return yield* Effect.die(
                    new Error("Created API key was not returned")
                  );
                }

                return yield* decodeApiKey(toApiKey(created)).pipe(
                  Effect.orDie
                );
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      findActiveByHash: (tokenHash) =>
        Effect.gen(function* findActiveApiKeyByHash() {
          const [row] = yield* db
            .select({
              id: apiKeys.id,
              organizationId: apiKeys.organizationId,
              scopes: apiKeys.scopes,
            })
            .from(apiKeys)
            .where(
              and(eq(apiKeys.tokenHash, tokenHash), isNull(apiKeys.revokedAt))
            )
            .limit(1)
            .pipe(Effect.orDie);

          if (row === undefined) {
            return Option.none();
          }

          const decoded = yield* decodeActiveApiKey(row).pipe(Effect.orDie);

          return Option.some(decoded);
        }),

      list: Effect.gen(function* listOrganizationApiKeys() {
        const organizationId = yield* currentOrganizationId;

        const rows = yield* db
          .select(apiKeyColumns)
          .from(apiKeys)
          .where(eq(apiKeys.organizationId, organizationId))
          .orderBy(desc(apiKeys.createdAt), desc(apiKeys.id))
          .pipe(Effect.orDie);

        return yield* decodeApiKeys(rows.map(toApiKey)).pipe(Effect.orDie);
      }),

      revoke: (id) =>
        Effect.gen(function* revokeOrganizationApiKey() {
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
                  "admin",
                  "share"
                );

                const [revoked] = yield* db
                  .update(apiKeys)
                  .set({ revokedAt: now })
                  .where(
                    and(
                      eq(apiKeys.organizationId, organizationId),
                      eq(apiKeys.id, id),
                      isNull(apiKeys.revokedAt)
                    )
                  )
                  .returning(apiKeyColumns)
                  .pipe(Effect.orDie);

                if (revoked === undefined) {
                  return yield* new ApiKeyNotFound();
                }

                return yield* decodeApiKey(toApiKey(revoked)).pipe(
                  Effect.orDie
                );
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      touchLastUsed: (id, at) => {
        const timestamp = DateTime.toDateUtc(at);

        return db
          .update(apiKeys)
          .set({ lastUsedAt: timestamp })
          .where(
            and(
              eq(apiKeys.id, id),
              or(isNull(apiKeys.lastUsedAt), lt(apiKeys.lastUsedAt, timestamp))
            )
          )
          .pipe(Effect.asVoid, Effect.orDie);
      },
    };
  })
);
