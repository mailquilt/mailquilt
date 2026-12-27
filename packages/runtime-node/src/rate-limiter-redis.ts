import { RateLimiter } from "@repo/core";
import type { RateLimitDecision, RateLimitRule } from "@repo/core";
import { Duration, Effect, Layer, Option, Predicate } from "effect";

import {
  OptionalRedisClient,
  REDIS_COMMAND_TIMEOUT_MS,
  scrubRedisError,
} from "./redis.ts";
import type { RedisConnection, RedisEvalReply } from "./redis.ts";

export const RATE_LIMIT_KEY_PREFIX = "mailquilt:rl:";

const RATE_LIMIT_LUA = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  return {1, tonumber(ARGV[1])}
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl == -1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
elseif ttl <= 0 then
  redis.call('SET', KEYS[1], 1, 'PX', ARGV[1])
  return {1, tonumber(ARGV[1])}
end
return {count, ttl}
`;

const RATE_LIMIT_PEEK_LUA = `
local raw = redis.call('GET', KEYS[1])
if not raw then
  return {0, 0}
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl <= 0 then
  return {0, 0}
end
return {tonumber(raw), ttl}
`;

const backendFailureDecisions = new WeakSet<RateLimitDecision>();

/** Returns true when a `RateLimitDecision` came from a Redis error or timeout rather than an actual limit hit. */
export const isRateLimitBackendFailure = (decision: RateLimitDecision) =>
  backendFailureDecisions.has(decision);

const failClosedDecision = (rule: RateLimitRule) => {
  const decision: RateLimitDecision = {
    allowed: false,
    limit: rule.max,
    remaining: 0,
    resetSeconds: 1,
    retryAfter: Duration.seconds(1),
  };

  backendFailureDecisions.add(decision);

  return decision;
};

const parseFiniteReplyNumber = (value: string | number | null | undefined) => {
  if (Predicate.isNumber(value)) {
    return Number.isFinite(value) ? value : null;
  }

  if (Predicate.isString(value) && value.trim() !== "") {
    const parsed = Number(value);

    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
};

const parseRateLimitReply = (reply: RedisEvalReply, minCount = 1) => {
  if (!Array.isArray(reply) || reply.length !== 2) {
    return null;
  }

  const count = parseFiniteReplyNumber(reply[0]);
  const pttlMs = parseFiniteReplyNumber(reply[1]);

  if (count === null || pttlMs === null || count < minCount) {
    return null;
  }

  return { count, pttlMs };
};

/**
 * Creates an atomic, fail-closed fixed-window `RateLimiter` backed by a single
 * Redis Lua script (`INCR` + `PEXPIRE` on creation or missing TTL, resetting
 * the counter when `PTTL <= 0`). On any Redis error or command timeout, logs a
 * scrubbed warning and fails closed (`allowed: false`, `retryAfter: 1s`).
 */
export const makeRateLimiterRedis = (
  connection: RedisConnection,
  options?: { readonly commandTimeoutMs?: number }
) => {
  const commandTimeoutMs =
    options?.commandTimeoutMs ?? REDIS_COMMAND_TIMEOUT_MS;

  const consume = (key: string, rule: RateLimitRule) => {
    const windowMs = Math.max(1, Math.ceil(Duration.toMillis(rule.window)));

    return Effect.tryPromise({
      catch: (cause) => cause,
      try: (signal) =>
        connection.evalSha(
          RATE_LIMIT_LUA,
          {
            arguments: [String(windowMs)],
            keys: [`${RATE_LIMIT_KEY_PREFIX}${key}`],
          },
          signal
        ),
    }).pipe(
      Effect.timeoutOrElse({
        duration: Duration.millis(commandTimeoutMs),
        orElse: () =>
          Effect.fail(new Error("Redis rate limiter command timed out")),
      }),
      Effect.flatMap((reply) => {
        const parsed = parseRateLimitReply(reply);

        if (parsed === null) {
          return Effect.fail(new Error("Unexpected Redis rate limiter reply"));
        }

        const remainingMs = Math.max(0, parsed.pttlMs);
        const resetSeconds = Math.ceil(remainingMs / 1000);

        if (parsed.count <= rule.max) {
          return Effect.succeed<RateLimitDecision>({
            allowed: true,
            limit: rule.max,
            remaining: Math.max(0, rule.max - parsed.count),
            resetSeconds,
          });
        }

        return Effect.succeed<RateLimitDecision>({
          allowed: false,
          limit: rule.max,
          remaining: 0,
          resetSeconds,
          retryAfter: Duration.millis(remainingMs),
        });
      }),
      Effect.matchEffect({
        onFailure: (error) =>
          Effect.logWarning(
            "Redis rate limiter failed; failing closed for this request"
          ).pipe(
            Effect.annotateLogs({ reason: scrubRedisError(error) }),
            Effect.as<RateLimitDecision>(failClosedDecision(rule))
          ),
        onSuccess: (decision) => Effect.succeed(decision),
      })
    );
  };

  const peek = (key: string, rule: RateLimitRule) => {
    const windowMs = Math.max(1, Math.ceil(Duration.toMillis(rule.window)));

    return Effect.tryPromise({
      catch: (cause) => cause,
      try: (signal) =>
        connection.evalSha(
          RATE_LIMIT_PEEK_LUA,
          {
            arguments: [],
            keys: [`${RATE_LIMIT_KEY_PREFIX}${key}`],
          },
          signal
        ),
    }).pipe(
      Effect.timeoutOrElse({
        duration: Duration.millis(commandTimeoutMs),
        orElse: () =>
          Effect.fail(new Error("Redis rate limiter peek timed out")),
      }),
      Effect.flatMap((reply) => {
        const parsed = parseRateLimitReply(reply, 0);

        if (parsed === null) {
          return Effect.fail(new Error("Unexpected Redis rate limiter reply"));
        }

        if (parsed.count === 0 || parsed.pttlMs <= 0) {
          return Effect.succeed<RateLimitDecision>({
            allowed: true,
            limit: rule.max,
            remaining: rule.max,
            resetSeconds: Math.ceil(windowMs / 1000),
          });
        }

        const remainingMs = Math.max(0, parsed.pttlMs);
        const resetSeconds = Math.ceil(remainingMs / 1000);

        if (parsed.count < rule.max) {
          return Effect.succeed<RateLimitDecision>({
            allowed: true,
            limit: rule.max,
            remaining: rule.max - parsed.count,
            resetSeconds,
          });
        }

        return Effect.succeed<RateLimitDecision>({
          allowed: false,
          limit: rule.max,
          remaining: 0,
          resetSeconds,
          retryAfter: Duration.millis(remainingMs),
        });
      }),
      Effect.matchEffect({
        onFailure: (error) =>
          Effect.logWarning(
            "Redis rate limiter peek failed; failing closed for this request"
          ).pipe(
            Effect.annotateLogs({ reason: scrubRedisError(error) }),
            Effect.as<RateLimitDecision>(failClosedDecision(rule))
          ),
        onSuccess: (decision) => Effect.succeed(decision),
      })
    );
  };

  return {
    consume,
    peek,
  };
};

/** Layer providing the atomic fail-closed Redis `RateLimiter` from `OptionalRedisClient`. */
export const RateLimiterRedisLive = Layer.effect(
  RateLimiter,
  Effect.gen(function* buildRateLimiterRedis() {
    const maybeRedis = yield* OptionalRedisClient;

    if (Option.isNone(maybeRedis)) {
      return yield* Effect.die(
        new Error("RATE_LIMITER_BACKEND=redis requires REDIS_URL to be set.")
      );
    }

    return makeRateLimiterRedis(maybeRedis.value);
  })
);
