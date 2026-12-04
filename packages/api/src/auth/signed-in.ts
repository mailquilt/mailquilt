import { asSignedIn, Sessions } from "@repo/core";
import { UserIdSchema } from "@repo/domain";
import { DateTime, Effect, Layer, Option } from "effect";
import { HttpServerRequest } from "effect/http";

import { makeAuth } from "./better-auth.ts";
import { AuthConfig } from "./config.ts";
import { attachRateLimitHeaders } from "./rate-limit-headers.ts";

const READ_ONLY_METHODS = new Set(["GET", "HEAD"]);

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
 * Better Auth implementation of the `@repo/core` `Sessions` port for the
 * current HTTP request. Rejects requests carrying an `Authorization` header
 * (API keys cannot ride on session endpoints) and cross-origin writes.
 */
export const BetterAuthSessionsLive = Layer.effect(
  Sessions,
  Effect.gen(function* betterAuthSessions() {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const config = yield* AuthConfig;

    const authContext =
      yield* Effect.context<Effect.Services<typeof makeAuth>>();

    return {
      currentUser: Effect.gen(function* resolveSessionUser() {
        if (request.headers.authorization !== undefined) {
          return Option.none();
        }

        if (isCrossOriginWrite(request, config.appUrl)) {
          yield* Effect.logWarning("Refused a cross-origin write").pipe(
            Effect.annotateLogs({
              expectedOrigin: config.appUrl,
              receivedOrigin: request.headers.origin,
            })
          );

          return Option.none();
        }

        const auth = yield* makeAuth.pipe(Effect.provide(authContext));

        const session = yield* Effect.promise(() =>
          auth.api.getSession({
            headers: new Headers(Object.entries(request.headers)),
            query: { disableRefresh: true },
          })
        );

        if (session === null) {
          return Option.none();
        }

        return Option.some({
          email: session.user.email,
          id: UserIdSchema.make(session.user.id),
          ipAddress: clientIpFromHeaderOrPeer(request, config.clientIpHeader),
          signedInAt: DateTime.fromDateUnsafe(session.session.createdAt),
        });
      }),
    };
  })
);

/**
 * Runs `effect` as the signed-in person, read from the request's Better Auth
 * session. Without a valid session it fails with `SignInRequired`. So does a
 * write whose `Origin` is another site: browsers always send `Origin` with a
 * write, and a page on another site, even under the same domain, must not
 * ride on the session cookie.
 */
export const signedIn = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    asSignedIn(attachRateLimitHeaders),
    Effect.provide(BetterAuthSessionsLive)
  );
