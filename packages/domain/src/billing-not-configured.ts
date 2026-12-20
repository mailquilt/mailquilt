import { Schema } from "effect";

/** Hosted billing is not enabled or its Merchant of Record credentials are not configured on this install. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class BillingNotConfigured extends Schema.TaggedError<BillingNotConfigured>()(
  "BillingNotConfigured",
  {}
) {}
