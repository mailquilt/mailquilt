import { Schema } from "effect";

/** No Billing Account with this ID exists. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class BillingAccountNotFound extends Schema.TaggedError<BillingAccountNotFound>()(
  "BillingAccountNotFound",
  {}
) {}
