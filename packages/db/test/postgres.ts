import { PgClient } from "@effect/sql-pg";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { Context, Effect, Layer, Redacted, Semaphore } from "effect";
import { SqlClient } from "effect/sql";

import { DatabaseLive } from "../src/database.ts";
import { migrateDatabase } from "../src/migrate.ts";

const POSTGRES_IMAGE =
  "postgres:18.7-alpine@sha256:ff64c9e3bdf8e2120107d3559de8db314e8305f7e38c5105903c6295876738ff";

const MIGRATED_TEMPLATE = "mailquilt_migrated_template";

const databaseUrlFor = (baseUrl: string, name: string) => {
  const database = new URL(baseUrl);
  database.pathname = `/${name}`;

  return database.toString();
};

const prepareMigratedTemplate = (url: string) =>
  Effect.gen(function* prepareTemplate() {
    const templateUrl = databaseUrlFor(url, MIGRATED_TEMPLATE);

    yield* Effect.gen(function* createTemplate() {
      const sql = yield* SqlClient.SqlClient;
      yield* sql.unsafe(`create database ${MIGRATED_TEMPLATE}`);
    }).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(url) })));

    yield* migrateDatabase.pipe(
      Effect.provide(DatabaseLive),
      Effect.provide(PgClient.layer({ url: Redacted.make(templateUrl) }))
    );

    yield* Effect.gen(function* ensureNoTemplateSessions() {
      const sql = yield* SqlClient.SqlClient;

      yield* sql`
        select pg_terminate_backend(pid)
        from pg_stat_activity
        where datname = ${MIGRATED_TEMPLATE}
          and pid <> pg_backend_pid()
      `;
    }).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(url) })));
  });

/** The connection URL of a real Postgres from Testcontainers, as its superuser. */
export class PostgresUrl extends Context.Service<PostgresUrl, string>()(
  "test/PostgresUrl"
) {}

export const PostgresLive = Layer.effect(
  PostgresUrl,
  Effect.gen(function* startPostgres() {
    const container = yield* Effect.acquireRelease(
      Effect.promise(() => new PostgreSqlContainer(POSTGRES_IMAGE).start()),
      (started) => Effect.promise(() => started.stop())
    );

    const url = container.getConnectionUri();

    yield* prepareMigratedTemplate(url);

    return url;
  })
);

let databases = 0;

const templateLock = Semaphore.makeUnsafe(1);

/** A new, empty database in that Postgres, so each test starts from nothing. Returns its URL. */
export const emptyDatabase = Effect.gen(function* emptyDatabase() {
  const url = yield* PostgresUrl;
  databases += 1;
  const name = `test_${databases}`;

  yield* Effect.gen(function* createDatabase() {
    const sql = yield* SqlClient.SqlClient;
    yield* sql.unsafe(`create database ${name}`);
  }).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(url) })));

  return databaseUrlFor(url, name);
});

/**
 * A new database cloned from a once-migrated template in the same Postgres
 * container, so tests that do not exercise migrations themselves avoid
 * replaying the full migration history on every case. Returns its URL.
 */
export const migratedDatabase = templateLock.withPermits(1)(
  Effect.gen(function* migratedDatabase() {
    const url = yield* PostgresUrl;
    databases += 1;
    const name = `test_${databases}`;

    yield* Effect.gen(function* cloneTemplate() {
      const sql = yield* SqlClient.SqlClient;
      yield* sql.unsafe(
        `create database ${name} template ${MIGRATED_TEMPLATE}`
      );
    }).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(url) })));

    return databaseUrlFor(url, name);
  })
);
