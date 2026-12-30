import { assert, describe, it } from "@effect/vitest";
import {
  AbuseContact,
  Campaigns,
  DeploymentMode,
  Proofing,
  RateLimiter,
  signCampaignLiveReportToken,
  signClientProofingToken,
  signedTokensLayer,
} from "@repo/core";
import type {
  PublicLiveReportLookupResult,
  PublicProofingLookupResult,
  PublicProofingWriteResult,
} from "@repo/core";
import {
  CampaignIdSchema,
  CampaignIspBreakdown,
  CampaignLinkClick,
  CampaignReport,
  OrganizationIdSchema,
  ProofingApprovalIdSchema,
  ProofingApprovalSummary,
  ProofingBlockAnchor,
  ProofingCommentIdSchema,
  ProofingCommentItem,
  ProofingVersionIdSchema,
  PublicShareLinkIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option, Redacted } from "effect";
import { Base64 } from "effect/encoding";
import { HttpRouter } from "effect/http";

import { API_ROUTER_CONFIG } from "../api.ts";
import { AuthConfig } from "../auth/config.ts";
import { SecurityHeadersMiddleware } from "../security-headers.ts";
import { PROOFING_SCRIPT_HASH } from "./pages.ts";
import { ProofingPublicRoutes } from "./routes.ts";

const KEY_1 = `1:${Base64.encode(new Uint8Array(32).fill(5))}`;
const TOKENS_LAYER = signedTokensLayer(Redacted.make(KEY_1));

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const SHARE_ID = PublicShareLinkIdSchema.make("shl_01h455vb4pex5vsknk084sn02q");
const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");

const VERSION_ID = ProofingVersionIdSchema.make(
  "pfv_01h455vb4pex5vsknk084sn02q"
);

const COMMENT_ID = ProofingCommentIdSchema.make(
  "pfc_01h455vb4pex5vsknk084sn02q"
);

const APPROVAL_ID = ProofingApprovalIdSchema.make(
  "pfa_01h455vb4pex5vsknk084sn02q"
);

const STAMP = DateTime.makeUnsafe("2026-12-30T14:22:00.000Z");

const SAMPLE_REPORT = new CampaignReport({
  abTest: null,
  botClicks: 367,
  bounced: 133,
  clicked: 1307,
  complained: 3,
  delivered: 14_687,
  failed: 30,
  feedbackTracked: true,
  hardBounced: 68,
  humanClicked: 940,
  ispBreakdown: [
    new CampaignIspBreakdown({
      bounced: 18,
      clicked: 468,
      complained: 1,
      delivered: 6812,
      hardBounced: 18,
      provider: "gmail",
      sent: 6850,
      softBounced: 0,
    }),
  ],
  links: [
    new CampaignLinkClick({
      botClicks: 236,
      humanClicks: 694,
      reviewClicks: 0,
      totalClicks: 1042,
      uniqueClicks: 848,
      uniqueHumanClicks: 612,
      url: "https://fernhillcoffee.com/releases/yirgacheffe-jan",
    }),
  ],
  opened: 6200,
  opensInflatedByPrivacyProtection: true,
  reviewClicks: 0,
  sent: 14_820,
  softBounced: 65,
  unsubscribed: 44,
});

