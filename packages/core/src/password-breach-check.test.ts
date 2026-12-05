import { assert, describe, it } from "@effect/vitest";
import { Effect, Inspectable, Layer, Option, Stream } from "effect";
import {
  Cookies,
  Headers,
  HttpClient,
  HttpClientError,
  HttpClientResponse,
  HttpIncomingMessage,
  UrlParams,
} from "effect/http";
import type { HttpClientRequest } from "effect/http";

import {
  HIBP_RANGE_URL_PREFIX,
  HibpPasswordBreachCheckerLive,
  hibpSha1PrefixAndSuffix,
  parseHibpRangeCount,
  PasswordBreachChecker,
} from "./password-breach-check.ts";

const fakeResponse = (
  request: HttpClientRequest.HttpClientRequest,
  status: number,
  body: string,
  stream: Stream.Stream<
    Uint8Array,
    HttpClientError.HttpClientError
  > = Stream.empty
) => {
  const unsupported = Effect.fail(
    new HttpClientError.HttpClientError({
      reason: new HttpClientError.DecodeError({
        cause: new Error("Unsupported in test response"),
        request,
        // SAFETY: DecodeError's response field is never read when unsupported is not triggered.
        response: undefined as never,
      }),
    })
  );

  const response: HttpClientResponse.HttpClientResponse = {
    [HttpClientResponse.TypeId]: HttpClientResponse.TypeId,
    [HttpIncomingMessage.TypeId]: HttpIncomingMessage.TypeId,
    [Inspectable.NodeInspectSymbol]: request[Inspectable.NodeInspectSymbol],
    arrayBuffer: Effect.succeed(new ArrayBuffer(0)),
    cookies: Cookies.empty,
    formData: unsupported,
    headers: Headers.empty,
    json: unsupported,
    pipe: request.pipe,
    remoteAddress: Option.none(),
    request,
    status,
    stream,
    text: Effect.succeed(body),
    toJSON: request.toJSON,
    upgrade: unsupported,
    url: request.url,
    urlParamsBody: Effect.succeed(UrlParams.empty),
  };

  return response;
};

const fakeHttpClient = (
  handler: (
    request: HttpClientRequest.HttpClientRequest
  ) => Effect.Effect<
    HttpClientResponse.HttpClientResponse,
    HttpClientError.HttpClientError
  >
) => Layer.succeed(HttpClient.HttpClient, HttpClient.make(handler));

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
    "queries HIBP with only the 5-character SHA-1 prefix and Add-Padding header",
    () =>
      Effect.gen(function* checkCompromised() {
        const { prefix, suffix } = yield* hibpSha1PrefixAndSuffix("password");
        const requestedUrls: string[] = [];
        const addPaddingHeaders: (string | undefined)[] = [];

        const client = fakeHttpClient((request) => {
          requestedUrls.push(request.url);
          addPaddingHeaders.push(request.headers["add-padding"]);

          return Effect.succeed(fakeResponse(request, 200, `${suffix}:42\r\n`));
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
      })
  );

  it.effect("treats padded :0 entries and missing suffixes as safe", () =>
    Effect.gen(function* checkSafe() {
      const { suffix } = yield* hibpSha1PrefixAndSuffix(
        "a-unique-passphrase-for-mailquilt"
      );

      const client = fakeHttpClient((request) =>
        Effect.succeed(fakeResponse(request, 200, `${suffix}:0\r\n`))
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
    "fails open when HIBP returns an error status or transport failure",
    () =>
      Effect.gen(function* checkFailOpen() {
        let errorBodyDrained = false;

        const serverErrorClient = fakeHttpClient((request) =>
          Effect.succeed(
            fakeResponse(
              request,
              503,
              "error",
              Stream.make(new Uint8Array([1, 2, 3])).pipe(
                Stream.ensuring(
                  Effect.sync(() => {
                    errorBodyDrained = true;
                  })
                )
              )
            )
          )
        );

        const transportErrorClient = fakeHttpClient((request) =>
          Effect.fail(
            new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({
                cause: new Error("ECONNREFUSED"),
                request,
              }),
            })
          )
        );

        const onHttpError = yield* Effect.gen(function* run() {
          const checker = yield* PasswordBreachChecker;

          return yield* checker.isCompromised("password");
        }).pipe(
          Effect.provide(
            HibpPasswordBreachCheckerLive.pipe(Layer.provide(serverErrorClient))
          )
        );

        const onTransportError = yield* Effect.gen(function* run() {
          const checker = yield* PasswordBreachChecker;

          return yield* checker.isCompromised("password");
        }).pipe(
          Effect.provide(
            HibpPasswordBreachCheckerLive.pipe(
              Layer.provide(transportErrorClient)
            )
          )
        );

        assert.isFalse(onHttpError);
        assert.isTrue(errorBodyDrained);
        assert.isFalse(onTransportError);
      })
  );
});
