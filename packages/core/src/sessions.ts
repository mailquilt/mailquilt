import {
  DASHBOARD_API_RATE_LIMIT,
  RateLimited,
  SignInRequired,
} from "@repo/domain";
import { Context, Duration, Effect, Option } from "effect";

import { CurrentUser } from "./current-user.ts";
import type { SessionUser } from "./current-user.ts";
import { RateLimiter } from "./rate-limiter.ts";

/** Port: verifies the current request's session and returns the signed-in person. */
export class Sessions extends Context.Service<
  Sessions,
  {
    /**
     * Resolves the signed-in user for the current request, or `None` when
     * unauthenticated.
     */
    readonly currentUser: Effect.Effect<Option.Option<SessionUser>>;
  }
>()("@repo/core/Sessions") {}

/** Rate-limit metadata reported by `asSignedIn` for HTTP response headers. */
export interface SessionRateLimitInfo {
  readonly limit: number;
  readonly remaining: number;
  readonly resetSeconds: number;
  readonly retryAfterSeconds?: number | undefined;
}

const DASHBOARD_API_RATE_LIMIT_RULE = {
  max: DASHBOARD_API_RATE_LIMIT.max,
  window: Duration.minutes(DASHBOARD_API_RATE_LIMIT.minutes),
};

/**
 * Runs `effect` as the signed-in person resolved through the `Sessions` port,
 * enforcing the per-user Dashboard API rate limit (300 requests per minute).
 * Fails with `SignInRequired` when unauthenticated or `RateLimited` when the
 * limit is exceeded. This is the only place `CurrentUser` comes from.
 */
export const asSignedIn =
  <R2 = never>(
    onRateLimit?: (info: SessionRateLimitInfo) => Effect.Effect<void, never, R2>
  ) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.gen(function* signedInPerson() {
      const sessions = yield* Sessions;
      const user = yield* sessions.currentUser;

      if (Option.isNone(user)) {
        return yield* new SignInRequired();
      }

      const rateLimiter = yield* RateLimiter;

      const decision = yield* rateLimiter.consume(
        `dashboard-api:user:${user.value.id}`,
        DASHBOARD_API_RATE_LIMIT_RULE
      );

      const retryAfterSeconds = decision.allowed
        ? undefined
        : Math.max(1, Math.ceil(Duration.toSeconds(decision.retryAfter)));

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

      return yield* effect.pipe(Effect.provideService(CurrentUser, user.value));
    });
