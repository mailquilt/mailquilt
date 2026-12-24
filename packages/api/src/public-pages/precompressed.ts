import { createHash } from "node:crypto";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

import { HttpServerResponse } from "effect/http";
import type { HttpServerRequest } from "effect/http";

import {
  matchesIfNoneMatch,
  negotiatePrecompressedEncoding,
} from "../http-cache.ts";

const MIN_COMPRESS_BYTES = 256;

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
