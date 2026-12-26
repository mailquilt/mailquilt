import { Schema } from "effect";

import {
  atLeastOneCampaignTarget,
  CampaignHtml,
  CampaignLists,
  CampaignPreheader,
  CampaignSubject,
  campaignHtmlBytes,
  neverBothCampaignLists,
  neverBothCampaignSegments,
  utf8ByteLength,
} from "../campaigns/campaign-content.ts";
import { CampaignWarmupRampInput } from "../campaigns/campaign-warmup.ts";
import { ProviderConnectionIdSchema } from "../ids.ts";
import { MailAddress, SenderInput } from "../providers/provider-connection.ts";
import {
  noNulCharacters,
  noNulCharactersInJson,
} from "../shared/no-nul-characters.ts";
import { TemplateVariableInputs } from "./template-variables.ts";

const MAX_TEMPLATE_NAME_LENGTH = 100;

const MAX_TEMPLATE_VERSION_NOTE_LENGTH = 300;

/** Optimistic concurrency revision counter on a Template (starts at 1). */
export const TemplateRevision = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(1)
);

/** Monotonic published version number for a Template (starts at 1). */
export const TemplateVersionNumber = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(1)
);

/** Optional human-readable note attached to a published Template version. */
export const TemplateVersionNote = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a version note or leave it blank." }),
  Schema.isMaxLength(MAX_TEMPLATE_VERSION_NOTE_LENGTH, {
    message: `Use at most ${MAX_TEMPLATE_VERSION_NOTE_LENGTH} characters.`,
  }),
  noNulCharacters
);

/**
 * Maximum UTF-8 JSON byte size of a Template's authoring source (`document`
 * JSON for visual templates, or `mjml` source for MJML templates): 512 KiB.
 */
export const MAX_TEMPLATE_SOURCE_BYTES = 512 * 1024;

/**
 * Maximum UTF-8 JSON byte size of a Template's or Automation Send Step's
 * plain-text representation: 256 KiB.
 */
export const MAX_TEMPLATE_TEXT_BYTES = 256 * 1024;

/**
 * Maximum combined UTF-8 JSON byte size of a Template's or Automation Send
 * Step's content fields (`document`, `mjml`, `html`, `text`): 900 KiB. Keeps
 * every template create/update request safely under the 1 MiB content-route
 * JSON body limit while allowing visual and MJML newsletters to exceed 60 KiB.
 */
export const MAX_TEMPLATE_CONTENT_BYTES = 900 * 1024;

const TEMPLATE_FORMATS = ["visual", "html", "mjml"] as const;

export const TemplateFormatSchema = Schema.Literals(TEMPLATE_FORMATS);

export type TemplateFormat = typeof TemplateFormatSchema.Type;

/** A Template's display name. Spaces around it are trimmed. */
export const TemplateName = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a template name." }),
  Schema.isMaxLength(MAX_TEMPLATE_NAME_LENGTH, {
    message: `Use at most ${MAX_TEMPLATE_NAME_LENGTH} characters.`,
  }),
  noNulCharacters
);

/** Rendered email HTML stored on a Template; capped to fit a Campaign. */
export const TemplateHtml = CampaignHtml;

/** Raw MJML source stored on an MJML Template. */
export const TemplateMjml = Schema.String.check(
  Schema.isNonEmpty({ message: "Enter the template’s MJML." }),
  noNulCharacters,
  Schema.makeFilter(
    (mjml) => campaignHtmlBytes(mjml) <= MAX_TEMPLATE_SOURCE_BYTES,
    { message: "The MJML is too large to save. Keep it under 512 KB." }
  )
);

/** Generated plain-text representation stored alongside a Template's HTML. */
export const TemplateText = Schema.String.check(
  noNulCharacters,
  Schema.makeFilter(
    (text) => campaignHtmlBytes(text) <= MAX_TEMPLATE_TEXT_BYTES,
    { message: "The plain text is too large to save. Keep it under 256 KB." }
  )
);

const RawTemplateDocument = Schema.Record(Schema.String, Schema.Unknown);

type RawTemplateDocumentValue = typeof RawTemplateDocument.Type;

const serializedJsonBytes = (value: RawTemplateDocumentValue) => {
  const serialized = JSON.stringify(value);

  return serialized === undefined ? 0 : utf8ByteLength(serialized);
};

/**
 * Serialized `@mailquilt/editor` `BlocksDocument` JSON object. Structural
 * validation against `@mailquilt/core`'s `loadBlocksDocument` runs in `@repo/core`.
 */
export const TemplateDocument = RawTemplateDocument.check(
  noNulCharactersInJson,
  Schema.makeFilter(
    (document) => serializedJsonBytes(document) <= MAX_TEMPLATE_SOURCE_BYTES,
    {
      message:
        "The visual document is too large to save. Keep it under 512 KB.",
    }
  )
);

export type TemplateDocumentValue = typeof TemplateDocument.Type;

/** Serialized UTF-8 JSON byte size of a visual editor `BlocksDocument`. */
export const templateDocumentBytes = (value: TemplateDocumentValue) =>
  serializedJsonBytes(value);

