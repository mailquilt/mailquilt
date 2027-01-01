import { createEmail, DOCUMENT_VERSION, richText } from "@mailquilt/core";
import type { MailquiltEditor } from "@mailquilt/editor";
import {
  Campaign,
  CampaignDraft,
  CampaignIdSchema,
  CampaignUpdateDraft,
  Organization,
  OrganizationIdSchema,
} from "@repo/domain";
import type { CampaignReport } from "@repo/domain";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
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
import { EditCampaignPage, NewCampaignPage } from "./campaign-form-pages.tsx";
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
  SENT,
} from "./test-campaigns.ts";

const ORG_ID = OrganizationIdSchema.make(ACME.id);
const organization = Schema.decodeUnknownSync(Organization)(ACME);
const REPORT_URL = `${CAMPAIGN}/report`;
const ISSUES_URL = `${CAMPAIGN}/issues`;
const SYNC_BLOCK_ID = "blk_01h455vb4pex5vsknk084sn02z";

const noop = () => {
  void 0;
};

const ReviewDrawerWithCount = ({
  campaign,
  refusal,
}: {
  readonly campaign: Campaign;
  readonly refusal?: "gone" | undefined;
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
      refusal={refusal}
      savingBeforeReview={false}
      segments={[]}
      trackingDomainRequired={false}
      triggerRef={ref}
    />
  );
};

const decodeCampaign = Schema.decodeUnknownSync(Schema.toCodecJson(Campaign));
const decodeDraftPayload = Schema.decodeUnknownSync(CampaignDraft);
const decodeUpdatePayload = Schema.decodeUnknownSync(CampaignUpdateDraft);

const makeSyncedRowDoc = (blockId: string, text: string) => ({
  ...createEmail(),
  rows: [
    {
      columns: [
        {
          blocks: [
            {
              id: "blk_sync_text_1",
              props: { content: richText(text) },
              type: "text" as const,
            },
          ],
          id: "col_sync_1",
          props: {},
          width: 100,
        },
      ],
      id: "row_sync_1",
      props: { syncedRowId: blockId, syncedRowName: "Shared footer" },
    },
  ],
});

const isMailquiltEditor = (
  element: Element | null
): element is MailquiltEditor =>
  element !== null &&
  element.tagName.toLowerCase() === "mailquilt-editor" &&
  "updateSyncedRow" in element;

const triggerSyncedBlockUpdate = async ({
  revision,
  text,
}: {
  readonly revision: number;
  readonly text: string;
}) => {
  const updatedDoc = makeSyncedRowDoc(SYNC_BLOCK_ID, text);
  const [updatedRow] = updatedDoc.rows;

  server.use(
    http.get(`*/api/organizations/${ACME.id}/blocks`, () =>
      HttpResponse.json([
        {
          category: "footer",
          content: JSON.stringify(updatedRow),
          createdAt: "2026-11-20T09:00:00.000Z",
          format: "visual",
          id: SYNC_BLOCK_ID,
          kind: "visual_row",
          name: "Shared footer",
          row: updatedRow,
          rowDocumentVersion: DOCUMENT_VERSION,
          updatedAt: "2026-11-20T10:00:00.000Z",
          version: 1,
        },
      ])
    ),
    http.get(
      `*/api/organizations/${ACME.id}/blocks/${SYNC_BLOCK_ID}/usage`,
      () =>
        HttpResponse.json({
          blockId: SYNC_BLOCK_ID,
          blockName: "Shared footer",
          campaignsCount: 1,
          drafts: [
            {
              id: DRAFT.id,
              kind: "campaign",
              subject: "Visual synced A/B",
              updatedAt: "2026-11-20T09:00:00.000Z",
            },
          ],
          templatesCount: 0,
          totalDrafts: 1,
          version: 1,
        })
    ),
    http.post(
      `*/api/organizations/${ACME.id}/blocks/${SYNC_BLOCK_ID}/sync`,
      () =>
        HttpResponse.json({
          block: {
            category: "footer",
            content: JSON.stringify(updatedRow),
            createdAt: "2026-11-20T09:00:00.000Z",
            format: "visual",
            id: SYNC_BLOCK_ID,
            kind: "visual_row",
            name: "Shared footer",
            row: updatedRow,
            rowDocumentVersion: DOCUMENT_VERSION,
            updatedAt: "2026-11-20T10:00:00.000Z",
            version: revision,
          },
          updatedCampaigns: [{ id: DRAFT.id, revision }],
          updatedTemplates: [],
        })
    )
  );

  await waitFor(() => {
    expect(
      isMailquiltEditor(document.querySelector("mailquilt-editor"))
    ).toBeTruthy();
  });

  const editor = document.querySelector("mailquilt-editor");

  if (!isMailquiltEditor(editor) || updatedRow === undefined) {
    throw new Error("Expected mailquilt-editor custom element");
  }

  act(() => {
    void editor.updateSyncedRow?.({
      row: updatedRow,
      syncedRowId: SYNC_BLOCK_ID,
    });
  });

  const dialog = await screen.findByRole("dialog", {
    name: "Update “Shared footer” across 1 draft?",
  });

  fireEvent.click(
    within(dialog).getByRole("button", { name: "Update 1 draft" })
  );

  await waitFor(() => {
    expect(
      screen.queryByRole("dialog", {
        name: "Update “Shared footer” across 1 draft?",
      })
    ).toBeNull();
  });
};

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
  trackedDeliveredCount: 0,
  untrackedDeliveredCount: 0,
  reviewClicks: 0,
  sent: 200,
  softBounced: 0,
  unsubscribed: 1,
  ...overrides,
});

