import { Schema } from "effect";

import {
  AutomationStepSchema,
  AutomationTriggerSchema,
  StepIdSchema,
} from "./automation-definition.ts";
import { AutomationIdSchema, AutomationVersionIdSchema } from "./ids.ts";

/** An immutable frozen version of a published Automation (`auv_…`). */
export class AutomationVersion extends Schema.Class<AutomationVersion>(
  "AutomationVersion"
)({
  automationId: AutomationIdSchema,
  createdAt: Schema.DateTimeUtc,
  entryStepId: StepIdSchema,
  id: AutomationVersionIdSchema,
  steps: Schema.Array(AutomationStepSchema),
  trigger: AutomationTriggerSchema,
  versionNumber: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
}) {}
