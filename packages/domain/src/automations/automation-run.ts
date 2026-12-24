import { Schema } from "effect";

import {
  AutomationIdSchema,
  AutomationRunIdSchema,
  AutomationVersionIdSchema,
  ContactIdSchema,
} from "../ids.ts";
import { Count } from "../shared/count.ts";
import { StepIdSchema } from "./automation-definition.ts";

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

/** One Contact's single trip through a pinned version of an Automation (`aur_…`). */
export class AutomationRun extends Schema.Class<AutomationRun>("AutomationRun")(
  {
    automationId: AutomationIdSchema,
    completedAt: Schema.NullOr(Schema.DateTimeUtc),
    contactEmail: Schema.String,
    contactId: ContactIdSchema,
    currentStepId: Schema.NullOr(StepIdSchema),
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
