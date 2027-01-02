import { Option, Schema, SchemaTransformation } from "effect";
import { HttpClientRequest } from "effect/http";

import {
  CampaignHtml,
  campaignHtmlBytes,
  CampaignPreheader,
  CampaignSubject,
  MAX_CAMPAIGN_HTML_BYTES,
} from "../campaigns/campaign-content.ts";
import {
  UtmConfigInputSchema,
  UtmConfigSchema,
} from "../campaigns/utm-config.ts";
import {
  EventName,
  EventPropertyKey,
  EventPropertyValueSchema,
} from "../contacts/contact-event.ts";
import {
  ContactFieldKey,
  MAX_CONTACT_FIELD_TEXT_LENGTH,
} from "../contacts/contact-field.ts";
import {
  ListIdSchema,
  ProviderConnectionIdSchema,
  TagIdSchema,
} from "../ids.ts";
import {
  MailAddress,
  SenderNameInput,
} from "../providers/provider-connection.ts";
import {
  noNulCharacters,
  noNulCharactersInJson,
} from "../shared/no-nul-characters.ts";
import { utf8ByteLength } from "../shared/utf8-bytes.ts";
import { renderMarkdownEmailHtml } from "../templates/markdown-email.ts";
import {
  MAX_TEMPLATE_CONTENT_BYTES,
  MAX_TEMPLATE_TEXT_BYTES,
  TemplateDocument,
  templateContentBytes,
} from "../templates/template-content.ts";

const MAX_AUTOMATION_NAME_LENGTH = 100;

/** Maximum number of Steps allowed in a single Automation definition (ADR 0026). */
export const MAX_AUTOMATION_STEPS = 50;

/** Maximum number of Exit-on-Event Goal conditions per Automation (ADR 0035). */
export const MAX_AUTOMATION_GOAL_CONDITIONS = 5;

/** Maximum HTML size (in JSON-encoded UTF-8 bytes) per Send Step (256 KiB). */
export { MAX_CAMPAIGN_HTML_BYTES as MAX_AUTOMATION_SEND_HTML_BYTES } from "../campaigns/campaign-content.ts";

/** Maximum Markdown source size (in JSON-encoded UTF-8 bytes) per Send Step (256 KiB). */
export const MAX_AUTOMATION_SEND_MARKDOWN_BYTES = 256 * 1024;

/** Maximum concurrent active Runs per Contact per Automation under the `always` re-entry policy. */
export const MAX_CONCURRENT_RUNS_PER_CONTACT = 10;

/** Maximum chained Trigger propagation hops across Automations before stopping (ADR 0026). */
export const MAX_AUTOMATION_HOP_DEPTH = 5;

/**
 * Maximum UTF-8 JSON byte size of an entire Automation draft payload: 4 MiB.
 * Matches the `POST`/`PUT /api/organizations/:organizationId/automations` route body limit.
 */
export const MAX_AUTOMATION_DRAFT_BYTES = 4 * 1024 * 1024;

const MAX_STEP_ID_LENGTH = 64;

const MAX_TRACKED_URL_LENGTH = 4096;

/** Maximum wait duration per unit so every `DurationWaitSchedule` stays within 365 days. */
export const MAX_WAIT_DURATION_BY_UNIT = {
  days: 365,
  hours: 365 * 24,
  minutes: 365 * 24 * 60,
} as const;

const STEP_ID_PATTERN = /^[a-zA-Z0-9_-]{1,64}$/u;

const HTTP_SCHEME_PREFIX = /^https?:\/\//iu;

const hasAsciiControlCharacter = (value: string) => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.codePointAt(index) ?? 0;

    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }

  return false;
};

const parseValidatedHttpUrl = (input: string) => {
  const trimmed = input.trim();

  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_TRACKED_URL_LENGTH ||
    hasAsciiControlCharacter(trimmed) ||
    !HTTP_SCHEME_PREFIX.test(trimmed)
  ) {
    return null;
  }

  const parsed = HttpClientRequest.toUrl(HttpClientRequest.get(trimmed));

  if (Option.isNone(parsed)) {
    return null;
  }

  const url = parsed.value;

  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.hostname.length === 0 ||
    url.href.length > MAX_TRACKED_URL_LENGTH
  ) {
    return null;
  }

  return url;
};

const parseCanonicalTriggerUrl = (input: string) =>
  parseValidatedHttpUrl(input)?.href ?? null;

const compareQueryEntry = (
  left: readonly [string, string],
  right: readonly [string, string]
) => {
  if (left[0] < right[0]) {
    return -1;
  }

  if (left[0] > right[0]) {
    return 1;
  }

  if (left[1] < right[1]) {
    return -1;
  }

  return left[1] > right[1] ? 1 : 0;
};

/**
 * Canonicalizes a tracked click URL for Automation trigger and wait matching:
 * validates `http://` / `https://`, strips all `utm_*` query parameters
 * case-insensitively, strips any `#fragment`, and sorts remaining query
 * parameters deterministically.
 */
export const canonicalizeTrackedClickUrl = (raw: string) => {
  const url = parseValidatedHttpUrl(raw);

  if (url === null) {
    return null;
  }

  url.hash = "";

  const keptEntries = [...url.searchParams.entries()].filter(
    ([key]) => !key.toLowerCase().startsWith("utm_")
  );

  keptEntries.sort(compareQueryEntry);

  url.search = "";

  for (const [key, value] of keptEntries) {
    url.searchParams.append(key, value);
  }

  return url.href.length <= MAX_TRACKED_URL_LENGTH ? url.href : null;
};

/**
 * Compares a configured Automation trigger/wait URL against a clicked URL
 * using `canonicalizeTrackedClickUrl` (ignoring `utm_*` parameters, fragments,
 * and query parameter order), falling back to exact equality only if
 * canonicalization returns `null`.
 */
export const matchesTrackedTriggerUrl = (
  configuredUrl: string,
  clickedUrl: string
) => {
  const canonicalConfigured = canonicalizeTrackedClickUrl(configuredUrl);
  const canonicalClicked = canonicalizeTrackedClickUrl(clickedUrl);

  if (canonicalConfigured === null || canonicalClicked === null) {
    return configuredUrl === clickedUrl;
  }

  return canonicalConfigured === canonicalClicked;
};

