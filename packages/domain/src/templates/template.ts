import { Schema } from "effect";

import { CampaignSubject } from "../campaigns/campaign-content.ts";
import { TemplateIdSchema } from "../ids.ts";
import { Count } from "../shared/count.ts";
import {
  TemplateDocument,
  TemplateFormatSchema,
  TemplateHtml,
  TemplateMjml,
  TemplateName,
  TemplateText,
} from "./template-content.ts";

/**
 * A Template without its editor document, MJML, HTML, or plain text, as a
 * page of Templates lists it.
 */
export class TemplateSummary extends Schema.Class<TemplateSummary>(
  "TemplateSummary"
)({
  id: TemplateIdSchema,
  name: TemplateName,
  format: TemplateFormatSchema,
  subject: Schema.NullOr(CampaignSubject),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
}) {}

/**
 * A reusable email design (`tpl_…`) belonging to an Organization. Stores the
 * editor document (when `format` is `"visual"`), the MJML source (when
 * `format` is `"mjml"`), the rendered HTML, and the generated plain text.
 */
export class Template extends Schema.Class<Template>("Template")({
  ...TemplateSummary.fields,
  document: Schema.NullOr(TemplateDocument),
  mjml: Schema.NullOr(TemplateMjml),
  html: TemplateHtml,
  text: TemplateText,
}) {}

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
