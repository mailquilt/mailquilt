import { Option, Schema, SchemaTransformation } from "effect";
import { HttpClientRequest } from "effect/http";

import {
  CampaignHtml,
  campaignHtmlBytes,
  CampaignPreheader,
  CampaignSubject,
} from "../campaigns/campaign-content.ts";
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
import {
  MAX_TEMPLATE_CONTENT_BYTES,
  MAX_TEMPLATE_TEXT_BYTES,
  TemplateDocument,
  templateContentBytes,
} from "../templates/template-content.ts";

const MAX_AUTOMATION_NAME_LENGTH = 100;

/** Maximum number of Steps allowed in a single Automation definition (ADR 0026). */
export const MAX_AUTOMATION_STEPS = 50;

/** Maximum HTML size (in JSON-encoded UTF-8 bytes) per Send Step (256 KiB). */
export { MAX_CAMPAIGN_HTML_BYTES as MAX_AUTOMATION_SEND_HTML_BYTES } from "../campaigns/campaign-content.ts";

/** Maximum concurrent active Runs per Contact per Automation under the `always` re-entry policy. */
export const MAX_CONCURRENT_RUNS_PER_CONTACT = 10;

/** Maximum chained Trigger propagation hops across Automations before stopping (ADR 0026). */
export const MAX_AUTOMATION_HOP_DEPTH = 5;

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

