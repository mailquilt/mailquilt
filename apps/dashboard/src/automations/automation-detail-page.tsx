import {
  Banner,
  Breadcrumbs,
  Button,
  DropdownMenu,
  Input,
  LinkButton,
} from "@cloudflare/kumo";
import { AutomationDraftSchema, hasRole } from "@repo/domain";
import type {
  Automation,
  AutomationDefinition,
  AutomationGoal,
  AutomationId,
  AutomationStep,
  AutomationTrigger,
  Organization,
  ProviderConnectionId,
  StepId,
} from "@repo/domain";
import { Link, useNavigate } from "@tanstack/react-router";
import { Result, Schema } from "effect";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { isApiErrorTag } from "../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import {
  useContactFields,
  useLists,
  useTags,
} from "../audience/audience-api.ts";
import { formatCappedCount } from "../audience/format.ts";
import { useSendingDomains } from "../domains/domains-api.ts";
import { useSyncedDraft } from "../forms/use-synced-draft.ts";
import { useT } from "../i18n/i18n-context.tsx";
import {
  ArchiveIcon,
  CopyIcon,
  CopySimpleIcon,
  DotsThreeIcon,
  InfoIcon,
  PauseIcon,
  PencilSimpleIcon,
  PlayIcon,
  TrashIcon,
  WarningCircleIcon,
  WarningIcon,
} from "../icons/icons.tsx";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import {
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
} from "../layout/unsaved-changes-guard.tsx";
import { CloneToOrganizationDialog } from "../organizations/clone-to-organization-dialog.tsx";
import type { CloneTargetItem } from "../organizations/clone-to-organization-dialog.tsx";
import { useProviderConnections } from "../providers/providers-api.ts";
import {
  areAutomationDefinitionsEqual,
  createDefaultStep,
  DEFAULT_SEND_SUBJECT,
  getExitInsertionImpact,
  getStepDeletionImpact,
  hasUnpublishedVersionChanges,
  insertStepAtSlot,
  isTwoBranchStep,
  moveStepInDefinition,
  STEP_KIND_LABELS,
  updateStepInDefinition,
  validateDraftDefinition,
} from "./automation-dag.ts";
import type {
  AutomationLookup,
  DraftValidationIssue,
  ExitInsertionImpact,
  InsertionSlot,
  StepDeletionImpact,
  StepKind,
  TwoBranchSlotKind,
} from "./automation-dag.ts";
import { AutomationRunsView } from "./automation-runs-view.tsx";
import type { AutomationDetailSearch } from "./automation-search.ts";
import { AutomationSimulateDialog } from "./automation-simulate-dialog.tsx";
import { AutomationStatusLabel } from "./automation-status.tsx";
import {
  automationErrorMessage,
  useArchiveAutomation,
  useAutomation,
  useAutomationRuns,
  useAutomationStepCounts,
  useCreateAutomation,
  useDeleteAutomation,
  usePauseAutomation,
  usePublishAutomation,
  useResumeAutomation,
  useUpdateAutomation,
} from "./automations-api.ts";
import { FlowchartCanvas } from "./flowchart-canvas.tsx";
import { StepInspector } from "./step-inspector.tsx";
import type { InspectorTarget } from "./step-inspector.tsx";

const decodeAutomationName = Schema.decodeUnknownResult(
  AutomationDraftSchema.fields.name
);

interface ServerBannerError {
  readonly linkHref?: "/domains" | "/settings" | "/settings/tracking-domain";
  readonly linkLabel?: string;
  readonly message: string;
}

interface PendingUndo {
  readonly expectedDefinition: AutomationDefinition;
  readonly generation: number;
  readonly toastId: string;
}

interface PendingExitInsert {
  readonly impact: ExitInsertionImpact;
  readonly slot: InsertionSlot;
}

const UNDO_TOAST_TIMEOUT_MS = 8000;

const pluralize = (count: number, singular: string, plural = `${singular}s`) =>
  count === 1 ? singular : plural;

const formatStepCount = (count: number, noun = "step") =>
  `${count} ${pluralize(count, noun)}`;

const formatStepRemovalSummary = (
  total: number,
  sendCount: number,
  branchCount: number,
  noun = "step",
  locationSuffix = ""
) => {
  const base = `${formatStepCount(total, noun)}${locationSuffix}`;
  const extras: string[] = [];

  if (sendCount > 0) {
    extras.push(`${sendCount} Send email ${pluralize(sendCount, "step")}`);
  }

  if (branchCount > 0) {
    extras.push(
      `${branchCount} ${pluralize(branchCount, "branch", "branches")}`
    );
  }

  return extras.length === 0
    ? base
    : `${base}, including ${extras.join(" and ")}`;
};

const PATH_LABELS: Record<TwoBranchSlotKind, string> = {
  matched: "Matched",
  no: "No",
  pathA: "Path A",
  pathB: "Path B",
  timeout: "Timed out",
  yes: "Yes",
};

const OPPOSITE_PATH_LABELS: Record<TwoBranchSlotKind, string> = {
  matched: "Timed out",
  no: "Yes",
  pathA: "Path B",
  pathB: "Path A",
  timeout: "Matched",
  yes: "No",
};

const pathLabelFor = (branch: TwoBranchSlotKind) => PATH_LABELS[branch];

const inspectorTargetKey = (target: InspectorTarget | null) => {
  if (target === null) {
    return null;
  }

  if (target.kind === "trigger") {
    return "trigger";
  }

  if (target.kind === "goal") {
    return "goal";
  }

  return `step:${target.stepId}`;
};

const focusAfterDelete = (replacementStepId: StepId | null) => {
  const replacementEl =
    replacementStepId === null
      ? null
      : document.querySelector<HTMLElement>(
          `[data-step-id="${replacementStepId}"]`
        );

  const triggerNode = document.querySelector<HTMLElement>(
    "[data-trigger-node]"
  );

  return replacementEl ?? triggerNode;
};

const branchDeleteDescription = (impact: StepDeletionImpact) => {
  const { branch } = impact;

  if (branch === null) {
    return "";
  }

  if (
    branch.keptBranch !== null &&
    branch.removedBranch !== null &&
    branch.removedCount > 0
  ) {
    return `Deleting this branch keeps the ${pathLabelFor(branch.keptBranch)} path (${formatStepCount(branch.keptCount)}) connected and removes ${formatStepRemovalSummary(branch.removedCount, impact.removedSendCount, impact.removedBranchCount, "step", ` from the ${pathLabelFor(branch.removedBranch)} path`)}.`;
  }

  if (branch.keptBranch !== null) {
    const keptText = `Deleting this branch keeps the ${pathLabelFor(branch.keptBranch)} path (${formatStepCount(branch.keptCount)}) connected.`;

    if (branch.removedCount > 0) {
      return `${keptText} It also removes ${formatStepRemovalSummary(branch.removedCount, impact.removedSendCount, impact.removedBranchCount)}.`;
    }

    if (branch.removedBranch !== null) {
      return `${keptText} No other steps will be removed.`;
    }

    const emptyBranchName = OPPOSITE_PATH_LABELS[branch.keptBranch];

    return `${keptText} The ${emptyBranchName} path is empty, so no other steps will be removed.`;
  }

  return `Deleting this branch removes ${formatStepRemovalSummary(impact.removedCount, impact.removedSendCount, impact.removedBranchCount)}.`;
};

const deleteStepDialogCopy = (impact: StepDeletionImpact) => {
  if (impact.branch !== null) {
    return {
      actionLabel: "Delete step",
      description: branchDeleteDescription(impact),
      title: "Delete branch step",
    };
  }

  if (impact.step.kind === "send") {
    const trimmedSubject = impact.step.subject.trim();

    const hasSubject =
      trimmedSubject !== "" && trimmedSubject !== DEFAULT_SEND_SUBJECT;

    return {
      actionLabel: "Delete step",
      description: hasSubject
        ? `Delete “${trimmedSubject}” and its email content? Any step after it stays connected.`
        : "Delete this email step and its custom content? Any step after it stays connected.",
      title: "Delete email step",
    };
  }

  return {
    actionLabel: "Delete step",
    description: `Deleting this step removes ${formatStepRemovalSummary(impact.removedCount, impact.removedSendCount, impact.removedBranchCount)}.`,
    title: `Delete ${STEP_KIND_LABELS[impact.step.kind]} step`,
  };
};

const deleteToastDescription = (impact: StepDeletionImpact) => {
  if (impact.removedCount === 0) {
    return null;
  }

  if (
    impact.branch?.removedBranch !== null &&
    impact.branch?.removedBranch !== undefined
  ) {
    return `Also removed ${formatStepCount(impact.branch.removedCount)} from the ${pathLabelFor(impact.branch.removedBranch)} path.`;
  }

  return `Also removed ${formatStepCount(impact.removedCount)}.`;
};

const exitInsertionLocationText = (slot: InsertionSlot) => {
  if (slot.kind === "entry") {
    return "after the trigger ends the automation immediately";
  }

  if (slot.kind !== "after") {
    return `at the start of the ${pathLabelFor(slot.kind)} path ends that path early`;
  }

  return "here ends the automation early";
};

const exitInsertionDialogCopy = (pending: PendingExitInsert) => ({
  actionLabel: "Insert Exit",
  description: `Inserting an Exit step ${exitInsertionLocationText(pending.slot)} and removes ${formatStepRemovalSummary(pending.impact.prunedCount, pending.impact.prunedSendCount, pending.impact.prunedBranchCount, "downstream step")}.`,
  title: "Insert Exit step",
});

const duplicateNameOf = (name: string) => {
  const suffix = " (copy)";
  const trimmed = name.trim();

  if (trimmed.length + suffix.length <= 100) {
    return `${trimmed}${suffix}`;
  }

  return `${trimmed.slice(0, 100 - suffix.length)}${suffix}`;
};

