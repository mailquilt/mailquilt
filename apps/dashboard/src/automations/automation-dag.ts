import type {
  Automation,
  AutomationDefinition,
  AutomationSendStep,
  AutomationStep,
  AutomationTrigger,
  BranchComparisonOperator,
  ContactField,
  List,
  ProviderConnection,
  SendingDomain,
  StepId,
  Tag,
} from "@repo/domain";
import {
  AutomationGoalSchema,
  AutomationSendStepMarkdown,
  AutomationStepSchema,
  AutomationTriggerSchema,
  CampaignHtml,
  campaignHtmlBytes,
  CampaignPreheader,
  CampaignSubject,
  EventName,
  ListIdSchema,
  MailAddress,
  MAX_AUTOMATION_SEND_MARKDOWN_BYTES,
  MAX_AUTOMATION_STEPS,
  MAX_CAMPAIGN_HTML_BYTES,
  MAX_TEMPLATE_CONTENT_BYTES,
  MAX_TEMPLATE_SOURCE_BYTES,
  MAX_TEMPLATE_TEXT_BYTES,
  renderMarkdownEmailHtml,
  StepIdSchema,
  TagIdSchema,
  templateContentBytes,
  templateDocumentBytes,
  validateAutomationDefinition,
} from "@repo/domain";
import { Array as Arr, Option, Order, Predicate, Schema } from "effect";

import { formatDateTime } from "../audience/format.ts";
import { sendingDomainPreflight } from "../domains/dns-records.ts";

export type StepKind = AutomationStep["kind"];

export type TriggerKind = AutomationTrigger["kind"];

export type ReEntryPolicy = AutomationTrigger["reEntry"];

type BranchCondition = Extract<
  AutomationStep,
  { readonly kind: "branch" }
>["condition"];

export type BranchConditionKind = BranchCondition["kind"];

export type InsertionSlot =
  | { readonly kind: "entry" }
  | { readonly kind: "after"; readonly stepId: StepId }
  | { readonly kind: "yes"; readonly stepId: StepId }
  | { readonly kind: "no"; readonly stepId: StepId }
  | { readonly kind: "matched"; readonly stepId: StepId }
  | { readonly kind: "timeout"; readonly stepId: StepId }
  | { readonly kind: "pathA"; readonly stepId: StepId }
  | { readonly kind: "pathB"; readonly stepId: StepId };

export const DEFAULT_SEND_SUBJECT = "New email";

const DEFAULT_SEND_HTML =
  "<h1>Hello {{ email }}</h1><p>Write your email content here.</p>";

export type TwoBranchSlotKind =
  | "matched"
  | "no"
  | "pathA"
  | "pathB"
  | "timeout"
  | "yes";

interface BranchDeletionImpact {
  readonly keptBranch: TwoBranchSlotKind | null;
  readonly keptCount: number;
  readonly removedBranch: TwoBranchSlotKind | null;
  readonly removedCount: number;
}

export interface StepDeletionImpact {
  readonly branch: BranchDeletionImpact | null;
  readonly hasCustomSendContent: boolean;
  readonly nextDefinition: AutomationDefinition;
  readonly removedBranchCount: number;
  readonly removedCount: number;
  readonly removedSendCount: number;
  readonly replacementStepId: StepId | null;
  readonly requiresConfirmation: boolean;
  readonly step: AutomationStep;
}

export interface ExitInsertionImpact {
  readonly prunedBranchCount: number;
  readonly prunedCount: number;
  readonly prunedSendCount: number;
  readonly prunedSteps: readonly AutomationStep[];
}

export interface DraftValidationIssue {
  readonly message: string;
  readonly stepId?: StepId;
}

export interface AutomationLookup {
  readonly connections: readonly ProviderConnection[];
  readonly domains: readonly SendingDomain[];
  readonly fields: readonly ContactField[];
  readonly lists: readonly List[];
  readonly tags: readonly Tag[];
}

export const TRIGGER_KIND_LABELS: Record<TriggerKind, string> = {
  email_opened: "Opened an email",
  event_recorded: "Event recorded",
  field_changed: "Contact field changed",
  link_clicked: "Clicked a link in an email",
  list_joined: "Joins a list",
  tag_added: "Tag added",
  tag_removed: "Tag removed",
};

export const RE_ENTRY_LABELS: Record<ReEntryPolicy, string> = {
  always: "Always (max 10 concurrent)",
  once: "Once",
  when_not_active: "When not active",
};

export const STEP_KIND_LABELS: Record<StepKind, string> = {
  ab_split: "Random A/B split",
  add_tag: "Add tag",
  add_to_list: "Add to list",
  branch: "Branch",
  exit: "Exit",
  remove_from_list: "Remove from list",
  remove_tag: "Remove tag",
  send: "Send email",
  update_field: "Update field",
  wait: "Wait",
  wait_for_event: "Wait for event",
};

export const BRANCH_OPERATOR_LABELS: Record<BranchComparisonOperator, string> =
  {
    contains: "Contains",
    eq: "Equals",
    gt: "Greater than",
    gte: "Greater than or equal",
    is_empty: "Is empty",
    is_set: "Is set",
    lt: "Less than",
    lte: "Less than or equal",
    neq: "Does not equal",
  };

const PLACEHOLDER_TAG_ID = TagIdSchema.make("tag_00000000000000000000000000");
const PLACEHOLDER_LIST_ID = ListIdSchema.make("lst_00000000000000000000000000");

/** Whether a Step splits into two downstream branches (`branch`, `wait_for_event`, `ab_split`). */
export const isTwoBranchStep = (
  step: AutomationStep
): step is Extract<
  AutomationStep,
  { readonly kind: "ab_split" | "branch" | "wait_for_event" }
> =>
  step.kind === "branch" ||
  step.kind === "wait_for_event" ||
  step.kind === "ab_split";

const decodeSubject = Schema.decodeUnknownOption(CampaignSubject);
const decodePreheader = Schema.decodeUnknownOption(CampaignPreheader);
const decodeHtml = Schema.decodeUnknownOption(CampaignHtml);
const decodeMarkdown = Schema.decodeUnknownOption(AutomationSendStepMarkdown);
const decodeMail = Schema.decodeUnknownOption(MailAddress);
const MAX_SEND_HTML_KB = Math.floor(MAX_CAMPAIGN_HTML_BYTES / 1024);

const MAX_SEND_MARKDOWN_KB = Math.floor(
  MAX_AUTOMATION_SEND_MARKDOWN_BYTES / 1024
);

const MAX_SEND_SOURCE_KB = Math.floor(MAX_TEMPLATE_SOURCE_BYTES / 1024);
const MAX_SEND_TEXT_KB = Math.floor(MAX_TEMPLATE_TEXT_BYTES / 1024);
const MAX_SEND_COMBINED_KB = Math.floor(MAX_TEMPLATE_CONTENT_BYTES / 1024);

const generateStepId = (
  kind: StepKind,
  existingSteps: readonly AutomationStep[]
) => {
  const existing = new Set(existingSteps.map((step) => step.id));
  let counter = existingSteps.length + 1;

  while (counter < 10_000) {
    const candidate = StepIdSchema.make(`${kind}_${counter}`);

    if (!existing.has(candidate)) {
      return candidate;
    }

    counter += 1;
  }

  return StepIdSchema.make(`${kind}_${Date.now()}`);
};

