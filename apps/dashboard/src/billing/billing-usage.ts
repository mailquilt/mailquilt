import {
  hasReachedUsageThreshold,
  planSupportsExtraBurstBlocks,
  requiresHighVolumeVerification,
} from "@repo/domain";
import type {
  BillingAccount,
  OrganizationBillingUsage,
  OrganizationId,
} from "@repo/domain";
import { DateTime } from "effect";

import { formatCount } from "../audience/format.ts";
import { daysRemainingUntil } from "./billing-plans.ts";

const DISMISS_STORAGE_PREFIX = "mq:billing-usage-80-dismissed:";
const FULL_PERCENT = 100;
const MAX_BELOW_CAP_PERCENT = 99;
const MAX_BELOW_WARNING_PERCENT = 79;

/** Computed metrics for a single monthly send-volume meter. */
export interface UsageMeterMetrics {
  readonly allowance: number;
  readonly bufferRemaining: number;
  readonly bufferSize: number;
  readonly bufferUsed: number;
  readonly capReached: boolean;
  readonly percent: number;
  readonly remaining: number;
  readonly sentCount: number;
  readonly softBufferExhausted: boolean;
  readonly softBufferLimit: number;
}

/** Active 80% warning or 100% cap alert resolved from current-period usage. */
export interface UsageAlert {
  readonly allowance: number;
  readonly bufferRemaining: number;
  readonly bufferSize: number;
  readonly bufferUsed: number;
  readonly kind: "usage_80" | "usage_100";
  readonly percent: number;
  readonly periodEndShort: string;
  readonly periodStartIso: string;
  readonly scope: "account" | "organization";
  readonly sentCount: number;
  readonly softBufferExhausted: boolean;
  readonly softBufferLimit: number;
}

/** Action target for a 1-click usage upgrade or verification CTA. */
export type UsageCtaKind =
  | "add-burst-block"
  | "add-volume-block"
  | "choose-paid-plan"
  | "choose-trial-plan"
  | "request-verification"
  | "review-billing"
  | "upgrade-to-pro"
  | "upgrade-to-scale";

interface UsageCta {
  readonly kind: UsageCtaKind;
  readonly label: string;
}

/**
 * Computes a whole percentage for `sentCount / allowance` without rounding up
 * across the 80% warning or 100% cap boundaries prematurely.
 */
export const usagePercentage = (sentCount: number, allowance: number) => {
  if (allowance <= 0 || sentCount <= 0) {
    return 0;
  }

  const raw = Math.round((sentCount / allowance) * FULL_PERCENT);

  if (hasReachedUsageThreshold(sentCount, allowance, 100)) {
    return Math.max(FULL_PERCENT, raw);
  }

  if (hasReachedUsageThreshold(sentCount, allowance, 80)) {
    return Math.min(MAX_BELOW_CAP_PERCENT, Math.max(80, raw));
  }

  return Math.min(MAX_BELOW_WARNING_PERCENT, raw);
};

/** Derives display metrics from raw `sentCount`, `allowance`, and `softBufferLimit`. */
export const computeUsageMetrics = (input: {
  readonly allowance: number;
  readonly sentCount: number;
  readonly softBufferLimit: number;
}) => {
  const { allowance, sentCount, softBufferLimit } = input;
  const bufferSize = Math.max(0, softBufferLimit - allowance);
  const remaining = Math.max(0, allowance - sentCount);
  const capReached = hasReachedUsageThreshold(sentCount, allowance, 100);

  const bufferUsed = capReached
    ? Math.min(bufferSize, Math.max(0, sentCount - allowance))
    : 0;

  const bufferRemaining = Math.max(0, bufferSize - bufferUsed);

  const softBufferExhausted = bufferSize > 0 && sentCount >= softBufferLimit;

  return {
    allowance,
    bufferRemaining,
    bufferSize,
    bufferUsed,
    capReached,
    percent: usagePercentage(sentCount, allowance),
    remaining,
    sentCount,
    softBufferExhausted,
    softBufferLimit,
  } satisfies UsageMeterMetrics;
};

/**
 * Returns the primary meter metrics for the `Monthly sends` section: the
 * combined pool for Agency accounts and the account allowance for all others.
 */
export const primaryUsageMetrics = (usage: OrganizationBillingUsage) => {
  if (
    usage.combinedAllowance !== null &&
    usage.combinedSentCount !== null &&
    usage.combinedSoftBufferLimit !== null
  ) {
    return computeUsageMetrics({
      allowance: usage.combinedAllowance,
      sentCount: usage.combinedSentCount,
      softBufferLimit: usage.combinedSoftBufferLimit,
    });
  }

  return computeUsageMetrics({
    allowance: usage.monthlyAllowance,
    sentCount: usage.sentCount,
    softBufferLimit: usage.softBufferLimit,
  });
};

