import { Schema } from "effect";

/** The Organization already has the maximum number of Tags (500). */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class TagLimitReached extends Schema.TaggedError<TagLimitReached>()(
  "TagLimitReached",
  {}
) {}
