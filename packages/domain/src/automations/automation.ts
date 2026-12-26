import { Schema } from "effect";

import {
  CampaignHtml,
  campaignHtmlBytes,
  CampaignPreheader,
  CampaignSubject,
} from "../campaigns/campaign-content.ts";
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
import { MAX_TEMPLATE_TEXT_BYTES } from "../templates/template-content.ts";
import {
  AutomationDefinitionSchema,
  AutomationName,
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
  fromEmail: Schema.optionalKey(MailAddress),
  fromName: Schema.optionalKey(Schema.NullOr(SenderNameInput)),
  html: Schema.optionalKey(CampaignHtml),
  preheader: Schema.optionalKey(Schema.NullOr(CampaignPreheader)),
  providerConnectionId: Schema.optionalKey(
    Schema.NullOr(ProviderConnectionIdSchema)
  ),
  replyTo: Schema.optionalKey(Schema.NullOr(MailAddress)),
  stepId: StepIdSchema,
  subject: Schema.optionalKey(CampaignSubject),
  text: Schema.optionalKey(OptionalTestPlainText),
  to: Schema.optionalKey(MailAddress),
});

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
