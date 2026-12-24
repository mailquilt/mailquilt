import { PgClient } from "@effect/sql-pg";
import { DatabaseLive } from "@repo/db";
import { migrateDatabase } from "@repo/db/migrate";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { Effect, Redacted } from "effect";
import { SqlClient } from "effect/sql";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    readonly testPostgresUrl: string;
  }
}

export const POSTGRES_IMAGE =
  "postgres:18.7-alpine@sha256:ff64c9e3bdf8e2120107d3559de8db314e8305f7e38c5105903c6295876738ff";

export const MIGRATED_TEMPLATE = "mailquilt_migrated_template";

export const databaseUrlFor = (baseUrl: string, name: string) => {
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

/**
 * Starts one shared PostgreSQL container with a once-migrated template database
 * for the entire `@repo/api` Vitest run so each test layer clones a fresh
 * database in milliseconds instead of booting a container per test file.
 */
export const setup = async (project: TestProject) => {
  const container = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withCommand([
      "postgres",
      "-c",
      "max_connections=300",
      "-c",
      "fsync=off",
      "-c",
      "synchronous_commit=off",
      "-c",
      "full_page_writes=off",
      "-c",
      "shared_preload_libraries=pg_stat_statements",
      "-c",
      "pg_stat_statements.max=10000",
    ])
    .start();

  try {
    const url = container.getConnectionUri();
    await Effect.runPromise(prepareMigratedTemplate(url));
    project.provide("testPostgresUrl", url);
  } catch (error) {
    await container.stop();
    throw error;
  }

  return async () => {
    await container.stop();
  };
};
