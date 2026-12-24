import { PgClient } from "@effect/sql-pg";
import { assert, describe, it as vitestIt, layer } from "@effect/vitest";
import {
  ApiKeys,
  asMemberOf,
  asSignedIn,
  BillingAccounts,
  ContactEventPartitions,
  DeliveryEventPartitions,
  pruneExpiredRateLimits,
  RateLimiter,
  Sessions,
  SystemMailer,
} from "@repo/core";
import { emptyDatabase, PostgresLive } from "@repo/db/testing";
import { newApiKeyId, newOrganizationId, UserIdSchema } from "@repo/domain";
import {
  Cause,
  Clock,
  ConfigProvider,
  DateTime,
  Duration,
  Effect,
  Exit,
  Layer,
  Logger,
  Option,
  Redacted,
} from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";

import {
  DEFAULT_DATABASE_POOL_MAX,
  DEFAULT_DATABASE_POOL_MIN,
  DEFAULT_DATABASE_PREPARE,
  MAX_DATABASE_POOL_MAX,
  MAX_DATABASE_POOL_MIN,
  MIN_DATABASE_POOL_MAX,
  MIN_DATABASE_POOL_MIN,
  readDatabasePoolConfig,
  resolveDirectDatabaseUrl,
  warnIfDirectUrlMissingForPooledMode,
} from "../src/database-config.ts";
import { migrateOnBoot } from "../src/migrate.ts";
import {
  BillingAccountsBatchedOverrideLive,
  makePostgresPortsLive,
  PostgresPortsLive,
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

const resolveDirectUrlWith = (env: Record<string, string>) =>
  resolveDirectDatabaseUrl.pipe(
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })))
  );

const databaseNameOf = (connectionUrl: string) =>
  Effect.gen(function* readDbName() {
    const sql = yield* SqlClient.SqlClient;

    const [row] = yield* sql<{ readonly name: string }>`
      select current_database() as name
    `;

    return row?.name ?? "";
  }).pipe(
    Effect.provide(PgClient.layer({ url: Redacted.make(connectionUrl) }))
  );

const hasTable = (connectionUrl: string, regclass: string) =>
  Effect.gen(function* checkRegclass() {
    const sql = yield* SqlClient.SqlClient;

    const [row] = yield* sql<{ readonly exists: boolean }>`
      select to_regclass(${regclass}) is not null as exists
    `;

    return row?.exists ?? false;
  }).pipe(
    Effect.provide(PgClient.layer({ url: Redacted.make(connectionUrl) }))
  );

const countAppConnections = (connectionUrl: string, applicationName: string) =>
  Effect.gen(function* countConnections() {
    const sql = yield* SqlClient.SqlClient;

    const [row] = yield* sql<{ readonly count: number }>`
      select count(*)::int as count
      from pg_stat_activity
      where datname = current_database()
        and application_name = ${applicationName}
    `;

    return row?.count ?? -1;
  }).pipe(
    Effect.provide(PgClient.layer({ url: Redacted.make(connectionUrl) }))
  );

const collectDirectUrlWarnings = (
  mode: "all" | "api" | "worker",
  env: Record<string, string>
) =>
  Effect.gen(function* collect() {
    const lines: string[] = [];

    const logger = Logger.formatJson.pipe(
      Logger.map((line) => lines.push(line))
    );

    yield* warnIfDirectUrlMissingForPooledMode(mode).pipe(
      Effect.provide(Logger.layer([logger])),
      Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })))
    );

    return lines;
  });

const seedExpiredPartitions = (connectionUrl: string) =>
  Effect.gen(function* seedPartitions() {
    const sql = yield* SqlClient.SqlClient;

    yield* sql.unsafe(`
      create table if not exists delivery_events_2020_01
      partition of delivery_events
      for values from ('2020-01-01 00:00:00+00') to ('2020-02-01 00:00:00+00')
    `);
    yield* sql.unsafe(`
      create table if not exists contact_events_2020_01
      partition of contact_events
      for values from ('2020-01-01 00:00:00+00') to ('2020-02-01 00:00:00+00')
    `);
  }).pipe(
    Effect.provide(PgClient.layer({ url: Redacted.make(connectionUrl) }))
  );

