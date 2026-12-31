import { Banner, Button } from "@cloudflare/kumo";
import {
  AutomationSendStepMarkdown,
  CampaignHtml,
  CampaignSubject,
} from "@repo/domain";
import type {
  AutomationDefinition,
  AutomationGoal,
  AutomationId,
  AutomationStep,
  AutomationTrigger,
  EventNameSummary,
  Organization,
  ProviderConnectionId,
  StepId,
} from "@repo/domain";
import { Option, Schema } from "effect";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  CaretDownIcon,
  CaretUpIcon,
  TrashIcon,
  XIcon,
} from "../icons/icons.tsx";
import { useDialog } from "../layout/action-dialog.tsx";
import { isReachableFocusTarget } from "../layout/dialog-helpers.ts";
import { trapMobileInspectorTab } from "../layout/focus-trap.ts";
import { MAX_BELOW_XL_QUERY, useMediaQuery } from "../layout/virtual-list.tsx";
import {
  canMoveStepDown,
  canMoveStepUp,
  STEP_KIND_LABELS,
  TRIGGER_KIND_LABELS,
} from "./automation-dag.ts";
import type { AutomationLookup } from "./automation-dag.ts";
import { useEventNames } from "./automations-api.ts";
import { BranchStepInspectorBody } from "./step-inspector/branch-step-inspector.tsx";
import {
  TagStepInspectorBody,
  UpdateFieldStepInspectorBody,
} from "./step-inspector/field-tag-inspectors.tsx";
import {
  encodeStepDocument,
  loadStepDocument,
  SendStepInspectorBody,
  SendStepModalSuite,
} from "./step-inspector/send-step-inspector.tsx";
import { TriggerInspectorBody } from "./step-inspector/trigger-inspector.tsx";
import {
  AbSplitStepInspectorBody,
  GoalInspectorBody,
  ListStepInspectorBody,
  WaitForEventStepInspectorBody,
} from "./step-inspector/v2-step-inspectors.tsx";
import { WaitStepInspectorBody } from "./step-inspector/wait-step-inspector.tsx";

const decodeCampaignHtml = Schema.decodeUnknownOption(CampaignHtml);

const decodeSendStepMarkdown = Schema.decodeUnknownOption(
  AutomationSendStepMarkdown
);

export type InspectorTarget =
  | { readonly kind: "goal" }
  | { readonly kind: "trigger" }
  | { readonly kind: "step"; readonly stepId: StepId };

const inspectorHeadingFor = (
  target: InspectorTarget,
  definition: AutomationDefinition,
  selectedStep: AutomationStep | undefined
) => {
  if (target.kind === "trigger") {
    return TRIGGER_KIND_LABELS[definition.trigger.kind];
  }

  if (target.kind === "goal") {
    return "Exit-on-event goal";
  }

  if (selectedStep?.kind === "send") {
    return selectedStep.subject.trim() === ""
      ? "Untitled email"
      : selectedStep.subject;
  }

  return STEP_KIND_LABELS[selectedStep?.kind ?? "exit"];
};

const shouldLoadEventNames = (
  target: InspectorTarget,
  definition: AutomationDefinition,
  selectedStep: AutomationStep | undefined
) => {
  if (target.kind === "goal") {
    return true;
  }

  if (target.kind === "trigger") {
    return definition.trigger.kind === "event_recorded";
  }

  if (selectedStep?.kind === "wait_for_event") {
    return selectedStep.condition.kind === "event_recorded";
  }

  return (
    selectedStep?.kind === "branch" &&
    selectedStep.condition.kind === "event_property"
  );
};

const dependentSendTrackingFor = (
  steps: readonly AutomationStep[],
  sendStepId: StepId
) => {
  let clicks = false;
  let opens = false;

  for (const candidate of steps) {
    if (candidate.kind !== "branch" && candidate.kind !== "wait_for_event") {
      continue;
    }

    if (
      candidate.condition.kind === "clicked_step" &&
      candidate.condition.stepId === sendStepId
    ) {
      clicks = true;
    }

    if (
      candidate.condition.kind === "opened_step" &&
      candidate.condition.stepId === sendStepId
    ) {
      opens = true;
    }
  }

  return { clicks, opens };
};

const targetKeyOf = (target: InspectorTarget) => {
  if (target.kind === "trigger") {
    return "trigger";
  }

  return target.kind === "goal" ? "goal" : `step:${target.stepId}`;
};