const outgoingEdgesOf = (step: AutomationStep) => {
  if (step.kind === "exit") {
    return [] satisfies readonly StepId[];
  }

  if (step.kind === "branch") {
    const edges: StepId[] = [];

    if (step.yesStepId !== null) {
      edges.push(step.yesStepId);
    }

    if (step.noStepId !== null) {
      edges.push(step.noStepId);
    }

    return edges satisfies readonly StepId[];
  }

  if (step.kind === "wait_for_event") {
    const edges: StepId[] = [];

    if (step.matchedStepId !== null) {
      edges.push(step.matchedStepId);
    }

    if (step.timeoutStepId !== null) {
      edges.push(step.timeoutStepId);
    }

    return edges satisfies readonly StepId[];
  }

  if (step.kind === "ab_split") {
    const edges: StepId[] = [];

    if (step.pathAStepId !== null) {
      edges.push(step.pathAStepId);
    }

    if (step.pathBStepId !== null) {
      edges.push(step.pathBStepId);
    }

    return edges satisfies readonly StepId[];
  }

  return (
    step.nextStepId === null ? [] : [step.nextStepId]
  ) satisfies readonly StepId[];
};

const pruneUnreachableSteps = (
  entryStepId: StepId | null,
  steps: readonly AutomationStep[]
) => {
  if (entryStepId === null) {
    return [] satisfies readonly AutomationStep[];
  }

  const byId = new Map<StepId, AutomationStep>(
    steps.map((step) => [step.id, step])
  );

  const reachable = new Set<StepId>();
  const stack: StepId[] = [entryStepId];

  while (stack.length > 0) {
    const current = stack.pop();

    if (current === undefined || reachable.has(current)) {
      continue;
    }

    const step = byId.get(current);

    if (step === undefined) {
      continue;
    }

    reachable.add(current);

    for (const next of outgoingEdgesOf(step)) {
      if (!reachable.has(next)) {
        stack.push(next);
      }
    }
  }

  return steps.filter((step) => reachable.has(step.id));
};

const isStrictlyReachable = (
  fromId: StepId,
  targetId: StepId,
  byId: ReadonlyMap<StepId, AutomationStep>
) => {
  if (fromId === targetId) {
    return false;
  }

  const visited = new Set<StepId>();
  const firstStep = byId.get(fromId);

  const stack: StepId[] =
    firstStep === undefined ? [] : [...outgoingEdgesOf(firstStep)];

  while (stack.length > 0) {
    const current = stack.pop();

    if (current === undefined || visited.has(current)) {
      continue;
    }

    if (current === targetId) {
      return true;
    }

    visited.add(current);
    const node = byId.get(current);

    if (node !== undefined) {
      for (const next of outgoingEdgesOf(node)) {
        if (!visited.has(next)) {
          stack.push(next);
        }
      }
    }
  }

  return false;
};

/**
 * Returns every `send` Step in `definition` that strictly precedes `branchStepId`
 * in the DAG, matching `validateAutomationDefinition`'s reachability rule.
 */
export const earlierSendStepsFor = (
  definition: AutomationDefinition,
  branchStepId: StepId
) => {
  const byId = new Map<StepId, AutomationStep>(
    definition.steps.map((step) => [step.id, step])
  );

  return definition.steps.filter(
    (step): step is AutomationSendStep =>
      step.kind === "send" && isStrictlyReachable(step.id, branchStepId, byId)
  );
};

const earlierSendStepsAtSlot = (
  definition: AutomationDefinition,
  slot: InsertionSlot
) => {
  if (slot.kind === "entry") {
    return [] satisfies readonly AutomationSendStep[];
  }

  const byId = new Map<StepId, AutomationStep>(
    definition.steps.map((step) => [step.id, step])
  );

  const parent = byId.get(slot.stepId);

  const preceding = definition.steps.filter(
    (step): step is AutomationSendStep =>
      step.kind === "send" &&
      (step.id === slot.stepId ||
        isStrictlyReachable(step.id, slot.stepId, byId))
  );

  if (parent?.kind === "send" && !preceding.some((s) => s.id === parent.id)) {
    return [...preceding, parent];
  }

  return preceding;
};

const defaultConnectionFor = (connections: readonly ProviderConnection[]) =>
  connections.find((item) => item.defaultForCampaigns) ?? connections.at(0);

const defaultBranchCondition = (
  definition: AutomationDefinition,
  slot: InsertionSlot,
  lookup: Pick<AutomationLookup, "fields" | "tags">
) => {
  const firstSend = earlierSendStepsAtSlot(definition, slot).at(-1);

  if (firstSend !== undefined) {
    return {
      kind: "clicked_step",
      stepId: firstSend.id,
      url: null,
    } satisfies BranchCondition;
  }

  const firstTag = lookup.tags.at(0);

  if (firstTag !== undefined) {
    return { kind: "has_tag", tagId: firstTag.id } satisfies BranchCondition;
  }

  const firstField = lookup.fields.at(0);

  if (firstField !== undefined) {
    return {
      fieldKey: firstField.key,
      kind: "field_value",
      operator: "is_set",
      value: null,
    } satisfies BranchCondition;
  }

  return {
    kind: "event_property",
    operator: "is_set",
    propertyKey: "plan",
    value: null,
  } satisfies BranchCondition;
};

const createDefaultWaitForEventStep = (
  id: StepId,
  definition: AutomationDefinition,
  slot: InsertionSlot
) => {
  const firstSend = earlierSendStepsAtSlot(definition, slot).at(-1);

  return {
    condition:
      firstSend === undefined
        ? {
            eventName: EventName.make("order_placed"),
            kind: "event_recorded",
            propertyFilter: null,
          }
        : {
            kind: "clicked_step",
            stepId: firstSend.id,
            url: null,
          },
    id,
    kind: "wait_for_event",
    matchedStepId: null,
    timeout: { amount: 3, kind: "duration", unit: "days" },
    timeoutStepId: null,
  } satisfies AutomationStep;
};

const createDefaultSendStep = (
  id: StepId,
  connections: AutomationLookup["connections"]
) => {
  const connection = defaultConnectionFor(connections);

  return {
    document: null,
    fromEmail: connection?.from.email ?? MailAddress.make("hello@example.com"),
    fromName: connection?.from.name ?? null,
    html: CampaignHtml.make(DEFAULT_SEND_HTML),
    id,
    kind: "send",
    nextStepId: null,
    preheader: null,
    providerConnectionId: null,
    replyTo: null,
    subject: CampaignSubject.make(DEFAULT_SEND_SUBJECT),
    text: null,
    trackClicks: false,
    trackOpens: false,
  } satisfies AutomationStep;
};

/** Creates a valid starter Step for any supported Automation Step kind. */
export const createDefaultStep = (
  kind: StepKind,
  definition: AutomationDefinition,
  slot: InsertionSlot,
  lookup: Pick<AutomationLookup, "connections" | "fields" | "lists" | "tags">
) => {
  const id = generateStepId(kind, definition.steps);

  if (kind === "send") {
    return createDefaultSendStep(id, lookup.connections);
  }

  if (kind === "wait") {
    return {
      id,
      kind: "wait",
      nextStepId: null,
      schedule: { amount: 1, kind: "duration", unit: "days" },
    } satisfies AutomationStep;
  }

  if (kind === "wait_for_event") {
    return createDefaultWaitForEventStep(id, definition, slot);
  }

  if (kind === "branch") {
    return {
      condition: defaultBranchCondition(definition, slot, lookup),
      id,
      kind: "branch",
      noStepId: null,
      yesStepId: null,
    } satisfies AutomationStep;
  }

  if (kind === "ab_split") {
    return {
      id,
      kind: "ab_split",
      pathAStepId: null,
      pathBStepId: null,
      percentageA: 50,
    } satisfies AutomationStep;
  }

  if (kind === "add_tag" || kind === "remove_tag") {
    return {
      id,
      kind,
      nextStepId: null,
      tagId: lookup.tags.at(0)?.id ?? PLACEHOLDER_TAG_ID,
    } satisfies AutomationStep;
  }

  if (kind === "add_to_list" || kind === "remove_from_list") {
    return {
      id,
      kind,
      listId: lookup.lists.at(0)?.id ?? PLACEHOLDER_LIST_ID,
      nextStepId: null,
    } satisfies AutomationStep;
  }

  if (kind === "update_field") {
    return {
      fieldKey: lookup.fields.at(0)?.key ?? "custom_field",
      id,
      kind: "update_field",
      nextStepId: null,
      value: null,
    } satisfies AutomationStep;
  }

  return {
    id,
    kind: "exit",
  } satisfies AutomationStep;
};

