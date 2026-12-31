import { Option } from "effect";
import { HttpClientRequest } from "effect/http";

import type {
  BillingStatus,
  Plan,
  ReadOnlyReminderDay,
  UsageAlertThreshold,
} from "../billing/billing.ts";
import {
  PAST_DUE_GRACE_DAYS,
  READ_ONLY_RETENTION_DAYS,
} from "../billing/billing.ts";
import type { AutoPauseReason } from "../campaigns/campaign-guardrails.ts";
import { INVITATION_LIFETIME_DAYS } from "../organizations/invitation.ts";
import { ORGANIZATION_TRANSFER_LIFETIME_DAYS } from "../organizations/organization-transfer.ts";
import type { Role } from "../organizations/organization.ts";
import type {
  SesEnforcementStatus,
  SesTenantStatusOrigin,
} from "../providers/provider-connection.ts";
import { escapeHtml } from "../shared/html-scan.ts";

/**
 * The subject of the email that verifies a new account's address. The
 * dashboard searches the inbox for it, so the mailer and the dashboard must
 * share this one value.
 */
export const VERIFICATION_EMAIL_SUBJECT =
  "Verify your email address for Mailquilt";

/**
 * The subject of a test email sent through a Provider Connection. The
 * dashboard tells people to look for it, so both share this one value.
 */
export const TEST_EMAIL_SUBJECT = "Mailquilt test email";

/**
 * How many test emails one person may send, across Organizations, and in
 * how many minutes. The API enforces it and the dashboard quotes it.
 */
export const TEST_EMAIL_LIMIT = { max: 10, minutes: 10 } as const;

/** The subject of the email inviting someone to join an Organization. */
export const invitationEmailSubject = (organizationName: string) =>
  `You're invited to join ${organizationName} on Mailquilt`;

const organizationTransferRequestEmailSubject = (organizationName: string) =>
  `Ownership transfer request for ${organizationName} on Mailquilt`;

const organizationTransferCancelledEmailSubject = (organizationName: string) =>
  `Ownership transfer cancelled for ${organizationName}`;

const organizationTransferCompletedEmailSubject = (organizationName: string) =>
  `Ownership transfer completed for ${organizationName}`;

/** The subject of the email carrying a one-time magic sign-in link. */
export const MAGIC_LINK_EMAIL_SUBJECT = "Sign in to Mailquilt";

/** The subject of the email carrying a password reset link. */
export const PASSWORD_RESET_EMAIL_SUBJECT = "Reset your Mailquilt password";

/** The subject of a security alert email sent to an Organization's owners. */
export const securityAlertEmailSubject = (
  organizationName: string,
  action: string
) => `Security alert for ${organizationName}: ${action}`;

/** The subject of an automatic Campaign pause alert sent to an Organization's owners. */
export const campaignAutoPausedEmailSubject = (organizationName: string) =>
  `Campaign paused automatically in ${organizationName}`;

/** The subject of an Amazon SES account health alert sent to an Organization's owners. */
export const sesHealthAlertEmailSubject = (
  organizationName: string,
  connectionName: string
) =>
  `Action required: Amazon SES issue on ${connectionName} in ${organizationName}`;

const sesTenantDisabledEmailSubject = (
  organizationName: string,
  tenantName: string
) =>
  `Action required: Amazon SES tenant ${tenantName} disabled in ${organizationName}`;

/** The subject of a payment-failure grace alert sent to a Billing Account's owners. */
export const BILLING_PAYMENT_FAILED_EMAIL_SUBJECT =
  "Action required: your Mailquilt payment failed";

/** The subject of a read-only export/deletion reminder email sent at days 1, 23, and 29. */
export const billingReadOnlyReminderEmailSubject = (
  day: ReadOnlyReminderDay
) => {
  if (day === 29) {
    return "Final notice: your Mailquilt data will be permanently deleted in 1 day";
  }

  if (day === 23) {
    return "Reminder: 7 days left to export your Mailquilt data before deletion";
  }

  return "Your Mailquilt billing account is now read-only";
};

/** The subject of a hosted 80% or 100% monthly send-volume alert email sent to Billing Account owners. */
export const billingUsageAlertEmailSubject = (
  threshold: UsageAlertThreshold
) => {
  if (threshold === 100) {
    return "Action required: you've reached 100% of your Mailquilt send volume";
  }

  return "Heads up: you've reached 80% of your Mailquilt send volume";
};

/** Subject line for the once-per-period per-Organization soft send quota alert email. */
export const organizationSoftQuotaAlertEmailSubject = (
  organizationName: string
) => `${organizationName} reached its monthly soft send alert threshold`;

/** The subject of a >10M/month high-volume verification decision email sent to Billing Account owners. */
export const billingHighVolumeVerificationEmailSubject = (
  outcome: "approved" | "declined" | "revoked"
) => {
  if (outcome === "approved") {
    return "Your >10M/month sending limit is approved";
  }

  if (outcome === "revoked") {
    return "Your >10M/month verification status has changed";
  }

  return "Update on your >10M/month verification request";
};

/** Public path where the official dark-background Mailquilt logo PNG is served for app emails. */
export const EMAIL_LOGO_PATH = "/mailquilt-logo-dark.png";

const DISPLAY_FONT =
  "Space Grotesk,-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";

const BODY_FONT =
  "Instrument Sans,-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif";

const PREHEADER_PADDING = "&#847;&zwnj;&nbsp;".repeat(40);

const HTTP_URL_FORBIDDEN_CHARS = /[\s\\]/u;

const hasAsciiControlChar = (value: string) => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.codePointAt(index);

    if (code !== undefined && (code <= 0x1f || code === 0x7f)) {
      return true;
    }
  }

  return false;
};

const parseStrictHttpUrl = (raw: string) => {
  const trimmed = raw.trim();

  if (
    trimmed === "" ||
    HTTP_URL_FORBIDDEN_CHARS.test(trimmed) ||
    hasAsciiControlChar(trimmed)
  ) {
    return null;
  }

  const parsed = HttpClientRequest.toUrl(HttpClientRequest.get(trimmed));

  if (Option.isNone(parsed)) {
    return null;
  }

  const url = parsed.value;

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return null;
  }

  return { trimmed, url };
};

const PUBLIC_TLD = /^[a-z]{2,}$/u;

const DOT = ".";

const NON_PUBLIC_HOST_SUFFIXES = [".localhost", ".local", ".internal"] as const;

const stripTrailingDots = (value: string) => {
  let end = value.length;

  while (end > 0 && value.at(end - 1) === DOT) {
    end -= 1;
  }

  return value.slice(0, end);
};

const isPublicHttpsHost = (hostname: string) => {
  const normalized = stripTrailingDots(hostname.toLowerCase());

  if (
    normalized === "" ||
    normalized === "localhost" ||
    normalized.includes(":")
  ) {
    return false;
  }

  for (const suffix of NON_PUBLIC_HOST_SUFFIXES) {
    if (normalized.endsWith(suffix)) {
      return false;
    }
  }

  const labels = normalized.split(".");

  if (labels.length < 2) {
    return false;
  }

  const tld = labels.at(-1) ?? "";

  return PUBLIC_TLD.test(tld);
};

const logoUrlFromOrigin = (appOrigin?: string | null) => {
  if (appOrigin === undefined || appOrigin === null) {
    return null;
  }

  const parsed = parseStrictHttpUrl(appOrigin);

  if (parsed === null) {
    return null;
  }

  const { url } = parsed;

  if (
    url.protocol !== "https:" ||
    url.username !== "" ||
    url.password !== "" ||
    !isPublicHttpsHost(url.hostname)
  ) {
    return null;
  }

  return `${url.origin}${EMAIL_LOGO_PATH}`;
};

const roleWithArticle = (role: Role) => {
  if (role === "owner") {
    return "an owner";
  }

  if (role === "admin") {
    return "an admin";
  }

  return "a member";
};

const EMAIL_STYLES = [
  ":root{color-scheme:light dark;supported-color-schemes:light dark}",
  "body{margin:0;padding:0;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%}",
  "table,td{border-collapse:collapse;mso-table-lspace:0pt;mso-table-rspace:0pt}",
  "img{border:0;outline:none;text-decoration:none;-ms-interpolation-mode:bicubic}",
  "@media only screen and (max-width:600px){",
  ".mq-outer{padding:12px !important}",
  ".mq-header{padding:10px 12px 14px !important}",
  ".mq-block{padding:24px 20px 22px !important}",
  ".mq-title{font-size:21px !important}",
  ".mq-btn-wrap,.mq-btn-link{display:block !important;width:100% !important;box-sizing:border-box !important;text-align:center !important}",
  ".mq-kv-label{width:92px !important}",
  "}",
  "@media (prefers-color-scheme:dark){",
  "body,.mq-outer-bg,.mq-outer{background-color:#0c0c0e !important}",
  ".mq-frame{background-color:#111113 !important;border:1px solid #27272a !important}",
  ".mq-block{background-color:#18181b !important}",
  ".mq-title,.mq-kv-val{color:#f0f6fc !important}",
  ".mq-title-muted,.mq-subtle,.mq-kv-label{color:#8b949e !important}",
  ".mq-body,.mq-link{color:#a1a1aa !important}",
  ".mq-rule,.mq-kv-row{border-color:#27272a !important}",
  ".mq-btn{background-color:#f0f6fc !important}",
  ".mq-btn-link{color:#111113 !important}",
  "}",
].join("");

