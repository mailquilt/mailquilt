import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

import type { RedisClientType } from "@redis/client";
import { readRedisUrl, scrubLogText } from "@repo/core";
import { Context, Effect, Layer, Option, Predicate, Redacted } from "effect";

const REDIS_CONNECT_TIMEOUT_MS = 5000;

const REDIS_SOCKET_TIMEOUT_MS = 35_000;

export const REDIS_COMMAND_TIMEOUT_MS = 2000;

const REDIS_SHUTDOWN_TIMEOUT_MS = 2000;

const REDIS_PING_INTERVAL_MS = 15_000;

const REDIS_PUBSUB_PING_INTERVAL_MS = REDIS_PING_INTERVAL_MS;

const REDIS_INITIAL_CONNECT_RETRIES = 2;

const REDIS_MAX_RECONNECT_DELAY_MS = 5000;

const REDIS_URL_PATTERN = /\brediss?:\/\/[^\s)'"`<>]+/giu;

interface RedisEvalOptions {
  readonly arguments: readonly string[];
  readonly keys: readonly string[];
}

type RedisEvalScalar = string | number | null;

export type RedisEvalReply = RedisEvalScalar | readonly RedisEvalScalar[];

const isRedisEvalScalar = (value: unknown): value is RedisEvalScalar =>
  Predicate.isString(value) || Predicate.isNumber(value) || value === null;

const isRedisEvalReply = (value: unknown): value is RedisEvalReply =>
  isRedisEvalScalar(value) ||
  (Array.isArray(value) && value.every(isRedisEvalScalar));

const scriptShaCache = new Map<string, string>();

const sha1OfScript = (script: string) => {
  const cached = scriptShaCache.get(script);

  if (cached !== undefined) {
    return cached;
  }

  const sha = createHash("sha1").update(script, "utf-8").digest("hex");

  scriptShaCache.set(script, sha);

  return sha;
};

/** Dedicated Redis Pub/Sub subscriber handle. */
export interface RedisSubscriberHandle {
  readonly close: () => Promise<void>;
  readonly subscribe: (
    channel: string,
    listener: (message: string, channel: string) => void
  ) => Promise<void>;
}

/** Scoped Redis command connection and Pub/Sub subscriber factory. */
export interface RedisConnection {
  readonly eval: (
    script: string,
    options: RedisEvalOptions,
    signal: AbortSignal
  ) => Promise<RedisEvalReply>;
  readonly evalSha: (
    script: string,
    options: RedisEvalOptions,
    signal: AbortSignal
  ) => Promise<RedisEvalReply>;
  readonly openSubscriber: () => Effect.Effect<RedisSubscriberHandle, unknown>;
  readonly publish: (
    channel: string,
    message: string,
    signal: AbortSignal
  ) => Promise<number>;
}

/** Optional configuration overrides for a scoped Redis client. */
export interface RedisClientLayerOptions {
  readonly connectTimeoutMs?: number;
  readonly initialConnectRetries?: number;
  readonly socketTimeoutMs?: number;
}

/**
 * Runtime service exposing the active Redis connection when `REDIS_URL` is set,
 * or `Option.none()` when running in Postgres-only mode (ADR 0022).
 */
export class OptionalRedisClient extends Context.Service<
  OptionalRedisClient,
  Option.Option<RedisConnection>
>()("@repo/runtime-node/OptionalRedisClient") {}

const scrubRedisText = (text: string) =>
  scrubLogText(text.replaceAll(REDIS_URL_PATTERN, "[redacted-redis-url]"));

const singleErrorMessageOf = (cause: unknown) => {
  if (cause instanceof Error) {
    return cause.message.length > 0 ? cause.message : cause.name;
  }

  return String(cause);
};

const rawErrorMessageOf = (cause: unknown) => {
  if (cause instanceof AggregateError) {
    if (cause.message.length > 0) {
      return cause.message;
    }

    const inner = cause.errors.map(singleErrorMessageOf).filter(Boolean);

    if (inner.length > 0) {
      return inner.join("; ");
    }

    return cause.name;
  }

  return singleErrorMessageOf(cause);
};

