import { Effect } from "effect";
import {
  Headers as HttpHeaders,
  HttpEffect,
  HttpRouter,
  HttpServerResponse,
} from "effect/http";
import type { HttpServerRequest } from "effect/http";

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

const HTTP_ORIGIN_PREFIX = /^https?:\/\/[^/?#;]*/iu;
const PATH_DELIMITERS = /[?#;]/u;
const REPEATED_SLASHES = /\/{2,}/gu;

const TOKEN_PUBLIC_PREFIXES = [
  "/unsubscribe",
  "/preferences",
  "/confirm",
  "/subscribe",
  "/t",
  "/legal",
  "/abuse",
] as const;

const NON_DASHBOARD_PREFIXES = [
  "/api",
  "/health",
  "/images",
  ...TOKEN_PUBLIC_PREFIXES,
] as const;

/** Token-safe headers attached to 404 responses under public prefixes. */
export const TOKEN_SAFE_NOT_FOUND_HEADERS = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": API_CSP,
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "X-Robots-Tag": "noindex",
} as const;

const decodeUriSafely = (value: string) => {
  try {
    return decodeURI(value);
  } catch {
    return value
      .split("/")
      .map((segment) => {
        try {
          return decodeURI(segment);
        } catch {
          return segment;
        }
      })
      .join("/");
  }
};

/**
 * Extracts and normalizes a request URL pathname consistently with `FindMyWay`:
 * strips any HTTP(S) origin and `?`, `#`, or `;` delimiters, safely decodes
 * percent-encoded characters without throwing on malformed escapes, collapses
 * repeated slashes, trims trailing slashes, and lowercases the path.
 */
export const extractNormalizedPathname = (url: string) => {
  const withoutOrigin = url.replace(HTTP_ORIGIN_PREFIX, "");
  const delimiterMatch = PATH_DELIMITERS.exec(withoutOrigin);

  const rawPath =
    delimiterMatch === null
      ? withoutOrigin
      : withoutOrigin.slice(0, delimiterMatch.index);

  const decoded = decodeUriSafely(rawPath);
  const withLeadingSlash = decoded.startsWith("/") ? decoded : `/${decoded}`;
  const collapsed = withLeadingSlash.replaceAll(REPEATED_SLASHES, "/");

  const withoutTrailingSlash =
    collapsed.length > 1 && collapsed.endsWith("/")
      ? collapsed.slice(0, -1)
      : collapsed;

  return withoutTrailingSlash.toLowerCase();
};

export const matchesPathPrefix = (pathname: string, prefix: string) =>
  pathname === prefix || pathname.startsWith(`${prefix}/`);

/** Returns `true` when `pathname` is under a token-bearing or public-page prefix. */
export const isTokenPublicPath = (pathname: string) =>
  TOKEN_PUBLIC_PREFIXES.some((prefix) => matchesPathPrefix(pathname, prefix));

/** Returns `true` when `pathname` belongs to API, health, images, or public pages rather than the dashboard SPA. */
export const isNonDashboardPath = (pathname: string) =>
  NON_DASHBOARD_PREFIXES.some((prefix) => matchesPathPrefix(pathname, prefix));

const isDashboardResponse = (
  request: HttpServerRequest.HttpServerRequest,
  response: HttpServerResponse.HttpServerResponse,
  pathname: string
) =>
  (request.method === "GET" || request.method === "HEAD") &&
  (response.status === 200 ||
    response.status === 206 ||
    response.status === 304) &&
  !isNonDashboardPath(pathname);

const addSecurityHeaders = (
  request: HttpServerRequest.HttpServerRequest,
  response: HttpServerResponse.HttpServerResponse
) => {
  const existing = response.headers;
  const pathname = extractNormalizedPathname(request.url);
  const tokenPublic = isTokenPublicPath(pathname);
  const additions: Record<string, string> = {};

  if (!HttpHeaders.has(existing, "x-content-type-options")) {
    additions["x-content-type-options"] = "nosniff";
  }

  if (!HttpHeaders.has(existing, "x-frame-options")) {
    additions["x-frame-options"] = "DENY";
  }

  if (!HttpHeaders.has(existing, "referrer-policy")) {
    additions["referrer-policy"] = tokenPublic
      ? "no-referrer"
      : DEFAULT_REFERRER_POLICY;
  }

  if (tokenPublic) {
    if (!HttpHeaders.has(existing, "cache-control")) {
      additions["cache-control"] = "no-store";
    }

    if (!HttpHeaders.has(existing, "x-robots-tag")) {
      additions["x-robots-tag"] = "noindex";
    }
  }

  if (!HttpHeaders.has(existing, "content-security-policy")) {
    additions["content-security-policy"] = isDashboardResponse(
      request,
      response,
      pathname
    )
      ? DASHBOARD_CSP
      : API_CSP;
  }

  if (
    !HttpHeaders.has(existing, "strict-transport-security") &&
    isHttpsRequest(request.originalUrl, request.headers["x-forwarded-proto"])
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
    HttpEffect.withPreResponseHandler(effect, (request, response) =>
      Effect.succeed(addSecurityHeaders(request, response))
    )
  ),
  { global: true }
);
