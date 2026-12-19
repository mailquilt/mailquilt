import { Banner, Breadcrumbs, DropdownMenu, Input } from "@cloudflare/kumo";
import type {
  Automation,
  AutomationDefinition,
  AutomationId,
  AutomationStep,
  AutomationTrigger,
  Organization,
  StepId,
} from "@repo/domain";
import { Link, useNavigate } from "@tanstack/react-router";
import { useId, useMemo, useRef, useState } from "react";

import { isApiErrorTag } from "../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import {
  useContactFields,
  useLists,
  useTags,
} from "../audience/audience-api.ts";
import { formatCount } from "../audience/format.ts";
import { useSendingDomains } from "../domains/domains-api.ts";
import {
  ArchiveIcon,
  CopyIcon,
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
import { useProviderConnections } from "../providers/providers-api.ts";
import {
  createDefaultStep,
  deleteStepFromDefinition,
  hasUnpublishedVersionChanges,
  insertStepAtSlot,
  updateStepInDefinition,
  validateDraftDefinition,
} from "./automation-dag.ts";
import type {
  AutomationLookup,
  DraftValidationIssue,
  InsertionSlot,
  StepKind,
} from "./automation-dag.ts";
import { AutomationRunsView } from "./automation-runs-view.tsx";
import type { AutomationDetailSearch } from "./automation-search.ts";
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

interface ServerBannerError {
  readonly linkHref?: "/domains" | "/settings";
  readonly linkLabel?: string;
  readonly message: string;
}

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

  const isSettingsError =
    isApiErrorTag(error, "PostalAddressRequired") ||
    isApiErrorTag(error, "TrackingDomainRequired");

  let linkHref: "/domains" | "/settings" | undefined;
  let linkLabel: string | undefined;

  if (isDomainError) {
    linkHref = "/domains";
    linkLabel = "Go to Domains";
  } else if (isSettingsError) {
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
  currentName,
  finalFocus,
  onExited,
  onOpenChange,
  onRename,
  open,
}: {
  readonly currentName: string;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onRename: (nextName: string) => void;
  readonly open: boolean;
}) => {
  const [name, setName] = useState(currentName);
  const [error, setError] = useState<string | undefined>();
  const formId = useId();
  const inputId = useId();
  const labelId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <ActionDialog
      actionLabel="Rename"
      busy={false}
      description="Choose a new name for this automation."
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={inputRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Rename automation"
    >
      <form
        className="flex flex-col gap-3"
        id={formId}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          const trimmed = name.trim();

          if (trimmed === "") {
            setError("Enter an automation name.");
            inputRef.current?.focus();

            return;
          }

          if (trimmed.length > 100) {
            setError("Use at most 100 characters.");
            inputRef.current?.focus();

            return;
          }

          onRename(trimmed);
          onOpenChange(false);
        }}
      >
        <div className="flex flex-col gap-1.5">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={inputId}
            id={labelId}
          >
            Automation name
          </label>
          <Input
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
            <p className="text-sm text-kumo-danger" role="alert">
              {error}
            </p>
          )}
        </div>
      </form>
    </ActionDialog>
  );
};

