import { assert, describe, it } from "@effect/vitest";
import {
  AbuseContact,
  ApiKeys,
  BillingAccounts,
  BillingProvider,
  Confirmations,
  ConsentManager,
  DeliveryFeedback,
  DeploymentMode,
  HoneypotCaptchaLive,
  IncomingWebhooks,
  MailgunProvider,
  OnboardingEmails,
  Organizations,
  LettermintProvider,
  PostmarkProvider,
  Preferences,
  ProviderConnections,
  ProviderSetupSessions,
  Queue,
  RateLimiter,
  SendGridProvider,
  SesNotifications,
  SignedTokens,
  signedTokensLayer,
  SignupForms,
  SystemMailer,
  Unsubscribes,
} from "@repo/core";
import type { TokenPurpose } from "@repo/core";
import {
  IncomingWebhookIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
} from "@repo/domain";
import { Effect, Layer, Option, Redacted } from "effect";
import { HttpRouter } from "effect/http";
import { Dns } from "effect/net";

import { API_ROUTER_CONFIG } from "./api.ts";
import { AuthConfig } from "./auth/config.ts";
import { ConfirmRoutes } from "./confirm/routes.ts";
import { OnboardingUnsubscribeRoutes } from "./onboarding-unsubscribe/routes.ts";
import { PreferencesRoutes } from "./preferences/routes.ts";
import {
  API_CSP,
  DEFAULT_REFERRER_POLICY,
  SecurityHeadersMiddleware,
} from "./security-headers.ts";
import { SignupRoutes } from "./signup/routes.ts";
import { UnsubscribeRoutes } from "./unsubscribe/routes.ts";
import { ConsentManagerWithdrawalRoutes } from "./webhooks/consent-manager.ts";
import { CreemWebhookRoutes } from "./webhooks/creem.ts";
import { IncomingWebhookIngestionRoutes } from "./webhooks/incoming.ts";
import { MailgunWebhookRoutes } from "./webhooks/mailgun.ts";
import { PostmarkWebhookRoutes } from "./webhooks/postmark.ts";
import { SendGridWebhookRoutes } from "./webhooks/sendgrid.ts";
import { SesWebhookRoutes } from "./webhooks/ses.ts";
import { SmtpWebhookRoutes } from "./webhooks/smtp.ts";

const APP_URL = "https://app.example";

const SIGNING_KEYS = Redacted.make(
  `1:${Buffer.alloc(32, 7).toString("base64")}`
);

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const CONN_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const WEBHOOK_ID = IncomingWebhookIdSchema.make(
  "whk_01h455vb4pex5vsknk084sn02q"
);

const dieDb = () => Effect.die(new Error("database unavailable"));

const assertPublicErrorSecurityHeaders = (headers: Headers, label: string) => {
  assert.strictEqual(headers.get("cache-control"), "no-store", label);
  assert.strictEqual(headers.get("referrer-policy"), "no-referrer", label);
  assert.strictEqual(headers.get("x-robots-tag"), "noindex", label);
  assert.strictEqual(headers.get("x-content-type-options"), "nosniff", label);
  assert.strictEqual(headers.get("x-frame-options"), "DENY", label);
  assert.deepStrictEqual(headers.getSetCookie(), [], label);

  const csp = headers.get("content-security-policy") ?? "";

  assert.include(csp, "default-src 'none'", label);
  assert.include(csp, "frame-ancestors 'none'", label);
};

const assertWebhook500SecurityHeaders = (
  headers: Headers,
  label: string,
  options: { readonly strictCacheAndReferrer: boolean }
) => {
  assert.strictEqual(headers.get("content-security-policy"), API_CSP, label);
  assert.strictEqual(headers.get("x-content-type-options"), "nosniff", label);
  assert.strictEqual(headers.get("x-frame-options"), "DENY", label);
  assert.deepStrictEqual(headers.getSetCookie(), [], label);

  if (options.strictCacheAndReferrer) {
    assert.strictEqual(headers.get("cache-control"), "no-store", label);
    assert.strictEqual(headers.get("referrer-policy"), "no-referrer", label);
  } else {
    assert.strictEqual(
      headers.get("referrer-policy"),
      DEFAULT_REFERRER_POLICY,
      label
    );
  }
};

