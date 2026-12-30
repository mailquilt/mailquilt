import { Schema } from "effect";

import { noNulCharacters } from "../shared/no-nul-characters.ts";

/**
 * Why a Campaign is paused: `"manual"` when a member paused it,
 * `"complaint-rate"` or `"hard-bounce-rate"` when live delivery feedback
 * crossed an auto-pause ceiling, `"sample-failed"` when the 30-minute
 * sample-first check exceeded a ceiling, or `"ses-tenant-disabled"` when AWS
 * SES disabled sending for the connection's configured tenant.
 */
export const CampaignPauseReasonSchema = Schema.Literals([
  "manual",
  "complaint-rate",
  "hard-bounce-rate",
  "sample-failed",
  "ses-tenant-disabled",
]);

export type CampaignPauseReason = typeof CampaignPauseReasonSchema.Type;

export type AutoPauseReason = Exclude<CampaignPauseReason, "manual">;

/** True when `reason` is an automated deliverability guardrail pause rather than a manual pause. */
export const isAutoPauseReason = (
  reason: CampaignPauseReason | null
): reason is AutoPauseReason =>
  reason === "complaint-rate" ||
  reason === "hard-bounce-rate" ||
  reason === "sample-failed" ||
  reason === "ses-tenant-disabled";

/** Human-readable explanation recorded when a Campaign is paused automatically. */
export const CampaignPauseDetail = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a pause detail." }),
  noNulCharacters
);

/** Number of recipients included in a Campaign's initial sample-first slice. */
export const SampleSize = Schema.Int.check(Schema.isGreaterThan(0));

const AUTO_PAUSE_MIN_SENT = 100;

/** Minimum total recipients required to run Sample-first sending; smaller sends skip it automatically. */
export const SAMPLE_FIRST_MIN_RECIPIENTS = 200;

/** Target fraction of recipients sent in the Sample-first slice (5%). */
export const SAMPLE_FIRST_RATE = 0.05;

/** Lower bound for a Sample-first slice size. */
export const SAMPLE_FIRST_MIN_SIZE = 100;

/** Upper bound for a Sample-first slice size. */
export const SAMPLE_FIRST_MAX_SIZE = 1000;

/** Delay in minutes after the sample finishes sending before evaluating delivery health. */
export const SAMPLE_FIRST_WAIT_MINUTES = 30;

const COMPLAINT_DENOMINATOR = 1250;

const HARD_BOUNCE_DENOMINATOR = 50;

const ONE_HUNDRED = 100;

/**
 * Whether a specific Provider Connection can report asynchronous bounce and
 * complaint feedback. Amazon SES qualifies unconditionally (even though
 * `SesAccount.snsConfirmedAt` tracks SNS subscription confirmation, SES remains
 * eligible for backward compatibility with existing connections); Mailgun,
 * Postmark, SendGrid, and Lettermint qualify only when `webhookConfigured` is
 * `true`; SMTP connections qualify when either an IMAP bounce mailbox or a
 * signed feedback webhook is configured.
 */
export const isFeedbackCapableConnection = (
  connection:
    | {
        readonly provider: "ses";
      }
    | {
        readonly mailgun: { readonly webhookConfigured: boolean };
        readonly provider: "mailgun";
      }
    | {
        readonly postmark: { readonly webhookConfigured: boolean };
        readonly provider: "postmark";
      }
    | {
        readonly provider: "sendgrid";
        readonly sendgrid: { readonly webhookConfigured: boolean };
      }
    | {
        readonly lettermint: { readonly webhookConfigured: boolean };
        readonly provider: "lettermint";
      }
    | {
        readonly bounceMailbox: object | null;
        readonly provider: "smtp";
        readonly webhookConfigured: boolean;
      }
) => {
  if (connection.provider === "ses") {
    return true;
  }

  if (connection.provider === "mailgun") {
    return connection.mailgun.webhookConfigured;
  }

  if (connection.provider === "postmark") {
    return connection.postmark.webhookConfigured;
  }

  if (connection.provider === "sendgrid") {
    return connection.sendgrid.webhookConfigured;
  }

  if (connection.provider === "lettermint") {
    return connection.lettermint.webhookConfigured;
  }

  return connection.bounceMailbox !== null || connection.webhookConfigured;
};

/**
 * Computes the Sample-first slice size for an audience of `recipientsTotal`
 * contacts: `null` below 200 recipients (skipped automatically), otherwise
 * 5% rounded to the nearest whole number and clamped to 100–1,000.
 */
