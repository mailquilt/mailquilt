import { Schema } from "effect";

import { BillingAccountIdSchema, UserIdSchema } from "../ids.ts";
import {
  BetaMonthlyLimit,
  BillingIntervalSchema,
  BillingProviderKindSchema,
  BillingStatusSchema,
  ExtraOrganizations,
  ExtraVolumeBlocks,
  NonNegativeInt,
  PlanSchema,
  PositiveInt,
} from "./billing.ts";

/** A hosted Billing Account as an Organization member sees it. */
export class BillingAccount extends Schema.Class<BillingAccount>(
  "BillingAccount"
)({
  betaMonthlyLimit: Schema.NullOr(BetaMonthlyLimit),
  billingInterval: BillingIntervalSchema,
  createdAt: Schema.DateTimeUtc,
  deleteAfter: Schema.NullOr(Schema.DateTimeUtc),
  extraOrganizations: ExtraOrganizations,
  extraVolumeBlocks: ExtraVolumeBlocks,
  firstSendAt: Schema.NullOr(Schema.DateTimeUtc),
  graceEndsAt: Schema.NullOr(Schema.DateTimeUtc),
  hasProviderCustomer: Schema.Boolean,
  hasProviderSubscription: Schema.Boolean,
  highVolumeVerificationRequestedAt: Schema.NullOr(Schema.DateTimeUtc),
  highVolumeVerifiedAt: Schema.NullOr(Schema.DateTimeUtc),
  id: BillingAccountIdSchema,
  monthlySendLimit: PositiveInt,
  organizationCount: NonNegativeInt,
  organizationLimit: PositiveInt,
  ownerUserId: Schema.NullOr(UserIdSchema),
  perOrganizationMonthlySendLimit: Schema.NullOr(PositiveInt),
  plan: PlanSchema,
  provider: BillingProviderKindSchema,
  readOnlySince: Schema.NullOr(Schema.DateTimeUtc),
  status: BillingStatusSchema,
  trialEndsAt: Schema.NullOr(Schema.DateTimeUtc),
  trialExtendedAt: Schema.NullOr(Schema.DateTimeUtc),
  updatedAt: Schema.DateTimeUtc,
}) {}