const attachContinuation = (
  step: AutomationStep,
  continuation: StepId | null
) => {
  if (step.kind === "exit") {
    return step satisfies AutomationStep;
  }

  if (step.kind === "branch") {
    return {
      ...step,
      yesStepId: continuation,
    } satisfies AutomationStep;
  }

  if (step.kind === "wait_for_event") {
    return {
      ...step,
      matchedStepId: continuation,
    } satisfies AutomationStep;
  }

  if (step.kind === "ab_split") {
    return {
      ...step,
      pathAStepId: continuation,
    } satisfies AutomationStep;
  }

  return {
    ...step,
    nextStepId: continuation,
  } satisfies AutomationStep;
};

/**
 * Inserts a new Step at `slot`, rewiring the parent pointer and preserving any
 * downstream chain while pruning unreachable steps (for example when inserting
 * an `exit` step mid-chain).
 */
export const insertStepAtSlot = (
  definition: AutomationDefinition,
  slot: InsertionSlot,
  rawStep: AutomationStep
) => {
  if (slot.kind === "entry") {
    const step = attachContinuation(rawStep, definition.entryStepId);
    const steps = pruneUnreachableSteps(step.id, [step, ...definition.steps]);

    return {
      ...definition,
      entryStepId: step.id,
      steps,
    } satisfies AutomationDefinition;
  }

  let previousChild: StepId | null = null;

  const updatedSteps = definition.steps.map((existing) => {
    if (existing.id !== slot.stepId) {
      return existing;
    }

    if (
      slot.kind === "after" &&
      !isTwoBranchStep(existing) &&
      existing.kind !== "exit"
    ) {
      previousChild = existing.nextStepId;

      return { ...existing, nextStepId: rawStep.id };
    }

    if (slot.kind === "yes" && existing.kind === "branch") {
      previousChild = existing.yesStepId;

      return { ...existing, yesStepId: rawStep.id };
    }

    if (slot.kind === "no" && existing.kind === "branch") {
      previousChild = existing.noStepId;

      return { ...existing, noStepId: rawStep.id };
    }

    if (slot.kind === "matched" && existing.kind === "wait_for_event") {
      previousChild = existing.matchedStepId;

      return { ...existing, matchedStepId: rawStep.id };
    }

    if (slot.kind === "timeout" && existing.kind === "wait_for_event") {
      previousChild = existing.timeoutStepId;

      return { ...existing, timeoutStepId: rawStep.id };
    }

    if (slot.kind === "pathA" && existing.kind === "ab_split") {
      previousChild = existing.pathAStepId;

      return { ...existing, pathAStepId: rawStep.id };
    }

    if (slot.kind === "pathB" && existing.kind === "ab_split") {
      previousChild = existing.pathBStepId;

      return { ...existing, pathBStepId: rawStep.id };
    }

    return existing;
  });

  const wiredStep = attachContinuation(rawStep, previousChild);

  const nextSteps = pruneUnreachableSteps(definition.entryStepId, [
    ...updatedSteps,
    wiredStep,
  ]);

  return {
    ...definition,
    steps: nextSteps,
  } satisfies AutomationDefinition;
};

/** Replaces one Step in `definition` by `id`. */
export const updateStepInDefinition = (
  definition: AutomationDefinition,
  updatedStep: AutomationStep
) =>
  ({
    ...definition,
    steps: definition.steps.map((step) =>
      step.id === updatedStep.id ? updatedStep : step
    ),
  }) satisfies AutomationDefinition;

const rewireForDeletion = (
  definition: AutomationDefinition,
  stepId: StepId
) => {
  const target = definition.steps.find((step) => step.id === stepId);

  if (target === undefined) {
    return null;
  }

  let replacement: StepId | null = null;

  if (target.kind === "branch") {
    replacement = target.yesStepId ?? target.noStepId;
  } else if (target.kind === "wait_for_event") {
    replacement = target.matchedStepId ?? target.timeoutStepId;
  } else if (target.kind === "ab_split") {
    replacement = target.pathAStepId ?? target.pathBStepId;
  } else if (target.kind !== "exit") {
    replacement = target.nextStepId;
  }

  const nextEntry =
    definition.entryStepId === stepId ? replacement : definition.entryStepId;

  const rewired = definition.steps
    .filter((step) => step.id !== stepId)
    .map((step) => {
      if (step.kind === "exit") {
        return step;
      }

      if (step.kind === "branch") {
        return {
          ...step,
          noStepId: step.noStepId === stepId ? replacement : step.noStepId,
          yesStepId: step.yesStepId === stepId ? replacement : step.yesStepId,
        };
      }

      if (step.kind === "wait_for_event") {
        return {
          ...step,
          matchedStepId:
            step.matchedStepId === stepId ? replacement : step.matchedStepId,
          timeoutStepId:
            step.timeoutStepId === stepId ? replacement : step.timeoutStepId,
        };
      }

      if (step.kind === "ab_split") {
        return {
          ...step,
          pathAStepId:
            step.pathAStepId === stepId ? replacement : step.pathAStepId,
          pathBStepId:
            step.pathBStepId === stepId ? replacement : step.pathBStepId,
        };
      }

      return step.nextStepId === stepId
        ? { ...step, nextStepId: replacement }
        : step;
    });

  const nextSteps = pruneUnreachableSteps(nextEntry, rewired);

  return {
    nextDefinition: {
      ...definition,
      entryStepId: nextEntry,
      steps: nextSteps,
    } satisfies AutomationDefinition,
    replacement,
    rewired,
    target,
  };
};

/**
 * Removes `stepId` from `definition`, cleanly rewiring any incoming pointer
 * (`entryStepId`, `nextStepId`, `yesStepId`, or `noStepId`) to its continuation
 * and pruning any orphaned sub-branches so the DAG remains valid and acyclic.
 */
export const deleteStepFromDefinition = (
  definition: AutomationDefinition,
  stepId: StepId
) => rewireForDeletion(definition, stepId)?.nextDefinition ?? definition;

type IncomingPointer = InsertionSlot;

type LinearStep = Exclude<
  AutomationStep,
  { readonly kind: "ab_split" | "branch" | "exit" | "wait_for_event" }
>;

const isLinearStep = (step: AutomationStep): step is LinearStep =>
  !isTwoBranchStep(step) && step.kind !== "exit";

