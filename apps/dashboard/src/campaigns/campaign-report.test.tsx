import { Campaign, CampaignReport, OrganizationIdSchema } from "@repo/domain";
import { screen, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import {
  CampaignReportSection,
  isLegacyClickReport,
} from "./campaign-report.tsx";
import { CAMPAIGN, ready, SENT } from "./test-campaigns.ts";

const ORG_ID = OrganizationIdSchema.make(ACME.id);
const REPORT_URL = `${CAMPAIGN}/report`;
const ISSUES_URL = `${CAMPAIGN}/issues`;

const decodedSentCampaign = Schema.decodeUnknownSync(
  Schema.toCodecJson(Campaign)
)({
  ...SENT,
  trackClicks: true,
  trackOpens: true,
});

const makeReportPayload = (
  overrides: Partial<typeof CampaignReport.Encoded> = {}
) => ({
  abTest: null,
  botClicks: 0,
  bounced: 0,
  clicked: 0,
  complained: 0,
  delivered: 1000,
  failed: 0,
  feedbackTracked: true,
  hardBounced: 0,
  humanClicked: 0,
  ispBreakdown: [],
  links: [],
  opened: 420,
  opensInflatedByPrivacyProtection: true,
  trackedDeliveredCount: 0,
  untrackedDeliveredCount: 0,
  reviewClicks: 0,
  sent: 1000,
  softBounced: 0,
  unsubscribed: 0,
  ...overrides,
});

const renderReportSection = () =>
  renderWithOrganizations(
    <CampaignReportSection
      campaign={decodedSentCampaign}
      organizationId={ORG_ID}
    />
  );

describe("CampaignReportSection Verified Human CTR vs Raw CTR", () => {
  beforeEach(() => {
    server.use(
      ...ready(),
      http.get(ISSUES_URL, () =>
        HttpResponse.json({
          issues: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        })
      )
    );
  });

  it("identifies legacy pre-NHI click reports accurately", () => {
    const decode = Schema.decodeUnknownSync(CampaignReport);

    expect({
      allBots: isLegacyClickReport(
        decode(makeReportPayload({ botClicks: 12, clicked: 12 }))
      ),
      legacy: isLegacyClickReport(decode(makeReportPayload({ clicked: 50 }))),
      mixed: isLegacyClickReport(
        decode(
          makeReportPayload({ botClicks: 8, clicked: 50, humanClicked: 42 })
        )
      ),
      zeroClicks: isLegacyClickReport(
        decode(makeReportPayload({ clicked: 0 }))
      ),
    }).toStrictEqual({
      allBots: false,
      legacy: true,
      mixed: false,
      zeroClicks: false,
    });
  });

  it("renders Verified human clicks alongside Raw clicks and per-link filtered bot breakdown", async () => {
    server.use(
      http.get(REPORT_URL, () =>
        HttpResponse.json(
          makeReportPayload({
            botClicks: 64,
            clicked: 214,
            humanClicked: 162,
            links: [
              {
                botClicks: 38,
                humanClicks: 138,
                reviewClicks: 4,
                totalClicks: 180,
                uniqueClicks: 146,
                uniqueHumanClicks: 118,
                url: "https://roastery.example/spring-single-origin",
              },
              {
                botClicks: 26,
                humanClicks: 52,
                reviewClicks: 2,
                totalClicks: 80,
                uniqueClicks: 74,
                uniqueHumanClicks: 52,
                url: "https://roastery.example/brew-guide",
              },
            ],
            reviewClicks: 6,
          })
        )
      )
    );

    renderReportSection();

    const region = await screen.findByRole("region", {
      name: "Campaign report",
    });

    await expect(
      within(region).findByText("Verified human clicks")
    ).resolves.toBeDefined();

    const table = within(region).getByRole("table", { name: "Link clicks" });

    expect({
      columnHeaders: within(table)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
      hasFilteredSummary:
        within(region).queryByText("64 bot clicks and 6 flagged for review") !==
        null,
      hasHumanRate: within(region).queryByText("16.2%") !== null,
      hasLinkSubline1:
        within(table).queryByText(
          "138 human total, 38 bot clicks filtered, 4 flagged for review"
        ) !== null,
      hasLinkSubline2:
        within(table).queryByText(
          "26 bot clicks filtered, 2 flagged for review"
        ) !== null,
      hasRawLabel: within(region).queryByText("Raw clicks") !== null,
      hasRawRate: within(region).queryByText("21.4%") !== null,
    }).toStrictEqual({
      columnHeaders: ["Link", "Human unique", "Raw unique", "Raw total"],
      hasFilteredSummary: true,
      hasHumanRate: true,
      hasLinkSubline1: true,
      hasLinkSubline2: true,
      hasRawLabel: true,
      hasRawRate: true,
    });
  });

  it("handles all-bot-click campaigns cleanly with 0% Verified Human CTR", async () => {
    server.use(
      http.get(REPORT_URL, () =>
        HttpResponse.json(
          makeReportPayload({
            botClicks: 45,
            clicked: 30,
            humanClicked: 0,
            links: [
              {
                botClicks: 45,
                humanClicks: 0,
                reviewClicks: 0,
                totalClicks: 45,
                uniqueClicks: 30,
                uniqueHumanClicks: 0,
                url: "https://roastery.example/all-bot",
              },
            ],
            reviewClicks: 0,
          })
        )
      )
    );

    renderReportSection();

    const region = await screen.findByRole("region", {
      name: "Campaign report",
    });

    await expect(
      within(region).findByText("Verified human clicks")
    ).resolves.toBeDefined();

    expect({
      hasFilteredCopy:
        within(region).queryByText("45 automated bot clicks filtered") !== null,
      hasRawLabel: within(region).queryByText("Raw clicks") !== null,
      hasRawRate: within(region).queryByText("3.0%") !== null,
    }).toStrictEqual({
      hasFilteredCopy: true,
      hasRawLabel: true,
      hasRawRate: true,
    });
  });

  it("omits the redundant Raw clicks row when zero clicks have been recorded", async () => {
    server.use(
      http.get(REPORT_URL, () => HttpResponse.json(makeReportPayload()))
    );

    renderReportSection();

    const region = await screen.findByRole("region", {
      name: "Campaign report",
    });

    await expect(
      within(region).findByText("Verified human clicks")
    ).resolves.toBeDefined();

    expect({
      hasEmptyLinks:
        within(region).queryByText("No link clicks recorded yet") !== null,
      hasRawLabel: within(region).queryByText("Raw clicks") !== null,
    }).toStrictEqual({
      hasEmptyLinks: true,
      hasRawLabel: false,
    });
  });

  it("falls back to legacy Clicked copy and 2-column link ledger for pre-NHI campaigns", async () => {
    server.use(
      http.get(REPORT_URL, () =>
        HttpResponse.json(
          makeReportPayload({
            botClicks: 0,
            clicked: 84,
            humanClicked: 0,
            links: [
              {
                botClicks: 0,
                humanClicks: 0,
                reviewClicks: 0,
                totalClicks: 105,
                uniqueClicks: 84,
                uniqueHumanClicks: 0,
                url: "https://roastery.example/legacy-post",
              },
            ],
            reviewClicks: 0,
          })
        )
      )
    );

    renderReportSection();

    const region = await screen.findByRole("region", {
      name: "Campaign report",
    });

    await expect(
      within(region).findByText("Recorded before bot-click filtering")
    ).resolves.toBeDefined();

    const table = within(region).getByRole("table", { name: "Link clicks" });

    expect({
      columnHeaders: within(table)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
      hasVerifiedHumanLabel:
        within(region).queryByText("Verified human clicks") !== null,
    }).toStrictEqual({
      columnHeaders: ["Link", "Unique", "Total"],
      hasVerifiedHumanLabel: false,
    });
  });

  it("shows Privacy-protected row, tracked CTR denominator, and inline notice when untrackedDeliveredCount > 0", async () => {
    server.use(
      http.get(REPORT_URL, () =>
        HttpResponse.json(
          makeReportPayload({
            delivered: 1000,
            humanClicked: 180,
            sent: 1000,
            trackedDeliveredCount: 900,
            untrackedDeliveredCount: 100,
          })
        )
      )
    );

    renderReportSection();

    const region = await screen.findByRole("region", {
      name: "Campaign report",
    });

    await expect(
      within(region).findByText("Privacy-protected (untracked)")
    ).resolves.toBeDefined();

    expect(
      within(region).getByText("180 of 900 tracked deliveries")
    ).toBeDefined();
    expect(within(region).getByText("20.0%")).toBeDefined();
    expect(
      within(region).getByText(
        "100 recipients received this campaign without tracking"
      )
    ).toBeDefined();
  });

  it("uses trackedDeliveredCount for Opened and describes open-rate denominator on open-only campaigns", async () => {
    const openOnlyCampaign = Schema.decodeUnknownSync(
      Schema.toCodecJson(Campaign)
    )({
      ...SENT,
      trackClicks: false,
      trackOpens: true,
    });

    server.use(
      http.get(REPORT_URL, () =>
        HttpResponse.json(
          makeReportPayload({
            delivered: 1000,
            opened: 180,
            opensInflatedByPrivacyProtection: false,
            sent: 1000,
            trackedDeliveredCount: 900,
            untrackedDeliveredCount: 100,
          })
        )
      )
    );

    renderWithOrganizations(
      <CampaignReportSection
        campaign={openOnlyCampaign}
        organizationId={ORG_ID}
      />
    );

    const region = await screen.findByRole("region", {
      name: "Campaign report",
    });

    await within(region).findByText("Privacy-protected (untracked)");
    const statusNotice = within(region).getByRole("status");

    expect({
      hasCtrClaim: statusNotice.textContent.includes("Verified human CTR"),
      hasOpenRateNotice: statusNotice.textContent.includes(
        "Open rate uses 900 tracked deliveries as its denominator."
      ),
      hasTrackedOpenedDetail:
        within(region).queryByText("180 of 900 tracked deliveries") !== null,
      hasTrackedOpenedRate: within(region).queryByText("20.0%") !== null,
    }).toStrictEqual({
      hasCtrClaim: false,
      hasOpenRateNotice: true,
      hasTrackedOpenedDetail: true,
      hasTrackedOpenedRate: true,
    });
  });
});
