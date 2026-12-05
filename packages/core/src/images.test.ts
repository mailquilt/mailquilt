import { assert, describe, it } from "@effect/vitest";
import { ImageIdSchema, OrganizationIdSchema } from "@repo/domain";
import { DateTime, Effect, Layer, Logger, Stream } from "effect";

import { CurrentOrganization } from "./current-organization.ts";
import { deleteImage, Images, serveImage, uploadImage } from "./images.ts";
import { PublicPagesUrl } from "./public-pages-url.ts";
import { StorageError } from "./storage-error.ts";
import { Storage } from "./storage.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const IMAGE_ID = ImageIdSchema.make("img_01h455vb4pex5vsknk084sn02q");

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

const SENSITIVE_DETAIL =
  "S3 failed for https://s3.internal.example/bucket/key with Bearer tok_secret, mq_live_abc, Credential=AKIA123456789/20261205, ?token=1.sig.val, and o'brien@example.com";

const RECORD = {
  byteSize: PNG_BYTES.byteLength,
  contentType: "image/png" as const,
  createdAt: DateTime.makeUnsafe("2026-12-05T10:00:00Z"),
  filename: "logo.png",
  id: IMAGE_ID,
  organizationId: ORG_ID,
  storageKey: `organizations/${ORG_ID}/images/${IMAGE_ID}`,
  uploadedByUserId: null,
};

describe("image storage error warning logs", () => {
  it.effect(
    "logs scrubbed warnings without leaking URLs, tokens, credentials, or emails on upload, delete, and read failures",
    () =>
      Effect.gen(function* testImageStorageWarnings() {
        const lines: string[] = [];

        const logger = Logger.formatJson.pipe(
          Logger.map((line) => lines.push(line))
        );

        const storageFailure = new StorageError({
          detail: SENSITIVE_DETAIL,
          reason: "unavailable",
        });

        const ports = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(PublicPagesUrl, {
            origin: "https://pages.mailquilt.test",
            separateDomain: true,
          }),
          Layer.mock(Images, {
            get: () => Effect.succeed(RECORD),
          }),
          Layer.succeed(Storage, {
            delete: () => Effect.fail(storageFailure),
            get: () => Effect.fail(storageFailure),
            put: () => Effect.fail(storageFailure),
          }),
          Logger.layer([logger])
        );

        const uploadError = yield* uploadImage(
          "logo.png",
          Stream.make(PNG_BYTES)
        ).pipe(Effect.flip, Effect.provide(ports));

        assert.strictEqual(uploadError._tag, "StorageUnavailable");

        const deleteError = yield* deleteImage(IMAGE_ID).pipe(
          Effect.flip,
          Effect.provide(ports)
        );

        assert.strictEqual(deleteError._tag, "StorageUnavailable");

        const readError = yield* serveImage(ORG_ID, IMAGE_ID).pipe(
          Effect.flip,
          Effect.provide(ports)
        );

        assert.strictEqual(readError._tag, "StorageUnavailable");

        assert.strictEqual(lines.length, 3);
        assert.include(lines[0] ?? "", "Image storage upload failed");
        assert.include(lines[1] ?? "", "Image storage delete failed");
        assert.include(lines[2] ?? "", "Image storage read failed");

        for (const line of lines) {
          assert.notInclude(line, "s3.internal.example");
          assert.notInclude(line, "tok_secret");
          assert.notInclude(line, "mq_live_abc");
          assert.notInclude(line, "AKIA123456789");
          assert.notInclude(line, "1.sig.val");
          assert.notInclude(line, "o'brien@example.com");
        }
      })
  );
});
