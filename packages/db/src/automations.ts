import { Automations, currentOrganizationId } from "@repo/core";
import type {
  AutomationTriggerSignal,
  EnrolledAutomationRun,
  LoadedAutomationRun,
  MutationStepOutcome,
  PublishAutomationResult,
  ResumedAutomationRun,
  SendStepClaimResult,
} from "@repo/core";
import type {
  AutomationDefinition,
  AutomationDraft,
  AutomationId,
  AutomationStep,
  AutomationTrigger,
  BranchComparisonOperator,
  OrganizationId,
  StepId,
  AutomationSimulationStep,
} from "@repo/domain";
import {
  Automation,
  AutomationArchived,
  AutomationDefinitionSchema,
  AutomationDraftSchema,
  AutomationIdSchema,
  AutomationInvalidDefinition,
  AutomationNotActive,
  AutomationNotDraft,
  AutomationNotFound,
  AutomationNotPaused,
  AutomationNotPublishable,
  AutomationRun,
  AutomationRunIdSchema,
  AutomationRunNotFound,
  AutomationRunPage,
  AutomationRunStatusSchema,
  AutomationRunStep,
  AutomationSimulationResult,
  AutomationStatusSchema,
  AutomationStepCount,
  AutomationStepSchema,
  AutomationSummary,
  AutomationTriggerContextSchema,
  AutomationTriggerSchema,
  AutomationVersion,
  AutomationVersionIdSchema,
  AutomationVersionNotFound,
  collectAutomationReferences,
  ContactFieldNotFound,
  ContactFieldTypeSchema,
  ContactIdSchema,
  ContactNotFound,
  ListNotFound,
  MAX_AUTOMATION_HOP_DEPTH,
  MAX_CONCURRENT_RUNS_PER_CONTACT,
  MAX_TAGS_PER_CONTACT,
  newAutomationId,
  newAutomationRunId,
  newAutomationVersionId,
  OrganizationSuspended,
  PostalAddressRequired,
  ProviderConnectionIdSchema,
  ProviderConnectionNotFound,
  StepIdSchema,
  TagNotFound,
  TrackingDomainRequired,
  validateAutomationDefinition,
  validateContactFieldValue,
} from "@repo/domain";
import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import {
  Cause,
  DateTime,
  Duration,
  Effect,
  Layer,
  Option,
  pipe,
  Schedule,
  Schema,
  Semaphore,
} from "effect";
import { SecureRandom } from "effect/crypto";

import {
  extractContactFieldValue,
  groupContactFieldValuesByContact,
  toContactFieldValueRow,
} from "./contact-field-values.ts";
import { Database } from "./database.ts";
import { newestFirstPage } from "./newest-first-page.ts";
import {
  automationRuns,
  automationRunSteps,
  automations,
  automationStepCounts,
  automationVersions,
  contactEvents,
  contactFields,
  contactFieldValues,
  contacts,
  contactTags,
  lists,
  organizations,
  providerConnections,
  subscriptions,
  suppressions,
  tags,
} from "./schema.ts";
import { suppressAddressForFeedback } from "./suppression-rules.ts";

const decodeAutomation = Schema.decodeUnknownEffect(Automation);

const decodeAutomationSummary = Schema.decodeUnknownEffect(AutomationSummary);

const decodeAutomationVersion = Schema.decodeUnknownEffect(AutomationVersion);

const decodeAutomationTrigger = Schema.decodeUnknownEffect(
  AutomationTriggerSchema
);

const decodeAutomationSteps = Schema.decodeUnknownEffect(
  AutomationDraftSchema.fields.definition.fields.steps
);

const decodeNormalizedSteps = Schema.decodeUnknownEffect(
  Schema.Array(AutomationStepSchema)
);

const decodeAutomationRun = Schema.decodeUnknownEffect(AutomationRun);

const decodeAutomationRunPage = Schema.decodeUnknownEffect(AutomationRunPage);

const decodeAutomationRunSteps = Schema.decodeUnknownEffect(
  Schema.Array(AutomationRunStep)
);

const decodeAutomationStepCounts = Schema.decodeUnknownEffect(
  Schema.Array(AutomationStepCount)
);

const decodeAutomationSimulationResult = Schema.decodeUnknownEffect(
  AutomationSimulationResult
);

const decodeAutomationDefinition = Schema.decodeUnknownEffect(
  AutomationDraftSchema.fields.definition
);

const decodeNormalizedDefinition = Schema.decodeUnknownEffect(
  AutomationDefinitionSchema
);

const decodeAutomationStatus = Schema.decodeUnknownEffect(
  AutomationStatusSchema
);

const decodeAutomationRunStatus = Schema.decodeUnknownEffect(
  AutomationRunStatusSchema
);

const decodeAutomationTriggerContext = Schema.decodeUnknownEffect(
  AutomationTriggerContextSchema
);

const decodeContactFieldType = Schema.decodeUnknownEffect(
  ContactFieldTypeSchema
);

const isString = Schema.is(Schema.String);
const isNumber = Schema.is(Schema.Number);

const normalizeDraftSteps = (steps: AutomationDraft["definition"]["steps"]) =>
  steps.map((step) =>
    step.kind === "send" ? { ...step, document: step.document ?? null } : step
  ) satisfies AutomationStep[];

const normalizeDraftDefinition = (definition: AutomationDraft["definition"]) =>
  ({
    ...definition,
    steps: normalizeDraftSteps(definition.steps),
  }) satisfies AutomationDefinition;

const toNullableUtc = (date: Date | null) =>
  date === null ? null : DateTime.fromDateUnsafe(date);

const escapeLike = (input: string) =>
  input.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");

type ScalarValue = string | number | boolean | null | undefined;

const equalScalars = (left: ScalarValue, right: ScalarValue) => {
  if (isString(left) && isString(right)) {
    return left.toLowerCase() === right.toLowerCase();
  }

  return left === right;
};

const compareOrdered = (
  actual: string | number | boolean,
  operator: "gt" | "gte" | "lt" | "lte",
  expected: string | number | boolean
) => {
  if (isNumber(actual) && isNumber(expected)) {
    if (operator === "gt") {
      return actual > expected;
    }

    if (operator === "gte") {
      return actual >= expected;
    }

    if (operator === "lt") {
      return actual < expected;
    }

    return actual <= expected;
  }

  const left = String(actual);
  const right = String(expected);

  if (operator === "gt") {
    return left > right;
  }

  if (operator === "gte") {
    return left >= right;
  }

  if (operator === "lt") {
    return left < right;
  }

  return left <= right;
};

const compareScalar = (
  actual: ScalarValue,
  operator: BranchComparisonOperator,
  expected: string | number | boolean | null
) => {
  if (operator === "is_set") {
    return actual !== null && actual !== undefined && actual !== "";
  }

  if (operator === "is_empty") {
    return actual === null || actual === undefined || actual === "";
  }

  if (actual === null || actual === undefined || expected === null) {
    return false;
  }

  if (operator === "eq") {
    return equalScalars(actual, expected);
  }

  if (operator === "neq") {
    return !equalScalars(actual, expected);
  }

  if (operator === "contains") {
    return String(actual)
      .toLowerCase()
      .includes(String(expected).toLowerCase());
  }

  return compareOrdered(actual, operator, expected);
};

interface SimulationNames {
  readonly lists: ReadonlyMap<string, string>;
  readonly tags: ReadonlyMap<string, string>;
}

interface SimulationState {
  readonly eventName: string | null;
  readonly eventProperties: Readonly<
    Record<string, string | number | boolean | null>
  > | null;
  readonly fields: Map<string, ScalarValue>;
  readonly tagIds: Set<string>;
}

const formatWaitDuration = (
  schedule: Extract<AutomationStep, { readonly kind: "wait" }>["schedule"]
) => {
  if (schedule.kind === "until") {
    return `Pauses until ${DateTime.formatIso(schedule.until)}.`;
  }

  const unitLabel =
    schedule.amount === 1 ? schedule.unit.slice(0, -1) : schedule.unit;

  return `Pauses for ${schedule.amount} ${unitLabel}.`;
};

const describeTrigger = (
  trigger: AutomationTrigger,
  names: SimulationNames
) => {
  if (trigger.kind === "list_joined") {
    const listName = names.lists.get(trigger.listId) ?? trigger.listId;

    return `Triggers when a contact joins list "${listName}".`;
  }

  if (trigger.kind === "tag_added") {
    const tagName = names.tags.get(trigger.tagId) ?? trigger.tagId;

    return `Triggers when tag "${tagName}" is added.`;
  }

  if (trigger.kind === "tag_removed") {
    const tagName = names.tags.get(trigger.tagId) ?? trigger.tagId;

    return `Triggers when tag "${tagName}" is removed.`;
  }

  if (trigger.kind === "field_changed") {
    return trigger.value === null
      ? `Triggers when field "${trigger.fieldKey}" changes.`
      : `Triggers when field "${trigger.fieldKey}" changes to "${String(trigger.value)}".`;
  }

  if (trigger.kind === "event_recorded") {
    return `Triggers when event "${trigger.eventName}" is recorded.`;
  }

  if (trigger.kind === "link_clicked") {
    return trigger.url === null
      ? "Triggers when any link is clicked."
      : `Triggers when link "${trigger.url}" is clicked.`;
  }

  return trigger.excludeMachineOpens
    ? "Triggers when an email is opened (excluding machine opens)."
    : "Triggers when an email is opened.";
};

const evaluateSimulationBranch = (
  condition: Extract<AutomationStep, { readonly kind: "branch" }>["condition"],
  names: SimulationNames,
  state: SimulationState
) => {
  if (condition.kind === "clicked_step" || condition.kind === "opened_step") {
    return {
      detail:
        "No prior send exists in a dry run, so opens and clicks evaluate to No.",
      matched: false,
    };
  }

  if (condition.kind === "has_tag") {
    const matched = state.tagIds.has(condition.tagId);
    const tagName = names.tags.get(condition.tagId) ?? condition.tagId;

    return {
      detail: matched
        ? `Contact has tag "${tagName}".`
        : `Contact does not have tag "${tagName}".`,
      matched,
    };
  }

  if (condition.kind === "field_value") {
    const actual = state.fields.get(condition.fieldKey) ?? null;
    const matched = compareScalar(actual, condition.operator, condition.value);

    const actualText =
      actual === null || actual === undefined ? "empty" : `"${String(actual)}"`;

    if (condition.operator === "is_set" || condition.operator === "is_empty") {
      return {
        detail: `Field "${condition.fieldKey}" is ${actualText} (${condition.operator} → ${matched ? "Yes" : "No"}).`,
        matched,
      };
    }

    return {
      detail: `Field "${condition.fieldKey}" is ${actualText} (${condition.operator} "${String(condition.value)}" → ${matched ? "Yes" : "No"}).`,
      matched,
    };
  }

  if (state.eventProperties === null) {
    const eventLabel =
      state.eventName === null ? "matching event" : `"${state.eventName}"`;

    return {
      detail: `No recorded ${eventLabel} found for this contact, so "${condition.propertyKey}" evaluates to No.`,
      matched: false,
    };
  }

  const actual = Object.hasOwn(state.eventProperties, condition.propertyKey)
    ? state.eventProperties[condition.propertyKey]
    : undefined;

  const matched = compareScalar(actual, condition.operator, condition.value);

  const actualText =
    actual === null || actual === undefined ? "empty" : `"${String(actual)}"`;

  return {
    detail: `Event property "${condition.propertyKey}" is ${actualText} (${condition.operator} → ${matched ? "Yes" : "No"}).`,
    matched,
  };
};

const evaluateSimulationConsent = (input: {
  readonly listNames: ReadonlyMap<string, string>;
  readonly optedOutAt: Date | null;
  readonly subscribedListIds: ReadonlySet<string>;
  readonly suppressedReason: string | null;
  readonly totalSubscriptions: number;
  readonly trigger: AutomationTrigger;
}) => {
  if (input.optedOutAt !== null) {
    return {
      blockedReason: "Contact has opted out of all email.",
      hasSendConsent: false,
      sendConsentDetail: "Skipped because contact has opted out of all email.",
    };
  }

  if (input.suppressedReason !== null) {
    return {
      blockedReason: `Contact is suppressed (${input.suppressedReason}).`,
      hasSendConsent: false,
      sendConsentDetail: `Skipped because contact is suppressed (${input.suppressedReason}).`,
    };
  }

  if (input.trigger.kind === "list_joined") {
    const subscribed = input.subscribedListIds.has(input.trigger.listId);

    const listName =
      input.listNames.get(input.trigger.listId) ?? input.trigger.listId;

    return {
      blockedReason: null,
      hasSendConsent: subscribed,
      sendConsentDetail: subscribed
        ? ""
        : `Skipped because contact is not actively subscribed to list "${listName}".`,
    };
  }

  if (input.subscribedListIds.size >= 1) {
    return {
      blockedReason: null,
      hasSendConsent: true,
      sendConsentDetail: "",
    };
  }

  const eventOnlyAllowed =
    input.trigger.kind === "event_recorded" && input.totalSubscriptions === 0;

  return {
    blockedReason: null,
    hasSendConsent: eventOnlyAllowed,
    sendConsentDetail: eventOnlyAllowed
      ? ""
      : "Skipped because contact has no active list subscription.",
  };
};

const traceSimulationSteps = (input: {
  readonly blockedReason: string | null;
  readonly definition: AutomationDefinition;
  readonly hasSendConsent: boolean;
  readonly names: SimulationNames;
  readonly sendConsentDetail: string;
  readonly state: SimulationState;
}) => {
  const traced: (typeof AutomationSimulationStep.Type)[] = [];
  const triggerDetail = describeTrigger(input.definition.trigger, input.names);

  if (input.blockedReason === null) {
    traced.push({
      detail: triggerDetail,
      kind: "trigger",
      outcome: "enters",
      stepId: null,
      title: "Trigger",
    });
  } else {
    traced.push({
      detail: `${triggerDetail} Send steps would be skipped: ${input.blockedReason}`,
      kind: "trigger",
      outcome: "stopped",
      stepId: null,
      title: "Trigger",
    });
  }

  const stepsById = new Map(
    input.definition.steps.map((step) => [step.id, step])
  );

  const visited = new Set<StepId>();
  let currentId: StepId | null = input.definition.entryStepId;

  while (currentId !== null && !visited.has(currentId)) {
    visited.add(currentId);

    const step = stepsById.get(currentId);

    if (step === undefined) {
      break;
    }

    if (step.kind === "send") {
      if (input.blockedReason !== null || !input.hasSendConsent) {
        traced.push({
          detail: input.sendConsentDetail,
          kind: "send",
          outcome: "skipped",
          stepId: step.id,
          title: "Send email",
        });
      } else {
        traced.push({
          detail: `"${step.subject}" from ${step.fromEmail}`,
          kind: "send",
          outcome: "would-send",
          stepId: step.id,
          title: "Send email",
        });
      }

      currentId = step.nextStepId;
      continue;
    }

    if (step.kind === "wait") {
      traced.push({
        detail: formatWaitDuration(step.schedule),
        kind: "wait",
        outcome: "waiting",
        stepId: step.id,
        title: "Wait",
      });

      currentId = step.nextStepId;
      continue;
    }

    if (step.kind === "branch") {
      const result = evaluateSimulationBranch(
        step.condition,
        input.names,
        input.state
      );

      traced.push({
        detail: result.detail,
        kind: "branch",
        outcome: result.matched ? "yes-branch" : "no-branch",
        stepId: step.id,
        title: "Condition",
      });

      currentId = result.matched ? step.yesStepId : step.noStepId;
      continue;
    }

    if (step.kind === "add_tag") {
      const tagName = input.names.tags.get(step.tagId) ?? step.tagId;

      input.state.tagIds.add(step.tagId);
      traced.push({
        detail: `Would add tag "${tagName}".`,
        kind: "add_tag",
        outcome: "would-apply",
        stepId: step.id,
        title: "Add tag",
      });

      currentId = step.nextStepId;
      continue;
    }

    if (step.kind === "remove_tag") {
      const tagName = input.names.tags.get(step.tagId) ?? step.tagId;

      input.state.tagIds.delete(step.tagId);
      traced.push({
        detail: `Would remove tag "${tagName}".`,
        kind: "remove_tag",
        outcome: "would-apply",
        stepId: step.id,
        title: "Remove tag",
      });

      currentId = step.nextStepId;
      continue;
    }

    if (step.kind === "update_field") {
      input.state.fields.set(step.fieldKey, step.value);
      traced.push({
        detail:
          step.value === null
            ? `Would clear field "${step.fieldKey}".`
            : `Would set "${step.fieldKey}" to "${String(step.value)}".`,
        kind: "update_field",
        outcome: "would-apply",
        stepId: step.id,
        title: "Update field",
      });

      currentId = step.nextStepId;
      continue;
    }

    traced.push({
      detail: "Ends this automation run.",
      kind: "exit",
      outcome: "exits",
      stepId: step.id,
      title: "Exit",
    });

    break;
  }

  return traced;
};