interface DetailRow {
  readonly label: string;
  readonly value: string;
  readonly emphasis?: boolean;
}

interface ActionSection {
  readonly kind: "action";
  readonly buttonLabel: string;
  readonly url: string;
}

interface DetailsSection {
  readonly kind: "details";
  readonly rows: readonly DetailRow[];
}

interface PlainSection {
  readonly kind: "none";
}

interface InkFrameEmailSpec {
  readonly title: string;
  readonly preheader: string;
  readonly heading: string;
  readonly headingMuted?: string;
  readonly bodyHtml: string;
  readonly section: ActionSection | DetailsSection | PlainSection;
  readonly followUpSection?: ActionSection | undefined;
  readonly note: string;
  readonly appOrigin?: string | null | undefined;
  readonly footer?:
    | {
        readonly postalAddress?: string | null | undefined;
        readonly unsubscribeUrl?: string | null | undefined;
      }
    | undefined;
}

const safeActionHref = (url: string) => {
  const parsed = parseStrictHttpUrl(url);

  return parsed === null ? null : parsed.trimmed;
};

const renderActionSection = (section: ActionSection) => {
  const href = safeActionHref(section.url);
  const escapedUrl = escapeHtml(href ?? section.url);
  const escapedLabel = escapeHtml(section.buttonLabel);

  if (href === null) {
    return "";
  }

  return [
    '<table class="mq-btn-wrap" role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 0">',
    "<tr>",
    `<td class="mq-btn" align="center" bgcolor="#111113" style="background-color:#111113;border-radius:7px">`,
    `<a class="mq-btn-link" href="${escapedUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:13px 22px;font-family:${BODY_FONT};font-size:14px;font-weight:600;line-height:1;color:#ffffff;text-decoration:none;border-radius:7px">${escapedLabel}</a>`,
    "</td>",
    "</tr>",
    "</table>",
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 0">',
    "<tr>",
    `<td class="mq-rule" style="border-top:1px solid #e4e4e7;padding-top:18px;font-family:${BODY_FONT};font-size:12.5px;line-height:1.55;color:#6b6b73">`,
    "If the button doesn&#8217;t open, copy and paste this link into your browser:<br>",
    `<a class="mq-link" href="${escapedUrl}" target="_blank" rel="noopener noreferrer" style="color:#52525b;text-decoration:underline;word-break:break-all;overflow-wrap:anywhere">${escapedUrl}</a>`,
    "</td>",
    "</tr>",
    "</table>",
  ].join("");
};

const renderDetailsSection = (section: DetailsSection) => {
  const rowsHtml = section.rows
    .map((row, index) => {
      const topBorder = index > 0 ? "border-top:1px solid #e4e4e7;" : "";
      const rowClass = index > 0 ? "mq-kv-row" : "";
      const fontWeight = row.emphasis === true ? "600" : "400";

      return [
        "<tr>",
        `<td class="mq-kv-label ${rowClass}" valign="top" width="112" style="width:112px;padding:10px 16px 10px 0;${topBorder}font-family:${BODY_FONT};font-size:13.5px;font-weight:500;line-height:1.5;color:#6b6b73;white-space:nowrap">${escapeHtml(row.label)}</td>`,
        `<td class="mq-kv-val ${rowClass}" valign="top" style="padding:10px 0;${topBorder}font-family:${BODY_FONT};font-size:13.5px;font-weight:${fontWeight};line-height:1.5;color:#111113;overflow-wrap:anywhere">${escapeHtml(row.value)}</td>`,
        "</tr>",
      ].join("");
    })
    .join("");

  return [
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:22px 0 0">',
    "<tr>",
    '<td class="mq-rule" style="border-top:1px solid #e4e4e7;border-bottom:1px solid #e4e4e7;padding:2px 0">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">',
    rowsHtml,
    "</table>",
    "</td>",
    "</tr>",
    "</table>",
  ].join("");
};

const renderSection = (
  section: ActionSection | DetailsSection | PlainSection
) => {
  if (section.kind === "action") {
    return renderActionSection(section);
  }

  if (section.kind === "details") {
    return renderDetailsSection(section);
  }

  return "";
};

const renderHeaderBrand = (logoUrl: string | null) => {
  if (logoUrl !== null) {
    return `<img src="${escapeHtml(logoUrl)}" alt="Mailquilt" width="98" height="22" style="display:block;border:0;width:98px;height:22px;font-family:${DISPLAY_FONT};font-size:17px;font-weight:700;letter-spacing:-0.03em;color:#f0f6fc">`;
  }

  return `<span style="font-family:${DISPLAY_FONT};font-size:18px;font-weight:700;letter-spacing:-0.04em;line-height:1;color:#f0f6fc">Mailquilt</span>`;
};

const renderOptionalFooter = (footer: InkFrameEmailSpec["footer"]) => {
  if (footer === undefined) {
    return "";
  }

  const parts: string[] = [];
  const trimmedAddress = footer.postalAddress?.trim() ?? "";

  if (trimmedAddress !== "") {
    parts.push(
      `<div style="margin:0 0 6px">${escapeHtml(trimmedAddress)}</div>`
    );
  }

  const trimmedUnsubUrl = footer.unsubscribeUrl?.trim() ?? "";

  const safeUnsubHref =
    trimmedUnsubUrl === "" ? null : safeActionHref(trimmedUnsubUrl);

  if (safeUnsubHref !== null) {
    parts.push(
      `<div>You’re receiving this because you signed up for Mailquilt Cloud. <a class="mq-link" href="${escapeHtml(safeUnsubHref)}" target="_blank" rel="noopener noreferrer" style="color:#71717a;text-decoration:underline">Unsubscribe from onboarding emails</a>.</div>`
    );
  }

  if (parts.length === 0) {
    return "";
  }

  return [
    "<tr>",
    `<td class="mq-subtle" style="padding:14px 16px 4px;font-family:${BODY_FONT};font-size:12px;line-height:1.55;color:#a1a1aa;text-align:center">${parts.join("")}</td>`,
    "</tr>",
  ].join("");
};

const renderInkFrameHtml = (spec: InkFrameEmailSpec) => {
  const logoUrl = logoUrlFromOrigin(spec.appOrigin);

  const mutedHeading =
    spec.headingMuted === undefined || spec.headingMuted === ""
      ? ""
      : ` <span class="mq-title-muted" style="color:#71717a;font-weight:600">${escapeHtml(spec.headingMuted)}</span>`;

  const middleHtml = `${renderSection(spec.section)}${
    spec.followUpSection === undefined
      ? ""
      : renderActionSection(spec.followUpSection)
  }`;

  const noteTopBorder =
    spec.section.kind === "none"
      ? "margin:24px 0 0;padding-top:18px;border-top:1px solid #e4e4e7;"
      : "margin:20px 0 0;";

  const noteClass =
    spec.section.kind === "none" ? "mq-subtle mq-rule" : "mq-subtle";

  return [
    '<!doctype html><html lang="en" xmlns="http://www.w3.org/1999/xhtml"><head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta http-equiv="x-ua-compatible" content="ie=edge">',
    '<meta name="color-scheme" content="light dark">',
    '<meta name="supported-color-schemes" content="light dark">',
    `<title>${escapeHtml(spec.title)}</title>`,
    `<style>${EMAIL_STYLES}</style>`,
    "</head>",
    `<body style="margin:0;padding:0;background-color:#f4f4f5;font-family:${BODY_FONT};color:#111113">`,
    `<div style="display:none;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:#f4f4f5">${escapeHtml(spec.preheader)}${PREHEADER_PADDING}</div>`,
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="mq-outer-bg" bgcolor="#f4f4f5" style="background-color:#f4f4f5">',
    "<tr>",
    '<td class="mq-outer" align="center" style="padding:28px 16px">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="mq-frame" bgcolor="#111113" style="max-width:560px;background-color:#111113;border-radius:14px;border-collapse:separate">',
    "<tr>",
    '<td style="padding:8px">',
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">',
    "<tr>",
    `<td class="mq-header" style="padding:12px 16px 14px">${renderHeaderBrand(logoUrl)}</td>`,
    "</tr>",
    "<tr>",
    `<td class="mq-block" bgcolor="#ffffff" style="background-color:#ffffff;border-radius:8px;padding:32px 34px 28px">`,
    `<h1 class="mq-title" style="margin:0 0 12px;font-family:${DISPLAY_FONT};font-size:24px;line-height:1.2;letter-spacing:-0.025em;font-weight:600;color:#111113">${escapeHtml(spec.heading)}${mutedHeading}</h1>`,
    `<p class="mq-body" style="margin:0;font-family:${BODY_FONT};font-size:15px;line-height:1.6;color:#52525b">${spec.bodyHtml}</p>`,
    middleHtml,
    `<p class="${noteClass}" style="${noteTopBorder}font-family:${BODY_FONT};font-size:13px;line-height:1.55;color:#6b6b73">${escapeHtml(spec.note)}</p>`,
    "</td>",
    "</tr>",
    renderOptionalFooter(spec.footer),
    "</table>",
    "</td>",
    "</tr>",
    "</table>",
    "</td>",
    "</tr>",
    "</table>",
    "</body></html>",
  ].join("");
};

