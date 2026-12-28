import { Schema } from "effect";

import {
  ListIdSchema,
  ProviderConnectionIdSchema,
  SegmentIdSchema,
} from "../ids.ts";
import { MailAddress, SenderInput } from "../providers/provider-connection.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";
import { utf8ByteLength as measureUtf8Bytes } from "../shared/utf8-bytes.ts";
import { renderMarkdownEmailHtml } from "../templates/markdown-email.ts";
import {
  MAX_TEMPLATE_CONTENT_BYTES,
  TemplateDocument,
  templateDocumentBytes,
} from "../templates/template-document.ts";
import type { TemplateDocumentValue } from "../templates/template-document.ts";
import { CampaignWarmupRampInput } from "./campaign-warmup.ts";
import { UtmConfigInputSchema } from "./utm-config.ts";

export { utf8ByteLength } from "../shared/utf8-bytes.ts";

/** Optimistic concurrency revision counter on a Campaign draft (starts at 1). */
export const CampaignRevision = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(1)
);

/** The most UTF-16 code units a Campaign's subject may have. */
export const MAX_CAMPAIGN_SUBJECT_LENGTH = 200;

/** The most UTF-16 code units a Campaign or Automation Send Step preheader may have. */
export const MAX_CAMPAIGN_PREHEADER_LENGTH = 200;

const DUPLICATE_SUBJECT_SUFFIX = " (copy)";

/**
 * The most a Campaign's, Template's, or Automation Send Step's rendered HTML
 * may take as a JSON string in UTF-8: 256 KiB. Content routes accept up to
 * 1 MiB JSON bodies separately from the 64 KiB default API cap, so rich visual
 * and MJML newsletters save cleanly even when approaching or exceeding Gmail's
 * 102 KiB clip threshold, while oversized HTML stays bounded.
 */
export const MAX_CAMPAIGN_HTML_BYTES = 256 * 1024;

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

/**
 * Builds a duplicated Campaign subject by appending `" (copy)"` and truncating
 * cleanly to `MAX_CAMPAIGN_SUBJECT_LENGTH` without splitting surrogate pairs
 * or leaving trailing whitespace before the suffix.
 */
export const duplicateCampaignSubject = (subject: string) => {
  const trimmed = subject.trim();

  const maxBaseLength =
    MAX_CAMPAIGN_SUBJECT_LENGTH - DUPLICATE_SUBJECT_SUFFIX.length;

  if (trimmed.length <= maxBaseLength) {
    return `${trimmed}${DUPLICATE_SUBJECT_SUFFIX}`;
  }

  let base = "";

  for (const character of trimmed) {
    if (base.length + character.length > maxBaseLength) {
      break;
    }

    base += character;
  }

  return `${base.trimEnd()}${DUPLICATE_SUBJECT_SUFFIX}`;
};

/** A Campaign's content: the email's HTML, as written. */
export const CampaignHtml = Schema.String.check(
  Schema.isNonEmpty({ message: "Paste the email’s HTML." }),
  noNulCharacters,
  Schema.makeFilter(
    (html) => campaignHtmlBytes(html) <= MAX_CAMPAIGN_HTML_BYTES,
    { message: "The HTML is too large to save. Keep it under 256 KB." }
  )
);

/**
 * Where a Campaign is: a `draft` can be changed, sent and scheduled;
 * `scheduled` waits to start sending at its time, and can't be changed
 * until its schedule is cancelled, which makes it a draft again; `preparing`
 * while Mailquilt snapshots a large Campaign's recipients (>20,000) in
 * background chunks before dispatch begins; `sending` once dispatch started,
 * while its emails go out; `paused` while a member holds the emails it hasn't
 * sent, until they resume it; `sent` once every Contact it went to was sent
 * it, or the Provider refused it; `cancelled` once a member stopped it for
 * good, leaving unsent the emails it hadn't sent.
 */
export const CampaignStatusSchema = Schema.Literals([
  "draft",
  "scheduled",
  "preparing",
  "sending",
  "paused",
  "sent",
  "cancelled",
]);

export type CampaignStatus = typeof CampaignStatusSchema.Type;

/**
 * The most Lists a Campaign can go to, and the most it can leave out.
 */
export const MAX_CAMPAIGN_LISTS = 20;

/** The most Segments a Campaign can go to, and the most it can leave out. */
export const MAX_CAMPAIGN_SEGMENTS = 10;

