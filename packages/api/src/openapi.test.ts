import { brotliDecompressSync, gunzipSync } from "node:zlib";

import { assert, describe, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { HttpRouter } from "effect/http";

import { OpenApiRoutes } from "./openapi.ts";

const decodeOpenApiVersion = Schema.decodeUnknownSync(
  Schema.Struct({ openapi: Schema.String })
);

describe("GET and HEAD /api/openapi.json", () => {
  it.effect(
    "negotiates gzip, br, and identity encodings, supports HEAD with matching Content-Length, and handles If-None-Match 304",
    () =>
      Effect.gen(function* verifyOpenApiRoute() {
        const { dispose, handler } = HttpRouter.toWebHandler(OpenApiRoutes);

        try {
          const gzipGet = yield* Effect.promise(() =>
            handler(
              new Request("https://app.example/api/openapi.json", {
                headers: { "accept-encoding": "gzip" },
                method: "GET",
              })
            )
          );

          assert.strictEqual(gzipGet.status, 200);
          assert.strictEqual(gzipGet.headers.get("content-encoding"), "gzip");
          assert.strictEqual(gzipGet.headers.get("vary"), "Accept-Encoding");
          assert.strictEqual(
            gzipGet.headers.get("cache-control"),
            "public, max-age=300"
          );

          const gzipEtag = gzipGet.headers.get("etag") ?? "";
          assert.isTrue(gzipEtag.endsWith('-gzip"'));

          const gzipBytes = new Uint8Array(
            yield* Effect.promise(() => gzipGet.arrayBuffer())
          );

          assert.strictEqual(
            gzipGet.headers.get("content-length"),
            String(gzipBytes.byteLength)
          );

          const decoded = decodeOpenApiVersion(
            JSON.parse(gunzipSync(gzipBytes).toString("utf-8"))
          );

          assert.strictEqual(decoded.openapi, "3.1.0");

          const gzipHead = yield* Effect.promise(() =>
            handler(
              new Request("https://app.example/api/openapi.json", {
                headers: { "accept-encoding": "gzip" },
                method: "HEAD",
              })
            )
          );

          assert.strictEqual(gzipHead.status, 200);
          assert.strictEqual(gzipHead.headers.get("content-encoding"), "gzip");
          assert.strictEqual(gzipHead.headers.get("etag"), gzipEtag);
          assert.strictEqual(
            gzipHead.headers.get("content-length"),
            String(gzipBytes.byteLength)
          );
          assert.strictEqual(
            (yield* Effect.promise(() => gzipHead.arrayBuffer())).byteLength,
            0
          );

          const rawHead = yield* Effect.promise(() =>
            handler(
              new Request("https://app.example/api/openapi.json", {
                method: "HEAD",
              })
            )
          );

          assert.strictEqual(rawHead.status, 200);
          assert.isNull(rawHead.headers.get("content-encoding"));
          assert.isAbove(
            Number(rawHead.headers.get("content-length")),
            gzipBytes.byteLength
          );

          const brGet = yield* Effect.promise(() =>
            handler(
              new Request("https://app.example/api/openapi.json", {
                headers: { "accept-encoding": "br, gzip" },
                method: "GET",
              })
            )
          );

          assert.strictEqual(brGet.status, 200);
          assert.strictEqual(brGet.headers.get("content-encoding"), "br");

          const brBytes = new Uint8Array(
            yield* Effect.promise(() => brGet.arrayBuffer())
          );

          assert.include(
            brotliDecompressSync(brBytes).toString("utf-8"),
            '"openapi": "3.1.0"'
          );

          const notModified = yield* Effect.promise(() =>
            handler(
              new Request("https://app.example/api/openapi.json", {
                headers: {
                  "accept-encoding": "gzip",
                  "if-none-match": gzipEtag,
                },
                method: "GET",
              })
            )
          );

          assert.strictEqual(notModified.status, 304);
          assert.strictEqual(
            (yield* Effect.promise(() => notModified.arrayBuffer())).byteLength,
            0
          );
        } finally {
          yield* Effect.promise(() => dispose());
        }
      })
  );
});
