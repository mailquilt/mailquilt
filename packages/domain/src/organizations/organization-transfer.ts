import { Schema } from "effect";

import { EmailAddress, PersonName } from "../account/account.ts";
import { BillingStatusSchema, PlanSchema } from "../billing/billing.ts";
import {
  BillingAccountIdSchema,
  OrganizationIdSchema,
  OrganizationTransferIdSchema,
} from "../ids.ts";
import { Count } from "../shared/count.ts";
import { OrganizationName } from "./organization.ts";

/** How many days an Organization ownership transfer link remains valid. */
export const ORGANIZATION_TRANSFER_LIFETIME_DAYS = 7;

/** Rate limit for initiating Organization ownership transfer requests per user. */
export const ORGANIZATION_TRANSFER_SEND_LIMIT = {
  max: 10,
  minutes: 10,
} as const;

const OrganizationTransferStatusSchema = Schema.Literals([
  "pending",
  "accepted",
  "cancelled",
  "expired",
]);

/** Why a receiving Billing Account cannot currently accept an Organization ownership transfer. */
export const OrganizationTransferBlockedReasonSchema = Schema.Literals([
  "organization_limit_reached",
  "billing_account_read_only",
  "billing_account_past_due",
  "organization_suspended",
  "two_factor_required",
]);

export type OrganizationTransferBlockedReason =
  typeof OrganizationTransferBlockedReasonSchema.Type;

/** Request payload to initiate an Organization ownership transfer to another Billing Account owner. */
export const InitiateOrganizationTransferInput = Schema.Struct({
  initiatorStaysAsAdmin: Schema.Boolean,
  targetOwnerEmail: EmailAddress,
});

/** An active or settled Organization ownership transfer request visible to the source Billing Account owner. */
export class OrganizationTransfer extends Schema.Class<OrganizationTransfer>(
  "OrganizationTransfer"
)({
  createdAt: Schema.DateTimeUtc,
  expiresAt: Schema.DateTimeUtc,
  id: OrganizationTransferIdSchema,
  initiatorStaysAsAdmin: Schema.Boolean,
  organizationId: OrganizationIdSchema,
  sourceBillingAccountId: BillingAccountIdSchema,
  status: OrganizationTransferStatusSchema,
  targetBillingAccountId: BillingAccountIdSchema,
  targetOwnerEmail: EmailAddress,
}) {}

/**
 * Authenticated preview of a pending Organization ownership transfer shown to
 * the receiving Billing Account owner before accepting.
 */
export class OrganizationTransferPreview extends Schema.Class<OrganizationTransferPreview>(
  "OrganizationTransferPreview"
)({
  blockedReason: Schema.NullOr(OrganizationTransferBlockedReasonSchema),
  expiresAt: Schema.DateTimeUtc,
  initiatorEmail: EmailAddress,
  initiatorName: Schema.NullOr(PersonName),
  initiatorStaysAsAdmin: Schema.Boolean,
  organizationId: OrganizationIdSchema,
  organizationName: OrganizationName,
  sourceBillingAccountName: Schema.String,
  targetBillingAccountName: Schema.String,
  targetOrganizationCount: Count,
  targetOrganizationLimit: Count,
  targetPlan: PlanSchema,
  targetStatus: BillingStatusSchema,
  transferId: OrganizationTransferIdSchema,
}) {}
