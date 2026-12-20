import { Schema } from "effect";

import { PlanSchema } from "./billing.ts";

const PlanVolumeLimitScopeSchema = Schema.Literals(["account", "organization"]);

/** Whether the monthly send volume ceiling was reached at the Organization or Billing Account scope. */
export type PlanVolumeLimitScope = typeof PlanVolumeLimitScopeSchema.Type;

/**
 * The hosted Billing Account (or Agency Organization) has reached its monthly
 * send-volume ceiling (100% for starting/scheduling new Campaigns; 110% soft
 * buffer for Transactional Messages and Automation Send Steps).
 */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class PlanVolumeLimitReached extends Schema.TaggedError<PlanVolumeLimitReached>()(
  "PlanVolumeLimitReached",
  {
    allowance: Schema.Int,
    limit: Schema.Int,
    plan: PlanSchema,
    scope: PlanVolumeLimitScopeSchema,
    sentCount: Schema.Int,
  }
) {}
