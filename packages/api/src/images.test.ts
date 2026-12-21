import { assert, describe, it } from "@effect/vitest";
import { Images, Storage } from "@repo/core";
import {
  ImageIdSchema,
  ImageNotFound,
  imagePublicPath,
  imageStorageKey,
  OrganizationIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option } from "effect";
import { HttpRouter } from "effect/http";

import { ImageServeRoutes } from "./images.ts";
import { SecurityHeadersMiddleware } from "./security-headers.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const IMAGE_ID = ImageIdSchema.make("img_01h455vb4pex5vsknk084sn02q");
const MISSING_IMAGE_ID = ImageIdSchema.make("img_01h455vb4pex5vsknk084sn02r");
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
const STORAGE_KEY = imageStorageKey(ORG_ID, IMAGE_ID);

const makeHandler = () => {
  let storageGetCalls = 0;

  const ports = Layer.mergeAll(
    Layer.succeed(Images, {
      create: () => Effect.die("unused"),
      get: (id) =>
        id === IMAGE_ID
          ? Effect.succeed({
              byteSize: PNG_BYTES.byteLength,
              contentType: "image/png" as const,
              createdAt: DateTime.makeUnsafe("2026-12-05T10:00:00Z"),
              filename: "logo.png",
              id,
              organizationId: ORG_ID,
              storageKey: STORAGE_KEY,
              uploadedByUserId: null,
            })
          : Effect.fail(new ImageNotFound({ id })),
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

  const web = HttpRouter.toWebHandler(
    Layer.mergeAll(
      ImageServeRoutes.pipe(HttpRouter.provideRequest(ports)),
      SecurityHeadersMiddleware
    ),
    { disableLogger: true }
  );

  return {
    ...web,
    getStorageGetCalls: () => storageGetCalls,
  };
};

describe("public image serving ETag support", () => {
  it("checks If-None-Match before fetching from S3 and preserves sandboxed CSP on 304", async () => {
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

      const first = await app.handler(new Request(url));
      assert.strictEqual(first.status, 200);
      assert.strictEqual(first.headers.get("etag"), `"${IMAGE_ID}"`);
      assert.strictEqual(app.getStorageGetCalls(), 1);

      const mismatch = await app.handler(
        new Request(url, { headers: { "if-none-match": '"img_other"' } })
      );

      assert.strictEqual(mismatch.status, 200);
      assert.strictEqual(app.getStorageGetCalls(), 2);
    } finally {
      await app.dispose();
    }
  });
});