/** Renders the HTML and plain-text parts of the new-account email verification message. */
export const emailVerificationContent = (input: {
  readonly url: string;
  readonly appOrigin?: string | null | undefined;
}) => {
  const subject = VERIFICATION_EMAIL_SUBJECT;

  return {
    html: renderInkFrameHtml({
      appOrigin: input.appOrigin,
      bodyHtml: escapeHtml(
        "Open the link below to confirm your email address and finish creating your Mailquilt account."
      ),
      heading: "Verify your email",
      note: "This link works for one hour. If you didn’t sign up for Mailquilt, you can ignore this email.",
      preheader:
        "Confirm your email address within one hour to finish setting up your Mailquilt account.",
      section: {
        buttonLabel: "Verify email address",
        kind: "action",
        url: input.url,
      },
      title: subject,
    }),
    subject,
    text: [
      "Verify your email",
      "",
      "Open the link below to confirm your email address and finish creating your Mailquilt account:",
      "",
      input.url,
      "",
      "This link works for one hour. If you didn't sign up for Mailquilt, you can ignore this email.",
    ].join("\n"),
  };
};

/** Renders the HTML and plain-text parts of the one-time magic-link sign-in message. */
export const magicLinkEmailContent = (input: {
  readonly url: string;
  readonly appOrigin?: string | null | undefined;
}) => {
  const subject = MAGIC_LINK_EMAIL_SUBJECT;

  return {
    html: renderInkFrameHtml({
      appOrigin: input.appOrigin,
      bodyHtml: escapeHtml(
        "Use the link below to sign in to your Mailquilt account without a password."
      ),
      heading: "Sign in to Mailquilt",
      note: "This link can only be used once and expires in 5 minutes. If you didn’t ask for it, you can ignore this email.",
      preheader:
        "Your one-time sign-in link is ready. It expires in 5 minutes.",
      section: {
        buttonLabel: "Sign in to Mailquilt",
        kind: "action",
        url: input.url,
      },
      title: subject,
    }),
    subject,
    text: [
      "Sign in to Mailquilt",
      "",
      "Use the link below to sign in to your Mailquilt account without a password:",
      "",
      input.url,
      "",
      "This link can only be used once and expires in 5 minutes. If you didn't ask for it, you can ignore this email.",
    ].join("\n"),
  };
};

/** Renders the HTML and plain-text parts of the password reset message. */
export const passwordResetEmailContent = (input: {
  readonly url: string;
  readonly appOrigin?: string | null | undefined;
}) => {
  const subject = PASSWORD_RESET_EMAIL_SUBJECT;

  return {
    html: renderInkFrameHtml({
      appOrigin: input.appOrigin,
      bodyHtml: escapeHtml(
        "Someone asked to reset the password for your Mailquilt account. Choose a new password using the link below."
      ),
      heading: "Reset your password",
      note: "This link works once for one hour, and resetting your password signs out all active sessions. If you didn’t ask for this, you can ignore this email and your password won’t change.",
      preheader:
        "Choose a new password within one hour. Your current password won’t change unless you do.",
      section: {
        buttonLabel: "Reset password",
        kind: "action",
        url: input.url,
      },
      title: subject,
    }),
    subject,
    text: [
      "Reset your password",
      "",
      "Someone asked to reset the password for your Mailquilt account. Choose a new password using the link below:",
      "",
      input.url,
      "",
      "This link works once for one hour, and resetting your password signs out all active sessions. If you didn't ask for this, you can ignore this email and your password won't change.",
    ].join("\n"),
  };
};

/** Renders the HTML and plain-text parts of an Organization invitation email. */
export const invitationEmailContent = (input: {
  readonly organizationName: string;
  readonly role: Role;
  readonly url: string;
  readonly appOrigin?: string | null | undefined;
}) => {
  const subject = invitationEmailSubject(input.organizationName);
  const rolePhrase = roleWithArticle(input.role);

  return {
    html: renderInkFrameHtml({
      appOrigin: input.appOrigin,
      bodyHtml: escapeHtml(
        `You’ve been invited to join ${input.organizationName} on Mailquilt as ${rolePhrase}.`
      ),
      heading: "Join",
      headingMuted: input.organizationName,
      note: `This invitation expires in ${INVITATION_LIFETIME_DAYS} days. If you weren’t expecting it, you can ignore this email.`,
      preheader: `Join ${input.organizationName} as ${rolePhrase}. This invitation expires in ${INVITATION_LIFETIME_DAYS} days.`,
      section: {
        buttonLabel: "Accept invitation",
        kind: "action",
        url: input.url,
      },
      title: subject,
    }),
    subject,
    text: [
      `Join ${input.organizationName}`,
      "",
      `You've been invited to join ${input.organizationName} on Mailquilt as ${rolePhrase}.`,
      "",
      "Open this link to accept the invitation:",
      "",
      input.url,
      "",
      `This invitation expires in ${INVITATION_LIFETIME_DAYS} days. If you weren't expecting it, you can ignore this email.`,
    ].join("\n"),
  };
};

/** Renders the HTML and plain-text parts of an Organization ownership transfer request email. */
export const organizationTransferRequestEmailContent = (input: {
  readonly appOrigin?: string | null | undefined;
  readonly initiatorEmail: string;
  readonly initiatorName: string | null;
  readonly initiatorStaysAsAdmin: boolean;
  readonly organizationName: string;
  readonly url: string;
}) => {
  const subject = organizationTransferRequestEmailSubject(
    input.organizationName
  );

  const senderLabel =
    input.initiatorName === null
      ? input.initiatorEmail
      : `${input.initiatorName} (${input.initiatorEmail})`;

  const accessDetail = input.initiatorStaysAsAdmin
    ? "The current owner will stay as an admin after transfer."
    : "The current owner will leave the organization after transfer.";

  const rows: DetailRow[] = [
    { emphasis: true, label: "Organization", value: input.organizationName },
    { label: "Requested by", value: senderLabel },
    { label: "After transfer", value: accessDetail },
    {
      label: "Expires",
      value: `In ${ORGANIZATION_TRANSFER_LIFETIME_DAYS} days`,
    },
  ];

  return {
    html: renderInkFrameHtml({
      appOrigin: input.appOrigin,
      bodyHtml: escapeHtml(
        `${senderLabel} requested to transfer ownership of ${input.organizationName} to your Mailquilt billing account. All contacts, domains, providers, automations, and existing members stay intact; any per-organization send cap is cleared, and future sends bill to your billing account.`
      ),
      followUpSection: {
        buttonLabel: "Review and accept transfer",
        kind: "action",
        url: input.url,
      },
      heading: "Accept ownership transfer:",
      headingMuted: input.organizationName,
      note: `This transfer link expires in ${ORGANIZATION_TRANSFER_LIFETIME_DAYS} days. If you weren’t expecting this transfer, you can ignore this email.`,
      preheader: `${senderLabel} wants to transfer ${input.organizationName} to your billing account. Expires in ${ORGANIZATION_TRANSFER_LIFETIME_DAYS} days.`,
      section: {
        kind: "details",
        rows,
      },
      title: subject,
    }),
    subject,
    text: [
      `Accept ownership transfer: ${input.organizationName}`,
      "",
      `${senderLabel} requested to transfer ownership of ${input.organizationName} to your Mailquilt billing account.`,
      "",
      "All contacts, domains, providers, automations, and existing members stay intact. Any per-organization send cap is cleared, and future sends bill to your billing account.",
      accessDetail,
      "",
      "Open this link to review and accept the transfer:",
      "",
      input.url,
      "",
      `This transfer link expires in ${ORGANIZATION_TRANSFER_LIFETIME_DAYS} days. If you weren't expecting it, you can ignore this email.`,
    ].join("\n"),
  };
};

/** Renders the HTML and plain-text parts of an Organization ownership transfer cancellation email. */
export const organizationTransferCancelledEmailContent = (input: {
  readonly appOrigin?: string | null | undefined;
  readonly cancelledByEmail: string;
  readonly organizationName: string;
}) => {
  const subject = organizationTransferCancelledEmailSubject(
    input.organizationName
  );

  const rows: DetailRow[] = [
    { emphasis: true, label: "Organization", value: input.organizationName },
    { label: "Cancelled by", value: input.cancelledByEmail },
  ];

  return {
    html: renderInkFrameHtml({
      appOrigin: input.appOrigin,
      bodyHtml: escapeHtml(
        `The pending ownership transfer for ${input.organizationName} was cancelled by ${input.cancelledByEmail}. The previous transfer link is no longer valid and no ownership or billing changes were made.`
      ),
      heading: "Ownership transfer cancelled:",
      headingMuted: input.organizationName,
      note: "Contact the current organization owner if a new transfer link is needed.",
      preheader: `The pending ownership transfer for ${input.organizationName} was cancelled.`,
      section: {
        kind: "details",
        rows,
      },
      title: subject,
    }),
    subject,
    text: [
      `Ownership transfer cancelled: ${input.organizationName}`,
      "",
      `The pending ownership transfer for ${input.organizationName} was cancelled by ${input.cancelledByEmail}.`,
      "The previous transfer link is no longer valid and no ownership or billing changes were made.",
    ].join("\n"),
  };
};