const ActionStepInspectorBody = ({
  lookup,
  onUpdateStep,
  onValidationErrorChange,
  readOnly,
  selectedStep,
  syncRevision,
}: {
  readonly lookup: AutomationLookup;
  readonly onUpdateStep: (step: AutomationStep) => void;
  readonly onValidationErrorChange: (message: string | null) => void;
  readonly readOnly: boolean;
  readonly selectedStep: AutomationStep | undefined;
  readonly syncRevision: number;
}) => {
  if (selectedStep?.kind === "ab_split") {
    return (
      <AbSplitStepInspectorBody
        key={selectedStep.id}
        onChange={onUpdateStep}
        onValidationErrorChange={onValidationErrorChange}
        readOnly={readOnly}
        step={selectedStep}
        syncRevision={syncRevision}
      />
    );
  }

  if (
    selectedStep?.kind === "add_to_list" ||
    selectedStep?.kind === "remove_from_list"
  ) {
    return (
      <ListStepInspectorBody
        key={selectedStep.id}
        lookup={lookup}
        onChange={onUpdateStep}
        readOnly={readOnly}
        step={selectedStep}
      />
    );
  }

  if (selectedStep?.kind === "add_tag" || selectedStep?.kind === "remove_tag") {
    return (
      <TagStepInspectorBody
        key={selectedStep.id}
        lookup={lookup}
        onChange={onUpdateStep}
        readOnly={readOnly}
        step={selectedStep}
      />
    );
  }

  if (selectedStep?.kind === "update_field") {
    return (
      <UpdateFieldStepInspectorBody
        key={selectedStep.id}
        lookup={lookup}
        onChange={onUpdateStep}
        onValidationErrorChange={onValidationErrorChange}
        readOnly={readOnly}
        step={selectedStep}
        syncRevision={syncRevision}
      />
    );
  }

  return (
    <p className="text-sm text-kumo-subtle">
      Ends this contact’s automation run immediately when reached.
    </p>
  );
};

const StepInspectorBody = ({
  automationId,
  automationProviderConnectionId,
  copiedTemplateName,
  definition,
  eventNames,
  lookup,
  onOpenEditor,
  onOpenPreview,
  onOpenTemplatePicker,
  onOpenTestSend,
  onUpdateStep,
  onValidationErrorChange,
  organization,
  readOnly,
  selectedStep,
  sendRevision,
  syncRevision,
}: {
  readonly automationId: AutomationId;
  readonly automationProviderConnectionId?: ProviderConnectionId | null;
  readonly copiedTemplateName: string | undefined;
  readonly definition: AutomationDefinition;
  readonly eventNames: readonly EventNameSummary[];
  readonly lookup: AutomationLookup;
  readonly onOpenEditor: (trigger: HTMLButtonElement | null) => void;
  readonly onOpenPreview: (trigger: HTMLButtonElement | null) => void;
  readonly onOpenTemplatePicker: (trigger: HTMLButtonElement | null) => void;
  readonly onOpenTestSend: (trigger: HTMLButtonElement | null) => void;
  readonly onUpdateStep: (step: AutomationStep) => void;
  readonly onValidationErrorChange: (message: string | null) => void;
  readonly organization: Organization;
  readonly readOnly: boolean;
  readonly selectedStep: AutomationStep | undefined;
  readonly sendRevision: number;
  readonly syncRevision: number;
}) => {
  if (selectedStep?.kind === "send") {
    return (
      <SendStepInspectorBody
        automationProviderConnectionId={automationProviderConnectionId}
        copiedTemplateName={copiedTemplateName}
        dependentBranches={dependentSendTrackingFor(
          definition.steps,
          selectedStep.id
        )}
        isEventTriggered={definition.trigger.kind === "event_recorded"}
        key={`${selectedStep.id}:${sendRevision}`}
        lookup={lookup}
        onChange={onUpdateStep}
        onOpenEditor={onOpenEditor}
        onOpenPreview={onOpenPreview}
        onOpenTemplatePicker={onOpenTemplatePicker}
        onOpenTestSend={onOpenTestSend}
        onValidationErrorChange={onValidationErrorChange}
        organization={organization}
        readOnly={readOnly}
        step={selectedStep}
        syncRevision={syncRevision}
      />
    );
  }

  if (selectedStep?.kind === "wait") {
    return (
      <WaitStepInspectorBody
        automationId={automationId}
        key={`${organization.id}:${automationId}:${selectedStep.id}`}
        onChange={onUpdateStep}
        onValidationErrorChange={onValidationErrorChange}
        organizationId={organization.id}
        readOnly={readOnly}
        step={selectedStep}
        syncRevision={syncRevision}
      />
    );
  }

  if (selectedStep?.kind === "wait_for_event") {
    return (
      <WaitForEventStepInspectorBody
        definition={definition}
        eventNames={eventNames}
        key={selectedStep.id}
        onChange={onUpdateStep}
        onEnableSendTracking={(targetSend, kind) => {
          onUpdateStep(
            kind === "clicks"
              ? { ...targetSend, trackClicks: true }
              : { ...targetSend, trackOpens: true }
          );
        }}
        onValidationErrorChange={onValidationErrorChange}
        readOnly={readOnly}
        step={selectedStep}
        syncRevision={syncRevision}
      />
    );
  }

  if (selectedStep?.kind === "branch") {
    return (
      <BranchStepInspectorBody
        definition={definition}
        eventNames={eventNames}
        key={selectedStep.id}
        lookup={lookup}
        onChange={onUpdateStep}
        onEnableSendTracking={(targetSend, kind) => {
          onUpdateStep(
            kind === "clicks"
              ? { ...targetSend, trackClicks: true }
              : { ...targetSend, trackOpens: true }
          );
        }}
        onValidationErrorChange={onValidationErrorChange}
        readOnly={readOnly}
        step={selectedStep}
        syncRevision={syncRevision}
      />
    );
  }

  return (
    <ActionStepInspectorBody
      lookup={lookup}
      onUpdateStep={onUpdateStep}
      onValidationErrorChange={onValidationErrorChange}
      readOnly={readOnly}
      selectedStep={selectedStep}
      syncRevision={syncRevision}
    />
  );
};