const makeTestLayer = (overrides: {
  readonly commentResult?: PublicProofingWriteResult;
  readonly approveResult?: PublicProofingWriteResult;
  readonly liveReportLookup?: PublicLiveReportLookupResult;
  readonly proofingLookup?: PublicProofingLookupResult;
}) => {
  const defaultProofingLookup: PublicProofingLookupResult = {
    approvals: [],
    comments: [
      new ProofingCommentItem({
        authorEmail: null,
        authorKind: "client",
        authorName: "Clara Jensen",
        authorUserId: null,
        blockId: "blk_hero",
        blockLabel: "Hero headline",
        body: "Can we mention free shipping over $40?",
        createdAt: STAMP,
        id: COMMENT_ID,
        parentCommentId: null,
        resolvedAt: null,
        resolvedByName: null,
        resolvedByUserId: null,
        targetType: "block",
        versionId: VERSION_ID,
        versionNumber: 3,
      }),
    ],
    fromLine: "Fernhill Coffee <hello@fernhillcoffee.com>",
    organizationName: "Fernhill Coffee",
    status: "ok",
    targetKind: "campaign",
    targetTitle: "January Single-Origin Release",
    versions: [
      {
        approval: null,
        blockAnchors: [
          new ProofingBlockAnchor({
            id: "blk_hero",
            index: 1,
            kind: "block",
            label: "Hero headline",
          }),
          new ProofingBlockAnchor({
            id: "blk_cta",
            index: 2,
            kind: "block",
            label: "Primary button",
          }),
        ],
        contentSha256: "8f4c2a91".repeat(8),
        createdAt: STAMP,
        createdByName: "Maya Patel",
        html: "<h1>Ethiopia Yirgacheffe</h1><script>alert(1)</script><p>Fresh lot</p>",
        id: VERSION_ID,
        preheader: "Small-lot washed beans roasted Tuesday.",
        subject: "Ethiopia Yirgacheffe is back for January",
        verificationId: "8f4c2a91",
        versionNumber: 3,
      },
    ],
  };

  const defaultLiveReportLookup: PublicLiveReportLookupResult = {
    campaignStatus: "sent",
    campaignSubject: "Ethiopia Yirgacheffe is back for January",
    organizationId: ORG_ID,
    organizationName: "Fernhill Coffee",
    recipientsTotal: 14_820,
    sentAt: STAMP,
    status: "ok",
    updatedAt: STAMP,
  };

  const fakeProofing = {
    createPublicClientComment: () =>
      Effect.succeed(overrides.commentResult ?? { status: "ok" as const }),
    createShareLink: () => Effect.die("unused"),
    createTeamComment: () => Effect.die("unused"),
    deleteComment: () => Effect.die("unused"),
    ensureVersionSnapshot: () => Effect.die("unused"),
    getState: () => Effect.die("unused"),
    lookupPublicLiveReport: () =>
      Effect.succeed(overrides.liveReportLookup ?? defaultLiveReportLookup),
    lookupPublicProofing: () =>
      Effect.succeed(overrides.proofingLookup ?? defaultProofingLookup),
    recordDraftEdit: () => Effect.die("unused"),
    recordPublicClientApproval: () =>
      Effect.succeed(overrides.approveResult ?? { status: "ok" as const }),
    resolveComment: () => Effect.die("unused"),
    revokeShareLink: () => Effect.die("unused"),
  };

  const fakeRateLimiter = {
    consume: () =>
      Effect.succeed({
        allowed: true as const,
        limit: 120,
        remaining: 99,
        resetSeconds: 60,
      }),
  };

  return Layer.mergeAll(
    TOKENS_LAYER,
    Layer.succeed(Proofing, fakeProofing),
    Layer.mock(Campaigns, {
      report: () => Effect.succeed(SAMPLE_REPORT),
    }),
    Layer.succeed(RateLimiter, fakeRateLimiter),
    Layer.succeed(DeploymentMode, { hosted: false }),
    Layer.succeed(AbuseContact, { email: Option.none() }),
    Layer.succeed(AuthConfig, {
      appUrl: "https://app.mailquilt.example",
      clientIpHeader: Option.none(),
      secret: Redacted.make("test-secret-012345678901234567890123456789"),
      socialProviders: {
        github: Option.none(),
        google: Option.none(),
      },
    })
  );
};

