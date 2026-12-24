import { Schema } from "effect";

import { OrganizationIdSchema } from "../ids.ts";
import { NonNegativeInt, PositiveInt } from "./billing.ts";

/** Per-Organization usage row shown in an Agency Billing Account's usage breakdown. */
export class AgencyOrganizationUsage extends Schema.Class<AgencyOrganizationUsage>(
  "AgencyOrganizationUsage"
)({
  allowance: PositiveInt,
  organizationId: OrganizationIdSchema,
  organizationName: Schema.String,
  sentCount: NonNegativeInt,
}) {}