describe("Postgres pool configuration", () => {
  vitestIt.effect(
    "validates DATABASE_POOL_MAX, DATABASE_POOL_MIN, DATABASE_DIRECT_URL, and DATABASE_PREPARE at startup with fail-fast credential-free errors",
    () =>
      Effect.gen(function* validatesPoolConfig() {
        assert.deepStrictEqual(yield* readPoolConfigWith({}), {
          directUrl: Option.none(),
          maxConnections: DEFAULT_DATABASE_POOL_MAX,
          minConnections: DEFAULT_DATABASE_POOL_MIN,
          prepare: DEFAULT_DATABASE_PREPARE,
        });

        assert.deepStrictEqual(
          yield* readPoolConfigWith({
            DATABASE_DIRECT_URL: "  ",
            DATABASE_POOL_MAX: " ",
            DATABASE_POOL_MIN: "",
            DATABASE_PREPARE: "\t",
          }),
          {
            directUrl: Option.none(),
            maxConnections: DEFAULT_DATABASE_POOL_MAX,
            minConnections: DEFAULT_DATABASE_POOL_MIN,
            prepare: DEFAULT_DATABASE_PREPARE,
          }
        );

        assert.deepStrictEqual(
          yield* readPoolConfigWith({
            DATABASE_POOL_MAX: String(MIN_DATABASE_POOL_MAX),
            DATABASE_POOL_MIN: String(MIN_DATABASE_POOL_MIN),
            DATABASE_PREPARE: "false",
          }),
          {
            directUrl: Option.none(),
            maxConnections: MIN_DATABASE_POOL_MAX,
            minConnections: MIN_DATABASE_POOL_MIN,
            prepare: false,
          }
        );

        assert.deepStrictEqual(
          yield* readPoolConfigWith({
            DATABASE_POOL_MAX: String(MAX_DATABASE_POOL_MAX),
            DATABASE_POOL_MIN: String(MAX_DATABASE_POOL_MIN),
            DATABASE_PREPARE: "0",
          }),
          {
            directUrl: Option.none(),
            maxConnections: MAX_DATABASE_POOL_MAX,
            minConnections: MAX_DATABASE_POOL_MIN,
            prepare: false,
          }
        );

        const withDirect = yield* readPoolConfigWith({
          DATABASE_DIRECT_URL:
            "  postgresql://mailquilt:p%40ss@db.internal:5432/mailquilt?sslmode=require  ",
          DATABASE_POOL_MAX: "10",
          DATABASE_POOL_MIN: "10",
          DATABASE_PREPARE: "1",
        });

        assert.strictEqual(withDirect.maxConnections, 10);
        assert.strictEqual(withDirect.minConnections, 10);
        assert.strictEqual(withDirect.prepare, true);
        assert.isTrue(Option.isSome(withDirect.directUrl));
        assert.strictEqual(
          withDirect.directUrl.pipe(
            Option.map(Redacted.value),
            Option.getOrUndefined
          ),
          "postgresql://mailquilt:p%40ss@db.internal:5432/mailquilt?sslmode=require"
        );

        assert.strictEqual(
          Redacted.value(
            yield* resolveDirectUrlWith({
              DATABASE_URL: "postgres://u:p@pgbouncer:6432/mailquilt",
            })
          ),
          "postgres://u:p@pgbouncer:6432/mailquilt"
        );

        assert.strictEqual(
          Redacted.value(
            yield* resolveDirectUrlWith({
              DATABASE_DIRECT_URL: "   ",
              DATABASE_URL: "postgres://u:p@pgbouncer:6432/mailquilt",
            })
          ),
          "postgres://u:p@pgbouncer:6432/mailquilt"
        );

        assert.strictEqual(
          Redacted.value(
            yield* resolveDirectUrlWith({
              DATABASE_DIRECT_URL: "postgres://u:p@postgres:5432/mailquilt",
              DATABASE_URL: "postgres://u:p@pgbouncer:6432/mailquilt",
            })
          ),
          "postgres://u:p@postgres:5432/mailquilt"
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

        for (const badPrepare of ["yes", "no", "off", "2"]) {
          const exit = yield* readPoolConfigWith({
            DATABASE_PREPARE: badPrepare,
          }).pipe(Effect.exit);

          assert.isTrue(
            Exit.isFailure(exit),
            `Expected DATABASE_PREPARE=${badPrepare} to fail`
          );
        }

        const secret = "s3cr3t_direct_pw";

        for (const badDirectUrl of [
          `http://mailquilt:${secret}@postgres:5432/mailquilt`,
          `redis://default:${secret}@valkey:6379`,
          "postgres:///mailquilt",
          `postgres://mailquilt:${secret}@postgres:5432/mailquilt extra`,
          `postgres://mailquilt:${secret}@post\tgres:5432/mailquilt`,
          `postgres://mailquilt:${secret}%ZZ@postgres:5432/mailquilt`,
          `postgres://mailquilt:${secret}@postgres:99999/mailquilt`,
          `not-a-url-${secret}`,
        ]) {
          const exit = yield* readPoolConfigWith({
            DATABASE_DIRECT_URL: badDirectUrl,
          }).pipe(Effect.exit);

          assert.isTrue(
            Exit.isFailure(exit),
            `Expected DATABASE_DIRECT_URL=${badDirectUrl} to fail`
          );

          if (Exit.isFailure(exit)) {
            assert.notInclude(Cause.pretty(exit.cause), secret);
          }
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

  it.effect(
    "disables named prepared statements on Postgres when DATABASE_PREPARE=false",
    () =>
      Effect.gen(function* verifyPrepareToggle() {
        const url = yield* emptyDatabase;

        yield* migrateOnBoot.pipe(Effect.provide(envFor(url)));

        const runAndCountPrepared = (prepareEnv: string) =>
          Effect.gen(function* queryAndInspect() {
            const pg = yield* PgClient.PgClient;
            const sql = yield* SqlClient.SqlClient;

            const result = yield* sql.withTransaction(
              Effect.gen(function* runInSingleSession() {
                const [first] = yield* sql<{ readonly value: number }>`
                  select ${41}::int + 1 as value
                `;

                const [second] = yield* sql<{ readonly value: number }>`
                  select ${41}::int + 1 as value
                `;

                const prepared = yield* sql.unsafe<{ readonly name: string }>(
                  "select name from pg_prepared_statements"
                );

                return {
                  first: first?.value,
                  preparedCount: prepared.length,
                  second: second?.value,
                };
              })
            );

            return {
              ...result,
              prepareConfig: pg.config.prepare,
              preparedStatementCacheSize: pg.config.preparedStatementCacheSize,
            };
          }).pipe(
            Effect.provide(
              PostgresPortsLive.pipe(
                Layer.provide(envFor(url, { DATABASE_PREPARE: prepareEnv }))
              )
            )
          );

        const unprepared = yield* runAndCountPrepared("false");

        assert.strictEqual(unprepared.prepareConfig, false);
        assert.isUndefined(unprepared.preparedStatementCacheSize);
        assert.strictEqual(unprepared.first, 42);
        assert.strictEqual(unprepared.second, 42);
        assert.strictEqual(unprepared.preparedCount, 0);

        const prepared = yield* runAndCountPrepared("true");

        assert.strictEqual(prepared.prepareConfig, true);
        assert.strictEqual(prepared.preparedStatementCacheSize, 512);
        assert.strictEqual(prepared.first, 42);
        assert.strictEqual(prepared.second, 42);
        assert.isAbove(prepared.preparedCount, 0);
      }),
    // oxlint-disable-next-line landmines-testing/no-flake-masking -- creates a fresh database, migrates, and inspects pg_prepared_statements on real Postgres.
    30_000
  );

  it.effect(
    "routes migrateOnBoot and worker partition maintenance through DATABASE_DIRECT_URL while skipping the extra partition pool in api mode",
    () =>
      Effect.gen(function* verifyDirectUrlRouting() {
        const pooledUrl = yield* emptyDatabase;
        const directUrl = yield* emptyDatabase;

        yield* migrateOnBoot.pipe(
          Effect.provide(envFor(pooledUrl, { DATABASE_DIRECT_URL: directUrl }))
        );

        assert.isTrue(yield* hasTable(directUrl, "public.organizations"));
        assert.isTrue(yield* hasTable(directUrl, "pgboss.job"));
        assert.isFalse(yield* hasTable(pooledUrl, "public.organizations"));
        assert.isFalse(yield* hasTable(pooledUrl, "pgboss.job"));

        yield* migrateOnBoot.pipe(
          Effect.provide(envFor(pooledUrl, { DATABASE_DIRECT_URL: "" }))
        );

        assert.isTrue(yield* hasTable(pooledUrl, "public.organizations"));
        assert.isTrue(yield* hasTable(pooledUrl, "pgboss.job"));

        yield* seedExpiredPartitions(pooledUrl);
        yield* seedExpiredPartitions(directUrl);

        const pooledDbName = yield* databaseNameOf(pooledUrl);

        const workerOutcome = yield* Effect.gen(
          function* runWorkerPartitions() {
            const pg = yield* PgClient.PgClient;
            const sql = yield* SqlClient.SqlClient;
            const deliveryPartitions = yield* DeliveryEventPartitions;
            const contactPartitions = yield* ContactEventPartitions;

            const [activeDb] = yield* sql<{ readonly name: string }>`
              select current_database() as name
            `;

            const droppedDelivery = yield* deliveryPartitions.dropOlderThan(1);
            const droppedContact = yield* contactPartitions.dropOlderThan(1);

            yield* deliveryPartitions.createAhead(6);
            yield* contactPartitions.createAhead(6);

            const partitionPoolConnections = yield* countAppConnections(
              directUrl,
              "mailquilt-partitions"
            );

            return {
              activeDbName: activeDb?.name ?? "",
              droppedContact,
              droppedDelivery,
              partitionPoolConnections,
              prepareConfig: pg.config.prepare,
            };
          }
        ).pipe(
          Effect.provide(
            makePostgresPortsLive({ queueEnqueueOnly: false }).pipe(
              Layer.provide(
                envFor(pooledUrl, {
                  DATABASE_DIRECT_URL: directUrl,
                  DATABASE_PREPARE: "false",
                })
              )
            )
          )
        );

        const futureMonth = yield* Effect.gen(function* readFutureMonth() {
          const sql = yield* SqlClient.SqlClient;

          const [row] = yield* sql<{ readonly suffix: string }>`
            select to_char(
              date_trunc('month', now() at time zone 'UTC') + interval '6 months',
              'YYYY_MM'
            ) as suffix
          `;

          return row?.suffix ?? "";
        }).pipe(
          Effect.provide(PgClient.layer({ url: Redacted.make(directUrl) }))
        );

        assert.isNotEmpty(futureMonth);
        assert.strictEqual(workerOutcome.activeDbName, pooledDbName);
        assert.strictEqual(workerOutcome.prepareConfig, false);
        assert.strictEqual(workerOutcome.droppedDelivery, 1);
        assert.strictEqual(workerOutcome.droppedContact, 1);
        assert.isAtLeast(workerOutcome.partitionPoolConnections, 1);

        assert.isTrue(
          yield* hasTable(directUrl, `public.delivery_events_${futureMonth}`)
        );
        assert.isTrue(
          yield* hasTable(directUrl, `public.contact_events_${futureMonth}`)
        );
        assert.isFalse(
          yield* hasTable(pooledUrl, `public.delivery_events_${futureMonth}`)
        );
        assert.isFalse(
          yield* hasTable(pooledUrl, `public.contact_events_${futureMonth}`)
        );

        assert.isFalse(
          yield* hasTable(directUrl, "public.delivery_events_2020_01")
        );
        assert.isFalse(
          yield* hasTable(directUrl, "public.contact_events_2020_01")
        );
        assert.isTrue(
          yield* hasTable(pooledUrl, "public.delivery_events_2020_01")
        );
        assert.isTrue(
          yield* hasTable(pooledUrl, "public.contact_events_2020_01")
        );

        yield* seedExpiredPartitions(directUrl);

        const apiOutcome = yield* Effect.gen(function* runApiMode() {
          const deliveryPartitions = yield* DeliveryEventPartitions;
          const droppedDelivery = yield* deliveryPartitions.dropOlderThan(1);

          const partitionPoolConnections = yield* countAppConnections(
            directUrl,
            "mailquilt-partitions"
          );

          return { droppedDelivery, partitionPoolConnections };
        }).pipe(
          Effect.provide(
            makePostgresPortsLive({ queueEnqueueOnly: true }).pipe(
              Layer.provide(
                envFor(pooledUrl, {
                  DATABASE_DIRECT_URL: directUrl,
                  DATABASE_PREPARE: "false",
                })
              )
            )
          )
        );

        assert.strictEqual(apiOutcome.droppedDelivery, 1);
        assert.strictEqual(apiOutcome.partitionPoolConnections, 0);
        assert.isFalse(
          yield* hasTable(pooledUrl, "public.delivery_events_2020_01")
        );
        assert.isTrue(
          yield* hasTable(directUrl, "public.delivery_events_2020_01")
        );
      }),
    // oxlint-disable-next-line landmines-testing/no-flake-masking -- creates two fresh databases, runs migrations on each, and verifies direct routing against real Postgres.
    60_000
  );

  vitestIt.effect(
    "warns at startup when DATABASE_PREPARE=false is set without DATABASE_DIRECT_URL in worker/all mode, and stays quiet in api mode or when DATABASE_DIRECT_URL is set",
    () =>
      Effect.gen(function* verifyDirectUrlWarning() {
        const workerMissing = yield* collectDirectUrlWarnings("worker", {
          DATABASE_PREPARE: "false",
        });

        assert.strictEqual(workerMissing.length, 1);
        assert.include(workerMissing[0] ?? "", "DATABASE_DIRECT_URL");

        const allMissing = yield* collectDirectUrlWarnings("all", {
          DATABASE_PREPARE: "false",
        });

        assert.strictEqual(allMissing.length, 1);

        const apiMissing = yield* collectDirectUrlWarnings("api", {
          DATABASE_PREPARE: "false",
        });

        assert.strictEqual(apiMissing.length, 0);

        const workerWithDirect = yield* collectDirectUrlWarnings("worker", {
          DATABASE_DIRECT_URL: "postgres://u:p@postgres:5432/mailquilt",
          DATABASE_PREPARE: "false",
        });

        assert.strictEqual(workerWithDirect.length, 0);

        const workerPrepared = yield* collectDirectUrlWarnings("worker", {
          DATABASE_PREPARE: "true",
        });

        assert.strictEqual(workerPrepared.length, 0);
      })
  );

  it.effect(
    "wires SystemMailer into BillingAccountsBatchedOverrideLive when layered above makePostgresPortsLive({ batchedBillingAccounts: false })",
    () =>
      Effect.gen(function* verifyServerLayeringWiresSystemMailer() {
        const url = yield* emptyDatabase;
        const env = envFor(url);

        yield* migrateOnBoot.pipe(Effect.provide(env));

        const ownerId = UserIdSchema.make("usr_runtime_billing_alert_owner");
        const now = DateTime.makeUnsafe("2026-04-01T12:00:00Z");

        const sentEmails: {
          readonly subject: string;
          readonly text: string;
          readonly to: string;
        }[] = [];

        const mockSystemMailer = Layer.succeed(SystemMailer, {
          send: (email) =>
            Effect.sync(() => {
              sentEmails.push(email);
            }),
        });

        const ownerSessions = Layer.succeed(Sessions, {
          currentUser: Effect.succeed(
            Option.some({
              email: "runtime-owner@example.com",
              id: ownerId,
              instanceAdmin: true,
              ipAddress: Option.none(),
              sessionId: "sess_runtime_billing",
              signedInAt: now,
            })
          ),
        });

        const composedRuntimePorts = BillingAccountsBatchedOverrideLive.pipe(
          Layer.provideMerge(mockSystemMailer),
          Layer.provideMerge(
            makePostgresPortsLive({ batchedBillingAccounts: false })
          ),
          Layer.provide(env)
        );

        yield* Effect.gen(function* exerciseWiredFlushAlert() {
          const sql = yield* SqlClient.SqlClient;
          const billing = yield* BillingAccounts;

          yield* sql`
            insert into users (id, name, email, instance_admin)
            values (${ownerId}, 'Runtime Owner', 'runtime-owner@example.com', true)
          `;

          const org = yield* billing.createHostedOrganization(
            ownerId,
            "Wired Runtime Org",
            now
          );

          yield* billing
            .recordAcceptedSends(100, now)
            .pipe(asMemberOf(org.id, "owner"), asSignedIn());

          yield* billing
            .recordAcceptedSends(6000, now)
            .pipe(asMemberOf(org.id, "owner"), asSignedIn());

          yield* sql`
            update billing_usage_periods
            set sent_count = sent_count + 2500
            where organization_id = ${org.id}
          `;

          assert.isDefined(billing.flushUsage);
          yield* billing.flushUsage;
        }).pipe(
          Effect.provide(Layer.mergeAll(composedRuntimePorts, ownerSessions))
        );

        assert.strictEqual(sentEmails.length, 1);
        assert.strictEqual(sentEmails[0]?.to, "runtime-owner@example.com");
        assert.include(sentEmails[0]?.subject ?? "", "80%");
      }),
    // oxlint-disable-next-line landmines-testing/no-flake-masking -- creates a fresh database, runs migrations, and verifies server-style BillingAccountsBatchedOverrideLive + SystemMailer wiring on real Postgres.
    30_000
  );
});
