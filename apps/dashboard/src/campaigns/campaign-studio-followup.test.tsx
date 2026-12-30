import { Sidebar, Toasty } from "@cloudflare/kumo";
import { createEmail, DOCUMENT_VERSION, richText } from "@mailquilt/core";
import type { MailquiltEditor } from "@mailquilt/editor";
import {
  AB_TEST_DEFAULT_SAMPLE_PERCENT,
  Campaign,
  CampaignDraft,
  CampaignIdSchema,
  minimumRecipientsForAbTest,
  Organization,
  OrganizationIdSchema,
} from "@repo/domain";
import type { CampaignId } from "@repo/domain";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { EditCampaignPage, NewCampaignPage } from "./campaign-form-pages.tsx";
import { CampaignPreflight } from "./campaign-preflight.tsx";
import { CampaignReviewDrawer } from "./campaign-studio-review-drawer.tsx";
import {
  CampaignSettingsDrawer,
  shouldBlockDrawerDismiss,
} from "./campaign-studio-settings-drawer.tsx";
import { CampaignStudio } from "./campaign-studio.tsx";
import { useRecipientCount } from "./campaigns-api.ts";
import {
  CAMPAIGN,
  CAMPAIGNS,
  campaignPageDefaults,
  DRAFT,
  POSTMARK,
  ready,
  ROAST,
} from "./test-campaigns.ts";

const ORG_ID = OrganizationIdSchema.make(ACME.id);
const organization = Schema.decodeUnknownSync(Organization)(ACME);

const ORG_B = {
  ...ACME,
  id: "org_01h455vb4pex5vsknk084sn02y",
  name: "Beta Co",
  slug: "beta-co",
};

const SYNC_BLOCK_ID = "blk_01h455vb4pex5vsknk084sn02z";

const decodeCampaign = Schema.decodeUnknownSync(Schema.toCodecJson(Campaign));
const decodeDraftPayload = Schema.decodeUnknownSync(CampaignDraft);

const noop = () => {
  void 0;
};

const isMailquiltEditor = (
  element: Element | null
): element is MailquiltEditor =>
  element !== null &&
  element.tagName.toLowerCase() === "mailquilt-editor" &&
  "updateSyncedRow" in element;

const makeSyncedRowDoc = (blockId: string, text: string, bodyPadding = "") => ({
  ...createEmail(),
  rows: [
    ...(bodyPadding === ""
      ? []
      : [
          {
            columns: [
              {
                blocks: [
                  {
                    id: "blk_body_text_1",
                    props: { content: richText(bodyPadding) },
                    type: "text" as const,
                  },
                ],
                id: "col_body_1",
                props: {},
                width: 100,
              },
            ],
            id: "row_body_1",
            props: {},
          },
        ]),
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

const threeVariantSyncedCampaign = (revision: number, bodyPadding = "") => {
  const docA = makeSyncedRowDoc(SYNC_BLOCK_ID, "Old A", bodyPadding);
  const docB = makeSyncedRowDoc(SYNC_BLOCK_ID, "Old B", bodyPadding);
  const docC = makeSyncedRowDoc(SYNC_BLOCK_ID, "Old C", bodyPadding);

  return decodeCampaign({
    ...DRAFT,
    abTest: {
      axis: "content",
      evaluationWindowHours: 4,
      samplePercent: 20,
      variants: [
        {
          document: docA,
          format: "visual",
          html: `<p>${bodyPadding}</p><p>Old A</p>`,
          id: "A",
          markdown: null,
          preheader: null,
          subject: "Three variant A",
        },
        {
          document: docB,
          format: "visual",
          html: `<p>${bodyPadding}</p><p>Old B</p>`,
          id: "B",
          markdown: null,
          preheader: null,
          subject: "Three variant B",
        },
        {
          document: docC,
          format: "visual",
          html: `<p>${bodyPadding}</p><p>Old C</p>`,
          id: "C",
          markdown: null,
          preheader: null,
          subject: "Three variant C",
        },
      ],
      winningMetric: "manual",
    },
    document: docA,
    format: "visual",
    html: `<p>${bodyPadding}</p><p>Old A</p>`,
    listIds: [ROAST.id],
    providerConnectionId: POSTMARK.id,
    revision,
    subject: "Three variant A",
  });
};

const setupSyncedBlockHandlers = ({
  text,
  updatedCampaigns,
}: {
  readonly text: string;
  readonly updatedCampaigns: readonly {
    readonly id: string;
    readonly revision: number;
  }[];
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
          version: 2,
        },
      ])
    ),
    http.get(
      `*/api/organizations/${ACME.id}/blocks/${SYNC_BLOCK_ID}/usage`,
      () =>
        HttpResponse.json({
          blockId: SYNC_BLOCK_ID,
          blockName: "Shared footer",
          campaignsCount: updatedCampaigns.length,
          drafts: [
            {
              id: DRAFT.id,
              kind: "campaign",
              subject: "Three variant A",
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
            version: 2,
          },
          updatedCampaigns,
          updatedTemplates: [],
        })
    )
  );

  return updatedRow;
};

