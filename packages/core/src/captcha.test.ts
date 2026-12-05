import { assert, describe, it } from "@effect/vitest";
import type { Schema } from "effect";
import {
  Cause,
  Effect,
  Exit,
  Inspectable,
  Layer,
  Option,
  Redacted,
  Stream,
} from "effect";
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
  Captcha,
  HONEYPOT_FIELD_NAME,
  HoneypotCaptchaLive,
  parseOptionalTurnstile,
  TURNSTILE_VERIFY_URL,
  turnstileCaptchaLayer,
} from "./captcha.ts";

const fakeJsonResponse = (
  request: HttpClientRequest.HttpClientRequest,
  status: number,
  body: Schema.Json,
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
    json: Effect.succeed(body),
    pipe: request.pipe,
    remoteAddress: Option.none(),
    request,
    status,
    stream,
    text: Effect.succeed(JSON.stringify(body)),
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

describe("Captcha port", () => {
  it.effect("honeypot adapter passes when hidden field is empty", () =>
    Effect.gen(function* honeypotPasses() {
      const captcha = yield* Captcha;

      assert.deepStrictEqual(captcha.challenge, {
        fieldName: HONEYPOT_FIELD_NAME,
        kind: "honeypot",
      });

      assert.isTrue(
        yield* captcha.verify({ honeypot: "", remoteIp: null, token: "" })
      );

      assert.isTrue(
        yield* captcha.verify({ honeypot: "   ", remoteIp: null, token: "" })
      );

      assert.isFalse(
        yield* captcha.verify({
          honeypot: "https://spam.example",
          remoteIp: null,
          token: "",
        })
      );
    }).pipe(Effect.provide(HoneypotCaptchaLive))
  );

  it.effect(
    "Turnstile adapter verifies tokens against siteverify and skips empty tokens",
    () =>
      Effect.gen(function* turnstileVerifies() {
        const requests: HttpClientRequest.HttpClientRequest[] = [];

        const layer = turnstileCaptchaLayer({
          secretKey: Redacted.make("test-secret-key"),
          siteKey: "test-site-key",
        }).pipe(
          Layer.provide(
            fakeHttpClient((request) => {
              requests.push(request);

              return Effect.succeed(
                fakeJsonResponse(request, 200, { success: true })
              );
            })
          )
        );

        const result = yield* Effect.gen(function* runTurnstile() {
          const captcha = yield* Captcha;

          assert.deepStrictEqual(captcha.challenge, {
            kind: "turnstile",
            siteKey: "test-site-key",
          });

          const emptyPassed = yield* captcha.verify({
            honeypot: "",
            remoteIp: "203.0.113.10",
            token: "   ",
          });

          const validPassed = yield* captcha.verify({
            honeypot: "",
            remoteIp: "203.0.113.10",
            token: "valid-turnstile-token",
          });

          return { emptyPassed, validPassed };
        }).pipe(Effect.provide(layer));

        assert.isFalse(result.emptyPassed);
        assert.isTrue(result.validPassed);
        assert.strictEqual(requests.length, 1);
        assert.strictEqual(requests[0]?.url, TURNSTILE_VERIFY_URL);
        assert.strictEqual(requests[0]?.method, "POST");
      })
  );

  it.effect(
    "Turnstile adapter fails closed on rejection or upstream error",
    () =>
      Effect.gen(function* turnstileFailsClosed() {
        const rejectedLayer = turnstileCaptchaLayer({
          secretKey: Redacted.make("test-secret-key"),
          siteKey: "test-site-key",
        }).pipe(
          Layer.provide(
            fakeHttpClient((request) =>
              Effect.succeed(fakeJsonResponse(request, 200, { success: false }))
            )
          )
        );

        const rejected = yield* Effect.gen(function* checkRejected() {
          const captcha = yield* Captcha;

          return yield* captcha.verify({
            honeypot: "",
            remoteIp: null,
            token: "bad-token",
          });
        }).pipe(Effect.provide(rejectedLayer));

        assert.isFalse(rejected);

        let errorBodyDrained = false;

        const errorLayer = turnstileCaptchaLayer({
          secretKey: Redacted.make("test-secret-key"),
          siteKey: "test-site-key",
        }).pipe(
          Layer.provide(
            fakeHttpClient((request) =>
              Effect.succeed(
                fakeJsonResponse(
                  request,
                  503,
                  { error: "down" },
                  Stream.make(new Uint8Array([1, 2, 3])).pipe(
                    Stream.ensuring(
                      Effect.sync(() => {
                        errorBodyDrained = true;
                      })
                    )
                  )
                )
              )
            )
          )
        );

        const onUpstreamError = yield* Effect.gen(function* checkError() {
          const captcha = yield* Captcha;

          return yield* captcha.verify({
            honeypot: "",
            remoteIp: null,
            token: "some-token",
          });
        }).pipe(Effect.provide(errorLayer));

        assert.isFalse(onUpstreamError);
        assert.isTrue(errorBodyDrained);
      })
  );

  it.effect("parseOptionalTurnstile enforces hosted and paired-key rules", () =>
    Effect.gen(function* checkConfigRules() {
      const selfHostedNone = yield* parseOptionalTurnstile(
        undefined,
        undefined,
        false
      );

      assert.isTrue(Option.isNone(selfHostedNone));

      const configured = yield* parseOptionalTurnstile(
        "site-123",
        "secret-456",
        true
      );

      assert.isTrue(Option.isSome(configured));

      const hostedMissing = yield* Effect.exit(
        parseOptionalTurnstile(undefined, undefined, true)
      );

      assert.isTrue(Exit.isFailure(hostedMissing));

      if (Exit.isFailure(hostedMissing)) {
        assert.isTrue(Cause.hasDies(hostedMissing.cause));
      }

      const halfConfigured = yield* Effect.exit(
        parseOptionalTurnstile("site-123", undefined, false)
      );

      assert.isTrue(Exit.isFailure(halfConfigured));

      if (Exit.isFailure(halfConfigured)) {
        assert.isTrue(Cause.hasDies(halfConfigured.cause));
      }
    })
  );
});
