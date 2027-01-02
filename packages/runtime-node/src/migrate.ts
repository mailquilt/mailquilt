import { PgClient } from "@effect/sql-pg";
import { DatabaseLive, resealEncryptionKeys } from "@repo/db";
import { migrateDatabase } from "@repo/db/migrate";
import { Config, Duration, Effect, Layer, Option } from "effect";
import { SqlClient } from "effect/sql";

import { CredentialCipherFromEnv } from "./credential-cipher.ts";
import {
  readDatabaseDirectUrl,
  readDatabasePrepare,
} from "./database-config.ts";
import { migratePgBoss } from "./queue.ts";

const RESEAL_ADVISORY_LOCK = 4_242_002;

const MIGRATION_POOL_ACQUIRE_TIMEOUT = Duration.seconds(10);

const makeDirectMigrationPgClientLive = (maxConnections?: number) =>
  Layer.unwrap(
    Effect.gen(function* resolveMigrationPgClient() {
      const directUrl = yield* readDatabaseDirectUrl;
      const prepare = yield* readDatabasePrepare;

      const url = Option.isSome(directUrl)
        ? directUrl.value
        : yield* Config.Redacted("DATABASE_URL");

      const resolvedPrepare = Option.isSome(directUrl) ? true : prepare;

      return maxConnections === undefined
        ? PgClient.layer({
            acquireTimeout: MIGRATION_POOL_ACQUIRE_TIMEOUT,
            prepare: resolvedPrepare,
            url,
          })
        : PgClient.layer({
            acquireTimeout: MIGRATION_POOL_ACQUIRE_TIMEOUT,
            maxConnections,
            prepare: resolvedPrepare,
            url,
          });
    })
  );

const DirectMigrationPgClientLive = makeDirectMigrationPgClientLive();
const DirectSingleSessionPgClientLive = makeDirectMigrationPgClientLive(1);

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

/**
 * Runs an idempotent, batched in-place `ENCRYPTION_KEYS` re-seal sweep across
 * all sealed database columns behind a non-blocking session advisory lock on a
 * single direct Postgres connection (`DATABASE_DIRECT_URL` when set). If
 * another replica already holds the advisory lock during a rolling deploy,
 * this replica skips the sweep cleanly without delaying startup.
 */
export const resealEncryptionKeysOnBoot = Effect.gen(function* runBootReseal() {
  const sql = yield* SqlClient.SqlClient;

  const [lockRow] = yield* sql<{ readonly acquired: boolean }>`
      select pg_try_advisory_lock(${RESEAL_ADVISORY_LOCK}) as acquired
    `;

  if (lockRow?.acquired !== true) {
    yield* Effect.logInfo(
      "Skipped startup ENCRYPTION_KEYS re-seal because another replica holds the advisory lock"
    );

    return;
  }

  const report = yield* resealEncryptionKeys().pipe(
    Effect.ensuring(
      sql`select pg_advisory_unlock(${RESEAL_ADVISORY_LOCK})`.pipe(
        Effect.ignore
      )
    )
  );

  if (report.unreadable > 0) {
    yield* Effect.logWarning(
      "Startup ENCRYPTION_KEYS re-seal completed with unreadable rows",
      {
        newestKeyVersion: report.newestKeyVersion,
        resealed: report.resealed,
        skipped: report.skipped,
        unreadable: report.unreadable,
      }
    );

    return;
  }

  if (report.resealed > 0) {
    yield* Effect.logInfo("Completed startup ENCRYPTION_KEYS re-seal", {
      newestKeyVersion: report.newestKeyVersion,
      resealed: report.resealed,
      skipped: report.skipped,
    });
  }
}).pipe(
  Effect.provide(DatabaseLive),
  Effect.provide(DirectSingleSessionPgClientLive),
  Effect.provide(CredentialCipherFromEnv),
  Effect.mapError((cause) =>
    cause instanceof Error
      ? new Error(cause.message, { cause })
      : new Error(String(cause))
  )
);
