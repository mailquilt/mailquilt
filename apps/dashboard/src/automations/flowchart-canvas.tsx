import { Button } from "@cloudflare/kumo";
import type {
  AutomationDefinition,
  AutomationStep,
  AutomationStepCount,
  StepId,
} from "@repo/domain";
import { MAX_AUTOMATION_STEPS } from "@repo/domain";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { formatCount } from "../audience/format.ts";
import { SquareChip } from "../brand/quilt-block.tsx";
import {
  CheckIcon,
  ClockIcon,
  EnvelopeSimpleIcon,
  FieldEditIcon,
  FlowchartIcon,
  GitBranchStepIcon,
  LightningIcon,
  ListBulletsIcon,
  PlusIcon,
  SignOutIcon,
  TagIcon,
  TagRemoveIcon,
  WarningIcon,
  XIcon,
} from "../icons/icons.tsx";
import { Breakable } from "../layout/breakable.tsx";
import { FOCUSABLE_SELECTOR } from "../layout/focus-trap.ts";
import { MAX_BELOW_SM_QUERY, useMediaQuery } from "../layout/virtual-list.tsx";
import {
  describeStep,
  describeTrigger,
  isTwoBranchStep,
  RE_ENTRY_LABELS,
  STEP_KIND_LABELS,
} from "./automation-dag.ts";
import type {
  AutomationLookup,
  DraftValidationIssue,
  InsertionSlot,
  StepKind,
} from "./automation-dag.ts";
import type { AutomationStatus } from "./automation-status.tsx";
import type { InspectorTarget } from "./step-inspector.tsx";

const STEP_PICKER_OPTIONS: readonly {
  readonly description: string;
  readonly kind: StepKind;
  readonly name: string;
}[] = [
  {
    description: "Send a custom email or copy from a template.",
    kind: "send",
    name: "Send email",
  },
  {
    description: "Pause for a duration or until a date and time.",
    kind: "wait",
    name: "Wait",
  },
  {
    description: "Pause for a custom event, open, or human click with timeout.",
    kind: "wait_for_event",
    name: "Wait for event",
  },
  {
    description: "Split into Yes and No paths on a condition.",
    kind: "branch",
    name: "Branch",
  },
  {
    description: "Randomly split contacts between Path A and Path B.",
    kind: "ab_split",
    name: "Random A/B split",
  },
  {
    description: "Subscribe the contact to a list (respecting opt-outs).",
    kind: "add_to_list",
    name: "Add to list",
  },
  {
    description: "Unsubscribe the contact from a list.",
    kind: "remove_from_list",
    name: "Remove from list",
  },
  {
    description: "Apply a tag to the contact.",
    kind: "add_tag",
    name: "Add tag",
  },
  {
    description: "Remove a tag from the contact.",
    kind: "remove_tag",
    name: "Remove tag",
  },
  {
    description: "Set or clear a contact custom field.",
    kind: "update_field",
    name: "Update field",
  },
  {
    description: "End this automation run immediately.",
    kind: "exit",
    name: "Exit",
  },
];

const StepIcon = ({
  kind,
}: {
  readonly kind: StepKind | "goal" | "trigger";
}) => {
  if (kind === "trigger") {
    return <LightningIcon aria-hidden="true" className="size-4" />;
  }

  if (kind === "goal") {
    return <CheckIcon aria-hidden="true" className="size-4" />;
  }

  if (kind === "send") {
    return <EnvelopeSimpleIcon aria-hidden="true" className="size-4" />;
  }

  if (kind === "wait" || kind === "wait_for_event") {
    return <ClockIcon aria-hidden="true" className="size-4" />;
  }

  if (kind === "branch") {
    return <GitBranchStepIcon aria-hidden="true" className="size-4" />;
  }

  if (kind === "ab_split") {
    return <FlowchartIcon aria-hidden="true" className="size-4" />;
  }

  if (kind === "add_to_list" || kind === "remove_from_list") {
    return <ListBulletsIcon aria-hidden="true" className="size-4" />;
  }

  if (kind === "add_tag") {
    return <TagIcon aria-hidden="true" className="size-4" />;
  }

  if (kind === "remove_tag") {
    return <TagRemoveIcon aria-hidden="true" className="size-4" />;
  }

  if (kind === "update_field") {
    return <FieldEditIcon aria-hidden="true" className="size-4" />;
  }

  return <SignOutIcon aria-hidden="true" className="size-4" />;
};

const slotKeyOf = (slot: InsertionSlot) =>
  slot.kind === "entry" ? "entry" : `${slot.kind}:${slot.stepId}`;

const SPACE_SPLIT_PATTERN = /(?<space> )/u;

const TextWithBreakableTokens = ({ text }: { readonly text: string }) => {
  if (!text.includes("@") && !text.includes("://")) {
    return text;
  }

  return (
    <>
      {text
        .split(SPACE_SPLIT_PATTERN)
        .map((part, index) =>
          part.includes("@") || part.includes("://") ? (
            <Breakable key={`${index}-${part}`} value={part} />
          ) : (
            part
          )
        )}
    </>
  );
};

