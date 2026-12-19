import { Schema } from "effect";

/** The third-party address verification vendor could not be reached or failed unexpectedly. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class AddressVerificationUnavailable extends Schema.TaggedError<AddressVerificationUnavailable>()(
  "AddressVerificationUnavailable",
  {
    detail: Schema.String,
  }
) {}
