import {
  includedOrganizationsForPlan,
  planSupportsExtraBurstBlocks,
  planSupportsExtraOrganizations,
  planSupportsExtraVolumeBlocks,
} from "@repo/domain";
import type {
  BillingAccount,
  BillingInterval,
  BillingStatus,
  Organization,
  Plan,
} from "@repo/domain";
import { DateTime } from "effect";

import { formatCount } from "../audience/format.ts";

const MS_PER_DAY = 86_400_000;

/** Extra organization monthly and annual prices for Pro, Agency, and Scale (USD). */
export const EXTRA_ORG_PRICE = {
  annual: 150,
  monthly: 15,
} as const;

/** Extra 1M/month burst-pack monthly and annual prices for Pro and Agency (USD). */
export const EXTRA_BURST_BLOCK_PRICE = {
  annual: 250,
  monthly: 25,
} as const;

/** Extra 10M/month send-volume block monthly and annual prices for Scale and Agency (USD). */
export const EXTRA_VOLUME_BLOCK_PRICE = {
  annual: 1500,
  monthly: 150,
} as const;

export interface PlanDefinition {
  readonly annualDescription: string;
  readonly annualPrice: number;
  readonly id: Plan;
  readonly includedOrganizations: number;
  readonly includedSends: number;
  readonly monthlyDescription: string;
  readonly monthlyPrice: number;
  readonly name: string;
  readonly perOrganizationSends: number | null;
}

const STARTER_PLAN: PlanDefinition = {
  annualDescription:
    "1 organization, unlimited contacts & members, up to 100,000 emails/month",
  annualPrice: 190,
  id: "starter",
  includedOrganizations: 1,
  includedSends: 100_000,
  monthlyDescription:
    "1 organization, unlimited contacts & members, up to 100,000 emails/month",
  monthlyPrice: 19,
  name: "Starter",
  perOrganizationSends: null,
};

const PRO_PLAN: PlanDefinition = {
  annualDescription:
    "2 organizations (+$150/year each extra), up to 1,000,000 emails/month (+$250/year per 1M burst)",
  annualPrice: 490,
  id: "pro",
  includedOrganizations: 2,
  includedSends: 1_000_000,
  monthlyDescription:
    "2 organizations (+$15/month each extra), up to 1,000,000 emails/month (+$25/month per 1M burst)",
  monthlyPrice: 49,
  name: "Pro",
  perOrganizationSends: null,
};

const AGENCY_PLAN: PlanDefinition = {
  annualDescription:
    "5 isolated organizations (+$150/year each extra), 5,000,000 emails/month shared pool (+$250/1M or +$1,500/10M)",
  annualPrice: 1490,
  id: "agency",
  includedOrganizations: 5,
  includedSends: 5_000_000,
  monthlyDescription:
    "5 isolated organizations (+$15/month each extra), 5,000,000 emails/month shared pool (+$25/1M or +$150/10M)",
  monthlyPrice: 149,
  name: "Agency",
  perOrganizationSends: null,
};

const SCALE_PLAN: PlanDefinition = {
  annualDescription:
    "3 organizations (+$150/year each extra), priority throughput, up to 10,000,000 emails/month (+$1,500/year per 10M block)",
  annualPrice: 2490,
  id: "scale",
  includedOrganizations: 3,
  includedSends: 10_000_000,
  monthlyDescription:
    "3 organizations (+$15/month each extra), priority throughput, up to 10,000,000 emails/month (+$150/month per 10M block)",
  monthlyPrice: 249,
  name: "Scale",
  perOrganizationSends: null,
};

/** Public hosted Mailquilt Cloud Plans (ADR 0028). */
export const PLAN_DEFINITIONS: readonly PlanDefinition[] = [
  STARTER_PLAN,
  PRO_PLAN,
  AGENCY_PLAN,
  SCALE_PLAN,
];

const PLAN_BY_ID: Record<Plan, PlanDefinition> = {
  agency: AGENCY_PLAN,
  pro: PRO_PLAN,
  scale: SCALE_PLAN,
  starter: STARTER_PLAN,
};

