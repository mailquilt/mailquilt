import { describe, expect, it } from "vitest";

import {
  estimateDeliveredEmailSize,
  GMAIL_CLIP_LIMIT_BYTES,
  GMAIL_CLIP_WARNING_BYTES,
} from "./email-clip-meter.ts";

describe(estimateDeliveredEmailSize, () => {
  it("stays ok for small emails and counts footer, preheader, and open pixel overhead", () => {
    const base = estimateDeliveredEmailSize({
      addressLine: "Fernhill Coffee, 412 Cedar Lane, Portland, OR",
      html: "<html><body><p>Hello world</p></body></html>",
      preheader: null,
      trackClicks: false,
      trackOpens: false,
    });

    expect({
      clickTrackingDeltaBytes: base.clickTrackingDeltaBytes,
      footerOver400: base.footerBytes > 400,
      htmlBytes: base.htmlBytes,
      openPixelBytes: base.openPixelBytes,
      preheaderBytes: base.preheaderBytes,
      status: base.status,
      totalMatches: base.totalBytes === base.htmlBytes + base.footerBytes,
      trackedLinkCount: base.trackedLinkCount,
    }).toStrictEqual({
      clickTrackingDeltaBytes: 0,
      footerOver400: true,
      htmlBytes: 44,
      openPixelBytes: 0,
      preheaderBytes: 0,
      status: "ok",
      totalMatches: true,
      trackedLinkCount: 0,
    });

    const withPreheaderAndOpen = estimateDeliveredEmailSize({
      addressLine: "Fernhill Coffee, 412 Cedar Lane, Portland, OR",
      html: "<html><body><p>Hello world</p></body></html>",
      preheader: "Fresh single-origin bags roasting this week",
      trackClicks: false,
      trackOpens: true,
      trackingDomain: "track.fernhillcoffee.com",
    });

    expect({
      openPixelOver300: withPreheaderAndOpen.openPixelBytes > 300,
      preheaderOver700: withPreheaderAndOpen.preheaderBytes > 700,
      totalMatches:
        withPreheaderAndOpen.totalBytes ===
        withPreheaderAndOpen.htmlBytes +
          withPreheaderAndOpen.preheaderBytes +
          withPreheaderAndOpen.footerBytes +
          withPreheaderAndOpen.openPixelBytes,
    }).toStrictEqual({
      openPixelOver300: true,
      preheaderOver700: true,
      totalMatches: true,
    });
  });

  it("accounts for click-tracking URL rewrite expansion across trackable links and ignores non-trackable or internal links", () => {
    const linksHtml = [
      '<a href="https://example.com/a">A</a>',
      '<a href="https://example.com/b?ref=mail">B</a>',
      '<a href="mailto:hello@example.com">Mail</a>',
      '<a href="#top">Top</a>',
      '<a href="https://track.fernhillcoffee.com/unsubscribe?token=abc">Unsub</a>',
      '<!-- <a href="https://commented.example/ignored">Ignored</a> -->',
    ].join("");

    const withoutClicks = estimateDeliveredEmailSize({
      addressLine: "Fernhill Coffee, 412 Cedar Lane, Portland, OR",
      html: `<p>${linksHtml}</p>`,
      trackClicks: false,
      trackingDomain: "track.fernhillcoffee.com",
    });

    const withClicks = estimateDeliveredEmailSize({
      addressLine: "Fernhill Coffee, 412 Cedar Lane, Portland, OR",
      html: `<p>${linksHtml}</p>`,
      trackClicks: true,
      trackingDomain: "track.fernhillcoffee.com",
    });

    expect(withoutClicks.trackedLinkCount).toBe(0);
    expect(withoutClicks.clickTrackingDeltaBytes).toBe(0);
    expect(withClicks.trackedLinkCount).toBe(2);
    expect(withClicks.clickTrackingDeltaBytes).toBeGreaterThan(400);
    expect(withClicks.totalBytes).toBe(
      withoutClicks.totalBytes + withClicks.clickTrackingDeltaBytes
    );
  });

  it("transitions from ok to warning at 90 KiB and clipping at 102 KiB due to click-tracking expansion", () => {
    const manyLinks = Array.from(
      { length: 40 },
      (_, index) => `<a href="https://example.com/p/${index}">Read ${index}</a>`
    ).join("");

    const baseHtml = `<p>${"a".repeat(93 * 1024)}</p>${manyLinks}`;

    const untracked = estimateDeliveredEmailSize({
      addressLine: "Fernhill Coffee, 412 Cedar Lane, Portland, OR",
      html: baseHtml,
      trackClicks: false,
      trackOpens: false,
    });

    expect({
      status: untracked.status,
      withinWarningBand:
        untracked.totalBytes >= GMAIL_CLIP_WARNING_BYTES &&
        untracked.totalBytes < GMAIL_CLIP_LIMIT_BYTES,
    }).toStrictEqual({
      status: "warning",
      withinWarningBand: true,
    });

    const tracked = estimateDeliveredEmailSize({
      addressLine: "Fernhill Coffee, 412 Cedar Lane, Portland, OR",
      html: baseHtml,
      trackClicks: true,
      trackOpens: true,
      trackingDomain: "track.fernhillcoffee.com",
    });

    expect({
      overLimit: tracked.totalBytes >= GMAIL_CLIP_LIMIT_BYTES,
      status: tracked.status,
      trackedLinkCount: tracked.trackedLinkCount,
    }).toStrictEqual({
      overLimit: true,
      status: "clipping",
      trackedLinkCount: 40,
    });
  });

  it("accounts for localized footer wording and statutory legal footer bytes", () => {
    const english = estimateDeliveredEmailSize({
      addressLine: "Fernhill Coffee GmbH, Musterstraße 1, 10115 Berlin",
      html: "<html><body><p>Hallo Welt</p></body></html>",
      locale: "en",
      trackClicks: false,
      trackOpens: false,
    });

    const legalFooter = [
      "Fernhill Coffee GmbH · Amtsgericht Charlottenburg HRB 123456 B",
      "Geschäftsführung: Clara Beispiel · USt-IdNr.: DE123456789",
    ].join("\n");

    const germanWithImpressum = estimateDeliveredEmailSize({
      addressLine: "Fernhill Coffee GmbH, Musterstraße 1, 10115 Berlin",
      html: "<html><body><p>Hallo Welt</p></body></html>",
      legalFooter,
      locale: "de",
      trackClicks: false,
      trackOpens: false,
    });

    expect(germanWithImpressum.footerBytes).toBeGreaterThan(
      english.footerBytes + 120
    );
    expect(germanWithImpressum.totalBytes - english.totalBytes).toBe(
      germanWithImpressum.footerBytes - english.footerBytes
    );
  });
});
