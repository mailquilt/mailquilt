import { gunzipSync } from "node:zlib";

import { assert, describe, it } from "@effect/vitest";
import { HttpServerRequest } from "effect/http";

import {
  makePrecompressedHtmlCache,
  precompressText,
  servePrecompressedAsset,
} from "./precompressed.ts";

const makeRequest = (
  method: "GET" | "HEAD",
  headers?: Record<string, string>
) =>
  HttpServerRequest.fromWeb(
    new Request(
      "https://pages.example/subscribe/news",
      headers === undefined ? { method } : { headers, method }
    )
  );

describe("precompressed public-page assets", () => {
  it("omits br/gzip variants and Vary header when payload is below 256 bytes", () => {
    const small = precompressText(
      "<html><body>Tiny</body></html>",
      "text/html; charset=utf-8"
    );

    assert.isUndefined(small.br);
    assert.isUndefined(small.gzip);

    const response = servePrecompressedAsset(
      makeRequest("GET", { "accept-encoding": "br, gzip" }),
      small,
      { headers: { "Cache-Control": "no-store" } }
    );

    assert.strictEqual(response.status, 200);
    assert.isUndefined(response.headers.vary);
    assert.isUndefined(response.headers["content-encoding"]);
    assert.strictEqual(response.headers.etag, small.etag);
  });

  it("serves HEAD responses with empty body, Content-Length, Content-Type, Content-Encoding, and Vary", () => {
    const largeHtml = `<html><body>${"<p>Mailquilt signup form content.</p>".repeat(25)}</body></html>`;
    const asset = precompressText(largeHtml, "text/html; charset=utf-8");

    assert.isDefined(asset.br);
    assert.isDefined(asset.gzip);

    const headGzip = servePrecompressedAsset(
      makeRequest("HEAD", { "accept-encoding": "gzip" }),
      asset,
      { headers: { "Cache-Control": "public, max-age=60" } }
    );

    assert.strictEqual(headGzip.status, 200);
    assert.strictEqual(headGzip.body._tag, "Empty");
    assert.strictEqual(headGzip.headers["content-encoding"], "gzip");
    assert.strictEqual(
      headGzip.headers["content-length"],
      String(asset.gzip?.byteLength)
    );
    assert.strictEqual(
      headGzip.headers["content-type"],
      "text/html; charset=utf-8"
    );
    assert.strictEqual(headGzip.headers.vary, "Accept-Encoding");
    assert.strictEqual(headGzip.headers.etag, asset.etag);

    const getGzip = servePrecompressedAsset(
      makeRequest("GET", { "accept-encoding": "gzip" }),
      asset,
      { headers: { "Cache-Control": "public, max-age=60" } }
    );

    assert.strictEqual(getGzip.status, 200);
    assert.strictEqual(getGzip.body._tag, "Uint8Array");

    if (getGzip.body._tag === "Uint8Array") {
      assert.strictEqual(
        gunzipSync(getGzip.body.body).toString("utf-8"),
        largeHtml
      );
    }

    const notModified = servePrecompressedAsset(
      makeRequest("GET", {
        "accept-encoding": "br",
        "if-none-match": asset.etag,
      }),
      asset,
      { headers: { "Cache-Control": "public, max-age=60" } }
    );

    assert.strictEqual(notModified.status, 304);
    assert.strictEqual(notModified.body._tag, "Empty");
  });

  it("evicts the least-recently-used entry when makePrecompressedHtmlCache exceeds maxEntries", () => {
    const cache = makePrecompressedHtmlCache(2);
    const renders: string[] = [];

    const render = (key: string) => () => {
      renders.push(key);

      return `<p>${key}</p>`;
    };

    const first = cache.getOrRender("a", render("a"));
    cache.getOrRender("b", render("b"));

    const hitA = cache.getOrRender("a", render("a"));
    assert.strictEqual(hitA, first);
    assert.deepStrictEqual(renders, ["a", "b"]);

    cache.getOrRender("c", render("c"));
    assert.deepStrictEqual(renders, ["a", "b", "c"]);

    cache.getOrRender("a", render("a"));
    assert.deepStrictEqual(renders, ["a", "b", "c"]);

    cache.getOrRender("b", render("b"));
    assert.deepStrictEqual(renders, ["a", "b", "c", "b"]);
  });
});
