import { assert, describe, it } from "@effect/vitest";
import { HttpServerRequest } from "effect/http";

import { onboardingFailedPage } from "./onboarding-unsubscribe/pages.ts";
import { extractRequestHostname, hostnameFromOrigin } from "./request-host.ts";

describe("request-host normalization", () => {
  it("strips trailing DNS root dots from origins and Host headers", () => {
    assert.strictEqual(
      hostnameFromOrigin("https://pages.mailquilt.com."),
      "pages.mailquilt.com"
    );
    assert.strictEqual(
      hostnameFromOrigin("https://PAGES.MAILQUILT.COM..."),
      "pages.mailquilt.com"
    );
    assert.isNull(hostnameFromOrigin("https://."));

    const request = HttpServerRequest.fromWeb(
      new Request("http://app.mailquilt.com/api/internal/tls-allow", {
        headers: { host: "Pages.Mailquilt.Com." },
      })
    );

    assert.strictEqual(extractRequestHostname(request), "pages.mailquilt.com");

    const malformed = HttpServerRequest.fromWeb(
      new Request("http://app.mailquilt.com/health", {
        headers: { host: "evil.example/path" },
      })
    );

    assert.isNull(extractRequestHostname(malformed));
  });
});

describe(onboardingFailedPage, () => {
  it("renders a GET retry link when loading the page fails and a POST retry button when unsubscribing fails", () => {
    const loadHtml = onboardingFailedPage(
      "load",
      "/onboarding-unsubscribe?token=abc"
    );

    assert.include(loadHtml, "This page didn’t load");
    assert.include(loadHtml, "<a ");
    assert.include(loadHtml, 'href="/onboarding-unsubscribe?token=abc"');
    assert.notInclude(loadHtml, 'method="post"');

    const submitHtml = onboardingFailedPage(
      "unsubscribe",
      "/onboarding-unsubscribe?token=abc"
    );

    assert.include(submitHtml, "Unsubscribing didn’t work");
    assert.include(submitHtml, 'method="post"');
    assert.include(submitHtml, 'action="/onboarding-unsubscribe?token=abc"');
  });
});
