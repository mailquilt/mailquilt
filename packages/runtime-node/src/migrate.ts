import { PgClient } from "@effect/sql-pg";
import { DatabaseLive } from "@repo/db";
import { migrateDatabase } from "@repo/db/migrate";
import { Config, Effect, Layer, Option } from "effect";

import {
  readDatabaseDirectUrl,
  readDatabasePrepare,
} from "./database-config.ts";
import { migratePgBoss } from "./queue.ts";

const DirectMigrationPgClientLive = Layer.unwrap(
  Effect.gen(function* resolveMigrationPgClient() {
    const directUrl = yield* readDatabaseDirectUrl;
    const prepare = yield* readDatabasePrepare;

    const url = Option.isSome(directUrl)
      ? directUrl.value
      : yield* Config.Redacted("DATABASE_URL");

    return PgClient.layer({
      prepare: Option.isSome(directUrl) ? true : prepare,
      url,
    });
  })
);

/**
 * Applies any Mailquilt and pg-boss schema migrations not yet applied, each on
 * a direct connection pool (`DATABASE_DIRECT_URL` when set, falling back to
 * `DATABASE_URL` with `prepare` honored defensively when `DATABASE_PREPARE=false`)
 * that closes afterwards with `statement_timeout` cleared.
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
