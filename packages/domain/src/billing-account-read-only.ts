import { Schema } from "effect";

/**
 * The hosted Billing Account is in `read_only` mode (expired trial, unpaid
 * grace period, or cancelled Plan). Sends, imports, and mutating writes are
 * blocked while reports and exports remain accessible until permanent deletion.
 */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class BillingAccountReadOnly extends Schema.TaggedError<BillingAccountReadOnly>()(
  "BillingAccountReadOnly",
  {}
) {}