const StepPickerList = ({
  autoFocusFirst = false,
  onPick,
}: {
  readonly autoFocusFirst?: boolean;
  readonly onPick: (kind: StepKind) => void;
}) => {
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!autoFocusFirst) {
      return;
    }

    const firstItem =
      listRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]');

    firstItem?.focus();
  }, [autoFocusFirst]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    const items = [
      ...(listRef.current?.querySelectorAll<HTMLButtonElement>(
        '[role="menuitem"]'
      ) ?? []),
    ];

    if (items.length === 0) {
      return;
    }

    const activeIndex = items.indexOf(event.currentTarget);

    if (event.key === "ArrowDown") {
      event.preventDefault();
      items[(activeIndex + 1) % items.length]?.focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      items[(activeIndex - 1 + items.length) % items.length]?.focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      items[0]?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      items.at(-1)?.focus();
    }
  };

  return (
    <div className="flex flex-col gap-0.5" ref={listRef} role="presentation">
      {STEP_PICKER_OPTIONS.map((option) => (
        <button
          className="flex w-full cursor-pointer items-start gap-2.5 rounded-md px-2.5 py-2 text-left hover:bg-kumo-tint focus-visible:bg-kumo-tint focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-kumo-focus max-sm:min-h-13 max-sm:py-2.5"
          key={option.kind}
          onClick={() => onPick(option.kind)}
          onKeyDown={handleKeyDown}
          role="menuitem"
          type="button"
        >
          <span
            aria-hidden="true"
            className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border border-kumo-hairline bg-kumo-elevated text-kumo-strong"
          >
            <StepIcon kind={option.kind} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium text-kumo-strong">
              {option.name}
            </span>
            <span className="mt-0.5 block text-xs leading-snug text-kumo-subtle">
              {option.description}
            </span>
          </span>
        </button>
      ))}
    </div>
  );
};

const VIEWPORT_EDGE_MARGIN_PX = 16;
const MIN_PICKER_HEIGHT_PX = 160;
const POPOVER_OFFSET_PX = 4;
const POPOVER_FALLBACK_WIDTH_PX = 320;

const DesktopPickerPopover = ({
  children,
  className = "",
  triggerRef,
}: {
  readonly children: React.ReactNode;
  readonly className?: string;
  readonly triggerRef: React.RefObject<HTMLElement | null>;
}) => {
  const popoverRef = useRef<HTMLDivElement>(null);

  const [placement, setPlacement] = useState<"bottom" | "top">("bottom");

  useLayoutEffect(() => {
    const updatePosition = () => {
      const trigger = triggerRef.current;
      const popover = popoverRef.current;

      if (trigger === null || popover === null) {
        return;
      }

      const triggerRect = trigger.getBoundingClientRect();
      const popoverHeight = popover.scrollHeight || 380;
      const popoverWidth = popover.offsetWidth || POPOVER_FALLBACK_WIDTH_PX;

      const spaceBelow =
        window.innerHeight - triggerRect.bottom - VIEWPORT_EDGE_MARGIN_PX;

      const spaceAbove = triggerRect.top - VIEWPORT_EDGE_MARGIN_PX;

      const nextPlacement =
        spaceBelow < popoverHeight && spaceAbove > spaceBelow
          ? "top"
          : "bottom";

      const available = Math.max(
        0,
        (nextPlacement === "top" ? spaceAbove : spaceBelow) - POPOVER_OFFSET_PX
      );

      const maxHeight =
        available >= MIN_PICKER_HEIGHT_PX
          ? Math.floor(available)
          : Math.max(80, Math.floor(available));

      const rawLeft =
        triggerRect.left + triggerRect.width / 2 - popoverWidth / 2;

      const maxLeft = Math.max(
        VIEWPORT_EDGE_MARGIN_PX,
        window.innerWidth - popoverWidth - VIEWPORT_EDGE_MARGIN_PX
      );

      const clampedLeft = Math.max(
        VIEWPORT_EDGE_MARGIN_PX,
        Math.min(rawLeft, maxLeft)
      );

      popover.style.setProperty(
        "--mq-picker-left",
        `${Math.round(clampedLeft)}px`
      );
      popover.style.setProperty("--mq-picker-max-height", `${maxHeight}px`);

      if (nextPlacement === "top") {
        const bottomOffset = Math.max(
          VIEWPORT_EDGE_MARGIN_PX,
          Math.round(window.innerHeight - triggerRect.top + POPOVER_OFFSET_PX)
        );

        popover.style.setProperty("--mq-picker-top", "auto");
        popover.style.setProperty("--mq-picker-bottom", `${bottomOffset}px`);
      } else {
        const topOffset = Math.max(
          VIEWPORT_EDGE_MARGIN_PX,
          Math.round(triggerRect.bottom + POPOVER_OFFSET_PX)
        );

        popover.style.setProperty("--mq-picker-top", `${topOffset}px`);
        popover.style.setProperty("--mq-picker-bottom", "auto");
      }

      setPlacement((prev) => (prev === nextPlacement ? prev : nextPlacement));
    };

    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, { capture: true });

    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, { capture: true });
    };
  }, [triggerRef]);

  return createPortal(
    <div
      aria-label="Add step"
      className={`mq-picker-popover ${className}`.trim()}
      data-placement={placement}
      data-popup-open=""
      ref={popoverRef}
      role="menu"
    >
      <div
        className="px-2.5 py-1.5 text-xs font-medium text-kumo-subtle"
        role="presentation"
      >
        Add a step
      </div>
      {children}
    </div>,
    document.body
  );
};

