import { createEmail, richText } from "@mailquilt/core";
import type { MailquiltEditor } from "@mailquilt/editor";
import {
  ContentBlockIdSchema,
  Organization,
  TemplateIdSchema,
} from "@repo/domain";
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
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { EditTemplatePage, NewTemplatePage } from "./template-editor-page.tsx";
import {
  emptyTemplateProofingHandler,
  TEMPLATE_VERSION_DEFAULTS,
} from "./test-templates.ts";

const organization = Schema.decodeUnknownSync(Organization)(ACME);
const TEMPLATES_URL = `*/api/organizations/${ACME.id}/templates`;
const TEMPLATE_ID = TemplateIdSchema.make("tpl_01h455vb4pex5vsknk084sn02q");

const SYNCED_BLOCK_ID = ContentBlockIdSchema.make(
  "blk_01h455vb4pex5vsknk084sn02r"
);

const SYNCED_ROW = {
  columns: [
    {
      blocks: [
        {
          id: "blk_sync_1",
          props: { content: richText("Footer copy") },
          type: "text" as const,
        },
      ],
      id: "col_sync_1",
      props: {},
      width: 100,
    },
  ],
  id: "row_sync_1",
  props: {
    syncedRowId: SYNCED_BLOCK_ID,
    syncedRowName: "Brand footer",
  },
};

const VISUAL_TEMPLATE = {
  ...TEMPLATE_VERSION_DEFAULTS,
  createdAt: "2026-12-04T10:00:00.000Z",
  document: createEmail(),
  format: "visual" as const,
  html: "<p>Hello</p>",
  id: TEMPLATE_ID,
  markdown: null,
  mjml: null,
  name: "Order Receipt",
  requiredVariables: [
    {
      description: "Customer identifier",
      key: "customer_id",
      required: true,
      type: "string" as const,
    },
  ],
  subject: "Your receipt",
  text: "Hello",
  updatedAt: "2026-12-04T12:00:00.000Z",
};

const hasVisualSurface = () =>
  document.querySelector("mailquilt-editor") !== null ||
  screen.queryByLabelText("Loading visual editor") !== null;

const installStudioHandlers = () => {
  server.use(
    http.get("*/api/organizations", () => HttpResponse.json([ACME])),
    http.get("*/api/instance", () =>
      HttpResponse.json({
        hosted: false,
        imageUploadsEnabled: false,
        magicLinkEnabled: false,
        publicPagesOrigin: null,
        setUp: true,
        signUp: "invite-only",
        socialProviders: { github: false, google: false },
        telemetryEnvDisabled: false,
        securityLogRetentionDays: 365,
        trackingCnameTarget: null,
        authCaptchaProvider: "none",
        hcaptchaSiteKey: null,
        turnstileSiteKey: null,
      })
    ),
    http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
      HttpResponse.json([])
    ),
    http.get(`*/api/organizations/${ACME.id}/blocks`, () =>
      HttpResponse.json([])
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
        contacts: [],
        next: null,
        previous: null,
        start: 0,
        total: 0,
      })
    ),
    emptyTemplateProofingHandler()
  );
};

const RefreshableNewTemplate = () => {
  const [currentOrg, setCurrentOrg] = useState(organization);

  return (
    <>
      <button
        onClick={() =>
          setCurrentOrg(Schema.decodeUnknownSync(Organization)(ACME))
        }
        type="button"
      >
        Refresh organization
      </button>
      <NewTemplatePage organization={currentOrg} />
    </>
  );
};