const findUniqueIncomingPointer = (
  definition: AutomationDefinition,
  targetStepId: StepId
) => {
  const pointers: IncomingPointer[] = [];

  if (definition.entryStepId === targetStepId) {
    pointers.push({ kind: "entry" });
  }

  for (const step of definition.steps) {
    if (step.kind === "exit") {
      continue;
    }

    if (step.kind === "branch") {
      if (step.yesStepId === targetStepId) {
        pointers.push({ kind: "yes", stepId: step.id });
      }

      if (step.noStepId === targetStepId) {
        pointers.push({ kind: "no", stepId: step.id });
      }

      continue;
    }

    if (step.kind === "wait_for_event") {
      if (step.matchedStepId === targetStepId) {
        pointers.push({ kind: "matched", stepId: step.id });
      }

      if (step.timeoutStepId === targetStepId) {
        pointers.push({ kind: "timeout", stepId: step.id });
      }

      continue;
    }

    if (step.kind === "ab_split") {
      if (step.pathAStepId === targetStepId) {
        pointers.push({ kind: "pathA", stepId: step.id });
      }

      if (step.pathBStepId === targetStepId) {
        pointers.push({ kind: "pathB", stepId: step.id });
      }

      continue;
    }

    if (step.nextStepId === targetStepId) {
      pointers.push({ kind: "after", stepId: step.id });
    }
  }

  return pointers.length === 1 ? (pointers[0] ?? null) : null;
};

const redirectPointer = (
  definition: AutomationDefinition,
  pointer: IncomingPointer,
  nextTargetId: StepId
) => {
  if (pointer.kind === "entry") {
    return {
      ...definition,
      entryStepId: nextTargetId,
    } satisfies AutomationDefinition;
  }

  return {
    ...definition,
    steps: definition.steps.map((step) => {
      if (step.id !== pointer.stepId) {
        return step;
      }

      if (pointer.kind === "yes" && step.kind === "branch") {
        return { ...step, yesStepId: nextTargetId };
      }

      if (pointer.kind === "no" && step.kind === "branch") {
        return { ...step, noStepId: nextTargetId };
      }

      if (pointer.kind === "matched" && step.kind === "wait_for_event") {
        return { ...step, matchedStepId: nextTargetId };
      }

      if (pointer.kind === "timeout" && step.kind === "wait_for_event") {
        return { ...step, timeoutStepId: nextTargetId };
      }

      if (pointer.kind === "pathA" && step.kind === "ab_split") {
        return { ...step, pathAStepId: nextTargetId };
      }

      if (pointer.kind === "pathB" && step.kind === "ab_split") {
        return { ...step, pathBStepId: nextTargetId };
      }

      if (pointer.kind === "after" && isLinearStep(step)) {
        return { ...step, nextStepId: nextTargetId };
      }

      return step;
    }),
  } satisfies AutomationDefinition;
};

const swapAdjacentLinearSteps = (
  definition: AutomationDefinition,
  first: LinearStep,
  second: LinearStep,
  pointerToFirst: IncomingPointer
) => {
  const redirected = redirectPointer(definition, pointerToFirst, second.id);

  return {
    ...redirected,
    steps: redirected.steps.map((step) => {
      if (step.id === first.id && isLinearStep(step)) {
        return { ...step, nextStepId: second.nextStepId };
      }

      if (step.id === second.id && isLinearStep(step)) {
        return { ...step, nextStepId: first.id };
      }

      return step;
    }),
  } satisfies AutomationDefinition;
};

/**
 * Returns `true` when `stepId` is a linear step directly preceded by another
 * linear step in the same chain (never crossing branch or exit boundaries).
 */
export const canMoveStepUp = (
  definition: AutomationDefinition,
  stepId: StepId
) => {
  const step = definition.steps.find((item) => item.id === stepId);

  if (step === undefined || !isLinearStep(step)) {
    return false;
  }

  const pointerToStep = findUniqueIncomingPointer(definition, stepId);

  if (pointerToStep?.kind !== "after") {
    return false;
  }

  const parent = definition.steps.find(
    (item) => item.id === pointerToStep.stepId
  );

  if (parent === undefined || !isLinearStep(parent)) {
    return false;
  }

  return findUniqueIncomingPointer(definition, parent.id) !== null;
};

/**
 * Returns `true` when `stepId` is a linear step directly followed by another
 * linear step in the same chain (never crossing branch or exit boundaries).
 */
export const canMoveStepDown = (
  definition: AutomationDefinition,
  stepId: StepId
) => {
  const step = definition.steps.find((item) => item.id === stepId);

  if (step === undefined || !isLinearStep(step) || step.nextStepId === null) {
    return false;
  }

  const child = definition.steps.find((item) => item.id === step.nextStepId);

  if (child === undefined || !isLinearStep(child)) {
    return false;
  }

  const pointerToChild = findUniqueIncomingPointer(definition, child.id);

  if (pointerToChild?.kind !== "after" || pointerToChild.stepId !== step.id) {
    return false;
  }

  return findUniqueIncomingPointer(definition, step.id) !== null;
};

/**
 * Safely swaps a linear step with its adjacent linear neighbor in the given
 * direction (`"up"` or `"down"`). Returns `definition` unchanged if the move
 * would cross a branch or exit boundary or touch a non-linear step.
 */
export const moveStepInDefinition = (
  definition: AutomationDefinition,
  stepId: StepId,
  direction: "down" | "up"
) => {
  if (direction === "up") {
    if (!canMoveStepUp(definition, stepId)) {
      return definition;
    }

    const pointerToStep = findUniqueIncomingPointer(definition, stepId);
    const step = definition.steps.find((item) => item.id === stepId);

    if (
      pointerToStep?.kind !== "after" ||
      step === undefined ||
      !isLinearStep(step)
    ) {
      return definition;
    }

    const parent = definition.steps.find(
      (item) => item.id === pointerToStep.stepId
    );

    const pointerToParent =
      parent === undefined
        ? null
        : findUniqueIncomingPointer(definition, parent.id);

    if (
      parent === undefined ||
      !isLinearStep(parent) ||
      pointerToParent === null
    ) {
      return definition;
    }

    return swapAdjacentLinearSteps(definition, parent, step, pointerToParent);
  }

  if (!canMoveStepDown(definition, stepId)) {
    return definition;
  }

  const step = definition.steps.find((item) => item.id === stepId);

  if (step === undefined || !isLinearStep(step) || step.nextStepId === null) {
    return definition;
  }

  const child = definition.steps.find((item) => item.id === step.nextStepId);
  const pointerToStep = findUniqueIncomingPointer(definition, step.id);

  if (child === undefined || !isLinearStep(child) || pointerToStep === null) {
    return definition;
  }

  return swapAdjacentLinearSteps(definition, step, child, pointerToStep);
};

/**
 * Checks whether a `send` step contains customized subject, HTML, visual
 * document, or plain-text content beyond the starter values created by
 * `createDefaultStep`.
 */
export const sendStepHasCustomContent = (step: AutomationSendStep) => {
  const trimmedSubject = step.subject.trim();

  const hasCustomSubject =
    trimmedSubject !== "" && trimmedSubject !== DEFAULT_SEND_SUBJECT;

  const trimmedHtml = step.html.trim();

  const hasCustomHtml = trimmedHtml !== "" && trimmedHtml !== DEFAULT_SEND_HTML;

  const hasCustomMarkdown =
    step.format === "markdown" && (step.markdown ?? "").trim() !== "";

  const hasDocument = step.document !== null;
  const hasPlainText = step.text !== null && step.text.trim() !== "";

  return (
    hasCustomSubject ||
    hasCustomHtml ||
    hasCustomMarkdown ||
    hasDocument ||
    hasPlainText
  );
};