const SeamInsertion = ({
  activeSlotKey,
  atStepLimit,
  isMobile,
  label,
  onPickerClose,
  onPickerOpen,
  onStepPick,
  readOnly,
  slot,
  terminal = false,
}: {
  readonly activeSlotKey: string | null;
  readonly atStepLimit: boolean;
  readonly isMobile: boolean;
  readonly label: string;
  readonly onPickerClose: () => void;
  readonly onPickerOpen: (
    slot: InsertionSlot,
    label: string,
    button: HTMLButtonElement | null
  ) => void;
  readonly onStepPick: (slot: InsertionSlot, kind: StepKind) => void;
  readonly readOnly: boolean;
  readonly slot: InsertionSlot;
  readonly terminal?: boolean;
}) => {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const myKey = slotKeyOf(slot);
  const isOpen = activeSlotKey === myKey;

  if (readOnly) {
    if (terminal) {
      return null;
    }

    return (
      <div className="flex flex-col items-center">
        <div className="mq-seam-line" data-readonly="true" />
      </div>
    );
  }

  return (
    <div
      className={`relative flex flex-col items-center ${isOpen ? "z-20" : ""}`}
    >
      <div className="mq-seam-line" />
      <div className="relative inline-flex">
        <button
          aria-expanded={isOpen}
          aria-haspopup="menu"
          aria-label={label}
          className="mq-seam-add-btn"
          disabled={atStepLimit}
          onClick={() => {
            if (isOpen) {
              onPickerClose();
            } else {
              onPickerOpen(slot, label, buttonRef.current);
            }
          }}
          ref={buttonRef}
          title={
            atStepLimit
              ? `Maximum of ${MAX_AUTOMATION_STEPS} steps reached`
              : label
          }
          type="button"
        >
          <PlusIcon aria-hidden="true" className="size-4" />
        </button>

        {isOpen && !isMobile ? (
          <DesktopPickerPopover triggerRef={buttonRef}>
            <StepPickerList
              autoFocusFirst
              onPick={(kind) => onStepPick(slot, kind)}
            />
          </DesktopPickerPopover>
        ) : null}
      </div>

      {terminal ? null : <div className="mq-seam-line" />}
    </div>
  );
};

const StepCountsFooter = ({
  counts,
  countsVersionNumber,
  isPaused,
  stepKind,
}: {
  readonly counts: AutomationStepCount | undefined;
  readonly countsVersionNumber: number | undefined;
  readonly isPaused: boolean;
  readonly stepKind: StepKind;
}) => {
  if (counts === undefined) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 border-t border-kumo-hairline bg-kumo-elevated px-3.5 py-1.5 text-xs text-kumo-subtle tabular-nums">
      <span>
        {countsVersionNumber === undefined ? null : (
          <span className="mq-inline-mono">v{countsVersionNumber}: </span>
        )}
        <strong className="font-medium text-kumo-strong">
          {formatCount(counts.entered)}
        </strong>{" "}
        entered
      </span>
      {stepKind === "send" ? (
        <span>
          <strong className="font-medium text-kumo-strong">
            {formatCount(counts.sent)}
          </strong>{" "}
          sent
        </span>
      ) : null}
      {counts.waiting > 0 ||
      stepKind === "wait" ||
      stepKind === "wait_for_event" ? (
        <span>
          <strong className="font-medium text-kumo-strong">
            {formatCount(counts.waiting)}
          </strong>{" "}
          {isPaused ? "paused" : "waiting"}
        </span>
      ) : null}
      {counts.exited > 0 || stepKind === "exit" ? (
        <span>
          <strong className="font-medium text-kumo-strong">
            {formatCount(counts.exited)}
          </strong>{" "}
          exited
        </span>
      ) : null}
      {counts.failed > 0 ? (
        <span className="font-medium text-kumo-danger">
          {formatCount(counts.failed)} failed
        </span>
      ) : null}
    </div>
  );
};

interface ChainContext {
  readonly activeSlotKey: string | null;
  readonly atStepLimit: boolean;
  readonly countsByStepId: ReadonlyMap<StepId, AutomationStepCount>;
  readonly countsVersionNumber: number | undefined;
  readonly definition: AutomationDefinition;
  readonly errorsByStepId: ReadonlyMap<StepId, readonly string[]>;
  readonly handlePickerClose: () => void;
  readonly handlePickerOpen: (
    slot: InsertionSlot,
    label: string,
    button: HTMLButtonElement | null
  ) => void;
  readonly handleStepPick: (slot: InsertionSlot, kind: StepKind) => void;
  readonly handleStepSelect: (
    stepId: StepId,
    button: HTMLButtonElement | null
  ) => void;
  readonly isMobile: boolean;
  readonly isPaused: boolean;
  readonly lookup: AutomationLookup;
  readonly readOnly: boolean;
  readonly selectedTarget: InspectorTarget | null;
  readonly stepsById: ReadonlyMap<StepId, AutomationStep>;
}

const iconBoxClass = (hasError: boolean, isSelected: boolean) => {
  if (hasError) {
    return "border-(--mq-danger-border) bg-(--mq-danger-bg) text-kumo-danger";
  }

  if (isSelected) {
    return "border-kumo-brand bg-kumo-brand text-kumo-inverse";
  }

  return "border-kumo-hairline bg-kumo-tint text-kumo-subtle";
};

type TwoBranchStep = Extract<
  AutomationStep,
  { readonly kind: "ab_split" | "branch" | "wait_for_event" }
>;