/** Renders the HTML and plain-text parts of an Organization ownership transfer completion email. */
export const organizationTransferCompletedEmailContent = (input: {
  readonly appOrigin?: string | null | undefined;
  readonly initiatorEmail: string;
  readonly initiatorStaysAsAdmin: boolean;
  readonly organizationName: string;
  readonly recipientRole: "initiator" | "target";
  readonly targetOwnerEmail: string;
}) => {
  const subject = organizationTransferCompletedEmailSubject(
    input.organizationName
  );

  const trimmedOrigin = input.appOrigin?.trim() ?? "";

  const appUrl = trimmedOrigin === "" ? null : safeActionHref(trimmedOrigin);

  const accessSummary = input.initiatorStaysAsAdmin
    ? `${input.initiatorEmail} remains a member with the admin role.`
    : `${input.initiatorEmail} was removed from the organization.`;

  const intro =
    input.recipientRole === "target"
      ? `${input.organizationName} is now owned by your Mailquilt billing account. All contacts, lists, suppressions, templates, campaigns, automations, domains, providers, and delivery history stayed intact, any per-organization send cap was cleared, and future sends bill to your account.`
      : `Ownership of ${input.organizationName} has been transferred to ${input.targetOwnerEmail}'s billing account. All organization data and history stayed intact, and future sends bill to the receiving billing account.`;

  const rows: DetailRow[] = [
    { emphasis: true, label: "Organization", value: input.organizationName },
    { label: "New billing owner", value: input.targetOwnerEmail },
    { label: "Previous owner access", value: accessSummary },
  ];

  const textLines = [
    `Ownership transfer completed: ${input.organizationName}`,
    "",
    intro,
    "",
    `New billing owner: ${input.targetOwnerEmail}`,
    `Previous owner access: ${accessSummary}`,
  ];

  if (appUrl !== null) {
    textLines.push("", "Open Mailquilt:", "", appUrl);
  }

  return {
    html: renderInkFrameHtml({
      appOrigin: input.appOrigin,
      bodyHtml: escapeHtml(intro),
      followUpSection:
        appUrl === null
          ? undefined
          : {
              buttonLabel: "Open Mailquilt",
              kind: "action",
              url: appUrl,
            },
      heading: "Ownership transfer completed:",
      headingMuted: input.organizationName,
      note: "This confirmation was sent to both the originating and receiving billing account owners.",
      preheader: `Ownership of ${input.organizationName} has transferred to ${input.targetOwnerEmail}.`,
      section: {
        kind: "details",
        rows,
      },
      title: subject,
    }),
    subject,
    text: textLines.join("\n"),
  };
};

/** Renders the HTML and plain-text parts of a security alert email to Organization owners. */
export const securityAlertEmailContent = (input: {
  readonly organizationName: string;
  readonly action: string;
  readonly detail: string;
  readonly actorEmail: string | null;
  readonly appOrigin?: string | null | undefined;
}) => {
  const subject = securityAlertEmailSubject(
    input.organizationName,
    input.action
  );

  const rows: DetailRow[] = [
    { emphasis: true, label: "Action", value: input.action },
    { label: "Details", value: input.detail },
  ];

  if (input.actorEmail !== null) {
    rows.push({ label: "Performed by", value: input.actorEmail });
  }

  const textLines = [
    `Security alert — ${input.organizationName}`,
    "",
    `A security-sensitive action was performed in ${input.organizationName} on Mailquilt:`,
    "",
    `Action: ${input.action}`,
    `Details: ${input.detail}`,
  ];

  if (input.actorEmail !== null) {
    textLines.push(`Performed by: ${input.actorEmail}`);
  }

  textLines.push(
    "",
    "If you didn't expect this change, review your Organization's security event log and active sessions immediately."
  );

  return {
    html: renderInkFrameHtml({
      appOrigin: input.appOrigin,
      bodyHtml: escapeHtml(
        `A security-sensitive action was performed in ${input.organizationName} on Mailquilt.`
      ),
      heading: "Security alert",
      headingMuted: input.organizationName,
      note: "If you didn’t expect this change, review your Organization’s security event log and active sessions immediately.",
      preheader: input.detail,
      section: {
        kind: "details",
        rows,
      },
      title: subject,
    }),
    subject,
    text: textLines.join("\n"),
  };
};

/** Renders the HTML and plain-text parts of a Provider Connection test email. */
export const providerTestEmailContent = (input: {
  readonly connectionName: string;
  readonly providerDetail: string;
  readonly appOrigin?: string | null | undefined;
}) => {
  const subject = TEST_EMAIL_SUBJECT;

  return {
    html: renderInkFrameHtml({
      appOrigin: input.appOrigin,
      bodyHtml: `This test email was sent through <strong class="mq-kv-val" style="font-weight:600;color:#111113">${escapeHtml(input.connectionName)}</strong> (${escapeHtml(input.providerDetail)}). If you can read it, your provider connection is ready to send.`,
      heading: "Your connection works",
      note: "Sent from Mailquilt to verify your provider connection settings.",
      preheader: `Sent through "${input.connectionName}" (${input.providerDetail}). Your provider connection is working.`,
      section: {
        kind: "none",
      },
      title: subject,
    }),
    subject,
    text: [
      "This is a test email from Mailquilt.",
      "",
      `It was sent through your provider connection "${input.connectionName}" (${input.providerDetail}). If you can read it, the connection works.`,
    ].join("\n"),
  };
};

/** Renders the HTML and plain-text parts of an instance System Mailer test email. */
export const systemMailerTestEmailContent = (input: {
  readonly providerDetail: string;
  readonly appOrigin?: string | null | undefined;
}) => {
  const subject = TEST_EMAIL_SUBJECT;

  return {
    html: renderInkFrameHtml({
      appOrigin: input.appOrigin,
      bodyHtml: `This test email was sent through your instance’s account-email provider (${escapeHtml(input.providerDetail)}). If you can read it, team invitations, password resets, and sign-up confirmations can be delivered.`,
      heading: "Account emails work",
      note: "Sent from Mailquilt Instance settings to verify your account-email provider.",
      preheader: `Sent through your account-email provider (${input.providerDetail}).`,
      section: {
        kind: "none",
      },
      title: subject,
    }),
    subject,
    text: [
      "This is a test email from Mailquilt.",
      "",
      `It was sent through your instance's account-email provider (${input.providerDetail}). If you can read it, team invitations, password resets, and sign-up confirmations can be delivered.`,
    ].join("\n"),
  };
};

const autoPauseReasonLabel = (reason: AutoPauseReason) => {
  if (reason === "complaint-rate") {
    return "Complaint rate exceeded 0.08%";
  }

  if (reason === "hard-bounce-rate") {
    return "Hard-bounce rate exceeded 2.0%";
  }

  if (reason === "ses-tenant-disabled") {
    return "AWS SES tenant sending disabled";
  }

  return "5% sample check exceeded deliverability limits";
};

/**
 * Renders the HTML and plain-text parts of an automatic Campaign pause alert
 * email sent to an Organization's owners. Never includes Contact addresses.
 */
export const campaignAutoPausedEmailContent = (input: {
  readonly appOrigin?: string | null | undefined;
  readonly campaignSubject: string;
  readonly campaignUrl?: string | null | undefined;
  readonly detail: string;
  readonly organizationName: string;
  readonly reason: AutoPauseReason;
  readonly remaining: number;
}) => {
  const subject = campaignAutoPausedEmailSubject(input.organizationName);
  const reasonLabel = autoPauseReasonLabel(input.reason);
  const remainingLabel = `${input.remaining.toLocaleString("en-US")} unsent`;

  const rows: DetailRow[] = [
    { emphasis: true, label: "Campaign", value: input.campaignSubject },
    { label: "Trigger", value: reasonLabel },
    { label: "Details", value: input.detail },
    { label: "Remaining", value: remainingLabel },
  ];

  const trimmedUrl = input.campaignUrl?.trim() ?? "";

  const safeCampaignHref =
    trimmedUrl === "" ? null : safeActionHref(trimmedUrl);

  const textLines = [
    `Campaign paused automatically — ${input.organizationName}`,
    "",
    `Mailquilt automatically paused a sending campaign in ${input.organizationName} to protect your sender reputation:`,
    "",
    `Campaign: ${input.campaignSubject}`,
    `Trigger: ${reasonLabel}`,
    `Details: ${input.detail}`,
    `Remaining: ${remainingLabel}`,
  ];

  if (safeCampaignHref !== null) {
    textLines.push(
      "",
      "Inspect the campaign report to resume or cancel it:",
      "",
      safeCampaignHref
    );
  }

  textLines.push(
    "",
    "No further emails will be sent for this campaign unless a member reviews the report and resumes sending."
  );

  const bodyHtml = escapeHtml(
    `Mailquilt automatically paused a sending campaign in ${input.organizationName} to protect your sender reputation.`
  );

  return {
    html: renderInkFrameHtml({
      appOrigin: input.appOrigin,
      bodyHtml,
      followUpSection:
        safeCampaignHref === null
          ? undefined
          : {
              buttonLabel: "Review campaign",
              kind: "action",
              url: safeCampaignHref,
            },
      heading: "Campaign paused",
      headingMuted: input.organizationName,
      note: "No further emails will be sent for this campaign unless a member reviews the report and resumes sending.",
      preheader: input.detail,
      section: {
        kind: "details",
        rows,
      },
      title: subject,
    }),
    subject,
    text: textLines.join("\n"),
  };
};

