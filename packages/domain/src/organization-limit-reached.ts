import { Schema } from "effect";

import { PlanSchema } from "./billing.ts";

/** The hosted Billing Account has reached the maximum number of Organizations allowed by its Plan and add-ons. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class OrganizationLimitReached extends Schema.TaggedError<OrganizationLimitReached>()(
  "OrganizationLimitReached",
  {
    limit: Schema.Int,
    plan: PlanSchema,
  }
) {}
