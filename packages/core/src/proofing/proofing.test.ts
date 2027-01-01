import { assert, describe, it } from "@effect/vitest";
import {
  Campaign,
  CampaignIdSchema,
  CampaignLinkClick,
  CampaignReport,
  MailAddress,
  OrganizationIdSchema,
  ProofingNotAvailable,
  PublicShareLinkIdSchema,
  TemplateIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Exit, Layer, Redacted } from "effect";
import { Base64 } from "effect/encoding";
import { TestClock } from "effect/testing";

import { BillingAccounts } from "../billing/billing.ts";
import { Campaigns } from "../campaigns/campaigns.ts";
import { DeploymentMode, PublicPagesUrl } from "../instance/instance-config.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { InvalidToken, signedTokensLayer } from "../security/signed-tokens.ts";
import {
  campaignProofingSnapshot,
  computeProofingContentSha256,
  Proofing,
  templateProofingSnapshot,
} from "./proofing-port.ts";
import {
  approvePublicProofingVersion,
  createCampaignProofingLink,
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

  it("changes templateProofingSnapshot digest when plain text, name (even with subject), or requiredVariables change", () => {
    const baseTemplate = {
      defaultLocale: "en" as const,
      document: null,
      html: "<p>Hello world</p>",
      localeVariants: [],
      markdown: null,
      mjml: null,
      name: "Welcome",
      requiredVariables: [
        {
          description: "Recipient name",
          key: "first_name",
          required: true,
          type: "string" as const,
        },
        {
          description: "Order ID",
          key: "order_id",
          required: false,
          type: "string" as const,
        },
      ],
      subject: "Welcome aboard",
      text: "Hello world v1",
    };

    const snapA = templateProofingSnapshot(baseTemplate);

    const snapTextChanged = templateProofingSnapshot({
      ...baseTemplate,
      text: "Hello world v2 (plain text edit)",
    });

    const snapRenamed = templateProofingSnapshot({
      ...baseTemplate,
      name: "Welcome Renamed",
    });

    const snapReorderedVars = templateProofingSnapshot({
      ...baseTemplate,
      requiredVariables: [...baseTemplate.requiredVariables].toReversed(),
    });

    const snapChangedVars = templateProofingSnapshot({
      ...baseTemplate,
      requiredVariables: [
        {
          description: "Recipient name",
          key: "first_name",
          required: true,
          type: "string" as const,
        },
      ],
    });

    assert.strictEqual(snapA.contentSha256.length, 64);
    assert.notStrictEqual(snapA.contentSha256, snapTextChanged.contentSha256);
    assert.notStrictEqual(snapA.contentSha256, snapRenamed.contentSha256);
    assert.strictEqual(snapA.contentSha256, snapReorderedVars.contentSha256);
    assert.notStrictEqual(snapA.contentSha256, snapChangedVars.contentSha256);
  });

  it("changes campaignProofingSnapshot digest when from, replyTo, or utmConfig change", () => {
    const baseCampaign = {
      abTest: null,
      defaultLocale: "en" as const,
      document: null,
      from: {
        email: MailAddress.make("hello@acme.example"),
        name: "Acme News",
      },
      html: "<p>Hello</p>",
      localeVariants: [],
      markdown: null,
      preheader: "Preview",
      replyTo: MailAddress.make("reply@acme.example"),
      subject: "Spring launch",
      utmConfig: {
        campaign: "spring",
        content: null,
        enabled: true,
        medium: "email",
        overwriteExisting: false,
        source: "mailquilt",
        term: null,
      },
    };

    const baseSnap = campaignProofingSnapshot(baseCampaign);

    const changedFromEmail = campaignProofingSnapshot({
      ...baseCampaign,
      from: {
        email: MailAddress.make("spoofed@acme.example"),
        name: "Acme News",
      },
    });

    const changedFromName = campaignProofingSnapshot({
      ...baseCampaign,
      from: {
        email: MailAddress.make("hello@acme.example"),
        name: "Different Sender",
      },
    });

    const changedReplyTo = campaignProofingSnapshot({
      ...baseCampaign,
      replyTo: MailAddress.make("other@acme.example"),
    });

    const changedUtm = campaignProofingSnapshot({
      ...baseCampaign,
      utmConfig: {
        ...baseCampaign.utmConfig,
        campaign: "summer",
      },
    });

    assert.notStrictEqual(
      baseSnap.contentSha256,
      changedFromEmail.contentSha256
    );
    assert.notStrictEqual(
      baseSnap.contentSha256,
      changedFromName.contentSha256
    );
    assert.notStrictEqual(baseSnap.contentSha256, changedReplyTo.contentSha256);
    assert.notStrictEqual(baseSnap.contentSha256, changedUtm.contentSha256);
  });

  it.effect(
    "strips query strings, fragments, and userinfo from live report links and aggregates clicks by origin+pathname",
    () =>
      Effect.gen(function* testSanitizedLiveReportLinks() {
        const start = yield* DateTime.now;

        const reportToken = yield* signCampaignLiveReportToken({
          campaignId: CAMPAIGN_ID,
          organizationId: ORG_ID,
          shareLinkId: SHARE_ID,
          tokenGeneration: 1,
        });

        const fakeReport = new CampaignReport({
          abTest: null,
          botClicks: 3,
          bounced: 0,
          clicked: 5,
          complained: 0,
          delivered: 100,
          failed: 0,
          feedbackTracked: true,
          hardBounced: 0,
          humanClicked: 4,
          ispBreakdown: [],
          links: [
            new CampaignLinkClick({
              botClicks: 1,
              humanClicks: 2,
              reviewClicks: 0,
              totalClicks: 3,
              uniqueClicks: 1,
              uniqueHumanClicks: 1,
              url: "https://alice:secret@example.com/survey?email=alice@example.com&name=Alice#top",
            }),
            new CampaignLinkClick({
              botClicks: 2,
              humanClicks: 3,
              reviewClicks: 1,
              totalClicks: 5,
              uniqueClicks: 2,
              uniqueHumanClicks: 2,
              url: "https://example.com/survey?email=bob@example.com&token=priv123",
            }),
            new CampaignLinkClick({
              botClicks: 0,
              humanClicks: 1,
              reviewClicks: 0,
              totalClicks: 1,
              uniqueClicks: 1,
              uniqueHumanClicks: 1,
              url: "https://example.com/blog/launch?utm_source=email#cta",
            }),
          ],
          opened: 50,
          opensInflatedByPrivacyProtection: true,
          trackedDeliveredCount: 0,
          untrackedDeliveredCount: 0,
          reviewClicks: 1,
          sent: 100,
          softBounced: 0,
          unsubscribed: 0,
        });

        const layer = Layer.mergeAll(
          TOKENS_LAYER,
          Layer.succeed(Proofing, {
            createPublicClientComment: () => Effect.die("unused"),
            createShareLink: () => Effect.die("unused"),
            createTeamComment: () => Effect.die("unused"),
            deleteComment: () => Effect.die("unused"),
            ensureVersionSnapshot: () => Effect.die("unused"),
            getState: () => Effect.die("unused"),
            lookupPublicLiveReport: () =>
              Effect.succeed({
                campaignStatus: "sent" as const,
                campaignSubject: "Survey",
                organizationId: ORG_ID,
                organizationName: "Acme",
                recipientsTotal: 100,
                sentAt: start,
                status: "ok" as const,
                updatedAt: start,
              }),
            lookupPublicProofing: () => Effect.die("unused"),
            recordDraftEdit: () => Effect.die("unused"),
            recordPublicClientApproval: () => Effect.die("unused"),
            resolveComment: () => Effect.die("unused"),
            revokeShareLink: () => Effect.die("unused"),
          }),
          Layer.mock(Campaigns, {
            report: () => Effect.succeed(fakeReport),
          })
        );

        const result = yield* getPublicLiveReportData(reportToken).pipe(
          Effect.provide(layer)
        );

        assert.strictEqual(result.status, "ok");

        if (result.status !== "ok") {
          return;
        }

        assert.strictEqual(result.report.links.length, 2);
        assert.deepStrictEqual(
          result.report.links[0],
          new CampaignLinkClick({
            botClicks: 3,
            humanClicks: 5,
            reviewClicks: 1,
            totalClicks: 8,
            uniqueClicks: 3,
            uniqueHumanClicks: 3,
            url: "https://example.com/survey",
          })
        );
        assert.strictEqual(
          result.report.links[1]?.url,
          "https://example.com/blog/launch"
        );
      }).pipe(Effect.provide(TOKENS_LAYER))
  );

  it.effect(
    "blocks active public proofing and live report links with gone when hosted Billing Account is read_only while preserving not_found for missing or suspended tokens",
    () =>
      Effect.gen(function* testHostedReadOnlyBlocksPublicProofing() {
        const now = yield* DateTime.now;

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

        const activeReadOnlyLayer = Layer.mergeAll(
          TOKENS_LAYER,
          Layer.succeed(DeploymentMode, { hosted: true }),
          Layer.mock(BillingAccounts, {
            isOrganizationReadOnly: () => Effect.succeed(true),
          }),
          Layer.mock(Proofing, {
            createPublicClientComment: () =>
              Effect.die("must not write comment when billing read-only"),
            lookupPublicLiveReport: () =>
              Effect.succeed({
                campaignStatus: "sent" as const,
                campaignSubject: "Spring Launch",
                organizationId: ORG_ID,
                organizationName: "Acme",
                recipientsTotal: 100,
                sentAt: now,
                status: "ok" as const,
                updatedAt: now,
              }),
            lookupPublicProofing: () =>
              Effect.succeed({
                approvals: [],
                comments: [],
                fromLine: null,
                organizationName: "Acme",
                status: "ok" as const,
                targetKind: "campaign" as const,
                targetTitle: "Spring Launch",
                versions: [],
              }),
            recordPublicClientApproval: () =>
              Effect.die("must not record approval when billing read-only"),
          }),
          Layer.mock(Campaigns, {})
        );

        const missingReadOnlyLayer = Layer.mergeAll(
          TOKENS_LAYER,
          Layer.succeed(DeploymentMode, { hosted: true }),
          Layer.mock(BillingAccounts, {
            isOrganizationReadOnly: () => Effect.succeed(true),
          }),
          Layer.mock(Proofing, {
            createPublicClientComment: () =>
              Effect.die("must not write comment when token is missing"),
            lookupPublicLiveReport: () =>
              Effect.succeed({ status: "not_found" as const }),
            lookupPublicProofing: () =>
              Effect.succeed({ status: "not_found" as const }),
            recordPublicClientApproval: () =>
              Effect.die("must not record approval when token is missing"),
          }),
          Layer.mock(Campaigns, {})
        );

        const proofRead = yield* getPublicProofingPageData(proofingToken).pipe(
          Effect.provide(activeReadOnlyLayer)
        );

        const proofComment = yield* postPublicProofingComment(proofingToken, {
          authorName: "Clara",
          body: "Should be blocked",
        }).pipe(Effect.provide(activeReadOnlyLayer));

        const proofApprove = yield* approvePublicProofingVersion(
          proofingToken,
          {
            approverName: "Clara",
            contentSha256: "a".repeat(64),
            versionNumber: 1,
          }
        ).pipe(Effect.provide(activeReadOnlyLayer));

        const liveReport = yield* getPublicLiveReportData(reportToken).pipe(
          Effect.provide(activeReadOnlyLayer)
        );

        assert.deepStrictEqual(proofRead, { status: "gone" });
        assert.deepStrictEqual(proofComment, { status: "gone" });
        assert.deepStrictEqual(proofApprove, { status: "gone" });
        assert.deepStrictEqual(liveReport, { status: "gone" });

        const missingProofRead = yield* getPublicProofingPageData(
          proofingToken
        ).pipe(Effect.provide(missingReadOnlyLayer));

        const missingProofComment = yield* postPublicProofingComment(
          proofingToken,
          {
            authorName: "Clara",
            body: "Missing or suspended",
          }
        ).pipe(Effect.provide(missingReadOnlyLayer));

        const missingProofApprove = yield* approvePublicProofingVersion(
          proofingToken,
          {
            approverName: "Clara",
            contentSha256: "a".repeat(64),
            versionNumber: 1,
          }
        ).pipe(Effect.provide(missingReadOnlyLayer));

        const missingLiveReport = yield* getPublicLiveReportData(
          reportToken
        ).pipe(Effect.provide(missingReadOnlyLayer));

        assert.deepStrictEqual(missingProofRead, { status: "not_found" });
        assert.deepStrictEqual(missingProofComment, { status: "not_found" });
        assert.deepStrictEqual(missingProofApprove, { status: "not_found" });
        assert.deepStrictEqual(missingLiveReport, { status: "not_found" });
      }).pipe(Effect.provide(TOKENS_LAYER))
  );

  it.effect(
    "propagates ProofingNotAvailable from createShareLink when a campaign leaves draft concurrently without calling separate ensureVersionSnapshot",
    () =>
      Effect.gen(function* testAtomicCreateShareLink() {
        const now = yield* DateTime.now;
        let ensureCalls = 0;

        const draftCampaign = new Campaign({
          abState: null,
          abTest: null,
          archiveSlug: null,
          archivedAt: null,
          createdAt: now,
          defaultLocale: "en",
          document: null,
          excludedListIds: [],
          excludedSegmentIds: [],
          format: "html",
          from: null,
          html: "<p>Draft</p>",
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
          subject: "Spring launch",
          trackClicks: false,
          trackOpens: false,
          utmConfig: null,
          warmupCurrentDayLimit: null,
          warmupDay: null,
          warmupDaySentCount: 0,
          warmupNextSliceAt: null,
          warmupRamp: null,
        });

        const layer = Layer.mergeAll(
          TOKENS_LAYER,
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(PublicPagesUrl, {
            origin: "https://pages.mailquilt.example",
            separateDomain: false,
          }),
          Layer.mock(Campaigns, {
            get: () => Effect.succeed(draftCampaign),
          }),
          Layer.succeed(Proofing, {
            createPublicClientComment: () => Effect.die("unused"),
            createShareLink: () =>
              Effect.fail(
                new ProofingNotAvailable({
                  detail:
                    "Client proofing links can only be created for draft campaigns.",
                })
              ),
            createTeamComment: () => Effect.die("unused"),
            deleteComment: () => Effect.die("unused"),
            ensureVersionSnapshot: () => {
              ensureCalls += 1;

              return Effect.die("should not be called separately");
            },
            getState: () => Effect.die("unused"),
            lookupPublicLiveReport: () => Effect.die("unused"),
            lookupPublicProofing: () => Effect.die("unused"),
            recordDraftEdit: () => Effect.die("unused"),
            recordPublicClientApproval: () => Effect.die("unused"),
            resolveComment: () => Effect.die("unused"),
            revokeShareLink: () => Effect.die("unused"),
          })
        );

        const exit = yield* createCampaignProofingLink(CAMPAIGN_ID).pipe(
          Effect.provide(layer),
          Effect.exit
        );

        assert.strictEqual(ensureCalls, 0);
        assert.isTrue(Exit.isFailure(exit));
      }).pipe(Effect.provide(TOKENS_LAYER))
  );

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
