import { RateLimited } from "@repo/domain";
import { Context, Duration, Effect } from "effect";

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
  }
>()("@repo/core/RateLimiter") {}

/** Rounds a rate-limit retry duration up to at least one whole second. */
export const retryAfterSecondsOf = (retryAfter: Duration.Duration) =>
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