/** An Automation's display name, trimmed and non-empty (1–100 characters). */
export const AutomationName = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter an automation name." }),
  Schema.isMaxLength(MAX_AUTOMATION_NAME_LENGTH, {
    message: `Use at most ${MAX_AUTOMATION_NAME_LENGTH} characters.`,
  }),
  noNulCharacters
);

/** Validated non-empty identifier for a Step inside an Automation (`[a-zA-Z0-9_-]{1,64}`). */
export const StepIdSchema = Schema.String.check(
  Schema.isNonEmpty({ message: "Enter a step ID." }),
  Schema.isMaxLength(MAX_STEP_ID_LENGTH, {
    message: `Use at most ${MAX_STEP_ID_LENGTH} characters.`,
  }),
  Schema.isPattern(STEP_ID_PATTERN, {
    message:
      "Use only letters, numbers, hyphens, and underscores for step IDs.",
  })
).annotate({ identifier: "StepId" });

export type StepId = typeof StepIdSchema.Type;

/** Lifecycle status of an Automation. */
export const AutomationStatusSchema = Schema.Literals([
  "draft",
  "active",
  "paused",
  "archived",
]).annotate({ identifier: "AutomationStatus" });

const AutomationReEntryPolicySchema = Schema.Literals([
  "once",
  "when_not_active",
  "always",
]).annotate({ identifier: "AutomationReEntryPolicy" });

const TriggerUrlSchema = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a URL." }),
  Schema.isMaxLength(MAX_TRACKED_URL_LENGTH, {
    message: `Use at most ${MAX_TRACKED_URL_LENGTH} characters.`,
  }),
  noNulCharacters,
  Schema.makeFilter((value) => parseCanonicalTriggerUrl(value) !== null, {
    message: "Enter a valid http:// or https:// URL.",
  })
).pipe(
  Schema.decodeTo(
    Schema.String,
    SchemaTransformation.transform({
      decode: (value) => parseCanonicalTriggerUrl(value) ?? value,
      encode: (value) => value,
    })
  )
);

const FieldValueScalarSchema = Schema.Union([
  Schema.String.check(
    Schema.isMaxLength(MAX_CONTACT_FIELD_TEXT_LENGTH, {
      message: `Use at most ${MAX_CONTACT_FIELD_TEXT_LENGTH} characters.`,
    }),
    noNulCharacters
  ),
  Schema.Finite,
  Schema.Boolean,
]);

/** Supported entry Triggers for an Automation (ADR 0026). */
export const AutomationTriggerSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("list_joined"),
    listId: Schema.NullOr(ListIdSchema),
    reEntry: AutomationReEntryPolicySchema,
  }).annotate({ identifier: "ListJoinedTrigger" }),
  Schema.Struct({
    kind: Schema.Literal("tag_added"),
    reEntry: AutomationReEntryPolicySchema,
    tagId: Schema.NullOr(TagIdSchema),
  }).annotate({ identifier: "TagAddedTrigger" }),
  Schema.Struct({
    kind: Schema.Literal("tag_removed"),
    reEntry: AutomationReEntryPolicySchema,
    tagId: Schema.NullOr(TagIdSchema),
  }).annotate({ identifier: "TagRemovedTrigger" }),
  Schema.Struct({
    fieldKey: Schema.NullOr(ContactFieldKey),
    kind: Schema.Literal("field_changed"),
    reEntry: AutomationReEntryPolicySchema,
    value: Schema.NullOr(FieldValueScalarSchema),
  }).annotate({ identifier: "FieldChangedTrigger" }),
  Schema.Struct({
    eventName: EventName,
    kind: Schema.Literal("event_recorded"),
    reEntry: AutomationReEntryPolicySchema,
  }).annotate({ identifier: "EventRecordedTrigger" }),
  Schema.Struct({
    kind: Schema.Literal("link_clicked"),
    reEntry: AutomationReEntryPolicySchema,
    url: Schema.NullOr(TriggerUrlSchema),
  }).annotate({ identifier: "LinkClickedTrigger" }),
  Schema.Struct({
    excludeMachineOpens: Schema.Boolean,
    kind: Schema.Literal("email_opened"),
    reEntry: AutomationReEntryPolicySchema,
  }).annotate({ identifier: "EmailOpenedTrigger" }),
]).annotate({ identifier: "AutomationTrigger" });

export type AutomationTrigger = typeof AutomationTriggerSchema.Type;

const WaitDurationUnitSchema = Schema.Literals([
  "minutes",
  "hours",
  "days",
]).annotate({ identifier: "WaitDurationUnit" });

const DurationWaitScheduleSchema = Schema.Struct({
  amount: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(1, {
      message: "Wait duration must be at least 1.",
    }),
    Schema.isLessThanOrEqualTo(MAX_WAIT_DURATION_BY_UNIT.minutes, {
      message: `Wait duration must be at most ${MAX_WAIT_DURATION_BY_UNIT.minutes} minutes (365 days).`,
    })
  ),
  kind: Schema.Literal("duration"),
  unit: WaitDurationUnitSchema,
})
  .check(
    Schema.makeFilter(
      (schedule) => schedule.amount <= MAX_WAIT_DURATION_BY_UNIT[schedule.unit],
      {
        message: "Wait duration must be at most 365 days.",
      }
    )
  )
  .annotate({ identifier: "DurationWaitSchedule" });

const WaitScheduleSchema = Schema.Union([
  DurationWaitScheduleSchema,
  Schema.Struct({
    kind: Schema.Literal("until"),
    until: Schema.DateTimeUtc,
  }).annotate({ identifier: "UntilWaitSchedule" }),
]).annotate({ identifier: "WaitSchedule" });

const BranchComparisonOperatorSchema = Schema.Literals([
  "eq",
  "neq",
  "contains",
  "gt",
  "gte",
  "lt",
  "lte",
  "is_set",
  "is_empty",
]).annotate({ identifier: "BranchComparisonOperator" });