const STATUS_LABELS: Record<BillingStatus, string> = {
  active: "Active",
  beta: "Beta",
  past_due: "Past due",
  read_only: "Read-only",
  trialing: "Trial",
};

/** Returns the static pricing and inclusion metadata for a hosted Plan. */
export const planDefinition = (plan: Plan) => PLAN_BY_ID[plan];

/** Whether `plan` can be selected in checkout for an account with `organizationCount` organizations. */
export const isPlanSelectableForCheckout = (
  plan: Plan,
  organizationCount: number
) =>
  planSupportsExtraOrganizations(plan) ||
  organizationCount <= includedOrganizationsForPlan(plan);

/**
 * Returns an eligible starting plan for checkout flows so multi-organization
 * trials and beta accounts preselect a plan that fits their organization count.
 */
export const initialEligiblePlan = (
  account: Pick<BillingAccount, "organizationCount" | "plan">
) => {
  if (account.organizationCount <= includedOrganizationsForPlan(account.plan)) {
    return account.plan;
  }

  if (account.organizationCount <= includedOrganizationsForPlan("pro")) {
    return "pro" satisfies Plan;
  }

  return "agency" satisfies Plan;
};

/** Returns a Plan's description parameterized by billing interval so add-on prices match the chosen cadence. */
export const planDescription = (plan: Plan, interval: BillingInterval) => {
  const def = PLAN_BY_ID[plan];

  return interval === "annual" ? def.annualDescription : def.monthlyDescription;
};

const formatPastDueHeadline = (graceDaysLeft: number | null) => {
  if (graceDaysLeft === null) {
    return "Payment failed, update your payment method";
  }

  if (graceDaysLeft === 0) {
    return "Payment failed, grace period ends today";
  }

  return `Payment failed, ${graceDaysLeft === 1 ? "1 day" : `${formatCount(graceDaysLeft)} days`} left in your grace period`;
};

/** Shared plain-English title and description for `past_due` payment-failure banners. */
export const formatPastDueBannerCopy = (input: {
  readonly graceDaysLeft: number | null;
  readonly graceShortDate: string | null;
  readonly organizationCount: number;
}) => {
  const { graceDaysLeft, graceShortDate, organizationCount } = input;

  const scopeSuffix =
    organizationCount > 1
      ? ` across all ${formatCount(organizationCount)} organizations on this billing account`
      : "";

  const description =
    graceShortDate === null
      ? `Sending continues during your 7-day grace window. Update your payment method to avoid read-only mode${scopeSuffix}.`
      : `Sending continues until ${graceShortDate}. Update your payment method to avoid read-only mode${scopeSuffix}.`;

  return {
    description,
    title: formatPastDueHeadline(graceDaysLeft),
  };
};

/** Shared plain-English title and description for `read_only` banners. */
export const formatReadOnlyBannerCopy = (input: {
  readonly deleteShortDate: string | null;
  readonly organizationCount: number;
  readonly organizationName: string;
}) => {
  const { deleteShortDate, organizationCount, organizationName } = input;
  const isSharedAccount = organizationCount > 1;
  const orgCountLabel = formatCount(organizationCount);

  const subject = isSharedAccount
    ? `This billing account is read-only (${orgCountLabel} organizations)`
    : `${organizationName} is read-only`;

  const title =
    deleteShortDate === null
      ? subject
      : `${subject}, permanent deletion on ${deleteShortDate}`;

  const scopePrefix = isSharedAccount
    ? `All ${orgCountLabel} organizations sharing this billing account (including ${organizationName}) are affected. `
    : "";

  const description =
    deleteShortDate === null
      ? `${scopePrefix}Campaign sending, contact imports, and edits are blocked. Reports and CSV exports remain open for 30 days. Reactivate a plan to keep your data.`
      : `${scopePrefix}Campaign sending, contact imports, and edits are blocked. Reports and CSV exports remain open for 30 days. Reactivate a plan before ${deleteShortDate} to keep your data.`;

  return { description, title };
};

/** Display label for a hosted billing cadence. */
export const intervalLabel = (interval: BillingInterval) =>
  interval === "annual" ? "Annual" : "Monthly";

/** Display label for a hosted billing status. */
export const statusLabel = (status: BillingStatus) => STATUS_LABELS[status];

