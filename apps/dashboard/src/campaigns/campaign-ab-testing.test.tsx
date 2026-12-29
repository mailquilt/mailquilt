import type { CampaignReport } from "@repo/domain";
import {
  Campaign,
  CampaignDraft,
  CampaignIdSchema,
  Organization,
  OrganizationIdSchema,
  PickAbWinnerInput,
} from "@repo/domain";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import {
  makeTemplateSummaryFixture,
  TEMPLATE_VERSION_DEFAULTS,
} from "../templates/test-templates.ts";
import { server } from "../test-setup.ts";
import { EditCampaignPage } from "./campaign-form-pages.tsx";
import { CampaignReportSection } from "./campaign-report.tsx";
import { CampaignReviewDrawer } from "./campaign-studio-review-drawer.tsx";
import { useRecipientCount } from "./campaigns-api.ts";
import { SendCampaignDialog } from "./send-campaign-dialog.tsx";
import {
  CAMPAIGN,
  CAMPAIGNS,
  campaignPageDefaults,
  DRAFT,
  POSTMARK,
  ready,
  ROAST,
  SENDING,
  SENT,
} from "./test-campaigns.ts";

const ORG_ID = OrganizationIdSchema.make(ACME.id);
const organization = Schema.decodeUnknownSync(Organization)(ACME);
const REPORT_URL = `${CAMPAIGN}/report`;
const ISSUES_URL = `${CAMPAIGN}/issues`;
const AB_WINNER_URL = `${CAMPAIGN}/ab-winner`;

const noop = () => {
  void 0;
};

const ReviewDrawerWithCount = ({
  campaign,
}: {
  readonly campaign: Campaign;
}) => {
  const recipientCount = useRecipientCount(ORG_ID, {
    excludedListIds: [],
    excludedSegmentIds: [],
    listIds: campaign.listIds,
    segmentIds: [],
  });

  const ref = { current: null };

  return (
    <CampaignReviewDrawer
      billing={undefined}
      campaign={campaign}
      connections={[]}
      domains={[]}
      lists={[]}
      onOpenChange={noop}
      onOpenSchedule={noop}
      onOpenSend={noop}
      onOpenSettings={noop}
      open
      organization={organization}
      publicPagesOrigin={null}
      recipientCount={recipientCount}
      refusal={undefined}
      savingBeforeReview={false}
      segments={[]}
      trackingDomainRequired={false}
      triggerRef={ref}
    />
  );
};

const decodeCampaign = Schema.decodeUnknownSync(Schema.toCodecJson(Campaign));
const decodeDraftPayload = Schema.decodeUnknownSync(CampaignDraft);
const decodePickInput = Schema.decodeUnknownSync(PickAbWinnerInput);

const isSwitchDisabled = (element: HTMLElement) =>
  Object.hasOwn(element.dataset, "disabled") ||
  element.getAttribute("aria-disabled") === "true" ||
  (element instanceof HTMLButtonElement && element.disabled);

const readInputValue = (element: HTMLElement) =>
  element instanceof HTMLInputElement ? element.value : "";

const isBeforeInDom = (first: Node, second: Node) =>
  Math.floor(
    first.compareDocumentPosition(second) / Node.DOCUMENT_POSITION_FOLLOWING
  ) %
    2 ===
  1;

