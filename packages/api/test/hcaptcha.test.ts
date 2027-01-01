import { assert, layer } from "@effect/vitest";
import { CAPTCHA_TOKEN_HEADER, TURNSTILE_TOKEN_HEADER } from "@repo/contract";
import { Captcha } from "@repo/core";
import { Effect, Exit, Layer } from "effect";

import {
  send,
  signedInClient,
  signIn,
  uniqueEmail,
  uniqueIp,
} from "./accounts.ts";
import { ApiClient, makeTestApp, TRUSTED_IP_HEADER } from "./harness.ts";

const VALID_HCAPTCHA_TOKEN = "valid-hcaptcha-token";
const HCAPTCHA_SITE_KEY = "10000000-ffff-ffff-ffff-000000000001";
const TURNSTILE_SITE_KEY = "1x00000000000000000000AA";
const PUBLIC_PAGES_ORIGIN = "https://pages.mailquilt.test";

const dualCaptchaLayer = Layer.succeed(Captcha, {
  authProvider: "hcaptcha",
  challenge: { kind: "hcaptcha", siteKey: HCAPTCHA_SITE_KEY },
  siteKeys: { hcaptcha: HCAPTCHA_SITE_KEY, turnstile: TURNSTILE_SITE_KEY },
  verify: (submission) =>
    Effect.succeed(submission.token === VALID_HCAPTCHA_TOKEN),
  verifyProvider: (provider, submission) => {
    if (provider === "hcaptcha") {
      return Effect.succeed(submission.token === VALID_HCAPTCHA_TOKEN);
    }

    return Effect.succeed(submission.token === "valid-turnstile-token");
  },
});

const selfHostedHcaptchaLayer = Layer.succeed(Captcha, {
  authProvider: "hcaptcha",
  challenge: { kind: "hcaptcha", siteKey: HCAPTCHA_SITE_KEY },
  siteKeys: { hcaptcha: HCAPTCHA_SITE_KEY, turnstile: null },
  verify: (submission) =>
    Effect.succeed(submission.token === VALID_HCAPTCHA_TOKEN),
  verifyProvider: (provider, submission) =>
    Effect.succeed(
      provider === "hcaptcha" && submission.token === VALID_HCAPTCHA_TOKEN
    ),
});

