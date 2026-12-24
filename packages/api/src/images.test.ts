import { assert, describe, it } from "@effect/vitest";
import { ImageCacheConfig, imageCacheLayer, Images, Storage } from "@repo/core";
import {
  ImageIdSchema,
  ImageNotFound,
  imagePublicPath,
  imageStorageKey,
  OrganizationIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option, Stream } from "effect";
import { HttpRouter } from "effect/http";

import { ImageServeRoutes } from "./images.ts";
import { SecurityHeadersMiddleware } from "./security-headers.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const IMAGE_ID = ImageIdSchema.make("img_01h455vb4pex5vsknk084sn02q");
const LARGE_IMAGE_ID = ImageIdSchema.make("img_01h455vb4pex5vsknk084sn02s");
const MISSING_IMAGE_ID = ImageIdSchema.make("img_01h455vb4pex5vsknk084sn02r");
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
const LARGE_BYTES = new Uint8Array(64).fill(0x42);
const STORAGE_KEY = imageStorageKey(ORG_ID, IMAGE_ID);
const LARGE_STORAGE_KEY = imageStorageKey(ORG_ID, LARGE_IMAGE_ID);

const makeHandler = (options?: { readonly maxItemBytes?: number }) => {
  let dbGetCalls = 0;
  let storageGetCalls = 0;
  let storageStreamCalls = 0;

  const ports = Layer.mergeAll(
    imageCacheLayer({
      maxBytes: 1024,
      maxItemBytes: options?.maxItemBytes ?? 16,
    }),
    Layer.succeed(Images, {
      create: () => Effect.die("unused"),
      get: (id) =>
        Effect.suspend(() => {
          dbGetCalls += 1;

          if (id === IMAGE_ID) {
            return Effect.succeed({
              byteSize: PNG_BYTES.byteLength,
              contentType: "image/png" as const,
              createdAt: DateTime.makeUnsafe("2026-12-05T10:00:00Z"),
              filename: "logo.png",
              id,
              organizationId: ORG_ID,
              storageKey: STORAGE_KEY,
              uploadedByUserId: null,
            });
          }

          if (id === LARGE_IMAGE_ID) {
            return Effect.succeed({
              byteSize: LARGE_BYTES.byteLength,
              contentType: "image/png" as const,
              createdAt: DateTime.makeUnsafe("2026-12-05T10:00:00Z"),
              filename: "large.png",
              id,
              organizationId: ORG_ID,
              storageKey: LARGE_STORAGE_KEY,
              uploadedByUserId: null,
            });
          }

          return Effect.fail(new ImageNotFound({ id }));
        }),
      page: () => Effect.die("unused"),
      remove: () => Effect.die("unused"),
    }),
    Layer.succeed(Storage, {
      configured: true,
      delete: () => Effect.void,
      get: (key) =>
        Effect.sync(() => {
          storageGetCalls += 1;

          return key === STORAGE_KEY
            ? Option.some({
                body: PNG_BYTES,
                contentType: "image/png",
              })
            : Option.none();
        }),
      getStream: (key) =>
        Effect.sync(() => {
          storageStreamCalls += 1;

          return key === LARGE_STORAGE_KEY
            ? Option.some({
                body: Stream.make(
                  LARGE_BYTES.subarray(0, 32),
                  LARGE_BYTES.subarray(32)
                ),
                contentLength: LARGE_BYTES.byteLength,
                contentType: "image/png",
              })
            : Option.none();
        }),
      put: () => Effect.void,
    })
  );

  const web = HttpRouter.toWebHandler(
    Layer.mergeAll(
      ImageServeRoutes.pipe(HttpRouter.provideRequest(ports)),
      SecurityHeadersMiddleware
    ),
    { disableLogger: true }
  );

  return {
    ...web,
    getDbGetCalls: () => dbGetCalls,
    getStorageGetCalls: () => storageGetCalls,
    getStorageStreamCalls: () => storageStreamCalls,
  };
};

