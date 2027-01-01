import type { CampaignReport } from "@repo/domain";
import {
  Campaign,
  CampaignIdSchema,
  Organization,
  OrganizationIdSchema,
} from "@repo/domain";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { EditCampaignPage } from "./campaign-form-pages.tsx";
import { CampaignReportSection } from "./campaign-report.tsx";
import {
  CAMPAIGN,
  CAMPAIGNS,
  campaignPageDefaults,
  DRAFT,
  POSTMARK,
  ready,
  ROAST,
  SENT,
} from "./test-campaigns.ts";

const ORG_ID = OrganizationIdSchema.make(ACME.id);
const organization = Schema.decodeUnknownSync(Organization)(ACME);
const REPORT_URL = `${CAMPAIGN}/report`;
const ISSUES_URL = `${CAMPAIGN}/issues`;

const decodeCampaign = Schema.decodeUnknownSync(Schema.toCodecJson(Campaign));

const makeWinnerReport = (
  variants: (typeof CampaignReport.Encoded)["abTest"] extends null
    ? never
    : NonNullable<(typeof CampaignReport.Encoded)["abTest"]>["variants"],
  winnerSelectedBy: "auto" | "manual" = "auto"
) => ({
  abTest: {
    axis: "subject_preheader" as const,
    evaluationAt: "2026-12-10T16:00:00.000Z",
    evaluationWindowHours: 4,
    holdout: {
      bounced: 4,
      complained: 0,
      delivered: 796,
      failed: 0,
      hardBounced: 3,
      humanClicked: 92,
      rawClicked: 128,
      sent: 800,
      softBounced: 1,
      total: 800,
      unsubscribed: 3,
      verifiedHumanCtr: 0.1156,
    },
    phase: "completed" as const,
    samplePercent: 20,
    testCount: 200,
    variants,
    winnerSelectedAt: "2026-12-10T16:00:05.000Z",
    winnerSelectedBy,
    winnerVariantId: "B" as const,
    winningMetric: "verified_human_ctr" as const,
  },
  botClicks: 13,
  bounced: 5,
  clicked: 161,
  complained: 0,
  delivered: 995,
  failed: 0,
  feedbackTracked: true,
  hardBounced: 4,
  humanClicked: 112,
  ispBreakdown: [],
  links: [],
  opened: 94,
  opensInflatedByPrivacyProtection: true,
  trackedDeliveredCount: 0,
  untrackedDeliveredCount: 0,
  reviewClicks: 0,
  sent: 1000,
  softBounced: 1,
  unsubscribed: 4,
});

const baseVariantA = {
  bounced: 1,
  complained: 0,
  delivered: 99,
  failed: 0,
  hardBounced: 1,
  humanClicked: 8,
  rawClicked: 14,
  sent: 100,
  softBounced: 0,
  subject: "Subject A",
  unsubscribed: 0,
  variantId: "A" as const,
  verifiedHumanCtr: 0.0808,
};

const baseVariantB = {
  bounced: 0,
  complained: 0,
  delivered: 100,
  failed: 0,
  hardBounced: 0,
  humanClicked: 12,
  rawClicked: 19,
  sent: 100,
  softBounced: 0,
  subject: "Subject B",
  unsubscribed: 1,
  variantId: "B" as const,
  verifiedHumanCtr: 0.12,
};

const makeSentAbCampaign = (winnerSelectedBy: "auto" | "manual" = "auto") =>
  decodeCampaign({
    ...SENT,
    abState: {
      evaluationAt: "2026-12-10T16:00:00.000Z",
      holdoutCount: 800,
      phase: "completed",
      testCount: 200,
      winnerSelectedAt: "2026-12-10T16:00:05.000Z",
      winnerSelectedBy,
      winnerVariantId: "B",
    },
    abTest: {
      axis: "subject_preheader",
      evaluationWindowHours: 4,
      samplePercent: 20,
      variants: [
        {
          document: null,
          format: null,
          html: null,
          id: "A",
          markdown: null,
          preheader: null,
          subject: "Subject A",
        },
        {
          document: null,
          format: null,
          html: null,
          id: "B",
          markdown: null,
          preheader: null,
          subject: "Subject B",
        },
      ],
      winningMetric: "verified_human_ctr",
    },
    trackClicks: true,
  });