describe("cookieless client proofing and live campaign report routes", () => {
  it.effect(
    "renders GET /proof/:token with strict security headers, sandboxed srcdoc iframe, scrubbed script tags, and numbered anchors",
    () =>
      Effect.gen(function* testGetProofing() {
        const token = yield* signClientProofingToken({
          organizationId: ORG_ID,
          shareLinkId: SHARE_ID,
          targetId: CAMPAIGN_ID,
          targetKind: "campaign",
          tokenGeneration: 1,
        }).pipe(Effect.provide(TOKENS_LAYER));

        const { dispose, handler } = HttpRouter.toWebHandler(
          Layer.mergeAll(
            ProofingPublicRoutes.pipe(
              HttpRouter.provideRequest(makeTestLayer({}))
            ),
            SecurityHeadersMiddleware
          ),
          { disableLogger: true, routerConfig: API_ROUTER_CONFIG }
        );

        try {
          const response = yield* Effect.promise(() =>
            handler(
              new Request(
                `https://pages.mailquilt.example/proof/${encodeURIComponent(token)}`
              )
            )
          );

          assert.strictEqual(response.status, 200);
          assert.strictEqual(response.headers.get("cache-control"), "no-store");
          assert.strictEqual(
            response.headers.get("referrer-policy"),
            "no-referrer"
          );
          assert.strictEqual(
            response.headers.get("x-robots-tag"),
            "noindex, nofollow"
          );
          assert.strictEqual(response.headers.get("x-frame-options"), "DENY");
          assert.strictEqual(
            response.headers.get("x-content-type-options"),
            "nosniff"
          );
          assert.isTrue(
            (response.headers.get("content-security-policy") ?? "").includes(
              PROOFING_SCRIPT_HASH
            )
          );

          const html = yield* Effect.promise(() => response.text());

          assert.isTrue(html.includes('sandbox=""'));
          assert.isTrue(html.includes('srcDoc="'));
          assert.isTrue(
            html.includes("Ethiopia Yirgacheffe is back for January")
          );
          assert.isTrue(html.includes("Hero headline"));
          assert.isTrue(html.includes("Primary button"));
          assert.isTrue(html.includes("Approve v3"));
          assert.isFalse(html.includes("<script>alert(1)</script>"));
        } finally {
          yield* Effect.promise(() => dispose());
        }
      })
  );

  it.effect(
    "returns 410 Gone for revoked proofing links and 404 Not Found for forged or cross-purpose tokens",
    () =>
      Effect.gen(function* testRevokedAndCrossPurpose() {
        const proofingToken = yield* signClientProofingToken({
          organizationId: ORG_ID,
          shareLinkId: SHARE_ID,
          targetId: CAMPAIGN_ID,
          targetKind: "campaign",
          tokenGeneration: 1,
        }).pipe(Effect.provide(TOKENS_LAYER));

        const reportToken = yield* signCampaignLiveReportToken({
          campaignId: CAMPAIGN_ID,
          organizationId: ORG_ID,
          shareLinkId: SHARE_ID,
          tokenGeneration: 1,
        }).pipe(Effect.provide(TOKENS_LAYER));

        const { dispose, handler } = HttpRouter.toWebHandler(
          Layer.mergeAll(
            ProofingPublicRoutes.pipe(
              HttpRouter.provideRequest(
                makeTestLayer({
                  liveReportLookup: { status: "gone" },
                  proofingLookup: { status: "gone" },
                })
              )
            ),
            SecurityHeadersMiddleware
          ),
          { disableLogger: true, routerConfig: API_ROUTER_CONFIG }
        );

        try {
          const revokedProof = yield* Effect.promise(() =>
            handler(
              new Request(
                `https://pages.mailquilt.example/proof/${encodeURIComponent(proofingToken)}`
              )
            )
          );

          assert.strictEqual(revokedProof.status, 410);
          assert.strictEqual(
            revokedProof.headers.get("cache-control"),
            "no-store"
          );
          assert.isTrue(
            (yield* Effect.promise(() => revokedProof.text())).includes(
              "This link is no longer active"
            )
          );

          const crossPurposeOnProof = yield* Effect.promise(() =>
            handler(
              new Request(
                `https://pages.mailquilt.example/proof/${encodeURIComponent(reportToken)}`
              )
            )
          );

          assert.strictEqual(crossPurposeOnProof.status, 404);

          const revokedReport = yield* Effect.promise(() =>
            handler(
              new Request(
                `https://pages.mailquilt.example/report/${encodeURIComponent(reportToken)}`
              )
            )
          );

          assert.strictEqual(revokedReport.status, 410);

          const crossPurposeOnReport = yield* Effect.promise(() =>
            handler(
              new Request(
                `https://pages.mailquilt.example/report/${encodeURIComponent(proofingToken)}`
              )
            )
          );

          assert.strictEqual(crossPurposeOnReport.status, 404);
        } finally {
          yield* Effect.promise(() => dispose());
        }
      })
  );

  it.effect(
    "renders GET /report/:token with aggregate metrics, privacy strip, and zero Contact PII",
    () =>
      Effect.gen(function* testLiveReport() {
        const reportToken = yield* signCampaignLiveReportToken({
          campaignId: CAMPAIGN_ID,
          organizationId: ORG_ID,
          shareLinkId: SHARE_ID,
          tokenGeneration: 1,
        }).pipe(Effect.provide(TOKENS_LAYER));

        const { dispose, handler } = HttpRouter.toWebHandler(
          Layer.mergeAll(
            ProofingPublicRoutes.pipe(
              HttpRouter.provideRequest(makeTestLayer({}))
            ),
            SecurityHeadersMiddleware
          ),
          { disableLogger: true, routerConfig: API_ROUTER_CONFIG }
        );

        try {
          const response = yield* Effect.promise(() =>
            handler(
              new Request(
                `https://pages.mailquilt.example/report/${encodeURIComponent(reportToken)}`
              )
            )
          );

          assert.strictEqual(response.status, 200);
          assert.strictEqual(response.headers.get("cache-control"), "no-store");
          assert.strictEqual(
            response.headers.get("referrer-policy"),
            "no-referrer"
          );
          assert.strictEqual(
            response.headers.get("x-robots-tag"),
            "noindex, nofollow"
          );

          const html = yield* Effect.promise(() => response.text());

          assert.isTrue(
            html.includes(
              "Aggregate metrics only. No subscriber personal data is included."
            )
          );
          assert.isTrue(html.includes("99.1%"));
          assert.isTrue(html.includes("6.4%"));
          assert.isTrue(html.includes("fernhillcoffee.com"));
          assert.isTrue(html.includes("Gmail"));
          assert.isFalse(html.includes("cnt_"));
        } finally {
          yield* Effect.promise(() => dispose());
        }
      })
  );

  it.effect(
    "handles POST /proof/:token/comments and POST /proof/:token/approve with PRG 303 redirects and 422 validation errors",
    () =>
      Effect.gen(function* testPostCommentAndApprove() {
        const token = yield* signClientProofingToken({
          organizationId: ORG_ID,
          shareLinkId: SHARE_ID,
          targetId: CAMPAIGN_ID,
          targetKind: "campaign",
          tokenGeneration: 1,
        }).pipe(Effect.provide(TOKENS_LAYER));

        const { dispose, handler } = HttpRouter.toWebHandler(
          Layer.mergeAll(
            ProofingPublicRoutes.pipe(
              HttpRouter.provideRequest(
                makeTestLayer({
                  proofingLookup: {
                    approvals: [
                      new ProofingApprovalSummary({
                        approvedAt: STAMP,
                        approverEmail: null,
                        approverName: "Clara Jensen",
                        contentSha256: "8f4c2a91".repeat(8),
                        id: APPROVAL_ID,
                        invalidatedAt: STAMP,
                        invalidatedReason: "edited",
                        note: null,
                        verificationId: "8f4c2a91",
                        versionId: VERSION_ID,
                        versionNumber: 3,
                      }),
                    ],
                    comments: [],
                    fromLine: "Fernhill Coffee <hello@fernhillcoffee.com>",
                    organizationName: "Fernhill Coffee",
                    status: "ok",
                    targetKind: "campaign",
                    targetTitle: "January Single-Origin Release",
                    versions: [
                      {
                        approval: null,
                        blockAnchors: [],
                        contentSha256: "8f4c2a91".repeat(8),
                        createdAt: STAMP,
                        createdByName: "Maya Patel",
                        html: "<p>Draft</p>",
                        id: VERSION_ID,
                        preheader: null,
                        subject: "Subject",
                        verificationId: "8f4c2a91",
                        versionNumber: 3,
                      },
                    ],
                  },
                })
              )
            ),
            SecurityHeadersMiddleware
          ),
          { disableLogger: true, routerConfig: API_ROUTER_CONFIG }
        );

        try {
          const invalidComment = yield* Effect.promise(() =>
            handler(
              new Request(
                `https://pages.mailquilt.example/proof/${encodeURIComponent(token)}/comments`,
                {
                  body: new URLSearchParams({ authorName: "", body: "" }),
                  headers: {
                    "content-type": "application/x-www-form-urlencoded",
                  },
                  method: "POST",
                }
              )
            )
          );

          assert.strictEqual(invalidComment.status, 422);

          const validComment = yield* Effect.promise(() =>
            handler(
              new Request(
                `https://pages.mailquilt.example/proof/${encodeURIComponent(token)}/comments`,
                {
                  body: new URLSearchParams({
                    authorName: "Clara Jensen",
                    blockId: "blk_hero",
                    blockLabel: "Hero headline",
                    body: "Looks great!",
                    targetType: "block",
                    versionNumber: "3",
                  }),
                  headers: {
                    "content-type": "application/x-www-form-urlencoded",
                  },
                  method: "POST",
                }
              )
            )
          );

          assert.strictEqual(validComment.status, 303);
          assert.isTrue(
            (validComment.headers.get("location") ?? "").includes(
              "?v=3&panel=comments"
            )
          );

          const validApprove = yield* Effect.promise(() =>
            handler(
              new Request(
                `https://pages.mailquilt.example/proof/${encodeURIComponent(token)}/approve`,
                {
                  body: new URLSearchParams({
                    approverName: "Clara Jensen",
                    note: "Approved for Thursday",
                    versionNumber: "3",
                  }),
                  headers: {
                    "content-type": "application/x-www-form-urlencoded",
                  },
                  method: "POST",
                }
              )
            )
          );

          assert.strictEqual(validApprove.status, 303);
        } finally {
          yield* Effect.promise(() => dispose());
        }
      })
  );
});
