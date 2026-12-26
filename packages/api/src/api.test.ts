import { assert, describe, it } from "@effect/vitest";
import { PublicPagesUrl, PublicUrl } from "@repo/core";
import { EMAIL_LOGO_PATH } from "@repo/domain";
import { Effect, Layer } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";

import {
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
});
