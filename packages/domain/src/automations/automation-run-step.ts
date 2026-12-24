import { Schema } from "effect";

import { AutomationRunIdSchema } from "../ids.ts";
import { StepIdSchema } from "./automation-definition.ts";

const AutomationRunStepStatusSchema = Schema.Literals([
  "completed",
  "waiting",
  "skipped",
  "failed",
]).annotate({ identifier: "AutomationRunStepStatus" });

export type AutomationRunStepStatus = typeof AutomationRunStepStatusSchema.Type;

/** One Step execution record inside an Automation Run (`automation_run_steps`). */
export class AutomationRunStep extends Schema.Class<AutomationRunStep>(
  "AutomationRunStep"
)({
  detail: Schema.NullOr(Schema.String),
  executedAt: Schema.DateTimeUtc,
  runId: AutomationRunIdSchema,
  status: AutomationRunStepStatusSchema,
  stepId: StepIdSchema,
}) {}