const InspectorContent = ({
  automationId,
  automationProviderConnectionId,
  copiedTemplateName,
  definition,
  eventNames,
  lookup,
  onOpenEditor,
  onOpenPreview,
  onOpenTemplatePicker,
  onOpenTestSend,
  onUpdateGoal,
  onUpdateProviderConnection,
  onUpdateStep,
  onUpdateTrigger,
  onValidationErrorChange,
  organization,
  readOnly,
  selectedStep,
  sendRevision,
  syncRevision,
  target,
}: {
  readonly automationId: AutomationId;
  readonly automationProviderConnectionId?: ProviderConnectionId | null;
  readonly copiedTemplateName: string | undefined;
  readonly definition: AutomationDefinition;
  readonly eventNames: readonly EventNameSummary[];
  readonly lookup: AutomationLookup;
  readonly onOpenEditor: (trigger: HTMLButtonElement | null) => void;
  readonly onOpenPreview: (trigger: HTMLButtonElement | null) => void;
  readonly onOpenTemplatePicker: (trigger: HTMLButtonElement | null) => void;
  readonly onOpenTestSend: (trigger: HTMLButtonElement | null) => void;
  readonly onUpdateGoal: (goal: AutomationGoal | null) => void;
  readonly onUpdateProviderConnection?: (
    connectionId: ProviderConnectionId
  ) => void;
  readonly onUpdateStep: (step: AutomationStep) => void;
  readonly onUpdateTrigger: (trigger: AutomationTrigger) => void;
  readonly onValidationErrorChange: (message: string | null) => void;
  readonly organization: Organization;
  readonly readOnly: boolean;
  readonly selectedStep: AutomationStep | undefined;
  readonly sendRevision: number;
  readonly syncRevision: number;
  readonly target: InspectorTarget;
}) => {
  if (target.kind === "trigger") {
    return (
      <TriggerInspectorBody
        automationProviderConnectionId={automationProviderConnectionId}
        eventNames={eventNames}
        key="trigger"
        lookup={lookup}
        onChange={onUpdateTrigger}
        onUpdateProviderConnection={onUpdateProviderConnection}
        onValidationErrorChange={onValidationErrorChange}
        readOnly={readOnly}
        syncRevision={syncRevision}
        trigger={definition.trigger}
      />
    );
  }

  if (target.kind === "goal") {
    return (
      <GoalInspectorBody
        eventNames={eventNames}
        goal={definition.goal ?? null}
        key="goal"
        onChange={onUpdateGoal}
        onValidationErrorChange={onValidationErrorChange}
        readOnly={readOnly}
        syncRevision={syncRevision}
      />
    );
  }

  return (
    <StepInspectorBody
      automationId={automationId}
      automationProviderConnectionId={automationProviderConnectionId}
      copiedTemplateName={copiedTemplateName}
      definition={definition}
      eventNames={eventNames}
      lookup={lookup}
      onOpenEditor={onOpenEditor}
      onOpenPreview={onOpenPreview}
      onOpenTemplatePicker={onOpenTemplatePicker}
      onOpenTestSend={onOpenTestSend}
      onUpdateStep={onUpdateStep}
      onValidationErrorChange={onValidationErrorChange}
      organization={organization}
      readOnly={readOnly}
      selectedStep={selectedStep}
      sendRevision={sendRevision}
      syncRevision={syncRevision}
    />
  );
};

const inspectorChromeFor = (
  target: InspectorTarget,
  definition: AutomationDefinition,
  selectedStep: AutomationStep | undefined
) => {
  if (target.kind === "trigger") {
    return {
      ariaLabel: "Trigger inspector",
      heading: inspectorHeadingFor(target, definition, selectedStep),
      kicker: "Trigger",
    };
  }

  if (target.kind === "goal") {
    return {
      ariaLabel: "Exit-on-event goal inspector",
      heading: inspectorHeadingFor(target, definition, selectedStep),
      kicker: "Automation goal",
    };
  }

  const stepLabel = STEP_KIND_LABELS[selectedStep?.kind ?? "exit"];

  return {
    ariaLabel: `${stepLabel} step inspector`,
    heading: inspectorHeadingFor(target, definition, selectedStep),
    kicker: `${stepLabel} step`,
  };
};

