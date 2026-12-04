import { Effect } from "effect";
import {
  Headers as HttpHeaders,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";

/** HSTS policy sent on HTTPS responses (`docs/security.md`). */
export const HSTS_HEADER = "max-age=31536000; includeSubDomains";

/**
 * SHA-256 hash of the dashboard's inline theme script as rendered by
 * `<ScriptOnce>{themeScript}</ScriptOnce>` in `apps/dashboard/src/routes/__root.tsx`,
 * so `DASHBOARD_CSP` allows it without `'unsafe-inline'`.
 */
export const DASHBOARD_THEME_SCRIPT_HASH =
  "sha256-sv+9IBoSDP7FDrfKNDrT559yGSff1UdktrMs4jUnVrQ=";

/**
 * Strict Content Security Policy for the dashboard SPA and static assets.
 * Allows self-hosted assets, the hashed inline theme script, inline Kumo
 * styles, and Cloudflare Turnstile widget frames/scripts while preventing
 * framing (`frame-ancestors 'none'`).
 */
export const DASHBOARD_CSP = `default-src 'self'; script-src 'self' '${DASHBOARD_THEME_SCRIPT_HASH}' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self'; connect-src 'self'; frame-src 'self' https://challenges.cloudflare.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`;

/** Strict Content Security Policy for JSON API responses. */
export const API_CSP = "default-src 'none'; frame-ancestors 'none'";

/** Default Referrer-Policy for dashboard and API responses (public token pages override with `no-referrer`). */
export const DEFAULT_REFERRER_POLICY = "strict-origin-when-cross-origin";

const isHttpsRequest = (url: string, forwardedProto: string | undefined) => {
  if (forwardedProto !== undefined) {
    const firstProto = forwardedProto.split(",")[0]?.trim().toLowerCase();

    if (firstProto === "https") {
      return true;
    }
  }

  const parsed = URL.parse(url);

  return parsed !== null && parsed.protocol === "https:";
};

const isApiPath = (url: string) => {
  const parsed = URL.parse(url, "http://localhost");
  const pathname = parsed?.pathname ?? url;

  return pathname === "/api" || pathname.startsWith("/api/");
};

const defaultCspFor = (url: string) =>
  isApiPath(url) ? API_CSP : DASHBOARD_CSP;

const addSecurityHeaders = (
  request: HttpServerRequest.HttpServerRequest,
  response: HttpServerResponse.HttpServerResponse
) => {
  const existing = response.headers;
  const additions: Record<string, string> = {};

  if (!HttpHeaders.has(existing, "x-content-type-options")) {
    additions["x-content-type-options"] = "nosniff";
  }

  if (!HttpHeaders.has(existing, "x-frame-options")) {
    additions["x-frame-options"] = "DENY";
  }

  if (!HttpHeaders.has(existing, "referrer-policy")) {
    additions["referrer-policy"] = DEFAULT_REFERRER_POLICY;
  }

  if (!HttpHeaders.has(existing, "content-security-policy")) {
    additions["content-security-policy"] = defaultCspFor(request.url);
  }

  if (
    !HttpHeaders.has(existing, "strict-transport-security") &&
    isHttpsRequest(request.url, request.headers["x-forwarded-proto"])
  ) {
    additions["strict-transport-security"] = HSTS_HEADER;
  }

  return Object.keys(additions).length === 0
    ? response
    : HttpServerResponse.setHeaders(response, additions);
};

/**
 * Global `HttpRouter` middleware that attaches transport and browser security
 * headers (HSTS on HTTPS, strict CSP with `frame-ancestors 'none'`,
 * `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and
 * `Referrer-Policy`) to every response while preserving stricter per-route
 * headers (such as public-page `no-referrer` or `sandbox` CSP).
 */
export const SecurityHeadersMiddleware = HttpRouter.middleware(
  Effect.succeed((effect) =>
    Effect.gen(function* withSecurityHeaders() {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const response = yield* effect;

      return addSecurityHeaders(request, response);
    })
  ),
  { global: true }
);

/**
 * Applies the same security headers to a Fetch API `Response` (used by
 * `apps/api-worker` so every Worker response carries them).
 */
export const applySecurityHeadersToResponse: (
  request: Request,
  response: Response
) => Response = (request, response) => {
  const headers = new Headers(response.headers);

  if (!headers.has("x-content-type-options")) {
    headers.set("x-content-type-options", "nosniff");
  }

  if (!headers.has("x-frame-options")) {
    headers.set("x-frame-options", "DENY");
  }

  if (!headers.has("referrer-policy")) {
    headers.set("referrer-policy", DEFAULT_REFERRER_POLICY);
  }

  if (!headers.has("content-security-policy")) {
    headers.set("content-security-policy", defaultCspFor(request.url));
  }

  if (
    !headers.has("strict-transport-security") &&
    isHttpsRequest(
      request.url,
      request.headers.get("x-forwarded-proto") ?? undefined
    )
  ) {
    headers.set("strict-transport-security", HSTS_HEADER);
  }

  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
};
