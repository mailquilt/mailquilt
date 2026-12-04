import { Schema } from "effect";

/** The Contact CSV import has already been started or finished and cannot be started again. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class ContactImportNotStartable extends Schema.TaggedError<ContactImportNotStartable>()(
  "ContactImportNotStartable",
  {}
) {}