const DetailSubbar = ({
  activeTab,
  discarding,
  hasPublishedVersion,
  hasUnpublishedChanges,
  nextVersionNumber,
  onDiscardDraft,
  onSelectStep,
  publishedVersionNumber,
  serverError,
  status,
  stepsCount,
  validationIssues,
}: {
  readonly activeTab: "flow" | "runs";
  readonly discarding: boolean;
  readonly hasPublishedVersion: boolean;
  readonly hasUnpublishedChanges: boolean;
  readonly nextVersionNumber: number;
  readonly onDiscardDraft: () => void;
  readonly onSelectStep: (stepId: StepId) => void;
  readonly publishedVersionNumber: number | undefined;
  readonly serverError: ServerBannerError | null;
  readonly status: Automation["status"];
  readonly stepsCount: number;
  readonly validationIssues: readonly DraftValidationIssue[];
}) => {
  if (validationIssues.length > 0 || serverError !== null) {
    const issueCount = validationIssues.length + (serverError === null ? 0 : 1);

    return (
      <div
        className="border-b border-(--mq-danger-border) bg-(--mq-danger-bg) px-4 py-3 text-sm text-(--mq-danger-text) sm:px-6"
        role="alert"
      >
        <div className="flex items-start gap-2.5">
          <WarningIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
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
    );
  }

  if (activeTab !== "flow") {
    return null;
  }

  if (status === "archived") {
    return (
      <output className="flex items-start gap-2 border-b border-kumo-hairline bg-kumo-elevated px-4 py-2.5 text-sm text-kumo-subtle sm:px-6">
        <InfoIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <p>
          This automation is archived and read-only. Duplicate it to edit or
          publish a new version.
        </p>
      </output>
    );
  }

  if (status === "paused") {
    return (
      <output className="flex items-start gap-2 border-b border-(--mq-warning-border) bg-(--mq-warning-bg) px-4 py-2.5 text-sm text-(--mq-warning-text) sm:px-6">
        <WarningIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <p>
          New contacts won’t enter, and waiting contacts stay paused until you
          resume. Any elapsed waits run once resumed.
        </p>
      </output>
    );
  }

  if (status === "draft" && stepsCount === 0) {
    return (
      <div className="border-b border-kumo-hairline bg-kumo-elevated px-4 py-2.5 text-sm text-kumo-subtle sm:px-6">
        Add at least one step before publishing this automation.
      </div>
    );
  }

  if (
    hasPublishedVersion &&
    hasUnpublishedChanges &&
    publishedVersionNumber !== undefined
  ) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-kumo-hairline bg-kumo-elevated px-4 py-2.5 text-sm sm:px-6">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex h-6 items-center rounded border border-dashed border-(--mq-logo-slot) bg-kumo-base px-2 text-xs font-medium text-kumo-strong">
            Draft changes
          </span>
          <p className="text-kumo-subtle">
            Active contacts finish on v{publishedVersionNumber}. Publishing
            starts new contacts on v{nextVersionNumber}.
          </p>
        </div>
        <BusyButton
          busy={discarding}
          busyLabel="Discarding…"
          onClick={onDiscardDraft}
          size="sm"
          type="button"
          variant="secondary"
        >
          Discard draft
        </BusyButton>
      </div>
    );
  }

  return null;
};

