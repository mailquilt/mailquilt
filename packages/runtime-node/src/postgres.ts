import { PgClient } from "@effect/sql-pg";
import {
  RateLimiterMemoryLive,
  readRateLimiterBackend,
  readRedisUrl,
} from "@repo/core";
import type { RateLimiterBackend } from "@repo/core";
import {
  ApiKeysBatchedLive,
  AutomationsBatchedLive,
  BillingAccountsBatchedLive,
  ContactEventPartitionsLive,
  Database,
  DatabaseLive,
  DatabasePortsLive,
  DeliveryEventPartitionsLive,
  evictOrganizationSuppressionHashKey,
  makeBillingAccountsLive,
  registerSuppressionHashKeyEvictionPublisher,
} from "@repo/db";
import { Config, Duration, Effect, Layer, Option } from "effect";
import { SecureRandom } from "effect/crypto";

import {
  makeRedisBillingGuardInvalidation,
  makeRedisSuppressionHashKeyInvalidation,
} from "./cache-invalidation-redis.ts";
import { CredentialCipherFromEnv } from "./credential-cipher.ts";
import {
  readDatabaseDirectUrl,
  readDatabasePoolConfig,
} from "./database-config.ts";
import { makePgBossLive } from "./queue.ts";
import { RateLimiterRedisLive } from "./rate-limiter-redis.ts";
import { makeRedisClientLive, OptionalRedisClient } from "./redis.ts";
import { SendSlotsRedisOverrideLive } from "./send-slots-redis.ts";

const POOL_ACQUIRE_TIMEOUT = Duration.seconds(10);

const DIRECT_PARTITIONS_POOL_MAX = 2;

const DIRECT_PARTITIONS_POOL_MIN = 0;

const PREPARED_STATEMENT_CACHE_SIZE = 512;

const PostgresLive = Layer.unwrap(
  readDatabasePoolConfig.pipe(
    Effect.map(({ maxConnections, minConnections, prepare }) => {
      const baseConfig = {
        acquireTimeout: Config.succeed(POOL_ACQUIRE_TIMEOUT),
        maxConnections: Config.succeed(maxConnections),
        minConnections: Config.succeed(minConnections),
        prepare: Config.succeed(prepare),
        url: Config.Redacted("DATABASE_URL"),
      };

      if (prepare) {
        return PgClient.layerConfig({
          ...baseConfig,
          preparedStatementCacheSize: Config.succeed(
            PREPARED_STATEMENT_CACHE_SIZE
          ),
        });
      }

      return PgClient.layerConfig(baseConfig);
    })
  )
);

