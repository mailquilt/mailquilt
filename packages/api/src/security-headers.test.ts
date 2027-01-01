import { assert, describe, it } from "@effect/vitest";
import { Captcha, DeploymentMode } from "@repo/core";
import { ByteSize, Effect, Layer, Option, Redacted } from "effect";
import {
  HttpEffect,
  HttpIncomingMessage,
  HttpRouter,
  HttpServer,
  HttpServerError,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";

import { authConfigLayer } from "./auth/config.ts";
import { makeAuthRoutes } from "./auth/routes.ts";
import { signupCspFor } from "./public-pages/responses.ts";
import {
  API_CSP,
  buildDashboardCsp,
  DASHBOARD_CSP,
  DASHBOARD_THEME_SCRIPT_HASH,
  DEFAULT_REFERRER_POLICY,
  extractNormalizedPathname,
  extractRequestPathname,
  hasUnsafeRequest,
  hasUnsafeRequestTarget,
  HSTS_HEADER,
  SecurityHeadersMiddleware,
} from "./security-headers.ts";

const TestRoutes = Layer.mergeAll(
  HttpRouter.add(
    "GET",
    "/dashboard",
    HttpServerResponse.text("<html></html>", {
      contentType: "text/html; charset=utf-8",
    })
  ),
  HttpRouter.add(
    "GET",
    "/reset-password",
    HttpServerResponse.text("<html></html>", {
      contentType: "text/html; charset=utf-8",
      headers: {
        "cache-control": "no-cache",
      },
    })
  ),
  HttpRouter.add(
    "GET",
    "/invitations/accept",
    HttpServerResponse.text("<html></html>", {
      contentType: "text/html; charset=utf-8",
      headers: {
        "cache-control": "no-cache",
      },
    })
  ),
  HttpRouter.add(
    "GET",
    "/api/instance",
    HttpServerResponse.text("{}", { contentType: "application/json" })
  ),
  HttpRouter.add(
    "GET",
    "/unsubscribe",
    HttpServerResponse.text("<html></html>", {
      contentType: "text/html; charset=utf-8",
      headers: {
        "content-security-policy": "sandbox",
        "referrer-policy": "no-referrer",
      },
    })
  ),
  HttpRouter.add(
    "GET",
    "/api/bad-request",
    Effect.gen(function* badRequest() {
      const request = yield* HttpServerRequest.HttpServerRequest;

      return yield* new HttpServerError.HttpServerError({
        reason: new HttpServerError.RequestParseError({
          description: "Bad request",
          request,
        }),
      });
    })
  ),
  HttpRouter.add(
    "POST",
    "/api/too-large",
    Effect.gen(function* tooLarge() {
      const request = yield* HttpServerRequest.HttpServerRequest;

      yield* request.text.pipe(
        Effect.provideService(
          HttpIncomingMessage.MaxBodySize,
          ByteSize.bytes(4)
        )
      );

      return HttpServerResponse.empty({ status: 200 });
    })
  ),
  HttpRouter.add(
    "POST",
    "/unsubscribe",
    HttpServerResponse.text("Unsubscribed.")
  ),
  HttpRouter.add("GET", "/t/o", HttpServerResponse.empty({ status: 200 })),
  HttpRouter.add(
    "GET",
    "/images/org_1/img_1",
    HttpServerResponse.empty({ status: 304 })
  ),
  HttpRouter.add(
    "GET",
    "/archive/acme",
    HttpServerResponse.text("<html></html>", {
      contentType: "text/html; charset=utf-8",
    })
  ),
  HttpRouter.add(
    "GET",
    "/favicon.svg",
    HttpServerResponse.text("<svg/>", {
      contentType: "image/svg+xml; charset=utf-8",
    })
  ),
  HttpRouter.add(
    "GET",
    "/robots.txt",
    HttpServerResponse.text("User-agent: *\nAllow: /archive/\nDisallow: /\n", {
      contentType: "text/plain; charset=utf-8",
    })
  ),
  HttpRouter.add("GET", "/api/defect", Effect.die("unexpected boom")),
  SecurityHeadersMiddleware
).pipe(Layer.provide(HttpServer.layerServices));

const withRouter = <A>(
  run: (handler: (request: Request) => Promise<Response>) => Promise<A>
) =>
  Effect.acquireUseRelease(
    Effect.sync(() =>
      HttpRouter.toWebHandler(TestRoutes, { disableLogger: true })
    ),
    ({ handler }) => Effect.promise(() => run(handler)),
    ({ dispose }) => Effect.promise(() => dispose())
  );

const assertBaseHeaders = (response: Response, expectedCsp: string) => {
  assert.strictEqual(
    response.headers.get("content-security-policy"),
    expectedCsp
  );
  assert.include(
    response.headers.get("content-security-policy") ?? "",
    "frame-ancestors 'none'"
  );
  assert.strictEqual(response.headers.get("x-frame-options"), "DENY");
  assert.strictEqual(response.headers.get("x-content-type-options"), "nosniff");
  assert.strictEqual(
    response.headers.get("referrer-policy"),
    DEFAULT_REFERRER_POLICY
  );
};

const parseCspDirectives = (csp: string) =>
  new Map(
    csp.split(";").map((part) => {
      const [name = "", ...values] = part.trim().split(/\s+/u);

      return [name, values] as const;
    })
  );

const assertHCaptchaDirectives = (csp: string) => {
  const directives = parseCspDirectives(csp);

  assert.include(directives.get("script-src") ?? [], "https://js.hcaptcha.com");

  for (const directive of [
    "script-src",
    "frame-src",
    "style-src",
    "connect-src",
  ]) {
    assert.include(directives.get(directive) ?? [], "https://hcaptcha.com");
    assert.include(directives.get(directive) ?? [], "https://*.hcaptcha.com");
  }

  assert.notInclude(csp, "challenges.cloudflare.com");
  assert.notInclude(csp, "recaptcha");
};

describe("SecurityHeadersMiddleware through HttpRouter", () => {
  it.effect(
    "adds HSTS on direct HTTPS requests (via originalUrl), strict CSP, X-Frame-Options, nosniff, and Referrer-Policy",
    () =>
      withRouter(async (handler) => {
        const response = await handler(
          new Request("https://mail.example.com/dashboard")
        );

        assert.strictEqual(response.status, 200);
        assert.strictEqual(
          response.headers.get("strict-transport-security"),
          HSTS_HEADER
        );
        assert.strictEqual(response.headers.get("x-robots-tag"), "noindex");
        assertBaseHeaders(response, DASHBOARD_CSP);
      })
  );

  it.effect(
    "keeps public archive pages and robots.txt free of X-Robots-Tag: noindex",
    () =>
      withRouter(async (handler) => {
        const archive = await handler(
          new Request("https://pages.example.com/archive/acme")
        );

        assert.strictEqual(archive.status, 200);
        assert.isNull(archive.headers.get("x-robots-tag"));

        const robots = await handler(
          new Request("https://pages.example.com/robots.txt")
        );

        assert.strictEqual(robots.status, 200);
        assert.isNull(robots.headers.get("x-robots-tag"));
        assertBaseHeaders(robots, API_CSP);

        const favicon = await handler(
          new Request("https://pages.example.com/favicon.svg")
        );

        assert.strictEqual(favicon.status, 200);
        assert.isNull(favicon.headers.get("x-robots-tag"));
      })
  );

  it.effect(
    "adds HSTS when x-forwarded-proto is https and omits it on plain HTTP",
    () =>
      withRouter(async (handler) => {
        const forwarded = await handler(
          new Request("http://mail.example.com/api/instance", {
            headers: { "x-forwarded-proto": "https" },
          })
        );

        assert.strictEqual(forwarded.status, 200);
        assert.strictEqual(
          forwarded.headers.get("strict-transport-security"),
          HSTS_HEADER
        );
        assertBaseHeaders(forwarded, API_CSP);

        const plainHttp = await handler(
          new Request("http://mail.example.com/api/instance")
        );

        assert.strictEqual(plainHttp.status, 200);
        assert.isNull(plainHttp.headers.get("strict-transport-security"));
        assertBaseHeaders(plainHttp, API_CSP);
      })
  );

  it.effect(
    "applies API_CSP to requests with leading double slashes such as //api/instance",
    () =>
      withRouter(async (handler) => {
        const response = await handler(
          new Request("https://mail.example.com//api/instance")
        );

        assert.strictEqual(
          response.headers.get("strict-transport-security"),
          HSTS_HEADER
        );
        assertBaseHeaders(response, API_CSP);
      })
  );

  it.effect(
    "applies security headers to 400, 404, 413, and 500 error/defect responses",
    () =>
      withRouter(async (handler) => {
        const badRequest = await handler(
          new Request("https://mail.example.com/api/bad-request")
        );

        assert.strictEqual(badRequest.status, 400);
        assert.strictEqual(
          badRequest.headers.get("strict-transport-security"),
          HSTS_HEADER
        );
        assertBaseHeaders(badRequest, API_CSP);

        const notFound = await handler(
          new Request("https://mail.example.com/api/does-not-exist")
        );

        assert.strictEqual(notFound.status, 404);
        assert.strictEqual(
          notFound.headers.get("strict-transport-security"),
          HSTS_HEADER
        );
        assertBaseHeaders(notFound, API_CSP);

        const tooLarge = await handler(
          new Request("https://mail.example.com/api/too-large", {
            body: "0123456789",
            method: "POST",
          })
        );

        assert.strictEqual(tooLarge.status, 413);
        assert.strictEqual(
          tooLarge.headers.get("strict-transport-security"),
          HSTS_HEADER
        );
        assertBaseHeaders(tooLarge, API_CSP);

        const defect = await handler(
          new Request("https://mail.example.com/api/defect")
        );

        assert.strictEqual(defect.status, 500);
        assert.strictEqual(
          defect.headers.get("strict-transport-security"),
          HSTS_HEADER
        );
        assertBaseHeaders(defect, API_CSP);
      })
  );

  it.effect(
    "preserves stricter per-route CSP and Referrer-Policy headers",
    () =>
      withRouter(async (handler) => {
        const response = await handler(
          new Request("https://pages.example.com/unsubscribe?token=abc")
        );

        assert.strictEqual(response.status, 200);
        assert.strictEqual(
          response.headers.get("content-security-policy"),
          "sandbox"
        );
        assert.strictEqual(
          response.headers.get("referrer-policy"),
          "no-referrer"
        );
        assert.strictEqual(
          response.headers.get("strict-transport-security"),
          HSTS_HEADER
        );
        assert.strictEqual(response.headers.get("x-frame-options"), "DENY");
        assert.strictEqual(
          response.headers.get("x-content-type-options"),
          "nosniff"
        );
      })
  );

  it.effect(
    "defaults non-dashboard responses (images, tracking, one-click unsubscribe, and 404s) to strict API_CSP instead of DASHBOARD_CSP",
    () =>
      withRouter(async (handler) => {
        const oneClick = await handler(
          new Request("https://pages.example.com/unsubscribe?token=abc", {
            method: "POST",
          })
        );

        assert.strictEqual(oneClick.status, 200);
        assert.strictEqual(
          oneClick.headers.get("content-security-policy"),
          API_CSP
        );
        assert.strictEqual(
          oneClick.headers.get("referrer-policy"),
          "no-referrer"
        );
        assert.strictEqual(oneClick.headers.get("cache-control"), "no-store");
        assert.strictEqual(oneClick.headers.get("x-robots-tag"), "noindex");

        const tracking = await handler(
          new Request("https://pages.example.com/t/o?token=abc")
        );

        assert.strictEqual(tracking.status, 200);
        assert.strictEqual(
          tracking.headers.get("content-security-policy"),
          API_CSP
        );
        assert.strictEqual(
          tracking.headers.get("referrer-policy"),
          "no-referrer"
        );

        const image304 = await handler(
          new Request("https://pages.example.com/images/org_1/img_1")
        );

        assert.strictEqual(image304.status, 304);
        assert.strictEqual(
          image304.headers.get("content-security-policy"),
          API_CSP
        );

        const unknownPublic = await handler(
          new Request("https://pages.example.com/unsubscribe/extra?token=abc")
        );

        assert.strictEqual(unknownPublic.status, 404);
        assert.strictEqual(
          unknownPublic.headers.get("content-security-policy"),
          API_CSP
        );
        assert.strictEqual(
          unknownPublic.headers.get("referrer-policy"),
          "no-referrer"
        );
        assert.strictEqual(
          unknownPublic.headers.get("cache-control"),
          "no-store"
        );
        assert.strictEqual(
          unknownPublic.headers.get("x-robots-tag"),
          "noindex"
        );
      })
  );

  it.effect(
    "normalizes uppercase, percent-encoded, semicolon-delimited, repeated-slash, and malformed-percent paths before applying CSP and token-safe headers",
    () =>
      withRouter(async (handler) => {
        const tokenPublicCases = [
          {
            expectedStatus: 200,
            method: "POST",
            url: "https://pages.example.com/Unsubscribe?token=abc",
          },
          {
            expectedStatus: 200,
            method: "POST",
            url: "https://pages.example.com/%75nsubscribe?token=abc",
          },
          {
            expectedStatus: 200,
            method: "POST",
            url: "https://pages.example.com/unsubscribe;token=abc",
          },
          {
            expectedStatus: 404,
            method: "GET",
            url: "https://pages.example.com/Unsubscribe/bad?token=abc",
          },
          {
            expectedStatus: 200,
            method: "GET",
            url: "https://pages.example.com/T/o?token=abc",
          },
          {
            expectedStatus: 404,
            method: "GET",
            url: "https://pages.example.com/%75nsubscribe/%ZZ?token=abc",
          },
          {
            expectedStatus: 404,
            method: "GET",
            url: "https://pages.example.com/%2funsubscribe?token=abc",
          },
          {
            expectedStatus: 404,
            method: "GET",
            url: "https://pages.example.com/%5cunsubscribe?token=abc",
          },
          {
            expectedStatus: 404,
            method: "GET",
            url: "https://pages.example.com/a/..%2funsubscribe?token=abc",
          },
        ] as const;

        const tokenPublicResponses = await Promise.all(
          tokenPublicCases.map(async (testCase) => ({
            response: await handler(
              new Request(testCase.url, { method: testCase.method })
            ),
            testCase,
          }))
        );

        assert.strictEqual(
          tokenPublicResponses.length,
          tokenPublicCases.length
        );

        for (const { response, testCase } of tokenPublicResponses) {
          assert.strictEqual(
            response.status,
            testCase.expectedStatus,
            `unexpected status for ${testCase.method} ${testCase.url}`
          );
          assert.strictEqual(
            response.headers.get("content-security-policy"),
            API_CSP,
            `expected API_CSP for ${testCase.url}`
          );
          assert.strictEqual(
            response.headers.get("referrer-policy"),
            "no-referrer",
            `expected no-referrer for ${testCase.url}`
          );
          assert.strictEqual(
            response.headers.get("cache-control"),
            "no-store",
            `expected no-store for ${testCase.url}`
          );
          assert.strictEqual(
            response.headers.get("x-robots-tag"),
            "noindex",
            `expected noindex for ${testCase.url}`
          );
        }

        const nonDashboardImageCases = [
          "https://pages.example.com/Images/org_1/img_1",
          "https://pages.example.com/%69mages/org_1/img_1",
          "https://pages.example.com//images/org_1/img_1",
          "https://pages.example.com/images//org_1/img_1",
        ];

        const nonDashboardImageResponses = await Promise.all(
          nonDashboardImageCases.map(async (url) => ({
            response: await handler(new Request(url)),
            url,
          }))
        );

        assert.strictEqual(
          nonDashboardImageResponses.length,
          nonDashboardImageCases.length
        );

        for (const { response, url } of nonDashboardImageResponses) {
          assert.strictEqual(response.status, 304, `expected 304 for ${url}`);
          assert.strictEqual(
            response.headers.get("content-security-policy"),
            API_CSP,
            `expected API_CSP for ${url}`
          );
        }

        const malformed = await handler(
          new Request("https://pages.example.com/%ZZ")
        );

        assert.strictEqual(malformed.status, 404);
        assertBaseHeaders(malformed, API_CSP);
      })
  );

  it.effect(
    "attaches token-safe headers on /reset-password while preserving DASHBOARD_CSP",
    () =>
      withRouter(async (handler) => {
        const resetUrls = [
          "https://mail.example.com/reset-password",
          "https://mail.example.com/reset-password?token=reset_secret_123",
          "https://mail.example.com/Reset-Password?error=EXPIRED_TOKEN",
        ];

        const resetResponses = await Promise.all(
          resetUrls.map(async (url) => ({
            response: await handler(new Request(url)),
            url,
          }))
        );

        for (const { response, url } of resetResponses) {
          assert.strictEqual(response.status, 200, `expected 200 for ${url}`);
          assert.strictEqual(
            response.headers.get("content-security-policy"),
            DASHBOARD_CSP,
            `expected DASHBOARD_CSP for ${url}`
          );
          assert.strictEqual(
            response.headers.get("cache-control"),
            "no-store",
            `expected Cache-Control: no-store for ${url}`
          );
          assert.strictEqual(
            response.headers.get("referrer-policy"),
            "no-referrer",
            `expected Referrer-Policy: no-referrer for ${url}`
          );
          assert.strictEqual(
            response.headers.get("x-robots-tag"),
            "noindex",
            `expected X-Robots-Tag: noindex for ${url}`
          );
          assert.strictEqual(response.headers.get("x-frame-options"), "DENY");
          assert.strictEqual(
            response.headers.get("x-content-type-options"),
            "nosniff"
          );
        }

        const unsafeReset = await handler(
          new Request(
            "https://mail.example.com/reset-password;foo?token=secret"
          )
        );

        assert.strictEqual(unsafeReset.status, 200);
        assert.strictEqual(
          unsafeReset.headers.get("content-security-policy"),
          API_CSP
        );
        assert.strictEqual(
          unsafeReset.headers.get("cache-control"),
          "no-store"
        );
        assert.strictEqual(
          unsafeReset.headers.get("referrer-policy"),
          "no-referrer"
        );
        assert.strictEqual(unsafeReset.headers.get("x-robots-tag"), "noindex");

        const missingResetSubpath = await handler(
          new Request("https://mail.example.com/reset-password/extra?token=abc")
        );

        assert.strictEqual(missingResetSubpath.status, 404);
        assert.strictEqual(
          missingResetSubpath.headers.get("content-security-policy"),
          API_CSP
        );
        assert.strictEqual(
          missingResetSubpath.headers.get("cache-control"),
          "no-store"
        );
        assert.strictEqual(
          missingResetSubpath.headers.get("referrer-policy"),
          "no-referrer"
        );
        assert.strictEqual(
          missingResetSubpath.headers.get("x-robots-tag"),
          "noindex"
        );
      })
  );

  it.effect(
    "attaches token-safe headers on /invitations/accept while preserving DASHBOARD_CSP",
    () =>
      withRouter(async (handler) => {
        const inviteUrls = [
          "https://mail.example.com/invitations/accept",
          "https://mail.example.com/invitations/accept?token=test",
          "https://mail.example.com/Invitations/Accept?token=abc",
        ];

        const inviteResponses = await Promise.all(
          inviteUrls.map(async (url) => ({
            response: await handler(new Request(url)),
            url,
          }))
        );

        for (const { response, url } of inviteResponses) {
          assert.strictEqual(response.status, 200, `expected 200 for ${url}`);
          assert.strictEqual(
            response.headers.get("content-security-policy"),
            DASHBOARD_CSP,
            `expected DASHBOARD_CSP for ${url}`
          );
          assert.strictEqual(
            response.headers.get("cache-control"),
            "no-store",
            `expected Cache-Control: no-store for ${url}`
          );
          assert.strictEqual(
            response.headers.get("referrer-policy"),
            "no-referrer",
            `expected Referrer-Policy: no-referrer for ${url}`
          );
          assert.strictEqual(
            response.headers.get("x-robots-tag"),
            "noindex",
            `expected X-Robots-Tag: noindex for ${url}`
          );
          assert.strictEqual(response.headers.get("x-frame-options"), "DENY");
          assert.strictEqual(
            response.headers.get("x-content-type-options"),
            "nosniff"
          );
        }

        const unsafeInvite = await handler(
          new Request(
            "https://mail.example.com/invitations/accept;foo?token=secret"
          )
        );

        assert.strictEqual(unsafeInvite.status, 200);
        assert.strictEqual(
          unsafeInvite.headers.get("content-security-policy"),
          API_CSP
        );
        assert.strictEqual(
          unsafeInvite.headers.get("cache-control"),
          "no-store"
        );
        assert.strictEqual(
          unsafeInvite.headers.get("referrer-policy"),
          "no-referrer"
        );
        assert.strictEqual(unsafeInvite.headers.get("x-robots-tag"), "noindex");

        const missingInviteSubpath = await handler(
          new Request(
            "https://mail.example.com/invitations/accept/extra?token=abc"
          )
        );

        assert.strictEqual(missingInviteSubpath.status, 404);
        assert.strictEqual(
          missingInviteSubpath.headers.get("content-security-policy"),
          API_CSP
        );
        assert.strictEqual(
          missingInviteSubpath.headers.get("cache-control"),
          "no-store"
        );
        assert.strictEqual(
          missingInviteSubpath.headers.get("referrer-policy"),
          "no-referrer"
        );
        assert.strictEqual(
          missingInviteSubpath.headers.get("x-robots-tag"),
          "noindex"
        );
      })
  );

  it("extractNormalizedPathname aligns with router path normalization without throwing on invalid percent escapes", () => {
    const cases: readonly (readonly [string, string])[] = [
      ["/Images/org_1/img_1", "/images/org_1/img_1"],
      ["/Unsubscribe?token=abc", "/unsubscribe"],
      ["/Unsubscribe/bad?token=abc", "/unsubscribe/bad"],
      ["/T/c?token=abc", "/t/c"],
      ["/Subscribe/acme", "/subscribe/acme"],
      ["/%69mages/org_1/img_1", "/images/org_1/img_1"],
      ["/%75nsubscribe?token=abc", "/unsubscribe"],
      ["/unsubscribe;token=abc", "/unsubscribe"],
      ["/unsubscribe;foo=bar/../other", "/unsubscribe"],
      ["//images/org_1/img_1", "/images/org_1/img_1"],
      ["/images//org_1//img_1/", "/images/org_1/img_1"],
      ["/health/", "/health"],
      ["///", "/"],
      ["/%ZZ/unsubscribe", "/%zz/unsubscribe"],
      ["/%75nsubscribe/%ZZ?token=abc", "/unsubscribe/%zz"],
      [
        "https://pages.example.com//Images//org_1/img_1/;x=1?y=2#z",
        "/images/org_1/img_1",
      ],
      ["https://pages.example.com", "/"],
      ["/%2funsubscribe?token=secret", "/unsubscribe"],
      ["/%2Funsubscribe?token=secret", "/unsubscribe"],
      ["/%5cunsubscribe?token=secret", "/unsubscribe"],
      ["/\\unsubscribe?token=secret", "/unsubscribe"],
      ["/a/..%2funsubscribe?token=secret", "/unsubscribe"],
      ["/./unsubscribe?token=secret", "/unsubscribe"],
      ["/%2e%2e/unsubscribe?token=secret", "/unsubscribe"],
    ];

    for (const [input, expected] of cases) {
      assert.strictEqual(
        extractNormalizedPathname(input),
        expected,
        `expected ${input} -> ${expected}`
      );
    }
  });

  it("allows only the hashed inline theme script in DASHBOARD_CSP and isolates captcha domains strictly per active provider", () => {
    const noneDirectives = parseCspDirectives(buildDashboardCsp("none"));
    const noneScript = noneDirectives.get("script-src") ?? [];

    assert.notInclude(noneScript, "'unsafe-inline'");
    assert.include(noneScript, `'${DASHBOARD_THEME_SCRIPT_HASH}'`);
    assert.notInclude(DASHBOARD_CSP, "hcaptcha.com");
    assert.notInclude(DASHBOARD_CSP, "challenges.cloudflare.com");
    assert.notInclude(DASHBOARD_CSP, "recaptcha");
    assert.strictEqual(DASHBOARD_CSP, buildDashboardCsp("none"));

    const turnstileCsp = buildDashboardCsp("turnstile");
    const turnstileDirectives = parseCspDirectives(turnstileCsp);

    assert.include(
      turnstileDirectives.get("script-src") ?? [],
      "https://challenges.cloudflare.com"
    );
    assert.include(
      turnstileDirectives.get("frame-src") ?? [],
      "https://challenges.cloudflare.com"
    );
    assert.notInclude(turnstileCsp, "hcaptcha.com");
    assert.notInclude(turnstileCsp, "recaptcha");

    assertHCaptchaDirectives(buildDashboardCsp("hcaptcha"));

    for (const mode of ["none", "honeypot", "altcha"] as const) {
      const csp = signupCspFor(mode);

      assert.notInclude(csp, "hcaptcha.com");
      assert.notInclude(csp, "challenges.cloudflare.com");
      assert.notInclude(csp, "recaptcha");
    }

    const signupTurnstileCsp = signupCspFor("turnstile");
    const signupTurnstileDirectives = parseCspDirectives(signupTurnstileCsp);

    assert.include(
      signupTurnstileDirectives.get("script-src") ?? [],
      "https://challenges.cloudflare.com"
    );
    assert.include(
      signupTurnstileDirectives.get("frame-src") ?? [],
      "https://challenges.cloudflare.com"
    );
    assert.notInclude(signupTurnstileCsp, "hcaptcha.com");
    assert.notInclude(signupTurnstileCsp, "recaptcha");

    assertHCaptchaDirectives(signupCspFor("hcaptcha"));
  });

  it.effect(
    "SecurityHeadersMiddleware emits provider-specific dashboard CSP only when hosted",
    () =>
      Effect.scoped(
        Effect.gen(function* testDynamicDashboardCsp() {
          for (const hosted of [true, false] as const) {
            for (const provider of ["none", "turnstile", "hcaptcha"] as const) {
              const app = Layer.mergeAll(
                HttpRouter.add(
                  "GET",
                  "/sign-in",
                  HttpServerResponse.text("<html></html>", {
                    contentType: "text/html; charset=utf-8",
                  })
                ),
                SecurityHeadersMiddleware
              ).pipe(
                Layer.provide(Layer.succeed(DeploymentMode, { hosted })),
                Layer.provide(
                  Layer.succeed(Captcha, {
                    authProvider: provider,
                    challenge: { fieldName: "website", kind: "honeypot" },
                    siteKeys: { hcaptcha: "hc", turnstile: "ts" },
                    verify: () => Effect.succeed(false),
                    verifyProvider: () => Effect.succeed(false),
                  })
                ),
                Layer.provide(HttpServer.layerServices)
              );

              const httpApp = yield* HttpRouter.toHttpEffect(app);
              let captured: HttpServerResponse.HttpServerResponse | undefined;

              yield* HttpEffect.toHandled(httpApp, (_req, res) =>
                Effect.sync(() => {
                  captured = res;
                })
              ).pipe(
                Effect.provideService(
                  HttpServerRequest.HttpServerRequest,
                  HttpServerRequest.fromWeb(
                    new Request("https://app.mailquilt.test/sign-in")
                  )
                )
              );

              const expected = hosted
                ? buildDashboardCsp(provider)
                : DASHBOARD_CSP;

              assert.strictEqual(
                captured?.headers["content-security-policy"],
                expected
              );

              if (!hosted) {
                assert.notInclude(
                  captured?.headers["content-security-policy"] ?? "",
                  "hcaptcha.com"
                );
                assert.notInclude(
                  captured?.headers["content-security-policy"] ?? "",
                  "challenges.cloudflare.com"
                );
              }
            }
          }
        })
      )
  );

  it("hasUnsafeRequestTarget rejects non-origin-form targets, semicolons, encoded separators, backslashes, and dot segments while allowing valid paths and queries", () => {
    const safeTargets = [
      "/",
      "/sign-in",
      "/campaigns/cmp_123",
      "/assets/index-abc123.js",
      "/public-pages.css",
      "/public-pages.css?v=1.2",
      "/favicon.svg",
      "/unsubscribe?token=1.abc.def",
      "/preferences?token=1.abc.def",
      "/subscribe/acme-news",
      "/images/org_1/img_1",
      "/api/auth/callback/google?code=4%2F0Af&state=ok",
      "/api/auth/reset-password/tok_abc.123?callbackURL=%2Freset",
    ];

    for (const target of safeTargets) {
      assert.isFalse(
        hasUnsafeRequestTarget(target),
        `expected safe target: ${target}`
      );
    }

    const unsafeTargets = [
      "",
      "*",
      "http://a:99999?a=/api/auth/get-session",
      "https://app.mailquilt.test/api/auth/get-session",
      "//api/instance",
      "//evil.example/foo",
      "/public-pages.css;x%2f..%2findex.html",
      "/favicon.svg;x%2f..%2findex.html",
      "/unsubscribe;foo?token=secret",
      "/public-pages.css#x%2f..%2findex.html",
      "/%2funsubscribe?token=secret",
      "/%2Funsubscribe?token=secret",
      "/%5cunsubscribe?token=secret",
      "/\\unsubscribe?token=secret",
      "/.",
      "/..",
      "/./index.html",
      "/foo/../index.html",
      "/%2e/index.html",
      "/%2e%2e/index.html",
      "/.%2E/index.html",
      "/%2e./index.html",
      "/assets/foo%00bar.js",
    ];

    for (const target of unsafeTargets) {
      assert.isTrue(
        hasUnsafeRequestTarget(target),
        `expected unsafe target: ${target}`
      );
    }
  });

  it.effect(
    "returns 404 with no-store and no-referrer for malformed absolute-form and unsafe auth targets instead of throwing a 500 TypeError",
    () =>
      Effect.scoped(
        Effect.gen(function* testMalformedAuthTarget() {
          let invoked = false;

          const stubAuth = Effect.succeed({
            handler: () => {
              invoked = true;

              return Promise.resolve(Response.json({ ok: true }));
            },
          });

          const authRouter = Layer.mergeAll(
            makeAuthRoutes(stubAuth).pipe(
              HttpRouter.provideRequest(
                authConfigLayer({
                  appUrl: "https://app.mailquilt.test",
                  clientIpHeader: Option.none(),
                  secret: Redacted.make("0123456789abcdef0123456789abcdef"),
                })
              )
            ),
            SecurityHeadersMiddleware
          ).pipe(Layer.provide(HttpServer.layerServices));

          const httpApp = yield* HttpRouter.toHttpEffect(authRouter);

          const sendRequest = (request: HttpServerRequest.HttpServerRequest) =>
            Effect.gen(function* send() {
              let captured: HttpServerResponse.HttpServerResponse | undefined;

              yield* HttpEffect.toHandled(httpApp, (_req, response) =>
                Effect.sync(() => {
                  captured = response;
                })
              ).pipe(
                Effect.provideService(
                  HttpServerRequest.HttpServerRequest,
                  request
                )
              );

              if (captured === undefined) {
                return yield* Effect.die(new Error("Expected HTTP response"));
              }

              return captured;
            });

          const rejectedTargets = [
            "http://a:99999?a=/api/auth/get-session",
            "https://app.mailquilt.test/api/auth/get-session",
            "//api/auth/get-session",
            "/api/auth/get-session;foo=bar",
            "/api/auth/reset-password/..%2fget-session",
          ];

          for (const target of rejectedTargets) {
            const request = HttpServerRequest.fromWeb(
              new Request("https://app.mailquilt.test/")
            ).modify({ url: target });

            const response = yield* sendRequest(request);

            assert.strictEqual(
              response.status,
              404,
              `expected 404 for auth target ${target}`
            );
            assert.strictEqual(response.headers["cache-control"], "no-store");
            assert.strictEqual(
              response.headers["referrer-policy"],
              "no-referrer"
            );
            assert.strictEqual(
              response.headers["content-security-policy"],
              API_CSP
            );
          }

          assert.isFalse(invoked);

          const validRequest = HttpServerRequest.fromWeb(
            new Request("https://app.mailquilt.test/api/auth/get-session")
          );

          const validResponse = yield* sendRequest(validRequest);

          assert.strictEqual(validResponse.status, 200);
          assert.isTrue(invoked);
          assert.strictEqual(
            validResponse.headers["cache-control"],
            "no-store"
          );
          assert.strictEqual(
            validResponse.headers["referrer-policy"],
            "no-referrer"
          );
          assert.strictEqual(
            validResponse.headers["content-security-policy"],
            API_CSP
          );
        })
      )
  );

  it("handles Node HTTP server originalUrl with synthetic origin prefix without flagging origin-form targets", () => {
    const base = HttpServerRequest.fromWeb(
      new Request("https://app.mailquilt.test/health")
    );

    const makeNodeLikeRequest = (fields: {
      readonly originalUrl: string;
      readonly sourceUrl: string;
      readonly url: string;
    }) =>
      // SAFETY: inherits all HttpServerRequest methods from `base` and overrides only the URL/source descriptors that @effect/platform-node populates from IncomingMessage.
      Object.create(base, {
        originalUrl: { value: fields.originalUrl },
        source: { value: { url: fields.sourceUrl } },
        url: { value: fields.url },
      }) as HttpServerRequest.HttpServerRequest;

    const nodeHealthRequest = makeNodeLikeRequest({
      originalUrl: "http://127.0.0.1:3000/health",
      sourceUrl: "/health",
      url: "/health",
    });

    assert.isFalse(hasUnsafeRequest(nodeHealthRequest));
    assert.strictEqual(extractRequestPathname(nodeHealthRequest), "/health");

    const nodePrefixedAssetRequest = makeNodeLikeRequest({
      originalUrl: "http://127.0.0.1:3000/assets/app.js",
      sourceUrl: "/assets/app.js",
      url: "/app.js",
    });

    assert.isFalse(hasUnsafeRequest(nodePrefixedAssetRequest));
    assert.strictEqual(
      extractRequestPathname(nodePrefixedAssetRequest),
      "/assets/app.js"
    );

    const nodeUnsafePrefixedRequest = makeNodeLikeRequest({
      originalUrl: "http://127.0.0.1:3000/assets/..%2findex.html",
      sourceUrl: "/assets/..%2findex.html",
      url: "/index.html",
    });

    assert.isTrue(hasUnsafeRequest(nodeUnsafePrefixedRequest));

    const nodeAbsoluteFormRequest = makeNodeLikeRequest({
      originalUrl: "http://a:99999?a=/api/auth/get-session",
      sourceUrl: "http://a:99999?a=/api/auth/get-session",
      url: "http://a:99999?a=/api/auth/get-session",
    });

    assert.isTrue(hasUnsafeRequest(nodeAbsoluteFormRequest));
  });
});
