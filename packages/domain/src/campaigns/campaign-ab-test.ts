import { Array as Arr, Order, Schema } from "effect";

import { Count } from "../shared/count.ts";
import { TemplateDocument } from "../templates/template-document.ts";
import {
  CampaignFormatSchema,
  CampaignHtml,
  CampaignMarkdown,
  CampaignPreheader,
  CampaignSubject,
  matchesCampaignFormatSources,
  withinCampaignMarkdownBudget,
  withinCampaignVisualBudget,
} from "./campaign-primitives.ts";

const AB_TEST_MIN_SAMPLE_PERCENT = 10;

const AB_TEST_MAX_SAMPLE_PERCENT = 50;

/** Default percentage of recipients allocated to the A/B test slice (20%). */
export const AB_TEST_DEFAULT_SAMPLE_PERCENT = 20;

const AB_TEST_MIN_EVALUATION_HOURS = 1;

const AB_TEST_MAX_EVALUATION_HOURS = 24;

/** Default wait window (hours) after the test slice finishes before auto-picking a winner. */
export const AB_TEST_DEFAULT_EVALUATION_HOURS = 4;

/** Minimum total eligible recipients required to send or schedule an A/B Campaign. */
export const AB_TEST_MIN_RECIPIENTS = 20;

const AB_TEST_VERY_LOW_PER_VARIANT = 100;

/** Recommended minimum recipients per variant for meaningful A/B click power. */
export const AB_TEST_RECOMMENDED_PER_VARIANT = 500;

const AB_TEST_Z_CRITICAL_95 = 1.96;

const AB_TEST_MIN_VARIANTS = 2;
const AB_TEST_MAX_VARIANTS = 3;

const ORDERED_VARIANT_IDS = ["A", "B", "C"] as const;

/** Variant identifier (`A`, `B`, extensible to `C`). */
export const AbVariantIdSchema = Schema.Literals(ORDERED_VARIANT_IDS);

export type AbVariantId = typeof AbVariantIdSchema.Type;

const AbTestAxisSchema = Schema.Literals(["subject_preheader", "content"]);

export type AbTestAxis = typeof AbTestAxisSchema.Type;

const AbTestWinningMetricSchema = Schema.Literals([
  "verified_human_ctr",
  "manual",
]);

export type AbTestWinningMetric = typeof AbTestWinningMetricSchema.Type;

const AbTestWinnerSelectionSchema = Schema.Literals(["auto", "manual"]);

const AbTestPhaseSchema = Schema.Literals([
  "testing",
  "awaiting_winner",
  "sending_holdout",
  "completed",
  "halted",
]);

type AbTestPhase = typeof AbTestPhaseSchema.Type;

const AbSamplePercent = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(AB_TEST_MIN_SAMPLE_PERCENT, {
    message: `Test sample must be at least ${AB_TEST_MIN_SAMPLE_PERCENT}%.`,
  }),
  Schema.isLessThanOrEqualTo(AB_TEST_MAX_SAMPLE_PERCENT, {
    message: `Test sample must be at most ${AB_TEST_MAX_SAMPLE_PERCENT}%.`,
  })
);

const AbEvaluationWindowHours = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(AB_TEST_MIN_EVALUATION_HOURS, {
    message: `Wait window must be at least ${AB_TEST_MIN_EVALUATION_HOURS} hour.`,
  }),
  Schema.isLessThanOrEqualTo(AB_TEST_MAX_EVALUATION_HOURS, {
    message: `Wait window must be at most ${AB_TEST_MAX_EVALUATION_HOURS} hours.`,
  })
);

const hasOrderedVariantIds = (
  variants: readonly { readonly id: AbVariantId }[]
) => {
  if (
    variants.length < AB_TEST_MIN_VARIANTS ||
    variants.length > AB_TEST_MAX_VARIANTS
  ) {
    return false;
  }

  return variants.every(
    (variant, index) => variant.id === ORDERED_VARIANT_IDS[index]
  );
};

