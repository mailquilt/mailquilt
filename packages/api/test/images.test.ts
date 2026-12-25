import { assert, layer } from "@effect/vitest";
import { InMemoryStorage } from "@repo/core/testing";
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

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

const JPEG_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46,
]);

const GIF_BYTES = new Uint8Array([
  0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00,
]);

const WEBP_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56,
  0x50, 0x38, 0x20,
]);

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
      })
  );

  it.effect(
    "isolates images across Organizations on both API and public serve routes",
    () =>
      Effect.gen(function* testCrossOrganizationImageIsolation() {
        const orgA = yield* ownOrganization;
        const orgB = yield* ownOrganization;
        const fetch = yield* AppFetch;

        const uploaded = yield* orgA.client.images.upload({
          params: orgA.params,
          payload: Stream.make(PNG_BYTES),
          query: { filename: "secret.png" },
        });

        const orgBList = yield* orgB.client.images.list({
          params: orgB.params,
          query: {},
        });

        assert.strictEqual(orgBList.total, 0);

        const deleteError = yield* Effect.flip(
          orgB.client.images.remove({
            params: {
              imageId: uploaded.id,
              organizationId: orgB.params.organizationId,
            },
          })
        );

        assert.strictEqual(deleteError._tag, "ImageNotFound");

        const wrongOrgResponse = yield* Effect.promise(() =>
          fetch(
            `${APP_URL}${imagePublicPath(orgB.params.organizationId, uploaded.id)}`
          )
        );

        assert.strictEqual(wrongOrgResponse.status, 404);

        const wrongOrgHead = yield* Effect.promise(() =>
          fetch(
            `${APP_URL}${imagePublicPath(orgB.params.organizationId, uploaded.id)}`,
            { method: "HEAD" }
          )
        );

        assert.strictEqual(wrongOrgHead.status, 404);

        const stillThere = yield* Effect.promise(() => fetch(uploaded.url));
        assert.strictEqual(stillThere.status, 200);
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
