import { Schema } from "effect";

/** The uploaded CSV file is empty, malformed, or exceeds structural limits. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class InvalidCsvFile extends Schema.TaggedError<InvalidCsvFile>()(
  "InvalidCsvFile",
  {
    detail: Schema.String,
  }
) {}
