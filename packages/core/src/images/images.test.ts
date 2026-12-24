import { assert, describe, it } from "@effect/vitest";
import {
  ImageIdSchema,
  ImageNotFound,
  OrganizationIdSchema,
} from "@repo/domain";
import {
  ConfigProvider,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Option,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import { PublicPagesUrl } from "../instance/public-pages-url.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import {
  DEFAULT_IMAGE_CACHE_MAX_BYTES,
  DEFAULT_IMAGE_CACHE_TTL_MS,
  ImageCacheConfigFromEnv,
  MAX_IMAGE_CACHE_MAX_BYTES,
  MAX_IMAGE_CACHE_TTL_MS,
  MIN_IMAGE_CACHE_MAX_BYTES,
  MIN_IMAGE_CACHE_TTL_MS,
  readImageCacheConfig,
} from "./image-cache-config.ts";
import { ImageCache, imageCacheLayer, ImageCacheLive } from "./image-cache.ts";
import {
  deleteImage,
  getCachedPublicImage,
  getPublicImage,
  Images,
  serveImage,
  serveImageStream,
  uploadImage,
} from "./images.ts";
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

const ORG_B_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02r");
const IMAGE_B_ID = ImageIdSchema.make("img_01h455vb4pex5vsknk084sn02r");
const IMAGE_C_ID = ImageIdSchema.make("img_01h455vb4pex5vsknk084sn02s");

const readImageCacheConfigWith = (env: Record<string, string>) =>
  readImageCacheConfig.pipe(
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })))
  );

