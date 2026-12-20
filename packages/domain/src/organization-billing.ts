import { Schema } from "effect";

import { BillingAccount } from "./billing-account.ts";

/** Billing state for an Organization (`billingAccount` is `null` on self-hosted installs). */
export class OrganizationBilling extends Schema.Class<OrganizationBilling>(
  "OrganizationBilling"
)({
  billingAccount: Schema.NullOr(BillingAccount),
  billingConfigured: Schema.Boolean,
  hosted: Schema.Boolean,
}) {}
