import { Schema } from "effect";

/**
 * A Segment definition failed semantic validation (for example, referencing an
 * unknown custom field key or pairing an incompatible operator/value with a
 * custom field's type).
 */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class InvalidSegmentDefinition extends Schema.TaggedError<InvalidSegmentDefinition>()(
  "InvalidSegmentDefinition",
  {
    detail: Schema.String,
  }
) {}