const mapPublishServerError = (error: Error) => {
  const isDomainError =
    isApiErrorTag(error, "SendingDomainRequired") ||
    isApiErrorTag(error, "SendingDomainNotReady");

  const isTrackingDomainError = isApiErrorTag(error, "TrackingDomainRequired");
  const isPostalAddressError = isApiErrorTag(error, "PostalAddressRequired");

  let linkHref:
    | "/domains"
    | "/settings"
    | "/settings/tracking-domain"
    | undefined;

  let linkLabel: string | undefined;

  if (isDomainError) {
    linkHref = "/domains";
    linkLabel = "Go to Domains";
  } else if (isTrackingDomainError) {
    linkHref = "/settings/tracking-domain";
    linkLabel = "Go to Tracking domain";
  } else if (isPostalAddressError) {
    linkHref = "/settings";
    linkLabel = "Go to Organization settings";
  }

  return {
    linkHref,
    linkLabel,
    message: automationErrorMessage(
      error,
      "Mailquilt couldn’t publish this automation. Check your connection, then try again."
    ),
  } satisfies ServerBannerError;
};

const RenameDialog = ({
  busy,
  currentName,
  finalFocus,
  onExited,
  onOpenChange,
  onRename,
  open,
  serverError,
}: {
  readonly busy: boolean;
  readonly currentName: string;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onRename: (nextName: string) => void;
  readonly open: boolean;
  readonly serverError: string | null;
}) => {
  const [name, setName] = useState(currentName);
  const [error, setError] = useState<string | undefined>();
  const [prevOpen, setPrevOpen] = useState(open);

  if (prevOpen !== open) {
    setPrevOpen(open);

    if (open) {
      setName(currentName);
      setError(undefined);
    }
  }

  const formId = useId();
  const inputId = useId();
  const labelId = useId();
  const errorId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const tSending = useT("sending");

  return (
    <ActionDialog
      actionLabel={tSending("automationsActionRename")}
      busy={busy}
      description={tSending("automationsRenameDialogDescription")}
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={inputRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={tSending("automationsRenameDialogTitle")}
    >
      <form
        className="flex flex-col gap-3"
        id={formId}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();

          if (busy) {
            return;
          }

          const parsedName = decodeAutomationName(name);

          if (Result.isFailure(parsedName)) {
            setError(
              parsedName.failure.message.split("\n")[0] ??
                "Enter an automation name."
            );
            inputRef.current?.focus();

            return;
          }

          const trimmed = parsedName.success;

          if (trimmed === currentName) {
            onOpenChange(false);

            return;
          }

          onRename(trimmed);
        }}
      >
        {serverError === null ? null : (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={serverError}
            variant="error"
          />
        )}
        <div className="flex flex-col gap-1.5">
          <label
            className="text-base font-medium text-kumo-strong"
            htmlFor={inputId}
            id={labelId}
          >
            {tSending("automationsFieldName")}
          </label>
          <Input
            aria-describedby={error === undefined ? undefined : errorId}
            aria-invalid={error !== undefined || undefined}
            aria-labelledby={labelId}
            className={`w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg ${error === undefined ? "" : "!ring-kumo-danger"}`}
            id={inputId}
            onChange={(event) => {
              setName(event.target.value);
              setError(undefined);
            }}
            ref={inputRef}
            value={name}
          />
          {error === undefined ? null : (
            <p className="text-sm text-kumo-danger" id={errorId} role="alert">
              {error}
            </p>
          )}
        </div>
      </form>
    </ActionDialog>
  );
};

const handleBinaryTabKeyDown = <T extends string>({
  current,
  event,
  first,
  onSelect,
  second,
}: {
  readonly current: T;
  readonly event: React.KeyboardEvent<HTMLButtonElement>;
  readonly first: T;
  readonly onSelect: (next: T, focusSelected: () => void) => void;
  readonly second: T;
}) => {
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

  let next = current;

  if (event.key === "Home") {
    next = first;
  } else if (event.key === "End") {
    next = second;
  } else {
    next = current === first ? second : first;
  }

  onSelect(next, () => {
    tabs[next === first ? 0 : 1]?.focus();
  });
};

const DraftChangesBar = ({
  discardBtnRef,
  discarding,
  nextVersionNumber,
  onDiscardDraft,
  onVersionViewChange,
  publishedVersionNumber,
  versionView,
}: {
  readonly discardBtnRef: React.RefObject<HTMLButtonElement | null>;
  readonly discarding: boolean;
  readonly nextVersionNumber: number;
  readonly onDiscardDraft: () => void;
  readonly onVersionViewChange: (
    next: "draft" | "live",
    onDone?: () => void
  ) => void;
  readonly publishedVersionNumber: number;
  readonly versionView: "draft" | "live";
}) => {
  const tSending = useT("sending");
  const draftTabRef = useRef<HTMLButtonElement>(null);
  const viewingLive = versionView === "live";

  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-kumo-hairline bg-kumo-elevated px-4 py-2.5 text-sm sm:px-6">
      <div className="flex flex-wrap items-center gap-2.5">
        <div
          aria-label={tSending("automationsVersionTabsAria")}
          className="mq-auto-tabs h-8 max-sm:h-11 pointer-coarse:h-11"
          role="tablist"
        >
          <button
            aria-selected={!viewingLive}
            className="mq-auto-tab h-full!"
            onClick={() => onVersionViewChange("draft")}
            onKeyDown={(event) =>
              handleBinaryTabKeyDown({
                current: versionView,
                event,
                first: "draft",
                onSelect: (next, focusSelected) => {
                  onVersionViewChange(next, focusSelected);
                },
                second: "live",
              })
            }
            ref={draftTabRef}
            role="tab"
            tabIndex={viewingLive ? -1 : 0}
            type="button"
          >
            {tSending("automationsDraftTabLabel", {
              version: nextVersionNumber,
            })}
          </button>
          <button
            aria-selected={viewingLive}
            className="mq-auto-tab h-full!"
            onClick={() => onVersionViewChange("live")}
            onKeyDown={(event) =>
              handleBinaryTabKeyDown({
                current: versionView,
                event,
                first: "draft",
                onSelect: (next, focusSelected) => {
                  onVersionViewChange(next, focusSelected);
                },
                second: "live",
              })
            }
            role="tab"
            tabIndex={viewingLive ? 0 : -1}
            type="button"
          >
            {tSending("automationsLiveTabLabel", {
              version: publishedVersionNumber,
            })}
          </button>
        </div>
        {viewingLive ? (
          <p className="text-kumo-subtle">
            Viewing live version v{publishedVersionNumber} (read-only). New
            contacts follow these steps.
          </p>
        ) : (
          <>
            <span className="inline-flex h-6 items-center rounded border border-dashed border-(--mq-logo-slot) bg-kumo-base px-2 text-xs font-medium text-kumo-strong">
              {tSending("automationsDraftChangesBadge")}
            </span>
            <p className="text-kumo-subtle">
              Active contacts finish on v{publishedVersionNumber}. Publishing
              starts new contacts on v{nextVersionNumber}.
            </p>
          </>
        )}
      </div>
      {viewingLive ? (
        <Button
          className="h-8 max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
          onClick={() => {
            onVersionViewChange("draft");
            draftTabRef.current?.focus();
          }}
          size="sm"
          type="button"
          variant="secondary"
        >
          {tSending("automationsActionBackToDraft")}
        </Button>
      ) : (
        <BusyButton
          busy={discarding}
          busyLabel={tSending("automationsActionDiscarding")}
          className="h-8 max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
          onClick={onDiscardDraft}
          ref={discardBtnRef}
          size="sm"
          type="button"
          variant="secondary"
        >
          {tSending("automationsActionDiscardDraft")}
        </BusyButton>
      )}
    </div>
  );
};

