import { ApiKeys, currentOrganizationId, currentUserId } from "@repo/core";
import {
  ApiKey,
  ApiKeyIdSchema,
  ApiKeyNotFound,
  ApiKeyScopeSchema,
  BillingAccountIdSchema,
  BillingStatusSchema,
  newApiKeyId,
  OrganizationIdSchema,
  organizationLimitFor,
  PlanSchema,
} from "@repo/domain";
import { and, desc, eq, isNull, lt, or, sql } from "drizzle-orm";
import {
  Cause,
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  Schedule,
  Schema,
  Semaphore,
} from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import { compareAscii } from "../helpers/compare-ascii.ts";
import { requireActingRole } from "../helpers/require-acting-role.ts";
import { apiKeys, billingAccounts, organizations } from "../schema.ts";

const DEFAULT_LAST_USED_FLUSH_INTERVAL = Duration.seconds(60);

const LAST_USED_SHUTDOWN_FLUSH_TIMEOUT = Duration.seconds(3);

const MAX_PENDING_LAST_USED_ENTRIES = 50_000;

const decodeApiKey = Schema.decodeUnknownEffect(ApiKey);

const decodeApiKeys = Schema.decodeUnknownEffect(Schema.Array(ApiKey));

const decodeActiveApiKey = Schema.decodeUnknownEffect(
  Schema.Struct({
    id: ApiKeyIdSchema,
    organizationId: OrganizationIdSchema,
    scopes: Schema.Array(ApiKeyScopeSchema),
  })
);

const decodeBillingStatus = Schema.decodeUnknownEffect(BillingStatusSchema);

const decodeBillingPlan = Schema.decodeUnknownEffect(PlanSchema);

interface ApiKeyRow {
  readonly id: string;
  readonly name: string;
  readonly prefix: string;
  readonly scopes: readonly string[];
  readonly lastUsedAt: Date | null;
  readonly revokedAt: Date | null;
  readonly createdAt: Date;
}

const toApiKey = (row: ApiKeyRow, pendingLastUsed?: Date | undefined) => {
  let effectiveLastUsed = row.lastUsedAt;

  if (
    pendingLastUsed !== undefined &&
    (effectiveLastUsed === null ||
      pendingLastUsed.getTime() > effectiveLastUsed.getTime())
  ) {
    effectiveLastUsed = pendingLastUsed;
  }

  return {
    createdAt: DateTime.fromDateUnsafe(row.createdAt),
    id: row.id,
    lastUsedAt:
      effectiveLastUsed === null
        ? null
        : DateTime.fromDateUnsafe(effectiveLastUsed),
    name: row.name,
    prefix: row.prefix,
    revokedAt:
      row.revokedAt === null ? null : DateTime.fromDateUnsafe(row.revokedAt),
    scopes: row.scopes,
  };
};

const apiKeyColumns = {
  createdAt: apiKeys.createdAt,
  id: apiKeys.id,
  lastUsedAt: apiKeys.lastUsedAt,
  name: apiKeys.name,
  prefix: apiKeys.prefix,
  revokedAt: apiKeys.revokedAt,
  scopes: apiKeys.scopes,
};

