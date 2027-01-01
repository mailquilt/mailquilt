import { Schema } from "effect";

import { normalizeLegalFooter } from "../campaigns/campaign-footer.ts";
import { RECIPIENT_CONFIRMATION_EMAIL_COPY } from "../i18n/confirmation-email-copy.ts";
import {
  DEFAULT_RECIPIENT_LOCALE,
  textDirectionOf,
} from "../i18n/recipient-locales.ts";
import type { RecipientLocale } from "../i18n/recipient-locales.ts";
import { ProviderConnectionIdSchema } from "../ids.ts";
import {
  grievanceOfficerHref,
  isValidPrivacyNoticeUrl,
} from "../organizations/organization.ts";
import { escapeHtml } from "../shared/html-scan.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";

const MAX_SUBJECT_LENGTH = 200;

const MAX_BODY_LENGTH = 4000;

const MAX_BUTTON_LABEL_LENGTH = 80;

/** Default subject of a double opt-in List's confirmation email. */
export const DEFAULT_CONFIRMATION_SUBJECT = "Confirm your subscription";

/** Default body of a double opt-in List's confirmation email. */
export const DEFAULT_CONFIRMATION_BODY =
  "Confirm that you want to receive emails from this list. If you didn’t ask to join, you can ignore this email.";

/** Default button label of a double opt-in List's confirmation email. */
export const DEFAULT_CONFIRMATION_BUTTON_LABEL = "Confirm subscription";

const SINGLE_LINE_SUBJECT = /^[^\r\n]+$/u;

/** Subject line of a double opt-in List's confirmation email. */
export const ConfirmationEmailSubject = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a subject." }),
  Schema.isMaxLength(MAX_SUBJECT_LENGTH, {
    message: `Use at most ${MAX_SUBJECT_LENGTH} characters.`,
  }),
  Schema.isPattern(SINGLE_LINE_SUBJECT, {
    message: "Use a single line without line breaks.",
  }),
  noNulCharacters
);

/** Plain-text body of a double opt-in List's confirmation email. */
export const ConfirmationEmailBody = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter the email’s message." }),
  Schema.isMaxLength(MAX_BODY_LENGTH, {
    message: `Use at most ${MAX_BODY_LENGTH} characters.`,
  }),
  noNulCharacters
);

/** Label of the button in a double opt-in List's confirmation email. */
export const ConfirmationEmailButtonLabel = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a button label." }),
  Schema.isMaxLength(MAX_BUTTON_LABEL_LENGTH, {
    message: `Use at most ${MAX_BUTTON_LABEL_LENGTH} characters.`,
  }),
  noNulCharacters
);

/**
 * Editable confirmation email settings for a double opt-in List. When
 * `providerConnectionId` is `null`, Mailquilt sends through the Organization's
 * default Provider Connection.
 */
export class ConfirmationEmail extends Schema.Class<ConfirmationEmail>(
  "ConfirmationEmail"
)({
  subject: ConfirmationEmailSubject,
  body: ConfirmationEmailBody,
  buttonLabel: ConfirmationEmailButtonLabel,
  providerConnectionId: Schema.NullOr(ProviderConnectionIdSchema),
}) {}

/**
 * Fields a member may set when creating or editing a List's confirmation
 * email. Omitted fields use the defaults on create, or keep their saved
 * values on update; `providerConnectionId: null` clears an override.
 */
export const ConfirmationEmailInput = Schema.Struct({
  subject: Schema.optionalKey(ConfirmationEmailSubject),
  body: Schema.optionalKey(ConfirmationEmailBody),
  buttonLabel: Schema.optionalKey(ConfirmationEmailButtonLabel),
  providerConnectionId: Schema.optionalKey(
    Schema.NullOr(ProviderConnectionIdSchema)
  ),
});

/**
 * Resolves a List's confirmation email copy for `locale`: any field still set
 * to the built-in English default is translated to `locale`, while custom text
 * written by the member is preserved verbatim.
 */
export const resolveConfirmationEmailCopy = (
  input: {
    readonly body: string;
    readonly buttonLabel: string;
    readonly subject: string;
  },
  locale: RecipientLocale = DEFAULT_RECIPIENT_LOCALE
) => {
  if (locale === DEFAULT_RECIPIENT_LOCALE) {
    return input;
  }

  const localized = RECIPIENT_CONFIRMATION_EMAIL_COPY[locale];

  return {
    body:
      input.body === DEFAULT_CONFIRMATION_BODY ? localized.body : input.body,
    buttonLabel:
      input.buttonLabel === DEFAULT_CONFIRMATION_BUTTON_LABEL
        ? localized.buttonLabel
        : input.buttonLabel,
    subject:
      input.subject === DEFAULT_CONFIRMATION_SUBJECT
        ? localized.subject
        : input.subject,
  };
};

/** What a confirmation email renders from. */
export interface ConfirmationEmailContent {
  readonly organizationName: string;
  readonly listName: string;
  readonly body: string;
  readonly buttonLabel: string;
  readonly confirmUrl: string;
  readonly addressLine: string | null;
  readonly legalFooter?: string | null | undefined;
  readonly locale?: RecipientLocale | undefined;
  readonly privacyNoticeUrl?: string | null | undefined;
  readonly grievanceOfficerContact?: string | null | undefined;
  readonly privacyNoticeLabel?: string | undefined;
  readonly grievanceOfficerLabel?: string | undefined;
}

const PARAGRAPH_BREAK = /\r?\n(?:\s*\r?\n)+/u;

const LINE_BREAK = /\r?\n|\r/gu;

const FONT = "font-family:Arial,sans-serif;";

