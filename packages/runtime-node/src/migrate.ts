import { PgClient } from "@effect/sql-pg";
import { DatabaseLive } from "@repo/db";
import { migrateDatabase } from "@repo/db/migrate";
import { Effect, Layer } from "effect";

import { resolveDirectDatabaseUrl } from "./database-config.ts";
import { migratePgBoss } from "./queue.ts";

const DirectMigrationPgClientLive = Layer.unwrap(
  resolveDirectDatabaseUrl.pipe(Effect.map((url) => PgClient.layer({ url })))
);

/**
 * Applies any Mailquilt and pg-boss schema migrations not yet applied, each on
 * a direct connection pool (`DATABASE_DIRECT_URL` when set, falling back to
 * `DATABASE_URL`) that closes afterwards with `statement_timeout` cleared.
 * Replicas starting together take turns behind Postgres advisory locks.
 */
export const migrateOnBoot = migrateDatabase.pipe(
  Effect.provide(DatabaseLive),
  Effect.provide(DirectMigrationPgClientLive),
  Effect.mapError((cause) =>
    cause instanceof Error
      ? new Error(cause.message, { cause })
      : new Error(String(cause))
  ),
  Effect.andThen(migratePgBoss)
);
