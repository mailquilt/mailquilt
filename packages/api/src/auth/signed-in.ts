import { CurrentUser, RateLimiter } from "@repo/core";
import {
  DASHBOARD_API_RATE_LIMIT,
  RateLimited,
  SignInRequired,
  UserIdSchema,
} from "@repo/domain";
import { DateTime, Duration, Effect, Option } from "effect";
import { HttpServerRequest } from "effect/http";

import { makeAuth } from "./better-auth.ts";
import { AuthConfig } from "./config.ts";
import { attachRateLimitHeaders } from "./rate-limit-headers.ts";

const READ_ONLY_METHODS = new Set(["GET", "HEAD"]);

const DASHBOARD_API_RATE_LIMIT_RULE = {
  max: DASHBOARD_API_RATE_LIMIT.max,
  window: Duration.minutes(DASHBOARD_API_RATE_LIMIT.minutes),
};

const clientIpFromHeaderOrPeer = (
  request: HttpServerRequest.HttpServerRequest,
  header: Option.Option<string>
) =>
  Option.match(header, {
    onNone: () => request.remoteAddress,
    onSome: (name) => Option.fromNullishOr(request.headers[name]),
  });

const isCrossOriginWrite = (
  request: HttpServerRequest.HttpServerRequest,
  appOrigin: string
) =>
  !READ_ONLY_METHODS.has(request.method) &&
  request.headers.origin !== undefined &&
  request.headers.origin !== appOrigin;

/**
 * Runs `effect` as the signed-in person, read from the request's Better Auth
 * session. Without a valid session it fails with `SignInRequired`. So does a
 * write whose `Origin` is another site: browsers always send `Origin` with a
 * write, and a page on another site, even under the same domain, must not
 * ride on the session cookie.
 */
export const signedIn = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* signedInPerson() {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const config = yield* AuthConfig;

    if (request.headers.authorization !== undefined) {
      return yield* new SignInRequired();
    }

    if (isCrossOriginWrite(request, config.appUrl)) {
      yield* Effect.logWarning("Refused a cross-origin write").pipe(
        Effect.annotateLogs({
          expectedOrigin: config.appUrl,
          receivedOrigin: request.headers.origin,
        })
      );

      return yield* new SignInRequired();
    }

    const auth = yield* makeAuth;

    const session = yield* Effect.promise(() =>
      auth.api.getSession({
        headers: new Headers(Object.entries(request.headers)),
        query: { disableRefresh: true },
      })
    );

    if (session === null) {
      return yield* new SignInRequired();
    }

    const userId = UserIdSchema.make(session.user.id);
    const rateLimiter = yield* RateLimiter;

    const decision = yield* rateLimiter.consume(
      `dashboard-api:user:${userId}`,
      DASHBOARD_API_RATE_LIMIT_RULE
    );

    const retryAfterSeconds = decision.allowed
      ? undefined
      : Math.max(1, Math.ceil(Duration.toSeconds(decision.retryAfter)));

    yield* attachRateLimitHeaders({
      limit: decision.limit,
      remaining: decision.remaining,
      resetSeconds: decision.resetSeconds,
      retryAfterSeconds,
    });

    if (!decision.allowed) {
      return yield* new RateLimited({
        retryAfterSeconds: retryAfterSeconds ?? 1,
      });
    }

    return yield* effect.pipe(
      Effect.provideService(CurrentUser, {
        email: session.user.email,
        id: userId,
        ipAddress: clientIpFromHeaderOrPeer(request, config.clientIpHeader),
        signedInAt: DateTime.fromDateUnsafe(session.session.createdAt),
      })
    );
  });
