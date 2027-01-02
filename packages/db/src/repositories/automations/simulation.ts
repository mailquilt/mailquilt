import { createHash } from "node:crypto";

import type { Automations, CredentialCipher } from "@repo/core";
import { currentOrganizationId, plainTextOf } from "@repo/core";
import type {
  AutomationDefinition,
  AutomationGoal,
  AutomationId,
  AutomationSimulationStep,
  AutomationStep,
  AutomationTrigger,
  BrandKit,
  ContactFieldValue,
  ContactId,
  OrganizationId,
  StepId,
} from "@repo/domain";
import {
  AutomationVersionNotFound,
  BrandKitSchema,
  collectAutomationReferences,
  ContactNotFound,
  isContactSnoozed,
  normalizePreheaderText,
  renderMarkdownEmailHtml,
  renderMergeTagsHtml,
  renderMergeTagsSubject,
  renderMergeTagsText,
} from "@repo/domain";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Effect, Schema } from "effect";

import { extractContactFieldValue } from "../../helpers/contact-field-values.ts";
import {
  computeSuppressionEmailHash,
  getOrganizationSuppressionHashKeyIfPresent,
} from "../../helpers/suppression-hash.ts";
import { suppressionReasonRankSql } from "../../helpers/suppression-rules.ts";
import {
  contactEvents,
  contactFields,
  contactFieldValues,
  contacts,
  contactTags,
  lists,
  organizations,
  subscriptions,
  suppressions,
  tags,
} from "../../schema.ts";
import {
  compareScalar,
  decodeAutomationSimulationResult,
  loadAutomationById,
} from "./shared.ts";
import type { ScalarValue } from "./shared.ts";

const MAX_SIMULATION_PREVIEW_TEXT_LENGTH = 400;

const decodeBrandKit = Schema.decodeUnknownEffect(BrandKitSchema);

interface SimulationBrandContext {
  readonly brandKit: BrandKit | null;
  readonly organizationName: string | null;
}

const EMPTY_SIMULATION_BRAND_CONTEXT: SimulationBrandContext = {
  brandKit: null,
  organizationName: null,
};

interface SimulationListInfo {
  readonly doubleOptIn: boolean;
  readonly name: string;
}

interface SimulationNames {
  readonly lists: ReadonlyMap<string, SimulationListInfo>;
  readonly tags: ReadonlyMap<string, string>;
}

interface SimulationState {
  readonly brand: SimulationBrandContext;
  readonly contactEmail: string;
  readonly contactId: ContactId;
  readonly eventName: string | null;
  readonly eventProperties: Readonly<
    Record<string, string | number | boolean | null>
  > | null;
  readonly fields: Map<string, ScalarValue>;
  readonly expiredListIds: Set<string>;
  readonly optedOut: boolean;
  readonly snoozed: boolean;
  readonly snoozedUntil: DateTime.Utc | null;
  readonly subscriptionStatuses: Map<string, string>;
  readonly suppressedReason: string | null;
  readonly tagIds: Set<string>;
}

const formatDuration = (schedule: {
  readonly amount: number;
  readonly unit: "days" | "hours" | "minutes";
}) => {
  const unitLabel =
    schedule.amount === 1 ? schedule.unit.slice(0, -1) : schedule.unit;

  return `${schedule.amount} ${unitLabel}`;
};

const formatWaitDuration = (
  schedule: Extract<AutomationStep, { readonly kind: "wait" }>["schedule"]
) => {
  if (schedule.kind === "until") {
    return `Pauses until ${DateTime.formatIso(schedule.until)}.`;
  }

  return `Pauses for ${formatDuration(schedule)}.`;
};