export const computeSampleSize = (recipientsTotal: number) => {
  if (recipientsTotal < SAMPLE_FIRST_MIN_RECIPIENTS) {
    return null;
  }

  const raw = Math.round(recipientsTotal * SAMPLE_FIRST_RATE);

  return Math.min(SAMPLE_FIRST_MAX_SIZE, Math.max(SAMPLE_FIRST_MIN_SIZE, raw));
};

/** Formats a complaint rate percentage (e.g. `"0.0%"`, `"0.28%"`). */
export const formatComplaintRate = (complained: number, sent: number) => {
  if (sent <= 0 || complained <= 0) {
    return "0.0%";
  }

  return `${((complained / sent) * ONE_HUNDRED).toFixed(2)}%`;
};

/** Formats a hard-bounce rate percentage (e.g. `"0.0%"`, `"5.8%"`). */
export const formatHardBounceRate = (hardBounced: number, sent: number) => {
  if (sent <= 0 || hardBounced <= 0) {
    return "0.0%";
  }

  return `${((hardBounced / sent) * ONE_HUNDRED).toFixed(1)}%`;
};

/** Whether complaint rate meets or exceeds the 0.08% auto-pause ceiling (`complained / sent >= 0.0008`). */
export const exceedsComplaintRateLimit = (complained: number, sent: number) =>
  sent > 0 && complained * COMPLAINT_DENOMINATOR >= sent;

/** Whether hard-bounce rate meets or exceeds the 2.0% auto-pause ceiling (`hardBounced / sent >= 0.02`). */
export const exceedsHardBounceRateLimit = (hardBounced: number, sent: number) =>
  sent > 0 && hardBounced * HARD_BOUNCE_DENOMINATOR >= sent;

/**
 * Evaluates a Campaign's delivery totals against the automatic pause ceilings.
 * Returns `null` when healthy or when `enforceMinSent` is true (default) and
 * `sent < 100`. Uses exact integer comparisons so boundary ratios like 0.08%
 * and 2.0% never suffer floating-point drift.
 */
export const evaluateDeliveryHealth = (counts: {
  readonly complained: number;
  readonly enforceMinSent?: boolean;
  readonly hardBounced: number;
  readonly sent: number;
}) => {
  if (counts.sent <= 0) {
    return null;
  }

  if (counts.enforceMinSent !== false && counts.sent < AUTO_PAUSE_MIN_SENT) {
    return null;
  }

  if (exceedsComplaintRateLimit(counts.complained, counts.sent)) {
    const rate = formatComplaintRate(counts.complained, counts.sent);

    return {
      detail: `Complaint rate reached ${rate} (${counts.complained} of ${counts.sent} sent, limit: 0.08%).`,
      reason: "complaint-rate" as const,
    };
  }

  if (exceedsHardBounceRateLimit(counts.hardBounced, counts.sent)) {
    const rate = formatHardBounceRate(counts.hardBounced, counts.sent);

    return {
      detail: `Hard-bounce rate reached ${rate} (${counts.hardBounced} of ${counts.sent} sent, limit: 2.0%).`,
      reason: "hard-bounce-rate" as const,
    };
  }

  return null;
};

/**
 * Evaluates a Sample-first batch after its 30-minute health check window.
 * Returns `null` when at least one sample email was sent and both complaint
 * (< 0.08%) and hard-bounce (< 2.0%) rates stayed under the ceilings.
 */
export const evaluateSampleHealth = (counts: {
  readonly complained: number;
  readonly hardBounced: number;
  readonly sent: number;
}) => {
  if (counts.sent <= 0) {
    return {
      detail:
        "No sample emails were delivered; all sample sends failed before delivery.",
      reason: "sample-failed" as const,
    };
  }

  if (exceedsComplaintRateLimit(counts.complained, counts.sent)) {
    const rate = formatComplaintRate(counts.complained, counts.sent);

    return {
      detail: `Sample complaint rate reached ${rate} (${counts.complained} of ${counts.sent} sample recipients, limit: 0.08%).`,
      reason: "sample-failed" as const,
    };
  }

  if (exceedsHardBounceRateLimit(counts.hardBounced, counts.sent)) {
    const rate = formatHardBounceRate(counts.hardBounced, counts.sent);

    return {
      detail: `Sample hard-bounce rate reached ${rate} (${counts.hardBounced} of ${counts.sent} sample recipients, limit: 2.0%).`,
      reason: "sample-failed" as const,
    };
  }

  return null;
};
