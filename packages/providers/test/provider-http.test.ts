import { assert, describe, it } from "@effect/vitest";
import {
  HostLookupFailed,
  HostNotFound,
  OutboundBlocked,
  OutboundGuard,
} from "@repo/core";
import { Deferred, Effect, Fiber, Layer, Ref } from "effect";
import { HttpClientRequest, HttpClientResponse } from "effect/http";
import { NetAddress } from "effect/net";
import { TestClock } from "effect/testing";

import {
  boundedBodyText,
  classifyProviderInspectStatus,
  classifyProviderSendStatus,
  drainResponse,
  makeCachedHostCheck,
} from "../src/provider-http.ts";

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

const makeTrackedDrainResponse = (
  chunks: readonly Uint8Array[],
  init: ResponseInit
) => {
  let chunksPulled = 0;
  let streamStarted = false;

  const stream = new ReadableStream<Uint8Array>({
    pull: (controller) => {
      streamStarted = true;
      const next = chunks[chunksPulled];

      if (next === undefined) {
        controller.close();

        return;
      }

      chunksPulled += 1;
      controller.enqueue(next);
    },
  });

  const response = HttpClientResponse.fromWeb(
    HttpClientRequest.get("https://api.sendgrid.com/v3/mail/send"),
    new Response(init.status === 204 ? null : stream, init)
  );

  return {
    getChunksPulled: () => chunksPulled,
    getStreamStarted: () => streamStarted,
    response,
  };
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
    "boundedBodyText decodes multi-byte UTF-8 sequences split across chunks and enforces a custom maxBytes limit",
    () =>
      Effect.gen(function* decodesUtf8AndCustomCap() {
        const expectedText = "héllo € 📬";
        const encoded = new TextEncoder().encode(expectedText);

        const splitChunks = [
          encoded.slice(0, 2),
          encoded.slice(2, 9),
          encoded.slice(9, 13),
          encoded.slice(13),
        ];

        const decoded = yield* boundedBodyText(
          makeChunkedResponse(splitChunks),
          "Creem"
        );

        assert.strictEqual(decoded, expectedText);

        const customLimit = 128 * 1024;
        const customChunk = new TextEncoder().encode("c".repeat(1024));

        const exactCustomChunks = Array.from(
          { length: customLimit / 1024 },
          () => customChunk
        );

        const exactCustomText = yield* boundedBodyText(
          makeChunkedResponse(exactCustomChunks),
          "Creem",
          customLimit
        );

        assert.strictEqual(exactCustomText.length, customLimit);

        const customOverflowError = yield* boundedBodyText(
          makeChunkedResponse([
            ...exactCustomChunks,
            new TextEncoder().encode("d"),
          ]),
          "Creem",
          customLimit
        ).pipe(Effect.flip);

        assert.strictEqual(customOverflowError._tag, "SendFailed");
        assert.strictEqual(customOverflowError.reason, "failed");
        assert.strictEqual(
          customOverflowError.detail,
          "Creem response exceeded maximum allowed size."
        );
      })
  );

  it.effect(
    "boundedBodyText maps underlying stream failures to SendFailed",
    () =>
      Effect.gen(function* mapsStreamFailure() {
        const failingStream = new ReadableStream<Uint8Array>({
          start: (controller) => {
            controller.error(new Error("socket reset"));
          },
        });

        const failingResponse = HttpClientResponse.fromWeb(
          HttpClientRequest.get("https://api.creem.io/v1/checkouts"),
          new Response(failingStream, { status: 200 })
        );

        const failure = yield* boundedBodyText(failingResponse, "Creem").pipe(
          Effect.flip
        );

        assert.strictEqual(failure._tag, "SendFailed");
        assert.strictEqual(failure.reason, "failed");
        assert.strictEqual(
          failure.detail,
          "Creem response stream ended unexpectedly."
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

          if (firstBlocked._tag === "SendFailed") {
            assert.strictEqual(firstBlocked.reason, "blocked");
          }

          assert.strictEqual(yield* Ref.get(calls), 2);

          yield* Ref.set(blocked, false);
          yield* checkHost("api.mailgun.net", 443);
          assert.strictEqual(yield* Ref.get(calls), 3);
        }).pipe(Effect.provide(guardLayer));
      })
  );

  it.effect(
    "makeCachedHostCheck maps HostLookupFailed to SendDeferred(unreachable), HostNotFound to SendFailed(host-not-found), and OutboundBlocked to SendFailed(blocked)",
    () =>
      Effect.gen(function* mapsAllGuardErrors() {
        const failure = yield* Ref.make<
          OutboundBlocked | HostNotFound | HostLookupFailed
        >(
          new HostLookupFailed({
            detail: "DNS timeout (ETIMEOUT)",
            host: "email.us-east-1.amazonaws.com",
          })
        );

        const guardLayer = Layer.succeed(OutboundGuard, {
          check: () => Ref.get(failure).pipe(Effect.flatMap(Effect.fail)),
        });

        yield* Effect.gen(function* exerciseErrorTags() {
          const checkHost = yield* makeCachedHostCheck("SES");

          const lookupFailed = yield* checkHost(
            "email.us-east-1.amazonaws.com",
            443
          ).pipe(Effect.flip);

          assert.strictEqual(lookupFailed._tag, "SendDeferred");

          if (lookupFailed._tag === "SendDeferred") {
            assert.strictEqual(lookupFailed.everyEmail, true);
            assert.strictEqual(lookupFailed.failed.reason, "unreachable");
            assert.include(lookupFailed.failed.detail, "ETIMEOUT");
          }

          yield* Ref.set(
            failure,
            new HostNotFound({ host: "email.us-east-1.amazonaws.com" })
          );

          const notFound = yield* checkHost(
            "email.us-east-1.amazonaws.com",
            443
          ).pipe(Effect.flip);

          assert.strictEqual(notFound._tag, "SendFailed");

          if (notFound._tag === "SendFailed") {
            assert.strictEqual(notFound.reason, "host-not-found");
          }

          yield* Ref.set(
            failure,
            new OutboundBlocked({ host: "email.us-east-1.amazonaws.com" })
          );

          const blocked = yield* checkHost(
            "email.us-east-1.amazonaws.com",
            443
          ).pipe(Effect.flip);

          assert.strictEqual(blocked._tag, "SendFailed");

          if (blocked._tag === "SendFailed") {
            assert.strictEqual(blocked.reason, "blocked");
          }
        }).pipe(Effect.provide(guardLayer));
      })
  );

  it.effect(
    "drainResponse skips stream reads for 204 and Content-Length: 0 responses, drains multi-chunk bodies up to 64 KiB, and stops past 64 KiB",
    () =>
      Effect.gen(function* verifiesDrainResponse() {
        const noContent = makeTrackedDrainResponse([], { status: 204 });

        yield* drainResponse(noContent.response);
        assert.isFalse(noContent.getStreamStarted());

        const zeroLength = makeTrackedDrainResponse(
          [new TextEncoder().encode("unused")],
          {
            headers: { "content-length": "0" },
            status: 202,
          }
        );

        yield* drainResponse(zeroLength.response);
        assert.isFalse(zeroLength.getStreamStarted());
        assert.strictEqual(zeroLength.getChunksPulled(), 0);

        const smallChunks = Array.from({ length: 5 }, () =>
          new TextEncoder().encode("x".repeat(4096))
        );

        const multiChunk = makeTrackedDrainResponse(smallChunks, {
          status: 400,
        });

        yield* drainResponse(multiChunk.response);
        assert.strictEqual(multiChunk.getChunksPulled(), 5);

        const oversizedChunks = Array.from({ length: 20 }, () =>
          new TextEncoder().encode("y".repeat(8192))
        );

        const oversized = makeTrackedDrainResponse(oversizedChunks, {
          status: 500,
        });

        yield* drainResponse(oversized.response);
        assert.isAtMost(oversized.getChunksPulled(), 10);
        assert.isAtLeast(oversized.getChunksPulled(), 9);
      })
  );

  it("classifyProviderSendStatus maps the full HTTP status table into auth, deferred, rejected, and failed outcomes", () => {
    const options = {
      authDetail: "Vendor rejected credentials.",
      vendorLabel: "Vendor",
    } as const;

    const sendCases = [
      { expectedReason: "auth", expectedTag: "SendFailed", status: 401 },
      { expectedReason: "auth", expectedTag: "SendFailed", status: 403 },
      {
        expectedReason: "unavailable",
        expectedTag: "SendDeferred",
        status: 429,
      },
      {
        expectedReason: "unavailable",
        expectedTag: "SendDeferred",
        status: 503,
      },
      { expectedReason: "failed", expectedTag: "SendFailed", status: 500 },
      { expectedReason: "failed", expectedTag: "SendFailed", status: 502 },
      { expectedReason: "failed", expectedTag: "SendFailed", status: 504 },
      { expectedReason: "rejected", expectedTag: "SendFailed", status: 400 },
      { expectedReason: "rejected", expectedTag: "SendFailed", status: 402 },
      { expectedReason: "rejected", expectedTag: "SendFailed", status: 404 },
      { expectedReason: "rejected", expectedTag: "SendFailed", status: 413 },
      { expectedReason: "rejected", expectedTag: "SendFailed", status: 422 },
      { expectedReason: "failed", expectedTag: "SendFailed", status: 302 },
    ] as const;

    for (const testCase of sendCases) {
      const outcome = classifyProviderSendStatus(testCase.status, options);

      assert.strictEqual(outcome._tag, testCase.expectedTag);

      if (outcome._tag === "SendDeferred") {
        assert.isTrue(outcome.everyEmail);
        assert.strictEqual(outcome.failed.reason, testCase.expectedReason);
      } else {
        assert.strictEqual(outcome.reason, testCase.expectedReason);
      }
    }

    const withSuffix = classifyProviderSendStatus(422, {
      ...options,
      rejectedSuffix: " (ErrorCode 300)",
    });

    assert.strictEqual(withSuffix._tag, "SendFailed");

    if (withSuffix._tag === "SendFailed") {
      assert.strictEqual(
        withSuffix.detail,
        "Vendor rejected the message (HTTP 422) (ErrorCode 300)."
      );
    }
  });

  it("classifyProviderInspectStatus maps auth, temporary unavailability, and fallback statuses", () => {
    const options = {
      authDetail: "Vendor rejected that key.",
      vendorLabel: "Vendor",
    } as const;

    const inspectCases = [
      { expectedReason: "auth", status: 401 },
      { expectedReason: "auth", status: 403 },
      { expectedReason: "unavailable", status: 429 },
      { expectedReason: "unavailable", status: 503 },
      { expectedReason: "failed", status: 400 },
      { expectedReason: "failed", status: 500 },
    ] as const;

    for (const testCase of inspectCases) {
      const outcome = classifyProviderInspectStatus(testCase.status, options);

      assert.strictEqual(outcome._tag, "SendFailed");
      assert.strictEqual(outcome.reason, testCase.expectedReason);
    }
  });
});
