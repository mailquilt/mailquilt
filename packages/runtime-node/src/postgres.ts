import { PgClient } from "@effect/sql-pg";
import { DatabasePortsLive } from "@repo/db";
import { Config, Duration, Layer } from "effect";

import { CredentialCipherFromEnv } from "./credential-cipher.ts";
import { PgBossLive } from "./queue.ts";

const POOL_ACQUIRE_TIMEOUT = Duration.seconds(10);

const PostgresLive = PgClient.layerConfig({
  acquireTimeout: Config.succeed(POOL_ACQUIRE_TIMEOUT),
  url: Config.Redacted("DATABASE_URL"),
});

/**
 * The Postgres ports, the Queue on pg-boss, and the `SqlClient` Better Auth
 * queries through, sharing one connection pool for the whole process.
 * pg-boss keeps a pool of its own for consuming and scheduling.
 */
export const PostgresPortsLive = Layer.mergeAll(
  DatabasePortsLive,
  PgBossLive
).pipe(
  Layer.provideMerge(PostgresLive),
  Layer.provide(CredentialCipherFromEnv)
);