describe("public-page and webhook catchDefect 500 security headers", () => {
  it.effect(
    "emits no-store, no-referrer, and strict CSP headers on 500 defects across all public-page routes",
    () =>
      Effect.gen(function* verifyPublicPageDefects() {
        const deps = Layer.mergeAll(
          Layer.succeed(DeploymentMode, { hosted: true }),
          Layer.succeed(AbuseContact, { email: Option.none() }),
          Layer.succeed(AuthConfig, {
            appUrl: APP_URL,
            clientIpHeader: Option.none(),
            secret: Redacted.make("test-auth-secret-at-least-32-chars!!"),
            socialProviders: {
              github: Option.none(),
              google: Option.none(),
            },
          }),
          HoneypotCaptchaLive,
          Layer.mock(Confirmations, {}),
          Layer.mock(Dns.Dns, {}),
          Layer.mock(Preferences, {}),
          Layer.mock(Queue, {}),
          Layer.mock(RateLimiter, {
            consume: () =>
              Effect.succeed({
                allowed: true,
                limit: 30,
                remaining: 29,
                resetSeconds: 60,
              }),
          }),
          Layer.mock(Unsubscribes, {}),
          Layer.mock(SignedTokens, {
            verify: () => Effect.die(new Error("token verifier crashed")),
          }),
          Layer.mock(OnboardingEmails, {
            getPreference: () => Effect.die(new Error("db crashed")),
          }),
          Layer.mock(SignupForms, {
            findPublishedBySlug: () => Effect.die(new Error("signup db down")),
          })
        );

        const routes = Layer.mergeAll(
          ConfirmRoutes,
          UnsubscribeRoutes,
          PreferencesRoutes,
          OnboardingUnsubscribeRoutes,
          SignupRoutes,
          SecurityHeadersMiddleware
        );

        const ctx = yield* Layer.build(deps);

        const { dispose, handler } = HttpRouter.toWebHandler(routes, {
          routerConfig: API_ROUTER_CONFIG,
        });

        try {
          const requests: readonly (readonly [string, Request])[] = [
            [
              "GET /confirm",
              new Request(`${APP_URL}/confirm?token=valid-shape`),
            ],
            [
              "POST /confirm",
              new Request(`${APP_URL}/confirm?token=valid-shape`, {
                body: "from=page",
                headers: {
                  "content-type": "application/x-www-form-urlencoded",
                },
                method: "POST",
              }),
            ],
            [
              "GET /unsubscribe",
              new Request(`${APP_URL}/unsubscribe?token=valid-shape`),
            ],
            [
              "POST /unsubscribe (one-click)",
              new Request(`${APP_URL}/unsubscribe?token=valid-shape`, {
                body: "List-Unsubscribe=One-Click",
                headers: {
                  "content-type": "application/x-www-form-urlencoded",
                },
                method: "POST",
              }),
            ],
            [
              "GET /preferences",
              new Request(`${APP_URL}/preferences?token=valid-shape`),
            ],
            [
              "GET /onboarding-unsubscribe",
              new Request(
                `${APP_URL}/onboarding-unsubscribe?token=valid-shape`
              ),
            ],
            [
              "POST /onboarding-unsubscribe",
              new Request(
                `${APP_URL}/onboarding-unsubscribe?token=valid-shape`,
                {
                  body: "from=page",
                  headers: {
                    "content-type": "application/x-www-form-urlencoded",
                  },
                  method: "POST",
                }
              ),
            ],
            ["GET /subscribe/:slug", new Request(`${APP_URL}/subscribe/news`)],
          ];

          for (const [label, request] of requests) {
            const response = yield* Effect.promise(() => handler(request, ctx));

            assert.strictEqual(response.status, 500, label);
            assertPublicErrorSecurityHeaders(response.headers, label);
          }
        } finally {
          yield* Effect.promise(() => dispose());
        }
      })
  );

  it.effect(
    "emits strict security headers on 500 defects across all webhook routes",
    () =>
      Effect.gen(function* verifyWebhookDefects() {
        const tokensLayer = signedTokensLayer(SIGNING_KEYS);

        const signToken = (purpose: TokenPurpose, payload: string) =>
          Effect.gen(function* signOne() {
            const tokens = yield* SignedTokens;

            return yield* tokens.sign(purpose, payload);
          }).pipe(Effect.provide(tokensLayer));

        const sesToken = yield* signToken(
          "ses-notifications",
          `${ORG_ID}.${CONN_ID}`
        );

        const mailgunToken = yield* signToken(
          "mailgun-notifications",
          `${ORG_ID}.${CONN_ID}`
        );

        const postmarkToken = yield* signToken(
          "postmark-notifications",
          `${ORG_ID}.${CONN_ID}`
        );

        const sendgridToken = yield* signToken(
          "sendgrid-notifications",
          `${ORG_ID}.${CONN_ID}`
        );

        const smtpToken = yield* signToken(
          "smtp-notifications",
          `${ORG_ID}.${CONN_ID}`
        );

        const incomingToken = yield* signToken(
          "incoming-webhook",
          `${ORG_ID}.${WEBHOOK_ID}`
        );

        const deps = Layer.mergeAll(
          tokensLayer,
          Layer.succeed(DeploymentMode, { hosted: true }),
          Layer.succeed(AuthConfig, {
            appUrl: APP_URL,
            clientIpHeader: Option.none(),
            secret: Redacted.make("test-auth-secret-at-least-32-chars!!"),
            socialProviders: {
              github: Option.none(),
              google: Option.none(),
            },
          }),
          Layer.mock(ApiKeys, {}),
          Layer.mock(BillingAccounts, {}),
          Layer.mock(ConsentManager, {
            openSecret: dieDb,
            withdraw: dieDb,
          }),
          Layer.mock(DeliveryFeedback, {}),
          Layer.mock(IncomingWebhooks, {}),
          Layer.mock(MailgunProvider, {}),
          Layer.mock(Organizations, {}),
          Layer.mock(LettermintProvider, {}),
          Layer.mock(PostmarkProvider, {}),
          Layer.mock(ProviderSetupSessions, {}),
          Layer.mock(Queue, {}),
          Layer.mock(SendGridProvider, {}),
          Layer.mock(SesNotifications, {}),
          Layer.mock(SystemMailer, {}),
          Layer.mock(BillingProvider, {
            configured: true,
            provider: "creem",
            verifyWebhookSignature: dieDb,
          }),
          Layer.mock(RateLimiter, {
            consume: dieDb,
          }),
          Layer.mock(ProviderConnections, {
            existsSesConnection: dieDb,
            withCredentials: dieDb,
            withSmtpWebhookSecret: dieDb,
            withWebhookAuth: dieDb,
          })
        );

        const routes = Layer.mergeAll(
          ConsentManagerWithdrawalRoutes,
          CreemWebhookRoutes,
          IncomingWebhookIngestionRoutes,
          MailgunWebhookRoutes,
          PostmarkWebhookRoutes,
          SendGridWebhookRoutes,
          SesWebhookRoutes,
          SmtpWebhookRoutes,
          SecurityHeadersMiddleware
        );

        const ctx = yield* Layer.build(deps);

        const { dispose, handler } = HttpRouter.toWebHandler(routes, {
          routerConfig: API_ROUTER_CONFIG,
        });

        try {
          const webhookCases: readonly {
            readonly label: string;
            readonly request: Request;
            readonly strictCacheAndReferrer: boolean;
          }[] = [
            {
              label:
                "POST /api/organizations/:organizationId/consent/withdrawals (HMAC)",
              request: new Request(
                `${APP_URL}/api/organizations/${ORG_ID}/consent/withdrawals`,
                {
                  body: JSON.stringify({ email: "ada@example.com" }),
                  headers: {
                    "content-type": "application/json",
                    "x-mailquilt-signature": `v1=${"0".repeat(64)}`,
                    "x-mailquilt-timestamp": "1735689600",
                  },
                  method: "POST",
                }
              ),
              strictCacheAndReferrer: true,
            },
            {
              label: "POST /api/webhooks/creem",
              request: new Request(`${APP_URL}/api/webhooks/creem`, {
                body: "{}",
                headers: { "content-type": "application/json" },
                method: "POST",
              }),
              strictCacheAndReferrer: true,
            },
            {
              label: "POST /api/webhooks/incoming/:token",
              request: new Request(
                `${APP_URL}/api/webhooks/incoming/${encodeURIComponent(incomingToken)}`,
                {
                  body: "{}",
                  headers: { "content-type": "application/json" },
                  method: "POST",
                }
              ),
              strictCacheAndReferrer: true,
            },
            {
              label: "POST /api/webhooks/ses",
              request: new Request(
                `${APP_URL}/api/webhooks/ses?token=${encodeURIComponent(sesToken)}`,
                {
                  body: "{}",
                  headers: { "content-type": "text/plain" },
                  method: "POST",
                }
              ),
              strictCacheAndReferrer: false,
            },
            {
              label: "POST /api/webhooks/mailgun",
              request: new Request(
                `${APP_URL}/api/webhooks/mailgun?token=${encodeURIComponent(mailgunToken)}`,
                {
                  body: "{}",
                  headers: { "content-type": "application/json" },
                  method: "POST",
                }
              ),
              strictCacheAndReferrer: false,
            },
            {
              label: "POST /api/webhooks/postmark",
              request: new Request(
                `${APP_URL}/api/webhooks/postmark?token=${encodeURIComponent(postmarkToken)}`,
                {
                  body: "{}",
                  headers: { "content-type": "application/json" },
                  method: "POST",
                }
              ),
              strictCacheAndReferrer: false,
            },
            {
              label: "POST /api/webhooks/sendgrid",
              request: new Request(
                `${APP_URL}/api/webhooks/sendgrid?token=${encodeURIComponent(sendgridToken)}`,
                {
                  body: "[]",
                  headers: { "content-type": "application/json" },
                  method: "POST",
                }
              ),
              strictCacheAndReferrer: false,
            },
            {
              label: "POST /api/webhooks/smtp",
              request: new Request(
                `${APP_URL}/api/webhooks/smtp?token=${encodeURIComponent(smtpToken)}`,
                {
                  body: "{}",
                  headers: { "content-type": "application/json" },
                  method: "POST",
                }
              ),
              strictCacheAndReferrer: false,
            },
          ];

          for (const entry of webhookCases) {
            const response = yield* Effect.promise(() =>
              handler(entry.request, ctx)
            );

            assert.strictEqual(response.status, 500, entry.label);
            assertWebhook500SecurityHeaders(response.headers, entry.label, {
              strictCacheAndReferrer: entry.strictCacheAndReferrer,
            });
          }
        } finally {
          yield* Effect.promise(() => dispose());
        }
      })
  );
});