const twoBranchMeta = (step: TwoBranchStep) => {
  if (step.kind === "branch") {
    return {
      leftId: step.yesStepId,
      leftLabel: "Yes",
      leftSlot: { kind: "yes" as const, stepId: step.id },
      rightId: step.noStepId,
      rightLabel: "No",
      rightSlot: { kind: "no" as const, stepId: step.id },
    };
  }

  if (step.kind === "wait_for_event") {
    return {
      leftId: step.matchedStepId,
      leftLabel: "Matched",
      leftSlot: { kind: "matched" as const, stepId: step.id },
      rightId: step.timeoutStepId,
      rightLabel: "Timed out",
      rightSlot: { kind: "timeout" as const, stepId: step.id },
    };
  }

  return {
    leftId: step.pathAStepId,
    leftLabel: `Path A (${step.percentageA}%)`,
    leftSlot: { kind: "pathA" as const, stepId: step.id },
    rightId: step.pathBStepId,
    rightLabel: `Path B (${100 - step.percentageA}%)`,
    rightSlot: { kind: "pathB" as const, stepId: step.id },
  };
};

const handleBranchTabKeyDown = (
  event: React.KeyboardEvent<HTMLButtonElement>,
  current: "left" | "right",
  onSelect: (next: "left" | "right") => void
) => {
  if (
    event.key !== "ArrowLeft" &&
    event.key !== "ArrowRight" &&
    event.key !== "Home" &&
    event.key !== "End"
  ) {
    return;
  }

  event.preventDefault();
  const tablist = event.currentTarget.closest('[role="tablist"]');

  const tabs = [
    ...(tablist?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? []),
  ];

  let next: "left" | "right" = current;

  if (event.key === "Home") {
    next = "left";
  } else if (event.key === "End") {
    next = "right";
  } else {
    next = current === "left" ? "right" : "left";
  }

  onSelect(next);
  tabs[next === "left" ? 0 : 1]?.focus();
};

type FlowChainItem =
  | { readonly kind: "ref"; readonly stepId: StepId }
  | {
      readonly kind: "step";
      readonly step: Exclude<AutomationStep, TwoBranchStep>;
    }
  | {
      readonly kind: "branch";
      readonly leftChain: readonly FlowChainItem[];
      readonly rightChain: readonly FlowChainItem[];
      readonly step: TwoBranchStep;
    };

const buildFlowChain = (
  startStepId: StepId | null,
  stepsById: ReadonlyMap<StepId, AutomationStep>,
  renderedStepIds: Set<StepId>
) => {
  const items: FlowChainItem[] = [];
  let currentId: StepId | null = startStepId;

  while (currentId !== null) {
    if (renderedStepIds.has(currentId)) {
      items.push({ kind: "ref", stepId: currentId });
      break;
    }

    const step = stepsById.get(currentId);

    if (step === undefined) {
      break;
    }

    renderedStepIds.add(currentId);

    if (isTwoBranchStep(step)) {
      const meta = twoBranchMeta(step);

      const leftChain = buildFlowChain(meta.leftId, stepsById, renderedStepIds);

      const rightChain = buildFlowChain(
        meta.rightId,
        stepsById,
        renderedStepIds
      );

      items.push({
        kind: "branch",
        leftChain,
        rightChain,
        step,
      });
      break;
    }

    items.push({ kind: "step", step });

    if (step.kind === "exit") {
      break;
    }

    currentId = step.nextStepId;
  }

  return items;
};

const BranchNodeChildren = ({
  branchStep,
  context,
  leftChain,
  rightChain,
}: {
  readonly branchStep: TwoBranchStep;
  readonly context: ChainContext;
  readonly leftChain: readonly FlowChainItem[];
  readonly rightChain: readonly FlowChainItem[];
}) => {
  const [mobileBranch, setMobileBranch] = useState<"left" | "right">("left");
  const meta = twoBranchMeta(branchStep);

  const leftCounts =
    meta.leftId === null ? undefined : context.countsByStepId.get(meta.leftId);

  const rightCounts =
    meta.rightId === null
      ? undefined
      : context.countsByStepId.get(meta.rightId);

  return (
    <>
      <div className="mq-branch-stem" />

      <div className="mb-3 w-full sm:hidden">
        <div
          aria-label="Branch paths"
          className="mq-auto-tabs grid h-9 w-full grid-cols-2"
          role="tablist"
        >
          <button
            aria-selected={mobileBranch === "left"}
            className="mq-auto-tab h-full! w-full"
            onClick={() => setMobileBranch("left")}
            onKeyDown={(event) =>
              handleBranchTabKeyDown(event, mobileBranch, setMobileBranch)
            }
            role="tab"
            tabIndex={mobileBranch === "left" ? 0 : -1}
            type="button"
          >
            {meta.leftLabel}
            {leftCounts === undefined ? null : (
              <span className="text-xs text-kumo-subtle tabular-nums">
                {formatCount(leftCounts.entered)}
              </span>
            )}
          </button>
          <button
            aria-selected={mobileBranch === "right"}
            className="mq-auto-tab h-full! w-full"
            onClick={() => setMobileBranch("right")}
            onKeyDown={(event) =>
              handleBranchTabKeyDown(event, mobileBranch, setMobileBranch)
            }
            role="tab"
            tabIndex={mobileBranch === "right" ? 0 : -1}
            type="button"
          >
            {meta.rightLabel}
            {rightCounts === undefined ? null : (
              <span className="text-xs text-kumo-subtle tabular-nums">
                {formatCount(rightCounts.entered)}
              </span>
            )}
          </button>
        </div>
      </div>

      <div className="mq-branch-grid">
        <div
          className="mq-branch-col"
          data-mobile-hidden={mobileBranch === "left" ? "false" : "true"}
        >
          <div className="mq-branch-drop hidden sm:block" />
          <span className="hidden h-6.5 items-center gap-1.5 rounded-md border border-kumo-line bg-kumo-base px-2.5 text-xs font-medium text-kumo-strong sm:inline-flex">
            <span aria-hidden="true" className="mq-branch-sq-yes" />
            <span>{meta.leftLabel}</span>
            {leftCounts === undefined ? null : (
              <span className="font-normal text-kumo-subtle tabular-nums">
                {formatCount(leftCounts.entered)}
              </span>
            )}
          </span>

          <SeamInsertion
            activeSlotKey={context.activeSlotKey}
            atStepLimit={context.atStepLimit}
            isMobile={context.isMobile}
            label={`Add step at start of ${meta.leftLabel} branch`}
            onPickerClose={context.handlePickerClose}
            onPickerOpen={context.handlePickerOpen}
            onStepPick={context.handleStepPick}
            readOnly={context.readOnly}
            slot={meta.leftSlot}
            terminal={meta.leftId === null}
          />

          <StepChain context={context} inBranch items={leftChain} />
        </div>

        <div
          className="mq-branch-col"
          data-mobile-hidden={mobileBranch === "right" ? "false" : "true"}
        >
          <div className="mq-branch-drop hidden sm:block" />
          <span className="hidden h-6.5 items-center gap-1.5 rounded-md border border-kumo-line bg-kumo-base px-2.5 text-xs font-medium text-kumo-strong sm:inline-flex">
            <span aria-hidden="true" className="mq-branch-sq-no" />
            <span>{meta.rightLabel}</span>
            {rightCounts === undefined ? null : (
              <span className="font-normal text-kumo-subtle tabular-nums">
                {formatCount(rightCounts.entered)}
              </span>
            )}
          </span>

          <SeamInsertion
            activeSlotKey={context.activeSlotKey}
            atStepLimit={context.atStepLimit}
            isMobile={context.isMobile}
            label={`Add step at start of ${meta.rightLabel} branch`}
            onPickerClose={context.handlePickerClose}
            onPickerOpen={context.handlePickerOpen}
            onStepPick={context.handleStepPick}
            readOnly={context.readOnly}
            slot={meta.rightSlot}
            terminal={meta.rightId === null}
          />

          <StepChain context={context} inBranch items={rightChain} />
        </div>
      </div>
    </>
  );
};