const matchesFieldChanged = (
  trigger: Extract<AutomationTrigger, { readonly kind: "field_changed" }>,
  signal: Extract<AutomationTriggerSignal, { readonly kind: "field_changed" }>
) => {
  if (trigger.fieldKey !== signal.fieldKey) {
    return false;
  }

  if (trigger.value === null) {
    return true;
  }

  return equalScalars(trigger.value, signal.value);
};

const matchesTrigger = (
  trigger: AutomationTrigger,
  signal: AutomationTriggerSignal
) => {
  if (trigger.kind === "list_joined" && signal.kind === "list_joined") {
    return trigger.listId === signal.listId;
  }

  if (
    (trigger.kind === "tag_added" && signal.kind === "tag_added") ||
    (trigger.kind === "tag_removed" && signal.kind === "tag_removed")
  ) {
    return trigger.tagId === signal.tagId;
  }

  if (trigger.kind === "field_changed" && signal.kind === "field_changed") {
    return matchesFieldChanged(trigger, signal);
  }

  if (trigger.kind === "event_recorded" && signal.kind === "event_recorded") {
    return trigger.eventName === signal.eventName;
  }

  if (trigger.kind === "link_clicked" && signal.kind === "link_clicked") {
    return trigger.url === null || trigger.url === signal.url;
  }

  if (trigger.kind === "email_opened" && signal.kind === "email_opened") {
    return !trigger.excludeMachineOpens || !signal.likelyMachineOpen;
  }

  return false;
};

const triggerContextOf = (signal: AutomationTriggerSignal) => {
  if (signal.kind === "list_joined") {
    return { kind: signal.kind, listId: signal.listId };
  }

  if (signal.kind === "tag_added" || signal.kind === "tag_removed") {
    return { kind: signal.kind, tagId: signal.tagId };
  }

  if (signal.kind === "field_changed") {
    return {
      fieldKey: signal.fieldKey,
      fieldValue: signal.value,
      kind: signal.kind,
    };
  }

  if (signal.kind === "event_recorded") {
    return {
      eventId: signal.eventId,
      eventName: signal.eventName,
      eventProperties: signal.eventProperties,
      kind: signal.kind,
    };
  }

  if (signal.kind === "link_clicked") {
    return { kind: signal.kind, url: signal.url };
  }

  return {
    kind: signal.kind,
    likelyMachineOpen: signal.likelyMachineOpen,
  };
};

const STALE_SEND_CLAIM_MS = 120_000;

const validatePublishDraftForOrg = (
  draft: AutomationDefinition,
  org: {
    readonly postalAddress: string | null;
    readonly trackingDomain: string | null;
    readonly trackingDomainVerifiedAt: Date | null;
  },
  options: {
    readonly checkedFromDomains: readonly string[];
    readonly hosted: boolean;
  }
) =>
  Effect.gen(function* checkPublishDraft() {
    const validation = validateAutomationDefinition(draft, {
      requireSteps: true,
    });

    if (!validation.ok) {
      if (draft.steps.length === 0) {
        return yield* new AutomationNotPublishable({
          message: validation.message,
        });
      }

      return yield* new AutomationInvalidDefinition({
        message: validation.message,
      });
    }

    if (draft.entryStepId === null) {
      return yield* new AutomationNotPublishable({
        message: "Choose an entry step before publishing this automation.",
      });
    }

    const sendSteps = draft.steps.filter((step) => step.kind === "send");
    const checkedDomains = new Set(options.checkedFromDomains);

    for (const step of sendSteps) {
      const domain = step.fromEmail
        .slice(step.fromEmail.lastIndexOf("@") + 1)
        .toLowerCase();

      if (!checkedDomains.has(domain)) {
        return { _tag: "draft_changed" as const };
      }
    }

    if (sendSteps.length > 0 && org.postalAddress === null) {
      return yield* new PostalAddressRequired();
    }

    const anyTracking = sendSteps.some(
      (step) => step.trackOpens || step.trackClicks
    );

    if (
      options.hosted &&
      anyTracking &&
      (org.trackingDomain === null || org.trackingDomainVerifiedAt === null)
    ) {
      return yield* new TrackingDomainRequired();
    }

    return { _tag: "ok" as const, entryStepId: draft.entryStepId };
  });

const persistPublishedVersion = (
  db: EffectPgDatabase,
  input: {
    readonly automationId: AutomationId;
    readonly draft: AutomationDefinition;
    readonly entryStepId: StepId;
    readonly organization: OrganizationId;
    readonly versionId: string;
  }
) =>
  Effect.gen(function* writePublishedVersion() {
    const { rows: maxRows } = yield* db
      .execute<{ readonly max_version: number }>(sql`
        select coalesce(max(version_number), 0)::int as max_version
        from automation_versions
        where organization_id = ${input.organization}
          and automation_id = ${input.automationId}
      `)
      .pipe(Effect.orDie);

    const versionNumber = (maxRows[0]?.max_version ?? 0) + 1;

    yield* db
      .insert(automationVersions)
      .values({
        automationId: input.automationId,
        entryStepId: input.entryStepId,
        id: input.versionId,
        organizationId: input.organization,
        steps: input.draft.steps,
        trigger: input.draft.trigger,
        versionNumber,
      })
      .pipe(Effect.orDie);

    if (input.draft.steps.length > 0) {
      yield* db
        .insert(automationStepCounts)
        .values(
          input.draft.steps.map((step) => ({
            automationId: input.automationId,
            entered: 0,
            exited: 0,
            failed: 0,
            organizationId: input.organization,
            sent: 0,
            stepId: step.id,
            versionId: input.versionId,
            waiting: 0,
          }))
        )
        .pipe(Effect.orDie);
    }

    yield* db
      .update(automations)
      .set({
        publishedVersionId: input.versionId,
        status: "active",
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(automations.organizationId, input.organization),
          eq(automations.id, input.automationId)
        )
      )
      .pipe(Effect.orDie);
  });

const verifyReferences = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  definition: AutomationDefinition,
  automationProviderConnectionId: string | null,
  requireSendProvider: boolean
) =>
  Effect.gen(function* checkAutomationRefs() {
    const refs = collectAutomationReferences(definition);

    if (refs.listIds.length > 0) {
      const sortedListIds = [...refs.listIds].toSorted();

      const foundLists = yield* db
        .select({ id: lists.id })
        .from(lists)
        .where(
          and(
            eq(lists.organizationId, organization),
            inArray(lists.id, sortedListIds)
          )
        )
        .orderBy(asc(lists.id))
        .for("key share")
        .pipe(Effect.orDie);

      if (foundLists.length !== sortedListIds.length) {
        return yield* new ListNotFound();
      }
    }

    if (refs.tagIds.length > 0) {
      const sortedTagIds = [...refs.tagIds].toSorted();

      const foundTags = yield* db
        .select({ id: tags.id })
        .from(tags)
        .where(
          and(
            eq(tags.organizationId, organization),
            inArray(tags.id, sortedTagIds)
          )
        )
        .orderBy(asc(tags.id))
        .for("key share")
        .pipe(Effect.orDie);

      if (foundTags.length !== sortedTagIds.length) {
        return yield* new TagNotFound();
      }
    }

    if (refs.fieldKeys.length > 0) {
      const sortedFieldKeys = [...refs.fieldKeys].toSorted();

      const foundFields = yield* db
        .select({ key: contactFields.key })
        .from(contactFields)
        .where(
          and(
            eq(contactFields.organizationId, organization),
            inArray(contactFields.key, sortedFieldKeys)
          )
        )
        .orderBy(asc(contactFields.key))
        .for("key share")
        .pipe(Effect.orDie);

      if (foundFields.length !== sortedFieldKeys.length) {
        return yield* new ContactFieldNotFound();
      }
    }

    const connectionIds = new Set(refs.providerConnectionIds);

    if (automationProviderConnectionId !== null) {
      connectionIds.add(automationProviderConnectionId);
    }

    if (connectionIds.size > 0) {
      const idArray = [...connectionIds].toSorted();

      const foundConnections = yield* db
        .select({ id: providerConnections.id })
        .from(providerConnections)
        .where(
          and(
            eq(providerConnections.organizationId, organization),
            inArray(providerConnections.id, idArray)
          )
        )
        .orderBy(asc(providerConnections.id))
        .for("key share")
        .pipe(Effect.orDie);

      if (foundConnections.length !== idArray.length) {
        return yield* new ProviderConnectionNotFound();
      }
    }

    if (requireSendProvider && refs.sendSteps.length > 0) {
      const needsDefault = refs.sendSteps.some(
        (step) =>
          step.providerConnectionId === null &&
          automationProviderConnectionId === null
      );

      if (needsDefault) {
        const [defaultConnection] = yield* db
          .select({ id: providerConnections.id })
          .from(providerConnections)
          .where(
            and(
              eq(providerConnections.organizationId, organization),
              eq(providerConnections.defaultForCampaigns, true)
            )
          )
          .pipe(Effect.orDie);

        if (defaultConnection === undefined) {
          return yield* new ProviderConnectionNotFound();
        }
      }
    }
  });

const loadAutomationById = (
  db: EffectPgDatabase,
  organization: OrganizationId,
  id: AutomationId
) =>
  Effect.gen(function* loadAutomation() {
    const [row] = yield* db
      .select({
        createdAt: automations.createdAt,
        draftDefinition: automations.draftDefinition,
        id: automations.id,
        name: automations.name,
        providerConnectionId: automations.providerConnectionId,
        publishedVersionId: automations.publishedVersionId,
        status: automations.status,
        updatedAt: automations.updatedAt,
      })
      .from(automations)
      .where(
        and(
          eq(automations.organizationId, organization),
          eq(automations.id, id)
        )
      )
      .pipe(Effect.orDie);

    if (row === undefined) {
      return yield* new AutomationNotFound();
    }

    let publishedVersion = null;

    if (row.publishedVersionId !== null) {
      const [ver] = yield* db
        .select({
          automationId: automationVersions.automationId,
          createdAt: automationVersions.createdAt,
          entryStepId: automationVersions.entryStepId,
          id: automationVersions.id,
          steps: automationVersions.steps,
          trigger: automationVersions.trigger,
          versionNumber: automationVersions.versionNumber,
        })
        .from(automationVersions)
        .where(
          and(
            eq(automationVersions.organizationId, organization),
            eq(automationVersions.id, row.publishedVersionId)
          )
        )
        .pipe(Effect.orDie);

      if (ver !== undefined) {
        const versionSteps = yield* decodeAutomationSteps(ver.steps).pipe(
          Effect.map(normalizeDraftSteps),
          Effect.orDie
        );

        publishedVersion = yield* decodeAutomationVersion({
          automationId: ver.automationId,
          createdAt: DateTime.fromDateUnsafe(ver.createdAt),
          entryStepId: ver.entryStepId,
          id: ver.id,
          steps: versionSteps,
          trigger: ver.trigger,
          versionNumber: ver.versionNumber,
        }).pipe(Effect.orDie);
      }
    }

    const draftDefinition = yield* decodeAutomationDefinition(
      row.draftDefinition
    ).pipe(Effect.map(normalizeDraftDefinition), Effect.orDie);

    return yield* decodeAutomation({
      createdAt: DateTime.fromDateUnsafe(row.createdAt),
      draftDefinition,
      id: row.id,
      name: row.name,
      providerConnectionId: row.providerConnectionId,
      publishedVersion,
      publishedVersionId: row.publishedVersionId,
      status: row.status,
      updatedAt: DateTime.fromDateUnsafe(row.updatedAt),
    }).pipe(Effect.orDie);
  });

interface StepCountDelta {
  readonly automationId: AutomationId;
  readonly enteredDelta?: number;
  readonly exitedDelta?: number;
  readonly failedDelta?: number;
  readonly organizationId: OrganizationId;
  readonly sentDelta?: number;
  readonly stepId: StepId;
  readonly versionId: string;
  readonly waitingDelta?: number;
}

interface PendingStepCountEntry {
  readonly automationId: AutomationId;
  entered: number;
  exited: number;
  failed: number;
  readonly organizationId: OrganizationId;
  sent: number;
  readonly stepId: StepId;
  readonly versionId: string;
  waiting: number;
}

const DEFAULT_STEP_COUNT_FLUSH_INTERVAL = Duration.millis(500);

const STEP_COUNT_SHUTDOWN_FLUSH_TIMEOUT = Duration.seconds(5);

const MAX_PENDING_STEP_COUNT_ENTRIES = 50_000;

const STEP_COUNT_FLUSH_CHUNK_SIZE = 500;

const compareAscii = (a: string, b: string) => {
  if (a < b) {
    return -1;
  }

  return a > b ? 1 : 0;
};

const stepCountKeyOf = (
  organizationId: string,
  versionId: string,
  stepId: string
) => `${organizationId}\0${versionId}\0${stepId}`;

const upsertStepCount = (db: EffectPgDatabase, input: StepCountDelta) => {
  const entered = input.enteredDelta ?? 0;
  const waiting = input.waitingDelta ?? 0;
  const sent = input.sentDelta ?? 0;
  const failed = input.failedDelta ?? 0;
  const exited = input.exitedDelta ?? 0;

  return db
    .execute(sql`
      insert into automation_step_counts (
        organization_id,
        automation_id,
        version_id,
        step_id,
        entered,
        waiting,
        sent,
        failed,
        exited
      )
      values (
        ${input.organizationId},
        ${input.automationId},
        ${input.versionId},
        ${input.stepId},
        greatest(${entered}, 0),
        greatest(${waiting}, 0),
        greatest(${sent}, 0),
        greatest(${failed}, 0),
        greatest(${exited}, 0)
      )
      on conflict (organization_id, version_id, step_id) do update
        set entered = greatest(automation_step_counts.entered + ${entered}, 0),
          waiting = greatest(automation_step_counts.waiting + ${waiting}, 0),
          sent = greatest(automation_step_counts.sent + ${sent}, 0),
          failed = greatest(automation_step_counts.failed + ${failed}, 0),
          exited = greatest(automation_step_counts.exited + ${exited}, 0),
          updated_at = now()
    `)
    .pipe(Effect.orDie);
};

const advanceRunCursor = (
  db: EffectPgDatabase,
  organizationId: OrganizationId,
  runId: string,
  nextStepId: StepId | null
) => {
  if (nextStepId === null) {
    return db
      .execute(sql`
        update automation_runs
        set status = 'completed',
          current_step_id = null,
          wake_at = null,
          completed_at = now(),
          updated_at = now()
        where organization_id = ${organizationId}
          and id = ${runId}
      `)
      .pipe(Effect.orDie);
  }

  return db
    .execute(sql`
      update automation_runs
      set status = 'running',
        current_step_id = ${nextStepId},
        wake_at = null,
        updated_at = now()
      where organization_id = ${organizationId}
        and id = ${runId}
    `)
    .pipe(Effect.orDie);
};

interface ActiveAutomationRow {
  readonly automation_id: string;
  readonly entry_step_id: string;
  readonly trigger: unknown;
  readonly version_id: string;
}

interface LoadedRunRow {
  readonly automation_id: string;
  readonly automation_provider_connection_id: string | null;
  readonly automation_status: string;
  readonly contact_id: string;
  readonly current_step_id: string | null;
  readonly hop_depth: number;
  readonly organization_name: string;
  readonly postal_address: string | null;
  readonly run_id: string;
  readonly status: string;
  readonly tracking_domain: string | null;
  readonly trigger_context: unknown;
  readonly version_id: string;
  readonly wake_at: Date | null;
}

const MAX_VERSION_CACHE_SIZE = 256;

interface CachedAutomationVersion {
  readonly steps: readonly AutomationStep[];
  readonly trigger: AutomationTrigger;
}

interface ClaimSendSnapshot {
  readonly automation_status: string | null;
  readonly contact_email: string | null;
  readonly contact_id: string | null;
  readonly contact_opted_out_at: Date | null;
  readonly existing_step_executed_at: Date | null;
  readonly existing_step_status: string | null;
  readonly has_trigger_list_sub: boolean;
  readonly is_suppressed: boolean;
  readonly org_name: string;
  readonly org_postal_address: string | null;
  readonly org_suspended_at: Date | null;
  readonly org_tracking_domain: string | null;
  readonly org_tracking_domain_verified_at: Date | null;
  readonly run_current_step_id: string | null;
  readonly run_status: string | null;
  readonly subscribed_count: number;
  readonly total_sub_count: number;
}