describe("image byte-budget LRU cache, single-flight coalescing, and streaming fallback", () => {
  it.effect(
    "caches repeat reads with zero DB/S3 calls, isolates cache keys by Organization, evicts LRU by byte budget, and invalidates on deleteImage",
    () =>
      Effect.gen(function* testImageLruAndEviction() {
        let dbGets = 0;
        let storageGets = 0;

        const bodyA = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
        const bodyB = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 5, 6, 7, 8]);
        const bodyC = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9, 10, 11, 12]);

        const records = new Map([
          [
            `${ORG_ID}:${IMAGE_ID}`,
            {
              ...RECORD,
              byteSize: bodyA.byteLength,
              filename: "a.png",
              id: IMAGE_ID,
              organizationId: ORG_ID,
              storageKey: `organizations/${ORG_ID}/images/${IMAGE_ID}`,
            },
          ],
          [
            `${ORG_ID}:${IMAGE_B_ID}`,
            {
              ...RECORD,
              byteSize: bodyB.byteLength,
              filename: "b.png",
              id: IMAGE_B_ID,
              organizationId: ORG_ID,
              storageKey: `organizations/${ORG_ID}/images/${IMAGE_B_ID}`,
            },
          ],
          [
            `${ORG_ID}:${IMAGE_C_ID}`,
            {
              ...RECORD,
              byteSize: bodyC.byteLength,
              filename: "c.png",
              id: IMAGE_C_ID,
              organizationId: ORG_ID,
              storageKey: `organizations/${ORG_ID}/images/${IMAGE_C_ID}`,
            },
          ],
        ]);

        const bodies = new Map([
          [`organizations/${ORG_ID}/images/${IMAGE_ID}`, bodyA],
          [`organizations/${ORG_ID}/images/${IMAGE_B_ID}`, bodyB],
          [`organizations/${ORG_ID}/images/${IMAGE_C_ID}`, bodyC],
        ]);

        const ports = Layer.mergeAll(
          imageCacheLayer({ maxBytes: 16, maxItemBytes: 16 }),
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.mock(Images, {
            get: (id) =>
              Effect.gen(function* mockGet() {
                const org = yield* CurrentOrganization;

                dbGets += 1;
                const found = records.get(`${org.id}:${id}`);

                if (found === undefined) {
                  return yield* new ImageNotFound({ id });
                }

                return found;
              }),
            remove: (id) =>
              Effect.gen(function* mockRemove() {
                const org = yield* CurrentOrganization;
                const key = `${org.id}:${id}`;
                const found = records.get(key);

                if (found === undefined) {
                  return yield* new ImageNotFound({ id });
                }

                records.delete(key);

                return found;
              }),
          }),
          Layer.succeed(Storage, {
            configured: true,
            delete: (key) =>
              Effect.sync(() => {
                bodies.delete(key);
              }),
            get: (key) =>
              Effect.sync(() => {
                storageGets += 1;
                const found = bodies.get(key);

                return found === undefined
                  ? Option.none()
                  : Option.some({ body: found, contentType: "image/png" });
              }),
            put: () => Effect.void,
          })
        );

        yield* Effect.gen(function* runCacheChecks() {
          const first = yield* serveImageStream(ORG_ID, IMAGE_ID);

          assert.strictEqual(first.kind, "buffered");
          assert.strictEqual(dbGets, 1);
          assert.strictEqual(storageGets, 1);

          const cached = yield* getCachedPublicImage(ORG_ID, IMAGE_ID);

          assert.isTrue(Option.isSome(cached));

          const crossTenantCached = yield* getCachedPublicImage(
            ORG_B_ID,
            IMAGE_ID
          );

          assert.isTrue(Option.isNone(crossTenantCached));

          const repeat = yield* serveImageStream(ORG_ID, IMAGE_ID);

          assert.strictEqual(repeat.kind, "buffered");
          assert.strictEqual(dbGets, 1);
          assert.strictEqual(storageGets, 1);

          yield* serveImageStream(ORG_ID, IMAGE_B_ID);
          assert.strictEqual(dbGets, 2);
          assert.strictEqual(storageGets, 2);

          assert.isTrue(
            Option.isSome(yield* getCachedPublicImage(ORG_ID, IMAGE_ID))
          );

          yield* serveImageStream(ORG_ID, IMAGE_C_ID);
          assert.isTrue(
            Option.isSome(yield* getCachedPublicImage(ORG_ID, IMAGE_ID))
          );
          assert.isTrue(
            Option.isNone(yield* getCachedPublicImage(ORG_ID, IMAGE_B_ID))
          );
          assert.isTrue(
            Option.isSome(yield* getCachedPublicImage(ORG_ID, IMAGE_C_ID))
          );

          yield* deleteImage(IMAGE_ID);
          assert.isTrue(
            Option.isNone(yield* getCachedPublicImage(ORG_ID, IMAGE_ID))
          );

          const afterDelete = yield* Effect.flip(
            serveImageStream(ORG_ID, IMAGE_ID)
          );

          assert.strictEqual(afterDelete._tag, "ImageNotFound");
        }).pipe(Effect.provide(ports));
      })
  );

  it.effect(
    "coalesces concurrent misses into a single DB + S3 read and prevents deleted images from resurrecting in-flight",
    () =>
      Effect.gen(function* testSingleFlightAndDeleteRace() {
        let dbGets = 0;
        let storageGets = 0;

        const started = yield* Deferred.make<undefined>();
        const release = yield* Deferred.make<undefined>();

        const ports = Layer.mergeAll(
          imageCacheLayer({ maxBytes: 1024, maxItemBytes: 1024 }),
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.mock(Images, {
            get: () =>
              Effect.sync(() => {
                dbGets += 1;

                return RECORD;
              }),
            remove: () => Effect.succeed(RECORD),
          }),
          Layer.succeed(Storage, {
            configured: true,
            delete: () => Effect.void,
            get: () =>
              Effect.gen(function* gatedGet() {
                storageGets += 1;
                yield* Deferred.succeed(started, undefined);
                yield* Deferred.await(release);

                return Option.some({
                  body: PNG_BYTES,
                  contentType: "image/png",
                });
              }),
            put: () => Effect.void,
          })
        );

        yield* Effect.gen(function* runSingleFlight() {
          const fibers = yield* Effect.all(
            Array.from({ length: 16 }, () =>
              serveImageStream(ORG_ID, IMAGE_ID).pipe(Effect.forkChild)
            )
          );

          yield* Deferred.await(started);
          yield* Deferred.succeed(release, undefined);

          const results = yield* Effect.all(fibers.map(Fiber.join));

          assert.strictEqual(results.length, 16);
          assert.strictEqual(dbGets, 1);
          assert.strictEqual(storageGets, 1);

          for (const result of results) {
            assert.strictEqual(result.kind, "buffered");

            if (result.kind === "buffered") {
              assert.deepStrictEqual([...result.body], [...PNG_BYTES]);
            }
          }
        }).pipe(Effect.provide(ports));

        const raceStarted = yield* Deferred.make<undefined>();
        const raceRelease = yield* Deferred.make<undefined>();

        const racePorts = Layer.mergeAll(
          imageCacheLayer({ maxBytes: 1024, maxItemBytes: 1024 }),
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.mock(Images, {
            get: () => Effect.succeed(RECORD),
            remove: () => Effect.succeed(RECORD),
          }),
          Layer.succeed(Storage, {
            configured: true,
            delete: () => Effect.void,
            get: () =>
              Effect.gen(function* gatedRaceGet() {
                yield* Deferred.succeed(raceStarted, undefined);
                yield* Deferred.await(raceRelease);

                return Option.some({
                  body: PNG_BYTES,
                  contentType: "image/png",
                });
              }),
            put: () => Effect.void,
          })
        );

        yield* Effect.gen(function* runDeleteRace() {
          const reader = yield* serveImageStream(ORG_ID, IMAGE_ID).pipe(
            Effect.forkChild
          );

          yield* Deferred.await(raceStarted);
          yield* deleteImage(IMAGE_ID);
          yield* Deferred.succeed(raceRelease, undefined);
          yield* Fiber.join(reader);

          assert.isTrue(
            Option.isNone(yield* getCachedPublicImage(ORG_ID, IMAGE_ID))
          );
        }).pipe(Effect.provide(racePorts));
      })
  );

  it.effect(
    "streams images larger than maxItemBytes via Storage.getStream without buffering or caching them",
    () =>
      Effect.gen(function* testStreamingFallback() {
        let storageGets = 0;
        let storageStreams = 0;

        const chunk1 = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
        const chunk2 = new Uint8Array([5, 6, 7, 8, 9, 10, 11, 12]);
        const totalSize = chunk1.byteLength + chunk2.byteLength;

        const ports = Layer.mergeAll(
          imageCacheLayer({ maxBytes: 1024, maxItemBytes: 8 }),
          Layer.mock(Images, {
            get: () =>
              Effect.succeed({
                ...RECORD,
                byteSize: totalSize,
              }),
          }),
          Layer.succeed(Storage, {
            configured: true,
            delete: () => Effect.void,
            get: () =>
              Effect.sync(() => {
                storageGets += 1;

                return Option.none();
              }),
            getStream: () =>
              Effect.sync(() => {
                storageStreams += 1;

                return Option.some({
                  body: Stream.make(chunk1, chunk2),
                  contentLength: totalSize,
                  contentType: "image/png",
                });
              }),
            put: () => Effect.void,
          })
        );

        yield* Effect.gen(function* runStreamCheck() {
          const served = yield* serveImageStream(ORG_ID, IMAGE_ID);

          assert.strictEqual(served.kind, "stream");
          assert.strictEqual(storageGets, 0);
          assert.strictEqual(storageStreams, 1);

          if (served.kind === "stream") {
            const chunks = yield* Stream.runCollect(served.body);

            assert.strictEqual(chunks.length, 2);
            assert.deepStrictEqual([...(chunks[0] ?? [])], [...chunk1]);
            assert.deepStrictEqual([...(chunks[1] ?? [])], [...chunk2]);
          }

          assert.isTrue(
            Option.isNone(yield* getCachedPublicImage(ORG_ID, IMAGE_ID))
          );
        }).pipe(Effect.provide(ports));
      })
  );

  it.effect(
    "expires cached images after ttlMs using TestClock and reloads fresh bytes from origin",
    () =>
      Effect.gen(function* testImageTtlExpiry() {
        let dbGets = 0;
        let storageGets = 0;
        let currentBody = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

        const ports = Layer.mergeAll(
          imageCacheLayer({ maxBytes: 1024, maxItemBytes: 1024, ttlMs: 5000 }),
          Layer.mock(Images, {
            get: () =>
              Effect.sync(() => {
                dbGets += 1;

                return {
                  ...RECORD,
                  byteSize: currentBody.byteLength,
                };
              }),
          }),
          Layer.succeed(Storage, {
            configured: true,
            delete: () => Effect.void,
            get: () =>
              Effect.sync(() => {
                storageGets += 1;

                return Option.some({
                  body: currentBody,
                  contentType: "image/png",
                });
              }),
            put: () => Effect.void,
          })
        );

        yield* Effect.gen(function* runTtlChecks() {
          const first = yield* serveImageStream(ORG_ID, IMAGE_ID);

          assert.strictEqual(first.kind, "buffered");
          assert.strictEqual(dbGets, 1);
          assert.strictEqual(storageGets, 1);

          yield* TestClock.adjust(Duration.millis(4999));

          const beforeExpiry = yield* getCachedPublicImage(ORG_ID, IMAGE_ID);

          assert.isTrue(Option.isSome(beforeExpiry));

          const warmRepeat = yield* serveImageStream(ORG_ID, IMAGE_ID);

          assert.strictEqual(warmRepeat.kind, "buffered");
          assert.strictEqual(dbGets, 1);
          assert.strictEqual(storageGets, 1);

          currentBody = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9, 9, 9, 9]);
          yield* TestClock.adjust(Duration.millis(1));

          assert.isTrue(
            Option.isNone(yield* getCachedPublicImage(ORG_ID, IMAGE_ID))
          );

          const reloaded = yield* serveImageStream(ORG_ID, IMAGE_ID);

          assert.strictEqual(reloaded.kind, "buffered");
          assert.strictEqual(dbGets, 2);
          assert.strictEqual(storageGets, 2);

          if (reloaded.kind === "buffered") {
            assert.deepStrictEqual([...reloaded.body], [...currentBody]);
          }
        }).pipe(Effect.provide(ports));
      })
  );

  it.effect(
    "bypasses caching cleanly when maxBytes is 0 without storing entries while preserving single-flight coalescing",
    () =>
      Effect.gen(function* testMaxBytesZeroBypass() {
        let dbGets = 0;
        let storageGets = 0;
        const enteredStorage = yield* Deferred.make<undefined>();
        const releaseStorage = yield* Deferred.make<undefined>();

        const ports = Layer.mergeAll(
          imageCacheLayer({ maxBytes: 0, maxItemBytes: 1024, ttlMs: 300_000 }),
          Layer.mock(Images, {
            get: () =>
              Effect.sync(() => {
                dbGets += 1;

                return RECORD;
              }),
          }),
          Layer.succeed(Storage, {
            configured: true,
            delete: () => Effect.void,
            get: () =>
              Effect.gen(function* controlledGet() {
                storageGets += 1;

                if (storageGets === 1) {
                  yield* Deferred.succeed(enteredStorage, undefined);
                  yield* Deferred.await(releaseStorage);
                }

                return Option.some({
                  body: PNG_BYTES,
                  contentType: "image/png",
                });
              }),
            put: () => Effect.void,
          })
        );

        yield* Effect.gen(function* runBypassChecks() {
          const fibers = yield* Effect.all(
            Array.from({ length: 4 }, () =>
              serveImageStream(ORG_ID, IMAGE_ID).pipe(Effect.forkChild)
            )
          );

          yield* Deferred.await(enteredStorage);
          yield* Effect.yieldNow;
          yield* Deferred.succeed(releaseStorage, undefined);

          const results = yield* Effect.all(fibers.map(Fiber.join));

          assert.strictEqual(results.length, 4);

          for (const result of results) {
            assert.strictEqual(result.kind, "buffered");
          }

          assert.strictEqual(dbGets, 1);
          assert.strictEqual(storageGets, 1);
          assert.isTrue(
            Option.isNone(yield* getCachedPublicImage(ORG_ID, IMAGE_ID))
          );

          const second = yield* serveImageStream(ORG_ID, IMAGE_ID);

          assert.strictEqual(second.kind, "buffered");
          assert.strictEqual(dbGets, 2);
          assert.strictEqual(storageGets, 2);
        }).pipe(Effect.provide(ports));
      })
  );

  it.effect(
    "validates IMAGE_CACHE_MAX_BYTES and IMAGE_CACHE_TTL_MS with fail-fast errors and wires ImageCacheLive",
    () =>
      Effect.gen(function* testImageCacheEnvConfig() {
        assert.deepStrictEqual(yield* readImageCacheConfigWith({}), {
          maxBytes: DEFAULT_IMAGE_CACHE_MAX_BYTES,
          ttlMs: DEFAULT_IMAGE_CACHE_TTL_MS,
        });

        assert.deepStrictEqual(
          yield* readImageCacheConfigWith({
            IMAGE_CACHE_MAX_BYTES: "  ",
            IMAGE_CACHE_TTL_MS: "",
          }),
          {
            maxBytes: DEFAULT_IMAGE_CACHE_MAX_BYTES,
            ttlMs: DEFAULT_IMAGE_CACHE_TTL_MS,
          }
        );

        assert.deepStrictEqual(
          yield* readImageCacheConfigWith({
            IMAGE_CACHE_MAX_BYTES: String(MIN_IMAGE_CACHE_MAX_BYTES),
            IMAGE_CACHE_TTL_MS: String(MIN_IMAGE_CACHE_TTL_MS),
          }),
          {
            maxBytes: MIN_IMAGE_CACHE_MAX_BYTES,
            ttlMs: MIN_IMAGE_CACHE_TTL_MS,
          }
        );

        assert.deepStrictEqual(
          yield* readImageCacheConfigWith({
            IMAGE_CACHE_MAX_BYTES: String(MAX_IMAGE_CACHE_MAX_BYTES),
            IMAGE_CACHE_TTL_MS: String(MAX_IMAGE_CACHE_TTL_MS),
          }),
          {
            maxBytes: MAX_IMAGE_CACHE_MAX_BYTES,
            ttlMs: MAX_IMAGE_CACHE_TTL_MS,
          }
        );

        for (const badMaxBytes of ["-1", "536870913", "10.5", "05", "abc"]) {
          const exit = yield* readImageCacheConfigWith({
            IMAGE_CACHE_MAX_BYTES: badMaxBytes,
          }).pipe(Effect.exit);

          assert.isTrue(
            Exit.isFailure(exit),
            `Expected IMAGE_CACHE_MAX_BYTES=${badMaxBytes} to fail`
          );
        }

        for (const badTtlMs of [
          "0",
          "999",
          "86400001",
          "-100",
          "1000.5",
          "01000",
          "abc",
        ]) {
          const exit = yield* readImageCacheConfigWith({
            IMAGE_CACHE_TTL_MS: badTtlMs,
          }).pipe(Effect.exit);

          assert.isTrue(
            Exit.isFailure(exit),
            `Expected IMAGE_CACHE_TTL_MS=${badTtlMs} to fail`
          );
        }

        const layerFailExit = yield* Layer.build(
          ImageCacheLive.pipe(
            Layer.provide(ImageCacheConfigFromEnv),
            Layer.provide(
              ConfigProvider.layer(
                ConfigProvider.fromEnv({
                  env: { IMAGE_CACHE_TTL_MS: "500" },
                })
              )
            )
          )
        ).pipe(Effect.scoped, Effect.exit);

        assert.isTrue(Exit.isFailure(layerFailExit));

        let storageGets = 0;

        const disabledCachePorts = Layer.mergeAll(
          ImageCacheLive.pipe(
            Layer.provide(ImageCacheConfigFromEnv),
            Layer.provide(
              ConfigProvider.layer(
                ConfigProvider.fromEnv({
                  env: {
                    IMAGE_CACHE_MAX_BYTES: "0",
                    IMAGE_CACHE_TTL_MS: "1000",
                  },
                })
              )
            )
          ),
          Layer.mock(Images, {
            get: () => Effect.succeed(RECORD),
          }),
          Layer.succeed(Storage, {
            configured: true,
            delete: () => Effect.void,
            get: () =>
              Effect.sync(() => {
                storageGets += 1;

                return Option.some({
                  body: PNG_BYTES,
                  contentType: "image/png",
                });
              }),
            put: () => Effect.void,
          })
        );

        yield* Effect.gen(function* verifyConfiguredBypass() {
          yield* serveImageStream(ORG_ID, IMAGE_ID);
          yield* serveImageStream(ORG_ID, IMAGE_ID);
          assert.strictEqual(storageGets, 2);
        }).pipe(Effect.provide(disabledCachePorts));
      })
  );

  it.effect(
    "caches image metadata and negative 404s, isolates per-key invalidation for in-flight fills, and evicts by organization",
    () =>
      Effect.gen(function* testImageMetadataAndPerKey() {
        const OTHER_ORG = OrganizationIdSchema.make(
          "org_01h455vb4pex5vsknk084sn02r"
        );

        const OTHER_IMAGE = ImageIdSchema.make(
          "img_01h455vb4pex5vsknk084sn02r"
        );

        const MISSING_IMAGE = ImageIdSchema.make(
          "img_01h455vb4pex5vsknk084sn02s"
        );

        let dbGets = 0;
        let missingGets = 0;

        const ports = Layer.mergeAll(
          imageCacheLayer({
            maxBytes: 1024,
            maxItemBytes: 1024,
            ttlMs: 30_000,
          }),
          Layer.mock(Images, {
            get: (id) =>
              Effect.gen(function* mockGet() {
                if (id === MISSING_IMAGE) {
                  missingGets += 1;

                  return yield* new ImageNotFound({ id });
                }

                dbGets += 1;

                return {
                  ...RECORD,
                  id,
                };
              }),
          }),
          Layer.succeed(Storage, {
            configured: true,
            delete: () => Effect.void,
            get: () =>
              Effect.succeed(
                Option.some({ body: PNG_BYTES, contentType: "image/png" })
              ),
            put: () => Effect.void,
          })
        );

        yield* Effect.gen(function* runMetaChecks() {
          const cache = yield* ImageCache;

          const first = yield* getPublicImage(ORG_ID, IMAGE_ID);
          const second = yield* getPublicImage(ORG_ID, IMAGE_ID);

          assert.strictEqual(first.id, IMAGE_ID);
          assert.strictEqual(second.id, IMAGE_ID);
          assert.strictEqual(dbGets, 1);

          const missing1 = yield* getPublicImage(ORG_ID, MISSING_IMAGE).pipe(
            Effect.flip
          );

          const missing2 = yield* getPublicImage(ORG_ID, MISSING_IMAGE).pipe(
            Effect.flip
          );

          assert.strictEqual(missing1._tag, "ImageNotFound");
          assert.strictEqual(missing2._tag, "ImageNotFound");
          assert.strictEqual(missingGets, 1);

          yield* TestClock.adjust(Duration.seconds(16));

          const missing3 = yield* getPublicImage(ORG_ID, MISSING_IMAGE).pipe(
            Effect.flip
          );

          assert.strictEqual(missing3._tag, "ImageNotFound");
          assert.strictEqual(missingGets, 2);

          cache.evictOrganization(ORG_ID);

          yield* getPublicImage(ORG_ID, IMAGE_ID);
          assert.strictEqual(dbGets, 2);

          const enteredOther = yield* Deferred.make<undefined>();
          const releaseOther = yield* Deferred.make<undefined>();
          let otherLoads = 0;

          const otherFiber = yield* cache
            .getOrLoad(OTHER_ORG, OTHER_IMAGE, () =>
              Effect.gen(function* loadOther() {
                otherLoads += 1;
                yield* Deferred.succeed(enteredOther, undefined);
                yield* Deferred.await(releaseOther);

                return {
                  image: {
                    body: PNG_BYTES,
                    byteSize: PNG_BYTES.byteLength,
                    contentType: "image/png" as const,
                    filename: "other.png",
                  },
                  kind: "buffered" as const,
                };
              })
            )
            .pipe(Effect.forkChild);

          yield* Deferred.await(enteredOther);
          cache.evict(ORG_ID, IMAGE_ID);
          yield* Deferred.succeed(releaseOther, undefined);

          const otherResult = yield* Fiber.join(otherFiber);

          assert.strictEqual(otherResult.kind, "buffered");
          assert.strictEqual(otherLoads, 1);
          assert.isDefined(yield* cache.get(OTHER_ORG, OTHER_IMAGE));
        }).pipe(Effect.provide(ports));
      })
  );
});
