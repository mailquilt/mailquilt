import { Schema } from "effect";

/** The Organization already has a Contact custom field with this key. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class ContactFieldAlreadyExists extends Schema.TaggedError<ContactFieldAlreadyExists>()(
  "ContactFieldAlreadyExists",
  {}
) {}
