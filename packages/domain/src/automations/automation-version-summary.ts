import { Schema } from "effect";

import { AutomationVersionIdSchema } from "../ids.ts";

/** Compact summary of one published Automation version (`auv_…`). */
export class AutomationVersionSummary extends Schema.Class<AutomationVersionSummary>(
  "AutomationVersionSummary"
)({
  id: AutomationVersionIdSchema,
  publishedAt: Schema.DateTimeUtc,
  versionNumber: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
}) {}
