import { Schema } from "effect";

import { OrganizationIdSchema } from "./ids.ts";

const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const PositiveInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

/** Per-Organization usage row shown in an Agency Billing Account's usage breakdown. */
export class AgencyOrganizationUsage extends Schema.Class<AgencyOrganizationUsage>(
  "AgencyOrganizationUsage"
)({
  allowance: PositiveInt,
  organizationId: OrganizationIdSchema,
  organizationName: Schema.String,
  sentCount: NonNegativeInt,
}) {}
