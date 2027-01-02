import { assert, describe, it } from "@effect/vitest";
import { Organizations, PublicPagesUrl, PublicUrl } from "@repo/core";
import {
  AutomationDraftSchema,
  CampaignDraft,
  CampaignUpdateDraft,
  EMAIL_LOGO_PATH,
  MAX_AUTOMATION_DRAFT_BYTES,
  OrganizationIdSchema,
} from "@repo/domain";
import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import {
  ApiBodySizeMiddleware,
  AppOriginIsolationMiddleware,
  OriginIsolationMiddleware,
} from "./api.ts";
import { API_CSP } from "./security-headers.ts";

const APP_ORIGIN = "https://app.mailquilt.example";
const PAGES_ORIGIN = "https://pages.mailquilt.example";
const TRACK_ORIGIN = "https://track.customer.example";

const makeTestRoutes = (middleware: typeof OriginIsolationMiddleware) =>
  HttpRouter.add(
    "GET",
    "/*",
    HttpServerResponse.text("ok", { status: 200 })
  ).pipe(Layer.provide(middleware));

const separateOriginsLayer = Layer.mergeAll(
  Layer.succeed(PublicUrl, { origin: APP_ORIGIN }),
  Layer.succeed(PublicPagesUrl, {
    origin: PAGES_ORIGIN,
    separateDomain: true,
  })
);

const sameOriginLayer = Layer.mergeAll(
  Layer.succeed(PublicUrl, { origin: APP_ORIGIN }),
  Layer.succeed(PublicPagesUrl, {
    origin: APP_ORIGIN,
    separateDomain: false,
  })
);

