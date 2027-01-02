import { createEmail, richText } from "@mailquilt/core";
import type { BlocksDocument, MailquiltEditor } from "@mailquilt/editor";
import {
  CampaignIdSchema,
  Contact,
  ContentBlockIdSchema,
  LinkCheckRequest,
  Organization,
  SyncContentBlockInput,
  TemplateIdSchema,
} from "@repo/domain";
import type {
  LinkCheckRequestValue,
  SyncContentBlockInputValue,
  SyncContentBlockResult,
} from "@repo/domain";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { DateTime, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";

import {
  ACME,
  organizationsHandler,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import {
  buildEditorPersonas,
  createBrandedEmail,
  deriveBrandCheckOptions,
} from "./brand-email.ts";
import { checkOrganizationLinks } from "./content-blocks-api.ts";
import { MailquiltEditorHost } from "./mailquilt-editor-host.tsx";

const BRANDED_ADMIN_ORG = Schema.decodeSync(Organization)({
  ...ACME,
  brandKit: {
    accentColor: "#B45309",
    backgroundColor: "#FAF8F5",
    enforceBrandInCheck: true,
    fontFamily: "system-sans",
    footerAddress: "412 Cedar Lane, Portland, OR 97205",
    lockEmailStyleForMembers: true,
    logoUrl: null,
    maxHtmlKilobytes: 102,
    primaryColor: "#1F2937",
    socialLinks: [],
    textColor: "#18181B",
  },
  role: "owner",
});

const BRANDED_MEMBER_ORG = Schema.decodeSync(Organization)({
  ...ACME,
  brandKit: {
    accentColor: "#B45309",
    backgroundColor: "#FAF8F5",
    enforceBrandInCheck: true,
    fontFamily: "system-sans",
    footerAddress: null,
    lockEmailStyleForMembers: true,
    logoUrl: null,
    maxHtmlKilobytes: 102,
    primaryColor: "#1F2937",
    socialLinks: [],
    textColor: "#18181B",
  },
  role: "member",
});

const SYNCED_BLOCK_ID = ContentBlockIdSchema.make(
  "blk_01h455vb4pex5vsknk084sn02r"
);

const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const TEMPLATE_ID = TemplateIdSchema.make("tpl_01h455vb4pex5vsknk084sn02q");

const SAMPLE_SYNCED_ROW = {
  columns: [
    {
      blocks: [
        {
          id: "blk_1",
          props: { content: richText("Fernhill Coffee footer") },
          type: "text" as const,
        },
      ],
      id: "col_1",
      props: {},
      width: 100,
    },
  ],
  id: "row_1",
  props: {
    syncedRowId: SYNCED_BLOCK_ID,
    syncedRowName: "Brand footer",
  },
};

const decodeLinkCheckRequest = Schema.decodeUnknownSync(LinkCheckRequest);
const decodeSyncInput = Schema.decodeUnknownSync(SyncContentBlockInput);

const mountSyncedHost = (
  rows: BlocksDocument["rows"],
  onChange: (doc: BlocksDocument) => void,
  onSynced: (result: SyncContentBlockResult) => void,
  editorRef: React.RefObject<MailquiltEditor | null>
) =>
  renderWithOrganizations(
    <MailquiltEditorHost
      documentValue={{ ...createEmail(), rows }}
      editorRef={editorRef}
      mergeTags={[]}
      onChangeDocument={onChange}
      onClearError={vi.fn<() => void>()}
      onError={vi.fn<(reason: string) => void>()}
      onSyncedBlockApplied={onSynced}
      organization={BRANDED_ADMIN_ORG}
      subject="Spring harvest"
    />
  );

const openSyncedDialog = async (
  editorRef: React.RefObject<MailquiltEditor | null>,
  title: string
) => {
  await waitFor(() => expect(editorRef.current?.savedRows).toHaveLength(1));
  act(() => {
    void editorRef.current?.updateSyncedRow?.({
      row: SAMPLE_SYNCED_ROW,
      syncedRowId: SYNCED_BLOCK_ID,
    });
  });

  return screen.findByRole("dialog", { name: title });
};

const SAMPLE_CONTACT_RAW = {
  addressFlags: [],
  addressVerificationStatus: null,
  addressVerifiedAt: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  email: "maya@fernhillcoffee.com",
  emailFrequency: "all",
  engagement: {
    bounced: 0,
    clicked: 2,
    complained: 0,
    humanClicked: 2,
    humanOpened: 3,
    lastClickedAt: null,
    lastHumanClickedAt: null,
    lastHumanOpenedAt: null,
    lastOpenedAt: null,
    lastSentAt: null,
    opened: 3,
    sent: 5,
    unsubscribed: 0,
  },
  fields: { first_name: "Maya", roast: "Light" },
  id: "cnt_01h455vb4pex5vsknk084sn02q",
  optedOutAt: null,
  openPixelAllowed: null,
  clickProfilingAllowed: null,
  snoozedUntil: null,
  subscriptions: [],
  suppression: null,
  tags: [],
  locale: null,
};

const installEditorHandlers = (options: {
  readonly onCheckLinks?: (payload: LinkCheckRequestValue) => void;
  readonly onSync?: (payload: SyncContentBlockInputValue) => void;
}) => {
  server.use(
    organizationsHandler([ACME]),
    http.get(`*/api/organizations/${ACME.id}/blocks`, () =>
      HttpResponse.json([
        {
          category: "footer",
          content: JSON.stringify(SAMPLE_SYNCED_ROW),
          createdAt: "2026-12-01T09:00:00.000Z",
          format: "visual",
          id: SYNCED_BLOCK_ID,
          kind: "visual_row",
          name: "Brand footer",
          row: SAMPLE_SYNCED_ROW,
          rowDocumentVersion: 7,
          updatedAt: "2026-12-01T09:00:00.000Z",
          version: 1,
        },
      ])
    ),
    http.get(`*/api/organizations/${ACME.id}/integrations/ai-writing`, () =>
      HttpResponse.json({
        baseUrl: null,
        configured: false,
        enabled: false,
        keyHint: null,
        lastVerifiedAt: null,
        model: null,
        provider: null,
      })
    ),
    http.get(`*/api/organizations/${ACME.id}/contacts`, () =>
      HttpResponse.json({
        contacts: [SAMPLE_CONTACT_RAW],
        next: null,
        previous: null,
        start: 0,
        total: 1,
      })
    ),
    http.post(
      `*/api/organizations/${ACME.id}/templates/check-links`,
      async ({ request }) => {
        options.onCheckLinks?.(decodeLinkCheckRequest(await request.json()));

        return HttpResponse.json({
          results: [
            { ok: true, status: 200, url: "https://fernhillcoffee.com" },
          ],
        });
      }
    ),
    http.get(
      `*/api/organizations/${ACME.id}/blocks/${SYNCED_BLOCK_ID}/usage`,
      () =>
        HttpResponse.json({
          blockId: SYNCED_BLOCK_ID,
          blockName: "Brand footer",
          campaignsCount: 1,
          drafts: [
            {
              id: CAMPAIGN_ID,
              kind: "campaign",
              subject: "Spring harvest",
              updatedAt: "2026-12-20T09:00:00.000Z",
            },
            {
              hasPublishedVersion: false,
              id: TEMPLATE_ID,
              kind: "template",
              name: "Monthly roast notes",
              updatedAt: "2026-12-19T09:00:00.000Z",
            },
          ],
          templatesCount: 1,
          totalDrafts: 2,
          version: 1,
        })
    ),
    http.post(
      `*/api/organizations/${ACME.id}/blocks/${SYNCED_BLOCK_ID}/sync`,
      async ({ request }) => {
        options.onSync?.(decodeSyncInput(await request.json()));

        return HttpResponse.json({
          block: {
            category: "footer",
            content: JSON.stringify(SAMPLE_SYNCED_ROW),
            createdAt: "2026-12-01T09:00:00.000Z",
            format: "visual",
            id: SYNCED_BLOCK_ID,
            kind: "visual_row",
            name: "Brand footer",
            row: SAMPLE_SYNCED_ROW,
            rowDocumentVersion: 7,
            updatedAt: "2026-12-29T09:00:00.000Z",
            version: 2,
          },
          updatedCampaigns: [{ id: CAMPAIGN_ID, revision: 3 }],
          updatedTemplates: [{ id: TEMPLATE_ID, revision: 2 }],
        });
      }
    )
  );
};

describe("Living Brand Kit & Check Mode helpers", () => {
  it("applies Brand Kit styling to new blank visual documents", () => {
    const branded = createBrandedEmail(BRANDED_ADMIN_ORG);

    expect({
      backgroundColor: branded.settings.backgroundColor,
      buttonBackgroundColor: branded.settings.style?.buttonBackgroundColor,
      linkColor: branded.settings.style?.linkColor,
      textColor: branded.settings.style?.textColor,
    }).toStrictEqual({
      backgroundColor: "#FAF8F5",
      buttonBackgroundColor: "#1F2937",
      linkColor: "#B45309",
      textColor: "#18181B",
    });
  });

  it("derives BrandCheckOptions from active Brand Kit guardrails", () => {
    const { brandKit } = BRANDED_ADMIN_ORG;

    if (brandKit === null) {
      throw new Error("Expected brandKit fixture");
    }

    const checkOptions = deriveBrandCheckOptions(brandKit);

    expect({
      colorCount: checkOptions?.colors?.length,
      fontCount: checkOptions?.fonts?.length,
      maxHtmlKilobytes: checkOptions?.maxHtmlKilobytes,
    }).toStrictEqual({
      colorCount: 4,
      fontCount: 1,
      maxHtmlKilobytes: 102,
    });

    const disabledStricter = deriveBrandCheckOptions({
      ...brandKit,
      enforceBrandInCheck: false,
      maxHtmlKilobytes: 80,
    });

    expect(disabledStricter).toStrictEqual({ maxHtmlKilobytes: 80 });

    const disabledNonStricter = deriveBrandCheckOptions({
      ...brandKit,
      enforceBrandInCheck: false,
      maxHtmlKilobytes: 150,
    });

    expect(disabledNonStricter).toBeUndefined();
  });

  it("preserves reserved unsubscribe_url when a custom field shares that key", () => {
    const contactWithCollision = Schema.decodeUnknownSync(Contact)({
      ...SAMPLE_CONTACT_RAW,
      createdAt: DateTime.makeUnsafe(SAMPLE_CONTACT_RAW.createdAt),
      fields: {
        first_name: "Maya",
        unsubscribe_url: "https://spoofed.example/unsub",
      },
    });

    const personas = buildEditorPersonas([contactWithCollision], []);

    expect(personas[0]?.values.unsubscribe_url).toBe("#unsubscribe");
  });

  it("chunks checkOrganizationLinks in batches of 25 and flags overlong URLs locally", async () => {
    const batchSizes: number[] = [];

    server.use(
      http.post(
        `*/api/organizations/${ACME.id}/templates/check-links`,
        async ({ request }) => {
          const decoded = decodeLinkCheckRequest(await request.json());
          batchSizes.push(decoded.urls.length);

          return HttpResponse.json({
            results: decoded.urls.map((url) => ({
              ok: true,
              status: 200,
              url,
            })),
          });
        }
      )
    );

    const urls = Array.from(
      { length: 27 },
      (_, idx) => `https://fernhillcoffee.com/item-${idx}`
    );

    const overlongUrl = `https://fernhillcoffee.com/${"a".repeat(2100)}`;

    const results = await checkOrganizationLinks(BRANDED_ADMIN_ORG.id, [
      ...urls,
      overlongUrl,
    ]);

    expect({
      batchSizes,
      overlongOk: results.find((item) => item.url === overlongUrl)?.ok,
      totalResults: results.length,
    }).toStrictEqual({
      batchSizes: [25, 2],
      overlongOk: false,
      totalResults: 28,
    });
  });

  it("builds personas from real Contacts or falls back cleanly when Contacts are empty", () => {
    const fallback = buildEditorPersonas(
      [],
      [
        {
          group: "Custom",
          label: "First name",
          name: "first_name",
          sample: "Maya",
        },
      ]
    );

    expect({
      count: fallback.length,
      firstName: fallback[0]?.values.first_name,
    }).toStrictEqual({ count: 2, firstName: "Maya" });

    const realContact = Schema.decodeUnknownSync(Contact)({
      ...SAMPLE_CONTACT_RAW,
      createdAt: DateTime.makeUnsafe(SAMPLE_CONTACT_RAW.createdAt),
    });

    const realPersonas = buildEditorPersonas([realContact], []);

    expect({
      count: realPersonas.length,
      name: realPersonas[0]?.name,
      roast: realPersonas[0]?.values.roast,
    }).toStrictEqual({ count: 1, name: "Maya", roast: "Light" });
  });
});

describe("MailquiltEditorHost Wave 2 S2a wiring", () => {
  it("wires brand, role-gated hideEmailStyle, savedRows, personas, and server checkLinks", async () => {
    let checkedPayload: LinkCheckRequestValue | undefined;

    installEditorHandlers({
      onCheckLinks: (payload) => {
        checkedPayload = payload;
      },
    });

    const editorRef = createRef<MailquiltEditor | null>();

    renderWithOrganizations(
      <MailquiltEditorHost
        documentValue={{
          ...createEmail(),
          rows: [SAMPLE_SYNCED_ROW],
        }}
        editorRef={editorRef}
        mergeTags={[]}
        onChangeDocument={vi.fn<(doc: BlocksDocument) => void>()}
        onClearError={vi.fn<() => void>()}
        onError={vi.fn<(reason: string) => void>()}
        organization={BRANDED_MEMBER_ORG}
        subject="Spring harvest"
      />
    );

    await waitFor(() => {
      expect(editorRef.current?.savedRows).toHaveLength(1);
      expect(editorRef.current?.personas?.[0]?.name).toBe("Maya");
    });

    const editor = editorRef.current;

    if (editor === null) {
      throw new Error("Expected mounted mailquilt-editor");
    }

    expect({
      brandColors: editor.brand?.colors?.length,
      compatibility: editor.compatibility,
      hideEmailStyle: editor.hideEmailStyle,
      personaName: editor.personas?.[0]?.name,
    }).toStrictEqual({
      brandColors: 4,
      compatibility: true,
      hideEmailStyle: true,
      personaName: "Maya",
    });

    const linkResults = await editor.checkLinks?.(
      ["https://fernhillcoffee.com"],
      {}
    );

    expect({ checkedPayload, linkResults }).toStrictEqual({
      checkedPayload: { urls: ["https://fernhillcoffee.com"] },
      linkResults: [
        { ok: true, status: 200, url: "https://fernhillcoffee.com" },
      ],
    });
  });

  it("opens draft-only confirmation dialog on updateSyncedRow and syncs revisions on confirm", async () => {
    let syncedPayload: SyncContentBlockInputValue | undefined;

    const onSyncedBlockApplied =
      vi.fn<(result: SyncContentBlockResult) => void>();

    installEditorHandlers({
      onSync: (payload) => {
        syncedPayload = payload;
      },
    });

    const editorRef = createRef<MailquiltEditor | null>();

    renderWithOrganizations(
      <MailquiltEditorHost
        documentValue={{
          ...createEmail(),
          rows: [SAMPLE_SYNCED_ROW],
        }}
        editorRef={editorRef}
        mergeTags={[]}
        onChangeDocument={vi.fn<(doc: BlocksDocument) => void>()}
        onClearError={vi.fn<() => void>()}
        onError={vi.fn<(reason: string) => void>()}
        onSyncedBlockApplied={onSyncedBlockApplied}
        organization={BRANDED_ADMIN_ORG}
        subject="Spring harvest"
      />
    );

    await waitFor(() => {
      expect(editorRef.current?.savedRows).toHaveLength(1);
      expect(editorRef.current?.personas?.[0]?.name).toBe("Maya");
    });

    act(() => {
      void editorRef.current?.updateSyncedRow?.({
        row: SAMPLE_SYNCED_ROW,
        syncedRowId: SYNCED_BLOCK_ID,
      });
    });

    const dialog = await screen.findByRole("dialog", {
      name: "Update “Brand footer” across 2 drafts?",
    });

    expect(
      within(dialog).getByText(
        "Every draft below will receive your updated block. Sent campaigns are never changed."
      )
    ).toBeDefined();
    expect(within(dialog).getByText("Monthly roast notes")).toBeDefined();

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Update 2 drafts" })
    );

    await waitFor(() => {
      expect(onSyncedBlockApplied).toHaveBeenCalledOnce();
    });
    expect(syncedPayload).toBeDefined();
  });

  it("renders zero-draft copy and surfaces an inline error if the synced row exceeds 64 KB", async () => {
    server.use(
      organizationsHandler([ACME]),
      http.get(`*/api/organizations/${ACME.id}/blocks`, () =>
        HttpResponse.json([
          {
            category: "footer",
            content: JSON.stringify(SAMPLE_SYNCED_ROW),
            createdAt: "2026-12-01T09:00:00.000Z",
            format: "visual",
            id: SYNCED_BLOCK_ID,
            kind: "visual_row",
            name: "Brand footer",
            row: SAMPLE_SYNCED_ROW,
            rowDocumentVersion: 7,
            updatedAt: "2026-12-01T09:00:00.000Z",
            version: 1,
          },
        ])
      ),
      http.get(`*/api/organizations/${ACME.id}/contacts`, () =>
        HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        })
      ),
      http.get(`*/api/organizations/${ACME.id}/integrations/ai-writing`, () =>
        HttpResponse.json({
          baseUrl: null,
          configured: false,
          enabled: false,
          keyHint: null,
          lastVerifiedAt: null,
          model: null,
          provider: null,
        })
      ),
      http.get(
        `*/api/organizations/${ACME.id}/blocks/${SYNCED_BLOCK_ID}/usage`,
        () =>
          HttpResponse.json({
            blockId: SYNCED_BLOCK_ID,
            blockName: "Brand footer",
            campaignsCount: 0,
            drafts: [],
            templatesCount: 0,
            totalDrafts: 0,
            version: 1,
          })
      )
    );

    const editorRef = createRef<MailquiltEditor | null>();

    renderWithOrganizations(
      <MailquiltEditorHost
        documentValue={{
          ...createEmail(),
          rows: [SAMPLE_SYNCED_ROW],
        }}
        editorRef={editorRef}
        mergeTags={[]}
        onChangeDocument={vi.fn<(doc: BlocksDocument) => void>()}
        onClearError={vi.fn<() => void>()}
        onError={vi.fn<(reason: string) => void>()}
        onSyncedBlockApplied={vi.fn<(result: SyncContentBlockResult) => void>()}
        organization={BRANDED_ADMIN_ORG}
        subject="Spring harvest"
      />
    );

    await waitFor(() => {
      expect(editorRef.current?.savedRows).toHaveLength(1);
    });

    const hugeRow = {
      ...SAMPLE_SYNCED_ROW,
      columns: [
        {
          blocks: [
            {
              id: "blk_huge",
              props: { content: richText("x".repeat(70 * 1024)) },
              type: "text" as const,
            },
          ],
          id: "col_1",
          props: {},
          width: 100,
        },
      ],
    };

    act(() => {
      void editorRef.current?.updateSyncedRow?.({
        row: hugeRow,
        syncedRowId: SYNCED_BLOCK_ID,
      });
    });

    const dialog = await screen.findByRole("dialog", {
      name: "Update “Brand footer”?",
    });

    const updateButton = within(dialog).getByRole("button", {
      name: "Update block",
    });

    await waitFor(() => {
      expect(updateButton.hasAttribute("disabled")).toBeFalsy();
    });

    fireEvent.click(updateButton);

    await expect(
      within(dialog).findByText(
        "This synced block couldn’t be validated. Keep it under 64 KB with valid email blocks."
      )
    ).resolves.toBeDefined();
  });

  it("leaves <mailquilt-editor>.ai undefined when AI writing is unconfigured and wires @mailquilt/ai to /ai/complete when enabled", async () => {
    const completeCalls: unknown[] = [];

    server.use(
      organizationsHandler([ACME]),
      http.get(`*/api/organizations/${ACME.id}/blocks`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${ACME.id}/contacts`, () =>
        HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: 0,
        })
      ),
      http.get(`*/api/organizations/${ACME.id}/integrations/ai-writing`, () =>
        HttpResponse.json({
          baseUrl: null,
          configured: false,
          enabled: false,
          keyHint: null,
          lastVerifiedAt: null,
          model: null,
          provider: null,
        })
      )
    );

    const disabledRef = createRef<MailquiltEditor | null>();

    renderWithOrganizations(
      <MailquiltEditorHost
        documentValue={createEmail()}
        editorRef={disabledRef}
        mergeTags={[]}
        onChangeDocument={vi.fn<(doc: BlocksDocument) => void>()}
        onClearError={vi.fn<() => void>()}
        onError={vi.fn<(reason: string) => void>()}
        organization={BRANDED_MEMBER_ORG}
        subject="Spring harvest"
      />
    );

    await waitFor(() => {
      expect(disabledRef.current).not.toBeNull();
    });
    expect(disabledRef.current?.ai).toBeUndefined();
    cleanup();

    server.use(
      http.get(`*/api/organizations/${ACME.id}/integrations/ai-writing`, () =>
        HttpResponse.json({
          baseUrl: null,
          configured: true,
          enabled: true,
          keyHint: "sk-or-••••4k9a",
          lastVerifiedAt: "2026-12-28T10:00:00.000Z",
          model: "anthropic/claude-sonnet-4",
          provider: "openrouter",
        })
      ),
      http.post(
        `*/api/organizations/${ACME.id}/ai/complete`,
        async ({ request }) => {
          completeCalls.push(await request.json());

          return HttpResponse.json({
            model: "anthropic/claude-sonnet-4",
            text: '{"suggested":"Fresh roast arrives Friday."}',
            usage: { inputTokens: 80, outputTokens: 12 },
          });
        }
      )
    );

    const enabledRef = createRef<MailquiltEditor | null>();

    renderWithOrganizations(
      <MailquiltEditorHost
        documentValue={createEmail()}
        editorRef={enabledRef}
        mergeTags={[]}
        onChangeDocument={vi.fn<(doc: BlocksDocument) => void>()}
        onClearError={vi.fn<() => void>()}
        onError={vi.fn<(reason: string) => void>()}
        organization={BRANDED_MEMBER_ORG}
        subject="Spring harvest"
      />
    );

    await waitFor(() => {
      expect(enabledRef.current?.ai).toBeDefined();
    });

    const rewrite = await enabledRef.current?.ai?.rewriteText({
      action: "shorten",
      text: "Our freshly roasted coffee bags arrive this Friday afternoon.",
    });

    expect(completeCalls).toHaveLength(1);
    expect(rewrite).toMatchObject({
      ok: true,
      suggested: "Fresh roast arrives Friday.",
    });

    server.use(
      http.post(`*/api/organizations/${ACME.id}/ai/complete`, () =>
        HttpResponse.json(
          {
            _tag: "InvalidIntegrationApiKey",
            detail: "OpenRouter rejected that API key.",
          },
          { status: 422 }
        )
      )
    );

    const rejected = await enabledRef.current?.ai?.rewriteText({
      action: "shorten",
      text: "Try another rewrite.",
    });

    const rejectedMessage =
      rejected !== undefined && !rejected.ok ? rejected.message : "";

    expect({
      code: rejected !== undefined && !rejected.ok ? rejected.code : undefined,
      containsDetail: rejectedMessage.includes(
        "OpenRouter rejected that API key."
      ),
      containsRawTag: rejectedMessage.includes("_tag"),
      ok: rejected?.ok,
      retryable:
        rejected !== undefined && !rejected.ok ? rejected.retryable : undefined,
    }).toStrictEqual({
      code: "adapter-error",
      containsDetail: true,
      containsRawTag: false,
      ok: false,
      retryable: false,
    });
  });

  it("strips synced identity and omits updateSyncedRow when onSyncedBlockApplied is not provided", async () => {
    installEditorHandlers({});

    const editorRef = createRef<MailquiltEditor | null>();

    renderWithOrganizations(
      <MailquiltEditorHost
        documentValue={{
          ...createEmail(),
          rows: [SAMPLE_SYNCED_ROW],
        }}
        editorRef={editorRef}
        mergeTags={[]}
        onChangeDocument={vi.fn<(doc: BlocksDocument) => void>()}
        onClearError={vi.fn<() => void>()}
        onError={vi.fn<(reason: string) => void>()}
        organization={BRANDED_ADMIN_ORG}
        subject="Spring harvest"
      />
    );

    await waitFor(() => {
      expect(editorRef.current?.savedRows).toHaveLength(1);
    });

    const firstRow = editorRef.current?.savedRows?.[0];

    const decodedRow = Schema.decodeUnknownSync(
      Schema.Struct({
        props: Schema.Record(Schema.String, Schema.Unknown),
      })
    )(firstRow?.row);

    expect(decodedRow.props).not.toHaveProperty("syncedRowId");
    expect(decodedRow.props).not.toHaveProperty("syncedRowName");
    expect(editorRef.current?.updateSyncedRow).toBeUndefined();
    expect(editorRef.current?.tabIndex).toBe(-1);
  });

  it("disables Confirm and shows checking copy while reopening synced-block usage is refetching", async () => {
    let usageRequests = 0;
    const secondUsage = Promise.withResolvers<undefined>();

    installEditorHandlers({});
    server.use(
      http.get(
        `*/api/organizations/${ACME.id}/blocks/${SYNCED_BLOCK_ID}/usage`,
        async () => {
          usageRequests += 1;

          if (usageRequests === 2) {
            await secondUsage.promise;
          }

          return HttpResponse.json({
            blockId: SYNCED_BLOCK_ID,
            blockName: "Brand footer",
            campaignsCount: usageRequests === 1 ? 1 : 0,
            drafts:
              usageRequests === 1
                ? [
                    {
                      id: CAMPAIGN_ID,
                      kind: "campaign",
                      subject: "Spring harvest",
                      updatedAt: "2026-12-20T09:00:00.000Z",
                    },
                  ]
                : [],
            templatesCount: 0,
            totalDrafts: usageRequests === 1 ? 1 : 0,
            version: 1,
          });
        }
      )
    );

    const editorRef = createRef<MailquiltEditor | null>();

    renderWithOrganizations(
      <MailquiltEditorHost
        documentValue={{
          ...createEmail(),
          rows: [SAMPLE_SYNCED_ROW],
        }}
        editorRef={editorRef}
        mergeTags={[]}
        onChangeDocument={vi.fn<(doc: BlocksDocument) => void>()}
        onClearError={vi.fn<() => void>()}
        onError={vi.fn<(reason: string) => void>()}
        onSyncedBlockApplied={vi.fn<(result: SyncContentBlockResult) => void>()}
        organization={BRANDED_ADMIN_ORG}
        subject="Spring harvest"
      />
    );

    await waitFor(() => {
      expect(editorRef.current?.savedRows).toHaveLength(1);
    });

    act(() => {
      void editorRef.current?.updateSyncedRow?.({
        row: SAMPLE_SYNCED_ROW,
        syncedRowId: SYNCED_BLOCK_ID,
      });
    });

    const firstDialog = await screen.findByRole("dialog", {
      name: "Update “Brand footer” across 1 draft?",
    });

    fireEvent.click(
      within(firstDialog).getByRole("button", { name: "Cancel" })
    );

    await expect
      .poll(() =>
        screen.queryByRole("dialog", {
          name: "Update “Brand footer” across 1 draft?",
        })
      )
      .toBeNull();

    await waitFor(() => {
      expect(document.activeElement).toBe(editorRef.current);
    });

    act(() => {
      void editorRef.current?.updateSyncedRow?.({
        row: SAMPLE_SYNCED_ROW,
        syncedRowId: SYNCED_BLOCK_ID,
      });
    });

    const reopenedDialog = await screen.findByRole("dialog", {
      name: "Update “Brand footer”?",
    });

    expect(
      within(reopenedDialog).getByText("Checking drafts that use this block…")
    ).toBeDefined();
    expect(within(reopenedDialog).queryByText("Spring harvest")).toBeNull();
    expect(
      within(reopenedDialog)
        .getByRole("button", { name: "Update block" })
        .hasAttribute("disabled")
    ).toBeTruthy();

    secondUsage.resolve(undefined);

    await waitFor(() => {
      expect(
        within(reopenedDialog)
          .getByRole("button", { name: "Update block" })
          .hasAttribute("disabled")
      ).toBeFalsy();
    });
  });

  it("validates saveRow names through ContentBlockInput before calling the API", async () => {
    let createRequests = 0;

    installEditorHandlers({});
    server.use(
      http.post(`*/api/organizations/${ACME.id}/blocks`, () => {
        createRequests += 1;

        return HttpResponse.json({}, { status: 201 });
      })
    );

    const editorRef = createRef<MailquiltEditor | null>();

    renderWithOrganizations(
      <MailquiltEditorHost
        documentValue={createEmail()}
        editorRef={editorRef}
        mergeTags={[]}
        onChangeDocument={vi.fn<(doc: BlocksDocument) => void>()}
        onClearError={vi.fn<() => void>()}
        onError={vi.fn<(reason: string) => void>()}
        organization={BRANDED_ADMIN_ORG}
        subject="Spring harvest"
      />
    );

    await waitFor(() => {
      expect(editorRef.current?.saveRow).toBeDefined();
    });

    await expect(
      editorRef.current?.saveRow?.({
        name: "a".repeat(101),
        row: SAMPLE_SYNCED_ROW,
        version: 7,
      })
    ).rejects.toThrow("Use at most 100 characters.");

    expect(createRequests).toBe(0);
  });

  it("skips onChangeDocument when confirming a single matching synced row and preserves source IDs when syncing siblings", async () => {
    installEditorHandlers({});
    const onChangeSingle = vi.fn<(doc: BlocksDocument) => void>();
    const onSyncedSingle = vi.fn<(result: SyncContentBlockResult) => void>();
    const editorRef = createRef<MailquiltEditor | null>();

    mountSyncedHost(
      [SAMPLE_SYNCED_ROW],
      onChangeSingle,
      onSyncedSingle,
      editorRef
    );

    const singleDlg = await openSyncedDialog(
      editorRef,
      "Update “Brand footer” across 2 drafts?"
    );

    fireEvent.click(
      within(singleDlg).getByRole("button", { name: "Update 2 drafts" })
    );
    await waitFor(() => expect(onSyncedSingle).toHaveBeenCalledOnce());
    expect(onChangeSingle).not.toHaveBeenCalled();

    cleanup();

    const siblingRow = {
      ...SAMPLE_SYNCED_ROW,
      columns: [
        {
          blocks: [
            {
              id: "blk_sibling",
              props: { content: richText("Old footer") },
              type: "text" as const,
            },
          ],
          id: "col_sibling",
          props: {},
          width: 100,
        },
      ],
      id: "row_2",
    };

    const onChangeMulti = vi.fn<(doc: BlocksDocument) => void>();
    const onSyncedMulti = vi.fn<(result: SyncContentBlockResult) => void>();
    const secondRef = createRef<MailquiltEditor | null>();

    mountSyncedHost(
      [SAMPLE_SYNCED_ROW, siblingRow],
      onChangeMulti,
      onSyncedMulti,
      secondRef
    );

    const multiDlg = await openSyncedDialog(
      secondRef,
      "Update “Brand footer” across 2 drafts?"
    );

    fireEvent.click(
      within(multiDlg).getByRole("button", { name: "Update 2 drafts" })
    );
    await waitFor(() => expect(onSyncedMulti).toHaveBeenCalledOnce());

    const updatedDoc = onChangeMulti.mock.calls[0]?.[0];

    expect({
      calls: onChangeMulti.mock.calls.length,
      siblingDistinctCol: updatedDoc?.rows[1]?.columns[0]?.id !== "col_1",
      sourceBlockId: updatedDoc?.rows[0]?.columns[0]?.blocks[0]?.id,
      sourceColId: updatedDoc?.rows[0]?.columns[0]?.id,
    }).toStrictEqual({
      calls: 1,
      siblingDistinctCol: true,
      sourceBlockId: "blk_1",
      sourceColId: "col_1",
    });
  });

  it("hides stale cached drafts and count copy when reopening synced-block usage fails", async () => {
    let usageRequests = 0;

    installEditorHandlers({});
    server.use(
      http.get(
        `*/api/organizations/${ACME.id}/blocks/${SYNCED_BLOCK_ID}/usage`,
        () => {
          usageRequests += 1;

          if (usageRequests === 2) {
            return HttpResponse.json(
              { _tag: "InternalError", detail: "Boom" },
              { status: 500 }
            );
          }

          return HttpResponse.json({
            blockId: SYNCED_BLOCK_ID,
            blockName: "Old cached name",
            campaignsCount: 1,
            drafts: [
              {
                id: CAMPAIGN_ID,
                kind: "campaign",
                subject: "Stale draft subject",
                updatedAt: "2026-12-20T09:00:00.000Z",
              },
            ],
            templatesCount: 0,
            totalDrafts: 1,
            version: 1,
          });
        }
      )
    );

    const editorRef = createRef<MailquiltEditor | null>();

    mountSyncedHost(
      [SAMPLE_SYNCED_ROW],
      vi.fn<(doc: BlocksDocument) => void>(),
      vi.fn<(result: SyncContentBlockResult) => void>(),
      editorRef
    );

    const firstDialog = await openSyncedDialog(
      editorRef,
      "Update “Old cached name” across 1 draft?"
    );

    fireEvent.click(
      within(firstDialog).getByRole("button", { name: "Cancel" })
    );
    await expect
      .poll(() =>
        screen.queryByRole("dialog", {
          name: "Update “Old cached name” across 1 draft?",
        })
      )
      .toBeNull();

    const reopenedDialog = await openSyncedDialog(
      editorRef,
      "Update “Brand footer”?"
    );

    await expect(
      within(reopenedDialog).findByRole("alert")
    ).resolves.toBeDefined();
    expect(
      within(reopenedDialog).queryByText("Stale draft subject")
    ).toBeNull();
    expect(
      within(reopenedDialog)
        .getByRole("button", { name: "Update block" })
        .hasAttribute("disabled")
    ).toBeTruthy();
  });
});