const sesHealthStatusLabel = (
  enforcementStatus: SesEnforcementStatus | null,
  sendingEnabled: boolean | null
) => {
  if (enforcementStatus === "SHUTDOWN") {
    return "Account shutdown (sending disabled by AWS)";
  }

  if (sendingEnabled === false) {
    return "Sending disabled on SES account";
  }

  if (enforcementStatus === "PROBATION") {
    return "Account on probation";
  }

  return "Account health degraded";
};

const sesHealthActionGuidance = (
  enforcementStatus: SesEnforcementStatus | null,
  sendingEnabled: boolean | null
) => {
  if (enforcementStatus === "SHUTDOWN") {
    return "AWS has disabled sending for this SES account in this region. Open the AWS SES Account dashboard to review the enforcement notice and submit a remediation case to AWS Support.";
  }

  if (sendingEnabled === false) {
    return "Sending is currently turned off for this SES account in this region. Open the AWS SES Account dashboard to re-enable sending or review any AWS enforcement notice.";
  }

  if (enforcementStatus === "PROBATION") {
    return "AWS placed this SES account on probation due to elevated bounce or complaint rates. Review recent campaigns, verify bounce and complaint suppression routing, and address the cause before AWS suspends sending.";
  }

  return "Open the AWS SES Account dashboard to inspect your account status in this region.";
};

const sesSendingEnabledLabel = (sendingEnabled: boolean | null) => {
  if (sendingEnabled === true) {
    return "Yes";
  }

  if (sendingEnabled === false) {
    return "No";
  }

  return "Unknown";
};

/**
 * Renders the HTML and plain-text parts of an Amazon SES account health alert
 * email sent to an Organization's owners when `EnforcementStatus` enters
 * `PROBATION` or `SHUTDOWN`, or `SendingEnabled` becomes `false`.
 */
export const sesHealthAlertEmailContent = (input: {
  readonly appOrigin?: string | null | undefined;
  readonly connectionName: string;
  readonly enforcementStatus: SesEnforcementStatus | null;
  readonly organizationName: string;
  readonly providersUrl?: string | null | undefined;
  readonly region: string;
  readonly sendingEnabled: boolean | null;
}) => {
  const subject = sesHealthAlertEmailSubject(
    input.organizationName,
    input.connectionName
  );

  const statusLabel = sesHealthStatusLabel(
    input.enforcementStatus,
    input.sendingEnabled
  );

  const sendingEnabledLabel = sesSendingEnabledLabel(input.sendingEnabled);

  const guidance = sesHealthActionGuidance(
    input.enforcementStatus,
    input.sendingEnabled
  );

  const rows: DetailRow[] = [
    { emphasis: true, label: "Connection", value: input.connectionName },
    { label: "AWS Region", value: input.region },
    { emphasis: true, label: "SES status", value: statusLabel },
    {
      label: "Sending enabled",
      value: sendingEnabledLabel,
    },
  ];

  const trimmedUrl = input.providersUrl?.trim() ?? "";

  const safeProvidersHref =
    trimmedUrl === "" ? null : safeActionHref(trimmedUrl);

  const textLines = [
    `Amazon SES account alert — ${input.organizationName}`,
    "",
    `Mailquilt detected an AWS SES account health issue on "${input.connectionName}" (${input.region}) in ${input.organizationName}:`,
    "",
    `Connection: ${input.connectionName}`,
    `AWS Region: ${input.region}`,
    `SES status: ${statusLabel}`,
    `Sending enabled: ${sendingEnabledLabel}`,
    "",
    guidance,
  ];

  if (safeProvidersHref !== null) {
    textLines.push("", "Open Providers in Mailquilt:", "", safeProvidersHref);
  }

  const bodyHtml = escapeHtml(
    `Mailquilt detected an Amazon SES account health change on ${input.connectionName} (${input.region}) in ${input.organizationName}.`
  );

  return {
    html: renderInkFrameHtml({
      appOrigin: input.appOrigin,
      bodyHtml,
      followUpSection:
        safeProvidersHref === null
          ? undefined
          : {
              buttonLabel: "Review provider connection",
              kind: "action",
              url: safeProvidersHref,
            },
      heading: "Amazon SES alert",
      headingMuted: input.organizationName,
      note: guidance,
      preheader: `${input.connectionName} (${input.region}): ${statusLabel}.`,
      section: {
        kind: "details",
        rows,
      },
      title: subject,
    }),
    subject,
    text: textLines.join("\n"),
  };
};

const sesTenantOriginLabel = (origin: SesTenantStatusOrigin | null) => {
  if (origin === "AWS_SES") {
    return "AWS SES automated enforcement";
  }

  if (origin === "CUSTOMER_MANAGED") {
    return "Customer-managed status";
  }

  return "Amazon SES";
};

/**
 * Renders the HTML and plain-text parts of an Amazon SES tenant disabled alert
 * email sent to an Organization's owners when a configured SES tenant's
 * `SendingStatusAggregate` transitions to `DISABLED`.
 */
export const sesTenantDisabledEmailContent = (input: {
  readonly appOrigin?: string | null | undefined;
  readonly cause: string | null;
  readonly connectionName: string;
  readonly organizationName: string;
  readonly origin: SesTenantStatusOrigin | null;
  readonly providersUrl?: string | null | undefined;
  readonly region: string;
  readonly tenantName: string;
}) => {
  const subject = sesTenantDisabledEmailSubject(
    input.organizationName,
    input.tenantName
  );

  const originLabel = sesTenantOriginLabel(input.origin);

  const guidance =
    "Active campaigns using this provider connection have been paused automatically. Open the AWS SES console to inspect the tenant's reputation status and reinstate sending before resuming campaigns.";

  const rows: DetailRow[] = [
    { emphasis: true, label: "Connection", value: input.connectionName },
    { emphasis: true, label: "SES tenant", value: input.tenantName },
    { label: "AWS Region", value: input.region },
    { label: "Origin", value: originLabel },
  ];

  if (input.cause !== null && input.cause.trim() !== "") {
    rows.push({ label: "Cause", value: input.cause.trim() });
  }

  const trimmedUrl = input.providersUrl?.trim() ?? "";

  const safeProvidersHref =
    trimmedUrl === "" ? null : safeActionHref(trimmedUrl);

  const textLines = [
    `Amazon SES tenant disabled — ${input.organizationName}`,
    "",
    `Amazon SES disabled sending for tenant "${input.tenantName}" on "${input.connectionName}" (${input.region}) in ${input.organizationName}:`,
    "",
    `Connection: ${input.connectionName}`,
    `SES tenant: ${input.tenantName}`,
    `AWS Region: ${input.region}`,
    `Origin: ${originLabel}`,
  ];

  if (input.cause !== null && input.cause.trim() !== "") {
    textLines.push(`Cause: ${input.cause.trim()}`);
  }

  textLines.push("", guidance);

  if (safeProvidersHref !== null) {
    textLines.push("", "Open Providers in Mailquilt:", "", safeProvidersHref);
  }

  const bodyHtml = escapeHtml(
    `Amazon SES disabled sending for tenant ${input.tenantName} on ${input.connectionName} (${input.region}) in ${input.organizationName}.`
  );

  return {
    html: renderInkFrameHtml({
      appOrigin: input.appOrigin,
      bodyHtml,
      followUpSection:
        safeProvidersHref === null
          ? undefined
          : {
              buttonLabel: "Review provider connection",
              kind: "action",
              url: safeProvidersHref,
            },
      heading: "SES tenant disabled",
      headingMuted: input.organizationName,
      note: guidance,
      preheader: `SES tenant ${input.tenantName} on ${input.connectionName} (${input.region}) is disabled.`,
      section: {
        kind: "details",
        rows,
      },
      title: subject,
    }),
    subject,
    text: textLines.join("\n"),
  };
};

/**
 * Renders the HTML and plain-text parts of the payment-failure grace alert
 * sent when a hosted Billing Account enters `past_due` (7-day grace window).
 */
export const billingPaymentFailedEmailContent = (input: {
  readonly appOrigin?: string | null | undefined;
  readonly billingUrl?: string | null | undefined;
  readonly graceEndsIso: string;
}) => {
  const subject = BILLING_PAYMENT_FAILED_EMAIL_SUBJECT;
  const trimmedUrl = input.billingUrl?.trim() ?? "";

  const safeBillingHref = trimmedUrl === "" ? null : safeActionHref(trimmedUrl);

  const rows: DetailRow[] = [
    { emphasis: true, label: "Status", value: "Past due (grace period)" },
    {
      label: "Grace window",
      value: `${PAST_DUE_GRACE_DAYS} days (until ${input.graceEndsIso})`,
    },
    {
      label: "Sending",
      value: "Preserved during the 7-day grace window",
    },
  ];

  const textLines = [
    "Your Mailquilt payment failed",
    "",
    `Your hosted Mailquilt billing account is now past due. Sending remains active for ${PAST_DUE_GRACE_DAYS} days (until ${input.graceEndsIso}) so your campaigns and transactional emails are not interrupted.`,
    "",
    "Update your payment method before the grace window ends to avoid read-only mode.",
  ];

  if (safeBillingHref !== null) {
    textLines.push("", "Manage billing:", "", safeBillingHref);
  }

  const bodyHtml = escapeHtml(
    `We could not process your latest Mailquilt Cloud payment. Your sending stays active for ${PAST_DUE_GRACE_DAYS} days while you update your payment method.`
  );

  return {
    html: renderInkFrameHtml({
      appOrigin: input.appOrigin,
      bodyHtml,
      followUpSection:
        safeBillingHref === null
          ? undefined
          : {
              buttonLabel: "Update payment method",
              kind: "action",
              url: safeBillingHref,
            },
      heading: "Payment failed",
      note: `If unpaid after ${PAST_DUE_GRACE_DAYS} days, your organizations will move to read-only mode for ${READ_ONLY_RETENTION_DAYS} days before permanent deletion.`,
      preheader: `Update your payment method before ${input.graceEndsIso} to keep sending without interruption.`,
      section: {
        kind: "details",
        rows,
      },
      title: subject,
    }),
    subject,
    text: textLines.join("\n"),
  };
};