/** Combined serialized JSON byte size of a Template's content fields. */
export const templateContentBytes = (content: {
  readonly document?: TemplateDocumentValue | null | undefined;
  readonly mjml?: string | null | undefined;
  readonly html: string;
  readonly text?: string | null | undefined;
}) =>
  (content.document === undefined || content.document === null
    ? 0
    : templateDocumentBytes(content.document)) +
  (content.mjml === undefined || content.mjml === null
    ? 0
    : campaignHtmlBytes(content.mjml)) +
  campaignHtmlBytes(content.html) +
  (content.text === undefined || content.text === null
    ? 0
    : campaignHtmlBytes(content.text));

const templateDraftFields = {
  document: Schema.optionalKey(Schema.NullOr(TemplateDocument)),
  format: TemplateFormatSchema,
  fromStarter: Schema.optionalKey(Schema.Boolean),
  html: TemplateHtml,
  mjml: Schema.optionalKey(Schema.NullOr(TemplateMjml)),
  name: TemplateName,
  requiredVariables: Schema.optionalKey(TemplateVariableInputs),
  subject: Schema.optionalKey(Schema.NullOr(CampaignSubject)),
  text: Schema.optionalKey(Schema.NullOr(TemplateText)),
};

const templateFormatSourceMatch = Schema.makeFilter(
  (draft: {
    readonly document?: TemplateDocumentValue | null | undefined;
    readonly format: TemplateFormat;
    readonly mjml?: string | null | undefined;
  }) => {
    const hasDocument = draft.document !== undefined && draft.document !== null;

    const hasMjml = draft.mjml !== undefined && draft.mjml !== null;

    if (draft.format === "visual") {
      return hasDocument && !hasMjml;
    }

    if (draft.format === "mjml") {
      return hasMjml && !hasDocument;
    }

    return !hasDocument && !hasMjml;
  },
  {
    message:
      "Visual templates require an editor document, MJML templates require MJML source, and HTML templates accept neither.",
  }
);

const templateContentBudgetCheck = Schema.makeFilter(
  (draft: {
    readonly document?: TemplateDocumentValue | null | undefined;
    readonly html: string;
    readonly mjml?: string | null | undefined;
    readonly text?: string | null | undefined;
  }) => templateContentBytes(draft) <= MAX_TEMPLATE_CONTENT_BYTES,
  {
    message:
      "The template content is too large to save. Keep the combined content under 900 KB.",
  }
);

/**
 * What a member saves into a Template. In `"visual"` format, `document` is
 * required and `mjml` must be absent or null; in `"mjml"` format, `mjml` is
 * required and `document` must be absent or null; in `"html"` format, both
 * must be absent or null. If `text` is omitted or null, Mailquilt generates it
 * from `html`.
 */
export const TemplateDraft = Schema.Struct(templateDraftFields).check(
  templateFormatSourceMatch,
  templateContentBudgetCheck
);

/**
 * What a member saves when updating an existing Template draft. Accepts an
 * optional `expectedRevision` for optimistic concurrency control (409 on mismatch).
 */
export const TemplateUpdateDraft = Schema.Struct({
  ...templateDraftFields,
  expectedRevision: Schema.optionalKey(TemplateRevision),
}).check(templateFormatSourceMatch, templateContentBudgetCheck);

/** Request body for publishing a Template draft into a new immutable version. */
export const PublishTemplateRequest = Schema.Struct({
  expectedRevision: Schema.optionalKey(TemplateRevision),
  note: Schema.optionalKey(Schema.NullOr(TemplateVersionNote)),
});

/**
 * Request body for rolling a Template back to a historical published version.
 * Copies the historical version into the draft and, when `publish: true`,
 * immediately publishes a new immutable version from it.
 */
export const RollbackTemplateVersionRequest = Schema.Struct({
  expectedRevision: Schema.optionalKey(TemplateRevision),
  note: Schema.optionalKey(Schema.NullOr(TemplateVersionNote)),
  publish: Schema.optionalKey(Schema.Boolean),
});

/**
 * What a member provides when creating a draft Campaign from a Template. The
 * Template's rendered HTML is copied onto the new Campaign so editing or
 * deleting the Template later never changes it. `subject` falls back to the
 * Template's default subject when omitted.
 */
export const CampaignFromTemplateDraft = Schema.Struct({
  subject: Schema.optionalKey(CampaignSubject),
  preheader: Schema.optionalKey(Schema.NullOr(CampaignPreheader)),
  from: SenderInput,
  replyTo: Schema.optionalKey(MailAddress),
  ...CampaignLists.fields,
  providerConnectionId: Schema.NullOr(ProviderConnectionIdSchema),
  sampleFirst: Schema.optionalKey(Schema.Boolean),
  warmupRamp: Schema.optionalKey(Schema.NullOr(CampaignWarmupRampInput)),
  trackOpens: Schema.optionalKey(Schema.Boolean),
  trackClicks: Schema.optionalKey(Schema.Boolean),
}).check(
  atLeastOneCampaignTarget,
  neverBothCampaignLists,
  neverBothCampaignSegments
);
