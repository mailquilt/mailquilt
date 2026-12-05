import { readFileSync } from "node:fs";
import path from "node:path";

import { assert, describe, it } from "@effect/vitest";
import { ByteSize, Effect, Layer } from "effect";
import {
  Headers,
  HttpIncomingMessage,
  HttpRouter,
  HttpServer,
  HttpServerError,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";

import { archiveHtmlPage } from "./public-pages/responses.ts";
import {
  API_CSP,
  DASHBOARD_CSP,
  DASHBOARD_THEME_SCRIPT_HASH,
  DEFAULT_REFERRER_POLICY,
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
        assertBaseHeaders(response, DASHBOARD_CSP);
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

  it("sends Content-Security-Policy: sandbox on archive pages when on a single-domain self-host", () => {
    const singleDomain = archiveHtmlPage("<html><body>Archive</body></html>", {
      separateDomain: false,
    });

    assert.strictEqual(
      Headers.get(singleDomain.headers, "content-security-policy").pipe((opt) =>
        opt._tag === "Some" ? opt.value : null
      ),
      "sandbox"
    );

    const separateDomain = archiveHtmlPage(
      "<html><body>Archive</body></html>",
      {
        separateDomain: true,
      }
    );

    const separateCsp = Headers.get(
      separateDomain.headers,
      "content-security-policy"
    ).pipe((opt) => (opt._tag === "Some" ? opt.value : ""));

    assert.notStrictEqual(separateCsp, "sandbox");
    assert.include(separateCsp, "frame-ancestors 'none'");
  });

  it("allows only the hashed inline theme script in DASHBOARD_CSP and keeps apps/dashboard/public/_headers in sync", () => {
    const scriptSrc = DASHBOARD_CSP.split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith("script-src "));

    assert.isDefined(scriptSrc);
    assert.notInclude(scriptSrc ?? "", "'unsafe-inline'");
    assert.include(scriptSrc ?? "", `'${DASHBOARD_THEME_SCRIPT_HASH}'`);

    const headersFile = readFileSync(
      path.resolve(
        import.meta.dirname,
        "../../../apps/dashboard/public/_headers"
      ),
      "utf-8"
    );

    const cspLine = headersFile
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line.startsWith("Content-Security-Policy:"));

    assert.strictEqual(cspLine, `Content-Security-Policy: ${DASHBOARD_CSP}`);
  });
});
