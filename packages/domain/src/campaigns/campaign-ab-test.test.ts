import { assert, describe, it } from "@effect/vitest";
import { Schema } from "effect";

import {
  AB_TEST_MIN_RECIPIENTS,
  AB_TEST_RECOMMENDED_PER_VARIANT,
  assessAbTestResultConfidence,
  assessAbTestSamplePower,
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

  it("classifies per-variant sample power across boundary thresholds", () => {
    assert.strictEqual(AB_TEST_RECOMMENDED_PER_VARIANT, 500);
    assert.deepStrictEqual(assessAbTestSamplePower(0), {
      level: "very_low",
      perVariant: 0,
    });
    assert.deepStrictEqual(assessAbTestSamplePower(10), {
      level: "very_low",
      perVariant: 10,
    });
    assert.deepStrictEqual(assessAbTestSamplePower(99), {
      level: "very_low",
      perVariant: 99,
    });
    assert.deepStrictEqual(assessAbTestSamplePower(100), {
      level: "low",
      perVariant: 100,
    });
    assert.deepStrictEqual(assessAbTestSamplePower(499), {
      level: "low",
      perVariant: 499,
    });
    assert.deepStrictEqual(assessAbTestSamplePower(500), {
      level: "adequate",
      perVariant: 500,
    });
  });

  it("evaluates A/B result confidence for insufficient data, noise, and significant leads", () => {
    assert.deepStrictEqual(assessAbTestResultConfidence([]), {
      clickDelta: 0,
      level: "insufficient_data",
      minVariantDelivered: 0,
      zScore: 0,
    });

    assert.deepStrictEqual(
      assessAbTestResultConfidence([
        { delivered: 500, humanClicked: 50, variantId: "A" },
      ]),
      {
        clickDelta: 0,
        level: "insufficient_data",
        minVariantDelivered: 0,
        zScore: 0,
      }
    );

    assert.deepStrictEqual(
      assessAbTestResultConfidence([
        { delivered: 500, humanClicked: 10, variantId: "A" },
        { delivered: 0, humanClicked: 0, variantId: "B" },
      ]),
      {
        clickDelta: 10,
        level: "insufficient_data",
        minVariantDelivered: 0,
        zScore: 0,
      }
    );

    assert.deepStrictEqual(
      assessAbTestResultConfidence([
        { delivered: 200, humanClicked: 0, variantId: "A" },
        { delivered: 200, humanClicked: 0, variantId: "B" },
      ]),
      {
        clickDelta: 0,
        level: "insufficient_data",
        minVariantDelivered: 200,
        zScore: 0,
      }
    );

    assert.deepStrictEqual(
      assessAbTestResultConfidence([
        { delivered: 500, humanClicked: 50, variantId: "A" },
        { delivered: 500, humanClicked: 50, variantId: "B" },
      ]),
      {
        clickDelta: 0,
        level: "likely_noise",
        minVariantDelivered: 500,
        zScore: 0,
      }
    );

    assert.deepStrictEqual(
      assessAbTestResultConfidence([
        { delivered: 200, humanClicked: 20, variantId: "A" },
        { delivered: 400, humanClicked: 40, variantId: "B" },
      ]),
      {
        clickDelta: 20,
        level: "likely_noise",
        minVariantDelivered: 200,
        zScore: 0,
      }
    );

    assert.deepStrictEqual(
      assessAbTestResultConfidence([
        { delivered: 200, humanClicked: 200, variantId: "A" },
        { delivered: 200, humanClicked: 200, variantId: "B" },
      ]),
      {
        clickDelta: 0,
        level: "likely_noise",
        minVariantDelivered: 200,
        zScore: 0,
      }
    );

    const oneClickLead = assessAbTestResultConfidence([
      { delivered: 100, humanClicked: 0, variantId: "A" },
      { delivered: 100, humanClicked: 1, variantId: "B" },
    ]);

    assert.strictEqual(oneClickLead.level, "likely_noise");
    assert.strictEqual(oneClickLead.clickDelta, 1);
    assert.strictEqual(oneClickLead.minVariantDelivered, 100);
    assert.isBelow(oneClickLead.zScore, 1.96);

    const tinySampleHighZ = assessAbTestResultConfidence([
      { delivered: 50, humanClicked: 2, variantId: "A" },
      { delivered: 50, humanClicked: 12, variantId: "B" },
    ]);

    assert.strictEqual(tinySampleHighZ.level, "likely_noise");
    assert.strictEqual(tinySampleHighZ.minVariantDelivered, 50);
    assert.isAtLeast(tinySampleHighZ.zScore, 1.96);

    const significantLead = assessAbTestResultConfidence([
      { delivered: 500, humanClicked: 40, variantId: "A" },
      { delivered: 500, humanClicked: 75, variantId: "B" },
    ]);

    assert.strictEqual(significantLead.level, "statistically_meaningful");
    assert.strictEqual(significantLead.clickDelta, 35);
    assert.strictEqual(significantLead.minVariantDelivered, 500);
    assert.isAtLeast(significantLead.zScore, 1.96);

    const threeVariantTopTwo = assessAbTestResultConfidence([
      { delivered: 500, humanClicked: 40, variantId: "A" },
      { delivered: 500, humanClicked: 75, variantId: "B" },
      { delivered: 0, humanClicked: 0, variantId: "C" },
    ]);

    assert.strictEqual(threeVariantTopTwo.level, "statistically_meaningful");
    assert.strictEqual(threeVariantTopTwo.minVariantDelivered, 500);

    const lateBounceClamped = assessAbTestResultConfidence([
      { delivered: 500, humanClicked: 502, variantId: "A" },
      { delivered: 500, humanClicked: 497, variantId: "B" },
    ]);

    assert.strictEqual(lateBounceClamped.level, "likely_noise");
    assert.strictEqual(lateBounceClamped.clickDelta, 3);
    assert.isBelow(lateBounceClamped.zScore, 1.96);

    assert.deepStrictEqual(assessAbTestSamplePower(Number.NaN), {
      level: "very_low",
      perVariant: 0,
    });
    assert.deepStrictEqual(assessAbTestSamplePower(-5), {
      level: "very_low",
      perVariant: 0,
    });

    assert.deepStrictEqual(
      assessAbTestResultConfidence([
        { delivered: Number.NaN, humanClicked: 10, variantId: "A" },
        { delivered: 500, humanClicked: -1, variantId: "B" },
      ]),
      {
        clickDelta: 0,
        level: "insufficient_data",
        minVariantDelivered: 0,
        zScore: 0,
      }
    );
  });
});
