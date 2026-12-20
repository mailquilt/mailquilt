import { Schema } from "effect";

/** Checkout URL created by the Merchant of Record for subscribing or upgrading. */
export class BillingCheckoutSession extends Schema.Class<BillingCheckoutSession>(
  "BillingCheckoutSession"
)({
  checkoutUrl: Schema.String,
}) {}
