import { Schema } from "effect";

/** The Contact custom field doesn't exist in this Organization. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class ContactFieldNotFound extends Schema.TaggedError<ContactFieldNotFound>()(
  "ContactFieldNotFound",
  {}
) {}