/** Extracts a safe, scrubbed summary of a Redis error without leaking URLs or credentials. */
export const scrubRedisError = (cause: unknown) =>
  scrubRedisText(rawErrorMessageOf(cause));

const makeReconnectStrategy = (options: {
  readonly hasConnected: () => boolean;
  readonly initialConnectRetries: number;
  readonly isClosing: () => boolean;
}) => {
  const { hasConnected, initialConnectRetries, isClosing } = options;

  return (retries: number) => {
    if (isClosing()) {
      return false;
    }

    if (!hasConnected() && retries >= initialConnectRetries) {
      return false;
    }

    return Math.min(
      100 * 2 ** Math.min(retries, 6),
      REDIS_MAX_RECONNECT_DELAY_MS
    );
  };
};

const rejectAfterTimeout = async (
  timeoutMs: number,
  timeoutMessage: string,
  signal: AbortSignal
) => {
  await delay(timeoutMs, undefined, { signal });
  throw new Error(timeoutMessage);
};

const withTimeoutPromise = async <T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string
) => {
  const controller = new AbortController();

  try {
    return await Promise.race([
      promise,
      rejectAfterTimeout(timeoutMs, timeoutMessage, controller.signal),
    ]);
  } finally {
    controller.abort();
  }
};

type AnyRedisClient = Pick<
  RedisClientType,
  "close" | "connect" | "destroy" | "isOpen" | "isReady"
>;

const closeClientSafely = async (client: AnyRedisClient) => {
  if (!client.isOpen) {
    client.destroy();

    return;
  }

  if (!client.isReady) {
    client.destroy();

    return;
  }

  try {
    await withTimeoutPromise(
      client.close(),
      REDIS_SHUTDOWN_TIMEOUT_MS,
      "Redis close timed out"
    );
  } catch {
    client.destroy();
  }
};

const connectClientBounded = async (
  client: AnyRedisClient,
  timeoutMs: number
) => {
  try {
    await withTimeoutPromise(
      client.connect(),
      timeoutMs,
      `Redis connect timed out after ${timeoutMs}ms`
    );
  } catch (error) {
    client.destroy();
    throw error;
  }
};

