import type { ApiKeyRateLimitInfo } from "@repo/core";
import { asApiKeyOf, asMemberOf } from "@repo/core";
import type { ApiKeyScope, OrganizationId, Role } from "@repo/domain";
import { SignInRequired } from "@repo/domain";
import { Effect } from "effect";
import { HttpEffect, HttpServerRequest, HttpServerResponse } from "effect/http";

import { signedIn } from "./signed-in.ts";

const BEARER_HEADER = /^bearer\s+(?<token>\S+)$/iu;

const attachRateLimitHeaders = (info: ApiKeyRateLimitInfo) =>
  HttpEffect.appendPreResponseHandler((_request, response) =>
    Effect.succeed(
      HttpServerResponse.setHeaders(
        response,
        info.retryAfterSeconds === undefined
          ? {
              "RateLimit-Limit": String(info.limit),
              "RateLimit-Remaining": String(info.remaining),
              "RateLimit-Reset": String(info.resetSeconds),
            }
          : {
              "RateLimit-Limit": String(info.limit),
              "RateLimit-Remaining": String(info.remaining),
              "RateLimit-Reset": String(info.resetSeconds),
              "Retry-After": String(info.retryAfterSeconds),
            }
      )
    )
  );

/**
 * Authorizes an Organization-scoped public API endpoint via either a Bearer
 * API key (`Authorization: Bearer mq_…`) with `scope`, or a signed-in
 * session whose membership meets `role`. API-key requests carrying an
 * `Origin` header are refused (no browser/CORS access), and valid API-key
 * responses always carry `RateLimit-*` headers (plus `Retry-After` on 429).
 */
export const authorizeOrganization =
  <MinRole extends Role>(
    organizationId: OrganizationId,
    required: {
      readonly role: MinRole;
      readonly scope: ApiKeyScope;
    }
  ) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.gen(function* authorizeOrganizationRequest() {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const { authorization } = request.headers;

      if (authorization === undefined) {
        return yield* effect.pipe(
          asMemberOf(organizationId, required.role),
          signedIn
        );
      }

      if (request.headers.origin !== undefined) {
        yield* Effect.logWarning(
          "Refused an API key request carrying a browser Origin header"
        ).pipe(
          Effect.annotateLogs({
            receivedOrigin: request.headers.origin,
          })
        );

        return yield* new SignInRequired();
      }

      const match = BEARER_HEADER.exec(authorization.trim());
      const token = match?.groups?.token;

      if (token === undefined) {
        return yield* new SignInRequired();
      }

      return yield* effect.pipe(
        asApiKeyOf(
          organizationId,
          required.scope,
          token,
          attachRateLimitHeaders
        )
      );
    });
