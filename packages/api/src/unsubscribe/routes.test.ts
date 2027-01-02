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
import {
  CampaignIdSchema,
  ContactIdSchema,
  OrganizationIdSchema,
} from "@repo/domain";
import { Effect, Layer, Option, Redacted } from "effect";
import { HttpRouter } from "effect/http";

import { API_ROUTER_CONFIG } from "../api.ts";
import { AuthConfig } from "../auth/config.ts";
import { SecurityHeadersMiddleware } from "../security-headers.ts";
import { UnsubscribeRoutes } from "./routes.ts";

const APP_URL = "https://app.example";

const SIGNING_KEYS = Redacted.make(
  `1:${Buffer.alloc(32, 5).toString("base64")}`
);

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");

const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");

const assertRateLimitedHeaders = (headers: Headers, label: string) => {
  assert.strictEqual(headers.get("cache-control"), "no-store", label);
  assert.strictEqual(headers.get("referrer-policy"), "no-referrer", label);
  assert.strictEqual(headers.get("x-robots-tag"), "noindex", label);
  assert.strictEqual(headers.get("x-content-type-options"), "nosniff", label);
  assert.strictEqual(headers.get("x-frame-options"), "DENY", label);
  assert.isDefined(headers.get("retry-after"), label);
  assert.isAbove(Number(headers.get("retry-after")), 0, label);
};

describe("POST /unsubscribe and /unsubscribe/all rate limiting", () => {
  it.effect(
    "enforces per-token limit (10/min) on one-click POST /unsubscribe while preserving 200 responses before exhaustion",
    () =>
      Effect.gen(function* verifyTokenRateLimit() {
        const tokensLayer = signedTokensLayer(SIGNING_KEYS);
        const limiter = makeInMemoryRateLimiter();

        const token = yield* Effect.gen(function* sign() {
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
          Layer.mock(Preferences, {}),
          Layer.mock(Unsubscribes, {
            optOut: () =>
              Effect.succeed({
                action: "opt-out" as const,
                changed: false,
                found: true as const,
              }),
            unsubscribe: () =>
              Effect.succeed({
                action: "list-unsubscribe" as const,
                changed: false,
                found: true as const,
              }),
          })
        );

        const routes = Layer.mergeAll(
          UnsubscribeRoutes,
          SecurityHeadersMiddleware
        );

        const ctx = yield* Layer.build(deps);

        const { dispose, handler } = HttpRouter.toWebHandler(routes, {
          routerConfig: API_ROUTER_CONFIG,
        });

        try {
          for (let attempt = 1; attempt <= 10; attempt += 1) {
            const response = yield* Effect.promise(() =>
              handler(
                new Request(
                  `${APP_URL}/unsubscribe?token=${encodeURIComponent(token)}`,
                  {
                    body: "List-Unsubscribe=One-Click",
                    headers: {
                      "content-type": "application/x-www-form-urlencoded",
                      "x-real-ip": "203.0.113.10",
                    },
                    method: "POST",
                  }
                ),
                ctx
              )
            );

            assert.strictEqual(response.status, 200, `attempt ${attempt}`);
          }

          const blockedOneClick = yield* Effect.promise(() =>
            handler(
              new Request(
                `${APP_URL}/unsubscribe?token=${encodeURIComponent(token)}`,
                {
                  body: "List-Unsubscribe=One-Click",
                  headers: {
                    "content-type": "application/x-www-form-urlencoded",
                    "x-real-ip": "203.0.113.11",
                  },
                  method: "POST",
                }
              ),
              ctx
            )
          );

          assert.strictEqual(blockedOneClick.status, 429);
          assertRateLimitedHeaders(
            blockedOneClick.headers,
            "one-click POST /unsubscribe"
          );

          const blockedStopAllHtml = yield* Effect.promise(() =>
            handler(
              new Request(
                `${APP_URL}/unsubscribe/all?token=${encodeURIComponent(token)}`,
                {
                  body: "from=page",
                  headers: {
                    "content-type": "application/x-www-form-urlencoded",
                    "x-real-ip": "203.0.113.12",
                  },
                  method: "POST",
                }
              ),
              ctx
            )
          );

          assert.strictEqual(blockedStopAllHtml.status, 429);
          assertRateLimitedHeaders(
            blockedStopAllHtml.headers,
            "HTML POST /unsubscribe/all"
          );
          assert.include(
            blockedStopAllHtml.headers.get("content-type") ?? "",
            "text/html"
          );
        } finally {
          yield* Effect.promise(() => dispose());
        }
      })
  );

  it.effect(
    "enforces per-IP limit (30/min) across distinct tokens on POST /unsubscribe and POST /unsubscribe/all",
    () =>
      Effect.gen(function* verifyIpRateLimit() {
        const tokensLayer = signedTokensLayer(SIGNING_KEYS);
        const limiter = makeInMemoryRateLimiter();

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
          Layer.mock(Preferences, {}),
          Layer.mock(Unsubscribes, {
            optOut: () =>
              Effect.succeed({
                action: "opt-out" as const,
                changed: false,
                found: true as const,
              }),
            unsubscribe: () =>
              Effect.succeed({
                action: "list-unsubscribe" as const,
                changed: false,
                found: true as const,
              }),
          })
        );

        const routes = Layer.mergeAll(
          UnsubscribeRoutes,
          SecurityHeadersMiddleware
        );

        const ctx = yield* Layer.build(deps);

        const { dispose, handler } = HttpRouter.toWebHandler(routes, {
          routerConfig: API_ROUTER_CONFIG,
        });

        try {
          for (let idx = 1; idx <= 30; idx += 1) {
            const path = idx % 2 === 0 ? "/unsubscribe/all" : "/unsubscribe";

            const response = yield* Effect.promise(() =>
              handler(
                new Request(`${APP_URL}${path}?token=token-${idx}`, {
                  body: "List-Unsubscribe=One-Click",
                  headers: {
                    "content-type": "application/x-www-form-urlencoded",
                    "x-real-ip": "198.51.100.42",
                  },
                  method: "POST",
                }),
                ctx
              )
            );

            assert.strictEqual(response.status, 404, `ip attempt ${idx}`);
          }

          const blockedByIp = yield* Effect.promise(() =>
            handler(
              new Request(`${APP_URL}/unsubscribe/all?token=token-31`, {
                body: "List-Unsubscribe=One-Click",
                headers: {
                  "content-type": "application/x-www-form-urlencoded",
                  "x-real-ip": "198.51.100.42",
                },
                method: "POST",
              }),
              ctx
            )
          );

          assert.strictEqual(blockedByIp.status, 429);
          assertRateLimitedHeaders(
            blockedByIp.headers,
            "per-IP POST /unsubscribe/all"
          );
        } finally {
          yield* Effect.promise(() => dispose());
        }
      })
  );
});
