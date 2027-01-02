import { Schema } from "effect";

import {
  CampaignHtml,
  campaignHtmlBytes,
  CampaignPreheader,
  CampaignSubject,
  MAX_CAMPAIGN_HTML_BYTES,
} from "../campaigns/campaign-content.ts";
import { EventProperties } from "../contacts/contact-event.ts";
import {
  AutomationIdSchema,
  AutomationVersionIdSchema,
  ContactIdSchema,
  ProviderConnectionIdSchema,
} from "../ids.ts";
import {
  MailAddress,
  SenderNameInput,
} from "../providers/provider-connection.ts";
import { Count } from "../shared/count.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";
import { SuppressionReasonSchema } from "../suppressions/suppression-reason.ts";
import { renderMarkdownEmailHtml } from "../templates/markdown-email.ts";
import { MAX_TEMPLATE_TEXT_BYTES } from "../templates/template-content.ts";
import {
  AutomationDefinitionSchema,
  AutomationGoalSchema,
  AutomationName,
  AutomationSendFormatSchema,
  AutomationSendStepMarkdown,
  AutomationStatusSchema,
  AutomationStepSchema,
  AutomationTriggerSchema,
  StepIdSchema,
} from "./automation-definition.ts";

/** An immutable frozen version of a published Automation (`auv_…`). */
export class AutomationVersion extends Schema.Class<AutomationVersion>(
  "AutomationVersion"
)({
  automationId: AutomationIdSchema,
  createdAt: Schema.DateTimeUtc,
  entryStepId: StepIdSchema,
  goal: Schema.optionalKey(Schema.NullOr(AutomationGoalSchema)),
  id: AutomationVersionIdSchema,
  steps: Schema.Array(AutomationStepSchema),
  trigger: AutomationTriggerSchema,
  versionNumber: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
}) {}

/** Compact summary of one published Automation version (`auv_…`). */
export class AutomationVersionSummary extends Schema.Class<AutomationVersionSummary>(
  "AutomationVersionSummary"
)({
  id: AutomationVersionIdSchema,
  publishedAt: Schema.DateTimeUtc,
  versionNumber: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)),
}) {}

/** Summary view of an Automation returned by `GET /automations`. */
export class AutomationSummary extends Schema.Class<AutomationSummary>(
  "AutomationSummary"
)({
  createdAt: Schema.DateTimeUtc,
  id: AutomationIdSchema,
  name: AutomationName,
  providerConnectionId: Schema.NullOr(ProviderConnectionIdSchema),
  publishedVersionId: Schema.NullOr(AutomationVersionIdSchema),
  publishedVersionNumber: Schema.NullOr(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))
  ),
  status: AutomationStatusSchema,
  triggerKind: Schema.Literals([
    "list_joined",
    "tag_added",
    "tag_removed",
    "field_changed",
    "event_recorded",
    "link_clicked",
    "email_opened",
  ]),
  triggerUrl: Schema.optionalKey(Schema.NullOr(Schema.String)),
  updatedAt: Schema.DateTimeUtc,
}) {}

/** Per-step aggregate counts for one published Automation version (`automation_step_counts`). */
export class AutomationStepCount extends Schema.Class<AutomationStepCount>(
  "AutomationStepCount"
)({
  automationId: AutomationIdSchema,
  entered: Count,
  exited: Count,
  failed: Count,
  sent: Count,
  stepId: StepIdSchema,
  versionId: AutomationVersionIdSchema,
  waiting: Count,
}) {}

const AutomationSimulationVersionSchema = Schema.Literals([
  "draft",
  "live",
]).annotate({ identifier: "AutomationSimulationVersion" });

const AutomationSimulationWaitOutcomeSchema = Schema.Literals([
  "matched",
  "timeout",
]).annotate({ identifier: "AutomationSimulationWaitOutcome" });

/** Input payload for dry-running an Automation for a single Contact. */
export const AutomationSimulationRequest = Schema.Struct({
  contactId: ContactIdSchema,
  eventProperties: Schema.optionalKey(EventProperties),
  goalEventMet: Schema.optionalKey(Schema.Boolean),
  version: Schema.optionalKey(AutomationSimulationVersionSchema),
  waitForEventOutcome: Schema.optionalKey(
    AutomationSimulationWaitOutcomeSchema
  ),
}).annotate({ identifier: "AutomationSimulationRequest" });