const parseCanonicalTriggerUrl = (input: string) => {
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

  return url.href;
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
    listId: ListIdSchema,
    reEntry: AutomationReEntryPolicySchema,
  }).annotate({ identifier: "ListJoinedTrigger" }),
  Schema.Struct({
    kind: Schema.Literal("tag_added"),
    reEntry: AutomationReEntryPolicySchema,
    tagId: TagIdSchema,
  }).annotate({ identifier: "TagAddedTrigger" }),
  Schema.Struct({
    kind: Schema.Literal("tag_removed"),
    reEntry: AutomationReEntryPolicySchema,
    tagId: TagIdSchema,
  }).annotate({ identifier: "TagRemovedTrigger" }),
  Schema.Struct({
    fieldKey: ContactFieldKey,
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

const WaitScheduleSchema = Schema.Union([
  Schema.Struct({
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
        (schedule) =>
          schedule.amount <= MAX_WAIT_DURATION_BY_UNIT[schedule.unit],
        {
          message: "Wait duration must be at most 365 days.",
        }
      )
    )
    .annotate({ identifier: "DurationWaitSchedule" }),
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
    tagId: TagIdSchema,
  }).annotate({ identifier: "HasTagBranchCondition" }),
  Schema.Struct({
    fieldKey: ContactFieldKey,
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

const sendStepBaseFields = {
  fromEmail: MailAddress,
  fromName: Schema.NullOr(SenderNameInput),
  html: CampaignHtml,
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

const hasValidSendStepSize = (step: {
  readonly document?: typeof TemplateDocument.Type | null | undefined;
  readonly html: string;
  readonly text: string | null;
}) => {
  if (step.document === undefined || step.document === null) {
    return true;
  }

  return (
    templateContentBytes({
      document: step.document,
      html: step.html,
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
  preheader: Schema.optionalKey(Schema.NullOr(CampaignPreheader)),
})
  .check(SEND_STEP_SIZE_FILTER)
  .annotate({ identifier: "AutomationSendStepDraft" });

const AutomationSendStepSchema = Schema.Struct({
  ...sendStepBaseFields,
  document: Schema.NullOr(TemplateDocument),
  preheader: Schema.NullOr(CampaignPreheader),
})
  .check(SEND_STEP_SIZE_FILTER)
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
  tagId: TagIdSchema,
}).annotate({ identifier: "AutomationAddTagStep" });

const AutomationRemoveTagStepSchema = Schema.Struct({
  id: StepIdSchema,
  kind: Schema.Literal("remove_tag"),
  nextStepId: Schema.NullOr(StepIdSchema),
  tagId: TagIdSchema,
}).annotate({ identifier: "AutomationRemoveTagStep" });

const AutomationUpdateFieldStepSchema = Schema.Struct({
  fieldKey: ContactFieldKey,
  id: StepIdSchema,
  kind: Schema.Literal("update_field"),
  nextStepId: Schema.NullOr(StepIdSchema),
  value: Schema.NullOr(FieldValueScalarSchema),
}).annotate({ identifier: "AutomationUpdateFieldStep" });

const AutomationExitStepSchema = Schema.Struct({
  id: StepIdSchema,
  kind: Schema.Literal("exit"),
}).annotate({ identifier: "AutomationExitStep" });

const AutomationStepDraftSchema = Schema.Union([
  AutomationSendStepDraftSchema,
  AutomationWaitStepSchema,
  AutomationBranchStepSchema,
  AutomationAddTagStepSchema,
  AutomationRemoveTagStepSchema,
  AutomationUpdateFieldStepSchema,
  AutomationExitStepSchema,
]).annotate({ identifier: "AutomationStepDraft" });

/** Any supported Step in an Automation flow (ADR 0026). */
export const AutomationStepSchema = Schema.Union([
  AutomationSendStepSchema,
  AutomationWaitStepSchema,
  AutomationBranchStepSchema,
  AutomationAddTagStepSchema,
  AutomationRemoveTagStepSchema,
  AutomationUpdateFieldStepSchema,
  AutomationExitStepSchema,
]).annotate({ identifier: "AutomationStep" });

export type AutomationStep = typeof AutomationStepSchema.Type;

const AutomationDefinitionDraftSchema = Schema.Struct({
  entryStepId: Schema.NullOr(StepIdSchema),
  steps: Schema.Array(AutomationStepDraftSchema).check(
    Schema.isMaxLength(MAX_AUTOMATION_STEPS, {
      message: `An automation may have at most ${MAX_AUTOMATION_STEPS} steps.`,
    })
  ),
  trigger: AutomationTriggerSchema,
}).annotate({ identifier: "AutomationDefinitionDraft" });

type AutomationDefinitionDraft = typeof AutomationDefinitionDraftSchema.Type;

/** The full flow definition (Trigger, entry Step, and acyclic Step graph). */
export const AutomationDefinitionSchema = Schema.Struct({
  entryStepId: Schema.NullOr(StepIdSchema),
  steps: Schema.Array(AutomationStepSchema).check(
    Schema.isMaxLength(MAX_AUTOMATION_STEPS, {
      message: `An automation may have at most ${MAX_AUTOMATION_STEPS} steps.`,
    })
  ),
  trigger: AutomationTriggerSchema,
}).annotate({ identifier: "AutomationDefinition" });

export type AutomationDefinition = typeof AutomationDefinitionSchema.Type;

/** Input payload for creating or updating an Automation draft. */
export const AutomationDraftSchema = Schema.Struct({
  definition: AutomationDefinitionDraftSchema,
  name: AutomationName,
  providerConnectionId: Schema.optionalKey(
    Schema.NullOr(ProviderConnectionIdSchema)
  ),
}).annotate({ identifier: "AutomationDraft" });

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

const validateBranchOperatorValue = (
  stepId: StepId,
  operator: BranchComparisonOperator,
  value: string | number | boolean | null
) => {
  if (operator === "is_set" || operator === "is_empty") {
    if (value !== null) {
      return `Branch step "${stepId}" must omit value (use null) for operator "${operator}".`;
    }

    return null;
  }

  if (value === null) {
    return `Branch step "${stepId}" requires a non-null value for operator "${operator}".`;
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

const validateBranchSteps = (
  steps: readonly AnyAutomationStep[],
  byId: ReadonlyMap<StepId, AnyAutomationStep>,
  edgesById: ReadonlyMap<StepId, readonly StepId[]>
) => {
  for (const step of steps) {
    if (step.kind !== "branch") {
      continue;
    }

    const { condition } = step;

    if (condition.kind === "clicked_step" || condition.kind === "opened_step") {
      const referenced = byId.get(condition.stepId);

      if (referenced === undefined) {
        return `Branch step "${step.id}" references unknown step "${condition.stepId}".`;
      }

      if (referenced.kind !== "send") {
        return `Branch step "${step.id}" must reference a send step, not "${referenced.kind}".`;
      }

      if (!isStrictlyReachable(condition.stepId, step.id, edgesById)) {
        return `Branch step "${step.id}" can only check an earlier send step ("${condition.stepId}" does not precede it).`;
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

  const branchError = validateBranchSteps(
    definition.steps,
    indexed.byId,
    edgeResult.edgesById
  );

  if (branchError !== null) {
    return { message: branchError, ok: false as const };
  }

  return { ok: true as const };
};

/** Resource IDs and field keys referenced by an Automation definition for existence checks. */
export const collectAutomationReferences = (
  definition: AutomationDefinition
) => {
  const listIds = new Set<string>();
  const tagIds = new Set<string>();
  const fieldKeys = new Set<string>();
  const providerConnectionIds = new Set<string>();
  const sendSteps: AutomationSendStep[] = [];

  if (definition.trigger.kind === "list_joined") {
    listIds.add(definition.trigger.listId);
  } else if (
    definition.trigger.kind === "tag_added" ||
    definition.trigger.kind === "tag_removed"
  ) {
    tagIds.add(definition.trigger.tagId);
  } else if (definition.trigger.kind === "field_changed") {
    fieldKeys.add(definition.trigger.fieldKey);
  }

  for (const step of definition.steps) {
    if (step.kind === "send") {
      sendSteps.push(step);

      if (step.providerConnectionId !== null) {
        providerConnectionIds.add(step.providerConnectionId);
      }
    } else if (step.kind === "add_tag" || step.kind === "remove_tag") {
      tagIds.add(step.tagId);
    } else if (step.kind === "update_field") {
      fieldKeys.add(step.fieldKey);
    } else if (step.kind === "branch") {
      if (step.condition.kind === "has_tag") {
        tagIds.add(step.condition.tagId);
      } else if (step.condition.kind === "field_value") {
        fieldKeys.add(step.condition.fieldKey);
      }
    }
  }

  return {
    fieldKeys: [...fieldKeys],
    listIds: [...listIds],
    providerConnectionIds: [...providerConnectionIds],
    sendSteps,
    tagIds: [...tagIds],
  };
};
