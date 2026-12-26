import { RateLimited } from "@repo/domain";
import {
  Clock,
  Config,
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  Redacted,
  Schedule,
} from "effect";
import { HttpClientRequest } from "effect/http";

import { catchNonInterruptCause } from "../shared/catch-non-interrupt.ts";

/** At most `max` requests per `window` for one key. */
export interface RateLimitRule {
  readonly max: number;
  readonly window: Duration.Duration;
}

/** Rate-limit metadata reported after checking a quota, for HTTP response headers. */
export interface RateLimitInfo {
  readonly limit: number;
  readonly remaining: number;
  readonly resetSeconds: number;
  readonly retryAfterSeconds?: number | undefined;
}

export type RateLimitDecision =
  | {
      readonly allowed: true;
      readonly limit: number;
      readonly remaining: number;
      readonly resetSeconds: number;
    }
  | {
      readonly allowed: false;
      readonly limit: number;
      readonly remaining: 0;
      readonly resetSeconds: number;
      readonly retryAfter: Duration.Duration;
    };

/** Supported storage backends for `RateLimiter`. */
export type RateLimiterBackend = "postgres" | "memory" | "redis";

const WHITESPACE_PATTERN = /\s/u;

const DEFAULT_MEMORY_MAX_KEYS = 100_000;

const MEMORY_EVICTION_SCAN_LIMIT = 64;

const DEFAULT_PRUNE_INTERVAL = Duration.seconds(60);

/**
 * Port: counts requests against a key, such as an IP address or an account,
 * in fixed windows. `consume` records the request and decides in one atomic
 * step, so concurrent requests can't all pass on a stale count.
 */
export class RateLimiter extends Context.Service<
  RateLimiter,
  {
    readonly consume: (
      key: string,
      rule: RateLimitRule
    ) => Effect.Effect<RateLimitDecision>;
    /** Reads the current window status without consuming a token. */
    readonly peek?: (
      key: string,
      rule: RateLimitRule
    ) => Effect.Effect<RateLimitDecision>;
    /** Removes expired counters from the backing store and returns the number pruned. */
    readonly pruneExpired?: Effect.Effect<number> | undefined;
  }
>()("@repo/core/RateLimiter") {}

const REDIS_DB_PATHNAME_PATTERN = /^\/(?:0|[1-9]\d*)?$/u;

const canDecodeUriComponent = (value: string) => {
  try {
    decodeURIComponent(value);

    return true;
  } catch {
    return false;
  }
};

/**
 * Parses and validates optional `REDIS_URL`. Unset or blank disables Redis
 * (`Option.none()`). Non-empty values must be valid `redis://` or `rediss://`
 * URLs with a non-empty host, optional non-negative integer DB pathname, and
 * valid percent-encoded credentials; invalid values die without echoing
 * credentials.
 */
export const parseRedisUrl = (raw: string | undefined) => {
  const trimmed = raw?.trim() ?? "";

  if (trimmed === "") {
    return Effect.succeed(Option.none<Redacted.Redacted<string>>());
  }

  if (WHITESPACE_PATTERN.test(trimmed)) {
    return Effect.die(
      new Error("REDIS_URL must be a valid redis:// or rediss:// URL.")
    );
  }

  const parsed = HttpClientRequest.toUrl(HttpClientRequest.get(trimmed));

  if (
    Option.isNone(parsed) ||
    (parsed.value.protocol !== "redis:" &&
      parsed.value.protocol !== "rediss:") ||
    parsed.value.hostname.length === 0 ||
    (parsed.value.pathname !== "" &&
      !REDIS_DB_PATHNAME_PATTERN.test(parsed.value.pathname)) ||
    !canDecodeUriComponent(parsed.value.username) ||
    !canDecodeUriComponent(parsed.value.password)
  ) {
    return Effect.die(
      new Error("REDIS_URL must be a valid redis:// or rediss:// URL.")
    );
  }

  return Effect.succeed(Option.some(Redacted.make(trimmed)));
};

/** Reads and validates optional `REDIS_URL` from the environment, failing fast on invalid values. */
export const readRedisUrl = Effect.gen(function* readRedisUrlFromEnv() {
  const raw = yield* Config.option(Config.Redacted("REDIS_URL")).pipe(
    Effect.orDie
  );

  return yield* parseRedisUrl(
    raw.pipe(Option.map(Redacted.value), Option.getOrUndefined)
  );
});

