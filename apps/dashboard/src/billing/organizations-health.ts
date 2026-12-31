import {
  MAX_ORGANIZATION_SEND_QUOTA,
  SetOrganizationSendQuotaInput,
} from "@repo/domain";
import type {
  MailboxProvider,
  OrganizationHealthDnsSummary,
  OrganizationHealthIspAnomaly,
  OrganizationHealthPausedCampaign,
  OrganizationHealthProviderSummary,
  OrganizationHealthRow,
  ProviderKind,
} from "@repo/domain";
import { Array as Arr, Option, Order, Schema } from "effect";

import { formatCount } from "../audience/format.ts";
import type { QuiltStatusTone } from "../brand/quilt-block.tsx";

type PauseReasonValue = NonNullable<
  OrganizationHealthPausedCampaign["pauseReason"]
>;

export type HealthFilter = "all" | "attention" | "paused" | "quota";

export type HealthSort = "attention" | "bounce" | "name" | "usage";

type OrganizationHealthSeverity = "critical" | "healthy" | "warning";

interface OrganizationHealthBadge {
  readonly detail: string | null;
  readonly label: string;
  readonly rank: number;
  readonly severity: OrganizationHealthSeverity;
  readonly tone: QuiltStatusTone;
}

const ONE_HUNDRED = 100;
const BOUNCE_WARNING_PERCENT = 2;
const BOUNCE_CRITICAL_PERCENT = 5;
const COMPLAINT_WARNING_PERCENT = 0.08;
const COMPLAINT_CRITICAL_PERCENT = 0.15;

const PROVIDER_DISPLAY_LABEL: Record<ProviderKind, string> = {
  lettermint: "Lettermint",
  mailgun: "Mailgun",
  postmark: "Postmark",
  sendgrid: "SendGrid",
  ses: "Amazon SES",
  smtp: "SMTP",
};

const ISP_SHORT_LABEL: Record<MailboxProvider, string> = {
  apple: "Apple",
  gmail: "Gmail",
  other: "Other",
  outlook: "Outlook",
  yahoo: "Yahoo",
};

const PAUSE_REASON_LABEL: Record<PauseReasonValue, string> = {
  "complaint-rate": "High complaints",
  "hard-bounce-rate": "High hard bounces",
  manual: "Paused manually",
  "sample-failed": "Sample check failed",
  "ses-tenant-disabled": "SES tenant disabled",
};

const PAUSE_REASON_SUMMARY_LABEL: Record<PauseReasonValue, string> = {
  "complaint-rate": "high complaints",
  "hard-bounce-rate": "high hard bounces",
  manual: "manual",
  "sample-failed": "sample check failed",
  "ses-tenant-disabled": "SES tenant disabled",
};

/** Maps a Campaign pause reason slug to concise plain-English copy (never raw enum slugs). */
export const formatPausedCampaignReason = (reason: PauseReasonValue | null) =>
  reason === null ? "Paused manually" : PAUSE_REASON_LABEL[reason];

const formatDnsIssueSubtitle = (dns: OrganizationHealthDnsSummary) => {
  const domain = dns.primaryIssueDomain;

  if (dns.primaryIssueKind === "dmarc-missing") {
    return domain === null
      ? "Missing DMARC record"
      : `Missing p= record on ${domain}`;
  }

  if (dns.primaryIssueKind === "dmarc-invalid") {
    return domain === null
      ? "Invalid DMARC record"
      : `Invalid DMARC record on ${domain}`;
  }

  if (dns.primaryIssueKind === "dkim-failing") {
    return domain === null ? "DKIM failing" : `DKIM failing on ${domain}`;
  }

  if (dns.primaryIssueKind === "dmarc-policy-none") {
    return domain === null
      ? "DMARC policy is p=none"
      : `DMARC p=none on ${domain}`;
  }

  if (dns.primaryIssueKind === "spf-warning") {
    return domain === null ? "SPF warning" : `SPF warning on ${domain}`;
  }

  if (dns.primaryIssueKind === "unchecked") {
    return domain === null ? "DNS not checked yet" : `Unchecked: ${domain}`;
  }

  return null;
};

const isHardQuotaReached = (row: OrganizationHealthRow) =>
  row.monthlyHardSendQuota !== null &&
  row.monthlySentCount >= row.monthlyHardSendQuota;

