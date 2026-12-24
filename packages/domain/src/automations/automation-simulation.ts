import { Schema } from "effect";

import { ContactIdSchema } from "../ids.ts";
import { MailAddress } from "../providers/provider-connection.ts";
import { SuppressionReasonSchema } from "../suppressions/suppression-reason.ts";
import { StepIdSchema } from "./automation-definition.ts";

const AutomationSimulationVersionSchema = Schema.Literals([
  "draft",
  "live",
]).annotate({ identifier: "AutomationSimulationVersion" });

/** Input payload for dry-running an Automation for a single Contact. */
export const AutomationSimulationRequest = Schema.Struct({
  contactId: ContactIdSchema,
  version: Schema.optionalKey(AutomationSimulationVersionSchema),
}).annotate({ identifier: "AutomationSimulationRequest" });

/** Outcome recorded for each simulated Step in an Automation dry run. */
export const AutomationSimulationOutcomeSchema = Schema.Literals([
  "enters",
  "would-send",
  "waiting",
  "yes-branch",
  "no-branch",
  "would-apply",
  "exits",
  "skipped",
  "stopped",
]).annotate({ identifier: "AutomationSimulationOutcome" });

const AutomationSimulationStepKindSchema = Schema.Literals([
  "trigger",
  "send",
  "wait",
  "branch",
  "add_tag",
  "remove_tag",
  "update_field",
  "exit",
]).annotate({ identifier: "AutomationSimulationStepKind" });

/** One traced step emitted by an Automation dry-run simulation. */
export const AutomationSimulationStep = Schema.Struct({
  detail: Schema.String,
  kind: AutomationSimulationStepKindSchema,
  outcome: AutomationSimulationOutcomeSchema,
  stepId: Schema.NullOr(StepIdSchema),
  title: Schema.String,
}).annotate({ identifier: "AutomationSimulationStep" });

/** Read-only dry-run trace showing the path one Contact would take through an Automation. */
export class AutomationSimulationResult extends Schema.Class<AutomationSimulationResult>(
  "AutomationSimulationResult"
)({
  contactEmail: MailAddress,
  contactId: ContactIdSchema,
  eligible: Schema.Boolean,
  optedOut: Schema.Boolean,
  steps: Schema.Array(AutomationSimulationStep),
  stopReason: Schema.NullOr(Schema.String),
  suppressedReason: Schema.NullOr(SuppressionReasonSchema),
  version: AutomationSimulationVersionSchema,
  versionNumber: Schema.NullOr(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))
  ),
}) {}
