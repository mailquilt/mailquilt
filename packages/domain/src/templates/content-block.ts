import { Effect, Predicate, Schema } from "effect";

import { campaignHtmlBytes } from "../campaigns/campaign-content.ts";
import {
  CampaignIdSchema,
  ContentBlockIdSchema,
  TemplateIdSchema,
} from "../ids.ts";
import {
  noNulCharacters,
  noNulCharactersInJson,
} from "../shared/no-nul-characters.ts";
import { utf8ByteLength } from "../shared/utf8-bytes.ts";

/** Maximum number of Saved Reusable Content Blocks allowed per Organization. */
export const MAX_CONTENT_BLOCKS_PER_ORG = 100;

/** Maximum UTF-8 byte size of a Saved Content Block's snippet content or serialized visual row (64 KiB). */
export const MAX_CONTENT_BLOCK_BYTES = 64 * 1024;

const MAX_CONTENT_BLOCK_NAME_LENGTH = 100;

/** Categories for organizing Saved Reusable Content Blocks. */
export const CONTENT_BLOCK_CATEGORIES = [
  "header",
  "footer",
  "cta",
  "callout",
  "signature",
  "custom",
] as const;

/** Schema for a Content Block category. */
export const ContentBlockCategorySchema = Schema.Literals(
  CONTENT_BLOCK_CATEGORIES
);

export type ContentBlockCategory = typeof ContentBlockCategorySchema.Type;

/** Authoring formats supported by Saved Reusable Content Blocks. */
export const CONTENT_BLOCK_FORMATS = ["html", "markdown", "visual"] as const;

const ContentBlockFormatSchema = Schema.Literals(CONTENT_BLOCK_FORMATS);

export type ContentBlockFormat = typeof ContentBlockFormatSchema.Type;

const CONTENT_BLOCK_KINDS = ["snippet", "visual_row"] as const;

const ContentBlockKindSchema = Schema.Literals(CONTENT_BLOCK_KINDS);

export type ContentBlockKind = typeof ContentBlockKindSchema.Type;

const ContentBlockName = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a block name." }),
  Schema.isMaxLength(MAX_CONTENT_BLOCK_NAME_LENGTH, {
    message: `Use at most ${MAX_CONTENT_BLOCK_NAME_LENGTH} characters.`,
  }),
  noNulCharacters
);

const ContentBlockContent = Schema.String.check(
  Schema.isNonEmpty({ message: "Enter content for the block." }),
  noNulCharacters,
  Schema.makeFilter(
    (content) => campaignHtmlBytes(content) <= MAX_CONTENT_BLOCK_BYTES,
    { message: "Block content must stay under 64 KB." }
  )
);

const RawContentBlockRow = Schema.Record(Schema.String, Schema.Unknown);

const serializedRowBytes = (value: typeof RawContentBlockRow.Type) => {
  const serialized = JSON.stringify(value);

  return serialized === undefined ? 0 : utf8ByteLength(serialized);
};

/**
 * Validated structured `@mailquilt/core` visual `Row` payload persisted on
 * synced visual blocks (`kind: "visual_row"`). Structural row validation runs
 * against `@mailquilt/core`'s `loadBlocksDocument` in `@repo/core`.
 */
export const ContentBlockRow = RawContentBlockRow.check(
  noNulCharactersInJson,
  Schema.makeFilter(
    (row) => serializedRowBytes(row) <= MAX_CONTENT_BLOCK_BYTES,
    { message: "Visual row block must stay under 64 KB." }
  )
);

export type ContentBlockRowValue = typeof ContentBlockRow.Type;

const PositiveInt = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(1, {
    message: "Version must be a positive integer.",
  })
);

const isValidVisualSnippetJson = (content: string) => {
  try {
    const parsed: unknown = JSON.parse(content);

    return Predicate.isObject(parsed) || Array.isArray(parsed);
  } catch {
    return false;
  }
};

