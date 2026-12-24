const MAX_ACCEPT_ENCODING_LENGTH = 1024;

const ACCEPT_ENCODING_PART =
  /^(?<encoding>[a-z0-9!#$%&'*+.^_`|~-]+)(?:;q=(?<quality>0(?:\.[0-9]{0,3})?|1(?:\.0{0,3})?))?$/u;

const WEAK_ETAG_PREFIX = /^W\//iu;

const stripWeakPrefix = (value: string) => {
  const trimmed = value.trim();

  return WEAK_ETAG_PREFIX.test(trimmed) ? trimmed.slice(2) : trimmed;
};

/**
 * Checks whether an HTTP `If-None-Match` header matches `etag` using RFC 9110
 * weak comparison (case-insensitive `W/` prefix stripped on both sides).
 */
export const matchesIfNoneMatch = (
  header: string | null | undefined,
  etag: string
) => {
  if (header === undefined || header === null) {
    return false;
  }

  const trimmed = header.trim();

  if (trimmed === "") {
    return false;
  }

  if (trimmed === "*") {
    return true;
  }

  const normalized = stripWeakPrefix(etag);

  if (normalized === "") {
    return false;
  }

  for (const part of trimmed.split(",")) {
    if (stripWeakPrefix(part) === normalized) {
      return true;
    }
  }

  return false;
};

/**
 * Negotiates the best available precompressed encoding (`"br"` or `"gzip"`)
 * from an HTTP `Accept-Encoding` header using quality values. Ties favor `"br"`.
 */
export const negotiatePrecompressedEncoding = (
  header: string | null | undefined,
  hasBr: boolean,
  hasGzip: boolean
) => {
  if (
    header === undefined ||
    header === null ||
    header.length > MAX_ACCEPT_ENCODING_LENGTH
  ) {
    return;
  }

  const accepted = new Map<string, number>();

  for (const part of header.split(",")) {
    const member = part
      .split(";")
      .map((segment) => segment.trim())
      .join(";")
      .toLowerCase();

    if (member === "") {
      continue;
    }

    const match = ACCEPT_ENCODING_PART.exec(member);
    const encoding = match?.groups?.encoding;

    if (encoding === undefined) {
      return;
    }

    const quality = match?.groups?.quality;

    accepted.set(encoding, quality === undefined ? 1 : Number(quality));
  }

  const wildcardQ = accepted.get("*") ?? 0;

  const qOf = (encoding: "br" | "gzip") =>
    accepted.has(encoding) ? (accepted.get(encoding) ?? 0) : wildcardQ;

  const brQ = hasBr ? qOf("br") : 0;
  const gzipQ = hasGzip ? qOf("gzip") : 0;

  if (brQ <= 0 && gzipQ <= 0) {
    return;
  }

  return brQ >= gzipQ ? ("br" as const) : ("gzip" as const);
};
