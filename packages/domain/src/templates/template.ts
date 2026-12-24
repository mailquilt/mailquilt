import { Schema } from "effect";

import {
  TemplateDocument,
  TemplateHtml,
  TemplateMjml,
  TemplateText,
} from "./template-content.ts";
import { TemplateSummary } from "./template-summary.ts";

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
