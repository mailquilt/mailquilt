import { Schema } from "effect";

import { TagIdSchema } from "../ids.ts";
import { Count } from "../shared/count.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";

/** Maximum trimmed length of a Tag name. */
export const MAX_TAG_NAME_LENGTH = 64;

/** Maximum number of Tags an Organization can define. */
export const MAX_TAGS_PER_ORGANIZATION = 500;

/** Maximum number of Tags attached to a single Contact. */
export const MAX_TAGS_PER_CONTACT = 50;

/** Maximum number of Contacts tagged or untagged in one bulk request (one page). */
export const MAX_CONTACTS_TAGGED_AT_ONCE = 50;

/**
 * What a Tag is called (1–64 trimmed characters). Uniqueness per Organization
 * is enforced case-insensitively on `lower(name)`.
 */
export const TagName = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a name for the tag." }),
  Schema.isMaxLength(MAX_TAG_NAME_LENGTH, {
    message: `Use at most ${MAX_TAG_NAME_LENGTH} characters.`,
  }),
  noNulCharacters
);

/**
 * An Organization-scoped label (`tag_…`) on Contacts recording something known
 * about them, with no consent meaning, together with how many Contacts carry it.
 */
export class Tag extends Schema.Class<Tag>("Tag")({
  contactCount: Count,
  createdAt: Schema.DateTimeUtc,
  id: TagIdSchema,
  name: TagName,
}) {}
