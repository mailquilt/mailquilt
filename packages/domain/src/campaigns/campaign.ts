import { Schema } from "effect";

import { ContactFieldsSchema } from "../contacts/contact-field.ts";
import {
  CampaignLocaleVariant,
  CampaignLocaleVariantSummary,
} from "../i18n/locale-variants.ts";
import { RecipientLocaleSchema } from "../i18n/recipient-locales.ts";
import {
  CampaignIdSchema,
  ContactIdSchema,
  ProviderConnectionIdSchema,
} from "../ids.ts";
import { CampaignArchiveSlug } from "../organizations/public-archive.ts";
import { MailAddress, Sender } from "../providers/provider-connection.ts";
import { Count } from "../shared/count.ts";
import { TemplateDocument } from "../templates/template-document.ts";
import {
  AbVariantIdSchema,
  CampaignAbState,
  CampaignAbTest,
  CampaignAbTestSummary,
} from "./campaign-ab-test.ts";
import {
  CampaignFormatSchema,
  CampaignHtml,
  CampaignMarkdown,
  CampaignPreheader,
  CampaignRevision,
  CampaignStatusSchema,
  CampaignSubject,
  ExcludedListIds,
  ExcludedSegmentIds,
  StoredCampaignListIds,
  StoredCampaignSegmentIds,
} from "./campaign-content.ts";
import {
  CampaignPauseDetail,
  CampaignPauseReasonSchema,
  SampleSize,
} from "./campaign-guardrails.ts";
import { CampaignSchedule } from "./campaign-schedule.ts";
import {
  CampaignWarmupRamp,
  WarmupDailyLimit,
  WarmupDay,
} from "./campaign-warmup.ts";
import { UtmConfigSchema } from "./utm-config.ts";

/**
 * A Campaign without its HTML, as a page of Campaigns lists it. `listIds`
 * are the Lists it goes to and `excludedListIds` those it leaves out, each
 * in ID order.
 * `providerConnectionId` is null once that Provider Connection is deleted.
 * `recipients` are the Contacts it goes to, fixed when it starts sending: how
 * many, and how many of them the Provider accepted it for, or refused it for,
 * so far. `schedule` is when it's scheduled to start sending, or was
 * (see `CampaignSchedule`), and null if it never was or its schedule was
 * cancelled. `pauseReason` and `pauseDetail` describe why a paused Campaign
 * stopped; `sampleFirst`, `sampleSize`, `sampleEvaluateAt`, and
 * `sampleEvaluatedAt` track Sample-first sending. `sendingStartedAt` is when
 * it started sending, and `sentAt` when the last of them was done.
 */
export class CampaignSummary extends Schema.Class<CampaignSummary>(
  "CampaignSummary"
)({
  id: CampaignIdSchema,
  subject: CampaignSubject,
  preheader: Schema.NullOr(CampaignPreheader),
  defaultLocale: RecipientLocaleSchema,
  localeVariants: Schema.Array(CampaignLocaleVariantSummary),
  from: Schema.NullOr(Sender),
  replyTo: Schema.NullOr(MailAddress),
  revision: CampaignRevision,
  listIds: StoredCampaignListIds,
  excludedListIds: ExcludedListIds,
  segmentIds: StoredCampaignSegmentIds,
  excludedSegmentIds: ExcludedSegmentIds,
  providerConnectionId: Schema.NullOr(ProviderConnectionIdSchema),
  sampleFirst: Schema.Boolean,
  sampleSize: Schema.NullOr(SampleSize),
  sampleEvaluateAt: Schema.NullOr(Schema.DateTimeUtc),
  sampleEvaluatedAt: Schema.NullOr(Schema.DateTimeUtc),
  warmupRamp: Schema.NullOr(CampaignWarmupRamp),
  warmupDay: Schema.NullOr(WarmupDay),
  warmupDaySentCount: Count,
  warmupNextSliceAt: Schema.NullOr(Schema.DateTimeUtc),
  warmupCurrentDayLimit: Schema.NullOr(WarmupDailyLimit),
  abTest: Schema.NullOr(CampaignAbTestSummary),
  abState: Schema.NullOr(CampaignAbState),
  trackOpens: Schema.Boolean,
  trackClicks: Schema.Boolean,
  format: CampaignFormatSchema,
  utmConfig: Schema.NullOr(UtmConfigSchema),
  publishedToArchive: Schema.Boolean,
  archiveSlug: Schema.NullOr(CampaignArchiveSlug),
  archivedAt: Schema.NullOr(Schema.DateTimeUtc),
  status: CampaignStatusSchema,
  pauseReason: Schema.NullOr(CampaignPauseReasonSchema),
  pauseDetail: Schema.NullOr(CampaignPauseDetail),
  recipients: Schema.Struct({ total: Count, sent: Count, failed: Count }),
  schedule: Schema.NullOr(CampaignSchedule),
  createdAt: Schema.DateTimeUtc,
  sendingStartedAt: Schema.NullOr(Schema.DateTimeUtc),
  sentAt: Schema.NullOr(Schema.DateTimeUtc),
}) {}

