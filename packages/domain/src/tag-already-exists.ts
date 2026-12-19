import { Schema } from "effect";

/** The Organization already has a Tag with this name (compared case-insensitively). */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class TagAlreadyExists extends Schema.TaggedError<TagAlreadyExists>()(
  "TagAlreadyExists",
  {}
) {}