export type BranchComparisonOperator =
  typeof BranchComparisonOperatorSchema.Type;

/** Optional property predicate applied to a Contact Event in a Goal or `wait_for_event` Step. */
export const EventPropertyFilterSchema = Schema.Struct({
  operator: BranchComparisonOperatorSchema,
  propertyKey: EventPropertyKey,
  value: EventPropertyValueSchema,
}).annotate({ identifier: "EventPropertyFilter" });

export type EventPropertyFilter = typeof EventPropertyFilterSchema.Type;

const AutomationGoalConditionDraftSchema = Schema.Struct({
  eventName: EventName,
  kind: Schema.Literal("event_recorded"),
  propertyFilter: Schema.optionalKey(Schema.NullOr(EventPropertyFilterSchema)),
}).annotate({ identifier: "AutomationGoalConditionDraft" });

const AutomationGoalConditionSchema = Schema.Struct({
  eventName: EventName,
  kind: Schema.Literal("event_recorded"),
  propertyFilter: Schema.NullOr(EventPropertyFilterSchema),
}).annotate({ identifier: "AutomationGoalCondition" });

export type AutomationGoalCondition = typeof AutomationGoalConditionSchema.Type;

const AutomationGoalDraftSchema = Schema.Struct({
  conditions: Schema.Array(AutomationGoalConditionDraftSchema).check(
    Schema.isMinLength(1, {
      message: "Add at least one goal event condition.",
    }),
    Schema.isMaxLength(MAX_AUTOMATION_GOAL_CONDITIONS, {
      message: `Use at most ${MAX_AUTOMATION_GOAL_CONDITIONS} goal event conditions.`,
    })
  ),
}).annotate({ identifier: "AutomationGoalDraft" });

/**
 * Optional Exit-on-Event Goal attached to an Automation definition or frozen
 * version (ADR 0035). When any listed condition matches an incoming Contact
 * Event, active and waiting Runs exit immediately with `exitReason: "goal_met"`.
 */
export const AutomationGoalSchema = Schema.Struct({
  conditions: Schema.Array(AutomationGoalConditionSchema).check(
    Schema.isMinLength(1, {
      message: "Add at least one goal event condition.",
    }),
    Schema.isMaxLength(MAX_AUTOMATION_GOAL_CONDITIONS, {
      message: `Use at most ${MAX_AUTOMATION_GOAL_CONDITIONS} goal event conditions.`,
    })
  ),
}).annotate({ identifier: "AutomationGoal" });

export type AutomationGoal = typeof AutomationGoalSchema.Type;

const WaitForEventConditionDraftSchema = Schema.Union([
  Schema.Struct({
    eventName: EventName,
    kind: Schema.Literal("event_recorded"),
    propertyFilter: Schema.optionalKey(
      Schema.NullOr(EventPropertyFilterSchema)
    ),
  }).annotate({ identifier: "WaitForEventRecordedConditionDraft" }),
  Schema.Struct({
    kind: Schema.Literal("clicked_step"),
    stepId: StepIdSchema,
    url: Schema.NullOr(TriggerUrlSchema),
  }).annotate({ identifier: "WaitForClickedStepCondition" }),
  Schema.Struct({
    excludeMachineOpens: Schema.Boolean,
    kind: Schema.Literal("opened_step"),
    stepId: StepIdSchema,
  }).annotate({ identifier: "WaitForOpenedStepCondition" }),
]).annotate({ identifier: "WaitForEventConditionDraft" });

const WaitForEventConditionSchema = Schema.Union([
  Schema.Struct({
    eventName: EventName,
    kind: Schema.Literal("event_recorded"),
    propertyFilter: Schema.NullOr(EventPropertyFilterSchema),
  }).annotate({ identifier: "WaitForEventRecordedCondition" }),
  Schema.Struct({
    kind: Schema.Literal("clicked_step"),
    stepId: StepIdSchema,
    url: Schema.NullOr(TriggerUrlSchema),
  }).annotate({ identifier: "WaitForClickedStepCondition" }),
  Schema.Struct({
    excludeMachineOpens: Schema.Boolean,
    kind: Schema.Literal("opened_step"),
    stepId: StepIdSchema,
  }).annotate({ identifier: "WaitForOpenedStepCondition" }),
]).annotate({ identifier: "WaitForEventCondition" });

export type WaitForEventCondition = typeof WaitForEventConditionSchema.Type;

const BranchConditionSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("clicked_step"),
    stepId: StepIdSchema,
    url: Schema.NullOr(TriggerUrlSchema),
  }).annotate({ identifier: "ClickedStepBranchCondition" }),
  Schema.Struct({
    excludeMachineOpens: Schema.Boolean,
    kind: Schema.Literal("opened_step"),
    stepId: StepIdSchema,
  }).annotate({ identifier: "OpenedStepBranchCondition" }),
  Schema.Struct({
    kind: Schema.Literal("has_tag"),
    tagId: Schema.NullOr(TagIdSchema),
  }).annotate({ identifier: "HasTagBranchCondition" }),
  Schema.Struct({
    fieldKey: Schema.NullOr(ContactFieldKey),
    kind: Schema.Literal("field_value"),
    operator: BranchComparisonOperatorSchema,
    value: Schema.NullOr(FieldValueScalarSchema),
  }).annotate({ identifier: "FieldValueBranchCondition" }),
  Schema.Struct({
    kind: Schema.Literal("event_property"),
    operator: BranchComparisonOperatorSchema,
    propertyKey: EventPropertyKey,
    value: EventPropertyValueSchema,
  }).annotate({ identifier: "EventPropertyBranchCondition" }),
]).annotate({ identifier: "BranchCondition" });

const OptionalPlainText = Schema.String.check(
  noNulCharacters,
  Schema.makeFilter(
    (text) => campaignHtmlBytes(text) <= MAX_TEMPLATE_TEXT_BYTES,
    { message: "Plain text must be at most 256 KB." }
  )
);

/** Authoring format supported on an Automation Send Step. */
export const AutomationSendFormatSchema = Schema.Literals([
  "html",
  "markdown",
]).annotate({ identifier: "AutomationSendFormat" });

