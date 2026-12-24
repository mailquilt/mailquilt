import { Schema } from "effect";

import { BillingAccount } from "./billing-account.ts";
import { OrganizationBillingUsage } from "./organization-billing-usage.ts";

/** Billing state for an Organization (`billingAccount` and `usage` are `null` on self-hosted installs). */
export class OrganizationBilling extends Schema.Class<OrganizationBilling>(
  "OrganizationBilling"
)({
  billingAccount: Schema.NullOr(BillingAccount),
  billingConfigured: Schema.Boolean,
  hosted: Schema.Boolean,
  usage: Schema.NullOr(OrganizationBillingUsage),
}) {}
