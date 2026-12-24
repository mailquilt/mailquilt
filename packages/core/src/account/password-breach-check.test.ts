import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer } from "effect";
import { HttpClientError } from "effect/http";
import { TestClock } from "effect/testing";

import { fakeHttpClient, fakeHttpResponse } from "../shared/test-http.ts";
import {
  HIBP_RANGE_URL_PREFIX,
  HibpPasswordBreachCheckerLive,
  hibpSha1PrefixAndSuffix,
  parseHibpRangeCount,
  PasswordBreachChecker,
} from "./password-breach-check.ts";

const runBreachCheck = (client: ReturnType<typeof fakeHttpClient>) =>
  Effect.gen(function* run() {
    const checker = yield* PasswordBreachChecker;

    return yield* checker.isCompromised("password");
  }).pipe(
    Effect.provide(HibpPasswordBreachCheckerLive.pipe(Layer.provide(client)))
  );

describe("HIBP password breach checker", () => {
  it("parses breach counts from HIBP range responses", () => {
    const body = [
      "0018A45C4D1DEF81644B54AB7F969B88D65:1",
      "1E4C9B93F3F0682250B6CF8331B7EE68FD8:3861493",
      "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA:0",
    ].join("\r\n");

    assert.strictEqual(
      parseHibpRangeCount(body, "1e4c9b93f3f0682250b6cf8331b7ee68fd8"),
      3_861_493
    );
    assert.strictEqual(
      parseHibpRangeCount(body, "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"),
      0
    );
    assert.strictEqual(
      parseHibpRangeCount(body, "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB"),
      0
    );
    assert.throws(() =>
      parseHibpRangeCount(
        "1E4C9B93F3F0682250B6CF8331B7EE68FD8:not-a-number",
        "1E4C9B93F3F0682250B6CF8331B7EE68FD8"
      )
    );
  });

  it.effect(
    "queries HIBP with only the 5-character SHA-1 prefix, Add-Padding, and User-Agent headers",
    () =>
      Effect.gen(function* checkCompromised() {
        const { prefix, suffix } = yield* hibpSha1PrefixAndSuffix("password");
        const requestedUrls: string[] = [];
        const addPaddingHeaders: (string | undefined)[] = [];
        const userAgentHeaders: (string | undefined)[] = [];

        const client = fakeHttpClient((request) => {
          requestedUrls.push(request.url);
          addPaddingHeaders.push(request.headers["add-padding"]);
          userAgentHeaders.push(request.headers["user-agent"]);

          return Effect.succeed(
            fakeHttpResponse(request, 200, `${suffix}:42\r\n`)
          );
        });

        const compromised = yield* Effect.gen(function* run() {
          const checker = yield* PasswordBreachChecker;

          return yield* checker.isCompromised("password");
        }).pipe(
          Effect.provide(
            HibpPasswordBreachCheckerLive.pipe(Layer.provide(client))
          )
        );

        assert.isTrue(compromised);
        assert.deepStrictEqual(requestedUrls, [
          `${HIBP_RANGE_URL_PREFIX}${prefix}`,
        ]);
        assert.deepStrictEqual(addPaddingHeaders, ["true"]);
        assert.deepStrictEqual(userAgentHeaders, ["Mailquilt"]);
      })
  );

  it.effect("treats padded :0 entries and missing suffixes as safe", () =>
    Effect.gen(function* checkSafe() {
      const { suffix } = yield* hibpSha1PrefixAndSuffix(
        "a-unique-passphrase-for-mailquilt"
      );

      const client = fakeHttpClient((request) =>
        Effect.succeed(fakeHttpResponse(request, 200, `${suffix}:0\r\n`))
      );

      const compromised = yield* Effect.gen(function* run() {
        const checker = yield* PasswordBreachChecker;

        return yield* checker.isCompromised(
          "a-unique-passphrase-for-mailquilt"
        );
      }).pipe(
        Effect.provide(
          HibpPasswordBreachCheckerLive.pipe(Layer.provide(client))
        )
      );

      assert.isFalse(compromised);
    })
  );

  it.effect(
    "fails open on error status, transport failure, timeout, or malformed range response",
    () =>
      Effect.gen(function* checkFailOpen() {
        const { suffix } = yield* hibpSha1PrefixAndSuffix("password");
        let errorBodyDrained = false;

        const onHttpError = yield* runBreachCheck(
          fakeHttpClient((request) =>
            Effect.succeed(
              fakeHttpResponse(request, 503, "error", {
                onStreamDrained: () => {
                  errorBodyDrained = true;
                },
              })
            )
          )
        );

        const onTransportError = yield* runBreachCheck(
          fakeHttpClient((request) =>
            Effect.fail(
              new HttpClientError.HttpClientError({
                reason: new HttpClientError.TransportError({
                  cause: new Error("ECONNREFUSED"),
                  request,
                }),
              })
            )
          )
        );

        const onMalformedRange = yield* runBreachCheck(
          fakeHttpClient((request) =>
            Effect.succeed(
              fakeHttpResponse(request, 200, `${suffix}:not-a-number\r\n`)
            )
          )
        );

        const hanging = yield* runBreachCheck(
          fakeHttpClient(() => Effect.never)
        ).pipe(Effect.forkChild);

        yield* TestClock.adjust("6 seconds");
        const onTimeout = yield* Fiber.join(hanging);

        assert.isFalse(onHttpError);
        assert.isTrue(errorBodyDrained);
        assert.isFalse(onTransportError);
        assert.isFalse(onMalformedRange);
        assert.isFalse(onTimeout);
      })
  );
});