const twoBranchEdges = (
  target: Extract<
    AutomationStep,
    { readonly kind: "ab_split" | "branch" | "wait_for_event" }
  >
) => {
  if (target.kind === "branch") {
    return {
      primaryKind: "yes" as const,
      primaryStepId: target.yesStepId,
      secondaryKind: "no" as const,
      secondaryStepId: target.noStepId,
    };
  }

  if (target.kind === "wait_for_event") {
    return {
      primaryKind: "matched" as const,
      primaryStepId: target.matchedStepId,
      secondaryKind: "timeout" as const,
      secondaryStepId: target.timeoutStepId,
    };
  }

  return {
    primaryKind: "pathA" as const,
    primaryStepId: target.pathAStepId,
    secondaryKind: "pathB" as const,
    secondaryStepId: target.pathBStepId,
  };
};

const branchImpactOf = (
  target: Extract<
    AutomationStep,
    { readonly kind: "ab_split" | "branch" | "wait_for_event" }
  >,
  rewired: readonly AutomationStep[],
  nextIds: ReadonlySet<StepId>,
  removedCount: number
) => {
  const countKeptFrom = (startId: StepId) =>
    pruneUnreachableSteps(startId, rewired).filter((step) =>
      nextIds.has(step.id)
    ).length;

  const { primaryKind, primaryStepId, secondaryKind, secondaryStepId } =
    twoBranchEdges(target);

  if (primaryStepId !== null) {
    return {
      keptBranch: primaryKind,
      keptCount: countKeptFrom(primaryStepId),
      removedBranch: secondaryStepId === null ? null : secondaryKind,
      removedCount,
    } satisfies BranchDeletionImpact;
  }

  if (secondaryStepId !== null) {
    return {
      keptBranch: secondaryKind,
      keptCount: countKeptFrom(secondaryStepId),
      removedBranch: null,
      removedCount,
    } satisfies BranchDeletionImpact;
  }

  return {
    keptBranch: null,
    keptCount: 0,
    removedBranch: null,
    removedCount,
  } satisfies BranchDeletionImpact;
};

/**
 * Computes the exact impact of deleting `stepId`, reusing the same rewiring
 * and reachability computation as `deleteStepFromDefinition` so confirmation
 * copy never diverges from what gets removed.
 */
export const getStepDeletionImpact = (
  definition: AutomationDefinition,
  stepId: StepId
) => {
  const result = rewireForDeletion(definition, stepId);

  if (result === null) {
    return null;
  }

  const { nextDefinition, replacement, rewired, target } = result;
  const nextIds = new Set(nextDefinition.steps.map((step) => step.id));

  const removedSteps = definition.steps.filter(
    (step) => step.id !== stepId && !nextIds.has(step.id)
  );

  const removedCount = removedSteps.length;

  const branch = isTwoBranchStep(target)
    ? branchImpactOf(target, rewired, nextIds, removedCount)
    : null;

  const hasCustomSendContent =
    target.kind === "send" && sendStepHasCustomContent(target);

  const requiresConfirmation =
    removedCount > 0 ||
    hasCustomSendContent ||
    (branch !== null && branch.keptCount > 0);

  return {
    branch,
    hasCustomSendContent,
    nextDefinition,
    removedBranchCount: removedSteps.filter((step) => isTwoBranchStep(step))
      .length,
    removedCount,
    removedSendCount: removedSteps.filter((step) => step.kind === "send")
      .length,
    replacementStepId:
      replacement !== null && nextIds.has(replacement) ? replacement : null,
    requiresConfirmation,
    step: target,
  } satisfies StepDeletionImpact;
};

/**
 * Computes the exact downstream steps that would be pruned by inserting an
 * `exit` step at `slot`, reusing `insertStepAtSlot` so counts match the
 * resulting DAG.
 */
export const getExitInsertionImpact = (
  definition: AutomationDefinition,
  slot: InsertionSlot
) => {
  const placeholderExit: AutomationStep = {
    id: generateStepId("exit", definition.steps),
    kind: "exit",
  };

  const nextDefinition = insertStepAtSlot(definition, slot, placeholderExit);
  const nextIds = new Set(nextDefinition.steps.map((step) => step.id));
  const prunedSteps = definition.steps.filter((step) => !nextIds.has(step.id));

  return {
    prunedBranchCount: prunedSteps.filter((step) => isTwoBranchStep(step))
      .length,
    prunedCount: prunedSteps.length,
    prunedSendCount: prunedSteps.filter((step) => step.kind === "send").length,
    prunedSteps,
  } satisfies ExitInsertionImpact;
};

/** Describes a Trigger in plain language for cards and summaries. */
export const describeTrigger = (
  trigger: AutomationTrigger,
  lookup: Pick<AutomationLookup, "fields" | "lists" | "tags">
) => {
  if (trigger.kind === "list_joined") {
    const listName =
      lookup.lists.find((item) => item.id === trigger.listId)?.name ??
      "Selected list";

    return {
      detail: "Starts when a contact subscribes to this list.",
      title: `Joins list: ${listName}`,
    };
  }

  if (trigger.kind === "tag_added") {
    const tagName =
      lookup.tags.find((item) => item.id === trigger.tagId)?.name ??
      "Selected tag";

    return {
      detail: "Starts when a contact receives this tag.",
      title: `Tag added: ${tagName}`,
    };
  }

  if (trigger.kind === "tag_removed") {
    const tagName =
      lookup.tags.find((item) => item.id === trigger.tagId)?.name ??
      "Selected tag";

    return {
      detail: "Starts when this tag is removed from a contact.",
      title: `Tag removed: ${tagName}`,
    };
  }

  if (trigger.kind === "field_changed") {
    if (trigger.fieldKey === null) {
      return {
        detail: "Choose a custom field for this trigger.",
        title: "Choose a custom field",
      };
    }

    const fieldName =
      lookup.fields.find((item) => item.key === trigger.fieldKey)?.name ??
      trigger.fieldKey;

    const detail =
      trigger.value === null
        ? "Starts whenever this field changes to any value."
        : `Starts when this field changes to ${String(trigger.value)}.`;

    return {
      detail,
      title: `Field changed: ${fieldName}`,
    };
  }

  if (trigger.kind === "event_recorded") {
    return {
      detail:
        "Starts when this event is recorded via the API or an incoming webhook.",
      title: `Event: ${trigger.eventName}`,
    };
  }

  if (trigger.kind === "link_clicked") {
    return {
      detail:
        trigger.url === null
          ? "Starts when a contact clicks any tracked link."
          : `URL: ${trigger.url}`,
      title: "Clicked a tracked link",
    };
  }

  return {
    detail: trigger.excludeMachineOpens
      ? "Opened, excluding automatic opens (best-effort)."
      : "Starts on any recorded open, including automatic preloads.",
    title: "Opened an email",
  };
};

const singularUnitOf = (unit: "days" | "hours" | "minutes") => {
  if (unit === "minutes") {
    return "minute";
  }

  return unit === "hours" ? "hour" : "day";
};

const formatWaitTitle = (
  schedule: Extract<AutomationStep, { readonly kind: "wait" }>["schedule"]
) => {
  if (schedule.kind === "until") {
    return `Wait until ${formatDateTime(schedule.until)}`;
  }

  const label =
    schedule.amount === 1 ? singularUnitOf(schedule.unit) : schedule.unit;

  return `Wait ${schedule.amount} ${label}`;
};

const sendStepTitleById = (
  steps: readonly AutomationStep[],
  stepId: StepId
) => {
  const found = steps.find((step) => step.id === stepId);

  if (found?.kind === "send") {
    return found.subject.trim() === "" ? "Untitled email" : found.subject;
  }

  return stepId;
};

