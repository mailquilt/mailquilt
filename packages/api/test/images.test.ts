import { assert, layer } from "@effect/vitest";
import {
  InMemoryStorage,
  makeTestJpeg,
  makeTestPng,
  VALID_TINY_GIF,
  VALID_TINY_JPEG,
  VALID_TINY_PNG,
  VALID_TINY_WEBP,
} from "@repo/core/testing";
import {
  imagePublicPath,
  imageStorageKey,
  MAX_IMAGE_BYTES,
} from "@repo/domain";
import { Effect, Option, Stream } from "effect";

import {
  clientWithCookie,
  ownOrganization,
  signedInPerson,
} from "./accounts.ts";
import { APP_URL, AppFetch, TestApp } from "./harness.ts";

const PNG_BYTES = VALID_TINY_PNG;
const JPEG_BYTES = VALID_TINY_JPEG;
const GIF_BYTES = VALID_TINY_GIF;
const WEBP_BYTES = VALID_TINY_WEBP;

const utf8 = (value: string) => new TextEncoder().encode(value);

layer(TestApp, { timeout: "120 seconds" })("image uploads", (it) => {
  it.effect(
    "uploads PNG, JPEG, GIF, and WebP images, lists them newest first, serves them with safe headers, and deletes them",
    () =>
      Effect.gen(function* testImageLifecycle() {
        const { client, params } = yield* ownOrganization;
        const storage = yield* InMemoryStorage;
        const fetch = yield* AppFetch;

        const png = yield* client.images.upload({
          params,
          payload: Stream.make(PNG_BYTES),
          query: { filename: '../logo "v1".png' },
        });

        assert.strictEqual(png.contentType, "image/png");
        assert.strictEqual(png.byteSize, PNG_BYTES.byteLength);
        assert.strictEqual(png.filename, "logo-v1.png");
        assert.strictEqual(
          png.url,
          `${APP_URL}${imagePublicPath(params.organizationId, png.id)}`
        );

        const stored = yield* storage.get(
          imageStorageKey(params.organizationId, png.id)
        );

        assert.isTrue(Option.isSome(stored));

        const jpeg = yield* client.images.upload({
          params,
          payload: Stream.make(JPEG_BYTES),
          query: { filename: "photo.jpeg" },
        });

        assert.strictEqual(jpeg.contentType, "image/jpeg");
        assert.strictEqual(jpeg.filename, "photo.jpg");

        const gif = yield* client.images.upload({
          params,
          payload: Stream.make(GIF_BYTES),
          query: {},
        });

        assert.strictEqual(gif.contentType, "image/gif");
        assert.strictEqual(gif.filename, "image.gif");

        const webp = yield* client.images.upload({
          params,
          payload: Stream.make(WEBP_BYTES),
          query: { filename: "banner.webp" },
        });

        assert.strictEqual(webp.contentType, "image/webp");

        const listed = yield* client.images.list({ params, query: {} });
        assert.strictEqual(listed.total, 4);
        assert.deepStrictEqual(
          listed.items.map((item) => item.id),
          [webp.id, gif.id, jpeg.id, png.id]
        );

        const served = yield* Effect.promise(() => fetch(png.url));
        assert.strictEqual(served.status, 200);
        assert.strictEqual(served.headers.get("content-type"), "image/png");
        assert.strictEqual(
          served.headers.get("x-content-type-options"),
          "nosniff"
        );
        assert.strictEqual(
          served.headers.get("content-disposition"),
          'inline; filename="logo-v1.png"'
        );
        assert.strictEqual(
          served.headers.get("content-security-policy"),
          "default-src 'none'; sandbox"
        );

        const servedBytes = new Uint8Array(
          yield* Effect.promise(() => served.arrayBuffer())
        );

        assert.deepStrictEqual([...servedBytes], [...PNG_BYTES]);

        const headServed = yield* Effect.promise(() =>
          fetch(png.url, { method: "HEAD" })
        );

        assert.strictEqual(headServed.status, 200);
        assert.strictEqual(headServed.headers.get("content-type"), "image/png");
        assert.strictEqual(
          headServed.headers.get("content-length"),
          String(PNG_BYTES.byteLength)
        );
        assert.strictEqual(
          headServed.headers.get("x-content-type-options"),
          "nosniff"
        );
        assert.strictEqual(
          (yield* Effect.promise(() => headServed.arrayBuffer())).byteLength,
          0
        );

        yield* client.images.remove({
          params: { imageId: png.id, organizationId: params.organizationId },
        });

        const afterDelete = yield* storage.get(
          imageStorageKey(params.organizationId, png.id)
        );

        assert.isTrue(Option.isNone(afterDelete));

        const servedAfterDelete = yield* Effect.promise(() => fetch(png.url));
        assert.strictEqual(servedAfterDelete.status, 404);

        const headAfterDelete = yield* Effect.promise(() =>
          fetch(png.url, { method: "HEAD" })
        );

        assert.strictEqual(headAfterDelete.status, 404);
      })
  );

  it.effect(
    "rejects SVG, HTML, JavaScript, empty, and oversized uploads even when disguised as images",
    () =>
      Effect.gen(function* testImageValidation() {
        const cookie = yield* signedInPerson;
        const client = yield* clientWithCookie(cookie);
        const fetch = yield* AppFetch;

        const org = yield* client.organizations.create({
          payload: { name: "Validation Org" },
        });

        const params = { organizationId: org.id };

        const svgError = yield* Effect.flip(
          client.images.upload({
            params,
            payload: Stream.make(
              utf8(
                '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
              )
            ),
            query: { filename: "disguised.png" },
          })
        );

        assert.strictEqual(svgError._tag, "InvalidImageFile");

        const htmlError = yield* Effect.flip(
          client.images.upload({
            params,
            payload: Stream.make(
              utf8("<html><body><script>alert(1)</script></body></html>")
            ),
            query: { filename: "page.jpg" },
          })
        );

        assert.strictEqual(htmlError._tag, "InvalidImageFile");

        const emptyError = yield* Effect.flip(
          client.images.upload({
            params,
            payload: Stream.empty,
            query: { filename: "empty.png" },
          })
        );

        assert.strictEqual(emptyError._tag, "InvalidImageFile");

        const oversized = new Uint8Array(MAX_IMAGE_BYTES + 1);
        oversized.set(PNG_BYTES, 0);

        const oversizedRes = yield* Effect.promise(() =>
          fetch(
            `${APP_URL}/api/organizations/${params.organizationId}/images?filename=huge.png`,
            {
              body: oversized,
              headers: {
                "content-type": "application/octet-stream",
                cookie,
                origin: APP_URL,
              },
              method: "POST",
            }
          )
        );

        assert.strictEqual(oversizedRes.status, 413);

        const half = new Uint8Array(Math.ceil(MAX_IMAGE_BYTES / 2) + 1);
        half.set(PNG_BYTES, 0);

        const chunkedBody = new ReadableStream<Uint8Array>({
          start: (controller) => {
            controller.enqueue(half);
            controller.enqueue(new Uint8Array(half.byteLength));
            controller.close();
          },
        });

        const chunkedOversizedRes = yield* Effect.promise(() =>
          fetch(
            `${APP_URL}/api/organizations/${params.organizationId}/images?filename=chunked-huge.png`,
            {
              body: chunkedBody,
              duplex: "half",
              headers: {
                "content-type": "application/octet-stream",
                cookie,
                origin: APP_URL,
              },
              method: "POST",
            }
          )
        );

        assert.strictEqual(chunkedOversizedRes.status, 413);

        const listed = yield* client.images.list({ params, query: {} });
        assert.strictEqual(listed.total, 0);

        const corruptPng = new Uint8Array([
          0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00,
          0x0d,
        ]);

        const corruptError = yield* Effect.flip(
          client.images.upload({
            params,
            payload: Stream.make(corruptPng),
            query: { filename: "corrupt.png" },
          })
        );

        assert.strictEqual(corruptError._tag, "InvalidImageFile");
      })
  );

  it.effect(
    "compresses and downscales oversized PNG and JPEG uploads and serves matching Content-Length",
    () =>
      Effect.gen(function* testOversizedUploadOptimization() {
        const { client, params } = yield* ownOrganization;
        const fetch = yield* AppFetch;

        const oversizedJpeg = makeTestJpeg(2000, 1000, 96);
        const oversizedPng = makeTestPng(2000, 1000, 128);

        const uploadedJpeg = yield* client.images.upload({
          params,
          payload: Stream.make(oversizedJpeg),
          query: { filename: "hero.jpeg" },
        });

        assert.strictEqual(uploadedJpeg.contentType, "image/jpeg");
        assert.isBelow(uploadedJpeg.byteSize, oversizedJpeg.byteLength);

        const jpegRes = yield* Effect.promise(() => fetch(uploadedJpeg.url));

        assert.strictEqual(jpegRes.status, 200);
        assert.strictEqual(jpegRes.headers.get("content-type"), "image/jpeg");
        assert.strictEqual(
          (yield* Effect.promise(() => jpegRes.arrayBuffer())).byteLength,
          uploadedJpeg.byteSize
        );

        const uploadedPng = yield* client.images.upload({
          params,
          payload: Stream.make(oversizedPng),
          query: { filename: "badge.png" },
        });

        assert.strictEqual(uploadedPng.contentType, "image/png");
        assert.isBelow(uploadedPng.byteSize, oversizedPng.byteLength);

        const headPng = yield* Effect.promise(() =>
          fetch(uploadedPng.url, { method: "HEAD" })
        );

        assert.strictEqual(headPng.status, 200);
        assert.strictEqual(
          headPng.headers.get("content-length"),
          String(uploadedPng.byteSize)
        );
      })
  );

  it.effect(
    "returns 429 with Retry-After and RateLimit headers when image uploads exceed the per-Organization limit",
    () =>
      Effect.gen(function* testImageUploadRateLimit() {
        const cookie = yield* signedInPerson;
        const client = yield* clientWithCookie(cookie);
        const fetchApp = yield* AppFetch;

        const org = yield* client.organizations.create({
          payload: { name: "Rate Limited Images" },
        });

        for (let index = 0; index < 30; index += 1) {
          const ok = yield* Effect.promise(() =>
            fetchApp(
              `${APP_URL}/api/organizations/${org.id}/images?filename=img-${index}.png`,
              {
                body: PNG_BYTES,
                headers: {
                  "content-type": "image/png",
                  cookie,
                  origin: APP_URL,
                },
                method: "POST",
              }
            )
          );

          assert.strictEqual(ok.status, 201);
        }

        const limited = yield* Effect.promise(() =>
          fetchApp(
            `${APP_URL}/api/organizations/${org.id}/images?filename=img-over.png`,
            {
              body: PNG_BYTES,
              headers: {
                "content-type": "image/png",
                cookie,
                origin: APP_URL,
              },
              method: "POST",
            }
          )
        );

        assert.strictEqual(limited.status, 429);
        assert.strictEqual(limited.headers.get("ratelimit-limit"), "30");
        assert.strictEqual(limited.headers.get("ratelimit-remaining"), "0");
        const retryAfter = Number(limited.headers.get("retry-after"));
        assert.isTrue(Number.isFinite(retryAfter));
        assert.isAbove(retryAfter, 0);
        assert.isAtMost(retryAfter, 600);
      })
  );
});
