import { Schema } from "effect";

import { EmailFrequencySchema } from "../contacts/email-frequency.ts";
import {
  CampaignLocaleVariantInput,
  hasValidLocaleVariantKeys,
  matchesCampaignLocaleVariantSources,
  MAX_LOCALE_VARIANTS,
} from "../i18n/locale-variants.ts";
import { RecipientLocaleSchema } from "../i18n/recipient-locales.ts";
import {
  ListIdSchema,
  ProviderConnectionIdSchema,
  SegmentIdSchema,
} from "../ids.ts";
import { MailAddress, SenderInput } from "../providers/provider-connection.ts";
import { TemplateDocument } from "../templates/template-document.ts";
import { CampaignAbTestInput } from "./campaign-ab-test.ts";
import {
  CampaignFormatSchema,
  CampaignHtml,
  CampaignMarkdown,
  CampaignPreheader,
  CampaignSubject,
  matchesCampaignFormatSources,
  MAX_CAMPAIGN_SUBJECT_LENGTH,
  withinCampaignMarkdownBudget,
  withinCampaignVisualBudget,
} from "./campaign-primitives.ts";
import type { CampaignFormat } from "./campaign-primitives.ts";
import { CampaignWarmupRampInput } from "./campaign-warmup.ts";
import { UtmConfigInputSchema } from "./utm-config.ts";

export { utf8ByteLength } from "../shared/utf8-bytes.ts";

export {
  CampaignFormatSchema,
  CampaignHtml,
  campaignHtmlBytes,
  CampaignMarkdown,
  CampaignPreheader,
  CampaignSubject,
  MAX_CAMPAIGN_HTML_BYTES,
  MAX_CAMPAIGN_MARKDOWN_BYTES,
  MAX_CAMPAIGN_PREHEADER_LENGTH,
  MAX_CAMPAIGN_SUBJECT_LENGTH,
} from "./campaign-primitives.ts";

export type { CampaignFormat } from "./campaign-primitives.ts";

/** Optimistic concurrency revision counter on a Campaign draft (starts at 1). */
export const CampaignRevision = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(1)
);

const DUPLICATE_SUBJECT_SUFFIX = " (copy)";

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

/**
 * Query parameters for previewing Campaign recipient counts, extending
 * `CampaignLists` with an optional Contact `emailFrequency` filter.
 */
export const CampaignRecipientCountQuery = Schema.Struct({
  ...CampaignLists.fields,
  emailFrequency: Schema.optionalKey(EmailFrequencySchema),
}).check(
  atLeastOneCampaignTarget,
  neverBothCampaignLists,
  neverBothCampaignSegments
);

const campaignFormatSourceMatch = Schema.makeFilter(
  matchesCampaignFormatSources,
  {
    message:
      "Visual campaigns require an editor document and HTML without Markdown; Markdown campaigns require Markdown source without an editor document; HTML campaigns require HTML without an editor document or Markdown source.",
  }
);

const campaignVisualContentBudgetCheck = Schema.makeFilter(
  withinCampaignVisualBudget,
  {
    message:
      "The visual campaign content is too large to save. Keep the combined document and HTML under 900 KB.",
  }
);

const campaignMarkdownRenderedSizeCheck = Schema.makeFilter(
  withinCampaignMarkdownBudget,
  {
    message:
      "The rendered Markdown HTML is too large to save. Keep it under 256 KB.",
  }
);

const campaignAbTestMutualExclusionCheck = Schema.makeFilter(
  (draft: {
    readonly abTest?: typeof CampaignAbTestInput.Type | null | undefined;
    readonly sampleFirst?: boolean | undefined;
    readonly warmupRamp?:
      | typeof CampaignWarmupRampInput.Type
      | null
      | undefined;
  }) => {
    if (draft.abTest === undefined || draft.abTest === null) {
      return true;
    }

    return (
      draft.sampleFirst !== true &&
      (draft.warmupRamp === undefined || draft.warmupRamp === null)
    );
  },
  {
    message:
      "A/B testing cannot be combined with Sample-first sending or a Progressive warm-up ramp.",
  }
);