const describeBranchStep = (
  condition: BranchCondition,
  allSteps: readonly AutomationStep[],
  lookup: Pick<AutomationLookup, "fields" | "tags">
) => {
  if (condition.kind === "clicked_step") {
    const targetTitle = sendStepTitleById(allSteps, condition.stepId);

    return {
      badge: undefined,
      detail:
        condition.url === null
          ? `Checks verified human clicks on any tracked link in "${targetTitle}".`
          : `Checks verified human clicks on ${condition.url}.`,
      missingTitle: false,
      title: `Clicked link in "${targetTitle}"`,
    };
  }

  if (condition.kind === "opened_step") {
    const targetTitle = sendStepTitleById(allSteps, condition.stepId);

    return {
      badge: undefined,
      detail: condition.excludeMachineOpens
        ? "Opened, excluding automatic opens (best-effort)."
        : "Includes automatic preloads from Apple Mail.",
      missingTitle: false,
      title: `Opened "${targetTitle}"`,
    };
  }

  if (condition.kind === "has_tag") {
    const tagName =
      lookup.tags.find((item) => item.id === condition.tagId)?.name ??
      "Selected tag";

    return {
      badge: undefined,
      detail: "Checks whether the contact currently has this tag.",
      missingTitle: false,
      title: `Has tag: ${tagName}`,
    };
  }

  if (condition.kind === "field_value") {
    if (condition.fieldKey === null) {
      return {
        badge: undefined,
        detail: "Checks a contact custom field value.",
        missingTitle: true,
        title: "Choose a custom field",
      };
    }

    const fieldName =
      lookup.fields.find((item) => item.key === condition.fieldKey)?.name ??
      condition.fieldKey;

    const op = BRANCH_OPERATOR_LABELS[condition.operator].toLowerCase();

    const valText =
      condition.operator === "is_set" || condition.operator === "is_empty"
        ? ""
        : ` ${String(condition.value ?? "")}`;

    return {
      badge: undefined,
      detail: "Checks a contact custom field value.",
      missingTitle: false,
      title: `${fieldName} ${op}${valText}`,
    };
  }

  const op = BRANCH_OPERATOR_LABELS[condition.operator].toLowerCase();

  const valText =
    condition.operator === "is_set" || condition.operator === "is_empty"
      ? ""
      : ` ${String(condition.value ?? "")}`;

  return {
    badge: undefined,
    detail: "Checks a property from the triggering event.",
    missingTitle: false,
    title: `Event ${condition.propertyKey} ${op}${valText}`,
  };
};

const describeWaitForEventStep = (
  step: Extract<AutomationStep, { readonly kind: "wait_for_event" }>,
  allSteps: readonly AutomationStep[]
) => {
  const timeoutText = formatWaitTitle(step.timeout).replace(/^Wait /u, "");

  if (step.condition.kind === "event_recorded") {
    return {
      badge: `Timeout ${timeoutText}`,
      detail:
        step.condition.propertyFilter === null
          ? "Waits for this event while the run is paused here."
          : `Filter: ${step.condition.propertyFilter.propertyKey} ${BRANCH_OPERATOR_LABELS[step.condition.propertyFilter.operator].toLowerCase()}${step.condition.propertyFilter.value === null ? "" : ` ${String(step.condition.propertyFilter.value)}`}.`,
      missingTitle: false,
      title: `Wait for event: ${step.condition.eventName}`,
    };
  }

  const targetTitle = sendStepTitleById(allSteps, step.condition.stepId);

  if (step.condition.kind === "clicked_step") {
    return {
      badge: `Timeout ${timeoutText}`,
      detail:
        step.condition.url === null
          ? "Verified human clicks only on this run’s email."
          : `Verified human click on ${step.condition.url}.`,
      missingTitle: false,
      title: `Wait for click in "${targetTitle}"`,
    };
  }

  return {
    badge: `Timeout ${timeoutText}`,
    detail: step.condition.excludeMachineOpens
      ? "Human opens on this run’s email (best-effort)."
      : "Any recorded open on this run’s email.",
    missingTitle: false,
    title: `Wait for open of "${targetTitle}"`,
  };
};

const describeMutationStep = (
  step: Extract<
    AutomationStep,
    {
      readonly kind:
        | "add_tag"
        | "add_to_list"
        | "remove_from_list"
        | "remove_tag"
        | "update_field";
    }
  >,
  lookup: Pick<AutomationLookup, "fields" | "lists" | "tags">
) => {
  if (step.kind === "add_tag" || step.kind === "remove_tag") {
    const missing = step.tagId === null;

    const tagName = missing
      ? "Choose a tag"
      : (lookup.tags.find((item) => item.id === step.tagId)?.name ??
        "Selected tag");

    return {
      badge: undefined,
      detail: undefined,
      missingTitle: missing,
      title: tagName,
    };
  }

  if (step.kind === "add_to_list" || step.kind === "remove_from_list") {
    const missing = step.listId === null;

    const listName = missing
      ? "Choose a list"
      : (lookup.lists.find((item) => item.id === step.listId)?.name ??
        "Selected list");

    return {
      badge: undefined,
      detail:
        step.kind === "add_to_list"
          ? "Skips opted-out, suppressed, or unsubscribed contacts."
          : "Unsubscribes the contact from this list.",
      missingTitle: missing,
      title: listName,
    };
  }

  const missingField = step.fieldKey === null;

  const fieldName = missingField
    ? "Choose a custom field"
    : (lookup.fields.find((item) => item.key === step.fieldKey)?.name ??
      step.fieldKey);

  return {
    badge: undefined,
    detail:
      step.value === null
        ? "Clears this field value."
        : `Sets value to ${String(step.value)}.`,
    missingTitle: missingField,
    title: fieldName,
  };
};

/** Describes one Step for flowchart cards and Run timelines. */
export const describeStep = (
  step: AutomationStep,
  allSteps: readonly AutomationStep[],
  lookup: Pick<AutomationLookup, "connections" | "fields" | "lists" | "tags">
) => {
  if (step.kind === "send") {
    const connection =
      step.providerConnectionId === null
        ? undefined
        : lookup.connections.find(
            (item) => item.id === step.providerConnectionId
          );

    const hasSubject = step.subject.trim() !== "";

    return {
      badge: connection?.name,
      detail:
        step.fromEmail === null
          ? "Choose a verified sender domain"
          : `From ${step.fromEmail}`,
      missingTitle: !hasSubject,
      title: hasSubject ? step.subject : "Missing subject",
    };
  }

  if (step.kind === "wait") {
    return {
      badge: undefined,
      detail:
        step.schedule.kind === "until"
          ? "Holds contacts until the chosen date and time."
          : undefined,
      missingTitle: false,
      title: formatWaitTitle(step.schedule),
    };
  }

  if (step.kind === "wait_for_event") {
    return describeWaitForEventStep(step, allSteps);
  }

  if (step.kind === "branch") {
    return describeBranchStep(step.condition, allSteps, lookup);
  }

  if (step.kind === "ab_split") {
    return {
      badge: undefined,
      detail: "Randomly routes contacts by percentage.",
      missingTitle: false,
      title: `Split ${step.percentageA}% / ${100 - step.percentageA}%`,
    };
  }

  if (
    step.kind === "add_tag" ||
    step.kind === "remove_tag" ||
    step.kind === "add_to_list" ||
    step.kind === "remove_from_list" ||
    step.kind === "update_field"
  ) {
    return describeMutationStep(step, lookup);
  }

  return {
    badge: undefined,
    detail: undefined,
    missingTitle: false,
    title: "End automation run",
  };
};

