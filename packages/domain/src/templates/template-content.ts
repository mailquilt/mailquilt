import { Schema } from "effect";

import {
  CampaignHtml,
  CampaignLists,
  CampaignSubject,
  MAX_CAMPAIGN_HTML_BYTES,
  campaignHtmlBytes,
} from "../campaigns/campaign-content.ts";
import { ProviderConnectionIdSchema } from "../ids.ts";
import { MailAddress, SenderInput } from "../providers/provider-connection.ts";
import {
  noNulCharacters,
  noNulCharactersInJson,
} from "../shared/no-nul-characters.ts";

const MAX_TEMPLATE_NAME_LENGTH = 100;

/**
 * Maximum combined UTF-8 JSON size of a Template's content fields (`document`,
 * `mjml`, `html`, `text`), keeping every create/update request under the API's
 * 64 KiB JSON body limit.
 */
export const MAX_TEMPLATE_CONTENT_BYTES = MAX_CAMPAIGN_HTML_BYTES;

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
    (mjml) => campaignHtmlBytes(mjml) <= MAX_TEMPLATE_CONTENT_BYTES,
    { message: "The MJML is too large to save. Keep it under 60 KB." }
  )
);

/** Generated plain-text representation stored alongside a Template's HTML. */
export const TemplateText = Schema.String.check(
  noNulCharacters,
  Schema.makeFilter(
    (text) => campaignHtmlBytes(text) <= MAX_TEMPLATE_CONTENT_BYTES,
    { message: "The plain text is too large to save. Keep it under 60 KB." }
  )
);

/**
 * Serialized `@mailquilt/editor` `BlocksDocument` JSON object. Structural
 * validation against `@mailquilt/core`'s `loadBlocksDocument` runs in `@repo/core`.
 */
export const TemplateDocument = Schema.Record(
  Schema.String,
  Schema.Unknown
).check(noNulCharactersInJson);

export type TemplateDocumentValue = typeof TemplateDocument.Type;

const ONE_BYTE = 0x80;
const TWO_BYTES = 0x8_00;
const THREE_BYTES = 0x1_00_00;

const utf8CodePointBytes = (codePoint: number) => {
  if (codePoint < ONE_BYTE) {
    return 1;
  }

  if (codePoint < TWO_BYTES) {
    return 2;
  }

  return codePoint < THREE_BYTES ? 3 : 4;
};

const utf8JsonBytes = (value: TemplateDocumentValue) => {
  const serialized = JSON.stringify(value);

  if (serialized === undefined) {
    return 0;
  }

  let bytes = 0;

  for (const character of serialized) {
    bytes += utf8CodePointBytes(character.codePointAt(0) ?? 0);
  }

  return bytes;
};

/** Combined serialized JSON byte size of a Template's content fields. */
export const templateContentBytes = (content: {
  readonly document?: TemplateDocumentValue | null | undefined;
  readonly mjml?: string | null | undefined;
  readonly html: string;
  readonly text?: string | null | undefined;
}) =>
  (content.document === undefined || content.document === null
    ? 0
    : utf8JsonBytes(content.document)) +
  (content.mjml === undefined || content.mjml === null
    ? 0
    : campaignHtmlBytes(content.mjml)) +
  campaignHtmlBytes(content.html) +
  (content.text === undefined || content.text === null
    ? 0
    : campaignHtmlBytes(content.text));

/**
 * What a member saves into a Template. In `"visual"` format, `document` is
 * required and `mjml` must be absent or null; in `"mjml"` format, `mjml` is
 * required and `document` must be absent or null; in `"html"` format, both
 * must be absent or null. If `text` is omitted or null, Mailquilt generates it
 * from `html`.
 */
export const TemplateDraft = Schema.Struct({
  name: TemplateName,
  subject: Schema.optionalKey(Schema.NullOr(CampaignSubject)),
  format: TemplateFormatSchema,
  document: Schema.optionalKey(Schema.NullOr(TemplateDocument)),
  mjml: Schema.optionalKey(Schema.NullOr(TemplateMjml)),
  html: TemplateHtml,
  text: Schema.optionalKey(Schema.NullOr(TemplateText)),
  fromStarter: Schema.optionalKey(Schema.Boolean),
}).check(
  Schema.makeFilter(
    (draft) => {
      const hasDocument =
        draft.document !== undefined && draft.document !== null;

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
  ),
  Schema.makeFilter(
    (draft) => templateContentBytes(draft) <= MAX_TEMPLATE_CONTENT_BYTES,
    {
      message:
        "The template content is too large to save. Keep the combined content under 60 KB.",
    }
  )
);

/**
 * What a member provides when creating a draft Campaign from a Template. The
 * Template's rendered HTML is copied onto the new Campaign so editing or
 * deleting the Template later never changes it. `subject` falls back to the
 * Template's default subject when omitted.
 */
export const CampaignFromTemplateDraft = Schema.Struct({
  subject: Schema.optionalKey(CampaignSubject),
  from: SenderInput,
  replyTo: Schema.optionalKey(MailAddress),
  ...CampaignLists.fields,
  providerConnectionId: Schema.NullOr(ProviderConnectionIdSchema),
  trackOpens: Schema.optionalKey(Schema.Boolean),
  trackClicks: Schema.optionalKey(Schema.Boolean),
}).check(
  Schema.makeFilter(
    (audience) =>
      (audience.listIds?.length ?? 0) + (audience.segmentIds?.length ?? 0) > 0,
    { message: "Choose at least one list or segment." }
  ),
  Schema.makeFilter(
    (audience) =>
      !(audience.excludedListIds ?? []).some((id) =>
        (audience.listIds ?? []).includes(id)
      ),
    { message: "A list can’t be both sent to and left out." }
  ),
  Schema.makeFilter(
    (audience) =>
      !(audience.excludedSegmentIds ?? []).some((id) =>
        (audience.segmentIds ?? []).includes(id)
      ),
    { message: "A segment can’t be both sent to and left out." }
  )
);