/**
 * One page of an Organization's Campaigns, newest first (ADR 0008), shaped
 * like a page of Contacts.
 */
export class CampaignPage extends Schema.Class<CampaignPage>("CampaignPage")({
  campaigns: Schema.Array(CampaignSummary),
  total: Count,
  totalCapped: Schema.optionalKey(Schema.Boolean),
  start: Count,
  previous: Schema.NullOr(CampaignIdSchema),
  next: Schema.NullOr(CampaignIdSchema),
}) {}

/**
 * Organization-wide Campaign summary for the Home overview and onboarding
 * progress, aggregated across every Campaign in the Organization rather than
 * page 1 alone. `delivered` counts Campaigns in `sent`, `sending`, `paused`,
 * and `cancelled` statuses with their summed `sent` and `total` recipients.
 * `hasActiveCampaign` is true once the Organization has at least one Campaign
 * outside `draft` and `cancelled`. `nextScheduled` is the earliest scheduled
 * Campaign, or `null` when none are scheduled.
 */
export class CampaignOverview extends Schema.Class<CampaignOverview>(
  "CampaignOverview"
)({
  delivered: Schema.Struct({
    campaigns: Count,
    sent: Count,
    total: Count,
  }),
  drafts: Count,
  hasActiveCampaign: Schema.Boolean,
  nextScheduled: Schema.NullOr(
    Schema.Struct({
      id: CampaignIdSchema,
      schedule: CampaignSchedule,
      subject: CampaignSubject,
    })
  ),
  total: Count,
}) {}

/**
 * Optional inputs for previewing a Campaign: preview as an existing Contact in
 * the Organization, supply sample custom field values or a sample email, and
 * optionally override the saved draft's `subject` or `html` before saving.
 */
export const CampaignPreviewRequest = Schema.Struct({
  contactId: Schema.optionalKey(ContactIdSchema),
  email: Schema.optionalKey(MailAddress),
  fields: Schema.optionalKey(ContactFieldsSchema),
  html: Schema.optionalKey(CampaignHtml),
  locale: Schema.optionalKey(RecipientLocaleSchema),
  markdown: Schema.optionalKey(Schema.NullOr(CampaignMarkdown)),
  preheader: Schema.optionalKey(Schema.NullOr(CampaignPreheader)),
  subject: Schema.optionalKey(CampaignSubject),
  variantId: Schema.optionalKey(AbVariantIdSchema),
});

/**
 * Rendered preview of a Campaign with merge tags substituted (HTML-escaped in
 * `html`, raw in `text`, CR/LF-stripped in `subject` and `preheader`) and the
 * Campaign preheader and footer applied. Render `html` inside a sandboxed
 * `<iframe>` without scripts.
 */
export class CampaignPreview extends Schema.Class<CampaignPreview>(
  "CampaignPreview"
)({
  html: Schema.String,
  preheader: Schema.NullOr(Schema.String),
  subject: Schema.String,
  text: Schema.String,
}) {}

/**
 * Optional inputs for sending a test copy of a Campaign. Defaults `to` to the
 * signed-in member's own email address when omitted.
 */
export const CampaignTestSendRequest = Schema.Struct({
  contactId: Schema.optionalKey(ContactIdSchema),
  fields: Schema.optionalKey(ContactFieldsSchema),
  html: Schema.optionalKey(CampaignHtml),
  locale: Schema.optionalKey(RecipientLocaleSchema),
  markdown: Schema.optionalKey(Schema.NullOr(CampaignMarkdown)),
  preheader: Schema.optionalKey(Schema.NullOr(CampaignPreheader)),
  subject: Schema.optionalKey(CampaignSubject),
  to: Schema.optionalKey(MailAddress),
  variantId: Schema.optionalKey(AbVariantIdSchema),
});

/**
 * One email, holding its own copy of its content, sent once to a List, with
 * its HTML (plus its visual `document` when `format` is `"visual"` or
 * `markdown` source when `format` is `"markdown"`). See `CampaignSummary` for
 * the other fields.
 */
export class Campaign extends Schema.Class<Campaign>("Campaign")({
  ...CampaignSummary.fields,
  abTest: Schema.NullOr(CampaignAbTest),
  document: Schema.NullOr(TemplateDocument),
  html: CampaignHtml,
  localeVariants: Schema.Array(CampaignLocaleVariant),
  markdown: Schema.NullOr(CampaignMarkdown),
}) {}
