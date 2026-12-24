import { AccountSessions, asSignedIn, Sessions } from "@repo/core";
import { UserIdSchema } from "@repo/domain";
import { DateTime, Effect, Layer, Option, Redacted } from "effect";
import { HttpServerRequest } from "effect/http";

import { resolveBetterAuth } from "./better-auth.ts";
import { AuthConfig } from "./config.ts";
import { attachRateLimitHeaders } from "./rate-limit-headers.ts";
import { verifySignedSessionCookie } from "./session-cookie.ts";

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

const BetterAuthSessionsLive = Layer.effect(
  Sessions,
  Effect.gen(function* betterAuthSessions() {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const config = yield* AuthConfig;
    const accountSessions = yield* Effect.serviceOption(AccountSessions);

    const authContext =
      yield* Effect.context<Effect.Services<typeof resolveBetterAuth>>();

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

        const verifiedToken = verifySignedSessionCookie(
          request.headers.cookie,
          Redacted.value(config.secret)
        );

        if (Option.isNone(verifiedToken)) {
          return Option.none();
        }

        const findActiveByToken = Option.isSome(accountSessions)
          ? accountSessions.value.findActiveByToken
          : undefined;

        if (findActiveByToken !== undefined) {
          const active = yield* findActiveByToken(verifiedToken.value);

          if (Option.isNone(active)) {
            return Option.none();
          }

          return Option.some({
            email: active.value.email,
            id: active.value.userId,
            instanceAdmin: active.value.instanceAdmin,
            ipAddress: clientIpFromHeaderOrPeer(request, config.clientIpHeader),
            sessionId: active.value.sessionId,
            signedInAt: active.value.createdAt,
          });
        }

        const auth = yield* resolveBetterAuth.pipe(Effect.provide(authContext));

        const session = yield* auth.getSessionEffect({
          headers: new Headers(Object.entries(request.headers)),
          query: { disableRefresh: true },
        });

        if (session === null) {
          return Option.none();
        }

        return Option.some({
          email: session.user.email,
          id: UserIdSchema.make(session.user.id),
          instanceAdmin: session.user.instanceAdmin,
          ipAddress: clientIpFromHeaderOrPeer(request, config.clientIpHeader),
          sessionId: session.session.id,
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