const isSoftQuotaReached = (row: OrganizationHealthRow) =>
  row.monthlySoftSendQuota !== null &&
  row.monthlySentCount >= row.monthlySoftSendQuota;

/** Derives the primary health status badge and attention priority for an Organization row. */
export const resolveOrganizationHealthBadge = (row: OrganizationHealthRow) => {
  if (row.suspended) {
    return {
      detail: "Sending suspended by administrator",
      label: "Suspended",
      rank: 0,
      severity: "critical",
      tone: "danger",
    } satisfies OrganizationHealthBadge;
  }

  if (isHardQuotaReached(row)) {
    return {
      detail: null,
      label: "Hard quota reached",
      rank: 1,
      severity: "critical",
      tone: "danger",
    } satisfies OrganizationHealthBadge;
  }

  if (row.provider.sesTenantStatus === "DISABLED") {
    return {
      detail: null,
      label: "SES tenant disabled",
      rank: 2,
      severity: "critical",
      tone: "slot-danger",
    } satisfies OrganizationHealthBadge;
  }

  if (row.provider.sesEnforcementStatus === "SHUTDOWN") {
    return {
      detail: null,
      label: "SES sending shut down",
      rank: 2,
      severity: "critical",
      tone: "slot-danger",
    } satisfies OrganizationHealthBadge;
  }

  if (row.dns.status === "failing") {
    return {
      detail: formatDnsIssueSubtitle(row.dns),
      label: row.dns.dmarcFailingDomains > 0 ? "DMARC failing" : "DKIM failing",
      rank: 3,
      severity: "critical",
      tone: "slot-danger",
    } satisfies OrganizationHealthBadge;
  }

  if (row.pausedCampaigns.length > 0) {
    return {
      detail: null,
      label: "Campaign paused",
      rank: 4,
      severity: "warning",
      tone: "warn",
    } satisfies OrganizationHealthBadge;
  }

  if (row.provider.sesEnforcementStatus === "PROBATION") {
    return {
      detail: null,
      label: "SES on probation",
      rank: 5,
      severity: "warning",
      tone: "warn",
    } satisfies OrganizationHealthBadge;
  }

  if (row.ispAnomalies.length > 0) {
    return {
      detail: null,
      label: "Deliverability spike",
      rank: 6,
      severity: "warning",
      tone: "warn",
    } satisfies OrganizationHealthBadge;
  }

  if (isSoftQuotaReached(row)) {
    return {
      detail: null,
      label: "Soft quota reached",
      rank: 7,
      severity: "warning",
      tone: "warn",
    } satisfies OrganizationHealthBadge;
  }

  if (row.dns.status === "warning") {
    return {
      detail: formatDnsIssueSubtitle(row.dns),
      label: "DNS warning",
      rank: 8,
      severity: "warning",
      tone: "slot-warn",
    } satisfies OrganizationHealthBadge;
  }

  return {
    detail: null,
    label: "Healthy",
    rank: 99,
    severity: "healthy",
    tone: "ok",
  } satisfies OrganizationHealthBadge;
};

const organizationNeedsAttention = (row: OrganizationHealthRow) =>
  resolveOrganizationHealthBadge(row).severity !== "healthy";

/** Counts organizations matching each toolbar filter bucket. */
export const countHealthBuckets = (rows: readonly OrganizationHealthRow[]) => {
  let attention = 0;
  let paused = 0;
  let quota = 0;

  for (const row of rows) {
    if (organizationNeedsAttention(row)) {
      attention += 1;
    }

    if (row.pausedCampaigns.length > 0) {
      paused += 1;
    }

    if (isHardQuotaReached(row)) {
      quota += 1;
    }
  }

  return {
    all: rows.length,
    attention,
    paused,
    quota,
  };
};

/** Computes bounce rate percentage for an Organization's rolling 30d sends. */
export const bounceRatePercent = (row: OrganizationHealthRow) =>
  row.sent30d > 0 ? (row.bounced30d / row.sent30d) * ONE_HUNDRED : 0;

/** Computes complaint rate percentage for an Organization's rolling 30d sends. */
export const complaintRatePercent = (row: OrganizationHealthRow) =>
  row.sent30d > 0 ? (row.complained30d / row.sent30d) * ONE_HUNDRED : 0;