describe("TemplateEditorPage visual variables sheet and code tabs", () => {
  beforeEach(() => {
    installStudioHandlers();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("opens Visual template Variables in a modal dialog without unmounting the visual editor, defers blank-row errors until Done/blur, and returns focus on close", async () => {
    renderWithOrganizations(<NewTemplatePage organization={organization} />);

    const variablesTrigger = await screen.findByRole("button", {
      name: "Variables",
    });

    const hadVisualBefore = hasVisualSurface();

    fireEvent.click(variablesTrigger);

    const dialog = await screen.findByRole("dialog", {
      name: "Required variables",
    });

    const hadVisualWhileOpen = hasVisualSurface();

    const hasEmptyState =
      within(dialog).queryByText(/No variables declared yet/u) !== null;

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Add variable" })
    );

    const keyInput = within(dialog).getByLabelText("Variable 1 key");

    const afterAdd = {
      alerts: within(dialog).queryAllByRole("alert").length,
      focusedNewKey: document.activeElement === keyInput,
      placeholder: keyInput.getAttribute("placeholder"),
    };

    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));

    const afterInvalidDone = {
      alertText: within(dialog).getByRole("alert").textContent,
      dialogStayedOpen:
        screen.queryByRole("dialog", { name: "Required variables" }) !== null,
      focusedInvalidKey: document.activeElement === keyInput,
    };

    fireEvent.change(keyInput, { target: { value: "customer_id" } });

    const alertsAfterFix = within(dialog).queryAllByRole("alert").length;

    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));

    await expect
      .poll(() => screen.queryByRole("dialog", { name: "Required variables" }))
      .toBeNull();

    const updatedTrigger = screen.getByRole("button", {
      name: "Variables (1)",
    });

    await expect.poll(() => document.activeElement).toBe(updatedTrigger);

    expect({
      afterAdd,
      afterInvalidDone,
      alertsAfterFix,
      hadVisualBefore,
      hadVisualWhileOpen,
      hasEmptyState,
    }).toStrictEqual({
      afterAdd: {
        alerts: 0,
        focusedNewKey: true,
        placeholder: "e.g. customer_id",
      },
      afterInvalidDone: {
        alertText: "Enter a variable key or remove this row.",
        dialogStayedOpen: true,
        focusedInvalidKey: true,
      },
      alertsAfterFix: 0,
      hadVisualBefore: true,
      hadVisualWhileOpen: true,
      hasEmptyState: true,
    });
  });

  it("opens the Visual Variables sheet with validation revealed when Save or Publish fails on an invalid variable", async () => {
    let postCount = 0;

    server.use(
      http.post(TEMPLATES_URL, () => {
        postCount += 1;

        return HttpResponse.json(VISUAL_TEMPLATE, { status: 201 });
      }),
      http.get(`${TEMPLATES_URL}/${TEMPLATE_ID}`, () =>
        HttpResponse.json(VISUAL_TEMPLATE)
      )
    );

    renderWithOrganizations(<NewTemplatePage organization={organization} />);

    fireEvent.change(await screen.findByLabelText("Template name"), {
      target: { value: "Order Receipt" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Variables" }));

    const initialDialog = await screen.findByRole("dialog", {
      name: "Required variables",
    });

    fireEvent.click(
      within(initialDialog).getByRole("button", { name: "Add variable" })
    );

    const alertsBeforeDismiss =
      within(initialDialog).queryAllByRole("alert").length;

    fireEvent.click(
      within(initialDialog).getByRole("button", { name: "Close" })
    );

    await expect
      .poll(() => screen.queryByRole("dialog", { name: "Required variables" }))
      .toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const reopenedOnSave = await screen.findByRole("dialog", {
      name: "Required variables",
    });

    const saveAlertText = within(reopenedOnSave).getByRole("alert").textContent;

    cleanup();

    renderWithOrganizations(
      <EditTemplatePage organization={organization} templateId={TEMPLATE_ID} />
    );

    await screen.findByDisplayValue("Order Receipt");

    fireEvent.click(screen.getByRole("button", { name: "Variables (1)" }));

    const editDialog = await screen.findByRole("dialog", {
      name: "Required variables",
    });

    fireEvent.click(
      within(editDialog).getByRole("button", { name: "Add variable" })
    );
    fireEvent.click(within(editDialog).getByRole("button", { name: "Close" }));

    await expect
      .poll(() => screen.queryByRole("dialog", { name: "Required variables" }))
      .toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Publish" }));

    const reopenedOnPublish = await screen.findByRole("dialog", {
      name: "Required variables",
    });

    expect({
      alertsBeforeDismiss,
      postCount,
      publishAlertText:
        within(reopenedOnPublish).getByRole("alert").textContent,
      publishDialogOpened:
        screen.queryByRole("dialog", { name: /Publish version/u }) !== null,
      saveAlertText,
    }).toStrictEqual({
      alertsBeforeDismiss: 0,
      postCount: 0,
      publishAlertText: "Enter a variable key or remove this row.",
      publishDialogOpened: false,
      saveAlertText: "Enter a variable key or remove this row.",
    });
  });

  it("keeps Variables inside the right-side tab pane for HTML, Markdown, and MJML formats with deferred blank-row validation", async () => {
    renderWithOrganizations(<NewTemplatePage organization={organization} />);

    await screen.findByRole("button", { name: "HTML" });

    const formatResults: {
      readonly format: string;
      readonly hasAddButton: boolean;
      readonly openedDialog: boolean;
    }[] = [];

    for (const label of ["HTML", "Markdown", "MJML"] as const) {
      fireEvent.click(screen.getByRole("button", { name: label }));
      fireEvent.click(screen.getByRole("tab", { name: /^Variables/u }));

      formatResults.push({
        format: label,
        hasAddButton:
          screen.queryByRole("button", { name: "Add variable" }) !== null,
        openedDialog: screen.queryByRole("dialog") !== null,
      });
    }

    fireEvent.click(screen.getByRole("button", { name: "Add variable" }));

    const keyInput = screen.getByLabelText("Variable 1 key");
    const placeholder = keyInput.getAttribute("placeholder");
    const alertsBeforeBlur = screen.queryAllByRole("alert").length;

    fireEvent.blur(keyInput);

    expect({
      alertAfterBlur: screen.getByRole("alert").textContent,
      alertsBeforeBlur,
      formatResults,
      placeholder,
    }).toStrictEqual({
      alertAfterBlur: "Enter a variable key or remove this row.",
      alertsBeforeBlur: 0,
      formatResults: [
        { format: "HTML", hasAddButton: true, openedDialog: false },
        { format: "Markdown", hasAddButton: true, openedDialog: false },
        { format: "MJML", hasAddButton: true, openedDialog: false },
      ],
      placeholder: "e.g. customer_id",
    });
  });

  it("keeps the initial blank visual document stable when the Organization reference refreshes", async () => {
    renderWithOrganizations(<RefreshableNewTemplate />);

    const editor = await waitFor(() => {
      const node = document.querySelector<MailquiltEditor>("mailquilt-editor");

      if (node === null || node.value === undefined) {
        throw new Error("Expected initialized mailquilt-editor");
      }

      return node;
    });

    const initialValue = editor.value;

    fireEvent.click(
      screen.getByRole("button", { name: "Refresh organization" })
    );

    expect(editor.value).toStrictEqual(initialValue);
  });

  it("preserves a bumped template revision after synced-block updates before refetch and refuses skipped revisions", async () => {
    const visualWithSyncedRow = {
      ...VISUAL_TEMPLATE,
      document: createEmail(),
      revision: 1,
    };

    let syncRevision = 2;

    const decodeRevisionBody = Schema.decodeUnknownSync(
      Schema.Struct({ expectedRevision: Schema.Number })
    );

    let refetchGate = Promise.withResolvers<undefined>();
    let getCount = 0;
    let publishedExpectedRevision: number | undefined;
    let savedExpectedRevision: number | undefined;

    server.use(
      http.get(`${TEMPLATES_URL}/${TEMPLATE_ID}`, async () => {
        getCount += 1;

        if (getCount > 1) {
          await refetchGate.promise;
        }

        return HttpResponse.json(visualWithSyncedRow);
      }),
      http.get(`*/api/organizations/${ACME.id}/blocks`, () =>
        HttpResponse.json([
          {
            category: "footer",
            content: JSON.stringify(SYNCED_ROW),
            createdAt: "2026-12-01T09:00:00.000Z",
            format: "visual",
            id: SYNCED_BLOCK_ID,
            kind: "visual_row",
            name: "Brand footer",
            row: SYNCED_ROW,
            rowDocumentVersion: 7,
            updatedAt: "2026-12-01T09:00:00.000Z",
            version: 1,
          },
        ])
      ),
      http.get(
        `*/api/organizations/${ACME.id}/blocks/${SYNCED_BLOCK_ID}/usage`,
        () =>
          HttpResponse.json({
            blockId: SYNCED_BLOCK_ID,
            blockName: "Brand footer",
            campaignsCount: 0,
            drafts: [
              {
                hasPublishedVersion: false,
                id: TEMPLATE_ID,
                kind: "template",
                name: "Order Receipt",
                updatedAt: "2026-12-19T09:00:00.000Z",
              },
            ],
            templatesCount: 1,
            totalDrafts: 1,
            version: 1,
          })
      ),
      http.post(
        `*/api/organizations/${ACME.id}/blocks/${SYNCED_BLOCK_ID}/sync`,
        () =>
          HttpResponse.json({
            block: {
              category: "footer",
              content: JSON.stringify(SYNCED_ROW),
              createdAt: "2026-12-01T09:00:00.000Z",
              format: "visual",
              id: SYNCED_BLOCK_ID,
              kind: "visual_row",
              name: "Brand footer",
              row: SYNCED_ROW,
              rowDocumentVersion: 7,
              updatedAt: "2026-12-29T09:00:00.000Z",
              version: syncRevision,
            },
            updatedCampaigns: [],
            updatedTemplates: [{ id: TEMPLATE_ID, revision: syncRevision }],
          })
      ),
      http.post(
        `${TEMPLATES_URL}/${TEMPLATE_ID}/publish`,
        async ({ request }) => {
          const body = decodeRevisionBody(await request.json());

          publishedExpectedRevision = body.expectedRevision;

          return HttpResponse.json({
            ...visualWithSyncedRow,
            publishedVersionNumber: 1,
            revision: 3,
          });
        }
      ),
      http.put(`${TEMPLATES_URL}/${TEMPLATE_ID}`, async ({ request }) => {
        const body = decodeRevisionBody(await request.json());

        savedExpectedRevision = body.expectedRevision;

        return HttpResponse.json({ ...visualWithSyncedRow, revision: 2 });
      })
    );

    renderWithOrganizations(
      <EditTemplatePage organization={organization} templateId={TEMPLATE_ID} />
    );

    await screen.findByDisplayValue("Order Receipt");

    const editor = await waitFor(() => {
      const node = document.querySelector<MailquiltEditor>("mailquilt-editor");

      if (node?.savedRows?.length !== 1) {
        throw new Error("Expected savedRows to load");
      }

      return node;
    });

    const loadedSyncedRow = SYNCED_ROW;

    act(() => {
      void editor.updateSyncedRow?.({
        row: loadedSyncedRow,
        syncedRowId: SYNCED_BLOCK_ID,
      });
    });

    const syncDialog = await screen.findByRole("dialog", {
      name: "Update “Brand footer” across 1 draft?",
    });

    fireEvent.click(
      within(syncDialog).getByRole("button", { name: "Update 1 draft" })
    );

    await expect
      .poll(() =>
        screen.queryByRole("dialog", {
          name: "Update “Brand footer” across 1 draft?",
        })
      )
      .toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Publish" }));

    const publishDialog = await screen.findByRole("dialog", {
      name: /Publish version/u,
    });

    fireEvent.click(
      within(publishDialog).getByRole("button", { name: "Publish v1" })
    );

    await waitFor(() => {
      expect(publishedExpectedRevision).toBe(2);
    });

    refetchGate.resolve(undefined);
    cleanup();

    syncRevision = 3;
    getCount = 0;
    refetchGate = Promise.withResolvers<undefined>();

    renderWithOrganizations(
      <EditTemplatePage organization={organization} templateId={TEMPLATE_ID} />
    );

    await screen.findByDisplayValue("Order Receipt");

    const secondEditor = await waitFor(() => {
      const node = document.querySelector<MailquiltEditor>("mailquilt-editor");

      if (node?.savedRows?.length !== 1) {
        throw new Error("Expected savedRows to load on second mount");
      }

      return node;
    });

    act(() => {
      void secondEditor.updateSyncedRow?.({
        row: SYNCED_ROW,
        syncedRowId: SYNCED_BLOCK_ID,
      });
    });

    const secondSyncDialog = await screen.findByRole("dialog", {
      name: "Update “Brand footer” across 1 draft?",
    });

    fireEvent.click(
      within(secondSyncDialog).getByRole("button", { name: "Update 1 draft" })
    );

    await expect
      .poll(() =>
        screen.queryByRole("dialog", {
          name: "Update “Brand footer” across 1 draft?",
        })
      )
      .toBeNull();

    fireEvent.change(screen.getByLabelText("Template name"), {
      target: { value: "Order Receipt Edited" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(savedExpectedRevision).toBe(1);
    });

    refetchGate.resolve(undefined);
  });

  it("inserts uploaded MJML images inside mj-column when the code textarea is unfocused", async () => {
    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json({
          hosted: false,
          imageUploadsEnabled: true,
          magicLinkEnabled: false,
          publicPagesOrigin: null,
          setUp: true,
          signUp: "invite-only",
          socialProviders: { github: false, google: false },
          telemetryEnvDisabled: false,
          securityLogRetentionDays: 365,
          trackingCnameTarget: null,
          authCaptchaProvider: "none",
          hcaptchaSiteKey: null,
          turnstileSiteKey: null,
        })
      ),
      http.post(`*/api/organizations/${ACME.id}/images`, () =>
        HttpResponse.json(
          {
            byteSize: 4,
            contentType: "image/png",
            createdAt: "2026-12-04T10:00:00.000Z",
            filename: "hero.png",
            id: "img_01h455vb4pex5vsknk084sn02q",
            url: "https://cdn.example.com/hero.png",
          },
          { status: 201 }
        )
      )
    );

    renderWithOrganizations(<NewTemplatePage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: "MJML" }));
    const mjmlInput = screen.getByLabelText<HTMLTextAreaElement>("MJML");

    const fileInput =
      document.querySelector<HTMLInputElement>('input[type="file"]');

    if (fileInput === null) {
      throw new Error("Expected image file input");
    }

    fireEvent.change(fileInput, {
      target: {
        files: [
          new File([new Uint8Array([1, 2, 3, 4])], "hero.png", {
            type: "image/png",
          }),
        ],
      },
    });

    await waitFor(() => {
      expect(mjmlInput.value).toContain(
        '<mj-image src="https://cdn.example.com/hero.png" alt="" />'
      );
    });

    expect(mjmlInput.value.indexOf("<mj-image")).toBeLessThan(
      mjmlInput.value.indexOf("</mj-column>")
    );
  });

  it("stays clean and advances server revision after synced-block refetch returns fresh column and block IDs", async () => {
    const rowWithTwoCopies = (colPrefix: string, blkPrefix: string) => [
      {
        ...SYNCED_ROW,
        columns: [
          {
            blocks: [
              {
                id: `${blkPrefix}_1`,
                props: { content: richText("Footer copy") },
                type: "text" as const,
              },
            ],
            id: `${colPrefix}_1`,
            props: {},
            width: 100,
          },
        ],
        id: "row_sync_1",
      },
      {
        ...SYNCED_ROW,
        columns: [
          {
            blocks: [
              {
                id: `${blkPrefix}_2`,
                props: { content: richText("Old footer copy") },
                type: "text" as const,
              },
            ],
            id: `${colPrefix}_2`,
            props: {},
            width: 100,
          },
        ],
        id: "row_sync_2",
      },
    ];

    let serverTemplate = {
      ...VISUAL_TEMPLATE,
      document: {
        ...createEmail(),
        rows: rowWithTwoCopies("col_init", "blk_init"),
      },
      revision: 1,
    };

    const syncedServerRow = {
      ...SYNCED_ROW,
      columns: [
        {
          blocks: [
            {
              id: "blk_srv_1",
              props: { content: richText("Footer copy") },
              type: "text" as const,
            },
          ],
          id: "col_srv_1",
          props: {},
          width: 100,
        },
      ],
    };

    let getCount = 0;
    let publishedExpectedRevision: number | undefined;

    const decodeRevisionBody = Schema.decodeUnknownSync(
      Schema.Struct({ expectedRevision: Schema.Number })
    );

    server.use(
      http.get(`${TEMPLATES_URL}/${TEMPLATE_ID}`, () => {
        getCount += 1;

        return HttpResponse.json(serverTemplate);
      }),
      http.get(`*/api/organizations/${ACME.id}/blocks`, () =>
        HttpResponse.json([
          {
            category: "footer",
            content: JSON.stringify(SYNCED_ROW),
            createdAt: "2026-12-01T09:00:00.000Z",
            format: "visual",
            id: SYNCED_BLOCK_ID,
            kind: "visual_row",
            name: "Brand footer",
            row: SYNCED_ROW,
            rowDocumentVersion: 7,
            updatedAt: "2026-12-01T09:00:00.000Z",
            version: 1,
          },
        ])
      ),
      http.get(
        `*/api/organizations/${ACME.id}/blocks/${SYNCED_BLOCK_ID}/usage`,
        () =>
          HttpResponse.json({
            blockId: SYNCED_BLOCK_ID,
            blockName: "Brand footer",
            campaignsCount: 0,
            drafts: [
              {
                hasPublishedVersion: false,
                id: TEMPLATE_ID,
                kind: "template",
                name: "Order Receipt",
                updatedAt: "2026-12-19T09:00:00.000Z",
              },
            ],
            templatesCount: 1,
            totalDrafts: 1,
            version: 1,
          })
      ),
      http.post(
        `*/api/organizations/${ACME.id}/blocks/${SYNCED_BLOCK_ID}/sync`,
        () => {
          serverTemplate = {
            ...serverTemplate,
            document: {
              ...createEmail(),
              rows: [
                {
                  ...syncedServerRow,
                  id: "row_sync_1",
                },
                {
                  ...syncedServerRow,
                  columns: [
                    {
                      blocks: [
                        {
                          id: "blk_srv_2",
                          props: { content: richText("Footer copy") },
                          type: "text" as const,
                        },
                      ],
                      id: "col_srv_2",
                      props: {},
                      width: 100,
                    },
                  ],
                  id: "row_sync_2",
                },
              ],
            },
            revision: 2,
          };

          return HttpResponse.json({
            block: {
              category: "footer",
              content: JSON.stringify(SYNCED_ROW),
              createdAt: "2026-12-01T09:00:00.000Z",
              format: "visual",
              id: SYNCED_BLOCK_ID,
              kind: "visual_row",
              name: "Brand footer",
              row: SYNCED_ROW,
              rowDocumentVersion: 7,
              updatedAt: "2026-12-29T09:00:00.000Z",
              version: 2,
            },
            updatedCampaigns: [],
            updatedTemplates: [{ id: TEMPLATE_ID, revision: 2 }],
          });
        }
      ),
      http.post(
        `${TEMPLATES_URL}/${TEMPLATE_ID}/publish`,
        async ({ request }) => {
          const body = decodeRevisionBody(await request.json());

          publishedExpectedRevision = body.expectedRevision;

          return HttpResponse.json({
            ...serverTemplate,
            publishedVersionNumber: 1,
            revision: 3,
          });
        }
      )
    );

    renderWithOrganizations(
      <EditTemplatePage organization={organization} templateId={TEMPLATE_ID} />
    );

    await screen.findByDisplayValue("Order Receipt");

    const editor = await waitFor(() => {
      const node = document.querySelector<MailquiltEditor>("mailquilt-editor");

      if (node?.savedRows?.length !== 1) {
        throw new Error("Expected savedRows to load");
      }

      return node;
    });

    act(() => {
      void editor.updateSyncedRow?.({
        row: serverTemplate.document.rows[0] ?? SYNCED_ROW,
        syncedRowId: SYNCED_BLOCK_ID,
      });
    });

    const syncDialog = await screen.findByRole("dialog", {
      name: "Update “Brand footer” across 1 draft?",
    });

    fireEvent.click(
      within(syncDialog).getByRole("button", { name: "Update 1 draft" })
    );

    await expect
      .poll(() =>
        screen.queryByRole("dialog", {
          name: "Update “Brand footer” across 1 draft?",
        })
      )
      .toBeNull();

    await waitFor(() => {
      expect(getCount).toBeGreaterThanOrEqual(2);
    });

    fireEvent.click(screen.getByRole("button", { name: "Publish" }));

    const publishButton = await screen.findByRole("button", {
      name: "Publish v1",
    });

    fireEvent.click(publishButton);

    await waitFor(() => {
      expect(publishedExpectedRevision).toBe(2);
    });
  });
});
