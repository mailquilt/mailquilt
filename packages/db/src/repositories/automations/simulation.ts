import type { Automations } from "@repo/core";
import { currentOrganizationId } from "@repo/core";
import type {
  AutomationDefinition,
  AutomationSimulationStep,
  AutomationStep,
  AutomationTrigger,
  StepId,
} from "@repo/domain";
import {
  AutomationVersionNotFound,
  collectAutomationReferences,
  ContactNotFound,
} from "@repo/domain";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import { DateTime, Effect } from "effect";

import { extractContactFieldValue } from "../../helpers/contact-field-values.ts";
import {
  contactEvents,
  contactFields,
  contactFieldValues,
  contacts,
  contactTags,
  lists,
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

export const makeSimulateMethod = (db: EffectPgDatabase) =>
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
    }) satisfies Pick<Automations["Service"], "simulate">
  ).simulate;