const makeAbRunningReport = (
  overrides: Partial<typeof CampaignReport.Encoded> = {}
) => ({
  abTest: {
    axis: "subject_preheader" as const,
    evaluationAt: "2026-12-10T16:00:00.000Z",
    evaluationWindowHours: 4,
    holdout: {
      bounced: 0,
      complained: 0,
      delivered: 0,
      failed: 0,
      hardBounced: 0,
      humanClicked: 0,
      rawClicked: 0,
      sent: 0,
      softBounced: 0,
      total: 800,
      unsubscribed: 0,
      verifiedHumanCtr: 0,
    },
    phase: "awaiting_winner" as const,
    samplePercent: 20,
    testCount: 200,
    variants: [
      {
        bounced: 1,
        complained: 0,
        delivered: 99,
        failed: 0,
        hardBounced: 1,
        humanClicked: 8,
        rawClicked: 14,
        sent: 100,
        softBounced: 0,
        subject: "Autumn harvest is here",
        unsubscribed: 0,
        variantId: "A" as const,
        verifiedHumanCtr: 0.0808,
      },
      {
        bounced: 0,
        complained: 0,
        delivered: 100,
        failed: 0,
        hardBounced: 0,
        humanClicked: 12,
        rawClicked: 19,
        sent: 100,
        softBounced: 0,
        subject: "Taste this week’s washed Ethiopian micro-lot",
        unsubscribed: 1,
        variantId: "B" as const,
        verifiedHumanCtr: 0.12,
      },
    ],
    winnerSelectedAt: null,
    winnerSelectedBy: null,
    winnerVariantId: null,
    winningMetric: "verified_human_ctr" as const,
  },
  botClicks: 13,
  bounced: 1,
  clicked: 33,
  complained: 0,
  delivered: 199,
  failed: 0,
  feedbackTracked: true,
  hardBounced: 1,
  humanClicked: 20,
  ispBreakdown: [],
  links: [],
  opened: 94,
  opensInflatedByPrivacyProtection: true,
  reviewClicks: 0,
  sent: 200,
  softBounced: 0,
  unsubscribed: 1,
  ...overrides,
});

const makeAbWinnerReport = (
  overrides: Partial<typeof CampaignReport.Encoded> = {}
) => ({
  ...makeAbRunningReport(),
  abTest: {
    ...makeAbRunningReport().abTest,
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
    winnerSelectedAt: "2026-12-10T16:00:05.000Z",
    winnerSelectedBy: "auto" as const,
    winnerVariantId: "B" as const,
  },
  delivered: 995,
  sent: 1000,
  ...overrides,
});