const isSendStepConsented = (
  snapshot: ClaimSendSnapshot,
  trigger: AutomationTrigger
) => {
  if (snapshot.contact_opted_out_at !== null || snapshot.is_suppressed) {
    return false;
  }

  if (trigger.kind === "list_joined") {
    return snapshot.has_trigger_list_sub;
  }

  if (snapshot.subscribed_count >= 1) {
    return true;
  }

  return trigger.kind === "event_recorded" && snapshot.total_sub_count === 0;
};

const evaluateClaimSendSnapshot = (
  snapshot: ClaimSendSnapshot | undefined,
  stepId: StepId,
  trigger: AutomationTrigger,
  nowMs: number
) => {
  if (snapshot === undefined || snapshot.org_suspended_at !== null) {
    return { _tag: "return", result: { _tag: "suspended" } as const } as const;
  }

  if (
    snapshot.run_status !== "running" ||
    snapshot.automation_status !== "active" ||
    snapshot.run_current_step_id !== stepId
  ) {
    return {
      _tag: "return",
      result: { _tag: "not_runnable" } as const,
    } as const;
  }

  if (
    snapshot.existing_step_status === "completed" ||
    snapshot.existing_step_status === "skipped"
  ) {
    return {
      _tag: "return",
      result: { _tag: "already_executed" } as const,
    } as const;
  }

  if (snapshot.existing_step_status === "failed") {
    return {
      _tag: "return",
      result: { _tag: "not_runnable" } as const,
    } as const;
  }

  if (snapshot.existing_step_status !== null) {
    const isStale =
      snapshot.existing_step_executed_at !== null &&
      nowMs - snapshot.existing_step_executed_at.getTime() >
        STALE_SEND_CLAIM_MS;

    return isStale
      ? ({ _tag: "fail_stale" } as const)
      : ({ _tag: "return", result: { _tag: "in_flight" } as const } as const);
  }

  if (snapshot.contact_id === null || snapshot.contact_email === null) {
    return {
      _tag: "return",
      result: { _tag: "not_runnable" } as const,
    } as const;
  }

  if (!isSendStepConsented(snapshot, trigger)) {
    return { _tag: "block_consent" } as const;
  }

  return {
    _tag: "proceed",
    contactEmail: snapshot.contact_email,
    snapshot,
  } as const;
};

/**
 * Builds the Core Automations Postgres repository, scoped to
 * `CurrentOrganization` (ADR 0007, ADR 0026). When `coalesceStepCounts` is
 * enabled, hot-row `automation_step_counts` increments are coalesced in memory
 * and flushed every 500ms (and on shutdown) in deterministic ascending PK order.
 */
