import { Predicate, Schema } from "effect";

import { campaignHtmlBytes } from "../campaigns/campaign-content.ts";
import { ContentBlockIdSchema } from "../ids.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";

/** Maximum number of Saved Reusable Content Blocks allowed per Organization. */
export const MAX_CONTENT_BLOCKS_PER_ORG = 100;

const MAX_CONTENT_BLOCK_BYTES = 64 * 1024;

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
  name: ContentBlockName,
}).check(
  Schema.makeFilter(
    (input) =>
      input.format !== "visual" || isValidVisualSnippetJson(input.content),
    {
      message: "Visual content blocks must contain valid JSON object or array.",
    }
  )
);

export type ContentBlockInputValue = typeof ContentBlockInput.Type;

/**
 * An Organization-scoped reusable content block (`blk_…`) that members can
 * insert into Templates and Campaigns in one click.
 */
export class ContentBlock extends Schema.Class<ContentBlock>("ContentBlock")({
  category: ContentBlockCategorySchema,
  content: ContentBlockContent,
  createdAt: Schema.DateTimeUtc,
  format: ContentBlockFormatSchema,
  id: ContentBlockIdSchema,
  name: ContentBlockName,
  updatedAt: Schema.DateTimeUtc,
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
