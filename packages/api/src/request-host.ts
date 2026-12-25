import type { HttpServerRequest } from "effect/http";

const INVALID_HOST_HEADER_CHARS = /[\s/@?#\\]/u;

const normalizeHostname = (raw: string | undefined) => {
  if (raw === undefined) {
    return null;
  }

  let end = raw.length;

  while (end > 0 && raw.codePointAt(end - 1) === 46) {
    end -= 1;
  }

  if (end === 0) {
    return null;
  }

  return raw.slice(0, end).toLowerCase();
};

/** Extracts the lowercased hostname from an origin URL, or `null` if invalid. */
export const hostnameFromOrigin = (origin: string) =>
  normalizeHostname(URL.parse(origin)?.hostname);

/**
 * Extracts and normalizes the request hostname from `Host` (rejecting
 * malformed values containing path, query, fragment, whitespace, or userinfo
 * separators, and stripping trailing DNS root dots), falling back to
 * `request.originalUrl`.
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

    return normalizeHostname(URL.parse(`http://${trimmed}`)?.hostname);
  }

  return normalizeHostname(URL.parse(request.originalUrl)?.hostname);
};