/** Returns the inclusive display end date for a billing or trial period. */
export const inclusivePeriodEndDate = (
  periodStart: DateTime.Utc,
  periodEnd: DateTime.Utc,
  isTrial: boolean
) => {
  const endDate = DateTime.toDateUtc(periodEnd);

  if (isTrial) {
    return endDate;
  }

  const endMs = endDate.getTime();
  const startMs = DateTime.toEpochMillis(periodStart);

  const isUtcMidnight =
    endDate.getUTCHours() === 0 &&
    endDate.getUTCMinutes() === 0 &&
    endDate.getUTCSeconds() === 0 &&
    endDate.getUTCMilliseconds() === 0;

  if (isUtcMidnight && endMs > startMs) {
    return new Date(endMs - 1);
  }

  return endDate;
};

const formatUtcMonthDay = (date: Date) =>
  new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(date);

const formatUtcMonthDayYear = (date: Date) =>
  new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
    year: "numeric",
  }).format(date);

const formatUsagePeriodEndShort = (
  periodStart: DateTime.Utc,
  periodEnd: DateTime.Utc,
  isTrial: boolean
) => formatUtcMonthDay(inclusivePeriodEndDate(periodStart, periodEnd, isTrial));

/** Formats a usage period range, e.g. `"Dec 1 – Dec 31, 2026"`. */
export const formatUsagePeriodRange = (
  periodStart: DateTime.Utc,
  periodEnd: DateTime.Utc,
  isTrial: boolean
) => {
  const startDate = DateTime.toDateUtc(periodStart);
  const endDate = inclusivePeriodEndDate(periodStart, periodEnd, isTrial);

  if (startDate.getUTCFullYear() === endDate.getUTCFullYear()) {
    return `${formatUtcMonthDay(startDate)} – ${formatUtcMonthDayYear(endDate)}`;
  }

  return `${formatUtcMonthDayYear(startDate)} – ${formatUtcMonthDayYear(endDate)}`;
};

/** Formats the period reset or trial end countdown, e.g. `"Resets in 11 days"`. */
export const formatResetCountdown = (
  periodEnd: DateTime.Utc,
  isTrial: boolean,
  nowMs = Date.now()
) => {
  const days = daysRemainingUntil(periodEnd, nowMs);

  if (isTrial) {
    if (days === 0) {
      return "Trial ends today";
    }

    return days === 1
      ? "Trial ends in 1 day"
      : `Trial ends in ${formatCount(days)} days`;
  }

  if (days === 0) {
    return "Resets today";
  }

  return days === 1 ? "Resets in 1 day" : `Resets in ${formatCount(days)} days`;
};

/** Formats the date when a monthly period resets, e.g. `"January 1"`. */
export const formatResetDateLabel = (periodEnd: DateTime.Utc) =>
  new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(DateTime.toDateUtc(periodEnd));

const buildAlert = (
  kind: "usage_80" | "usage_100",
  scope: "account" | "organization",
  metrics: UsageMeterMetrics,
  usage: OrganizationBillingUsage,
  isTrial: boolean
) =>
  ({
    allowance: metrics.allowance,
    bufferRemaining: metrics.bufferRemaining,
    bufferSize: metrics.bufferSize,
    bufferUsed: metrics.bufferUsed,
    kind,
    percent: metrics.percent,
    periodEndShort: formatUsagePeriodEndShort(
      usage.periodStart,
      usage.periodEnd,
      isTrial
    ),
    periodStartIso: DateTime.formatIso(usage.periodStart),
    scope,
    sentCount: metrics.sentCount,
    softBufferExhausted: metrics.softBufferExhausted,
    softBufferLimit: metrics.softBufferLimit,
  }) satisfies UsageAlert;

/**
 * Resolves whether the account or current Organization has crossed the 100%
 * cap or 80% warning threshold. For Agency accounts, checks both the combined
 * pool and the current Organization's 1M cap so a 100% cap on either scope
 * takes precedence over an 80% warning on the other.
 */
