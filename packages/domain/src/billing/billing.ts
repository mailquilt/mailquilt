import { DateTime, Duration, Schema } from "effect";

import { noNulCharacters } from "../shared/no-nul-characters.ts";

/** Non-negative integer count used across billing usage and limits. */
export const NonNegativeInt = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0)
);

/** Positive integer allowance or limit used across billing schemas. */
export const PositiveInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

/** Supported hosted Merchant of Record billing providers (ADR 0028). */
export const BillingProviderKindSchema = Schema.Literals(["creem"]);

export type BillingProviderKind = typeof BillingProviderKindSchema.Type;

/** Public hosted Mailquilt Cloud Plans (`docs/product.md`, ADR 0028). */
export const PlanSchema = Schema.Literals([
  "starter",
  "pro",
  "scale",
  "agency",
]);

export type Plan = typeof PlanSchema.Type;

/** Hosted Plan billing cadence (annual includes 2 months free). */
export const BillingIntervalSchema = Schema.Literals(["monthly", "annual"]);

export type BillingInterval = typeof BillingIntervalSchema.Type;

/** Lifecycle state of a hosted Billing Account (ADR 0028). */
export const BillingStatusSchema = Schema.Literals([
  "trialing",
  "beta",
  "active",
  "past_due",
  "read_only",
]);

export type BillingStatus = typeof BillingStatusSchema.Type;

/** Length of the cardless hosted free trial in days. */
export const TRIAL_DURATION_DAYS = 14;

/** Length of the one-time hosted trial extension in days. */
export const TRIAL_EXTENSION_DAYS = 7;

const TRIAL_MONTHLY_SEND_LIMIT = 10_000;

const TRIAL_ORGANIZATION_LIMIT = 2;

/** Length of the `past_due` payment-failure grace window in days (sending preserved). */
export const PAST_DUE_GRACE_DAYS = 7;

/** Length of the `read_only` export window in days before permanent Organization deletion. */
export const READ_ONLY_RETENTION_DAYS = 30;

const READ_ONLY_REMINDER_DAYS = [1, 23, 29] as const;

export type ReadOnlyReminderDay = (typeof READ_ONLY_REMINDER_DAYS)[number];

const STARTER_INCLUDED_ORGANIZATIONS = 1;

const PRO_INCLUDED_ORGANIZATIONS = 2;

const SCALE_INCLUDED_ORGANIZATIONS = 3;

const AGENCY_INCLUDED_ORGANIZATIONS = 5;

const STARTER_MONTHLY_SEND_LIMIT = 100_000;

const PRO_MONTHLY_SEND_LIMIT = 1_000_000;

const DEFAULT_BETA_MONTHLY_SEND_LIMIT = 1_000_000;

const SCALE_MONTHLY_SEND_LIMIT = 10_000_000;

const AGENCY_POOL_MONTHLY_SEND_LIMIT = 5_000_000;

const EXTRA_BURST_BLOCK_SENDS = 1_000_000;

const EXTRA_VOLUME_BLOCK_SENDS = 10_000_000;

/** Monthly send capacity above which one-time high-volume account verification is required. */
export const HIGH_VOLUME_VERIFICATION_THRESHOLD = 10_000_000;

const SOFT_BUFFER_NUMERATOR = 11;

const SOFT_BUFFER_DENOMINATOR = 10;

const USAGE_ALERT_THRESHOLDS = [80, 100] as const;

/** Percentage thresholds at which hosted owners receive a once-per-period send-volume alert. */
export type UsageAlertThreshold = (typeof USAGE_ALERT_THRESHOLDS)[number];

const MAX_EXTRA_ORGANIZATIONS = 1000;

const MAX_EXTRA_BURST_BLOCKS = 100;

const MAX_EXTRA_VOLUME_BLOCKS = 100;

const MAX_BETA_MONTHLY_LIMIT = 1_000_000_000;

/** Maximum allowed per-Organization monthly soft or hard send quota. */
export const MAX_ORGANIZATION_SEND_QUOTA = 1_000_000_000;

/** Valid per-Organization monthly soft alert threshold or hard send cap. */
export const OrganizationMonthlySendQuota = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(1, {
    message: "Monthly send quota must be at least 1.",
  }),
  Schema.isLessThanOrEqualTo(MAX_ORGANIZATION_SEND_QUOTA, {
    message: `Monthly send quota must be at most ${MAX_ORGANIZATION_SEND_QUOTA.toLocaleString("en-US")}.`,
  })
);

