import { Schema } from "effect";

import { StepIdSchema } from "./automation-definition.ts";
import { Count } from "./count.ts";
import { AutomationIdSchema, AutomationVersionIdSchema } from "./ids.ts";

/** Per-step aggregate counts for one published Automation version (`automation_step_counts`). */
export class AutomationStepCount extends Schema.Class<AutomationStepCount>(
  "AutomationStepCount"
)({
  automationId: AutomationIdSchema,
  entered: Count,
  exited: Count,
  failed: Count,
  sent: Count,
  stepId: StepIdSchema,
  versionId: AutomationVersionIdSchema,
  waiting: Count,
}) {}