const describeTrigger = (
  trigger: AutomationTrigger,
  names: SimulationNames
) => {
  if (trigger.kind === "list_joined") {
    const listName =
      trigger.listId === null
        ? "Unassigned list"
        : (names.lists.get(trigger.listId)?.name ?? trigger.listId);

    return `Triggers when a contact joins list "${listName}".`;
  }

  if (trigger.kind === "tag_added") {
    const tagName =
      trigger.tagId === null
        ? "Unassigned tag"
        : (names.tags.get(trigger.tagId) ?? trigger.tagId);

    return `Triggers when tag "${tagName}" is added.`;
  }

  if (trigger.kind === "tag_removed") {
    const tagName =
      trigger.tagId === null
        ? "Unassigned tag"
        : (names.tags.get(trigger.tagId) ?? trigger.tagId);

    return `Triggers when tag "${tagName}" is removed.`;
  }

  if (trigger.kind === "field_changed") {
    const fieldName = trigger.fieldKey ?? "unassigned field";

    return trigger.value === null
      ? `Triggers when field "${fieldName}" changes.`
      : `Triggers when field "${fieldName}" changes to "${String(trigger.value)}".`;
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

const summarizeGoal = (goal: AutomationGoal | null | undefined) => {
  if (goal === undefined || goal === null || goal.conditions.length === 0) {
    return null;
  }

  const names = goal.conditions.map((c) => `"${c.eventName}"`);

  return `Exits early when ${names.join(" or ")} occurs.`;
};

const deterministicSplitBucket = (
  automationId: AutomationId,
  stepId: StepId,
  contactId: ContactId
) => {
  const digest = createHash("sha256")
    .update(`${automationId}:${stepId}:${contactId}`, "utf-8")
    .digest();

  const value = digest.readUInt32BE(0);

  return value % 100;
};

const fieldsRecordFromState = (fields: Map<string, ScalarValue>) => {
  const record: Record<string, ContactFieldValue | null> = {};

  for (const [key, value] of fields.entries()) {
    if (value !== undefined) {
      record[key] = value;
    }
  }

  return record;
};

const renderSimulatedEmailPreview = (
  step: Extract<AutomationStep, { readonly kind: "send" }>,
  state: SimulationState
) => {
  const context = {
    email: state.contactEmail,
    event: state.eventProperties ?? undefined,
    fields: fieldsRecordFromState(state.fields),
  };

  const renderedSubject = renderMergeTagsSubject(step.subject, context);

  const renderedPreheader =
    step.preheader === null
      ? null
      : normalizePreheaderText(renderMergeTagsSubject(step.preheader, context));

  const effectiveHtml =
    step.format === "markdown" &&
    step.markdown !== undefined &&
    step.markdown !== null
      ? renderMarkdownEmailHtml(step.markdown, {
          brandKit: state.brand.brandKit,
          organizationName: state.brand.organizationName,
        })
      : step.html;

  const rawText =
    step.text === null
      ? plainTextOf(renderMergeTagsHtml(effectiveHtml, context))
      : renderMergeTagsText(step.text, context);

  const trimmedText = rawText.trim();

  const previewText =
    trimmedText.length <= MAX_SIMULATION_PREVIEW_TEXT_LENGTH
      ? trimmedText
      : `${trimmedText.slice(0, MAX_SIMULATION_PREVIEW_TEXT_LENGTH - 1)}…`;

  return {
    preheader: renderedPreheader,
    subject: renderedSubject,
    text: previewText,
  };
};

const describeWaitForEventCondition = (
  condition: Extract<
    AutomationStep,
    { readonly kind: "wait_for_event" }
  >["condition"]
) => {
  if (condition.kind === "event_recorded") {
    return `event "${condition.eventName}"`;
  }

  if (condition.kind === "clicked_step") {
    return condition.url === null
      ? `verified human click on step "${condition.stepId}"`
      : `verified human click on ${condition.url} in step "${condition.stepId}"`;
  }

  return condition.excludeMachineOpens
    ? `human open on step "${condition.stepId}"`
    : `open on step "${condition.stepId}"`;
};

const evaluateHasTagBranch = (
  tagId: string | null,
  names: SimulationNames,
  state: SimulationState
) => {
  if (tagId === null) {
    return {
      detail: "No tag is selected for this branch, so it evaluates to No.",
      matched: false,
    };
  }

  const matched = state.tagIds.has(tagId);
  const tagName = names.tags.get(tagId) ?? tagId;

  return {
    detail: matched
      ? `Contact has tag "${tagName}".`
      : `Contact does not have tag "${tagName}".`,
    matched,
  };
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
    return evaluateHasTagBranch(condition.tagId, names, state);
  }

  if (condition.kind === "field_value") {
    if (condition.fieldKey === null) {
      return {
        detail:
          "No custom field is selected for this branch, so it evaluates to No.",
        matched: false,
      };
    }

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
  readonly listNames: ReadonlyMap<string, SimulationListInfo>;
  readonly optedOutAt: Date | null;
  readonly snoozed: boolean;
  readonly snoozedUntil: DateTime.Utc | null;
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

  if (input.snoozed) {
    const untilText =
      input.snoozedUntil === null
        ? ""
        : ` until ${DateTime.formatIso(input.snoozedUntil)}`;

    return {
      blockedReason: `Contact has paused marketing emails${untilText}.`,
      hasSendConsent: false,
      sendConsentDetail: `Skipped because contact has paused marketing emails${untilText}.`,
    };
  }

  if (input.trigger.kind === "list_joined") {
    if (input.trigger.listId === null) {
      return {
        blockedReason: null,
        hasSendConsent: false,
        sendConsentDetail: "Skipped because no trigger list is selected.",
      };
    }

    const subscribed = input.subscribedListIds.has(input.trigger.listId);

    const listName =
      input.listNames.get(input.trigger.listId)?.name ?? input.trigger.listId;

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

const simulateListActionStep = (
  step: Extract<
    AutomationStep,
    { readonly kind: "add_to_list" | "remove_from_list" }
  >,
  names: SimulationNames,
  state: SimulationState
) => {
  if (step.listId === null) {
    return {
      detail: "No list is selected for this step yet.",
      kind: step.kind,
      outcome: "skipped",
      stepId: step.id,
      title: step.kind === "add_to_list" ? "Add to list" : "Remove from list",
    } satisfies typeof AutomationSimulationStep.Type;
  }

  const listInfo = names.lists.get(step.listId);
  const listName = listInfo?.name ?? step.listId;
  const currentStatus = state.subscriptionStatuses.get(step.listId);

  if (step.kind === "remove_from_list") {
    if (currentStatus === "subscribed" || currentStatus === "pending") {
      state.subscriptionStatuses.set(step.listId, "unsubscribed");
      state.expiredListIds.delete(step.listId);

      return {
        detail: `Would unsubscribe contact from "${listName}".`,
        kind: "remove_from_list",
        outcome: "would-apply",
        stepId: step.id,
        title: "Remove from list",
      } satisfies typeof AutomationSimulationStep.Type;
    }

    return {
      detail: `Contact is not subscribed to "${listName}".`,
      kind: "remove_from_list",
      outcome: "skipped",
      stepId: step.id,
      title: "Remove from list",
    } satisfies typeof AutomationSimulationStep.Type;
  }

  if (state.optedOut) {
    return {
      detail: `Would skip adding to "${listName}": contact has opted out.`,
      kind: "add_to_list",
      outcome: "skipped",
      stepId: step.id,
      title: "Add to list",
    } satisfies typeof AutomationSimulationStep.Type;
  }

  if (state.suppressedReason !== null) {
    return {
      detail: `Would skip adding to "${listName}": contact is suppressed (${state.suppressedReason}).`,
      kind: "add_to_list",
      outcome: "skipped",
      stepId: step.id,
      title: "Add to list",
    } satisfies typeof AutomationSimulationStep.Type;
  }

  if (currentStatus === "unsubscribed") {
    return {
      detail: `Would skip adding to "${listName}": contact previously unsubscribed.`,
      kind: "add_to_list",
      outcome: "skipped",
      stepId: step.id,
      title: "Add to list",
    } satisfies typeof AutomationSimulationStep.Type;
  }

  if (currentStatus === "subscribed") {
    if (state.expiredListIds.has(step.listId)) {
      return {
        detail: `Would skip adding to "${listName}": implied consent has expired.`,
        kind: "add_to_list",
        outcome: "skipped",
        stepId: step.id,
        title: "Add to list",
      } satisfies typeof AutomationSimulationStep.Type;
    }

    return {
      detail: `Already subscribed to "${listName}".`,
      kind: "add_to_list",
      outcome: "would-apply",
      stepId: step.id,
      title: "Add to list",
    } satisfies typeof AutomationSimulationStep.Type;
  }

  if (currentStatus === "pending") {
    return {
      detail: "Subscription is already pending confirmation.",
      kind: "add_to_list",
      outcome: "would-apply",
      stepId: step.id,
      title: "Add to list",
    } satisfies typeof AutomationSimulationStep.Type;
  }

  if (listInfo?.doubleOptIn === true) {
    state.subscriptionStatuses.set(step.listId, "pending");

    return {
      detail: `Would add to "${listName}" as pending and send a double opt-in confirmation email.`,
      kind: "add_to_list",
      outcome: "would-apply",
      stepId: step.id,
      title: "Add to list",
    } satisfies typeof AutomationSimulationStep.Type;
  }

  state.subscriptionStatuses.set(step.listId, "subscribed");

  return {
    detail: `Would subscribe contact to "${listName}".`,
    kind: "add_to_list",
    outcome: "would-apply",
    stepId: step.id,
    title: "Add to list",
  } satisfies typeof AutomationSimulationStep.Type;
};

const simulateWaitOrBranchStep = (
  step: Extract<
    AutomationStep,
    { readonly kind: "ab_split" | "branch" | "wait" | "wait_for_event" }
  >,
  input: {
    readonly automationId: AutomationId;
    readonly goal: AutomationGoal | null;
    readonly goalEventMet: boolean;
    readonly goalTriggered: boolean;
    readonly names: SimulationNames;
    readonly state: SimulationState;
    readonly waitForEventOutcome: "matched" | "timeout";
  }
) => {
  if (step.kind === "wait") {
    return {
      emitGoalExit: true,
      entry: {
        detail: formatWaitDuration(step.schedule),
        kind: "wait" as const,
        outcome: "waiting" as const,
        stepId: step.id,
        title: "Wait",
      },
      nextId: step.nextStepId,
      stop: false,
    };
  }

  if (step.kind === "wait_for_event") {
    const conditionText = describeWaitForEventCondition(step.condition);
    const timeoutText = formatDuration(step.timeout);

    if (input.goalEventMet && input.goal !== null && !input.goalTriggered) {
      return {
        emitGoalExit: true,
        entry: {
          detail: `Waits up to ${timeoutText} for ${conditionText}.`,
          kind: "wait_for_event" as const,
          outcome: "waiting" as const,
          stepId: step.id,
          title: "Wait for event",
        },
        nextId: null,
        stop: true,
      };
    }

    const matched = input.waitForEventOutcome === "matched";

    return {
      emitGoalExit: false,
      entry: {
        detail: matched
          ? `Waits up to ${timeoutText} for ${conditionText} → simulated match.`
          : `Waits up to ${timeoutText} for ${conditionText} → simulated timeout.`,
        kind: "wait_for_event" as const,
        outcome: matched ? ("matched" as const) : ("timed-out" as const),
        stepId: step.id,
        title: "Wait for event",
      },
      nextId: matched ? step.matchedStepId : step.timeoutStepId,
      stop: false,
    };
  }

  if (step.kind === "branch") {
    const result = evaluateSimulationBranch(
      step.condition,
      input.names,
      input.state
    );

    return {
      emitGoalExit: false,
      entry: {
        detail: result.detail,
        kind: "branch" as const,
        outcome: result.matched
          ? ("yes-branch" as const)
          : ("no-branch" as const),
        stepId: step.id,
        title: "Condition",
      },
      nextId: result.matched ? step.yesStepId : step.noStepId,
      stop: false,
    };
  }

  const bucket = deterministicSplitBucket(
    input.automationId,
    step.id,
    input.state.contactId
  );

  const choseA = bucket < step.percentageA;

  return {
    emitGoalExit: false,
    entry: {
      detail: choseA
        ? `Deterministic preview selects Path A (${step.percentageA}% / ${100 - step.percentageA}% split).`
        : `Deterministic preview selects Path B (${step.percentageA}% / ${100 - step.percentageA}% split).`,
      kind: "ab_split" as const,
      outcome: choseA ? ("path-a" as const) : ("path-b" as const),
      stepId: step.id,
      title: "Random A/B split",
    },
    nextId: choseA ? step.pathAStepId : step.pathBStepId,
    stop: false,
  };
};

const evaluateLiveSendConsent = (
  names: SimulationNames,
  state: SimulationState,
  trigger: AutomationTrigger
) => {
  const subscribedListIds = new Set<string>();

  for (const [listId, status] of state.subscriptionStatuses.entries()) {
    if (status === "subscribed" && !state.expiredListIds.has(listId)) {
      subscribedListIds.add(listId);
    }
  }

  return evaluateSimulationConsent({
    listNames: names.lists,
    optedOutAt: state.optedOut ? new Date(0) : null,
    snoozed: state.snoozed,
    snoozedUntil: state.snoozedUntil,
    subscribedListIds,
    suppressedReason: state.suppressedReason,
    totalSubscriptions: state.subscriptionStatuses.size,
    trigger,
  });
};

const simulateTagMutationStep = (
  step: Extract<AutomationStep, { readonly kind: "add_tag" | "remove_tag" }>,
  names: SimulationNames,
  state: SimulationState
) => {
  const isAdd = step.kind === "add_tag";

  if (step.tagId === null) {
    return {
      emitGoalExit: false,
      entry: {
        detail: "No tag is selected for this step yet.",
        kind: step.kind,
        outcome: "skipped" as const,
        stepId: step.id,
        title: isAdd ? "Add tag" : "Remove tag",
      },
      nextId: step.nextStepId,
      stop: false,
    };
  }

  const tagName = names.tags.get(step.tagId) ?? step.tagId;

  if (isAdd) {
    state.tagIds.add(step.tagId);
  } else {
    state.tagIds.delete(step.tagId);
  }

  return {
    emitGoalExit: false,
    entry: {
      detail: isAdd
        ? `Would add tag "${tagName}".`
        : `Would remove tag "${tagName}".`,
      kind: step.kind,
      outcome: "would-apply" as const,
      stepId: step.id,
      title: isAdd ? "Add tag" : "Remove tag",
    },
    nextId: step.nextStepId,
    stop: false,
  };
};

const simulateSingleStep = (
  step: AutomationStep,
  input: {
    readonly automationId: AutomationId;
    readonly blockedReason: string | null;
    readonly goal: AutomationGoal | null;
    readonly goalEventMet: boolean;
    readonly goalTriggered: boolean;
    readonly hasSendConsent: boolean;
    readonly names: SimulationNames;
    readonly sendConsentDetail: string;
    readonly state: SimulationState;
    readonly trigger: AutomationTrigger;
    readonly waitForEventOutcome: "matched" | "timeout";
  }
) => {
  if (step.kind === "send") {
    const liveConsent = evaluateLiveSendConsent(
      input.names,
      input.state,
      input.trigger
    );

    if (liveConsent.blockedReason !== null || !liveConsent.hasSendConsent) {
      return {
        emitGoalExit: false,
        entry: {
          detail: liveConsent.sendConsentDetail,
          kind: "send" as const,
          outcome: "skipped" as const,
          stepId: step.id,
          title: "Send email",
        },
        nextId: null,
        stop: true,
      };
    }

    const emailPreview = renderSimulatedEmailPreview(step, input.state);

    return {
      emitGoalExit: false,
      entry: {
        detail:
          step.fromEmail === null
            ? `"${emailPreview.subject}" (no sender domain selected yet)`
            : `"${emailPreview.subject}" from ${step.fromEmail}`,
        emailPreview,
        kind: "send" as const,
        outcome: "would-send" as const,
        stepId: step.id,
        title: "Send email",
      },
      nextId: step.nextStepId,
      stop: false,
    };
  }

  if (
    step.kind === "wait" ||
    step.kind === "wait_for_event" ||
    step.kind === "branch" ||
    step.kind === "ab_split"
  ) {
    return simulateWaitOrBranchStep(step, input);
  }

  if (step.kind === "add_tag" || step.kind === "remove_tag") {
    return simulateTagMutationStep(step, input.names, input.state);
  }

  if (step.kind === "add_to_list" || step.kind === "remove_from_list") {
    return {
      emitGoalExit: false,
      entry: simulateListActionStep(step, input.names, input.state),
      nextId: step.nextStepId,
      stop: false,
    };
  }

  if (step.kind === "update_field") {
    if (step.fieldKey === null) {
      return {
        emitGoalExit: false,
        entry: {
          detail: "No custom field is selected for this step yet.",
          kind: "update_field" as const,
          outcome: "skipped" as const,
          stepId: step.id,
          title: "Update field",
        },
        nextId: step.nextStepId,
        stop: false,
      };
    }

    input.state.fields.set(step.fieldKey, step.value);

    return {
      emitGoalExit: false,
      entry: {
        detail:
          step.value === null
            ? `Would clear field "${step.fieldKey}".`
            : `Would set "${step.fieldKey}" to "${String(step.value)}".`,
        kind: "update_field" as const,
        outcome: "would-apply" as const,
        stepId: step.id,
        title: "Update field",
      },
      nextId: step.nextStepId,
      stop: false,
    };
  }

  return {
    emitGoalExit: false,
    entry: {
      detail: "Ends this automation run.",
      kind: "exit" as const,
      outcome: "exits" as const,
      stepId: step.id,
      title: "Exit",
    },
    nextId: null,
    stop: true,
  };
};

const traceSimulationSteps = (input: {
  readonly automationId: AutomationId;
  readonly blockedReason: string | null;
  readonly definition: AutomationDefinition;
  readonly goalEventMet: boolean;
  readonly hasSendConsent: boolean;
  readonly names: SimulationNames;
  readonly sendConsentDetail: string;
  readonly state: SimulationState;
  readonly waitForEventOutcome: "matched" | "timeout";
}) => {
  const traced: (typeof AutomationSimulationStep.Type)[] = [];
  const triggerDetail = describeTrigger(input.definition.trigger, input.names);
  const goal = input.definition.goal ?? null;

  traced.push(
    input.blockedReason === null
      ? {
          detail: triggerDetail,
          kind: "trigger",
          outcome: "enters",
          stepId: null,
          title: "Trigger",
        }
      : {
          detail: `${triggerDetail} Send steps would be skipped: ${input.blockedReason}`,
          kind: "trigger",
          outcome: "stopped",
          stepId: null,
          title: "Trigger",
        }
  );

  const stepsById = new Map(
    input.definition.steps.map((step) => [step.id, step])
  );

  const visited = new Set<StepId>();
  let currentId: StepId | null = input.definition.entryStepId;
  let goalTriggered = false;

  const maybeEmitGoalExit = () => {
    if (!input.goalEventMet || goal === null || goalTriggered) {
      return false;
    }

    goalTriggered = true;
    const firstEvent = goal.conditions[0]?.eventName ?? "goal";

    traced.push({
      detail: `Simulated goal event "${firstEvent}" arrived while waiting; run exits early and skips remaining steps.`,
      kind: "goal",
      outcome: "goal-met",
      stepId: null,
      title: "Exit-on-event goal",
    });

    return true;
  };

  while (currentId !== null && !visited.has(currentId)) {
    visited.add(currentId);

    const step = stepsById.get(currentId);

    if (step === undefined) {
      break;
    }

    const result = simulateSingleStep(step, {
      ...input,
      goal,
      goalTriggered,
      trigger: input.definition.trigger,
    });

    traced.push(result.entry);

    if (result.emitGoalExit && maybeEmitGoalExit()) {
      break;
    }

    if (result.stop) {
      break;
    }

    currentId = result.nextId;
  }

  if (input.goalEventMet && goal !== null && !goalTriggered) {
    const firstEvent = goal.conditions[0]?.eventName ?? "goal";

    traced.push({
      detail: `Simulated goal event "${firstEvent}" met; active run exits early.`,
      kind: "goal",
      outcome: "goal-met",
      stepId: null,
      title: "Exit-on-event goal",
    });
  }

  return traced;
};

const resolveEffectiveSuppressionHash = (
  db: EffectPgDatabase,
  cipher: CredentialCipher["Service"],
  organization: OrganizationId,
  contact: {
    readonly email: string;
    readonly emailHash: string | null;
  }
) =>
  Effect.gen(function* resolveHash() {
    if (contact.emailHash !== null) {
      return contact.emailHash;
    }

    const orgKey = yield* getOrganizationSuppressionHashKeyIfPresent(
      db,
      cipher,
      organization
    );

    return orgKey === null
      ? null
      : computeSuppressionEmailHash(orgKey, contact.email);
  });

const resolveSnoozeStatus = (
  snoozedUntilDate: Date | null,
  now: DateTime.Utc
) => {
  const snoozedUntil =
    snoozedUntilDate === null
      ? null
      : DateTime.fromDateUnsafe(snoozedUntilDate);

  return {
    snoozed: isContactSnoozed({ snoozedUntil }, now),
    snoozedUntil,
  };
};

const contactSuppressionMatchSql = (contact: {
  readonly email: string;
  readonly emailHash: string | null;
}) =>
  contact.emailHash === null
    ? sql`lower(${suppressions.email}) = lower(${contact.email})`
    : sql`(lower(${suppressions.email}) = lower(${contact.email}) or ${suppressions.emailHash} = ${contact.emailHash})`;

export const makeSimulateMethod = (
  db: EffectPgDatabase,
  cipher: CredentialCipher["Service"]
) =>
  (
    ({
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
                    goal: publishedVersion.goal ?? null,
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
                    emailHash: contacts.emailHash,
                    id: contacts.id,
                    optedOutAt: contacts.optedOutAt,
                    snoozedUntil: contacts.snoozedUntil,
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

                const effectiveEmailHash =
                  yield* resolveEffectiveSuppressionHash(
                    db,
                    cipher,
                    organization,
                    contact
                  );

                const [suppression] = yield* db
                  .select({ reason: suppressions.reason })
                  .from(suppressions)
                  .where(
                    and(
                      eq(suppressions.organizationId, organization),
                      contactSuppressionMatchSql({
                        email: contact.email,
                        emailHash: effectiveEmailHash,
                      })
                    )
                  )
                  .orderBy(
                    sql`${suppressionReasonRankSql(sql`${suppressions.reason}`)} desc`,
                    suppressions.id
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
                    consentExpiresAt: subscriptions.consentExpiresAt,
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

                let brand: SimulationBrandContext =
                  EMPTY_SIMULATION_BRAND_CONTEXT;

                if (refs.sendSteps.some((step) => step.format === "markdown")) {
                  const [orgRow] = yield* db
                    .select({
                      brandKit: organizations.brandKit,
                      name: organizations.name,
                    })
                    .from(organizations)
                    .where(eq(organizations.id, organization))
                    .limit(1)
                    .pipe(Effect.orDie);

                  if (orgRow !== undefined) {
                    const decodedBrandKit =
                      orgRow.brandKit === null || orgRow.brandKit === undefined
                        ? null
                        : yield* decodeBrandKit(orgRow.brandKit).pipe(
                            Effect.orDie
                          );

                    brand = {
                      brandKit: decodedBrandKit,
                      organizationName: orgRow.name,
                    };
                  }
                }

                const listNameRows =
                  refs.listIds.length === 0
                    ? []
                    : yield* db
                        .select({
                          doubleOptIn: lists.doubleOptIn,
                          id: lists.id,
                          name: lists.name,
                        })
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

                let eventProperties: Readonly<
                  Record<string, string | number | boolean | null>
                > | null =
                  request.eventProperties === undefined
                    ? null
                    : request.eventProperties;

                let eventName: string | null =
                  definition.trigger.kind === "event_recorded"
                    ? definition.trigger.eventName
                    : null;

                if (
                  eventProperties === null &&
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

                const listNames = new Map<string, SimulationListInfo>(
                  listNameRows.map((row) => [
                    row.id,
                    { doubleOptIn: row.doubleOptIn, name: row.name },
                  ])
                );

                const tagNames = new Map(
                  tagNameRows.map((row) => [row.id, row.name])
                );

                const now = yield* DateTime.now;
                const nowMs = DateTime.toEpochMillis(now);

                const { snoozed, snoozedUntil } = resolveSnoozeStatus(
                  contact.snoozedUntil,
                  now
                );

                const subscribedListIds = new Set(
                  subscriptionRows
                    .filter(
                      (row) =>
                        row.status === "subscribed" &&
                        (row.consentExpiresAt === null ||
                          row.consentExpiresAt.getTime() > nowMs)
                    )
                    .map((row) => row.listId)
                );

                const expiredListIds = new Set(
                  subscriptionRows
                    .filter(
                      (row) =>
                        row.status === "subscribed" &&
                        row.consentExpiresAt !== null &&
                        row.consentExpiresAt.getTime() <= nowMs
                    )
                    .map((row) => row.listId)
                );

                const subscriptionStatuses = new Map(
                  subscriptionRows.map((row) => [row.listId, row.status])
                );

                const suppressedReason = suppression?.reason ?? null;

                const consent = evaluateSimulationConsent({
                  listNames,
                  optedOutAt: contact.optedOutAt,
                  snoozed,
                  snoozedUntil,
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
                  automationId,
                  blockedReason: consent.blockedReason,
                  definition,
                  goalEventMet: request.goalEventMet === true,
                  hasSendConsent: consent.hasSendConsent,
                  names: { lists: listNames, tags: tagNames },
                  sendConsentDetail: consent.sendConsentDetail,
                  state: {
                    brand,
                    contactEmail: contact.email,
                    contactId: request.contactId,
                    eventName,
                    eventProperties,
                    fields,
                    expiredListIds,
                    optedOut: contact.optedOutAt !== null,
                    snoozed,
                    snoozedUntil,
                    subscriptionStatuses,
                    suppressedReason,
                    tagIds: new Set(contactTagRows.map((row) => row.tagId)),
                  },
                  waitForEventOutcome: request.waitForEventOutcome ?? "timeout",
                });

                return yield* decodeAutomationSimulationResult({
                  contactEmail: contact.email,
                  contactId: contact.id,
                  eligible: consent.blockedReason === null,
                  goalSummary: summarizeGoal(definition.goal),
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
    }) satisfies Pick<Automations["Service"], "simulate">
  ).simulate;