const campaignAbTestClickTrackingCheck = Schema.makeFilter(
  (draft: {
    readonly abTest?: typeof CampaignAbTestInput.Type | null | undefined;
    readonly trackClicks?: boolean | undefined;
  }) => {
    if (draft.abTest === undefined || draft.abTest === null) {
      return true;
    }

    const metric = draft.abTest.winningMetric ?? "verified_human_ctr";

    if (metric !== "verified_human_ctr") {
      return true;
    }

    return draft.trackClicks === true;
  },
  {
    message:
      "Enable click tracking to pick an A/B test winner by verified human clicks, or switch to manual winner selection.",
  }
);

const campaignLocaleVariantKeysCheck = Schema.makeFilter(
  (draft: {
    readonly defaultLocale?: typeof RecipientLocaleSchema.Type | undefined;
    readonly localeVariants?:
      | readonly (typeof CampaignLocaleVariantInput.Type)[]
      | undefined;
  }) => hasValidLocaleVariantKeys(draft.defaultLocale, draft.localeVariants),
  {
    message: `Include at most ${MAX_LOCALE_VARIANTS} unique non-default locale variants.`,
  }
);

const campaignLocaleVariantSourceCheck = Schema.makeFilter(
  (draft: {
    readonly format?: CampaignFormat | undefined;
    readonly localeVariants?:
      | readonly (typeof CampaignLocaleVariantInput.Type)[]
      | undefined;
  }) => matchesCampaignLocaleVariantSources(draft.format, draft.localeVariants),
  {
    message:
      "Each locale variant must match the campaign’s format and stay within per-variant size limits.",
  }
);

const campaignAbLocaleMutualExclusionCheck = Schema.makeFilter(
  (draft: {
    readonly abTest?: typeof CampaignAbTestInput.Type | null | undefined;
    readonly localeVariants?:
      | readonly (typeof CampaignLocaleVariantInput.Type)[]
      | undefined;
  }) => {
    if (draft.abTest === undefined || draft.abTest === null) {
      return true;
    }

    return (
      draft.localeVariants === undefined || draft.localeVariants.length === 0
    );
  },
  {
    message:
      "A/B testing cannot be combined with multilingual locale variants. Remove extra locales to run an A/B test.",
  }
);

const campaignDraftFields = {
  subject: CampaignSubject,
  preheader: Schema.optionalKey(Schema.NullOr(CampaignPreheader)),
  defaultLocale: Schema.optionalKey(RecipientLocaleSchema),
  localeVariants: Schema.optionalKey(Schema.Array(CampaignLocaleVariantInput)),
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
  abTest: Schema.optionalKey(Schema.NullOr(CampaignAbTestInput)),
  trackOpens: Schema.optionalKey(Schema.Boolean),
  trackClicks: Schema.optionalKey(Schema.Boolean),
  utmConfig: Schema.optionalKey(Schema.NullOr(UtmConfigInputSchema)),
};

/**
 * What a member writes into a Campaign draft: its subject, optional `from`
 * sender and `replyTo`, optional target/excluded Lists and Segments, optional
 * Provider Connection, its authoring format (`"visual"`, `"markdown"`, or
 * `"html"`, defaulting to `"html"`), content (`document` + `html` for visual,
 * `markdown` for Markdown, `html` for HTML), optional `utmConfig`, optional
 * `abTest`, optional `defaultLocale` / `localeVariants`, and delivery/tracking
 * flags. Flexible drafts may omit `from` and target lists until ready to send
 * or schedule.
 */
export const CampaignDraft = Schema.Struct(campaignDraftFields).check(
  neverBothCampaignLists,
  neverBothCampaignSegments,
  campaignFormatSourceMatch,
  campaignVisualContentBudgetCheck,
  campaignMarkdownRenderedSizeCheck,
  campaignAbTestMutualExclusionCheck,
  campaignAbTestClickTrackingCheck,
  campaignLocaleVariantKeysCheck,
  campaignLocaleVariantSourceCheck,
  campaignAbLocaleMutualExclusionCheck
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
  campaignMarkdownRenderedSizeCheck,
  campaignAbTestMutualExclusionCheck,
  campaignAbTestClickTrackingCheck,
  campaignLocaleVariantKeysCheck,
  campaignLocaleVariantSourceCheck,
  campaignAbLocaleMutualExclusionCheck
);
