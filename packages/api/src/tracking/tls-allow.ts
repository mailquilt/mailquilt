import { isTlsDomainAllowed, TlsAllowConfig } from "@repo/core";
import { Effect, Option, Redacted } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { isInternalBearerAuthorized } from "../internal-bearer.ts";
import { API_CSP } from "../security-headers.ts";

const INTERNAL_TLS_HEADERS = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": API_CSP,
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "X-Robots-Tag": "noindex",
} as const;

const readSingleDomainParam = (url: string) => {
  const parsed = URL.parse(url, "http://localhost");

  if (parsed === null) {
    return null;
  }

  const values = parsed.searchParams.getAll("domain");

  if (values.length !== 1) {
    return null;
  }

  return values[0] ?? null;
};

const tlsAllow = Effect.gen(function* handleTlsAllow() {
  const config = yield* TlsAllowConfig;

  if (Option.isNone(config.secret)) {
    return HttpServerResponse.empty({
      headers: INTERNAL_TLS_HEADERS,
      status: 404,
    });
  }

  const request = yield* HttpServerRequest.HttpServerRequest;

  if (
    !isInternalBearerAuthorized(
      request.headers.authorization,
      Redacted.value(config.secret.value)
    )
  ) {
    return HttpServerResponse.empty({
      headers: INTERNAL_TLS_HEADERS,
      status: 403,
    });
  }

  const domain = readSingleDomainParam(request.url);

  if (domain === null) {
    return HttpServerResponse.empty({
      headers: INTERNAL_TLS_HEADERS,
      status: 403,
    });
  }

  const allowed = yield* isTlsDomainAllowed(domain);

  return HttpServerResponse.empty({
    headers: INTERNAL_TLS_HEADERS,
    status: allowed ? 200 : 403,
  });
});

/**
 * Internal reverse-proxy TLS ask endpoint (`GET /api/internal/tls-allow?domain=<hostname>`).
 * Returns `200 OK` if and only if authenticated with `TLS_ALLOW_SECRET` and
 * `domain` matches `APP_URL`, `PUBLIC_PAGES_URL`, or an active (non-suspended)
 * Organization's verified `tracking_domain`. Disabled (`404`) when
 * `TLS_ALLOW_SECRET` is unset.
 */
export const TlsAllowRoutes = HttpRouter.add(
  "GET",
  "/api/internal/tls-allow",
  tlsAllow
);
