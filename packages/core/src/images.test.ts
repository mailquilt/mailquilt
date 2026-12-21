import { assert, describe, it } from "@effect/vitest";
import { ImageIdSchema, OrganizationIdSchema } from "@repo/domain";
import {
  DateTime,
  Deferred,
  Duration,
  Effect,
  Fiber,
  Layer,
  Logger,
  Option,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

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
            configured: true,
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

const makeGatedChunkStream = (chunks: readonly (Uint8Array | null)[]) =>
  Effect.gen(function* buildGatedStream() {
    const gates: {
      readonly pulled: Deferred.Deferred<undefined>;
      readonly release: Deferred.Deferred<undefined>;
    }[] = [];

    const segments: Stream.Stream<Uint8Array, never, never>[] = [];

    for (const [index, chunk] of chunks.entries()) {
      if (index === 0) {
        if (chunk === null) {
          segments.push(Stream.fromEffect(Effect.never));
        } else {
          segments.push(Stream.succeed(chunk));
        }

        continue;
      }

      const pulled = yield* Deferred.make<undefined>();
      const release = yield* Deferred.make<undefined>();

      gates.push({ pulled, release });

      if (chunk === null) {
        segments.push(
          Stream.fromEffect(
            Deferred.succeed(pulled, undefined).pipe(
              Effect.andThen(Effect.never)
            )
          )
        );
      } else {
        segments.push(
          Stream.fromEffect(
            Deferred.succeed(pulled, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
              Effect.as(chunk)
            )
          )
        );
      }
    }

    let stream: Stream.Stream<Uint8Array, never, never> = Stream.empty;

    for (const segment of segments) {
      stream = Stream.concat(stream, segment);
    }

    return { gates, stream };
  });

const makeUploadPorts = () => {
  const stored: Uint8Array[] = [];

  const ports = Layer.mergeAll(
    Layer.succeed(CurrentOrganization, { id: ORG_ID }),
    Layer.succeed(PublicPagesUrl, {
      origin: "https://pages.mailquilt.test",
      separateDomain: true,
    }),
    Layer.mock(Images, {
      create: (input) =>
        Effect.succeed({
          byteSize: input.byteSize,
          contentType: input.contentType,
          createdAt: DateTime.makeUnsafe("2026-12-05T10:00:00Z"),
          filename: input.filename,
          id: input.id,
          organizationId: ORG_ID,
          storageKey: input.storageKey,
          uploadedByUserId: input.uploadedByUserId,
        }),
    }),
    Layer.succeed(Storage, {
      configured: true,
      delete: () => Effect.void,
      get: () => Effect.succeed(Option.none()),
      put: (_key, body) =>
        Effect.sync(() => {
          stored.push(body);
        }),
    })
  );

  return { ports, stored };
};

describe("image upload stream timeouts", () => {
  it.effect(
    "accepts a slow image upload whose chunks arrive within the per-chunk idle window across more than 30 seconds",
    () =>
      Effect.gen(function* slowSteadyImageUpload() {
        const { ports, stored } = makeUploadPorts();

        const { gates, stream } = yield* makeGatedChunkStream([
          PNG_BYTES.subarray(0, 4),
          PNG_BYTES.subarray(4, 8),
          PNG_BYTES.subarray(8),
        ]);

        const uploadFiber = yield* uploadImage("slow.png", stream).pipe(
          Effect.provide(ports),
          Effect.forkChild
        );

        for (const gate of gates) {
          yield* Deferred.await(gate.pulled);
          yield* TestClock.adjust(Duration.seconds(20));
          yield* Deferred.succeed(gate.release, undefined);
        }

        const uploaded = yield* Fiber.join(uploadFiber);

        assert.strictEqual(uploaded.contentType, "image/png");
        assert.strictEqual(uploaded.byteSize, PNG_BYTES.byteLength);
        assert.strictEqual(uploaded.filename, "slow.png");
        assert.strictEqual(stored.length, 1);
        assert.deepStrictEqual(stored[0], PNG_BYTES);
      })
  );

  it.effect(
    "rejects an image upload with InvalidImageFile when a chunk stalls longer than the 30-second idle timeout",
    () =>
      Effect.gen(function* stalledImageUpload() {
        const { ports, stored } = makeUploadPorts();

        const { gates, stream } = yield* makeGatedChunkStream([
          PNG_BYTES.subarray(0, 4),
          PNG_BYTES.subarray(4, 8),
          null,
        ]);

        const uploadFiber = yield* uploadImage("stalled.png", stream).pipe(
          Effect.flip,
          Effect.provide(ports),
          Effect.forkChild
        );

        const [firstGate, stallGate] = gates;
        assert.isDefined(firstGate);
        assert.isDefined(stallGate);

        if (firstGate === undefined || stallGate === undefined) {
          return;
        }

        yield* Deferred.await(firstGate.pulled);
        yield* TestClock.adjust(Duration.seconds(20));
        yield* Deferred.succeed(firstGate.release, undefined);

        yield* Deferred.await(stallGate.pulled);
        yield* TestClock.adjust(Duration.seconds(15));
        assert.isUndefined(uploadFiber.pollUnsafe());

        yield* TestClock.adjust(Duration.seconds(15));

        const error = yield* Fiber.join(uploadFiber);

        assert.strictEqual(error._tag, "InvalidImageFile");
        assert.include(error.detail, "timed out");
        assert.strictEqual(stored.length, 0);
      })
  );

  it.effect(
    "ignores zero-byte chunks when enforcing the per-chunk idle timeout",
    () =>
      Effect.gen(function* emptyChunkKeepaliveImageUpload() {
        const { ports, stored } = makeUploadPorts();

        const { gates, stream } = yield* makeGatedChunkStream([
          PNG_BYTES.subarray(0, 4),
          PNG_BYTES.subarray(4, 8),
          new Uint8Array(0),
          new Uint8Array(0),
          null,
        ]);

        const uploadFiber = yield* uploadImage("empty-chunks.png", stream).pipe(
          Effect.flip,
          Effect.provide(ports),
          Effect.forkChild
        );

        const [realGate, emptyGate1, emptyGate2, stallGate] = gates;
        assert.isDefined(realGate);
        assert.isDefined(emptyGate1);
        assert.isDefined(emptyGate2);
        assert.isDefined(stallGate);

        if (
          realGate === undefined ||
          emptyGate1 === undefined ||
          emptyGate2 === undefined ||
          stallGate === undefined
        ) {
          return;
        }

        yield* Deferred.await(realGate.pulled);
        yield* TestClock.adjust(Duration.seconds(15));
        yield* Deferred.succeed(realGate.release, undefined);

        yield* Deferred.await(emptyGate1.pulled);
        yield* TestClock.adjust(Duration.seconds(10));
        yield* Deferred.succeed(emptyGate1.release, undefined);

        yield* Deferred.await(emptyGate2.pulled);
        yield* TestClock.adjust(Duration.seconds(10));
        assert.isUndefined(uploadFiber.pollUnsafe());
        yield* Deferred.succeed(emptyGate2.release, undefined);

        yield* Deferred.await(stallGate.pulled);
        yield* TestClock.adjust(Duration.seconds(10));

        const error = yield* Fiber.join(uploadFiber);

        assert.strictEqual(error._tag, "InvalidImageFile");
        assert.include(error.detail, "timed out");
        assert.strictEqual(stored.length, 0);
      })
  );

  it.effect(
    "rejects a trickling image upload with InvalidImageFile once it reaches the 5-minute overall ceiling",
    () =>
      Effect.gen(function* tricklingImageUpload() {
        const { ports, stored } = makeUploadPorts();
        const trickleChunks: Uint8Array[] = [PNG_BYTES];

        for (let index = 0; index < 15; index += 1) {
          trickleChunks.push(new Uint8Array([0x00]));
        }

        const { gates, stream } = yield* makeGatedChunkStream(trickleChunks);

        const uploadFiber = yield* uploadImage("trickle.png", stream).pipe(
          Effect.flip,
          Effect.provide(ports),
          Effect.forkChild
        );

        for (const [index, gate] of gates.entries()) {
          yield* Deferred.await(gate.pulled);
          yield* TestClock.adjust(Duration.seconds(20));

          if (index < gates.length - 1) {
            assert.isUndefined(uploadFiber.pollUnsafe());
            yield* Deferred.succeed(gate.release, undefined);
          }
        }

        const error = yield* Fiber.join(uploadFiber);

        assert.strictEqual(error._tag, "InvalidImageFile");
        assert.include(error.detail, "timed out");
        assert.strictEqual(stored.length, 0);
      })
  );
});
