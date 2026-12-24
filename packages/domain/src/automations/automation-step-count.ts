import { Schema } from "effect";

import { AutomationIdSchema, AutomationVersionIdSchema } from "../ids.ts";
import { Count } from "../shared/count.ts";
import { StepIdSchema } from "./automation-definition.ts";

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