export type AutomationSendFormat = typeof AutomationSendFormatSchema.Type;

/** Raw Markdown source stored on a Markdown Automation Send Step (up to 256 KiB). */
export const AutomationSendStepMarkdown = Schema.String.check(
  Schema.isNonEmpty({ message: "Enter the email’s Markdown." }),
  Schema.makeFilter((markdown) => markdown.trim().length > 0, {
    message: "Enter the email’s Markdown.",
  }),
  noNulCharacters,
  Schema.makeFilter(
    (markdown) =>
      campaignHtmlBytes(markdown) <= MAX_AUTOMATION_SEND_MARKDOWN_BYTES,
    { message: "Markdown source must stay under 256 KB." }
  )
);

const sendStepBaseFields = {
  fromEmail: Schema.NullOr(MailAddress),
  fromName: Schema.NullOr(SenderNameInput),
  id: StepIdSchema,
  kind: Schema.Literal("send"),
  nextStepId: Schema.NullOr(StepIdSchema),
  providerConnectionId: Schema.NullOr(ProviderConnectionIdSchema),
  replyTo: Schema.NullOr(MailAddress),
  subject: CampaignSubject,
  text: Schema.NullOr(OptionalPlainText),
  trackClicks: Schema.Boolean,
  trackOpens: Schema.Boolean,
};

const hasValidSendStepFormatSource = (step: {
  readonly document?: typeof TemplateDocument.Type | null | undefined;
  readonly format?: AutomationSendFormat | undefined;
  readonly html?: string | undefined;
  readonly markdown?: string | null | undefined;
}) => {
  const format = step.format ?? "html";
  const hasMarkdown = step.markdown !== undefined && step.markdown !== null;
  const hasDocument = step.document !== undefined && step.document !== null;
  const hasHtml = step.html !== undefined;

  if (format === "markdown") {
    return hasMarkdown && !hasDocument;
  }

  return hasHtml && !hasMarkdown;
};

const SEND_STEP_FORMAT_SOURCE_FILTER = Schema.makeFilter(
  hasValidSendStepFormatSource,
  {
    message:
      "HTML send steps require HTML without Markdown source; Markdown send steps require Markdown source without a visual document.",
  }
);

const hasValidSendStepMarkdownRenderedSize = (step: {
  readonly format?: AutomationSendFormat | undefined;
  readonly markdown?: string | null | undefined;
}) => {
  if (
    step.format !== "markdown" ||
    step.markdown === undefined ||
    step.markdown === null
  ) {
    return true;
  }

  return (
    campaignHtmlBytes(renderMarkdownEmailHtml(step.markdown)) <=
    MAX_CAMPAIGN_HTML_BYTES
  );
};

const SEND_STEP_MARKDOWN_RENDERED_SIZE_FILTER = Schema.makeFilter(
  hasValidSendStepMarkdownRenderedSize,
  {
    message:
      "The rendered Markdown HTML is too large to save. Keep it under 256 KB.",
  }
);

const hasValidSendStepSize = (step: {
  readonly document?: typeof TemplateDocument.Type | null | undefined;
  readonly html?: string | undefined;
  readonly markdown?: string | null | undefined;
  readonly text: string | null;
}) => {
  const hasDocument = step.document !== undefined && step.document !== null;
  const hasMarkdown = step.markdown !== undefined && step.markdown !== null;

  if (!hasDocument && !hasMarkdown) {
    return true;
  }

  return (
    templateContentBytes({
      document: step.document,
      html: step.html,
      markdown: step.markdown,
      text: step.text,
    }) <= MAX_TEMPLATE_CONTENT_BYTES
  );
};

const SEND_STEP_SIZE_FILTER = Schema.makeFilter(hasValidSendStepSize, {
  message:
    "The email content is too large to save. Keep the combined document, HTML, and plain text under 900 KB.",
});

const AutomationSendStepDraftSchema = Schema.Struct({
  ...sendStepBaseFields,
  document: Schema.optionalKey(Schema.NullOr(TemplateDocument)),
  format: Schema.optionalKey(AutomationSendFormatSchema),
  html: Schema.optionalKey(CampaignHtml),
  markdown: Schema.optionalKey(Schema.NullOr(AutomationSendStepMarkdown)),
  preheader: Schema.optionalKey(Schema.NullOr(CampaignPreheader)),
  utmConfig: Schema.optionalKey(Schema.NullOr(UtmConfigInputSchema)),
})
  .check(
    SEND_STEP_FORMAT_SOURCE_FILTER,
    SEND_STEP_MARKDOWN_RENDERED_SIZE_FILTER,
    SEND_STEP_SIZE_FILTER
  )
  .annotate({ identifier: "AutomationSendStepDraft" });

const AutomationSendStepSchema = Schema.Struct({
  ...sendStepBaseFields,
  document: Schema.NullOr(TemplateDocument),
  format: Schema.optionalKey(AutomationSendFormatSchema),
  html: CampaignHtml,
  markdown: Schema.optionalKey(Schema.NullOr(AutomationSendStepMarkdown)),
  preheader: Schema.NullOr(CampaignPreheader),
  utmConfig: Schema.optionalKey(Schema.NullOr(UtmConfigSchema)),
})
  .check(
    SEND_STEP_FORMAT_SOURCE_FILTER,
    SEND_STEP_MARKDOWN_RENDERED_SIZE_FILTER,
    SEND_STEP_SIZE_FILTER
  )
  .annotate({ identifier: "AutomationSendStep" });

export type AutomationSendStep = typeof AutomationSendStepSchema.Type;

const AutomationWaitStepSchema = Schema.Struct({
  id: StepIdSchema,
  kind: Schema.Literal("wait"),
  nextStepId: Schema.NullOr(StepIdSchema),
  schedule: WaitScheduleSchema,
}).annotate({ identifier: "AutomationWaitStep" });

const AutomationBranchStepSchema = Schema.Struct({
  condition: BranchConditionSchema,
  id: StepIdSchema,
  kind: Schema.Literal("branch"),
  noStepId: Schema.NullOr(StepIdSchema),
  yesStepId: Schema.NullOr(StepIdSchema),
}).annotate({ identifier: "AutomationBranchStep" });

