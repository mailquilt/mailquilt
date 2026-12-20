import { Schema } from "effect";

/** The external billing provider could not be reached or returned an unexpected error. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class BillingProviderUnavailable extends Schema.TaggedError<BillingProviderUnavailable>()(
  "BillingProviderUnavailable",
  {
    detail: Schema.String,
  }
) {}