const applySyncedUpdateInEditor = async ({
  text,
  updatedCampaigns,
}: {
  readonly text: string;
  readonly updatedCampaigns: readonly {
    readonly id: string;
    readonly revision: number;
  }[];
}) => {
  const updatedRow = setupSyncedBlockHandlers({ text, updatedCampaigns });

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

const ReviewDrawerWithCount = ({
  campaign,
  refusal,
}: {
  readonly campaign: Campaign;
  readonly refusal?: "ab-clicks-required" | "ab-too-small";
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

const PreflightWithCount = ({
  campaign,
  refusal,
}: {
  readonly campaign: Campaign;
  readonly refusal: "ab-clicks-required" | "ab-too-small";
}) => {
  const recipientCount = useRecipientCount(ORG_ID, {
    excludedListIds: [],
    excludedSegmentIds: [],
    listIds: campaign.listIds,
    segmentIds: [],
  });

  return (
    <CampaignPreflight
      campaign={campaign}
      connection={undefined}
      connectionsCount={0}
      count={recipientCount}
      counted={recipientCount.data}
      defaultExpanded
      domain={undefined}
      editHref={`/campaigns/${campaign.id}/edit`}
      lists={[]}
      organization={organization}
      problem={refusal}
      refusal={refusal}
      segments={[]}
      trackingDomainRequired={false}
    />
  );
};

describe("Campaign Studio follow-up regressions", () => {
  beforeEach(() => {
    server.use(
      ...ready({
        connections: [{ ...POSTMARK, webhookConfigured: true }],
        lists: [ROAST],
        recipients: 500,
      }),
      ...campaignPageDefaults
    );
  });

  it("F2-02: does not write Variant A HTML into Variant B when switching tabs during an in-flight export", async () => {
    const campaign = decodeCampaign({
      ...DRAFT,
      abTest: {
        axis: "content",
        evaluationWindowHours: 4,
        samplePercent: 20,
        variants: [
          {
            document: makeSyncedRowDoc(SYNC_BLOCK_ID, "Variant A body"),
            format: "visual",
            html: "<p>VARIANT_A_BODY</p>",
            id: "A",
            markdown: null,
            preheader: null,
            subject: "Race test A",
          },
          {
            document: null,
            format: "html",
            html: "<p>VARIANT_B_HTML</p>",
            id: "B",
            markdown: null,
            preheader: null,
            subject: "Race test B",
          },
        ],
        winningMetric: "manual",
      },
      document: makeSyncedRowDoc(SYNC_BLOCK_ID, "Variant A body"),
      format: "visual",
      html: "<p>VARIANT_A_BODY</p>",
      listIds: [ROAST.id],
      providerConnectionId: POSTMARK.id,
      revision: 1,
      subject: "Race test A",
    });

    const exportResolvers: ((html: string) => void)[] = [];
    let savedPayload: typeof CampaignDraft.Type | undefined;

    server.use(
      http.get(`${CAMPAIGNS}/${DRAFT.id}`, () => HttpResponse.json(campaign)),
      http.put(CAMPAIGN, async ({ request }) => {
        savedPayload = decodeDraftPayload(await request.json());

        return HttpResponse.json({ ...campaign, revision: 2 });
      })
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );

    await screen.findByDisplayValue("Race test A");

    await waitFor(() => {
      expect(
        isMailquiltEditor(document.querySelector("mailquilt-editor"))
      ).toBeTruthy();
    });

    const editor = document.querySelector("mailquilt-editor");

    if (!isMailquiltEditor(editor)) {
      throw new Error("Expected mailquilt-editor");
    }

    // oxlint-disable-next-line landmines-testing/no-test-doubles -- controls exportHtml resolution order to test the variant-switch race guard.
    vi.spyOn(editor, "exportHtml").mockImplementation(() => {
      const deferred = Promise.withResolvers<string>();
      exportResolvers.push(deferred.resolve);

      return deferred.promise;
    });

    fireEvent.change(screen.getByDisplayValue("Race test A"), {
      target: { value: "Race test A edited" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    await waitFor(() => {
      expect(exportResolvers.length).toBeGreaterThanOrEqual(1);
    });

    fireEvent.click(screen.getByRole("tab", { name: "Variant B" }));

    act(() => {
      for (const resolve of exportResolvers) {
        resolve("<p>VARIANT_A_EXPORTED</p>");
      }
    });

    await waitFor(() => {
      expect(savedPayload).toBeDefined();
    });

    expect({
      variantA: savedPayload?.html,
      variantB: savedPayload?.abTest?.variants[1]?.html,
    }).toStrictEqual({
      variantA: "<p>VARIANT_A_EXPORTED</p>",
      variantB: "<p>VARIANT_B_HTML</p>",
    });
  });

  it("F2-01: preserves Variant C and keeps draft clean on synced-block Update all", async () => {
    let putCount = 0;
    let savedPayload: typeof CampaignDraft.Type | undefined;

    server.use(
      http.get(`${CAMPAIGNS}/${DRAFT.id}`, () =>
        HttpResponse.json(threeVariantSyncedCampaign(1))
      ),
      http.put(CAMPAIGN, async ({ request }) => {
        putCount += 1;
        savedPayload = decodeDraftPayload(await request.json());

        return HttpResponse.json({
          ...threeVariantSyncedCampaign(3),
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

    await screen.findByDisplayValue("Three variant A");

    await applySyncedUpdateInEditor({
      text: "Synced footer v2",
      updatedCampaigns: [{ id: DRAFT.id, revision: 2 }],
    });

    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    await screen.findByRole("dialog", { name: "Review & send" });
    expect(putCount).toBe(0);

    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Review & send" })).getByRole(
        "button",
        { name: "Close" }
      )
    );

    fireEvent.change(screen.getByDisplayValue("Three variant A"), {
      target: { value: "Three variant A edited" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    await waitFor(() => {
      expect(savedPayload).toBeDefined();
    });

    expect({
      variantCHasDocUpdate: JSON.stringify(
        savedPayload?.abTest?.variants[2]?.document
      ).includes("Synced footer v2"),
      variantCHasHtmlUpdate:
        savedPayload?.abTest?.variants[2]?.html?.includes("Synced footer v2") ??
        false,
    }).toStrictEqual({
      variantCHasDocUpdate: true,
      variantCHasHtmlUpdate: true,
    });
  });

  it("F2-05: syncs inactive visual Variant B on Update all for an unsaved /campaigns/new A/B draft", async () => {
    let createdPayload: typeof CampaignDraft.Type | undefined;

    server.use(
      http.post(CAMPAIGNS, async ({ request }) => {
        createdPayload = decodeDraftPayload(await request.json());

        return HttpResponse.json(
          {
            ...threeVariantSyncedCampaign(1),
            subject: createdPayload.subject,
          },
          { status: 201 }
        );
      })
    );

    renderWithOrganizations(
      <NewCampaignPage organization={organization} starter />
    );

    await screen.findByLabelText("Subject");
    fireEvent.change(screen.getByLabelText("Subject"), {
      target: { value: "Unsaved synced A/B" },
    });

    const syncedDoc = makeSyncedRowDoc(SYNC_BLOCK_ID, "Before sync");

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
      target: { value: "Unsaved synced B" },
    });

    const editor = document.querySelector("mailquilt-editor");

    if (!isMailquiltEditor(editor)) {
      throw new Error("Expected mailquilt-editor");
    }

    act(() => {
      editor.value = syncedDoc;
      editor.dispatchEvent(new CustomEvent("change", { detail: syncedDoc }));
    });

    fireEvent.click(screen.getByRole("tab", { name: "Variant A" }));
    await screen.findByDisplayValue("Unsaved synced A/B");

    const editorA = document.querySelector("mailquilt-editor");

    if (!isMailquiltEditor(editorA)) {
      throw new Error("Expected mailquilt-editor for A");
    }

    act(() => {
      editorA.value = syncedDoc;
      editorA.dispatchEvent(new CustomEvent("change", { detail: syncedDoc }));
    });

    await applySyncedUpdateInEditor({
      text: "Unsaved synced footer v2",
      updatedCampaigns: [],
    });

    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    await waitFor(() => {
      expect(createdPayload).toBeDefined();
    });

    expect({
      variantBDocSynced: JSON.stringify(
        createdPayload?.abTest?.variants[1]?.document
      ).includes("Unsaved synced footer v2"),
      variantBHtmlSynced:
        createdPayload?.abTest?.variants[1]?.html?.includes(
          "Unsaved synced footer v2"
        ) ?? false,
    }).toStrictEqual({
      variantBDocSynced: true,
      variantBHtmlSynced: true,
    });
  });

  it("S6-03: patches savedCampaign html/abTest after synced-block Update all on adopted drafts", async () => {
    const basePadding = "p".repeat(80_000);
    const bigText = `EXPANDED_CLIP_MARKER ${"x".repeat(35_000)}`;
    const initial = threeVariantSyncedCampaign(1, basePadding);

    server.use(
      http.post(CAMPAIGNS, () => HttpResponse.json(initial, { status: 201 }))
    );

    renderWithOrganizations(
      <CampaignStudio
        connections={[]}
        initialCampaign={initial}
        lists={[]}
        organization={organization}
        segments={[]}
      />
    );

    await screen.findByDisplayValue("Three variant A");

    await applySyncedUpdateInEditor({
      text: bigText,
      updatedCampaigns: [{ id: DRAFT.id, revision: 2 }],
    });

    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    const review = await screen.findByRole("dialog", { name: "Review & send" });

    await waitFor(() => {
      expect(
        within(review).getByText(/Gmail will clip this email/iu)
      ).toBeDefined();
    });
  });

  it("F2-03: ignores late Org A createCampaign after unmounting during Org switch", async () => {
    const createDeferred = Promise.withResolvers<Response>();
    const onDraftCreated = vi.fn<(campaignId: CampaignId) => void>();
    let createStarted = false;

    server.use(
      http.post(CAMPAIGNS, () => {
        createStarted = true;

        return createDeferred.promise;
      }),
      http.get("*/api/organizations", () => HttpResponse.json([ACME, ORG_B]))
    );

    const history = createMemoryHistory({ initialEntries: ["/campaigns/new"] });
    const rootRoute = createRootRoute({ component: Outlet });

    const newRoute = createRoute({
      component: () => (
        <NewCampaignPage
          onDraftCreated={onDraftCreated}
          organization={organization}
        />
      ),
      getParentRoute: () => rootRoute,
      path: "/campaigns/new",
    });

    const editRoute = createRoute({
      component: () => <div>Edit route</div>,
      getParentRoute: () => rootRoute,
      path: "/campaigns/$campaignId/edit",
    });

    const router = createRouter({
      history,
      routeTree: rootRoute.addChildren([newRoute, editRoute]),
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const { unmount } = render(
      <QueryClientProvider client={queryClient}>
        <Toasty>
          <Sidebar.Provider>
            <RouterProvider router={router} />
          </Sidebar.Provider>
        </Toasty>
      </QueryClientProvider>
    );

    const subject = await screen.findByLabelText("Subject");
    fireEvent.change(subject, { target: { value: "Org A draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    await waitFor(() => {
      expect(createStarted).toBeTruthy();
    });

    unmount();

    await act(async () => {
      createDeferred.resolve(
        HttpResponse.json(decodeCampaign({ ...DRAFT, revision: 1 }), {
          status: 201,
        })
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(onDraftCreated).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe("/campaigns/new");
  });

  it("F2-04: clears pre-switch HTML on switch to visual and compiles inactive Variant A when saving from Variant B", async () => {
    const htmlCampaign = decodeCampaign({
      ...DRAFT,
      abTest: null,
      document: null,
      format: "html",
      html: "<p>STALE_PRE_SWITCH_HTML</p>",
      listIds: [ROAST.id],
      markdown: null,
      providerConnectionId: POSTMARK.id,
      revision: 1,
      subject: "Format switch test",
    });

    let savedPayload: typeof CampaignDraft.Type | undefined;

    server.use(
      http.get(`${CAMPAIGNS}/${DRAFT.id}`, () =>
        HttpResponse.json(htmlCampaign)
      ),
      http.put(CAMPAIGN, async ({ request }) => {
        savedPayload = decodeDraftPayload(await request.json());

        return HttpResponse.json({
          ...htmlCampaign,
          document: savedPayload.document,
          format: savedPayload.format,
          html: savedPayload.html,
          revision: 2,
        });
      })
    );

    renderWithOrganizations(
      <EditCampaignPage
        campaignId={CampaignIdSchema.make(DRAFT.id)}
        organization={organization}
      />
    );

    await screen.findByDisplayValue("<p>STALE_PRE_SWITCH_HTML</p>");
    fireEvent.click(screen.getByRole("tab", { name: "Visual" }));
    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    await waitFor(() => {
      expect(savedPayload).toBeDefined();
    });

    expect(savedPayload?.html?.includes("STALE_PRE_SWITCH_HTML")).toBeFalsy();

    cleanup();

    let createdPayload: typeof CampaignDraft.Type | undefined;

    server.use(
      http.post(CAMPAIGNS, async ({ request }) => {
        createdPayload = decodeDraftPayload(await request.json());

        return HttpResponse.json(
          { ...DRAFT, revision: 1, subject: createdPayload.subject },
          { status: 201 }
        );
      })
    );

    renderWithOrganizations(
      <NewCampaignPage organization={organization} starter />
    );

    await screen.findByLabelText("Subject");
    fireEvent.change(screen.getByLabelText("Subject"), {
      target: { value: "Starter A subject" },
    });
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
      target: { value: "Starter B subject" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Review & send" }));

    await waitFor(() => {
      expect(createdPayload).toBeDefined();
    });

    expect(createdPayload?.html?.trim().length ?? 0).toBeGreaterThan(0);
  });

  it("S5-1: allows Escape dismissal when only a non-modal toast is visible, and blocks when a sibling modal dialog is open", async () => {
    const toastNode = document.createElement("div");
    toastNode.setAttribute("role", "dialog");
    toastNode.setAttribute("aria-modal", "false");
    document.body.append(toastNode);

    try {
      expect(
        shouldBlockDrawerDismiss({
          blockedByDialog: false,
          details: { reason: "escape-key" },
          popup: null,
        })
      ).toBeFalsy();

      const Harness = () => {
        const [settingsOpen, setSettingsOpen] = useState(true);
        const ref = { current: null };

        const recipientCount = useRecipientCount(ORG_ID, {
          excludedListIds: [],
          excludedSegmentIds: [],
          listIds: [],
          segmentIds: [],
        });

        return (
          <CampaignSettingsDrawer
            connections={[]}
            draft={{
              abAxis: "subject_preheader",
              abEnabled: false,
              abEvaluationWindowHours: 4,
              abExtraVariants: [],
              abSamplePercent: 20,
              abVariantBDocument: createEmail(),
              abVariantBFormat: "visual",
              abVariantBHtml: "",
              abVariantBMarkdown: "",
              abVariantBPreheader: "",
              abVariantBSubject: "",
              abWinningMetric: "manual",
              defaultLocale: "en",
              document: createEmail(),
              excludedListIds: [],
              excludedSegmentIds: [],
              format: "visual",
              fromEmail: "",
              fromName: "",
              html: "",
              listIds: [],
              localeVariants: [],
              markdown: "",
              preheader: "",
              providerConnectionId: null,
              replyTo: "",
              sampleFirst: false,
              segmentIds: [],
              subject: "Test",
              trackClicks: false,
              trackOpens: false,
              utmCampaign: "",
              utmContent: "",
              utmEnabled: false,
              utmMedium: "email",
              utmOverwriteExisting: false,
              utmSource: "mailquilt",
              utmTerm: "",
              warmupCustomLimits: "",
              warmupEnabled: false,
              warmupIntervalHours: "24",
              warmupPreset: "standard",
            }}
            errors={{}}
            lists={[]}
            onChangeDraft={noop}
            onOpenChange={setSettingsOpen}
            open={settingsOpen}
            organization={organization}
            recipientCount={recipientCount}
            segments={[]}
            trackingDomainRequired={false}
            triggerRef={ref}
          />
        );
      };

      renderWithOrganizations(<Harness />);
      await screen.findByRole("dialog", { name: "Campaign settings" });
      fireEvent.keyDown(document.activeElement ?? document.body, {
        key: "Escape",
      });

      await waitFor(() => {
        expect(
          screen.queryByRole("dialog", { name: "Campaign settings" })
        ).toBeNull();
      });

      const modalNode = document.createElement("div");
      modalNode.setAttribute("role", "dialog");
      modalNode.setAttribute("aria-modal", "true");
      document.body.append(modalNode);

      try {
        expect(
          shouldBlockDrawerDismiss({
            blockedByDialog: false,
            details: { reason: "escape-key" },
            popup: null,
          })
        ).toBeTruthy();
      } finally {
        modalNode.remove();
      }
    } finally {
      toastNode.remove();
    }
  });

  it("S4-02: surfaces ab-too-small and ab-clicks-required refusals on stale non-A/B campaigns", async () => {
    const nonAbCampaign = decodeCampaign({
      ...DRAFT,
      abTest: null,
      listIds: [ROAST.id],
      providerConnectionId: POSTMARK.id,
      trackClicks: false,
    });

    renderWithOrganizations(
      <PreflightWithCount campaign={nonAbCampaign} refusal="ab-too-small" />
    );

    await expect(
      screen.findByText("Audience is too small for A/B testing")
    ).resolves.toBeDefined();

    const defaultMinAb = minimumRecipientsForAbTest(
      AB_TEST_DEFAULT_SAMPLE_PERCENT,
      2
    );

    expect(
      screen.getByText(new RegExp(`at least ${defaultMinAb}`, "u"))
    ).toBeDefined();

    cleanup();
    renderWithOrganizations(
      <PreflightWithCount
        campaign={nonAbCampaign}
        refusal="ab-clicks-required"
      />
    );

    await expect(
      screen.findByText("Click tracking required for automatic A/B winner")
    ).resolves.toBeDefined();

    cleanup();
    renderWithOrganizations(
      <ReviewDrawerWithCount campaign={nonAbCampaign} refusal="ab-too-small" />
    );

    const dialog = await screen.findByRole("dialog", { name: "Review & send" });

    const sendNowButton = within(dialog).getByRole("button", {
      name: "Send now",
    });

    expect(sendNowButton.hasAttribute("disabled")).toBeTruthy();
  });
});