const AutomationAddTagStepSchema = Schema.Struct({
  id: StepIdSchema,
  kind: Schema.Literal("add_tag"),
  nextStepId: Schema.NullOr(StepIdSchema),
  tagId: Schema.NullOr(TagIdSchema),
}).annotate({ identifier: "AutomationAddTagStep" });

const AutomationRemoveTagStepSchema = Schema.Struct({
  id: StepIdSchema,
  kind: Schema.Literal("remove_tag"),
  nextStepId: Schema.NullOr(StepIdSchema),
  tagId: Schema.NullOr(TagIdSchema),
}).annotate({ identifier: "AutomationRemoveTagStep" });

const AutomationUpdateFieldStepSchema = Schema.Struct({
  fieldKey: Schema.NullOr(ContactFieldKey),
  id: StepIdSchema,
  kind: Schema.Literal("update_field"),
  nextStepId: Schema.NullOr(StepIdSchema),
  value: Schema.NullOr(FieldValueScalarSchema),
}).annotate({ identifier: "AutomationUpdateFieldStep" });

const AutomationWaitForEventStepDraftSchema = Schema.Struct({
  condition: WaitForEventConditionDraftSchema,
  id: StepIdSchema,
  kind: Schema.Literal("wait_for_event"),
  matchedStepId: Schema.NullOr(StepIdSchema),
  timeout: DurationWaitScheduleSchema,
  timeoutStepId: Schema.NullOr(StepIdSchema),
}).annotate({ identifier: "AutomationWaitForEventStepDraft" });

const AutomationWaitForEventStepSchema = Schema.Struct({
  condition: WaitForEventConditionSchema,
  id: StepIdSchema,
  kind: Schema.Literal("wait_for_event"),
  matchedStepId: Schema.NullOr(StepIdSchema),
  timeout: DurationWaitScheduleSchema,
  timeoutStepId: Schema.NullOr(StepIdSchema),
}).annotate({ identifier: "AutomationWaitForEventStep" });

const AutomationAddToListStepSchema = Schema.Struct({
  id: StepIdSchema,
  kind: Schema.Literal("add_to_list"),
  listId: Schema.NullOr(ListIdSchema),
  nextStepId: Schema.NullOr(StepIdSchema),
}).annotate({ identifier: "AutomationAddToListStep" });

const AutomationRemoveFromListStepSchema = Schema.Struct({
  id: StepIdSchema,
  kind: Schema.Literal("remove_from_list"),
  listId: Schema.NullOr(ListIdSchema),
  nextStepId: Schema.NullOr(StepIdSchema),
}).annotate({ identifier: "AutomationRemoveFromListStep" });

const AutomationAbSplitStepSchema = Schema.Struct({
  id: StepIdSchema,
  kind: Schema.Literal("ab_split"),
  pathAStepId: Schema.NullOr(StepIdSchema),
  pathBStepId: Schema.NullOr(StepIdSchema),
  percentageA: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(1, {
      message: "Path A percentage must be at least 1%.",
    }),
    Schema.isLessThanOrEqualTo(99, {
      message: "Path A percentage must be at most 99%.",
    })
  ),
}).annotate({ identifier: "AutomationAbSplitStep" });

const AutomationExitStepSchema = Schema.Struct({
  id: StepIdSchema,
  kind: Schema.Literal("exit"),
}).annotate({ identifier: "AutomationExitStep" });

const AutomationStepDraftSchema = Schema.Union([
  AutomationSendStepDraftSchema,
  AutomationWaitStepSchema,
  AutomationWaitForEventStepDraftSchema,
  AutomationBranchStepSchema,
  AutomationAbSplitStepSchema,
  AutomationAddTagStepSchema,
  AutomationRemoveTagStepSchema,
  AutomationAddToListStepSchema,
  AutomationRemoveFromListStepSchema,
  AutomationUpdateFieldStepSchema,
  AutomationExitStepSchema,
]).annotate({ identifier: "AutomationStepDraft" });

/** Any supported Step in an Automation flow (ADR 0026, ADR 0035). */
export const AutomationStepSchema = Schema.Union([
  AutomationSendStepSchema,
  AutomationWaitStepSchema,
  AutomationWaitForEventStepSchema,
  AutomationBranchStepSchema,
  AutomationAbSplitStepSchema,
  AutomationAddTagStepSchema,
  AutomationRemoveTagStepSchema,
  AutomationAddToListStepSchema,
  AutomationRemoveFromListStepSchema,
  AutomationUpdateFieldStepSchema,
  AutomationExitStepSchema,
]).annotate({ identifier: "AutomationStep" });

export type AutomationStep = typeof AutomationStepSchema.Type;

const AutomationDefinitionDraftSchema = Schema.Struct({
  entryStepId: Schema.NullOr(StepIdSchema),
  goal: Schema.optionalKey(Schema.NullOr(AutomationGoalDraftSchema)),
  steps: Schema.Array(AutomationStepDraftSchema).check(
    Schema.isMaxLength(MAX_AUTOMATION_STEPS, {
      message: `An automation may have at most ${MAX_AUTOMATION_STEPS} steps.`,
    })
  ),
  trigger: AutomationTriggerSchema,
}).annotate({ identifier: "AutomationDefinitionDraft" });

type AutomationDefinitionDraft = typeof AutomationDefinitionDraftSchema.Type;

/** The full flow definition (Trigger, optional Goal, entry Step, and acyclic Step graph). */
export const AutomationDefinitionSchema = Schema.Struct({
  entryStepId: Schema.NullOr(StepIdSchema),
  goal: Schema.optionalKey(Schema.NullOr(AutomationGoalSchema)),
  steps: Schema.Array(AutomationStepSchema).check(
    Schema.isMaxLength(MAX_AUTOMATION_STEPS, {
      message: `An automation may have at most ${MAX_AUTOMATION_STEPS} steps.`,
    })
  ),
  trigger: AutomationTriggerSchema,
}).annotate({ identifier: "AutomationDefinition" });

