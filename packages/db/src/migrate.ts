import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/effect-postgres/migrator";
import { Effect } from "effect";

import { Database } from "./database.ts";

const resolveMigrationsFolder = () => {
  const fromPackage = fileURLToPath(
    new URL("../migrations", import.meta.url).href
  );

  if (existsSync(fromPackage)) {
    return fromPackage;
  }

  const fromBundledServer = fileURLToPath(
    new URL("../../../packages/db/migrations", import.meta.url).href
  );

  if (existsSync(fromBundledServer)) {
    return fromBundledServer;
  }

  return fromPackage;
};

const MIGRATIONS_FOLDER = resolveMigrationsFolder();

const MIGRATION_ADVISORY_LOCK = 4_242_001;

const MIGRATION_LOCK_TIMEOUT = "5s";

/**
 * Applies every migration in `migrationsFolder` not yet applied, in one
 * transaction that first takes a Postgres advisory lock. A second process
 * booting at the same time waits for the first to commit, then finds nothing
 * left to apply. Reads the migration files from disk, so it runs on Node
 * only: on boot, in tests, and from the deploy step.
 */
export const migrateFrom = (
  migrationsFolder: string,
  options?: { readonly lockTimeout?: string }
) =>
  Effect.gen(function* migrateDatabase() {
    const db = yield* Database;
    const lockTimeout = options?.lockTimeout ?? MIGRATION_LOCK_TIMEOUT;

    yield* db.transaction(() =>
      Effect.gen(function* migrateUnderLock() {
        // WARNING: clear statement_timeout and idle_in_transaction_session_timeout before taking the advisory lock, so neither a long migration nor a replica waiting behind one times out.
        yield* db.execute(sql`set local statement_timeout = 0`);
        yield* db.execute(
          sql`set local idle_in_transaction_session_timeout = 0`
        );
        yield* db.execute(
          sql`select pg_advisory_xact_lock(${MIGRATION_ADVISORY_LOCK})`
        );
        // WARNING: bound lock_timeout after taking the advisory lock, so DDL blocked by live traffic fails fast instead of queueing queries behind it while replicas waiting on the advisory lock still wait for the first to commit.
        yield* db.execute(
          sql`select set_config('lock_timeout', ${lockTimeout}, true)`
        );
        yield* migrate(db, { migrationsFolder });
      })
    );
  });

/**
 * Applies every Mailquilt migration not yet applied, in one transaction behind
 * a Postgres advisory lock.
 */
export const migrateDatabase = migrateFrom(MIGRATIONS_FOLDER);
