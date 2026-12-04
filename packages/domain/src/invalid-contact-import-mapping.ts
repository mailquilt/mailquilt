import { Schema } from "effect";

/** The column-to-field mapping references an out-of-range column or an unknown Contact custom field. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class InvalidContactImportMapping extends Schema.TaggedError<InvalidContactImportMapping>()(
  "InvalidContactImportMapping",
  {
    detail: Schema.String,
  }
) {}
