import { Schema } from "effect";

/**
 * A Contact custom field value or filter is unknown or doesn't match the
 * field's defined type.
 */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class InvalidContactFieldValue extends Schema.TaggedError<InvalidContactFieldValue>()(
  "InvalidContactFieldValue",
  {
    key: Schema.String,
    detail: Schema.String,
  }
) {}