export type AutomationDefinition = typeof AutomationDefinitionSchema.Type;

const AutomationDraftFieldsSchema = Schema.Struct({
  definition: AutomationDefinitionDraftSchema,
  name: AutomationName,
  providerConnectionId: Schema.optionalKey(
    Schema.NullOr(ProviderConnectionIdSchema)
  ),
});

export const automationDraftBytes = (
  draft: typeof AutomationDraftFieldsSchema.Type
) => {
  const serialized = JSON.stringify(draft);

  return serialized === undefined ? 0 : utf8ByteLength(serialized);
};

/** Input payload for creating or updating an Automation draft. */
export const AutomationDraftSchema = AutomationDraftFieldsSchema.check(
  Schema.makeFilter(
    (draft) => automationDraftBytes(draft) <= MAX_AUTOMATION_DRAFT_BYTES,
    {
      message:
        "The automation draft is too large to save. Keep the combined definition under 4 MB.",
    }
  )
).annotate({ identifier: "AutomationDraft" });

export type AutomationDraft = typeof AutomationDraftSchema.Type;

/** Typed JSONB snapshot stored on `automation_runs.trigger_context`. */
export const AutomationTriggerContextSchema = Schema.Struct({
  eventName: Schema.optionalKey(Schema.String),
  eventProperties: Schema.optionalKey(
    Schema.Record(Schema.String, EventPropertyValueSchema).check(
      noNulCharactersInJson
    )
  ),
  fieldKey: Schema.optionalKey(Schema.String),
  kind: Schema.optionalKey(Schema.String),
  likelyMachineOpen: Schema.optionalKey(Schema.Boolean),
  listId: Schema.optionalKey(Schema.String),
  tagId: Schema.optionalKey(Schema.String),
  url: Schema.optionalKey(Schema.String),
  value: Schema.optionalKey(Schema.NullOr(FieldValueScalarSchema)),
}).annotate({ identifier: "AutomationTriggerContext" });

export type AutomationTriggerContext =
  typeof AutomationTriggerContextSchema.Type;

type AnyAutomationStep = typeof AutomationStepDraftSchema.Type;

const outgoingEdgesOf = (step: AnyAutomationStep) => {
  const edges: StepId[] = [];

  if (step.kind === "exit") {
    return edges;
  }

  if (step.kind === "branch") {
    if (step.yesStepId !== null) {
      edges.push(step.yesStepId);
    }

    if (step.noStepId !== null) {
      edges.push(step.noStepId);
    }

    return edges;
  }

  if (step.kind === "wait_for_event") {
    if (step.matchedStepId !== null) {
      edges.push(step.matchedStepId);
    }

    if (step.timeoutStepId !== null) {
      edges.push(step.timeoutStepId);
    }

    return edges;
  }

  if (step.kind === "ab_split") {
    if (step.pathAStepId !== null) {
      edges.push(step.pathAStepId);
    }

    if (step.pathBStepId !== null) {
      edges.push(step.pathBStepId);
    }

    return edges;
  }

  if (step.nextStepId !== null) {
    edges.push(step.nextStepId);
  }

  return edges;
};

const isStrictlyReachable = (
  fromId: StepId,
  targetId: StepId,
  edgesById: ReadonlyMap<StepId, readonly StepId[]>
) => {
  if (fromId === targetId) {
    return false;
  }

  const visited = new Set<StepId>();
  const stack: StepId[] = [...(edgesById.get(fromId) ?? [])];

  while (stack.length > 0) {
    const current = stack.pop();

    if (current === undefined || visited.has(current)) {
      continue;
    }

    if (current === targetId) {
      return true;
    }

    visited.add(current);

    for (const next of edgesById.get(current) ?? []) {
      if (!visited.has(next)) {
        stack.push(next);
      }
    }
  }

  return false;
};

const validateOperatorValueFor = (
  label: string,
  operator: BranchComparisonOperator,
  value: string | number | boolean | null
) => {
  if (operator === "is_set" || operator === "is_empty") {
    if (value !== null) {
      return `${label} must omit value (use null) for operator "${operator}".`;
    }

    return null;
  }

  if (value === null) {
    return `${label} requires a non-null value for operator "${operator}".`;
  }

  return null;
};

const validateBranchOperatorValue = (
  stepId: StepId,
  operator: BranchComparisonOperator,
  value: string | number | boolean | null
) => validateOperatorValueFor(`Branch step "${stepId}"`, operator, value);

const validateGoalConditions = (
  goal: typeof AutomationGoalDraftSchema.Type | null | undefined
) => {
  if (goal === undefined || goal === null) {
    return null;
  }

  if (
    goal.conditions.length === 0 ||
    goal.conditions.length > MAX_AUTOMATION_GOAL_CONDITIONS
  ) {
    return `Goal must include between 1 and ${MAX_AUTOMATION_GOAL_CONDITIONS} event conditions.`;
  }

  for (const condition of goal.conditions) {
    const filter = condition.propertyFilter;

    if (filter !== undefined && filter !== null) {
      const error = validateOperatorValueFor(
        `Goal event "${condition.eventName}"`,
        filter.operator,
        filter.value
      );

      if (error !== null) {
        return error;
      }
    }
  }

  return null;
};

const indexStepsById = (steps: readonly AnyAutomationStep[]) => {
  const byId = new Map<StepId, AnyAutomationStep>();

  for (const step of steps) {
    if (byId.has(step.id)) {
      return {
        message: `Duplicate step ID "${step.id}".`,
        ok: false as const,
      };
    }

    byId.set(step.id, step);
  }

  return { byId, ok: true as const };
};

const buildAndValidateEdges = (
  steps: readonly AnyAutomationStep[],
  byId: ReadonlyMap<StepId, AnyAutomationStep>
) => {
  const edgesById = new Map<StepId, readonly StepId[]>();

  for (const step of steps) {
    const edges = outgoingEdgesOf(step);

    for (const target of edges) {
      if (!byId.has(target)) {
        return {
          message: `Step "${step.id}" references unknown step "${target}".`,
          ok: false as const,
        };
      }
    }

    edgesById.set(step.id, edges);
  }

  return { edgesById, ok: true as const };
};

