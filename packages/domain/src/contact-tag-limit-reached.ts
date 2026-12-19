import { Schema } from "effect";

/** A Contact already has or would exceed the maximum number of Tags (50). */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class ContactTagLimitReached extends Schema.TaggedError<ContactTagLimitReached>()(
  "ContactTagLimitReached",
  {}
) {}
