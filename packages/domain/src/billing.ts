import { Schema } from "effect";

/** Supported hosted Merchant of Record billing providers (ADR 0028). */
export const BillingProviderKindSchema = Schema.Literals(["creem"]);

export type BillingProviderKind = typeof BillingProviderKindSchema.Type;

/** Public hosted Mailquilt Cloud Plans (`docs/pricing-research.md`, ADR 0028). */
export const PlanSchema = Schema.Literals(["pro", "scale", "agency"]);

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

const TRIAL_MONTHLY_SEND_LIMIT = 10_000;

/** Length of the `past_due` payment-failure grace window in days (sending preserved). */
export const PAST_DUE_GRACE_DAYS = 7;

/** Length of the `read_only` export window in days before permanent Organization deletion. */
export const READ_ONLY_RETENTION_DAYS = 30;

const READ_ONLY_REMINDER_DAYS = [1, 23, 29] as const;

export type ReadOnlyReminderDay = (typeof READ_ONLY_REMINDER_DAYS)[number];

const PRO_INCLUDED_ORGANIZATIONS = 1;

const SCALE_INCLUDED_ORGANIZATIONS = 1;

const AGENCY_INCLUDED_ORGANIZATIONS = 5;

const PRO_MONTHLY_SEND_LIMIT = 1_000_000;

const SCALE_MONTHLY_SEND_LIMIT = 10_000_000;

const AGENCY_PER_ORG_MONTHLY_SEND_LIMIT = 1_000_000;

const AGENCY_POOL_MONTHLY_SEND_LIMIT = 10_000_000;

const EXTRA_VOLUME_BLOCK_SENDS = 10_000_000;

const MAX_EXTRA_ORGANIZATIONS = 1000;

const MAX_EXTRA_VOLUME_BLOCKS = 100;

const MAX_BETA_MONTHLY_LIMIT = 1_000_000_000;

/** Valid count of extra Organizations above the Agency 5-Org bundle. */
export const ExtraOrganizations = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0, {
    message: "Extra organizations cannot be negative.",
  }),
  Schema.isLessThanOrEqualTo(MAX_EXTRA_ORGANIZATIONS, {
    message: `Use at most ${MAX_EXTRA_ORGANIZATIONS} extra organizations.`,
  })
);

/** Valid count of extra 10M/mo send-volume blocks above the included 10M allowance. */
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

const includedOrganizationsForPlan = (plan: Plan) => {
  if (plan === "agency") {
    return AGENCY_INCLUDED_ORGANIZATIONS;
  }

  if (plan === "scale") {
    return SCALE_INCLUDED_ORGANIZATIONS;
  }

  return PRO_INCLUDED_ORGANIZATIONS;
};

/** Total Organizations allowed under a Billing Account's Plan and add-ons. */
export const organizationLimitFor = (plan: Plan, extraOrganizations: number) =>
  includedOrganizationsForPlan(plan) +
  (plan === "agency" ? extraOrganizations : 0);

/** Effective combined monthly send limit for a Billing Account (`null` means unlimited beta). */
export const monthlySendLimitFor = (account: {
  readonly betaMonthlyLimit: number | null;
  readonly extraVolumeBlocks: number;
  readonly plan: Plan;
  readonly status: BillingStatus;
}) => {
  if (account.status === "trialing") {
    return TRIAL_MONTHLY_SEND_LIMIT;
  }

  if (account.status === "beta") {
    return account.betaMonthlyLimit;
  }

  if (account.plan === "pro") {
    return PRO_MONTHLY_SEND_LIMIT;
  }

  const base =
    account.plan === "scale"
      ? SCALE_MONTHLY_SEND_LIMIT
      : AGENCY_POOL_MONTHLY_SEND_LIMIT;

  return base + account.extraVolumeBlocks * EXTRA_VOLUME_BLOCK_SENDS;
};

/** Effective per-Organization monthly send cap (`null` when governed solely by the combined pool). */
export const perOrganizationMonthlySendLimitFor = (account: {
  readonly betaMonthlyLimit: number | null;
  readonly extraVolumeBlocks: number;
  readonly plan: Plan;
  readonly status: BillingStatus;
}) => {
  if (account.status === "trialing" || account.status === "beta") {
    return null;
  }

  if (account.plan === "agency") {
    return AGENCY_PER_ORG_MONTHLY_SEND_LIMIT;
  }

  return null;
};

/** Request payload for starting a hosted Plan checkout session. */
export const CreateBillingCheckoutInput = Schema.Struct({
  billingInterval: BillingIntervalSchema,
  extraOrganizations: Schema.optionalKey(ExtraOrganizations),
  extraVolumeBlocks: Schema.optionalKey(ExtraVolumeBlocks),
  plan: PlanSchema,
});

/** Request payload for updating an active hosted Plan or add-on quantities. */
export const UpdateBillingPlanInput = Schema.Struct({
  billingInterval: BillingIntervalSchema,
  extraOrganizations: ExtraOrganizations,
  extraVolumeBlocks: ExtraVolumeBlocks,
  plan: PlanSchema,
});

/** Request payload for an instance admin toggling `beta` status on a Billing Account. */
export const SetBillingAccountBetaInput = Schema.Struct({
  betaMonthlyLimit: Schema.NullOr(BetaMonthlyLimit),
  enabled: Schema.Boolean,
});

/** Request payload for an instance admin toggling `high_volume_verified_at` (>10M/mo gate). */
export const SetBillingAccountHighVolumeVerificationInput = Schema.Struct({
  verified: Schema.Boolean,
});
