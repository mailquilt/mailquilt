import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { assert, describe, it } from "@effect/vitest";
import {
  deploymentModeLayer,
  Images,
  runtimeModeLayer,
  serveImage,
  Storage,
} from "@repo/core";
import { ImageIdSchema, OrganizationIdSchema } from "@repo/domain";
import {
  ConfigProvider,
  DateTime,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Redacted,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import {
  hasMountpointInMountinfo,
  localStorageLayer,
  makeStorageFromEnv,
  s3StorageLayer,
  StorageFromEnv,
  syncLocalToS3,
  syncLocalToS3FromEnv,
} from "../src/storage.ts";

interface RecordedRequest {
  readonly body: Uint8Array | null;
  readonly method: string;
  readonly pathname: string;
  readonly authorization: string | null;
  readonly amzDate: string | null;
  readonly contentType: string | null;
}

const configFor = (endpoint: string) => ({
  accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
  bucket: "mailquilt-media",
  endpoint,
  region: "us-east-1",
  secretAccessKey: Redacted.make("wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"),
});

const xmlError = (code: string, message: string, status: number) =>
  new Response(
    `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${message}</Message></Error>`,
    {
      headers: { "content-type": "application/xml" },
      status,
    }
  );

const withS3Server = <A, E, R>(
  respond: (request: Request) => Response | Promise<Response>,
  run: (
    endpoint: string,
    recorded: readonly RecordedRequest[]
  ) => Effect.Effect<A, E, R>
) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const recorded: RecordedRequest[] = [];

      const server = Bun.serve({
        async fetch(request) {
          const url = new URL(request.url);

          const body =
            request.method === "PUT"
              ? new Uint8Array(await request.arrayBuffer())
              : null;

          recorded.push({
            amzDate: request.headers.get("x-amz-date"),
            authorization: request.headers.get("authorization"),
            body,
            contentType: request.headers.get("content-type"),
            method: request.method,
            pathname: url.pathname,
          });

          return await respond(request);
        },
        hostname: "127.0.0.1",
        port: 0,
      });

      return { recorded, server };
    }),
    ({ recorded, server }) => run(`${server.url.origin}/`, recorded),
    ({ server }) =>
      Effect.sync(() => {
        server.stop(true);
      })
  );

const runPutWithEnv = (env: Record<string, string>) =>
  Effect.gen(function* runPut() {
    const storage = yield* Storage;

    return yield* storage.put("k", new Uint8Array([9]), "image/png");
  }).pipe(
    Effect.provide(
      StorageFromEnv.pipe(
        Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })))
      )
    )
  );

