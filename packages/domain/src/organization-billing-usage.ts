import { Schema } from "effect";

import { AgencyOrganizationUsage } from "./agency-organization-usage.ts";

const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const PositiveInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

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
