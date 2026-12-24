import { Schema } from "effect";

import { ProviderConnectionIdSchema } from "../ids.ts";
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

/** What a confirmation email renders from. */
export interface ConfirmationEmailContent {
  readonly organizationName: string;
  readonly listName: string;
  readonly body: string;
  readonly buttonLabel: string;
  readonly confirmUrl: string;
  readonly addressLine: string | null;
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
 * string is escaped.
 */
export const confirmationEmailHtml = (content: ConfirmationEmailContent) => {
  const escapedUrl = escapeHtml(content.confirmUrl);

  const address =
    content.addressLine === null
      ? ""
      : `<p style="margin:24px 0 0;${FONT}font-size:13px;line-height:1.5;color:#52525b">${escapeHtml(content.addressLine)}</p>`;

  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8"></head>',
    `<body style="margin:0;padding:32px 16px;background:#ffffff;${FONT}color:#111113">`,
    '<div style="max-width:560px;margin:0 auto">',
    `<p style="margin:0 0 8px;${FONT}font-size:14px;line-height:1.4;color:#52525b">${escapeHtml(content.organizationName)}</p>`,
    `<h1 style="margin:0 0 20px;${FONT}font-size:22px;line-height:1.3;color:#111113">${escapeHtml(content.listName)}</h1>`,
    renderParagraphs(content.body),
    `<p style="margin:24px 0"><a href="${escapedUrl}" style="display:inline-block;padding:12px 20px;background:#111113;color:#ffffff;text-decoration:none;border-radius:6px;${FONT}font-size:15px;font-weight:600">${escapeHtml(content.buttonLabel)}</a></p>`,
    `<p style="margin:16px 0 0;${FONT}font-size:13px;line-height:1.5;color:#52525b;word-break:break-all">Or open this link in your browser:<br><a href="${escapedUrl}" style="color:#52525b">${escapedUrl}</a></p>`,
    address,
    "</div></body></html>",
  ].join("");
};

/** The plain-text part of a double opt-in confirmation email. */
export const confirmationEmailText = (content: ConfirmationEmailContent) => {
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

  return parts.join("\n");
};