const atMostCampaignLists = Schema.isMaxLength(MAX_CAMPAIGN_LISTS, {
  message: `Choose at most ${MAX_CAMPAIGN_LISTS} lists.`,
});

const eachListOnce = Schema.isUnique({ message: "Choose each list once." });

const atMostCampaignSegments = Schema.isMaxLength(MAX_CAMPAIGN_SEGMENTS, {
  message: `Choose at most ${MAX_CAMPAIGN_SEGMENTS} segments.`,
});

const eachSegmentOnce = Schema.isUnique({
  message: "Choose each segment once.",
});

/**
 * The Lists stored on a Campaign summary or provided in a draft: 0–20 unique
 * List IDs (a Campaign must target at least one List or Segment overall).
 */
export const StoredCampaignListIds = Schema.Array(ListIdSchema).check(
  atMostCampaignLists,
  eachListOnce
);

/** The Lists whose Contacts a Campaign leaves out, each once; none is fine. */
export const ExcludedListIds = Schema.Array(ListIdSchema).check(
  atMostCampaignLists,
  eachListOnce
);

/**
 * The Segments stored on a Campaign summary or provided in a draft: 0–10 unique
 * Segment IDs (a Campaign must target at least one List or Segment overall).
 */
export const StoredCampaignSegmentIds = Schema.Array(SegmentIdSchema).check(
  atMostCampaignSegments,
  eachSegmentOnce
);

/** The Segments whose Contacts a Campaign leaves out, each once; none is fine. */
export const ExcludedSegmentIds = Schema.Array(SegmentIdSchema).check(
  atMostCampaignSegments,
  eachSegmentOnce
);

export const atLeastOneCampaignTarget = Schema.makeFilter(
  (audience: {
    readonly listIds?: readonly string[];
    readonly segmentIds?: readonly string[];
  }) =>
    (audience.listIds?.length ?? 0) + (audience.segmentIds?.length ?? 0) > 0,
  { message: "Choose at least one list or segment." }
);

export const neverBothCampaignLists = Schema.makeFilter(
  (audience: {
    readonly listIds?: readonly string[];
    readonly excludedListIds?: readonly string[];
  }) => {
    const included = audience.listIds ?? [];
    const excluded = audience.excludedListIds ?? [];

    return !excluded.some((id) => included.includes(id));
  },
  { message: "A list can’t be both sent to and left out." }
);

export const neverBothCampaignSegments = Schema.makeFilter(
  (audience: {
    readonly segmentIds?: readonly string[];
    readonly excludedSegmentIds?: readonly string[];
  }) => {
    const included = audience.segmentIds ?? [];
    const excluded = audience.excludedSegmentIds ?? [];

    return !excluded.some((id) => included.includes(id));
  },
  { message: "A segment can’t be both sent to and left out." }
);

/**
 * Who a Campaign goes to: every Contact subscribed to any of `listIds`, or
 * matching any of `segmentIds` while holding at least one subscribed
 * Subscription, once each, except anyone on `excludedListIds` (any status) or
 * matching `excludedSegmentIds`. At least one target List or Segment is
 * required, and no List or Segment may be both targeted and excluded.
 */
export const CampaignLists = Schema.Struct({
  excludedListIds: Schema.optionalKey(ExcludedListIds),
  excludedSegmentIds: Schema.optionalKey(ExcludedSegmentIds),
  listIds: Schema.optionalKey(StoredCampaignListIds),
  segmentIds: Schema.optionalKey(StoredCampaignSegmentIds),
}).check(
  atLeastOneCampaignTarget,
  neverBothCampaignLists,
  neverBothCampaignSegments
);

/** Authoring format supported directly on a Campaign draft. */
export const CampaignFormatSchema = Schema.Literals([
  "visual",
  "html",
  "markdown",
]);

export type CampaignFormat = typeof CampaignFormatSchema.Type;

/** The most a Campaign's Markdown source may take as a JSON string in UTF-8: 512 KiB. */
export const MAX_CAMPAIGN_MARKDOWN_BYTES = 512 * 1024;

/** Raw Markdown source stored on a Markdown Campaign. */
export const CampaignMarkdown = Schema.String.check(
  Schema.isNonEmpty({ message: "Enter the email’s Markdown." }),
  noNulCharacters,
  Schema.makeFilter(
    (markdown) => campaignHtmlBytes(markdown) <= MAX_CAMPAIGN_MARKDOWN_BYTES,
    { message: "The Markdown is too large to save. Keep it under 512 KB." }
  )
);