/** Lightweight variant metadata returned in `CampaignSummary.abTest` and stored in `ab_test_json`. */
export class CampaignAbVariantSummary extends Schema.Class<CampaignAbVariantSummary>(
  "CampaignAbVariantSummary"
)({
  id: AbVariantIdSchema,
  preheader: Schema.NullOr(CampaignPreheader),
  subject: CampaignSubject,
}) {}

/** Stored non-primary variant body payload persisted in `campaigns.ab_variant_content_json`. */
export class CampaignAbVariantContent extends Schema.Class<CampaignAbVariantContent>(
  "CampaignAbVariantContent"
)({
  document: Schema.NullOr(TemplateDocument),
  format: CampaignFormatSchema,
  html: CampaignHtml,
  id: AbVariantIdSchema,
  markdown: Schema.NullOr(CampaignMarkdown),
}) {}

/** Full variant record returned on `Campaign.abTest`. */
export class CampaignAbVariant extends Schema.Class<CampaignAbVariant>(
  "CampaignAbVariant"
)({
  document: Schema.NullOr(TemplateDocument),
  format: Schema.NullOr(CampaignFormatSchema),
  html: Schema.NullOr(CampaignHtml),
  id: AbVariantIdSchema,
  markdown: Schema.NullOr(CampaignMarkdown),
  preheader: Schema.NullOr(CampaignPreheader),
  subject: CampaignSubject,
}) {}

/** Lightweight A/B test configuration returned on `CampaignSummary` and persisted in `campaigns.ab_test_json`. */
export class CampaignAbTestSummary extends Schema.Class<CampaignAbTestSummary>(
  "CampaignAbTestSummary"
)(
  Schema.Struct({
    axis: AbTestAxisSchema,
    evaluationWindowHours: AbEvaluationWindowHours,
    samplePercent: AbSamplePercent,
    variants: Schema.Array(CampaignAbVariantSummary).check(
      Schema.makeFilter(hasOrderedVariantIds, {
        message: "Include 2 or 3 variants ordered A, B (and optionally C).",
      })
    ),
    winningMetric: AbTestWinningMetricSchema,
  })
) {}

/** Full A/B test configuration returned on `Campaign` (including variant content when `axis === "content"`). */
export class CampaignAbTest extends Schema.Class<CampaignAbTest>(
  "CampaignAbTest"
)(
  Schema.Struct({
    axis: AbTestAxisSchema,
    evaluationWindowHours: AbEvaluationWindowHours,
    samplePercent: AbSamplePercent,
    variants: Schema.Array(CampaignAbVariant).check(
      Schema.makeFilter(hasOrderedVariantIds, {
        message: "Include 2 or 3 variants ordered A, B (and optionally C).",
      })
    ),
    winningMetric: AbTestWinningMetricSchema,
  })
) {}

/** Live A/B test execution state returned on `CampaignSummary` and `Campaign` once sending begins. */
export class CampaignAbState extends Schema.Class<CampaignAbState>(
  "CampaignAbState"
)({
  evaluationAt: Schema.NullOr(Schema.DateTimeUtc),
  holdoutCount: Count,
  phase: AbTestPhaseSchema,
  testCount: Count,
  winnerSelectedAt: Schema.NullOr(Schema.DateTimeUtc),
  winnerSelectedBy: Schema.NullOr(AbTestWinnerSelectionSchema),
  winnerVariantId: Schema.NullOr(AbVariantIdSchema),
}) {}

const CampaignAbVariantInput = Schema.Struct({
  document: Schema.optionalKey(Schema.NullOr(TemplateDocument)),
  format: Schema.optionalKey(Schema.NullOr(CampaignFormatSchema)),
  html: Schema.optionalKey(Schema.NullOr(CampaignHtml)),
  id: AbVariantIdSchema,
  markdown: Schema.optionalKey(Schema.NullOr(CampaignMarkdown)),
  preheader: Schema.optionalKey(Schema.NullOr(CampaignPreheader)),
  subject: CampaignSubject,
});