/** Request payload for updating an Organization's optional per-Organization monthly soft/hard send quotas. */
export const SetOrganizationSendQuotaInput = Schema.Struct({
  monthlyHardSendQuota: Schema.NullOr(OrganizationMonthlySendQuota),
  monthlySoftSendQuota: Schema.NullOr(OrganizationMonthlySendQuota),
}).check(
  Schema.makeFilter(
    (input) =>
      input.monthlySoftSendQuota === null ||
      input.monthlyHardSendQuota === null ||
      input.monthlySoftSendQuota <= input.monthlyHardSendQuota,
    {
      message:
        "Soft alert threshold must be less than or equal to the hard send cap.",
    }
  )
);

/** Whether an Organization's current-period sent count has reached its optional monthly soft alert threshold. */
export const hasReachedSoftSendQuota = (
  sentCount: number,
  monthlySoftSendQuota: number | null
) => monthlySoftSendQuota !== null && sentCount >= monthlySoftSendQuota;

/** Valid count of extra Organizations above a Plan's included Organization count. */
export const ExtraOrganizations = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0, {
    message: "Extra organizations cannot be negative.",
  }),
  Schema.isLessThanOrEqualTo(MAX_EXTRA_ORGANIZATIONS, {
    message: `Use at most ${MAX_EXTRA_ORGANIZATIONS} extra organizations.`,
  })
);

/** Valid count of extra +1M/mo burst send-volume packs on Pro and Agency Plans. */
export const ExtraBurstBlocks = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0, {
    message: "Extra burst packs cannot be negative.",
  }),
  Schema.isLessThanOrEqualTo(MAX_EXTRA_BURST_BLOCKS, {
    message: `Use at most ${MAX_EXTRA_BURST_BLOCKS} extra 1M burst packs.`,
  })
);

/** Valid count of extra +10M/mo send-volume blocks on Scale and Agency Plans. */
export const ExtraVolumeBlocks = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0, {
    message: "Extra volume blocks cannot be negative.",
  }),
  Schema.isLessThanOrEqualTo(MAX_EXTRA_VOLUME_BLOCKS, {
    message: `Use at most ${MAX_EXTRA_VOLUME_BLOCKS} extra volume blocks.`,
  })
);

/** Valid monthly send cap for a comped `beta` Billing Account. */
export const BetaMonthlyLimit = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(1, {
    message: "Beta monthly limit must be at least 1.",
  }),
  Schema.isLessThanOrEqualTo(MAX_BETA_MONTHLY_LIMIT, {
    message: `Beta monthly limit must be at most ${MAX_BETA_MONTHLY_LIMIT}.`,
  })
);

/** Whether `plan` allows purchasing extra Organizations (+$15/mo or +$150/yr each). */
export const planSupportsExtraOrganizations = (plan: Plan) =>
  plan === "pro" || plan === "scale" || plan === "agency";

/** Whether `plan` allows purchasing +1M/mo burst packs (+$25/mo or +$250/yr each). */
export const planSupportsExtraBurstBlocks = (plan: Plan) =>
  plan === "pro" || plan === "agency";

/** Whether `plan` allows purchasing +10M/mo capacity blocks (+$150/mo or +$1,500/yr each). */
export const planSupportsExtraVolumeBlocks = (plan: Plan) =>
  plan === "scale" || plan === "agency";

/** Base Organizations included on `plan` before `extraOrganizations`. */
export const includedOrganizationsForPlan = (plan: Plan) => {
  if (plan === "agency") {
    return AGENCY_INCLUDED_ORGANIZATIONS;
  }

  if (plan === "scale") {
    return SCALE_INCLUDED_ORGANIZATIONS;
  }

  if (plan === "pro") {
    return PRO_INCLUDED_ORGANIZATIONS;
  }

  return STARTER_INCLUDED_ORGANIZATIONS;
};

