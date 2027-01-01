import { threadId } from "node:worker_threads";

import { PgClient } from "@effect/sql-pg";
import { credentialCipherLayer } from "@repo/core";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { Context, Effect, Layer, Redacted } from "effect";
import { SqlClient } from "effect/sql";
import { inject } from "vitest";

import {
  databaseUrlFor,
  MIGRATED_TEMPLATE,
  POSTGRES_IMAGE,
  POSTGRES_TEST_COMMAND,
  prepareMigratedTemplate,
} from "./global-setup.ts";

/** Deterministic AES-256-GCM cipher layer for Postgres repository tests (ADR 0009, ADR 0049). */
export const testCipherLayer = credentialCipherLayer(
  Redacted.make(`1:${Buffer.alloc(32, 0x42).toString("base64")}`)
);

/** The connection URL of a real Postgres from Testcontainers, as its superuser. */
export class PostgresUrl extends Context.Service<PostgresUrl, string>()(
  "test/PostgresUrl"
) {}

const sharedPostgresUrl = () => {
  try {
    const url: string | undefined = inject("testPostgresUrl");

    return url && url.length > 0 ? url : null;
  } catch {
    return null;
  }
};

export const PostgresLive = Layer.effect(
  PostgresUrl,
  Effect.gen(function* startPostgres() {
    const injected = sharedPostgresUrl();

    if (injected !== null) {
      return injected;
    }

    const container = yield* Effect.acquireRelease(
      Effect.promise(() =>
        new PostgreSqlContainer(POSTGRES_IMAGE)
          .withCommand(POSTGRES_TEST_COMMAND)
          .start()
      ),
      (started) => Effect.promise(() => started.stop())
    );

    const url = container.getConnectionUri();

    yield* prepareMigratedTemplate(url);

    return url;
  })
);

let databases = 0;

const nextDatabaseName = () => {
  databases += 1;

  return `test_${process.pid}_${threadId}_${databases}`;
};

/** A new, empty database in that Postgres, so each test starts from nothing. Returns its URL. */
export const emptyDatabase = Effect.gen(function* emptyDatabase() {
  const url = yield* PostgresUrl;
  const name = nextDatabaseName();

  yield* Effect.gen(function* createDatabase() {
    const sql = yield* SqlClient.SqlClient;
    yield* sql.unsafe(`create database ${name}`);
  }).pipe(
    Effect.provide(
      PgClient.layer({ maxConnections: 1, url: Redacted.make(url) })
    )
  );

  return databaseUrlFor(url, name);
});

/**
 * A new database cloned from a once-migrated template in the same Postgres
 * container, so tests that do not exercise migrations themselves avoid
 * replaying the full migration history on every case. Returns its URL.
 */
export const migratedDatabase = Effect.gen(function* migratedDatabase() {
  const url = yield* PostgresUrl;
  const name = nextDatabaseName();

  yield* Effect.gen(function* cloneTemplate() {
    const sql = yield* SqlClient.SqlClient;

    // WARNING: Postgres rejects concurrent CREATE DATABASE ... TEMPLATE calls against the same template database across worker processes, so serialize cloning behind a session advisory lock on a single-connection pool.
    yield* sql`select pg_advisory_lock(hashtext(${MIGRATED_TEMPLATE}))`;

    yield* sql
      .unsafe(`create database ${name} template ${MIGRATED_TEMPLATE}`)
      .pipe(
        Effect.ensuring(
          sql`select pg_advisory_unlock(hashtext(${MIGRATED_TEMPLATE}))`.pipe(
            Effect.ignore
          )
        )
      );
  }).pipe(
    Effect.provide(
      PgClient.layer({ maxConnections: 1, url: Redacted.make(url) })
    )
  );

  return databaseUrlFor(url, name);
});

/**
 * Clones a migrated database and builds its `PgClient` layer so each test gets
 * an isolated, already-migrated Postgres instance.
 */
export const openMigratedDatabase = (options?: {
  readonly maxConnections?: number;
}) =>
  Effect.gen(function* openMigrated() {
    const url = yield* migratedDatabase;

    const pg = PgClient.layer(
      options?.maxConnections === undefined
        ? { url: Redacted.make(url) }
        : { maxConnections: options.maxConnections, url: Redacted.make(url) }
    );

    return { pg, url };
  });

/**
 * A `PgClient` layer backed by a cloned migrated database for suites that
 * share one migrated instance across read-only or uniquely-scoped cases.
 */
export const migratedPgLayer = Layer.unwrap(
  migratedDatabase.pipe(
    Effect.map((url) => PgClient.layer({ url: Redacted.make(url) }))
  )
);