/** Checks whether a sending domain is verified and ready to send. */
export const sendingDomainStatusForEmail = (
  email: string,
  domains: readonly SendingDomain[]
) => {
  const preflight = sendingDomainPreflight(email, domains);

  if (preflight.kind === "invalid") {
    return { domain: "", ready: false, status: "invalid" as const };
  }

  if (preflight.kind === "missing") {
    return {
      domain: preflight.domain,
      ready: false,
      status: "missing" as const,
    };
  }

  if (preflight.kind === "needs-live-check") {
    return {
      domain: preflight.domain,
      domainId: preflight.domainId,
      ready: false,
      status:
        preflight.advisory === "unchecked"
          ? ("unchecked" as const)
          : ("not_ready" as const),
    };
  }

  return {
    domain: preflight.domain,
    domainId: preflight.domainId,
    ready: true,
    status: "ready" as const,
  };
};

const decodeAutomationTrigger = Schema.decodeUnknownOption(
  AutomationTriggerSchema
);

const decodeAutomationStep = Schema.decodeUnknownOption(AutomationStepSchema);

const decodeAutomationGoal = Schema.decodeUnknownOption(AutomationGoalSchema);

const validateTriggerReferences = (
  trigger: AutomationTrigger,
  lookup: AutomationLookup,
  forPublish: boolean
) => {
  if (trigger.kind === "list_joined") {
    const missingList =
      trigger.listId === null
        ? forPublish
        : !lookup.lists.some((list) => list.id === trigger.listId);

    if (missingList) {
      return { message: "Trigger: choose an existing list." };
    }

    return null;
  }

  if (trigger.kind === "tag_added" || trigger.kind === "tag_removed") {
    const missingTag =
      trigger.tagId === null
        ? forPublish
        : !lookup.tags.some((tag) => tag.id === trigger.tagId);

    if (missingTag) {
      return { message: "Trigger: choose an existing tag." };
    }

    return null;
  }

  if (trigger.kind === "field_changed") {
    const missingField =
      trigger.fieldKey === null
        ? forPublish
        : !lookup.fields.some((field) => field.key === trigger.fieldKey);

    if (missingField) {
      return { message: "Trigger: choose an existing contact field." };
    }
  }

  return null;
};

const validateSendStepMarkdownContent = (step: AutomationSendStep) => {
  if (
    step.markdown === undefined ||
    step.markdown === null ||
    Option.isNone(decodeMarkdown(step.markdown))
  ) {
    return {
      message: `Send email step: Markdown source is required and must stay within ${MAX_SEND_MARKDOWN_KB} KB.`,
      stepId: step.id,
    } satisfies DraftValidationIssue;
  }

  if (step.document !== null) {
    return {
      message:
        "Send email step: Markdown steps cannot also include a visual editor document.",
      stepId: step.id,
    } satisfies DraftValidationIssue;
  }

  if (
    campaignHtmlBytes(renderMarkdownEmailHtml(step.markdown)) >
    MAX_CAMPAIGN_HTML_BYTES
  ) {
    return {
      message: `Send email step: Rendered Markdown HTML must stay within ${MAX_SEND_HTML_KB} KB.`,
      stepId: step.id,
    } satisfies DraftValidationIssue;
  }

  if (
    step.text !== null &&
    campaignHtmlBytes(step.text) > MAX_TEMPLATE_TEXT_BYTES
  ) {
    return {
      message: `Send email step: Plain text must stay within ${MAX_SEND_TEXT_KB} KB.`,
      stepId: step.id,
    } satisfies DraftValidationIssue;
  }

  return null;
};

const validateSendStepHtmlContent = (step: AutomationSendStep) => {
  if (Option.isNone(decodeHtml(step.html))) {
    return {
      message: `Send email step: Email HTML content is required and must stay within ${MAX_SEND_HTML_KB} KB.`,
      stepId: step.id,
    } satisfies DraftValidationIssue;
  }

  if (
    step.document !== null &&
    templateDocumentBytes(step.document) > MAX_TEMPLATE_SOURCE_BYTES
  ) {
    return {
      message: `Send email step: Visual editor document must stay within ${MAX_SEND_SOURCE_KB} KB.`,
      stepId: step.id,
    } satisfies DraftValidationIssue;
  }

  if (
    step.text !== null &&
    campaignHtmlBytes(step.text) > MAX_TEMPLATE_TEXT_BYTES
  ) {
    return {
      message: `Send email step: Plain text must stay within ${MAX_SEND_TEXT_KB} KB.`,
      stepId: step.id,
    } satisfies DraftValidationIssue;
  }

  if (
    step.document !== null &&
    templateContentBytes({
      document: step.document,
      html: step.html,
      text: step.text,
    }) > MAX_TEMPLATE_CONTENT_BYTES
  ) {
    return {
      message: `Send email step: Email content exceeds the ${MAX_SEND_COMBINED_KB} KB limit (document, HTML, and plain text combined).`,
      stepId: step.id,
    } satisfies DraftValidationIssue;
  }

  return null;
};

const validateSendStep = (
  step: AutomationSendStep,
  lookup: AutomationLookup,
  forPublish: boolean
) => {
  const issues: DraftValidationIssue[] = [];

  if (Option.isNone(decodeSubject(step.subject))) {
    issues.push({
      message: "Send email step: Subject is required.",
      stepId: step.id,
    });
  }

  if (step.fromEmail === null) {
    if (forPublish) {
      issues.push({
        message: "Send email step: Enter a valid From email address.",
        stepId: step.id,
      });
    }
  } else if (Option.isNone(decodeMail(step.fromEmail))) {
    issues.push({
      message: "Send email step: Enter a valid From email address.",
      stepId: step.id,
    });
  } else if (forPublish) {
    const domainCheck = sendingDomainStatusForEmail(
      step.fromEmail,
      lookup.domains
    );

    if (domainCheck.status === "missing") {
      issues.push({
        message: `Send email step: Add and verify sending domain ${domainCheck.domain} under Domains before publishing.`,
        stepId: step.id,
      });
    }
  }

  if (
    step.providerConnectionId !== null &&
    !lookup.connections.some(
      (connection) => connection.id === step.providerConnectionId
    )
  ) {
    issues.push({
      message: "Send email step: choose an existing provider connection.",
      stepId: step.id,
    });
  }

  if (
    step.preheader !== null &&
    Option.isNone(decodePreheader(step.preheader))
  ) {
    issues.push({
      message:
        "Send email step: Preheader must be a single line of at most 200 characters.",
      stepId: step.id,
    });
  }

  const contentIssue =
    step.format === "markdown"
      ? validateSendStepMarkdownContent(step)
      : validateSendStepHtmlContent(step);

  if (contentIssue !== null) {
    issues.push(contentIssue);
  }

  return issues;
};

const validateBranchStep = (
  step: Extract<AutomationStep, { readonly kind: "branch" }>,
  lookup: AutomationLookup,
  forPublish: boolean,
  allSteps: readonly AutomationStep[]
) => {
  const { condition } = step;

  if (
    forPublish &&
    (condition.kind === "clicked_step" || condition.kind === "opened_step")
  ) {
    const target = allSteps.find((item) => item.id === condition.stepId);

    if (target?.kind === "send") {
      const subjectLabel =
        target.subject.trim() === "" ? "Untitled email" : target.subject;

      if (condition.kind === "clicked_step" && !target.trackClicks) {
        return [
          {
            message: `Branch step: Turn on click tracking on “${subjectLabel}” so this branch can detect clicks.`,
            stepId: step.id,
          },
        ];
      }

      if (condition.kind === "opened_step" && !target.trackOpens) {
        return [
          {
            message: `Branch step: Turn on open tracking on “${subjectLabel}” so this branch can detect opens.`,
            stepId: step.id,
          },
        ];
      }
    }
  }

  if (condition.kind === "has_tag") {
    const missingTag =
      condition.tagId === null
        ? forPublish
        : !lookup.tags.some((tag) => tag.id === condition.tagId);

    if (missingTag) {
      return [
        {
          message: "Branch step: Choose an existing tag.",
          stepId: step.id,
        },
      ];
    }
  }

  if (condition.kind === "field_value") {
    const missingField =
      condition.fieldKey === null
        ? forPublish
        : !lookup.fields.some((field) => field.key === condition.fieldKey);

    if (missingField) {
      return [
        {
          message: "Branch step: Choose an existing contact field.",
          stepId: step.id,
        },
      ];
    }
  }

  return [] satisfies readonly DraftValidationIssue[];
};