/** Total Organizations allowed under a Billing Account's Plan, status, and add-ons. */
export const organizationLimitFor = (
  plan: Plan,
  extraOrganizations: number,
  status?: BillingStatus
) => {
  const planLimit =
    includedOrganizationsForPlan(plan) +
    (planSupportsExtraOrganizations(plan) ? extraOrganizations : 0);

  return status === "trialing" || status === "beta"
    ? Math.max(TRIAL_ORGANIZATION_LIMIT, planLimit)
    : planLimit;
};

/**
 * Number of Organizations that remain read-only after a fresh base-plan
 * checkout (which resets `extraOrganizations` to `0`) for `plan`.
 */
export const excessOrganizationsAfterCheckout = (
  plan: Plan,
  organizationCount: number
) => Math.max(0, organizationCount - includedOrganizationsForPlan(plan));

/** Effective combined monthly send limit for a Billing Account (`beta` defaults to 1M/mo when unset). */
export const monthlySendLimitFor = (account: {
  readonly betaMonthlyLimit: number | null;
  readonly extraBurstBlocks?: number | undefined;
  readonly extraVolumeBlocks: number;
  readonly plan: Plan;
  readonly status: BillingStatus;
}) => {
  if (account.status === "trialing") {
    return TRIAL_MONTHLY_SEND_LIMIT;
  }

  if (account.status === "beta") {
    return account.betaMonthlyLimit ?? DEFAULT_BETA_MONTHLY_SEND_LIMIT;
  }

  if (account.plan === "starter") {
    return STARTER_MONTHLY_SEND_LIMIT;
  }

  const burstBlocks = account.extraBurstBlocks ?? 0;

  if (account.plan === "pro") {
    return PRO_MONTHLY_SEND_LIMIT + burstBlocks * EXTRA_BURST_BLOCK_SENDS;
  }

  if (account.plan === "scale") {
    return (
      SCALE_MONTHLY_SEND_LIMIT +
      account.extraVolumeBlocks * EXTRA_VOLUME_BLOCK_SENDS
    );
  }

  return (
    AGENCY_POOL_MONTHLY_SEND_LIMIT +
    burstBlocks * EXTRA_BURST_BLOCK_SENDS +
    account.extraVolumeBlocks * EXTRA_VOLUME_BLOCK_SENDS
  );
};

/** Whether the resulting paid monthly send allowance crosses the >10M/month verification gate. */
export const requiresHighVolumeVerification = (input: {
  readonly extraBurstBlocks: number;
  readonly extraVolumeBlocks: number;
  readonly plan: Plan;
}) =>
  monthlySendLimitFor({
    betaMonthlyLimit: null,
    extraBurstBlocks: input.extraBurstBlocks,
    extraVolumeBlocks: input.extraVolumeBlocks,
    plan: input.plan,
    status: "active",
  }) > HIGH_VOLUME_VERIFICATION_THRESHOLD;

/** 110% soft-buffer send ceiling granted to Transactional Messages and active Automations. */
export const softBufferLimitFor = (allowance: number) =>
  Math.floor((allowance * SOFT_BUFFER_NUMERATOR) / SOFT_BUFFER_DENOMINATOR);

/** Exact integer comparison checking whether `sentCount` has reached the 80% or 100% alert threshold. */
export const hasReachedUsageThreshold = (
  sentCount: number,
  allowance: number,
  threshold: UsageAlertThreshold
) => {
  if (threshold === 100) {
    return sentCount >= allowance;
  }

  return sentCount * 5 >= allowance * 4;
};

/**
 * Resolves the active send-volume metering period `[periodStart, periodEnd)`
 * for a hosted Billing Account at `now`:
 * - `trialing`: spans the entire 14-day trial (`[createdAt, trialEndsAt]`) so
 *   the 10,000-send cap applies across the full trial even when it crosses a
 *   calendar month boundary.
 * - all other statuses (`beta`, `active`, `past_due`, `read_only`): spans the
 *   current UTC calendar month `[YYYY-MM-01T00:00:00Z, next-YYYY-MM-01T00:00:00Z)`.
 */
