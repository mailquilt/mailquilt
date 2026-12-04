import { assert, describe, it } from "@effect/vitest";
import { Storage } from "@repo/core";
import { Effect, Exit, Layer, Option, Redacted } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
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
      })
  );
});
