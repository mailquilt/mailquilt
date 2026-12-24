import { Schema } from "effect";

import { TemplateIdSchema } from "../ids.ts";
import { Count } from "../shared/count.ts";
import { TemplateSummary } from "./template-summary.ts";

/**
 * One page of an Organization's Templates, newest first (ADR 0008), shaped
 * like a page of Campaigns.
 */
export class TemplatePage extends Schema.Class<TemplatePage>("TemplatePage")({
  templates: Schema.Array(TemplateSummary),
  total: Count,
  totalCapped: Schema.optionalKey(Schema.Boolean),
  start: Count,
  previous: Schema.NullOr(TemplateIdSchema),
  next: Schema.NullOr(TemplateIdSchema),
}) {}