const variantMatchesAxis = (
  axis: AbTestAxis,
  variant: typeof CampaignAbVariantInput.Type
) => {
  const hasContent =
    (variant.format !== undefined && variant.format !== null) ||
    (variant.document !== undefined && variant.document !== null) ||
    (variant.markdown !== undefined && variant.markdown !== null) ||
    (variant.html !== undefined && variant.html !== null);

  if (axis === "subject_preheader") {
    return !hasContent;
  }

  const format = variant.format ?? "html";

  return (
    matchesCampaignFormatSources({
      document: variant.document,
      format,
      html: variant.html,
      markdown: variant.markdown,
    }) &&
    withinCampaignVisualBudget({
      document: variant.document,
      format,
      html: variant.html,
    }) &&
    withinCampaignMarkdownBudget({
      format,
      markdown: variant.markdown,
    })
  );
};

/** Input schema accepted when creating or updating a Campaign draft with an A/B test. */
export const CampaignAbTestInput = Schema.Struct({
  axis: AbTestAxisSchema,
  evaluationWindowHours: Schema.optionalKey(AbEvaluationWindowHours),
  samplePercent: Schema.optionalKey(AbSamplePercent),
  variants: Schema.Array(CampaignAbVariantInput).check(
    Schema.makeFilter(hasOrderedVariantIds, {
      message: "Include 2 or 3 variants ordered A, B (and optionally C).",
    })
  ),
  winningMetric: Schema.optionalKey(AbTestWinningMetricSchema),
}).check(
  Schema.makeFilter(
    (input) =>
      input.variants.every((variant) =>
        variantMatchesAxis(input.axis, variant)
      ),
    {
      message:
        "Subject & preheader tests cannot include variant bodies; content tests require valid visual, Markdown, or HTML content for every variant.",
    }
  )
);

/** Payload for `POST /organizations/:organizationId/campaigns/:campaignId/ab-winner`. */
export const PickAbWinnerInput = Schema.Struct({
  variantId: AbVariantIdSchema,
});

/** Per-variant delivery and Verified Human CTR metrics returned in `CampaignReport.abTest`. */
export class CampaignAbVariantReport extends Schema.Class<CampaignAbVariantReport>(
  "CampaignAbVariantReport"
)({
  bounced: Count,
  complained: Count,
  delivered: Count,
  failed: Count,
  hardBounced: Count,
  humanClicked: Count,
  rawClicked: Count,
  sent: Count,
  softBounced: Count,
  subject: CampaignSubject,
  unsubscribed: Count,
  variantId: AbVariantIdSchema,
  verifiedHumanCtr: Schema.Finite,
}) {}

/** Holdout delivery and engagement summary returned in `CampaignReport.abTest`. */
export class CampaignAbHoldoutReport extends Schema.Class<CampaignAbHoldoutReport>(
  "CampaignAbHoldoutReport"
)({
  bounced: Count,
  complained: Count,
  delivered: Count,
  failed: Count,
  hardBounced: Count,
  humanClicked: Count,
  rawClicked: Count,
  sent: Count,
  softBounced: Count,
  total: Count,
  unsubscribed: Count,
  verifiedHumanCtr: Schema.Finite,
}) {}

/** Durable A/B comparison metrics persisted in `campaigns.ab_summary_json` and returned on `CampaignReport`. */
export class CampaignAbReport extends Schema.Class<CampaignAbReport>(
  "CampaignAbReport"
)({
  axis: AbTestAxisSchema,
  evaluationAt: Schema.NullOr(Schema.DateTimeUtc),
  evaluationWindowHours: AbEvaluationWindowHours,
  holdout: CampaignAbHoldoutReport,
  phase: AbTestPhaseSchema,
  samplePercent: AbSamplePercent,
  testCount: Count,
  variants: Schema.Array(CampaignAbVariantReport),
  winnerSelectedAt: Schema.NullOr(Schema.DateTimeUtc),
  winnerSelectedBy: Schema.NullOr(AbTestWinnerSelectionSchema),
  winnerVariantId: Schema.NullOr(AbVariantIdSchema),
  winningMetric: AbTestWinningMetricSchema,
}) {}