const readOnlyReminderCopy = (
  day: ReadOnlyReminderDay,
  deleteAfterIso: string
) => {
  if (day === 29) {
    return {
      body: `Final notice: your Mailquilt billing account is in read-only mode and all organizations and uploaded images will be permanently deleted on ${deleteAfterIso} (in 1 day). Export your contacts and reports now or reactivate your plan.`,
      heading: "1 day until permanent deletion",
      remaining: "1 day remaining",
    };
  }

  if (day === 23) {
    return {
      body: `Reminder: your Mailquilt billing account has 7 days left in read-only mode. All organizations and uploaded images will be permanently deleted on ${deleteAfterIso}. Reports and CSV/GDPR exports remain open until then.`,
      heading: "7 days until permanent deletion",
      remaining: "7 days remaining",
    };
  }

  return {
    body: `Your Mailquilt billing account is now in read-only mode for ${READ_ONLY_RETENTION_DAYS} days. Sending, imports, and edits are paused while campaign reports and CSV/GDPR exports remain open until ${deleteAfterIso}.`,
    heading: "Billing account is read-only",
    remaining: `${READ_ONLY_RETENTION_DAYS} days remaining`,
  };
};

/**
 * Renders the HTML and plain-text parts of the Day 1, Day 23, and Day 29
 * read-only export/deletion reminder emails sent to a Billing Account's owners.
 */
export const billingReadOnlyReminderEmailContent = (input: {
  readonly appOrigin?: string | null | undefined;
  readonly billingUrl?: string | null | undefined;
  readonly day: ReadOnlyReminderDay;
  readonly deleteAfterIso: string;
}) => {
  const subject = billingReadOnlyReminderEmailSubject(input.day);
  const copy = readOnlyReminderCopy(input.day, input.deleteAfterIso);
  const trimmedUrl = input.billingUrl?.trim() ?? "";

  const safeBillingHref = trimmedUrl === "" ? null : safeActionHref(trimmedUrl);

  const rows: DetailRow[] = [
    { emphasis: true, label: "Window", value: copy.remaining },
    { label: "Delete after", value: input.deleteAfterIso },
    {
      label: "Access",
      value:
        "Reports and CSV/GDPR exports stay open; sending and writes paused",
    },
  ];

  const textLines = [
    copy.heading,
    "",
    copy.body,
    "",
    `Scheduled deletion: ${input.deleteAfterIso}`,
  ];

  if (safeBillingHref !== null) {
    textLines.push("", "Reactivate or export your data:", "", safeBillingHref);
  }

  const bodyHtml = escapeHtml(copy.body);

  return {
    html: renderInkFrameHtml({
      appOrigin: input.appOrigin,
      bodyHtml,
      followUpSection:
        safeBillingHref === null
          ? undefined
          : {
              buttonLabel: "Open billing settings",
              kind: "action",
              url: safeBillingHref,
            },
      heading: copy.heading,
      note: "Resubscribing before the deletion date immediately restores full access to your organizations.",
      preheader: copy.body,
      section: {
        kind: "details",
        rows,
      },
      title: subject,
    }),
    subject,
    text: textLines.join("\n"),
  };
};

const usageUpgradeRecommendation = (
  plan: Plan,
  _scope: "account" | "organization",
  status: BillingStatus
) => {
  if (status === "trialing") {
    return "Choose a paid plan (starting with Starter at 100,000 emails/month or Pro at 1M emails/month) from Billing settings to keep sending.";
  }

  if (status === "beta") {
    return "This account is on a comped beta limit. Contact support or choose a paid plan from Billing settings if you need higher monthly volume.";
  }

  if (plan === "starter") {
    return "Upgrade to Pro (1M emails/month) from Billing settings whenever you're ready.";
  }

  if (plan === "pro") {
    return "Add a +$25/mo (+1M emails/month) burst pack or upgrade to Scale (10M emails/month) from Billing settings whenever you're ready.";
  }

  if (plan === "agency") {
    return "Add a +$25/mo (+1M emails/month) burst pack or +$150/mo (+10M emails/month) capacity block from Billing settings whenever you're ready.";
  }

  return "Add a +$150/mo (+10M emails/month) capacity block from Billing settings whenever you're ready.";
};

/**
 * Renders the HTML and plain-text parts of the once-per-period per-Organization
 * monthly soft send quota alert email sent to the hosted Billing Account owner.
 * Reaching the soft threshold alerts the owner without blocking sends.
 */
export const organizationSoftQuotaAlertEmailContent = (input: {
  readonly appOrigin?: string | null | undefined;
  readonly billingUrl?: string | null | undefined;
  readonly hardSendQuota: number | null;
  readonly organizationName: string;
  readonly sentCount: number;
  readonly softSendQuota: number;
}) => {
  const subject = organizationSoftQuotaAlertEmailSubject(
    input.organizationName
  );

  const trimmedUrl = input.billingUrl?.trim() ?? "";
  const safeBillingHref = trimmedUrl === "" ? null : safeActionHref(trimmedUrl);
  const sentLabel = input.sentCount.toLocaleString("en-US");
  const softLabel = input.softSendQuota.toLocaleString("en-US");

  const hardLabel =
    input.hardSendQuota === null
      ? null
      : input.hardSendQuota.toLocaleString("en-US");

  const heading = "Monthly soft send threshold reached";

  const hardNote =
    hardLabel === null
      ? "No hard send cap is set for this organization, so it will keep drawing from your billing account's shared monthly pool."
      : `Sending will continue until this organization reaches its monthly hard send cap of ${hardLabel} emails, which stops new sends for this organization without affecting sibling organizations.`;

  const bodyText = `${input.organizationName} has sent ${sentLabel} emails in the current billing period, crossing its monthly soft alert threshold of ${softLabel} emails. Sending has not been blocked. ${hardNote}`;

  const rows: DetailRow[] = [
    {
      emphasis: true,
      label: "Organization",
      value: input.organizationName,
    },
    {
      label: "Sent this period",
      value: `${sentLabel} emails`,
    },
    {
      label: "Soft alert threshold",
      value: `${softLabel} emails`,
    },
    {
      label: "Hard send cap",
      value: hardLabel === null ? "None (shared pool)" : `${hardLabel} emails`,
    },
  ];

  const textLines = [
    heading,
    "",
    bodyText,
    "",
    `Organization: ${input.organizationName}`,
    `Sent this period: ${sentLabel} emails`,
    `Soft alert threshold: ${softLabel} emails`,
    `Hard send cap: ${hardLabel === null ? "None (shared pool)" : `${hardLabel} emails`}`,
  ];

  if (safeBillingHref !== null) {
    textLines.push(
      "",
      "Review organizations health & quotas:",
      "",
      safeBillingHref
    );
  }

  return {
    html: renderInkFrameHtml({
      appOrigin: input.appOrigin,
      bodyHtml: escapeHtml(bodyText),
      followUpSection:
        safeBillingHref === null
          ? undefined
          : {
              buttonLabel: "Open organizations health",
              kind: "action",
              url: safeBillingHref,
            },
      heading,
      note: "This alert is sent once per billing period when an organization crosses its soft threshold. You can adjust or clear per-organization quotas anytime in Billing.",
      preheader: `${input.organizationName} has sent ${sentLabel} of ${softLabel} monthly soft alert emails.`,
      section: {
        kind: "details",
        rows,
      },
      title: subject,
    }),
    subject,
    text: textLines.join("\n"),
  };
};

/**
 * Renders the HTML and plain-text parts of the once-per-period 80% or 100%
 * monthly send-volume alert email sent to hosted Billing Account owners.
 * Mailquilt never silently auto-charges for overages.
 */
