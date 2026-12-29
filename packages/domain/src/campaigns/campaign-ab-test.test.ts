import { assert, describe, it } from "@effect/vitest";
import { Schema } from "effect";

import {
  AB_TEST_MIN_RECIPIENTS,
  computeAbTestSplit,
  computeVerifiedHumanCtr,
  deriveAbTestPhase,
  selectAbTestWinner,
} from "./campaign-ab-test.ts";
import { CampaignDraft } from "./campaign-content.ts";

const decodeDraft = Schema.decodeUnknownSync(CampaignDraft);

const baseDraft = {
  html: "<p>Hello</p>",
  providerConnectionId: null,
  subject: "Subject A",
  trackClicks: true,
};

describe("campaign A/B test domain rules", () => {
  it("computes reconciled split math and enforces minimum audience size", () => {
    assert.deepStrictEqual(computeAbTestSplit(1240, 20, 2), {
      holdoutCount: 992,
      minimumRecipients: AB_TEST_MIN_RECIPIENTS,
      perVariant: 124,
      testTotal: 248,
      valid: true,
    });

    assert.deepStrictEqual(computeAbTestSplit(20, 10, 2), {
      holdoutCount: 18,
      minimumRecipients: 20,
      perVariant: 1,
      testTotal: 2,
      valid: true,
    });

    assert.deepStrictEqual(computeAbTestSplit(19, 20, 2), {
      holdoutCount: 0,
      minimumRecipients: 20,
      perVariant: 0,
      testTotal: 0,
      valid: false,
    });

    assert.deepStrictEqual(computeAbTestSplit(29, 10, 3), {
      holdoutCount: 0,
      minimumRecipients: 30,
      perVariant: 0,
      testTotal: 0,
      valid: false,
    });
  });

  it("picks A/B winner deterministically by CTR, human clicks, bounce+complaint rate, then variant order", () => {
    assert.strictEqual(
      selectAbTestWinner([
        {
          bounced: 1,
          complained: 0,
          delivered: 100,
          humanClicked: 8,
          sent: 101,
          syncBounced: 0,
          variantId: "A",
        },
        {
          bounced: 0,
          complained: 0,
          delivered: 100,
          humanClicked: 12,
          sent: 100,
          syncBounced: 0,
          variantId: "B",
        },
      ]),
      "B"
    );

    assert.strictEqual(
      selectAbTestWinner([
        {
          bounced: 0,
          complained: 0,
          delivered: 100,
          humanClicked: 10,
          sent: 100,
          syncBounced: 0,
          variantId: "A",
        },
        {
          bounced: 0,
          complained: 0,
          delivered: 110,
          humanClicked: 11,
          sent: 110,
          syncBounced: 0,
          variantId: "B",
        },
      ]),
      "B"
    );

    assert.strictEqual(
      selectAbTestWinner([
        {
          bounced: 3,
          complained: 1,
          delivered: 100,
          humanClicked: 10,
          sent: 103,
          syncBounced: 0,
          variantId: "A",
        },
        {
          bounced: 1,
          complained: 0,
          delivered: 100,
          humanClicked: 10,
          sent: 101,
          syncBounced: 0,
          variantId: "B",
        },
      ]),
      "B"
    );

    assert.strictEqual(
      selectAbTestWinner([
        {
          bounced: 0,
          complained: 0,
          delivered: 100,
          humanClicked: 10,
          sent: 100,
          syncBounced: 0,
          variantId: "B",
        },
        {
          bounced: 0,
          complained: 0,
          delivered: 100,
          humanClicked: 10,
          sent: 100,
          syncBounced: 0,
          variantId: "A",
        },
      ]),
      "A"
    );

    assert.strictEqual(
      selectAbTestWinner([
        {
          bounced: 0,
          complained: 0,
          delivered: 0,
          humanClicked: 0,
          sent: 0,
          syncBounced: 0,
          variantId: "A",
        },
        {
          bounced: 1,
          complained: 0,
          delivered: 9,
          humanClicked: 0,
          sent: 10,
          syncBounced: 0,
          variantId: "B",
        },
      ]),
      "B"
    );

    assert.strictEqual(
      selectAbTestWinner([
        {
          bounced: 0,
          complained: 0,
          delivered: 0,
          humanClicked: 0,
          sent: 0,
          syncBounced: 0,
          variantId: "A",
        },
        {
          bounced: 0,
          complained: 0,
          delivered: 10,
          humanClicked: 0,
          sent: 10,
          syncBounced: 0,
          variantId: "B",
        },
      ]),
      "B"
    );

    assert.strictEqual(
      selectAbTestWinner([
        {
          bounced: 10,
          complained: 0,
          delivered: 0,
          humanClicked: 0,
          sent: 0,
          syncBounced: 10,
          variantId: "B",
        },
        {
          bounced: 0,
          complained: 0,
          delivered: 0,
          humanClicked: 0,
          sent: 0,
          syncBounced: 0,
          variantId: "A",
        },
      ]),
      "B"
    );
  });

  it("enforces mutual exclusion and trackClicks invariants on CampaignDraft", () => {
    const valid = decodeDraft({
      ...baseDraft,
      abTest: {
        axis: "subject_preheader",
        evaluationWindowHours: 4,
        samplePercent: 20,
        variants: [
          { id: "A", subject: "Subject A" },
          { id: "B", subject: "Subject B" },
        ],
        winningMetric: "verified_human_ctr",
      },
    });

    assert.strictEqual(valid.abTest?.axis, "subject_preheader");

    assert.throws(() =>
      decodeDraft({
        ...baseDraft,
        abTest: {
          axis: "subject_preheader",
          variants: [
            { id: "A", subject: "Subject A" },
            { id: "B", subject: "Subject B" },
          ],
          winningMetric: "verified_human_ctr",
        },
        trackClicks: false,
      })
    );

    const manualNoTracking = decodeDraft({
      ...baseDraft,
      abTest: {
        axis: "subject_preheader",
        variants: [
          { id: "A", subject: "Subject A" },
          { id: "B", subject: "Subject B" },
        ],
        winningMetric: "manual",
      },
      trackClicks: false,
    });

    assert.strictEqual(manualNoTracking.abTest?.winningMetric, "manual");

    assert.throws(() =>
      decodeDraft({
        ...baseDraft,
        abTest: {
          axis: "subject_preheader",
          variants: [
            { id: "A", subject: "Subject A" },
            { id: "B", subject: "Subject B" },
          ],
        },
        sampleFirst: true,
      })
    );

    assert.throws(() =>
      decodeDraft({
        ...baseDraft,
        abTest: {
          axis: "subject_preheader",
          variants: [
            { id: "A", subject: "Subject A" },
            { id: "B", subject: "Subject B" },
          ],
        },
        warmupRamp: { preset: "standard" },
      })
    );
  });

  it("computes rounded CTR and derives phases accurately", () => {
    assert.strictEqual(computeVerifiedHumanCtr(18, 124), 0.1452);
    assert.strictEqual(computeVerifiedHumanCtr(5, 0), 0);
    assert.strictEqual(
      deriveAbTestPhase({
        evaluationAt: null,
        recipientsFailed: 0,
        recipientsSent: 50,
        status: "sending",
        testCount: 100,
        winnerVariantId: null,
      }),
      "testing"
    );
    assert.strictEqual(
      deriveAbTestPhase({
        evaluationAt: "2026-12-30T12:00:00Z",
        recipientsFailed: 0,
        recipientsSent: 100,
        status: "sending",
        testCount: 100,
        winnerVariantId: null,
      }),
      "awaiting_winner"
    );
    assert.strictEqual(
      deriveAbTestPhase({
        evaluationAt: null,
        recipientsFailed: 0,
        recipientsSent: 100,
        status: "sending",
        testCount: 100,
        winnerVariantId: "B",
      }),
      "sending_holdout"
    );
    assert.strictEqual(
      deriveAbTestPhase({
        evaluationAt: null,
        recipientsFailed: 0,
        recipientsSent: 50,
        status: "paused",
        testCount: 100,
        winnerVariantId: null,
      }),
      "halted"
    );
    assert.strictEqual(
      deriveAbTestPhase({
        evaluationAt: null,
        recipientsFailed: 0,
        recipientsSent: 200,
        status: "sent",
        testCount: 40,
        winnerVariantId: "A",
      }),
      "completed"
    );
  });
});