export const billingUsagePeriodFor = (
  account: {
    readonly createdAt: Date;
    readonly status: BillingStatus;
    readonly trialEndsAt: Date | null;
  },
  now: DateTime.Utc
) => {
  if (account.status === "trialing") {
    const periodStart = account.createdAt;

    const periodEnd =
      account.trialEndsAt !== null &&
      account.trialEndsAt.getTime() > periodStart.getTime()
        ? account.trialEndsAt
        : DateTime.toDateUtc(
            DateTime.addDuration(
              DateTime.fromDateUnsafe(periodStart),
              Duration.days(TRIAL_DURATION_DAYS)
            )
          );

    return { periodEnd, periodStart };
  }

  const nowDate = DateTime.toDateUtc(now);
  const year = nowDate.getUTCFullYear();
  const month = nowDate.getUTCMonth();

  return {
    periodEnd: new Date(Date.UTC(year, month + 1, 1, 0, 0, 0, 0)),
    periodStart: new Date(Date.UTC(year, month, 1, 0, 0, 0, 0)),
  };
};

/** Effective per-Organization monthly send cap (`null` across all hosted Plans; Organizations share the Billing Account pool). */
export const perOrganizationMonthlySendLimitFor = (_account: {
  readonly betaMonthlyLimit: number | null;
  readonly extraBurstBlocks?: number | undefined;
  readonly extraVolumeBlocks: number;
  readonly plan: Plan;
  readonly status: BillingStatus;
}) => null;

/**
 * Request payload for starting a hosted Plan checkout session.
 * Add-ons (`extraOrganizations`, `extraBurstBlocks`, `extraVolumeBlocks`) are
 * applied after checkout through `PUT /billing/plan`, so checkout only accepts
 * `0` or omitted.
 */
export const CreateBillingCheckoutInput = Schema.Struct({
  billingInterval: BillingIntervalSchema,
  extraBurstBlocks: Schema.optionalKey(Schema.Literal(0)),
  extraOrganizations: Schema.optionalKey(Schema.Literal(0)),
  extraVolumeBlocks: Schema.optionalKey(Schema.Literal(0)),
  plan: PlanSchema,
});

/** Request payload for updating an active hosted Plan or add-on quantities. */
export const UpdateBillingPlanInput = Schema.Struct({
  billingInterval: BillingIntervalSchema,
  expectedUpdatedAt: Schema.optionalKey(Schema.DateTimeUtc),
  extraBurstBlocks: Schema.optionalKey(ExtraBurstBlocks),
  extraOrganizations: ExtraOrganizations,
  extraVolumeBlocks: ExtraVolumeBlocks,
  plan: PlanSchema,
});

/** Request payload for an instance admin toggling `beta` status on a Billing Account. */
export const SetBillingAccountBetaInput = Schema.Struct({
  betaMonthlyLimit: Schema.NullOr(BetaMonthlyLimit),
  enabled: Schema.Boolean,
});

/** Context where a hosted owner submitted voluntary billing feedback. */
export const BillingFeedbackContextSchema = Schema.Literals([
  "trial_expired",
  "pre_cancel",
]);

export type BillingFeedbackContext = typeof BillingFeedbackContextSchema.Type;

/** Structured reason selected when submitting hosted billing feedback. */
export const BillingFeedbackReasonSchema = Schema.Literals([
  "provider_dns_friction",
  "pricing",
  "missing_feature",
  "just_evaluating",
  "switched_tool",
  "volume_paused",
]);

export type BillingFeedbackReason = typeof BillingFeedbackReasonSchema.Type;

const MAX_BILLING_FEEDBACK_NOTE_LENGTH = 500;

/** Optional trimmed feedback note attached to hosted billing feedback. */
export const BillingFeedbackNoteSchema = Schema.Trim.check(
  Schema.isMaxLength(MAX_BILLING_FEEDBACK_NOTE_LENGTH, {
    message: `Keep feedback notes to ${MAX_BILLING_FEEDBACK_NOTE_LENGTH} characters or fewer.`,
  }),
  noNulCharacters
);

/** Request payload for submitting voluntary hosted trial-expiry or pre-cancel feedback. */
export const SubmitBillingFeedbackPayload = Schema.Struct({
  context: BillingFeedbackContextSchema,
  note: Schema.optionalKey(Schema.NullOr(BillingFeedbackNoteSchema)),
  reasonCode: BillingFeedbackReasonSchema,
});

/** Request payload for an instance admin toggling `high_volume_verified_at` (>10M/mo gate). */
export const SetBillingAccountHighVolumeVerificationInput = Schema.Struct({
  verified: Schema.Boolean,
});
