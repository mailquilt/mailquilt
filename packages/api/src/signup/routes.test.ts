import { assert, describe, it } from "@effect/vitest";
import {
  AbuseContact,
  BillingAccounts,
  Captcha,
  DeploymentMode,
  HCAPTCHA_RESPONSE_FIELD,
  HoneypotCaptchaLive,
  makeInMemoryRateLimiter,
  Queue,
  RateLimiter,
  signedTokensLayer,
  signupPageCacheLayer,
  SignupForms,
} from "@repo/core";
import { makeScriptedDns } from "@repo/core/testing";
import {
  DEFAULT_ADDRESS_CHECK_SETTINGS,
  ListIdSchema,
  OrganizationIdSchema,
} from "@repo/domain";
import { Effect, Layer, Option, Redacted } from "effect";
import { Base64 } from "effect/encoding";
import { HttpRouter } from "effect/http";

import { authConfigLayer } from "../auth/config.ts";
import { SecurityHeadersMiddleware } from "../security-headers.ts";
import { SignupRoutes } from "./routes.ts";
import { SIGNUP_TYPO_SCRIPT_PATH } from "./typo-script.ts";

const TEST_ENCRYPTION_KEYS = Redacted.make(
  `1:${Base64.encode(new Uint8Array(32).fill(7))}`
);

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");

const PUBLISHED_FORM = {
  addressCheckSettings: DEFAULT_ADDRESS_CHECK_SETTINGS,
  buttonLabel: "Subscribe",
  description: "Weekly notes",
  doubleOptIn: false,
  heading: "Acme Weekly",
  listId: LIST_ID,
  listName: "Weekly",
  organizationId: ORG_ID,
  organizationName: "Acme",
  slug: "acme-weekly",
  successMessage: null,
};

const makeSignupTestHandler = (captchaPass = true) => {
  let findCalls = 0;

  const captchaLayer = captchaPass
    ? HoneypotCaptchaLive
    : Layer.succeed(Captcha, {
        authProvider: "none" as const,
        challenge: { fieldName: "website", kind: "honeypot" as const },
        siteKeys: { hcaptcha: null, turnstile: null },
        verify: () => Effect.succeed(false),
        verifyProvider: () => Effect.succeed(false),
      });

  const ports = Layer.mergeAll(
    authConfigLayer({
      appUrl: "https://app.mailquilt.test",
      clientIpHeader: Option.none(),
      secret: Redacted.make("test-secret-that-is-at-least-32-characters-long"),
    }),
    Layer.succeed(AbuseContact, { email: Option.none() }),
    Layer.succeed(DeploymentMode, { hosted: false }),
    Layer.mock(BillingAccounts, {}),
    Layer.mock(Queue, { enqueue: () => Effect.void }),
    Layer.succeed(RateLimiter, {
      consume: () =>
        Effect.succeed({
          allowed: true,
          limit: 10,
          remaining: 9,
          resetSeconds: 60,
        }),
    }),
    Layer.succeed(SignupForms, {
      findPublishedBySlug: (slug) =>
        Effect.sync(() => {
          findCalls += 1;

          return slug === PUBLISHED_FORM.slug
            ? Option.some(PUBLISHED_FORM)
            : Option.none();
        }),
      get: () => Effect.die("unused"),
      subscribe: () => Effect.die("unused"),
      update: () => Effect.die("unused"),
    }),
    captchaLayer,
    signedTokensLayer(TEST_ENCRYPTION_KEYS),
    signupPageCacheLayer(),
    makeScriptedDns()
  );

  const web = HttpRouter.toWebHandler(
    Layer.mergeAll(
      SignupRoutes.pipe(HttpRouter.provideRequest(ports)),
      SecurityHeadersMiddleware
    ),
    { disableLogger: true }
  );

  return {
    ...web,
    getFindCalls: () => findCalls,
    resetFindCalls: () => {
      findCalls = 0;
    },
  };
};