describe("OriginIsolationMiddleware and AppOriginIsolationMiddleware", () => {
  it.effect(
    "enforces separate-domain host isolation across shared static assets, public pages, tracking, internal routes, and app routes",
    () =>
      Effect.gen(function* verifyOriginIsolation() {
        const { dispose, handler } = HttpRouter.toWebHandler(
          makeTestRoutes(OriginIsolationMiddleware).pipe(
            Layer.provide(separateOriginsLayer)
          )
        );

        try {
          const check = (origin: string, path: string) =>
            Effect.promise(() => handler(new Request(`${origin}${path}`)));

          const sharedStaticPaths = [
            "/public-pages.css",
            "/favicon.svg",
            EMAIL_LOGO_PATH,
            "/public-pages.0123456789ab.css",
            "/public-signup-typo.abcdef012345.js",
            "/public-signup-altcha.abcdef012345.js",
            "/public-signup-hcaptcha.abcdef012345.js",
          ];

          for (const path of sharedStaticPaths) {
            assert.strictEqual((yield* check(APP_ORIGIN, path)).status, 200);
            assert.strictEqual((yield* check(PAGES_ORIGIN, path)).status, 200);
            assert.strictEqual((yield* check(TRACK_ORIGIN, path)).status, 404);
          }

          const nonMatchingStaticPaths = [
            "/public-pages.short.css",
            "/public-pages.zzzzzzzzzzzz.css",
            "/public-signup-typo.nothex123456.js",
            "/public-signup-altcha.nothex123456.js",
            "/public-signup-hcaptcha.nothex123456.js",
            "/assets/app.js",
          ];

          for (const path of nonMatchingStaticPaths) {
            assert.strictEqual((yield* check(APP_ORIGIN, path)).status, 200);
            assert.strictEqual((yield* check(PAGES_ORIGIN, path)).status, 404);
          }

          const publicPagesPaths = [
            "/unsubscribe",
            "/onboarding-unsubscribe",
            "/preferences",
            "/confirm",
            "/subscribe/news",
            "/proof/token-123",
            "/report/token-123",
            "/legal/privacy",
            "/abuse",
            "/images/org_1/img_1",
          ];

          for (const path of publicPagesPaths) {
            assert.strictEqual((yield* check(PAGES_ORIGIN, path)).status, 200);
            const appRes = yield* check(APP_ORIGIN, path);
            assert.strictEqual(appRes.status, 404);

            if (path !== "/images/org_1/img_1") {
              assert.strictEqual(
                appRes.headers.get("cache-control"),
                "no-store"
              );
              assert.strictEqual(
                appRes.headers.get("referrer-policy"),
                "no-referrer"
              );
              assert.strictEqual(
                appRes.headers.get("content-security-policy"),
                API_CSP
              );
            }
          }

          for (const path of [
            "/health",
            "/api/internal/tls-allow",
            "/api/internal/metrics",
          ]) {
            assert.strictEqual((yield* check(APP_ORIGIN, path)).status, 200);
            assert.strictEqual((yield* check(TRACK_ORIGIN, path)).status, 200);
            assert.strictEqual((yield* check(PAGES_ORIGIN, path)).status, 404);
          }

          assert.strictEqual((yield* check(PAGES_ORIGIN, "/t/o")).status, 200);
          assert.strictEqual((yield* check(TRACK_ORIGIN, "/t/c")).status, 200);
          const trackingOnApp = yield* check(APP_ORIGIN, "/t/o");
          assert.strictEqual(trackingOnApp.status, 404);
          assert.strictEqual(
            trackingOnApp.headers.get("cache-control"),
            "no-store"
          );

          assert.strictEqual(
            (yield* check(APP_ORIGIN, "/api/organizations")).status,
            200
          );
          assert.strictEqual(
            (yield* check(PAGES_ORIGIN, "/api/organizations")).status,
            404
          );
        } finally {
          yield* Effect.promise(() => dispose());
        }
      })
  );

  it.effect(
    "rejects unsafe request targets with token-safe 404 headers on both middlewares even when same-domain",
    () =>
      Effect.gen(function* verifyUnsafeTargets() {
        const originHandler = HttpRouter.toWebHandler(
          makeTestRoutes(OriginIsolationMiddleware).pipe(
            Layer.provide(sameOriginLayer)
          )
        );

        const appHandler = HttpRouter.toWebHandler(
          makeTestRoutes(AppOriginIsolationMiddleware).pipe(
            Layer.provide(sameOriginLayer)
          )
        );

        try {
          for (const { handler } of [originHandler, appHandler]) {
            const safeRes = yield* Effect.promise(() =>
              handler(new Request(`${APP_ORIGIN}/dashboard`))
            );

            assert.strictEqual(safeRes.status, 200);

            for (const unsafeUrl of [
              `${APP_ORIGIN}/api/foo%2fbar`,
              `${APP_ORIGIN}/api/foo;param=1`,
              `${APP_ORIGIN}/api/foo%5cbar`,
              `${APP_ORIGIN}/api/foo%00bar`,
            ]) {
              const res = yield* Effect.promise(() =>
                handler(new Request(unsafeUrl))
              );

              assert.strictEqual(res.status, 404, unsafeUrl);
              assert.strictEqual(res.headers.get("cache-control"), "no-store");
              assert.strictEqual(
                res.headers.get("referrer-policy"),
                "no-referrer"
              );
              assert.strictEqual(
                res.headers.get("content-security-policy"),
                API_CSP
              );
              assert.strictEqual(res.headers.get("x-robots-tag"), "noindex");
            }
          }
        } finally {
          yield* Effect.promise(() => originHandler.dispose());
          yield* Effect.promise(() => appHandler.dispose());
        }
      })
  );

  it.effect(
    "AppOriginIsolationMiddleware allows only APP_URL host when PUBLIC_PAGES_URL is a separate domain",
    () =>
      Effect.gen(function* verifyAppOriginIsolation() {
        const { dispose, handler } = HttpRouter.toWebHandler(
          makeTestRoutes(AppOriginIsolationMiddleware).pipe(
            Layer.provide(separateOriginsLayer)
          )
        );

        try {
          const appRes = yield* Effect.promise(() =>
            handler(new Request(`${APP_ORIGIN}/assets/index.js`))
          );

          const pagesRes = yield* Effect.promise(() =>
            handler(new Request(`${PAGES_ORIGIN}/assets/index.js`))
          );

          const otherRes = yield* Effect.promise(() =>
            handler(new Request(`${TRACK_ORIGIN}/dashboard`))
          );

          assert.strictEqual(appRes.status, 200);
          assert.strictEqual(pagesRes.status, 404);
          assert.strictEqual(otherRes.status, 404);
        } finally {
          yield* Effect.promise(() => dispose());
        }
      })
  );

  it.effect(
    "serves shared public static assets on a verified custom public_pages_domain while blocking dashboard SPA, /assets, legal, abuse, and inactive domains",
    () =>
      Effect.gen(function* verifyCustomPublicPagesStaticAndSpaIsolation() {
        const customOrgId = OrganizationIdSchema.make(
          "org_01h455vb4pex5vsknk084sn02q"
        );

        const orgsLayer = Layer.succeed(Organizations, {
          addressCheckSettings: Effect.die("unused"),
          create: () => Effect.die("unused"),
          current: Effect.die("unused"),
          isSuspended: Effect.succeed(false),
          isVerifiedTrackingDomainAllowed: () => Effect.succeed(false),
          listAll: Effect.die("unused"),
          listFor: () => Effect.die("unused"),
          lookupPublicPagesDomainHost: (hostname) => {
            if (hostname === "pages.brand.example") {
              return Effect.succeed({
                kind: "active" as const,
                organizationId: customOrgId,
              });
            }

            if (hostname === "suspended.brand.example") {
              return Effect.succeed({ kind: "inactive" as const });
            }

            return Effect.succeed({ kind: "none" as const });
          },
          ownerAlertTargetsForUser: () => Effect.die("unused"),
          ownerEmails: Effect.die("unused"),
          remove: Effect.die("unused"),
          roleOf: () => Effect.die("unused"),
          saveTrackingDomainCheck: () => Effect.die("unused"),
          sidebarCounts: Effect.die("unused"),
          suspend: () => Effect.die("unused"),
          trackingDomain: Effect.die("unused"),
          unsuspend: () => Effect.die("unused"),
          updateAddressCheckSettings: () => Effect.die("unused"),
          updateName: () => Effect.die("unused"),
          updateOnboardingGoal: () => Effect.die("unused"),
          updatePostalAddress: () => Effect.die("unused"),
          updateTrackingDomain: () => Effect.die("unused"),
        });

        const originHandler = HttpRouter.toWebHandler(
          makeTestRoutes(OriginIsolationMiddleware).pipe(
            Layer.provide(Layer.mergeAll(sameOriginLayer, orgsLayer))
          )
        );

        const appHandler = HttpRouter.toWebHandler(
          makeTestRoutes(AppOriginIsolationMiddleware).pipe(
            Layer.provide(Layer.mergeAll(sameOriginLayer, orgsLayer))
          )
        );

        try {
          for (const assetPath of [
            "/public-pages.css",
            "/public-pages.0123456789ab.css",
            "/public-signup-typo.abcdef012345.js",
            "/public-signup-altcha.abcdef012345.js",
            "/public-signup-hcaptcha.abcdef012345.js",
            "/favicon.svg",
            "/robots.txt",
            EMAIL_LOGO_PATH,
          ]) {
            const res = yield* Effect.promise(() =>
              originHandler.handler(
                new Request(`https://pages.brand.example${assetPath}`)
              )
            );

            assert.strictEqual(res.status, 200, assetPath);
          }

          const suspendedStatic = yield* Effect.promise(() =>
            originHandler.handler(
              new Request("https://suspended.brand.example/public-pages.css")
            )
          );

          assert.strictEqual(suspendedStatic.status, 404);
          assert.strictEqual(
            suspendedStatic.headers.get("cache-control"),
            "no-store"
          );

          for (const host of [
            "pages.brand.example",
            "suspended.brand.example",
          ]) {
            for (const path of ["/", "/sign-in", "/assets/index.js"]) {
              const res = yield* Effect.promise(() =>
                appHandler.handler(new Request(`https://${host}${path}`))
              );

              assert.strictEqual(res.status, 404, `${host}${path}`);
              assert.strictEqual(res.headers.get("cache-control"), "no-store");
              assert.strictEqual(
                res.headers.get("referrer-policy"),
                "no-referrer"
              );
              assert.strictEqual(
                res.headers.get("content-security-policy"),
                API_CSP
              );
              assert.isNull(res.headers.get("set-cookie"));
            }
          }
        } finally {
          yield* Effect.promise(() => originHandler.dispose());
          yield* Effect.promise(() => appHandler.dispose());
        }
      })
  );
});

