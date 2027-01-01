import { assert, describe, it } from "@effect/vitest";
import { DateTime } from "effect";

import { reconfirmEmailHtml, reconfirmEmailText } from "./reconfirm-email.ts";
import {
  daysUntilConsentExpiry,
  defaultConsentExpiresAt,
  isSubscriptionActive,
  isSubscriptionConsentExpired,
  legalBasisRank,
  parseCsvConsentExpiresAtValue,
  parseCsvLegalBasisValue,
  resolveConsentExpiryInput,
} from "./subscription.ts";

describe("CASL implied-consent expiry helpers", () => {
  it("computes +24 months for implied_purchase and +6 months for implied_inquiry with month-end clamping", () => {
    const start = DateTime.makeUnsafe("2026-08-31T12:00:00.000Z");
    const purchaseExpiry = defaultConsentExpiresAt("implied_purchase", start);
    const inquiryExpiry = defaultConsentExpiresAt("implied_inquiry", start);

    assert.isNotNull(purchaseExpiry);
    assert.strictEqual(
      DateTime.formatIso(purchaseExpiry),
      "2028-08-31T12:00:00.000Z"
    );

    assert.isNotNull(inquiryExpiry);
    assert.strictEqual(
      DateTime.formatIso(inquiryExpiry),
      "2027-02-28T12:00:00.000Z"
    );

    const leapDay = DateTime.makeUnsafe("2024-02-29T00:00:00.000Z");
    const leapPurchase = defaultConsentExpiresAt("implied_purchase", leapDay);

    assert.isNotNull(leapPurchase);
    assert.strictEqual(
      DateTime.formatIso(leapPurchase),
      "2026-02-28T00:00:00.000Z"
    );

    assert.isNull(defaultConsentExpiresAt("express", start));
    assert.isNull(defaultConsentExpiresAt("legitimate_interest", start));
  });

  it("allows explicit overrides for implied bases and rejects expiry on express or legitimate_interest", () => {
    const now = DateTime.makeUnsafe("2027-01-01T00:00:00.000Z");
    const custom = DateTime.makeUnsafe("2027-09-15T00:00:00.000Z");

    const impliedOverride = resolveConsentExpiryInput(
      "implied_purchase",
      custom,
      now
    );

    assert.isTrue(impliedOverride.ok);

    if (impliedOverride.ok) {
      assert.strictEqual(
        impliedOverride.consentExpiresAt === null
          ? null
          : DateTime.formatIso(impliedOverride.consentExpiresAt),
        "2027-09-15T00:00:00.000Z"
      );
    }

    const expressWithExpiry = resolveConsentExpiryInput("express", custom, now);

    assert.isFalse(expressWithExpiry.ok);

    const legitimateWithExpiry = resolveConsentExpiryInput(
      "legitimate_interest",
      custom,
      now
    );

    assert.isFalse(legitimateWithExpiry.ok);
  });

  it("evaluates active, expired, and days remaining accurately", () => {
    const now = DateTime.makeUnsafe("2027-01-10T00:00:00.000Z");

    assert.isFalse(
      isSubscriptionConsentExpired({ consentExpiresAt: null }, now)
    );
    assert.isTrue(
      isSubscriptionActive(
        { consentExpiresAt: null, status: "subscribed" },
        now
      )
    );
    assert.isTrue(isSubscriptionConsentExpired({ consentExpiresAt: now }, now));
    assert.isFalse(
      isSubscriptionActive({ consentExpiresAt: now, status: "subscribed" }, now)
    );

    const in14Days = DateTime.makeUnsafe("2027-01-24T00:00:00.000Z");

    assert.strictEqual(
      daysUntilConsentExpiry({ consentExpiresAt: in14Days }, now),
      14
    );

    const expiredYesterday = DateTime.makeUnsafe("2027-01-09T00:00:00.000Z");

    assert.strictEqual(
      daysUntilConsentExpiry({ consentExpiresAt: expiredYesterday }, now),
      -1
    );
  });

  it("orders legal basis ranks monotonically so express outranks implied bases", () => {
    assert.isAbove(
      legalBasisRank("express"),
      legalBasisRank("legitimate_interest")
    );
    assert.isAbove(
      legalBasisRank("legitimate_interest"),
      legalBasisRank("implied_purchase")
    );
    assert.isAbove(
      legalBasisRank("implied_purchase"),
      legalBasisRank("implied_inquiry")
    );
  });

  it("parses CSV legal basis and expiry cells cleanly while treating blanks as null", () => {
    assert.deepStrictEqual(parseCsvLegalBasisValue(""), {
      ok: true,
      value: null,
    });
    assert.deepStrictEqual(parseCsvLegalBasisValue("Implied Purchase"), {
      ok: true,
      value: "implied_purchase",
    });
    assert.deepStrictEqual(parseCsvLegalBasisValue("double-opt-in"), {
      ok: true,
      value: "express",
    });
    assert.isFalse(parseCsvLegalBasisValue("magic").ok);

    assert.deepStrictEqual(parseCsvConsentExpiresAtValue("   "), {
      ok: true,
      value: null,
    });
    const parsedDate = parseCsvConsentExpiresAtValue("2028-04-15");

    assert.isTrue(parsedDate.ok);

    if (parsedDate.ok && parsedDate.value !== null) {
      assert.strictEqual(
        DateTime.formatIso(parsedDate.value),
        "2028-04-15T00:00:00.000Z"
      );
    }

    assert.isFalse(parseCsvConsentExpiresAtValue("2027-02-30").ok);
    assert.isFalse(parseCsvConsentExpiresAtValue("not-a-date").ok);
  });

  it("strictly validates ISO-8601 consent_expires_at strings, rejects rolling/non-ISO dates, and defaults naive datetimes to UTC", () => {
    const naiveIso = parseCsvConsentExpiresAtValue("2028-04-15T12:00:00");

    assert.isTrue(naiveIso.ok);

    if (naiveIso.ok && naiveIso.value !== null) {
      assert.strictEqual(
        DateTime.toEpochMillis(naiveIso.value),
        Date.UTC(2028, 3, 15, 12, 0, 0, 0)
      );
      assert.strictEqual(
        DateTime.formatIso(naiveIso.value),
        "2028-04-15T12:00:00.000Z"
      );
    }

    const spaceWithOffset = parseCsvConsentExpiresAtValue(
      "2028-04-15 12:30:45.123456+02:00"
    );

    assert.isTrue(spaceWithOffset.ok);

    if (spaceWithOffset.ok && spaceWithOffset.value !== null) {
      assert.strictEqual(
        DateTime.formatIso(spaceWithOffset.value),
        "2028-04-15T10:30:45.123Z"
      );
    }

    const leapDay = parseCsvConsentExpiresAtValue("2028-02-29T00:00:00Z");
    assert.isTrue(leapDay.ok);

    const invalidInputs = [
      "2028-02-31T00:00:00Z",
      "2027-02-29T12:00:00Z",
      "2028-04-31T00:00:00Z",
      "2028-13-01T00:00:00Z",
      "2028-04-15T24:00:00Z",
      "2028-04-15T12:60:00Z",
      "2028-04-15T12:00:60Z",
      "2028-04-15T12:00:00+24:00",
      "2028-04-15T12:00:00+02:60",
      "0",
      "1",
      "2028",
      "2028-04",
      "+200000-01-01T00:00:00Z",
      "-000100-01-01T00:00:00Z",
      "April 15, 2028",
    ];

    for (const bad of invalidInputs) {
      assert.isFalse(
        parseCsvConsentExpiresAtValue(bad).ok,
        `expected invalid CSV expiry to be rejected: ${bad}`
      );
    }
  });

  it("renders localized re-confirmation emails with escaped HTML content", () => {
    const html = reconfirmEmailHtml({
      addressLine: "North Co, 123 Rue Saint-Paul",
      expiresDateLabel: "Apr 15, 2027",
      listName: "Roast <Releases>",
      locale: "fr-CA",
      organizationName: "Café & Co",
      reconfirmUrl: "https://public.example/reconfirm?token=abc&v=1",
    });

    assert.include(html, 'lang="fr-CA"');
    assert.include(html, "Roast &lt;Releases&gt;");
    assert.include(html, "Café &amp; Co");
    assert.include(html, "Apr 15, 2027");
    const hrefMatch = /href="(?<href>[^"]+)"/u.exec(html);
    assert.strictEqual(
      hrefMatch?.groups?.href,
      "https://public.example/reconfirm?token=abc&amp;v=1"
    );

    const text = reconfirmEmailText({
      addressLine: "North Co, 123 Rue Saint-Paul",
      expiresDateLabel: "Apr 15, 2027",
      listName: "Roast Releases",
      locale: "en",
      organizationName: "North Co",
      reconfirmUrl: "https://public.example/reconfirm?token=abc",
    });

    assert.include(text, "Confirm express consent:");

    const textUrlLine = text
      .split("\n")
      .find((line) => line.startsWith("https://"));

    assert.strictEqual(
      textUrlLine,
      "https://public.example/reconfirm?token=abc"
    );
    assert.include(text, "North Co, 123 Rue Saint-Paul");

    const noticeHtml = reconfirmEmailHtml({
      addressLine: null,
      expiresDateLabel: null,
      grievanceOfficerContact: "mailto:privacy@example.ca",
      listName: "Roast Releases",
      locale: "en",
      organizationName: "North Co",
      privacyNoticeUrl: "https://example.ca/privacy",
      reconfirmUrl: "https://public.example/reconfirm?token=abc",
    });

    const noticeHrefs = new Set(
      [...noticeHtml.matchAll(/href="(?<href>[^"]+)"/gu)].map(
        (match) => match.groups?.href
      )
    );

    assert.isTrue(noticeHrefs.has("https://example.ca/privacy"));
    assert.isTrue(noticeHrefs.has("mailto:privacy@example.ca"));

    const noticeText = reconfirmEmailText({
      addressLine: null,
      expiresDateLabel: null,
      grievanceOfficerContact: "mailto:privacy@example.ca",
      listName: "Roast Releases",
      locale: "en",
      organizationName: "North Co",
      privacyNoticeUrl: "https://example.ca/privacy",
      reconfirmUrl: "https://public.example/reconfirm?token=abc",
    });

    const noticeLines = noticeText.split("\n");

    assert.isTrue(
      noticeLines.includes("Privacy notice: https://example.ca/privacy")
    );
    assert.isTrue(
      noticeLines.includes("Grievance officer: mailto:privacy@example.ca")
    );
  });

  it("derives reconfirmEmailHtml lang and dir from resolved copy locale rather than stamping dir=rtl on English fallback", () => {
    for (const rtlLocale of ["ar", "he", "fa", "ur"] as const) {
      const html = reconfirmEmailHtml({
        addressLine: null,
        expiresDateLabel: "Apr 15, 2027",
        listName: "Newsletter",
        locale: rtlLocale,
        organizationName: "North Co",
        reconfirmUrl: "https://public.example/reconfirm?token=abc",
      });

      assert.include(html, '<html lang="en" dir="ltr">');
      assert.include(html, '<body dir="ltr"');
      assert.notInclude(html, 'dir="rtl"');
      assert.notInclude(html, "direction:rtl");
    }

    const arWithNotice = reconfirmEmailHtml({
      addressLine: null,
      expiresDateLabel: null,
      grievanceOfficerContact: "privacy@example.com",
      grievanceOfficerLabel: "مسؤول الخصوصية",
      legalFooter: "إشعار قانوني",
      listName: "Newsletter",
      locale: "ar",
      organizationName: "North Co",
      reconfirmUrl: "https://public.example/reconfirm?token=abc",
    });

    assert.include(arWithNotice, '<html lang="en" dir="ltr">');
    assert.include(arWithNotice, '<body dir="ltr"');
    assert.include(arWithNotice, '<p lang="ar" dir="rtl"');

    const frHtml = reconfirmEmailHtml({
      addressLine: null,
      expiresDateLabel: null,
      listName: "Infolettre",
      locale: "fr",
      organizationName: "Nord",
      reconfirmUrl: "https://public.example/reconfirm?token=abc",
    });

    assert.include(frHtml, '<html lang="fr" dir="ltr">');
    assert.include(frHtml, "Confirmer mon consentement exprès");
  });
});
