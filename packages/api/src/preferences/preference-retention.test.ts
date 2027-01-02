import { assert, describe, it } from "@effect/vitest";
import {
  AbuseContact,
  DeploymentMode,
  makeInMemoryRateLimiter,
  Preferences,
  RateLimiter,
  SignedTokens,
  signedTokensLayer,
  Unsubscribes,
} from "@repo/core";
import type { ContactPreferences, UnsubscribePage } from "@repo/core";
import {
  CampaignIdSchema,
  ContactIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option, Redacted } from "effect";
import { HttpRouter } from "effect/http";

import { API_ROUTER_CONFIG } from "../api.ts";
import { AuthConfig } from "../auth/config.ts";
import { htmlPage } from "../public-pages/responses.ts";
import { SecurityHeadersMiddleware } from "../security-headers.ts";
import { confirmPage, snoozedPage } from "../unsubscribe/pages.ts";
import { UnsubscribeRoutes } from "../unsubscribe/routes.ts";
import { preferencesPage } from "./pages.ts";
import { PreferencesRoutes } from "./routes.ts";

const APP_URL = "https://app.example";
const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");
const LIST_A = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const LIST_B = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02r");
const FUTURE_SNOOZE = DateTime.makeUnsafe("2099-07-15T12:00:00.000Z");

const SIGNING_KEYS = Redacted.make(
  `1:${Buffer.alloc(32, 7).toString("base64")}`
);

const ACTIONS = {
  frequency: "/preferences/frequency?token=t",
  resumeSnooze: "/preferences/resume?token=t",
  snooze: "/preferences/snooze?token=t",
  stopAll: "/preferences/all?token=t",
  subscribe: "/preferences/subscribe?token=t",
  tracking: "/preferences/tracking?token=t",
  unsubscribe: "/preferences/unsubscribe?token=t",
};

const basePreferences = (overrides: Partial<ContactPreferences> = {}) =>
  ({
    brandLogoUrl: null,
    clickProfilingAllowed: false,
    email: "reader@example.test",
    emailFrequency: "all",
    grievanceOfficerContact: "mailto:privacy@fernhill.example",
    lists: [
      {
        description: "Weekly single-origin harvest notes and tasting guides.",
        id: LIST_A,
        name: "Weekly Roast",
        publicTopic: true,
        status: "subscribed",
      },
      {
        description: "Monthly equipment teardowns and brew recipes.",
        id: LIST_B,
        name: "Brew Lab",
        publicTopic: true,
        status: "not_subscribed",
      },
    ],
    openPixelAllowed: false,
    optedOut: false,
    organizationName: "Fernhill Coffee",
    preferenceCenterShowBrandLogo: false,
    preferenceCenterShowFrequency: true,
    privacyNoticeUrl: "https://fernhill.example/privacy",
    recipientLocale: "en",
    snoozePresetsDays: [7, 30, 60],
    snoozedUntil: null,
    trackingPrivacyProfile: "strict_default_off",
    ...overrides,
  }) satisfies ContactPreferences;

