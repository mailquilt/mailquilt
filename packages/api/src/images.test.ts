import { assert, describe, it } from "@effect/vitest";
import { Images, Storage } from "@repo/core";
import {
  ImageIdSchema,
  imagePublicPath,
  imageStorageKey,
  OrganizationIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option } from "effect";
import { HttpRouter } from "effect/http";

import { ImageServeRoutes } from "./images.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const IMAGE_ID = ImageIdSchema.make("img_01h455vb4pex5vsknk084sn02q");
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
const STORAGE_KEY = imageStorageKey(ORG_ID, IMAGE_ID);

const makeHandler = () => {
  const ports = Layer.mergeAll(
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
      delete: () => Effect.void,
      get: () =>
        Effect.succeed(
          Option.some({
            body: PNG_BYTES,
            contentType: "image/png",
          })
        ),
      put: () => Effect.void,
    })
  );

  return HttpRouter.toWebHandler(
    ImageServeRoutes.pipe(HttpRouter.provideRequest(ports)),
    { disableLogger: true }
  );
};

describe("public image serving ETag support", () => {
  it("returns ETag on 200 and 304 Not Modified on matching If-None-Match", async () => {
    const app = makeHandler();
    const url = `https://mailquilt.test${imagePublicPath(ORG_ID, IMAGE_ID)}`;

    try {
      const first = await app.handler(new Request(url));
      assert.strictEqual(first.status, 200);
      const etag = first.headers.get("etag");
      assert.strictEqual(etag, `"${IMAGE_ID}"`);

      const exactMatch = await app.handler(
        new Request(url, { headers: { "if-none-match": `"${IMAGE_ID}"` } })
      );

      assert.strictEqual(exactMatch.status, 304);
      assert.strictEqual(exactMatch.headers.get("etag"), `"${IMAGE_ID}"`);

      const weakMatch = await app.handler(
        new Request(url, { headers: { "if-none-match": `W/"${IMAGE_ID}"` } })
      );

      assert.strictEqual(weakMatch.status, 304);

      const wildcardMatch = await app.handler(
        new Request(url, { headers: { "if-none-match": "*" } })
      );

      assert.strictEqual(wildcardMatch.status, 304);

      const mismatch = await app.handler(
        new Request(url, { headers: { "if-none-match": '"img_other"' } })
      );

      assert.strictEqual(mismatch.status, 200);
    } finally {
      await app.dispose();
    }
  });
});