const makeApiKeysLive = (options?: {
  readonly coalesceLastUsed?: boolean | undefined;
  readonly flushInterval?: Duration.Duration | undefined;
}) => {
  const coalesceLastUsed = options?.coalesceLastUsed ?? false;

  const flushInterval =
    options?.flushInterval ?? DEFAULT_LAST_USED_FLUSH_INTERVAL;

  return Layer.effect(
    ApiKeys,
    Effect.gen(function* apiKeysRepository() {
      const db = yield* Database;
      const random = yield* SecureRandom.SecureRandom;

      const withRandom = Effect.provideService(
        SecureRandom.SecureRandom,
        random
      );

      const pendingLastUsed = new Map<string, Date>();
      const flushSemaphore = Semaphore.makeUnsafe(1);

      const LAST_USED_FLUSH_CHUNK_SIZE = 1000;

      const requeuePendingChunk = (
        chunk: readonly (readonly [string, Date])[]
      ) => {
        for (const [id, timestamp] of chunk) {
          const newer = pendingLastUsed.get(id);

          if (
            newer === undefined &&
            pendingLastUsed.size < MAX_PENDING_LAST_USED_ENTRIES
          ) {
            pendingLastUsed.set(id, timestamp);
          } else if (
            newer !== undefined &&
            timestamp.getTime() > newer.getTime()
          ) {
            pendingLastUsed.set(id, timestamp);
          }
        }
      };

      const flushPendingLastUsed = flushSemaphore.withPermits(1)(
        Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* flushApiKeyLastUsed() {
            const batch = [...pendingLastUsed.entries()].toSorted(([a], [b]) =>
              compareAscii(a, b)
            );

            pendingLastUsed.clear();

            if (batch.length === 0) {
              return;
            }

            const flushState = {
              currentChunkRequeued: false,
              nextOffset: 0,
            };

            yield* restore(
              Effect.gen(function* flushApiKeyLastUsedChunks() {
                for (
                  ;
                  flushState.nextOffset < batch.length;
                  flushState.nextOffset += LAST_USED_FLUSH_CHUNK_SIZE
                ) {
                  flushState.currentChunkRequeued = false;

                  const chunk = batch.slice(
                    flushState.nextOffset,
                    flushState.nextOffset + LAST_USED_FLUSH_CHUNK_SIZE
                  );

                  const ids = sql`array[${sql.join(
                    chunk.map(([id]) => sql`${id}`),
                    sql`, `
                  )}]::text[]`;

                  const timestamps = sql`array[${sql.join(
                    chunk.map(
                      ([, timestamp]) => sql`${timestamp.toISOString()}`
                    ),
                    sql`, `
                  )}]::timestamptz[]`;

                  yield* db
                    .execute(sql`
                      update api_keys as k
                      set last_used_at = v.last_used_at
                      from unnest(${ids}, ${timestamps}) as v(id, last_used_at)
                      where k.id = v.id
                        and (k.last_used_at is null or k.last_used_at < v.last_used_at)
                    `)
                    .pipe(
                      Effect.asVoid,
                      Effect.orDie,
                      Effect.catchCause((cause) =>
                        Cause.hasInterrupts(cause)
                          ? Effect.failCause(cause)
                          : Effect.uninterruptible(
                              Effect.sync(() => {
                                requeuePendingChunk(chunk);
                                flushState.currentChunkRequeued = true;
                              })
                            ).pipe(
                              Effect.andThen(
                                Effect.logWarning(
                                  "Failed to flush coalesced API key last_used_at updates"
                                )
                              )
                            )
                      )
                    );
                }
              })
            ).pipe(
              Effect.onInterrupt(() =>
                Effect.sync(() => {
                  requeuePendingChunk(
                    batch.slice(
                      flushState.currentChunkRequeued
                        ? flushState.nextOffset + LAST_USED_FLUSH_CHUNK_SIZE
                        : flushState.nextOffset
                    )
                  );
                })
              )
            );
          })
        )
      );

      if (coalesceLastUsed) {
        // WARNING: register the shutdown drain before forkScoped so LIFO scope close interrupts the periodic loop first (waiting for any in-flight flush to unwind) and then drains remaining timestamps.
        yield* Effect.addFinalizer(() =>
          flushPendingLastUsed.pipe(
            Effect.timeoutOption(LAST_USED_SHUTDOWN_FLUSH_TIMEOUT),
            Effect.flatMap((completed) =>
              Option.isNone(completed)
                ? Effect.logWarning(
                    "Timed out flushing coalesced API key last_used_at updates during shutdown"
                  )
                : Effect.void
            )
          )
        );

        yield* Effect.forkScoped(
          Effect.sleep(flushInterval).pipe(
            Effect.andThen(
              Effect.repeat(
                flushPendingLastUsed,
                Schedule.spaced(flushInterval)
              )
            )
          )
        );
      }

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
                billingAccountId: organizations.billingAccountId,
                billingExtraOrganizations: billingAccounts.extraOrganizations,
                billingId: billingAccounts.id,
                billingPlan: billingAccounts.plan,
                billingStatus: billingAccounts.status,
                id: apiKeys.id,
                organizationId: apiKeys.organizationId,
                rankIndex: sql<number>`case when ${billingAccounts.id} is null or ${billingAccounts.status} in ('read_only', 'trialing', 'beta') then 0 else (
                  select count(*)::int
                  from organizations as sibling
                  where sibling.billing_account_id = ${organizations.billingAccountId}
                    and (sibling.created_at, sibling.id) < (${organizations.createdAt}, ${organizations.id})
                ) end`,
                scopes: apiKeys.scopes,
                suspendedAt: organizations.suspendedAt,
              })
              .from(apiKeys)
              .innerJoin(
                organizations,
                eq(organizations.id, apiKeys.organizationId)
              )
              .leftJoin(
                billingAccounts,
                eq(billingAccounts.id, organizations.billingAccountId)
              )
              .where(
                and(
                  eq(apiKeys.tokenHash, tokenHash),
                  isNull(apiKeys.revokedAt),
                  isNull(organizations.deletingAt)
                )
              )
              .limit(1)
              .pipe(Effect.orDie);

            if (row === undefined) {
              return Option.none();
            }

            const decoded = yield* decodeActiveApiKey(row).pipe(Effect.orDie);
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
              ...decoded,
              billingAccountId:
                row.billingAccountId === null
                  ? null
                  : BillingAccountIdSchema.make(row.billingAccountId),
              billingReadOnly,
              suspended: row.suspendedAt !== null,
            });
          }),

        list: Effect.gen(function* listOrganizationApiKeys() {
          const organizationId = yield* currentOrganizationId;

          const rows = yield* db
            .select(apiKeyColumns)
            .from(apiKeys)
            .where(eq(apiKeys.organizationId, organizationId))
            .orderBy(desc(apiKeys.createdAt), desc(apiKeys.id))
            .pipe(Effect.orDie);

          return yield* decodeApiKeys(
            rows.map((row) => toApiKey(row, pendingLastUsed.get(row.id)))
          ).pipe(Effect.orDie);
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

                  return yield* decodeApiKey(
                    toApiKey(revoked, pendingLastUsed.get(revoked.id))
                  ).pipe(Effect.orDie);
                })
              )
              .pipe(Effect.catchTag("SqlError", Effect.die));
          }),

        touchLastUsed: (id, at) => {
          const timestamp = DateTime.toDateUtc(at);

          if (coalesceLastUsed) {
            return Effect.sync(() => {
              const existing = pendingLastUsed.get(id);

              if (
                existing === undefined &&
                pendingLastUsed.size < MAX_PENDING_LAST_USED_ENTRIES
              ) {
                pendingLastUsed.set(id, timestamp);
              } else if (
                existing !== undefined &&
                timestamp.getTime() > existing.getTime()
              ) {
                pendingLastUsed.set(id, timestamp);
              }
            });
          }

          return db
            .update(apiKeys)
            .set({ lastUsedAt: timestamp })
            .where(
              and(
                eq(apiKeys.id, id),
                or(
                  isNull(apiKeys.lastUsedAt),
                  lt(apiKeys.lastUsedAt, timestamp)
                )
              )
            )
            .pipe(Effect.asVoid, Effect.orDie);
        },
      };
    })
  );
};

/** Organization API keys in Postgres with immediate `last_used_at` writes (used in tests). */
export const ApiKeysLive = makeApiKeysLive({ coalesceLastUsed: false });

/** Organization API keys in Postgres with 60s coalesced batched `last_used_at` writes and clean shutdown flush. */
export const ApiKeysBatchedLive = makeApiKeysLive({ coalesceLastUsed: true });
