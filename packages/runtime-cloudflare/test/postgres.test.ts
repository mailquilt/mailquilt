import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import { DatabaseLive } from "@repo/db";
import { migrateDatabase } from "@repo/db/migrate";
import { emptyDatabase, PostgresLive } from "@repo/db/testing";
import { Effect, Redacted } from "effect";
import { SqlClient } from "effect/sql";

import { postgresPortsLive } from "../src/postgres.ts";
import type { QueueBinding } from "../src/queue-binding.ts";

const TEST_ENCRYPTION_KEYS = Redacted.make(
  "1:BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc="
);

const EMPTY_METRICS = { backlogBytes: 0, backlogCount: 0 };

const EMPTY_QUEUE_RESPONSE = { metadata: { metrics: EMPTY_METRICS } };

const NO_OP_QUEUE: QueueBinding = {
  metrics: () => Promise.resolve(EMPTY_METRICS),
  send: () => Promise.resolve(EMPTY_QUEUE_RESPONSE),
  sendBatch: () => Promise.resolve(EMPTY_QUEUE_RESPONSE),
};

const portsFor = (url: string) =>
  postgresPortsLive(
    { connectionString: url },
    TEST_ENCRYPTION_KEYS,
    NO_OP_QUEUE
  );

const setRoleStatementTimeout = (url: string, timeout: string) =>
  Effect.gen(function* updateTimeout() {
    const sql = yield* SqlClient.SqlClient;

    yield* sql.unsafe(
      `do $$ begin execute format('alter role %I in database %I set statement_timeout = %L', current_user, current_database(), '${timeout}'); end $$`
    );
  }).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(url) })));

layer(PostgresLive, { timeout: "2 minutes" })(
  "Workers Postgres ports",
  (it) => {
    it.effect(
      "keeps the 30s statement_timeout across connection resets and cancels a query that runs past the role's timeout",
      () =>
        Effect.gen(function* queryTimesOutOnWorkers() {
          const url = yield* emptyDatabase;

          yield* migrateDatabase.pipe(
            Effect.provide(DatabaseLive),
            Effect.provide(PgClient.layer({ url: Redacted.make(url) }))
          );

          const timeoutAfterReset = yield* Effect.gen(
            function* readTimeoutAfterReset() {
              const sql = yield* SqlClient.SqlClient;

              yield* sql`reset all`;

              const [setting] = yield* sql<{
                readonly statement_timeout: string;
              }>`show statement_timeout`;

              return setting?.statement_timeout;
            }
          ).pipe(Effect.provide(portsFor(url)));

          assert.strictEqual(timeoutAfterReset, "30s");

          yield* setRoleStatementTimeout(url, "100ms");

          const error = yield* Effect.gen(function* runSlowQuery() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`reset all`;

            return yield* sql`select pg_sleep(0.3)`.pipe(Effect.flip);
          }).pipe(Effect.provide(portsFor(url)));

          assert.strictEqual(error._tag, "SqlError");
          assert.strictEqual(error.reason._tag, "StatementTimeoutError");
        })
    );
  }
);
