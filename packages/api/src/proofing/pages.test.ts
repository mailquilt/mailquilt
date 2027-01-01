import { assert, describe, it } from "@effect/vitest";
import {
  CampaignIspBreakdown,
  CampaignLinkClick,
  CampaignReport,
} from "@repo/domain";
import { DateTime } from "effect";

import { publicLiveReportPage } from "./pages.ts";

const STAMP = DateTime.makeUnsafe("2026-12-30T14:22:00.000Z");

const SAMPLE_REPORT = new CampaignReport({
  abTest: null,
  botClicks: 367,
  bounced: 133,
  clicked: 1307,
  complained: 3,
  delivered: 14_687,
  failed: 30,
  feedbackTracked: true,
  hardBounced: 68,
  humanClicked: 940,
  ispBreakdown: [
    new CampaignIspBreakdown({
      bounced: 18,
      clicked: 468,
      complained: 1,
      delivered: 6812,
      hardBounced: 18,
      provider: "gmail",
      sent: 6850,
      softBounced: 0,
    }),
  ],
  links: [],
  opened: 6200,
  opensInflatedByPrivacyProtection: true,
  trackedDeliveredCount: 0,
  untrackedDeliveredCount: 0,
  reviewClicks: 0,
  sent: 14_820,
  softBounced: 65,
  unsubscribed: 44,
});

describe(publicLiveReportPage, () => {
  it("strips query strings, fragments, and userinfo from tracked links and aggregates by origin+pathname", () => {
    const html = publicLiveReportPage({
      data: {
        campaignStatus: "sent",
        campaignSubject: "Spring Survey",
        organizationName: "Fernhill Coffee",
        recipientsTotal: 250,
        report: new CampaignReport({
          ...SAMPLE_REPORT,
          links: [
            new CampaignLinkClick({
              botClicks: 1,
              humanClicks: 2,
              reviewClicks: 0,
              totalClicks: 3,
              uniqueClicks: 1,
              uniqueHumanClicks: 1,
              url: "https://alice:secret@example.com/survey?email=alice@example.com&name=Alice#section-1",
            }),
            new CampaignLinkClick({
              botClicks: 2,
              humanClicks: 4,
              reviewClicks: 0,
              totalClicks: 6,
              uniqueClicks: 2,
              uniqueHumanClicks: 2,
              url: "https://example.com/survey?email=bob@example.com&name=Bob",
            }),
          ],
        }),
        sentAt: STAMP,
        status: "ok",
        updatedAt: STAMP,
      },
      footer: {
        hosted: false,
        showAbuseLink: false,
      },
    });

    assert.isTrue(
      html.includes(
        "Aggregate metrics only. No subscriber personal data is included."
      )
    );

    const linkUrlMatch =
      /<span class="link-url">(?<host>[^<]+)<span class="link-url-path">(?<path>[^<]+)<\/span><\/span>/u.exec(
        html
      );

    assert.isNotNull(linkUrlMatch);
    assert.strictEqual(linkUrlMatch?.groups?.host, "example.com");
    assert.strictEqual(linkUrlMatch?.groups?.path, "/survey");
    assert.strictEqual(html.match(/class="links-row"/gu)?.length, 1);
    assert.isTrue(html.includes("6 human total, 3 bot clicks filtered"));
    assert.isFalse(html.includes("alice@"));
    assert.isFalse(html.includes("bob@"));
    assert.isFalse(html.includes("secret"));
    assert.isFalse(html.includes("name=Alice"));
    assert.isFalse(html.includes("#section-1"));

    const footerLinkMatch =
      /<span>Sent with <a href="(?<href>[^"]+)" rel="noopener noreferrer" target="_blank">Mailquilt<\/a><\/span>/u.exec(
        html
      );

    assert.isNotNull(footerLinkMatch?.groups?.href);

    const footerUrl = new URL(
      (footerLinkMatch?.groups?.href ?? "").replaceAll("&amp;", "&")
    );

    assert.strictEqual(footerUrl.origin, "https://mailquilt.com");
    assert.strictEqual(
      footerUrl.searchParams.get("utm_source"),
      "mailquilt_proofing"
    );
    assert.strictEqual(footerUrl.searchParams.get("utm_medium"), "public_page");
  });
});
