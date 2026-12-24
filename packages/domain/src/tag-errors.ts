import { Schema } from "effect";

/** The Organization already has a Tag with this name (compared case-insensitively). */
export class TagAlreadyExists extends Schema.TaggedError<TagAlreadyExists>()(
  "TagAlreadyExists",
  {}
) {}

/** The Organization already has the maximum number of Tags (500). */
export class TagLimitReached extends Schema.TaggedError<TagLimitReached>()(
  "TagLimitReached",
  {}
) {}

/** No Tag with this ID exists in the Organization. */
export class TagNotFound extends Schema.TaggedError<TagNotFound>()(
  "TagNotFound",
  {}
) {}
