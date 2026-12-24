import { Schema } from "effect";

import { CampaignSubject } from "../campaigns/campaign-content.ts";
import { TemplateIdSchema } from "../ids.ts";
import { TemplateFormatSchema, TemplateName } from "./template-content.ts";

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