describe("signup POST read deduplication", () => {
  it("reuses the already-loaded form on invalid email, typo suggestion, blocked address, and failed CAPTCHA without re-querying", async () => {
    const app = makeSignupTestHandler(true);

    try {
      const invalidRes = await app.handler(
        new Request("https://pages.mailquilt.test/subscribe/acme-weekly", {
          body: new URLSearchParams({ email: "not-an-email" }).toString(),
          headers: { "content-type": "application/x-www-form-urlencoded" },
          method: "POST",
        })
      );

      assert.strictEqual(invalidRes.status, 400);
      assert.include(await invalidRes.text(), "Acme Weekly");
      assert.strictEqual(app.getFindCalls(), 1);

      app.resetFindCalls();

      const typoRes = await app.handler(
        new Request("https://pages.mailquilt.test/subscribe/acme-weekly", {
          body: new URLSearchParams({ email: "ada@gmial.com" }).toString(),
          headers: { "content-type": "application/x-www-form-urlencoded" },
          method: "POST",
        })
      );

      assert.strictEqual(typoRes.status, 200);
      assert.include(await typoRes.text(), "ada@gmail.com");
      assert.strictEqual(app.getFindCalls(), 1);

      app.resetFindCalls();

      const blockedRes = await app.handler(
        new Request("https://pages.mailquilt.test/subscribe/acme-weekly", {
          body: new URLSearchParams({ email: "ada@mailinator.com" }).toString(),
          headers: { "content-type": "application/x-www-form-urlencoded" },
          method: "POST",
        })
      );

      assert.strictEqual(blockedRes.status, 400);
      assert.include(await blockedRes.text(), "Acme Weekly");
      assert.strictEqual(app.getFindCalls(), 1);
    } finally {
      await app.dispose();
    }

    const captchaFailApp = makeSignupTestHandler(false);

    try {
      const captchaRes = await captchaFailApp.handler(
        new Request("https://pages.mailquilt.test/subscribe/acme-weekly", {
          body: new URLSearchParams({ email: "ada@example.com" }).toString(),
          headers: { "content-type": "application/x-www-form-urlencoded" },
          method: "POST",
        })
      );

      assert.strictEqual(captchaRes.status, 400);
      assert.include(
        await captchaRes.text(),
        "We couldn’t verify your submission. Please try again."
      );
      assert.strictEqual(captchaFailApp.getFindCalls(), 1);
    } finally {
      await captchaFailApp.dispose();
    }
  });

  it("caches unsubmitted GET /subscribe/:slug with ETag/304, keeps ?submitted=1 no-store, and serves precompressed immutable typo script", async () => {
    const app = makeSignupTestHandler(true);

    try {
      const first = await app.handler(
        new Request("https://pages.mailquilt.test/subscribe/acme-weekly")
      );

      assert.strictEqual(first.status, 200);
      assert.strictEqual(
        first.headers.get("cache-control"),
        "public, max-age=60, stale-while-revalidate=300"
      );

      const etag = first.headers.get("etag");

      assert.isNotNull(etag);
      assert.strictEqual(app.getFindCalls(), 1);

      const second = await app.handler(
        new Request("https://pages.mailquilt.test/subscribe/acme-weekly", {
          headers: { "accept-encoding": "br, gzip" },
        })
      );

      assert.strictEqual(second.status, 200);
      assert.strictEqual(second.headers.get("content-encoding"), "br");
      assert.strictEqual(app.getFindCalls(), 1);

      const notModified = await app.handler(
        new Request("https://pages.mailquilt.test/subscribe/acme-weekly", {
          headers: { "if-none-match": etag ?? "" },
        })
      );

      assert.strictEqual(notModified.status, 304);
      assert.strictEqual(app.getFindCalls(), 1);

      const submitted = await app.handler(
        new Request(
          "https://pages.mailquilt.test/subscribe/acme-weekly?submitted=1"
        )
      );

      assert.strictEqual(submitted.status, 200);
      assert.strictEqual(submitted.headers.get("cache-control"), "no-store");
      assert.strictEqual(app.getFindCalls(), 1);

      const scriptRes = await app.handler(
        new Request(`https://pages.mailquilt.test${SIGNUP_TYPO_SCRIPT_PATH}`, {
          headers: { "accept-encoding": "br, gzip" },
        })
      );

      assert.strictEqual(scriptRes.status, 200);
      assert.strictEqual(
        scriptRes.headers.get("cache-control"),
        "public, max-age=31536000, immutable"
      );
      assert.strictEqual(scriptRes.headers.get("content-encoding"), "br");

      const scriptEtag = scriptRes.headers.get("etag");

      assert.isNotNull(scriptEtag);

      const script304 = await app.handler(
        new Request(`https://pages.mailquilt.test${SIGNUP_TYPO_SCRIPT_PATH}`, {
          headers: { "if-none-match": scriptEtag ?? "" },
        })
      );

      assert.strictEqual(script304.status, 304);
    } finally {
      await app.dispose();
    }
  });

  it("serves strict hCaptcha CSP, verifies h-captcha-response fail-closed, and shows .mq-notice error banner on failure", async () => {
    const hcaptchaForm = {
      ...PUBLISHED_FORM,
      slug: "hcaptcha-list",
      spamProtection: "hcaptcha" as const,
    };

    const ports = Layer.mergeAll(
      authConfigLayer({
        appUrl: "https://app.mailquilt.test",
        clientIpHeader: Option.none(),
        secret: Redacted.make(
          "test-secret-that-is-at-least-32-characters-long"
        ),
      }),
      Layer.succeed(AbuseContact, { email: Option.none() }),
      Layer.succeed(DeploymentMode, { hosted: false }),
      Layer.mock(BillingAccounts, {}),
      Layer.mock(Queue, { enqueue: () => Effect.void }),
      Layer.succeed(RateLimiter, {
        consume: () =>
          Effect.succeed({
            allowed: true,
            limit: 10,
            remaining: 9,
            resetSeconds: 60,
          }),
      }),
      Layer.succeed(Captcha, {
        authProvider: "none" as const,
        challenge: { fieldName: "website", kind: "honeypot" as const },
        siteKeys: { hcaptcha: "hc-pub-key", turnstile: null },
        verify: () => Effect.succeed(true),
        verifyProvider: (provider, submission) =>
          Effect.succeed(
            provider === "hcaptcha" && submission.token === "valid-hc-token"
          ),
      }),
      Layer.succeed(SignupForms, {
        findPublishedBySlug: (slug) =>
          Effect.succeed(
            slug === hcaptchaForm.slug
              ? Option.some(hcaptchaForm)
              : Option.none()
          ),
        get: () => Effect.die("unused"),
        subscribe: (slug) =>
          Effect.succeed(
            slug === hcaptchaForm.slug
              ? Option.some({ doubleOptIn: true, redirectUrl: null, slug })
              : Option.none()
          ),
        update: () => Effect.die("unused"),
      }),
      makeScriptedDns({ defaultMxForUnsetDomains: true }),
      signedTokensLayer(TEST_ENCRYPTION_KEYS),
      signupPageCacheLayer()
    );

    const app = HttpRouter.toWebHandler(
      Layer.mergeAll(
        SignupRoutes.pipe(HttpRouter.provideRequest(ports)),
        SecurityHeadersMiddleware
      ),
      { disableLogger: true }
    );

    try {
      const getRes = await app.handler(
        new Request("https://pages.mailquilt.test/subscribe/hcaptcha-list")
      );

      const getCsp = getRes.headers.get("content-security-policy") ?? "";
      const getHtml = await getRes.text();

      assert.strictEqual(getRes.status, 200);
      assert.include(getCsp, "https://hcaptcha.com");
      assert.include(getCsp, "https://js.hcaptcha.com");
      assert.include(getCsp, "https://*.hcaptcha.com");
      assert.notInclude(getCsp, "challenges.cloudflare.com");
      assert.include(getHtml, 'class="h-captcha"');
      assert.include(getHtml, 'data-sitekey="hc-pub-key"');
      assert.include(getHtml, "public-signup-hcaptcha.");

      const badPost = await app.handler(
        new Request("https://pages.mailquilt.test/subscribe/hcaptcha-list", {
          body: new URLSearchParams({
            email: "ada@example.com",
            [HCAPTCHA_RESPONSE_FIELD]: "bad-token",
          }).toString(),
          headers: { "content-type": "application/x-www-form-urlencoded" },
          method: "POST",
        })
      );

      const badHtml = await badPost.text();

      assert.strictEqual(badPost.status, 400);
      assert.include(badHtml, 'class="mq-notice mq-notice-error"');
      assert.include(
        badHtml,
        "We couldn’t verify your submission. Please try again."
      );

      const okPost = await app.handler(
        new Request("https://pages.mailquilt.test/subscribe/hcaptcha-list", {
          body: new URLSearchParams({
            email: "ada@example.com",
            [HCAPTCHA_RESPONSE_FIELD]: "valid-hc-token",
          }).toString(),
          headers: { "content-type": "application/x-www-form-urlencoded" },
          method: "POST",
        })
      );

      assert.strictEqual(okPost.status, 303);
    } finally {
      await app.dispose();
    }
  });

  it("preserves the tracking_opt_in checkbox across validation errors and email typo suggestions", async () => {
    const trackingForm = {
      ...PUBLISHED_FORM,
      showTrackingOptIn: true,
      slug: "tracking-preserve",
      spamProtection: "hcaptcha" as const,
    };

    const ports = Layer.mergeAll(
      authConfigLayer({
        appUrl: "https://app.mailquilt.test",
        clientIpHeader: Option.none(),
        secret: Redacted.make(
          "test-secret-that-is-at-least-32-characters-long"
        ),
      }),
      Layer.succeed(AbuseContact, { email: Option.none() }),
      Layer.succeed(DeploymentMode, { hosted: false }),
      Layer.mock(BillingAccounts, {}),
      Layer.mock(Queue, { enqueue: () => Effect.void }),
      Layer.succeed(RateLimiter, {
        consume: () =>
          Effect.succeed({
            allowed: true,
            limit: 10,
            remaining: 9,
            resetSeconds: 60,
          }),
      }),
      Layer.succeed(Captcha, {
        authProvider: "none" as const,
        challenge: { fieldName: "website", kind: "honeypot" as const },
        siteKeys: { hcaptcha: "hc-pub-key", turnstile: null },
        verify: () => Effect.succeed(true),
        verifyProvider: () => Effect.succeed(false),
      }),
      Layer.succeed(SignupForms, {
        findPublishedBySlug: (slug) =>
          Effect.succeed(
            slug === trackingForm.slug
              ? Option.some(trackingForm)
              : Option.none()
          ),
        get: () => Effect.die("unused"),
        subscribe: () => Effect.die("unused"),
        update: () => Effect.die("unused"),
      }),
      makeScriptedDns({ defaultMxForUnsetDomains: true }),
      signedTokensLayer(TEST_ENCRYPTION_KEYS),
      signupPageCacheLayer()
    );

    const app = HttpRouter.toWebHandler(
      Layer.mergeAll(
        SignupRoutes.pipe(HttpRouter.provideRequest(ports)),
        SecurityHeadersMiddleware
      ),
      { disableLogger: true }
    );

    try {
      const errorRes = await app.handler(
        new Request(
          "https://pages.mailquilt.test/subscribe/tracking-preserve",
          {
            body: new URLSearchParams({
              email: "ada@example.com",
              [HCAPTCHA_RESPONSE_FIELD]: "bad-token",
              tracking_opt_in: "true",
            }).toString(),
            headers: { "content-type": "application/x-www-form-urlencoded" },
            method: "POST",
          }
        )
      );

      assert.strictEqual(errorRes.status, 400);
      assert.match(
        await errorRes.text(),
        /<input[^>]*id="signup-tracking-opt-in"[^>]*checked=""/u
      );

      const typoRes = await app.handler(
        new Request(
          "https://pages.mailquilt.test/subscribe/tracking-preserve",
          {
            body: new URLSearchParams({
              email: "ada@gmial.com",
              tracking_opt_in: "true",
            }).toString(),
            headers: { "content-type": "application/x-www-form-urlencoded" },
            method: "POST",
          }
        )
      );

      assert.strictEqual(typoRes.status, 200);
      assert.match(
        await typoRes.text(),
        /<input[^>]*id="signup-tracking-opt-in"[^>]*checked=""/u
      );
    } finally {
      await app.dispose();
    }
  });

  it("rate-limits uncached random slug GET floods per IP while serving cached slugs and ?submitted=1 with zero DB loads", async () => {
    let findCalls = 0;

    const ports = Layer.mergeAll(
      authConfigLayer({
        appUrl: "https://app.mailquilt.test",
        clientIpHeader: Option.some("x-real-ip"),
        secret: Redacted.make(
          "test-secret-that-is-at-least-32-characters-long"
        ),
      }),
      Layer.succeed(AbuseContact, { email: Option.none() }),
      Layer.succeed(DeploymentMode, { hosted: false }),
      Layer.mock(BillingAccounts, {}),
      Layer.mock(Queue, { enqueue: () => Effect.void }),
      Layer.succeed(RateLimiter, makeInMemoryRateLimiter()),
      Layer.succeed(SignupForms, {
        findPublishedBySlug: (slug) =>
          Effect.sync(() => {
            findCalls += 1;

            return slug === PUBLISHED_FORM.slug
              ? Option.some(PUBLISHED_FORM)
              : Option.none();
          }),
        get: () => Effect.die("unused"),
        subscribe: () => Effect.die("unused"),
        update: () => Effect.die("unused"),
      }),
      HoneypotCaptchaLive,
      signedTokensLayer(TEST_ENCRYPTION_KEYS),
      signupPageCacheLayer({ maxEntries: 4, maxNotFoundEntries: 4 }),
      makeScriptedDns()
    );

    const app = HttpRouter.toWebHandler(
      Layer.mergeAll(
        SignupRoutes.pipe(HttpRouter.provideRequest(ports)),
        SecurityHeadersMiddleware
      ),
      { disableLogger: true }
    );

    try {
      const attackerHeaders = { "x-real-ip": "203.0.113.55" };

      const warmLive = await app.handler(
        new Request("https://pages.mailquilt.test/subscribe/acme-weekly", {
          headers: attackerHeaders,
        })
      );

      assert.strictEqual(warmLive.status, 200);
      assert.strictEqual(findCalls, 1);

      const missResponses = await Promise.all(
        Array.from({ length: 59 }, (_, index) =>
          app.handler(
            new Request(
              `https://pages.mailquilt.test/subscribe/random-missing-${index}`,
              { headers: attackerHeaders }
            )
          )
        )
      );

      for (const res of missResponses) {
        assert.strictEqual(res.status, 404);
      }

      assert.strictEqual(findCalls, 60);

      const throttled = await app.handler(
        new Request(
          "https://pages.mailquilt.test/subscribe/random-missing-60",
          {
            headers: attackerHeaders,
          }
        )
      );

      assert.strictEqual(throttled.status, 429);
      assert.isNotNull(throttled.headers.get("retry-after"));
      assert.strictEqual(findCalls, 60);

      const cachedSubmitted = await app.handler(
        new Request(
          "https://pages.mailquilt.test/subscribe/acme-weekly?submitted=1",
          { headers: attackerHeaders }
        )
      );

      assert.strictEqual(cachedSubmitted.status, 200);
      assert.strictEqual(
        cachedSubmitted.headers.get("cache-control"),
        "no-store"
      );
      assert.strictEqual(findCalls, 60);
    } finally {
      await app.dispose();
    }
  });
});
