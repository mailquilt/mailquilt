import { Schema } from "effect";

import { CampaignSubject } from "../campaigns/campaign-content.ts";
import { TemplateLocaleVariant } from "../i18n/locale-variants.ts";
import { RecipientLocaleSchema } from "../i18n/recipient-locales.ts";
import { TemplateIdSchema, TemplateVersionIdSchema } from "../ids.ts";
import { Count } from "../shared/count.ts";
import {
  TemplateDocument,
  TemplateFormatSchema,
  TemplateHtml,
  TemplateMarkdown,
  TemplateMjml,
  TemplateName,
  TemplateRevision,
  TemplateText,
  TemplateVersionNote,
  TemplateVersionNumber,
} from "./template-content.ts";
import { TemplateVariables } from "./template-variables.ts";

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
  defaultLocale: RecipientLocaleSchema,
  locales: Schema.Array(RecipientLocaleSchema),
  revision: TemplateRevision,
  publishedVersionId: Schema.NullOr(TemplateVersionIdSchema),
  publishedVersionNumber: Schema.NullOr(TemplateVersionNumber),
  hasUnpublishedChanges: Schema.Boolean,
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
}) {}

/**
 * A reusable email design (`tpl_…`) belonging to an Organization. Stores the
 * editable draft (editor document when `format` is `"visual"`, MJML source
 * when `format` is `"mjml"`, rendered HTML, generated plain text, and declared
 * `requiredVariables`) alongside optimistic `revision` and published version
 * pointers.
 */
export class Template extends Schema.Class<Template>("Template")({
  ...TemplateSummary.fields,
  document: Schema.NullOr(TemplateDocument),
  mjml: Schema.NullOr(TemplateMjml),
  markdown: Schema.NullOr(TemplateMarkdown),
  html: TemplateHtml,
  text: TemplateText,
  localeVariants: Schema.Array(TemplateLocaleVariant),
  requiredVariables: TemplateVariables,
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

/**
 * Compact summary of one immutable published Template version (`tpv_…`)
 * without its heavy document/MJML/HTML/text payload.
 */
export class TemplateVersionSummary extends Schema.Class<TemplateVersionSummary>(
  "TemplateVersionSummary"
)({
  id: TemplateVersionIdSchema,
  templateId: TemplateIdSchema,
  versionNumber: TemplateVersionNumber,
  format: TemplateFormatSchema,
  subject: Schema.NullOr(CampaignSubject),
  defaultLocale: RecipientLocaleSchema,
  locales: Schema.Array(RecipientLocaleSchema),
  note: Schema.NullOr(TemplateVersionNote),
  requiredVariables: TemplateVariables,
  createdAt: Schema.DateTimeUtc,
}) {}

/**
 * Full immutable snapshot of one published Template version (`tpv_…`). Live
 * Transactional Messages render from the currently published version so draft
 * edits never change production emails until explicitly published.
 */
export class TemplateVersion extends Schema.Class<TemplateVersion>(
  "TemplateVersion"
)({
  ...TemplateVersionSummary.fields,
  document: Schema.NullOr(TemplateDocument),
  mjml: Schema.NullOr(TemplateMjml),
  markdown: Schema.NullOr(TemplateMarkdown),
  html: TemplateHtml,
  text: TemplateText,
  localeVariants: Schema.Array(TemplateLocaleVariant),
}) {}

/** One page of a Template's immutable published versions, newest first (ADR 0008). */
export class TemplateVersionPage extends Schema.Class<TemplateVersionPage>(
  "TemplateVersionPage"
)({
  versions: Schema.Array(TemplateVersionSummary),
  total: Count,
  totalCapped: Schema.optionalKey(Schema.Boolean),
  start: Count,
  previous: Schema.NullOr(TemplateVersionIdSchema),
  next: Schema.NullOr(TemplateVersionIdSchema),
}) {}
