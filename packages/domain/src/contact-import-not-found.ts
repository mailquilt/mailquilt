import { Schema } from "effect";

/** The requested Contact CSV import does not exist in this Organization. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class ContactImportNotFound extends Schema.TaggedError<ContactImportNotFound>()(
  "ContactImportNotFound",
  {}
) {}