/** Formats a USD amount with grouping commas, e.g. `"$2,490"`. */
export const formatUsd = (amount: number) => `$${formatCount(amount)}`;

/** Formats a plan's base price for the selected billing cadence. */
export const formatPlanPrice = (plan: Plan, interval: BillingInterval) => {
  const def = planDefinition(plan);

  return interval === "annual"
    ? `${formatUsd(def.annualPrice)}/year`
    : `${formatUsd(def.monthlyPrice)}/month`;
};

/** Computes the total USD price and itemized breakdown for a plan and its add-ons. */
export const billingTotalBreakdown = (input: {
  readonly billingInterval: BillingInterval;
  readonly extraBurstBlocks?: number;
  readonly extraOrganizations: number;
  readonly extraVolumeBlocks: number;
  readonly plan: Plan;
}) => {
  const def = planDefinition(input.plan);
  const annual = input.billingInterval === "annual";
  const unit = annual ? "year" : "month";
  const base = annual ? def.annualPrice : def.monthlyPrice;

  const extraOrgs = planSupportsExtraOrganizations(input.plan)
    ? Math.max(0, input.extraOrganizations)
    : 0;

  const extraBursts = planSupportsExtraBurstBlocks(input.plan)
    ? Math.max(0, input.extraBurstBlocks ?? 0)
    : 0;

  const extraBlocks = planSupportsExtraVolumeBlocks(input.plan)
    ? Math.max(0, input.extraVolumeBlocks)
    : 0;

  const extraOrgUnitPrice = annual
    ? EXTRA_ORG_PRICE.annual
    : EXTRA_ORG_PRICE.monthly;

  const extraBurstUnitPrice = annual
    ? EXTRA_BURST_BLOCK_PRICE.annual
    : EXTRA_BURST_BLOCK_PRICE.monthly;

  const extraBlockUnitPrice = annual
    ? EXTRA_VOLUME_BLOCK_PRICE.annual
    : EXTRA_VOLUME_BLOCK_PRICE.monthly;

  const total =
    base +
    extraOrgs * extraOrgUnitPrice +
    extraBursts * extraBurstUnitPrice +
    extraBlocks * extraBlockUnitPrice;

  const parts: string[] = [];

  if (extraOrgs > 0 || extraBursts > 0 || extraBlocks > 0) {
    parts.push(`${formatUsd(base)} base`);
  }

  if (extraOrgs > 0) {
    parts.push(
      `${formatCount(extraOrgs)} extra ${extraOrgs === 1 ? "organization" : "organizations"}`
    );
  }

  if (extraBursts > 0) {
    parts.push(
      `${formatCount(extraBursts)} extra 1M ${extraBursts === 1 ? "burst" : "bursts"}`
    );
  }

  if (extraBlocks > 0) {
    parts.push(
      `${formatCount(extraBlocks)} extra 10M ${extraBlocks === 1 ? "block" : "blocks"}`
    );
  }

  return {
    breakdown: parts.length > 0 ? parts.join(" + ") : null,
    formattedTotal: `${formatUsd(total)}/${unit}`,
    total,
  };
};

/** Formats a UTC date for billing details: e.g. `"January 1, 2027"`. */
export const formatBillingDate = (dt: DateTime.Utc) =>
  new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
    year: "numeric",
  }).format(DateTime.toDateUtc(dt));

/** Formats a UTC date compactly for banners and rows: e.g. `"Jan 19, 2027"`. */
export const formatShortBillingDate = (dt: DateTime.Utc) =>
  new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
    year: "numeric",
  }).format(DateTime.toDateUtc(dt));

/** Whole days remaining until `dt` (clamped at 0). */
export const daysRemainingUntil = (dt: DateTime.Utc, nowMs = Date.now()) =>
  Math.max(0, Math.ceil((DateTime.toEpochMillis(dt) - nowMs) / MS_PER_DAY));

