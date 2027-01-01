import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, Exit, Fiber, Layer, Redacted } from "effect";
import type { HttpClientRequest } from "effect/http";
import { NetAddress } from "effect/net";
import { TestClock } from "effect/testing";

import { deploymentModeLayer } from "../instance/instance-config.ts";
import { OutboundBlocked, OutboundGuard } from "../security/outbound-guard.ts";
import {
  decodeRequestBody,
  fakeHttpClient,
  fakeHttpResponse,
  fakeJsonResponse,
} from "../shared/test-http.ts";
import {
  Captcha,
  CaptchaFromEnv,
  HCAPTCHA_VERIFY_HOST,
  HCAPTCHA_VERIFY_URL,
  hcaptchaCaptchaLayer,
  HONEYPOT_FIELD_NAME,
  HoneypotCaptchaLive,
  multiProviderCaptchaLayer,
  TURNSTILE_VERIFY_HOST,
  TURNSTILE_VERIFY_URL,
  turnstileCaptchaLayer,
} from "./captcha.ts";

const TURNSTILE_SECRET_VALUE = "t".repeat(32);
const HCAPTCHA_SECRET_VALUE = "h".repeat(32);

const allowOutboundGuard = (checked?: { host: string; port: number }[]) =>
  Layer.succeed(OutboundGuard, {
    check: (host, port) => {
      checked?.push({ host, port });

      return Effect.succeed(
        NetAddress.inetAddressUnsafe(
          NetAddress.ipv4FromBytesUnsafe(Uint8Array.from([203, 0, 113, 5])),
          port
        )
      );
    },
  });

const blockOutboundGuard = Layer.succeed(OutboundGuard, {
  check: (host) => Effect.fail(new OutboundBlocked({ host })),
});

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

const makeTurnstileLayer = (
  httpLayer: ReturnType<typeof fakeHttpClient>,
  guardLayer: Layer.Layer<OutboundGuard> = allowOutboundGuard()
) =>
  turnstileCaptchaLayer({
    secretKey: Redacted.make(TURNSTILE_SECRET_VALUE),
    siteKey: "test-site-key",
  }).pipe(Layer.provide(httpLayer), Layer.provide(guardLayer));

const makeHCaptchaLayer = (
  httpLayer: ReturnType<typeof fakeHttpClient>,
  guardLayer: Layer.Layer<OutboundGuard> = allowOutboundGuard()
) =>
  hcaptchaCaptchaLayer({
    secretKey: Redacted.make(HCAPTCHA_SECRET_VALUE),
    siteKey: "hcaptcha-site-key",
  }).pipe(Layer.provide(httpLayer), Layer.provide(guardLayer));

const verifyWith = (
  layer: Layer.Layer<Captcha>,
  overrides: {
    readonly expectedHostname?: string | null;
    readonly token?: string;
  } = {}
) =>
  Effect.gen(function* runCheck() {
    const captcha = yield* Captcha;

    return yield* captcha.verify({
      expectedHostname: overrides.expectedHostname,
      honeypot: "",
      remoteIp: null,
      token: overrides.token ?? "some-token",
    });
  }).pipe(Effect.provide(layer));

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
        Layer.provide(allowOutboundGuard()),
        Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })))
      )
    )
  );

