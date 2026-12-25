import { DateTime, Duration, Schema } from "effect";

/** Non-negative integer count used across billing usage and limits. */
export const NonNegativeInt = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0)
);

/** Positive integer allowance or limit used across billing schemas. */
export const PositiveInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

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

const PRO_INCLUDED_ORGANIZATIONS = 1;

const SCALE_INCLUDED_ORGANIZATIONS = 1;

const AGENCY_INCLUDED_ORGANIZATIONS = 5;

const PRO_MONTHLY_SEND_LIMIT = 1_000_000;

const DEFAULT_BETA_MONTHLY_SEND_LIMIT = 1_000_000;

const SCALE_MONTHLY_SEND_LIMIT = 10_000_000;

const AGENCY_PER_ORG_MONTHLY_SEND_LIMIT = 1_000_000;

const AGENCY_POOL_MONTHLY_SEND_LIMIT = 10_000_000;

const EXTRA_VOLUME_BLOCK_SENDS = 10_000_000;

const SOFT_BUFFER_NUMERATOR = 11;

const SOFT_BUFFER_DENOMINATOR = 10;

const USAGE_ALERT_THRESHOLDS = [80, 100] as const;

/** Percentage thresholds at which hosted owners receive a once-per-period send-volume alert. */
export type UsageAlertThreshold = (typeof USAGE_ALERT_THRESHOLDS)[number];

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

/** Total Organizations allowed under a Billing Account's Plan, status, and add-ons. */
export const organizationLimitFor = (
  plan: Plan,
  extraOrganizations: number,
  status?: BillingStatus
) => {
  const planLimit =
    includedOrganizationsForPlan(plan) +
    (plan === "agency" ? extraOrganizations : 0);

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

  if (account.plan === "pro") {
    return PRO_MONTHLY_SEND_LIMIT;
  }

  const base =
    account.plan === "scale"
      ? SCALE_MONTHLY_SEND_LIMIT
      : AGENCY_POOL_MONTHLY_SEND_LIMIT;

  return base + account.extraVolumeBlocks * EXTRA_VOLUME_BLOCK_SENDS;
};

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

/**
 * Request payload for starting a hosted Plan checkout session.
 * Add-ons (`extraOrganizations`, `extraVolumeBlocks`) are applied after
 * checkout through `PUT /billing/plan`, so checkout only accepts `0` or omitted.
 */
export const CreateBillingCheckoutInput = Schema.Struct({
  billingInterval: BillingIntervalSchema,
  extraOrganizations: Schema.optionalKey(Schema.Literal(0)),
  extraVolumeBlocks: Schema.optionalKey(Schema.Literal(0)),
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