/** Durable snapshot stored in `campaigns.ab_summary_json` so reports survive recipient retention pruning. */
export class StoredAbSummary extends Schema.Class<StoredAbSummary>(
  "StoredAbSummary"
)({
  holdout: CampaignAbHoldoutReport,
  variants: Schema.Array(CampaignAbVariantReport),
}) {}

/** Minimum total eligible recipients required so every variant gets >= 1 test recipient and >= 1 holdout remains. */
export const minimumRecipientsForAbTest = (
  samplePercent: number,
  variantCount: number
) => {
  const safePercent = Math.max(AB_TEST_MIN_SAMPLE_PERCENT, samplePercent);
  const safeVariants = Math.max(AB_TEST_MIN_VARIANTS, variantCount);

  return Math.max(
    AB_TEST_MIN_RECIPIENTS,
    Math.ceil((100 * safeVariants) / safePercent)
  );
};

/**
 * Computes exact, reconciled per-variant and holdout recipient counts for an
 * A/B test slice (`perVariant * variantCount + holdoutCount === totalRecipients`).
 */
export const computeAbTestSplit = (
  totalRecipients: number,
  samplePercent: number,
  variantCount: number
) => {
  const minimumRecipients = minimumRecipientsForAbTest(
    samplePercent,
    variantCount
  );

  if (totalRecipients < minimumRecipients) {
    return {
      holdoutCount: 0,
      minimumRecipients,
      perVariant: 0,
      testTotal: 0,
      valid: false as const,
    };
  }

  const perVariant = Math.floor(
    (totalRecipients * samplePercent) / (100 * variantCount)
  );

  const testTotal = perVariant * variantCount;
  const holdoutCount = totalRecipients - testTotal;

  if (perVariant < 1 || holdoutCount < 1) {
    return {
      holdoutCount: 0,
      minimumRecipients,
      perVariant: 0,
      testTotal: 0,
      valid: false as const,
    };
  }

  return {
    holdoutCount,
    minimumRecipients,
    perVariant,
    testTotal,
    valid: true as const,
  };
};

/** Metrics used by `selectAbTestWinner` for exact deterministic tie-breaking. */
export interface AbVariantTieBreakStats {
  readonly bounced: number;
  readonly complained: number;
  readonly delivered: number;
  readonly humanClicked: number;
  readonly sent: number;
  readonly syncBounced: number;
  readonly variantId: AbVariantId;
}

const variantOrderIndex = (id: AbVariantId) => ORDERED_VARIANT_IDS.indexOf(id);

interface AbVariantCtrStats {
  readonly delivered: number;
  readonly humanClicked: number;
  readonly variantId: AbVariantId;
}

const compareByCtrDesc = (
  left: Pick<AbVariantCtrStats, "delivered" | "humanClicked">,
  right: Pick<AbVariantCtrStats, "delivered" | "humanClicked">
) => {
  const leftHasDelivered = left.delivered > 0;
  const rightHasDelivered = right.delivered > 0;

  if (leftHasDelivered && rightHasDelivered) {
    const leftCtr = BigInt(left.humanClicked) * BigInt(right.delivered);
    const rightCtr = BigInt(right.humanClicked) * BigInt(left.delivered);

    if (leftCtr !== rightCtr) {
      return leftCtr > rightCtr ? (-1 as const) : (1 as const);
    }

    return 0 as const;
  }

  if (leftHasDelivered && left.humanClicked > 0) {
    return -1 as const;
  }

  if (rightHasDelivered && right.humanClicked > 0) {
    return 1 as const;
  }

  return 0 as const;
};