const isLinearChainStep = (step: AutomationStep) =>
  step.kind !== "ab_split" &&
  step.kind !== "branch" &&
  step.kind !== "exit" &&
  step.kind !== "wait_for_event";

const findUniqueAfterParent = (
  definition: AutomationDefinition,
  stepId: StepId
) => {
  let matchedParentId: StepId | null = null;

  if (definition.entryStepId === stepId) {
    return null;
  }

  for (const candidate of definition.steps) {
    if (candidate.kind === "exit") {
      continue;
    }

    if (candidate.kind === "branch") {
      if (candidate.yesStepId === stepId || candidate.noStepId === stepId) {
        return null;
      }

      continue;
    }

    if (candidate.kind === "wait_for_event") {
      if (
        candidate.matchedStepId === stepId ||
        candidate.timeoutStepId === stepId
      ) {
        return null;
      }

      continue;
    }

    if (candidate.kind === "ab_split") {
      if (
        candidate.pathAStepId === stepId ||
        candidate.pathBStepId === stepId
      ) {
        return null;
      }

      continue;
    }

    if (candidate.nextStepId === stepId) {
      if (matchedParentId !== null) {
        return null;
      }

      matchedParentId = candidate.id;
    }
  }

  return matchedParentId;
};

const linearStepChainPosition = (
  definition: AutomationDefinition,
  stepId: StepId
) => {
  const stepById = new Map<StepId, AutomationStep>();

  for (const item of definition.steps) {
    stepById.set(item.id, item);
  }

  const current = stepById.get(stepId);

  if (current === undefined || !isLinearChainStep(current)) {
    return null;
  }

  const visited = new Set<StepId>([stepId]);
  let beforeCount = 0;
  let cursorId = stepId;

  while (true) {
    const parentId = findUniqueAfterParent(definition, cursorId);

    if (parentId === null || visited.has(parentId)) {
      break;
    }

    const parent = stepById.get(parentId);

    if (parent === undefined || !isLinearChainStep(parent)) {
      break;
    }

    visited.add(parentId);
    beforeCount += 1;
    cursorId = parentId;
  }

  let afterCount = 0;
  let forwardStep: AutomationStep = current;

  while (isLinearChainStep(forwardStep) && forwardStep.nextStepId !== null) {
    const nextId = forwardStep.nextStepId;

    if (visited.has(nextId)) {
      break;
    }

    const nextStep = stepById.get(nextId);

    if (
      nextStep === undefined ||
      !isLinearChainStep(nextStep) ||
      findUniqueAfterParent(definition, nextId) !== forwardStep.id
    ) {
      break;
    }

    visited.add(nextId);
    afterCount += 1;
    forwardStep = nextStep;
  }

  return {
    index: beforeCount + 1,
    total: beforeCount + 1 + afterCount,
  };
};