describe("S3 storage adapter", () => {
  it.effect("signs PUT, GET, and DELETE requests with AWS SigV4", () => {
    const body = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

    return withS3Server(
      (request) => {
        if (request.method === "PUT") {
          return new Response(null, { status: 200 });
        }

        if (request.method === "GET" || request.method === "HEAD") {
          return new Response(request.method === "HEAD" ? null : body, {
            headers: { "content-type": "image/png" },
            status: 200,
          });
        }

        return new Response(null, { status: 204 });
      },
      (endpoint, recorded) =>
        Effect.gen(function* testS3RoundTrip() {
          const storage = yield* Storage;
          const key = "organizations/org_123/images/img_456";

          assert.isTrue(storage.configured);
          yield* storage.put(key, body, "image/png");
          const got = yield* storage.get(key);
          yield* storage.delete(key);

          assert.isTrue(Option.isSome(got));

          if (Option.isSome(got)) {
            assert.deepStrictEqual([...got.value.body], [...body]);
            assert.strictEqual(
              got.value.contentType,
              "application/octet-stream"
            );
          }

          assert.strictEqual(recorded.length, 3);

          for (const req of recorded) {
            assert.strictEqual(
              req.pathname,
              "/mailquilt-media/organizations/org_123/images/img_456"
            );
            assert.isTrue(
              req.authorization?.startsWith("AWS4-HMAC-SHA256 ") ?? false
            );
            assert.isNotNull(req.amzDate);
          }

          assert.strictEqual(recorded[0]?.method, "PUT");
          assert.strictEqual(recorded[0]?.contentType, "image/png");
          assert.deepStrictEqual([...(recorded[0]?.body ?? [])], [...body]);
          assert.strictEqual(recorded[1]?.method, "GET");
          assert.strictEqual(recorded[2]?.method, "DELETE");
        }).pipe(Effect.provide(s3StorageLayer(configFor(endpoint))))
    );
  });

  it.effect("treats 404 as Option.none() on get and success on delete", () =>
    withS3Server(
      () => xmlError("NoSuchKey", "The specified key does not exist.", 404),
      (endpoint) =>
        Effect.gen(function* testS3Missing() {
          const storage = yield* Storage;

          const missing = yield* storage.get(
            "organizations/org_1/images/missing"
          );

          assert.isTrue(Option.isNone(missing));

          yield* storage.delete("organizations/org_1/images/missing");
        }).pipe(Effect.provide(s3StorageLayer(configFor(endpoint))))
    )
  );

  it.effect(
    "streams objects via getStream and maps 404 to Option.none() and 5xx to StorageError",
    () => {
      const partA = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
      const partB = new Uint8Array([0x0d, 0x0a, 0x1a, 0x0a]);

      return withS3Server(
        (request) => {
          const { pathname } = new URL(request.url);

          if (pathname.endsWith("/stream-ok")) {
            return new Response(
              new ReadableStream<Uint8Array>({
                start(controller) {
                  controller.enqueue(partA);
                  controller.enqueue(partB);
                  controller.close();
                },
              }),
              {
                headers: { "content-type": "image/png" },
                status: 200,
              }
            );
          }

          if (pathname.endsWith("/stream-missing")) {
            return xmlError("NoSuchKey", "Missing key", 404);
          }

          return xmlError("ServiceUnavailable", "Unavailable", 503);
        },
        (endpoint) =>
          Effect.gen(function* testS3Stream() {
            const storage = yield* Storage;

            assert.isDefined(storage.getStream);

            if (storage.getStream === undefined) {
              return;
            }

            const streamed = yield* storage.getStream("stream-ok");

            assert.isTrue(Option.isSome(streamed));

            if (Option.isSome(streamed)) {
              const collected = yield* Stream.runCollect(streamed.value.body);

              const combined = new Uint8Array(
                collected.reduce((sum, chunk) => sum + chunk.byteLength, 0)
              );

              let offset = 0;

              for (const chunk of collected) {
                combined.set(chunk, offset);
                offset += chunk.byteLength;
              }

              assert.deepStrictEqual([...combined], [...partA, ...partB]);
            }

            const missing = yield* storage.getStream("stream-missing");

            assert.isTrue(Option.isNone(missing));

            const failed = yield* Effect.flip(
              storage.getStream("stream-error")
            );

            assert.strictEqual(failed._tag, "StorageError");
            assert.strictEqual(failed.reason, "unavailable");
          }).pipe(Effect.provide(s3StorageLayer(configFor(endpoint))))
      );
    }
  );

  it.effect(
    "getStream avoids redundant HEAD requests and times out on stalled subsequent chunks",
    () =>
      Effect.gen(function* testStreamMimeAndChunkTimeout() {
        const partA = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

        yield* withS3Server(
          (request) =>
            new Response(request.method === "HEAD" ? null : partA, {
              headers: { "content-type": "image/webp" },
              status: 200,
            }),
          (endpoint, recorded) =>
            Effect.gen(function* checkStreamMime() {
              const storage = yield* Storage;

              if (storage.getStream === undefined) {
                return assert.fail("Expected getStream");
              }

              const result = yield* storage.getStream(
                "organizations/org_1/images/img_no_ext"
              );

              assert.isTrue(Option.isSome(result));

              if (Option.isSome(result)) {
                assert.strictEqual(
                  result.value.contentType,
                  "application/octet-stream"
                );
                yield* Stream.runDrain(result.value.body);
              }

              assert.deepStrictEqual(
                recorded.map((req) => req.method),
                ["GET"]
              );
            }).pipe(Effect.provide(s3StorageLayer(configFor(endpoint))))
        );

        const chunkTimeoutError = yield* withS3Server(
          (request) => {
            if (request.method === "HEAD") {
              return new Response(null, {
                headers: { "content-type": "image/png" },
                status: 200,
              });
            }

            return new Response(
              new ReadableStream<Uint8Array>({
                start(controller) {
                  controller.enqueue(partA);
                },
              }),
              {
                headers: { "content-type": "image/png" },
                status: 200,
              }
            );
          },
          (endpoint) =>
            Effect.gen(function* stallSecondChunk() {
              const storage = yield* Storage;

              if (storage.getStream === undefined) {
                return assert.fail("Expected getStream");
              }

              const result = yield* storage.getStream("stream-stall-chunk-2");

              assert.isTrue(Option.isSome(result));

              if (Option.isNone(result)) {
                return assert.fail("Expected Some stream");
              }

              const fiber = yield* Effect.flip(
                Stream.runDrain(result.value.body)
              ).pipe(Effect.forkChild);

              yield* TestClock.adjust("31 seconds");

              return yield* Fiber.join(fiber);
            }).pipe(Effect.provide(s3StorageLayer(configFor(endpoint))))
        );

        assert.strictEqual(chunkTimeoutError._tag, "StorageError");
        assert.strictEqual(chunkTimeoutError.reason, "unavailable");
        assert.include(chunkTimeoutError.detail, "timed out");
      })
  );

  it.effect("maps 5xx and 403 responses to StorageError", () =>
    withS3Server(
      (request) =>
        request.method === "PUT"
          ? xmlError("AccessDenied", "Access Denied", 403)
          : xmlError("ServiceUnavailable", "Unavailable", 503),
      (endpoint) =>
        Effect.gen(function* testS3Errors() {
          const storage = yield* Storage;

          const putError = yield* Effect.flip(
            storage.put("k", new Uint8Array([1]), "image/png")
          );

          assert.strictEqual(putError._tag, "StorageError");
          assert.strictEqual(putError.reason, "failed");

          const getError = yield* Effect.flip(storage.get("k"));
          assert.strictEqual(getError._tag, "StorageError");
          assert.strictEqual(getError.reason, "unavailable");

          const delete503 = yield* Effect.flip(storage.delete("k"));
          assert.strictEqual(delete503._tag, "StorageError");
          assert.strictEqual(delete503.reason, "unavailable");
        }).pipe(Effect.provide(s3StorageLayer(configFor(endpoint))))
    )
  );

  it.effect(
    "cancels the underlying S3 stream reader when consumption stops after the first chunk",
    () =>
      Effect.gen(function* setupEarlyStreamAbort() {
        const partA = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
        const cancelled = yield* Deferred.make<boolean>();

        yield* withS3Server(
          () =>
            new Response(
              new ReadableStream<Uint8Array>({
                cancel() {
                  Effect.runSync(Deferred.succeed(cancelled, true));
                },
                start(controller) {
                  controller.enqueue(partA);
                },
              }),
              {
                headers: { "content-type": "image/png" },
                status: 200,
              }
            ),
          (endpoint) =>
            Effect.gen(function* testEarlyStreamAbort() {
              const storage = yield* Storage;

              assert.isDefined(storage.getStream);

              if (storage.getStream === undefined) {
                return;
              }

              const streamed = yield* storage.getStream("stream-abort");

              assert.isTrue(Option.isSome(streamed));

              if (Option.isSome(streamed)) {
                const firstOnly = yield* Stream.runCollect(
                  Stream.take(streamed.value.body, 1)
                );

                assert.strictEqual(firstOnly.length, 1);
                assert.deepStrictEqual([...(firstOnly[0] ?? [])], [...partA]);
              }

              assert.isTrue(yield* Deferred.await(cancelled));
            }).pipe(Effect.provide(s3StorageLayer(configFor(endpoint))))
        );
      })
  );

  it.effect(
    "maps DELETE 403, failing GET body reads, and 30-second timeouts to StorageError",
    () =>
      Effect.gen(function* testDelete403BodyFailureAndTimeout() {
        const delete403 = yield* withS3Server(
          () => xmlError("AccessDenied", "Access Denied", 403),
          (endpoint) =>
            Effect.gen(function* runDelete403() {
              const storage = yield* Storage;

              return yield* Effect.flip(storage.delete("k"));
            }).pipe(Effect.provide(s3StorageLayer(configFor(endpoint))))
        );

        assert.strictEqual(delete403._tag, "StorageError");
        assert.strictEqual(delete403.reason, "failed");

        const getBodyError = yield* withS3Server(
          () =>
            new Response(
              new ReadableStream<Uint8Array>({
                start(controller) {
                  controller.error(new Error("stream reset by peer"));
                },
              }),
              {
                headers: { "content-type": "image/png" },
                status: 200,
              }
            ),
          (endpoint) =>
            Effect.gen(function* runBrokenGet() {
              const storage = yield* Storage;

              return yield* Effect.flip(storage.get("k"));
            }).pipe(Effect.provide(s3StorageLayer(configFor(endpoint))))
        );

        assert.strictEqual(getBodyError._tag, "StorageError");
        assert.strictEqual(getBodyError.reason, "unavailable");

        const timeoutError = yield* withS3Server(
          () =>
            // oxlint-disable-next-line promise/avoid-new -- keeps the local stub response open until Effect's 30s timeout interrupts the request.
            new Promise<Response>(() => {}),
          (endpoint) =>
            Effect.gen(function* runHangingPut() {
              const storage = yield* Storage;

              const putTimeoutFiber = yield* Effect.flip(
                storage.put("k", new Uint8Array([1, 2]), "image/png")
              ).pipe(Effect.forkChild);

              yield* TestClock.adjust("31 seconds");

              return yield* Fiber.join(putTimeoutFiber);
            }).pipe(Effect.provide(s3StorageLayer(configFor(endpoint))))
        );

        assert.strictEqual(timeoutError._tag, "StorageError");
        assert.strictEqual(timeoutError.reason, "unavailable");
        assert.include(timeoutError.detail, "timed out");
      })
  );

  it.effect(
    "StorageFromEnv defaults to StorageUnconfigured, rejects partial or invalid config, and wires s3StorageLayer when complete",
    () =>
      withS3Server(
        () => new Response(null, { status: 200 }),
        (endpoint, recorded) =>
          Effect.gen(function* testStorageFromEnv() {
            const unsetError = yield* Effect.flip(runPutWithEnv({}));
            assert.strictEqual(unsetError._tag, "StorageError");
            assert.strictEqual(unsetError.reason, "unconfigured");

            const blankError = yield* Effect.flip(
              runPutWithEnv({
                S3_ACCESS_KEY_ID: "",
                S3_BUCKET: "",
                S3_ENDPOINT: "",
                S3_REGION: "",
                S3_SECRET_ACCESS_KEY: "",
              })
            );

            assert.strictEqual(blankError._tag, "StorageError");
            assert.strictEqual(blankError.reason, "unconfigured");

            const partialExit = yield* Effect.exit(
              runPutWithEnv({
                S3_BUCKET: "media",
                S3_ENDPOINT: endpoint,
              })
            );

            assert.isTrue(Exit.isFailure(partialExit));

            const invalidEndpointExit = yield* Effect.exit(
              runPutWithEnv({
                S3_ACCESS_KEY_ID: "a".repeat(20),
                S3_BUCKET: "media",
                S3_ENDPOINT: "ftp://s3.example.test",
                S3_SECRET_ACCESS_KEY: "b".repeat(40),
              })
            );

            assert.isTrue(Exit.isFailure(invalidEndpointExit));

            yield* runPutWithEnv({
              S3_ACCESS_KEY_ID: "a".repeat(20),
              S3_BUCKET: "media",
              S3_ENDPOINT: endpoint,
              S3_SECRET_ACCESS_KEY: "b".repeat(40),
            });

            assert.strictEqual(recorded.length, 1);
            assert.strictEqual(recorded[0]?.pathname, "/media/k");
            assert.include(
              recorded[0]?.authorization ?? "",
              "/us-east-1/s3/aws4_request"
            );
            assert.deepStrictEqual([...(recorded[0]?.body ?? [])], [9]);
          })
      )
  );

  it.effect(
    "redacts S3 endpoint URLs, emails, API keys, and tokens from StorageError and returns a generic StorageUnavailable detail from serveImage",
    () =>
      withS3Server(
        () =>
          xmlError(
            "ServiceUnavailable",
            "upstream https://s3.example.test/mailquilt-media/organizations/org_1/images/img_1 rejected o'brien@example.com with mq_live_999 and ?token=1.abc.def",
            503
          ),
        (endpoint) => {
          const storageLayer = s3StorageLayer(configFor(endpoint));

          const organizationId = OrganizationIdSchema.make(
            "org_01h455vb4pex5vsknk084sn02q"
          );

          const imageId = ImageIdSchema.make("img_01h455vb4pex5vsknk084sn02q");

          const pngBytes = new Uint8Array([
            0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00,
            0x0d,
          ]);

          return Effect.gen(function* testRedactedStorageError() {
            const storage = yield* Storage;

            const storageError = yield* Effect.flip(
              storage.put(
                "organizations/org_1/images/img_1",
                pngBytes,
                "image/png"
              )
            );

            assert.strictEqual(storageError._tag, "StorageError");
            assert.notInclude(storageError.detail, "s3.example.test");
            assert.notInclude(storageError.detail, "mailquilt-media");
            assert.notInclude(storageError.detail, "o'brien@example.com");
            assert.notInclude(storageError.detail, "mq_live_999");
            assert.notInclude(storageError.detail, "1.abc.def");

            const apiError = yield* Effect.flip(
              serveImage(organizationId, imageId)
            );

            assert.strictEqual(apiError._tag, "StorageUnavailable");

            if (apiError._tag === "StorageUnavailable") {
              assert.strictEqual(
                apiError.detail,
                "Image storage is temporarily unavailable."
              );
              assert.notInclude(apiError.detail, "s3.example.test");
              assert.notInclude(apiError.detail, "mailquilt-media");
            }
          }).pipe(
            Effect.provide(
              Layer.mergeAll(
                storageLayer,
                Layer.mock(Images, {
                  get: (id) =>
                    Effect.succeed({
                      byteSize: pngBytes.byteLength,
                      contentType: "image/png",
                      createdAt: DateTime.makeUnsafe("2026-01-01T00:00:00Z"),
                      filename: "banner.png",
                      id,
                      organizationId,
                      storageKey: "organizations/org_1/images/img_1",
                      uploadedByUserId: null,
                    }),
                })
              )
            )
          );
        }
      )
  );
});

