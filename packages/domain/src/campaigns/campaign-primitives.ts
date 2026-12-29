import { Schema } from "effect";

import { noNulCharacters } from "../shared/no-nul-characters.ts";
import { utf8ByteLength as measureUtf8Bytes } from "../shared/utf8-bytes.ts";
import { renderMarkdownEmailHtml } from "../templates/markdown-email.ts";
import {
  MAX_TEMPLATE_CONTENT_BYTES,
  templateDocumentBytes,
} from "../templates/template-document.ts";
import type { TemplateDocumentValue } from "../templates/template-document.ts";

/** The most UTF-16 code units a Campaign's subject may have. */
export const MAX_CAMPAIGN_SUBJECT_LENGTH = 200;

/** The most UTF-16 code units a Campaign or Automation Send Step preheader may have. */
export const MAX_CAMPAIGN_PREHEADER_LENGTH = 200;

/**
 * The most a Campaign's, Template's, or Automation Send Step's rendered HTML
 * may take as a JSON string in UTF-8: 256 KiB.
 */
export const MAX_CAMPAIGN_HTML_BYTES = 256 * 1024;

/** The most a Campaign's Markdown source may take as a JSON string in UTF-8: 512 KiB. */
export const MAX_CAMPAIGN_MARKDOWN_BYTES = 512 * 1024;

/** How many bytes `html` takes in a request: as a JSON string, in UTF-8. */
export const campaignHtmlBytes = (html: string) =>
  measureUtf8Bytes(JSON.stringify(html));

const SINGLE_LINE_PATTERN = /^[^\r\n]+$/u;

/** A Campaign's subject line. Spaces around it are trimmed. */
export const CampaignSubject = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a subject." }),
  Schema.isMaxLength(MAX_CAMPAIGN_SUBJECT_LENGTH, {
    message: `Use at most ${MAX_CAMPAIGN_SUBJECT_LENGTH} characters.`,
  }),
  noNulCharacters
);

/**
 * Optional single-line preview text shown beside the subject line in inboxes.
 * Spaces around it are trimmed and line breaks are refused.
 */
export const CampaignPreheader = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter preview text or leave it blank." }),
  Schema.isMaxLength(MAX_CAMPAIGN_PREHEADER_LENGTH, {
    message: `Use at most ${MAX_CAMPAIGN_PREHEADER_LENGTH} characters.`,
  }),
  Schema.isPattern(SINGLE_LINE_PATTERN, {
    message: "Preview text must stay on a single line.",
  }),
  noNulCharacters
);

/** A Campaign's content: the email's HTML, as written. */
export const CampaignHtml = Schema.String.check(
  Schema.isNonEmpty({ message: "Paste the email’s HTML." }),
  noNulCharacters,
  Schema.makeFilter(
    (html) => campaignHtmlBytes(html) <= MAX_CAMPAIGN_HTML_BYTES,
    { message: "The HTML is too large to save. Keep it under 256 KB." }
  )
);

/** Authoring format supported directly on a Campaign draft. */
export const CampaignFormatSchema = Schema.Literals([
  "visual",
  "html",
  "markdown",
]);

export type CampaignFormat = typeof CampaignFormatSchema.Type;

/** Raw Markdown source stored on a Markdown Campaign. */
export const CampaignMarkdown = Schema.String.check(
  Schema.isNonEmpty({ message: "Enter the email’s Markdown." }),
  noNulCharacters,
  Schema.makeFilter(
    (markdown) => campaignHtmlBytes(markdown) <= MAX_CAMPAIGN_MARKDOWN_BYTES,
    { message: "The Markdown is too large to save. Keep it under 512 KB." }
  )
);

export const matchesCampaignFormatSources = (draft: {
  readonly document?: TemplateDocumentValue | null | undefined;
  readonly format?: CampaignFormat | undefined;
  readonly html?: string | null | undefined;
  readonly markdown?: string | null | undefined;
}) => {
  const format = draft.format ?? "html";
  const hasDocument = draft.document !== undefined && draft.document !== null;
  const hasMarkdown = draft.markdown !== undefined && draft.markdown !== null;
  const hasHtml = draft.html !== undefined && draft.html !== null;

  if (format === "visual") {
    return hasDocument && hasHtml && !hasMarkdown;
  }

  if (format === "markdown") {
    return hasMarkdown && !hasDocument;
  }

  return hasHtml && !hasDocument && !hasMarkdown;
};

export const withinCampaignVisualBudget = (draft: {
  readonly document?: TemplateDocumentValue | null | undefined;
  readonly format?: CampaignFormat | undefined;
  readonly html?: string | null | undefined;
}) => {
  if (
    draft.format !== "visual" ||
    draft.document === undefined ||
    draft.document === null
  ) {
    return true;
  }

  const totalBytes =
    templateDocumentBytes(draft.document) +
    (draft.html === undefined || draft.html === null
      ? 0
      : campaignHtmlBytes(draft.html));

  return totalBytes <= MAX_TEMPLATE_CONTENT_BYTES;
};

export const withinCampaignMarkdownBudget = (draft: {
  readonly format?: CampaignFormat | undefined;
  readonly markdown?: string | null | undefined;
}) => {
  if (
    draft.format !== "markdown" ||
    draft.markdown === undefined ||
    draft.markdown === null
  ) {
    return true;
  }

  return (
    campaignHtmlBytes(renderMarkdownEmailHtml(draft.markdown)) <=
    MAX_CAMPAIGN_HTML_BYTES
  );
};