/**
 * Parses and validates `RATE_LIMITER_BACKEND` (`"postgres"`, `"memory"`, or
 * `"redis"`). When unset/blank, selects `"redis"` if `REDIS_URL` is configured
 * and `"postgres"` otherwise. Explicit `"redis"` without `REDIS_URL` fails fast.
 */
export const parseRateLimiterBackend = (
  raw: string | undefined,
  options?: { readonly hasRedisUrl?: boolean }
) => {
  const hasRedisUrl = options?.hasRedisUrl ?? false;
  const trimmed = raw?.trim().toLowerCase() ?? "";

  if (trimmed === "") {
    return Effect.succeed<RateLimiterBackend>(
      hasRedisUrl ? "redis" : "postgres"
    );
  }

  if (trimmed === "postgres") {
    return Effect.succeed<RateLimiterBackend>("postgres");
  }

  if (trimmed === "memory") {
    return Effect.succeed<RateLimiterBackend>("memory");
  }

  if (trimmed === "redis") {
    if (!hasRedisUrl) {
      return Effect.die(
        new Error("RATE_LIMITER_BACKEND=redis requires REDIS_URL to be set.")
      );
    }

    return Effect.succeed<RateLimiterBackend>("redis");
  }

  return Effect.die(
    new Error('RATE_LIMITER_BACKEND must be "postgres", "memory", or "redis".')
  );
};

/**
 * Reads and validates `REDIS_URL` and `RATE_LIMITER_BACKEND` from the
 * environment, failing fast on invalid or incompatible values.
 */
export const readRateLimiterBackend = Effect.gen(
  function* readBackendFromEnv() {
    const redisUrl = yield* readRedisUrl;

    const raw = yield* Config.option(
      Config.String("RATE_LIMITER_BACKEND")
    ).pipe(Effect.orDie);

    return yield* parseRateLimiterBackend(Option.getOrUndefined(raw), {
      hasRedisUrl: Option.isSome(redisUrl),
    });
  }
);

/**
 * Startup validation layer that fails fast on invalid `REDIS_URL` or
 * `RATE_LIMITER_BACKEND` values before boot migrations run.
 */
export const RateLimiterConfigFromEnv = Layer.effectDiscard(
  readRateLimiterBackend
);

const retryAfterSecondsOf = (retryAfter: Duration.Duration) =>
  Math.max(1, Math.ceil(Duration.toSeconds(retryAfter)));

/**
 * Consumes one token from `RateLimiter` for `key` under `rule`, optionally
 * reporting quota metadata via `onRateLimit`, and fails with `RateLimited`
 * when the quota is exhausted.
 */
export const consumeRateLimit = <R = never>(
  key: string,
  rule: RateLimitRule,
  onRateLimit?: (info: RateLimitInfo) => Effect.Effect<void, never, R>
) =>
  Effect.gen(function* consumeLimit() {
    const limiter = yield* RateLimiter;
    const decision = yield* limiter.consume(key, rule);

    const retryAfterSeconds = decision.allowed
      ? undefined
      : retryAfterSecondsOf(decision.retryAfter);

    if (onRateLimit !== undefined) {
      yield* onRateLimit({
        limit: decision.limit,
        remaining: decision.remaining,
        resetSeconds: decision.resetSeconds,
        retryAfterSeconds,
      });
    }

    if (!decision.allowed) {
      return yield* new RateLimited({
        retryAfterSeconds: retryAfterSeconds ?? 1,
      });
    }
  });

/** Prunes expired counters from the active `RateLimiter` backend. */
export const pruneExpiredRateLimits = Effect.gen(function* pruneRateLimits() {
  const limiter = yield* RateLimiter;

  return limiter.pruneExpired === undefined ? 0 : yield* limiter.pruneExpired;
});

/**
 * Creates a single-replica in-memory fixed-window rate limiter with bounded map
 * capacity (`maxKeys`), deterministic `Clock` support (`TestClock` compatible),
 * and expired-first eviction so IP floods cannot exhaust process memory.
 */
