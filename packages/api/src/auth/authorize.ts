import { ApiKeys, asApiKeyOf, asMemberOf, hashApiKeyToken } from "@repo/core";
import type { ApiKeyScope, ListId, OrganizationId, Role } from "@repo/domain";
import { InsufficientScope, SignInRequired } from "@repo/domain";
import { Effect, Option } from "effect";
import { HttpServerRequest } from "effect/http";

import { attachRateLimitHeaders } from "./rate-limit-headers.ts";
import { signedIn } from "./signed-in.ts";

const BEARER_HEADER = /^bearer\s+(?<token>\S+)$/iu;

/**
 * Extra API-key scopes required whenever a non-List endpoint filters by a List
 * (`lists:read`) or attaches Contacts to one or more Lists (`lists:write`).
 */
export const requireListScopes = (
  access: "read" | "write",
  target: {
    readonly listId?: ListId | undefined;
    readonly listIds?: readonly ListId[] | undefined;
  }
) => {
  const touchesLists =
    target.listId !== undefined || (target.listIds?.length ?? 0) > 0;

  if (!touchesLists) {
    return [] satisfies readonly ApiKeyScope[];
  }

  return (
    access === "read" ? ["lists:read"] : ["lists:write"]
  ) satisfies readonly ApiKeyScope[];
};

const requireExtraScopes = (
  token: string,
  extraScopes: readonly ApiKeyScope[]
) =>
  Effect.gen(function* verifyExtraScopes() {
    const apiKeys = yield* ApiKeys;
    const tokenHash = yield* hashApiKeyToken(token);
    const found = yield* apiKeys.findActiveByHash(tokenHash);

    if (Option.isNone(found)) {
      return yield* new SignInRequired();
    }

    for (const scope of extraScopes) {
      if (!found.value.scopes.includes(scope)) {
        return yield* new InsufficientScope({ required: scope });
      }
    }
  });

/**
 * Authorizes an Organization-scoped public API endpoint via either a Bearer
 * API key (`Authorization: Bearer mq_…`) with every required `scope`, or a
 * signed-in session whose membership meets `role`. API-key requests carrying
 * an `Origin` header are refused (no browser/CORS access), and valid API-key
 * responses always carry `RateLimit-*` headers (plus `Retry-After` on 429).
 */
export const authorizeOrganization =
  <MinRole extends Role>(
    organizationId: OrganizationId,
    required: {
      readonly role: MinRole;
      readonly scope: ApiKeyScope;
      readonly extraScopes?: readonly ApiKeyScope[];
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

      const extraScopes = required.extraScopes ?? [];

      const scopedEffect =
        extraScopes.length === 0
          ? effect
          : requireExtraScopes(token, extraScopes).pipe(Effect.andThen(effect));

      return yield* scopedEffect.pipe(
        asApiKeyOf(
          organizationId,
          required.scope,
          token,
          attachRateLimitHeaders
        )
      );
    });
