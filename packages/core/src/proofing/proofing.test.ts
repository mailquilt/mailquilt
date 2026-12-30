import { assert, describe, it } from "@effect/vitest";
import {
  CampaignIdSchema,
  OrganizationIdSchema,
  PublicShareLinkIdSchema,
  TemplateIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Exit, Redacted } from "effect";
import { Base64 } from "effect/encoding";
import { TestClock } from "effect/testing";

import { InvalidToken, signedTokensLayer } from "../security/signed-tokens.ts";
import { computeProofingContentSha256 } from "./proofing-port.ts";
import {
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
    "round-trips campaign-live-report tokens, enforces expiry, and refuses client-proofing verification",
    () =>
      Effect.gen(function* testLiveReportTokens() {
        const now = yield* DateTime.now;
        const expiresAt = DateTime.add(now, { hours: 2 });

        const reportToken = yield* signCampaignLiveReportToken({
          campaignId: CAMPAIGN_ID,
          expiresAt,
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

        yield* TestClock.adjust("2 hours");

        const expired = yield* verifyCampaignLiveReportToken(reportToken).pipe(
          Effect.exit
        );

        assert.deepStrictEqual(expired, Exit.fail(new InvalidToken()));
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
