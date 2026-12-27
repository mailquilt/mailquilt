import { Schema } from "effect";

import {
  ListIdSchema,
  ProviderConnectionIdSchema,
  SegmentIdSchema,
} from "../ids.ts";
import { MailAddress, SenderInput } from "../providers/provider-connection.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";
import { renderMarkdownEmailHtml } from "../templates/markdown-email.ts";
import { CampaignWarmupRampInput } from "./campaign-warmup.ts";
import { UtmConfigInputSchema } from "./utm-config.ts";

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

const ONE_BYTE = 0x80;

const TWO_BYTES = 0x8_00;

const THREE_BYTES = 0x1_00_00;

const utf8Bytes = (codePoint: number) => {
  if (codePoint < ONE_BYTE) {
    return 1;
  }

  if (codePoint < TWO_BYTES) {
    return 2;
  }

  return codePoint < THREE_BYTES ? 3 : 4;
};

/** Raw UTF-8 byte length of `text` (without JSON string encoding overhead). */
export const utf8ByteLength = (text: string) => {
  let bytes = 0;

  for (const character of text) {
    bytes += utf8Bytes(character.codePointAt(0) ?? 0);
  }

  return bytes;
};

/** How many bytes `html` takes in a request: as a JSON string, in UTF-8. */
export const campaignHtmlBytes = (html: string) =>
  utf8ByteLength(JSON.stringify(html));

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
export const CampaignFormatSchema = Schema.Literals(["html", "markdown"]);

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
    readonly format?: CampaignFormat | undefined;
    readonly html?: string | undefined;
    readonly markdown?: string | null | undefined;
  }) => {
    const format = draft.format ?? "html";
    const hasMarkdown = draft.markdown !== undefined && draft.markdown !== null;
    const hasHtml = draft.html !== undefined;

    if (format === "markdown") {
      return hasMarkdown;
    }

    return hasHtml && !hasMarkdown;
  },
  {
    message:
      "HTML campaigns require HTML without Markdown source; Markdown campaigns require Markdown source.",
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

/**
 * What a member writes into a Campaign: its subject, who it's from and who
 * replies go to, the Lists and Segments it goes to and leaves out
 * (`CampaignLists`), the Provider Connection it's sent through, its HTML (or
 * Markdown source when `format` is `"markdown"`), optional `utmConfig`,
 * whether sample-first sending is enabled (feedback-capable connections only;
 * defaults to `false`), and whether open/click tracking are enabled (both
 * default to `false`).
 */
export const CampaignDraft = Schema.Struct({
  subject: CampaignSubject,
  preheader: Schema.optionalKey(Schema.NullOr(CampaignPreheader)),
  from: SenderInput,
  replyTo: Schema.optionalKey(MailAddress),
  ...CampaignLists.fields,
  providerConnectionId: Schema.NullOr(ProviderConnectionIdSchema),
  format: Schema.optionalKey(CampaignFormatSchema),
  markdown: Schema.optionalKey(Schema.NullOr(CampaignMarkdown)),
  html: Schema.optionalKey(CampaignHtml),
  sampleFirst: Schema.optionalKey(Schema.Boolean),
  warmupRamp: Schema.optionalKey(Schema.NullOr(CampaignWarmupRampInput)),
  trackOpens: Schema.optionalKey(Schema.Boolean),
  trackClicks: Schema.optionalKey(Schema.Boolean),
  utmConfig: Schema.optionalKey(Schema.NullOr(UtmConfigInputSchema)),
}).check(
  atLeastOneCampaignTarget,
  neverBothCampaignLists,
  neverBothCampaignSegments,
  campaignFormatSourceMatch,
  campaignMarkdownRenderedSizeCheck
);
