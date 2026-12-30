import { createEmail, isBlocksDocument, richText } from "@mailquilt/core";
import type { BlocksDocument, MailquiltEditor } from "@mailquilt/editor";
import {
  Campaign,
  CampaignHtml,
  CampaignIdSchema,
  Organization,
  TemplateIdSchema,
} from "@repo/domain";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { DateTime, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";

import { CampaignStudio } from "../campaigns/campaign-studio.tsx";
import {
  ACME,
  organizationsHandler,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { MailquiltEditorHost } from "./mailquilt-editor-host.tsx";
import { EditTemplatePage } from "./template-editor-page.tsx";
import { emptyTemplateProofingHandler } from "./test-templates.ts";

const OWNER_ORG = Schema.decodeSync(Organization)({ ...ACME, role: "owner" });
const MEMBER_ORG = Schema.decodeSync(Organization)({ ...ACME, role: "member" });
const TEMPLATE_ID = TemplateIdSchema.make("tpl_01h455vb4pex5vsknk084sn02q");
const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");

const buildLockedVisualDoc = () =>
  ({
    ...createEmail(),
    rows: [
      {
        columns: [
          {
            blocks: [
              {
                id: "blk_header_1",
                props: { content: richText("Brand header") },
                type: "text",
              },
            ],
            id: "col_header_1",
            props: {},
            width: 100,
          },
        ],
        id: "row_header_1",
        props: {
          lock: { content: true, design: true },
        },
      },
      {
        columns: [
          {
            blocks: [
              {
                id: "blk_body_1",
                props: { content: richText("Editable body copy") },
                type: "text",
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
      {
        columns: [
          {
            blocks: [
              {
                id: "blk_footer_1",
                props: { content: richText("Legal footer") },
                type: "text",
              },
            ],
            id: "col_footer_1",
            props: {},
            width: 100,
          },
        ],
        id: "row_footer_1",
        props: {
          lock: { content: true, design: true },
        },
      },
    ],
  }) satisfies BlocksDocument;

const buildTamperedDoc = (serverDoc: BlocksDocument) => {
  const [row0, row1, row2] = serverDoc.rows;
  const [col0] = row0?.columns ?? [];
  const [col1] = row1?.columns ?? [];

  if (
    row0 === undefined ||
    row1 === undefined ||
    row2 === undefined ||
    col0 === undefined ||
    col1 === undefined
  ) {
    return null;
  }

  return {
    ...serverDoc,
    rows: [
      {
        ...row0,
        columns: [
          {
            ...col0,
            blocks: [
              {
                id: "blk_header_1",
                props: { content: richText("Tampered header") },
                type: "text" as const,
              },
            ],
          },
        ],
      },
      {
        ...row1,
        columns: [
          {
            ...col1,
            blocks: [
              {
                id: "blk_body_1",
                props: { content: richText("Member updated body copy") },
                type: "text" as const,
              },
            ],
          },
        ],
      },
      row2,
    ],
  } satisfies BlocksDocument;
};

describe("Locked brand regions UI", () => {
  it("passes canLock and canUnlock true for owners/admins and false for members", async () => {
    server.use(
      organizationsHandler([ACME]),
      http.get(`*/api/organizations/${ACME.id}/blocks`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${ACME.id}/integrations/ai-writing`, () =>
        HttpResponse.json({
          apiKeyHint: null,
          baseUrl: null,
          configured: false,
          enabled: false,
          model: null,
          provider: null,
          updatedAt: null,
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
      )
    );

    const ownerEditorRef = createRef<MailquiltEditor | null>();

    renderWithOrganizations(
      <MailquiltEditorHost
        documentValue={buildLockedVisualDoc()}
        editorRef={ownerEditorRef}
        mergeTags={[]}
        onChangeDocument={vi.fn<(doc: BlocksDocument) => void>()}
        onClearError={vi.fn<() => void>()}
        onError={vi.fn<(reason: string) => void>()}
        organization={OWNER_ORG}
        subject="Locked brand test"
      />
    );

    await waitFor(() => expect(ownerEditorRef.current).not.toBeNull());
    expect({
      canLock: ownerEditorRef.current?.canLock,
      canUnlock: ownerEditorRef.current?.canUnlock,
    }).toStrictEqual({ canLock: true, canUnlock: true });

    const memberEditorRef = createRef<MailquiltEditor | null>();

    renderWithOrganizations(
      <MailquiltEditorHost
        documentValue={buildLockedVisualDoc()}
        editorRef={memberEditorRef}
        mergeTags={[]}
        onChangeDocument={vi.fn<(doc: BlocksDocument) => void>()}
        onClearError={vi.fn<() => void>()}
        onError={vi.fn<(reason: string) => void>()}
        organization={MEMBER_ORG}
        subject="Locked brand test"
      />
    );

    await waitFor(() => expect(memberEditorRef.current).not.toBeNull());
    expect({
      canLock: memberEditorRef.current?.canLock,
      canUnlock: memberEditorRef.current?.canUnlock,
    }).toStrictEqual({ canLock: false, canUnlock: false });

    const optedOutOwnerRef = createRef<MailquiltEditor | null>();

    renderWithOrganizations(
      <MailquiltEditorHost
        documentValue={buildLockedVisualDoc()}
        editorRef={optedOutOwnerRef}
        lockingEnabled={false}
        mergeTags={[]}
        onChangeDocument={vi.fn<(doc: BlocksDocument) => void>()}
        onClearError={vi.fn<() => void>()}
        onError={vi.fn<(reason: string) => void>()}
        organization={OWNER_ORG}
        subject="Automation send step test"
      />
    );

    await waitFor(() => expect(optedOutOwnerRef.current).not.toBeNull());
    expect({
      canLock: optedOutOwnerRef.current?.canLock,
      canUnlock: optedOutOwnerRef.current?.canUnlock,
    }).toStrictEqual({ canLock: false, canUnlock: false });
  });

  it("shows quiet locked count in StudioTopBar and restores locked rows after a 403 refusal", async () => {
    const serverDoc = buildLockedVisualDoc();

    server.use(
      organizationsHandler([{ ...ACME, role: "member" }]),
      http.get("*/api/instance", () =>
        HttpResponse.json({
          captchaProvider: "none",
          domainConnectEnabled: false,
          emailEnabled: false,
          hosted: false,
          imageUploadsEnabled: false,
          publicPagesOrigin: null,
          signUp: "open",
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
          apiKeyHint: null,
          baseUrl: null,
          configured: false,
          enabled: false,
          model: null,
          provider: null,
          updatedAt: null,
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
      http.get(`*/api/organizations/${ACME.id}/templates/${TEMPLATE_ID}`, () =>
        HttpResponse.json({
          createdAt: "2026-12-01T00:00:00.000Z",
          document: serverDoc,
          format: "visual",
          hasUnpublishedChanges: false,
          html: "<p>Brand header</p><p>Editable body copy</p><p>Legal footer</p>",
          id: TEMPLATE_ID,
          markdown: null,
          mjml: null,
          name: "Brand newsletter",
          publishedVersionId: null,
          publishedVersionNumber: null,
          requiredVariables: [],
          revision: 1,
          subject: "Spring dispatch",
          text: "Brand header",
          updatedAt: "2026-12-01T00:00:00.000Z",
          defaultLocale: "en",
          locales: ["en"],
          localeVariants: [],
        })
      ),
      emptyTemplateProofingHandler(),
      http.put(`*/api/organizations/${ACME.id}/templates/${TEMPLATE_ID}`, () =>
        HttpResponse.json(
          {
            _tag: "LockedRegionModificationNotAllowed",
            detail:
              "Can’t save changes to locked regions (Brand header). Only organization admins and owners can edit locked regions.",
            lockedRows: ["Brand header"],
          },
          { status: 403 }
        )
      )
    );

    renderWithOrganizations(
      <EditTemplatePage organization={MEMBER_ORG} templateId={TEMPLATE_ID} />
    );

    await expect(screen.findByText("2 locked")).resolves.toBeTruthy();

    await waitFor(() =>
      expect(document.querySelector("mailquilt-editor")).not.toBeNull()
    );

    const editorEl = document.querySelector("mailquilt-editor");
    const tamperedDoc = buildTamperedDoc(serverDoc);

    if (editorEl !== null && tamperedDoc !== null) {
      Object.defineProperty(editorEl, "exportHtml", {
        configurable: true,
        value: () => Promise.resolve("<p>Tampered</p>"),
      });
      Object.defineProperty(editorEl, "exportText", {
        configurable: true,
        value: () => "Tampered",
      });

      fireEvent(
        editorEl,
        new CustomEvent("mq-change", { detail: { document: tamperedDoc } })
      );
    }

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      "Can’t save changes to locked regions (Brand header)"
    );

    const restoreBtn = screen.getByRole("button", {
      name: "Restore locked regions",
    });

    fireEvent.click(restoreBtn);

    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Restore locked regions" })
      ).toBeNull()
    );

    // SAFETY: `editorEl` was queried by the `"mailquilt-editor"` custom element tag above.
    const restoredValue = (editorEl as MailquiltEditor | null)?.value;

    const restoredBlocks =
      restoredValue !== undefined && isBlocksDocument(restoredValue)
        ? restoredValue
        : null;

    expect({
      body: restoredBlocks?.rows[1]?.columns[0]?.blocks[0]?.props,
      header: restoredBlocks?.rows[0]?.columns[0]?.blocks[0]?.props,
    }).toStrictEqual({
      body: { content: richText("Member updated body copy") },
      header: { content: richText("Brand header") },
    });
  });

  it("restores visual format and locked rows in CampaignStudio after a format-switch 403 without looping", async () => {
    const serverDoc = buildLockedVisualDoc();

    const initialCampaign = new Campaign({
      abState: null,
      abTest: null,
      archivedAt: null,
      archiveSlug: null,
      createdAt: DateTime.makeUnsafe("2026-12-01T00:00:00Z"),
      defaultLocale: "en",
      document: serverDoc,
      excludedListIds: [],
      excludedSegmentIds: [],
      format: "visual",
      from: { email: "news@acme.example", name: "Acme" },
      html: CampaignHtml.make(
        "<p>Brand header</p><p>Editable body copy</p><p>Legal footer</p>"
      ),
      id: CAMPAIGN_ID,
      listIds: [],
      localeVariants: [],
      markdown: null,
      pauseDetail: null,
      pauseReason: null,
      preheader: null,
      providerConnectionId: null,
      publishedToArchive: false,
      recipients: { failed: 0, sent: 0, total: 0 },
      replyTo: null,
      revision: 1,
      sampleEvaluateAt: null,
      sampleEvaluatedAt: null,
      sampleFirst: false,
      sampleSize: null,
      schedule: null,
      segmentIds: [],
      sendingStartedAt: null,
      sentAt: null,
      status: "draft",
      subject: "Spring drop",
      trackClicks: false,
      trackOpens: false,
      utmConfig: null,
      warmupCurrentDayLimit: null,
      warmupDay: null,
      warmupDaySentCount: 0,
      warmupNextSliceAt: null,
      warmupRamp: null,
    });

    const receivedFormats: string[] = [];

    server.use(
      organizationsHandler([{ ...ACME, role: "member" }]),
      http.get("*/api/instance", () =>
        HttpResponse.json({
          captchaProvider: "none",
          domainConnectEnabled: false,
          emailEnabled: false,
          hosted: false,
          imageUploadsEnabled: false,
          publicPagesOrigin: null,
          signUp: "open",
        })
      ),
      http.get(`*/api/organizations/${ACME.id}/contact-fields`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${ACME.id}/sending-domains`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${ACME.id}/segments`, () =>
        HttpResponse.json([])
      ),
      http.get(
        `*/api/organizations/${ACME.id}/campaigns/${CAMPAIGN_ID}/proofing`,
        () =>
          HttpResponse.json({
            comments: [],
            currentVersion: null,
            invalidatedApproval: null,
            latestApproval: null,
            liveReportLink: null,
            proofingLink: null,
            targetId: CAMPAIGN_ID,
            targetKind: "campaign",
            versions: [],
          })
      ),
      http.get(`*/api/organizations/${ACME.id}/blocks`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${ACME.id}/integrations/ai-writing`, () =>
        HttpResponse.json({
          apiKeyHint: null,
          baseUrl: null,
          configured: false,
          enabled: false,
          model: null,
          provider: null,
          updatedAt: null,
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
      http.put(
        `*/api/organizations/${ACME.id}/campaigns/${CAMPAIGN_ID}`,
        async ({ request }) => {
          const decodedBody = Schema.decodeUnknownOption(
            Schema.Struct({
              format: Schema.optionalKey(Schema.String),
            })
          )(await request.json());

          const format =
            decodedBody._tag === "Some"
              ? (decodedBody.value.format ?? "unknown")
              : "unknown";

          receivedFormats.push(format);

          if (format !== "visual") {
            return HttpResponse.json(
              {
                _tag: "LockedRegionModificationNotAllowed",
                detail: "Row 1 is locked by an organization admin.",
                lockedRows: ["Row 1"],
              },
              { status: 403 }
            );
          }

          return HttpResponse.json({
            ...initialCampaign,
            createdAt: "2026-12-01T00:00:00.000Z",
            revision: 2,
          });
        }
      )
    );

    renderWithOrganizations(
      <CampaignStudio
        connections={[]}
        initialCampaign={initialCampaign}
        lists={[]}
        organization={MEMBER_ORG}
        segments={[]}
      />
    );

    await waitFor(() =>
      expect(document.querySelector("mailquilt-editor")).not.toBeNull()
    );

    fireEvent.click(screen.getByRole("tab", { name: "HTML" }));

    const switchButton = await screen.findByRole("button", {
      name: /Switch to HTML/u,
    });

    fireEvent.click(switchButton);

    const restoreBtn = await screen.findByRole("button", {
      name: "Restore locked regions",
    });

    expect(receivedFormats).toStrictEqual(["html"]);

    fireEvent.click(restoreBtn);

    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: "Restore locked regions" })
      ).toBeNull();
      expect(document.querySelector("mailquilt-editor")).not.toBeNull();
    });

    expect(
      screen.getByRole("tab", { name: "Visual" }).getAttribute("aria-selected")
    ).toBe("true");
  });
});