describe("public image serving cache, ETag, HEAD, and streaming", () => {
  it("checks If-None-Match before S3 on cold miss and serves repeat GET, 304, and HEAD from cache with zero DB/S3 calls", async () => {
    const app = makeHandler();
    const url = `https://mailquilt.test${imagePublicPath(ORG_ID, IMAGE_ID)}`;
    const missingUrl = `https://mailquilt.test${imagePublicPath(ORG_ID, MISSING_IMAGE_ID)}`;

    try {
      const exactMatch = await app.handler(
        new Request(url, { headers: { "if-none-match": `"${IMAGE_ID}"` } })
      );

      assert.strictEqual(exactMatch.status, 304);
      assert.strictEqual(exactMatch.headers.get("etag"), `"${IMAGE_ID}"`);
      assert.strictEqual(
        exactMatch.headers.get("content-security-policy"),
        "default-src 'none'; sandbox"
      );
      assert.strictEqual(app.getDbGetCalls(), 1);
      assert.strictEqual(app.getStorageGetCalls(), 0);

      const weakMatch = await app.handler(
        new Request(url, { headers: { "if-none-match": `W/"${IMAGE_ID}"` } })
      );

      assert.strictEqual(weakMatch.status, 304);
      assert.strictEqual(app.getStorageGetCalls(), 0);

      const wildcardMatch = await app.handler(
        new Request(url, { headers: { "if-none-match": "*" } })
      );

      assert.strictEqual(wildcardMatch.status, 304);
      assert.strictEqual(app.getStorageGetCalls(), 0);

      const missingWithWildcard = await app.handler(
        new Request(missingUrl, { headers: { "if-none-match": "*" } })
      );

      assert.strictEqual(missingWithWildcard.status, 404);
      assert.strictEqual(app.getStorageGetCalls(), 0);

      const coldHead = await app.handler(new Request(url, { method: "HEAD" }));

      assert.strictEqual(coldHead.status, 200);
      assert.strictEqual(coldHead.headers.get("content-type"), "image/png");
      assert.strictEqual(
        coldHead.headers.get("content-length"),
        String(PNG_BYTES.byteLength)
      );
      assert.strictEqual(
        coldHead.headers.get("content-disposition"),
        'inline; filename="logo.png"'
      );
      assert.strictEqual(
        coldHead.headers.get("x-content-type-options"),
        "nosniff"
      );
      const coldHeadBody = await coldHead.arrayBuffer();

      assert.strictEqual(coldHeadBody.byteLength, 0);
      assert.strictEqual(app.getStorageGetCalls(), 0);

      const first = await app.handler(new Request(url));
      assert.strictEqual(first.status, 200);
      assert.strictEqual(first.headers.get("etag"), `"${IMAGE_ID}"`);
      assert.strictEqual(app.getStorageGetCalls(), 1);

      const dbCallsAfterWarm = app.getDbGetCalls();

      const mismatch = await app.handler(
        new Request(url, { headers: { "if-none-match": '"img_other"' } })
      );

      assert.strictEqual(mismatch.status, 200);
      assert.deepStrictEqual(
        [...new Uint8Array(await mismatch.arrayBuffer())],
        [...PNG_BYTES]
      );
      assert.strictEqual(app.getDbGetCalls(), dbCallsAfterWarm);
      assert.strictEqual(app.getStorageGetCalls(), 1);

      const warmNotModified = await app.handler(
        new Request(url, { headers: { "if-none-match": `"${IMAGE_ID}"` } })
      );

      assert.strictEqual(warmNotModified.status, 304);
      assert.strictEqual(app.getDbGetCalls(), dbCallsAfterWarm);
      assert.strictEqual(app.getStorageGetCalls(), 1);

      const warmHead = await app.handler(new Request(url, { method: "HEAD" }));

      assert.strictEqual(warmHead.status, 200);
      assert.strictEqual(
        warmHead.headers.get("content-length"),
        String(PNG_BYTES.byteLength)
      );
      assert.strictEqual(app.getDbGetCalls(), dbCallsAfterWarm);
      assert.strictEqual(app.getStorageGetCalls(), 1);
    } finally {
      await app.dispose();
    }
  });

  it("streams uncached images larger than maxItemBytes via Storage.getStream", async () => {
    const app = makeHandler({ maxItemBytes: 16 });
    const largeUrl = `https://mailquilt.test${imagePublicPath(ORG_ID, LARGE_IMAGE_ID)}`;

    try {
      const response = await app.handler(new Request(largeUrl));

      assert.strictEqual(response.status, 200);
      assert.strictEqual(response.headers.get("content-type"), "image/png");
      assert.strictEqual(
        response.headers.get("content-disposition"),
        'inline; filename="large.png"'
      );
      assert.strictEqual(
        response.headers.get("content-security-policy"),
        "default-src 'none'; sandbox"
      );
      assert.strictEqual(
        response.headers.get("x-content-type-options"),
        "nosniff"
      );
      assert.deepStrictEqual(
        [...new Uint8Array(await response.arrayBuffer())],
        [...LARGE_BYTES]
      );
      assert.strictEqual(app.getStorageGetCalls(), 0);
      assert.strictEqual(app.getStorageStreamCalls(), 1);
    } finally {
      await app.dispose();
    }
  });

  it("honors ImageCacheConfig maxBytes: 0 through DefaultImageCacheMiddleware without storing entries", async () => {
    let storageGetCalls = 0;

    const requestPorts = Layer.mergeAll(
      Layer.succeed(Images, {
        create: () => Effect.die("unused"),
        get: (id) =>
          Effect.succeed({
            byteSize: PNG_BYTES.byteLength,
            contentType: "image/png" as const,
            createdAt: DateTime.makeUnsafe("2026-12-05T10:00:00Z"),
            filename: "logo.png",
            id,
            organizationId: ORG_ID,
            storageKey: STORAGE_KEY,
            uploadedByUserId: null,
          }),
        page: () => Effect.die("unused"),
        remove: () => Effect.die("unused"),
      }),
      Layer.succeed(Storage, {
        configured: true,
        delete: () => Effect.void,
        get: () =>
          Effect.sync(() => {
            storageGetCalls += 1;

            return Option.some({
              body: PNG_BYTES,
              contentType: "image/png",
            });
          }),
        put: () => Effect.void,
      })
    );

    const app = HttpRouter.toWebHandler(
      Layer.mergeAll(
        ImageServeRoutes.pipe(
          Layer.provide(
            Layer.succeed(ImageCacheConfig, { maxBytes: 0, ttlMs: 300_000 })
          ),
          HttpRouter.provideRequest(requestPorts)
        ),
        SecurityHeadersMiddleware
      ),
      { disableLogger: true }
    );

    const url = `https://mailquilt.test${imagePublicPath(ORG_ID, IMAGE_ID)}`;

    try {
      const first = await app.handler(new Request(url));
      const second = await app.handler(new Request(url));

      assert.strictEqual(first.status, 200);
      assert.strictEqual(second.status, 200);
      assert.strictEqual(storageGetCalls, 2);
    } finally {
      await app.dispose();
    }
  });
});