const isTrialAccountEligibleForExtension = (
  account: Pick<
    BillingAccount,
    | "deleteAfter"
    | "firstSendAt"
    | "hasProviderSubscription"
    | "status"
    | "trialEndsAt"
    | "trialExtendedAt"
  >,
  nowMs = Date.now()
) => {
  if (account.firstSendAt !== null || account.trialExtendedAt !== null) {
    return false;
  }

  if (account.hasProviderSubscription) {
    return false;
  }

  if (account.status === "trialing") {
    return true;
  }

  if (account.status === "read_only") {
    return (
      account.trialEndsAt !== null &&
      account.deleteAfter !== null &&
      DateTime.toEpochMillis(account.deleteAfter) > nowMs
    );
  }

  return false;
};

/** Whether the current user may claim the one-time 7-day trial extension. */
export const canExtendTrial = (
  account: Pick<
    BillingAccount,
    | "deleteAfter"
    | "firstSendAt"
    | "hasProviderSubscription"
    | "isBillingAccountOwner"
    | "status"
    | "trialEndsAt"
    | "trialExtendedAt"
  >,
  role: Organization["role"],
  nowMs = Date.now()
) =>
  role === "owner" &&
  account.isBillingAccountOwner &&
  isTrialAccountEligibleForExtension(account, nowMs);

/** Whether `account` is an expired trial in `read_only` (distinct from a canceled paid plan). */
export const isTrialEndedReadOnly = (
  account: Pick<
    BillingAccount,
    "hasProviderSubscription" | "status" | "trialEndsAt"
  >
) =>
  account.status === "read_only" &&
  !account.hasProviderSubscription &&
  account.trialEndsAt !== null;

/** Formats the monthly send allowance of a Billing Account in plain words. */
export const formatSendAllowance = (
  account: Pick<
    BillingAccount,
    | "monthlySendLimit"
    | "organizationCount"
    | "perOrganizationMonthlySendLimit"
    | "plan"
    | "status"
  >
) => {
  if (account.status === "trialing") {
    return `Up to ${formatCount(account.monthlySendLimit)} emails during your trial`;
  }

  if (
    account.perOrganizationMonthlySendLimit !== null &&
    account.monthlySendLimit !== account.perOrganizationMonthlySendLimit
  ) {
    return `Up to ${formatCount(account.monthlySendLimit)} emails/month (${formatCount(account.perOrganizationMonthlySendLimit)} per organization)`;
  }

  if (account.plan === "agency" || account.organizationCount > 1) {
    return `Up to ${formatCount(account.monthlySendLimit)} emails/month (shared pool)`;
  }

  return `Up to ${formatCount(account.monthlySendLimit)} emails/month`;
};

/** Formats organization usage and inclusion for a Billing Account. */
export const formatOrganizationsIncluded = (
  account: Pick<
    BillingAccount,
    "extraOrganizations" | "organizationCount" | "organizationLimit" | "plan"
  >
) => {
  const base = `${formatCount(account.organizationCount)} of ${formatCount(account.organizationLimit)} included`;
  const includedBase = includedOrganizationsForPlan(account.plan);

  if (
    planSupportsExtraOrganizations(account.plan) &&
    account.extraOrganizations > 0
  ) {
    return `${base} (${formatCount(includedBase)} base + ${formatCount(account.extraOrganizations)} extra)`;
  }

  return base;
};

const isLocalHttpOrigin = () =>
  window.location.protocol === "http:" &&
  (window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1");

/** Returns whether a billing redirect URL uses HTTPS (or localhost HTTP in local dev). */
export const isSafeBillingRedirectUrl = (rawUrl: string) => {
  try {
    const parsed = new URL(rawUrl);

    if (parsed.protocol === "https:") {
      return true;
    }

    return (
      isLocalHttpOrigin() &&
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    );
  } catch {
    return false;
  }
};

/** Navigates the current window to a validated checkout URL. */
export const navigateToBillingUrl = (url: string) => {
  if (!isSafeBillingRedirectUrl(url)) {
    return false;
  }

  window.location.assign(url);

  return true;
};

/** Opens a validated billing portal URL in a new tab with `noopener,noreferrer`, falling back to navigation if blocked. */
export const openBillingPortalUrl = (url: string) => {
  if (!isSafeBillingRedirectUrl(url)) {
    return false;
  }

  const popup = window.open(url, "_blank", "noopener,noreferrer");

  if (popup === null) {
    window.location.assign(url);
  }

  return true;
};
