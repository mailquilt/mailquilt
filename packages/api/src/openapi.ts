import { createHash } from "node:crypto";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

import { mailquiltOpenApiDocument } from "@repo/contract";
import { Effect } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import {
  matchesIfNoneMatch,
  negotiatePrecompressedEncoding,
} from "./http-cache.ts";

const OPENAPI_JSON = JSON.stringify(mailquiltOpenApiDocument(), null, 2);

const OPENAPI_CONTENT_TYPE = "application/json; charset=utf-8";

const OPENAPI_CACHE_CONTROL = "public, max-age=300";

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
        negotiatePrecompressedEncoding(
          request.headers["accept-encoding"],
          true,
          true
        ) ?? "raw"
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
