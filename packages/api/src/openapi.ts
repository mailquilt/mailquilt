import { createHash } from "node:crypto";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

import { mailquiltOpenApiDocument } from "@repo/contract";
import { Effect } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

const OPENAPI_JSON = JSON.stringify(mailquiltOpenApiDocument(), null, 2);

const OPENAPI_CONTENT_TYPE = "application/json; charset=utf-8";

const OPENAPI_CACHE_CONTROL = "public, max-age=300";

const MAX_ACCEPT_ENCODING_LENGTH = 1024;

const ACCEPT_ENCODING_PART =
  /^(?<encoding>[a-z0-9!#$%&'*+.^_`|~-]+)(?:;q=(?<quality>0(?:\.[0-9]{0,3})?|1(?:\.0{0,3})?))?$/u;

const OPENAPI_RAW = new TextEncoder().encode(OPENAPI_JSON);

const OPENAPI_HASH = createHash("sha256")
  .update(OPENAPI_RAW)
  .digest("hex")
  .slice(0, 16);

const OPENAPI_BR = new Uint8Array(
  brotliCompressSync(OPENAPI_RAW, {
    params: { [constants.BROTLI_PARAM_QUALITY]: 6 },
  })
);

const OPENAPI_GZIP = new Uint8Array(gzipSync(OPENAPI_RAW, { level: 9 }));

const OPENAPI_VARIANTS = {
  br: {
    body: OPENAPI_BR,
    contentEncoding: "br" as const,
    etag: `W/"${OPENAPI_HASH}-br"`,
  },
  gzip: {
    body: OPENAPI_GZIP,
    contentEncoding: "gzip" as const,
    etag: `W/"${OPENAPI_HASH}-gzip"`,
  },
  raw: {
    body: OPENAPI_RAW,
    contentEncoding: undefined,
    etag: `W/"${OPENAPI_HASH}"`,
  },
} as const;

const negotiateOpenApiEncoding = (header: string | undefined) => {
  if (header === undefined || header.length > MAX_ACCEPT_ENCODING_LENGTH) {
    return "raw" as const;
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
      return "raw" as const;
    }

    const quality = match?.groups?.quality;

    accepted.set(encoding, quality === undefined ? 1 : Number(quality));
  }

  const wildcardQuality = accepted.get("*");
  const brQuality = accepted.get("br") ?? wildcardQuality;

  if (brQuality !== undefined && brQuality > 0) {
    return "br" as const;
  }

  const gzipQuality = accepted.get("gzip") ?? wildcardQuality;

  if (gzipQuality !== undefined && gzipQuality > 0) {
    return "gzip" as const;
  }

  return "raw" as const;
};

const stripWeakPrefix = (value: string) => {
  const trimmed = value.trim();

  return /^W\//iu.test(trimmed) ? trimmed.slice(2) : trimmed;
};

const matchesIfNoneMatch = (header: string | undefined, etag: string) => {
  if (header === undefined) {
    return false;
  }

  const trimmed = header.trim();

  if (trimmed === "*") {
    return true;
  }

  const normalized = stripWeakPrefix(etag);

  for (const part of trimmed.split(",")) {
    if (stripWeakPrefix(part) === normalized) {
      return true;
    }
  }

  return false;
};

/**
 * Publishes the OpenAPI 3.1 specification generated from `@repo/contract` at
 * `GET /api/openapi.json` (ADR 0004), precompressed once at module load with
 * `br`/`gzip` negotiation and variant-aware `ETag` support.
 */
export const OpenApiRoutes = HttpRouter.add(
  "GET",
  "/api/openapi.json",
  Effect.gen(function* serveOpenApi() {
    const request = yield* HttpServerRequest.HttpServerRequest;

    const variant =
      OPENAPI_VARIANTS[
        negotiateOpenApiEncoding(request.headers["accept-encoding"])
      ];

    const conditionalHeaders = {
      "cache-control": OPENAPI_CACHE_CONTROL,
      etag: variant.etag,
      vary: "Accept-Encoding",
    };

    if (matchesIfNoneMatch(request.headers["if-none-match"], variant.etag)) {
      return HttpServerResponse.empty({
        headers: conditionalHeaders,
        status: 304,
      });
    }

    const headers =
      variant.contentEncoding === undefined
        ? {
            ...conditionalHeaders,
            "content-length": String(variant.body.byteLength),
            "content-type": OPENAPI_CONTENT_TYPE,
          }
        : {
            ...conditionalHeaders,
            "content-encoding": variant.contentEncoding,
            "content-length": String(variant.body.byteLength),
            "content-type": OPENAPI_CONTENT_TYPE,
          };

    if (request.method === "HEAD") {
      return HttpServerResponse.empty({
        headers,
        status: 200,
      });
    }

    return HttpServerResponse.uint8Array(variant.body, {
      contentType: OPENAPI_CONTENT_TYPE,
      headers,
      status: 200,
    });
  })
);