/** Severity tone for rolling 30d bounce rate text. */
export const bounceRateTone = (percent: number) => {
  if (percent >= BOUNCE_CRITICAL_PERCENT) {
    return "danger" as const;
  }

  if (percent >= BOUNCE_WARNING_PERCENT) {
    return "warn" as const;
  }

  return "default" as const;
};

/** Severity tone for rolling 30d complaint rate text. */
export const complaintRateTone = (percent: number) => {
  if (percent >= COMPLAINT_CRITICAL_PERCENT) {
    return "danger" as const;
  }

  if (percent >= COMPLAINT_WARNING_PERCENT) {
    return "warn" as const;
  }

  return "default" as const;
};

/** Formats an ISP anomaly into a concise SquareChip label and tone. */
export const formatIspAnomalyChip = (anomaly: OrganizationHealthIspAnomaly) => {
  const isp = ISP_SHORT_LABEL[anomaly.provider];

  if (anomaly.hardBounceSpike && anomaly.bounceDenominator > 0) {
    const rate =
      (anomaly.hardBounced / anomaly.bounceDenominator) * ONE_HUNDRED;

    return {
      label: `${isp} ${rate.toFixed(1)}% bounce`,
      tone:
        rate >= BOUNCE_CRITICAL_PERCENT
          ? ("danger" as const)
          : ("warn" as const),
    };
  }

  const rate =
    anomaly.sent > 0 ? (anomaly.complained / anomaly.sent) * ONE_HUNDRED : 0;

  return {
    label: `${isp} ${rate.toFixed(2)}% complaint`,
    tone:
      rate >= COMPLAINT_CRITICAL_PERCENT
        ? ("danger" as const)
        : ("warn" as const),
  };
};

interface DnsStatusCell {
  readonly label: string;
  readonly tone: QuiltStatusTone;
  readonly urgent: boolean;
}

/** Formats the DNS status indicator for the Health & DNS column. */
export const formatDnsStatusCell = (dns: OrganizationHealthDnsSummary) => {
  if (dns.status === "unconfigured") {
    return {
      label: "No domains yet",
      tone: "slot",
      urgent: false,
    } satisfies DnsStatusCell;
  }

  if (dns.status === "failing") {
    return {
      label: dns.dmarcFailingDomains > 0 ? "DMARC failing" : "DKIM failing",
      tone: "slot-danger",
      urgent: true,
    } satisfies DnsStatusCell;
  }

  if (dns.status === "warning") {
    return {
      label: "DNS warning",
      tone: "slot-warn",
      urgent: false,
    } satisfies DnsStatusCell;
  }

  return {
    label: "DNS passing",
    tone: "ok",
    urgent: false,
  } satisfies DnsStatusCell;
};

/** Formats the provider / SES tenant sub-row in the Health & DNS column. */
export const formatProviderStatusCell = (
  provider: OrganizationHealthProviderSummary
) => {
  if (provider.sesTenantStatus === "DISABLED") {
    return { chip: true, label: "SES: Disabled", tone: "danger" as const };
  }

  if (provider.sesEnforcementStatus === "SHUTDOWN") {
    return { chip: true, label: "SES: Shut down", tone: "danger" as const };
  }

  if (provider.sesEnforcementStatus === "PROBATION") {
    return { chip: true, label: "SES: Probation", tone: "warn" as const };
  }

  if (provider.sesTenantStatus === "REINSTATED") {
    return { chip: false, label: "SES: Reinstated", tone: "default" as const };
  }

  if (provider.sesTenantStatus === "ENABLED") {
    return { chip: false, label: "SES: Enabled", tone: "default" as const };
  }

  if (provider.primaryProvider !== null) {
    return {
      chip: false,
      label: PROVIDER_DISPLAY_LABEL[provider.primaryProvider],
      tone: "default" as const,
    };
  }

  return {
    chip: false,
    label: "No provider connected",
    tone: "default" as const,
  };
};

