/* oxlint-disable jsx-a11y/prefer-tag-over-role -- WARNING: responsive CSS Grid tables use explicit table/rowgroup/row/columnheader/cell ARIA roles so mobile restacking preserves table semantics in Safari. */
import { Button, Input } from "@cloudflare/kumo";
import { Drawer } from "@cloudflare/kumo/primitives/drawer";
import {
  ContactSearch,
  MAX_AUTOMATION_HOP_DEPTH,
  MAX_CONTACT_SEARCH_LENGTH,
} from "@repo/domain";
import type {
  Automation,
  AutomationRun,
  AutomationRunId,
  AutomationRunStatus,
  AutomationRunStep,
  AutomationRunStepStatus,
  AutomationStep,
  AutomationVersionId,
  AutomationVersionSummary,
  Organization,
  StepId,
} from "@repo/domain";
import { Link } from "@tanstack/react-router";
import {
  Array as Arr,
  DateTime,
  Option,
  Order,
  Predicate,
  Schema,
} from "effect";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { formatDateTime, formatDay } from "../audience/format.ts";
import { LabeledSelect } from "../audience/labeled-select.tsx";
import { useT } from "../i18n/i18n-context.tsx";
import {
  ArrowsClockwise,
  ArrowSquareOutIcon,
  CaretDownIcon,
  CaretRightIcon,
  CaretUpIcon,
  XIcon,
} from "../icons/icons.tsx";
import { Breakable } from "../layout/breakable.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { CursorPager } from "../layout/cursor-pager.tsx";
import {
  DESKTOP,
  isDesktopNow,
  isReachableFocusTarget,
} from "../layout/dialog-helpers.ts";
import { EmptyState, LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { describeStep, STEP_KIND_LABELS } from "./automation-dag.ts";
import type { AutomationLookup } from "./automation-dag.ts";
import type { AutomationDetailSearch } from "./automation-search.ts";
import { RunStatusLabel, RunStepStatusBlock } from "./automation-status.tsx";
import { useAutomationRuns, useAutomationRunSteps } from "./automations-api.ts";

const SHEET_MOTION = "mq-sheet-motion";

const subscribeToDesktop = (onChange: () => void) => {
  const query = window.matchMedia(DESKTOP);
  query.addEventListener("change", onChange);

  return () => query.removeEventListener("change", onChange);
};

const isFalseWhilePrerendering = () => false;

const resolveFinalFocus = (target: HTMLElement | null) =>
  isReachableFocusTarget(target)
    ? target
    : document.querySelector<HTMLElement>("#main");

const decodeContactSearch = Schema.decodeUnknownOption(ContactSearch);

const contactSearchErrorMessage = (raw: string) => {
  if (raw.includes("\0")) {
    return "Search text cannot contain NUL characters.";
  }

  return `Use at most ${MAX_CONTACT_SEARCH_LENGTH} characters.`;
};

const ALL_STATUS = "__all_status__";
const ALL_STEPS = "__all_steps__";
const ALL_VERSIONS = "__all_versions__";

const RUN_STATUSES: readonly AutomationRunStatus[] = [
  "running",
  "waiting",
  "paused",
  "completed",
  "exited",
  "failed",
];

type RunStatusSelectKey = typeof ALL_STATUS | AutomationRunStatus;

const RUN_STATUS_ITEMS: Record<RunStatusSelectKey, string> = {
  [ALL_STATUS]: "All statuses",
  completed: "Completed",
  exited: "Exited",
  failed: "Failed",
  paused: "Paused",
  running: "Running",
  waiting: "Waiting",
};

const isRunStatus = (value: string): value is AutomationRunStatus =>
  RUN_STATUSES.some((candidate) => candidate === value);

const runStatusText = (run: AutomationRun) =>
  run.status === "exited" && run.exitReason === "goal_met"
    ? "Goal met"
    : RUN_STATUS_ITEMS[run.status];

const stepLabelById = (
  stepId: StepId | null,
  steps: readonly AutomationStep[],
  lookup: AutomationLookup,
  run?: Pick<AutomationRun, "exitReason" | "status">
) => {
  if (stepId === null) {
    if (run !== undefined) {
      if (run.status === "exited" && run.exitReason === "goal_met") {
        return "Goal met";
      }

      return RUN_STATUS_ITEMS[run.status];
    }

    return "Completed";
  }

  const found = steps.find((step) => step.id === stepId);

  if (found === undefined) {
    return stepId;
  }

  const described = describeStep(found, steps, lookup);

  return `${STEP_KIND_LABELS[found.kind]}: ${described.title}`;
};

const RunStepDetail = ({
  detail,
  isFailed,
}: {
  readonly detail: string | null;
  readonly isFailed: boolean;
}) => {
  if (detail === null) {
    return null;
  }

  if (isFailed) {
    return (
      <div className="mt-2 rounded-lg border border-(--mq-danger-border) bg-(--mq-danger-bg) px-3 py-2 text-xs leading-relaxed break-words text-(--mq-danger-text)">
        {detail}
      </div>
    );
  }

  return (
    <p className="mt-0.5 text-xs leading-relaxed break-words text-kumo-subtle">
      {detail}
    </p>
  );
};

const RunStepHistoryList = ({
  allSteps,
  history,
  isFetching,
  lookup,
  onRetry,
  restoreFocusTo,
  state,
}: {
  readonly allSteps: readonly AutomationStep[];
  readonly history: readonly AutomationRunStep[];
  readonly isFetching: boolean;
  readonly lookup: AutomationLookup;
  readonly onRetry: () => void;
  readonly restoreFocusTo: React.RefObject<HTMLElement | null>;
  readonly state: "error" | "loading" | "ready";
}) => {
  const tSending = useT("sending");

  const runStepStatusLabels: Record<AutomationRunStepStatus, string> = {
    completed: tSending("automationsRunStatusCompleted"),
    failed: tSending("automationsRunStatusFailed"),
    skipped: tSending("automationsRunStatusSkipped"),
    waiting: tSending("automationsRunStatusWaiting"),
  };

  if (state === "loading") {
    return (
      <div className="flex flex-col items-center justify-center py-10">
        <PatchLoader />
        <span className="sr-only">
          {tSending("automationsRunsLoadingHistorySr")}
        </span>
      </div>
    );
  }

  if (state === "error") {
    return (
      <LoadFailed
        onRetry={onRetry}
        restoreFocusTo={restoreFocusTo}
        retrying={isFetching}
        title={tSending("automationsRunsLoadFailedTitle")}
      />
    );
  }

  if (history.length === 0) {
    return (
      <p className="py-6 text-sm text-kumo-subtle">
        {tSending("automationsRunsNoStepsYet")}
      </p>
    );
  }

  return (
    <>
      <p className="mb-3.5 text-xs font-medium text-kumo-subtle">
        Step history ({history.length} {history.length === 1 ? "step" : "steps"}{" "}
        recorded)
      </p>
      <ol className="m-0 list-none p-0">
        {history.map((entry, index) => {
          const isLast = index === history.length - 1;
          const title = stepLabelById(entry.stepId, allSteps, lookup);
          const isFailed = entry.status === "failed";
          const timestamp = DateTime.toEpochMillis(entry.executedAt);

          return (
            <li
              className={`grid grid-cols-[18px_minmax(0,1fr)] gap-3 ${isLast ? "" : "pb-4.5"}`}
              key={`${entry.stepId}:${timestamp}`}
            >
              <div className="flex flex-col items-center">
                <div className="flex h-lh items-center text-sm">
                  <RunStepStatusBlock status={entry.status} />
                </div>
                {isLast ? null : <div className="mq-history-seam" />}
              </div>

              <div className="min-w-0">
                <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                  <p className="text-sm leading-snug font-medium break-words text-kumo-strong">
                    {title}
                  </p>
                  <span
                    className={`shrink-0 text-xs font-medium ${
                      isFailed ? "text-kumo-danger" : "text-kumo-subtle"
                    }`}
                  >
                    {runStepStatusLabels[entry.status]}
                  </span>
                </div>
                <RunStepDetail detail={entry.detail} isFailed={isFailed} />
                <p className="mt-1 text-xs text-kumo-subtle tabular-nums">
                  {formatDateTime(entry.executedAt)}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
    </>
  );
};

const runTimingLabel = (run: AutomationRun) => {
  if (run.status === "waiting" && run.wakeAt !== null) {
    return `Resumes ${formatDateTime(run.wakeAt)}`;
  }

  if (run.completedAt !== null) {
    return `${runStatusText(run)} ${formatDateTime(run.completedAt)}`;
  }

  return null;
};

const RunInspectorHeader = ({
  closeRef,
  nextButtonRef,
  nextRunId,
  onStep,
  previousButtonRef,
  previousRunId,
  run,
  runId,
}: {
  readonly closeRef: React.RefObject<HTMLButtonElement | null>;
  readonly nextButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly nextRunId: AutomationRunId | undefined;
  readonly onStep: (
    direction: "next" | "previous",
    targetId: AutomationRunId
  ) => void;
  readonly previousButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly previousRunId: AutomationRunId | undefined;
  readonly run: AutomationRun | null;
  readonly runId: AutomationRunId | null;
}) => {
  const tSending = useT("sending");
  const showRowStepper = previousRunId !== undefined || nextRunId !== undefined;

  return (
    <div className="flex shrink-0 items-start justify-between gap-3 border-b border-kumo-hairline bg-kumo-base px-5 py-4 max-sm:px-4 max-sm:pt-3 max-sm:pb-3.5">
      {run === null ? (
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-display-xs font-semibold text-kumo-strong">
            {tSending("automationsRunsDetailsHeading")}
          </h2>
          {runId === null ? null : (
            <p className="mq-inline-mono mt-1 text-xs break-all text-kumo-subtle">
              {runId}
            </p>
          )}
        </div>
      ) : (
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-display-xs font-semibold break-words text-kumo-strong">
            <Breakable value={run.contactEmail} />
          </h2>
          <Link
            className="mt-1 inline-flex min-h-6 items-center gap-1 text-xs font-medium text-kumo-strong underline underline-offset-2 focus-visible:rounded focus-visible:outline-2 focus-visible:outline-kumo-focus"
            params={{ contactId: run.contactId }}
            to="/contacts/$contactId"
          >
            <span>{tSending("automationsRunsViewContact")}</span>
            <ArrowSquareOutIcon aria-hidden="true" className="size-3.5" />
          </Link>
          <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-kumo-subtle">
            <RunStatusLabel exitReason={run.exitReason} status={run.status} />
            <span className="inline-flex h-5.5 items-center rounded border border-kumo-hairline bg-kumo-elevated px-1.5 text-xs font-medium text-kumo-subtle tabular-nums">
              v{run.versionNumber}
            </span>
            {run.hopDepth > 0 ? (
              <span className="inline-flex h-5.5 items-center rounded border border-kumo-hairline bg-kumo-elevated px-1.5 text-xs font-medium text-kumo-subtle tabular-nums">
                Hop {run.hopDepth}/{MAX_AUTOMATION_HOP_DEPTH}
              </span>
            ) : null}
          </div>
          {run.exitDetail === null || run.exitDetail === undefined ? null : (
            <p className="mt-1.5 text-xs leading-relaxed break-words text-kumo-subtle">
              {run.exitDetail}
            </p>
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-kumo-subtle tabular-nums">
            <span>Started {formatDay(run.startedAt)}</span>
            {run.status === "waiting" && run.wakeAt !== null ? (
              <span>Resumes {formatDateTime(run.wakeAt)}</span>
            ) : null}
            {run.completedAt === null ? null : (
              <span>
                {runStatusText(run)} {formatDateTime(run.completedAt)}
              </span>
            )}
          </div>
        </div>
      )}

      <div className="-mt-0.5 -mr-1 flex shrink-0 items-center gap-1">
        {showRowStepper ? (
          <>
            <button
              aria-label={tSending("automationsRunsPrevAria")}
              className="mq-press flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-kumo-subtle max-sm:size-10 pointer-coarse:size-10"
              disabled={previousRunId === undefined}
              onClick={() => {
                if (previousRunId !== undefined) {
                  onStep("previous", previousRunId);
                }
              }}
              ref={previousButtonRef}
              title={tSending("automationsRunsPrevAria")}
              type="button"
            >
              <CaretUpIcon aria-hidden="true" className="size-4" />
            </button>
            <button
              aria-label={tSending("automationsRunsNextAria")}
              className="mq-press flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-kumo-subtle max-sm:size-10 pointer-coarse:size-10"
              disabled={nextRunId === undefined}
              onClick={() => {
                if (nextRunId !== undefined) {
                  onStep("next", nextRunId);
                }
              }}
              ref={nextButtonRef}
              title={tSending("automationsRunsNextAria")}
              type="button"
            >
              <CaretDownIcon aria-hidden="true" className="size-4" />
            </button>
            <span
              aria-hidden="true"
              className="mx-0.5 h-4 w-px bg-kumo-hairline"
            />
          </>
        ) : null}

        <Drawer.Close
          aria-label="Close step history"
          className="mq-press flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus max-sm:size-10 pointer-coarse:size-10"
          ref={closeRef}
        >
          <XIcon aria-hidden="true" className="size-4" />
        </Drawer.Close>
      </div>
    </div>
  );
};

interface RetainedRunState {
  readonly run: AutomationRun | null;
  readonly runId: AutomationRunId | null;
  readonly steps: readonly AutomationRunStep[] | null;
}

const EMPTY_RETAINED_RUN: RetainedRunState = {
  run: null,
  runId: null,
  steps: null,
};

const nextRetainedRunState = (
  current: RetainedRunState,
  open: boolean,
  runId: AutomationRunId | undefined,
  run: AutomationRun | null,
  steps: readonly AutomationRunStep[] | undefined
) => {
  if (!open || runId === undefined) {
    return current;
  }

  if (current.runId !== runId) {
    return { run, runId, steps: steps ?? null };
  }

  if (current.run !== run || (steps !== undefined && current.steps !== steps)) {
    return { run, runId, steps: steps ?? current.steps };
  }

  return current;
};

const resolveHistoryView = (
  open: boolean,
  retainedSteps: readonly AutomationRunStep[] | null,
  stepsQuery: ReturnType<typeof useAutomationRunSteps>
) => {
  if (!open && retainedSteps !== null) {
    return {
      history: retainedSteps,
      state: "ready" as const,
    };
  }

  if (loadingFirstTime(stepsQuery)) {
    return {
      history: stepsQuery.data ?? [],
      state: "loading" as const,
    };
  }

  if (failedWithoutRealData(stepsQuery)) {
    return {
      history: stepsQuery.data ?? [],
      state: "error" as const,
    };
  }

  return {
    history: stepsQuery.data ?? [],
    state: "ready" as const,
  };
};

const resolveBoundaryFocusTarget = (
  direction: "next" | "previous",
  previousRunId: AutomationRunId | undefined,
  nextRunId: AutomationRunId | undefined,
  refs: {
    readonly close: HTMLButtonElement | null;
    readonly next: HTMLButtonElement | null;
    readonly previous: HTMLButtonElement | null;
  }
) => {
  if (direction === "previous" && previousRunId === undefined) {
    return nextRunId === undefined ? refs.close : refs.next;
  }

  if (direction === "next" && nextRunId === undefined) {
    return previousRunId === undefined ? refs.close : refs.previous;
  }

  return null;
};

const RunHistoryInspector = ({
  allSteps,
  automation,
  lookup,
  nextRunId,
  onClose,
  onSelectRun,
  open,
  organization,
  previousRunId,
  returnFocusRef,
  run,
  runId,
  suppressEscape = false,
}: {
  readonly allSteps: readonly AutomationStep[];
  readonly automation: Automation;
  readonly lookup: AutomationLookup;
  readonly nextRunId: AutomationRunId | undefined;
  readonly onClose: () => void;
  readonly onSelectRun: (runId: AutomationRunId) => void;
  readonly open: boolean;
  readonly organization: Organization;
  readonly previousRunId: AutomationRunId | undefined;
  readonly returnFocusRef: React.RefObject<HTMLElement | null>;
  readonly run: AutomationRun | null;
  readonly runId: AutomationRunId | undefined;
  readonly suppressEscape?: boolean;
}) => {
  const popupRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const previousButtonRef = useRef<HTMLButtonElement>(null);
  const nextButtonRef = useRef<HTMLButtonElement>(null);
  const lastStepDirectionRef = useRef<"next" | "previous" | null>(null);

  const isDesktopWidth = useSyncExternalStore(
    subscribeToDesktop,
    isDesktopNow,
    isFalseWhilePrerendering
  );

  const [openedOnDesktop, setOpenedOnDesktop] = useState<boolean | null>(null);

  const [retained, setRetained] =
    useState<RetainedRunState>(EMPTY_RETAINED_RUN);

  const stepsQuery = useAutomationRunSteps(
    organization.id,
    automation.id,
    open ? runId : undefined
  );

  if (open && openedOnDesktop === null) {
    setOpenedOnDesktop(isDesktopWidth);
  }

  const syncedRetained = nextRetainedRunState(
    retained,
    open,
    runId,
    run,
    stepsQuery.data
  );

  if (syncedRetained !== retained) {
    setRetained(syncedRetained);
  }

  const isDesktop = openedOnDesktop ?? isDesktopWidth;

  useEffect(() => {
    const direction = lastStepDirectionRef.current;

    if (!open || direction === null) {
      return;
    }

    lastStepDirectionRef.current = null;
    resolveBoundaryFocusTarget(direction, previousRunId, nextRunId, {
      close: closeRef.current,
      next: nextButtonRef.current,
      previous: previousButtonRef.current,
    })?.focus();
  }, [nextRunId, open, previousRunId]);

  const handleStep = (
    direction: "next" | "previous",
    targetId: AutomationRunId
  ) => {
    lastStepDirectionRef.current = direction;
    onSelectRun(targetId);
  };

  const handleDrawerOpenChange = (
    nextOpen: boolean,
    details: {
      readonly cancel: () => void;
      readonly event?: { readonly defaultPrevented?: boolean };
      readonly reason: string;
    }
  ) => {
    const blockedByEscape =
      details.reason === "escape-key" &&
      details.event?.defaultPrevented === true;

    if (!nextOpen && (suppressEscape || blockedByEscape)) {
      details.cancel();

      return;
    }

    if (!nextOpen) {
      onClose();
    }
  };

  const displayedRun = open ? run : retained.run;
  const displayedRunId = open ? (runId ?? null) : retained.runId;

  const { history: displayedHistory, state: historyState } = resolveHistoryView(
    open,
    retained.steps,
    stepsQuery
  );

  return (
    <Drawer.Root
      onOpenChange={handleDrawerOpenChange}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) {
          setOpenedOnDesktop(null);
          setRetained(EMPTY_RETAINED_RUN);
        }
      }}
      open={open}
      swipeDirection={isDesktop ? "right" : "down"}
    >
      <Drawer.Portal>
        <Drawer.Backdrop
          className={`fixed inset-0 z-55 bg-(--mq-scrim) transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0 ${SHEET_MOTION}`}
        />
        <Drawer.Viewport
          className={
            isDesktop
              ? "fixed inset-0 z-56 flex justify-end"
              : "fixed inset-0 z-56 flex items-end"
          }
        >
          <Drawer.Popup
            aria-label="Run step history"
            className={
              isDesktop
                ? `mq-sheet-popup fixed inset-y-0 right-0 flex w-[min(480px,100vw)] [transform:translate3d(var(--drawer-swipe-movement-x,0px),0,0)] flex-col border-l border-kumo-line bg-kumo-base shadow-sheet outline-none data-[ending-style]:[transform:translate3d(100%,0,0)] data-[starting-style]:[transform:translate3d(100%,0,0)] ${SHEET_MOTION}`
                : `mq-sheet-popup flex max-h-[86dvh] w-full [transform:translate3d(0,var(--drawer-swipe-movement-y,0px),0)] flex-col overflow-hidden rounded-t-2xl bg-kumo-base shadow-sheet outline-none data-[ending-style]:[transform:translate3d(0,100%,0)] data-[starting-style]:[transform:translate3d(0,100%,0)] ${SHEET_MOTION}`
            }
            finalFocus={() => resolveFinalFocus(returnFocusRef.current)}
            initialFocus={() =>
              isDesktop ? closeRef.current : popupRef.current
            }
            ref={popupRef}
          >
            {isDesktop ? null : (
              <span
                aria-hidden="true"
                className="mx-auto mt-2 block h-1 w-9 shrink-0 rounded-full bg-kumo-line"
              />
            )}

            <RunInspectorHeader
              closeRef={closeRef}
              nextButtonRef={nextButtonRef}
              nextRunId={nextRunId}
              onStep={handleStep}
              previousButtonRef={previousButtonRef}
              previousRunId={previousRunId}
              run={displayedRun}
              runId={displayedRunId}
            />

            <Drawer.Content className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-5 pt-4 pb-6 max-sm:px-4 max-sm:pt-3.5 max-sm:pb-sheet-bottom">
              <RunStepHistoryList
                allSteps={allSteps}
                history={displayedHistory}
                isFetching={stepsQuery.isFetching}
                lookup={lookup}
                onRetry={() => {
                  void stepsQuery.refetch();
                }}
                restoreFocusTo={closeRef}
                state={historyState}
              />
            </Drawer.Content>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  );
};

const mergeSeenVersions = (
  seen: Readonly<Record<string, number>>,
  runs: readonly AutomationRun[] | undefined
) => {
  if (runs === undefined || runs.length === 0) {
    return seen;
  }

  let changed = false;
  const entries = new Map<string, number>(Object.entries(seen));

  for (const run of runs) {
    if (entries.get(run.versionId) !== run.versionNumber) {
      entries.set(run.versionId, run.versionNumber);
      changed = true;
    }
  }

  return changed ? Object.fromEntries(entries) : seen;
};

const collectVersionOptions = (
  publishedVersion: Automation["publishedVersion"],
  serverVersions: readonly AutomationVersionSummary[] | undefined,
  seenVersions: Readonly<Record<string, number>>,
  runs: readonly AutomationRun[] | undefined
) => {
  const versions = new Map<AutomationVersionId, number>();

  for (const [id, num] of Object.entries(seenVersions)) {
    // SAFETY: seenVersions keys are recorded exclusively from AutomationRun.versionId values.
    versions.set(id as AutomationVersionId, num);
  }

  if (publishedVersion !== null) {
    versions.set(publishedVersion.id, publishedVersion.versionNumber);
  }

  for (const version of serverVersions ?? []) {
    versions.set(version.id, version.versionNumber);
  }

  for (const run of runs ?? []) {
    versions.set(run.versionId, run.versionNumber);
  }

  return Arr.sort(
    [...versions.entries()],
    Order.mapInput(
      Order.Number,
      (entry: readonly [AutomationVersionId, number]) => -entry[1]
    )
  );
};

const buildStepSelectItems = (
  allSteps: readonly AutomationStep[],
  lookup: AutomationLookup,
  selectedStepId: StepId | undefined,
  hasUnknownSelectedStep: boolean
) => {
  const entries: (readonly [string, string])[] = [
    [ALL_STEPS, "All steps"],
    ...allSteps.map(
      (step) => [step.id, stepLabelById(step.id, allSteps, lookup)] as const
    ),
  ];

  if (hasUnknownSelectedStep && selectedStepId !== undefined) {
    entries.push([selectedStepId, selectedStepId]);
  }

  return Object.fromEntries(entries);
};

const buildVersionSelectItems = (
  versionOptions: readonly (readonly [AutomationVersionId, number])[],
  selectedVersionId: AutomationVersionId | undefined,
  hasUnknownSelectedVersion: boolean
) => {
  const entries: (readonly [string, string])[] = [
    [ALL_VERSIONS, "All versions"],
    ...versionOptions.map(([id, num]) => [id, `Version ${num}`] as const),
  ];

  if (hasUnknownSelectedVersion && selectedVersionId !== undefined) {
    entries.push([selectedVersionId, "Selected version"]);
  }

  return Object.fromEntries(entries);
};

const collectAllSteps = (automation: Automation) => {
  const map = new Map<StepId, AutomationStep>();

  if (automation.publishedVersion !== null) {
    for (const step of automation.publishedVersion.steps) {
      map.set(step.id, step);
    }
  }

  for (const step of automation.draftDefinition.steps) {
    if (!map.has(step.id)) {
      map.set(step.id, step);
    }
  }

  return [...map.values()];
};

const RunsFiltersForm = ({
  allSteps,
  emailError,
  emailInput,
  emailInputRef,
  hasUnknownSelectedStep,
  hasUnknownSelectedVersion,
  isRefreshing,
  onEmailInputChange,
  onRefresh,
  onSearchChange,
  onSubmitEmail,
  search,
  stepItems,
  versionItems,
  versionOptions,
}: {
  readonly allSteps: readonly AutomationStep[];
  readonly emailError: string | undefined;
  readonly emailInput: string;
  readonly emailInputRef: React.RefObject<HTMLInputElement | null>;
  readonly hasUnknownSelectedStep: boolean;
  readonly hasUnknownSelectedVersion: boolean;
  readonly isRefreshing: boolean;
  readonly onEmailInputChange: (value: string) => void;
  readonly onRefresh: () => void;
  readonly onSearchChange: (next: AutomationDetailSearch) => void;
  readonly onSubmitEmail: () => void;
  readonly search: AutomationDetailSearch;
  readonly stepItems: Readonly<Record<string, string>>;
  readonly versionItems: Readonly<Record<string, string>>;
  readonly versionOptions: readonly (readonly [AutomationVersionId, number])[];
}) => {
  const emailErrorId = useId();

  return (
    <form
      className="mb-3.5 flex flex-wrap items-start gap-2"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        onSubmitEmail();
      }}
    >
      <div className="flex w-full flex-col gap-1 sm:w-auto">
        <div className="flex w-full items-center gap-1.5 sm:w-auto">
          <Input
            aria-describedby={
              emailError === undefined ? undefined : emailErrorId
            }
            aria-invalid={emailError !== undefined || undefined}
            aria-label="Search by contact email"
            className={`min-w-0 flex-1 max-sm:h-11 max-sm:text-lg sm:w-56 pointer-coarse:h-11 pointer-coarse:text-lg ${
              emailError === undefined ? "" : "!ring-kumo-danger"
            }`}
            onChange={(event) => {
              const nextValue = event.target.value;
              onEmailInputChange(nextValue);

              if (nextValue === "" && search.email !== undefined) {
                onSearchChange({
                  ...search,
                  after: undefined,
                  before: undefined,
                  email: undefined,
                  runId: undefined,
                });
              }
            }}
            placeholder="Search by contact email"
            ref={emailInputRef}
            type="search"
            value={emailInput}
          />

          <Button
            className="shrink-0 max-sm:h-11 pointer-coarse:h-11"
            type="submit"
            variant="secondary"
          >
            Search
          </Button>
        </div>
        {emailError === undefined ? null : (
          <p
            className="text-xs text-kumo-danger"
            id={emailErrorId}
            role="alert"
          >
            {emailError}
          </p>
        )}
      </div>

      <div
        className={
          versionOptions.length > 0 || hasUnknownSelectedVersion
            ? "grid w-full grid-cols-2 gap-2 sm:contents"
            : "w-full sm:contents"
        }
      >
        <div className="w-full sm:w-36">
          <LabeledSelect
            aria-label="Filter by status"
            className="w-full pointer-coarse:h-11"
            items={RUN_STATUS_ITEMS}
            onValueChange={(value) => {
              if (!Predicate.isString(value)) {
                return;
              }

              const nextStatus =
                value !== ALL_STATUS && isRunStatus(value) ? value : undefined;

              onSearchChange({
                ...search,
                after: undefined,
                before: undefined,
                runId: undefined,
                status: nextStatus,
              });
            }}
            value={search.status ?? ALL_STATUS}
          >
            <LabeledSelect.Option value={ALL_STATUS}>
              All statuses
            </LabeledSelect.Option>
            {RUN_STATUSES.map((status) => (
              <LabeledSelect.Option key={status} value={status}>
                {RUN_STATUS_ITEMS[status]}
              </LabeledSelect.Option>
            ))}
          </LabeledSelect>
        </div>

        {versionOptions.length > 0 || hasUnknownSelectedVersion ? (
          <div className="w-full sm:w-36">
            <LabeledSelect
              aria-label="Filter by version"
              className="w-full pointer-coarse:h-11"
              items={versionItems}
              onValueChange={(value) => {
                if (!Predicate.isString(value)) {
                  return;
                }

                if (value === ALL_VERSIONS) {
                  onSearchChange({
                    ...search,
                    after: undefined,
                    before: undefined,
                    runId: undefined,
                    versionId: undefined,
                  });

                  return;
                }

                const matched = versionOptions.find(([id]) => id === value);

                onSearchChange({
                  ...search,
                  after: undefined,
                  before: undefined,
                  runId: undefined,
                  versionId: matched?.[0] ?? search.versionId,
                });
              }}
              value={search.versionId ?? ALL_VERSIONS}
            >
              <LabeledSelect.Option value={ALL_VERSIONS}>
                All versions
              </LabeledSelect.Option>
              {versionOptions.map(([id, num]) => (
                <LabeledSelect.Option key={id} value={id}>
                  Version {num}
                </LabeledSelect.Option>
              ))}
              {hasUnknownSelectedVersion && search.versionId !== undefined ? (
                <LabeledSelect.Option value={search.versionId}>
                  Selected version
                </LabeledSelect.Option>
              ) : null}
            </LabeledSelect>
          </div>
        ) : null}
      </div>

      {allSteps.length > 0 || hasUnknownSelectedStep ? (
        <div className="w-full sm:w-44">
          <LabeledSelect
            aria-label="Filter by step"
            className="w-full pointer-coarse:h-11"
            items={stepItems}
            onValueChange={(value) => {
              if (!Predicate.isString(value)) {
                return;
              }

              if (value === ALL_STEPS) {
                onSearchChange({
                  ...search,
                  after: undefined,
                  before: undefined,
                  runId: undefined,
                  stepId: undefined,
                });

                return;
              }

              const matched = allSteps.find((step) => step.id === value);

              onSearchChange({
                ...search,
                after: undefined,
                before: undefined,
                runId: undefined,
                stepId: matched?.id ?? search.stepId,
              });
            }}
            value={search.stepId ?? ALL_STEPS}
          >
            <LabeledSelect.Option value={ALL_STEPS}>
              All steps
            </LabeledSelect.Option>
            {allSteps.map((step) => (
              <LabeledSelect.Option key={step.id} value={step.id}>
                {stepItems[step.id]}
              </LabeledSelect.Option>
            ))}
            {hasUnknownSelectedStep && search.stepId !== undefined ? (
              <LabeledSelect.Option value={search.stepId}>
                {search.stepId}
              </LabeledSelect.Option>
            ) : null}
          </LabeledSelect>
        </div>
      ) : null}

      <BusyButton
        aria-label="Refresh runs"
        busy={isRefreshing}
        busyLabel="Refreshing…"
        className="max-sm:h-11 max-sm:w-full max-sm:justify-center sm:ml-auto pointer-coarse:h-11"
        onClick={onRefresh}
        type="button"
        variant="secondary"
      >
        <span className="inline-flex items-center gap-1.5">
          <ArrowsClockwise aria-hidden="true" className="size-3.5" />
          Refresh
        </span>
      </BusyButton>
    </form>
  );
};

const hasActiveRunFilters = (search: AutomationDetailSearch) =>
  search.email !== undefined ||
  search.status !== undefined ||
  search.stepId !== undefined ||
  search.versionId !== undefined;

const isEmptyRunsPage = (total: number, search: AutomationDetailSearch) =>
  total === 0 && !hasActiveRunFilters(search) && search.runId === undefined;

const findActiveRun = (
  runs: readonly AutomationRun[],
  runId: AutomationRunId | undefined
) =>
  runId === undefined ? null : (runs.find((run) => run.id === runId) ?? null);

const findAdjacentRunIds = (
  runs: readonly AutomationRun[],
  runId: AutomationRunId | undefined
) => {
  if (runId === undefined) {
    return { nextRunId: undefined, previousRunId: undefined };
  }

  const index = runs.findIndex((row) => row.id === runId);

  if (index === -1) {
    return { nextRunId: undefined, previousRunId: undefined };
  }

  return {
    nextRunId: index < runs.length - 1 ? runs[index + 1]?.id : undefined,
    previousRunId: index > 0 ? runs[index - 1]?.id : undefined,
  };
};

const RunsEmptyView = ({
  isDraft,
  isRefreshing,
  onBackToFlow,
  onRefresh,
}: {
  readonly isDraft: boolean;
  readonly isRefreshing: boolean;
  readonly onBackToFlow: () => void;
  readonly onRefresh: () => void;
}) => (
  <div className="px-5 py-4 sm:px-6 sm:py-5">
    <TableRegion bordered label="Automation runs">
      <EmptyState
        actions={
          <>
            <Button onClick={onBackToFlow} type="button" variant="primary">
              Back to flow
            </Button>
            <BusyButton
              aria-label="Refresh runs"
              busy={isRefreshing}
              busyLabel="Refreshing…"
              onClick={onRefresh}
              type="button"
              variant="secondary"
            >
              <span className="inline-flex items-center gap-1.5">
                <ArrowsClockwise aria-hidden="true" className="size-3.5" />
                Refresh
              </span>
            </BusyButton>
          </>
        }
        description={
          isDraft
            ? "Publish this automation to start enrolling contacts. Each contact’s progress and step history will appear here."
            : "No contacts have entered this automation yet. Runs and step history will appear here as soon as the trigger fires."
        }
        title="No runs yet"
      />
    </TableRegion>
  </div>
);

/**
 * Runs tab for `/automations/$automationId?tab=runs`: cursor-paged Runs table
 * with email search, status filter, version filter, and slide-over/bottom-sheet
 * Run step-history inspector.
 */
export const AutomationRunsView = ({
  automation,
  lookup,
  onBackToFlow,
  onSearchChange,
  organization,
  search,
  suppressEscape = false,
}: {
  readonly automation: Automation;
  readonly lookup: AutomationLookup;
  readonly onBackToFlow: () => void;
  readonly onSearchChange: (next: AutomationDetailSearch) => void;
  readonly organization: Organization;
  readonly search: AutomationDetailSearch;
  readonly suppressEscape?: boolean;
}) => {
  const [emailInput, setEmailInput] = useState(search.email ?? "");
  const [emailError, setEmailError] = useState<string | undefined>();
  const [prevSearchEmail, setPrevSearchEmail] = useState(search.email);
  const emailInputRef = useRef<HTMLInputElement>(null);

  const [seenVersions, setSeenVersions] = useState<
    Readonly<Record<string, number>>
  >({});

  const selectedRowRef = useRef<HTMLElement | null>(null);
  const rowButtonsRef = useRef(new Map<AutomationRunId, HTMLButtonElement>());

  useEffect(() => {
    if (search.runId === undefined) {
      return;
    }

    const rowButton = rowButtonsRef.current.get(search.runId);

    if (rowButton !== undefined) {
      selectedRowRef.current = rowButton;
    }
  }, [search.runId]);

  const setRowButtonNode = (
    runId: AutomationRunId,
    node: HTMLButtonElement | null
  ) => {
    if (node === null) {
      rowButtonsRef.current.delete(runId);
    } else {
      rowButtonsRef.current.set(runId, node);

      if (runId === search.runId) {
        selectedRowRef.current = node;
      }
    }
  };

  const selectRun = (nextId: AutomationRunId | undefined) => {
    if (nextId !== undefined) {
      const rowButton = rowButtonsRef.current.get(nextId);

      if (rowButton !== undefined) {
        selectedRowRef.current = rowButton;
      }
    }

    onSearchChange({ ...search, runId: nextId });
  };

  if (prevSearchEmail !== search.email) {
    setPrevSearchEmail(search.email);
    setEmailInput(search.email ?? "");
    setEmailError(undefined);
  }

  const runsQuery = useAutomationRuns(
    organization.id,
    automation.id,
    {
      after: search.after,
      before: search.before,
      email: search.email,
      status: search.status,
      stepId: search.stepId,
      versionId: search.versionId,
    },
    true
  );

  const nextSeenVersions = mergeSeenVersions(
    seenVersions,
    runsQuery.data?.runs
  );

  if (nextSeenVersions !== seenVersions) {
    setSeenVersions(nextSeenVersions);
  }

  const allSteps = useMemo(() => collectAllSteps(automation), [automation]);

  const versionOptions = useMemo(
    () =>
      collectVersionOptions(
        automation.publishedVersion,
        runsQuery.data?.versions,
        seenVersions,
        runsQuery.data?.runs
      ),
    [
      automation.publishedVersion,
      runsQuery.data?.runs,
      runsQuery.data?.versions,
      seenVersions,
    ]
  );

  const hasUnknownSelectedVersion =
    search.versionId !== undefined &&
    !versionOptions.some(([id]) => id === search.versionId);

  const hasUnknownSelectedStep =
    search.stepId !== undefined &&
    !allSteps.some((step) => step.id === search.stepId);

  const versionItems = useMemo(
    () =>
      buildVersionSelectItems(
        versionOptions,
        search.versionId,
        hasUnknownSelectedVersion
      ),
    [hasUnknownSelectedVersion, search.versionId, versionOptions]
  );

  const stepItems = useMemo(
    () =>
      buildStepSelectItems(
        allSteps,
        lookup,
        search.stepId,
        hasUnknownSelectedStep
      ),
    [allSteps, hasUnknownSelectedStep, lookup, search.stepId]
  );

  if (loadingFirstTime(runsQuery)) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center px-6 py-12">
        <PatchLoader />
        <span className="sr-only">Loading automation runs</span>
      </div>
    );
  }

  if (failedWithoutRealData(runsQuery) || runsQuery.data === undefined) {
    return (
      <div className="px-5 py-4 sm:px-6 sm:py-5">
        <TableRegion bordered label="Automation runs">
          <LoadFailed
            onRetry={() => {
              void runsQuery.refetch();
            }}
            retrying={runsQuery.isFetching}
            title="Automation runs didn’t load"
          />
        </TableRegion>
      </div>
    );
  }

  const page = runsQuery.data;
  const activeRun = findActiveRun(page.runs, search.runId);

  const { nextRunId, previousRunId } = findAdjacentRunIds(
    page.runs,
    search.runId
  );

  if (!runsQuery.isPlaceholderData && isEmptyRunsPage(page.total, search)) {
    return (
      <RunsEmptyView
        isDraft={automation.status === "draft"}
        isRefreshing={runsQuery.isFetching}
        onBackToFlow={onBackToFlow}
        onRefresh={() => {
          void runsQuery.refetch();
        }}
      />
    );
  }

  const applyEmailSearch = () => {
    const trimmed = emailInput.trim();

    if (trimmed === "") {
      setEmailError(undefined);
      onSearchChange({
        ...search,
        after: undefined,
        before: undefined,
        email: undefined,
        runId: undefined,
      });

      return;
    }

    const decoded = decodeContactSearch(trimmed);

    if (Option.isNone(decoded)) {
      setEmailError(contactSearchErrorMessage(trimmed));
      emailInputRef.current?.focus();

      return;
    }

    setEmailError(undefined);
    onSearchChange({
      ...search,
      after: undefined,
      before: undefined,
      email: decoded.value,
      runId: undefined,
    });
  };

  return (
    <>
      <div className="min-w-0 flex-1 px-4 py-3 pb-12 sm:px-6 sm:py-5">
        <RunsFiltersForm
          allSteps={allSteps}
          emailError={emailError}
          emailInput={emailInput}
          emailInputRef={emailInputRef}
          hasUnknownSelectedStep={hasUnknownSelectedStep}
          hasUnknownSelectedVersion={hasUnknownSelectedVersion}
          isRefreshing={runsQuery.isFetching}
          onEmailInputChange={(value) => {
            setEmailInput(value);

            if (emailError !== undefined) {
              setEmailError(undefined);
            }
          }}
          onRefresh={() => {
            void runsQuery.refetch();
          }}
          onSearchChange={onSearchChange}
          onSubmitEmail={applyEmailSearch}
          search={search}
          stepItems={stepItems}
          versionItems={versionItems}
          versionOptions={versionOptions}
        />

        <TableRegion
          bordered
          busy={runsQuery.isPlaceholderData}
          footer={
            page.runs.length === 0 ? undefined : (
              <CursorPager
                label="Pages of automation runs"
                loading={runsQuery.isPlaceholderData}
                next={page.next}
                onPage={(cursor) => {
                  onSearchChange({
                    ...search,
                    after: "after" in cursor ? cursor.after : undefined,
                    before: "before" in cursor ? cursor.before : undefined,
                    runId: undefined,
                  });
                }}
                previous={page.previous}
                shown={page.runs.length}
                start={page.start}
                total={page.total}
                totalCapped={page.totalCapped}
              />
            )
          }
          label="Automation runs"
        >
          {page.runs.length === 0 ? (
            <EmptyState
              actions={
                <Button
                  onClick={() => {
                    setEmailInput("");
                    setEmailError(undefined);
                    onSearchChange({
                      ...search,
                      after: undefined,
                      before: undefined,
                      email: undefined,
                      runId: undefined,
                      status: undefined,
                      stepId: undefined,
                      versionId: undefined,
                    });
                  }}
                  type="button"
                  variant="secondary"
                >
                  Clear filters
                </Button>
              }
              description="Try clearing your email search or filters."
              title="No matching runs"
            />
          ) : (
            <div aria-label="Automation runs" role="table">
              <div
                className="hidden border-b border-kumo-hairline bg-kumo-elevated sm:block"
                role="rowgroup"
              >
                <div
                  className="grid grid-cols-[minmax(0,1.35fr)_6.25rem_minmax(0,1.1fr)_5.5rem_1.25rem] items-center gap-3 px-4 py-2.5 text-sm font-medium text-kumo-subtle 2xl:grid-cols-[minmax(0,1.4fr)_6.75rem_4.25rem_minmax(0,1.2fr)_6rem_1.25rem]"
                  role="row"
                >
                  <div role="columnheader">Contact</div>
                  <div role="columnheader">Status</div>
                  <div className="hidden 2xl:block" role="columnheader">
                    Version
                  </div>
                  <div role="columnheader">Current step</div>
                  <div className="text-right" role="columnheader">
                    Updated
                  </div>
                  <div role="columnheader">
                    <span className="sr-only">Inspect</span>
                  </div>
                </div>
              </div>

              <div role="rowgroup">
                {page.runs.map((run) => {
                  const isSelected = search.runId === run.id;

                  const currentStepText = stepLabelById(
                    run.currentStepId,
                    allSteps,
                    lookup,
                    run
                  );

                  const updatedText = formatDay(run.updatedAt);
                  const runTimingDetail = runTimingLabel(run);

                  return (
                    <div
                      className="mq-run-row relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-b border-kumo-hairline px-4 py-3 last:border-b-0 hover:bg-kumo-elevated has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-kumo-focus sm:grid-cols-[minmax(0,1.35fr)_6.25rem_minmax(0,1.1fr)_5.5rem_1.25rem] sm:gap-3 2xl:grid-cols-[minmax(0,1.4fr)_6.75rem_4.25rem_minmax(0,1.2fr)_6rem_1.25rem]"
                      data-selected={isSelected ? "true" : undefined}
                      key={run.id}
                      role="row"
                    >
                      <div className="min-w-0" role="cell">
                        <button
                          aria-current={isSelected ? "true" : undefined}
                          aria-label={`Inspect run for ${run.contactEmail}, ${runStatusText(run)}`}
                          className="block w-full cursor-pointer text-left after:absolute after:inset-0 focus-visible:outline-none"
                          onClick={(event) => {
                            selectedRowRef.current = event.currentTarget;
                            selectRun(run.id);
                          }}
                          ref={(node) => {
                            setRowButtonNode(run.id, node);
                          }}
                          type="button"
                        >
                          <span className="block truncate font-medium text-kumo-strong">
                            <Breakable value={run.contactEmail} />
                          </span>
                          <span className="mt-0.5 block truncate text-xs text-kumo-subtle sm:hidden">
                            v{run.versionNumber}
                            {run.hopDepth > 0
                              ? `, Hop ${run.hopDepth}/${MAX_AUTOMATION_HOP_DEPTH}`
                              : ""}
                            , {currentStepText}
                            {runTimingDetail === null
                              ? `, ${updatedText}`
                              : `, ${runTimingDetail}`}
                          </span>
                        </button>
                      </div>

                      <div
                        className="flex flex-col items-end sm:items-start"
                        role="cell"
                      >
                        <RunStatusLabel
                          exitReason={run.exitReason}
                          status={run.status}
                        />
                        <span className="mt-0.5 hidden flex-wrap items-center gap-x-1.5 text-xs text-kumo-subtle tabular-nums sm:inline-flex 2xl:hidden">
                          <span>v{run.versionNumber}</span>
                          {run.hopDepth > 0 ? (
                            <span>
                              Hop {run.hopDepth}/{MAX_AUTOMATION_HOP_DEPTH}
                            </span>
                          ) : null}
                        </span>
                      </div>

                      <div className="hidden 2xl:block" role="cell">
                        <span className="inline-flex h-5.5 items-center rounded border border-kumo-hairline bg-kumo-elevated px-1.5 text-xs font-medium text-kumo-subtle tabular-nums">
                          v{run.versionNumber}
                        </span>
                        {run.hopDepth > 0 ? (
                          <span className="mt-0.5 block text-xs text-kumo-subtle tabular-nums">
                            Hop {run.hopDepth}/{MAX_AUTOMATION_HOP_DEPTH}
                          </span>
                        ) : null}
                      </div>

                      <div
                        className="hidden min-w-0 text-sm text-kumo-default sm:block"
                        role="cell"
                      >
                        <span className="block truncate">
                          {currentStepText}
                        </span>
                        {runTimingDetail === null ? null : (
                          <span className="mt-0.5 block truncate text-xs text-kumo-subtle tabular-nums">
                            {runTimingDetail}
                          </span>
                        )}
                      </div>

                      <div
                        className="hidden text-right text-xs text-kumo-subtle tabular-nums sm:block"
                        role="cell"
                      >
                        {updatedText}
                      </div>

                      <div
                        className={`hidden justify-end sm:flex ${isSelected ? "text-kumo-strong" : "text-kumo-subtle"}`}
                        role="cell"
                      >
                        <CaretRightIcon aria-hidden="true" className="size-4" />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </TableRegion>
      </div>

      <RunHistoryInspector
        allSteps={allSteps}
        automation={automation}
        lookup={lookup}
        nextRunId={nextRunId}
        onClose={() => selectRun(undefined)}
        onSelectRun={(id) => selectRun(id)}
        open={search.runId !== undefined}
        organization={organization}
        previousRunId={previousRunId}
        returnFocusRef={selectedRowRef}
        run={activeRun}
        runId={search.runId}
        suppressEscape={suppressEscape}
      />
    </>
  );
};
