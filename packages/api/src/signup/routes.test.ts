import { assert, describe, it } from "@effect/vitest";
import {
  AbuseContact,
  BillingAccounts,
  Captcha,
  DeploymentMode,
  HoneypotCaptchaLive,
  Queue,
  RateLimiter,
  SignupForms,
} from "@repo/core";
import { makeScriptedDns } from "@repo/core/testing";
import {
  DEFAULT_ADDRESS_CHECK_SETTINGS,
  ListIdSchema,
  OrganizationIdSchema,
} from "@repo/domain";
import { Effect, Layer, Option, Redacted } from "effect";
import { HttpRouter } from "effect/http";

import { authConfigLayer } from "../auth/config.ts";
import { SecurityHeadersMiddleware } from "../security-headers.ts";
import { SignupRoutes } from "./routes.ts";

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
        challenge: { fieldName: "website", kind: "honeypot" as const },
        verify: () => Effect.succeed(false),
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
});