const StepOrderRow = ({
  canEdit,
  definition,
  doneRef,
  onMoveStep,
  selectedStep,
}: {
  readonly canEdit: boolean;
  readonly definition: AutomationDefinition;
  readonly doneRef: React.RefObject<HTMLButtonElement | null>;
  readonly onMoveStep: (stepId: StepId, direction: "down" | "up") => void;
  readonly selectedStep: AutomationStep | undefined;
}) => {
  const moveUpRef = useRef<HTMLButtonElement>(null);
  const moveDownRef = useRef<HTMLButtonElement>(null);
  const lastMoveDirectionRef = useRef<"down" | "up" | null>(null);

  const canMoveUp =
    canEdit &&
    selectedStep !== undefined &&
    canMoveStepUp(definition, selectedStep.id);

  const canMoveDown =
    canEdit &&
    selectedStep !== undefined &&
    canMoveStepDown(definition, selectedStep.id);

  useEffect(() => {
    const direction = lastMoveDirectionRef.current;

    if (direction === null) {
      return;
    }

    lastMoveDirectionRef.current = null;

    if (direction === "up" && !canMoveUp) {
      if (canMoveDown) {
        moveDownRef.current?.focus();
      } else {
        doneRef.current?.focus();
      }
    } else if (direction === "down" && !canMoveDown) {
      if (canMoveUp) {
        moveUpRef.current?.focus();
      } else {
        doneRef.current?.focus();
      }
    }
  }, [canMoveDown, canMoveUp, doneRef]);

  if (selectedStep === undefined || !(canMoveUp || canMoveDown)) {
    return null;
  }

  const position = linearStepChainPosition(definition, selectedStep.id);

  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5 border-t border-kumo-hairline pt-3.5">
      <div className="min-w-0">
        <p className="text-sm font-medium text-kumo-strong">Step order</p>
        {position === null ? null : (
          <p className="text-xs text-kumo-subtle tabular-nums">
            Step {position.index} of {position.total}
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button
          aria-label="Move step up"
          className="max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
          disabled={!canMoveUp}
          onClick={() => {
            lastMoveDirectionRef.current = "up";
            onMoveStep(selectedStep.id, "up");
          }}
          ref={moveUpRef}
          size="sm"
          type="button"
          variant="secondary"
        >
          <CaretUpIcon aria-hidden="true" className="size-3.5" />
          Move up
        </Button>
        <Button
          aria-label="Move step down"
          className="max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
          disabled={!canMoveDown}
          onClick={() => {
            lastMoveDirectionRef.current = "down";
            onMoveStep(selectedStep.id, "down");
          }}
          ref={moveDownRef}
          size="sm"
          type="button"
          variant="secondary"
        >
          <CaretDownIcon aria-hidden="true" className="size-3.5" />
          Move down
        </Button>
      </div>
    </div>
  );
};

const InspectorFooter = ({
  canDeleteStep,
  doneRef,
  onClose,
  onDeleteStep,
  selectedStep,
}: {
  readonly canDeleteStep: boolean;
  readonly doneRef: React.RefObject<HTMLButtonElement | null>;
  readonly onClose: () => void;
  readonly onDeleteStep: (
    stepId: StepId,
    triggerEl?: HTMLElement | null
  ) => void;
  readonly selectedStep: AutomationStep | undefined;
}) => (
  <div className="flex shrink-0 items-center justify-between gap-2 border-t border-kumo-hairline bg-kumo-base px-5 py-3 max-xl:flex-col-reverse max-xl:items-stretch max-xl:px-4 max-xl:pb-sheet-bottom">
    {canDeleteStep && selectedStep !== undefined ? (
      <Button
        className="max-xl:h-11 max-xl:w-full max-xl:justify-center max-sm:h-11 max-sm:w-full max-sm:justify-center xl:bg-transparent xl:shadow-none xl:ring-0 xl:hover:bg-(--mq-danger-bg) xl:hover:ring-0 pointer-coarse:h-11"
        onClick={(event) => onDeleteStep(selectedStep.id, event.currentTarget)}
        size="base"
        type="button"
        variant="secondary-destructive"
      >
        <TrashIcon aria-hidden="true" className="size-4" />
        Delete step
      </Button>
    ) : (
      <span />
    )}
    <Button
      className="max-xl:h-11 max-xl:w-full max-xl:justify-center max-sm:h-11 max-sm:w-full max-sm:justify-center pointer-coarse:h-11"
      onClick={onClose}
      ref={doneRef}
      size="base"
      type="button"
      variant="primary"
    >
      Done
    </Button>
  </div>
);

const useInspectorKeydown = ({
  anyModalOpen,
  asideRef,
  enabled,
  requestClose,
}: {
  readonly anyModalOpen: boolean;
  readonly asideRef: React.RefObject<HTMLElement | null>;
  readonly enabled: boolean;
  readonly requestClose: () => void;
}) => {
  useEffect(() => {
    if (!enabled) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (
        anyModalOpen ||
        document.querySelector("[data-popup-open]") !== null
      ) {
        return;
      }

      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        requestClose();

        return;
      }

      trapMobileInspectorTab(event, asideRef.current);
    };

    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  }, [anyModalOpen, asideRef, enabled, requestClose]);
};

const focusInspectorReturnTarget = (
  returnTarget: HTMLElement | null,
  target: InspectorTarget
) => {
  if (isReachableFocusTarget(returnTarget)) {
    returnTarget.focus();

    return;
  }

  let selector = "[data-trigger-node]";

  if (target.kind === "goal") {
    selector = "[data-goal-node]";
  } else if (target.kind === "step") {
    selector = `[data-step-id="${CSS.escape(target.stepId)}"]`;
  }

  const liveNode = document.querySelector<HTMLElement>(selector);

  if (isReachableFocusTarget(liveNode)) {
    liveNode.focus();

    return;
  }

  document.querySelector<HTMLElement>("#main")?.focus({ preventScroll: true });
};