const compareByBadRateAsc = (
  left: AbVariantTieBreakStats,
  right: AbVariantTieBreakStats
) => {
  const leftAttempted = left.sent + left.syncBounced;
  const rightAttempted = right.sent + right.syncBounced;

  if (leftAttempted === 0 || rightAttempted === 0) {
    if (leftAttempted !== rightAttempted) {
      return leftAttempted > rightAttempted ? (-1 as const) : (1 as const);
    }

    return 0 as const;
  }

  const leftBad = left.bounced + left.complained;
  const rightBad = right.bounced + right.complained;
  const leftBadRate = BigInt(leftBad) * BigInt(rightAttempted);
  const rightBadRate = BigInt(rightBad) * BigInt(leftAttempted);

  if (leftBadRate !== rightBadRate) {
    return leftBadRate < rightBadRate ? (-1 as const) : (1 as const);
  }

  return 0 as const;
};

const compareVariantStatsDesc = (
  left: AbVariantTieBreakStats,
  right: AbVariantTieBreakStats
) => {
  const ctrDelta = compareByCtrDesc(left, right);

  if (ctrDelta !== 0) {
    return ctrDelta;
  }

  if (left.humanClicked !== right.humanClicked) {
    return left.humanClicked > right.humanClicked
      ? (-1 as const)
      : (1 as const);
  }

  const leftHasDelivered = left.delivered > 0;
  const rightHasDelivered = right.delivered > 0;

  if (leftHasDelivered !== rightHasDelivered) {
    return leftHasDelivered ? (-1 as const) : (1 as const);
  }

  const badRateDelta = compareByBadRateAsc(left, right);

  if (badRateDelta !== 0) {
    return badRateDelta;
  }

  const orderDelta =
    variantOrderIndex(left.variantId) - variantOrderIndex(right.variantId);

  if (orderDelta !== 0) {
    return orderDelta < 0 ? (-1 as const) : (1 as const);
  }

  return 0 as const;
};

const variantStatsOrder = Order.make<AbVariantTieBreakStats>(
  compareVariantStatsDesc
);

/**
 * Picks the winning variant using deterministic tie-breaking:
 * 1. Highest Verified Human CTR (`humanClicked / delivered`)
 * 2. Highest Verified Human Click count
 * 3. Lowest combined bounce + complaint rate
 * 4. Variant order (`A` < `B` < `C`)
 */
export const selectAbTestWinner = (
  variants: readonly AbVariantTieBreakStats[]
) => {
  if (variants.length === 0) {
    return "A" as const satisfies AbVariantId;
  }

  const [best] = Arr.sort(variants, variantStatsOrder);

  return (best?.variantId ?? "A") satisfies AbVariantId;
};

const compareVariantCtrStatsDesc = (
  left: AbVariantCtrStats,
  right: AbVariantCtrStats
) => {
  const ctrDelta = compareByCtrDesc(left, right);

  if (ctrDelta !== 0) {
    return ctrDelta;
  }

  if (left.humanClicked !== right.humanClicked) {
    return left.humanClicked > right.humanClicked
      ? (-1 as const)
      : (1 as const);
  }

  const leftHasDelivered = left.delivered > 0;
  const rightHasDelivered = right.delivered > 0;

  if (leftHasDelivered !== rightHasDelivered) {
    return leftHasDelivered ? (-1 as const) : (1 as const);
  }

  if (left.delivered !== right.delivered) {
    return left.delivered > right.delivered ? (-1 as const) : (1 as const);
  }

  const orderDelta =
    variantOrderIndex(left.variantId) - variantOrderIndex(right.variantId);

  if (orderDelta !== 0) {
    return orderDelta < 0 ? (-1 as const) : (1 as const);
  }

  return 0 as const;
};

const variantCtrStatsOrder = Order.make<AbVariantCtrStats>(
  compareVariantCtrStatsDesc
);

const normalizeNonNegativeInt = (value: number) =>
  Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;

/** Classifies per-variant sample size power for A/B click-rate tests. */
export const assessAbTestSamplePower = (perVariant: number) => {
  const safePerVariant = normalizeNonNegativeInt(perVariant);

  if (safePerVariant < AB_TEST_VERY_LOW_PER_VARIANT) {
    return {
      level: "very_low" as const,
      perVariant: safePerVariant,
    };
  }

  if (safePerVariant < AB_TEST_RECOMMENDED_PER_VARIANT) {
    return {
      level: "low" as const,
      perVariant: safePerVariant,
    };
  }

  return {
    level: "adequate" as const,
    perVariant: safePerVariant,
  };
};