const hasCycleInGraph = (
  steps: readonly AnyAutomationStep[],
  edgesById: ReadonlyMap<StepId, readonly StepId[]>
) => {
  const state = new Map<StepId, "visiting" | "visited">();

  const hasCycleFrom = (stepId: StepId) => {
    state.set(stepId, "visiting");

    for (const next of edgesById.get(stepId) ?? []) {
      const nextState = state.get(next);

      if (nextState === "visiting") {
        return true;
      }

      if (nextState === undefined && hasCycleFrom(next)) {
        return true;
      }
    }

    state.set(stepId, "visited");

    return false;
  };

  for (const step of steps) {
    if (state.get(step.id) === undefined && hasCycleFrom(step.id)) {
      return true;
    }
  }

  return false;
};

const findUnreachableStep = (
  entryStepId: StepId,
  steps: readonly AnyAutomationStep[],
  edgesById: ReadonlyMap<StepId, readonly StepId[]>
) => {
  const reachable = new Set<StepId>();
  const queue: StepId[] = [entryStepId];

  while (queue.length > 0) {
    const current = queue.pop();

    if (current === undefined || reachable.has(current)) {
      continue;
    }

    reachable.add(current);

    for (const next of edgesById.get(current) ?? []) {
      if (!reachable.has(next)) {
        queue.push(next);
      }
    }
  }

  for (const step of steps) {
    if (!reachable.has(step.id)) {
      return step.id;
    }
  }

  return null;
};

const validateEarlierSendReference = (
  label: string,
  stepId: StepId,
  targetStepId: StepId,
  byId: ReadonlyMap<StepId, AnyAutomationStep>,
  edgesById: ReadonlyMap<StepId, readonly StepId[]>
) => {
  const referenced = byId.get(targetStepId);

  if (referenced === undefined) {
    return `${label} "${stepId}" references unknown step "${targetStepId}".`;
  }

  if (referenced.kind !== "send") {
    return `${label} "${stepId}" must reference a send step, not "${referenced.kind}".`;
  }

  if (!isStrictlyReachable(targetStepId, stepId, edgesById)) {
    return `${label} "${stepId}" can only reference an earlier send step ("${targetStepId}" does not precede it).`;
  }

  return null;
};

const validateBranchAndWaitSteps = (
  steps: readonly AnyAutomationStep[],
  byId: ReadonlyMap<StepId, AnyAutomationStep>,
  edgesById: ReadonlyMap<StepId, readonly StepId[]>
) => {
  for (const step of steps) {
    if (step.kind === "branch") {
      const { condition } = step;

      if (
        condition.kind === "clicked_step" ||
        condition.kind === "opened_step"
      ) {
        const refError = validateEarlierSendReference(
          "Branch step",
          step.id,
          condition.stepId,
          byId,
          edgesById
        );

        if (refError !== null) {
          return refError;
        }
      } else if (
        condition.kind === "field_value" ||
        condition.kind === "event_property"
      ) {
        const opError = validateBranchOperatorValue(
          step.id,
          condition.operator,
          condition.value
        );

        if (opError !== null) {
          return opError;
        }
      }

      continue;
    }

    if (step.kind === "wait_for_event") {
      const { condition } = step;

      if (
        condition.kind === "clicked_step" ||
        condition.kind === "opened_step"
      ) {
        const refError = validateEarlierSendReference(
          "Wait for event step",
          step.id,
          condition.stepId,
          byId,
          edgesById
        );

        if (refError !== null) {
          return refError;
        }
      } else if (
        condition.propertyFilter !== undefined &&
        condition.propertyFilter !== null
      ) {
        const opError = validateOperatorValueFor(
          `Wait for event step "${step.id}"`,
          condition.propertyFilter.operator,
          condition.propertyFilter.value
        );

        if (opError !== null) {
          return opError;
        }
      }

      continue;
    }

    if (
      step.kind === "ab_split" &&
      (!Number.isInteger(step.percentageA) ||
        step.percentageA < 1 ||
        step.percentageA > 99)
    ) {
      return `A/B split step "${step.id}" must use an integer Path A percentage between 1 and 99.`;
    }
  }

  return null;
};

/**
 * Validates an Automation's acyclic DAG structure (ADR 0026):
 * - At most 50 steps
 * - Unique step IDs
 * - Consistent `entryStepId`
 * - No dangling step references (`nextStepId`, `yesStepId`, `noStepId`)
 * - Strictly acyclic (DFS 3-color cycle detection)
 * - Every declared step is reachable from `entryStepId`
 * - Branch `clicked_step` / `opened_step` conditions reference an earlier `send` step
 * - Branch field/event operators match their `value` nullability
 * - When `requireSteps` is true (e.g. on publish), requires at least one step
 */
export const validateAutomationDefinition = (
  definition: AutomationDefinitionDraft,
  options?: { readonly requireSteps?: boolean }
) => {
  const goalError = validateGoalConditions(definition.goal);

  if (goalError !== null) {
    return { message: goalError, ok: false as const };
  }

  if (definition.steps.length > MAX_AUTOMATION_STEPS) {
    return {
      message: `An automation may have at most ${MAX_AUTOMATION_STEPS} steps.`,
      ok: false as const,
    };
  }

  if (definition.steps.length === 0) {
    if (options?.requireSteps === true) {
      return {
        message: "Add at least one step before publishing this automation.",
        ok: false as const,
      };
    }

    if (definition.entryStepId !== null) {
      return {
        message: `Entry step "${definition.entryStepId}" does not exist.`,
        ok: false as const,
      };
    }

    return { ok: true as const };
  }

  const indexed = indexStepsById(definition.steps);

  if (!indexed.ok) {
    return indexed;
  }

  if (definition.entryStepId === null) {
    return {
      message: "Choose an entry step when the automation has steps.",
      ok: false as const,
    };
  }

  if (!indexed.byId.has(definition.entryStepId)) {
    return {
      message: `Entry step "${definition.entryStepId}" does not exist.`,
      ok: false as const,
    };
  }

  const edgeResult = buildAndValidateEdges(definition.steps, indexed.byId);

  if (!edgeResult.ok) {
    return edgeResult;
  }

  if (hasCycleInGraph(definition.steps, edgeResult.edgesById)) {
    return {
      message: "Automations must be acyclic; remove the loop between steps.",
      ok: false as const,
    };
  }

  const unreachable = findUnreachableStep(
    definition.entryStepId,
    definition.steps,
    edgeResult.edgesById
  );

  if (unreachable !== null) {
    return {
      message: `Step "${unreachable}" is unreachable from entry step "${definition.entryStepId}".`,
      ok: false as const,
    };
  }

  const branchError = validateBranchAndWaitSteps(
    definition.steps,
    indexed.byId,
    edgeResult.edgesById
  );

  if (branchError !== null) {
    return { message: branchError, ok: false as const };
  }

  return { ok: true as const };
};

