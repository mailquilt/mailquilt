import { PgClient } from "@effect/sql-pg";
import { assert, describe, it as vitestIt, layer } from "@effect/vitest";
import { ApiKeys, pruneExpiredRateLimits, RateLimiter } from "@repo/core";
import { emptyDatabase, PostgresLive } from "@repo/db/testing";
import { newApiKeyId, newOrganizationId, UserIdSchema } from "@repo/domain";
import {
  Clock,
  ConfigProvider,
  DateTime,
  Duration,
  Effect,
  Exit,
  Layer,
  Redacted,
} from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";

import { migrateOnBoot } from "../src/migrate.ts";
import {
  DEFAULT_DATABASE_POOL_MAX,
  DEFAULT_DATABASE_POOL_MIN,
  MAX_DATABASE_POOL_MAX,
  MAX_DATABASE_POOL_MIN,
  MIN_DATABASE_POOL_MAX,
  MIN_DATABASE_POOL_MIN,
  PostgresPortsLive,
  readDatabasePoolConfig,
} from "../src/postgres.ts";

const TEST_ENCRYPTION_KEYS = "1:BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=";

const envFor = (url: string, extraEnv?: Record<string, string>) =>
  ConfigProvider.layer(
    ConfigProvider.fromEnv({
      env: {
        DATABASE_URL: url,
        ENCRYPTION_KEYS: TEST_ENCRYPTION_KEYS,
        ...extraEnv,
      },
    })
  );

const setRoleStatementTimeout = (url: string, timeout: string) =>
  Effect.gen(function* updateTimeout() {
    const sql = yield* SqlClient.SqlClient;

    yield* sql.unsafe(
      `do $$ begin execute format('alter role %I in database %I set statement_timeout = %L', current_user, current_database(), '${timeout}'); end $$`
    );
  }).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(url) })));

const readPoolConfigWith = (env: Record<string, string>) =>
  readDatabasePoolConfig.pipe(
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })))
  );

describe("Postgres pool configuration", () => {
  vitestIt.effect(
    "validates DATABASE_POOL_MAX and DATABASE_POOL_MIN at startup with fail-fast errors",
    () =>
      Effect.gen(function* validatesPoolConfig() {
        assert.deepStrictEqual(yield* readPoolConfigWith({}), {
          maxConnections: DEFAULT_DATABASE_POOL_MAX,
          minConnections: DEFAULT_DATABASE_POOL_MIN,
        });

        assert.deepStrictEqual(
          yield* readPoolConfigWith({
            DATABASE_POOL_MAX: " ",
            DATABASE_POOL_MIN: "",
          }),
          {
            maxConnections: DEFAULT_DATABASE_POOL_MAX,
            minConnections: DEFAULT_DATABASE_POOL_MIN,
          }
        );

        assert.deepStrictEqual(
          yield* readPoolConfigWith({
            DATABASE_POOL_MAX: String(MIN_DATABASE_POOL_MAX),
            DATABASE_POOL_MIN: String(MIN_DATABASE_POOL_MIN),
          }),
          {
            maxConnections: MIN_DATABASE_POOL_MAX,
            minConnections: MIN_DATABASE_POOL_MIN,
          }
        );

        assert.deepStrictEqual(
          yield* readPoolConfigWith({
            DATABASE_POOL_MAX: String(MAX_DATABASE_POOL_MAX),
            DATABASE_POOL_MIN: String(MAX_DATABASE_POOL_MIN),
          }),
          {
            maxConnections: MAX_DATABASE_POOL_MAX,
            minConnections: MAX_DATABASE_POOL_MIN,
          }
        );

        assert.deepStrictEqual(
          yield* readPoolConfigWith({
            DATABASE_POOL_MAX: "10",
            DATABASE_POOL_MIN: "10",
          }),
          {
            maxConnections: 10,
            minConnections: 10,
          }
        );

        for (const badMax of ["0", "1", "201", "-2", "10.5", "05", "abc"]) {
          const exit = yield* readPoolConfigWith({
            DATABASE_POOL_MAX: badMax,
          }).pipe(Effect.exit);

          assert.isTrue(
            Exit.isFailure(exit),
            `Expected DATABASE_POOL_MAX=${badMax} to fail`
          );
        }

        for (const badMin of ["-1", "51", "1.5", "02", "abc"]) {
          const exit = yield* readPoolConfigWith({
            DATABASE_POOL_MIN: badMin,
          }).pipe(Effect.exit);

          assert.isTrue(
            Exit.isFailure(exit),
            `Expected DATABASE_POOL_MIN=${badMin} to fail`
          );
        }

        const minExceedsMaxExit = yield* readPoolConfigWith({
          DATABASE_POOL_MAX: "4",
          DATABASE_POOL_MIN: "5",
        }).pipe(Effect.exit);

        assert.isTrue(Exit.isFailure(minExceedsMaxExit));

        const layerExit = yield* Layer.build(
          PostgresPortsLive.pipe(
            Layer.provide(
              envFor("postgres://invalid:invalid@127.0.0.1:1/db", {
                DATABASE_POOL_MAX: "4",
                DATABASE_POOL_MIN: "5",
              })
            )
          )
        ).pipe(Effect.scoped, Effect.exit);

        assert.isTrue(Exit.isFailure(layerExit));
      })
  );
});