const StepNodeCard = ({
  context,
  inBranch,
  step,
}: {
  readonly context: ChainContext;
  readonly inBranch: boolean;
  readonly step: AutomationStep;
}) => {
  const described = describeStep(
    step,
    context.definition.steps,
    context.lookup
  );

  const isSelected =
    context.selectedTarget?.kind === "step" &&
    context.selectedTarget.stepId === step.id;

  const stepErrors = context.errorsByStepId.get(step.id) ?? [];
  const hasError = stepErrors.length > 0;
  const counts = context.countsByStepId.get(step.id);

  return (
    <button
      aria-pressed={isSelected}
      className="mq-step-node"
      data-branch-child={inBranch ? "true" : undefined}
      data-error={hasError ? "true" : undefined}
      data-selected={isSelected ? "true" : undefined}
      data-step-id={step.id}
      onClick={(event) =>
        context.handleStepSelect(step.id, event.currentTarget)
      }
      type="button"
    >
      <div className="flex items-start gap-2.5 px-3.5 py-3">
        <span
          aria-hidden="true"
          className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border ${iconBoxClass(hasError, isSelected)}`}
        >
          <StepIcon kind={step.kind} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-kumo-subtle">
              {STEP_KIND_LABELS[step.kind]}
            </span>
            {described.badge === undefined ? null : (
              <span className="truncate text-xs text-kumo-subtle">
                {described.badge}
              </span>
            )}
          </div>
          <p
            className={`mt-0.5 text-sm leading-snug font-medium break-words ${
              described.missingTitle ? "text-kumo-danger" : "text-kumo-strong"
            }`}
          >
            <TextWithBreakableTokens text={described.title} />
          </p>
          {described.detail === undefined ? null : (
            <p className="mt-0.5 text-xs leading-snug break-words text-kumo-subtle">
              <TextWithBreakableTokens text={described.detail} />
            </p>
          )}
        </div>
      </div>

      {hasError ? (
        <div className="flex items-start gap-1.5 border-t border-(--mq-danger-border) bg-(--mq-danger-bg) px-3.5 py-1.5 text-xs font-medium text-(--mq-danger-text)">
          <span className="flex h-lh shrink-0 items-center">
            <WarningIcon aria-hidden="true" className="size-3.5" />
          </span>
          <span>{stepErrors.join(" ")}</span>
        </div>
      ) : (
        <StepCountsFooter
          counts={counts}
          countsVersionNumber={context.countsVersionNumber}
          isPaused={context.isPaused}
          stepKind={step.kind}
        />
      )}
    </button>
  );
};

const StepChain = ({
  context,
  inBranch,
  items,
}: {
  readonly context: ChainContext;
  readonly inBranch: boolean;
  readonly items: readonly FlowChainItem[];
}) =>
  items.map((item) => {
    if (item.kind === "ref") {
      return (
        <div
          className="rounded-md border border-kumo-hairline bg-kumo-elevated px-3 py-1.5 text-xs text-kumo-subtle"
          key={`ref:${item.stepId}`}
        >
          Continues to {item.stepId}
        </div>
      );
    }

    if (item.kind === "branch") {
      return (
        <div className="flex w-full flex-col items-center" key={item.step.id}>
          <StepNodeCard
            context={context}
            inBranch={inBranch}
            step={item.step}
          />
          <BranchNodeChildren
            branchStep={item.step}
            context={context}
            leftChain={item.leftChain}
            rightChain={item.rightChain}
          />
        </div>
      );
    }

    const { step } = item;

    if (step.kind === "exit") {
      return (
        <StepNodeCard
          context={context}
          inBranch={inBranch}
          key={step.id}
          step={step}
        />
      );
    }

    const stepDescription = describeStep(
      step,
      context.definition.steps,
      context.lookup
    );

    return (
      <div className="flex w-full flex-col items-center" key={step.id}>
        <StepNodeCard context={context} inBranch={inBranch} step={step} />
        <SeamInsertion
          activeSlotKey={context.activeSlotKey}
          atStepLimit={context.atStepLimit}
          isMobile={context.isMobile}
          label={`Add step after ${stepDescription.title}`}
          onPickerClose={context.handlePickerClose}
          onPickerOpen={context.handlePickerOpen}
          onStepPick={context.handleStepPick}
          readOnly={context.readOnly}
          slot={{ kind: "after", stepId: step.id }}
          terminal={step.nextStepId === null}
        />
      </div>
    );
  });

const EmptyFlowSlot = ({
  isMobile,
  onOpenEntryPicker,
  onPickEntryKind,
  openPicker,
  readOnly,
}: {
  readonly isMobile: boolean;
  readonly onOpenEntryPicker: (button: HTMLButtonElement | null) => void;
  readonly onPickEntryKind: (kind: StepKind) => void;
  readonly openPicker: {
    readonly label: string;
    readonly slot: InsertionSlot;
  } | null;
  readonly readOnly: boolean;
}) => {
  const firstStepBtnRef = useRef<HTMLButtonElement>(null);

  if (readOnly) {
    return (
      <p className="mt-6 text-sm text-kumo-subtle">
        This archived automation has no steps.
      </p>
    );
  }

  return (
    <>
      <div className="flex flex-col items-center">
        <div className="mq-seam-line" data-dashed="true" />
      </div>
      <div className="mq-first-step-slot">
        <p className="text-sm font-medium text-kumo-strong">
          Add your first step
        </p>
        <p className="max-w-[30ch] text-xs text-kumo-subtle">
          Choose what happens right after the trigger fires.
        </p>
        <div className="relative z-20 inline-flex">
          <Button
            aria-expanded={
              openPicker !== null && openPicker.slot.kind === "entry"
            }
            aria-haspopup="menu"
            data-first-step-btn=""
            icon={PlusIcon}
            onClick={(event) => onOpenEntryPicker(event.currentTarget)}
            ref={firstStepBtnRef}
            size="sm"
            type="button"
            variant="primary"
          >
            Add step
          </Button>

          {openPicker !== null &&
          openPicker.slot.kind === "entry" &&
          !isMobile ? (
            <DesktopPickerPopover
              className="text-left"
              triggerRef={firstStepBtnRef}
            >
              <StepPickerList autoFocusFirst onPick={onPickEntryKind} />
            </DesktopPickerPopover>
          ) : null}
        </div>
      </div>
    </>
  );
};

const GoalNodeSlot = ({
  goal,
  isSelected,
  onSelect,
  readOnly,
}: {
  readonly goal: AutomationDefinition["goal"];
  readonly isSelected: boolean;
  readonly onSelect: (button: HTMLButtonElement | null) => void;
  readonly readOnly: boolean;
}) => {
  const activeGoal =
    goal !== undefined && goal !== null && goal.conditions.length > 0
      ? goal
      : null;

  if (activeGoal !== null) {
    return (
      <button
        aria-label={`Goal: exits on ${activeGoal.conditions.map((c) => c.eventName).join(", ")}`}
        aria-pressed={isSelected}
        className="mq-step-node mt-2.5"
        data-goal-node=""
        data-selected={isSelected ? "true" : undefined}
        onClick={(event) => onSelect(event.currentTarget)}
        type="button"
      >
        <div className="flex items-start gap-2.5 px-3.5 py-2.5">
          <span
            aria-hidden="true"
            className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border ${
              isSelected
                ? "border-kumo-brand bg-kumo-brand text-kumo-inverse"
                : "border-kumo-hairline bg-kumo-tint text-kumo-subtle"
            }`}
          >
            <StepIcon kind="goal" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-kumo-subtle">Goal</span>
              <span className="text-xs text-kumo-subtle">
                Exits runs on event
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {activeGoal.conditions.map((condition, idx) => (
                <SquareChip key={`${condition.eventName}:${idx}`}>
                  {condition.eventName}
                </SquareChip>
              ))}
            </div>
          </div>
        </div>
      </button>
    );
  }

  if (readOnly) {
    return null;
  }

  return (
    <button
      aria-pressed={isSelected}
      className="mt-2.5 flex w-full max-w-92 cursor-pointer items-center justify-between gap-2 rounded-lg border border-dashed border-kumo-line bg-kumo-base px-3.5 py-2 text-left text-xs text-kumo-subtle hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus max-sm:min-h-11 max-sm:text-base pointer-coarse:min-h-11 pointer-coarse:text-base"
      data-goal-node=""
      data-selected={isSelected ? "true" : undefined}
      onClick={(event) => onSelect(event.currentTarget)}
      type="button"
    >
      <span className="font-medium text-kumo-strong">Goal: exit on event</span>
      <span className="inline-flex items-center gap-1 text-kumo-subtle">
        <PlusIcon aria-hidden="true" className="size-3.5" />
        Add goal
      </span>
    </button>
  );
};

