import { Schema } from "effect";

import {
  exceedsComplaintRateLimit,
  exceedsHardBounceRateLimit,
} from "./campaign-guardrails.ts";

/**
 * Canonical recipient mailbox-provider buckets used for per-ISP deliverability
 * reporting so a single-ISP block (such as Outlook `550 5.7.515`) cannot hide
 * behind healthy aggregate delivery totals.
 */
export const MailboxProviderSchema = Schema.Literals([
  "gmail",
  "outlook",
  "yahoo",
  "apple",
  "other",
]);

export type MailboxProvider = typeof MailboxProviderSchema.Type;

const ISP_SPIKE_MIN_SENT = 25;

const GMAIL_DOMAINS = new Set(["gmail.com", "googlemail.com"]);

const OUTLOOK_EXACT_DOMAINS = new Set([
  "outlook.com",
  "hotmail.com",
  "live.com",
  "msn.com",
]);

const OUTLOOK_REGIONAL_BRANDS = new Set(["outlook", "hotmail", "live"]);

const YAHOO_EXACT_DOMAINS = new Set([
  "yahoo.com",
  "ymail.com",
  "rocketmail.com",
  "aol.com",
  "aim.com",
  "verizon.net",
]);

const APPLE_DOMAINS = new Set(["icloud.com", "me.com", "mac.com"]);

const SECOND_LEVEL_TLDS = new Set(["co", "com", "ne", "org"]);

const REPURPOSED_CCTLDS = new Set(["ai", "co", "io", "me", "tv"]);

const CCTLD_PATTERN = /^[a-z]{2}$/u;

const TRAILING_DOT = /\.$/u;

const extractDomain = (emailOrDomain: string | null | undefined) => {
  if (emailOrDomain === null || emailOrDomain === undefined) {
    return "";
  }

  const trimmed = emailOrDomain.trim().toLowerCase();

  if (trimmed === "") {
    return "";
  }

  const atIndex = trimmed.lastIndexOf("@");
  const rawDomain = atIndex === -1 ? trimmed : trimmed.slice(atIndex + 1);

  return rawDomain.replace(TRAILING_DOT, "");
};

const matchesRegionalBrand = (
  labels: readonly string[],
  brands: ReadonlySet<string>
) => {
  const [brand, second, third] = labels;

  if (brand === undefined || !brands.has(brand)) {
    return false;
  }

  if (
    labels.length === 2 &&
    second !== undefined &&
    CCTLD_PATTERN.test(second) &&
    !REPURPOSED_CCTLDS.has(second)
  ) {
    return true;
  }

  return (
    labels.length === 3 &&
    second !== undefined &&
    third !== undefined &&
    SECOND_LEVEL_TLDS.has(second) &&
    CCTLD_PATTERN.test(third)
  );
};

const YAHOO_REGIONAL_BRANDS = new Set(["yahoo"]);

/**
 * Classifies a recipient email address or domain into one of Mailquilt's 5
 * canonical mailbox-provider buckets (`gmail`, `outlook`, `yahoo`, `apple`,
 * or `other`).
 */
export const classifyMailboxProvider = (
  emailOrDomain: string | null | undefined
) => {
  const domain = extractDomain(emailOrDomain);

  if (domain === "") {
    return "other" as const;
  }

  if (GMAIL_DOMAINS.has(domain)) {
    return "gmail" as const;
  }

  if (OUTLOOK_EXACT_DOMAINS.has(domain)) {
    return "outlook" as const;
  }

  if (YAHOO_EXACT_DOMAINS.has(domain)) {
    return "yahoo" as const;
  }

  if (APPLE_DOMAINS.has(domain)) {
    return "apple" as const;
  }

  const labels = domain.split(".");

  if (matchesRegionalBrand(labels, OUTLOOK_REGIONAL_BRANDS)) {
    return "outlook" as const;
  }

  if (matchesRegionalBrand(labels, YAHOO_REGIONAL_BRANDS)) {
    return "yahoo" as const;
  }

  return "other" as const;
};

/**
 * Evaluates whether a single mailbox provider's Campaign metrics cross
 * Mailquilt's hard-bounce (`>= 2.0%`) or complaint (`>= 0.08%`) guardrail
 * thresholds on meaningful volume (`>= 25` sends).
 */
export const evaluateIspSpike = (row: {
  readonly bounced: number;
  readonly complained: number;
  readonly delivered: number;
  readonly hardBounced: number;
  readonly sent: number;
}) => {
  const asyncBounced = Math.max(0, row.sent - row.delivered);
  const syncBounced = Math.max(0, row.bounced - asyncBounced);
  const bounceDenominator = row.sent + syncBounced;

  const complaintSpike =
    row.sent >= ISP_SPIKE_MIN_SENT &&
    exceedsComplaintRateLimit(row.complained, row.sent);

  const hardBounceSpike =
    bounceDenominator >= ISP_SPIKE_MIN_SENT &&
    exceedsHardBounceRateLimit(row.hardBounced, bounceDenominator);

  return {
    bounceDenominator,
    complaintSpike,
    hardBounceSpike,
    hasSpike: complaintSpike || hardBounceSpike,
  };
};
