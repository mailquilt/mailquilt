import { assert, describe, it } from "@effect/vitest";
import { Images, serveImage, Storage } from "@repo/core";
import { ImageIdSchema, OrganizationIdSchema } from "@repo/domain";
import { DateTime, Effect, Exit, Layer, Option, Redacted } from "effect";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import type { HttpClientRequest } from "effect/http";

import { parseOptionalS3Storage, s3StorageLayer } from "../src/storage.ts";

interface RecordedRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
}

const config = {
  accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
  bucket: "mailquilt-media",
  endpoint: "https://s3.example.test/",
  region: "us-east-1",
  secretAccessKey: Redacted.make("wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"),
};

const fakeHttpClient = (
  respond: (request: HttpClientRequest.HttpClientRequest) => Response
) => {
  const recorded: RecordedRequest[] = [];

  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      recorded.push({
        headers: { ...request.headers },
        method: request.method,
        url: request.url,
      });

      return HttpClientResponse.fromWeb(request, respond(request));
    })
  );

  return { layer: Layer.succeed(HttpClient.HttpClient, client), recorded };
};

describe("S3 storage adapter", () => {
  it.effect("signs PUT, GET, and DELETE requests with AWS SigV4", () => {
    const body = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

    const fake = fakeHttpClient((request) => {
      if (request.method === "PUT") {
        return new Response(null, { status: 200 });
      }

      if (request.method === "GET") {
        return new Response(body, {
          headers: { "content-type": "image/png" },
          status: 200,
        });
      }

      return new Response(null, { status: 204 });
    });

    return Effect.gen(function* testS3RoundTrip() {
      const storage = yield* Storage;
      const key = "organizations/org_123/images/img_456";

      yield* storage.put(key, body, "image/png");
      const got = yield* storage.get(key);
      yield* storage.delete(key);

      assert.isTrue(Option.isSome(got));

      if (Option.isSome(got)) {
        assert.strictEqual(got.value.contentType, "image/png");
        assert.deepStrictEqual([...got.value.body], [...body]);
      }

      assert.strictEqual(fake.recorded.length, 3);

      for (const req of fake.recorded) {
        assert.strictEqual(
          req.url,
          "https://s3.example.test/mailquilt-media/organizations/org_123/images/img_456"
        );
        assert.isTrue(
          req.headers.authorization?.startsWith("AWS4-HMAC-SHA256 ") ?? false
        );
        assert.isDefined(req.headers["x-amz-date"]);
      }

      assert.strictEqual(fake.recorded[0]?.method, "PUT");
      assert.strictEqual(
        fake.recorded[0]?.headers["content-type"],
        "image/png"
      );
      assert.strictEqual(fake.recorded[1]?.method, "GET");
      assert.strictEqual(fake.recorded[2]?.method, "DELETE");
    }).pipe(
      Effect.provide(s3StorageLayer(config).pipe(Layer.provide(fake.layer)))
    );
  });

  it.effect("treats 404 as Option.none() on get and success on delete", () => {
    const fake = fakeHttpClient(() => new Response(null, { status: 404 }));

    return Effect.gen(function* testS3Missing() {
      const storage = yield* Storage;

      const missing = yield* storage.get("organizations/org_1/images/missing");
      assert.isTrue(Option.isNone(missing));

      yield* storage.delete("organizations/org_1/images/missing");
    }).pipe(
      Effect.provide(s3StorageLayer(config).pipe(Layer.provide(fake.layer)))
    );
  });

  it.effect("maps 5xx and 403 responses to StorageError", () => {
    const fake = fakeHttpClient((request) =>
      request.method === "PUT"
        ? new Response("AccessDenied", { status: 403 })
        : new Response("Unavailable", { status: 503 })
    );

    return Effect.gen(function* testS3Errors() {
      const storage = yield* Storage;

      const putError = yield* Effect.flip(
        storage.put("k", new Uint8Array([1]), "image/png")
      );

      assert.strictEqual(putError._tag, "StorageError");
      assert.strictEqual(putError.reason, "failed");

      const getError = yield* Effect.flip(storage.get("k"));
      assert.strictEqual(getError._tag, "StorageError");
      assert.strictEqual(getError.reason, "unavailable");
    }).pipe(
      Effect.provide(s3StorageLayer(config).pipe(Layer.provide(fake.layer)))
    );
  });

  it.effect(
    "parses optional S3 environment variables and rejects partial config",
    () =>
      Effect.gen(function* testEnvParsing() {
        const empty = yield* parseOptionalS3Storage({
          accessKeyId: undefined,
          bucket: undefined,
          endpoint: undefined,
          region: undefined,
          secretAccessKey: undefined,
        });

        assert.isTrue(Option.isNone(empty));

        const full = yield* parseOptionalS3Storage({
          accessKeyId: "ak",
          bucket: "bkt",
          endpoint: "https://s3.example.test",
          region: undefined,
          secretAccessKey: "sk",
        });

        assert.isTrue(Option.isSome(full));

        if (Option.isSome(full)) {
          assert.strictEqual(full.value.region, "us-east-1");
          assert.strictEqual(full.value.bucket, "bkt");
        }

        const partialExit = yield* Effect.exit(
          parseOptionalS3Storage({
            accessKeyId: undefined,
            bucket: "bkt",
            endpoint: "https://s3.example.test",
            region: undefined,
            secretAccessKey: undefined,
          })
        );

        assert.isTrue(Exit.isFailure(partialExit));

        const invalidEndpointExit = yield* Effect.exit(
          parseOptionalS3Storage({
            accessKeyId: "ak",
            bucket: "bkt",
            endpoint: "ftp://s3.example.test",
            region: undefined,
            secretAccessKey: "sk",
          })
        );

        assert.isTrue(Exit.isFailure(invalidEndpointExit));
      })
  );

  it.effect(
    "redacts S3 endpoint URLs from StorageError and returns a generic StorageUnavailable detail from serveImage",
    () => {
      const transportFailure = Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.fail(
            new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({
                cause: new Error(
                  "fetch failed (PUT https://s3.example.test/mailquilt-media/organizations/org_1/images/img_1)"
                ),
                request,
              }),
            })
          )
        )
      );

      const storageLayer = s3StorageLayer(config).pipe(
        Layer.provide(transportFailure)
      );

      const organizationId = OrganizationIdSchema.make(
        "org_01h455vb4pex5vsknk084sn02q"
      );

      const imageId = ImageIdSchema.make("img_01h455vb4pex5vsknk084sn02q");

      const pngBytes = new Uint8Array([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
      ]);

      return Effect.gen(function* testRedactedStorageError() {
        const storage = yield* Storage;

        const storageError = yield* Effect.flip(
          storage.put("organizations/org_1/images/img_1", pngBytes, "image/png")
        );

        assert.strictEqual(storageError._tag, "StorageError");
        assert.notInclude(storageError.detail, "s3.example.test");
        assert.notInclude(storageError.detail, "mailquilt-media");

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
  );

  it.effect(
    "cancels unconsumed response bodies on DELETE, PUT, and non-2xx/404 GET responses and scrubs emails and API keys from transport errors",
    () => {
      const cancelled: string[] = [];

      const trackedResponse = (label: string, status: number) => {
        const body = new ReadableStream<Uint8Array>({
          cancel() {
            cancelled.push(label);
          },
          start(controller) {
            controller.enqueue(new TextEncoder().encode("response-body"));
            controller.close();
          },
        });

        return new Response(body, { status });
      };

      const statuses = [
        { label: "put-200", status: 200 },
        { label: "put-503", status: 503 },
        { label: "delete-200", status: 200 },
        { label: "delete-500", status: 500 },
        { label: "get-404", status: 404 },
        { label: "get-503", status: 503 },
      ];

      let index = 0;

      const fake = fakeHttpClient(() => {
        const current = statuses[index];
        index += 1;

        return trackedResponse(
          current?.label ?? "extra",
          current?.status ?? 200
        );
      });

      const leakyTransport = Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.fail(
            new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({
                cause: new Error(
                  "proxy rejected o'brien@example.com with mq_live_999 and ?token=1.abc.def"
                ),
                request,
              }),
            })
          )
        )
      );

      return Effect.gen(function* verifyBodyReleaseAndScrubbing() {
        const storage = yield* Storage;

        yield* storage.put("k", new Uint8Array([1]), "image/png");
        yield* Effect.flip(storage.put("k", new Uint8Array([1]), "image/png"));
        yield* storage.delete("k");
        yield* Effect.flip(storage.delete("k"));
        assert.isTrue(Option.isNone(yield* storage.get("k")));
        yield* Effect.flip(storage.get("k"));

        assert.deepStrictEqual(cancelled, [
          "put-200",
          "put-503",
          "delete-200",
          "delete-500",
          "get-404",
          "get-503",
        ]);

        const scrubbedError = yield* Effect.gen(function* runLeaky() {
          const leaky = yield* Storage;

          return yield* Effect.flip(leaky.get("k"));
        }).pipe(
          Effect.provide(
            s3StorageLayer(config).pipe(Layer.provide(leakyTransport))
          )
        );

        assert.notInclude(scrubbedError.detail, "o'brien@example.com");
        assert.notInclude(scrubbedError.detail, "mq_live_999");
        assert.notInclude(scrubbedError.detail, "1.abc.def");
      }).pipe(
        Effect.provide(s3StorageLayer(config).pipe(Layer.provide(fake.layer)))
      );
    }
  );
});