describe("Captcha port", () => {
  it.effect("honeypot adapter passes when hidden field is empty", () =>
    Effect.gen(function* honeypotPasses() {
      const captcha = yield* Captcha;

      assert.strictEqual(captcha.authProvider, "none");
      assert.deepStrictEqual(captcha.siteKeys, {
        hcaptcha: null,
        turnstile: null,
      });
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

      assert.isFalse(
        yield* captcha.verifyProvider("hcaptcha", {
          honeypot: "",
          remoteIp: null,
          token: "tok",
        })
      );
      assert.isFalse(
        yield* captcha.verifyProvider("turnstile", {
          honeypot: "",
          remoteIp: null,
          token: "tok",
        })
      );
    }).pipe(Effect.provide(HoneypotCaptchaLive))
  );

  it.effect(
    "Turnstile adapter checks OutboundGuard, verifies tokens with serialized form fields, and skips empty tokens",
    () =>
      Effect.gen(function* turnstileVerifies() {
        const checkedHosts: { host: string; port: number }[] = [];

        const requests: {
          readonly body: string;
          readonly request: HttpClientRequest.HttpClientRequest;
        }[] = [];

        const layer = makeTurnstileLayer(
          fakeHttpClient((request) => {
            requests.push({ body: decodeRequestBody(request), request });

            return Effect.succeed(
              fakeJsonResponse(request, 200, { success: true })
            );
          }),
          allowOutboundGuard(checkedHosts)
        );

        const result = yield* Effect.gen(function* runTurnstile() {
          const captcha = yield* Captcha;

          assert.strictEqual(captcha.authProvider, "turnstile");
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
        assert.deepStrictEqual(checkedHosts, [
          { host: TURNSTILE_VERIFY_HOST, port: 443 },
          { host: TURNSTILE_VERIFY_HOST, port: 443 },
        ]);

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
    "hCaptcha adapter checks OutboundGuard, sends secret/response/sitekey/remoteip, and skips empty tokens",
    () =>
      Effect.gen(function* hcaptchaVerifies() {
        const checkedHosts: { host: string; port: number }[] = [];

        const requests: {
          readonly body: string;
          readonly request: HttpClientRequest.HttpClientRequest;
        }[] = [];

        const layer = makeHCaptchaLayer(
          fakeHttpClient((request) => {
            requests.push({ body: decodeRequestBody(request), request });

            return Effect.succeed(
              fakeJsonResponse(request, 200, {
                hostname: "mail.example.com",
                success: true,
              })
            );
          }),
          allowOutboundGuard(checkedHosts)
        );

        const result = yield* Effect.gen(function* runHCaptcha() {
          const captcha = yield* Captcha;

          assert.strictEqual(captcha.authProvider, "hcaptcha");
          assert.deepStrictEqual(captcha.challenge, {
            kind: "hcaptcha",
            siteKey: "hcaptcha-site-key",
          });

          const emptyPassed = yield* captcha.verify({
            honeypot: "",
            remoteIp: "203.0.113.20",
            token: "   ",
          });

          const withIpPassed = yield* captcha.verify({
            expectedHostname: "MAIL.EXAMPLE.COM",
            honeypot: "",
            remoteIp: "203.0.113.20",
            token: "  valid-hcaptcha-token  ",
          });

          const withoutIpPassed = yield* captcha.verify({
            honeypot: "",
            remoteIp: null,
            token: "second-hcaptcha-token",
          });

          return { emptyPassed, withIpPassed, withoutIpPassed };
        }).pipe(Effect.provide(layer));

        assert.isFalse(result.emptyPassed);
        assert.isTrue(result.withIpPassed);
        assert.isTrue(result.withoutIpPassed);
        assert.strictEqual(requests.length, 2);
        assert.deepStrictEqual(checkedHosts, [
          { host: HCAPTCHA_VERIFY_HOST, port: 443 },
          { host: HCAPTCHA_VERIFY_HOST, port: 443 },
        ]);

        const [first, second] = requests;

        assert.strictEqual(first?.request.url, HCAPTCHA_VERIFY_URL);
        assert.strictEqual(first?.request.method, "POST");
        assert.deepStrictEqual(parseFormEntries(first?.body ?? ""), [
          ["secret", HCAPTCHA_SECRET_VALUE],
          ["response", "valid-hcaptcha-token"],
          ["sitekey", "hcaptcha-site-key"],
          ["remoteip", "203.0.113.20"],
        ]);

        assert.deepStrictEqual(parseFormEntries(second?.body ?? ""), [
          ["secret", HCAPTCHA_SECRET_VALUE],
          ["response", "second-hcaptcha-token"],
          ["sitekey", "hcaptcha-site-key"],
        ]);
      })
  );

  it.effect(
    "hCaptcha and Turnstile adapters fail closed on rejection, OutboundGuard block, upstream error, timeout, malformed response, or hostname mismatch",
    () =>
      Effect.gen(function* failClosedChecks() {
        const hcaptchaBlocked = yield* verifyWith(
          makeHCaptchaLayer(
            fakeHttpClient((request) =>
              Effect.succeed(fakeJsonResponse(request, 200, { success: true }))
            ),
            blockOutboundGuard
          )
        );

        assert.isFalse(hcaptchaBlocked);

        const turnstileBlocked = yield* verifyWith(
          makeTurnstileLayer(
            fakeHttpClient((request) =>
              Effect.succeed(fakeJsonResponse(request, 200, { success: true }))
            ),
            blockOutboundGuard
          )
        );

        assert.isFalse(turnstileBlocked);

        const rejected = yield* verifyWith(
          makeHCaptchaLayer(
            fakeHttpClient((request) =>
              Effect.succeed(fakeJsonResponse(request, 200, { success: false }))
            )
          )
        );

        assert.isFalse(rejected);

        let errorBodyDrained = false;

        const onUpstreamError = yield* verifyWith(
          makeHCaptchaLayer(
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
          )
        );

        assert.isFalse(onUpstreamError);
        assert.isTrue(errorBodyDrained);

        const onInvalidJson = yield* verifyWith(
          makeHCaptchaLayer(
            fakeHttpClient((request) =>
              Effect.succeed(
                fakeHttpResponse(request, 200, "not-json{", {
                  headers: { "content-type": "application/json" },
                })
              )
            )
          )
        );

        assert.isFalse(onInvalidJson);

        const onMalformedSchema = yield* verifyWith(
          makeHCaptchaLayer(
            fakeHttpClient((request) =>
              Effect.succeed(fakeJsonResponse(request, 200, { success: "yes" }))
            )
          )
        );

        assert.isFalse(onMalformedSchema);

        const onHostnameMismatch = yield* verifyWith(
          makeHCaptchaLayer(
            fakeHttpClient((request) =>
              Effect.succeed(
                fakeJsonResponse(request, 200, {
                  hostname: "evil.example",
                  success: true,
                })
              )
            )
          ),
          { expectedHostname: "mail.example.com" }
        );

        assert.isFalse(onHostnameMismatch);

        const onMissingHostname = yield* verifyWith(
          makeHCaptchaLayer(
            fakeHttpClient((request) =>
              Effect.succeed(fakeJsonResponse(request, 200, { success: true }))
            )
          ),
          { expectedHostname: "mail.example.com" }
        );

        assert.isFalse(onMissingHostname);

        const hanging = yield* verifyWith(
          makeHCaptchaLayer(fakeHttpClient(() => Effect.never))
        ).pipe(Effect.forkChild);

        yield* TestClock.adjust("6 seconds");
        assert.isFalse(yield* Fiber.join(hanging));
      })
  );

  it.effect(
    "multi-provider layer routes hCaptcha and Turnstile independently on the same instance",
    () =>
      Effect.gen(function* bothProviders() {
        const hitUrls: string[] = [];

        const layer = multiProviderCaptchaLayer({
          authProvider: "hcaptcha",
          hcaptcha: {
            secretKey: Redacted.make(HCAPTCHA_SECRET_VALUE),
            siteKey: "hc-site",
          },
          turnstile: {
            secretKey: Redacted.make(TURNSTILE_SECRET_VALUE),
            siteKey: "ts-site",
          },
        }).pipe(
          Layer.provide(
            fakeHttpClient((request) => {
              hitUrls.push(request.url);

              return Effect.succeed(
                fakeJsonResponse(request, 200, { success: true })
              );
            })
          ),
          Layer.provide(allowOutboundGuard())
        );

        yield* Effect.gen(function* checkBoth() {
          const captcha = yield* Captcha;

          assert.strictEqual(captcha.authProvider, "hcaptcha");
          assert.deepStrictEqual(captcha.siteKeys, {
            hcaptcha: "hc-site",
            turnstile: "ts-site",
          });
          assert.isTrue(
            yield* captcha.verify({
              honeypot: "",
              remoteIp: null,
              token: "hc-tok",
            })
          );
          assert.isTrue(
            yield* captcha.verifyProvider("turnstile", {
              honeypot: "",
              remoteIp: null,
              token: "ts-tok",
            })
          );
        }).pipe(Effect.provide(layer));

        assert.deepStrictEqual(hitUrls, [
          HCAPTCHA_VERIFY_URL,
          TURNSTILE_VERIFY_URL,
        ]);
      })
  );

  it.effect(
    "CaptchaFromEnv wires multi-provider precedence and fails fast on partial or invalid env vars",
    () =>
      Effect.gen(function* checkCaptchaFromEnv() {
        const selfHostedDefault = yield* loadCaptchaFromEnv({}, false);

        assert.strictEqual(selfHostedDefault.authProvider, "none");
        assert.deepStrictEqual(selfHostedDefault.challenge, {
          fieldName: HONEYPOT_FIELD_NAME,
          kind: "honeypot",
        });

        const hcaptchaOnly = yield* loadCaptchaFromEnv(
          {
            HCAPTCHA_SECRET_KEY: HCAPTCHA_SECRET_VALUE,
            HCAPTCHA_SITE_KEY: "hc-only",
          },
          false
        );

        assert.strictEqual(hcaptchaOnly.authProvider, "hcaptcha");
        assert.deepStrictEqual(hcaptchaOnly.siteKeys, {
          hcaptcha: "hc-only",
          turnstile: null,
        });

        const bothDefaultTurnstile = yield* loadCaptchaFromEnv(
          {
            HCAPTCHA_SECRET_KEY: HCAPTCHA_SECRET_VALUE,
            HCAPTCHA_SITE_KEY: "hc-both",
            TURNSTILE_SECRET_KEY: TURNSTILE_SECRET_VALUE,
            TURNSTILE_SITE_KEY: "ts-both",
          },
          true
        );

        assert.strictEqual(bothDefaultTurnstile.authProvider, "turnstile");
        assert.deepStrictEqual(bothDefaultTurnstile.siteKeys, {
          hcaptcha: "hc-both",
          turnstile: "ts-both",
        });

        const bothPickHCaptcha = yield* loadCaptchaFromEnv(
          {
            AUTH_CAPTCHA_PROVIDER: "hcaptcha",
            HCAPTCHA_SECRET_KEY: HCAPTCHA_SECRET_VALUE,
            HCAPTCHA_SITE_KEY: "hc-both",
            TURNSTILE_SECRET_KEY: TURNSTILE_SECRET_VALUE,
            TURNSTILE_SITE_KEY: "ts-both",
          },
          true
        );

        assert.strictEqual(bothPickHCaptcha.authProvider, "hcaptcha");
        assert.deepStrictEqual(bothPickHCaptcha.challenge, {
          kind: "hcaptcha",
          siteKey: "hc-both",
        });

        const selfHostedNoneWithKeys = yield* loadCaptchaFromEnv(
          {
            AUTH_CAPTCHA_PROVIDER: "none",
            HCAPTCHA_SECRET_KEY: HCAPTCHA_SECRET_VALUE,
            HCAPTCHA_SITE_KEY: "hc-list-only",
          },
          false
        );

        assert.strictEqual(selfHostedNoneWithKeys.authProvider, "none");
        assert.deepStrictEqual(selfHostedNoneWithKeys.siteKeys, {
          hcaptcha: "hc-list-only",
          turnstile: null,
        });

        assert.isTrue(
          Exit.isFailure(yield* Effect.exit(loadCaptchaFromEnv({}, true)))
        );
        assert.isTrue(
          Exit.isFailure(
            yield* Effect.exit(
              loadCaptchaFromEnv(
                {
                  AUTH_CAPTCHA_PROVIDER: "none",
                  HCAPTCHA_SECRET_KEY: HCAPTCHA_SECRET_VALUE,
                  HCAPTCHA_SITE_KEY: "hc-1",
                },
                true
              )
            )
          )
        );
        assert.isTrue(
          Exit.isFailure(
            yield* Effect.exit(
              loadCaptchaFromEnv({ AUTH_CAPTCHA_PROVIDER: "recaptcha" }, false)
            )
          )
        );
        assert.isTrue(
          Exit.isFailure(
            yield* Effect.exit(
              loadCaptchaFromEnv({ AUTH_CAPTCHA_PROVIDER: "hcaptcha" }, false)
            )
          )
        );
        assert.isTrue(
          Exit.isFailure(
            yield* Effect.exit(
              loadCaptchaFromEnv({ AUTH_CAPTCHA_PROVIDER: "turnstile" }, false)
            )
          )
        );
        assert.isTrue(
          Exit.isFailure(
            yield* Effect.exit(
              loadCaptchaFromEnv({ HCAPTCHA_SITE_KEY: "site-only" }, false)
            )
          )
        );
        assert.isTrue(
          Exit.isFailure(
            yield* Effect.exit(
              loadCaptchaFromEnv({ TURNSTILE_SITE_KEY: "site-only" }, false)
            )
          )
        );
        assert.isTrue(
          Exit.isFailure(
            yield* Effect.exit(
              loadCaptchaFromEnv(
                { TURNSTILE_SECRET_KEY: TURNSTILE_SECRET_VALUE },
                false
              )
            )
          )
        );
      })
  );
});