const collectTriggerReferences = (
  trigger: AutomationTrigger,
  refs: {
    readonly fieldKeys: Set<string>;
    readonly listIds: Set<string>;
    readonly tagIds: Set<string>;
  }
) => {
  if (trigger.kind === "list_joined") {
    if (trigger.listId !== null) {
      refs.listIds.add(trigger.listId);
    }

    return;
  }

  if (trigger.kind === "tag_added" || trigger.kind === "tag_removed") {
    if (trigger.tagId !== null) {
      refs.tagIds.add(trigger.tagId);
    }

    return;
  }

  if (trigger.kind === "field_changed" && trigger.fieldKey !== null) {
    refs.fieldKeys.add(trigger.fieldKey);
  }
};

const collectStepReferences = (
  step: AutomationStep,
  refs: {
    readonly fieldKeys: Set<string>;
    readonly listIds: Set<string>;
    readonly providerConnectionIds: Set<string>;
    readonly sendSteps: AutomationSendStep[];
    readonly tagIds: Set<string>;
  }
) => {
  if (step.kind === "send") {
    refs.sendSteps.push(step);

    if (step.providerConnectionId !== null) {
      refs.providerConnectionIds.add(step.providerConnectionId);
    }

    return;
  }

  if (step.kind === "add_tag" || step.kind === "remove_tag") {
    if (step.tagId !== null) {
      refs.tagIds.add(step.tagId);
    }

    return;
  }

  if (step.kind === "add_to_list" || step.kind === "remove_from_list") {
    if (step.listId !== null) {
      refs.listIds.add(step.listId);
    }

    return;
  }

  if (step.kind === "update_field") {
    if (step.fieldKey !== null) {
      refs.fieldKeys.add(step.fieldKey);
    }

    return;
  }

  if (step.kind === "branch") {
    if (step.condition.kind === "has_tag" && step.condition.tagId !== null) {
      refs.tagIds.add(step.condition.tagId);
    } else if (
      step.condition.kind === "field_value" &&
      step.condition.fieldKey !== null
    ) {
      refs.fieldKeys.add(step.condition.fieldKey);
    }
  }
};

/** Resource IDs and field keys referenced by an Automation definition for existence checks. */
export const collectAutomationReferences = (
  definition: AutomationDefinition
) => {
  const sendSteps: AutomationSendStep[] = [];

  const refs = {
    fieldKeys: new Set<string>(),
    listIds: new Set<string>(),
    providerConnectionIds: new Set<string>(),
    sendSteps,
    tagIds: new Set<string>(),
  };

  collectTriggerReferences(definition.trigger, refs);

  for (const step of definition.steps) {
    collectStepReferences(step, refs);
  }

  return {
    fieldKeys: [...refs.fieldKeys],
    listIds: [...refs.listIds],
    providerConnectionIds: [...refs.providerConnectionIds],
    sendSteps: refs.sendSteps,
    tagIds: [...refs.tagIds],
  };
};

const findUnresolvedTriggerReference = (trigger: AutomationTrigger) => {
  if (trigger.kind === "list_joined" && trigger.listId === null) {
    return "Choose a trigger list before publishing this automation.";
  }

  if (
    (trigger.kind === "tag_added" || trigger.kind === "tag_removed") &&
    trigger.tagId === null
  ) {
    return "Choose a trigger tag before publishing this automation.";
  }

  if (trigger.kind === "field_changed" && trigger.fieldKey === null) {
    return "Choose a trigger custom field before publishing this automation.";
  }

  return null;
};

const findUnresolvedStepReference = (step: AutomationStep) => {
  if (step.kind === "send" && step.fromEmail === null) {
    return `Choose a verified from address for send step "${step.id}" before publishing.`;
  }

  if (
    (step.kind === "add_to_list" || step.kind === "remove_from_list") &&
    step.listId === null
  ) {
    return `Choose a list for step "${step.id}" before publishing.`;
  }

  if (
    (step.kind === "add_tag" || step.kind === "remove_tag") &&
    step.tagId === null
  ) {
    return `Choose a tag for step "${step.id}" before publishing.`;
  }

  if (step.kind === "update_field" && step.fieldKey === null) {
    return `Choose a custom field for step "${step.id}" before publishing.`;
  }

  if (step.kind === "branch") {
    if (step.condition.kind === "has_tag" && step.condition.tagId === null) {
      return `Choose a tag for branch step "${step.id}" before publishing.`;
    }

    if (
      step.condition.kind === "field_value" &&
      step.condition.fieldKey === null
    ) {
      return `Choose a custom field for branch step "${step.id}" before publishing.`;
    }
  }

  return null;
};

/**
 * Returns a human-readable reason when an Automation draft still contains an
 * unresolved `null` trigger, list, tag, field, or sender reference (for
 * example after cloning across Organizations), or `null` when ready to publish.
 */
export const findUnresolvedAutomationReference = (
  definition: AutomationDefinition
) => {
  const triggerProblem = findUnresolvedTriggerReference(definition.trigger);

  if (triggerProblem !== null) {
    return triggerProblem;
  }

  for (const step of definition.steps) {
    const stepProblem = findUnresolvedStepReference(step);

    if (stepProblem !== null) {
      return stepProblem;
    }
  }

  return null;
};