describe("Campaign A/B testing setup and report UI", () => {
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

  it("configures Subject & preheader A/B test with paired preview text, guardrail mutual exclusion, and click-tracking conflict resolution", async () => {
    server.use(
      http.get(`${CAMPAIGNS}/${DRAFT.id}`, () =>
        HttpResponse.json({
          ...DRAFT,
          format: "markdown",
          html: "<p>Hello world</p>",
          listIds: [ROAST.id],
          markdown: "Hello world",
          providerConnectionId: POSTMARK.id,
          subject: "Autumn harvest is here",
          trackClicks: true,
          trackOpens: true,
        })
      ),
      http.put(`${CAMPAIGNS}/${DRAFT.id}`, async ({ request }) => {
        const body = decodeDraftPayload(await request.json());

        return HttpResponse.json({
          ...DRAFT,
          abState: null,
          abTest:
            body.abTest === null || body.abTest === undefined
              ? null
              : {
                  axis: body.abTest.axis,
                  evaluationWindowHours: body.abTest.evaluationWindowHours ?? 4,
                  samplePercent: body.abTest.samplePercent ?? 20,
                  variants: body.abTest.variants.map((variant) => ({
                    document: variant.document ?? null,
                    format: variant.format ?? null,
                    html: variant.html ?? null,
                    id: variant.id,
                    markdown: variant.markdown ?? null,
                    preheader: variant.preheader ?? null,
                    subject: variant.subject,
                  })),
                  winningMetric:
                    body.abTest.winningMetric ?? "verified_human_ctr",
                },
          format: body.format ?? DRAFT.format,
          from: body.from ?? DRAFT.from,
          html: body.html,
          listIds: body.listIds,
          markdown: body.markdown ?? null,
          preheader: body.preheader ?? null,
          providerConnectionId: body.providerConnectionId ?? null,
          revision: 2,
          sampleFirst: body.sampleFirst ?? false,
          subject: body.subject,
          trackClicks: body.trackClicks ?? true,
          trackOpens: body.trackOpens ?? true,
        });
      })
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );

    await screen.findByDisplayValue("Autumn harvest is here");
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));

    const settingsDialog = await screen.findByRole("dialog", {
      name: "Campaign settings",
    });

    fireEvent.click(
      within(settingsDialog).getByRole("switch", { name: "A/B test" })
    );

    const sampleFirstSwitch = within(settingsDialog).getByRole("switch", {
      name: /Sample-first sending/u,
    });

    const warmupSwitch = within(settingsDialog).getByRole("switch", {
      name: /Progressive warm-up ramp/u,
    });

    const settingsCopy = settingsDialog.textContent;

    fireEvent.click(
      within(settingsDialog).getByRole("switch", { name: /Track clicks/u })
    );

    const conflictAlert = await within(settingsDialog).findByRole("alert");
    const conflictCopy = conflictAlert.textContent;

    fireEvent.click(
      within(conflictAlert).getByRole("button", {
        name: "Enable click tracking",
      })
    );

    await waitFor(() => {
      expect(within(settingsDialog).queryByRole("alert")).toBeNull();
    });

    fireEvent.click(
      within(settingsDialog).getByRole("button", { name: "Done" })
    );

    const subjectA = screen.getByLabelText("Variant A subject");
    const subjectB = screen.getByLabelText("Variant B subject");

    fireEvent.change(subjectB, {
      target: { value: "Fresh Ethiopian micro-lot" },
    });

    const [revealPreviewButton] = screen.getAllByRole("button", {
      name: "+ Preview text",
    });

    if (revealPreviewButton !== undefined) {
      fireEvent.click(revealPreviewButton);
    }

    const preheaderA = screen.getByLabelText("Variant A preview text");
    const preheaderB = screen.getByLabelText("Variant B preview text");

    fireEvent.change(preheaderA, {
      target: { value: "Preview copy for A" },
    });
    fireEvent.change(preheaderB, {
      target: { value: "Preview copy for B" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    const reviewDialog = await screen.findByRole("dialog", {
      name: "Review & send",
    });

    expect({
      conflictHasGuidance: conflictCopy.includes(
        "Enable click tracking to pick a winner by verified human clicks"
      ),
      hasGuardrailCopy: settingsCopy.includes(
        "Automatic bounce and complaint pause guardrails stay active."
      ),
      hasMppNote: settingsCopy.includes(
        "Excludes Apple Mail automated opens and security scanners."
      ),
      hasReconciledSplit: reviewDialog.textContent.includes(
        "100 Variant A, 100 Variant B, 800 holdout sent after 4 hours"
      ),
      hasStartCta:
        within(reviewDialog).queryByRole("button", {
          name: "Start A/B test",
        }) !== null,
      preheaderA: readInputValue(preheaderA),
      preheaderB: readInputValue(preheaderB),
      sampleFirstDisabled: isSwitchDisabled(sampleFirstSwitch),
      subjectA: readInputValue(subjectA),
      subjectB: readInputValue(subjectB),
      warmupDisabled: isSwitchDisabled(warmupSwitch),
    }).toStrictEqual({
      conflictHasGuidance: true,
      hasGuardrailCopy: true,
      hasMppNote: true,
      hasReconciledSplit: true,
      hasStartCta: true,
      preheaderA: "Preview copy for A",
      preheaderB: "Preview copy for B",
      sampleFirstDisabled: true,
      subjectA: "Autumn harvest is here",
      subjectB: "Fresh Ethiopian micro-lot",
      warmupDisabled: true,
    });
  });

  it("switches between Variant A and Variant B bodies on the Email content axis", async () => {
    server.use(
      http.get(`${CAMPAIGNS}/${DRAFT.id}`, () =>
        HttpResponse.json({
          ...DRAFT,
          abTest: {
            axis: "content",
            evaluationWindowHours: 4,
            samplePercent: 20,
            variants: [
              {
                document: null,
                format: "markdown",
                html: "<p>Body A</p>",
                id: "A",
                markdown: "Body A markdown",
                preheader: null,
                subject: "Subject A",
              },
              {
                document: null,
                format: "markdown",
                html: "<p>Body B</p>",
                id: "B",
                markdown: "Body B markdown",
                preheader: null,
                subject: "Subject B",
              },
            ],
            winningMetric: "verified_human_ctr",
          },
          format: "markdown",
          html: "<p>Body A</p>",
          listIds: [ROAST.id],
          markdown: "Body A markdown",
          providerConnectionId: POSTMARK.id,
          subject: "Subject A",
          trackClicks: true,
        })
      )
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );

    await screen.findByDisplayValue("Subject A");

    const variantATab = screen.getByRole("tab", { name: "Variant A" });
    const variantBTab = screen.getByRole("tab", { name: "Variant B" });

    const sawVariantA =
      variantATab.getAttribute("aria-selected") === "true" &&
      screen.queryByText("10% each, 80% holdout after 4 hours") !== null;

    fireEvent.click(variantBTab);

    await screen.findByDisplayValue("Subject B");

    expect({
      sawVariantA,
      sawVariantB:
        variantBTab.getAttribute("aria-selected") === "true" &&
        screen.queryByText("10% each, 80% holdout after 4 hours") !== null,
    }).toStrictEqual({
      sawVariantA: true,
      sawVariantB: true,
    });
  });

  it("renders the running A/B report table and submits a manual winner pick via Pick winner now", async () => {
    let pickedVariant: string | null = null;

    const sendingAbCampaign = decodeCampaign({
      ...SENDING,
      abState: {
        evaluationAt: "2026-12-10T16:00:00.000Z",
        holdoutCount: 800,
        phase: "awaiting_winner",
        testCount: 200,
        winnerSelectedAt: null,
        winnerSelectedBy: null,
        winnerVariantId: null,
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
            preheader: "Fresh autumn lots roasted to order.",
            subject: "Autumn harvest is here",
          },
          {
            document: null,
            format: null,
            html: null,
            id: "B",
            markdown: null,
            preheader: "Reserve our washed Ethiopian micro-lot.",
            subject: "Taste this week’s washed Ethiopian micro-lot",
          },
        ],
        winningMetric: "verified_human_ctr",
      },
      recipients: { failed: 0, sent: 200, total: 1000 },
      trackClicks: true,
    });

    server.use(
      http.get(REPORT_URL, () => HttpResponse.json(makeAbRunningReport())),
      http.post(AB_WINNER_URL, async ({ request }) => {
        const parsed = decodePickInput(await request.json());

        pickedVariant = parsed.variantId;

        return HttpResponse.json({
          ...SENDING,
          abState: {
            evaluationAt: "2026-12-10T16:00:00.000Z",
            holdoutCount: 800,
            phase: "sending_holdout",
            testCount: 200,
            winnerSelectedAt: "2026-12-10T13:00:00.000Z",
            winnerSelectedBy: "manual",
            winnerVariantId: "B",
          },
          abTest: sendingAbCampaign.abTest,
          recipients: { failed: 0, sent: 200, total: 1000 },
          trackClicks: true,
        });
      })
    );

    renderWithOrganizations(
      <CampaignReportSection
        campaign={sendingAbCampaign}
        organizationId={ORG_ID}
      />
    );

    const table = await screen.findByRole("table", {
      name: "A/B test comparison",
    });

    const headers = within(table)
      .getAllByRole("columnheader")
      .map((cell) => cell.textContent);

    fireEvent.click(screen.getByRole("button", { name: "Pick winner now" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Pick A/B test winner",
    });

    fireEvent.click(within(dialog).getByRole("radio", { name: /Variant B/u }));
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Send winner to holdout" })
    );

    await waitFor(() => {
      expect(pickedVariant).toBe("B");
    });

    expect({
      hasLeading: table.textContent.includes("Leading"),
      hasTesting: table.textContent.includes("Testing"),
      hasWaiting: table.textContent.includes("Waiting"),
      headers,
    }).toStrictEqual({
      hasLeading: true,
      hasTesting: true,
      hasWaiting: true,
      headers: [
        "Variant",
        "Delivered",
        "Verified human CTR",
        "Raw clicks",
        "Unsubscribes",
        "Bounces / complaints",
        "Status",
      ],
    });
  });

  it("hoists critical single-provider deliverability spike alerts above A/B test comparison without duplicating them", async () => {
    const sentAbCampaign = decodeCampaign({
      ...SENT,
      abState: {
        evaluationAt: "2026-12-10T16:00:00.000Z",
        holdoutCount: 800,
        phase: "completed",
        testCount: 200,
        winnerSelectedAt: "2026-12-10T16:00:05.000Z",
        winnerSelectedBy: "auto",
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
            preheader: "Fresh autumn lots roasted to order.",
            subject: "Autumn harvest is here",
          },
          {
            document: null,
            format: null,
            html: null,
            id: "B",
            markdown: null,
            preheader: "Reserve our washed Ethiopian micro-lot.",
            subject: "Taste this week’s washed Ethiopian micro-lot",
          },
        ],
        winningMetric: "verified_human_ctr",
      },
      recipients: { failed: 0, sent: 1000, total: 1000 },
      trackClicks: true,
    });

    server.use(
      http.get(REPORT_URL, () =>
        HttpResponse.json(
          makeAbWinnerReport({
            ispBreakdown: [
              {
                bounced: 2,
                clicked: 90,
                complained: 0,
                delivered: 598,
                hardBounced: 2,
                provider: "gmail",
                sent: 600,
                softBounced: 0,
              },
              {
                bounced: 14,
                clicked: 12,
                complained: 0,
                delivered: 166,
                hardBounced: 14,
                provider: "outlook",
                sent: 180,
                softBounced: 0,
              },
            ],
          })
        )
      )
    );

    renderWithOrganizations(
      <CampaignReportSection
        campaign={sentAbCampaign}
        organizationId={ORG_ID}
      />
    );

    const abHeading = await screen.findByRole("heading", {
      name: "A/B test comparison",
    });

    const spikeAlerts = screen.getAllByText(
      "Single-provider deliverability spike detected"
    );

    const [spikeAlert] = spikeAlerts;
    const abTable = screen.getByRole("table", { name: "A/B test comparison" });

    expect({
      hasDelivered: abTable.textContent.includes("Delivered"),
      hasDelta: abTable.textContent.includes("+3.9 pp"),
      hasHoldoutWinner: abTable.textContent.includes("Holdout (Variant B)"),
      hasPickButton:
        screen.queryByRole("button", { name: "Pick winner now" }) !== null,
      hasTestOnly: abTable.textContent.includes("Test only"),
      hasWinnerChip: abTable.textContent.includes("Winner"),
      spikeAlertCount: spikeAlerts.length,
      spikeHoistedAboveAb:
        spikeAlert !== undefined && isBeforeInDom(spikeAlert, abHeading),
    }).toStrictEqual({
      hasDelivered: true,
      hasDelta: true,
      hasHoldoutWinner: true,
      hasPickButton: false,
      hasTestOnly: true,
      hasWinnerChip: true,
      spikeAlertCount: 1,
      spikeHoistedAboveAb: true,
    });
  });

  it("shows manual holdout copy across AbContentVariantBar, Settings, and Review and renders 3-variant splits dynamically", async () => {
    const threeVariantDraft = decodeCampaign({
      ...DRAFT,
      abTest: {
        axis: "content",
        evaluationWindowHours: 4,
        samplePercent: 30,
        variants: [
          {
            document: null,
            format: "html",
            html: "<p>Body A</p>",
            id: "A",
            markdown: null,
            preheader: null,
            subject: "Subject A",
          },
          {
            document: null,
            format: "html",
            html: "<p>Body B</p>",
            id: "B",
            markdown: null,
            preheader: null,
            subject: "Subject B",
          },
          {
            document: null,
            format: "html",
            html: "<p>Body C</p>",
            id: "C",
            markdown: null,
            preheader: null,
            subject: "Subject C",
          },
        ],
        winningMetric: "manual",
      },
      format: "html",
      html: "<p>Body A</p>",
      listIds: [ROAST.id],
      providerConnectionId: POSTMARK.id,
      subject: "Subject A",
    });

    server.use(
      http.get(`${CAMPAIGNS}/${DRAFT.id}`, () =>
        HttpResponse.json({
          ...DRAFT,
          abTest: threeVariantDraft.abTest,
          format: "html",
          html: "<p>Body A</p>",
          listIds: [ROAST.id],
          providerConnectionId: POSTMARK.id,
          subject: "Subject A",
        })
      )
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );

    await screen.findByDisplayValue("Subject A");
    expect(
      screen.getByText("15% each, 70% holdout until winner picked")
    ).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));

    const settingsDialog = await screen.findByRole("dialog", {
      name: "Campaign settings",
    });

    expect(settingsDialog.textContent).toContain(
      "holdout waits until you pick a winner"
    );
    fireEvent.click(
      within(settingsDialog).getByRole("button", { name: "Done" })
    );

    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    const reviewDialog = await screen.findByRole("dialog", {
      name: "Review & send",
    });

    expect(reviewDialog.textContent).toContain(
      "Variant A vs. Variant B vs. Variant C"
    );
    expect(reviewDialog.textContent).toContain(
      "100 Variant A, 100 Variant B, 100 Variant C, 700 holdout waits until you pick a winner"
    );

    const ref = { current: null };

    renderWithOrganizations(
      <SendCampaignDialog
        campaign={threeVariantDraft}
        connectionName="Postmark"
        count={1000}
        finalFocus={ref}
        lists={[]}
        onExited={noop}
        onOpenChange={noop}
        onRefused={noop}
        onSent={noop}
        open
        organization={organization}
      />
    );

    await expect(
      screen.findByText(
        /100 Variant A, Variant B, and Variant C emails through Postmark, waits for you to pick a winner before sending to the remaining 700/u
      )
    ).resolves.toBeDefined();
  });

  it("checks Variant B for Gmail clip limits and Apple Intelligence warnings in Review & send", async () => {
    const hugeVariantBHtml = `<p>${"roast ".repeat(20_000)}</p>`;

    const abClipCampaign = decodeCampaign({
      ...DRAFT,
      abTest: {
        axis: "content",
        evaluationWindowHours: 4,
        samplePercent: 20,
        variants: [
          {
            document: null,
            format: "html",
            html: "<p>Hi Ada, here is a clean concise newsletter.</p>",
            id: "A",
            markdown: null,
            preheader: null,
            subject: "Subject A",
          },
          {
            document: null,
            format: "html",
            html: hugeVariantBHtml,
            id: "B",
            markdown: null,
            preheader: null,
            subject: "Subject B",
          },
        ],
        winningMetric: "manual",
      },
      format: "html",
      html: "<p>Hi Ada, here is a clean concise newsletter.</p>",
      listIds: [ROAST.id],
      providerConnectionId: POSTMARK.id,
      subject: "Subject A",
    });

    renderWithOrganizations(
      <ReviewDrawerWithCount campaign={abClipCampaign} />
    );

    await expect(
      screen.findByText(/Gmail will clip Variant B/u)
    ).resolves.toBeDefined();
    expect(screen.getByText(/Variant B clips in Gmail/u)).toBeDefined();
  });

  it("switches to Variant A and surfaces Variant A error when Review & send is clicked on Variant B with empty Variant A subject", async () => {
    server.use(
      http.get(`${CAMPAIGNS}/${DRAFT.id}`, () =>
        HttpResponse.json({
          ...DRAFT,
          abTest: {
            axis: "content",
            evaluationWindowHours: 4,
            samplePercent: 20,
            variants: [
              {
                document: null,
                format: "html",
                html: "<p>Body A</p>",
                id: "A",
                markdown: null,
                preheader: null,
                subject: "Subject A",
              },
              {
                document: null,
                format: "html",
                html: "<p>Body B</p>",
                id: "B",
                markdown: null,
                preheader: null,
                subject: "Subject B",
              },
            ],
            winningMetric: "manual",
          },
          format: "html",
          html: "<p>Body A</p>",
          listIds: [ROAST.id],
          providerConnectionId: POSTMARK.id,
          subject: "Subject A",
        })
      )
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );

    const subjectInput = await screen.findByDisplayValue("Subject A");
    fireEvent.change(subjectInput, { target: { value: "" } });
    fireEvent.click(screen.getByRole("tab", { name: "Variant B" }));
    await screen.findByDisplayValue("Subject B");

    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    await expect(
      screen.findByText("Enter a subject line before sending.")
    ).resolves.toBeDefined();
    expect(
      screen
        .getByRole("tab", { name: "Variant A" })
        .getAttribute("aria-selected")
    ).toBe("true");
  });

  it("applies Start from template only to Variant B when editing Variant B", async () => {
    let savedPayload: typeof CampaignDraft.Type | undefined;

    server.use(
      http.get(`${CAMPAIGNS}/${DRAFT.id}`, () =>
        HttpResponse.json({
          ...DRAFT,
          abTest: {
            axis: "content",
            evaluationWindowHours: 4,
            samplePercent: 20,
            variants: [
              {
                document: null,
                format: "html",
                html: "<p>Original A</p>",
                id: "A",
                markdown: null,
                preheader: null,
                subject: "Subject A",
              },
              {
                document: null,
                format: "html",
                html: "<p>Original B</p>",
                id: "B",
                markdown: null,
                preheader: null,
                subject: "Subject B",
              },
            ],
            winningMetric: "manual",
          },
          format: "html",
          html: "<p>Original A</p>",
          listIds: [ROAST.id],
          providerConnectionId: POSTMARK.id,
          subject: "Subject A",
        })
      ),
      http.get("*/api/organizations/*/templates", () =>
        HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          templates: [
            makeTemplateSummaryFixture({
              format: "html",
              id: "tpl_01h455vb4pex5vsknk084sn02z",
              name: "Promo Template",
              subject: "Promo subject",
            }),
          ],
          total: 1,
          totalCapped: false,
        })
      ),
      http.get(
        "*/api/organizations/*/templates/tpl_01h455vb4pex5vsknk084sn02z",
        () =>
          HttpResponse.json({
            ...TEMPLATE_VERSION_DEFAULTS,
            createdAt: "2026-11-20T09:00:00.000Z",
            document: null,
            format: "html",
            html: "<p>Picked template HTML</p>",
            id: "tpl_01h455vb4pex5vsknk084sn02z",
            markdown: null,
            mjml: null,
            name: "Promo Template",
            requiredVariables: [],
            subject: "Promo subject",
            text: "Picked template HTML",
            updatedAt: "2026-11-20T09:00:00.000Z",
          })
      ),
      http.put(CAMPAIGN, async ({ request }) => {
        savedPayload = decodeDraftPayload(await request.json());

        return HttpResponse.json({ ...DRAFT, revision: 2 });
      })
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );

    await screen.findByDisplayValue("Subject A");
    fireEvent.click(screen.getByRole("tab", { name: "Variant B" }));
    await screen.findByDisplayValue("Subject B");

    fireEvent.click(
      screen.getByRole("button", { name: "More campaign actions" })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Start from template" })
    );
    fireEvent.click(
      await screen.findByRole("button", { name: /Promo Template/u })
    );

    await expect(
      screen.findByDisplayValue("<p>Picked template HTML</p>")
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    await waitFor(() => {
      expect(savedPayload).toBeDefined();
    });

    expect(savedPayload?.html).toBe("<p>Original A</p>");
    expect(savedPayload?.abTest?.variants[0]?.html).toBe("<p>Original A</p>");
    expect(savedPayload?.abTest?.variants[1]?.html).toBe(
      "<p>Picked template HTML</p>"
    );
  });

  it("shows accurate paused and cancelled copy on A/B test comparison report", async () => {
    const cancelledAb = decodeCampaign({
      ...SENT,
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
            subject: "Autumn harvest is here",
          },
          {
            document: null,
            format: null,
            html: null,
            id: "B",
            markdown: null,
            preheader: null,
            subject: "Taste this week’s washed Ethiopian micro-lot",
          },
        ],
        winningMetric: "verified_human_ctr",
      },
      sentAt: null,
      status: "cancelled",
    });

    const baseReport = makeAbRunningReport();

    const cancelledReport = {
      ...baseReport,
      abTest: {
        ...baseReport.abTest,
        phase: "halted" as const,
      },
    };

    server.use(http.get(REPORT_URL, () => HttpResponse.json(cancelledReport)));

    renderWithOrganizations(
      <CampaignReportSection campaign={cancelledAb} organizationId={ORG_ID} />
    );

    await expect(
      screen.findByText(/Campaign cancelled before holdout was sent\./u)
    ).resolves.toBeDefined();
    expect(screen.getByText("Cancelled")).toBeDefined();
    expect(screen.queryByText(/until this campaign resumes/u)).toBeNull();
    expect(screen.queryByText("Paused")).toBeNull();
  });
});
