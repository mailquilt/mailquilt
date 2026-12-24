import { PgClient } from "@effect/sql-pg";
import { RateLimiterMemoryLive, readRateLimiterBackend } from "@repo/core";
import { ApiKeysBatchedLive, DatabaseLive, DatabasePortsLive } from "@repo/db";
import { Config, Duration, Effect, Layer, Option } from "effect";
import { SecureRandom } from "effect/crypto";

import { CredentialCipherFromEnv } from "./credential-cipher.ts";
import { makePgBossLive } from "./queue.ts";

const POOL_ACQUIRE_TIMEOUT = Duration.seconds(10);

const WHOLE_NUMBER = /^(?:0|[1-9]\d*)$/u;

export const DEFAULT_DATABASE_POOL_MAX = 25;

export const MIN_DATABASE_POOL_MAX = 2;

export const MAX_DATABASE_POOL_MAX = 200;

export const DEFAULT_DATABASE_POOL_MIN = 2;

export const MIN_DATABASE_POOL_MIN = 0;

export const MAX_DATABASE_POOL_MIN = 50;

const parseBoundedIntegerEnv = (options: {
  readonly defaultValue: number;
  readonly max: number;
  readonly min: number;
  readonly name: string;
  readonly raw: string | undefined;
}) => {
  const trimmed = options.raw?.trim() ?? "";

  if (trimmed === "") {
    return Effect.succeed(options.defaultValue);
  }

  if (!WHOLE_NUMBER.test(trimmed)) {
    return Effect.die(
      new Error(
        `${options.name} must be a whole number from ${options.min} to ${options.max}.`
      )
    );
  }

  const value = Number(trimmed);

  if (
    !Number.isSafeInteger(value) ||
    value < options.min ||
    value > options.max
  ) {
    return Effect.die(
      new Error(
        `${options.name} must be a whole number from ${options.min} to ${options.max}.`
      )
    );
  }

  return Effect.succeed(value);
};

/**
 * Reads and validates `DATABASE_POOL_MAX` (default 25, range 2..200) and
 * `DATABASE_POOL_MIN` (default 2, range 0..50, <= `DATABASE_POOL_MAX`) from
 * the environment. Fails fast on invalid values.
 */
export const readDatabasePoolConfig = Effect.gen(
  function* databasePoolConfig() {
    const rawMax = yield* Config.option(
      Config.String("DATABASE_POOL_MAX")
    ).pipe(Effect.orDie);

    const rawMin = yield* Config.option(
      Config.String("DATABASE_POOL_MIN")
    ).pipe(Effect.orDie);

    const maxConnections = yield* parseBoundedIntegerEnv({
      defaultValue: DEFAULT_DATABASE_POOL_MAX,
      max: MAX_DATABASE_POOL_MAX,
      min: MIN_DATABASE_POOL_MAX,
      name: "DATABASE_POOL_MAX",
      raw: Option.getOrUndefined(rawMax),
    });

    const minConnections = yield* parseBoundedIntegerEnv({
      defaultValue: DEFAULT_DATABASE_POOL_MIN,
      max: MAX_DATABASE_POOL_MIN,
      min: MIN_DATABASE_POOL_MIN,
      name: "DATABASE_POOL_MIN",
      raw: Option.getOrUndefined(rawMin),
    });

    if (minConnections > maxConnections) {
      return yield* Effect.die(
        new Error(
          `DATABASE_POOL_MIN (${minConnections}) must be less than or equal to DATABASE_POOL_MAX (${maxConnections}).`
        )
      );
    }

    return { maxConnections, minConnections };
  }
);

/**
 * Startup validation layer that fails fast on invalid `DATABASE_POOL_MAX` or
 * `DATABASE_POOL_MIN` values before boot migrations run.
 */
export const DatabasePoolConfigFromEnv = Layer.effectDiscard(
  readDatabasePoolConfig
);

const PostgresLive = Layer.unwrap(
  readDatabasePoolConfig.pipe(
    Effect.map(({ maxConnections, minConnections }) =>
      PgClient.layerConfig({
        acquireTimeout: Config.succeed(POOL_ACQUIRE_TIMEOUT),
        maxConnections: Config.succeed(maxConnections),
        minConnections: Config.succeed(minConnections),
        url: Config.Redacted("DATABASE_URL"),
      })
    )
  )
);

const RateLimiterBackendOverrideLive = Layer.unwrap(
  readRateLimiterBackend.pipe(
    Effect.map((backend) =>
      backend === "memory" ? RateLimiterMemoryLive : Layer.empty
    )
  )
);

const BatchedApiKeysOverrideLive = ApiKeysBatchedLive.pipe(
  Layer.provide(DatabaseLive),
  Layer.provide(SecureRandom.layerWebCrypto)
);

/**
 * Builds the Postgres ports, the Queue on pg-boss, and the `SqlClient`
 * sharing one connection pool for the whole process. Supports toggling
 * coalesced API-key `last_used_at` batching (`batchedApiKeys`) and
 * enqueue-only pg-boss (`queueEnqueueOnly`) for split `api`/`worker` modes.
 */
export const makePostgresPortsLive = (options?: {
  readonly batchedApiKeys?: boolean;
  readonly queueEnqueueOnly?: boolean;
}) => {
  const batchedApiKeys = options?.batchedApiKeys ?? true;
  const queueEnqueueOnly = options?.queueEnqueueOnly ?? false;

  return Layer.mergeAll(
    DatabasePortsLive,
    batchedApiKeys ? BatchedApiKeysOverrideLive : Layer.empty,
    RateLimiterBackendOverrideLive,
    makePgBossLive({ enqueueOnly: queueEnqueueOnly })
  ).pipe(
    Layer.provideMerge(PostgresLive),
    Layer.provide(CredentialCipherFromEnv)
  );
};

/**
 * The Postgres ports, the Queue on pg-boss, and the `SqlClient` Better Auth
 * queries through, sharing one connection pool for the whole process.
 * pg-boss keeps a pool of its own for consuming and scheduling. API-key
 * `last_used_at` updates are coalesced in memory and flushed in batches every
 * 60 seconds and on shutdown, and `RATE_LIMITER_BACKEND=memory` opts into the
 * bounded single-replica in-memory rate limiter.
 */
export const PostgresPortsLive = makePostgresPortsLive();
