import { PgClient } from "@effect/sql-pg";
import { DatabaseLive } from "@repo/db";
import { migrateDatabase } from "@repo/db/migrate";
import { Config, Effect } from "effect";

import { migratePgBoss } from "./queue.ts";

/**
 * Applies any Mailquilt and pg-boss schema migrations not yet applied, each on
 * a connection pool of its own that closes afterwards with `statement_timeout`
 * cleared. Replicas starting together take turns behind Postgres advisory locks.
 */
export const migrateOnBoot = migrateDatabase.pipe(
  Effect.provide(DatabaseLive),
  Effect.provide(
    PgClient.layerConfig({ url: Config.Redacted("DATABASE_URL") })
  ),
  Effect.mapError((cause) =>
    cause instanceof Error
      ? new Error(cause.message, { cause })
      : new Error(String(cause))
  ),
  Effect.andThen(migratePgBoss)
);
