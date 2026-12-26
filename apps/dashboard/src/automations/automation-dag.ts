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
  AutomationStepSchema,
  AutomationTriggerSchema,
  CampaignHtml,
  campaignHtmlBytes,
  CampaignPreheader,
  CampaignSubject,
  MailAddress,
  MAX_AUTOMATION_STEPS,
  MAX_CAMPAIGN_HTML_BYTES,
  MAX_TEMPLATE_CONTENT_BYTES,
  MAX_TEMPLATE_SOURCE_BYTES,
  MAX_TEMPLATE_TEXT_BYTES,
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
  | { readonly kind: "no"; readonly stepId: StepId };

export const DEFAULT_SEND_SUBJECT = "New email";

const DEFAULT_SEND_HTML =
  "<h1>Hello {{ email }}</h1><p>Write your email content here.</p>";

interface BranchDeletionImpact {
  readonly keptBranch: "no" | "yes" | null;
  readonly keptCount: number;
  readonly removedBranch: "no" | "yes" | null;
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
  add_tag: "Add tag",
  branch: "Branch",
  exit: "Exit",
  remove_tag: "Remove tag",
  send: "Send email",
  update_field: "Update field",
  wait: "Wait",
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

const decodeSubject = Schema.decodeUnknownOption(CampaignSubject);
const decodePreheader = Schema.decodeUnknownOption(CampaignPreheader);
const decodeHtml = Schema.decodeUnknownOption(CampaignHtml);
const decodeMail = Schema.decodeUnknownOption(MailAddress);
const MAX_SEND_HTML_KB = Math.floor(MAX_CAMPAIGN_HTML_BYTES / 1024);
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

/** Creates a valid starter Step for any of the 7 ADR 0026 Step kinds. */
export const createDefaultStep = (
  kind: StepKind,
  definition: AutomationDefinition,
  slot: InsertionSlot,
  lookup: Pick<AutomationLookup, "connections" | "fields" | "tags">
) => {
  const id = generateStepId(kind, definition.steps);

  if (kind === "send") {
    const connection = defaultConnectionFor(lookup.connections);

    return {
      document: null,
      fromEmail:
        connection?.from.email ?? MailAddress.make("hello@example.com"),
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
  }

  if (kind === "wait") {
    return {
      id,
      kind: "wait",
      nextStepId: null,
      schedule: { amount: 1, kind: "duration", unit: "days" },
    } satisfies AutomationStep;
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

  if (kind === "add_tag" || kind === "remove_tag") {
    return {
      id,
      kind,
      nextStepId: null,
      tagId: lookup.tags.at(0)?.id ?? PLACEHOLDER_TAG_ID,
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
      existing.kind !== "branch" &&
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

type IncomingPointer =
  | { readonly kind: "entry" }
  | { readonly kind: "after"; readonly stepId: StepId }
  | { readonly kind: "yes"; readonly stepId: StepId }
  | { readonly kind: "no"; readonly stepId: StepId };

type LinearStep = Exclude<
  AutomationStep,
  { readonly kind: "branch" } | { readonly kind: "exit" }
>;

const isLinearStep = (step: AutomationStep): step is LinearStep =>
  step.kind !== "branch" && step.kind !== "exit";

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

  const hasDocument = step.document !== null;
  const hasPlainText = step.text !== null && step.text.trim() !== "";

  return hasCustomSubject || hasCustomHtml || hasDocument || hasPlainText;
};

const branchImpactOf = (
  target: Extract<AutomationStep, { readonly kind: "branch" }>,
  rewired: readonly AutomationStep[],
  nextIds: ReadonlySet<StepId>,
  removedCount: number
) => {
  const countKeptFrom = (startId: StepId) =>
    pruneUnreachableSteps(startId, rewired).filter((step) =>
      nextIds.has(step.id)
    ).length;

  if (target.yesStepId !== null) {
    return {
      keptBranch: "yes",
      keptCount: countKeptFrom(target.yesStepId),
      removedBranch: target.noStepId === null ? null : "no",
      removedCount,
    } satisfies BranchDeletionImpact;
  }

  if (target.noStepId !== null) {
    return {
      keptBranch: "no",
      keptCount: countKeptFrom(target.noStepId),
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

  const branch =
    target.kind === "branch"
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
    removedBranchCount: removedSteps.filter((step) => step.kind === "branch")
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
    prunedBranchCount: prunedSteps.filter((step) => step.kind === "branch")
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
          ? `Checks any tracked link click in "${targetTitle}".`
          : `Checks click on ${condition.url}.`,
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

/** Describes one Step for flowchart cards and Run timelines. */
export const describeStep = (
  step: AutomationStep,
  allSteps: readonly AutomationStep[],
  lookup: Pick<AutomationLookup, "connections" | "fields" | "tags">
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
      detail: `From ${step.fromEmail}`,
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

  if (step.kind === "branch") {
    return describeBranchStep(step.condition, allSteps, lookup);
  }

  if (step.kind === "add_tag" || step.kind === "remove_tag") {
    const tagName =
      lookup.tags.find((item) => item.id === step.tagId)?.name ??
      "Selected tag";

    return {
      badge: undefined,
      detail: undefined,
      missingTitle: false,
      title: tagName,
    };
  }

  if (step.kind === "update_field") {
    const fieldName =
      lookup.fields.find((item) => item.key === step.fieldKey)?.name ??
      step.fieldKey;

    return {
      badge: undefined,
      detail:
        step.value === null
          ? "Clears this field value."
          : `Sets value to ${String(step.value)}.`,
      missingTitle: false,
      title: fieldName,
    };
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

const validateTriggerReferences = (
  trigger: AutomationTrigger,
  lookup: AutomationLookup
) => {
  if (trigger.kind === "list_joined") {
    if (!lookup.lists.some((list) => list.id === trigger.listId)) {
      return { message: "Trigger: choose an existing list." };
    }

    return null;
  }

  if (trigger.kind === "tag_added" || trigger.kind === "tag_removed") {
    if (!lookup.tags.some((tag) => tag.id === trigger.tagId)) {
      return { message: "Trigger: choose an existing tag." };
    }

    return null;
  }

  if (
    trigger.kind === "field_changed" &&
    !lookup.fields.some((field) => field.key === trigger.fieldKey)
  ) {
    return { message: "Trigger: choose an existing contact field." };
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

  if (Option.isNone(decodeMail(step.fromEmail))) {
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
    step.preheader !== null &&
    Option.isNone(decodePreheader(step.preheader))
  ) {
    issues.push({
      message:
        "Send email step: Preheader must be a single line of at most 200 characters.",
      stepId: step.id,
    });
  }

  if (Option.isNone(decodeHtml(step.html))) {
    issues.push({
      message: `Send email step: Email HTML content is required and must stay within ${MAX_SEND_HTML_KB} KB.`,
      stepId: step.id,
    });
  } else if (
    step.document !== null &&
    templateDocumentBytes(step.document) > MAX_TEMPLATE_SOURCE_BYTES
  ) {
    issues.push({
      message: `Send email step: Visual editor document must stay within ${MAX_SEND_SOURCE_KB} KB.`,
      stepId: step.id,
    });
  } else if (
    step.text !== null &&
    campaignHtmlBytes(step.text) > MAX_TEMPLATE_TEXT_BYTES
  ) {
    issues.push({
      message: `Send email step: Plain text must stay within ${MAX_SEND_TEXT_KB} KB.`,
      stepId: step.id,
    });
  } else if (
    step.document !== null &&
    templateContentBytes({
      document: step.document,
      html: step.html,
      text: step.text,
    }) > MAX_TEMPLATE_CONTENT_BYTES
  ) {
    issues.push({
      message: `Send email step: Email content exceeds the ${MAX_SEND_COMBINED_KB} KB limit (document, HTML, and plain text combined).`,
      stepId: step.id,
    });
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

  if (
    condition.kind === "has_tag" &&
    !lookup.tags.some((tag) => tag.id === condition.tagId)
  ) {
    return [
      {
        message: "Branch step: Choose an existing tag.",
        stepId: step.id,
      },
    ];
  }

  if (
    condition.kind === "field_value" &&
    !lookup.fields.some((field) => field.key === condition.fieldKey)
  ) {
    return [
      {
        message: "Branch step: Choose an existing contact field.",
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

  if (
    (step.kind === "add_tag" || step.kind === "remove_tag") &&
    !lookup.tags.some((tag) => tag.id === step.tagId)
  ) {
    return [
      {
        message: `${STEP_KIND_LABELS[step.kind]} step: Choose an existing tag.`,
        stepId: step.id,
      },
    ];
  }

  if (
    step.kind === "update_field" &&
    !lookup.fields.some((field) => field.key === step.fieldKey)
  ) {
    return [
      {
        message: "Update field step: Choose an existing contact field.",
        stepId: step.id,
      },
    ];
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

  const triggerIssue = validateTriggerReferences(definition.trigger, lookup);

  if (triggerIssue !== null) {
    issues.push(triggerIssue);
  } else if (Option.isNone(decodeAutomationTrigger(definition.trigger))) {
    issues.push({
      message:
        "Trigger: Check this trigger’s values for unsupported characters or length limits.",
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

  return stableJsonStringify(left) === stableJsonStringify(right);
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
    steps: automation.publishedVersion.steps,
    trigger: automation.publishedVersion.trigger,
  };

  return !areAutomationDefinitionsEqual(currentDraft, publishedDefinition);
};