layer(
  makeTestApp({
    captcha: dualCaptchaLayer,
    hosted: true,
    publicPagesUrl: PUBLIC_PAGES_ORIGIN,
    setupTurnstileToken: VALID_HCAPTCHA_TOKEN,
    systemMailer: "smtp",
  }),
  { timeout: 60_000 }
)(
  "hosted hCaptcha auth, instance status, and dual-provider signup forms",
  (test) => {
    test.effect(
      "exposes authCaptchaProvider and hcaptchaSiteKey on GET /api/instance when hosted",
      () =>
        Effect.gen(function* checkHostedStatus() {
          const client = yield* ApiClient;
          const status = yield* client.instance.status();

          assert.strictEqual(status.hosted, true);
          assert.strictEqual(status.authCaptchaProvider, "hcaptcha");
          assert.strictEqual(status.hcaptchaSiteKey, HCAPTCHA_SITE_KEY);
          assert.strictEqual(status.turnstileSiteKey, TURNSTILE_SITE_KEY);
        })
    );

    test.effect(
      "accepts canonical x-captcha-token and legacy x-turnstile-token on hosted auth routes and rejects missing tokens",
      () =>
        Effect.gen(function* checkAuthHeaders() {
          const email = uniqueEmail();

          const rejected = yield* send("POST", "/api/auth/sign-in/email", {
            body: { email, password: "wrong-password-1234" },
            headers: { [TRUSTED_IP_HEADER]: uniqueIp() },
          });

          assert.strictEqual(rejected.status, 403);

          const acceptedCanonical = yield* send(
            "POST",
            "/api/auth/sign-in/email",
            {
              body: { email, password: "wrong-password-1234" },
              headers: {
                [CAPTCHA_TOKEN_HEADER]: VALID_HCAPTCHA_TOKEN,
                [TRUSTED_IP_HEADER]: uniqueIp(),
              },
            }
          );

          assert.strictEqual(acceptedCanonical.status, 401);

          const acceptedLegacy = yield* send(
            "POST",
            "/api/auth/sign-in/email",
            {
              body: { email, password: "wrong-password-1234" },
              headers: {
                [TRUSTED_IP_HEADER]: uniqueIp(),
                [TURNSTILE_TOKEN_HEADER]: VALID_HCAPTCHA_TOKEN,
              },
            }
          );

          assert.strictEqual(acceptedLegacy.status, 401);
        })
    );

    test.effect(
      "allows simultaneous hcaptcha and turnstile Lists and rejects explicit honeypot on hosted installs",
      () =>
        Effect.gen(function* checkHostedSignupForms() {
          const client = yield* signedInClient;

          const org = yield* client.organizations.create({
            payload: { name: "Dual Captcha Org" },
          });

          const hcaptchaList = yield* client.lists.create({
            params: { organizationId: org.id },
            payload: { name: "hCaptcha List" },
          });

          const turnstileList = yield* client.lists.create({
            params: { organizationId: org.id },
            payload: { name: "Turnstile List" },
          });

          const savedHcaptcha = yield* client.lists.updateSignupForm({
            params: { listId: hcaptchaList.id, organizationId: org.id },
            payload: {
              enabled: true,
              slug: "dual-hcaptcha",
              spamProtection: "hcaptcha",
            },
          });

          const savedTurnstile = yield* client.lists.updateSignupForm({
            params: { listId: turnstileList.id, organizationId: org.id },
            payload: {
              enabled: true,
              slug: "dual-turnstile",
              spamProtection: "turnstile",
            },
          });

          assert.strictEqual(savedHcaptcha.spamProtection, "hcaptcha");
          assert.strictEqual(savedHcaptcha.captchaMode, "hcaptcha");
          assert.strictEqual(savedTurnstile.spamProtection, "turnstile");
          assert.strictEqual(savedTurnstile.captchaMode, "turnstile");

          const rejectedHoneypot = yield* Effect.exit(
            client.lists.updateSignupForm({
              params: { listId: hcaptchaList.id, organizationId: org.id },
              payload: {
                enabled: true,
                slug: "dual-hcaptcha",
                spamProtection: "honeypot",
              },
            })
          );

          assert.isTrue(Exit.isFailure(rejectedHoneypot));
        })
    );
  }
);

layer(
  makeTestApp({
    captcha: selfHostedHcaptchaLayer,
    hosted: false,
    systemMailer: "smtp",
  }),
  { timeout: 60_000 }
)("self-hosted hCaptcha instance status and validation", (test) => {
  test.effect(
    "hides authCaptchaProvider and site keys from GET /api/instance when self-hosted",
    () =>
      Effect.gen(function* checkSelfHostedStatus() {
        const client = yield* ApiClient;
        const status = yield* client.instance.status();

        assert.strictEqual(status.hosted, false);
        assert.strictEqual(status.authCaptchaProvider, "none");
        assert.strictEqual(status.hcaptchaSiteKey, null);
        assert.strictEqual(status.turnstileSiteKey, null);
      })
  );

  test.effect(
    "rejects unconfigured turnstile with SignupFormCaptchaUnavailable on PUT /signup-form",
    () =>
      Effect.gen(function* checkUnconfiguredRejected() {
        const client = yield* signedInClient;

        const org = yield* client.organizations.create({
          payload: { name: "Self Hosted Org" },
        });

        const list = yield* client.lists.create({
          params: { organizationId: org.id },
          payload: { name: "Newsletter" },
        });

        const rejected = yield* Effect.exit(
          client.lists.updateSignupForm({
            params: { listId: list.id, organizationId: org.id },
            payload: {
              enabled: true,
              slug: "unconfigured-turnstile",
              spamProtection: "turnstile",
            },
          })
        );

        assert.isTrue(Exit.isFailure(rejected));
        assert.isTrue(
          yield* Effect.succeed(
            String(rejected).includes("SignupFormCaptchaUnavailable")
          )
        );

        const honeypotSaved = yield* client.lists.updateSignupForm({
          params: { listId: list.id, organizationId: org.id },
          payload: {
            enabled: true,
            slug: "explicit-honeypot",
            spamProtection: "honeypot",
          },
        });

        assert.strictEqual(honeypotSaved.spamProtection, "honeypot");
        assert.strictEqual(honeypotSaved.captchaMode, "honeypot");
        assert.strictEqual(
          (yield* signIn(uniqueEmail(), "wrong-password-1234", uniqueIp()))
            .status,
          401
        );
      })
  );
});