/** Computes progress bar and caption copy for an Organization's monthly quota cell. */
export const computeOrgQuotaMeter = (
  row: OrganizationHealthRow,
  combinedAllowance: number
) => {
  const denominator = row.monthlyHardSendQuota ?? combinedAllowance;

  const percent =
    denominator > 0
      ? Math.min(
          ONE_HUNDRED,
          Math.round((row.monthlySentCount / denominator) * ONE_HUNDRED)
        )
      : 0;

  const hardReached = isHardQuotaReached(row);
  const softReached = isSoftQuotaReached(row);

  let tone: "danger" | "default" | "warn" = "default";

  if (hardReached) {
    tone = "danger";
  } else if (softReached) {
    tone = "warn";
  }

  let caption = "No per-org cap";

  if (hardReached && row.monthlyHardSendQuota !== null) {
    caption = `Hard cap reached (${formatCount(row.monthlyHardSendQuota)})`;
  } else if (
    softReached &&
    row.monthlySoftSendQuota !== null &&
    row.monthlyHardSendQuota !== null
  ) {
    caption = `Soft ${formatCount(row.monthlySoftSendQuota)} reached, hard ${formatCount(row.monthlyHardSendQuota)}`;
  } else if (softReached && row.monthlySoftSendQuota !== null) {
    caption = `Soft ${formatCount(row.monthlySoftSendQuota)} reached`;
  } else if (
    row.monthlySoftSendQuota !== null &&
    row.monthlyHardSendQuota !== null
  ) {
    caption = `Soft ${formatCount(row.monthlySoftSendQuota)}, hard ${formatCount(row.monthlyHardSendQuota)}`;
  } else if (row.monthlySoftSendQuota !== null) {
    caption = `Soft ${formatCount(row.monthlySoftSendQuota)}, no hard cap`;
  } else if (row.monthlyHardSendQuota !== null) {
    caption = `Hard cap ${formatCount(row.monthlyHardSendQuota)}`;
  }

  const denominatorLabel =
    row.monthlyHardSendQuota === null
      ? `${formatCount(combinedAllowance)} shared pool`
      : formatCount(row.monthlyHardSendQuota);

  return {
    caption,
    denominatorLabel,
    percent,
    tone,
  };
};

