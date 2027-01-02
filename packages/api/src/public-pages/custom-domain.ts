import { SignedTokens } from "@repo/core";
import type { OrganizationId } from "@repo/domain";
import { Context, Effect, Option } from "effect";
import { HttpServerResponse } from "effect/http";

import { TOKEN_SAFE_NOT_FOUND_HEADERS } from "../security-headers.ts";

/**
 * Identifies the verified, active Organization owning the custom
 * `public_pages_domain` `Host` header on the current HTTP request.
 */
export interface CustomPublicPagesHostContext {
  readonly hostname: string;
  readonly organizationId: OrganizationId;
}

/**
 * Request-scoped context populated by `OriginIsolationRouteMiddleware` when an
 * HTTP request arrives on a verified active Organization's custom
 * `public_pages_domain`.
 */
export class CustomPublicPagesHost extends Context.Reference<
  Option.Option<CustomPublicPagesHostContext>
>("@repo/api/CustomPublicPagesHost", {
  defaultValue: () => Option.none(),
}) {}

/** Token-safe cookie-free 404 response returned for cross-tenant or disallowed custom-domain requests. */
export const customDomainNotFoundResponse = HttpServerResponse.empty({
  headers: TOKEN_SAFE_NOT_FOUND_HEADERS,
  status: 404,
});

/**
 * When the current request arrived on a custom `public_pages_domain`, verifies
 * that a signed recipient token belongs to that exact Organization. Returns
 * `false` when the token is valid for a DIFFERENT Organization (so the caller
 * immediately returns `customDomainNotFoundResponse` with zero mutations);
 * returns `true` when not on a custom host, when the token matches, or when
 * the token is malformed/expired (letting the route's standard `InvalidToken`
 * path handle it).
 */
export const signedTokenMatchesCustomHost = (
  purpose: "confirmation" | "preferences" | "reconfirmation" | "unsubscribe",
  token: string
) =>
  Effect.gen(function* verifyTokenTenantForCustomHost() {
    const customHost = yield* CustomPublicPagesHost;

    if (Option.isNone(customHost)) {
      return true;
    }

    if (token === "") {
      return true;
    }

    const tokens = yield* SignedTokens;

    return yield* tokens.verify(purpose, token).pipe(
      Effect.map((payload) => {
        const dotIndex = payload.indexOf(".");

        const tokenOrgId =
          dotIndex === -1 ? payload : payload.slice(0, dotIndex);

        return tokenOrgId === customHost.value.organizationId;
      }),
      Effect.catchTag("InvalidToken", () => Effect.succeed(true))
    );
  });
