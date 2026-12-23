import { assert, describe, it } from "@effect/vitest";
import { OutboundBlocked, OutboundGuard } from "@repo/core";
import { Deferred, Effect, Fiber, Layer, Ref } from "effect";
import { HttpClientRequest, HttpClientResponse } from "effect/http";
import { NetAddress } from "effect/net";
import { TestClock } from "effect/testing";

import { boundedBodyText, makeCachedHostCheck } from "../src/provider-http.ts";

const EXACT_BODY_LIMIT_BYTES = 64 * 1024;

const makeChunkedResponse = (chunks: readonly Uint8Array[]) => {
  const stream = new ReadableStream<Uint8Array>({
    start: (controller) => {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }

      controller.close();
    },
  });

  return HttpClientResponse.fromWeb(
    HttpClientRequest.get("https://api.mailgun.net/v3/test"),
    new Response(stream, { status: 200 })
  );
};

describe("provider-http helpers", () => {
  it.effect(
    "boundedBodyText concatenates multi-chunk responses up to exact 64 KiB and rejects 64 KiB + 1 byte",
    () =>
      Effect.gen(function* enforcesExactCap() {
        const chunk = new TextEncoder().encode("a".repeat(64));

        const exactChunks = Array.from(
          { length: EXACT_BODY_LIMIT_BYTES / 64 },
          () => chunk
        );

        const exactText = yield* boundedBodyText(
          makeChunkedResponse(exactChunks),
          "Mailgun"
        );

        assert.strictEqual(exactText.length, EXACT_BODY_LIMIT_BYTES);
        assert.strictEqual(exactText, "a".repeat(EXACT_BODY_LIMIT_BYTES));

        const overflowChunks = [...exactChunks, new TextEncoder().encode("b")];

        const overflowError = yield* boundedBodyText(
          makeChunkedResponse(overflowChunks),
          "Mailgun"
        ).pipe(Effect.flip);

        assert.strictEqual(overflowError._tag, "SendFailed");
        assert.strictEqual(overflowError.reason, "failed");
        assert.strictEqual(
          overflowError.detail,
          "Mailgun response exceeded maximum allowed size."
        );
      })
  );

  it.effect(
    "makeCachedHostCheck deduplicates concurrent OutboundGuard checks, caches positive results for 60s, and never caches refusals",
    () =>
      Effect.gen(function* cachesHostChecks() {
        const calls = yield* Ref.make(0);
        const blocked = yield* Ref.make(false);
        const firstCheckStarted = yield* Deferred.make<undefined>();
        const releaseFirstCheck = yield* Deferred.make<undefined>();

        const guardLayer = Layer.succeed(OutboundGuard, {
          check: (host, port) =>
            Effect.gen(function* fakeCheck() {
              const callNumber = yield* Ref.updateAndGet(
                calls,
                (count) => count + 1
              );

              if (callNumber === 1) {
                yield* Deferred.succeed(firstCheckStarted, undefined);
                yield* Deferred.await(releaseFirstCheck);
              }

              if (yield* Ref.get(blocked)) {
                return yield* new OutboundBlocked({ host });
              }

              return NetAddress.inetAddressFromIpStringUnsafe(
                "34.160.63.108",
                port
              );
            }),
        });

        yield* Effect.gen(function* exerciseHostCache() {
          const checkHost = yield* makeCachedHostCheck("Mailgun");

          const fibers = yield* Effect.forEach([1, 2, 3, 4, 5], () =>
            Effect.forkChild(checkHost("api.mailgun.net", 443))
          );

          yield* Deferred.await(firstCheckStarted);
          yield* Deferred.succeed(releaseFirstCheck, undefined);

          for (const fiber of fibers) {
            yield* Fiber.join(fiber);
          }

          assert.strictEqual(yield* Ref.get(calls), 1);

          yield* TestClock.adjust("59 seconds");
          yield* checkHost("api.mailgun.net", 443);
          assert.strictEqual(yield* Ref.get(calls), 1);

          yield* Ref.set(blocked, true);
          yield* TestClock.adjust("1 second");

          const firstBlocked = yield* checkHost("api.mailgun.net", 443).pipe(
            Effect.flip
          );

          assert.strictEqual(firstBlocked._tag, "SendFailed");
          assert.strictEqual(firstBlocked.reason, "blocked");
          assert.strictEqual(yield* Ref.get(calls), 2);

          yield* Ref.set(blocked, false);
          yield* checkHost("api.mailgun.net", 443);
          assert.strictEqual(yield* Ref.get(calls), 3);
        }).pipe(Effect.provide(guardLayer));
      })
  );
});
