import { Schema } from "effect";

import {
  AutomationIdSchema,
  AutomationRunIdSchema,
  AutomationVersionIdSchema,
  ContactIdSchema,
} from "../ids.ts";
import { Count } from "../shared/count.ts";
import { StepIdSchema } from "./automation-definition.ts";
import { AutomationVersionSummary } from "./automation.ts";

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

/** Execution status of one Contact's Automation Run (`aur_…`). */
export const AutomationRunStatusSchema = Schema.Literals([
  "running",
  "waiting",
  "paused",
  "completed",
  "exited",
  "failed",
]).annotate({ identifier: "AutomationRunStatus" });

export type AutomationRunStatus = typeof AutomationRunStatusSchema.Type;

const AutomationRunExitReasonSchema = Schema.Literals([
  "exit_step",
  "goal_met",
  "consent_blocked",
  "archived",
]).annotate({ identifier: "AutomationRunExitReason" });

export type AutomationRunExitReason = typeof AutomationRunExitReasonSchema.Type;

/** One Contact's single trip through a pinned version of an Automation (`aur_…`). */
export class AutomationRun extends Schema.Class<AutomationRun>("AutomationRun")(
  {
    automationId: AutomationIdSchema,
    completedAt: Schema.NullOr(Schema.DateTimeUtc),
    contactEmail: Schema.String,
    contactId: ContactIdSchema,
    currentStepId: Schema.NullOr(StepIdSchema),
    exitDetail: Schema.optionalKey(Schema.NullOr(Schema.String)),
    exitReason: Schema.optionalKey(
      Schema.NullOr(AutomationRunExitReasonSchema)
    ),
    hopDepth: Count,
    id: AutomationRunIdSchema,
    startedAt: Schema.DateTimeUtc,
    status: AutomationRunStatusSchema,
    updatedAt: Schema.DateTimeUtc,
    versionId: AutomationVersionIdSchema,
    versionNumber: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
    wakeAt: Schema.NullOr(Schema.DateTimeUtc),
  }
) {}

/** One page of an Automation's Runs, newest first by ID (ADR 0008). */
export class AutomationRunPage extends Schema.Class<AutomationRunPage>(
  "AutomationRunPage"
)({
  next: Schema.NullOr(AutomationRunIdSchema),
  previous: Schema.NullOr(AutomationRunIdSchema),
  runs: Schema.Array(AutomationRun),
  start: Count,
  total: Count,
  totalCapped: Schema.optionalKey(Schema.Boolean),
  versions: Schema.Array(AutomationVersionSummary),
}) {}
