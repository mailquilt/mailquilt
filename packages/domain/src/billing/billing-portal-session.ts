import { Schema } from "effect";

/** Hosted customer billing portal URL created by the Merchant of Record. */
export class BillingPortalSession extends Schema.Class<BillingPortalSession>(
  "BillingPortalSession"
)({
  portalUrl: Schema.String,
}) {}