/**
 * Custom structured vertical flowchart spine (Direction A) with hairline
 * connectors, inline `+` step insertion points, side-by-side Yes/No branch
 * columns on desktop, zero-overflow segmented branch switching on phones, and
 * live per-step counts.
 */
export const FlowchartCanvas = ({
  countsVersionNumber,
  definition,
  issues,
  lookup,
  onInsertStep,
  onSelectTarget,
  publishedEntryStepId,
  publishedVersionNumber,
  readOnly,
  selectedTarget,
  status,
  stepCounts,
}: {
  readonly countsVersionNumber?: number;
  readonly definition: AutomationDefinition;
  readonly issues: readonly DraftValidationIssue[];
  readonly lookup: AutomationLookup;
  readonly onInsertStep: (
    slot: InsertionSlot,
    kind: StepKind,
    triggerEl?: HTMLElement | null
  ) => void;
  readonly onSelectTarget: (
    target: InspectorTarget,
    triggerEl: HTMLElement | null
  ) => void;
  readonly publishedEntryStepId?: StepId | null;
  readonly publishedVersionNumber?: number;
  readonly readOnly: boolean;
  readonly selectedTarget: InspectorTarget | null;
  readonly status: AutomationStatus;
  readonly stepCounts: readonly AutomationStepCount[];
}) => {
  const isMobile = useMediaQuery(MAX_BELOW_SM_QUERY, false);

  const [openPicker, setOpenPicker] = useState<{
    readonly label: string;
    readonly slot: InsertionSlot;
  } | null>(null);

  const pickerTriggerRef = useRef<HTMLButtonElement | null>(null);
  const mobileCloseRef = useRef<HTMLButtonElement>(null);
  const mobileSheetRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (openPicker === null) {
      return;
    }

    if (window.matchMedia(MAX_BELOW_SM_QUERY).matches) {
      mobileCloseRef.current?.focus();
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        setOpenPicker(null);
        pickerTriggerRef.current?.focus();

        return;
      }

      if (event.key === "Tab") {
        if (
          window.matchMedia(MAX_BELOW_SM_QUERY).matches &&
          mobileSheetRef.current !== null
        ) {
          const focusable = [
            ...mobileSheetRef.current.querySelectorAll<HTMLElement>(
              FOCUSABLE_SELECTOR
            ),
          ];

          if (focusable.length === 0) {
            return;
          }

          const [first] = focusable;
          const last = focusable.at(-1);

          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }

          return;
        }

        event.preventDefault();
        setOpenPicker(null);
        pickerTriggerRef.current?.focus();
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      const { target } = event;

      if (
        target instanceof Element &&
        target.closest(
          '[role="menu"], [data-mobile-picker-sheet], .mq-seam-add-btn, [data-first-step-btn]'
        ) === null
      ) {
        setOpenPicker(null);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [openPicker]);

  const stepsById = useMemo(
    () => new Map(definition.steps.map((step) => [step.id, step])),
    [definition.steps]
  );

  const countsByStepId = useMemo(
    () => new Map(stepCounts.map((item) => [item.stepId, item])),
    [stepCounts]
  );

  const errorsByStepId = useMemo(() => {
    const map = new Map<StepId, string[]>();

    for (const issue of issues) {
      if (issue.stepId !== undefined) {
        const list = map.get(issue.stepId) ?? [];
        list.push(issue.message);
        map.set(issue.stepId, list);
      }
    }

    return map;
  }, [issues]);

  const hasBranch = definition.steps.some((step) => isTwoBranchStep(step));
  const atStepLimit = definition.steps.length >= MAX_AUTOMATION_STEPS;
  const triggerText = describeTrigger(definition.trigger, lookup);
  const isTriggerSelected = selectedTarget?.kind === "trigger";
  const isGoalSelected = selectedTarget?.kind === "goal";
  const isPaused = status === "paused";

  const entryStepIdForCounts =
    publishedEntryStepId === undefined
      ? definition.entryStepId
      : publishedEntryStepId;

  const entryCounts =
    entryStepIdForCounts === null
      ? undefined
      : countsByStepId.get(entryStepIdForCounts);

  const triggerEntered = entryCounts?.entered;

  const handlePickerOpen = (
    slot: InsertionSlot,
    label: string,
    button: HTMLButtonElement | null
  ) => {
    pickerTriggerRef.current = button;
    setOpenPicker({ label, slot });
  };

  const handlePickerClose = () => {
    setOpenPicker(null);
    pickerTriggerRef.current?.focus();
  };

  const handleStepPick = (slot: InsertionSlot, kind: StepKind) => {
    const triggerEl = pickerTriggerRef.current;
    setOpenPicker(null);
    onInsertStep(slot, kind, triggerEl);
  };

  const flowChain = useMemo(
    () => buildFlowChain(definition.entryStepId, stepsById, new Set<StepId>()),
    [definition.entryStepId, stepsById]
  );

  const chainContext: ChainContext = {
    activeSlotKey: openPicker === null ? null : slotKeyOf(openPicker.slot),
    atStepLimit,
    countsByStepId,
    countsVersionNumber,
    definition,
    errorsByStepId,
    handlePickerClose,
    handlePickerOpen,
    handleStepPick,
    handleStepSelect: (stepId, button) =>
      onSelectTarget({ kind: "step", stepId }, button),
    isMobile,
    isPaused,
    lookup,
    readOnly,
    selectedTarget,
    stepsById,
  };

  return (
    <section aria-label="Automation flowchart" className="mq-auto-canvas">
      <div className={hasBranch ? "mq-auto-spine-wide" : "mq-auto-spine"}>
        <button
          aria-pressed={isTriggerSelected}
          className="mq-step-node"
          data-selected={isTriggerSelected ? "true" : undefined}
          data-trigger-node=""
          onClick={(event) =>
            onSelectTarget({ kind: "trigger" }, event.currentTarget)
          }
          type="button"
        >
          <div className="flex items-start gap-2.5 px-3.5 py-3">
            <span
              aria-hidden="true"
              className={`mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border ${
                isTriggerSelected
                  ? "border-kumo-brand bg-kumo-brand text-kumo-inverse"
                  : "border-kumo-hairline bg-kumo-tint text-kumo-subtle"
              }`}
            >
              <StepIcon kind="trigger" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-kumo-subtle">
                  Trigger
                </span>
                <span className="text-xs text-kumo-subtle">
                  Re-entry: {RE_ENTRY_LABELS[definition.trigger.reEntry]}
                </span>
              </div>
              <p className="mt-0.5 text-sm leading-snug font-medium break-words text-kumo-strong">
                <TextWithBreakableTokens text={triggerText.title} />
              </p>
              <p className="mt-0.5 text-xs leading-snug break-words text-kumo-subtle">
                <TextWithBreakableTokens text={triggerText.detail} />
              </p>
            </div>
          </div>

          {triggerEntered === undefined ? null : (
            <div className="flex flex-wrap items-center justify-between gap-x-3.5 gap-y-1 border-t border-kumo-hairline bg-kumo-elevated px-3.5 py-1.5 text-xs text-kumo-subtle tabular-nums">
              <span>
                <strong className="font-medium text-kumo-strong">
                  {formatCount(triggerEntered)}
                </strong>{" "}
                entered
              </span>
              {publishedVersionNumber === undefined ? null : (
                <span className="mq-inline-mono inline-flex h-4.5 items-center rounded border border-kumo-line bg-kumo-base px-1.5 text-xs font-medium text-kumo-subtle">
                  v{publishedVersionNumber}
                </span>
              )}
            </div>
          )}
        </button>

        <GoalNodeSlot
          goal={definition.goal}
          isSelected={isGoalSelected}
          onSelect={(button) => onSelectTarget({ kind: "goal" }, button)}
          readOnly={readOnly}
        />

        {definition.entryStepId === null ? (
          <EmptyFlowSlot
            isMobile={isMobile}
            onOpenEntryPicker={(button) => {
              if (openPicker !== null && openPicker.slot.kind === "entry") {
                setOpenPicker(null);
              } else {
                handlePickerOpen({ kind: "entry" }, "Add first step", button);
              }
            }}
            onPickEntryKind={(kind) => handleStepPick({ kind: "entry" }, kind)}
            openPicker={openPicker}
            readOnly={readOnly}
          />
        ) : (
          <>
            <SeamInsertion
              activeSlotKey={chainContext.activeSlotKey}
              atStepLimit={atStepLimit}
              isMobile={isMobile}
              label="Add step after trigger"
              onPickerClose={handlePickerClose}
              onPickerOpen={handlePickerOpen}
              onStepPick={handleStepPick}
              readOnly={readOnly}
              slot={{ kind: "entry" }}
            />
            <StepChain
              context={chainContext}
              inBranch={false}
              items={flowChain}
            />
          </>
        )}
      </div>

      {openPicker === null || !isMobile ? null : (
        <div>
          <div
            aria-hidden="true"
            className="fixed inset-0 z-60 bg-(--mq-scrim)"
            onClick={handlePickerClose}
          />
          <dialog
            aria-label="Add step"
            aria-modal="true"
            className="fixed inset-x-0 top-auto bottom-0 z-61 m-0 flex max-h-[calc(100dvh-3rem)] w-full max-w-none flex-col rounded-t-2xl border-0 bg-kumo-base p-0 shadow-sheet"
            data-mobile-picker-sheet=""
            data-popup-open=""
            open
            ref={mobileSheetRef}
          >
            <span
              aria-hidden="true"
              className="mx-auto mt-2 block h-1 w-9 shrink-0 rounded-full bg-kumo-line"
            />
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-kumo-hairline px-4 py-3">
              <div>
                <p className="text-xs font-medium text-kumo-subtle">
                  {openPicker.label}
                </p>
                <h2 className="mt-0.5 font-display text-display-xs font-semibold text-kumo-strong">
                  Add step
                </h2>
              </div>
              <Button
                aria-label="Close"
                onClick={handlePickerClose}
                ref={mobileCloseRef}
                size="sm"
                type="button"
                variant="ghost"
              >
                <XIcon aria-hidden="true" className="size-4" />
              </Button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-2">
              <div aria-label="Add step" role="menu">
                <StepPickerList
                  onPick={(kind) => handleStepPick(openPicker.slot, kind)}
                />
              </div>
            </div>
            <div className="shrink-0 border-t border-kumo-hairline px-4 pt-3 pb-sheet-bottom">
              <Button
                className="h-11 w-full justify-center text-base"
                onClick={handlePickerClose}
                type="button"
                variant="secondary"
              >
                Cancel
              </Button>
            </div>
          </dialog>
        </div>
      )}
    </section>
  );
};