const campaignFormatSourceMatch = Schema.makeFilter(
  (draft: {
    readonly document?: TemplateDocumentValue | null | undefined;
    readonly format?: CampaignFormat | undefined;
    readonly html?: string | undefined;
    readonly markdown?: string | null | undefined;
  }) => {
    const format = draft.format ?? "html";
    const hasDocument = draft.document !== undefined && draft.document !== null;
    const hasMarkdown = draft.markdown !== undefined && draft.markdown !== null;
    const hasHtml = draft.html !== undefined;

    if (format === "visual") {
      return hasDocument && hasHtml && !hasMarkdown;
    }

    if (format === "markdown") {
      return hasMarkdown && !hasDocument;
    }

    return hasHtml && !hasDocument && !hasMarkdown;
  },
  {
    message:
      "Visual campaigns require an editor document and HTML without Markdown; Markdown campaigns require Markdown source without an editor document; HTML campaigns require HTML without an editor document or Markdown source.",
  }
);

const campaignVisualContentBudgetCheck = Schema.makeFilter(
  (draft: {
    readonly document?: TemplateDocumentValue | null | undefined;
    readonly format?: CampaignFormat | undefined;
    readonly html?: string | undefined;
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
      (draft.html === undefined ? 0 : campaignHtmlBytes(draft.html));

    return totalBytes <= MAX_TEMPLATE_CONTENT_BYTES;
  },
  {
    message:
      "The visual campaign content is too large to save. Keep the combined document and HTML under 900 KB.",
  }
);

const campaignMarkdownRenderedSizeCheck = Schema.makeFilter(
  (draft: {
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
  },
  {
    message:
      "The rendered Markdown HTML is too large to save. Keep it under 256 KB.",
  }
);

const campaignDraftFields = {
  subject: CampaignSubject,
  preheader: Schema.optionalKey(Schema.NullOr(CampaignPreheader)),
  from: Schema.optionalKey(Schema.NullOr(SenderInput)),
  replyTo: Schema.optionalKey(MailAddress),
  ...CampaignLists.fields,
  providerConnectionId: Schema.NullOr(ProviderConnectionIdSchema),
  format: Schema.optionalKey(CampaignFormatSchema),
  document: Schema.optionalKey(Schema.NullOr(TemplateDocument)),
  markdown: Schema.optionalKey(Schema.NullOr(CampaignMarkdown)),
  html: Schema.optionalKey(CampaignHtml),
  sampleFirst: Schema.optionalKey(Schema.Boolean),
  warmupRamp: Schema.optionalKey(Schema.NullOr(CampaignWarmupRampInput)),
  trackOpens: Schema.optionalKey(Schema.Boolean),
  trackClicks: Schema.optionalKey(Schema.Boolean),
  utmConfig: Schema.optionalKey(Schema.NullOr(UtmConfigInputSchema)),
};

/**
 * What a member writes into a Campaign draft: its subject, optional `from`
 * sender and `replyTo`, optional target/excluded Lists and Segments, optional
 * Provider Connection, its authoring format (`"visual"`, `"markdown"`, or
 * `"html"`, defaulting to `"html"`), content (`document` + `html` for visual,
 * `markdown` for Markdown, `html` for HTML), optional `utmConfig`, and
 * delivery/tracking flags. Flexible drafts may omit `from` and target lists
 * until ready to send or schedule.
 */
export const CampaignDraft = Schema.Struct(campaignDraftFields).check(
  neverBothCampaignLists,
  neverBothCampaignSegments,
  campaignFormatSourceMatch,
  campaignVisualContentBudgetCheck,
  campaignMarkdownRenderedSizeCheck
);

/**
 * What a member sends when updating an existing Campaign draft. Accepts an
 * optional `expectedRevision` for optimistic concurrency control (409
 * `CampaignRevisionConflict` on mismatch).
 */
export const CampaignUpdateDraft = Schema.Struct({
  ...campaignDraftFields,
  expectedRevision: Schema.optionalKey(CampaignRevision),
}).check(
  neverBothCampaignLists,
  neverBothCampaignSegments,
  campaignFormatSourceMatch,
  campaignVisualContentBudgetCheck,
  campaignMarkdownRenderedSizeCheck
);
