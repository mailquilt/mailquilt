import { createEmail } from "@mailquilt/core";
import type { MailquiltEditor } from "@mailquilt/editor";
import {
  CampaignIdSchema,
  Organization,
  ProofingApprovalIdSchema,
  ProofingCommentIdSchema,
  ProofingStatus,
  ProofingVersionIdSchema,
  PublicShareLinkIdSchema,
  ResolveProofingCommentInput,
  UserIdSchema,
} from "@repo/domain";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ACME,
  organizationsHandler,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { MailquiltEditorHost } from "../templates/mailquilt-editor-host.tsx";
import { server } from "../test-setup.ts";
import { InvalidatedApprovalBanner } from "./invalidated-approval-banner.tsx";
import { projectEditorCommentThreads } from "./proofing-api.ts";
import { ProofingCommentsDrawer } from "./proofing-comments-drawer.tsx";
import { ShareProofingDialog } from "./share-proofing-dialog.tsx";

const ACME_ORG = Schema.decodeUnknownSync(Organization)(ACME);
const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const SHARE_ID = PublicShareLinkIdSchema.make("shl_01h455vb4pex5vsknk084sn02q");

const REPORT_SHARE_ID = PublicShareLinkIdSchema.make(
  "shl_01h455vb4pex5vsknk084sn02r"
);

const VERSION_1_ID = ProofingVersionIdSchema.make(
  "pfv_01h455vb4pex5vsknk084sn02q"
);

const VERSION_2_ID = ProofingVersionIdSchema.make(
  "pfv_01h455vb4pex5vsknk084sn02r"
);

const APPROVAL_1_ID = ProofingApprovalIdSchema.make(
  "pfa_01h455vb4pex5vsknk084sn02q"
);

const COMMENT_1_ID = ProofingCommentIdSchema.make(
  "pfc_01h455vb4pex5vsknk084sn02q"
);

const COMMENT_2_ID = ProofingCommentIdSchema.make(
  "pfc_01h455vb4pex5vsknk084sn02r"
);

const TEAM_USER_ID = UserIdSchema.make("usr_01h455vb4pex5vsknk084sn02q");

const decodeStatus = Schema.decodeUnknownSync(ProofingStatus);

const decodeResolveInput = Schema.decodeUnknownSync(
  ResolveProofingCommentInput
);

const makeProofingStatusJson = (overrides?: {
  readonly invalidated?: boolean;
  readonly liveReportActive?: boolean;
  readonly proofingActive?: boolean;
  readonly resolvedComment?: boolean;
}) => {
  const proofingActive = overrides?.proofingActive ?? true;
  const liveReportActive = overrides?.liveReportActive ?? false;
  const invalidated = overrides?.invalidated ?? true;
  const resolvedComment = overrides?.resolvedComment ?? false;

  const v1Approval = {
    approvedAt: "2026-12-30T10:15:00.000Z",
    approverEmail: "maya@fernhill.example",
    approverName: "Maya Lin",
    contentSha256: "a".repeat(64),
    id: APPROVAL_1_ID,
    invalidatedAt: invalidated ? "2026-12-30T12:00:00.000Z" : null,
    invalidatedReason: invalidated ? "edited" : null,
    note: null,
    verificationId: "aaaaaaaa",
    versionId: VERSION_1_ID,
    versionNumber: 1,
  };

  return {
    comments: [
      {
        authorEmail: "maya@fernhill.example",
        authorKind: "client",
        authorName: "Maya Lin",
        authorUserId: null,
        blockId: "blk_hero",
        blockLabel: "Hero headline",
        body: "Can we tighten the opening sentence?",
        createdAt: "2026-12-30T10:05:00.000Z",
        id: COMMENT_1_ID,
        parentCommentId: null,
        resolvedAt: resolvedComment ? "2026-12-30T10:30:00.000Z" : null,
        resolvedByName: resolvedComment ? "Vishal" : null,
        resolvedByUserId: resolvedComment ? TEAM_USER_ID : null,
        targetType: "block",
        versionId: VERSION_2_ID,
        versionNumber: 2,
      },
      {
        authorEmail: null,
        authorKind: "team",
        authorName: "Vishal",
        authorUserId: TEAM_USER_ID,
        blockId: "blk_hero",
        blockLabel: "Hero headline",
        body: "Shortened to one line in v2.",
        createdAt: "2026-12-30T10:20:00.000Z",
        id: COMMENT_2_ID,
        parentCommentId: COMMENT_1_ID,
        resolvedAt: null,
        resolvedByName: null,
        resolvedByUserId: null,
        targetType: "block",
        versionId: VERSION_2_ID,
        versionNumber: 2,
      },
    ],
    currentVersion: {
      approval: null,
      blockAnchors: [
        {
          id: "blk_hero",
          index: 1,
          kind: "block",
          label: "Hero headline",
        },
        {
          id: "blk_cta",
          index: 2,
          kind: "block",
          label: "Primary button",
        },
      ],
      contentSha256: "b".repeat(64),
      createdAt: "2026-12-30T12:00:00.000Z",
      createdByName: "Vishal",
      id: VERSION_2_ID,
      preheader: "Fresh seasonal beans.",
      subject: "Winter Roast Launch",
      verificationId: "bbbbbbbb",
      versionNumber: 2,
    },
    invalidatedApproval: invalidated ? v1Approval : null,
    latestApproval: invalidated ? null : v1Approval,
    liveReportLink: liveReportActive
      ? {
          createdAt: "2026-12-30T12:00:00.000Z",
          expiresAt: null,
          id: REPORT_SHARE_ID,
          kind: "live_report",
          targetId: CAMPAIGN_ID,
          targetKind: "campaign",
          url: "https://pages.mailquilt.test/report/signed-report-token",
        }
      : null,
    proofingLink: proofingActive
      ? {
          createdAt: "2026-12-30T10:00:00.000Z",
          expiresAt: null,
          id: SHARE_ID,
          kind: "proofing",
          targetId: CAMPAIGN_ID,
          targetKind: "campaign",
          url: "https://pages.mailquilt.test/proof/signed-proofing-token",
        }
      : null,
    targetId: CAMPAIGN_ID,
    targetKind: "campaign",
    versions: [
      {
        approval: null,
        blockAnchors: [
          {
            id: "blk_hero",
            index: 1,
            kind: "block",
            label: "Hero headline",
          },
        ],
        contentSha256: "b".repeat(64),
        createdAt: "2026-12-30T12:00:00.000Z",
        createdByName: "Vishal",
        id: VERSION_2_ID,
        preheader: "Fresh seasonal beans.",
        subject: "Winter Roast Launch",
        verificationId: "bbbbbbbb",
        versionNumber: 2,
      },
      {
        approval: v1Approval,
        blockAnchors: [
          {
            id: "blk_hero",
            index: 1,
            kind: "block",
            label: "Hero headline",
          },
        ],
        contentSha256: "a".repeat(64),
        createdAt: "2026-12-30T10:00:00.000Z",
        createdByName: "Vishal",
        id: VERSION_1_ID,
        preheader: "Fresh seasonal beans.",
        subject: "Winter Roast Launch",
        verificationId: "aaaaaaaa",
        versionNumber: 1,
      },
    ],
  };
};

