import { Schema } from "effect";

import { AutomationRun } from "./automation-run.ts";
import { AutomationVersionSummary } from "./automation-version-summary.ts";
import { Count } from "./count.ts";
import { AutomationRunIdSchema } from "./ids.ts";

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
