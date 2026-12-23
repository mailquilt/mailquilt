import { Effect, Option, Schema } from "effect";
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
const UNSAFE_PATH_CHARS = /[;#\\]|%2f|%5c|%00|\0/iu;
const ENCODED_DOT = /%2e/giu;

const TOKEN_PUBLIC_PREFIXES = [
  "/unsubscribe",
  "/onboarding-unsubscribe",
  "/preferences",
  "/confirm",
  "/subscribe",
  "/t",
  "/legal",
  "/abuse",
] as const;

const TOKEN_DASHBOARD_PREFIXES = ["/reset-password"] as const;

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

const decodeSegmentSafely = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const resolveDotSegments = (pathname: string) => {
  const resolved: string[] = [];

  for (const segment of pathname.split("/")) {
    if (segment === "" || segment === ".") {
      continue;
    }

    if (segment === "..") {
      resolved.pop();
      continue;
    }

    resolved.push(segment);
  }

  return `/${resolved.join("/")}`;
};

const normalizeRawPath = (rawPath: string) => {
  const decoded = rawPath
    .split("/")
    .map(decodeSegmentSafely)
    .join("/")
    .replaceAll("\\", "/");

  return resolveDotSegments(decoded).toLowerCase();
};

const extractRawPathBeforeQuery = (url: string) => {
  const withoutOrigin = url.replace(HTTP_ORIGIN_PREFIX, "");
  const queryIndex = withoutOrigin.indexOf("?");

  return queryIndex === -1 ? withoutOrigin : withoutOrigin.slice(0, queryIndex);
};

/**
 * Returns `true` when `url` is not a clean origin-form HTTP request-target
 * (must start with a single `"/"`, never `"//"`) or its raw path (before `"?"`)
 * contains path-parsing desync vectors (`;`, `#`, `\`, `%2f`, `%5c`, null bytes,
 * or raw/percent-encoded `.` / `..` dot segments).
 */
export const hasUnsafeRequestTarget = (url: string) => {
  if (!url.startsWith("/") || url.startsWith("//")) {
    return true;
  }

  const queryIndex = url.indexOf("?");
  const rawPath = queryIndex === -1 ? url : url.slice(0, queryIndex);

  if (UNSAFE_PATH_CHARS.test(rawPath)) {
    return true;
  }

  for (const segment of rawPath.split("/")) {
    const normalizedSegment = segment.replaceAll(ENCODED_DOT, ".");

    if (normalizedSegment === "." || normalizedSegment === "..") {
      return true;
    }
  }

  return false;
};

const NodeIncomingMessageUrl = Schema.Struct({
  url: Schema.String,
});

const decodeNodeIncomingMessageUrl = Schema.decodeUnknownOption(
  NodeIncomingMessageUrl
);

const rawNodeSourceUrl = (request: HttpServerRequest.HttpServerRequest) => {
  if (typeof Request !== "undefined" && request.source instanceof Request) {
    return null;
  }

  const parsed = decodeNodeIncomingMessageUrl(request.source);

  return Option.isSome(parsed) ? parsed.value.url : null;
};

const requestTargetFromOriginalUrl = (
  request: HttpServerRequest.HttpServerRequest
) => {
  const sourceUrl = rawNodeSourceUrl(request);

  if (sourceUrl !== null) {
    return sourceUrl === request.url ? null : sourceUrl;
  }

  if (request.originalUrl === request.url) {
    return null;
  }

  const candidate =
    request.url.startsWith("/") && HTTP_ORIGIN_PREFIX.test(request.originalUrl)
      ? request.originalUrl.replace(HTTP_ORIGIN_PREFIX, "") || "/"
      : request.originalUrl;

  if (
    candidate === request.url ||
    (!candidate.endsWith(request.url) &&
      !candidate.endsWith(request.url.slice(1)))
  ) {
    return null;
  }

  return candidate;
};

/**
 * Returns `true` when either the current `request.url` or the original
 * unsliced request target (for prefixed router handlers) fails origin-form or
 * safe path-syntax checks.
 */
export const hasUnsafeRequest = (
  request: HttpServerRequest.HttpServerRequest
) => {
  if (hasUnsafeRequestTarget(request.url)) {
    return true;
  }

  const originalTarget = requestTargetFromOriginalUrl(request);

  return originalTarget !== null && hasUnsafeRequestTarget(originalTarget);
};

/**
 * Extracts and normalizes a request URL pathname across `FindMyWay` and static
 * file servers: strips any HTTP(S) origin and `?`, `#`, or `;` delimiters,
 * decodes percent-encoded segments including `%2f` and `%5c` without throwing
 * on malformed escapes, normalizes backslashes, resolves `.` and `..` dot
 * segments, collapses repeated slashes, trims trailing slashes, and lowercases
 * the path.
 */
export const extractNormalizedPathname = (url: string) => {
  const withoutOrigin = url.replace(HTTP_ORIGIN_PREFIX, "");
  const delimiterMatch = PATH_DELIMITERS.exec(withoutOrigin);

  const rawPath =
    delimiterMatch === null
      ? withoutOrigin
      : withoutOrigin.slice(0, delimiterMatch.index);

  return normalizeRawPath(rawPath);
};

/**
 * Extracts and normalizes the full unsliced request pathname so prefixed
 * handlers (such as `/assets/*`) classify against the original route path.
 */
export const extractRequestPathname = (
  request: HttpServerRequest.HttpServerRequest
) =>
  extractNormalizedPathname(
    requestTargetFromOriginalUrl(request) ?? request.url
  );

export const matchesPathPrefix = (pathname: string, prefix: string) =>
  pathname === prefix || pathname.startsWith(`${prefix}/`);

/** Returns `true` when `pathname` is under a token-bearing or public-page prefix. */
export const isTokenPublicPath = (pathname: string) =>
  TOKEN_PUBLIC_PREFIXES.some((prefix) => matchesPathPrefix(pathname, prefix));

const isTokenPublicRequest = (url: string, pathname: string) => {
  if (isTokenPublicPath(pathname)) {
    return true;
  }

  const rawPathBeforeQuery = extractRawPathBeforeQuery(url);

  if (rawPathBeforeQuery.includes(";") || rawPathBeforeQuery.includes("#")) {
    return isTokenPublicPath(normalizeRawPath(rawPathBeforeQuery));
  }

  return false;
};

const isTokenDashboardPath = (pathname: string) =>
  TOKEN_DASHBOARD_PREFIXES.some((prefix) =>
    matchesPathPrefix(pathname, prefix)
  );

const isTokenDashboardRequest = (url: string, pathname: string) => {
  if (isTokenDashboardPath(pathname)) {
    return true;
  }

  const rawPathBeforeQuery = extractRawPathBeforeQuery(url);

  if (rawPathBeforeQuery.includes(";") || rawPathBeforeQuery.includes("#")) {
    return isTokenDashboardPath(normalizeRawPath(rawPathBeforeQuery));
  }

  return false;
};

/** Returns `true` when `pathname` belongs to API, health, images, or public pages rather than the dashboard SPA. */
export const isNonDashboardPath = (pathname: string) =>
  NON_DASHBOARD_PREFIXES.some((prefix) => matchesPathPrefix(pathname, prefix));

const isDashboardResponse = (
  request: HttpServerRequest.HttpServerRequest,
  response: HttpServerResponse.HttpServerResponse,
  pathname: string,
  unsafeTarget: boolean
) =>
  (request.method === "GET" || request.method === "HEAD") &&
  (response.status === 200 ||
    response.status === 206 ||
    response.status === 304) &&
  !unsafeTarget &&
  !isNonDashboardPath(pathname);

const addSecurityHeaders = (
  request: HttpServerRequest.HttpServerRequest,
  response: HttpServerResponse.HttpServerResponse
) => {
  const existing = response.headers;
  const pathname = extractNormalizedPathname(request.url);
  const unsafeTarget = hasUnsafeRequest(request);
  const tokenPublic = isTokenPublicRequest(request.url, pathname);
  const tokenDashboard = isTokenDashboardRequest(request.url, pathname);
  const additions: Record<string, string> = {};

  if (!HttpHeaders.has(existing, "x-content-type-options")) {
    additions["x-content-type-options"] = "nosniff";
  }

  if (!HttpHeaders.has(existing, "x-frame-options")) {
    additions["x-frame-options"] = "DENY";
  }

  if (tokenDashboard) {
    additions["cache-control"] = "no-store";
    additions["referrer-policy"] = "no-referrer";

    if (!HttpHeaders.has(existing, "x-robots-tag")) {
      additions["x-robots-tag"] = "noindex";
    }
  } else if (!HttpHeaders.has(existing, "referrer-policy")) {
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
      pathname,
      unsafeTarget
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