const ORG_ID = "org_01h455vb4pex5vsknk084sn02q";
const LIST_ID = "lst_01h455vb4pex5vsknk084sn02q";
const CAMPAIGN_ID = "cmp_01h455vb4pex5vsknk084sn02q";
const TEMPLATE_ID = "tpl_01h455vb4pex5vsknk084sn02q";
const AUTOMATION_ID = "aut_01h455vb4pex5vsknk084sn02q";

const makeVisualBody = (fillChar: string) => ({
  document: { padding: fillChar.repeat(512 * 1024 - 14) },
  html: `<p>${fillChar.repeat(256 * 1024 - 9)}</p>`,
});

const makeBodyReadRoutes = (method: "POST" | "PUT") =>
  HttpRouter.add(
    method,
    "/*",
    Effect.gen(function* readRequestBody() {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const body = yield* request.text;

      return HttpServerResponse.text(String(body.length), { status: 200 });
    })
  ).pipe(Layer.provide(ApiBodySizeMiddleware));

describe("ApiBodySizeMiddleware contract parity", () => {
  it.effect(
    "accepts maximum valid A/B content Campaign drafts and multi-step Automation drafts while preserving lower caps",
    () =>
      Effect.gen(function* verifyBodySizeParity() {
        const postHandler = HttpRouter.toWebHandler(makeBodyReadRoutes("POST"));
        const putHandler = HttpRouter.toWebHandler(makeBodyReadRoutes("PUT"));

        const send = (
          method: "POST" | "PUT",
          path: string,
          payload: string
        ) => {
          const { handler } = method === "POST" ? postHandler : putHandler;

          return Effect.promise(() =>
            handler(
              new Request(`${APP_ORIGIN}${path}`, {
                body: payload,
                headers: { "content-type": "application/json" },
                method,
              })
            )
          );
        };

        try {
          const primaryBody = makeVisualBody("a");
          const variantABody = makeVisualBody("a");
          const variantBBody = makeVisualBody("b");
          const variantCBody = makeVisualBody("c");

          const maxAbCampaignPayload = {
            abTest: {
              axis: "content" as const,
              variants: [
                {
                  ...variantABody,
                  format: "visual" as const,
                  id: "A" as const,
                  subject: "Variant A subject",
                },
                {
                  ...variantBBody,
                  format: "visual" as const,
                  id: "B" as const,
                  subject: "Variant B subject",
                },
                {
                  ...variantCBody,
                  format: "visual" as const,
                  id: "C" as const,
                  subject: "Variant C subject",
                },
              ],
            },
            ...primaryBody,
            format: "visual" as const,
            providerConnectionId: null,
            subject: "Variant A subject",
            trackClicks: true,
          };

          Schema.decodeUnknownSync(CampaignDraft)(maxAbCampaignPayload);
          Schema.decodeUnknownSync(CampaignUpdateDraft)(maxAbCampaignPayload);

          const abCampaignJson = JSON.stringify(maxAbCampaignPayload);
          assert.isAbove(abCampaignJson.length, 3 * 1024 * 1024);

          assert.strictEqual(
            (yield* send(
              "POST",
              `/api/organizations/${ORG_ID}/campaigns`,
              abCampaignJson
            )).status,
            200
          );
          assert.strictEqual(
            (yield* send(
              "PUT",
              `/api/organizations/${ORG_ID}/campaigns/${CAMPAIGN_ID}`,
              abCampaignJson
            )).status,
            200
          );

          const overMultilingualCap = JSON.stringify({
            padding: "x".repeat(8 * 1024 * 1024 + 1024),
          });

          assert.strictEqual(
            (yield* send(
              "POST",
              `/api/organizations/${ORG_ID}/campaigns`,
              overMultilingualCap
            )).status,
            413
          );
          assert.strictEqual(
            (yield* send(
              "PUT",
              `/api/organizations/${ORG_ID}/campaigns/${CAMPAIGN_ID}`,
              overMultilingualCap
            )).status,
            413
          );
          assert.strictEqual(
            (yield* send(
              "POST",
              `/api/organizations/${ORG_ID}/templates`,
              overMultilingualCap
            )).status,
            413
          );
          assert.strictEqual(
            (yield* send(
              "PUT",
              `/api/organizations/${ORG_ID}/templates/${TEMPLATE_ID}`,
              overMultilingualCap
            )).status,
            413
          );

          const makeAutomationSteps = (count: number) =>
            Array.from({ length: count }, (_, index) => {
              const visual = makeVisualBody(
                String.fromCodePoint(97 + (index % 26))
              );

              return {
                ...visual,
                format: "html" as const,
                fromEmail: "hello@acme.example",
                fromName: "Acme",
                id: `step_${index}`,
                kind: "send" as const,
                nextStepId: index + 1 < count ? `step_${index + 1}` : null,
                providerConnectionId: null,
                replyTo: null,
                subject: `Step ${index}`,
                text: null,
                trackClicks: true,
                trackOpens: true,
              };
            });

          const validAutomationPayload = {
            definition: {
              entryStepId: "step_0",
              steps: makeAutomationSteps(5),
              trigger: {
                kind: "list_joined" as const,
                listId: LIST_ID,
                reEntry: "once" as const,
              },
            },
            name: "Multi-step welcome series",
          };

          Schema.decodeUnknownSync(AutomationDraftSchema)(
            validAutomationPayload
          );

          const validAutomationJson = JSON.stringify(validAutomationPayload);
          assert.isAbove(validAutomationJson.length, 3 * 1024 * 1024);
          assert.isAtMost(
            validAutomationJson.length,
            MAX_AUTOMATION_DRAFT_BYTES
          );

          assert.strictEqual(
            (yield* send(
              "POST",
              `/api/organizations/${ORG_ID}/automations`,
              validAutomationJson
            )).status,
            200
          );
          assert.strictEqual(
            (yield* send(
              "PUT",
              `/api/organizations/${ORG_ID}/automations/${AUTOMATION_ID}`,
              validAutomationJson
            )).status,
            200
          );

          const oversizedAutomationPayload = {
            ...validAutomationPayload,
            definition: {
              ...validAutomationPayload.definition,
              steps: makeAutomationSteps(6),
            },
          };

          assert.throws(() =>
            Schema.decodeUnknownSync(AutomationDraftSchema)(
              oversizedAutomationPayload
            )
          );

          const oversizedAutomationJson = JSON.stringify(
            oversizedAutomationPayload
          );

          assert.isAbove(
            oversizedAutomationJson.length,
            MAX_AUTOMATION_DRAFT_BYTES
          );

          assert.strictEqual(
            (yield* send(
              "POST",
              `/api/organizations/${ORG_ID}/automations`,
              oversizedAutomationJson
            )).status,
            413
          );

          const overOneMib = JSON.stringify({
            padding: "x".repeat(1024 * 1024 + 1024),
          });

          const overSixtyFourKib = JSON.stringify({
            padding: "x".repeat(64 * 1024 + 1024),
          });

          assert.strictEqual(
            (yield* send(
              "POST",
              `/api/organizations/${ORG_ID}/templates`,
              overOneMib
            )).status,
            200
          );
          assert.strictEqual(
            (yield* send(
              "PUT",
              `/api/organizations/${ORG_ID}/templates/${TEMPLATE_ID}`,
              overOneMib
            )).status,
            200
          );
          assert.strictEqual(
            (yield* send(
              "POST",
              `/api/organizations/${ORG_ID}/templates/import`,
              overOneMib
            )).status,
            413
          );
          assert.strictEqual(
            (yield* send(
              "POST",
              `/api/organizations/${ORG_ID}/blocks`,
              overOneMib
            )).status,
            413
          );
          assert.strictEqual(
            (yield* send(
              "POST",
              `/api/organizations/${ORG_ID}/campaigns/${CAMPAIGN_ID}/preview`,
              overOneMib
            )).status,
            413
          );
          assert.strictEqual(
            (yield* send(
              "POST",
              `/api/organizations/${ORG_ID}/automations/${AUTOMATION_ID}/test-send`,
              overOneMib
            )).status,
            413
          );
          assert.strictEqual(
            (yield* send(
              "POST",
              `/api/organizations/${ORG_ID}/lists`,
              overSixtyFourKib
            )).status,
            413
          );
        } finally {
          yield* Effect.promise(() => postHandler.dispose());
          yield* Effect.promise(() => putHandler.dispose());
        }
      })
  );
});
