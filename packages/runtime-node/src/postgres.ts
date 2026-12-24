import { PgClient } from "@effect/sql-pg";
import {
  RateLimiterMemoryLive,
  readRateLimiterBackend,
  readRedisUrl,
} from "@repo/core";
import type { RateLimiterBackend } from "@repo/core";
import { ApiKeysBatchedLive, DatabaseLive, DatabasePortsLive } from "@repo/db";
import { Config, Duration, Effect, Layer, Option } from "effect";
import { SecureRandom } from "effect/crypto";

import { CredentialCipherFromEnv } from "./credential-cipher.ts";
import { makePgBossLive } from "./queue.ts";
import { RateLimiterRedisLive } from "./rate-limiter-redis.ts";
import { makeRedisClientLive, OptionalRedisClient } from "./redis.ts";
import { SendSlotsRedisOverrideLive } from "./send-slots-redis.ts";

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

const resolveRateLimiterOverride = (backend: RateLimiterBackend) => {
  if (backend === "redis") {
    return RateLimiterRedisLive;
  }

  if (backend === "memory") {
    return RateLimiterMemoryLive;
  }

  return Layer.empty;
};

const RedisOverridesLive = Layer.unwrap(
  Effect.gen(function* resolveRedisOverrides() {
    const redisUrl = yield* readRedisUrl;
    const rateLimiterBackend = yield* readRateLimiterBackend;

    if (Option.isNone(redisUrl)) {
      const noRedis = Layer.succeed(OptionalRedisClient, Option.none());

      return rateLimiterBackend === "memory"
        ? Layer.mergeAll(noRedis, RateLimiterMemoryLive)
        : noRedis;
    }

    const redisClientLayer = makeRedisClientLive(redisUrl.value);
    const rateLimiterLayer = resolveRateLimiterOverride(rateLimiterBackend);

    return Layer.mergeAll(SendSlotsRedisOverrideLive, rateLimiterLayer).pipe(
      Layer.provideMerge(redisClientLayer)
    );
  })
);

const BatchedApiKeysOverrideLive = ApiKeysBatchedLive.pipe(
  Layer.provide(DatabaseLive),
  Layer.provide(SecureRandom.layerWebCrypto)
);

/**
 * Builds the Postgres ports, the Queue on pg-boss, optional Redis overrides
 * when `REDIS_URL` is configured, and the `SqlClient` sharing one connection
 * pool for the whole process. Supports toggling coalesced API-key
 * `last_used_at` batching (`batchedApiKeys`) and enqueue-only pg-boss
 * (`queueEnqueueOnly`) for split `api`/`worker` modes.
 */
export const makePostgresPortsLive = (options?: {
  readonly batchedApiKeys?: boolean;
  readonly queueEnqueueOnly?: boolean;
}) => {
  const batchedApiKeys = options?.batchedApiKeys ?? true;
  const queueEnqueueOnly = options?.queueEnqueueOnly ?? false;

  const basePorts = Layer.mergeAll(
    DatabasePortsLive,
    batchedApiKeys ? BatchedApiKeysOverrideLive : Layer.empty,
    makePgBossLive({ enqueueOnly: queueEnqueueOnly })
  );

  return RedisOverridesLive.pipe(
    Layer.provideMerge(basePorts),
    Layer.provideMerge(PostgresLive),
    Layer.provide(CredentialCipherFromEnv)
  );
};

/**
 * The Postgres ports, the Queue on pg-boss, optional Redis overrides, and the
 * `SqlClient` Better Auth queries through, sharing one connection pool for the
 * whole process. pg-boss keeps a pool of its own for consuming and scheduling.
 * API-key `last_used_at` updates are coalesced in memory and flushed in batches
 * every 60 seconds and on shutdown. When `REDIS_URL` is unset, zero Redis code
 * runs (ADR 0022); when `REDIS_URL` is set, `RateLimiter` defaults to Redis
 * (unless explicitly overridden) and `ProviderConnections` send slots use
 * atomic Redis Lua pacing with Postgres fallback.
 */
export const PostgresPortsLive = makePostgresPortsLive();