const withTempDir = <A, E, R>(run: (dir: string) => Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => mkdtempSync(path.join(tmpdir(), "mailquilt-storage-"))),
    run,
    (dir) =>
      Effect.sync(() => {
        chmodSync(dir, 0o700);
        rmSync(dir, { force: true, recursive: true });
      })
  );

describe("local disk storage adapter", () => {
  it.effect(
    "stores, reads, streams, deletes with empty-dir cleanup, and rejects traversal and symlinks",
    () =>
      withTempDir((rootDir) =>
        withTempDir((outsideDir) =>
          Effect.gen(function* testLocalStorage() {
            const storage = yield* Storage;

            assert.isTrue(storage.configured);
            assert.strictEqual(storage.backend, "local");

            const key = "organizations/org_1/images/img_1";
            const payload = new Uint8Array(96 * 1024);

            for (let i = 0; i < payload.length; i += 1) {
              payload[i] = i % 251;
            }

            yield* storage.put(key, payload, "image/png");

            const storedDir = path.join(
              rootDir,
              "organizations",
              "org_1",
              "images"
            );

            assert.deepStrictEqual(readdirSync(storedDir), ["img_1"]);

            const readBack = yield* storage.get(key);

            assert.isTrue(Option.isSome(readBack));

            if (Option.isSome(readBack)) {
              assert.deepStrictEqual(readBack.value.body, payload);
              assert.strictEqual(
                readBack.value.contentType,
                "application/octet-stream"
              );
            }

            const streamed = yield* (
              storage.getStream?.(key) ?? Effect.succeed(Option.none())
            );

            assert.isTrue(Option.isSome(streamed));

            if (Option.isSome(streamed)) {
              assert.strictEqual(streamed.value.contentLength, payload.length);
              const chunks = yield* Stream.runCollect(streamed.value.body);
              const merged = new Uint8Array(payload.length);
              let offset = 0;

              for (const chunk of chunks) {
                merged.set(chunk, offset);
                offset += chunk.byteLength;
              }

              assert.deepStrictEqual(merged, payload);
            }

            const missing = yield* storage.get(
              "organizations/org_1/images/missing"
            );

            assert.isTrue(Option.isNone(missing));

            yield* storage.delete(key);
            yield* storage.delete(key);
            assert.isFalse(existsSync(path.join(rootDir, "organizations")));

            for (const badKey of [
              "",
              "/etc/passwd",
              "../escape",
              "organizations/org_1/../../escape",
              "organizations\\org_1\\img",
              "organizations/org_1/img\0",
              ".hidden",
              "organizations/org_1/.tmp-1",
            ]) {
              const err = yield* Effect.flip(
                storage.put(badKey, new Uint8Array([1]), "image/png")
              );

              assert.strictEqual(err._tag, "StorageError");
              assert.strictEqual(err.reason, "failed");
            }

            const outsideFile = path.join(outsideDir, "secret.txt");

            writeFileSync(outsideFile, "secret");
            mkdirSync(path.join(rootDir, "organizations", "org_2", "images"), {
              recursive: true,
            });
            symlinkSync(
              outsideFile,
              path.join(rootDir, "organizations", "org_2", "images", "leaf")
            );
            symlinkSync(
              outsideDir,
              path.join(rootDir, "organizations", "org_sym")
            );

            for (const symKey of [
              "organizations/org_2/images/leaf",
              "organizations/org_sym/secret.txt",
              "organizations/org_sym/nested/escaped.png",
            ]) {
              const getErr = yield* Effect.flip(storage.get(symKey));

              const putErr = yield* Effect.flip(
                storage.put(symKey, new Uint8Array([1]), "image/png")
              );

              assert.strictEqual(getErr.reason, "failed");
              assert.strictEqual(putErr.reason, "failed");
              assert.notInclude(getErr.detail, rootDir);
            }

            assert.isFalse(existsSync(path.join(outsideDir, "nested")));
          }).pipe(Effect.provide(localStorageLayer(rootDir)))
        )
      )
  );

  it.effect(
    "resolves S3 precedence, STORAGE_LOCAL_DIR, mountpoint auto-detection, and hosted/split-role guards",
    () =>
      withTempDir((tempBase) =>
        withS3Server(
          () => new Response(null, { status: 200 }),
          (endpoint) =>
            Effect.gen(function* testLocalEnvMatrix() {
              const mountinfo = [
                "22 1 0:21 / / rw,relatime - overlay overlay rw",
                "45 22 259:2 /volumes/storage /var/lib/mailquilt/storage rw,relatime - ext4 /dev/nvme0n1p2 rw",
                "46 22 259:2 /with\\040space /mnt/my\\040images rw - ext4 /dev/nvme0n1p2 rw",
              ].join("\n");

              assert.isTrue(
                hasMountpointInMountinfo(
                  mountinfo,
                  "/var/lib/mailquilt/storage"
                )
              );
              assert.isTrue(
                hasMountpointInMountinfo(mountinfo, "/mnt/my images/")
              );
              assert.isFalse(
                hasMountpointInMountinfo(mountinfo, "/var/lib/mailquilt")
              );

              const mountedDir = path.join(tempBase, "mounted");
              const explicitDir = path.join(tempBase, "explicit");
              const notADir = path.join(tempBase, "file-not-dir");

              mkdirSync(mountedDir, { recursive: true });
              writeFileSync(notADir, "not a directory");

              const s3Env = {
                S3_ACCESS_KEY_ID: "a".repeat(20),
                S3_BUCKET: "media",
                S3_ENDPOINT: endpoint,
                S3_SECRET_ACCESS_KEY: "b".repeat(40),
              };

              const inspectStorage = (
                env: Record<string, string>,
                opts: {
                  readonly defaultLocalDir?: string;
                  readonly hosted?: boolean;
                  readonly mounted?: boolean;
                  readonly pathExists?: boolean;
                  readonly runtimeMode?: "all" | "api" | "worker";
                } = {}
              ) =>
                Effect.gen(function* readStorage() {
                  const storage = yield* Storage;

                  return {
                    backend: storage.backend,
                    configured: storage.configured,
                  };
                }).pipe(
                  Effect.provide(
                    makeStorageFromEnv({
                      defaultLocalDir: opts.defaultLocalDir ?? mountedDir,
                      detectMountpoint: () =>
                        Promise.resolve(opts.mounted ?? false),
                      pathExists: () =>
                        Promise.resolve(opts.pathExists ?? false),
                    }).pipe(
                      Layer.provide(
                        ConfigProvider.layer(ConfigProvider.fromEnv({ env }))
                      ),
                      Layer.provide(deploymentModeLayer(opts.hosted ?? false)),
                      Layer.provide(runtimeModeLayer(opts.runtimeMode ?? "all"))
                    )
                  )
                );

              assert.deepStrictEqual(
                yield* inspectStorage(s3Env, { mounted: true }),
                { backend: "s3", configured: true }
              );

              assert.isTrue(
                Exit.isFailure(
                  yield* Effect.exit(
                    inspectStorage({
                      ...s3Env,
                      STORAGE_LOCAL_DIR: explicitDir,
                    })
                  )
                )
              );

              assert.deepStrictEqual(
                yield* inspectStorage({ STORAGE_LOCAL_DIR: explicitDir }),
                { backend: "local", configured: true }
              );

              for (const invalidCase of [
                { env: { STORAGE_LOCAL_DIR: "relative/path" } },
                {
                  env: { STORAGE_LOCAL_DIR: explicitDir },
                  hosted: true,
                },
                {
                  env: { STORAGE_LOCAL_DIR: explicitDir },
                  runtimeMode: "api" as const,
                },
                {
                  env: { STORAGE_LOCAL_DIR: explicitDir },
                  runtimeMode: "worker" as const,
                },
                {
                  defaultLocalDir: notADir,
                  env: {},
                  mounted: true,
                },
              ]) {
                assert.isTrue(
                  Exit.isFailure(
                    yield* Effect.exit(
                      inspectStorage(invalidCase.env, invalidCase)
                    )
                  )
                );
              }

              assert.deepStrictEqual(
                yield* inspectStorage({}, { mounted: true }),
                { backend: "local", configured: true }
              );

              for (const disabledCase of [
                { mounted: false, pathExists: true },
                { hosted: true, mounted: true },
                { mounted: true, runtimeMode: "api" as const },
                { mounted: true, runtimeMode: "worker" as const },
              ]) {
                assert.deepStrictEqual(
                  yield* inspectStorage({}, disabledCase),
                  { backend: "none", configured: false }
                );
              }
            })
        )
      )
  );

  it.effect(
    "syncLocalToS3 idempotently uploads missing objects, skips existing/dotfiles/symlinks, and reports failures",
    () =>
      withTempDir((sourceDir) =>
        withTempDir((outsideDir) => {
          const png = new Uint8Array([
            0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00,
            0x0d,
          ]);

          const orgImages = path.join(
            sourceDir,
            "organizations",
            "org_1",
            "images"
          );

          mkdirSync(orgImages, { recursive: true });
          writeFileSync(path.join(orgImages, "img_new"), png);
          writeFileSync(path.join(orgImages, "img_existing"), png);
          writeFileSync(path.join(orgImages, "img_fail"), png);
          writeFileSync(path.join(orgImages, ".tmp-ignore"), png);
          writeFileSync(path.join(outsideDir, "secret"), png);
          symlinkSync(
            outsideDir,
            path.join(sourceDir, "organizations", "org_sym")
          );

          const uploadedKeys = new Map<string, string | null>();

          return withS3Server(
            (request) => {
              const { pathname } = new URL(request.url);

              if (request.method === "HEAD") {
                return new Response(null, {
                  status: pathname.endsWith("/img_existing") ? 200 : 404,
                });
              }

              if (request.method === "PUT") {
                if (pathname.endsWith("/img_fail")) {
                  return xmlError("ServiceUnavailable", "retry later", 503);
                }

                uploadedKeys.set(pathname, request.headers.get("content-type"));

                return new Response(null, { status: 200 });
              }

              return new Response(null, { status: 404 });
            },
            (endpoint) =>
              Effect.gen(function* testSync() {
                const result = yield* syncLocalToS3({
                  s3: configFor(endpoint),
                  sourceDir,
                });

                assert.deepStrictEqual(result, {
                  failed: 1,
                  skipped: 1,
                  total: 3,
                  uploaded: 1,
                });
                assert.deepStrictEqual(
                  [...uploadedKeys.entries()],
                  [
                    [
                      "/mailquilt-media/organizations/org_1/images/img_new",
                      "image/png",
                    ],
                  ]
                );

                const missingS3Exit = yield* Effect.exit(
                  syncLocalToS3FromEnv(["--source", sourceDir]).pipe(
                    Effect.provide(
                      ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))
                    )
                  )
                );

                assert.isTrue(Exit.isFailure(missingS3Exit));

                const badArgExit = yield* Effect.exit(
                  syncLocalToS3FromEnv(["--source", "relative/dir"])
                );

                assert.isTrue(Exit.isFailure(badArgExit));

                const missingSourceExit = yield* Effect.exit(
                  syncLocalToS3({
                    s3: configFor(endpoint),
                    sourceDir: path.join(sourceDir, "does-not-exist"),
                  })
                );

                assert.isTrue(Exit.isFailure(missingSourceExit));

                rmSync(path.join(orgImages, "img_fail"));

                const checkPending = () =>
                  Effect.gen(function* readPending() {
                    const storage = yield* Storage;

                    return yield* (
                      storage.hasPendingLocalSync ?? Effect.succeed(false)
                    );
                  }).pipe(
                    Effect.provide(
                      makeStorageFromEnv({ defaultLocalDir: sourceDir }).pipe(
                        Layer.provide(
                          ConfigProvider.layer(
                            ConfigProvider.fromEnv({
                              env: {
                                S3_ACCESS_KEY_ID: "AKIAIOSFODNN7EXAMPLE",
                                S3_BUCKET: "mailquilt-media",
                                S3_ENDPOINT: endpoint,
                                S3_SECRET_ACCESS_KEY:
                                  "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
                              },
                            })
                          )
                        )
                      )
                    )
                  );

                assert.isTrue(yield* checkPending());

                const cleanSync = yield* syncLocalToS3({
                  s3: configFor(endpoint),
                  sourceDir,
                });

                assert.strictEqual(cleanSync.failed, 0);
                assert.isFalse(yield* checkPending());

                yield* Effect.gen(function* writeNewLocal() {
                  const local = yield* Storage;

                  yield* local.put(
                    "organizations/org_1/images/img_after",
                    png,
                    "image/png"
                  );
                }).pipe(Effect.provide(localStorageLayer(sourceDir)));

                assert.isTrue(yield* checkPending());
              })
          );
        })
      )
  );
});
