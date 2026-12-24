import { createHash } from "node:crypto";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

import { HttpServerResponse } from "effect/http";
import type { HttpServerRequest } from "effect/http";

const MAX_ACCEPT_ENCODING_LENGTH = 1024;
const MIN_COMPRESS_BYTES = 256;

const ACCEPT_ENCODING_PART =
  /^(?<encoding>[a-z0-9!#$%&'*+.^_`|~-]+)(?:;q=(?<quality>0(?:\.[0-9]{0,3})?|1(?:\.0{0,3})?))?$/u;

const utf8Encoder = new TextEncoder();

/** A pre-encoded and precompressed static text/HTML/JS payload with strong ETag. */
export interface PrecompressedAsset {
  readonly br: Uint8Array | undefined;
  readonly contentType: string;
  readonly etag: string;
  readonly gzip: Uint8Array | undefined;
  readonly hash12: string;
  readonly raw: Uint8Array;
}

/** Precompresses UTF-8 text into `raw`, `br`, and `gzip` buffers with a content-derived ETag. */
export const precompressText = (content: string, contentType: string) => {
  const raw = utf8Encoder.encode(content);
  const shaHex = createHash("sha256").update(raw).digest("hex");
  const hash12 = shaHex.slice(0, 12);
  const etag = `"${shaHex.slice(0, 16)}"`;

  let br: Uint8Array | undefined;
  let gzip: Uint8Array | undefined;

  if (raw.byteLength >= MIN_COMPRESS_BYTES) {
    const brotliBuf = brotliCompressSync(raw, {
      params: {
        [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
        [constants.BROTLI_PARAM_QUALITY]: 6,
      },
    });

    if (brotliBuf.byteLength < raw.byteLength) {
      br = new Uint8Array(
        brotliBuf.buffer,
        brotliBuf.byteOffset,
        brotliBuf.byteLength
      );
    }

    const gzipBuf = gzipSync(raw, { level: 6 });

    if (gzipBuf.byteLength < raw.byteLength) {
      gzip = new Uint8Array(
        gzipBuf.buffer,
        gzipBuf.byteOffset,
        gzipBuf.byteLength
      );
    }
  }

  return {
    br,
    contentType,
    etag,
    gzip,
    hash12,
    raw,
  } satisfies PrecompressedAsset;
};

const negotiatePrecompressedEncoding = (
  header: string | undefined,
  hasBr: boolean,
  hasGzip: boolean
) => {
  if (header === undefined || header.length > MAX_ACCEPT_ENCODING_LENGTH) {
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

const matchesIfNoneMatch = (header: string | undefined, etag: string) => {
  if (header === undefined) {
    return false;
  }

  const trimmed = header.trim();

  if (trimmed === "*") {
    return true;
  }

  for (const part of trimmed.split(",")) {
    const candidate = part.trim().replace(/^W\//u, "");

    if (candidate === etag) {
      return true;
    }
  }

  return false;
};

/**
 * Serves a `PrecompressedAsset` with negotiated `br`/`gzip` encoding, `Vary`,
 * `HEAD` support, and optional `ETag` / `304 Not Modified` handling.
 */
export const servePrecompressedAsset = (
  request: HttpServerRequest.HttpServerRequest,
  asset: PrecompressedAsset,
  options: {
    readonly enableNotModified?: boolean;
    readonly headers: Readonly<Record<string, string>>;
    readonly includeEtag?: boolean;
    readonly status?: number;
  }
) => {
  const status = options.status ?? 200;
  const includeEtag = options.includeEtag ?? status === 200;
  const enableNotModified = options.enableNotModified ?? status === 200;
  const hasVariants = asset.br !== undefined || asset.gzip !== undefined;

  const baseHeaders: [string, string][] = Object.entries(options.headers);

  if (includeEtag) {
    baseHeaders.push(["ETag", asset.etag]);
  }

  if (hasVariants) {
    baseHeaders.push(["Vary", "Accept-Encoding"]);
  }

  if (
    enableNotModified &&
    matchesIfNoneMatch(request.headers["if-none-match"], asset.etag)
  ) {
    return HttpServerResponse.empty({
      headers: baseHeaders,
      status: 304,
    });
  }

  const encoding = negotiatePrecompressedEncoding(
    request.headers["accept-encoding"],
    asset.br !== undefined,
    asset.gzip !== undefined
  );

  let body = asset.raw;
  let contentEncoding: "br" | "gzip" | undefined;

  if (encoding === "br" && asset.br !== undefined) {
    body = asset.br;
    contentEncoding = "br";
  } else if (encoding === "gzip" && asset.gzip !== undefined) {
    body = asset.gzip;
    contentEncoding = "gzip";
  }

  const responseHeaders: [string, string][] =
    contentEncoding === undefined
      ? baseHeaders
      : [...baseHeaders, ["Content-Encoding", contentEncoding]];

  if (request.method === "HEAD") {
    return HttpServerResponse.empty({
      headers: [
        ...responseHeaders,
        ["Content-Length", String(body.byteLength)],
        ["Content-Type", asset.contentType],
      ],
      status,
    });
  }

  return HttpServerResponse.uint8Array(body, {
    contentType: asset.contentType,
    headers: responseHeaders,
    status,
  });
};

/** Creates a bounded LRU cache of precompressed HTML documents keyed by string. */
export const makePrecompressedHtmlCache = (maxEntries: number) => {
  const cache = new Map<string, PrecompressedAsset>();

  const getOrRender = (key: string, render: () => string) => {
    const hit = cache.get(key);

    if (hit !== undefined) {
      cache.delete(key);
      cache.set(key, hit);

      return hit;
    }

    const asset = precompressText(render(), "text/html; charset=utf-8");

    if (cache.size >= maxEntries) {
      const oldestKey = cache.keys().next().value;

      if (oldestKey !== undefined) {
        cache.delete(oldestKey);
      }
    }

    cache.set(key, asset);

    return asset;
  };

  return { getOrRender };
};