const makeAbDraft = (winningMetric: "manual" | "verified_human_ctr") => ({
  ...DRAFT,
  abTest: {
    axis: "subject_preheader" as const,
    evaluationWindowHours: 4,
    samplePercent: 20,
    variants: [
      {
        document: null,
        format: null,
        html: null,
        id: "A" as const,
        markdown: null,
        preheader: null,
        subject: "Subject A",
      },
      {
        document: null,
        format: null,
        html: null,
        id: "B" as const,
        markdown: null,
        preheader: null,
        subject: "Subject B",
      },
    ],
    winningMetric,
  },
  format: "html" as const,
  html: "<p>Hello world</p>",
  listIds: [ROAST.id],
  providerConnectionId: POSTMARK.id,
  subject: "Subject A",
  trackClicks: true,
});

describe("Campaign A/B power and confidence guardrails", () => {
  beforeEach(() => {
    server.use(
      ...ready({
        connections: [{ ...POSTMARK, webhookConfigured: true }],
        lists: [ROAST],
        recipients: 1000,
      }),
      ...campaignPageDefaults,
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

  it("shows the calm sample-power hint in Settings below 500 per variant and adapts for manual selection", async () => {
    const connections = [{ ...POSTMARK, webhookConfigured: true }];

    server.use(
      http.get(`${CAMPAIGNS}/${DRAFT.id}`, () =>
        HttpResponse.json(makeAbDraft("verified_human_ctr"))
      ),
      ...ready({ connections, lists: [ROAST], recipients: 1000 })
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );
    await screen.findByDisplayValue("Subject A");
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));

    const autoDialog = await screen.findByRole("dialog", {
      name: "Campaign settings",
    });

    const autoHint = await within(autoDialog).findByText(
      /Small test slice \(100 per variant\): a 1–2 click difference may be noise\./u
    );

    expect(autoHint.textContent).toContain(
      "or consider manual winner selection"
    );
    cleanup();

    server.use(
      http.get(`${CAMPAIGNS}/${DRAFT.id}`, () =>
        HttpResponse.json(makeAbDraft("manual"))
      )
    );
    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );
    await screen.findByDisplayValue("Subject A");
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));

    const manualDialog = await screen.findByRole("dialog", {
      name: "Campaign settings",
    });

    const manualHint = await within(manualDialog).findByText(
      /Small test slice \(100 per variant\): a 1–2 click difference may be noise\./u
    );

    expect(manualHint.textContent).not.toContain("manual winner selection");
    expect(manualHint.textContent).toContain(
      "500+ per variant for clearer results"
    );
  });

  it("hides the sample-power hint in Settings when per-variant split reaches 500", async () => {
    const connections = [{ ...POSTMARK, webhookConfigured: true }];

    server.use(
      http.get(`${CAMPAIGNS}/${DRAFT.id}`, () =>
        HttpResponse.json(makeAbDraft("verified_human_ctr"))
      ),
      ...ready({ connections, lists: [ROAST], recipients: 5000 })
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );
    await screen.findByDisplayValue("Subject A");
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Campaign settings",
    });

    await within(dialog).findByText(/10% Variant A \(500\)/u);
    expect(within(dialog).queryByText(/Small test slice/u)).toBeNull();
  });

  it("shows calm confidence note on noisy A/B reports", async () => {
    server.use(
      http.get(REPORT_URL, () =>
        HttpResponse.json(makeWinnerReport([baseVariantA, baseVariantB]))
      )
    );
    renderWithOrganizations(
      <CampaignReportSection
        campaign={makeSentAbCampaign("auto")}
        organizationId={ORG_ID}
      />
    );

    await expect(
      screen.findByText(
        "Small sample signal: the difference across 99+ delivered per variant isn’t statistically conclusive."
      )
    ).resolves.toBeDefined();
  });

  it("uses close-result copy instead of small-sample wording when delivered per variant is 500+", async () => {
    server.use(
      http.get(REPORT_URL, () =>
        HttpResponse.json(
          makeWinnerReport([
            {
              ...baseVariantA,
              delivered: 5000,
              humanClicked: 500,
              verifiedHumanCtr: 0.1,
            },
            {
              ...baseVariantB,
              delivered: 5000,
              humanClicked: 525,
              verifiedHumanCtr: 0.105,
            },
          ])
        )
      )
    );
    renderWithOrganizations(
      <CampaignReportSection
        campaign={makeSentAbCampaign("auto")}
        organizationId={ORG_ID}
      />
    );

    await expect(
      screen.findByText(
        "Close result: the difference across 5,000+ delivered per variant is within normal variation and isn’t statistically conclusive."
      )
    ).resolves.toBeDefined();
  });

  it("shows zero-click tie-break note only for auto-selected winners", async () => {
    const zeroClickVariants = [
      { ...baseVariantA, humanClicked: 0, verifiedHumanCtr: 0 },
      { ...baseVariantB, humanClicked: 0, verifiedHumanCtr: 0 },
    ];

    server.use(
      http.get(REPORT_URL, () =>
        HttpResponse.json(makeWinnerReport(zeroClickVariants, "auto"))
      )
    );
    renderWithOrganizations(
      <CampaignReportSection
        campaign={makeSentAbCampaign("auto")}
        organizationId={ORG_ID}
      />
    );
    await screen.findByText(
      "No verified human clicks were recorded in the test slice, so the winner fell back to tie-break order."
    );
    cleanup();

    server.use(
      http.get(REPORT_URL, () =>
        HttpResponse.json(makeWinnerReport(zeroClickVariants, "manual"))
      )
    );
    renderWithOrganizations(
      <CampaignReportSection
        campaign={makeSentAbCampaign("manual")}
        organizationId={ORG_ID}
      />
    );
    await screen.findByRole("table", { name: "A/B test comparison" });
    expect(screen.queryByText(/No verified human clicks/u)).toBeNull();
  });

  it("hides confidence notes when the top two variants are statistically meaningful", async () => {
    server.use(
      http.get(REPORT_URL, () =>
        HttpResponse.json(
          makeWinnerReport([
            {
              ...baseVariantA,
              delivered: 500,
              humanClicked: 40,
              verifiedHumanCtr: 0.08,
            },
            {
              ...baseVariantB,
              delivered: 500,
              humanClicked: 75,
              verifiedHumanCtr: 0.15,
            },
          ])
        )
      )
    );
    renderWithOrganizations(
      <CampaignReportSection
        campaign={makeSentAbCampaign("auto")}
        organizationId={ORG_ID}
      />
    );
    await screen.findByRole("table", { name: "A/B test comparison" });
    expect(screen.queryByText(/Small sample signal/u)).toBeNull();
    expect(screen.queryByText(/Close result/u)).toBeNull();
    expect(screen.queryByText(/No verified human clicks/u)).toBeNull();
  });

  it("shows a calm no-CTR-difference note when delivered variants tie even with unequal denominators", async () => {
    server.use(
      http.get(REPORT_URL, () =>
        HttpResponse.json(
          makeWinnerReport([
            {
              ...baseVariantA,
              delivered: 200,
              humanClicked: 20,
              verifiedHumanCtr: 0.1,
            },
            {
              ...baseVariantB,
              delivered: 400,
              humanClicked: 40,
              verifiedHumanCtr: 0.1,
            },
          ])
        )
      )
    );
    renderWithOrganizations(
      <CampaignReportSection
        campaign={makeSentAbCampaign("auto")}
        organizationId={ORG_ID}
      />
    );
    await expect(
      screen.findByText(
        "No verified human CTR difference across 200+ delivered per variant, so the result isn’t statistically conclusive."
      )
    ).resolves.toBeDefined();
  });
});
