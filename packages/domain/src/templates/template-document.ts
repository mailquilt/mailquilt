import { Schema } from "effect";

import { noNulCharactersInJson } from "../shared/no-nul-characters.ts";
import { utf8ByteLength } from "../shared/utf8-bytes.ts";

/**
 * Maximum UTF-8 JSON byte size of a Template's or visual Campaign's authoring
 * source (`document` JSON for visual emails, or `mjml` source for MJML): 512 KiB.
 */
export const MAX_TEMPLATE_SOURCE_BYTES = 512 * 1024;

/**
 * Maximum combined UTF-8 JSON byte size of a Template's, visual Campaign's, or
 * Automation Send Step's content fields (`document`, `mjml`, `markdown`, `html`,
 * `text`): 900 KiB. Keeps every content create/update request safely under the
 * 1 MiB content-route JSON body limit.
 */
export const MAX_TEMPLATE_CONTENT_BYTES = 900 * 1024;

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