/** Input payload for creating or updating a Saved Reusable Content Block. */
export const ContentBlockInput = Schema.Struct({
  category: ContentBlockCategorySchema,
  content: ContentBlockContent,
  format: ContentBlockFormatSchema,
  kind: Schema.optionalKey(ContentBlockKindSchema),
  name: ContentBlockName,
  row: Schema.optionalKey(Schema.NullOr(ContentBlockRow)),
  rowDocumentVersion: Schema.optionalKey(Schema.NullOr(PositiveInt)),
}).check(
  Schema.makeFilter(
    (input) => {
      const kind = input.kind ?? "snippet";

      if (kind === "visual_row") {
        return (
          input.format === "visual" &&
          input.row !== undefined &&
          input.row !== null &&
          input.rowDocumentVersion !== undefined &&
          input.rowDocumentVersion !== null
        );
      }

      if (
        (input.row !== undefined && input.row !== null) ||
        (input.rowDocumentVersion !== undefined &&
          input.rowDocumentVersion !== null)
      ) {
        return false;
      }

      return (
        input.format !== "visual" || isValidVisualSnippetJson(input.content)
      );
    },
    {
      message:
        "Visual row blocks require format 'visual' with row JSON and document version; snippet blocks must omit row fields and use valid JSON when format is 'visual'.",
    }
  )
);

export type ContentBlockInputValue = typeof ContentBlockInput.Type;

/**
 * An Organization-scoped reusable content block (`blk_…`) that members can
 * insert into Templates and Campaigns in one click, or sync across drafts when
 * stored as a structured visual row (`kind: "visual_row"`).
 */
export class ContentBlock extends Schema.Class<ContentBlock>("ContentBlock")({
  category: ContentBlockCategorySchema,
  content: ContentBlockContent,
  createdAt: Schema.DateTimeUtc,
  format: ContentBlockFormatSchema,
  id: ContentBlockIdSchema,
  kind: ContentBlockKindSchema.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("snippet" as const))
  ),
  name: ContentBlockName,
  row: Schema.NullOr(ContentBlockRow).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null))
  ),
  rowDocumentVersion: Schema.NullOr(PositiveInt).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null))
  ),
  updatedAt: Schema.DateTimeUtc,
  version: PositiveInt.pipe(Schema.withDecodingDefaultKey(Effect.succeed(1))),
}) {}

const SyncedBlockAffectedCampaign = Schema.Struct({
  id: CampaignIdSchema,
  kind: Schema.Literal("campaign"),
  subject: Schema.String,
  updatedAt: Schema.DateTimeUtc,
});

const SyncedBlockAffectedTemplate = Schema.Struct({
  hasPublishedVersion: Schema.Boolean,
  id: TemplateIdSchema,
  kind: Schema.Literal("template"),
  name: Schema.String,
  updatedAt: Schema.DateTimeUtc,
});

const SyncedBlockAffectedDraft = Schema.Union([
  SyncedBlockAffectedCampaign,
  SyncedBlockAffectedTemplate,
]);

export type SyncedBlockAffectedDraftValue =
  typeof SyncedBlockAffectedDraft.Type;

/**
 * Summary of draft Campaigns and draft Templates referencing a synced visual
 * block. Sent, sending, scheduled, paused, and cancelled Campaigns are never
 * included.
 */
export class SyncedBlockUsage extends Schema.Class<SyncedBlockUsage>(
  "SyncedBlockUsage"
)({
  blockId: ContentBlockIdSchema,
  blockName: ContentBlockName,
  campaignsCount: Schema.Int,
  drafts: Schema.Array(SyncedBlockAffectedDraft),
  templatesCount: Schema.Int,
  totalDrafts: Schema.Int,
  version: PositiveInt,
}) {}

/** Payload for updating a synced visual block and propagating it across drafts. */
export const SyncContentBlockInput = Schema.Struct({
  name: Schema.optionalKey(ContentBlockName),
  row: ContentBlockRow,
  rowDocumentVersion: PositiveInt,
});

export type SyncContentBlockInputValue = typeof SyncContentBlockInput.Type;

const SyncedCampaignRevision = Schema.Struct({
  id: CampaignIdSchema,
  revision: PositiveInt,
});

const SyncedTemplateRevision = Schema.Struct({
  id: TemplateIdSchema,
  revision: PositiveInt,
});

/** Outcome of updating a synced visual block across matching Organization drafts. */
export class SyncContentBlockResult extends Schema.Class<SyncContentBlockResult>(
  "SyncContentBlockResult"
)({
  block: ContentBlock,
  updatedCampaigns: Schema.Array(SyncedCampaignRevision),
  updatedTemplates: Schema.Array(SyncedTemplateRevision),
}) {}

/** The Content Block does not exist in this Organization. */
export class ContentBlockNotFound extends Schema.TaggedError<ContentBlockNotFound>()(
  "ContentBlockNotFound",
  {}
) {}

/** The Organization has reached the maximum number of Saved Content Blocks (100). */
export class ContentBlockLimitReached extends Schema.TaggedError<ContentBlockLimitReached>()(
  "ContentBlockLimitReached",
  {
    limit: Schema.Int,
  }
) {}