const DetailHeaderActions = ({
  duplicating,
  hasUnpublishedChanges,
  isDirty,
  moreMenuRef,
  nextVersionNumber,
  onArchiveOpen,
  onDeleteOpen,
  onDuplicate,
  onPause,
  onPublish,
  onRenameOpen,
  onResume,
  onSaveDraft,
  pausing,
  publishing,
  resuming,
  saving,
  status,
}: {
  readonly duplicating: boolean;
  readonly hasUnpublishedChanges: boolean;
  readonly isDirty: boolean;
  readonly moreMenuRef: React.RefObject<HTMLButtonElement | null>;
  readonly nextVersionNumber: number;
  readonly onArchiveOpen: () => void;
  readonly onDeleteOpen: () => void;
  readonly onDuplicate: () => void;
  readonly onPause: () => void;
  readonly onPublish: () => void;
  readonly onRenameOpen: () => void;
  readonly onResume: () => void;
  readonly onSaveDraft: () => void;
  readonly pausing: boolean;
  readonly publishing: boolean;
  readonly resuming: boolean;
  readonly saving: boolean;
  readonly status: Automation["status"];
}) => {
  const readOnly = status === "archived";

  return (
    <div className="flex flex-wrap items-center gap-2">
      {!readOnly && isDirty ? (
        <BusyButton
          busy={saving}
          busyLabel="Saving…"
          onClick={onSaveDraft}
          size="sm"
          type="button"
          variant="secondary"
        >
          Save draft
        </BusyButton>
      ) : null}

      {status === "active" ? (
        <>
          <BusyButton
            busy={pausing}
            busyLabel="Pausing…"
            className="hidden sm:inline-flex"
            onClick={onPause}
            size="sm"
            type="button"
            variant="secondary"
          >
            Pause
          </BusyButton>
          {hasUnpublishedChanges ? (
            <BusyButton
              busy={publishing || saving}
              busyLabel="Publishing…"
              onClick={onPublish}
              size="sm"
              type="button"
              variant="primary"
            >
              Publish v{nextVersionNumber}
            </BusyButton>
          ) : null}
        </>
      ) : null}

      {status === "paused" ? (
        <>
          {hasUnpublishedChanges ? (
            <BusyButton
              busy={publishing || saving}
              busyLabel="Publishing…"
              onClick={onPublish}
              size="sm"
              type="button"
              variant="secondary"
            >
              Publish v{nextVersionNumber}
            </BusyButton>
          ) : null}
          <BusyButton
            busy={resuming}
            busyLabel="Resuming…"
            onClick={onResume}
            size="sm"
            type="button"
            variant="primary"
          >
            Resume
          </BusyButton>
        </>
      ) : null}

      {status === "draft" ? (
        <BusyButton
          busy={publishing || saving}
          busyLabel="Publishing…"
          onClick={onPublish}
          size="sm"
          type="button"
          variant="primary"
        >
          Publish
        </BusyButton>
      ) : null}

      {status === "archived" ? (
        <BusyButton
          busy={duplicating}
          busyLabel="Duplicating…"
          onClick={onDuplicate}
          size="sm"
          type="button"
          variant="secondary"
        >
          <CopyIcon aria-hidden="true" className="size-4" />
          Duplicate
        </BusyButton>
      ) : null}

      {readOnly ? null : (
        <DropdownMenu>
          <DropdownMenu.Trigger
            className="mq-press inline-flex size-8.5 cursor-pointer items-center justify-center rounded-lg text-kumo-strong hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint"
            ref={moreMenuRef}
            render={
              <button aria-label="More automation actions" type="button" />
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
              Rename
            </DropdownMenu.Item>
            <DropdownMenu.Item icon={CopyIcon} onClick={onDuplicate}>
              Duplicate
            </DropdownMenu.Item>
            {status === "active" ? (
              <DropdownMenu.Item icon={PauseIcon} onClick={onPause}>
                Pause
              </DropdownMenu.Item>
            ) : null}
            {status === "paused" ? (
              <DropdownMenu.Item icon={PlayIcon} onClick={onResume}>
                Resume
              </DropdownMenu.Item>
            ) : null}
            <DropdownMenu.Separator />
            {status === "draft" ? (
              <DropdownMenu.Item
                icon={TrashIcon}
                onClick={onDeleteOpen}
                variant="danger"
              >
                Delete draft
              </DropdownMenu.Item>
            ) : (
              <DropdownMenu.Item
                icon={ArchiveIcon}
                onClick={onArchiveOpen}
                variant="danger"
              >
                Archive
              </DropdownMenu.Item>
            )}
          </DropdownMenu.Content>
        </DropdownMenu>
      )}
    </div>
  );
};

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

  const [draftName, setDraftName] = useState(automation.name);

  const [draftDefinition, setDraftDefinition] = useState<AutomationDefinition>(
    automation.draftDefinition
  );

  const [isDirty, setIsDirty] = useState(false);

  const [selectedTarget, setSelectedTarget] = useState<InspectorTarget | null>(
    null
  );

  const [validationIssues, setValidationIssues] = useState<
    readonly DraftValidationIssue[]
  >([]);

  const [inspectorError, setInspectorError] = useState<string | null>(null);
  const [discarding, setDiscarding] = useState(false);

  const [serverError, setServerError] = useState<ServerBannerError | null>(
    null
  );

  const nodeTriggerRef = useRef<HTMLElement | null>(null);
  const moreMenuRef = useRef<HTMLButtonElement>(null);

  const archiveDialog = useDialog();
  const deleteDialog = useDialog();
  const renameDialog = useDialog();
  const archiveFormId = useId();
  const deleteFormId = useId();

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
    () => isDirty || hasUnpublishedVersionChanges(automation, draftDefinition),
    [automation, draftDefinition, isDirty]
  );

  const nextVersionNumber = (publishedVersion?.versionNumber ?? 0) + 1;

  const clearErrors = () => {
    setValidationIssues([]);
    setServerError(null);
  };

  const applyDraftChange = (nextDefinition: AutomationDefinition) => {
    setDraftDefinition(nextDefinition);
    setIsDirty(true);
    clearErrors();
  };

  const handleInsertStep = (slot: InsertionSlot, kind: StepKind) => {
    if (readOnly) {
      return;
    }

    const newStep = createDefaultStep(kind, draftDefinition, slot, lookup);
    const nextDefinition = insertStepAtSlot(draftDefinition, slot, newStep);
    applyDraftChange(nextDefinition);
    setInspectorError(null);
    setSelectedTarget({ kind: "step", stepId: newStep.id });

    requestAnimationFrame(() => {
      const insertedButton = document.querySelector<HTMLElement>(
        `[data-step-id="${newStep.id}"]`
      );

      if (insertedButton !== null) {
        nodeTriggerRef.current = insertedButton;
      }
    });
  };

  const handleUpdateTrigger = (nextTrigger: AutomationTrigger) => {
    if (readOnly) {
      return;
    }

    applyDraftChange({
      ...draftDefinition,
      trigger: nextTrigger,
    });
  };

  const handleUpdateStep = (nextStep: AutomationStep) => {
    if (readOnly) {
      return;
    }

    applyDraftChange(updateStepInDefinition(draftDefinition, nextStep));
  };

  const handleDeleteStep = (stepId: StepId) => {
    if (readOnly) {
      return;
    }

    const nextDefinition = deleteStepFromDefinition(draftDefinition, stepId);
    applyDraftChange(nextDefinition);
    setInspectorError(null);
    setSelectedTarget(null);

    requestAnimationFrame(() => {
      const triggerButton = document.querySelector<HTMLElement>(
        "[data-trigger-node]"
      );

      triggerButton?.focus();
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
      const updated = await update.mutateAsync({
        definition: draftDefinition,
        name: draftName,
        providerConnectionId: automation.providerConnectionId,
      });

      setDraftName(updated.name);
      setDraftDefinition(updated.draftDefinition);
      setIsDirty(false);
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
      if (isDirty) {
        const saved = await update.mutateAsync({
          definition: draftDefinition,
          name: draftName,
          providerConnectionId: automation.providerConnectionId,
        });

        setDraftName(saved.name);
        setDraftDefinition(saved.draftDefinition);
        setIsDirty(false);
      }

      const published = await publish.mutateAsync();
      setDraftName(published.name);
      setDraftDefinition(published.draftDefinition);
      setIsDirty(false);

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

  const handleDiscardDraft = async () => {
    if (discarding || update.isPending) {
      return;
    }

    clearErrors();

    if (publishedVersion !== null) {
      const resetDef: AutomationDefinition = {
        entryStepId: publishedVersion.entryStepId,
        steps: publishedVersion.steps,
        trigger: publishedVersion.trigger,
      };

      setDiscarding(true);

      try {
        const updated = await update.mutateAsync({
          definition: resetDef,
          name: automation.name,
          providerConnectionId: automation.providerConnectionId,
        });

        setDraftName(updated.name);
        setDraftDefinition(updated.draftDefinition);
        setIsDirty(false);
        setInspectorError(null);
        setSelectedTarget(null);
        setDiscarding(false);
        toasts.add({ title: "Discarded draft changes" });
      } catch (error) {
        setDiscarding(false);

        if (error instanceof Error) {
          setServerError({
            message: automationErrorMessage(
              error,
              "Mailquilt couldn’t discard draft changes. Try again."
            ),
          });
        }
      }

      return;
    }

    setDraftDefinition(automation.draftDefinition);
    setDraftName(automation.name);
    setIsDirty(false);
    setInspectorError(null);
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
        providerConnectionId: automation.providerConnectionId,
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
          toasts.add({ title: `Duplicated as ${created.name}` });
          void navigate({
            params: { automationId: created.id },
            to: "/automations/$automationId",
          });
        },
      }
    );
  };

  const runsTotal = runsSummaryQuery.data?.total;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 border-b border-kumo-hairline bg-kumo-base px-4 py-4 sm:px-6">
        <div className="flex min-w-0 flex-col gap-1">
          <Breadcrumbs className="mq-crumbs" size="sm">
            <Breadcrumbs.Link href="/automations">Automations</Breadcrumbs.Link>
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
          <div
            aria-label="Automation views"
            className="mq-auto-tabs"
            role="tablist"
          >
            <button
              aria-selected={activeTab === "flow"}
              className="mq-auto-tab"
              onClick={() => onSearchChange({ tab: undefined })}
              role="tab"
              type="button"
            >
              Flow
            </button>
            <button
              aria-selected={activeTab === "runs"}
              className="mq-auto-tab"
              onClick={() => onSearchChange({ ...search, tab: "runs" })}
              role="tab"
              type="button"
            >
              <span>Runs</span>
              {runsTotal !== undefined && runsTotal > 0 ? (
                <span className="text-xs text-kumo-subtle tabular-nums">
                  {formatCount(runsTotal)}
                </span>
              ) : null}
            </button>
          </div>

          <DetailHeaderActions
            duplicating={duplicate.isPending}
            hasUnpublishedChanges={hasUnpublishedChanges}
            isDirty={isDirty}
            moreMenuRef={moreMenuRef}
            nextVersionNumber={nextVersionNumber}
            onArchiveOpen={() => archiveDialog.setOpen(true)}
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
            pausing={pause.isPending}
            publishing={publish.isPending}
            resuming={resume.isPending}
            saving={update.isPending}
            status={automation.status}
          />
        </div>
      </header>

      <DetailSubbar
        activeTab={activeTab}
        discarding={discarding}
        hasPublishedVersion={hasPublishedVersion}
        hasUnpublishedChanges={hasUnpublishedChanges}
        nextVersionNumber={nextVersionNumber}
        onDiscardDraft={() => {
          void handleDiscardDraft();
        }}
        onSelectStep={(stepId) => setSelectedTarget({ kind: "step", stepId })}
        publishedVersionNumber={publishedVersion?.versionNumber}
        serverError={serverError}
        status={automation.status}
        stepsCount={draftDefinition.steps.length}
        validationIssues={validationIssues}
      />

      {activeTab === "flow" ? (
        <div
          className="mq-auto-workspace"
          data-inspector={selectedTarget === null ? "closed" : "open"}
        >
          <FlowchartCanvas
            definition={draftDefinition}
            issues={validationIssues}
            lookup={lookup}
            onInsertStep={handleInsertStep}
            onSelectTarget={(target, triggerEl) => {
              nodeTriggerRef.current = triggerEl;
              setSelectedTarget(target);
            }}
            readOnly={readOnly}
            selectedTarget={selectedTarget}
            status={automation.status}
            stepCounts={stepCountsQuery.data ?? []}
            totalRuns={runsTotal}
          />

          {selectedTarget === null ? null : (
            <StepInspector
              definition={draftDefinition}
              lookup={lookup}
              onClose={() => {
                setInspectorError(null);
                setSelectedTarget(null);
              }}
              onDeleteStep={handleDeleteStep}
              onUpdateStep={handleUpdateStep}
              onUpdateTrigger={handleUpdateTrigger}
              onValidationErrorChange={setInspectorError}
              organization={organization}
              readOnly={readOnly}
              returnFocusRef={nodeTriggerRef}
              suppressEscape={
                renameDialog.open || archiveDialog.open || deleteDialog.open
              }
              target={selectedTarget}
            />
          )}
        </div>
      ) : (
        <AutomationRunsView
          automation={automation}
          lookup={lookup}
          onBackToFlow={() => onSearchChange({ tab: undefined })}
          onSearchChange={onSearchChange}
          organization={organization}
          search={search}
        />
      )}

      <RenameDialog
        currentName={draftName}
        finalFocus={moreMenuRef}
        key={renameDialog.key}
        onExited={renameDialog.handleExited}
        onOpenChange={renameDialog.handleOpenChange}
        onRename={(nextName) => {
          setDraftName(nextName);
          setIsDirty(true);
        }}
        open={renameDialog.open}
      />

      <ActionDialog
        actionLabel="Archive automation"
        busy={archive.isPending}
        description={`Archiving stops new contacts from entering "${draftName}" and exits waiting runs. Completed run history stays available, and the flow becomes read-only.`}
        destructive
        finalFocus={moreMenuRef}
        formId={archiveFormId}
        key={archiveDialog.key}
        onExited={archiveDialog.handleExited}
        onOpenChange={archiveDialog.handleOpenChange}
        open={archiveDialog.open}
        title="Archive automation"
      >
        <form
          className="flex flex-col gap-3"
          id={archiveFormId}
          onSubmit={(event) => {
            event.preventDefault();

            if (archive.isPending) {
              return;
            }

            archive.mutate(automation.id, {
              onSuccess: () => {
                setSelectedTarget(null);
                toasts.add({ title: `Archived ${draftName}` });
                archiveDialog.setOpen(false);
              },
            });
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
        description={`Delete draft "${draftName}" permanently? This cannot be undone.`}
        destructive
        finalFocus={moreMenuRef}
        formId={deleteFormId}
        key={deleteDialog.key}
        onExited={deleteDialog.handleExited}
        onOpenChange={deleteDialog.handleOpenChange}
        open={deleteDialog.open}
        title="Delete draft automation"
      >
        <form
          className="flex flex-col gap-3"
          id={deleteFormId}
          onSubmit={(event) => {
            event.preventDefault();

            if (remove.isPending) {
              return;
            }

            remove.mutate(automation.id, {
              onSuccess: () => {
                toasts.add({ title: `Deleted ${draftName}` });
                deleteDialog.setOpen(false);
                void navigate({ to: "/automations" });
              },
            });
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
    return <PageAreaLoading label="Loading automation" />;
  }

  if (failedWithoutRealData(automationQuery)) {
    return (
      <PageFrame>
        <TableRegion bordered label="Automation">
          <LoadFailed
            onRetry={() => {
              void automationQuery.refetch();
            }}
            retrying={automationQuery.isFetching}
            title="This automation didn’t load"
          />
        </TableRegion>
      </PageFrame>
    );
  }

  const automation = automationQuery.data;

  if (automation === null || automation === undefined) {
    return (
      <PageFrame>
        <TableRegion bordered label="Automation">
          <EmptyState
            actions={
              <Link
                className="inline-flex h-9 items-center justify-center rounded-lg bg-kumo-brand px-3.5 text-sm font-medium text-kumo-inverse"
                to="/automations"
              >
                Back to automations
              </Link>
            }
            description="This automation may have been deleted or belongs to a different organization."
            title="Automation not found"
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