const validateWaitForEventStep = (
  step: Extract<AutomationStep, { readonly kind: "wait_for_event" }>,
  forPublish: boolean,
  allSteps: readonly AutomationStep[]
) => {
  const { condition } = step;

  if (
    !forPublish ||
    (condition.kind !== "clicked_step" && condition.kind !== "opened_step")
  ) {
    return [] satisfies readonly DraftValidationIssue[];
  }

  const target = allSteps.find((item) => item.id === condition.stepId);

  if (target?.kind !== "send") {
    return [] satisfies readonly DraftValidationIssue[];
  }

  const subjectLabel =
    target.subject.trim() === "" ? "Untitled email" : target.subject;

  if (condition.kind === "clicked_step" && !target.trackClicks) {
    return [
      {
        message: `Wait for event step: Turn on click tracking on “${subjectLabel}” so this step can detect clicks.`,
        stepId: step.id,
      },
    ];
  }

  if (condition.kind === "opened_step" && !target.trackOpens) {
    return [
      {
        message: `Wait for event step: Turn on open tracking on “${subjectLabel}” so this step can detect opens.`,
        stepId: step.id,
      },
    ];
  }

  return [] satisfies readonly DraftValidationIssue[];
};

const validateSingleStep = (
  step: AutomationStep,
  lookup: AutomationLookup,
  forPublish: boolean,
  allSteps: readonly AutomationStep[]
) => {
  if (step.kind === "send") {
    const sendIssues = validateSendStep(step, lookup, forPublish);

    if (sendIssues.length > 0) {
      return sendIssues;
    }
  }

  if (step.kind === "add_tag" || step.kind === "remove_tag") {
    const missingTag =
      step.tagId === null
        ? forPublish
        : !lookup.tags.some((tag) => tag.id === step.tagId);

    if (missingTag) {
      return [
        {
          message: `${STEP_KIND_LABELS[step.kind]} step: Choose an existing tag.`,
          stepId: step.id,
        },
      ];
    }
  }

  if (step.kind === "add_to_list" || step.kind === "remove_from_list") {
    const missingList =
      step.listId === null
        ? forPublish
        : !lookup.lists.some((list) => list.id === step.listId);

    if (missingList) {
      return [
        {
          message: `${STEP_KIND_LABELS[step.kind]} step: Choose an existing list.`,
          stepId: step.id,
        },
      ];
    }
  }

  if (step.kind === "wait_for_event") {
    const waitIssues = validateWaitForEventStep(step, forPublish, allSteps);

    if (waitIssues.length > 0) {
      return waitIssues;
    }
  }

  if (step.kind === "update_field") {
    const missingField =
      step.fieldKey === null
        ? forPublish
        : !lookup.fields.some((field) => field.key === step.fieldKey);

    if (missingField) {
      return [
        {
          message: "Update field step: Choose an existing contact field.",
          stepId: step.id,
        },
      ];
    }
  }

  if (step.kind === "branch") {
    const branchIssues = validateBranchStep(step, lookup, forPublish, allSteps);

    if (branchIssues.length > 0) {
      return branchIssues;
    }
  }

  if (Option.isNone(decodeAutomationStep(step))) {
    return [
      {
        message: `${STEP_KIND_LABELS[step.kind]} step: Check this step’s values for unsupported characters or length limits.`,
        stepId: step.id,
      },
    ];
  }

  return [] satisfies readonly DraftValidationIssue[];
};

/**
 * Validates the editable draft client-side before saving or publishing,
 * producing step-linked issues for inline banner and card highlights.
 */
export const validateDraftDefinition = (
  definition: AutomationDefinition,
  lookup: AutomationLookup,
  options: { readonly forPublish: boolean }
) => {
  const issues: DraftValidationIssue[] = [];

  if (definition.steps.length > MAX_AUTOMATION_STEPS) {
    issues.push({
      message: `An automation may have at most ${MAX_AUTOMATION_STEPS} steps.`,
    });
  }

  const triggerIssue = validateTriggerReferences(
    definition.trigger,
    lookup,
    options.forPublish
  );

  if (triggerIssue !== null) {
    issues.push(triggerIssue);
  } else if (Option.isNone(decodeAutomationTrigger(definition.trigger))) {
    issues.push({
      message:
        "Trigger: Check this trigger’s values for unsupported characters or length limits.",
    });
  }

  if (
    definition.goal !== undefined &&
    definition.goal !== null &&
    Option.isNone(decodeAutomationGoal(definition.goal))
  ) {
    issues.push({
      message:
        "Goal: Check your exit-on-event goal conditions for valid event names and property filters.",
    });
  }

  const structural = validateAutomationDefinition(definition, {
    requireSteps: options.forPublish,
  });

  if (!structural.ok) {
    issues.push({ message: structural.message });
  }

  for (const step of definition.steps) {
    issues.push(
      ...validateSingleStep(step, lookup, options.forPublish, definition.steps)
    );
  }

  return issues;
};

const compareEntryKeys = Order.mapInput(
  Order.String,
  (pair: readonly [string, unknown]) => pair[0]
);

const stableJsonStringify = (definition: AutomationDefinition) =>
  JSON.stringify(definition, (_key, entry) => {
    if (!Predicate.isObject(entry) || Array.isArray(entry)) {
      return entry;
    }

    return Object.fromEntries(
      Arr.sort(Object.entries(entry), compareEntryKeys)
    );
  });

const normalizeDefinitionForCompare = (definition: AutomationDefinition) => ({
  ...definition,
  goal: definition.goal ?? null,
  steps: definition.steps.map((step) =>
    step.kind === "send"
      ? {
          ...step,
          format: step.format ?? "html",
          markdown: step.format === "markdown" ? (step.markdown ?? null) : null,
        }
      : step
  ),
});

/**
 * Compares two `AutomationDefinition` objects structurally independent of
 * object key insertion order (handling `DateTime` values via JSON serialization
 * and omitting `undefined` properties to match wire equality).
 */
export const areAutomationDefinitionsEqual = (
  left: AutomationDefinition,
  right: AutomationDefinition
) => {
  if (Object.is(left, right)) {
    return true;
  }

  return (
    stableJsonStringify(normalizeDefinitionForCompare(left)) ===
    stableJsonStringify(normalizeDefinitionForCompare(right))
  );
};

/** Checks whether the editable draft differs from the latest published version. */
export const hasUnpublishedVersionChanges = (
  automation: Automation,
  currentDraft: AutomationDefinition
) => {
  if (automation.publishedVersion === null) {
    return false;
  }

  const publishedDefinition: AutomationDefinition = {
    entryStepId: automation.publishedVersion.entryStepId,
    goal: automation.publishedVersion.goal ?? null,
    steps: automation.publishedVersion.steps,
    trigger: automation.publishedVersion.trigger,
  };

  return !areAutomationDefinitionsEqual(currentDraft, publishedDefinition);
};