const acquireRedisConnection = (
  url: Redacted.Redacted<string>,
  options?: RedisClientLayerOptions
) =>
  Effect.gen(function* connectScopedRedis() {
    const context = yield* Effect.context<never>();
    const runFork = Effect.runForkWith(context);

    const connectTimeoutMs =
      options?.connectTimeoutMs ?? REDIS_CONNECT_TIMEOUT_MS;

    const socketTimeoutMs = options?.socketTimeoutMs ?? REDIS_SOCKET_TIMEOUT_MS;

    const pingIntervalMs = Math.min(
      REDIS_PING_INTERVAL_MS,
      Math.max(50, Math.floor(socketTimeoutMs / 2))
    );

    const initialConnectRetries =
      options?.initialConnectRetries ?? REDIS_INITIAL_CONNECT_RETRIES;

    let hasConnected = false;
    let closing = false;

    const { createClient } = yield* Effect.tryPromise({
      catch: (cause) =>
        new Error(`Failed to load @redis/client: ${scrubRedisError(cause)}`),
      try: () => import("@redis/client"),
    }).pipe(Effect.orDie);

    const client = createClient({
      disableOfflineQueue: true,
      pingInterval: pingIntervalMs,
      socket: {
        connectTimeout: connectTimeoutMs,
        reconnectStrategy: makeReconnectStrategy({
          hasConnected: () => hasConnected,
          initialConnectRetries,
          isClosing: () => closing,
        }),
        socketTimeout: socketTimeoutMs,
      },
      url: Redacted.value(url),
    });

    client.on("ready", () => {
      hasConnected = true;
    });

    client.on("error", (error) => {
      if (closing) {
        return;
      }

      runFork(
        Effect.logWarning("Redis client emitted an error").pipe(
          Effect.annotateLogs({ reason: scrubRedisError(error) })
        )
      );
    });

    yield* Effect.acquireRelease(
      Effect.tryPromise({
        catch: (cause) =>
          new Error(`Failed to connect to Redis: ${scrubRedisError(cause)}`),
        try: () => connectClientBounded(client, connectTimeoutMs + 2000),
      }).pipe(Effect.orDie),
      () =>
        Effect.promise(async () => {
          closing = true;
          await closeClientSafely(client);
        }).pipe(Effect.ignore)
    );

    const openSubscriber = () =>
      Effect.tryPromise({
        catch: (cause) => cause,
        try: async () => {
          let subHasConnected = false;
          let subClosing = false;

          const { socketTimeout: _omittedSocketTimeout, ...baseSocket } =
            client.options.socket ?? {};

          // WARNING: preserve TLS/host/port options parsed from `rediss://` while disabling idle `socketTimeout` on the dedicated Pub/Sub connection.
          const subscriber = client.duplicate({
            disableOfflineQueue: true,
            pingInterval: REDIS_PUBSUB_PING_INTERVAL_MS,
            socket: {
              ...baseSocket,
              connectTimeout: connectTimeoutMs,
              reconnectStrategy: makeReconnectStrategy({
                hasConnected: () => subHasConnected,
                initialConnectRetries,
                isClosing: () => subClosing,
              }),
            },
          });

          subscriber.on("ready", () => {
            subHasConnected = true;
          });

          subscriber.on("error", (error) => {
            if (subClosing) {
              return;
            }

            runFork(
              Effect.logWarning(
                "Redis Pub/Sub subscriber emitted an error"
              ).pipe(Effect.annotateLogs({ reason: scrubRedisError(error) }))
            );
          });

          await connectClientBounded(subscriber, connectTimeoutMs + 2000);

          return {
            close: async () => {
              subClosing = true;
              await closeClientSafely(subscriber);
            },
            subscribe: (channel, listener) =>
              subscriber.subscribe(channel, (message, incomingChannel) => {
                listener(message, incomingChannel);
              }),
          } satisfies RedisSubscriberHandle;
        },
      });

    return {
      eval: async (script, evalOptions, signal) => {
        const reply = await client.withAbortSignal(signal).eval(script, {
          arguments: [...evalOptions.arguments],
          keys: [...evalOptions.keys],
        });

        if (!isRedisEvalReply(reply)) {
          throw new Error("Unexpected Redis eval reply shape");
        }

        return reply;
      },
      evalSha: async (script, evalOptions, signal) => {
        const sha = sha1OfScript(script);

        const args = {
          arguments: [...evalOptions.arguments],
          keys: [...evalOptions.keys],
        };

        try {
          const reply = await client.withAbortSignal(signal).evalSha(sha, args);

          if (!isRedisEvalReply(reply)) {
            throw new Error("Unexpected Redis eval reply shape");
          }

          return reply;
        } catch (error) {
          if (!(error instanceof Error && error.message.includes("NOSCRIPT"))) {
            throw error;
          }

          const reply = await client.withAbortSignal(signal).eval(script, args);

          if (!isRedisEvalReply(reply)) {
            throw new Error("Unexpected Redis eval reply shape", {
              cause: error,
            });
          }

          return reply;
        }
      },
      openSubscriber,
      publish: (channel, message, signal) =>
        client.withAbortSignal(signal).publish(channel, message),
    } satisfies RedisConnection;
  });

/** Layer providing a scoped `OptionalRedisClient` for an explicit `REDIS_URL`. */
export const makeRedisClientLive = (
  url: Redacted.Redacted<string>,
  options?: RedisClientLayerOptions
) =>
  Layer.effect(
    OptionalRedisClient,
    Effect.map(acquireRedisConnection(url, options), Option.some)
  );

/**
 * Layer providing `OptionalRedisClient` from `REDIS_URL`. When `REDIS_URL` is
 * unset or blank, provides `Option.none()` without executing any Redis client code.
 */
export const RedisClientFromEnv = Layer.unwrap(
  Effect.gen(function* redisClientFromEnv() {
    const redisUrl = yield* readRedisUrl;

    if (Option.isNone(redisUrl)) {
      return Layer.succeed(OptionalRedisClient, Option.none());
    }

    return makeRedisClientLive(redisUrl.value);
  })
);
