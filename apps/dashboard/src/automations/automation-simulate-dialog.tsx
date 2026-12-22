import type {
  Automation,
  AutomationSimulationOutcomeSchema,
  AutomationSimulationResult,
  Organization,
} from "@repo/domain";
import { useRef, useState } from "react";

import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { SUPPRESSION_REASON_LABELS } from "../audience/subscription-status.tsx";
import { useContactPicker } from "../campaigns/campaign-contact-picker.ts";
import {
  ContactPickerSelect,
  ContactPickerStatus,
} from "../campaigns/contact-picker.tsx";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { Breakable } from "../layout/breakable.tsx";
import { LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import { RunStepStatusBlock } from "./automation-status.tsx";
import {
  automationErrorMessage,
  useSimulateAutomation,
} from "./automations-api.ts";

type SimulationVersion = "draft" | "live";

type SimulationOutcome = typeof AutomationSimulationOutcomeSchema.Type;

const OUTCOME_LABELS: Record<SimulationOutcome, string> = {
  enters: "Enters",
  exits: "Exits",
  "no-branch": "No branch",
  skipped: "Skipped",
  stopped: "Stopped",
  waiting: "Waiting",
  "would-apply": "Would apply",
  "would-send": "Would send",
  "yes-branch": "Yes branch",
};

const stepBlockStatus = (outcome: SimulationOutcome) => {
  if (outcome === "stopped") {
    return "failed" as const;
  }

  if (outcome === "waiting") {
    return "waiting" as const;
  }

  if (outcome === "skipped") {
    return "skipped" as const;
  }

  return "completed" as const;
};

const suppressionSummary = (result: AutomationSimulationResult) => {
  const parts: string[] = [];

  if (result.suppressedReason !== null) {
    parts.push(
      `Suppressed (${SUPPRESSION_REASON_LABELS[result.suppressedReason]})`
    );
  }

  if (result.optedOut) {
    parts.push("Opted out");
  }

  return parts.length === 0 ? null : parts.join(", ");
};

const SimulationTrace = ({
  result,
}: {
  readonly result: AutomationSimulationResult;
}) => {
  const statusNote = suppressionSummary(result);

  return (
    <div className="flex flex-col gap-3.5">
      <div className="border-b border-kumo-hairline pb-2.5 text-xs text-kumo-subtle">
        <p>
          Read-only trace against{" "}
          <span className="font-medium break-words text-kumo-strong">
            <Breakable value={result.contactEmail} />
          </span>
        </p>
        {statusNote === null ? null : (
          <p className="mt-1 font-medium text-kumo-danger">{statusNote}</p>
        )}
      </div>

      {result.steps.length === 0 ? (
        <p className="py-2 text-sm text-kumo-subtle">
          {result.stopReason ?? "No steps to simulate for this version."}
        </p>
      ) : (
        <ol className="m-0 list-none p-0">
          {result.steps.map((step, index) => {
            const isLast = index === result.steps.length - 1;
            const isStopped = step.outcome === "stopped";

            return (
              <li
                className={`grid grid-cols-[18px_minmax(0,1fr)] gap-3 ${isLast ? "" : "pb-4"}`}
                key={`${step.stepId ?? step.kind}:${index}`}
              >
                <div className="flex flex-col items-center">
                  <div className="flex h-lh items-center text-sm">
                    <RunStepStatusBlock
                      status={stepBlockStatus(step.outcome)}
                    />
                  </div>
                  {isLast ? null : <div className="mq-history-seam" />}
                </div>

                <div className="min-w-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                    <p className="text-sm leading-snug font-medium break-words text-kumo-strong">
                      {step.title}
                    </p>
                    <span
                      className={`shrink-0 text-xs ${
                        isStopped
                          ? "font-medium text-kumo-danger"
                          : "text-kumo-subtle"
                      }`}
                    >
                      {OUTCOME_LABELS[step.outcome]}
                    </span>
                  </div>
                  {step.detail === "" ? null : (
                    <p className="mt-0.5 text-xs leading-relaxed break-words text-kumo-subtle">
                      {step.detail}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
};

const SimulationBody = ({
  error,
  hasContact,
  isError,
  isFetching,
  isLoading,
  onRetry,
  result,
  resultRegionRef,
  versionLabel,
}: {
  readonly error: Error | null;
  readonly hasContact: boolean;
  readonly isError: boolean;
  readonly isFetching: boolean;
  readonly isLoading: boolean;
  readonly onRetry: () => void;
  readonly result: AutomationSimulationResult | undefined;
  readonly resultRegionRef: React.RefObject<HTMLDivElement | null>;
  readonly versionLabel: string;
}) => {
  if (!hasContact) {
    return (
      <div className="rounded-lg border border-dashed border-kumo-line bg-kumo-elevated px-4 py-6 text-center text-sm text-kumo-subtle">
        Choose a contact above to trace how they would move through{" "}
        {versionLabel} right now. Nothing is sent or changed.
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center py-8">
        <PatchLoader />
        <span className="sr-only">Running simulation</span>
      </div>
    );
  }

  if (isError) {
    return (
      <LoadFailed
        description={
          error === null
            ? undefined
            : automationErrorMessage(
                error,
                "Mailquilt couldn’t run this simulation. Check your connection, then try again."
              )
        }
        onRetry={onRetry}
        restoreFocusTo={resultRegionRef}
        retrying={isFetching}
        title="Simulation didn’t run"
      />
    );
  }

  if (result === undefined) {
    return null;
  }

  return <SimulationTrace result={result} />;
};

/**
 * Single-close dialog that runs a read-only dry-run simulation of an
 * Automation against one Contact, tracing each step without sending email or
 * recording a run. Give it `useDialog`'s `key` and `handleExited` so each
 * opening starts fresh.
 */
export const AutomationSimulateDialog = ({
  automation,
  finalFocus,
  isDirty,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  readonly automation: Automation;
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly isDirty: boolean;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
}) => {
  const picker = useContactPicker(organization.id, open);
  const [version, setVersion] = useState<SimulationVersion>("draft");
  const resultRegionRef = useRef<HTMLDivElement>(null);

  const publishedVersionNumber =
    automation.publishedVersion?.versionNumber ?? null;

  const hasPublishedVersion = publishedVersionNumber !== null;
  const nextVersionNumber = (publishedVersionNumber ?? 0) + 1;

  const effectiveVersion: SimulationVersion = hasPublishedVersion
    ? version
    : "draft";

  const versionLabel =
    effectiveVersion === "live" && publishedVersionNumber !== null
      ? `live v${publishedVersionNumber}`
      : `draft v${nextVersionNumber}`;

  const { selectedContact } = picker;

  const simulationQuery = useSimulateAutomation(
    organization.id,
    automation.id,
    selectedContact?.id,
    effectiveVersion,
    open
  );

  const isLoading =
    selectedContact !== undefined && loadingFirstTime(simulationQuery);

  const isError =
    selectedContact !== undefined && failedWithoutRealData(simulationQuery);

  const showUnsavedNote = isDirty && effectiveVersion === "draft";

  return (
    <ActionDialog
      busy={false}
      description="Preview the path without sending email or recording a run."
      dismissLabel="Done"
      finalFocus={finalFocus}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Simulate with a contact"
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div
            className="flex min-w-0 flex-1 flex-col gap-1.5 outline-none"
            tabIndex={-1}
          >
            <ContactPickerSelect
              className="w-full max-sm:h-11 pointer-coarse:h-11"
              label="Contact"
              picker={picker}
              sampleLabel="Choose a contact…"
              searchLabel="Find contact by email"
            />
            <ContactPickerStatus picker={picker} />
          </div>

          {hasPublishedVersion ? (
            <div className="flex shrink-0 flex-col gap-1.5">
              <span className="text-base font-medium text-kumo-strong">
                Version
              </span>
              <div
                aria-label="Simulation version"
                className="mq-auto-tabs h-9"
                role="tablist"
              >
                <button
                  aria-selected={effectiveVersion === "draft"}
                  className="mq-auto-tab h-full!"
                  onClick={() => setVersion("draft")}
                  onKeyDown={(event) => {
                    if (
                      event.key !== "ArrowLeft" &&
                      event.key !== "ArrowRight" &&
                      event.key !== "Home" &&
                      event.key !== "End"
                    ) {
                      return;
                    }

                    event.preventDefault();

                    const tablist =
                      event.currentTarget.closest('[role="tablist"]');

                    const tabs = [
                      ...(tablist?.querySelectorAll<HTMLButtonElement>(
                        '[role="tab"]'
                      ) ?? []),
                    ];

                    const nextVersion = event.key === "Home" ? "draft" : "live";

                    setVersion(nextVersion);
                    tabs[nextVersion === "draft" ? 0 : 1]?.focus();
                  }}
                  role="tab"
                  tabIndex={effectiveVersion === "draft" ? 0 : -1}
                  type="button"
                >
                  Draft (v{nextVersionNumber})
                </button>
                <button
                  aria-selected={effectiveVersion === "live"}
                  className="mq-auto-tab h-full!"
                  onClick={() => setVersion("live")}
                  onKeyDown={(event) => {
                    if (
                      event.key !== "ArrowLeft" &&
                      event.key !== "ArrowRight" &&
                      event.key !== "Home" &&
                      event.key !== "End"
                    ) {
                      return;
                    }

                    event.preventDefault();

                    const tablist =
                      event.currentTarget.closest('[role="tablist"]');

                    const tabs = [
                      ...(tablist?.querySelectorAll<HTMLButtonElement>(
                        '[role="tab"]'
                      ) ?? []),
                    ];

                    const nextVersion = event.key === "End" ? "live" : "draft";

                    setVersion(nextVersion);
                    tabs[nextVersion === "draft" ? 0 : 1]?.focus();
                  }}
                  role="tab"
                  tabIndex={effectiveVersion === "live" ? 0 : -1}
                  type="button"
                >
                  Live (v{publishedVersionNumber})
                </button>
              </div>
            </div>
          ) : null}
        </div>

        {showUnsavedNote ? (
          <p className="text-xs text-kumo-subtle">
            Simulates the last saved draft. Save draft first to include unsaved
            edits.
          </p>
        ) : null}

        <div className="outline-none" ref={resultRegionRef} tabIndex={-1}>
          <SimulationBody
            error={
              simulationQuery.error instanceof Error
                ? simulationQuery.error
                : null
            }
            hasContact={selectedContact !== undefined}
            isError={isError}
            isFetching={simulationQuery.isFetching}
            isLoading={isLoading}
            onRetry={() => {
              void simulationQuery.refetch();
            }}
            result={simulationQuery.data}
            resultRegionRef={resultRegionRef}
            versionLabel={versionLabel}
          />
        </div>
      </div>
    </ActionDialog>
  );
};
