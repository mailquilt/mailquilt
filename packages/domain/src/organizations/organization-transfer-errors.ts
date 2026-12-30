import { Schema } from "effect";

import { OrganizationTransferBlockedReasonSchema } from "./organization-transfer.ts";

/** No matching active Organization ownership transfer exists (or the token is invalid, expired, cancelled, or belongs to a different account). */
export class OrganizationTransferNotFound extends Schema.TaggedError<OrganizationTransferNotFound>()(
  "OrganizationTransferNotFound",
  {}
) {}

/** An active pending Organization ownership transfer already exists for this Organization. */
export class OrganizationTransferAlreadyPending extends Schema.TaggedError<OrganizationTransferAlreadyPending>()(
  "OrganizationTransferAlreadyPending",
  {}
) {}

/**
 * Non-enumerating refusal returned on transfer initiation when the target email
 * cannot receive an Organization right now (no matching verified Billing Account
 * owner, same Billing Account, target Billing Account read-only/past-due, or at
 * its Plan Organization limit).
 */
export class OrganizationTransferNotEligible extends Schema.TaggedError<OrganizationTransferNotEligible>()(
  "OrganizationTransferNotEligible",
  {}
) {}

/**
 * Returned to the authenticated receiving Billing Account owner when accepting
 * a transfer is currently blocked by Billing Account status or Organization
 * suspension.
 */
export class OrganizationTransferTargetUnavailable extends Schema.TaggedError<OrganizationTransferTargetUnavailable>()(
  "OrganizationTransferTargetUnavailable",
  {
    reason: OrganizationTransferBlockedReasonSchema,
  }
) {}
