import { Schema } from "effect";

/** The requested Plan, add-on quantity, or portal transition isn't allowed for this Billing Account right now. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class BillingPlanChangeNotAllowed extends Schema.TaggedError<BillingPlanChangeNotAllowed>()(
  "BillingPlanChangeNotAllowed",
  {
    detail: Schema.String,
  }
) {}
