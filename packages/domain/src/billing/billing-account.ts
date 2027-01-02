import { Schema } from "effect";

import {
  BillingAccountIdSchema,
  OrganizationIdSchema,
  UserIdSchema,
} from "../ids.ts";
import { Count } from "../shared/count.ts";
import {
  BetaMonthlyLimit,
  BillingIntervalSchema,
  BillingProviderKindSchema,
  BillingStatusSchema,
  ExtraBurstBlocks,
  ExtraOrganizations,
  ExtraVolumeBlocks,
  NonNegativeInt,
  PlanSchema,
  PositiveInt,
} from "./billing.ts";

/** Per-Organization usage row shown in an Agency Billing Account's usage breakdown. */
export class AgencyOrganizationUsage extends Schema.Class<AgencyOrganizationUsage>(
  "AgencyOrganizationUsage"
)({
  allowance: PositiveInt,
  organizationId: OrganizationIdSchema,
  organizationName: Schema.String,
  sentCount: NonNegativeInt,
}) {}

/** A hosted Billing Account as an Organization member sees it. */
export class BillingAccount extends Schema.Class<BillingAccount>(
  "BillingAccount"
)({
  betaMonthlyLimit: Schema.NullOr(BetaMonthlyLimit),
  billingInterval: BillingIntervalSchema,
  createdAt: Schema.DateTimeUtc,
  deleteAfter: Schema.NullOr(Schema.DateTimeUtc),
  extraBurstBlocks: ExtraBurstBlocks,
  extraOrganizations: ExtraOrganizations,
  extraVolumeBlocks: ExtraVolumeBlocks,
  firstSendAt: Schema.NullOr(Schema.DateTimeUtc),
  graceEndsAt: Schema.NullOr(Schema.DateTimeUtc),
  hasProviderCustomer: Schema.Boolean,
  hasProviderSubscription: Schema.Boolean,
  highVolumeVerificationRequestedAt: Schema.NullOr(Schema.DateTimeUtc),
  highVolumeVerifiedAt: Schema.NullOr(Schema.DateTimeUtc),
  id: BillingAccountIdSchema,
  isBillingAccountOwner: Schema.Boolean,
  monthlySendLimit: PositiveInt,
  organizationCount: NonNegativeInt,
  organizationLimit: PositiveInt,
  /** Whether this Organization is read-only (account is `read_only`, or this Organization exceeds the active/past_due plan limit). */
  organizationReadOnly: Schema.Boolean,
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

/** Checkout URL created by the Merchant of Record for subscribing or upgrading. */
export class BillingCheckoutSession extends Schema.Class<BillingCheckoutSession>(
  "BillingCheckoutSession"
)({
  checkoutUrl: Schema.String,
}) {}

/** Hosted customer billing portal URL created by the Merchant of Record. */
export class BillingPortalSession extends Schema.Class<BillingPortalSession>(
  "BillingPortalSession"
)({
  portalUrl: Schema.String,
}) {}

/** A hosted Billing Account as an instance admin sees it. */
export class InstanceBillingAccount extends Schema.Class<InstanceBillingAccount>(
  "InstanceBillingAccount"
)({
  betaMonthlyLimit: Schema.NullOr(BetaMonthlyLimit),
  billingInterval: BillingIntervalSchema,
  createdAt: Schema.DateTimeUtc,
  deleteAfter: Schema.NullOr(Schema.DateTimeUtc),
  extraBurstBlocks: ExtraBurstBlocks,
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

/** Filter options for listing hosted Billing Accounts in Instance Settings. */
export const InstanceBillingAccountStatusFilterSchema = Schema.Literals([
  "trialing",
  "beta",
  "active",
  "past_due",
  "read_only",
  "verification_requested",
]);

export type InstanceBillingAccountStatusFilter =
  typeof InstanceBillingAccountStatusFilterSchema.Type;

/**
 * One cursor-paginated page of hosted Billing Accounts, newest first by ID
 * (ADR 0008). `total` counts matching accounts up to `PAGE_TOTAL_CAP`
 * (setting `totalCapped: true` when more match), and `start` is how many come
 * before this page.
 */
export class InstanceBillingAccountPage extends Schema.Class<InstanceBillingAccountPage>(
  "InstanceBillingAccountPage"
)({
  accounts: Schema.Array(InstanceBillingAccount),
  next: Schema.NullOr(BillingAccountIdSchema),
  previous: Schema.NullOr(BillingAccountIdSchema),
  start: Count,
  total: Count,
  totalCapped: Schema.optionalKey(Schema.Boolean),
}) {}

/** Current billing-period send-volume usage summary for a hosted Organization. */
export class OrganizationBillingUsage extends Schema.Class<OrganizationBillingUsage>(
  "OrganizationBillingUsage"
)({
  alert80SentAt: Schema.NullOr(Schema.DateTimeUtc),
  alert100SentAt: Schema.NullOr(Schema.DateTimeUtc),
  combinedAllowance: Schema.NullOr(PositiveInt),
  combinedSentCount: Schema.NullOr(NonNegativeInt),
  combinedSoftBufferLimit: Schema.NullOr(PositiveInt),
  highVolumeVerificationRequestedAt: Schema.NullOr(Schema.DateTimeUtc),
  monthlyAllowance: PositiveInt,
  organizationBreakdown: Schema.NullOr(Schema.Array(AgencyOrganizationUsage)),
  periodEnd: Schema.DateTimeUtc,
  periodStart: Schema.DateTimeUtc,
  sentCount: NonNegativeInt,
  softBufferLimit: PositiveInt,
}) {}

/** Billing state for an Organization (`billingAccount` and `usage` are `null` on self-hosted installs). */
export class OrganizationBilling extends Schema.Class<OrganizationBilling>(
  "OrganizationBilling"
)({
  billingAccount: Schema.NullOr(BillingAccount),
  billingConfigured: Schema.Boolean,
  hosted: Schema.Boolean,
  usage: Schema.NullOr(OrganizationBillingUsage),
}) {}