export const makeInMemoryRateLimiter = (options?: {
  readonly maxKeys?: number | undefined;
}) => {
  const maxKeys = Math.max(1, options?.maxKeys ?? DEFAULT_MEMORY_MAX_KEYS);
  const entries = new Map<string, { count: number; resetAtMs: number }>();

  const makeRoom = (now: number) => {
    if (entries.size < maxKeys) {
      return;
    }

    let scanned = 0;

    for (const [candidateKey, candidate] of entries) {
      if (candidate.resetAtMs <= now) {
        entries.delete(candidateKey);
      }

      scanned += 1;

      if (entries.size < maxKeys || scanned >= MEMORY_EVICTION_SCAN_LIMIT) {
        break;
      }
    }

    while (entries.size >= maxKeys) {
      const oldestKey = entries.keys().next().value;

      if (oldestKey === undefined) {
        break;
      }

      entries.delete(oldestKey);
    }
  };

  return {
    consume: (key: string, rule: RateLimitRule) =>
      Effect.gen(function* consumeInMemory() {
        const now = yield* Clock.currentTimeMillis;
        const windowMs = Duration.toMillis(rule.window);
        const existing = entries.get(key);

        let count: number;
        let resetAtMs: number;

        if (existing !== undefined && existing.resetAtMs > now) {
          existing.count += 1;
          ({ count, resetAtMs } = existing);
        } else {
          if (existing === undefined) {
            makeRoom(now);
          } else {
            entries.delete(key);
          }

          count = 1;
          resetAtMs = now + windowMs;
          entries.set(key, { count, resetAtMs });
        }

        const remainingMs = Math.max(0, resetAtMs - now);
        const resetSeconds = Math.ceil(remainingMs / 1000);

        if (count <= rule.max) {
          return {
            allowed: true,
            limit: rule.max,
            remaining: Math.max(0, rule.max - count),
            resetSeconds,
          } as const;
        }

        return {
          allowed: false,
          limit: rule.max,
          remaining: 0,
          resetSeconds,
          retryAfter: Duration.millis(remainingMs),
        } as const;
      }),

    peek: (key: string, rule: RateLimitRule) =>
      Effect.gen(function* peekInMemory() {
        const now = yield* Clock.currentTimeMillis;
        const windowMs = Duration.toMillis(rule.window);
        const existing = entries.get(key);

        if (existing === undefined || existing.resetAtMs <= now) {
          return {
            allowed: true,
            limit: rule.max,
            remaining: rule.max,
            resetSeconds: Math.ceil(windowMs / 1000),
          } as const;
        }

        const remainingMs = Math.max(0, existing.resetAtMs - now);
        const resetSeconds = Math.ceil(remainingMs / 1000);

        if (existing.count < rule.max) {
          return {
            allowed: true,
            limit: rule.max,
            remaining: rule.max - existing.count,
            resetSeconds,
          } as const;
        }

        return {
          allowed: false,
          limit: rule.max,
          remaining: 0,
          resetSeconds,
          retryAfter: Duration.millis(remainingMs),
        } as const;
      }),

    pruneExpired: Effect.gen(function* pruneMemoryEntries() {
      const now = yield* Clock.currentTimeMillis;
      let pruned = 0;

      for (const [candidateKey, candidate] of entries) {
        if (candidate.resetAtMs <= now) {
          entries.delete(candidateKey);
          pruned += 1;
        }
      }

      return pruned;
    }),
  };
};

/**
 * Opt-in single-replica in-memory fixed-window rate limiter layer with bounded
 * map capacity (`maxKeys`), deterministic `Clock` support (`TestClock`
 * compatible), and expired-first eviction so IP floods cannot exhaust process
 * memory.
 */
export const makeRateLimiterMemoryLive = (options?: {
  readonly maxKeys?: number | undefined;
}) => Layer.sync(RateLimiter, () => makeInMemoryRateLimiter(options));

/** Default bounded in-memory `RateLimiter` layer for single-replica deployments. */
export const RateLimiterMemoryLive = makeRateLimiterMemoryLive();

/**
 * Runs a scoped background sweep that periodically prunes expired rate-limit
 * counters (every 60s by default). Automatically interrupted when its scope
 * closes, leaving no dangling timers.
 */
export const makeRateLimiterPrunerLive = (
  interval: Duration.Duration = DEFAULT_PRUNE_INTERVAL
) =>
  Layer.effectDiscard(
    Effect.gen(function* startRateLimiterPruner() {
      const limiter = yield* RateLimiter;

      if (limiter.pruneExpired === undefined) {
        return;
      }

      const sweep = limiter.pruneExpired.pipe(
        Effect.asVoid,
        catchNonInterruptCause(() =>
          Effect.logWarning("Failed to prune expired rate-limit counters")
        )
      );

      yield* Effect.forkScoped(
        Effect.sleep(interval).pipe(
          Effect.andThen(Effect.repeat(sweep, Schedule.spaced(interval)))
        )
      );
    })
  );
