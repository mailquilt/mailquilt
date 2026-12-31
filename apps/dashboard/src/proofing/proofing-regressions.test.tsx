import {
  CampaignIdSchema,
  CreateTeamProofingCommentInput,
  Organization,
  ProofingApprovalIdSchema,
  ProofingCommentIdSchema,
  ProofingStatus,
  ProofingVersionIdSchema,
  PublicShareLinkIdSchema,
} from "@repo/domain";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { createRef, useEffect, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ACME,
  organizationsHandler,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { useEditorCommentsAdapter } from "./proofing-api.ts";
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

const decodeStatus = Schema.decodeUnknownSync(ProofingStatus);

const decodeCreateComment = Schema.decodeUnknownSync(
  CreateTeamProofingCommentInput
);

const makeProofingStatusJson = (overrides?: {
  readonly liveReportActive?: boolean;
  readonly proofingActive?: boolean;
}) => {
  const proofingActive = overrides?.proofingActive ?? true;
  const liveReportActive = overrides?.liveReportActive ?? false;

  const v1Approval = {
    approvedAt: "2026-12-30T10:15:00.000Z",
    approverEmail: "maya@fernhill.example",
    approverName: "Maya Lin",
    contentSha256: "a".repeat(64),
    id: APPROVAL_1_ID,
    invalidatedAt: "2026-12-30T12:00:00.000Z",
    invalidatedReason: "edited",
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
        { id: "blk_hero", index: 1, kind: "block", label: "Hero headline" },
        { id: "blk_cta", index: 2, kind: "block", label: "Primary button" },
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
    invalidatedApproval: v1Approval,
    latestApproval: null,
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
          { id: "blk_hero", index: 1, kind: "block", label: "Hero headline" },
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
          { id: "blk_hero", index: 1, kind: "block", label: "Hero headline" },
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

describe("Proofing UI regressions", () => {
  afterEach(() => {
    cleanup();
  });

  it("keeps desktop focus inside dialogs across Share -> Revoke -> Share handoff and restores trigger focus on close", async () => {
    const currentStatus = makeProofingStatusJson({ proofingActive: true });

    server.use(
      organizationsHandler([ACME]),
      http.get(
        `/api/organizations/${ACME.id}/campaigns/${CAMPAIGN_ID}/proofing`,
        () => HttpResponse.json(currentStatus)
      )
    );

    const ShareHarness = () => {
      const [open, setOpen] = useState(false);
      const triggerRef = createRef<HTMLButtonElement>();

      return (
        <div>
          <button onClick={() => setOpen(true)} ref={triggerRef} type="button">
            Share
          </button>
          <ShareProofingDialog
            canManage
            finalFocus={triggerRef}
            mode="proofing"
            onOpenChange={setOpen}
            open={open}
            organizationId={ACME_ORG.id}
            target={{ campaignId: CAMPAIGN_ID, kind: "campaign" }}
          />
        </div>
      );
    };

    renderWithOrganizations(<ShareHarness />);

    const triggerButton = await screen.findByRole("button", { name: "Share" });
    triggerButton.focus();
    fireEvent.click(triggerButton);

    await screen.findByText(
      "https://pages.mailquilt.test/proof/signed-proofing-token"
    );

    fireEvent.click(screen.getByRole("button", { name: "Revoke link" }));

    const alertDialog = await screen.findByRole("alertdialog");

    await waitFor(() => {
      expect(document.activeElement).not.toBe(triggerButton);
    });

    fireEvent.click(
      within(alertDialog).getByRole("button", { name: "Keep active" })
    );

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    const reopenedDialog = await screen.findByRole("dialog", {
      name: "Share draft for proofing",
    });

    await waitFor(() => {
      expect(document.activeElement).not.toBe(triggerButton);
      expect(reopenedDialog.contains(document.activeElement)).toBeTruthy();
    });

    fireEvent.click(
      within(reopenedDialog).getByRole("button", { name: "Close" })
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Share draft for proofing" })
      ).toBeNull();
    });

    await waitFor(() => {
      expect(document.activeElement).toBe(triggerButton);
    });
  });

  it("shows loading and retryable LoadFailed states in ShareProofingDialog without falsely showing no-link or Create CTA", async () => {
    const firstRequest = Promise.withResolvers<Response>();
    let attempt = 0;

    server.use(
      organizationsHandler([ACME]),
      http.get(
        `/api/organizations/${ACME.id}/campaigns/${CAMPAIGN_ID}/proofing`,
        () => {
          attempt += 1;

          if (attempt === 1) {
            return firstRequest.promise;
          }

          return HttpResponse.json(
            makeProofingStatusJson({ proofingActive: false })
          );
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

    await screen.findByText("Loading share settings…");
    expect({
      createButtonWhileLoading: screen.queryByRole("button", {
        name: "Create proofing link",
      }),
      emptyStateWhileLoading: screen.queryByText("No proofing link active"),
    }).toStrictEqual({
      createButtonWhileLoading: null,
      emptyStateWhileLoading: null,
    });

    firstRequest.resolve(
      HttpResponse.json({ message: "Unavailable" }, { status: 503 })
    );

    await screen.findByText("Share settings didn’t load");
    expect({
      createButtonOnError: screen.queryByRole("button", {
        name: "Create proofing link",
      }),
      emptyStateOnError: screen.queryByText("No proofing link active"),
    }).toStrictEqual({
      createButtonOnError: null,
      emptyStateOnError: null,
    });

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await screen.findByRole("button", { name: "Create proofing link" });
    expect(screen.queryByText("No proofing link active")).toBeNull();
  });

  it("clears cached proofingLink and liveReportLink synchronously on revoke even if post-revoke refetch fails", async () => {
    let proofingGets = 0;

    server.use(
      organizationsHandler([ACME]),
      http.get(
        `/api/organizations/${ACME.id}/campaigns/${CAMPAIGN_ID}/proofing`,
        () => {
          proofingGets += 1;

          if (proofingGets === 1) {
            return HttpResponse.json(
              makeProofingStatusJson({
                liveReportActive: true,
                proofingActive: true,
              })
            );
          }

          return HttpResponse.json({ message: "Unavailable" }, { status: 503 });
        }
      ),
      http.delete(
        `/api/organizations/${ACME.id}/campaigns/${CAMPAIGN_ID}/proofing/link`,
        () => new HttpResponse(null, { status: 204 })
      ),
      http.delete(
        `/api/organizations/${ACME.id}/campaigns/${CAMPAIGN_ID}/report/link`,
        () => new HttpResponse(null, { status: 204 })
      )
    );

    const ModeHarness = () => {
      const [mode, setMode] = useState<"live_report" | "proofing">("proofing");
      const triggerRef = createRef<HTMLButtonElement>();

      return (
        <div>
          <button onClick={() => setMode("live_report")} type="button">
            Switch to report
          </button>
          <ShareProofingDialog
            canManage
            finalFocus={triggerRef}
            mode={mode}
            onOpenChange={vi.fn<(open: boolean) => void>()}
            open
            organizationId={ACME_ORG.id}
            target={{ campaignId: CAMPAIGN_ID, kind: "campaign" }}
          />
        </div>
      );
    };

    renderWithOrganizations(<ModeHarness />);

    await screen.findByText(
      "https://pages.mailquilt.test/proof/signed-proofing-token"
    );

    fireEvent.click(screen.getByRole("button", { name: "Revoke link" }));
    const alertDialog = await screen.findByRole("alertdialog");
    fireEvent.click(
      within(alertDialog).getByRole("button", { name: "Revoke link" })
    );

    await screen.findByRole("button", { name: "Create proofing link" });
    expect(screen.queryByText("No proofing link active")).toBeNull();
    expect(
      screen.queryByText(
        "https://pages.mailquilt.test/proof/signed-proofing-token"
      )
    ).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { hidden: true, name: "Switch to report" })
    );

    await screen.findByText(
      "https://pages.mailquilt.test/report/signed-report-token"
    );

    fireEvent.click(screen.getByRole("button", { name: "Revoke link" }));
    const reportAlert = await screen.findByRole("alertdialog");
    fireEvent.click(
      within(reportAlert).getByRole("button", { name: "Revoke link" })
    );

    await screen.findByRole("button", { name: "Create live report link" });
    expect(screen.queryByText("No live report link active")).toBeNull();
    expect(
      screen.queryByText(
        "https://pages.mailquilt.test/report/signed-report-token"
      )
    ).toBeNull();
  });

  it("maps Effect TaggedErrors from useEditorCommentsAdapter into readable Error messages", async () => {
    server.use(
      organizationsHandler([ACME]),
      http.post(
        `/api/organizations/${ACME.id}/campaigns/${CAMPAIGN_ID}/proofing/comments`,
        () =>
          HttpResponse.json({ _tag: "BillingAccountReadOnly" }, { status: 403 })
      ),
      http.patch(
        `/api/organizations/${ACME.id}/campaigns/${CAMPAIGN_ID}/proofing/comments/${COMMENT_1_ID}`,
        () =>
          HttpResponse.json(
            { _tag: "RateLimited", retryAfterSeconds: 30 },
            { status: 429 }
          )
      ),
      http.delete(
        `/api/organizations/${ACME.id}/campaigns/${CAMPAIGN_ID}/proofing/comments/${COMMENT_1_ID}`,
        () => HttpResponse.json({ _tag: "SignInRequired" }, { status: 401 })
      )
    );

    const adapterRef = createRef<ReturnType<
      typeof useEditorCommentsAdapter
    > | null>();

    const AdapterProbe = () => {
      const adapter = useEditorCommentsAdapter({
        organizationId: ACME_ORG.id,
        status: decodeStatus(makeProofingStatusJson()),
        target: { campaignId: CAMPAIGN_ID, kind: "campaign" },
      });

      useEffect(() => {
        adapterRef.current = adapter;
      }, [adapter]);

      return null;
    };

    renderWithOrganizations(<AdapterProbe />);

    await waitFor(() => {
      expect(adapterRef.current?.createComment).toBeDefined();
    });

    await expect(
      adapterRef.current?.createComment?.({
        body: "Read-only test",
        target: { type: "email" },
      })
    ).rejects.toThrow(
      "This billing account is in read-only mode. Reactivate your plan to post or update comments."
    );

    await expect(
      adapterRef.current?.replyToComment?.({
        body: "Read-only reply",
        threadId: COMMENT_1_ID,
      })
    ).rejects.toThrow(
      "This billing account is in read-only mode. Reactivate your plan to post or update comments."
    );

    await expect(
      adapterRef.current?.resolveComment?.({
        resolved: true,
        threadId: COMMENT_1_ID,
      })
    ).rejects.toThrow("Too many requests. Wait 30 seconds and try again.");

    await expect(
      adapterRef.current?.deleteComment?.({
        threadId: COMMENT_1_ID,
      })
    ).rejects.toThrow("You’ve been signed out. Sign in again and try again.");
  });

  it("shows loading and retryable LoadFailed states in ProofingCommentsDrawer when status is undefined and hides the composer", async () => {
    const firstRequest = Promise.withResolvers<Response>();
    let attempt = 0;

    server.use(
      organizationsHandler([ACME]),
      http.get(
        `/api/organizations/${ACME.id}/campaigns/${CAMPAIGN_ID}/proofing`,
        () => {
          attempt += 1;

          if (attempt === 1) {
            return firstRequest.promise;
          }

          return HttpResponse.json(makeProofingStatusJson());
        }
      )
    );

    const triggerRef = createRef<HTMLButtonElement>();

    renderWithOrganizations(
      <ProofingCommentsDrawer
        canManage
        onOpenChange={vi.fn<(open: boolean) => void>()}
        open
        organizationId={ACME_ORG.id}
        status={undefined}
        target={{ campaignId: CAMPAIGN_ID, kind: "campaign" }}
        triggerRef={triggerRef}
      />
    );

    await screen.findByText("Loading comments…");
    expect({
      composerWhileLoading: screen.queryByLabelText("Add a comment"),
      falseEmptyWhileLoading: screen.queryByText(/No open comments yet/u),
      falseZeroTitle: screen.queryByText("Comments (0 open)"),
    }).toStrictEqual({
      composerWhileLoading: null,
      falseEmptyWhileLoading: null,
      falseZeroTitle: null,
    });

    firstRequest.resolve(
      HttpResponse.json({ message: "Unavailable" }, { status: 503 })
    );

    await screen.findByText("Comments didn’t load");
    expect({
      composerOnError: screen.queryByLabelText("Add a comment"),
      falseEmptyOnError: screen.queryByText(/No open comments yet/u),
    }).toStrictEqual({
      composerOnError: null,
      falseEmptyOnError: null,
    });

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await screen.findByText("Comments (1 open)");
    expect(screen.getByLabelText("Add a comment")).toBeDefined();
  });

  it("handles failed replies without unhandled rejections and isolates reply and composer busy states", async () => {
    const unhandled: unknown[] = [];

    const onUnhandled = (event: PromiseRejectionEvent) => {
      unhandled.push(event.reason);
    };

    window.addEventListener("unhandledrejection", onUnhandled);

    const replyGate = Promise.withResolvers<Response>();
    const mainGate = Promise.withResolvers<Response>();

    server.use(
      organizationsHandler([ACME]),
      http.get(
        `/api/organizations/${ACME.id}/campaigns/${CAMPAIGN_ID}/proofing`,
        () => HttpResponse.json(makeProofingStatusJson())
      ),
      http.post(
        `/api/organizations/${ACME.id}/campaigns/${CAMPAIGN_ID}/proofing/comments`,
        async ({ request }) => {
          const payload = decodeCreateComment(await request.json());

          if (
            payload.parentCommentId !== undefined &&
            payload.parentCommentId !== null
          ) {
            return replyGate.promise;
          }

          return mainGate.promise;
        }
      )
    );

    try {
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
      fireEvent.click(screen.getByRole("button", { name: "Reply" }));

      const replyInput = screen.getByLabelText("Write a reply");
      fireEvent.change(replyInput, {
        target: { value: "Keep this reply draft on failure" },
      });

      const composerInput = screen.getByLabelText("Add a comment");
      fireEvent.change(composerInput, {
        target: { value: "Concurrent top-level note" },
      });

      fireEvent.click(screen.getByRole("button", { name: "Reply" }));
      fireEvent.click(screen.getByRole("button", { name: "Comment" }));

      await waitFor(() => {
        expect(
          screen
            .getByRole("button", { name: /Replying…/u })
            .getAttribute("aria-busy")
        ).toBe("true");
        expect(
          screen
            .getByRole("button", { name: /Posting…/u })
            .getAttribute("aria-busy")
        ).toBe("true");
      });

      replyGate.resolve(
        HttpResponse.json({ _tag: "BillingAccountReadOnly" }, { status: 403 })
      );

      await screen.findByText(
        "This billing account is in read-only mode. Reactivate your plan to post or update comments."
      );

      expect({
        composerStillBusy: screen
          .getByRole("button", { name: /Posting…/u })
          .getAttribute("aria-busy"),
        replyValuePreserved:
          screen.queryByDisplayValue("Keep this reply draft on failure") !==
          null,
        unhandledCount: unhandled.length,
      }).toStrictEqual({
        composerStillBusy: "true",
        replyValuePreserved: true,
        unhandledCount: 0,
      });

      mainGate.resolve(
        HttpResponse.json(makeProofingStatusJson().comments[0], { status: 201 })
      );

      await waitFor(() => {
        expect(
          screen
            .getByRole("button", { name: "Comment" })
            .getAttribute("aria-busy")
        ).toBe("false");
      });
    } finally {
      window.removeEventListener("unhandledrejection", onUnhandled);
    }
  });

  it("exposes anchors beyond the first 6 via overflow picker and clears selectedAnchor when that block is removed", async () => {
    const eightAnchors = Array.from({ length: 8 }, (_, idx) => ({
      id: `blk_${idx + 1}`,
      index: idx + 1,
      kind: "block" as const,
      label: idx === 7 ? "Footer legal" : `Block ${idx + 1}`,
    }));

    const fullJson = makeProofingStatusJson();

    const statusWithEight = decodeStatus({
      ...fullJson,
      currentVersion: {
        ...fullJson.currentVersion,
        blockAnchors: eightAnchors,
      },
    });

    const statusWithoutEighth = decodeStatus({
      ...fullJson,
      currentVersion: {
        ...fullJson.currentVersion,
        blockAnchors: eightAnchors.slice(0, 7),
      },
    });

    const postedPayloads: unknown[] = [];

    server.use(
      organizationsHandler([ACME]),
      http.post(
        `/api/organizations/${ACME.id}/campaigns/${CAMPAIGN_ID}/proofing/comments`,
        async ({ request }) => {
          postedPayloads.push(await request.json());

          return HttpResponse.json(fullJson.comments[0], { status: 201 });
        }
      )
    );

    const AnchorsHarness = () => {
      const [open, setOpen] = useState(false);
      const [status, setStatus] = useState(statusWithEight);
      const triggerRef = createRef<HTMLButtonElement>();

      return (
        <div>
          <button onClick={() => setOpen(true)} ref={triggerRef} type="button">
            Open comments
          </button>
          <button onClick={() => setStatus(statusWithoutEighth)} type="button">
            Remove eighth block
          </button>
          <ProofingCommentsDrawer
            canManage
            onOpenChange={setOpen}
            open={open}
            organizationId={ACME_ORG.id}
            status={status}
            target={{ campaignId: CAMPAIGN_ID, kind: "campaign" }}
            triggerRef={triggerRef}
          />
        </div>
      );
    };

    renderWithOrganizations(<AnchorsHarness />);

    const triggerButton = await screen.findByRole("button", {
      name: "Open comments",
    });

    triggerButton.focus();
    fireEvent.click(triggerButton);

    const drawerDialog = await screen.findByRole("dialog", {
      name: /Comments/u,
    });

    const moreTrigger = await screen.findByRole("button", {
      name: /Browse all 8 blocks \(2 more\)/u,
    });

    fireEvent.click(moreTrigger);
    fireEvent.click(
      await screen.findByRole("option", { name: /Footer legal/u })
    );

    await screen.findByText("Commenting on Footer legal");

    await waitFor(() => {
      expect(drawerDialog.contains(document.activeElement)).toBeTruthy();
      expect(document.activeElement).not.toBe(triggerButton);
    });

    fireEvent.click(
      screen.getByRole("button", { hidden: true, name: "Remove eighth block" })
    );

    await waitFor(() => {
      expect(screen.queryByText("Commenting on Footer legal")).toBeNull();
    });

    fireEvent.change(screen.getByLabelText("Add a comment"), {
      target: { value: "After block removal" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Comment" }));

    await waitFor(() => {
      expect(postedPayloads).toHaveLength(1);
    });

    expect(postedPayloads[0]).toMatchObject({
      blockId: null,
      blockLabel: null,
      body: "After block removal",
      targetType: "email",
    });
  });
});