export const resolveUsageAlert = (
  account: Pick<BillingAccount, "status">,
  usage: OrganizationBillingUsage | null
) => {
  if (usage === null) {
    return null;
  }

  const isTrial = account.status === "trialing";

  const hasCombinedPool =
    usage.combinedAllowance !== null &&
    usage.combinedSentCount !== null &&
    usage.combinedSoftBufferLimit !== null;

  if (hasCombinedPool) {
    const combinedMetrics = computeUsageMetrics({
      allowance: usage.combinedAllowance,
      sentCount: usage.combinedSentCount,
      softBufferLimit: usage.combinedSoftBufferLimit,
    });

    const orgMetrics = computeUsageMetrics({
      allowance: usage.monthlyAllowance,
      sentCount: usage.sentCount,
      softBufferLimit: usage.softBufferLimit,
    });

    if (combinedMetrics.capReached) {
      return buildAlert(
        "usage_100",
        "account",
        combinedMetrics,
        usage,
        isTrial
      );
    }

    if (orgMetrics.capReached) {
      return buildAlert(
        "usage_100",
        "organization",
        orgMetrics,
        usage,
        isTrial
      );
    }

    if (
      hasReachedUsageThreshold(
        combinedMetrics.sentCount,
        combinedMetrics.allowance,
        80
      )
    ) {
      return buildAlert("usage_80", "account", combinedMetrics, usage, isTrial);
    }

    if (
      hasReachedUsageThreshold(orgMetrics.sentCount, orgMetrics.allowance, 80)
    ) {
      return buildAlert("usage_80", "organization", orgMetrics, usage, isTrial);
    }

    return null;
  }

  const metrics = computeUsageMetrics({
    allowance: usage.monthlyAllowance,
    sentCount: usage.sentCount,
    softBufferLimit: usage.softBufferLimit,
  });

  if (metrics.capReached) {
    return buildAlert("usage_100", "account", metrics, usage, isTrial);
  }

  if (hasReachedUsageThreshold(metrics.sentCount, metrics.allowance, 80)) {
    return buildAlert("usage_80", "account", metrics, usage, isTrial);
  }

  return null;
};

/**
 * Resolves the 1-click CTA for 80% and 100% usage banners based on alert
 * scope, plan, owner role, and `>10M` verification status.
 */
export const resolveUsageCta = (input: {
  readonly account: BillingAccount;
  readonly alert: Pick<UsageAlert, "scope">;
  readonly isOwner: boolean;
  readonly usage: OrganizationBillingUsage;
}) => {
  const { account, alert, isOwner, usage } = input;

  if (!isOwner || alert.scope === "organization") {
    return {
      kind: "review-billing",
      label: "Review billing",
    } satisfies UsageCta;
  }

  if (account.status === "trialing") {
    return {
      kind: "choose-trial-plan",
      label: "Choose a plan",
    } satisfies UsageCta;
  }

  if (account.status === "beta") {
    return {
      kind: "choose-paid-plan",
      label: "Choose a paid plan",
    } satisfies UsageCta;
  }

  if (account.plan === "starter") {
    return {
      kind: "upgrade-to-pro",
      label: "Upgrade to Pro",
    } satisfies UsageCta;
  }

  if (
    planSupportsExtraBurstBlocks(account.plan) &&
    !requiresHighVolumeVerification({
      extraBurstBlocks: account.extraBurstBlocks + 1,
      extraVolumeBlocks: account.extraVolumeBlocks,
      plan: account.plan,
    })
  ) {
    return {
      kind: "add-burst-block",
      label: "Add +1M burst",
    } satisfies UsageCta;
  }

  if (account.highVolumeVerifiedAt !== null) {
    return account.plan === "pro"
      ? ({
          kind: "add-burst-block",
          label: "Add +1M burst",
        } satisfies UsageCta)
      : ({
          kind: "add-volume-block",
          label: "Add 10M block",
        } satisfies UsageCta);
  }

  const requestedAt =
    account.highVolumeVerificationRequestedAt ??
    usage.highVolumeVerificationRequestedAt;

  if (requestedAt === null) {
    return {
      kind: "request-verification",
      label: "Request >10M verification",
    } satisfies UsageCta;
  }

  return { kind: "review-billing", label: "Review billing" } satisfies UsageCta;
};

const formatUsage80Copy = (input: {
  readonly account: BillingAccount;
  readonly alert: UsageAlert;
  readonly organizationName: string;
}) => {
  const { account, alert, organizationName } = input;

  const title =
    alert.scope === "organization"
      ? `${alert.percent}% of ${organizationName}’s monthly send allowance used`
      : `${alert.percent}% of your monthly send allowance used`;

  let nextStep =
    "add a 10M block before reaching 100% so new campaigns aren’t paused.";

  if (alert.scope === "organization") {
    nextStep =
      "new campaigns for this organization pause at 100% until the next period.";
  } else if (account.status === "trialing") {
    nextStep =
      "choose a plan before reaching 100% so new campaigns aren’t paused.";
  } else if (account.status === "beta") {
    nextStep =
      "review your plan before reaching 100% so new campaigns aren’t paused.";
  } else if (account.plan === "starter") {
    nextStep =
      "upgrade to Pro before reaching 100% so new campaigns aren’t paused.";
  } else if (account.plan === "pro") {
    nextStep =
      "add a +1M burst pack or upgrade to Scale before reaching 100% so new campaigns aren’t paused.";
  } else if (account.plan === "agency") {
    nextStep =
      "add a +1M burst pack or +10M volume block before reaching 100% so new campaigns aren’t paused.";
  }

  const description = `${formatCount(alert.sentCount)} of ${formatCount(alert.allowance)} emails sent through ${alert.periodEndShort}. Mailquilt never auto-charges for overages; ${nextStep}`;

  return { description, title };
};

