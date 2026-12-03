import { Schema } from "effect";

/** The Organization already has the maximum number of Contact custom fields. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class ContactFieldLimitReached extends Schema.TaggedError<ContactFieldLimitReached>()(
  "ContactFieldLimitReached",
  {}
) {}