const renderParagraphs = (body: string) =>
  body
    .split(PARAGRAPH_BREAK)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph !== "")
    .map(
      (paragraph) =>
        `<p style="margin:0 0 16px;${FONT}font-size:16px;line-height:1.6;color:#27272a">${escapeHtml(paragraph).replaceAll(LINE_BREAK, "<br>")}</p>`
    )
    .join("");

/**
 * The HTML part of a double opt-in confirmation email. Every user-entered
 * string is escaped, and `lang`/`dir` attributes match the Organization's
 * recipient locale.
 */
export const confirmationEmailHtml = (content: ConfirmationEmailContent) => {
  const locale = content.locale ?? DEFAULT_RECIPIENT_LOCALE;
  const dir = textDirectionOf(locale);
  const copy = RECIPIENT_CONFIRMATION_EMAIL_COPY[locale];
  const escapedUrl = escapeHtml(content.confirmUrl);
  const legalLines = normalizeLegalFooter(content.legalFooter);

  const rtlContainerStyle =
    dir === "rtl" ? "direction:rtl;text-align:right;" : "";

  const address =
    content.addressLine === null
      ? ""
      : `<p style="margin:24px 0 0;${FONT}font-size:13px;line-height:1.5;color:#52525b">${escapeHtml(content.addressLine)}</p>`;

  const legal =
    legalLines === null
      ? ""
      : `<p style="margin:${content.addressLine === null ? "24px" : "8px"} 0 0;${FONT}font-size:13px;line-height:1.5;color:#52525b">${legalLines.map(escapeHtml).join("<br>")}</p>`;

  const noticeParts: string[] = [];

  if (
    content.privacyNoticeUrl !== undefined &&
    content.privacyNoticeUrl !== null &&
    isValidPrivacyNoticeUrl(content.privacyNoticeUrl)
  ) {
    const label = escapeHtml(content.privacyNoticeLabel ?? "Privacy notice");
    const href = escapeHtml(content.privacyNoticeUrl);

    noticeParts.push(
      `<a href="${href}" style="color:#52525b;text-decoration:underline">${label}</a>`
    );
  }

  if (
    content.grievanceOfficerContact !== undefined &&
    content.grievanceOfficerContact !== null &&
    content.grievanceOfficerContact.trim() !== ""
  ) {
    const rawContact = content.grievanceOfficerContact.trim();

    const label = escapeHtml(
      content.grievanceOfficerLabel ?? "Grievance officer"
    );

    const href = grievanceOfficerHref(rawContact);

    noticeParts.push(
      href === null
        ? `${label}: ${escapeHtml(rawContact)}`
        : `${label}: <a href="${escapeHtml(href)}" style="color:#52525b;text-decoration:underline">${escapeHtml(rawContact)}</a>`
    );
  }

  const noticeHtml =
    noticeParts.length === 0
      ? ""
      : `<p style="margin:${content.addressLine === null && legalLines === null ? "24px" : "8px"} 0 0;${FONT}font-size:13px;line-height:1.5;color:#52525b">${noticeParts.join(" · ")}</p>`;

  return [
    `<!doctype html><html lang="${locale}" dir="${dir}"><head><meta charset="utf-8"></head>`,
    `<body dir="${dir}" style="margin:0;padding:32px 16px;background:#ffffff;${FONT}color:#111113">`,
    `<div style="max-width:560px;margin:0 auto;${rtlContainerStyle}">`,
    `<p style="margin:0 0 8px;${FONT}font-size:14px;line-height:1.4;color:#52525b">${escapeHtml(content.organizationName)}</p>`,
    `<h1 style="margin:0 0 20px;${FONT}font-size:22px;line-height:1.3;color:#111113">${escapeHtml(content.listName)}</h1>`,
    renderParagraphs(content.body),
    `<p style="margin:24px 0"><a href="${escapedUrl}" style="display:inline-block;padding:12px 20px;background:#111113;color:#ffffff;text-decoration:none;border-radius:6px;${FONT}font-size:15px;font-weight:600">${escapeHtml(content.buttonLabel)}</a></p>`,
    `<p style="margin:16px 0 0;${FONT}font-size:13px;line-height:1.5;color:#52525b;word-break:break-all">${escapeHtml(copy.browserLinkHint)}<br><a href="${escapedUrl}" style="color:#52525b;direction:ltr;unicode-bidi:embed">${escapedUrl}</a></p>`,
    address,
    legal,
    noticeHtml,
    "</div></body></html>",
  ].join("");
};

/** The plain-text part of a double opt-in confirmation email. */
export const confirmationEmailText = (content: ConfirmationEmailContent) => {
  const legalLines = normalizeLegalFooter(content.legalFooter);

  const parts = [
    `${content.organizationName} — ${content.listName}`,
    "",
    content.body,
    "",
    `${content.buttonLabel}:`,
    content.confirmUrl,
  ];

  if (content.addressLine !== null) {
    parts.push("", content.addressLine);
  }

  if (legalLines !== null) {
    parts.push("", legalLines.join("\n"));
  }

  const noticeLines: string[] = [];

  if (
    content.privacyNoticeUrl !== undefined &&
    content.privacyNoticeUrl !== null &&
    isValidPrivacyNoticeUrl(content.privacyNoticeUrl)
  ) {
    noticeLines.push(
      `${content.privacyNoticeLabel ?? "Privacy notice"}: ${content.privacyNoticeUrl}`
    );
  }

  if (
    content.grievanceOfficerContact !== undefined &&
    content.grievanceOfficerContact !== null &&
    content.grievanceOfficerContact.trim() !== ""
  ) {
    noticeLines.push(
      `${content.grievanceOfficerLabel ?? "Grievance officer"}: ${content.grievanceOfficerContact.trim()}`
    );
  }

  if (noticeLines.length > 0) {
    parts.push("", noticeLines.join("\n"));
  }

  return parts.join("\n");
};
