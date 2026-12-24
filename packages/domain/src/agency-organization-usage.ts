import { Schema } from "effect";

import { NonNegativeInt, PositiveInt } from "./billing.ts";
import { OrganizationIdSchema } from "./ids.ts";

/** Per-Organization usage row shown in an Agency Billing Account's usage breakdown. */
export class AgencyOrganizationUsage extends Schema.Class<AgencyOrganizationUsage>(
  "AgencyOrganizationUsage"
)({
  allowance: PositiveInt,
  organizationId: OrganizationIdSchema,
  organizationName: Schema.String,
  sentCount: NonNegativeInt,
}) {}
