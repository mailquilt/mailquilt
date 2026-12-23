import { Schema } from "effect";

import {
  BetaMonthlyLimit,
  BillingIntervalSchema,
  BillingProviderKindSchema,
  BillingStatusSchema,
  ExtraOrganizations,
  ExtraVolumeBlocks,
  PlanSchema,
} from "./billing.ts";
import { BillingAccountIdSchema, UserIdSchema } from "./ids.ts";

const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const PositiveInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

/** A hosted Billing Account as an instance admin sees it. */
export class InstanceBillingAccount extends Schema.Class<InstanceBillingAccount>(
  "InstanceBillingAccount"
)({
  betaMonthlyLimit: Schema.NullOr(BetaMonthlyLimit),
  billingInterval: BillingIntervalSchema,
  createdAt: Schema.DateTimeUtc,
  deleteAfter: Schema.NullOr(Schema.DateTimeUtc),
  extraOrganizations: ExtraOrganizations,
  extraVolumeBlocks: ExtraVolumeBlocks,
  firstSendAt: Schema.NullOr(Schema.DateTimeUtc),
  graceEndsAt: Schema.NullOr(Schema.DateTimeUtc),
  highVolumeVerificationRequestedAt: Schema.NullOr(Schema.DateTimeUtc),
  highVolumeVerifiedAt: Schema.NullOr(Schema.DateTimeUtc),
  id: BillingAccountIdSchema,
  monthlyAllowance: PositiveInt,
  monthlySendLimit: PositiveInt,
  organizationCount: NonNegativeInt,
  organizationLimit: PositiveInt,
  ownerEmail: Schema.NullOr(Schema.String),
  ownerUserId: Schema.NullOr(UserIdSchema),
  perOrganizationMonthlySendLimit: Schema.NullOr(PositiveInt),
  plan: PlanSchema,
  provider: BillingProviderKindSchema,
  providerCustomerId: Schema.NullOr(Schema.String),
  providerSubscriptionId: Schema.NullOr(Schema.String),
  readOnlySince: Schema.NullOr(Schema.DateTimeUtc),
  sentCount: NonNegativeInt,
  status: BillingStatusSchema,
  trialEndsAt: Schema.NullOr(Schema.DateTimeUtc),
  trialExtendedAt: Schema.NullOr(Schema.DateTimeUtc),
  updatedAt: Schema.DateTimeUtc,
}) {}
