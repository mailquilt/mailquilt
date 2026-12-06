import type { HttpServerRequest } from "effect/http";

const INVALID_HOST_HEADER_CHARS = /[\s/@?#\\]/u;

/** Extracts the lowercased hostname from an origin URL, or `null` if invalid. */
export const hostnameFromOrigin = (origin: string) =>
  URL.parse(origin)?.hostname.toLowerCase() ?? null;

/**
 * Extracts and normalizes the request hostname from `Host` (rejecting
 * malformed values containing path, query, fragment, whitespace, or userinfo
 * separators), falling back to `request.originalUrl`.
 */
export const extractRequestHostname = (
  request: HttpServerRequest.HttpServerRequest
) => {
  const hostHeader = request.headers.host;

  if (hostHeader !== undefined && hostHeader.trim() !== "") {
    const trimmed = hostHeader.trim();

    if (INVALID_HOST_HEADER_CHARS.test(trimmed)) {
      return null;
    }

    return URL.parse(`http://${trimmed}`)?.hostname.toLowerCase() ?? null;
  }

  return URL.parse(request.originalUrl)?.hostname.toLowerCase() ?? null;
};
