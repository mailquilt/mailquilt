import { Schema } from "effect";

import { PlanSchema } from "./billing.ts";

/** No Billing Account with this ID exists. */
export class BillingAccountNotFound extends Schema.TaggedError<BillingAccountNotFound>()(
  "BillingAccountNotFound",
  {}
) {}

/**
 * The hosted Billing Account is in `read_only` mode (expired trial, unpaid
 * grace period, or cancelled Plan). Sends, imports, and mutating writes are
 * blocked while reports and exports remain accessible until permanent deletion.
 */
export class BillingAccountReadOnly extends Schema.TaggedError<BillingAccountReadOnly>()(
  "BillingAccountReadOnly",
  {}
) {}

/** Hosted billing is not enabled or its Merchant of Record credentials are not configured on this install. */
export class BillingNotConfigured extends Schema.TaggedError<BillingNotConfigured>()(
  "BillingNotConfigured",
  {}
) {}

/** The requested Plan, add-on quantity, or portal transition isn't allowed for this Billing Account right now. */
export class BillingPlanChangeNotAllowed extends Schema.TaggedError<BillingPlanChangeNotAllowed>()(
  "BillingPlanChangeNotAllowed",
  {
    detail: Schema.String,
  }
) {}

/** The external billing provider could not be reached or returned an unexpected error. */
export class BillingProviderUnavailable extends Schema.TaggedError<BillingProviderUnavailable>()(
  "BillingProviderUnavailable",
  {
    detail: Schema.String,
  }
) {}

/**
 * Purchasing extra 10M/month send-volume blocks above 10M/month requires
 * one-time instance-admin verification (`billing_accounts.high_volume_verified_at`).
 */
export class HighVolumeVerificationRequired extends Schema.TaggedError<HighVolumeVerificationRequired>()(
  "HighVolumeVerificationRequired",
  {
    detail: Schema.String,
  }
) {}

const PlanVolumeLimitScopeSchema = Schema.Literals(["account", "organization"]);

/** Whether the monthly send volume ceiling was reached at the Organization or Billing Account scope. */
export type PlanVolumeLimitScope = typeof PlanVolumeLimitScopeSchema.Type;

/**
 * The hosted Billing Account (or Agency Organization) has reached its monthly
 * send-volume ceiling (100% for starting/scheduling new Campaigns; 110% soft
 * buffer for Transactional Messages and Automation Send Steps). Account-scoped
 * figures are `null` for non-Billing-Account-owner callers and API keys so
 * sibling Organization totals are never exposed.
 */
export class PlanVolumeLimitReached extends Schema.TaggedError<PlanVolumeLimitReached>()(
  "PlanVolumeLimitReached",
  {
    allowance: Schema.NullOr(Schema.Int),
    limit: Schema.NullOr(Schema.Int),
    plan: PlanSchema,
    scope: PlanVolumeLimitScopeSchema,
    sentCount: Schema.NullOr(Schema.Int),
  }
) {}

/** The Billing Account isn't eligible for a one-time 7-day trial extension. */
export class TrialExtensionNotEligible extends Schema.TaggedError<TrialExtensionNotEligible>()(
  "TrialExtensionNotEligible",
  {
    detail: Schema.String,
  }
) {}