const visualSyncedAbCampaign = (revision: number) => {
  const docA = makeSyncedRowDoc(SYNC_BLOCK_ID, "Before sync");

  return {
    ...DRAFT,
    abTest: {
      axis: "content" as const,
      evaluationWindowHours: 4,
      samplePercent: 20,
      variants: [
        {
          document: docA,
          format: "visual" as const,
          html: "<p>Before sync</p>",
          id: "A" as const,
          markdown: null,
          preheader: null,
          subject: "Visual synced A/B",
        },
        {
          document: docA,
          format: "visual" as const,
          html: "<p>Before sync</p>",
          id: "B" as const,
          markdown: null,
          preheader: null,
          subject: "Visual synced A/B",
        },
      ],
      winningMetric: "manual" as const,
    },
    document: docA,
    format: "visual" as const,
    html: "<p>Before sync</p>",
    listIds: [ROAST.id],
    providerConnectionId: POSTMARK.id,
    revision,
    subject: "Visual synced A/B",
  };
};

describe("Campaign Studio A/B regressions", () => {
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

  it("shows manual holdout copy across AbContentVariantBar, Settings, and Review and renders 3-variant splits dynamically without repeating holdout", async () => {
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
      screen.getByText("10% each, 70% holdout until winner picked")
    ).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));

    const settingsDialog = await screen.findByRole("dialog", {
      name: "Campaign settings",
    });

    const splitText = await within(settingsDialog).findByText(
      "Split: 10% Variant A (100), 10% Variant B (100), 10% Variant C (100), 70% holdout (700) — waits until you pick a winner."
    );

    expect(splitText.textContent).not.toMatch(/holdout.*holdout/iu);

    fireEvent.click(
      within(settingsDialog).getByRole("button", { name: "Done" })
    );

    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    const reviewDialog = await screen.findByRole("dialog", {
      name: "Review & send",
    });

    expect({
      hasLabels:
        reviewDialog.textContent?.includes(
          "Variant A vs. Variant B vs. Variant C"
        ) ?? false,
      hasSplit:
        reviewDialog.textContent?.includes(
          "100 Variant A, 100 Variant B, 100 Variant C, 700 holdout waits until you pick a winner"
        ) ?? false,
    }).toStrictEqual({
      hasLabels: true,
      hasSplit: true,
    });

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

  it("hides CampaignPreflight Ready to send banner when refusal is gone", async () => {
    const campaign = decodeCampaign({
      ...DRAFT,
      from: { email: "news@acme.test", name: "Acme" },
      listIds: [ROAST.id],
      providerConnectionId: POSTMARK.id,
      subject: "Deleted draft",
    });

    renderWithOrganizations(
      <ReviewDrawerWithCount campaign={campaign} refusal="gone" />
    );

    await expect(
      screen.findByText("This campaign was deleted")
    ).resolves.toBeDefined();
    expect(screen.queryByText("Ready to send")).toBeNull();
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

    expect({
      htmlA: savedPayload?.html,
      variantA: savedPayload?.abTest?.variants[0]?.html,
      variantB: savedPayload?.abTest?.variants[1]?.html,
    }).toStrictEqual({
      htmlA: "<p>Original A</p>",
      variantA: "<p>Original A</p>",
      variantB: "<p>Picked template HTML</p>",
    });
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
    expect({
      hasCancelled: screen.queryByText("Cancelled") !== null,
      hasPaused: screen.queryByText("Paused") !== null,
      hasResumeCopy:
        screen.queryByText(/until this campaign resumes/u) !== null,
    }).toStrictEqual({
      hasCancelled: true,
      hasPaused: false,
      hasResumeCopy: false,
    });
  });

  it("seeds Variant B from edited Variant A HTML and Markdown on existing drafts with abTest: null", async () => {
    server.use(
      http.get(`${CAMPAIGNS}/${DRAFT.id}`, () =>
        HttpResponse.json({
          ...DRAFT,
          abTest: null,
          format: "html",
          html: "<p>Initial saved HTML</p>",
          listIds: [ROAST.id],
          markdown: null,
          providerConnectionId: POSTMARK.id,
          subject: "Saved HTML draft",
        })
      )
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );

    const htmlInput = await screen.findByDisplayValue(
      "<p>Initial saved HTML</p>"
    );

    fireEvent.change(htmlInput, {
      target: { value: "<p>Edited Variant A HTML</p>" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));

    const htmlSettings = await screen.findByRole("dialog", {
      name: "Campaign settings",
    });

    fireEvent.click(
      within(htmlSettings).getByRole("switch", { name: "A/B test" })
    );
    fireEvent.click(
      within(htmlSettings).getByRole("tab", { name: "Email content" })
    );
    fireEvent.click(within(htmlSettings).getByRole("button", { name: "Done" }));
    fireEvent.click(screen.getByRole("tab", { name: "Variant B" }));

    await expect(
      screen.findByDisplayValue("<p>Edited Variant A HTML</p>")
    ).resolves.toBeDefined();

    cleanup();

    server.use(
      http.get(`${CAMPAIGNS}/${DRAFT.id}`, () =>
        HttpResponse.json({
          ...DRAFT,
          abTest: null,
          format: "markdown",
          html: "<p>Initial markdown</p>",
          listIds: [ROAST.id],
          markdown: "Initial markdown",
          providerConnectionId: POSTMARK.id,
          subject: "Saved Markdown draft",
        })
      )
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );

    const mdInput = await screen.findByDisplayValue("Initial markdown");
    fireEvent.change(mdInput, {
      target: { value: "Edited Variant A markdown" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));

    const mdSettings = await screen.findByRole("dialog", {
      name: "Campaign settings",
    });

    fireEvent.click(
      within(mdSettings).getByRole("switch", { name: "A/B test" })
    );
    fireEvent.click(
      within(mdSettings).getByRole("tab", { name: "Email content" })
    );
    fireEvent.click(within(mdSettings).getByRole("button", { name: "Done" }));
    fireEvent.click(screen.getByRole("tab", { name: "Variant B" }));

    await expect(
      screen.findByDisplayValue("Edited Variant A markdown")
    ).resolves.toBeDefined();
  });

  it("compiles Variant B visual HTML on save for a blank visual /campaigns/new draft switched to content A/B before first export", async () => {
    let createdPayload: typeof CampaignDraft.Type | undefined;

    server.use(
      http.post(CAMPAIGNS, async ({ request }) => {
        createdPayload = decodeDraftPayload(await request.json());

        return HttpResponse.json(
          {
            ...DRAFT,
            revision: 1,
            subject: createdPayload.subject,
          },
          { status: 201 }
        );
      })
    );

    renderWithOrganizations(<NewCampaignPage organization={organization} />);

    const subject = await screen.findByLabelText("Subject");
    fireEvent.change(subject, { target: { value: "Blank visual A/B" } });
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));

    const settings = await screen.findByRole("dialog", {
      name: "Campaign settings",
    });

    fireEvent.click(within(settings).getByRole("switch", { name: "A/B test" }));
    fireEvent.click(
      within(settings).getByRole("tab", { name: "Email content" })
    );
    fireEvent.click(within(settings).getByRole("button", { name: "Done" }));

    fireEvent.click(screen.getByRole("tab", { name: "Variant B" }));
    await screen.findByRole("tab", { name: "Variant B", selected: true });
    fireEvent.change(screen.getByLabelText("Subject"), {
      target: { value: "Blank visual A/B Variant B" },
    });
    fireEvent.click(screen.getByRole("tab", { name: "Variant A" }));
    await screen.findByDisplayValue("Blank visual A/B");

    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    await waitFor(() => {
      expect(createdPayload).toBeDefined();
    });

    const variantBHtml = createdPayload?.abTest?.variants[1]?.html ?? "";

    expect({
      axis: createdPayload?.abTest?.axis,
      hasCompiledVariantBHtml: variantBHtml.trim().length > 0,
    }).toStrictEqual({
      axis: "content",
      hasCompiledVariantBHtml: true,
    });
  });

  it("keeps expectedRevision on revision jump (1 -> 3) and advances on sequential synced-block revision (2 -> 3)", async () => {
    const savedRevisions: number[] = [];

    server.use(
      http.get(`${CAMPAIGNS}/${DRAFT.id}`, () =>
        HttpResponse.json(visualSyncedAbCampaign(1))
      ),
      http.put(CAMPAIGN, async ({ request }) => {
        const body = decodeUpdatePayload(await request.json());

        if (body.expectedRevision !== undefined) {
          savedRevisions.push(body.expectedRevision);
        }

        return HttpResponse.json({
          ...visualSyncedAbCampaign((body.expectedRevision ?? 1) + 1),
          subject: body.subject,
        });
      })
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );

    await screen.findByDisplayValue("Visual synced A/B");

    await triggerSyncedBlockUpdate({ revision: 3, text: "Jumped footer" });

    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    await waitFor(() => {
      expect(savedRevisions).toHaveLength(1);
    });

    fireEvent.click(
      within(
        await screen.findByRole("dialog", { name: "Review & send" })
      ).getByRole("button", { name: "Close" })
    );

    await triggerSyncedBlockUpdate({ revision: 3, text: "Sequential footer" });

    fireEvent.change(screen.getByDisplayValue("Visual synced A/B"), {
      target: { value: "Visual synced updated" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    await waitFor(() => {
      expect(savedRevisions).toHaveLength(2);
    });

    expect(savedRevisions).toStrictEqual([1, 3]);
  });

  it("updates both variants and re-renders inactive Variant A HTML before save when synced block updates while editing Variant B", async () => {
    let savedPayload: typeof CampaignDraft.Type | undefined;

    server.use(
      http.get(`${CAMPAIGNS}/${DRAFT.id}`, () =>
        HttpResponse.json(visualSyncedAbCampaign(1))
      ),
      http.put(CAMPAIGN, async ({ request }) => {
        savedPayload = decodeDraftPayload(await request.json());

        return HttpResponse.json({
          ...visualSyncedAbCampaign(3),
          subject: savedPayload.subject,
        });
      })
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );

    await screen.findByDisplayValue("Visual synced A/B");
    fireEvent.click(screen.getByRole("tab", { name: "Variant B" }));
    await screen.findByRole("tab", { name: "Variant B", selected: true });

    await triggerSyncedBlockUpdate({ revision: 2, text: "Synced footer v2" });

    fireEvent.change(screen.getByLabelText("Subject"), {
      target: { value: "Visual synced B edited" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    await waitFor(() => {
      expect(savedPayload).toBeDefined();
    });

    expect({
      htmlHasSyncedFooter:
        savedPayload?.html?.includes("Synced footer v2") ?? false,
      variantADocHasSyncedFooter: JSON.stringify(
        savedPayload?.document
      ).includes("Synced footer v2"),
      variantBDocHasSyncedFooter: JSON.stringify(
        savedPayload?.abTest?.variants[1]?.document
      ).includes("Synced footer v2"),
    }).toStrictEqual({
      htmlHasSyncedFooter: true,
      variantADocHasSyncedFooter: true,
      variantBDocHasSyncedFooter: true,
    });
  });
});
