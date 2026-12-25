import {
  AutomationRunIdSchema,
  OrganizationIdSchema,
  StepIdSchema,
} from "@repo/domain";
import { Schema } from "effect";

/**
 * Queue message asking a worker on `send-automation` to advance one Automation
 * Run (`aur_…`) from its current Step, or wake it after a `wait` Step's
 * `startAfter` timestamp has elapsed (ADR 0026).
 */
export class AdvanceAutomationRun extends Schema.TaggedClass<AdvanceAutomationRun>()(
  "AdvanceAutomationRun",
  {
    expectedStepId: Schema.NullOr(StepIdSchema),
    expectedWakeAt: Schema.NullOr(Schema.DateTimeUtcFromString),
    organizationId: OrganizationIdSchema,
    runId: AutomationRunIdSchema,
  }
) {}
