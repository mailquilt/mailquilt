import { assert, describe, it } from "@effect/vitest";
import {
  CampaignIdSchema,
  OrganizationIdSchema,
  PublicShareLinkIdSchema,
  TemplateIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Exit, Layer, Redacted } from "effect";
import { Base64 } from "effect/encoding";
import { TestClock } from "effect/testing";

import { Campaigns } from "../campaigns/campaigns.ts";
import { InvalidToken, signedTokensLayer } from "../security/signed-tokens.ts";
import {
  computeProofingContentSha256,
  Proofing,
  templateProofingSnapshot,
} from "./proofing-port.ts";
import {
  approvePublicProofingVersion,
  getPublicLiveReportData,
  getPublicProofingPageData,
  postPublicProofingComment,
  signCampaignLiveReportToken,
  signClientProofingToken,
  verifyCampaignLiveReportToken,
  verifyClientProofingToken,
} from "./proofing.ts";

const KEY_1 = `1:${Base64.encode(new Uint8Array(32).fill(7))}`;
const TOKENS_LAYER = signedTokensLayer(Redacted.make(KEY_1));

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const SHARE_ID = PublicShareLinkIdSchema.make("shl_01h455vb4pex5vsknk084sn02q");
const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const TEMPLATE_ID = TemplateIdSchema.make("tpl_01h455vb4pex5vsknk084sn02q");