const formatUsage100Copy = (input: {
  readonly account: Pick<
    BillingAccount,
    "organizationCount" | "plan" | "status"
  >;
  readonly alert: UsageAlert;
  readonly detailed?: boolean;
  readonly organizationName: string;
}) => {
  const { account, alert, detailed = false, organizationName } = input;
  const isTrial = account.status === "trialing";

  let title = "Monthly send cap reached, new campaigns are paused";

  if (isTrial) {
    title = "Trial send limit reached, new campaigns are paused";
  } else if (alert.scope === "organization") {
    title = `${organizationName} monthly send cap reached, new campaigns are paused`;
  }

  if (alert.softBufferExhausted) {
    if (isTrial) {
      return {
        description: `${formatCount(alert.sentCount)} of ${formatCount(alert.allowance)} trial sends used and your 10% soft buffer (${formatCount(alert.softBufferLimit)} total) is exhausted. Choose a paid plan to resume sending.`,
        title,
      };
    }

    if (alert.scope === "organization") {
      return {
        description: `${organizationName} used all ${formatCount(alert.allowance)} included sends and its 10% soft buffer (${formatCount(alert.softBufferLimit)} total). Sending for this organization resumes in the next billing period.`,
        title,
      };
    }

    return {
      description: `${formatCount(alert.sentCount)} of ${formatCount(alert.allowance)} sends used and your 10% soft buffer (${formatCount(alert.softBufferLimit)} total) is exhausted. Upgrade capacity or wait for the next period.`,
      title,
    };
  }

  if (detailed && alert.bufferUsed > 0 && alert.bufferSize > 0) {
    const subject =
      (account.plan === "agency" || account.organizationCount > 1) &&
      alert.scope === "account"
        ? "Your billing account"
        : organizationName;

    const allowanceUnit = isTrial ? "trial sends" : "included sends";

    return {
      description: `${subject} reached ${formatCount(alert.allowance)} of ${formatCount(alert.allowance)} ${allowanceUnit}. Transactional emails and active automations are using your 10% soft buffer (${formatCount(alert.bufferUsed)} of ${formatCount(alert.bufferSize)} used).`,
      title,
    };
  }

  if (isTrial) {
    return {
      description: `${formatCount(alert.sentCount)} of ${formatCount(alert.allowance)} trial sends used. Transactional emails and active automations are running on your 10% soft buffer. Choose a paid plan to resume campaigns.`,
      title,
    };
  }

  return {
    description: `${formatCount(alert.sentCount)} of ${formatCount(alert.allowance)} sends used. Transactional emails and active automations are running on your 10% soft buffer.`,
    title,
  };
};

const formatSharedAccountUsageNote = (
  alert: Pick<UsageAlert, "scope">,
  account: Pick<BillingAccount, "organizationCount">
) =>
  alert.scope === "account" && account.organizationCount > 1
    ? ` Applies to all ${formatCount(account.organizationCount)} organizations on this billing account.`
    : "";

/** Tailored plain-English warning or cap-reached copy including multi-organization account scope. */
export const formatUsageAlertCopy = (input: {
  readonly account: BillingAccount;
  readonly alert: UsageAlert;
  readonly detailed?: boolean;
  readonly organizationName: string;
}) => {
  const { account, alert, detailed = false, organizationName } = input;

  const copy =
    alert.kind === "usage_100"
      ? formatUsage100Copy({ account, alert, detailed, organizationName })
      : formatUsage80Copy({ account, alert, organizationName });

  return {
    description: `${copy.description}${formatSharedAccountUsageNote(alert, account)}`,
    title: copy.title,
  };
};

const dismissKey = (organizationId: OrganizationId, periodStartIso: string) =>
  `${DISMISS_STORAGE_PREFIX}${organizationId}:${periodStartIso}`;

/** Returns whether the 80% global usage warning was dismissed for `(organizationId, periodStart)`. */
export const isUsageWarningDismissed = (
  organizationId: OrganizationId,
  periodStartIso: string
) => {
  try {
    return (
      window.localStorage.getItem(
        dismissKey(organizationId, periodStartIso)
      ) === "1"
    );
  } catch {
    return false;
  }
};

/** Records dismissal of the 80% global usage warning for `(organizationId, periodStart)`. */
export const dismissUsageWarning = (
  organizationId: OrganizationId,
  periodStartIso: string
) => {
  try {
    window.localStorage.setItem(
      dismissKey(organizationId, periodStartIso),
      "1"
    );
  } catch {
    // WARNING: private browsing or restricted storage environments can reject writes; local component state still hides the banner for this session.
  }
};