export const makeAutomationsLive = (config?: {
  readonly coalesceStepCounts?: boolean | undefined;
  readonly flushInterval?: Duration.Duration | undefined;
}) => {
  const coalesceStepCounts = config?.coalesceStepCounts ?? false;

  const flushInterval =
    config?.flushInterval ?? DEFAULT_STEP_COUNT_FLUSH_INTERVAL;

  return Layer.effect(
    Automations,
    Effect.gen(function* automationsRepository() {
      const db = yield* Database;
      const random = yield* SecureRandom.SecureRandom;

      const withRandom = Effect.provideService(
        SecureRandom.SecureRandom,
        random
      );

      // WARNING: published `automation_versions` rows are immutable (ADR 0026), so caching their decoded `(trigger, steps)` avoids repeating Effect Schema decoding on every step of every Run.
      const decodedVersions = new Map<string, CachedAutomationVersion>();
      const pendingStepCounts = new Map<string, PendingStepCountEntry>();
      const flushSemaphore = Semaphore.makeUnsafe(1);

      const addPendingEntry = (delta: StepCountDelta) => {
        const key = stepCountKeyOf(
          delta.organizationId,
          delta.versionId,
          delta.stepId
        );

        const existing = pendingStepCounts.get(key);

        if (existing === undefined) {
          pendingStepCounts.set(key, {
            automationId: delta.automationId,
            entered: delta.enteredDelta ?? 0,
            exited: delta.exitedDelta ?? 0,
            failed: delta.failedDelta ?? 0,
            organizationId: delta.organizationId,
            sent: delta.sentDelta ?? 0,
            stepId: delta.stepId,
            versionId: delta.versionId,
            waiting: delta.waitingDelta ?? 0,
          });

          return;
        }

        existing.entered += delta.enteredDelta ?? 0;
        existing.waiting += delta.waitingDelta ?? 0;
        existing.sent += delta.sentDelta ?? 0;
        existing.failed += delta.failedDelta ?? 0;
        existing.exited += delta.exitedDelta ?? 0;
      };

      const requeueStepCountChunk = (
        chunk: readonly PendingStepCountEntry[]
      ) => {
        for (const entry of chunk) {
          const key = stepCountKeyOf(
            entry.organizationId,
            entry.versionId,
            entry.stepId
          );

          const existing = pendingStepCounts.get(key);

          if (existing !== undefined) {
            existing.entered += entry.entered;
            existing.waiting += entry.waiting;
            existing.sent += entry.sent;
            existing.failed += entry.failed;
            existing.exited += entry.exited;
          } else if (pendingStepCounts.size < MAX_PENDING_STEP_COUNT_ENTRIES) {
            pendingStepCounts.set(key, { ...entry });
          }
        }
      };

      const flushPendingStepCounts = flushSemaphore.withPermits(1)(
        Effect.gen(function* flushStepCounts() {
          if (pendingStepCounts.size === 0) {
            return;
          }

          const batch = [...pendingStepCounts.values()].toSorted((a, b) => {
            const orgCmp = compareAscii(a.organizationId, b.organizationId);

            if (orgCmp !== 0) {
              return orgCmp;
            }

            const verCmp = compareAscii(a.versionId, b.versionId);

            if (verCmp !== 0) {
              return verCmp;
            }

            return compareAscii(a.stepId, b.stepId);
          });

          pendingStepCounts.clear();

          for (
            let offset = 0;
            offset < batch.length;
            offset += STEP_COUNT_FLUSH_CHUNK_SIZE
          ) {
            const chunk = batch.slice(
              offset,
              offset + STEP_COUNT_FLUSH_CHUNK_SIZE
            );

            const payload = JSON.stringify(
              chunk.map((entry) => ({
                automation_id: entry.automationId,
                entered: entry.entered,
                exited: entry.exited,
                failed: entry.failed,
                organization_id: entry.organizationId,
                sent: entry.sent,
                step_id: entry.stepId,
                version_id: entry.versionId,
                waiting: entry.waiting,
              }))
            );

            yield* db
              .transaction(() =>
                Effect.gen(function* flushStepCountsChunkTx() {
                  yield* db
                    .execute(sql`
                      insert into automation_step_counts (
                        organization_id,
                        automation_id,
                        version_id,
                        step_id,
                        entered,
                        waiting,
                        sent,
                        failed,
                        exited,
                        updated_at
                      )
                      select
                        x.organization_id,
                        x.automation_id,
                        x.version_id,
                        x.step_id,
                        0,
                        0,
                        0,
                        0,
                        0,
                        now()
                      from jsonb_to_recordset(${payload}::jsonb) as x(
                        organization_id text,
                        automation_id text,
                        version_id text,
                        step_id text,
                        entered int,
                        waiting int,
                        sent int,
                        failed int,
                        exited int
                      )
                      inner join automation_versions av
                        on av.organization_id = x.organization_id
                        and av.id = x.version_id
                        and av.automation_id = x.automation_id
                      order by x.organization_id asc, x.version_id asc, x.step_id asc
                      on conflict (organization_id, version_id, step_id) do nothing
                    `)
                    .pipe(Effect.orDie);

                  yield* db
                    .execute(sql`
                      update automation_step_counts as sc
                      set entered = greatest(sc.entered + b.entered, 0),
                        waiting = greatest(sc.waiting + b.waiting, 0),
                        sent = greatest(sc.sent + b.sent, 0),
                        failed = greatest(sc.failed + b.failed, 0),
                        exited = greatest(sc.exited + b.exited, 0),
                        updated_at = now()
                      from (
                        select
                          x.organization_id,
                          x.version_id,
                          x.step_id,
                          x.entered,
                          x.waiting,
                          x.sent,
                          x.failed,
                          x.exited
                        from jsonb_to_recordset(${payload}::jsonb) as x(
                          organization_id text,
                          automation_id text,
                          version_id text,
                          step_id text,
                          entered int,
                          waiting int,
                          sent int,
                          failed int,
                          exited int
                        )
                        order by x.organization_id asc, x.version_id asc, x.step_id asc
                      ) as b
                      where sc.organization_id = b.organization_id
                        and sc.version_id = b.version_id
                        and sc.step_id = b.step_id
                    `)
                    .pipe(Effect.orDie);
                })
              )
              .pipe(
                Effect.orDie,
                Effect.catchCause((cause) =>
                  Cause.hasInterruptsOnly(cause)
                    ? Effect.failCause(cause)
                    : Effect.sync(() => {
                        requeueStepCountChunk(chunk);
                      }).pipe(
                        Effect.andThen(
                          Effect.logWarning(
                            "Failed to flush coalesced automation_step_counts updates"
                          )
                        )
                      )
                )
              );
          }
        }).pipe(Effect.uninterruptible)
      );

      const enqueueCommittedStepCounts = (deltas: readonly StepCountDelta[]) =>
        Effect.gen(function* recordCommittedDeltas() {
          if (deltas.length === 0) {
            return;
          }

          let needsImmediateFlush = false;

          for (const delta of deltas) {
            const key = stepCountKeyOf(
              delta.organizationId,
              delta.versionId,
              delta.stepId
            );

            if (
              !pendingStepCounts.has(key) &&
              pendingStepCounts.size >= MAX_PENDING_STEP_COUNT_ENTRIES
            ) {
              needsImmediateFlush = true;
            }
          }

          if (needsImmediateFlush) {
            yield* flushPendingStepCounts;
          }

          for (const delta of deltas) {
            addPendingEntry(delta);
          }
        });

      const applyStepCountDelta = (
        delta: StepCountDelta,
        committedDeltas: StepCountDelta[]
      ) => {
        if (coalesceStepCounts) {
          committedDeltas.push(delta);

          return Effect.void;
        }

        return upsertStepCount(db, delta);
      };

      const withCommittedStepCounts = <A, E, R>(
        run: (committedDeltas: StepCountDelta[]) => Effect.Effect<A, E, R>
      ) =>
        Effect.gen(function* runWithStepCounts() {
          const committedDeltas: StepCountDelta[] = [];
          const result = yield* run(committedDeltas);

          if (committedDeltas.length > 0) {
            yield* enqueueCommittedStepCounts(committedDeltas);
          }

          return result;
        });

      if (coalesceStepCounts) {
        // WARNING: register the shutdown drain before forkScoped so LIFO scope close interrupts the periodic loop first (waiting for any in-flight uninterruptible flush) and then drains remaining deltas.
        yield* Effect.addFinalizer(() =>
          flushPendingStepCounts.pipe(
            Effect.timeoutOption(STEP_COUNT_SHUTDOWN_FLUSH_TIMEOUT),
            Effect.flatMap((completed) =>
              Option.isNone(completed)
                ? Effect.logWarning(
                    "Timed out flushing coalesced automation_step_counts updates during shutdown"
                  )
                : Effect.void
            )
          )
        );

        yield* Effect.forkScoped(
          Effect.sleep(flushInterval).pipe(
            Effect.andThen(
              Effect.repeat(
                flushPendingStepCounts,
                Schedule.spaced(flushInterval)
              )
            )
          )
        );
      }

      return {
        list: () =>
          Effect.gen(function* listAll() {
            const organization = yield* currentOrganizationId;

            const rows = yield* db
              .select({
                createdAt: automations.createdAt,
                draftDefinition: automations.draftDefinition,
                id: automations.id,
                name: automations.name,
                providerConnectionId: automations.providerConnectionId,
                publishedVersionId: automations.publishedVersionId,
                publishedVersionNumber: automationVersions.versionNumber,
                status: automations.status,
                updatedAt: automations.updatedAt,
              })
              .from(automations)
              .leftJoin(
                automationVersions,
                and(
                  eq(
                    automationVersions.organizationId,
                    automations.organizationId
                  ),
                  eq(automationVersions.id, automations.publishedVersionId)
                )
              )
              .where(eq(automations.organizationId, organization))
              .orderBy(desc(automations.updatedAt), desc(automations.id))
              .pipe(Effect.orDie);

            const summaries: AutomationSummary[] = [];

            for (const row of rows) {
              const draftDefinition = yield* decodeAutomationDefinition(
                row.draftDefinition
              ).pipe(Effect.map(normalizeDraftDefinition), Effect.orDie);

              const summary = yield* decodeAutomationSummary({
                createdAt: DateTime.fromDateUnsafe(row.createdAt),
                id: row.id,
                name: row.name,
                providerConnectionId: row.providerConnectionId,
                publishedVersionId: row.publishedVersionId,
                publishedVersionNumber: row.publishedVersionNumber,
                status: row.status,
                triggerKind: draftDefinition.trigger.kind,
                updatedAt: DateTime.fromDateUnsafe(row.updatedAt),
              }).pipe(Effect.orDie);

              summaries.push(summary);
            }

            return summaries;
          }),

        get: (id) =>
          Effect.gen(function* getOne() {
            const organization = yield* currentOrganizationId;

            return yield* loadAutomationById(db, organization, id);
          }),

        create: (draft) =>
          db
            .transaction(() =>
              Effect.gen(function* createOne() {
                const organization = yield* currentOrganizationId;

                const validation = validateAutomationDefinition(
                  draft.definition
                );

                if (!validation.ok) {
                  return yield* new AutomationInvalidDefinition({
                    message: validation.message,
                  });
                }

                const providerConnectionId = draft.providerConnectionId ?? null;

                const normalizedDefinition = normalizeDraftDefinition(
                  draft.definition
                );

                yield* verifyReferences(
                  db,
                  organization,
                  normalizedDefinition,
                  providerConnectionId,
                  false
                );

                const id = yield* withRandom(newAutomationId);

                yield* db
                  .insert(automations)
                  .values({
                    draftDefinition: normalizedDefinition,
                    id,
                    name: draft.name,
                    organizationId: organization,
                    providerConnectionId,
                    publishedVersionId: null,
                    status: "draft",
                  })
                  .pipe(Effect.orDie);

                return yield* loadAutomationById(db, organization, id).pipe(
                  Effect.orDie
                );
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die)),

        update: (id, draft) =>
          db
            .transaction(() =>
              Effect.gen(function* updateOne() {
                const organization = yield* currentOrganizationId;

                const validation = validateAutomationDefinition(
                  draft.definition
                );

                if (!validation.ok) {
                  return yield* new AutomationInvalidDefinition({
                    message: validation.message,
                  });
                }

                // WARNING: lock referenced Lists/Tags/Fields/Connections FOR KEY SHARE before locking Automations FOR UPDATE so concurrent `ListsLive.remove` (which locks Lists FOR UPDATE then Automations FOR SHARE) serializes without deadlocks.
                const [peek] = yield* db
                  .select({
                    id: automations.id,
                    providerConnectionId: automations.providerConnectionId,
                    status: automations.status,
                  })
                  .from(automations)
                  .where(
                    and(
                      eq(automations.organizationId, organization),
                      eq(automations.id, id)
                    )
                  )
                  .pipe(Effect.orDie);

                if (peek === undefined) {
                  return yield* new AutomationNotFound();
                }

                if (peek.status === "archived") {
                  return yield* new AutomationArchived();
                }

                const peekProviderConnectionId =
                  draft.providerConnectionId === undefined
                    ? peek.providerConnectionId
                    : draft.providerConnectionId;

                const normalizedDefinition = normalizeDraftDefinition(
                  draft.definition
                );

                yield* verifyReferences(
                  db,
                  organization,
                  normalizedDefinition,
                  peekProviderConnectionId,
                  false
                );

                const [existing] = yield* db
                  .select({
                    id: automations.id,
                    providerConnectionId: automations.providerConnectionId,
                    status: automations.status,
                  })
                  .from(automations)
                  .where(
                    and(
                      eq(automations.organizationId, organization),
                      eq(automations.id, id)
                    )
                  )
                  .for("update")
                  .pipe(Effect.orDie);

                if (existing === undefined) {
                  return yield* new AutomationNotFound();
                }

                if (existing.status === "archived") {
                  return yield* new AutomationArchived();
                }

                const providerConnectionId =
                  draft.providerConnectionId === undefined
                    ? existing.providerConnectionId
                    : draft.providerConnectionId;

                if (
                  providerConnectionId !== null &&
                  providerConnectionId !== peekProviderConnectionId
                ) {
                  const [foundConnection] = yield* db
                    .select({ id: providerConnections.id })
                    .from(providerConnections)
                    .where(
                      and(
                        eq(providerConnections.organizationId, organization),
                        eq(providerConnections.id, providerConnectionId)
                      )
                    )
                    .for("key share")
                    .pipe(Effect.orDie);

                  if (foundConnection === undefined) {
                    return yield* new ProviderConnectionNotFound();
                  }
                }

                yield* db
                  .update(automations)
                  .set({
                    draftDefinition: normalizedDefinition,
                    name: draft.name,
                    providerConnectionId,
                    updatedAt: sql`now()`,
                  })
                  .where(
                    and(
                      eq(automations.organizationId, organization),
                      eq(automations.id, id)
                    )
                  )
                  .pipe(Effect.orDie);

                return yield* loadAutomationById(db, organization, id).pipe(
                  Effect.orDie
                );
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die)),

        remove: (id) =>
          db
            .transaction(() =>
              Effect.gen(function* removeOne() {
                const organization = yield* currentOrganizationId;

                const [existing] = yield* db
                  .select({
                    id: automations.id,
                    publishedVersionId: automations.publishedVersionId,
                    status: automations.status,
                  })
                  .from(automations)
                  .where(
                    and(
                      eq(automations.organizationId, organization),
                      eq(automations.id, id)
                    )
                  )
                  .for("update")
                  .pipe(Effect.orDie);

                if (existing === undefined) {
                  return yield* new AutomationNotFound();
                }

                if (
                  existing.status !== "draft" ||
                  existing.publishedVersionId !== null
                ) {
                  return yield* new AutomationNotDraft();
                }

                yield* db
                  .delete(automations)
                  .where(
                    and(
                      eq(automations.organizationId, organization),
                      eq(automations.id, id)
                    )
                  )
                  .pipe(Effect.orDie);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die)),

        publish: (id, options) =>
          db
            .transaction(() =>
              Effect.gen(function* publishOne() {
                const organization = yield* currentOrganizationId;

                // WARNING: lock Organizations FOR SHARE, then referenced Lists/Tags/Fields/Connections FOR KEY SHARE, then Automations FOR UPDATE so concurrent `OrganizationsLive.suspend` and `ListsLive.remove` serialize without deadlocks or races.
                const [org] = yield* db
                  .select({
                    postalAddress: organizations.postalAddress,
                    suspendedAt: organizations.suspendedAt,
                    trackingDomain: organizations.trackingDomain,
                    trackingDomainVerifiedAt:
                      organizations.trackingDomainVerifiedAt,
                  })
                  .from(organizations)
                  .where(eq(organizations.id, organization))
                  .for("share")
                  .pipe(Effect.orDie);

                if (
                  org?.suspendedAt !== null &&
                  org?.suspendedAt !== undefined
                ) {
                  return yield* new OrganizationSuspended();
                }

                const [peek] = yield* db
                  .select({
                    draftDefinition: automations.draftDefinition,
                    id: automations.id,
                    providerConnectionId: automations.providerConnectionId,
                    status: automations.status,
                    updatedAt: automations.updatedAt,
                  })
                  .from(automations)
                  .where(
                    and(
                      eq(automations.organizationId, organization),
                      eq(automations.id, id)
                    )
                  )
                  .pipe(Effect.orDie);

                if (peek === undefined) {
                  return yield* new AutomationNotFound();
                }

                if (peek.status === "archived") {
                  return yield* new AutomationArchived();
                }

                if (
                  peek.updatedAt.getTime() !==
                  DateTime.toEpochMillis(options.checkedDraftUpdatedAt)
                ) {
                  return {
                    _tag: "draft_changed",
                  } satisfies PublishAutomationResult;
                }

                const draft = yield* decodeAutomationDefinition(
                  peek.draftDefinition
                ).pipe(
                  Effect.map(normalizeDraftDefinition),
                  Effect.flatMap(decodeNormalizedDefinition),
                  Effect.orDie
                );

                const checked = yield* validatePublishDraftForOrg(
                  draft,
                  {
                    postalAddress: org?.postalAddress ?? null,
                    trackingDomain: org?.trackingDomain ?? null,
                    trackingDomainVerifiedAt:
                      org?.trackingDomainVerifiedAt ?? null,
                  },
                  options
                );

                if (checked._tag === "draft_changed") {
                  return {
                    _tag: "draft_changed",
                  } satisfies PublishAutomationResult;
                }

                yield* verifyReferences(
                  db,
                  organization,
                  draft,
                  peek.providerConnectionId,
                  true
                );

                const [existing] = yield* db
                  .select({
                    id: automations.id,
                    providerConnectionId: automations.providerConnectionId,
                    status: automations.status,
                    updatedAt: automations.updatedAt,
                  })
                  .from(automations)
                  .where(
                    and(
                      eq(automations.organizationId, organization),
                      eq(automations.id, id)
                    )
                  )
                  .for("update")
                  .pipe(Effect.orDie);

                if (existing === undefined) {
                  return yield* new AutomationNotFound();
                }

                if (existing.status === "archived") {
                  return yield* new AutomationArchived();
                }

                if (
                  existing.updatedAt.getTime() !== peek.updatedAt.getTime() ||
                  existing.providerConnectionId !== peek.providerConnectionId
                ) {
                  return {
                    _tag: "draft_changed",
                  } satisfies PublishAutomationResult;
                }

                const versionId = yield* withRandom(newAutomationVersionId);

                yield* persistPublishedVersion(db, {
                  automationId: id,
                  draft,
                  entryStepId: checked.entryStepId,
                  organization,
                  versionId,
                });

                const automation = yield* loadAutomationById(
                  db,
                  organization,
                  id
                ).pipe(Effect.orDie);

                return {
                  _tag: "published",
                  automation,
                } satisfies PublishAutomationResult;
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die)),

        pause: (id) =>
          db
            .transaction(() =>
              Effect.gen(function* pauseOne() {
                const organization = yield* currentOrganizationId;

                const [existing] = yield* db
                  .select({
                    id: automations.id,
                    status: automations.status,
                  })
                  .from(automations)
                  .where(
                    and(
                      eq(automations.organizationId, organization),
                      eq(automations.id, id)
                    )
                  )
                  .for("update")
                  .pipe(Effect.orDie);

                if (existing === undefined) {
                  return yield* new AutomationNotFound();
                }

                if (existing.status === "archived") {
                  return yield* new AutomationArchived();
                }

                if (existing.status === "paused") {
                  return yield* loadAutomationById(db, organization, id).pipe(
                    Effect.orDie
                  );
                }

                if (existing.status !== "active") {
                  return yield* new AutomationNotActive();
                }

                yield* db
                  .update(automations)
                  .set({ status: "paused", updatedAt: sql`now()` })
                  .where(
                    and(
                      eq(automations.organizationId, organization),
                      eq(automations.id, id)
                    )
                  )
                  .pipe(Effect.orDie);

                yield* db
                  .execute(sql`
                  update automation_runs
                  set status = 'paused', updated_at = now()
                  where organization_id = ${organization}
                    and automation_id = ${id}
                    and status in ('waiting', 'running')
                `)
                  .pipe(Effect.orDie);

                return yield* loadAutomationById(db, organization, id).pipe(
                  Effect.orDie
                );
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die)),

        resume: (id, _now, onResumedRuns) =>
          db
            .transaction(() =>
              Effect.gen(function* resumeOne() {
                const organization = yield* currentOrganizationId;

                const [org] = yield* db
                  .select({ suspendedAt: organizations.suspendedAt })
                  .from(organizations)
                  .where(eq(organizations.id, organization))
                  .for("share")
                  .pipe(Effect.orDie);

                if (
                  org?.suspendedAt !== null &&
                  org?.suspendedAt !== undefined
                ) {
                  return yield* new OrganizationSuspended();
                }

                const [existing] = yield* db
                  .select({
                    id: automations.id,
                    status: automations.status,
                  })
                  .from(automations)
                  .where(
                    and(
                      eq(automations.organizationId, organization),
                      eq(automations.id, id)
                    )
                  )
                  .for("update")
                  .pipe(Effect.orDie);

                if (existing === undefined) {
                  return yield* new AutomationNotFound();
                }

                if (existing.status === "archived") {
                  return yield* new AutomationArchived();
                }

                if (existing.status === "active") {
                  return {
                    automation: yield* loadAutomationById(
                      db,
                      organization,
                      id
                    ).pipe(Effect.orDie),
                    transitioned: false,
                  };
                }

                if (existing.status !== "paused") {
                  return yield* new AutomationNotPaused();
                }

                yield* db
                  .update(automations)
                  .set({ status: "active", updatedAt: sql`now()` })
                  .where(
                    and(
                      eq(automations.organizationId, organization),
                      eq(automations.id, id)
                    )
                  )
                  .pipe(Effect.orDie);

                const { rows: resumedRows } = yield* db
                  .execute<{
                    readonly current_step_id: string | null;
                    readonly id: string;
                    readonly wake_at: Date | null;
                  }>(sql`
                  update automation_runs
                  set status = case when wake_at is not null then 'waiting' else 'running' end,
                    updated_at = now()
                  where organization_id = ${organization}
                    and automation_id = ${id}
                    and status = 'paused'
                  returning id, current_step_id, wake_at
                `)
                  .pipe(Effect.orDie);

                const resumedRuns: ResumedAutomationRun[] = resumedRows.map(
                  (row) => ({
                    currentStepId:
                      row.current_step_id === null
                        ? null
                        : StepIdSchema.make(row.current_step_id),
                    runId: AutomationRunIdSchema.make(row.id),
                    wakeAt: toNullableUtc(row.wake_at),
                  })
                );

                if (resumedRuns.length > 0) {
                  yield* onResumedRuns(resumedRuns);
                }

                return {
                  automation: yield* loadAutomationById(
                    db,
                    organization,
                    id
                  ).pipe(Effect.orDie),
                  transitioned: true,
                };
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die)),

        archive: (id) =>
          (coalesceStepCounts ? flushPendingStepCounts : Effect.void).pipe(
            Effect.andThen(
              db
                .transaction(() =>
                  Effect.gen(function* archiveOne() {
                    const organization = yield* currentOrganizationId;

                    const [existing] = yield* db
                      .select({
                        id: automations.id,
                        status: automations.status,
                      })
                      .from(automations)
                      .where(
                        and(
                          eq(automations.organizationId, organization),
                          eq(automations.id, id)
                        )
                      )
                      .for("update")
                      .pipe(Effect.orDie);

                    if (existing === undefined) {
                      return yield* new AutomationNotFound();
                    }

                    if (existing.status === "archived") {
                      return yield* loadAutomationById(
                        db,
                        organization,
                        id
                      ).pipe(Effect.orDie);
                    }

                    yield* db
                      .update(automations)
                      .set({ status: "archived", updatedAt: sql`now()` })
                      .where(
                        and(
                          eq(automations.organizationId, organization),
                          eq(automations.id, id)
                        )
                      )
                      .pipe(Effect.orDie);

                    const { rows: stepDeltas } = yield* db
                      .execute<{
                        readonly exited_delta: number;
                        readonly step_id: string;
                        readonly version_id: string;
                        readonly waiting_decr: number;
                      }>(sql`
                  with doomed as (
                    select
                      id,
                      version_id,
                      current_step_id,
                      (wake_at is not null) as had_wake
                    from automation_runs
                    where organization_id = ${organization}
                      and automation_id = ${id}
                      and status in ('running', 'waiting', 'paused')
                    for update
                  ),
                  updated as (
                    update automation_runs ar
                    set status = 'exited',
                      wake_at = null,
                      completed_at = now(),
                      updated_at = now()
                    from doomed d
                    where ar.organization_id = ${organization}
                      and ar.id = d.id
                    returning d.version_id, d.current_step_id, d.had_wake
                  )
                  select
                    version_id,
                    current_step_id as step_id,
                    count(*)::int as exited_delta,
                    count(*) filter (where had_wake)::int as waiting_decr
                  from updated
                  where current_step_id is not null
                  group by version_id, current_step_id
                `)
                      .pipe(Effect.orDie);

                    if (stepDeltas.length > 0) {
                      const payload = JSON.stringify(stepDeltas);

                      yield* db
                        .execute(sql`
                    insert into automation_step_counts (
                      organization_id,
                      automation_id,
                      version_id,
                      step_id,
                      entered,
                      waiting,
                      sent,
                      exited,
                      updated_at
                    )
                    select
                      ${organization},
                      ${id},
                      x.version_id,
                      x.step_id,
                      0,
                      0,
                      0,
                      0,
                      now()
                    from jsonb_to_recordset(${payload}::jsonb) as x(
                      version_id text,
                      step_id text,
                      exited_delta int,
                      waiting_decr int
                    )
                    on conflict (organization_id, version_id, step_id) do nothing
                  `)
                        .pipe(Effect.orDie);

                      yield* db
                        .execute(sql`
                    update automation_step_counts as sc
                    set waiting = greatest(sc.waiting - x.waiting_decr, 0),
                      exited = sc.exited + x.exited_delta,
                      updated_at = now()
                    from jsonb_to_recordset(${payload}::jsonb) as x(
                      version_id text,
                      step_id text,
                      exited_delta int,
                      waiting_decr int
                    )
                    where sc.organization_id = ${organization}
                      and sc.version_id = x.version_id
                      and sc.step_id = x.step_id
                  `)
                        .pipe(Effect.orDie);
                    }

                    return yield* loadAutomationById(db, organization, id).pipe(
                      Effect.orDie
                    );
                  })
                )
                .pipe(Effect.catchTag("SqlError", Effect.die))
            )
          ),

        listRuns: (automationId, filter) =>
          db
            .transaction(
              () =>
                Effect.gen(function* listRunsTx() {
                  const organization = yield* currentOrganizationId;

                  const [found] = yield* db
                    .select({ id: automations.id })
                    .from(automations)
                    .where(
                      and(
                        eq(automations.organizationId, organization),
                        eq(automations.id, automationId)
                      )
                    )
                    .pipe(Effect.orDie);

                  if (found === undefined) {
                    return yield* new AutomationNotFound();
                  }

                  const predicates = [
                    eq(automationRuns.automationId, automationId),
                  ];

                  if (filter.status !== undefined) {
                    predicates.push(eq(automationRuns.status, filter.status));
                  }

                  if (filter.versionId !== undefined) {
                    predicates.push(
                      eq(automationRuns.versionId, filter.versionId)
                    );
                  }

                  if (filter.stepId !== undefined) {
                    predicates.push(
                      sql`${automationRuns.id} in (
                      select r2.id
                      from automation_runs r2
                      where r2.organization_id = ${organization}
                        and r2.automation_id = ${automationId}
                        and r2.current_step_id = ${filter.stepId}
                      union
                      select s.run_id
                      from automation_run_steps s
                      where s.organization_id = ${organization}
                        and s.step_id = ${filter.stepId}
                    )`
                    );
                  }

                  if (
                    filter.email !== undefined &&
                    filter.email.trim() !== ""
                  ) {
                    const pattern = `%${escapeLike(filter.email.trim().toLowerCase())}%`;

                    predicates.push(
                      sql`exists (
                      select 1 from contacts c
                      where c.organization_id = ${automationRuns.organizationId}
                        and c.id = ${automationRuns.contactId}
                        and lower(c.email) like ${pattern} escape '\\'
                    )`
                    );
                  }

                  const page = yield* newestFirstPage(db, {
                    cursor: { after: filter.after, before: filter.before },
                    id: automationRuns.id,
                    matching: and(...predicates),
                    rows: (where, order, limit) =>
                      db
                        .select({
                          automationId: automationRuns.automationId,
                          completedAt: automationRuns.completedAt,
                          contactEmail: contacts.email,
                          contactId: automationRuns.contactId,
                          currentStepId: automationRuns.currentStepId,
                          hopDepth: automationRuns.hopDepth,
                          id: automationRuns.id,
                          startedAt: automationRuns.startedAt,
                          status: automationRuns.status,
                          updatedAt: automationRuns.updatedAt,
                          versionId: automationRuns.versionId,
                          versionNumber: automationVersions.versionNumber,
                          wakeAt: automationRuns.wakeAt,
                        })
                        .from(automationRuns)
                        .innerJoin(
                          contacts,
                          and(
                            eq(
                              contacts.organizationId,
                              automationRuns.organizationId
                            ),
                            eq(contacts.id, automationRuns.contactId)
                          )
                        )
                        .innerJoin(
                          automationVersions,
                          and(
                            eq(
                              automationVersions.organizationId,
                              automationRuns.organizationId
                            ),
                            eq(automationVersions.id, automationRuns.versionId)
                          )
                        )
                        .where(where)
                        .orderBy(order)
                        .limit(limit),
                    scope: eq(automationRuns.organizationId, organization),
                    table: automationRuns,
                  });

                  const runs = yield* pipe(
                    page.items,
                    Effect.forEach((row) =>
                      decodeAutomationRun({
                        automationId: row.automationId,
                        completedAt: toNullableUtc(row.completedAt),
                        contactEmail: row.contactEmail,
                        contactId: row.contactId,
                        currentStepId: row.currentStepId,
                        hopDepth: row.hopDepth,
                        id: row.id,
                        startedAt: DateTime.fromDateUnsafe(row.startedAt),
                        status: row.status,
                        updatedAt: DateTime.fromDateUnsafe(row.updatedAt),
                        versionId: row.versionId,
                        versionNumber: row.versionNumber,
                        wakeAt: toNullableUtc(row.wakeAt),
                      })
                    )
                  ).pipe(Effect.orDie);

                  const versionRows = yield* db
                    .select({
                      createdAt: automationVersions.createdAt,
                      id: automationVersions.id,
                      versionNumber: automationVersions.versionNumber,
                    })
                    .from(automationVersions)
                    .where(
                      and(
                        eq(automationVersions.organizationId, organization),
                        eq(automationVersions.automationId, automationId)
                      )
                    )
                    .orderBy(desc(automationVersions.versionNumber))
                    .pipe(Effect.orDie);

                  return yield* decodeAutomationRunPage({
                    next: page.next,
                    previous: page.previous,
                    runs,
                    start: page.start,
                    total: page.total,
                    totalCapped: page.totalCapped,
                    versions: versionRows.map((row) => ({
                      id: row.id,
                      publishedAt: DateTime.fromDateUnsafe(row.createdAt),
                      versionNumber: row.versionNumber,
                    })),
                  }).pipe(Effect.orDie);
                }),
              { accessMode: "read only", isolationLevel: "repeatable read" }
            )
            .pipe(Effect.catchTag("SqlError", Effect.die)),

        getRunSteps: (automationId, runId) =>
          Effect.gen(function* readRunSteps() {
            const organization = yield* currentOrganizationId;

            const [foundAuto] = yield* db
              .select({ id: automations.id })
              .from(automations)
              .where(
                and(
                  eq(automations.organizationId, organization),
                  eq(automations.id, automationId)
                )
              )
              .pipe(Effect.orDie);

            if (foundAuto === undefined) {
              return yield* new AutomationNotFound();
            }

            const [foundRun] = yield* db
              .select({ id: automationRuns.id })
              .from(automationRuns)
              .where(
                and(
                  eq(automationRuns.organizationId, organization),
                  eq(automationRuns.automationId, automationId),
                  eq(automationRuns.id, runId)
                )
              )
              .pipe(Effect.orDie);

            if (foundRun === undefined) {
              return yield* new AutomationRunNotFound();
            }

            const rows = yield* db
              .select({
                detail: automationRunSteps.detail,
                executedAt: automationRunSteps.executedAt,
                runId: automationRunSteps.runId,
                status: automationRunSteps.status,
                stepId: automationRunSteps.stepId,
              })
              .from(automationRunSteps)
              .where(
                and(
                  eq(automationRunSteps.organizationId, organization),
                  eq(automationRunSteps.runId, runId)
                )
              )
              .orderBy(
                asc(automationRunSteps.executedAt),
                asc(automationRunSteps.stepId)
              )
              .pipe(Effect.orDie);

            return yield* decodeAutomationRunSteps(
              rows.map((row) => ({
                detail: row.detail,
                executedAt: DateTime.fromDateUnsafe(row.executedAt),
                runId: row.runId,
                status: row.status,
                stepId: row.stepId,
              }))
            ).pipe(Effect.orDie);
          }),

        getStepCounts: (automationId, requestedVersionId) =>
          Effect.gen(function* readStepCounts() {
            const organization = yield* currentOrganizationId;

            const [foundAuto] = yield* db
              .select({
                id: automations.id,
                publishedVersionId: automations.publishedVersionId,
              })
              .from(automations)
              .where(
                and(
                  eq(automations.organizationId, organization),
                  eq(automations.id, automationId)
                )
              )
              .pipe(Effect.orDie);

            if (foundAuto === undefined) {
              return yield* new AutomationNotFound();
            }

            const versionId =
              requestedVersionId ?? foundAuto.publishedVersionId;

            if (versionId === null) {
              return yield* new AutomationVersionNotFound();
            }

            const [foundVersion] = yield* db
              .select({ id: automationVersions.id })
              .from(automationVersions)
              .where(
                and(
                  eq(automationVersions.organizationId, organization),
                  eq(automationVersions.automationId, automationId),
                  eq(automationVersions.id, versionId)
                )
              )
              .pipe(Effect.orDie);

            if (foundVersion === undefined) {
              return yield* new AutomationVersionNotFound();
            }

            const rows = yield* db
              .select({
                automationId: automationStepCounts.automationId,
                entered: automationStepCounts.entered,
                exited: automationStepCounts.exited,
                failed: automationStepCounts.failed,
                sent: automationStepCounts.sent,
                stepId: automationStepCounts.stepId,
                versionId: automationStepCounts.versionId,
                waiting: automationStepCounts.waiting,
              })
              .from(automationStepCounts)
              .where(
                and(
                  eq(automationStepCounts.organizationId, organization),
                  eq(automationStepCounts.automationId, automationId),
                  eq(automationStepCounts.versionId, versionId)
                )
              )
              .orderBy(asc(automationStepCounts.stepId))
              .pipe(Effect.orDie);

            const mergedRows = rows.map((row) => {
              const pending = pendingStepCounts.get(
                stepCountKeyOf(organization, row.versionId, row.stepId)
              );

              if (pending === undefined) {
                return row;
              }

              return {
                ...row,
                entered: Math.max(0, row.entered + pending.entered),
                exited: Math.max(0, row.exited + pending.exited),
                failed: Math.max(0, row.failed + pending.failed),
                sent: Math.max(0, row.sent + pending.sent),
                waiting: Math.max(0, row.waiting + pending.waiting),
              };
            });

            const existingStepIds = new Set(rows.map((row) => row.stepId));

            for (const pending of pendingStepCounts.values()) {
              if (
                pending.organizationId === organization &&
                pending.automationId === automationId &&
                pending.versionId === versionId &&
                !existingStepIds.has(pending.stepId)
              ) {
                mergedRows.push({
                  automationId: pending.automationId,
                  entered: Math.max(0, pending.entered),
                  exited: Math.max(0, pending.exited),
                  failed: Math.max(0, pending.failed),
                  sent: Math.max(0, pending.sent),
                  stepId: pending.stepId,
                  versionId: pending.versionId,
                  waiting: Math.max(0, pending.waiting),
                });
              }
            }

            mergedRows.sort((a, b) => compareAscii(a.stepId, b.stepId));

            return yield* decodeAutomationStepCounts(mergedRows).pipe(
              Effect.orDie
            );
          }),

        simulate: (automationId, request) =>
          db
            .transaction(
              () =>
                Effect.gen(function* simulateAutomationTx() {
                  const organization = yield* currentOrganizationId;
                  const requestedVersion = request.version ?? "draft";

                  const automation = yield* loadAutomationById(
                    db,
                    organization,
                    automationId
                  );

                  let definition: AutomationDefinition;
                  let versionNumber: number | null;

                  if (requestedVersion === "live") {
                    const { publishedVersion } = automation;

                    if (publishedVersion === null) {
                      return yield* new AutomationVersionNotFound();
                    }

                    definition = {
                      entryStepId: publishedVersion.entryStepId,
                      steps: publishedVersion.steps,
                      trigger: publishedVersion.trigger,
                    };
                    ({ versionNumber } = publishedVersion);
                  } else {
                    definition = automation.draftDefinition;
                    versionNumber = null;
                  }

                  const [contact] = yield* db
                    .select({
                      email: contacts.email,
                      id: contacts.id,
                      optedOutAt: contacts.optedOutAt,
                    })
                    .from(contacts)
                    .where(
                      and(
                        eq(contacts.organizationId, organization),
                        eq(contacts.id, request.contactId)
                      )
                    )
                    .pipe(Effect.orDie);

                  if (contact === undefined) {
                    return yield* new ContactNotFound();
                  }

                  const [suppression] = yield* db
                    .select({ reason: suppressions.reason })
                    .from(suppressions)
                    .where(
                      and(
                        eq(suppressions.organizationId, organization),
                        sql`lower(${suppressions.email}) = lower(${contact.email})`
                      )
                    )
                    .limit(1)
                    .pipe(Effect.orDie);

                  const contactTagRows = yield* db
                    .select({ tagId: contactTags.tagId })
                    .from(contactTags)
                    .where(
                      and(
                        eq(contactTags.organizationId, organization),
                        eq(contactTags.contactId, contact.id)
                      )
                    )
                    .pipe(Effect.orDie);

                  const fieldRows = yield* db
                    .select({
                      key: contactFields.key,
                      type: contactFields.type,
                      valueBoolean: contactFieldValues.valueBoolean,
                      valueDate: contactFieldValues.valueDate,
                      valueNumber: contactFieldValues.valueNumber,
                      valueText: contactFieldValues.valueText,
                    })
                    .from(contactFields)
                    .leftJoin(
                      contactFieldValues,
                      and(
                        eq(
                          contactFieldValues.organizationId,
                          contactFields.organizationId
                        ),
                        eq(contactFieldValues.fieldId, contactFields.id),
                        eq(contactFieldValues.contactId, contact.id)
                      )
                    )
                    .where(eq(contactFields.organizationId, organization))
                    .pipe(Effect.orDie);

                  const subscriptionRows = yield* db
                    .select({
                      listId: subscriptions.listId,
                      status: subscriptions.status,
                    })
                    .from(subscriptions)
                    .where(
                      and(
                        eq(subscriptions.organizationId, organization),
                        eq(subscriptions.contactId, contact.id)
                      )
                    )
                    .pipe(Effect.orDie);

                  const refs = collectAutomationReferences(definition);

                  const listNameRows =
                    refs.listIds.length === 0
                      ? []
                      : yield* db
                          .select({ id: lists.id, name: lists.name })
                          .from(lists)
                          .where(
                            and(
                              eq(lists.organizationId, organization),
                              inArray(lists.id, [...refs.listIds])
                            )
                          )
                          .pipe(Effect.orDie);

                  const tagNameRows =
                    refs.tagIds.length === 0
                      ? []
                      : yield* db
                          .select({ id: tags.id, name: tags.name })
                          .from(tags)
                          .where(
                            and(
                              eq(tags.organizationId, organization),
                              inArray(tags.id, [...refs.tagIds])
                            )
                          )
                          .pipe(Effect.orDie);

                  const hasEventPropertyBranch = definition.steps.some(
                    (step) =>
                      step.kind === "branch" &&
                      step.condition.kind === "event_property"
                  );

                  let eventProperties: Readonly<
                    Record<string, string | number | boolean | null>
                  > | null = null;

                  let eventName: string | null = null;

                  if (
                    hasEventPropertyBranch &&
                    definition.trigger.kind === "event_recorded"
                  ) {
                    ({ eventName } = definition.trigger);

                    const [latestEvent] = yield* db
                      .select({ properties: contactEvents.properties })
                      .from(contactEvents)
                      .where(
                        and(
                          eq(contactEvents.organizationId, organization),
                          eq(contactEvents.contactId, contact.id),
                          eq(contactEvents.name, eventName)
                        )
                      )
                      .orderBy(desc(contactEvents.occurredAt))
                      .limit(1)
                      .pipe(Effect.orDie);

                    if (latestEvent !== undefined) {
                      eventProperties = latestEvent.properties;
                    }
                  }

                  const listNames = new Map(
                    listNameRows.map((row) => [row.id, row.name])
                  );

                  const tagNames = new Map(
                    tagNameRows.map((row) => [row.id, row.name])
                  );

                  const subscribedListIds = new Set(
                    subscriptionRows
                      .filter((row) => row.status === "subscribed")
                      .map((row) => row.listId)
                  );

                  const suppressedReason = suppression?.reason ?? null;

                  const consent = evaluateSimulationConsent({
                    listNames,
                    optedOutAt: contact.optedOutAt,
                    subscribedListIds,
                    suppressedReason,
                    totalSubscriptions: subscriptionRows.length,
                    trigger: definition.trigger,
                  });

                  const fields = new Map<string, ScalarValue>(
                    fieldRows.map((row) => [
                      row.key,
                      extractContactFieldValue(row),
                    ])
                  );

                  const steps = traceSimulationSteps({
                    blockedReason: consent.blockedReason,
                    definition,
                    hasSendConsent: consent.hasSendConsent,
                    names: { lists: listNames, tags: tagNames },
                    sendConsentDetail: consent.sendConsentDetail,
                    state: {
                      eventName,
                      eventProperties,
                      fields,
                      tagIds: new Set(contactTagRows.map((row) => row.tagId)),
                    },
                  });

                  return yield* decodeAutomationSimulationResult({
                    contactEmail: contact.email,
                    contactId: contact.id,
                    eligible: consent.blockedReason === null,
                    optedOut: contact.optedOutAt !== null,
                    steps,
                    stopReason: consent.blockedReason,
                    suppressedReason,
                    version: requestedVersion,
                    versionNumber,
                  }).pipe(Effect.orDie);
                }),
              { accessMode: "read only", isolationLevel: "repeatable read" }
            )
            .pipe(Effect.catchTag("SqlError", Effect.die)),

        activeTriggerKinds: (kinds) =>
          Effect.gen(function* queryActiveTriggerKinds() {
            if (kinds.length === 0) {
              return new Set<AutomationTrigger["kind"]>();
            }

            const organization = yield* currentOrganizationId;

            const kindList = sql.join(
              kinds.map((kind) => sql`${kind}`),
              sql`, `
            );

            const { rows } = yield* db
              .execute<{ readonly kind: AutomationTrigger["kind"] }>(sql`
              select distinct av.trigger->>'kind' as kind
              from automations a
              join automation_versions av
                on av.organization_id = a.organization_id
                and av.id = a.published_version_id
              where a.organization_id = ${organization}
                and a.status = 'active'
                and av.trigger->>'kind' in (${kindList})
            `)
              .pipe(Effect.orDie);

            return new Set(rows.map((row) => row.kind));
          }),

        enrollMatching: (signal, options, onEnrolled) =>
          Effect.gen(function* enrollContacts() {
            const hopDepth = options.hopDepth ?? 0;

            if (hopDepth > MAX_AUTOMATION_HOP_DEPTH) {
              return;
            }

            const organization = yield* currentOrganizationId;

            const { rows: candidateRows } = yield* db
              .execute<ActiveAutomationRow>(sql`
              select
                a.id as automation_id,
                av.id as version_id,
                av.entry_step_id,
                av.trigger
              from automations a
              join automation_versions av
                on av.organization_id = a.organization_id
                and av.id = a.published_version_id
              where a.organization_id = ${organization}
                and a.status = 'active'
                and av.trigger->>'kind' = ${signal.kind}
            `)
              .pipe(Effect.orDie);

            let anyCandidateMatches = false;

            for (const row of candidateRows) {
              if (
                options.sourceAutomationId !== undefined &&
                row.automation_id === options.sourceAutomationId
              ) {
                continue;
              }

              const trigger = yield* decodeAutomationTrigger(row.trigger).pipe(
                Effect.orDie
              );

              if (matchesTrigger(trigger, signal)) {
                anyCandidateMatches = true;
                break;
              }
            }

            if (!anyCandidateMatches) {
              return;
            }

            yield* db
              .transaction(() =>
                Effect.gen(function* enrollTx() {
                  const [org] = yield* db
                    .select({ suspendedAt: organizations.suspendedAt })
                    .from(organizations)
                    .where(eq(organizations.id, organization))
                    .pipe(Effect.orDie);

                  if (org === undefined || org.suspendedAt !== null) {
                    return;
                  }

                  const [contact] = yield* db
                    .select({ id: contacts.id })
                    .from(contacts)
                    .where(
                      and(
                        eq(contacts.organizationId, organization),
                        eq(contacts.id, signal.contactId)
                      )
                    )
                    .pipe(Effect.orDie);

                  if (contact === undefined) {
                    return;
                  }

                  const { rows: activeRows } = yield* db
                    .execute<ActiveAutomationRow>(sql`
                    select
                      a.id as automation_id,
                      av.id as version_id,
                      av.entry_step_id,
                      av.trigger
                    from automations a
                    join automation_versions av
                      on av.organization_id = a.organization_id
                      and av.id = a.published_version_id
                    where a.organization_id = ${organization}
                      and a.status = 'active'
                      and av.trigger->>'kind' = ${signal.kind}
                    order by a.id asc
                    for share of a
                  `)
                    .pipe(Effect.orDie);

                  const enrolled: EnrolledAutomationRun[] = [];
                  const triggerContext = triggerContextOf(signal);

                  for (const row of activeRows) {
                    if (
                      options.sourceAutomationId !== undefined &&
                      row.automation_id === options.sourceAutomationId
                    ) {
                      continue;
                    }

                    const trigger = yield* decodeAutomationTrigger(
                      row.trigger
                    ).pipe(Effect.orDie);

                    if (!matchesTrigger(trigger, signal)) {
                      continue;
                    }

                    // WARNING: serialize concurrent enrollments for the same (Organization, Automation, Contact) so `once`, `when_not_active`, and the `always` 10-active-run cap cannot race.
                    yield* db
                      .execute(
                        sql`select pg_advisory_xact_lock(hashtext(${`${organization}:${row.automation_id}:${signal.contactId}`}))`
                      )
                      .pipe(Effect.orDie);

                    if (trigger.reEntry === "once") {
                      const { rows: existing } = yield* db
                        .execute(sql`
                        select 1
                        from automation_runs
                        where organization_id = ${organization}
                          and automation_id = ${row.automation_id}
                          and contact_id = ${signal.contactId}
                        limit 1
                      `)
                        .pipe(Effect.orDie);

                      if (existing.length > 0) {
                        continue;
                      }
                    } else if (trigger.reEntry === "when_not_active") {
                      const { rows: existingActive } = yield* db
                        .execute(sql`
                        select 1
                        from automation_runs
                        where organization_id = ${organization}
                          and automation_id = ${row.automation_id}
                          and contact_id = ${signal.contactId}
                          and status in ('running', 'waiting', 'paused')
                        limit 1
                      `)
                        .pipe(Effect.orDie);

                      if (existingActive.length > 0) {
                        continue;
                      }
                    } else {
                      const { rows: countRows } = yield* db
                        .execute<{ readonly active_count: number }>(sql`
                        select count(*)::int as active_count
                        from automation_runs
                        where organization_id = ${organization}
                          and automation_id = ${row.automation_id}
                          and contact_id = ${signal.contactId}
                          and status in ('running', 'waiting', 'paused')
                      `)
                        .pipe(Effect.orDie);

                      if (
                        (countRows[0]?.active_count ?? 0) >=
                        MAX_CONCURRENT_RUNS_PER_CONTACT
                      ) {
                        continue;
                      }
                    }

                    const runId = yield* withRandom(newAutomationRunId);

                    yield* db
                      .insert(automationRuns)
                      .values({
                        automationId: row.automation_id,
                        completedAt: null,
                        contactId: signal.contactId,
                        currentStepId: row.entry_step_id,
                        hopDepth,
                        id: runId,
                        organizationId: organization,
                        status: "running",
                        triggerContext,
                        versionId: row.version_id,
                        wakeAt: null,
                      })
                      .pipe(Effect.orDie);

                    enrolled.push({
                      entryStepId: StepIdSchema.make(row.entry_step_id),
                      runId,
                    });
                  }

                  if (enrolled.length > 0) {
                    yield* onEnrolled(enrolled);
                  }
                })
              )
              .pipe(Effect.catchTag("SqlError", Effect.die));
          }),

        loadRun: (runId) =>
          Effect.gen(function* loadOneRun() {
            const organization = yield* currentOrganizationId;

            // WARNING: omit `automation_versions.steps` JSONB on the hot run query so cached immutable versions avoid transferring large JSONB payloads across the wire on every step.
            const { rows } = yield* db
              .execute<LoadedRunRow>(sql`
              select
                ar.id as run_id,
                ar.automation_id,
                ar.version_id,
                ar.contact_id,
                ar.status,
                ar.current_step_id,
                ar.wake_at,
                ar.trigger_context,
                ar.hop_depth,
                a.status as automation_status,
                a.provider_connection_id as automation_provider_connection_id,
                o.name as organization_name,
                o.postal_address,
                o.tracking_domain
              from automation_runs ar
              join automations a
                on a.organization_id = ar.organization_id
                and a.id = ar.automation_id
              join organizations o on o.id = ar.organization_id
              where ar.organization_id = ${organization}
                and ar.id = ${runId}
            `)
              .pipe(Effect.orDie);

            const [row] = rows;

            if (row === undefined) {
              return Option.none<LoadedAutomationRun>();
            }

            const versionCacheKey = `${organization}:${row.version_id}`;
            const cachedVersion = decodedVersions.get(versionCacheKey);

            let trigger: AutomationTrigger;
            let steps: readonly AutomationStep[];

            if (cachedVersion === undefined) {
              const { rows: versionRows } = yield* db
                .execute<{
                  readonly steps: unknown;
                  readonly trigger: unknown;
                }>(sql`
                select trigger, steps
                from automation_versions
                where organization_id = ${organization}
                  and id = ${row.version_id}
                limit 1
              `)
                .pipe(Effect.orDie);

              const [versionRow] = versionRows;

              if (versionRow === undefined) {
                return Option.none<LoadedAutomationRun>();
              }

              trigger = yield* decodeAutomationTrigger(versionRow.trigger).pipe(
                Effect.orDie
              );

              steps = yield* decodeAutomationSteps(versionRow.steps).pipe(
                Effect.map(normalizeDraftSteps),
                Effect.flatMap(decodeNormalizedSteps),
                Effect.orDie
              );

              if (decodedVersions.size >= MAX_VERSION_CACHE_SIZE) {
                const oldestKey = decodedVersions.keys().next().value;

                if (oldestKey !== undefined) {
                  decodedVersions.delete(oldestKey);
                }
              }

              decodedVersions.set(versionCacheKey, { steps, trigger });
            } else {
              decodedVersions.delete(versionCacheKey);
              decodedVersions.set(versionCacheKey, cachedVersion);
              ({ steps, trigger } = cachedVersion);
            }

            const status = yield* decodeAutomationRunStatus(row.status).pipe(
              Effect.orDie
            );

            const automationStatus = yield* decodeAutomationStatus(
              row.automation_status
            ).pipe(Effect.orDie);

            const triggerContext = yield* decodeAutomationTriggerContext(
              row.trigger_context ?? {}
            ).pipe(Effect.orElseSucceed(() => ({})));

            return Option.some<LoadedAutomationRun>({
              automationId: AutomationIdSchema.make(row.automation_id),
              automationProviderConnectionId:
                row.automation_provider_connection_id === null
                  ? null
                  : ProviderConnectionIdSchema.make(
                      row.automation_provider_connection_id
                    ),
              automationStatus,
              contactId: ContactIdSchema.make(row.contact_id),
              currentStepId:
                row.current_step_id === null
                  ? null
                  : StepIdSchema.make(row.current_step_id),
              hopDepth: row.hop_depth,
              organizationName: row.organization_name,
              postalAddress: row.postal_address,
              runId: AutomationRunIdSchema.make(row.run_id),
              status,
              steps,
              trackingDomain: row.tracking_domain,
              trigger,
              triggerContext,
              versionId: AutomationVersionIdSchema.make(row.version_id),
              wakeAt: toNullableUtc(row.wake_at),
            });
          }),

        completeWaitStep: (input) =>
          withCommittedStepCounts((committedDeltas) =>
            db
              .transaction(() =>
                Effect.gen(function* completeWaitTx() {
                  const organization = yield* currentOrganizationId;

                  const { rows } = yield* db
                    .execute<{
                      readonly automation_id: string;
                      readonly current_step_id: string | null;
                      readonly status: string;
                      readonly wake_at: Date | null;
                    }>(sql`
                    select automation_id, status, current_step_id, wake_at
                    from automation_runs
                    where organization_id = ${organization}
                      and id = ${input.runId}
                    for update
                  `)
                    .pipe(Effect.orDie);

                  const [run] = rows;

                  if (
                    run === undefined ||
                    run.status !== "waiting" ||
                    run.current_step_id !== input.stepId
                  ) {
                    return false;
                  }

                  if (
                    input.expectedWakeAt !== null &&
                    run.wake_at !== null &&
                    DateTime.toEpochMillis(
                      DateTime.fromDateUnsafe(run.wake_at)
                    ) !== DateTime.toEpochMillis(input.expectedWakeAt)
                  ) {
                    return false;
                  }

                  yield* db
                    .execute(sql`
                    update automation_run_steps
                    set status = 'completed', executed_at = now()
                    where organization_id = ${organization}
                      and run_id = ${input.runId}
                      and step_id = ${input.stepId}
                  `)
                    .pipe(Effect.orDie);

                  yield* applyStepCountDelta(
                    {
                      automationId: AutomationIdSchema.make(run.automation_id),
                      organizationId: organization,
                      stepId: input.stepId,
                      versionId: input.versionId,
                      waitingDelta: -1,
                    },
                    committedDeltas
                  );

                  yield* advanceRunCursor(
                    db,
                    organization,
                    input.runId,
                    input.nextStepId
                  );

                  return true;
                })
              )
              .pipe(Effect.orDie)
          ),

        enterWaitStep: (input, onSchedule) =>
          withCommittedStepCounts((committedDeltas) =>
            db
              .transaction(() =>
                Effect.gen(function* enterWaitTx() {
                  const organization = yield* currentOrganizationId;

                  const { rows } = yield* db
                    .execute<{
                      readonly current_step_id: string | null;
                      readonly status: string;
                    }>(sql`
                    select status, current_step_id
                    from automation_runs
                    where organization_id = ${organization}
                      and id = ${input.runId}
                    for update
                  `)
                    .pipe(Effect.orDie);

                  const [run] = rows;

                  if (
                    run === undefined ||
                    run.status !== "running" ||
                    run.current_step_id !== input.stepId
                  ) {
                    return false;
                  }

                  const inserted = yield* db
                    .insert(automationRunSteps)
                    .values({
                      detail: null,
                      organizationId: organization,
                      runId: input.runId,
                      status: "waiting",
                      stepId: input.stepId,
                    })
                    .onConflictDoNothing({
                      target: [
                        automationRunSteps.runId,
                        automationRunSteps.stepId,
                      ],
                    })
                    .returning({ stepId: automationRunSteps.stepId })
                    .pipe(Effect.orDie);

                  if (inserted.length === 0) {
                    return false;
                  }

                  yield* db
                    .execute(sql`
                    update automation_runs
                    set status = 'waiting',
                      wake_at = ${DateTime.formatIso(input.wakeAt)},
                      updated_at = now()
                    where organization_id = ${organization}
                      and id = ${input.runId}
                  `)
                    .pipe(Effect.orDie);

                  yield* applyStepCountDelta(
                    {
                      automationId: input.automationId,
                      enteredDelta: 1,
                      organizationId: organization,
                      stepId: input.stepId,
                      versionId: input.versionId,
                      waitingDelta: 1,
                    },
                    committedDeltas
                  );

                  yield* onSchedule();

                  return true;
                })
              )
              .pipe(Effect.orDie)
          ),

        completeStepAndAdvance: (input) =>
          withCommittedStepCounts((committedDeltas) =>
            db
              .transaction(() =>
                Effect.gen(function* completeStepTx() {
                  const organization = yield* currentOrganizationId;

                  const { rows } = yield* db
                    .execute<{
                      readonly current_step_id: string | null;
                      readonly status: string;
                    }>(sql`
                    select status, current_step_id
                    from automation_runs
                    where organization_id = ${organization}
                      and id = ${input.runId}
                    for update
                  `)
                    .pipe(Effect.orDie);

                  const [run] = rows;

                  if (
                    run === undefined ||
                    run.status !== "running" ||
                    run.current_step_id !== input.stepId
                  ) {
                    return false;
                  }

                  const inserted = yield* db
                    .insert(automationRunSteps)
                    .values({
                      detail: input.detail,
                      organizationId: organization,
                      runId: input.runId,
                      status: input.status,
                      stepId: input.stepId,
                    })
                    .onConflictDoNothing({
                      target: [
                        automationRunSteps.runId,
                        automationRunSteps.stepId,
                      ],
                    })
                    .returning({ stepId: automationRunSteps.stepId })
                    .pipe(Effect.orDie);

                  if (inserted.length > 0) {
                    yield* applyStepCountDelta(
                      {
                        automationId: input.automationId,
                        enteredDelta: 1,
                        organizationId: organization,
                        stepId: input.stepId,
                        versionId: input.versionId,
                      },
                      committedDeltas
                    );
                  }

                  yield* advanceRunCursor(
                    db,
                    organization,
                    input.runId,
                    input.nextStepId
                  );

                  return true;
                })
              )
              .pipe(Effect.orDie)
          ),

        completeExitStep: (input) =>
          withCommittedStepCounts((committedDeltas) =>
            db
              .transaction(() =>
                Effect.gen(function* completeExitTx() {
                  const organization = yield* currentOrganizationId;

                  const { rows } = yield* db
                    .execute<{
                      readonly current_step_id: string | null;
                      readonly status: string;
                    }>(sql`
                    select status, current_step_id
                    from automation_runs
                    where organization_id = ${organization}
                      and id = ${input.runId}
                    for update
                  `)
                    .pipe(Effect.orDie);

                  const [run] = rows;

                  if (
                    run === undefined ||
                    run.status !== "running" ||
                    run.current_step_id !== input.stepId
                  ) {
                    return false;
                  }

                  const inserted = yield* db
                    .insert(automationRunSteps)
                    .values({
                      detail: null,
                      organizationId: organization,
                      runId: input.runId,
                      status: "completed",
                      stepId: input.stepId,
                    })
                    .onConflictDoNothing({
                      target: [
                        automationRunSteps.runId,
                        automationRunSteps.stepId,
                      ],
                    })
                    .returning({ stepId: automationRunSteps.stepId })
                    .pipe(Effect.orDie);

                  if (inserted.length > 0) {
                    yield* applyStepCountDelta(
                      {
                        automationId: input.automationId,
                        enteredDelta: 1,
                        exitedDelta: 1,
                        organizationId: organization,
                        stepId: input.stepId,
                        versionId: input.versionId,
                      },
                      committedDeltas
                    );
                  }

                  yield* db
                    .execute(sql`
                    update automation_runs
                    set status = 'exited',
                      current_step_id = null,
                      wake_at = null,
                      completed_at = now(),
                      updated_at = now()
                    where organization_id = ${organization}
                      and id = ${input.runId}
                  `)
                    .pipe(Effect.orDie);

                  return true;
                })
              )
              .pipe(Effect.orDie)
          ),

        executeTagStep: (input) =>
          withCommittedStepCounts((committedDeltas) =>
            db
              .transaction(() =>
                Effect.gen(function* tagStepTx() {
                  const organization = yield* currentOrganizationId;

                  const { rows: runRows } = yield* db
                    .execute<{
                      readonly current_step_id: string | null;
                      readonly status: string;
                    }>(sql`
                  select status, current_step_id
                  from automation_runs
                  where organization_id = ${organization}
                    and id = ${input.runId}
                  for update
                `)
                    .pipe(Effect.orDie);

                  const [run] = runRows;

                  if (
                    run === undefined ||
                    run.status !== "running" ||
                    run.current_step_id !== input.stepId
                  ) {
                    return {
                      _tag: "already_executed",
                    } satisfies MutationStepOutcome;
                  }

                  const [existingStep] = yield* db
                    .select({ stepId: automationRunSteps.stepId })
                    .from(automationRunSteps)
                    .where(
                      and(
                        eq(automationRunSteps.runId, input.runId),
                        eq(automationRunSteps.stepId, input.stepId)
                      )
                    )
                    .pipe(Effect.orDie);

                  if (existingStep !== undefined) {
                    yield* advanceRunCursor(
                      db,
                      organization,
                      input.runId,
                      input.nextStepId
                    );

                    return {
                      _tag: "already_executed",
                    } satisfies MutationStepOutcome;
                  }

                  const [foundTag] = yield* db
                    .select({ id: tags.id })
                    .from(tags)
                    .where(
                      and(
                        eq(tags.organizationId, organization),
                        eq(tags.id, input.tagId)
                      )
                    )
                    .for("key share")
                    .pipe(Effect.orDie);

                  let stepStatus: "completed" | "skipped" = "completed";
                  let detail: string | null = null;
                  let changed = false;

                  if (foundTag === undefined) {
                    stepStatus = "skipped";
                    detail = "Tag no longer exists.";
                  } else if (input.action === "add") {
                    const [counted] = yield* db
                      .select({ total: count() })
                      .from(contactTags)
                      .where(
                        and(
                          eq(contactTags.organizationId, organization),
                          eq(contactTags.contactId, input.contactId)
                        )
                      )
                      .pipe(Effect.orDie);

                    const [already] = yield* db
                      .select({ tagId: contactTags.tagId })
                      .from(contactTags)
                      .where(
                        and(
                          eq(contactTags.organizationId, organization),
                          eq(contactTags.contactId, input.contactId),
                          eq(contactTags.tagId, input.tagId)
                        )
                      )
                      .pipe(Effect.orDie);

                    if (
                      already === undefined &&
                      (counted?.total ?? 0) >= MAX_TAGS_PER_CONTACT
                    ) {
                      stepStatus = "skipped";
                      detail = `Contact reached the maximum of ${MAX_TAGS_PER_CONTACT} tags.`;
                    } else if (already === undefined) {
                      const inserted = yield* db
                        .insert(contactTags)
                        .values({
                          contactId: input.contactId,
                          organizationId: organization,
                          tagId: input.tagId,
                        })
                        .onConflictDoNothing({
                          target: [contactTags.contactId, contactTags.tagId],
                        })
                        .returning({ tagId: contactTags.tagId })
                        .pipe(Effect.orDie);

                      changed = inserted.length > 0;
                    }
                  } else {
                    const deleted = yield* db
                      .delete(contactTags)
                      .where(
                        and(
                          eq(contactTags.organizationId, organization),
                          eq(contactTags.contactId, input.contactId),
                          eq(contactTags.tagId, input.tagId)
                        )
                      )
                      .returning({ tagId: contactTags.tagId })
                      .pipe(Effect.orDie);

                    changed = deleted.length > 0;
                  }

                  yield* db
                    .insert(automationRunSteps)
                    .values({
                      detail,
                      organizationId: organization,
                      runId: input.runId,
                      status: stepStatus,
                      stepId: input.stepId,
                    })
                    .onConflictDoNothing({
                      target: [
                        automationRunSteps.runId,
                        automationRunSteps.stepId,
                      ],
                    })
                    .pipe(Effect.orDie);

                  yield* applyStepCountDelta(
                    {
                      automationId: input.automationId,
                      enteredDelta: 1,
                      organizationId: organization,
                      stepId: input.stepId,
                      versionId: input.versionId,
                    },
                    committedDeltas
                  );

                  yield* advanceRunCursor(
                    db,
                    organization,
                    input.runId,
                    input.nextStepId
                  );

                  if (stepStatus === "skipped") {
                    return {
                      _tag: "skipped",
                      detail: detail ?? "Skipped.",
                    } satisfies MutationStepOutcome;
                  }

                  return {
                    _tag: "applied",
                    changed,
                  } satisfies MutationStepOutcome;
                })
              )
              .pipe(Effect.orDie)
          ),

        executeUpdateFieldStep: (input) =>
          withCommittedStepCounts((committedDeltas) =>
            db
              .transaction(() =>
                Effect.gen(function* updateFieldStepTx() {
                  const organization = yield* currentOrganizationId;

                  const { rows: runRows } = yield* db
                    .execute<{
                      readonly current_step_id: string | null;
                      readonly status: string;
                    }>(sql`
                  select status, current_step_id
                  from automation_runs
                  where organization_id = ${organization}
                    and id = ${input.runId}
                  for update
                `)
                    .pipe(Effect.orDie);

                  const [run] = runRows;

                  if (
                    run === undefined ||
                    run.status !== "running" ||
                    run.current_step_id !== input.stepId
                  ) {
                    return {
                      _tag: "already_executed",
                    } satisfies MutationStepOutcome;
                  }

                  const [existingStep] = yield* db
                    .select({ stepId: automationRunSteps.stepId })
                    .from(automationRunSteps)
                    .where(
                      and(
                        eq(automationRunSteps.runId, input.runId),
                        eq(automationRunSteps.stepId, input.stepId)
                      )
                    )
                    .pipe(Effect.orDie);

                  if (existingStep !== undefined) {
                    yield* advanceRunCursor(
                      db,
                      organization,
                      input.runId,
                      input.nextStepId
                    );

                    return {
                      _tag: "already_executed",
                    } satisfies MutationStepOutcome;
                  }

                  const [field] = yield* db
                    .select({
                      id: contactFields.id,
                      type: contactFields.type,
                    })
                    .from(contactFields)
                    .where(
                      and(
                        eq(contactFields.organizationId, organization),
                        eq(contactFields.key, input.fieldKey)
                      )
                    )
                    .for("key share")
                    .pipe(Effect.orDie);

                  let stepStatus: "completed" | "skipped" = "completed";
                  let detail: string | null = null;
                  let changed = false;

                  if (field === undefined) {
                    stepStatus = "skipped";
                    detail = `Custom field "${input.fieldKey}" no longer exists.`;
                  } else if (input.value === null) {
                    const deleted = yield* db
                      .delete(contactFieldValues)
                      .where(
                        and(
                          eq(contactFieldValues.organizationId, organization),
                          eq(contactFieldValues.contactId, input.contactId),
                          eq(contactFieldValues.fieldId, field.id)
                        )
                      )
                      .returning({ fieldId: contactFieldValues.fieldId })
                      .pipe(Effect.orDie);

                    changed = deleted.length > 0;
                  } else {
                    const fieldType = yield* decodeContactFieldType(
                      field.type
                    ).pipe(Effect.orDie);

                    const validated = validateContactFieldValue(
                      fieldType,
                      input.value
                    );

                    if (validated.ok) {
                      const rowValues = toContactFieldValueRow(
                        organization,
                        input.contactId,
                        field.id,
                        validated.value
                      );

                      yield* db
                        .insert(contactFieldValues)
                        .values(rowValues)
                        .onConflictDoUpdate({
                          set: {
                            updatedAt: sql`now()`,
                            valueBoolean: rowValues.valueBoolean,
                            valueDate: rowValues.valueDate,
                            valueNumber: rowValues.valueNumber,
                            valueText: rowValues.valueText,
                          },
                          target: [
                            contactFieldValues.contactId,
                            contactFieldValues.fieldId,
                          ],
                        })
                        .pipe(Effect.orDie);

                      changed = true;
                    } else {
                      stepStatus = "skipped";
                      ({ detail } = validated);
                    }
                  }

                  yield* db
                    .insert(automationRunSteps)
                    .values({
                      detail,
                      organizationId: organization,
                      runId: input.runId,
                      status: stepStatus,
                      stepId: input.stepId,
                    })
                    .onConflictDoNothing({
                      target: [
                        automationRunSteps.runId,
                        automationRunSteps.stepId,
                      ],
                    })
                    .pipe(Effect.orDie);

                  yield* applyStepCountDelta(
                    {
                      automationId: input.automationId,
                      enteredDelta: 1,
                      organizationId: organization,
                      stepId: input.stepId,
                      versionId: input.versionId,
                    },
                    committedDeltas
                  );

                  yield* advanceRunCursor(
                    db,
                    organization,
                    input.runId,
                    input.nextStepId
                  );

                  if (stepStatus === "skipped") {
                    return {
                      _tag: "skipped",
                      detail: detail ?? "Skipped.",
                    } satisfies MutationStepOutcome;
                  }

                  return {
                    _tag: "applied",
                    changed,
                  } satisfies MutationStepOutcome;
                })
              )
              .pipe(Effect.orDie)
          ),

        evaluateBranchCondition: (input) =>
          Effect.gen(function* evalBranch() {
            const organization = yield* currentOrganizationId;
            const { condition } = input;

            if (condition.kind === "clicked_step") {
              if (condition.url === null) {
                const { rows } = yield* db
                  .execute(sql`
                  select 1
                  from automation_deliveries
                  where organization_id = ${organization}
                    and run_id = ${input.runId}
                    and step_id = ${condition.stepId}
                    and clicked_at is not null
                  limit 1
                `)
                  .pipe(Effect.orDie);

                return rows.length > 0;
              }

              const { rows } = yield* db
                .execute(sql`
                select 1
                from delivery_events
                where organization_id = ${organization}
                  and automation_run_id = ${input.runId}
                  and automation_step_id = ${condition.stepId}
                  and kind = 'clicked'
                  and url = ${condition.url}
                limit 1
              `)
                .pipe(Effect.orDie);

              return rows.length > 0;
            }

            if (condition.kind === "opened_step") {
              if (condition.excludeMachineOpens) {
                const { rows } = yield* db
                  .execute(sql`
                  select 1
                  from delivery_events
                  where organization_id = ${organization}
                    and automation_run_id = ${input.runId}
                    and automation_step_id = ${condition.stepId}
                    and kind = 'opened'
                    and coalesce(likely_machine_open, false) = false
                  limit 1
                `)
                  .pipe(Effect.orDie);

                return rows.length > 0;
              }

              const { rows } = yield* db
                .execute(sql`
                select 1
                from automation_deliveries
                where organization_id = ${organization}
                  and run_id = ${input.runId}
                  and step_id = ${condition.stepId}
                  and opened_at is not null
                limit 1
              `)
                .pipe(Effect.orDie);

              return rows.length > 0;
            }

            if (condition.kind === "has_tag") {
              const { rows } = yield* db
                .execute(sql`
                select 1
                from contact_tags
                where organization_id = ${organization}
                  and contact_id = ${input.contactId}
                  and tag_id = ${condition.tagId}
                limit 1
              `)
                .pipe(Effect.orDie);

              return rows.length > 0;
            }

            if (condition.kind === "field_value") {
              const [row] = yield* db
                .select({
                  type: contactFields.type,
                  valueBoolean: contactFieldValues.valueBoolean,
                  valueDate: contactFieldValues.valueDate,
                  valueNumber: contactFieldValues.valueNumber,
                  valueText: contactFieldValues.valueText,
                })
                .from(contactFields)
                .leftJoin(
                  contactFieldValues,
                  and(
                    eq(
                      contactFieldValues.organizationId,
                      contactFields.organizationId
                    ),
                    eq(contactFieldValues.fieldId, contactFields.id),
                    eq(contactFieldValues.contactId, input.contactId)
                  )
                )
                .where(
                  and(
                    eq(contactFields.organizationId, organization),
                    eq(contactFields.key, condition.fieldKey)
                  )
                )
                .pipe(Effect.orDie);

              const actual =
                row === undefined ? null : extractContactFieldValue(row);

              return compareScalar(actual, condition.operator, condition.value);
            }

            const props = input.triggerContext.eventProperties ?? {};

            const actual = Object.hasOwn(props, condition.propertyKey)
              ? props[condition.propertyKey]
              : undefined;

            return compareScalar(actual, condition.operator, condition.value);
          }),

        claimSendStep: (input) =>
          withCommittedStepCounts((committedDeltas) =>
            db
              .transaction(() =>
                Effect.gen(function* claimSendTx() {
                  const organization = yield* currentOrganizationId;

                  const triggerListId =
                    input.trigger.kind === "list_joined"
                      ? input.trigger.listId
                      : null;

                  // WARNING: `org` locks `organizations for share` first and `run_row` locks `automation_runs for update` second, preserving exact lock order while collapsing org, run, existing-step, contact, suppression, and subscription consent reads into one statement.
                  const { rows: snapshotRows } = yield* db
                    .execute<ClaimSendSnapshot>(sql`
                  with org as materialized (
                    select
                      id,
                      name,
                      postal_address,
                      suspended_at,
                      tracking_domain,
                      tracking_domain_verified_at
                    from organizations
                    where id = ${organization}
                    for share
                  ),
                  run_row as materialized (
                    select
                      ar.status,
                      ar.current_step_id,
                      a.status as automation_status
                    from automation_runs ar
                    join automations a
                      on a.organization_id = ar.organization_id
                      and a.id = ar.automation_id
                    where ar.organization_id = ${organization}
                      and ar.id = ${input.runId}
                      and exists (select 1 from org where suspended_at is null)
                    for update of ar
                  )
                  select
                    o.name as org_name,
                    o.postal_address as org_postal_address,
                    o.suspended_at as org_suspended_at,
                    o.tracking_domain as org_tracking_domain,
                    o.tracking_domain_verified_at as org_tracking_domain_verified_at,
                    r.status as run_status,
                    r.current_step_id as run_current_step_id,
                    r.automation_status,
                    rs.status as existing_step_status,
                    rs.executed_at as existing_step_executed_at,
                    c.id as contact_id,
                    c.email as contact_email,
                    c.opted_out_at as contact_opted_out_at,
                    case
                      when c.id is null or c.opted_out_at is not null then false
                      else exists (
                        select 1
                        from suppressions s
                        where s.organization_id = ${organization}
                          and lower(s.email) = lower(c.email)
                      )
                    end as is_suppressed,
                    case
                      when c.id is null or ${triggerListId}::text is null then false
                      else exists (
                        select 1
                        from subscriptions sub
                        where sub.organization_id = ${organization}
                          and sub.contact_id = c.id
                          and sub.list_id = ${triggerListId}
                          and sub.status = 'subscribed'
                      )
                    end as has_trigger_list_sub,
                    coalesce(sub_counts.total_count, 0)::int as total_sub_count,
                    coalesce(sub_counts.subscribed_count, 0)::int as subscribed_count
                  from org o
                  left join run_row r on true
                  left join automation_run_steps rs
                    on rs.organization_id = ${organization}
                    and rs.run_id = ${input.runId}
                    and rs.step_id = ${input.stepId}
                  left join contacts c
                    on c.organization_id = ${organization}
                    and c.id = ${input.contactId}
                  left join lateral (
                    select
                      count(*)::int as total_count,
                      (count(*) filter (where status = 'subscribed'))::int as subscribed_count
                    from subscriptions sub
                    where ${triggerListId}::text is null
                      and c.id is not null
                      and sub.organization_id = ${organization}
                      and sub.contact_id = c.id
                  ) sub_counts on true
                `)
                    .pipe(Effect.orDie);

                  const [snapshot] = snapshotRows;
                  const now = yield* DateTime.now;

                  const decision = evaluateClaimSendSnapshot(
                    snapshot,
                    input.stepId,
                    input.trigger,
                    DateTime.toEpochMillis(now)
                  );

                  if (decision._tag === "return") {
                    return decision.result satisfies SendStepClaimResult;
                  }

                  if (decision._tag === "fail_stale") {
                    yield* db
                      .execute(sql`
                    update automation_run_steps
                    set status = 'failed',
                      detail = 'Send attempt timed out before provider confirmation.',
                      executed_at = now()
                    where organization_id = ${organization}
                      and run_id = ${input.runId}
                      and step_id = ${input.stepId}
                      and status = 'waiting'
                  `)
                      .pipe(Effect.orDie);

                    yield* applyStepCountDelta(
                      {
                        automationId: input.automationId,
                        enteredDelta: 1,
                        exitedDelta: 1,
                        failedDelta: 1,
                        organizationId: organization,
                        stepId: input.stepId,
                        versionId: input.versionId,
                      },
                      committedDeltas
                    );

                    yield* db
                      .execute(sql`
                    update automation_runs
                    set status = 'failed',
                      current_step_id = null,
                      wake_at = null,
                      completed_at = now(),
                      updated_at = now()
                    where organization_id = ${organization}
                      and id = ${input.runId}
                      and status = 'running'
                  `)
                      .pipe(Effect.orDie);

                    return {
                      _tag: "not_runnable",
                    } satisfies SendStepClaimResult;
                  }

                  if (decision._tag === "block_consent") {
                    const inserted = yield* db
                      .insert(automationRunSteps)
                      .values({
                        detail:
                          "Contact no longer consents, opted out, or is suppressed.",
                        organizationId: organization,
                        runId: input.runId,
                        status: "skipped",
                        stepId: input.stepId,
                      })
                      .onConflictDoNothing({
                        target: [
                          automationRunSteps.runId,
                          automationRunSteps.stepId,
                        ],
                      })
                      .returning({ stepId: automationRunSteps.stepId })
                      .pipe(Effect.orDie);

                    if (inserted.length > 0) {
                      yield* applyStepCountDelta(
                        {
                          automationId: input.automationId,
                          enteredDelta: 1,
                          exitedDelta: 1,
                          organizationId: organization,
                          stepId: input.stepId,
                          versionId: input.versionId,
                        },
                        committedDeltas
                      );
                    }

                    yield* db
                      .execute(sql`
                    update automation_runs
                    set status = 'exited',
                      current_step_id = null,
                      wake_at = null,
                      completed_at = now(),
                      updated_at = now()
                    where organization_id = ${organization}
                      and id = ${input.runId}
                  `)
                      .pipe(Effect.orDie);

                    return {
                      _tag: "blocked_consent",
                    } satisfies SendStepClaimResult;
                  }

                  const { contactEmail, snapshot: readySnapshot } = decision;

                  // WARNING: PK (run_id, step_id) guarantees at most one worker can ever claim and send this Send Step in this Run (ADR 0026).
                  const claimed = yield* db
                    .insert(automationRunSteps)
                    .values({
                      detail: "Sending",
                      organizationId: organization,
                      runId: input.runId,
                      status: "waiting",
                      stepId: input.stepId,
                    })
                    .onConflictDoNothing({
                      target: [
                        automationRunSteps.runId,
                        automationRunSteps.stepId,
                      ],
                    })
                    .returning({ stepId: automationRunSteps.stepId })
                    .pipe(Effect.orDie);

                  if (claimed.length === 0) {
                    return {
                      _tag: "in_flight",
                    } satisfies SendStepClaimResult;
                  }

                  const contactFieldsMap =
                    input.loadContactFields === false
                      ? new Map<string, Record<string, never>>()
                      : groupContactFieldValuesByContact(
                          yield* db
                            .select({
                              contactId: contactFieldValues.contactId,
                              key: contactFields.key,
                              type: contactFields.type,
                              valueBoolean: contactFieldValues.valueBoolean,
                              valueDate: contactFieldValues.valueDate,
                              valueNumber: contactFieldValues.valueNumber,
                              valueText: contactFieldValues.valueText,
                            })
                            .from(contactFieldValues)
                            .innerJoin(
                              contactFields,
                              and(
                                eq(
                                  contactFields.organizationId,
                                  contactFieldValues.organizationId
                                ),
                                eq(contactFields.id, contactFieldValues.fieldId)
                              )
                            )
                            .where(
                              and(
                                eq(
                                  contactFieldValues.organizationId,
                                  organization
                                ),
                                eq(
                                  contactFieldValues.contactId,
                                  input.contactId
                                )
                              )
                            )
                            .pipe(Effect.orDie)
                        );

                  return {
                    _tag: "claimed",
                    contactEmail,
                    contactFields: contactFieldsMap.get(input.contactId) ?? {},
                    organizationName: readySnapshot.org_name,
                    postalAddress: readySnapshot.org_postal_address,
                    trackingDomain: readySnapshot.org_tracking_domain,
                    trackingDomainVerifiedAt: toNullableUtc(
                      readySnapshot.org_tracking_domain_verified_at
                    ),
                  } satisfies SendStepClaimResult;
                })
              )
              .pipe(Effect.orDie)
          ),

        releaseSendStepClaim: (input) =>
          Effect.gen(function* releaseClaim() {
            const organization = yield* currentOrganizationId;

            yield* db
              .execute(sql`
              delete from automation_run_steps
              where organization_id = ${organization}
                and run_id = ${input.runId}
                and step_id = ${input.stepId}
                and status = 'waiting'
                and not exists (
                  select 1 from automation_deliveries ad
                  where ad.organization_id = ${organization}
                    and ad.run_id = ${input.runId}
                    and ad.step_id = ${input.stepId}
                )
            `)
              .pipe(Effect.orDie);
          }),

        recordSendStepSent: (input) =>
          withCommittedStepCounts((committedDeltas) =>
            db
              .transaction(() =>
                Effect.gen(function* recordSentTx() {
                  const organization = yield* currentOrganizationId;

                  const { rows: runRows } = yield* db
                    .execute<{
                      readonly current_step_id: string | null;
                      readonly status: string;
                    }>(sql`
                    select status, current_step_id
                    from automation_runs
                    where organization_id = ${organization}
                      and id = ${input.runId}
                    for update
                  `)
                    .pipe(Effect.orDie);

                  const [run] = runRows;
                  const sentAtIso = DateTime.formatIso(input.sentAt);

                  const messageId =
                    input.providerMessageId.length > 0
                      ? input.providerMessageId
                      : null;

                  const { rows: sentResultRows } = yield* (
                    coalesceStepCounts
                      ? db.execute<{ readonly inserted: boolean }>(sql`
                        with updated_step as (
                          update automation_run_steps
                          set status = 'completed',
                            detail = null,
                            executed_at = ${sentAtIso}::timestamptz
                          where organization_id = ${organization}
                            and run_id = ${input.runId}
                            and step_id = ${input.stepId}
                        ),
                        inserted_delivery as (
                          insert into automation_deliveries (
                            organization_id,
                            run_id,
                            step_id,
                            contact_id,
                            email,
                            provider_message_id,
                            sent_at
                          )
                          values (
                            ${organization},
                            ${input.runId},
                            ${input.stepId},
                            ${input.contactId},
                            ${input.contactEmail},
                            ${messageId},
                            ${sentAtIso}::timestamptz
                          )
                          on conflict (run_id, step_id) do nothing
                          returning step_id
                        ),
                        events as (
                          insert into delivery_events (
                            organization_id,
                            automation_run_id,
                            automation_step_id,
                            contact_id,
                            kind,
                            provider_message_id,
                            occurred_at
                          )
                          select
                            ${organization},
                            ${input.runId},
                            ${input.stepId},
                            ${input.contactId},
                            'sent',
                            ${messageId},
                            ${sentAtIso}::timestamptz
                          from inserted_delivery
                        ),
                        engagement as (
                          insert into contact_engagement (
                            organization_id,
                            contact_id,
                            sent_count,
                            last_sent_at
                          )
                          select
                            ${organization},
                            c.id,
                            1,
                            ${sentAtIso}::timestamptz
                          from contacts as c
                          where c.organization_id = ${organization}
                            and c.id = ${input.contactId}
                            and exists (select 1 from inserted_delivery)
                          on conflict (contact_id) do update
                            set sent_count = contact_engagement.sent_count + 1,
                              last_sent_at = greatest(
                                coalesce(contact_engagement.last_sent_at, ${sentAtIso}::timestamptz),
                                ${sentAtIso}::timestamptz
                              ),
                              updated_at = now()
                        )
                        select exists (select 1 from inserted_delivery) as inserted
                      `)
                      : db.execute<{ readonly inserted: boolean }>(sql`
                        with updated_step as (
                          update automation_run_steps
                          set status = 'completed',
                            detail = null,
                            executed_at = ${sentAtIso}::timestamptz
                          where organization_id = ${organization}
                            and run_id = ${input.runId}
                            and step_id = ${input.stepId}
                        ),
                        inserted_delivery as (
                          insert into automation_deliveries (
                            organization_id,
                            run_id,
                            step_id,
                            contact_id,
                            email,
                            provider_message_id,
                            sent_at
                          )
                          values (
                            ${organization},
                            ${input.runId},
                            ${input.stepId},
                            ${input.contactId},
                            ${input.contactEmail},
                            ${messageId},
                            ${sentAtIso}::timestamptz
                          )
                          on conflict (run_id, step_id) do nothing
                          returning step_id
                        ),
                        events as (
                          insert into delivery_events (
                            organization_id,
                            automation_run_id,
                            automation_step_id,
                            contact_id,
                            kind,
                            provider_message_id,
                            occurred_at
                          )
                          select
                            ${organization},
                            ${input.runId},
                            ${input.stepId},
                            ${input.contactId},
                            'sent',
                            ${messageId},
                            ${sentAtIso}::timestamptz
                          from inserted_delivery
                        ),
                        engagement as (
                          insert into contact_engagement (
                            organization_id,
                            contact_id,
                            sent_count,
                            last_sent_at
                          )
                          select
                            ${organization},
                            c.id,
                            1,
                            ${sentAtIso}::timestamptz
                          from contacts as c
                          where c.organization_id = ${organization}
                            and c.id = ${input.contactId}
                            and exists (select 1 from inserted_delivery)
                          on conflict (contact_id) do update
                            set sent_count = contact_engagement.sent_count + 1,
                              last_sent_at = greatest(
                                coalesce(contact_engagement.last_sent_at, ${sentAtIso}::timestamptz),
                                ${sentAtIso}::timestamptz
                              ),
                              updated_at = now()
                        ),
                        step_counts as (
                          insert into automation_step_counts (
                            organization_id,
                            automation_id,
                            version_id,
                            step_id,
                            entered,
                            waiting,
                            sent,
                            exited
                          )
                          select
                            ${organization},
                            ${input.automationId},
                            ${input.versionId},
                            ${input.stepId},
                            1,
                            0,
                            1,
                            0
                          from inserted_delivery
                          on conflict (organization_id, version_id, step_id) do update
                            set entered = automation_step_counts.entered + 1,
                              sent = automation_step_counts.sent + 1,
                              updated_at = now()
                        )
                        select exists (select 1 from inserted_delivery) as inserted
                      `)
                  ).pipe(Effect.orDie);

                  if (
                    coalesceStepCounts &&
                    sentResultRows[0]?.inserted === true
                  ) {
                    committedDeltas.push({
                      automationId: input.automationId,
                      enteredDelta: 1,
                      organizationId: organization,
                      sentDelta: 1,
                      stepId: input.stepId,
                      versionId: input.versionId,
                    });
                  }

                  if (
                    run === undefined ||
                    run.current_step_id !== input.stepId
                  ) {
                    return false;
                  }

                  if (run.status === "running") {
                    yield* advanceRunCursor(
                      db,
                      organization,
                      input.runId,
                      input.nextStepId
                    );

                    return input.nextStepId !== null;
                  }

                  if (run.status === "paused") {
                    yield* input.nextStepId === null
                      ? advanceRunCursor(db, organization, input.runId, null)
                      : db
                          .execute(sql`
                          update automation_runs
                          set current_step_id = ${input.nextStepId},
                            wake_at = null,
                            updated_at = now()
                          where organization_id = ${organization}
                            and id = ${input.runId}
                            and status = 'paused'
                        `)
                          .pipe(Effect.orDie);

                    return false;
                  }

                  return false;
                })
              )
              .pipe(Effect.orDie)
          ),

        recordSendStepFailed: (input) =>
          withCommittedStepCounts((committedDeltas) =>
            db
              .transaction(() =>
                Effect.gen(function* recordFailedTx() {
                  const organization = yield* currentOrganizationId;

                  const { rows: runRows } = yield* db
                    .execute<{
                      readonly current_step_id: string | null;
                      readonly status: string;
                    }>(sql`
                  select status, current_step_id
                  from automation_runs
                  where organization_id = ${organization}
                    and id = ${input.runId}
                  for update
                `)
                    .pipe(Effect.orDie);

                  const [run] = runRows;

                  if (
                    run === undefined ||
                    run.status !== "running" ||
                    run.current_step_id !== input.stepId
                  ) {
                    return;
                  }

                  const [existingStep] = yield* db
                    .select({ status: automationRunSteps.status })
                    .from(automationRunSteps)
                    .where(
                      and(
                        eq(automationRunSteps.runId, input.runId),
                        eq(automationRunSteps.stepId, input.stepId)
                      )
                    )
                    .pipe(Effect.orDie);

                  if (
                    existingStep !== undefined &&
                    existingStep.status !== "waiting"
                  ) {
                    return;
                  }

                  yield* db
                    .insert(automationRunSteps)
                    .values({
                      detail: input.detail,
                      organizationId: organization,
                      runId: input.runId,
                      status: "failed",
                      stepId: input.stepId,
                    })
                    .onConflictDoUpdate({
                      set: {
                        detail: input.detail,
                        executedAt: sql`now()`,
                        status: "failed",
                      },
                      target: [
                        automationRunSteps.runId,
                        automationRunSteps.stepId,
                      ],
                    })
                    .pipe(Effect.orDie);

                  yield* applyStepCountDelta(
                    {
                      automationId: input.automationId,
                      enteredDelta: 1,
                      exitedDelta: 1,
                      failedDelta: 1,
                      organizationId: organization,
                      stepId: input.stepId,
                      versionId: input.versionId,
                    },
                    committedDeltas
                  );

                  yield* db
                    .execute(sql`
                  update automation_runs
                  set status = 'failed',
                    current_step_id = null,
                    wake_at = null,
                    completed_at = now(),
                    updated_at = now()
                  where organization_id = ${organization}
                    and id = ${input.runId}
                    and status = 'running'
                `)
                    .pipe(Effect.orDie);

                  if (input.syncBounce !== undefined) {
                    const { contactEmail, contactId, kind } = input.syncBounce;
                    const isHardBounce = kind === "hard-bounce";
                    const eventKind = isHardBounce ? "bounced" : "soft-bounced";

                    const hardBouncedAtSql = isHardBounce
                      ? sql`now()`
                      : sql`null`;

                    const softBouncedAtSql = isHardBounce
                      ? sql`null`
                      : sql`now()`;

                    const { rows: insertedDelivery } = yield* db
                      .execute(sql`
                    insert into automation_deliveries (
                      organization_id,
                      run_id,
                      step_id,
                      contact_id,
                      email,
                      provider_message_id,
                      hard_bounced_at,
                      soft_bounced_at
                    )
                    values (
                      ${organization},
                      ${input.runId},
                      ${input.stepId},
                      ${contactId},
                      ${contactEmail},
                      null,
                      ${hardBouncedAtSql},
                      ${softBouncedAtSql}
                    )
                    on conflict (run_id, step_id) do nothing
                    returning 1
                  `)
                      .pipe(Effect.orDie);

                    if (insertedDelivery.length > 0) {
                      yield* db
                        .execute(sql`
                      insert into delivery_events (
                        organization_id,
                        automation_run_id,
                        automation_step_id,
                        contact_id,
                        kind,
                        provider_message_id
                      )
                      values (
                        ${organization},
                        ${input.runId},
                        ${input.stepId},
                        ${contactId},
                        ${eventKind},
                        null
                      )
                    `)
                        .pipe(Effect.orDie);

                      yield* db
                        .execute(sql`
                      insert into contact_engagement (
                        organization_id,
                        contact_id,
                        bounced_count
                      )
                      select ${organization}, c.id, 1
                      from contacts as c
                      where c.organization_id = ${organization}
                        and c.id = ${contactId}
                      on conflict (contact_id) do update
                        set bounced_count = contact_engagement.bounced_count + 1,
                          updated_at = now()
                    `)
                        .pipe(Effect.orDie);

                      yield* suppressAddressForFeedback(
                        db,
                        random,
                        organization,
                        contactEmail,
                        kind
                      ).pipe(Effect.orDie);
                    }
                  }
                })
              )
              .pipe(Effect.orDie)
          ),

        advancePastExecutedStep: (input) =>
          db
            .transaction(() =>
              Effect.gen(function* advancePastTx() {
                const organization = yield* currentOrganizationId;

                const { rows } = yield* db
                  .execute<{
                    readonly current_step_id: string | null;
                    readonly status: string;
                  }>(sql`
                  select status, current_step_id
                  from automation_runs
                  where organization_id = ${organization}
                    and id = ${input.runId}
                  for update
                `)
                  .pipe(Effect.orDie);

                const [run] = rows;

                if (
                  run === undefined ||
                  run.status !== "running" ||
                  run.current_step_id !== input.stepId
                ) {
                  return;
                }

                yield* advanceRunCursor(
                  db,
                  organization,
                  input.runId,
                  input.nextStepId
                );
              })
            )
            .pipe(Effect.orDie),

        flushStepCounts: flushPendingStepCounts,
      };
    })
  );
};

/** Core Automations in Postgres with immediate `automation_step_counts` writes (used in tests). */
export const AutomationsLive = makeAutomationsLive({
  coalesceStepCounts: false,
});

/** Core Automations in Postgres with 500ms coalesced `automation_step_counts` writes and clean shutdown flush. */
export const AutomationsBatchedLive = makeAutomationsLive({
  coalesceStepCounts: true,
});
