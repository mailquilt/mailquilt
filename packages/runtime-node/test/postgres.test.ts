import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import { emptyDatabase, PostgresLive } from "@repo/db/testing";
import { ConfigProvider, Effect, Layer, Redacted } from "effect";
import { SqlClient } from "effect/sql";

import { migrateOnBoot } from "../src/migrate.ts";
import { PostgresPortsLive } from "../src/postgres.ts";

const TEST_ENCRYPTION_KEYS = "1:BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=";

const envFor = (url: string) =>
  ConfigProvider.layer(
    ConfigProvider.fromEnv({
      env: { DATABASE_URL: url, ENCRYPTION_KEYS: TEST_ENCRYPTION_KEYS },
    })
  );

const setRoleStatementTimeout = (url: string, timeout: string) =>
  Effect.gen(function* updateTimeout() {
    const sql = yield* SqlClient.SqlClient;

    yield* sql.unsafe(
      `do $$ begin execute format('alter role %I in database %I set statement_timeout = %L', current_user, current_database(), '${timeout}'); end $$`
    );
  }).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(url) })));

layer(PostgresLive, { timeout: "2 minutes" })("Node Postgres ports", (it) => {
  it.effect(
    "applies the 30s statement_timeout after booting and cancels a query that runs past the role's timeout",
    () =>
      Effect.gen(function* queryTimesOutOnNode() {
        const url = yield* emptyDatabase;
        const env = envFor(url);

        yield* migrateOnBoot.pipe(Effect.provide(env));

        const migratedTimeout = yield* Effect.gen(function* readTimeout() {
          const sql = yield* SqlClient.SqlClient;

          const [setting] = yield* sql<{
            readonly statement_timeout: string;
          }>`show statement_timeout`;

          return setting?.statement_timeout;
        }).pipe(Effect.provide(PostgresPortsLive.pipe(Layer.provide(env))));

        assert.strictEqual(migratedTimeout, "30s");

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
});