const useInvalidEditCloseGuard = ({
  invalidCloseRequestCount,
  keepEditingBtnRef,
  onCancelPendingNav,
  onClose,
  onValidationErrorChange,
  returnFocusRef,
  target,
  targetKey,
}: {
  readonly invalidCloseRequestCount: number;
  readonly keepEditingBtnRef: React.RefObject<HTMLButtonElement | null>;
  readonly onCancelPendingNav: (() => void) | undefined;
  readonly onClose: () => boolean;
  readonly onValidationErrorChange:
    | ((message: string | null) => void)
    | undefined;
  readonly returnFocusRef: React.RefObject<HTMLElement | null>;
  readonly target: InspectorTarget;
  readonly targetKey: string;
}) => {
  const [activeValidationError, setActiveValidationError] = useState<
    string | null
  >(null);

  const [confirmDiscardInvalid, setConfirmDiscardInvalid] = useState(false);

  const [trackedCloseRequestCount, setTrackedCloseRequestCount] = useState(
    invalidCloseRequestCount
  );

  const [trackedTargetKey, setTrackedTargetKey] = useState(targetKey);

  if (trackedTargetKey !== targetKey) {
    setTrackedTargetKey(targetKey);
    setActiveValidationError(null);
    setConfirmDiscardInvalid(false);
  }

  if (trackedCloseRequestCount !== invalidCloseRequestCount) {
    setTrackedCloseRequestCount(invalidCloseRequestCount);

    if (activeValidationError !== null) {
      setConfirmDiscardInvalid(true);
    }
  }

  useEffect(() => {
    if (confirmDiscardInvalid) {
      keepEditingBtnRef.current?.focus();
    }
  }, [confirmDiscardInvalid, keepEditingBtnRef]);

  const reportValidationError = useMemo(
    () => (message: string | null) => {
      setActiveValidationError(message);

      if (message === null) {
        setConfirmDiscardInvalid(false);
        onCancelPendingNav?.();
      }

      onValidationErrorChange?.(message);
    },
    [onCancelPendingNav, onValidationErrorChange]
  );

  const dismissConfirm = useMemo(
    () => () => {
      setConfirmDiscardInvalid(false);
      onCancelPendingNav?.();
    },
    [onCancelPendingNav]
  );

  const forceClose = useMemo(
    () => () => {
      setConfirmDiscardInvalid(false);
      const handledPendingNav = onClose();

      if (!handledPendingNav) {
        focusInspectorReturnTarget(returnFocusRef.current, target);
      }
    },
    [onClose, returnFocusRef, target]
  );

  const requestClose = useMemo(
    () => () => {
      if (activeValidationError !== null) {
        setConfirmDiscardInvalid(true);

        return;
      }

      forceClose();
    },
    [activeValidationError, forceClose]
  );

  return {
    activeValidationError,
    confirmDiscardInvalid,
    dismissConfirm,
    forceClose,
    reportValidationError,
    requestClose,
  };
};

const InvalidEditBanner = ({
  error,
  keepEditingBtnRef,
  onDiscard,
  onKeepEditing,
  visible,
}: {
  readonly error: string | null;
  readonly keepEditingBtnRef: React.RefObject<HTMLButtonElement | null>;
  readonly onDiscard: () => void;
  readonly onKeepEditing: () => void;
  readonly visible: boolean;
}) => {
  if (!visible || error === null) {
    return null;
  }

  return (
    <div className="shrink-0 border-t border-kumo-hairline bg-kumo-base px-5 py-3 max-xl:px-4">
      <Banner role="alert" variant="alert">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <p className="text-xs font-medium">
            This field isn’t valid and hasn’t been applied yet: {error}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              className="max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
              onClick={onKeepEditing}
              ref={keepEditingBtnRef}
              size="sm"
              type="button"
              variant="secondary"
            >
              Keep editing
            </Button>
            <Button
              className="max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
              onClick={onDiscard}
              size="sm"
              type="button"
              variant="secondary-destructive"
            >
              Discard invalid edit
            </Button>
          </div>
        </div>
      </Banner>
    </div>
  );
};

const MobileSheetScrim = ({
  isMobileSheet,
  onClose,
}: {
  readonly isMobileSheet: boolean;
  readonly onClose: () => void;
}) =>
  isMobileSheet ? (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-55 bg-(--mq-scrim)"
      onClick={onClose}
    />
  ) : null;

const MobileSheetHandle = ({
  isMobileSheet,
}: {
  readonly isMobileSheet: boolean;
}) =>
  isMobileSheet ? (
    <span
      aria-hidden="true"
      className="mx-auto mt-2 block h-1 w-9 shrink-0 rounded-full bg-kumo-line"
    />
  ) : null;

const resolveSelectedStep = (
  target: InspectorTarget,
  definition: AutomationDefinition
) =>
  target.kind === "step"
    ? definition.steps.find((item) => item.id === target.stepId)
    : undefined;

const resolveStepMeta = (
  selectedStep: AutomationStep | undefined,
  templateNamesByStep: Readonly<Record<string, string>>,
  sendRevisionByStep: Readonly<Record<string, number>>
) => ({
  copiedTemplateName:
    selectedStep === undefined
      ? undefined
      : templateNamesByStep[selectedStep.id],
  sendRevision:
    selectedStep === undefined ? 0 : (sendRevisionByStep[selectedStep.id] ?? 0),
});

/**
 * Slide-over right inspector (desktop >= 80rem) and fixed bottom sheet over
 * `--mq-scrim` (mobile/tablet < 80rem) for configuring the Trigger and all 7
 * ADR 0026 Step types.
 */
