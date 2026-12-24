import { assert, describe, it } from "@effect/vitest";
import {
  Cause,
  ConfigProvider,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Redacted,
} from "effect";
import type { HttpClientRequest } from "effect/http";
import { TestClock } from "effect/testing";

import { deploymentModeLayer } from "../instance/instance-config.ts";
import {
  decodeRequestBody,
  fakeHttpClient,
  fakeHttpResponse,
  fakeJsonResponse,
} from "../shared/test-http.ts";
import {
  Captcha,
  CaptchaFromEnv,
  HONEYPOT_FIELD_NAME,
  HoneypotCaptchaLive,
  parseOptionalTurnstile,
  TURNSTILE_VERIFY_URL,
  turnstileCaptchaLayer,
} from "./captcha.ts";

const TURNSTILE_SECRET_VALUE = "t".repeat(32);

const parseFormEntries = (body: string) =>
  body
    .split("&")
    .filter((pair) => pair.length > 0)
    .map((pair) => {
      const [key = "", value = ""] = pair.split("=");

      return [
        decodeURIComponent(key.replaceAll("+", " ")),
        decodeURIComponent(value.replaceAll("+", " ")),
      ] as const;
    });

const makeTurnstileLayer = (httpLayer: ReturnType<typeof fakeHttpClient>) =>
  turnstileCaptchaLayer({
    secretKey: Redacted.make(TURNSTILE_SECRET_VALUE),
    siteKey: "test-site-key",
  }).pipe(Layer.provide(httpLayer));

const verifyTurnstileWith = (httpLayer: ReturnType<typeof fakeHttpClient>) =>
  Effect.gen(function* runCheck() {
    const captcha = yield* Captcha;

    return yield* captcha.verify({
      honeypot: "",
      remoteIp: null,
      token: "some-token",
    });
  }).pipe(Effect.provide(makeTurnstileLayer(httpLayer)));