describe("Preference Center & Unsubscribe retention public pages", () => {
  it("renders Snooze presets, stacked Public Topics with descriptions, native radio frequency, stacked Privacy row, and trimmed recipient footer", () => {
    const html = preferencesPage(basePreferences(), ACTIONS, undefined, {
      hosted: true,
      showAbuseLink: true,
    });

    assert.include(html, "Need a break? Pause marketing emails");
    assert.include(html, "Pause 7 days");
    assert.include(html, "Pause 30 days");
    assert.include(html, "Pause 60 days");
    assert.include(html, "Weekly Roast");
    assert.include(
      html,
      "Weekly single-origin harvest notes and tasting guides."
    );
    assert.include(html, "Brew Lab");
    assert.include(html, "Not subscribed");
    assert.include(html, 'name="frequency"');
    assert.include(html, 'value="weekly"');
    assert.include(html, 'value="monthly"');
    assert.include(html, "mq-list-head");
    assert.include(html, "mq-list-desc");
    assert.include(html, 'href="https://fernhill.example/privacy"');
    assert.include(html, 'href="mailto:privacy@fernhill.example"');
    assert.include(html, 'href="/abuse"');
    assert.include(html, 'href="/legal/privacy"');
    assert.notInclude(html, 'href="/legal/terms"');
    assert.notInclude(html, 'href="/legal/acceptable-use"');
    assert.notInclude(html, 'href="/legal/dpa"');
    assert.notInclude(html, 'href="/legal/subprocessors"');
    assert.notInclude(html, "<script src=");
  });

  it("renders active Snooze banner with Resume and extend options, hides frequency when disabled, and shows Brand Kit logo when enabled", () => {
    const html = preferencesPage(
      basePreferences({
        brandLogoUrl: "https://cdn.fernhill.example/logo.png",
        preferenceCenterShowBrandLogo: true,
        preferenceCenterShowFrequency: false,
        snoozePresetsDays: [14, 90],
        snoozedUntil: FUTURE_SNOOZE,
      }),
      ACTIONS,
      { change: "snoozed" }
    );

    assert.include(html, "mq-snooze-banner");
    assert.include(html, "Resume emails now");
    assert.include(html, "+14 days");
    assert.include(html, "+90 days");
    assert.notInclude(html, 'name="frequency"');
    assert.include(html, 'class="mq-public-logo"');
    assert.include(html, 'src="https://cdn.fernhill.example/logo.png"');

    const optedOutHtml = preferencesPage(
      basePreferences({
        optedOut: true,
        snoozedUntil: FUTURE_SNOOZE,
      }),
      ACTIONS,
      { change: "snoozed" }
    );

    assert.notInclude(optedOutHtml, "Marketing emails are paused until");
  });

  it('isolates email and sender with <bdi dir="ltr"> on RTL Arabic pages', () => {
    const html = preferencesPage(
      basePreferences({ recipientLocale: "ar" }),
      ACTIONS
    );

    assert.include(html, '<html lang="ar" dir="rtl" data-theme="mailquilt">');
    assert.include(
      html,
      '<bdi class="mq-public-email" dir="ltr">reader@<wbr/>example.test</bdi>'
    );
    assert.include(html, '<bdi dir="ltr">Fernhill Coffee</bdi>');
  });

  it("scopes CSP img-src strictly to the validated Brand Kit logo origin only when rendered", () => {
    const withLogo = htmlPage("<!doctype html>", 200, {
      brandLogoUrl: "https://cdn.fernhill.example/assets/logo.png",
    });

    const withCustomDomainUploadedLogo = htmlPage("<!doctype html>", 200, {
      brandLogoUrl: "/images/org_01h455vb4pex5vsknk084sn02q/img_logo",
      operatorBaseUrl: "https://pages.mailquilt.test",
    });

    const withDefaultHostUploadedLogo = htmlPage("<!doctype html>", 200, {
      brandLogoUrl: "/images/org_01h455vb4pex5vsknk084sn02q/img_logo",
    });

    const withoutLogo = htmlPage("<!doctype html>", 200);

    const logoCsp = withLogo.headers["content-security-policy"] ?? "";

    const customDomainLogoCsp =
      withCustomDomainUploadedLogo.headers["content-security-policy"] ?? "";

    const defaultHostLogoCsp =
      withDefaultHostUploadedLogo.headers["content-security-policy"] ?? "";

    const plainCsp = withoutLogo.headers["content-security-policy"] ?? "";

    assert.include(logoCsp, "img-src 'self' https://cdn.fernhill.example");
    assert.include(
      customDomainLogoCsp,
      "img-src 'self' https://pages.mailquilt.test"
    );
    assert.include(defaultHostLogoCsp, "img-src 'self';");
    assert.include(plainCsp, "img-src 'self';");
  });

  it("renders calm 30-day Snooze card on /unsubscribe and renders snoozedPage confirmation", () => {
    const unsub: UnsubscribePage = {
      brandLogoUrl: null,
      email: "reader@example.test",
      grievanceOfficerContact: null,
      listNames: ["Weekly Roast"],
      optOutOnUnsubscribe: false,
      optedOut: false,
      organizationName: "Fernhill Coffee",
      preferencesPath: "/preferences?token=p",
      privacyNoticeUrl: null,
      recipientLocale: "en",
      snoozedUntil: null,
      subscribed: true,
    };

    const html = confirmPage(
      unsub,
      "/unsubscribe?token=t",
      "/unsubscribe/all?token=t",
      { hosted: false, showAbuseLink: false },
      "/unsubscribe/snooze?token=t"
    );

    assert.include(html, "Need a short break instead?");
    assert.include(html, "Pause emails for 30 days");
    assert.include(html, 'action="/unsubscribe/snooze?token=t"');
    assert.include(html, "mq-public-action");

    const done = snoozedPage(
      {
        ...unsub,
        snoozedUntil: FUTURE_SNOOZE,
      },
      FUTURE_SNOOZE
    );

    assert.include(done, "Marketing emails paused");
    assert.include(done, "Manage preferences");
  });

  it.effect(
    "handles POST /preferences/{snooze,resume,frequency} and POST /unsubscribe/snooze without altering RFC 8058 one-click POST",
    () =>
      Effect.gen(function* verifyRetentionRoutes() {
        const tokensLayer = signedTokensLayer(SIGNING_KEYS);
        const limiter = makeInMemoryRateLimiter();
        const calls: string[] = [];

        const prefToken = yield* Effect.gen(function* signPref() {
          const tokens = yield* SignedTokens;

          return yield* tokens.sign("preferences", `${ORG_ID}.${CONTACT_ID}`);
        }).pipe(Effect.provide(tokensLayer));

        const unsubToken = yield* Effect.gen(function* signUnsub() {
          const tokens = yield* SignedTokens;

          return yield* tokens.sign(
            "unsubscribe",
            `${ORG_ID}.${CAMPAIGN_ID}.${CONTACT_ID}`
          );
        }).pipe(Effect.provide(tokensLayer));

        const deps = Layer.mergeAll(
          tokensLayer,
          Layer.succeed(DeploymentMode, { hosted: false }),
          Layer.succeed(AbuseContact, { email: Option.none() }),
          Layer.succeed(AuthConfig, {
            appUrl: APP_URL,
            clientIpHeader: Option.some("x-real-ip"),
            secret: Redacted.make("test-auth-secret-at-least-32-chars!!"),
            socialProviders: { github: Option.none(), google: Option.none() },
          }),
          Layer.succeed(RateLimiter, limiter),
          Layer.mock(Preferences, {
            preferencesOf: () => Effect.succeed(Option.some(basePreferences())),
            resumeSnooze: () => {
              calls.push("resume");

              return Effect.succeed({ changed: true, found: true });
            },
            snooze: (_contactId, days, options) => {
              calls.push(`snooze:${days}:${options?.source ?? "unknown"}`);

              return Effect.succeed(
                Option.some({ changed: true, snoozedUntil: FUTURE_SNOOZE })
              );
            },
            updateEmailFrequency: (_contactId, frequency) => {
              calls.push(`frequency:${frequency}`);

              return Effect.succeed({ changed: true, found: true });
            },
          }),
          Layer.mock(Unsubscribes, {
            unsubscribe: () => {
              calls.push("one-click-unsub");

              return Effect.succeed({
                action: "list-unsubscribe" as const,
                changed: true,
                found: true as const,
              });
            },
            unsubscriptionOf: () =>
              Effect.succeed(
                Option.some({
                  email: "reader@example.test",
                  listNames: ["Weekly Roast"],
                  optOutOnUnsubscribe: false,
                  optedOut: false,
                  organizationName: "Fernhill Coffee",
                  recipientLocale: "en",
                  snoozedUntil: null,
                  subscribed: true,
                })
              ),
          })
        );

        const routes = Layer.mergeAll(
          PreferencesRoutes,
          UnsubscribeRoutes,
          SecurityHeadersMiddleware
        );

        const ctx = yield* Layer.build(deps);

        const { dispose, handler } = HttpRouter.toWebHandler(routes, {
          routerConfig: API_ROUTER_CONFIG,
        });

        try {
          const snoozeRes = yield* Effect.promise(() =>
            handler(
              new Request(
                `${APP_URL}/preferences/snooze?token=${encodeURIComponent(prefToken)}`,
                {
                  body: "days=30",
                  headers: {
                    "content-type": "application/x-www-form-urlencoded",
                  },
                  method: "POST",
                }
              ),
              ctx
            )
          );

          assert.strictEqual(snoozeRes.status, 303);
          assert.include(snoozeRes.headers.get("location") ?? "", "snoozed=1");

          const resumeRes = yield* Effect.promise(() =>
            handler(
              new Request(
                `${APP_URL}/preferences/resume?token=${encodeURIComponent(prefToken)}`,
                {
                  body: "",
                  headers: {
                    "content-type": "application/x-www-form-urlencoded",
                  },
                  method: "POST",
                }
              ),
              ctx
            )
          );

          assert.strictEqual(resumeRes.status, 303);
          assert.include(resumeRes.headers.get("location") ?? "", "resumed=1");

          const freqRes = yield* Effect.promise(() =>
            handler(
              new Request(
                `${APP_URL}/preferences/frequency?token=${encodeURIComponent(prefToken)}`,
                {
                  body: "frequency=weekly",
                  headers: {
                    "content-type": "application/x-www-form-urlencoded",
                  },
                  method: "POST",
                }
              ),
              ctx
            )
          );

          assert.strictEqual(freqRes.status, 303);
          assert.include(
            freqRes.headers.get("location") ?? "",
            "frequency=weekly"
          );

          const unsubSnoozeRes = yield* Effect.promise(() =>
            handler(
              new Request(
                `${APP_URL}/unsubscribe/snooze?token=${encodeURIComponent(unsubToken)}`,
                {
                  body: "from=page&days=90",
                  headers: {
                    "content-type": "application/x-www-form-urlencoded",
                  },
                  method: "POST",
                }
              ),
              ctx
            )
          );

          assert.strictEqual(unsubSnoozeRes.status, 303);
          assert.include(
            unsubSnoozeRes.headers.get("location") ?? "",
            "snoozed=1"
          );

          const oneClickRes = yield* Effect.promise(() =>
            handler(
              new Request(
                `${APP_URL}/unsubscribe?token=${encodeURIComponent(unsubToken)}`,
                {
                  body: "List-Unsubscribe=One-Click",
                  headers: {
                    "content-type": "application/x-www-form-urlencoded",
                  },
                  method: "POST",
                }
              ),
              ctx
            )
          );

          assert.strictEqual(oneClickRes.status, 200);
          assert.deepStrictEqual(calls, [
            "snooze:30:preferences",
            "resume",
            "frequency:weekly",
            "snooze:30:unsubscribe-link",
            "one-click-unsub",
          ]);
        } finally {
          yield* Effect.promise(() => dispose());
        }
      })
  );
});