export const StepInspector = ({
  automationId,
  automationProviderConnectionId,
  definition,
  invalidCloseRequestCount = 0,
  lookup,
  onCancelPendingNav,
  onClose,
  onDeleteStep,
  onMoveStep,
  onUpdateGoal,
  onUpdateProviderConnection,
  onUpdateStep,
  onUpdateTrigger,
  onValidationErrorChange,
  organization,
  readOnly,
  returnFocusRef,
  suppressEscape = false,
  syncRevision = 0,
  target,
}: {
  readonly automationId: AutomationId;
  readonly automationProviderConnectionId?: ProviderConnectionId | null;
  readonly definition: AutomationDefinition;
  readonly invalidCloseRequestCount?: number;
  readonly lookup: AutomationLookup;
  readonly onCancelPendingNav?: () => void;
  readonly onClose: () => boolean;
  readonly onDeleteStep: (
    stepId: StepId,
    triggerEl?: HTMLElement | null
  ) => void;
  readonly onMoveStep: (stepId: StepId, direction: "down" | "up") => void;
  readonly onUpdateGoal: (goal: AutomationGoal | null) => void;
  readonly onUpdateProviderConnection?: (
    connectionId: ProviderConnectionId
  ) => void;
  readonly onUpdateStep: (step: AutomationStep) => void;
  readonly onUpdateTrigger: (trigger: AutomationTrigger) => void;
  readonly onValidationErrorChange?: (message: string | null) => void;
  readonly organization: Organization;
  readonly readOnly: boolean;
  readonly returnFocusRef: React.RefObject<HTMLElement | null>;
  readonly suppressEscape?: boolean;
  readonly syncRevision?: number;
  readonly target: InspectorTarget;
}) => {
  const asideRef = useRef<HTMLElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const doneBtnRef = useRef<HTMLButtonElement>(null);
  const keepEditingBtnRef = useRef<HTMLButtonElement>(null);
  const isMobileSheet = useMediaQuery(MAX_BELOW_XL_QUERY, false);

  const [templateNamesByStep, setTemplateNamesByStep] = useState<
    Readonly<Record<string, string>>
  >({});

  const [sendRevisionByStep, setSendRevisionByStep] = useState<
    Readonly<Record<string, number>>
  >({});

  const templateDialog = useDialog();
  const previewDialog = useDialog();
  const testDialog = useDialog();
  const [editorOpen, setEditorOpen] = useState(false);
  const subDialogTriggerRef = useRef<HTMLElement | null>(null);

  const selectedStep = resolveSelectedStep(target, definition);

  const stepMissing = target.kind === "step" && selectedStep === undefined;

  const eventNamesQuery = useEventNames(
    organization.id,
    shouldLoadEventNames(target, definition, selectedStep)
  );

  const targetKey = targetKeyOf(target);

  const {
    activeValidationError,
    confirmDiscardInvalid,
    dismissConfirm,
    forceClose,
    reportValidationError,
    requestClose,
  } = useInvalidEditCloseGuard({
    invalidCloseRequestCount,
    keepEditingBtnRef,
    onCancelPendingNav,
    onClose,
    onValidationErrorChange,
    returnFocusRef,
    target,
    targetKey,
  });

  useEffect(() => {
    onValidationErrorChange?.(null);

    if (!stepMissing && targetKey !== "") {
      closeBtnRef.current?.focus();
    }
  }, [onValidationErrorChange, stepMissing, targetKey]);

  useEffect(
    () => () => {
      onValidationErrorChange?.(null);
    },
    [onValidationErrorChange]
  );

  useEffect(() => {
    if (!isMobileSheet || stepMissing) {
      return;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [isMobileSheet, stepMissing]);

  const anyModalOpen =
    suppressEscape ||
    templateDialog.open ||
    previewDialog.open ||
    testDialog.open ||
    editorOpen;

  useInspectorKeydown({
    anyModalOpen,
    asideRef,
    enabled: !stepMissing,
    requestClose,
  });

  const handleClose = requestClose;

  if (stepMissing) {
    return null;
  }

  const { ariaLabel, heading, kicker } = inspectorChromeFor(
    target,
    definition,
    selectedStep
  );

  const canDeleteStep =
    target.kind === "step" && selectedStep !== undefined && !readOnly;

  const { copiedTemplateName, sendRevision } = resolveStepMeta(
    selectedStep,
    templateNamesByStep,
    sendRevisionByStep
  );

  const inspectorContent = (
    <>
      <MobileSheetHandle isMobileSheet={isMobileSheet} />
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-kumo-hairline px-5 py-3.5 max-xl:px-4">
        <div className="min-w-0">
          <p className="text-xs font-medium text-kumo-subtle">{kicker}</p>
          <h2
            className="mt-0.5 truncate font-display text-display-xs font-semibold text-kumo-strong"
            title={heading}
          >
            {heading}
          </h2>
        </div>
        <Button
          aria-label="Close inspector"
          onClick={handleClose}
          ref={closeBtnRef}
          size="sm"
          type="button"
          variant="ghost"
        >
          <XIcon aria-hidden="true" className="size-4" />
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-4 pb-6 max-xl:px-4">
        <InspectorContent
          automationId={automationId}
          automationProviderConnectionId={automationProviderConnectionId}
          copiedTemplateName={copiedTemplateName}
          definition={definition}
          eventNames={eventNamesQuery.data ?? []}
          lookup={lookup}
          onOpenEditor={(triggerBtn) => {
            subDialogTriggerRef.current = triggerBtn;
            setEditorOpen(true);
          }}
          onOpenPreview={(triggerBtn) => {
            subDialogTriggerRef.current = triggerBtn;
            previewDialog.setOpen(true);
          }}
          onOpenTemplatePicker={(triggerBtn) => {
            subDialogTriggerRef.current = triggerBtn;
            templateDialog.setOpen(true);
          }}
          onOpenTestSend={(triggerBtn) => {
            subDialogTriggerRef.current = triggerBtn;
            testDialog.setOpen(true);
          }}
          onUpdateGoal={onUpdateGoal}
          onUpdateProviderConnection={onUpdateProviderConnection}
          onUpdateStep={onUpdateStep}
          onUpdateTrigger={onUpdateTrigger}
          onValidationErrorChange={reportValidationError}
          organization={organization}
          readOnly={readOnly}
          selectedStep={selectedStep}
          sendRevision={sendRevision}
          syncRevision={syncRevision}
          target={target}
        />
        <StepOrderRow
          canEdit={canDeleteStep}
          definition={definition}
          doneRef={doneBtnRef}
          onMoveStep={onMoveStep}
          selectedStep={selectedStep}
        />
      </div>

      <InvalidEditBanner
        error={activeValidationError}
        keepEditingBtnRef={keepEditingBtnRef}
        onDiscard={forceClose}
        onKeepEditing={dismissConfirm}
        visible={confirmDiscardInvalid}
      />

      <InspectorFooter
        canDeleteStep={canDeleteStep}
        doneRef={doneBtnRef}
        onClose={handleClose}
        onDeleteStep={onDeleteStep}
        selectedStep={selectedStep}
      />
    </>
  );

  return (
    <>
      <MobileSheetScrim isMobileSheet={isMobileSheet} onClose={handleClose} />
      {isMobileSheet ? (
        <dialog
          aria-hidden={anyModalOpen || undefined}
          aria-label={ariaLabel}
          aria-modal="true"
          className="mq-auto-inspector m-0 w-full max-w-none border-0 p-0 text-kumo-default"
          inert={anyModalOpen}
          open
          ref={(node) => {
            asideRef.current = node;
          }}
        >
          {inspectorContent}
        </dialog>
      ) : (
        <aside
          aria-label={ariaLabel}
          className="mq-auto-inspector"
          ref={asideRef}
        >
          {inspectorContent}
        </aside>
      )}

      {selectedStep?.kind === "send" ? (
        <SendStepModalSuite
          automationId={automationId}
          document={loadStepDocument(selectedStep)}
          draftProviderConnectionId={automationProviderConnectionId}
          editorOpen={editorOpen}
          fields={lookup.fields}
          onCloseEditor={() => setEditorOpen(false)}
          onSaveEditor={(next) => {
            onUpdateStep({
              ...selectedStep,
              document:
                next.format === "markdown"
                  ? null
                  : encodeStepDocument(next.document),
              format: next.format,
              html: CampaignHtml.make(next.html),
              markdown: next.format === "markdown" ? next.markdown : null,
              text: next.text,
            });
          }}
          onTemplatePicked={(copied) => {
            const decodedHtml = decodeCampaignHtml(copied.html);

            if (Option.isNone(decodedHtml)) {
              return;
            }

            let nextMarkdown: string | null = null;

            if (copied.format === "markdown") {
              const decodedMarkdown = decodeSendStepMarkdown(copied.markdown);

              if (Option.isNone(decodedMarkdown)) {
                return;
              }

              nextMarkdown = decodedMarkdown.value;
            }

            const nextSubject =
              copied.subject !== null && copied.subject.trim() !== ""
                ? CampaignSubject.make(copied.subject.trim())
                : selectedStep.subject;

            onUpdateStep({
              ...selectedStep,
              document:
                copied.format === "markdown"
                  ? null
                  : encodeStepDocument(copied.document),
              format: copied.format,
              html: decodedHtml.value,
              markdown: nextMarkdown,
              subject: nextSubject,
              text: copied.text,
            });
            setSendRevisionByStep((prev) => ({
              ...prev,
              [selectedStep.id]: (prev[selectedStep.id] ?? 0) + 1,
            }));
            setTemplateNamesByStep((prev) => ({
              ...prev,
              [selectedStep.id]: copied.templateName,
            }));
          }}
          organization={organization}
          previewDialog={previewDialog}
          step={selectedStep}
          subDialogTriggerRef={subDialogTriggerRef}
          templateDialog={templateDialog}
          testDialog={testDialog}
        />
      ) : null}
    </>
  );
};