export const billingUsageAlertEmailContent = (input: {
  readonly allowance: number;
  readonly appOrigin?: string | null | undefined;
  readonly billingUrl?: string | null | undefined;
  readonly organizationName?: string | null | undefined;
  readonly plan: Plan;
  readonly scope: "account" | "organization";
  readonly sentCount: number;
  readonly softBufferLimit: number;
  readonly status: BillingStatus;
  readonly threshold: UsageAlertThreshold;
}) => {
  const subject = billingUsageAlertEmailSubject(input.threshold);
  const trimmedUrl = input.billingUrl?.trim() ?? "";
  const safeBillingHref = trimmedUrl === "" ? null : safeActionHref(trimmedUrl);
  const sentLabel = input.sentCount.toLocaleString("en-US");
  const allowanceLabel = input.allowance.toLocaleString("en-US");
  const bufferLabel = input.softBufferLimit.toLocaleString("en-US");

  const recommendation = usageUpgradeRecommendation(
    input.plan,
    input.scope,
    input.status
  );

  const scopeLabel =
    input.scope === "organization" &&
    input.organizationName !== undefined &&
    input.organizationName !== null
      ? `${input.organizationName} (per-organization cap)`
      : "Billing account";

  const heading =
    input.threshold === 100
      ? "100% of send volume reached"
      : "80% of send volume used";

  const pausedUntilPhrase =
    input.status === "trialing"
      ? "until you choose a paid plan."
      : "until you upgrade or the next billing period begins.";

  const bodyText =
    input.threshold === 100
      ? `You have reached 100% of your current Mailquilt send allowance (${sentLabel} of ${allowanceLabel} emails). Already-sending campaigns will finish normally, and transactional emails and active automations remain protected up to the 10% soft buffer (${bufferLabel} emails), while starting or scheduling new campaigns is paused ${pausedUntilPhrase} ${recommendation}`
      : `You have used 80% of your current Mailquilt send allowance (${sentLabel} of ${allowanceLabel} emails). Already-sending campaigns are never interrupted mid-batch, and transactional emails and active automations have a 10% soft buffer (up to ${bufferLabel} emails). ${recommendation}`;

  const rows: DetailRow[] = [
    {
      emphasis: true,
      label: "Usage",
      value: `${sentLabel} / ${allowanceLabel} emails`,
    },
    {
      label: "Soft buffer",
      value: `Up to ${bufferLabel} emails (transactional & automations)`,
    },
    { label: "Scope", value: scopeLabel },
  ];

  const textLines = [
    heading,
    "",
    bodyText,
    "",
    `Usage: ${sentLabel} / ${allowanceLabel} emails`,
    `Soft buffer: Up to ${bufferLabel} emails (transactional & automations)`,
    `Scope: ${scopeLabel}`,
  ];

  if (safeBillingHref !== null) {
    textLines.push("", "Upgrade or add capacity:", "", safeBillingHref);
  }

  textLines.push(
    "",
    "Mailquilt never silently auto-charges overages. Changes only happen when an owner confirms in Billing settings."
  );

  const bodyHtml = escapeHtml(bodyText);

  return {
    html: renderInkFrameHtml({
      appOrigin: input.appOrigin,
      bodyHtml,
      followUpSection:
        safeBillingHref === null
          ? undefined
          : {
              buttonLabel: "Open billing settings",
              kind: "action",
              url: safeBillingHref,
            },
      heading,
      note:
        input.plan === "agency" && input.scope === "organization"
          ? "Mailquilt never silently auto-charges overages. Any plan change only applies when confirmed by the billing account owner in Billing settings."
          : "Mailquilt never silently auto-charges overages. Plan upgrades, +1M burst packs, and +10M capacity blocks only apply when confirmed by an owner in Billing settings.",
      preheader: `${sentLabel} of ${allowanceLabel} emails sent in this billing period.`,
      section: {
        kind: "details",
        rows,
      },
      title: subject,
    }),
    subject,
    text: textLines.join("\n"),
  };
};

const highVolumeVerificationCopy = (
  outcome: "approved" | "declined" | "revoked"
) => {
  if (outcome === "approved") {
    return {
      body: "Your Mailquilt billing account is now verified for high-volume sending. You can add +10M/month capacity blocks from Billing whenever you're ready.",
      heading: "High-volume sending approved",
      note: "Changes only take effect when an owner confirms them in Billing.",
      preheader:
        "Your billing account is verified for >10M/month sending capacity blocks.",
      status: "Approved",
    };
  }

  if (outcome === "revoked") {
    return {
      body: "An instance administrator removed >10M/month verification from your billing account. Existing sending continues within your active plan, and adding new +10M volume blocks requires re-verification.",
      heading: "High-volume verification removed",
      note: "You can request re-verification from Billing or contact support with questions.",
      preheader:
        "Adding new +10M/month volume blocks now requires re-verification.",
      status: "Removed",
    };
  }

  return {
    body: "Your request for >10M/month high-volume sending wasn't approved at this time. Your current plan and sending allowances remain active, and you can contact support or re-request from Billing if needed.",
    heading: "High-volume verification update",
    note: "Your current plan and sending allowances have not changed.",
    preheader:
      "Your >10M/month request wasn't approved at this time; your active plan continues.",
    status: "Not approved",
  };
};

/**
 * Renders the HTML and plain-text parts of the >10M/month high-volume
 * verification approval, decline, or revocation email sent to a hosted
 * Billing Account's owner.
 */
export const billingHighVolumeVerificationEmailContent = (input: {
  readonly appOrigin?: string | null | undefined;
  readonly billingUrl?: string | null | undefined;
  readonly outcome: "approved" | "declined" | "revoked";
}) => {
  const subject = billingHighVolumeVerificationEmailSubject(input.outcome);
  const copy = highVolumeVerificationCopy(input.outcome);
  const trimmedUrl = input.billingUrl?.trim() ?? "";
  const safeBillingHref = trimmedUrl === "" ? null : safeActionHref(trimmedUrl);

  const rows: DetailRow[] = [
    { emphasis: true, label: "Status", value: copy.status },
    { label: "Limit", value: ">10M emails/month capacity blocks" },
  ];

  const textLines = [copy.heading, "", copy.body, "", `Status: ${copy.status}`];

  if (safeBillingHref !== null) {
    textLines.push("", "Open billing:", "", safeBillingHref);
  }

  textLines.push("", copy.note);

  const bodyHtml = escapeHtml(copy.body);

  return {
    html: renderInkFrameHtml({
      appOrigin: input.appOrigin,
      bodyHtml,
      followUpSection:
        safeBillingHref === null
          ? undefined
          : {
              buttonLabel: "Open billing",
              kind: "action",
              url: safeBillingHref,
            },
      heading: copy.heading,
      note: copy.note,
      preheader: copy.preheader,
      section: {
        kind: "details",
        rows,
      },
      title: subject,
    }),
    subject,
    text: textLines.join("\n"),
  };
};

/** Subject of the hosted Welcome onboarding email. */
export const ONBOARDING_WELCOME_EMAIL_SUBJECT = "Welcome to Mailquilt Cloud";

/** Subject of the hosted Stalled Setup onboarding email for an Organization. */
export const onboardingStalledSetupEmailSubject = (organizationName: string) =>
  `Need a hand finishing setup for ${organizationName}?`;

/** Subject of the hosted Stalled No-Organization onboarding email. */
export const ONBOARDING_STALLED_NO_ORG_EMAIL_SUBJECT =
  "Create your first Mailquilt organization";

/** Subject of the hosted Stalled First-Send onboarding email for an Organization. */
export const onboardingStalledFirstSendEmailSubject = (
  organizationName: string
) => `${organizationName} is ready to send its first email`;

const clampTrialDaysLeft = (daysLeft: number) =>
  Math.max(1, Math.ceil(daysLeft));

/** Subject of the hosted Trial Ending onboarding email. */
export const onboardingTrialEndingEmailSubject = (daysLeft: number) => {
  const days = clampTrialDaysLeft(daysLeft);

  return days === 1
    ? "Your Mailquilt Cloud trial ends within 24 hours"
    : `${days} days left in your Mailquilt Cloud trial`;
};

const appendOnboardingTextFooter = (
  textLines: string[],
  input: {
    readonly postalAddress?: string | null | undefined;
    readonly unsubscribeUrl?: string | null | undefined;
  }
) => {
  const trimmedAddress = input.postalAddress?.trim() ?? "";
  const trimmedUnsubUrl = input.unsubscribeUrl?.trim() ?? "";

  if (trimmedAddress !== "" || trimmedUnsubUrl !== "") {
    textLines.push("", "---");
  }

  if (trimmedAddress !== "") {
    textLines.push(trimmedAddress);
  }

  if (trimmedUnsubUrl !== "") {
    textLines.push(`Unsubscribe from onboarding emails: ${trimmedUnsubUrl}`);
  }
};

/** Renders the HTML and plain-text parts of the hosted Welcome email. */
export const onboardingWelcomeEmailContent = (input: {
  readonly appOrigin?: string | null | undefined;
  readonly postalAddress?: string | null | undefined;
  readonly unsubscribeUrl?: string | null | undefined;
}) => {
  const subject = ONBOARDING_WELCOME_EMAIL_SUBJECT;
  const trimmedOrigin = input.appOrigin?.trim() ?? "";

  const homeUrl = trimmedOrigin === "" ? null : safeActionHref(trimmedOrigin);

  const body =
    "Your Mailquilt Cloud account is ready. Create your organization, connect your own sending provider (Amazon SES, Mailgun, Postmark, SendGrid, Lettermint, or SMTP), and verify a sending domain to start sending.";

  const textLines = ["Welcome to Mailquilt Cloud", "", body];

  if (homeUrl !== null) {
    textLines.push("", "Open Mailquilt:", "", homeUrl);
  }

  textLines.push(
    "",
    "You can manage onboarding emails anytime in Account settings."
  );

  appendOnboardingTextFooter(textLines, input);

  return {
    html: renderInkFrameHtml({
      appOrigin: input.appOrigin,
      bodyHtml: escapeHtml(body),
      footer: {
        postalAddress: input.postalAddress,
        unsubscribeUrl: input.unsubscribeUrl,
      },
      heading: "Welcome to Mailquilt Cloud",
      note: "You can turn onboarding emails off anytime from your account settings or with the link below.",
      preheader:
        "Connect your sending provider and verify a domain to send your first email.",
      section:
        homeUrl === null
          ? { kind: "none" }
          : {
              buttonLabel: "Open Mailquilt",
              kind: "action",
              url: homeUrl,
            },
      title: subject,
    }),
    subject,
    text: textLines.join("\n"),
  };
};