const loadCaptchaFromEnv = (env: Record<string, string>, hosted: boolean) =>
  Effect.gen(function* readCaptcha() {
    return yield* Captcha;
  }).pipe(
    Effect.provide(
      CaptchaFromEnv.pipe(
        Layer.provide(deploymentModeLayer(hosted)),
        Layer.provide(
          fakeHttpClient((request) =>
            Effect.succeed(fakeJsonResponse(request, 200, { success: true }))
          )
        ),
        Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })))
      )
    )
  );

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
    "Turnstile adapter verifies tokens with serialized form fields and skips empty tokens",
    () =>
      Effect.gen(function* turnstileVerifies() {
        const requests: {
          readonly body: string;
          readonly request: HttpClientRequest.HttpClientRequest;
        }[] = [];

        const layer = turnstileCaptchaLayer({
          secretKey: Redacted.make(TURNSTILE_SECRET_VALUE),
          siteKey: "test-site-key",
        }).pipe(
          Layer.provide(
            fakeHttpClient((request) => {
              requests.push({ body: decodeRequestBody(request), request });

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

          const withIpPassed = yield* captcha.verify({
            honeypot: "",
            remoteIp: "203.0.113.10",
            token: "  valid-turnstile-token  ",
          });

          const withoutIpPassed = yield* captcha.verify({
            honeypot: "",
            remoteIp: null,
            token: "second-turnstile-token",
          });

          return { emptyPassed, withIpPassed, withoutIpPassed };
        }).pipe(Effect.provide(layer));

        assert.isFalse(result.emptyPassed);
        assert.isTrue(result.withIpPassed);
        assert.isTrue(result.withoutIpPassed);
        assert.strictEqual(requests.length, 2);

        const [first, second] = requests;

        assert.strictEqual(first?.request.url, TURNSTILE_VERIFY_URL);
        assert.strictEqual(first?.request.method, "POST");
        assert.deepStrictEqual(parseFormEntries(first?.body ?? ""), [
          ["secret", TURNSTILE_SECRET_VALUE],
          ["response", "valid-turnstile-token"],
          ["remoteip", "203.0.113.10"],
        ]);

        assert.deepStrictEqual(parseFormEntries(second?.body ?? ""), [
          ["secret", TURNSTILE_SECRET_VALUE],
          ["response", "second-turnstile-token"],
        ]);
      })
  );

  it.effect(
    "Turnstile adapter fails closed on rejection, upstream error, timeout, or malformed response",
    () =>
      Effect.gen(function* turnstileFailsClosed() {
        const rejected = yield* verifyTurnstileWith(
          fakeHttpClient((request) =>
            Effect.succeed(fakeJsonResponse(request, 200, { success: false }))
          )
        );

        assert.isFalse(rejected);

        let errorBodyDrained = false;

        const onUpstreamError = yield* verifyTurnstileWith(
          fakeHttpClient((request) =>
            Effect.succeed(
              fakeHttpResponse(request, 503, '{"error":"down"}', {
                headers: { "content-type": "application/json" },
                onStreamDrained: () => {
                  errorBodyDrained = true;
                },
              })
            )
          )
        );

        assert.isFalse(onUpstreamError);
        assert.isTrue(errorBodyDrained);

        const onInvalidJson = yield* verifyTurnstileWith(
          fakeHttpClient((request) =>
            Effect.succeed(
              fakeHttpResponse(request, 200, "not-json{", {
                headers: { "content-type": "application/json" },
              })
            )
          )
        );

        assert.isFalse(onInvalidJson);

        const onMalformedSchema = yield* verifyTurnstileWith(
          fakeHttpClient((request) =>
            Effect.succeed(fakeJsonResponse(request, 200, { success: "yes" }))
          )
        );

        assert.isFalse(onMalformedSchema);

        const hanging = yield* verifyTurnstileWith(
          fakeHttpClient(() => Effect.never)
        ).pipe(Effect.forkChild);

        yield* TestClock.adjust("6 seconds");
        assert.isFalse(yield* Fiber.join(hanging));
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
        TURNSTILE_SECRET_VALUE,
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

  it.effect(
    "CaptchaFromEnv wires DeploymentMode and validates Turnstile env vars",
    () =>
      Effect.gen(function* checkCaptchaFromEnv() {
        const selfHostedDefault = yield* loadCaptchaFromEnv({}, false);

        assert.deepStrictEqual(selfHostedDefault.challenge, {
          fieldName: HONEYPOT_FIELD_NAME,
          kind: "honeypot",
        });

        const selfHostedBlank = yield* loadCaptchaFromEnv(
          { TURNSTILE_SECRET_KEY: "", TURNSTILE_SITE_KEY: "" },
          false
        );

        assert.deepStrictEqual(selfHostedBlank.challenge, {
          fieldName: HONEYPOT_FIELD_NAME,
          kind: "honeypot",
        });

        const hostedMissing = yield* Effect.exit(loadCaptchaFromEnv({}, true));

        assert.isTrue(Exit.isFailure(hostedMissing));

        const hostedBlank = yield* Effect.exit(
          loadCaptchaFromEnv(
            { TURNSTILE_SECRET_KEY: "", TURNSTILE_SITE_KEY: "" },
            true
          )
        );

        assert.isTrue(Exit.isFailure(hostedBlank));

        const siteKeyOnly = yield* Effect.exit(
          loadCaptchaFromEnv({ TURNSTILE_SITE_KEY: "site-only" }, false)
        );

        assert.isTrue(Exit.isFailure(siteKeyOnly));

        const secretKeyOnly = yield* Effect.exit(
          loadCaptchaFromEnv(
            { TURNSTILE_SECRET_KEY: TURNSTILE_SECRET_VALUE },
            false
          )
        );

        assert.isTrue(Exit.isFailure(secretKeyOnly));

        const hostedTurnstile = yield* loadCaptchaFromEnv(
          {
            TURNSTILE_SECRET_KEY: `  ${TURNSTILE_SECRET_VALUE}  `,
            TURNSTILE_SITE_KEY: "  site-123  ",
          },
          true
        );

        assert.deepStrictEqual(hostedTurnstile.challenge, {
          kind: "turnstile",
          siteKey: "site-123",
        });
      })
  );
});