layer(PostgresLive, { timeout: "2 minutes" })("Node Postgres ports", (it) => {
  it.effect(
    "applies configured pool sizing and the 30s statement_timeout after booting, cancelling queries past the role timeout",
    () =>
      Effect.gen(function* queryTimesOutOnNode() {
        const url = yield* emptyDatabase;
        const env = envFor(url);

        yield* migrateOnBoot.pipe(Effect.provide(env));

        const { defaultStats, migratedTimeout } = yield* Effect.gen(
          function* readDefaults() {
            const pg = yield* PgClient.PgClient;
            const sql = yield* SqlClient.SqlClient;

            const [setting] = yield* sql<{
              readonly statement_timeout: string;
            }>`show statement_timeout`;

            return {
              defaultStats: yield* pg.poolStats,
              migratedTimeout: setting?.statement_timeout,
            };
          }
        ).pipe(Effect.provide(PostgresPortsLive.pipe(Layer.provide(env))));

        assert.strictEqual(migratedTimeout, "30s");
        assert.strictEqual(defaultStats.max, DEFAULT_DATABASE_POOL_MAX);
        assert.strictEqual(defaultStats.min, DEFAULT_DATABASE_POOL_MIN);

        const customStats = yield* Effect.gen(function* readCustomPool() {
          const pg = yield* PgClient.PgClient;

          return yield* pg.poolStats;
        }).pipe(
          Effect.provide(
            PostgresPortsLive.pipe(
              Layer.provide(
                envFor(url, {
                  DATABASE_POOL_MAX: "12",
                  DATABASE_POOL_MIN: "3",
                })
              )
            )
          )
        );

        assert.strictEqual(customStats.max, 12);
        assert.strictEqual(customStats.min, 3);

        yield* setRoleStatementTimeout(url, "250ms");

        const error = yield* Effect.gen(function* runSlowQuery() {
          const sql = yield* SqlClient.SqlClient;

          return yield* sql`select pg_sleep(0.6)`.pipe(Effect.flip);
        }).pipe(Effect.provide(PostgresPortsLive.pipe(Layer.provide(env))));

        assert.strictEqual(error._tag, "SqlError");
        assert.strictEqual(error.reason._tag, "StatementTimeoutError");
      }),
    // oxlint-disable-next-line landmines-testing/no-flake-masking -- creates a fresh database, runs all migrations, and tests statement_timeout against real Postgres.
    30_000
  );

  it.effect(
    "supports RATE_LIMITER_BACKEND=memory with zero DB writes, prunes expired Postgres rate limits, and flushes coalesced API-key last_used_at updates on shutdown",
    () =>
      Effect.gen(function* verifyRateLimiterAndBatchedApiKeys() {
        const url = yield* emptyDatabase;
        const env = envFor(url);

        yield* migrateOnBoot.pipe(Effect.provide(env));

        const memoryCounts = yield* Effect.gen(function* runMemoryLimiter() {
          const limiter = yield* RateLimiter;
          const sql = yield* SqlClient.SqlClient;
          const rule = { max: 1, window: Duration.seconds(60) };

          const first = yield* limiter.consume("mem:key", rule);
          const second = yield* limiter.consume("mem:key", rule);

          const [row] = yield* sql<{ readonly count: number }>`
            select count(*)::int as count from rate_limits
          `;

          return {
            dbRows: row?.count ?? -1,
            firstAllowed: first.allowed,
            secondAllowed: second.allowed,
          };
        }).pipe(
          Effect.provide(
            PostgresPortsLive.pipe(
              Layer.provide(envFor(url, { RATE_LIMITER_BACKEND: "memory" }))
            )
          )
        );

        assert.isTrue(memoryCounts.firstAllowed);
        assert.isFalse(memoryCounts.secondAllowed);
        assert.strictEqual(memoryCounts.dbRows, 0);

        const seeded = yield* Effect.gen(function* seedApiKeyAndRateLimits() {
          const sql = yield* SqlClient.SqlClient;
          const orgId = yield* newOrganizationId;
          const keyId = yield* newApiKeyId;
          const userId = UserIdSchema.make("usr_batched_api_key_test");

          yield* sql`
            insert into users (id, name, email, email_verified)
            values (${userId}, 'Grace', 'grace@example.com', true)
          `;
          yield* sql`
            insert into organizations (id, name)
            values (${orgId}, 'Acme')
          `;
          yield* sql`
            insert into api_keys (id, organization_id, name, prefix, token_hash, scopes, created_by_user_id)
            values (${keyId}, ${orgId}, 'Batched', 'mq_test', 'hash_batched_1', array['contacts:read']::text[], ${userId})
          `;
          const nowMs = yield* Clock.currentTimeMillis;
          const expiredAt = new Date(nowMs - 5 * 60 * 1000).toISOString();
          const activeAt = new Date(nowMs + 5 * 60 * 1000).toISOString();

          yield* sql`
            insert into rate_limits (key, count, reset_at)
            values
              ('expired:1', 5, ${expiredAt}::timestamptz),
              ('active:1', 2, ${activeAt}::timestamptz)
          `;

          return { keyId };
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              PgClient.layer({ url: Redacted.make(url) }),
              SecureRandom.layerWebCrypto
            )
          )
        );

        const earlier = DateTime.makeUnsafe("2026-12-24T01:00:00.000Z");
        const later = DateTime.makeUnsafe("2026-12-24T02:00:00.000Z");

        const duringScope = yield* Effect.gen(function* touchAndPrune() {
          const apiKeys = yield* ApiKeys;
          const sql = yield* SqlClient.SqlClient;

          const pruned = yield* pruneExpiredRateLimits;

          yield* apiKeys.touchLastUsed(seeded.keyId, earlier);
          yield* apiKeys.touchLastUsed(seeded.keyId, later);
          yield* apiKeys.touchLastUsed(seeded.keyId, earlier);

          const [beforeFlush] = yield* sql<{
            readonly last_used_at: Date | null;
          }>`
            select last_used_at from api_keys where id = ${seeded.keyId}
          `;

          const remainingRateLimits = yield* sql<{ readonly key: string }>`
            select key from rate_limits order by key
          `;

          return {
            beforeFlush: beforeFlush?.last_used_at ?? null,
            pruned,
            remainingKeys: remainingRateLimits.map((row) => row.key),
          };
        }).pipe(Effect.provide(PostgresPortsLive.pipe(Layer.provide(env))));

        assert.strictEqual(duringScope.pruned, 1);
        assert.deepStrictEqual(duringScope.remainingKeys, ["active:1"]);
        assert.isNull(duringScope.beforeFlush);

        const [afterShutdownFlush] = yield* Effect.gen(
          function* verifyFlushed() {
            const sql = yield* SqlClient.SqlClient;

            return yield* sql<{ readonly last_used_at: Date | null }>`
              select last_used_at from api_keys where id = ${seeded.keyId}
            `;
          }
        ).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(url) })));

        assert.strictEqual(
          afterShutdownFlush?.last_used_at?.toISOString(),
          "2026-12-24T02:00:00.000Z"
        );
      }),
    // oxlint-disable-next-line landmines-testing/no-flake-masking -- creates a fresh database and runs full migrations before testing PostgresPortsLive shutdown flush.
    30_000
  );
});
