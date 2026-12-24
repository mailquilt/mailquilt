import {
  asApiKeyOf,
  asMemberOf,
  asWritableOrganizationMemberOf,
  requireBillingAccountWritable,
} from "@repo/core";
import type { RequiredApiKeyScope } from "@repo/core";
import type {
  ApiKeyScope,
  ListId,
  OrganizationId,
  Role,
  TagId,
} from "@repo/domain";
import { SignInRequired } from "@repo/domain";
import { Effect } from "effect";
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

/**
 * Extra API-key scopes required whenever a non-Tag endpoint filters by a Tag
 * (`tags:read`).
 */
export const requireTagScopes = (
  access: "read" | "write",
  target: {
    readonly tagId?: TagId | undefined;
    readonly tagIds?: readonly TagId[] | undefined;
  }
) => {
  const touchesTags =
    target.tagId !== undefined || (target.tagIds?.length ?? 0) > 0;

  if (!touchesTags) {
    return [] satisfies readonly ApiKeyScope[];
  }

  return (
    access === "read" ? ["tags:read"] : ["tags:write"]
  ) satisfies readonly ApiKeyScope[];
};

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
      readonly scope: RequiredApiKeyScope;
      readonly extraScopes?: readonly RequiredApiKeyScope[];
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

      const requiredScopes: readonly [
        RequiredApiKeyScope,
        ...RequiredApiKeyScope[],
      ] = [required.scope, ...(required.extraScopes ?? [])];

      return yield* effect.pipe(
        asApiKeyOf(
          organizationId,
          requiredScopes,
          token,
          attachRateLimitHeaders
        )
      );
    });

/**
 * Same as `asMemberOf`, plus refuses writes with `403 BillingAccountReadOnly`
 * when `MAILQUILT_HOSTED=true` and the Organization's Billing Account is in
 * `read_only`. Completely inert on self-hosted installs.
 */
export { asWritableOrganizationMemberOf as asWritableMemberOf } from "@repo/core";

/**
 * Same as `authorizeOrganization`, plus refuses writes with
 * `403 BillingAccountReadOnly` when `MAILQUILT_HOSTED=true` and the
 * Organization's Billing Account is in `read_only`. Completely inert on
 * self-hosted installs.
 */
export const authorizeOrganizationWrite =
  <MinRole extends Role>(
    organizationId: OrganizationId,
    required: {
      readonly role: MinRole;
      readonly scope: RequiredApiKeyScope;
      readonly extraScopes?: readonly RequiredApiKeyScope[];
    }
  ) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.gen(function* authorizeOrganizationWriteRequest() {
      const request = yield* HttpServerRequest.HttpServerRequest;

      if (request.headers.authorization === undefined) {
        return yield* effect.pipe(
          asWritableOrganizationMemberOf(organizationId, required.role),
          signedIn
        );
      }

      return yield* requireBillingAccountWritable.pipe(
        Effect.andThen(effect),
        authorizeOrganization(organizationId, required)
      );
    });