const DetailSubbar = ({
  activeTab,
  discardBtnRef,
  discarding,
  hasPublishedVersion,
  hasUnpublishedChanges,
  nextVersionNumber,
  onDiscardDraft,
  onSelectStep,
  onVersionViewChange,
  publishedVersionNumber,
  serverError,
  status,
  stepsCount,
  validationIssues,
  versionView,
}: {
  readonly activeTab: "flow" | "runs";
  readonly discardBtnRef: React.RefObject<HTMLButtonElement | null>;
  readonly discarding: boolean;
  readonly hasPublishedVersion: boolean;
  readonly hasUnpublishedChanges: boolean;
  readonly nextVersionNumber: number;
  readonly onDiscardDraft: () => void;
  readonly onSelectStep: (stepId: StepId) => void;
  readonly onVersionViewChange: (
    next: "draft" | "live",
    onDone?: () => void
  ) => void;
  readonly publishedVersionNumber: number | undefined;
  readonly serverError: ServerBannerError | null;
  readonly status: Automation["status"];
  readonly stepsCount: number;
  readonly validationIssues: readonly DraftValidationIssue[];
  readonly versionView: "draft" | "live";
}) => {
  const tSending = useT("sending");

  const showDraftBar =
    activeTab === "flow" &&
    status !== "archived" &&
    hasPublishedVersion &&
    hasUnpublishedChanges &&
    publishedVersionNumber !== undefined;

  const draftBar =
    showDraftBar && publishedVersionNumber !== undefined ? (
      <DraftChangesBar
        discardBtnRef={discardBtnRef}
        discarding={discarding}
        nextVersionNumber={nextVersionNumber}
        onDiscardDraft={onDiscardDraft}
        onVersionViewChange={onVersionViewChange}
        publishedVersionNumber={publishedVersionNumber}
        versionView={versionView}
      />
    ) : null;

  if (validationIssues.length > 0 || serverError !== null) {
    const issueCount = validationIssues.length + (serverError === null ? 0 : 1);

    return (
      <>
        <div
          className="border-b border-(--mq-danger-border) bg-(--mq-danger-bg) px-4 py-3 text-sm text-(--mq-danger-text) sm:px-6"
          role="alert"
        >
          <div className="flex items-start gap-2.5">
            <span className="flex h-lh shrink-0 items-center">
              <WarningIcon aria-hidden="true" className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-medium">
                {issueCount === 1
                  ? "Fix 1 issue before continuing"
                  : `Fix ${issueCount} issues before publishing v${nextVersionNumber}`}
              </p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs leading-relaxed">
                {serverError === null ? null : (
                  <li>
                    {serverError.message}{" "}
                    {serverError.linkHref === undefined ? null : (
                      <Link
                        className="font-medium underline underline-offset-2"
                        to={serverError.linkHref}
                      >
                        {serverError.linkLabel}
                      </Link>
                    )}
                  </li>
                )}
                {validationIssues.map((issue) => (
                  <li key={`${issue.stepId ?? "global"}:${issue.message}`}>
                    {issue.stepId === undefined ? (
                      issue.message
                    ) : (
                      <button
                        className="cursor-pointer text-left underline underline-offset-2"
                        onClick={() => {
                          if (issue.stepId !== undefined) {
                            onSelectStep(issue.stepId);
                          }
                        }}
                        type="button"
                      >
                        {issue.message}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
        {draftBar}
      </>
    );
  }

  if (activeTab !== "flow") {
    return null;
  }

  if (status === "archived") {
    return (
      <output className="flex items-start gap-2 border-b border-kumo-hairline bg-kumo-elevated px-4 py-2.5 text-sm text-kumo-subtle sm:px-6">
        <span className="flex h-lh shrink-0 items-center">
          <InfoIcon aria-hidden="true" className="size-4" />
        </span>
        <p>{tSending("automationsArchivedNotice")}</p>
      </output>
    );
  }

  if (status === "paused") {
    return (
      <>
        <output className="flex items-start gap-2 border-b border-(--mq-warning-border) bg-(--mq-warning-bg) px-4 py-2.5 text-sm text-(--mq-warning-text) sm:px-6">
          <span className="flex h-lh shrink-0 items-center">
            <WarningIcon aria-hidden="true" className="size-4" />
          </span>
          <p>{tSending("automationsPausedNotice")}</p>
        </output>
        {draftBar}
      </>
    );
  }

  if (status === "draft" && stepsCount === 0) {
    return (
      <div className="border-b border-kumo-hairline bg-kumo-elevated px-4 py-2.5 text-sm text-kumo-subtle sm:px-6">
        {tSending("automationsDraftEmptyNotice")}
      </div>
    );
  }

  return draftBar;
};

const DetailHeaderActions = ({
  canClone,
  canPublish,
  duplicating,
  hasUnpublishedChanges,
  isDirty,
  moreMenuRef,
  nextVersionNumber,
  onArchiveOpen,
  onCloneOpen,
  onDeleteOpen,
  onDuplicate,
  onPause,
  onPublish,
  onRenameOpen,
  onResume,
  onSaveDraft,
  onSimulateOpen,
  pausing,
  publishing,
  resuming,
  saving,
  simulateBtnRef,
  status,
}: {
  readonly canClone: boolean;
  readonly canPublish: boolean;
  readonly duplicating: boolean;
  readonly hasUnpublishedChanges: boolean;
  readonly isDirty: boolean;
  readonly moreMenuRef: React.RefObject<HTMLButtonElement | null>;
  readonly nextVersionNumber: number;
  readonly onArchiveOpen: () => void;
  readonly onCloneOpen: () => void;
  readonly onDeleteOpen: () => void;
  readonly onDuplicate: () => void;
  readonly onPause: () => void;
  readonly onPublish: () => void;
  readonly onRenameOpen: () => void;
  readonly onResume: () => void;
  readonly onSaveDraft: () => void;
  readonly onSimulateOpen: () => void;
  readonly pausing: boolean;
  readonly publishing: boolean;
  readonly resuming: boolean;
  readonly saving: boolean;
  readonly simulateBtnRef: React.RefObject<HTMLButtonElement | null>;
  readonly status: Automation["status"];
}) => {
  const tSending = useT("sending");
  const readOnly = status === "archived";

  return (
    <div className="flex flex-wrap items-center gap-2">
      {readOnly ? null : (
        <Button
          className="max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
          icon={PlayIcon}
          onClick={onSimulateOpen}
          ref={simulateBtnRef}
          size="base"
          type="button"
          variant="secondary"
        >
          {tSending("automationsActionSimulate")}
        </Button>
      )}

      {!readOnly && isDirty ? (
        <BusyButton
          busy={saving}
          busyLabel={tSending("automationsActionSaving")}
          className="max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
          onClick={onSaveDraft}
          size="base"
          type="button"
          variant="secondary"
        >
          {tSending("automationsActionSaveDraft")}
        </BusyButton>
      ) : null}

      {status === "active" ? (
        <>
          <BusyButton
            busy={pausing}
            busyLabel={tSending("automationsActionPausing")}
            className="hidden sm:inline-flex pointer-coarse:h-11 pointer-coarse:text-base"
            onClick={onPause}
            size="base"
            type="button"
            variant="secondary"
          >
            {tSending("automationsActionPause")}
          </BusyButton>
          {hasUnpublishedChanges ? (
            <BusyButton
              busy={publishing || saving}
              busyLabel={tSending("automationsActionPublishing")}
              className="max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
              onClick={onPublish}
              size="base"
              type="button"
              variant={canPublish ? "primary" : "secondary"}
            >
              {tSending("automationsActionPublishVersion", {
                version: nextVersionNumber,
              })}
            </BusyButton>
          ) : null}
        </>
      ) : null}

      {status === "paused" ? (
        <>
          {hasUnpublishedChanges ? (
            <BusyButton
              busy={publishing || saving}
              busyLabel={tSending("automationsActionPublishing")}
              className="max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
              onClick={onPublish}
              size="base"
              type="button"
              variant="secondary"
            >
              {tSending("automationsActionPublishVersion", {
                version: nextVersionNumber,
              })}
            </BusyButton>
          ) : null}
          <BusyButton
            busy={resuming}
            busyLabel={tSending("automationsActionResuming")}
            className="max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
            onClick={onResume}
            size="base"
            type="button"
            variant="primary"
          >
            {tSending("automationsActionResume")}
          </BusyButton>
        </>
      ) : null}

      {status === "draft" ? (
        <BusyButton
          busy={publishing || saving}
          busyLabel={tSending("automationsActionPublishing")}
          className="max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
          onClick={onPublish}
          size="base"
          type="button"
          variant={canPublish ? "primary" : "secondary"}
        >
          {tSending("automationsActionPublish")}
        </BusyButton>
      ) : null}

      {status === "archived" ? (
        <BusyButton
          busy={duplicating}
          busyLabel={tSending("automationsActionDuplicating")}
          className="max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
          onClick={onDuplicate}
          size="base"
          type="button"
          variant="secondary"
        >
          <CopyIcon aria-hidden="true" className="size-4" />
          {tSending("automationsActionDuplicate")}
        </BusyButton>
      ) : null}

      {readOnly ? null : (
        <DropdownMenu>
          <DropdownMenu.Trigger
            className="mq-press inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-kumo-base text-kumo-strong shadow-xs ring ring-kumo-line hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint max-sm:size-11 pointer-coarse:size-11"
            ref={moreMenuRef}
            render={
              <button
                aria-label={tSending("automationsActionMore")}
                type="button"
              />
            }
          >
            <DotsThreeIcon
              aria-hidden="true"
              className="size-5"
              weight="bold"
            />
          </DropdownMenu.Trigger>
          <DropdownMenu.Content align="end" className="min-w-44 rounded-xl">
            <DropdownMenu.Item icon={PencilSimpleIcon} onClick={onRenameOpen}>
              {tSending("automationsActionRename")}
            </DropdownMenu.Item>
            <DropdownMenu.Item icon={CopyIcon} onClick={onDuplicate}>
              {tSending("automationsActionDuplicate")}
            </DropdownMenu.Item>
            {canClone ? (
              <DropdownMenu.Item icon={CopySimpleIcon} onClick={onCloneOpen}>
                {tSending("automationsActionCloneToOrg")}
              </DropdownMenu.Item>
            ) : null}
            {status === "active" ? (
              <DropdownMenu.Item
                className="sm:hidden"
                icon={PauseIcon}
                onClick={onPause}
              >
                {tSending("automationsActionPause")}
              </DropdownMenu.Item>
            ) : null}
            <DropdownMenu.Separator />
            {status === "draft" ? (
              <DropdownMenu.Item
                icon={TrashIcon}
                onClick={onDeleteOpen}
                variant="danger"
              >
                {tSending("automationsActionDeleteDraft")}
              </DropdownMenu.Item>
            ) : (
              <DropdownMenu.Item
                icon={ArchiveIcon}
                onClick={onArchiveOpen}
                variant="danger"
              >
                {tSending("automationsActionArchive")}
              </DropdownMenu.Item>
            )}
          </DropdownMenu.Content>
        </DropdownMenu>
      )}
    </div>
  );
};

const StepDestructiveDialogs = ({
  deleteStepDialog,
  deleteStepFinalFocusRef,
  deleteStepFormId,
  insertExitDialog,
  insertExitFinalFocusRef,
  insertExitFormId,
  onConfirmDelete,
  onConfirmExitInsert,
  onExitedDelete,
  onExitedExitInsert,
  pendingDelete,
  pendingExitInsert,
}: {
  readonly deleteStepDialog: ReturnType<typeof useDialog>;
  readonly deleteStepFinalFocusRef: React.RefObject<HTMLElement | null>;
  readonly deleteStepFormId: string;
  readonly insertExitDialog: ReturnType<typeof useDialog>;
  readonly insertExitFinalFocusRef: React.RefObject<HTMLElement | null>;
  readonly insertExitFormId: string;
  readonly onConfirmDelete: (impact: StepDeletionImpact) => void;
  readonly onConfirmExitInsert: (pending: PendingExitInsert) => void;
  readonly onExitedDelete: () => void;
  readonly onExitedExitInsert: () => void;
  readonly pendingDelete: StepDeletionImpact | null;
  readonly pendingExitInsert: PendingExitInsert | null;
}) => {
  const deleteStepCopy =
    pendingDelete === null ? null : deleteStepDialogCopy(pendingDelete);

  const exitInsertCopy =
    pendingExitInsert === null
      ? null
      : exitInsertionDialogCopy(pendingExitInsert);

  return (
    <>
      <ActionDialog
        actionLabel={deleteStepCopy?.actionLabel ?? "Delete step"}
        busy={false}
        description={deleteStepCopy?.description ?? ""}
        destructive
        finalFocus={deleteStepFinalFocusRef}
        formId={deleteStepFormId}
        key={deleteStepDialog.key}
        onExited={onExitedDelete}
        onOpenChange={deleteStepDialog.handleOpenChange}
        open={deleteStepDialog.open}
        title={deleteStepCopy?.title ?? "Delete step"}
      >
        <form
          id={deleteStepFormId}
          onSubmit={(event) => {
            event.preventDefault();

            if (pendingDelete === null) {
              return;
            }

            onConfirmDelete(pendingDelete);
          }}
        />
      </ActionDialog>

      <ActionDialog
        actionLabel={exitInsertCopy?.actionLabel ?? "Insert Exit"}
        busy={false}
        description={exitInsertCopy?.description ?? ""}
        destructive
        finalFocus={insertExitFinalFocusRef}
        formId={insertExitFormId}
        key={insertExitDialog.key}
        onExited={onExitedExitInsert}
        onOpenChange={insertExitDialog.handleOpenChange}
        open={insertExitDialog.open}
        title={exitInsertCopy?.title ?? "Insert Exit step"}
      >
        <form
          id={insertExitFormId}
          onSubmit={(event) => {
            event.preventDefault();

            if (pendingExitInsert === null) {
              return;
            }

            onConfirmExitInsert(pendingExitInsert);
          }}
        />
      </ActionDialog>
    </>
  );
};

const DiscardDraftDialog = ({
  busy,
  dialog,
  error,
  finalFocus,
  formId,
  onConfirm,
  onExited,
  publishedVersionNumber,
}: {
  readonly busy: boolean;
  readonly dialog: ReturnType<typeof useDialog>;
  readonly error: string | null;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly formId: string;
  readonly onConfirm: () => void;
  readonly onExited: () => void;
  readonly publishedVersionNumber: number | null;
}) => {
  const tSending = useT("sending");

  return (
    <ActionDialog
      actionLabel={tSending("automationsActionDiscardDraft")}
      busy={busy}
      description={
        publishedVersionNumber === null
          ? "Discard unsaved changes to this automation draft? This cannot be undone."
          : `Discard all unpublished draft changes and revert the editor back to live v${publishedVersionNumber}? This cannot be undone.`
      }
      destructive
      finalFocus={finalFocus}
      formId={formId}
      key={dialog.key}
      onExited={onExited}
      onOpenChange={dialog.handleOpenChange}
      open={dialog.open}
      title={tSending("automationsDiscardDialogTitle")}
    >
      <form
        className="flex flex-col gap-3"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          onConfirm();
        }}
      >
        {error === null ? null : (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={error}
            variant="error"
          />
        )}
      </form>
    </ActionDialog>
  );
};

const AutomationLifecycleDialogs = ({
  archive,
  archiveDialog,
  archiveFormId,
  deleteDialog,
  deleteFormId,
  draftName,
  moreMenuRef,
  onArchiveSubmit,
  onDeleteSubmit,
  remove,
}: {
  readonly archive: ReturnType<typeof useArchiveAutomation>;
  readonly archiveDialog: ReturnType<typeof useDialog>;
  readonly archiveFormId: string;
  readonly deleteDialog: ReturnType<typeof useDialog>;
  readonly deleteFormId: string;
  readonly draftName: string;
  readonly moreMenuRef: React.RefObject<HTMLButtonElement | null>;
  readonly onArchiveSubmit: () => void;
  readonly onDeleteSubmit: () => void;
  readonly remove: ReturnType<typeof useDeleteAutomation>;
}) => (
  <>
    <ActionDialog
      actionLabel="Archive automation"
      busy={archive.isPending}
      description={`Archiving stops new contacts from entering “${draftName}” and exits waiting runs. Completed run history stays available, and the flow becomes read-only.`}
      destructive
      dismissLabel="Keep automation"
      finalFocus={moreMenuRef}
      formId={archiveFormId}
      key={archiveDialog.key}
      onExited={() => {
        archive.reset();
        archiveDialog.handleExited();
      }}
      onOpenChange={archiveDialog.handleOpenChange}
      open={archiveDialog.open}
      title="Archive automation"
    >
      <form
        className="flex flex-col gap-3"
        id={archiveFormId}
        onSubmit={(event) => {
          event.preventDefault();
          onArchiveSubmit();
        }}
      >
        {archive.isError ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={automationErrorMessage(
              archive.error,
              "Mailquilt couldn’t archive this automation. Try again."
            )}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>

    <ActionDialog
      actionLabel="Delete draft"
      busy={remove.isPending}
      description={`Delete draft “${draftName}” permanently? This cannot be undone.`}
      destructive
      dismissLabel="Keep automation"
      finalFocus={moreMenuRef}
      formId={deleteFormId}
      key={deleteDialog.key}
      onExited={() => {
        remove.reset();
        deleteDialog.handleExited();
      }}
      onOpenChange={deleteDialog.handleOpenChange}
      open={deleteDialog.open}
      title="Delete draft automation"
    >
      <form
        className="flex flex-col gap-3"
        id={deleteFormId}
        onSubmit={(event) => {
          event.preventDefault();
          onDeleteSubmit();
        }}
      >
        {remove.isError ? (
          <Banner
            icon={<WarningCircleIcon />}
            role="alert"
            title={automationErrorMessage(
              remove.error,
              "Mailquilt couldn’t delete this draft. Try again."
            )}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  </>
);

const isAnyDialogOpen = (...states: readonly boolean[]) => states.some(Boolean);

interface AutomationDraftState {
  readonly definition: AutomationDefinition;
  readonly name: string;
  readonly providerConnectionId: ProviderConnectionId | null;
}

const areAutomationDraftsEqual = (
  left: AutomationDraftState,
  right: AutomationDraftState
) =>
  left.name === right.name &&
  left.providerConnectionId === right.providerConnectionId &&
  areAutomationDefinitionsEqual(left.definition, right.definition);

const formatFailedList = (labels: readonly string[]) => {
  if (labels.length === 1) {
    return labels[0] ?? "";
  }

  if (labels.length === 2) {
    return `${labels[0]} and ${labels[1]}`;
  }

  return `${labels.slice(0, -1).join(", ")}, and ${labels.at(-1)}`;
};

const resolveVersionViewState = ({
  activeTab,
  draftDefinition,
  hasPublishedVersion,
  hasUnpublishedChanges,
  publishedVersion,
  readOnly,
  validationIssues,
  versionView,
}: {
  readonly activeTab: "flow" | "runs";
  readonly draftDefinition: AutomationDefinition;
  readonly hasPublishedVersion: boolean;
  readonly hasUnpublishedChanges: boolean;
  readonly publishedVersion: Automation["publishedVersion"];
  readonly readOnly: boolean;
  readonly validationIssues: readonly DraftValidationIssue[];
  readonly versionView: "draft" | "live";
}) => {
  const publishedVersionNumber = publishedVersion?.versionNumber;

  const publishedDefinition: AutomationDefinition | null =
    publishedVersion === null
      ? null
      : {
          entryStepId: publishedVersion.entryStepId,
          goal: publishedVersion.goal ?? null,
          steps: publishedVersion.steps,
          trigger: publishedVersion.trigger,
        };

  const showDraftBar =
    activeTab === "flow" &&
    !readOnly &&
    hasPublishedVersion &&
    hasUnpublishedChanges &&
    publishedVersionNumber !== undefined;

  const viewingLive =
    versionView === "live" && showDraftBar && publishedDefinition !== null;

  const effectiveVersionView: "draft" | "live" = viewingLive ? "live" : "draft";

  const displayedDefinition =
    viewingLive && publishedDefinition !== null
      ? publishedDefinition
      : draftDefinition;

  const countsVersionNumber =
    showDraftBar && !viewingLive ? publishedVersionNumber : undefined;

  return {
    countsVersionNumber,
    displayedDefinition,
    displayedIssues: viewingLive ? [] : validationIssues,
    effectiveReadOnly: readOnly || viewingLive,
    effectiveVersionView,
    nextVersionNumber: (publishedVersionNumber ?? 0) + 1,
  };
};

const AutomationViewTabs = ({
  activeTab,
  onSelectFlow,
  onSelectRuns,
  runsTotal,
  runsTotalCapped,
}: {
  readonly activeTab: "flow" | "runs";
  readonly onSelectFlow: () => void;
  readonly onSelectRuns: (onDone?: () => void) => void;
  readonly runsTotal: number | undefined;
  readonly runsTotalCapped?: boolean | undefined;
}) => {
  const tSending = useT("sending");

  const handleSelect = (
    nextTab: "flow" | "runs",
    focusSelected: () => void
  ) => {
    if (nextTab === "flow") {
      onSelectFlow();
      focusSelected();
    } else {
      onSelectRuns(focusSelected);
    }
  };

  return (
    <div
      aria-label={tSending("automationsViewTabsAria")}
      className="mq-auto-tabs h-9 max-sm:h-11 pointer-coarse:h-11"
      role="tablist"
    >
      <button
        aria-selected={activeTab === "flow"}
        className="mq-auto-tab h-full!"
        onClick={onSelectFlow}
        onKeyDown={(event) =>
          handleBinaryTabKeyDown({
            current: activeTab,
            event,
            first: "flow",
            onSelect: handleSelect,
            second: "runs",
          })
        }
        role="tab"
        tabIndex={activeTab === "flow" ? 0 : -1}
        type="button"
      >
        {tSending("automationsTabFlow")}
      </button>
      <button
        aria-selected={activeTab === "runs"}
        className="mq-auto-tab h-full!"
        onClick={() => onSelectRuns()}
        onKeyDown={(event) =>
          handleBinaryTabKeyDown({
            current: activeTab,
            event,
            first: "flow",
            onSelect: handleSelect,
            second: "runs",
          })
        }
        role="tab"
        tabIndex={activeTab === "runs" ? 0 : -1}
        type="button"
      >
        <span>{tSending("automationsTabRuns")}</span>
        {runsTotal !== undefined && runsTotal > 0 ? (
          <span className="text-xs text-kumo-subtle tabular-nums">
            {formatCappedCount(runsTotal, runsTotalCapped)}
          </span>
        ) : null}
      </button>
    </div>
  );
};

const resolveEffectiveSelectedTarget = (
  selectedTarget: InspectorTarget | null,
  steps: readonly AutomationStep[]
) =>
  selectedTarget?.kind === "step" &&
  !steps.some((step) => step.id === selectedTarget.stepId)
    ? null
    : selectedTarget;

const isSameDraftStepTarget = ({
  activeTab,
  effectiveSelectedTarget,
  effectiveVersionView,
  stepId,
}: {
  readonly activeTab: "flow" | "runs";
  readonly effectiveSelectedTarget: InspectorTarget | null;
  readonly effectiveVersionView: "draft" | "live";
  readonly stepId: StepId;
}) =>
  activeTab === "flow" &&
  effectiveVersionView === "draft" &&
  effectiveSelectedTarget?.kind === "step" &&
  effectiveSelectedTarget.stepId === stepId;

const resolveResetSelectedTarget = (
  selectedTarget: InspectorTarget | null,
  steps: readonly AutomationStep[]
) => {
  const effectiveSelectedTarget = resolveEffectiveSelectedTarget(
    selectedTarget,
    steps
  );

  return {
    effectiveSelectedTarget,
    shouldReset: selectedTarget !== null && effectiveSelectedTarget === null,
  };
};

const automationCloneItem = (
  automation: Automation,
  draftName: string,
  stepCount: number
) =>
  ({
    id: automation.id,
    kind: "automation",
    name: draftName,
    subtitle: `${formatStepCount(stepCount)} · ${automation.status}`,
  }) satisfies CloneTargetItem;

const AutomationDetailWorkspace = ({
  automation,
  lookup,
  onSearchChange,
  organization,
  search,
}: {
  readonly automation: Automation;
  readonly lookup: AutomationLookup;
  readonly onSearchChange: (next: AutomationDetailSearch) => void;
  readonly organization: Organization;
  readonly search: AutomationDetailSearch;
}) => {
  const tSending = useT("sending");
  const navigate = useNavigate();
  const toasts = useConfirmationToast();

  const update = useUpdateAutomation(organization.id, automation.id);
  const publish = usePublishAutomation(organization.id, automation.id);
  const pause = usePauseAutomation(organization.id);
  const resume = useResumeAutomation(organization.id);
  const archive = useArchiveAutomation(organization.id);
  const remove = useDeleteAutomation(organization.id);
  const duplicate = useCreateAutomation(organization.id);

  const activeTab = search.tab === "runs" ? "runs" : "flow";
  const readOnly = automation.status === "archived";

  const serverDraft = useMemo<AutomationDraftState>(
    () => ({
      definition: automation.draftDefinition,
      name: automation.name,
      providerConnectionId: automation.providerConnectionId,
    }),
    [
      automation.draftDefinition,
      automation.name,
      automation.providerConnectionId,
    ]
  );

  const { draft, isDirty, markSaved, setDraft } = useSyncedDraft(serverDraft, {
    isEqual: areAutomationDraftsEqual,
    resetKey: readOnly ? `${automation.id}:archived` : automation.id,
  });

  const draftName = draft.name;
  const draftProviderConnectionId = draft.providerConnectionId;
  const draftDefinition = draft.definition;
  const guard = useUnsavedChangesGuard(!readOnly && isDirty);

  const [selectedTarget, setSelectedTarget] = useState<InspectorTarget | null>(
    null
  );

  const [versionView, setVersionView] = useState<"draft" | "live">("draft");

  const [validationIssues, setValidationIssues] = useState<
    readonly DraftValidationIssue[]
  >([]);

  const [inspectorError, setInspectorError] = useState<string | null>(null);
  const [invalidCloseRequestCount, setInvalidCloseRequestCount] = useState(0);
  const [draftSyncRevision, setDraftSyncRevision] = useState(0);
  const pendingInspectorNavRef = useRef<(() => void) | null>(null);

  const handleCancelPendingNav = useCallback(() => {
    pendingInspectorNavRef.current = null;
  }, []);

  const [discarding, setDiscarding] = useState(false);
  const [discardError, setDiscardError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);

  const [serverError, setServerError] = useState<ServerBannerError | null>(
    null
  );

  const nodeTriggerRef = useRef<HTMLElement | null>(null);
  const moreMenuRef = useRef<HTMLButtonElement>(null);
  const simulateBtnRef = useRef<HTMLButtonElement>(null);
  const discardDraftBtnRef = useRef<HTMLButtonElement>(null);
  const deleteStepFinalFocusRef = useRef<HTMLElement | null>(null);
  const insertExitFinalFocusRef = useRef<HTMLElement | null>(null);

  const draftDefinitionRef = useRef<AutomationDefinition>(
    automation.draftDefinition
  );

  const draftGenerationRef = useRef(0);
  const pendingUndoRef = useRef<PendingUndo | null>(null);
  const selectedTargetRef = useRef<InspectorTarget | null>(null);

  const [pendingFocusEffect, setPendingFocusEffect] = useState<
    | { readonly kind: "delete"; readonly replacementStepId: StepId | null }
    | { readonly kind: "insert"; readonly stepId: StepId }
    | null
  >(null);

  const [pendingDelete, setPendingDelete] = useState<StepDeletionImpact | null>(
    null
  );

  const [pendingExitInsert, setPendingExitInsert] =
    useState<PendingExitInsert | null>(null);

  const archiveDialog = useDialog();
  const cloneDialog = useDialog();
  const deleteDialog = useDialog();
  const deleteStepDialog = useDialog();
  const discardDraftDialog = useDialog();
  const insertExitDialog = useDialog();
  const renameDialog = useDialog();
  const simulateDialog = useDialog();
  const archiveFormId = useId();
  const deleteFormId = useId();
  const deleteStepFormId = useId();
  const discardDraftFormId = useId();
  const insertExitFormId = useId();

  useEffect(
    () => () => {
      const pending = pendingUndoRef.current;

      if (pending !== null) {
        pendingUndoRef.current = null;
        toasts.close(pending.toastId);
      }
    },
    [toasts]
  );

  useLayoutEffect(() => {
    selectedTargetRef.current = selectedTarget;
  }, [selectedTarget]);

  useLayoutEffect(() => {
    draftDefinitionRef.current = draftDefinition;
  }, [draftDefinition]);

  useLayoutEffect(() => {
    if (pendingFocusEffect === null) {
      return;
    }

    if (pendingFocusEffect.kind === "insert") {
      const insertedButton = document.querySelector<HTMLElement>(
        `[data-step-id="${pendingFocusEffect.stepId}"]`
      );

      if (insertedButton !== null) {
        nodeTriggerRef.current = insertedButton;
      }

      insertExitFinalFocusRef.current =
        insertedButton ??
        document.querySelector<HTMLElement>("[data-trigger-node]");

      return;
    }

    deleteStepFinalFocusRef.current = focusAfterDelete(
      pendingFocusEffect.replacementStepId
    );
  }, [pendingFocusEffect]);

  const { publishedVersion } = automation;
  const hasPublishedVersion = publishedVersion !== null;

  const stepCountsQuery = useAutomationStepCounts(
    organization.id,
    automation.id,
    publishedVersion?.id,
    hasPublishedVersion
  );

  const runsSummaryQuery = useAutomationRuns(
    organization.id,
    automation.id,
    {},
    hasPublishedVersion
  );

  const hasUnpublishedChanges = useMemo(
    () => hasUnpublishedVersionChanges(automation, draftDefinition),
    [automation, draftDefinition]
  );

  const canPublish = useMemo(
    () =>
      inspectorError === null &&
      validateDraftDefinition(draftDefinition, lookup, { forPublish: true })
        .length === 0,
    [draftDefinition, inspectorError, lookup]
  );

  const {
    countsVersionNumber,
    displayedDefinition,
    displayedIssues,
    effectiveReadOnly,
    effectiveVersionView,
    nextVersionNumber,
  } = resolveVersionViewState({
    activeTab,
    draftDefinition,
    hasPublishedVersion,
    hasUnpublishedChanges,
    publishedVersion,
    readOnly,
    validationIssues,
    versionView,
  });

  const { effectiveSelectedTarget, shouldReset } = resolveResetSelectedTarget(
    selectedTarget,
    displayedDefinition.steps
  );

  if (shouldReset) {
    setSelectedTarget(null);
    setInspectorError(null);
  }

  const clearErrors = () => {
    setValidationIssues([]);
    setServerError(null);
  };

  const invalidatePendingUndo = () => {
    const pending = pendingUndoRef.current;

    if (pending === null) {
      return;
    }

    pendingUndoRef.current = null;
    toasts.close(pending.toastId);
  };

  const applyDraftChange = (nextDefinition: AutomationDefinition) => {
    draftDefinitionRef.current = nextDefinition;
    draftGenerationRef.current += 1;
    invalidatePendingUndo();
    setDraft((current) => ({ ...current, definition: nextDefinition }));
    setVersionView("draft");
    clearErrors();

    return draftGenerationRef.current;
  };

  const commitServerDefinition = (
    nextName: string,
    nextDefinition: AutomationDefinition,
    nextProviderConnectionId = draftProviderConnectionId
  ) => {
    draftDefinitionRef.current = nextDefinition;
    draftGenerationRef.current += 1;
    invalidatePendingUndo();
    markSaved({
      definition: nextDefinition,
      name: nextName,
      providerConnectionId: nextProviderConnectionId,
    });
    setDraftSyncRevision((current) => current + 1);
    setVersionView("draft");
  };

  const restoreUndoSnapshot = ({
    expectedDefinition,
    generation,
    previousDefinition,
    previousTarget,
  }: {
    readonly expectedDefinition: AutomationDefinition;
    readonly generation: number;
    readonly previousDefinition: AutomationDefinition;
    readonly previousTarget: InspectorTarget | null;
  }) => {
    const pending = pendingUndoRef.current;

    if (
      pending === null ||
      pending.generation !== generation ||
      draftDefinitionRef.current !== expectedDefinition
    ) {
      invalidatePendingUndo();

      return;
    }

    const sameTargetSelected =
      previousTarget !== null &&
      inspectorTargetKey(selectedTargetRef.current) ===
        inspectorTargetKey(previousTarget);

    pendingUndoRef.current = null;
    draftDefinitionRef.current = previousDefinition;
    draftGenerationRef.current += 1;
    setVersionView("draft");
    setDraft((current) => ({ ...current, definition: previousDefinition }));
    clearErrors();
    setInspectorError(null);
    setSelectedTarget(previousTarget);

    requestAnimationFrame(() => {
      const targetEl =
        previousTarget?.kind === "step"
          ? document.querySelector<HTMLElement>(
              `[data-step-id="${previousTarget.stepId}"]`
            )
          : document.querySelector<HTMLElement>("[data-trigger-node]");

      if (previousTarget === null) {
        targetEl?.focus();

        return;
      }

      if (targetEl !== null) {
        nodeTriggerRef.current = targetEl;
      }

      if (sameTargetSelected) {
        const closeBtn = document.querySelector<HTMLElement>(
          '[aria-label="Close inspector"]'
        );

        (closeBtn ?? targetEl)?.focus();
      }
    });
  };

  const performInsertStep = (
    slot: InsertionSlot,
    kind: StepKind,
    options?: { readonly focusViaDialog?: boolean }
  ) => {
    const previousDefinition = draftDefinition;
    const previousTarget = selectedTarget;

    const newStep = createDefaultStep(kind, draftDefinition, slot, lookup);
    const nextDefinition = insertStepAtSlot(draftDefinition, slot, newStep);
    const nextIds = new Set(nextDefinition.steps.map((step) => step.id));

    const prunedSteps = draftDefinition.steps.filter(
      (step) => !nextIds.has(step.id)
    );

    const nextGeneration = applyDraftChange(nextDefinition);
    const prunedOnExit = kind === "exit" && prunedSteps.length > 0;
    setInspectorError(null);
    setSelectedTarget(
      prunedOnExit ? null : { kind: "step", stepId: newStep.id }
    );

    if (prunedSteps.length > 0) {
      const toastId = toasts.add({
        action: {
          label: "Undo",
          onClick: () =>
            restoreUndoSnapshot({
              expectedDefinition: nextDefinition,
              generation: nextGeneration,
              previousDefinition,
              previousTarget,
            }),
        },
        description: `Removed ${formatStepRemovalSummary(
          prunedSteps.length,
          prunedSteps.filter((step) => step.kind === "send").length,
          prunedSteps.filter((step) => isTwoBranchStep(step)).length,
          "downstream step"
        )}.`,
        timeout: UNDO_TOAST_TIMEOUT_MS,
        title: "Inserted Exit step",
      });

      pendingUndoRef.current = {
        expectedDefinition: nextDefinition,
        generation: nextGeneration,
        toastId,
      };
    }

    if (options?.focusViaDialog) {
      setPendingFocusEffect({ kind: "insert", stepId: newStep.id });

      return;
    }

    requestAnimationFrame(() => {
      const insertedButton = document.querySelector<HTMLElement>(
        `[data-step-id="${newStep.id}"]`
      );

      if (insertedButton !== null) {
        nodeTriggerRef.current = insertedButton;
      }
    });
  };

  const handleInsertStep = (
    slot: InsertionSlot,
    kind: StepKind,
    triggerEl?: HTMLElement | null
  ) => {
    if (effectiveReadOnly) {
      return;
    }

    runOrPromptInspectorLeave(() => {
      if (kind === "exit") {
        const impact = getExitInsertionImpact(draftDefinition, slot);

        if (impact.prunedCount > 0) {
          insertExitFinalFocusRef.current = triggerEl ?? null;
          setPendingExitInsert({ impact, slot });
          insertExitDialog.setOpen(true);

          return;
        }
      }

      performInsertStep(slot, kind);
    });
  };

  const handleUpdateTrigger = (nextTrigger: AutomationTrigger) => {
    if (effectiveReadOnly) {
      return;
    }

    applyDraftChange({
      ...draftDefinition,
      trigger: nextTrigger,
    });
  };

  const handleUpdateGoal = (nextGoal: AutomationGoal | null) => {
    if (effectiveReadOnly) {
      return;
    }

    applyDraftChange({
      ...draftDefinition,
      goal: nextGoal,
    });
  };

  const handleUpdateStep = (nextStep: AutomationStep) => {
    if (effectiveReadOnly) {
      return;
    }

    applyDraftChange(updateStepInDefinition(draftDefinition, nextStep));
  };

  const performDeleteStep = (impact: StepDeletionImpact) => {
    const previousDefinition = draftDefinition;
    const previousTarget = selectedTarget;

    const nextGeneration = applyDraftChange(impact.nextDefinition);
    setInspectorError(null);
    setSelectedTarget(null);

    const action = {
      label: "Undo",
      onClick: () =>
        restoreUndoSnapshot({
          expectedDefinition: impact.nextDefinition,
          generation: nextGeneration,
          previousDefinition,
          previousTarget,
        }),
    };

    const title = `Deleted ${STEP_KIND_LABELS[impact.step.kind]} step`;
    const description = deleteToastDescription(impact);

    const toastId = toasts.add(
      description === null
        ? { action, timeout: UNDO_TOAST_TIMEOUT_MS, title }
        : { action, description, timeout: UNDO_TOAST_TIMEOUT_MS, title }
    );

    pendingUndoRef.current = {
      expectedDefinition: impact.nextDefinition,
      generation: nextGeneration,
      toastId,
    };
  };

  const handleDeleteStep = (stepId: StepId, triggerEl?: HTMLElement | null) => {
    if (effectiveReadOnly) {
      return;
    }

    const impact = getStepDeletionImpact(draftDefinition, stepId);

    if (impact === null) {
      return;
    }

    if (impact.requiresConfirmation) {
      deleteStepFinalFocusRef.current = triggerEl ?? null;
      setPendingDelete(impact);
      deleteStepDialog.setOpen(true);

      return;
    }

    performDeleteStep(impact);

    requestAnimationFrame(() => {
      focusAfterDelete(impact.replacementStepId)?.focus();
    });
  };

  const handleSaveDraft = async () => {
    if (readOnly || update.isPending) {
      return;
    }

    clearErrors();

    if (inspectorError !== null) {
      setServerError({ message: inspectorError });

      return;
    }

    const issues = validateDraftDefinition(draftDefinition, lookup, {
      forPublish: false,
    });

    if (issues.length > 0) {
      setValidationIssues(issues);

      return;
    }

    try {
      const submittedGeneration = draftGenerationRef.current;

      const updated = await update.mutateAsync({
        definition: draftDefinition,
        name: draftName,
        providerConnectionId: draftProviderConnectionId,
      });

      if (draftGenerationRef.current === submittedGeneration) {
        commitServerDefinition(
          updated.name,
          updated.draftDefinition,
          updated.providerConnectionId
        );
      }

      toasts.add({ title: "Saved automation draft" });
    } catch (error) {
      if (error instanceof Error) {
        setServerError({
          message: automationErrorMessage(
            error,
            "Mailquilt couldn’t save your draft. Check your connection, then try again."
          ),
        });
      }
    }
  };

  const handlePublish = async () => {
    if (readOnly || update.isPending || publish.isPending) {
      return;
    }

    clearErrors();

    if (inspectorError !== null) {
      setServerError({ message: inspectorError });

      return;
    }

    const issues = validateDraftDefinition(draftDefinition, lookup, {
      forPublish: true,
    });

    if (issues.length > 0) {
      setValidationIssues(issues);

      return;
    }

    try {
      let submittedGeneration = draftGenerationRef.current;

      if (isDirty) {
        const saved = await update.mutateAsync({
          definition: draftDefinition,
          name: draftName,
          providerConnectionId: draftProviderConnectionId,
        });

        if (draftGenerationRef.current === submittedGeneration) {
          commitServerDefinition(
            saved.name,
            saved.draftDefinition,
            saved.providerConnectionId
          );
          submittedGeneration = draftGenerationRef.current;
        }
      }

      const published = await publish.mutateAsync();

      if (draftGenerationRef.current === submittedGeneration) {
        commitServerDefinition(
          published.name,
          published.draftDefinition,
          published.providerConnectionId
        );
      }

      const ver = published.publishedVersion?.versionNumber;

      toasts.add({
        title:
          ver === undefined
            ? `Published ${published.name}`
            : `Published ${published.name} v${ver}`,
      });
    } catch (error) {
      if (error instanceof Error) {
        setServerError(mapPublishServerError(error));
      }
    }
  };

  const handleRename = async (nextName: string) => {
    if (readOnly || renaming || update.isPending) {
      return;
    }

    setRenameError(null);
    setRenaming(true);

    try {
      const updated = await update.mutateAsync({
        definition: automation.draftDefinition,
        name: nextName,
        providerConnectionId: automation.providerConnectionId,
      });

      draftGenerationRef.current += 1;
      invalidatePendingUndo();
      setDraft((current) => ({ ...current, name: updated.name }));
      setRenaming(false);
      renameDialog.setOpen(false);
      toasts.add({ title: `Renamed to ${updated.name}` });
    } catch (error) {
      setRenaming(false);

      if (error instanceof Error) {
        setRenameError(
          automationErrorMessage(
            error,
            "Mailquilt couldn’t rename this automation. Try again."
          )
        );
      }
    }
  };

  const handleDiscardDraft = async () => {
    if (discarding || update.isPending) {
      return;
    }

    clearErrors();
    setDiscardError(null);

    if (publishedVersion !== null) {
      const resetDef: AutomationDefinition = {
        entryStepId: publishedVersion.entryStepId,
        goal: publishedVersion.goal ?? null,
        steps: publishedVersion.steps,
        trigger: publishedVersion.trigger,
      };

      setDiscarding(true);

      try {
        const updated = await update.mutateAsync({
          definition: resetDef,
          name: draftName,
          providerConnectionId: automation.providerConnectionId,
        });

        commitServerDefinition(
          updated.name,
          updated.draftDefinition,
          updated.providerConnectionId
        );
        setInspectorError(null);
        setSelectedTarget(null);
        setDiscarding(false);
        discardDraftDialog.setOpen(false);
        toasts.add({ title: "Discarded draft changes" });
      } catch (error) {
        setDiscarding(false);

        if (error instanceof Error) {
          setDiscardError(
            automationErrorMessage(
              error,
              "Mailquilt couldn’t discard draft changes. Try again."
            )
          );
        }
      }

      return;
    }

    commitServerDefinition(
      draftName,
      automation.draftDefinition,
      automation.providerConnectionId
    );
    setInspectorError(null);
    discardDraftDialog.setOpen(false);
  };

  const handlePause = () => {
    if (pause.isPending) {
      return;
    }

    clearErrors();
    pause.mutate(automation.id, {
      onError: (error) => {
        setServerError({
          message: automationErrorMessage(
            error,
            "Mailquilt couldn’t pause this automation. Try again."
          ),
        });
      },
      onSuccess: () => {
        toasts.add({ title: `Paused ${draftName}` });
      },
    });
  };

  const handleResume = () => {
    if (resume.isPending) {
      return;
    }

    clearErrors();
    resume.mutate(automation.id, {
      onError: (error) => {
        setServerError({
          message: automationErrorMessage(
            error,
            "Mailquilt couldn’t resume this automation. Try again."
          ),
        });
      },
      onSuccess: () => {
        toasts.add({ title: `Resumed ${draftName}` });
      },
    });
  };

  const handleDuplicate = () => {
    if (duplicate.isPending) {
      return;
    }

    clearErrors();
    duplicate.mutate(
      {
        definition: draftDefinition,
        name: duplicateNameOf(draftName),
        providerConnectionId: draftProviderConnectionId,
      },
      {
        onError: (error) => {
          setServerError({
            message: automationErrorMessage(
              error,
              "Mailquilt couldn’t duplicate this automation. Try again."
            ),
          });
        },
        onSuccess: (created) => {
          guard.allowNextNavigation();
          toasts.add({ title: `Duplicated as ${created.name}` });
          void navigate({
            params: { automationId: created.id },
            to: "/automations/$automationId",
          });
        },
      }
    );
  };

  const handleMoveStep = (stepId: StepId, direction: "down" | "up") => {
    if (effectiveReadOnly) {
      return;
    }

    const nextDefinition = moveStepInDefinition(
      draftDefinition,
      stepId,
      direction
    );

    if (nextDefinition !== draftDefinition) {
      applyDraftChange(nextDefinition);
    }
  };

  const handleVersionViewChange = (
    next: "draft" | "live",
    onDone?: () => void
  ) => {
    if (next === effectiveVersionView) {
      onDone?.();

      return;
    }

    runOrPromptInspectorLeave(() => {
      setSelectedTarget(null);
      setVersionView(next);
      onDone?.();
    });
  };

  const runOrPromptInspectorLeave = (action: () => void) => {
    if (effectiveSelectedTarget !== null && inspectorError !== null) {
      pendingInspectorNavRef.current = action;
      setInvalidCloseRequestCount((count) => count + 1);

      return;
    }

    pendingInspectorNavRef.current = null;
    action();
  };

  const anyModalOpen = isAnyDialogOpen(
    guard.isBlocked,
    renameDialog.open,
    archiveDialog.open,
    deleteDialog.open,
    deleteStepDialog.open,
    discardDraftDialog.open,
    insertExitDialog.open,
    simulateDialog.open,
    cloneDialog.open
  );

  const runsTotal = runsSummaryQuery.data?.total;
  const runsTotalCapped = runsSummaryQuery.data?.totalCapped;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 border-b border-kumo-hairline bg-kumo-base px-4 py-4 sm:px-6">
        <div className="flex min-w-0 flex-col gap-1">
          <Breadcrumbs className="mq-crumbs" size="sm">
            <Breadcrumbs.Link href="/automations">
              {tSending("automationsPageTitle")}
            </Breadcrumbs.Link>
            <Breadcrumbs.Separator />
            <Breadcrumbs.Current>{draftName}</Breadcrumbs.Current>
          </Breadcrumbs>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <h1 className="font-display text-display-sm font-semibold break-words text-kumo-strong">
              {draftName}
            </h1>
            <AutomationStatusLabel
              status={automation.status}
              versionNumber={publishedVersion?.versionNumber}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <AutomationViewTabs
            activeTab={activeTab}
            onSelectFlow={() => onSearchChange({ ...search, tab: undefined })}
            onSelectRuns={(onDone) =>
              runOrPromptInspectorLeave(() => {
                setSelectedTarget(null);
                setInspectorError(null);
                onSearchChange({ ...search, tab: "runs" });
                onDone?.();
              })
            }
            runsTotal={runsTotal}
            runsTotalCapped={runsTotalCapped}
          />

          <DetailHeaderActions
            canClone={hasRole(organization.role, "admin")}
            canPublish={canPublish}
            duplicating={duplicate.isPending}
            hasUnpublishedChanges={hasUnpublishedChanges}
            isDirty={isDirty}
            moreMenuRef={moreMenuRef}
            nextVersionNumber={nextVersionNumber}
            onArchiveOpen={() => archiveDialog.setOpen(true)}
            onCloneOpen={() => cloneDialog.setOpen(true)}
            onDeleteOpen={() => deleteDialog.setOpen(true)}
            onDuplicate={handleDuplicate}
            onPause={handlePause}
            onPublish={() => {
              void handlePublish();
            }}
            onRenameOpen={() => renameDialog.setOpen(true)}
            onResume={handleResume}
            onSaveDraft={() => {
              void handleSaveDraft();
            }}
            onSimulateOpen={() => simulateDialog.setOpen(true)}
            pausing={pause.isPending}
            publishing={publish.isPending}
            resuming={resume.isPending}
            saving={update.isPending}
            simulateBtnRef={simulateBtnRef}
            status={automation.status}
          />
        </div>
      </header>

      <DetailSubbar
        activeTab={activeTab}
        discardBtnRef={discardDraftBtnRef}
        discarding={discarding}
        hasPublishedVersion={hasPublishedVersion}
        hasUnpublishedChanges={hasUnpublishedChanges}
        nextVersionNumber={nextVersionNumber}
        onDiscardDraft={() => {
          setDiscardError(null);
          discardDraftDialog.setOpen(true);
        }}
        onSelectStep={(stepId) => {
          if (
            isSameDraftStepTarget({
              activeTab,
              effectiveSelectedTarget,
              effectiveVersionView,
              stepId,
            })
          ) {
            return;
          }

          runOrPromptInspectorLeave(() => {
            if (activeTab !== "flow") {
              onSearchChange({ ...search, tab: undefined });
            }

            setVersionView("draft");
            setSelectedTarget({ kind: "step", stepId });
            nodeTriggerRef.current = null;
          });
        }}
        onVersionViewChange={handleVersionViewChange}
        publishedVersionNumber={publishedVersion?.versionNumber}
        serverError={serverError}
        status={automation.status}
        stepsCount={draftDefinition.steps.length}
        validationIssues={validationIssues}
        versionView={effectiveVersionView}
      />

      {activeTab === "flow" ? (
        <div
          className="mq-auto-workspace"
          data-inspector={effectiveSelectedTarget === null ? "closed" : "open"}
        >
          <FlowchartCanvas
            countsVersionNumber={countsVersionNumber}
            definition={displayedDefinition}
            issues={displayedIssues}
            lookup={lookup}
            onInsertStep={handleInsertStep}
            onSelectTarget={(target, triggerEl) => {
              if (
                inspectorTargetKey(effectiveSelectedTarget) ===
                inspectorTargetKey(target)
              ) {
                return;
              }

              runOrPromptInspectorLeave(() => {
                nodeTriggerRef.current = triggerEl;
                setSelectedTarget(target);
              });
            }}
            publishedEntryStepId={publishedVersion?.entryStepId ?? null}
            publishedVersionNumber={publishedVersion?.versionNumber}
            readOnly={effectiveReadOnly}
            selectedTarget={effectiveSelectedTarget}
            status={automation.status}
            stepCounts={stepCountsQuery.data ?? []}
          />

          {effectiveSelectedTarget === null ? null : (
            <StepInspector
              automationId={automation.id}
              automationProviderConnectionId={
                effectiveVersionView === "live"
                  ? automation.providerConnectionId
                  : draftProviderConnectionId
              }
              definition={displayedDefinition}
              invalidCloseRequestCount={invalidCloseRequestCount}
              lookup={lookup}
              onCancelPendingNav={handleCancelPendingNav}
              onClose={() => {
                setInspectorError(null);
                const pendingAction = pendingInspectorNavRef.current;
                pendingInspectorNavRef.current = null;

                if (pendingAction !== null) {
                  pendingAction();

                  return true;
                }

                setSelectedTarget(null);

                return false;
              }}
              onDeleteStep={handleDeleteStep}
              onMoveStep={handleMoveStep}
              onUpdateGoal={handleUpdateGoal}
              onUpdateProviderConnection={(nextConnectionId) => {
                if (effectiveReadOnly) {
                  return;
                }

                draftGenerationRef.current += 1;
                invalidatePendingUndo();
                setDraft((current) => ({
                  ...current,
                  providerConnectionId: nextConnectionId,
                }));
                clearErrors();
              }}
              onUpdateStep={handleUpdateStep}
              onUpdateTrigger={handleUpdateTrigger}
              onValidationErrorChange={setInspectorError}
              organization={organization}
              readOnly={effectiveReadOnly}
              returnFocusRef={nodeTriggerRef}
              suppressEscape={anyModalOpen}
              syncRevision={draftSyncRevision}
              target={effectiveSelectedTarget}
            />
          )}
        </div>
      ) : (
        <AutomationRunsView
          automation={automation}
          lookup={lookup}
          onBackToFlow={() => onSearchChange({ ...search, tab: undefined })}
          onSearchChange={onSearchChange}
          organization={organization}
          search={search}
          suppressEscape={anyModalOpen}
        />
      )}

      <RenameDialog
        busy={renaming}
        currentName={draftName}
        finalFocus={moreMenuRef}
        key={renameDialog.key}
        onExited={() => {
          setRenameError(null);
          renameDialog.handleExited();
        }}
        onOpenChange={renameDialog.handleOpenChange}
        onRename={(nextName) => {
          void handleRename(nextName);
        }}
        open={renameDialog.open}
        serverError={renameError}
      />

      <AutomationSimulateDialog
        automation={automation}
        finalFocus={simulateBtnRef}
        isDirty={isDirty}
        key={simulateDialog.key}
        onExited={simulateDialog.handleExited}
        onOpenChange={simulateDialog.handleOpenChange}
        open={simulateDialog.open}
        organization={organization}
      />

      <CloneToOrganizationDialog
        finalFocus={moreMenuRef}
        hasUnsavedChanges={isDirty}
        item={automationCloneItem(
          automation,
          automation.name,
          automation.draftDefinition.steps.length
        )}
        key={cloneDialog.key}
        onExited={cloneDialog.handleExited}
        onOpenChange={cloneDialog.handleOpenChange}
        open={cloneDialog.open}
        sourceOrganization={organization}
      />

      <DiscardDraftDialog
        busy={discarding}
        dialog={discardDraftDialog}
        error={discardError}
        finalFocus={discardDraftBtnRef}
        formId={discardDraftFormId}
        onConfirm={() => {
          void handleDiscardDraft();
        }}
        onExited={() => {
          setDiscardError(null);
          discardDraftDialog.handleExited();
        }}
        publishedVersionNumber={publishedVersion?.versionNumber ?? null}
      />

      <StepDestructiveDialogs
        deleteStepDialog={deleteStepDialog}
        deleteStepFinalFocusRef={deleteStepFinalFocusRef}
        deleteStepFormId={deleteStepFormId}
        insertExitDialog={insertExitDialog}
        insertExitFinalFocusRef={insertExitFinalFocusRef}
        insertExitFormId={insertExitFormId}
        onConfirmDelete={(impact) => {
          setPendingFocusEffect({
            kind: "delete",
            replacementStepId: impact.replacementStepId,
          });
          performDeleteStep(impact);
          deleteStepDialog.setOpen(false);
        }}
        onConfirmExitInsert={(pending) => {
          performInsertStep(pending.slot, "exit", {
            focusViaDialog: true,
          });
          insertExitDialog.setOpen(false);
        }}
        onExitedDelete={() => {
          setPendingDelete(null);
          setPendingFocusEffect(null);
          deleteStepDialog.handleExited();
        }}
        onExitedExitInsert={() => {
          setPendingExitInsert(null);
          setPendingFocusEffect(null);
          insertExitDialog.handleExited();
        }}
        pendingDelete={pendingDelete}
        pendingExitInsert={pendingExitInsert}
      />

      <AutomationLifecycleDialogs
        archive={archive}
        archiveDialog={archiveDialog}
        archiveFormId={archiveFormId}
        deleteDialog={deleteDialog}
        deleteFormId={deleteFormId}
        draftName={draftName}
        moreMenuRef={moreMenuRef}
        onArchiveSubmit={() => {
          if (archive.isPending) {
            return;
          }

          archive.mutate(automation.id, {
            onSuccess: () => {
              draftGenerationRef.current += 1;
              invalidatePendingUndo();
              setSelectedTarget(null);
              toasts.add({ title: `Archived ${draftName}` });
              archiveDialog.setOpen(false);
            },
          });
        }}
        onDeleteSubmit={() => {
          if (remove.isPending) {
            return;
          }

          remove.mutate(automation.id, {
            onSuccess: () => {
              draftGenerationRef.current += 1;
              invalidatePendingUndo();
              guard.allowNextNavigation();
              toasts.add({ title: `Deleted ${draftName}` });
              deleteDialog.setOpen(false);
              void navigate({ to: "/automations" });
            },
          });
        }}
        remove={remove}
      />
      <UnsavedChangesDialog guard={guard} />
    </div>
  );
};

/**
 * Detail page for `/automations/$automationId`: loads the Automation and its
 * Organization reference data (Lists, Tags, Contact Fields, Provider
 * Connections, Sending Domains) before rendering the Flowchart Builder and Runs
 * reporting workspace.
 */
export const AutomationDetailPage = ({
  automationId,
  onSearchChange,
  organization,
  search,
}: {
  readonly automationId: AutomationId;
  readonly onSearchChange: (next: AutomationDetailSearch) => void;
  readonly organization: Organization;
  readonly search: AutomationDetailSearch;
}) => {
  const tSending = useT("sending");
  const automationQuery = useAutomation(organization.id, automationId);
  const lists = useLists(organization.id);
  const tags = useTags(organization.id);
  const fields = useContactFields(organization.id);
  const connections = useProviderConnections(organization.id);
  const domains = useSendingDomains(organization.id);

  const loading = [
    automationQuery,
    lists,
    tags,
    fields,
    connections,
    domains,
  ].some(loadingFirstTime);

  if (loading) {
    return (
      <PageAreaLoading label={tSending("automationsDetailLoadingLabel")} />
    );
  }

  if (failedWithoutRealData(automationQuery)) {
    return (
      <PageFrame>
        <TableRegion bordered label={tSending("automationsDetailRegionLabel")}>
          <LoadFailed
            headingLevel="h1"
            onRetry={() => {
              void automationQuery.refetch();
            }}
            retrying={automationQuery.isFetching}
            title={tSending("automationsDetailLoadFailedTitle")}
          />
        </TableRegion>
      </PageFrame>
    );
  }

  const automation = automationQuery.data;

  if (automation === null || automation === undefined) {
    return (
      <PageFrame>
        <TableRegion bordered label={tSending("automationsDetailRegionLabel")}>
          <EmptyState
            actions={
              <LinkButton href="/automations" variant="primary">
                {tSending("automationsActionBackToAutomations")}
              </LinkButton>
            }
            description={tSending("automationsDetailNotFoundDescription")}
            headingLevel="h1"
            title={tSending("automationsDetailNotFoundTitle")}
          />
        </TableRegion>
      </PageFrame>
    );
  }

  const supportingQueries = [
    { label: "lists", query: lists },
    { label: "tags", query: tags },
    { label: "contact fields", query: fields },
    { label: "provider connections", query: connections },
    { label: "sending domains", query: domains },
  ] as const;

  const failedSupporting = supportingQueries.filter(({ query }) =>
    failedWithoutRealData(query)
  );

  if (failedSupporting.length > 0) {
    const failedNames = formatFailedList(
      failedSupporting.map(({ label }) => label)
    );

    return (
      <PageFrame>
        <TableRegion bordered label={tSending("automationsDetailRegionLabel")}>
          <LoadFailed
            description={`Mailquilt couldn’t load ${failedNames} needed to open this automation. Check your connection, then try again.`}
            headingLevel="h1"
            onRetry={() => {
              for (const { query } of failedSupporting) {
                void query.refetch();
              }
            }}
            retrying={failedSupporting.some(({ query }) => query.isFetching)}
            title={tSending("automationsDetailLoadFailedTitle")}
          />
        </TableRegion>
      </PageFrame>
    );
  }

  const lookup: AutomationLookup = {
    connections: connections.data ?? [],
    domains: domains.data ?? [],
    fields: fields.data ?? [],
    lists: lists.data ?? [],
    tags: tags.data ?? [],
  };

  return (
    <AutomationDetailWorkspace
      automation={automation}
      key={automation.id}
      lookup={lookup}
      onSearchChange={onSearchChange}
      organization={organization}
      search={search}
    />
  );
};