/** Outcome recorded for each simulated Step in an Automation dry run. */
export const AutomationSimulationOutcomeSchema = Schema.Literals([
  "enters",
  "would-send",
  "waiting",
  "matched",
  "timed-out",
  "yes-branch",
  "no-branch",
  "path-a",
  "path-b",
  "would-apply",
  "goal-met",
  "exits",
  "skipped",
  "stopped",
]).annotate({ identifier: "AutomationSimulationOutcome" });

const AutomationSimulationStepKindSchema = Schema.Literals([
  "trigger",
  "send",
  "wait",
  "wait_for_event",
  "branch",
  "ab_split",
  "add_tag",
  "remove_tag",
  "add_to_list",
  "remove_from_list",
  "update_field",
  "goal",
  "exit",
]).annotate({ identifier: "AutomationSimulationStepKind" });

/** Rendered email preview emitted for simulated `send` Steps with merge tags substituted. */
export const AutomationSimulationEmailPreview = Schema.Struct({
  preheader: Schema.NullOr(Schema.String),
  subject: Schema.String,
  text: Schema.String,
}).annotate({ identifier: "AutomationSimulationEmailPreview" });

/** One traced step emitted by an Automation dry-run simulation. */
export const AutomationSimulationStep = Schema.Struct({
  detail: Schema.String,
  emailPreview: Schema.optionalKey(AutomationSimulationEmailPreview),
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
  goalSummary: Schema.optionalKey(Schema.NullOr(Schema.String)),
  optedOut: Schema.Boolean,
  steps: Schema.Array(AutomationSimulationStep),
  stopReason: Schema.NullOr(Schema.String),
  suppressedReason: Schema.NullOr(SuppressionReasonSchema),
  version: AutomationSimulationVersionSchema,
  versionNumber: Schema.NullOr(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))
  ),
}) {}

const OptionalTestPlainText = Schema.NullOr(
  Schema.String.check(
    noNulCharacters,
    Schema.makeFilter(
      (text) => campaignHtmlBytes(text) <= MAX_TEMPLATE_TEXT_BYTES,
      { message: "Plain text must be at most 256 KB." }
    )
  )
);

/**
 * Inputs for sending a test copy of an Automation `send` step. Defaults `to`
 * to the signed-in user's email when called over a session, and accepts
 * optional overrides so unsaved edits in the builder can be tested directly.
 */
export const AutomationTestSendRequest = Schema.Struct({
  eventProperties: Schema.optionalKey(EventProperties),
  format: Schema.optionalKey(AutomationSendFormatSchema),
  fromEmail: Schema.optionalKey(MailAddress),
  fromName: Schema.optionalKey(Schema.NullOr(SenderNameInput)),
  html: Schema.optionalKey(CampaignHtml),
  markdown: Schema.optionalKey(Schema.NullOr(AutomationSendStepMarkdown)),
  preheader: Schema.optionalKey(Schema.NullOr(CampaignPreheader)),
  providerConnectionId: Schema.optionalKey(
    Schema.NullOr(ProviderConnectionIdSchema)
  ),
  replyTo: Schema.optionalKey(Schema.NullOr(MailAddress)),
  stepId: StepIdSchema,
  subject: Schema.optionalKey(CampaignSubject),
  text: Schema.optionalKey(OptionalTestPlainText),
  to: Schema.optionalKey(MailAddress),
}).check(
  Schema.makeFilter(
    (request) =>
      !(
        request.format === "html" &&
        request.markdown !== undefined &&
        request.markdown !== null
      ),
    {
      message: "HTML test sends cannot include Markdown source.",
    }
  ),
  Schema.makeFilter(
    (request) =>
      request.markdown === undefined ||
      request.markdown === null ||
      campaignHtmlBytes(renderMarkdownEmailHtml(request.markdown)) <=
        MAX_CAMPAIGN_HTML_BYTES,
    {
      message:
        "The rendered Markdown HTML is too large to send. Keep it under 256 KB.",
    }
  )
);

/** Full view of an Automation (`aut_…`) with its editable draft and latest published version. */
export class Automation extends Schema.Class<Automation>("Automation")({
  createdAt: Schema.DateTimeUtc,
  draftDefinition: AutomationDefinitionSchema,
  id: AutomationIdSchema,
  name: AutomationName,
  providerConnectionId: Schema.NullOr(ProviderConnectionIdSchema),
  publishedVersion: Schema.NullOr(AutomationVersion),
  publishedVersionId: Schema.NullOr(AutomationVersionIdSchema),
  status: AutomationStatusSchema,
  updatedAt: Schema.DateTimeUtc,
}) {}
