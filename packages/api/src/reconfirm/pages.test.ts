import { assert, describe, it } from "@effect/vitest";
import { DateTime } from "effect";

import {
  rateLimitedReconfirmPage,
  reconfirmConsentPage,
  reconfirmedConsentPage,
  unavailableReconfirmLinkPage,
} from "./pages.ts";

const baseReconfirmation = {
  consentExpiresAt: DateTime.makeUnsafe("2027-04-15T00:00:00.000Z"),
  email: "reader@example.ca",
  legalBasis: "implied_purchase" as const,
  listName: "Roast <Releases>",
  optedOut: false,
  organizationName: "Fernhill & Co",
  preferencesPath: "/preferences?token=pref",
  recipientLocale: "en" as const,
  status: "subscribed" as const,
};

describe("reconfirm public pages", () => {
  it("renders ask-first confirmation page with escaped text and primary button", () => {
    const html = reconfirmConsentPage(
      baseReconfirmation,
      "/reconfirm?token=test"
    );

    assert.include(html, "Confirm you still want our emails");
    assert.include(html, "Roast &lt;Releases&gt;");
    assert.include(html, "Fernhill &amp; Co");
    assert.include(html.replaceAll("<wbr/>", ""), "reader@example.ca");
    assert.include(html, "Apr 15, 2027");
    assert.include(html, "Confirm express consent");
    assert.include(html, 'action="/reconfirm?token=test"');
  });

  it("renders confirmed state with full-width mq-notice banner", () => {
    const html = reconfirmedConsentPage({
      ...baseReconfirmation,
      consentExpiresAt: null,
      legalBasis: "express",
    });

    assert.include(html, "Express consent recorded");
    assert.include(html, 'class="mq-notice"');
    assert.include(html, 'role="status"');
    assert.include(html, "no automatic expiry");
    assert.include(html, "/preferences?token=pref");
  });

  it("renders French Canada copy cleanly", () => {
    const html = reconfirmConsentPage(
      { ...baseReconfirmation, recipientLocale: "fr-CA" },
      "/reconfirm?token=test"
    );

    assert.include(html, 'lang="fr-CA"');
    assert.include(
      html,
      "Confirmez que vous souhaitez toujours recevoir nos courriels"
    );
    assert.include(html, "Confirmer mon consentement exprès");
  });

  it("renders unavailable link and rate-limited fallback pages", () => {
    const unavailable = unavailableReconfirmLinkPage();

    assert.include(unavailable, "Link unavailable");
    assert.include(unavailable, "No changes were made");

    const limited = rateLimitedReconfirmPage();

    assert.include(limited, "Too many requests");
  });

  it("renders past-tense expiry copy when implied consent has already expired", () => {
    const html = reconfirmConsentPage(
      {
        ...baseReconfirmation,
        consentExpiresAt: DateTime.makeUnsafe("2020-01-15T00:00:00.000Z"),
      },
      "/reconfirm?token=test"
    );

    assert.include(html, "Current implied consent expired on Jan 15, 2020.");
  });

  it("renders Organization privacy notice and grievance officer links in footer", () => {
    const html = reconfirmConsentPage(
      {
        ...baseReconfirmation,
        grievanceOfficerContact: "mailto:privacy@example.ca",
        privacyNoticeUrl: "https://example.ca/privacy",
      },
      "/reconfirm?token=test"
    );

    const hrefs = new Set(
      [...html.matchAll(/href="(?<href>[^"]+)"/gu)].map(
        (match) => match.groups?.href
      )
    );

    assert.isTrue(hrefs.has("https://example.ca/privacy"));
    assert.isTrue(hrefs.has("mailto:privacy@example.ca"));
  });

  it("stamps lang='en' dir='ltr' on English fallback blocks when rendering RTL locales", () => {
    for (const locale of ["ar", "he", "fa", "ur"] as const) {
      const promptHtml = reconfirmConsentPage(
        { ...baseReconfirmation, recipientLocale: locale },
        "/reconfirm?token=test"
      );

      assert.include(promptHtml, `<html lang="${locale}" dir="rtl"`);
      assert.include(promptHtml, '<h1 dir="ltr" lang="en">');
      assert.include(
        promptHtml,
        '<div class="mq-public-copy-fallback" dir="ltr" lang="en">'
      );

      const confirmedHtml = reconfirmedConsentPage({
        ...baseReconfirmation,
        consentExpiresAt: null,
        legalBasis: "express",
        recipientLocale: locale,
      });

      assert.include(confirmedHtml, '<h1 dir="ltr" lang="en">');
      assert.include(
        confirmedHtml,
        '<div class="mq-public-copy-fallback" dir="ltr" lang="en">'
      );

      const unavailableHtml = unavailableReconfirmLinkPage(undefined, locale);

      assert.include(unavailableHtml, '<h1 dir="ltr" lang="en">');
      assert.include(unavailableHtml, '<p dir="ltr" lang="en">');

      const limitedHtml = rateLimitedReconfirmPage(undefined, locale);

      assert.include(limitedHtml, '<h1 dir="ltr" lang="en">');
      assert.include(limitedHtml, '<p dir="ltr" lang="en">');
    }

    const frHtml = reconfirmConsentPage(
      { ...baseReconfirmation, recipientLocale: "fr" },
      "/reconfirm?token=test"
    );

    const frMain = frHtml.slice(
      frHtml.indexOf("<main"),
      frHtml.indexOf("</main>")
    );

    assert.notInclude(frMain, 'lang="en"');
    assert.notInclude(frMain, "mq-public-copy-fallback");
  });
});
