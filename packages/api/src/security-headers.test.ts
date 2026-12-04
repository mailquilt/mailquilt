import { readFileSync } from "node:fs";
import path from "node:path";

import { assert, describe, it } from "@effect/vitest";
import { Headers } from "effect/http";

import { archiveHtmlPage } from "./public-pages/responses.ts";
import {
  API_CSP,
  applySecurityHeadersToResponse,
  DASHBOARD_CSP,
  DASHBOARD_THEME_SCRIPT_HASH,
  DEFAULT_REFERRER_POLICY,
  HSTS_HEADER,
} from "./security-headers.ts";

describe("security headers on responses", () => {
  it("adds HSTS on HTTPS requests, strict CSP with frame-ancestors none, X-Frame-Options, nosniff, and Referrer-Policy", () => {
    const request = new Request("https://mail.example.com/dashboard");

    const response = applySecurityHeadersToResponse(
      request,
      new Response("<html></html>", {
        headers: { "content-type": "text/html" },
      })
    );

    assert.strictEqual(
      response.headers.get("strict-transport-security"),
      HSTS_HEADER
    );
    assert.strictEqual(
      response.headers.get("content-security-policy"),
      DASHBOARD_CSP
    );
    assert.include(
      response.headers.get("content-security-policy") ?? "",
      "frame-ancestors 'none'"
    );
    assert.strictEqual(response.headers.get("x-frame-options"), "DENY");
    assert.strictEqual(
      response.headers.get("x-content-type-options"),
      "nosniff"
    );
    assert.strictEqual(
      response.headers.get("referrer-policy"),
      DEFAULT_REFERRER_POLICY
    );
  });

  it("adds HSTS when x-forwarded-proto is https and omits it on plain HTTP", () => {
    const forwarded = applySecurityHeadersToResponse(
      new Request("http://mail.example.com/api/instance", {
        headers: { "x-forwarded-proto": "https" },
      }),
      new Response("{}")
    );

    assert.strictEqual(
      forwarded.headers.get("strict-transport-security"),
      HSTS_HEADER
    );
    assert.strictEqual(
      forwarded.headers.get("content-security-policy"),
      API_CSP
    );

    const plainHttp = applySecurityHeadersToResponse(
      new Request("http://mail.example.com/api/instance"),
      new Response("{}")
    );

    assert.isNull(plainHttp.headers.get("strict-transport-security"));
  });

  it("preserves stricter per-route CSP and Referrer-Policy headers", () => {
    const response = applySecurityHeadersToResponse(
      new Request("https://pages.example.com/unsubscribe?token=abc"),
      new Response("<html></html>", {
        headers: {
          "content-security-policy": "sandbox",
          "referrer-policy": "no-referrer",
        },
      })
    );

    assert.strictEqual(
      response.headers.get("content-security-policy"),
      "sandbox"
    );
    assert.strictEqual(response.headers.get("referrer-policy"), "no-referrer");
  });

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