const stalledSetupSummary = (input: {
  readonly missingDomain: boolean;
  readonly missingProvider: boolean;
}) => {
  if (input.missingProvider && input.missingDomain) {
    return "connecting a sending provider and verifying a sending domain";
  }

  if (input.missingProvider) {
    return "connecting a sending provider";
  }

  return "verifying your sending domain DNS records";
};

/** Renders the HTML and plain-text parts of the hosted Stalled Setup email. */
export const onboardingStalledSetupEmailContent = (input: {
  readonly appOrigin?: string | null | undefined;
  readonly missingDomain: boolean;
  readonly missingProvider: boolean;
  readonly organizationName: string;
  readonly postalAddress?: string | null | undefined;
  readonly unsubscribeUrl?: string | null | undefined;
}) => {
  const subject = onboardingStalledSetupEmailSubject(input.organizationName);
  const trimmedOrigin = input.appOrigin?.trim() ?? "";
  const remaining = stalledSetupSummary(input);

  const rawTarget =
    trimmedOrigin === ""
      ? ""
      : `${trimmedOrigin}${input.missingProvider ? "/providers/new" : "/domains"}`;

  const actionUrl = rawTarget === "" ? null : safeActionHref(rawTarget);

  const actionLabel = input.missingProvider
    ? "Connect a provider"
    : "Check sending domain";

  const body = `You're almost set up for ${input.organizationName}. All that's left before sending is ${remaining}. Waiting on Amazon SES production access or DNS propagation is common—pick back up whenever you're ready.`;

  const textLines = [`Finish setting up ${input.organizationName}`, "", body];

  if (actionUrl !== null) {
    textLines.push("", `${actionLabel}:`, "", actionUrl);
  }

  appendOnboardingTextFooter(textLines, input);

  return {
    html: renderInkFrameHtml({
      appOrigin: input.appOrigin,
      bodyHtml: escapeHtml(body),
      footer: {
        postalAddress: input.postalAddress,
        unsubscribeUrl: input.unsubscribeUrl,
      },
      heading: "Finish setting up",
      headingMuted: input.organizationName,
      note: "Only organization owners and admins receive setup check-ins. You can turn onboarding emails off anytime below.",
      preheader: `All that's left for ${input.organizationName} is ${remaining}.`,
      section:
        actionUrl === null
          ? { kind: "none" }
          : {
              buttonLabel: actionLabel,
              kind: "action",
              url: actionUrl,
            },
      title: subject,
    }),
    subject,
    text: textLines.join("\n"),
  };
};

/** Renders the HTML and plain-text parts of the hosted Stalled No-Organization email. */
export const onboardingStalledNoOrgEmailContent = (input: {
  readonly appOrigin?: string | null | undefined;
  readonly postalAddress?: string | null | undefined;
  readonly unsubscribeUrl?: string | null | undefined;
}) => {
  const subject = ONBOARDING_STALLED_NO_ORG_EMAIL_SUBJECT;
  const trimmedOrigin = input.appOrigin?.trim() ?? "";

  const actionUrl = trimmedOrigin === "" ? null : safeActionHref(trimmedOrigin);

  const body =
    "Your Mailquilt Cloud account is verified, and you haven't created an organization yet. Setting one up takes less than a minute—pick a name and you can connect your sending provider, import a list, or draft your first campaign right away.";

  const textLines = ["Create your first organization", "", body];

  if (actionUrl !== null) {
    textLines.push("", "Create an organization:", "", actionUrl);
  }

  appendOnboardingTextFooter(textLines, input);

  return {
    html: renderInkFrameHtml({
      appOrigin: input.appOrigin,
      bodyHtml: escapeHtml(body),
      footer: {
        postalAddress: input.postalAddress,
        unsubscribeUrl: input.unsubscribeUrl,
      },
      heading: "Create your first",
      headingMuted: "organization",
      note: "Your 14-day trial hasn't started yet—no card required. You can turn onboarding emails off anytime below.",
      preheader:
        "Pick an organization name to start your 14-day Mailquilt Cloud trial.",
      section:
        actionUrl === null
          ? { kind: "none" }
          : {
              buttonLabel: "Create organization",
              kind: "action",
              url: actionUrl,
            },
      title: subject,
    }),
    subject,
    text: textLines.join("\n"),
  };
};

/** Renders the HTML and plain-text parts of the hosted Stalled First-Send email. */
export const onboardingStalledFirstSendEmailContent = (input: {
  readonly appOrigin?: string | null | undefined;
  readonly organizationName: string;
  readonly postalAddress?: string | null | undefined;
  readonly unsubscribeUrl?: string | null | undefined;
}) => {
  const subject = onboardingStalledFirstSendEmailSubject(
    input.organizationName
  );

  const trimmedOrigin = input.appOrigin?.trim() ?? "";

  const actionUrl =
    trimmedOrigin === ""
      ? null
      : safeActionHref(`${trimmedOrigin}/campaigns/new`);

  const body = `${input.organizationName} has a sending provider and verified sending domain ready to go, and hasn't sent its first email yet. Add a test contact (even your own inbox) and send a quick campaign or transactional test to confirm delivery end to end.`;

  const textLines = [`${input.organizationName} is ready to send`, "", body];

  if (actionUrl !== null) {
    textLines.push("", "Create a campaign:", "", actionUrl);
  }

  appendOnboardingTextFooter(textLines, input);

  return {
    html: renderInkFrameHtml({
      appOrigin: input.appOrigin,
      bodyHtml: escapeHtml(body),
      footer: {
        postalAddress: input.postalAddress,
        unsubscribeUrl: input.unsubscribeUrl,
      },
      heading: "Ready for your first send:",
      headingMuted: input.organizationName,
      note: "Only organization owners and admins receive setup check-ins. You can turn onboarding emails off anytime below.",
      preheader: `Your provider and domain are ready for ${input.organizationName}. Send a quick test email to verify delivery.`,
      section:
        actionUrl === null
          ? { kind: "none" }
          : {
              buttonLabel: "Draft a campaign",
              kind: "action",
              url: actionUrl,
            },
      title: subject,
    }),
    subject,
    text: textLines.join("\n"),
  };
};

/** Renders the HTML and plain-text parts of the hosted Trial Ending email. */
export const onboardingTrialEndingEmailContent = (input: {
  readonly appOrigin?: string | null | undefined;
  readonly daysLeft: number;
  readonly postalAddress?: string | null | undefined;
  readonly unsubscribeUrl?: string | null | undefined;
}) => {
  const days = clampTrialDaysLeft(input.daysLeft);
  const subject = onboardingTrialEndingEmailSubject(days);
  const trimmedOrigin = input.appOrigin?.trim() ?? "";

  const billingUrl =
    trimmedOrigin === "" ? null : safeActionHref(`${trimmedOrigin}/billing`);

  const heading =
    days === 1 ? "Your trial ends soon" : `${days} days left in your trial`;

  const body =
    days === 1
      ? "Your 14-day Mailquilt Cloud trial ends within the next 24 hours. Choose a plan in Billing to keep sending without interruption. If you don't upgrade, your account moves to read-only for 30 days so you can export your data."
      : `You have up to ${days} days left on your 14-day Mailquilt Cloud trial. Pick a plan in Billing whenever you're ready to keep sending after the trial ends. Nothing is charged automatically.`;

  const rows: DetailRow[] = [
    {
      emphasis: true,
      label: "Time left",
      value: days === 1 ? "Less than 1 day" : `Up to ${days} days`,
    },
    {
      label: "After trial",
      value: "30-day read-only window for exports if you don't upgrade",
    },
  ];

  const textLines = [heading, "", body];

  if (billingUrl !== null) {
    textLines.push("", "Choose a plan:", "", billingUrl);
  }

  appendOnboardingTextFooter(textLines, input);

  const bodyHtml = escapeHtml(body);

  return {
    html: renderInkFrameHtml({
      appOrigin: input.appOrigin,
      bodyHtml,
      followUpSection:
        billingUrl === null
          ? undefined
          : {
              buttonLabel: "Open billing",
              kind: "action",
              url: billingUrl,
            },
      footer: {
        postalAddress: input.postalAddress,
        unsubscribeUrl: input.unsubscribeUrl,
      },
      heading,
      note: "Mailquilt never charges you automatically when a trial ends. You can turn onboarding emails off anytime below.",
      preheader:
        days === 1
          ? "Choose a plan in Billing to keep sending without interruption."
          : "Pick a plan in Billing anytime. Nothing is charged automatically.",
      section: {
        kind: "details",
        rows,
      },
      title: subject,
    }),
    subject,
    text: textLines.join("\n"),
  };
};