describe("Proofing UI components", () => {
  afterEach(() => {
    cleanup();
  });

  it("creates, displays version history, and revokes a draft proofing link via confirmation dialog", async () => {
    let currentStatus = makeProofingStatusJson({ proofingActive: false });
    let createdCount = 0;
    let revokedCount = 0;

    server.use(
      organizationsHandler([ACME]),
      http.get(
        `/api/organizations/${ACME.id}/campaigns/${CAMPAIGN_ID}/proofing`,
        () => HttpResponse.json(currentStatus)
      ),
      http.post(
        `/api/organizations/${ACME.id}/campaigns/${CAMPAIGN_ID}/proofing/link`,
        () => {
          createdCount += 1;
          currentStatus = makeProofingStatusJson({ proofingActive: true });

          return HttpResponse.json(currentStatus.proofingLink, { status: 201 });
        }
      ),
      http.delete(
        `/api/organizations/${ACME.id}/campaigns/${CAMPAIGN_ID}/proofing/link`,
        () => {
          revokedCount += 1;
          currentStatus = makeProofingStatusJson({ proofingActive: false });

          return new HttpResponse(null, { status: 204 });
        }
      )
    );

    const triggerRef = createRef<HTMLButtonElement>();

    renderWithOrganizations(
      <ShareProofingDialog
        canManage
        finalFocus={triggerRef}
        mode="proofing"
        onOpenChange={vi.fn<(open: boolean) => void>()}
        open
        organizationId={ACME_ORG.id}
        target={{ campaignId: CAMPAIGN_ID, kind: "campaign" }}
      />
    );

    await screen.findByRole("button", { name: "Create proofing link" });
    expect(screen.queryByText("No proofing link active")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Create proofing link" })
    );

    await screen.findByText(
      "https://pages.mailquilt.test/proof/signed-proofing-token"
    );

    const previewLink = screen.getByRole("link", { name: /Open preview/u });

    expect({
      awaitingText: screen.queryByText("Awaiting sign-off") !== null,
      createdCount,
      historyHeading: screen.queryByText("Version & approval history") !== null,
      invalidatedText: screen.queryByText("Invalidated by edit") !== null,
      previewHref: previewLink.getAttribute("href"),
    }).toStrictEqual({
      awaitingText: true,
      createdCount: 1,
      historyHeading: true,
      invalidatedText: true,
      previewHref: "https://pages.mailquilt.test/proof/signed-proofing-token",
    });

    fireEvent.click(screen.getByRole("button", { name: "Revoke link" }));

    const alertDialog = await screen.findByRole("alertdialog");
    expect({
      hasDescriptionVersion:
        within(alertDialog).queryByText(/v2, currently awaiting sign-off/u) !==
        null,
      hasRawUrlCard:
        within(alertDialog).queryByText(
          "https://pages.mailquilt.test/proof/signed-proofing-token"
        ) !== null,
      hasTitle:
        within(alertDialog).queryByText("Revoke client proofing link?") !==
        null,
    }).toStrictEqual({
      hasDescriptionVersion: true,
      hasRawUrlCard: false,
      hasTitle: true,
    });

    fireEvent.click(
      within(alertDialog).getByRole("button", { name: "Revoke link" })
    );

    await screen.findByRole("button", { name: "Create proofing link" });
    expect(screen.queryByText("No proofing link active")).toBeNull();
    expect(revokedCount).toBe(1);
  });

  it("manages live campaign report links with the aggregate zero-PII notice", async () => {
    let currentStatus = makeProofingStatusJson({ liveReportActive: false });

    server.use(
      organizationsHandler([ACME]),
      http.get(
        `/api/organizations/${ACME.id}/campaigns/${CAMPAIGN_ID}/proofing`,
        () => HttpResponse.json(currentStatus)
      ),
      http.post(
        `/api/organizations/${ACME.id}/campaigns/${CAMPAIGN_ID}/report/link`,
        () => {
          currentStatus = makeProofingStatusJson({ liveReportActive: true });

          return HttpResponse.json(currentStatus.liveReportLink, {
            status: 201,
          });
        }
      )
    );

    const triggerRef = createRef<HTMLButtonElement>();

    renderWithOrganizations(
      <ShareProofingDialog
        canManage
        finalFocus={triggerRef}
        mode="live_report"
        onOpenChange={vi.fn<(open: boolean) => void>()}
        open
        organizationId={ACME_ORG.id}
        target={{ campaignId: CAMPAIGN_ID, kind: "campaign" }}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Create live report link" })
    );

    await screen.findByText(
      "https://pages.mailquilt.test/report/signed-report-token"
    );

    expect({
      noticePresent:
        screen.queryByText(
          "Aggregate metrics only. No subscriber personal data is included."
        ) !== null,
      reportHref: screen
        .getByRole("link", { name: /Open report/u })
        .getAttribute("href"),
    }).toStrictEqual({
      noticePresent: true,
      reportHref: "https://pages.mailquilt.test/report/signed-report-token",
    });
  });

  it("renders InvalidatedApprovalBanner only when approval was cleared without a newer sign-off", () => {
    const onOpenShare = vi.fn<() => void>();

    const invalidatedStatus = decodeStatus(
      makeProofingStatusJson({ invalidated: true })
    );

    const { rerender } = render(
      <InvalidatedApprovalBanner
        onOpenShare={onOpenShare}
        status={invalidatedStatus}
        targetNoun="draft"
      />
    );

    expect(
      screen.queryByText("Client approval on v1 was cleared by a recent edit")
    ).not.toBeNull();

    expect({
      hasShareAction:
        screen.queryByRole("button", { name: "Share updated v2" }) !== null,
      hasViewHistoryAction:
        screen.queryByRole("button", { name: "View history" }) !== null,
    }).toStrictEqual({
      hasShareAction: true,
      hasViewHistoryAction: false,
    });

    fireEvent.click(screen.getByRole("button", { name: "Share updated v2" }));
    expect(onOpenShare).toHaveBeenCalledOnce();

    const approvedStatus = decodeStatus(
      makeProofingStatusJson({ invalidated: false })
    );

    rerender(
      <InvalidatedApprovalBanner
        onOpenShare={onOpenShare}
        status={approvedStatus}
        targetNoun="draft"
      />
    );

    expect(screen.queryByText(/Client approval on v1 was cleared/u)).toBeNull();
  });

  it("renders comments drawer with block targeting, resolve toggle, and delete", async () => {
    const createdPayloads: unknown[] = [];

    const resolveCalls: {
      readonly commentId: string;
      readonly resolved: boolean;
    }[] = [];

    const deletedIds: string[] = [];

    server.use(
      organizationsHandler([ACME]),
      http.get(
        `/api/organizations/${ACME.id}/campaigns/${CAMPAIGN_ID}/proofing`,
        () => HttpResponse.json(makeProofingStatusJson())
      ),
      http.post(
        `/api/organizations/${ACME.id}/campaigns/${CAMPAIGN_ID}/proofing/comments`,
        async ({ request }) => {
          createdPayloads.push(await request.json());

          return HttpResponse.json(makeProofingStatusJson().comments[0], {
            status: 201,
          });
        }
      ),
      http.patch(
        `/api/organizations/${ACME.id}/campaigns/${CAMPAIGN_ID}/proofing/comments/:commentId`,
        async ({ params, request }) => {
          const body = decodeResolveInput(await request.json());
          resolveCalls.push({
            commentId: String(params.commentId),
            resolved: body.resolved,
          });

          return HttpResponse.json(
            makeProofingStatusJson({ resolvedComment: body.resolved })
              .comments[0]
          );
        }
      ),
      http.delete(
        `/api/organizations/${ACME.id}/campaigns/${CAMPAIGN_ID}/proofing/comments/:commentId`,
        ({ params }) => {
          deletedIds.push(String(params.commentId));

          return new HttpResponse(null, { status: 204 });
        }
      )
    );

    const status = decodeStatus(makeProofingStatusJson());
    const triggerRef = createRef<HTMLButtonElement>();

    renderWithOrganizations(
      <ProofingCommentsDrawer
        canManage
        onOpenChange={vi.fn<(open: boolean) => void>()}
        open
        organizationId={ACME_ORG.id}
        status={status}
        target={{ campaignId: CAMPAIGN_ID, kind: "campaign" }}
        triggerRef={triggerRef}
      />
    );

    await screen.findByText("Comments (1 open)");
    fireEvent.click(screen.getByRole("button", { name: /Primary button/u }));
    fireEvent.change(screen.getByLabelText("Add a comment"), {
      target: { value: "Make the CTA contrast sharper." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));
    fireEvent.click(screen.getByRole("button", { name: "Resolve" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Delete comment by Maya Lin" })
    );

    await waitFor(() => {
      expect({
        createdCount: createdPayloads.length,
        deletedIds,
        resolveCalls,
      }).toStrictEqual({
        createdCount: 1,
        deletedIds: [COMMENT_1_ID],
        resolveCalls: [{ commentId: COMMENT_1_ID, resolved: true }],
      });
    });

    expect(createdPayloads[0]).toMatchObject({
      blockId: "blk_cta",
      blockLabel: "Primary button",
      body: "Make the CTA contrast sharper.",
      targetType: "block",
    });
  });

  it("projects flat proofing comments to editor threads and forwards comment props to <mailquilt-editor>", async () => {
    const status = decodeStatus(makeProofingStatusJson());
    const threads = projectEditorCommentThreads(status.comments);

    expect({
      authorName: threads[0]?.messages[0]?.author.name,
      messageCount: threads[0]?.messages.length,
      target: threads[0]?.target,
      threadCount: threads.length,
    }).toStrictEqual({
      authorName: "Maya Lin (Client)",
      messageCount: 2,
      target: { blockId: "blk_hero", type: "block" },
      threadCount: 1,
    });

    server.use(
      organizationsHandler([ACME]),
      http.get(`/api/organizations/${ACME.id}/blocks`, () =>
        HttpResponse.json({ blocks: [] })
      ),
      http.get(`/api/organizations/${ACME.id}/integrations/ai-writing`, () =>
        HttpResponse.json({ configured: false, enabled: false })
      ),
      http.get(`/api/organizations/${ACME.id}/contacts`, () =>
        HttpResponse.json({ contacts: [], next: null, total: 0 })
      )
    );

    const createComment = vi.fn<() => void>();
    const replyToComment = vi.fn<() => void>();
    const resolveComment = vi.fn<() => void>();
    const deleteComment = vi.fn<() => void>();
    const editorRef = createRef<MailquiltEditor>();

    renderWithOrganizations(
      <MailquiltEditorHost
        comments={threads}
        createComment={createComment}
        currentUser={{ id: TEAM_USER_ID, name: "Vishal" }}
        deleteComment={deleteComment}
        documentValue={createEmail()}
        editorRef={editorRef}
        mergeTags={[]}
        onChangeDocument={vi.fn<() => void>()}
        onClearError={vi.fn<() => void>()}
        onError={vi.fn<() => void>()}
        organization={ACME_ORG}
        replyToComment={replyToComment}
        resolveComment={resolveComment}
        subject="Winter Roast Launch"
      />
    );

    await waitFor(() => {
      expect(editorRef.current).not.toBeNull();
    });

    const editorEl = editorRef.current;

    expect({
      comments: editorEl?.comments,
      createComment: editorEl?.createComment,
      currentUser: editorEl?.currentUser,
      deleteComment: editorEl?.deleteComment,
      replyToComment: editorEl?.replyToComment,
      resolveComment: editorEl?.resolveComment,
    }).toStrictEqual({
      comments: threads,
      createComment,
      currentUser: { id: TEAM_USER_ID, name: "Vishal" },
      deleteComment,
      replyToComment,
      resolveComment,
    });
  });
});