/**
 * Evaluates whether the top two variants by Verified Human CTR are separated
 * beyond typical random noise via a two-sided two-proportion z-test (alpha = 0.05).
 */
export const assessAbTestResultConfidence = (
  variants: readonly AbVariantCtrStats[]
) => {
  if (variants.length < AB_TEST_MIN_VARIANTS) {
    return {
      clickDelta: 0,
      level: "insufficient_data" as const,
      minVariantDelivered: 0,
      zScore: 0,
    };
  }

  const normalized = variants.map((variant) => {
    const delivered = normalizeNonNegativeInt(variant.delivered);

    const humanClicked = Math.min(
      delivered,
      normalizeNonNegativeInt(variant.humanClicked)
    );

    return {
      delivered,
      humanClicked,
      variantId: variant.variantId,
    };
  });

  const [first, second] = Arr.sort(normalized, variantCtrStatsOrder);

  if (first === undefined || second === undefined) {
    return {
      clickDelta: 0,
      level: "insufficient_data" as const,
      minVariantDelivered: 0,
      zScore: 0,
    };
  }

  const n1 = first.delivered;
  const n2 = second.delivered;
  const c1 = first.humanClicked;
  const c2 = second.humanClicked;
  const minVariantDelivered = Math.min(n1, n2);
  const clickDelta = Math.abs(c1 - c2);

  if (minVariantDelivered <= 0 || c1 + c2 === 0) {
    return {
      clickDelta,
      level: "insufficient_data" as const,
      minVariantDelivered,
      zScore: 0,
    };
  }

  const p1 = c1 / n1;
  const p2 = c2 / n2;
  const pBar = (c1 + c2) / (n1 + n2);
  const variance = pBar * (1 - pBar) * (1 / n1 + 1 / n2);
  const se = variance > 0 ? Math.sqrt(variance) : 0;

  if (se === 0) {
    return {
      clickDelta,
      level: "likely_noise" as const,
      minVariantDelivered,
      zScore: 0,
    };
  }

  const zScore = Math.abs(p1 - p2) / se;

  if (
    zScore < AB_TEST_Z_CRITICAL_95 ||
    minVariantDelivered < AB_TEST_VERY_LOW_PER_VARIANT
  ) {
    return {
      clickDelta,
      level: "likely_noise" as const,
      minVariantDelivered,
      zScore,
    };
  }

  return {
    clickDelta,
    level: "statistically_meaningful" as const,
    minVariantDelivered,
    zScore,
  };
};

/** Computes a rounded `0..1` Verified Human CTR fraction (4 decimal places). */
export const computeVerifiedHumanCtr = (
  humanClicked: number,
  delivered: number
) => {
  if (delivered <= 0 || humanClicked <= 0) {
    return 0;
  }

  return Math.min(1, Math.round((humanClicked / delivered) * 10_000) / 10_000);
};

/** Derives the current A/B test lifecycle phase from persisted Campaign fields. */
export const deriveAbTestPhase = (input: {
  readonly evaluationAt: unknown;
  readonly recipientsFailed: number;
  readonly recipientsSent: number;
  readonly status: string;
  readonly testCount: number;
  readonly winnerVariantId: AbVariantId | null;
}) => {
  if (input.status === "sent") {
    return "completed" as const satisfies AbTestPhase;
  }

  if (input.status === "paused" || input.status === "cancelled") {
    return "halted" as const satisfies AbTestPhase;
  }

  if (input.winnerVariantId !== null) {
    return "sending_holdout" as const satisfies AbTestPhase;
  }

  if (
    input.evaluationAt !== null ||
    (input.testCount > 0 &&
      input.recipientsSent + input.recipientsFailed >= input.testCount)
  ) {
    return "awaiting_winner" as const satisfies AbTestPhase;
  }

  return "testing" as const satisfies AbTestPhase;
};
