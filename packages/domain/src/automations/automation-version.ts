import { Schema } from "effect";

import { AutomationIdSchema, AutomationVersionIdSchema } from "../ids.ts";
import {
  AutomationStepSchema,
  AutomationTriggerSchema,
  StepIdSchema,
} from "./automation-definition.ts";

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