describe("client proofing and live report signed tokens", () => {
  it.effect(
    "round-trips client-proofing tokens for campaigns and templates and refuses cross-purpose reuse",
    () =>
      Effect.gen(function* testProofingTokens() {
        const campaignToken = yield* signClientProofingToken({
          organizationId: ORG_ID,
          shareLinkId: SHARE_ID,
          targetId: CAMPAIGN_ID,
          targetKind: "campaign",
          tokenGeneration: 1,
        });

        const decodedCampaign = yield* verifyClientProofingToken(campaignToken);

        assert.deepStrictEqual(decodedCampaign, {
          organizationId: ORG_ID,
          shareLinkId: SHARE_ID,
          targetId: CAMPAIGN_ID,
          targetKind: "campaign",
          tokenGeneration: 1,
        });

        const crossPurpose = yield* verifyCampaignLiveReportToken(
          campaignToken
        ).pipe(Effect.exit);

        assert.deepStrictEqual(crossPurpose, Exit.fail(new InvalidToken()));

        const templateToken = yield* signClientProofingToken({
          organizationId: ORG_ID,
          shareLinkId: SHARE_ID,
          targetId: TEMPLATE_ID,
          targetKind: "template",
          tokenGeneration: 2,
        });

        const decodedTemplate = yield* verifyClientProofingToken(templateToken);

        assert.deepStrictEqual(decodedTemplate, {
          organizationId: ORG_ID,
          shareLinkId: SHARE_ID,
          targetId: TEMPLATE_ID,
          targetKind: "template",
          tokenGeneration: 2,
        });
      }).pipe(Effect.provide(TOKENS_LAYER))
  );

  it.effect(
    "round-trips campaign-live-report tokens, defers expiry to DB lookup (410 Gone), and refuses client-proofing verification",
    () =>
      Effect.gen(function* testLiveReportTokens() {
        const reportToken = yield* signCampaignLiveReportToken({
          campaignId: CAMPAIGN_ID,
          organizationId: ORG_ID,
          shareLinkId: SHARE_ID,
          tokenGeneration: 1,
        });

        const decoded = yield* verifyCampaignLiveReportToken(reportToken);

        assert.deepStrictEqual(decoded, {
          campaignId: CAMPAIGN_ID,
          organizationId: ORG_ID,
          shareLinkId: SHARE_ID,
          tokenGeneration: 1,
        });

        const wrongPurpose = yield* verifyClientProofingToken(reportToken).pipe(
          Effect.exit
        );

        assert.deepStrictEqual(wrongPurpose, Exit.fail(new InvalidToken()));

        yield* TestClock.adjust("400 days");

        const stillVerifiableForDbExpiry =
          yield* verifyCampaignLiveReportToken(reportToken);

        assert.deepStrictEqual(stillVerifiableForDbExpiry, decoded);

        const tampered = yield* verifyCampaignLiveReportToken(
          `${reportToken}x`
        ).pipe(Effect.exit);

        assert.deepStrictEqual(tampered, Exit.fail(new InvalidToken()));
      }).pipe(Effect.provide(TOKENS_LAYER))
  );

  it.effect(
    "returns gone for expired DB-backed share links and propagates write blocks for deleted or non-draft campaigns",
    () =>
      Effect.gen(function* testExpiredAndWriteGuards() {
        const start = yield* DateTime.now;
        const expiresAt = DateTime.add(start, { hours: 2 });

        const proofingToken = yield* signClientProofingToken({
          organizationId: ORG_ID,
          shareLinkId: SHARE_ID,
          targetId: CAMPAIGN_ID,
          targetKind: "campaign",
          tokenGeneration: 1,
        });

        const reportToken = yield* signCampaignLiveReportToken({
          campaignId: CAMPAIGN_ID,
          organizationId: ORG_ID,
          shareLinkId: SHARE_ID,
          tokenGeneration: 1,
        });

        let campaignState: "draft" | "sent" | "deleted" = "draft";

        const capturedApprovals: {
          readonly contentSha256: string;
          readonly versionNumber: number;
        }[] = [];

        const checkActive = Effect.gen(function* checkExpiryAndState() {
          const now = yield* DateTime.now;

          if (campaignState === "deleted") {
            return "not_found" as const;
          }

          if (
            DateTime.toEpochMillis(now) >= DateTime.toEpochMillis(expiresAt)
          ) {
            return "gone" as const;
          }

          return campaignState === "draft"
            ? ("ok" as const)
            : ("gone" as const);
        });

        const fakeProofingLayer = Layer.succeed(Proofing, {
          createPublicClientComment: () =>
            checkActive.pipe(Effect.map((status) => ({ status }))),
          createShareLink: () => Effect.die("unused"),
          createTeamComment: () => Effect.die("unused"),
          deleteComment: () => Effect.die("unused"),
          ensureVersionSnapshot: () => Effect.die("unused"),
          getState: () => Effect.die("unused"),
          lookupPublicLiveReport: () =>
            Effect.gen(function* lookupReport() {
              const now = yield* DateTime.now;

              if (
                DateTime.toEpochMillis(now) >= DateTime.toEpochMillis(expiresAt)
              ) {
                return { status: "gone" as const };
              }

              return {
                campaignStatus: "sent" as const,
                campaignSubject: "Spring launch",
                organizationId: ORG_ID,
                organizationName: "Acme",
                recipientsTotal: 100,
                sentAt: start,
                status: "ok" as const,
                updatedAt: start,
              };
            }),
          lookupPublicProofing: () =>
            checkActive.pipe(
              Effect.map((status) =>
                status === "ok"
                  ? {
                      approvals: [],
                      comments: [],
                      fromLine: null,
                      organizationName: "Acme",
                      status: "ok" as const,
                      targetKind: "campaign" as const,
                      targetTitle: "Spring launch",
                      versions: [],
                    }
                  : { status }
              )
            ),
          recordDraftEdit: () => Effect.die("unused"),
          recordPublicClientApproval: (input) =>
            checkActive.pipe(
              Effect.map((status) => {
                if (status !== "ok") {
                  return { status };
                }

                capturedApprovals.push({
                  contentSha256: input.contentSha256,
                  versionNumber: input.versionNumber,
                });

                return { status: "ok" as const };
              })
            ),
          resolveComment: () => Effect.die("unused"),
          revokeShareLink: () => Effect.die("unused"),
        });

        const layer = Layer.mergeAll(
          TOKENS_LAYER,
          fakeProofingLayer,
          Layer.mock(Campaigns, {})
        );

        const digest = "8f4c2a91".repeat(8);

        const draftApprove = yield* approvePublicProofingVersion(
          proofingToken,
          {
            approverName: "Clara Jensen",
            contentSha256: digest,
            versionNumber: 2,
          }
        ).pipe(Effect.provide(layer));

        assert.deepStrictEqual(draftApprove, { status: "ok" });
        assert.deepStrictEqual(capturedApprovals, [
          { contentSha256: digest, versionNumber: 2 },
        ]);

        campaignState = "sent";

        const nonDraftComment = yield* postPublicProofingComment(
          proofingToken,
          {
            authorName: "Clara Jensen",
            body: "Too late",
          }
        ).pipe(Effect.provide(layer));

        const nonDraftApprove = yield* approvePublicProofingVersion(
          proofingToken,
          {
            approverName: "Clara Jensen",
            contentSha256: digest,
            versionNumber: 2,
          }
        ).pipe(Effect.provide(layer));

        assert.deepStrictEqual(nonDraftComment, { status: "gone" });
        assert.deepStrictEqual(nonDraftApprove, { status: "gone" });

        campaignState = "deleted";

        const deletedComment = yield* postPublicProofingComment(proofingToken, {
          authorName: "Clara Jensen",
          body: "After delete",
        }).pipe(Effect.provide(layer));

        const deletedApprove = yield* approvePublicProofingVersion(
          proofingToken,
          {
            approverName: "Clara Jensen",
            contentSha256: digest,
            versionNumber: 2,
          }
        ).pipe(Effect.provide(layer));

        assert.deepStrictEqual(deletedComment, { status: "not_found" });
        assert.deepStrictEqual(deletedApprove, { status: "not_found" });

        campaignState = "draft";
        yield* TestClock.adjust("2 hours");

        const expiredProof = yield* getPublicProofingPageData(
          proofingToken
        ).pipe(Effect.provide(layer));

        const expiredReport = yield* getPublicLiveReportData(reportToken).pipe(
          Effect.provide(layer)
        );

        const tamperedProof = yield* getPublicProofingPageData(
          `${proofingToken}tampered`
        ).pipe(Effect.provide(layer));

        assert.deepStrictEqual(expiredProof, { status: "gone" });
        assert.deepStrictEqual(expiredReport, { status: "gone" });
        assert.deepStrictEqual(tamperedProof, { status: "not_found" });
      }).pipe(Effect.provide(TOKENS_LAYER))
  );

  it("changes templateProofingSnapshot digest when only plain-text body changes", () => {
    const baseTemplate = {
      defaultLocale: "en" as const,
      document: null,
      html: "<p>Hello world</p>",
      localeVariants: [],
      markdown: null,
      mjml: null,
      name: "Welcome",
      subject: "Welcome aboard",
      text: "Hello world v1",
    };

    const snapA = templateProofingSnapshot(baseTemplate);

    const snapB = templateProofingSnapshot({
      ...baseTemplate,
      text: "Hello world v2 (plain text edit)",
    });

    assert.strictEqual(snapA.contentSha256.length, 64);
    assert.notStrictEqual(snapA.contentSha256, snapB.contentSha256);
  });

  it("produces deterministic content hashes that change on subject, preheader, or body edits", () => {
    const base = computeProofingContentSha256({
      html: "<p>Hello</p>",
      preheader: "Preview A",
      subject: "Subject A",
    });

    const same = computeProofingContentSha256({
      html: "<p>Hello</p>",
      preheader: "Preview A",
      subject: "Subject A",
    });

    const changedSubject = computeProofingContentSha256({
      html: "<p>Hello</p>",
      preheader: "Preview A",
      subject: "Subject B",
    });

    const changedPreheader = computeProofingContentSha256({
      html: "<p>Hello</p>",
      preheader: "Preview B",
      subject: "Subject A",
    });

    const changedHtml = computeProofingContentSha256({
      html: "<p>Updated</p>",
      preheader: "Preview A",
      subject: "Subject A",
    });

    assert.strictEqual(base, same);
    assert.strictEqual(base.length, 64);
    assert.notStrictEqual(base, changedSubject);
    assert.notStrictEqual(base, changedPreheader);
    assert.notStrictEqual(base, changedHtml);
  });
});