const makeDirectPartitionsOverrideLive = (queueEnqueueOnly: boolean) =>
  Layer.unwrap(
    Effect.gen(function* resolveDirectPartitions() {
      if (queueEnqueueOnly) {
        return Layer.empty;
      }

      const directUrl = yield* readDatabaseDirectUrl;

      if (Option.isNone(directUrl)) {
        return Layer.empty;
      }

      const directPgClientLive = PgClient.layer({
        acquireTimeout: POOL_ACQUIRE_TIMEOUT,
        applicationName: "mailquilt-partitions",
        maxConnections: DIRECT_PARTITIONS_POOL_MAX,
        minConnections: DIRECT_PARTITIONS_POOL_MIN,
        prepare: true,
        url: directUrl.value,
      });

      // WARNING: Layer.fresh bypasses MemoMap reuse of DatabasePortsLive's pooled DatabaseLive and partition layers so partition maintenance binds strictly to directPgClientLive.
      return Layer.mergeAll(
        Layer.fresh(DeliveryEventPartitionsLive),
        Layer.fresh(ContactEventPartitionsLive)
      ).pipe(
        Layer.provide(Layer.fresh(DatabaseLive)),
        Layer.provide(directPgClientLive)
      );
    })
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

const BatchedAutomationsOverrideLive = AutomationsBatchedLive.pipe(
  Layer.provide(DatabaseLive),
  Layer.provide(SecureRandom.layerWebCrypto)
);

const DEFAULT_BILLING_GUARD_CACHE_TTL = Duration.seconds(20);

/**
 * Batched `BillingAccounts` repository override backed by the shared Postgres
 * `PgClient`. Layered above `SystemMailer` in the server entrypoint so
 * coalesced background usage flushes deliver 80%/100% owner alert emails, and
 * subscribes to Redis Pub/Sub guard-cache invalidation when
 * `OptionalRedisClient` is configured.
 */
export const BillingAccountsBatchedOverrideLive = Layer.unwrap(
  Effect.gen(function* buildBillingAccountsOverride() {
    const maybeRedisOption = yield* Effect.serviceOption(OptionalRedisClient);
    const maybeRedis = Option.flatten(maybeRedisOption);

    if (Option.isNone(maybeRedis)) {
      return BillingAccountsBatchedLive.pipe(
        Layer.provide(DatabaseLive),
        Layer.provide(SecureRandom.layerWebCrypto)
      );
    }

    const { onInvalidateAccount, registerRemoteInvalidator } =
      yield* makeRedisBillingGuardInvalidation(maybeRedis.value);

    return makeBillingAccountsLive({
      coalesceUsage: true,
      guardCacheTtl: DEFAULT_BILLING_GUARD_CACHE_TTL,
      onInvalidateAccount,
      registerRemoteInvalidator,
    }).pipe(
      Layer.provide(DatabaseLive),
      Layer.provide(SecureRandom.layerWebCrypto)
    );
  })
);

const RedisSuppressionHashKeyInvalidationLive = Layer.unwrap(
  Effect.gen(function* buildSuppressionHashKeyInvalidation() {
    const maybeRedisOption = yield* Effect.serviceOption(OptionalRedisClient);
    const maybeRedis = Option.flatten(maybeRedisOption);

    if (Option.isNone(maybeRedis)) {
      return Layer.empty;
    }

    const db = yield* Database;

    const { onEvictOrganization, registerRemoteEvictor } =
      yield* makeRedisSuppressionHashKeyInvalidation(maybeRedis.value);

    yield* Effect.acquireRelease(
      Effect.sync(() =>
        registerSuppressionHashKeyEvictionPublisher(onEvictOrganization)
      ),
      (unregister) => Effect.sync(unregister)
    );

    yield* registerRemoteEvictor((organizationId) => {
      evictOrganizationSuppressionHashKey(db, organizationId, {
        broadcast: false,
      });
    });

    return Layer.empty;
  })
).pipe(Layer.provide(DatabaseLive));

/**
 * Builds the Postgres ports, optional Redis overrides, optional direct-connection
 * partition maintenance, and the shared `SqlClient` pool **without** starting
 * `pg-boss`. Server entrypoints layer `SystemMailer` and
 * `BillingAccountsBatchedOverrideLive` above this layer and `makePgBossLive`
 * above both so `pg-boss` stops before batched flushers and the System Mailer
 * tear down on SIGTERM.
 */
export const makePostgresDataPortsLive = (options?: {
  readonly batchedApiKeys?: boolean;
  readonly batchedBillingAccounts?: boolean;
  readonly batchedCounters?: boolean;
  readonly queueEnqueueOnly?: boolean;
}) => {
  const batchedApiKeys = options?.batchedApiKeys ?? true;
  const batchedCounters = options?.batchedCounters ?? true;

  const batchedBillingAccounts =
    options?.batchedBillingAccounts ?? batchedCounters;

  const queueEnqueueOnly = options?.queueEnqueueOnly ?? false;

  const dataPorts = Layer.mergeAll(
    DatabasePortsLive,
    batchedApiKeys ? BatchedApiKeysOverrideLive : Layer.empty,
    batchedCounters ? BatchedAutomationsOverrideLive : Layer.empty,
    makeDirectPartitionsOverrideLive(queueEnqueueOnly)
  );

  const portsWithRedis = RedisOverridesLive.pipe(Layer.provideMerge(dataPorts));

  const portsWithSuppressionKeyInvalidation =
    RedisSuppressionHashKeyInvalidationLive.pipe(
      Layer.provideMerge(portsWithRedis)
    );

  const portsWithBilling = batchedBillingAccounts
    ? BillingAccountsBatchedOverrideLive.pipe(
        Layer.provideMerge(portsWithSuppressionKeyInvalidation)
      )
    : portsWithSuppressionKeyInvalidation;

  return portsWithBilling.pipe(
    Layer.provideMerge(PostgresLive),
    Layer.provide(CredentialCipherFromEnv)
  );
};

/**
 * Builds the Postgres ports, the Queue on pg-boss, optional Redis overrides
 * when `REDIS_URL` is configured, optional direct-connection partition
 * maintenance when `DATABASE_DIRECT_URL` is configured, and the `SqlClient`
 * sharing one connection pool for the whole process. Supports toggling
 * coalesced API-key `last_used_at` batching (`batchedApiKeys`), 500ms
 * coalesced hot-row counters (`batchedCounters` for `automation_step_counts`
 * and `batchedBillingAccounts` for `billing_usage_periods` plus bounded 20s
 * billing guard cache), and enqueue-only pg-boss (`queueEnqueueOnly`) for split
 * `api`/`worker` modes.
 */
export const makePostgresPortsLive = (options?: {
  readonly batchedApiKeys?: boolean;
  readonly batchedBillingAccounts?: boolean;
  readonly batchedCounters?: boolean;
  readonly queueEnqueueOnly?: boolean;
}) => {
  const queueEnqueueOnly = options?.queueEnqueueOnly ?? false;

  // WARNING: layer pg-boss above dataPorts, RedisOverridesLive, and BillingAccountsBatchedOverrideLive so graceful worker drain completes before batched flushers, Redis subscribers, and the direct partition pool close (SIGTERM ordering).
  return makePgBossLive({ enqueueOnly: queueEnqueueOnly }).pipe(
    Layer.provideMerge(makePostgresDataPortsLive(options))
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
 * atomic Redis Lua pacing with Postgres fallback. When `DATABASE_DIRECT_URL`
 * is set in worker/all modes, partition maintenance uses a dedicated 2-connection
 * direct Postgres pool so advisory locks and `DETACH PARTITION CONCURRENTLY`
 * bypass transaction-mode PgBouncer.
 */
export const PostgresPortsLive = makePostgresPortsLive();