/** Summarizes paused campaigns across all Organizations for the summary stat card. */
export const summarizePausedCampaignsKpi = (
  rows: readonly OrganizationHealthRow[]
) => {
  const counts = new Map<string, number>();
  let total = 0;

  for (const row of rows) {
    for (const campaign of row.pausedCampaigns) {
      total += 1;

      const label =
        campaign.pauseReason === null
          ? "manual"
          : PAUSE_REASON_SUMMARY_LABEL[campaign.pauseReason];

      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
  }

  if (total === 0) {
    return {
      detail: "No campaigns paused",
      total: 0,
      urgent: false,
    };
  }

  const parts = [...counts.entries()].map(
    ([label, count]) => `${formatCount(count)} ${label}`
  );

  return {
    detail: parts.join(", "),
    total,
    urgent: true,
  };
};

/** Summarizes DNS/DMARC issues across all Organizations for the summary stat card. */
export const summarizeDnsIssuesKpi = (
  rows: readonly OrganizationHealthRow[]
) => {
  let dmarcFailing = 0;
  let totalFailing = 0;
  let totalWarning = 0;

  for (const row of rows) {
    dmarcFailing += row.dns.dmarcFailingDomains;
    totalFailing += row.dns.failingDomains;
    totalWarning += row.dns.warningDomains;
  }

  if (dmarcFailing > 0) {
    return {
      detail: `DMARC failing on ${formatCount(dmarcFailing)} ${dmarcFailing === 1 ? "domain" : "domains"}`,
      total: totalFailing,
      urgent: true,
    };
  }

  if (totalFailing > 0) {
    return {
      detail: `DNS failing on ${formatCount(totalFailing)} ${totalFailing === 1 ? "domain" : "domains"}`,
      total: totalFailing,
      urgent: true,
    };
  }

  if (totalWarning > 0) {
    return {
      detail: `DNS warnings on ${formatCount(totalWarning)} ${totalWarning === 1 ? "domain" : "domains"}`,
      total: totalWarning,
      urgent: false,
    };
  }

  return {
    detail: "All domains passing",
    total: 0,
    urgent: false,
  };
};

/** Filters and sorts Organization health rows cleanly for the table and phone list. */
export const filterAndSortHealthOrganizations = (
  rows: readonly OrganizationHealthRow[],
  options: {
    readonly filter: HealthFilter;
    readonly search: string;
    readonly sort: HealthSort;
  }
) => {
  const query = options.search.trim().toLowerCase();

  const filtered = rows.filter((row) => {
    if (options.filter === "attention" && !organizationNeedsAttention(row)) {
      return false;
    }

    if (options.filter === "paused" && row.pausedCampaigns.length === 0) {
      return false;
    }

    if (options.filter === "quota" && !isHardQuotaReached(row)) {
      return false;
    }

    if (query !== "" && !row.organizationName.toLowerCase().includes(query)) {
      return false;
    }

    return true;
  });

  const compare = Order.make<OrganizationHealthRow>((left, right) => {
    const compareName = () =>
      Order.String(left.organizationName, right.organizationName);

    if (options.sort === "name") {
      return compareName();
    }

    if (options.sort === "usage") {
      return left.monthlySentCount === right.monthlySentCount
        ? compareName()
        : Order.Number(right.monthlySentCount, left.monthlySentCount);
    }

    if (options.sort === "bounce") {
      const leftBounce = bounceRatePercent(left);
      const rightBounce = bounceRatePercent(right);

      return leftBounce === rightBounce
        ? compareName()
        : Order.Number(rightBounce, leftBounce);
    }

    const leftRank = resolveOrganizationHealthBadge(left).rank;
    const rightRank = resolveOrganizationHealthBadge(right).rank;

    if (leftRank !== rightRank) {
      return Order.Number(leftRank, rightRank);
    }

    if (right.monthlySentCount !== left.monthlySentCount) {
      return Order.Number(right.monthlySentCount, left.monthlySentCount);
    }

    return compareName();
  });

  return Arr.sort(filtered, compare);
};

const DIGITS_ONLY = /^\d+$/u;

interface ParsedOptionalQuota {
  readonly error: string | null;
  readonly value: number | null;
}

const parseOptionalPositiveInt = (raw: string, fieldLabel: string) => {
  const cleaned = raw.trim().replaceAll(",", "");

  if (cleaned === "") {
    return { error: null, value: null } satisfies ParsedOptionalQuota;
  }

  if (!DIGITS_ONLY.test(cleaned)) {
    return {
      error: `${fieldLabel} must be a whole number of 1 or more.`,
      value: null,
    } satisfies ParsedOptionalQuota;
  }

  const parsed = Number(cleaned);

  if (
    !Number.isSafeInteger(parsed) ||
    parsed < 1 ||
    parsed > MAX_ORGANIZATION_SEND_QUOTA
  ) {
    return {
      error: `${fieldLabel} must be between 1 and ${formatCount(MAX_ORGANIZATION_SEND_QUOTA)}.`,
      value: null,
    } satisfies ParsedOptionalQuota;
  }

  return { error: null, value: parsed } satisfies ParsedOptionalQuota;
};

const decodeQuotaPayload = Schema.decodeUnknownOption(
  SetOrganizationSendQuotaInput
);

/** Parses and validates the Set Monthly Send Quota form through the shared `@repo/domain` schema (L-2). */
export const validateOrgQuotaForm = (softRaw: string, hardRaw: string) => {
  const soft = parseOptionalPositiveInt(softRaw, "Soft alert threshold");
  const hard = parseOptionalPositiveInt(hardRaw, "Hard send cap");

  if (soft.error !== null || hard.error !== null) {
    return {
      hardError: hard.error,
      ok: false as const,
      softError: soft.error,
    };
  }

  if (soft.value !== null && hard.value !== null && soft.value > hard.value) {
    return {
      hardError: null,
      ok: false as const,
      softError:
        "Soft alert threshold must be less than or equal to the hard send cap.",
    };
  }

  const decoded = decodeQuotaPayload({
    monthlyHardSendQuota: hard.value,
    monthlySoftSendQuota: soft.value,
  });

  if (Option.isNone(decoded)) {
    return {
      hardError: null,
      ok: false as const,
      softError:
        "Soft alert threshold must be less than or equal to the hard send cap.",
    };
  }

  return {
    hardError: null,
    ok: true as const,
    payload: decoded.value,
    softError: null,
  };
};
