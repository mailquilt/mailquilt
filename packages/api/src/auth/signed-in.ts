import {
  AccountSessions,
  asSignedIn,
  DeploymentMode,
  Sessions,
} from "@repo/core";
import { OrganizationIdSchema, UserIdSchema } from "@repo/domain";
import { DateTime, Effect, Option, Redacted, Schema } from "effect";
import { HttpServerRequest } from "effect/http";

import { resolveBetterAuth } from "./better-auth.ts";
import { AuthConfig } from "./config.ts";
import { attachRateLimitHeaders } from "./rate-limit-headers.ts";
import { verifySignedSessionCookie } from "./session-cookie.ts";

const READ_ONLY_METHODS = new Set(["GET", "HEAD"]);

const ORG_SCOPED_PATH =
  /^\/api\/organizations\/(?<organizationId>org_[0-9a-z]+)(?:\/|$)/u;

const decodeOrganizationId = Schema.decodeUnknownOption(OrganizationIdSchema);

const organizationIdFromUrl = (url: string) => {
  const queryIndex = url.indexOf("?");
  const pathname = queryIndex === -1 ? url : url.slice(0, queryIndex);
  const match = ORG_SCOPED_PATH.exec(pathname);
  const raw = match?.groups?.organizationId;

  if (raw === undefined) {
    return Option.none();
  }

  return decodeOrganizationId(raw);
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

const makeBetterAuthSessions = Effect.gen(function* betterAuthSessions() {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const config = yield* AuthConfig;
  const accountSessions = yield* Effect.serviceOption(AccountSessions);
  const deploymentMode = yield* Effect.serviceOption(DeploymentMode);

  const authContext =
    yield* Effect.context<Effect.Services<typeof resolveBetterAuth>>();

  const hosted = Option.isSome(deploymentMode) && deploymentMode.value.hosted;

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

      if (Option.isSome(accountSessions)) {
        const orgId = organizationIdFromUrl(request.url);

        let active:
          | Option.Option<
              Effect.Success<
                NonNullable<
                  AccountSessions["Service"]["findActiveByToken"]
                > extends (...args: never[]) => infer Out
                  ? Out
                  : never
              > extends Option.Option<infer Session>
                ? Session
                : never
            >
          | undefined;

        if (
          Option.isSome(orgId) &&
          Object.hasOwn(
            accountSessions.value,
            "findActiveByTokenForOrganization"
          ) &&
          accountSessions.value.findActiveByTokenForOrganization !== undefined
        ) {
          active =
            yield* accountSessions.value.findActiveByTokenForOrganization(
              verifiedToken.value,
              orgId.value,
              {
                checkBillingReadOnly:
                  hosted && !READ_ONLY_METHODS.has(request.method),
              }
            );
        } else if (
          Object.hasOwn(accountSessions.value, "findActiveByToken") &&
          accountSessions.value.findActiveByToken !== undefined
        ) {
          active = yield* accountSessions.value.findActiveByToken(
            verifiedToken.value
          );
        }

        if (active !== undefined) {
          if (Option.isNone(active)) {
            return Option.none();
          }

          return Option.some({
            email: active.value.email,
            id: active.value.userId,
            instanceAdmin: active.value.instanceAdmin,
            ipAddress: clientIpFromHeaderOrPeer(request, config.clientIpHeader),
            organizationAccess: active.value.organizationAccess,
            sessionId: active.value.sessionId,
            signedInAt: active.value.createdAt,
          });
        }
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
});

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
    Effect.provideServiceEffect(Sessions, makeBetterAuthSessions)
  );
