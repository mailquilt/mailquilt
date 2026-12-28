import { Switch, Textarea } from "@cloudflare/kumo";
import { EventProperties } from "@repo/domain";
import type {
  Automation,
  AutomationSimulationOutcomeSchema,
  AutomationSimulationResult,
  Organization,
} from "@repo/domain";
import { Option, Predicate, Schema } from "effect";
import { useId, useMemo, useRef, useState } from "react";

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
import { hasUnpublishedVersionChanges } from "./automation-dag.ts";
import { RunStepStatusBlock } from "./automation-status.tsx";
import {
  automationErrorMessage,
  useSimulateAutomation,
} from "./automations-api.ts";

type SimulationVersion = "draft" | "live";

type SimulationOutcome = typeof AutomationSimulationOutcomeSchema.Type;

const decodeEventProperties = Schema.decodeUnknownOption(EventProperties);

interface SampleEventPropertiesResult {
  readonly error: string | undefined;
  readonly value: typeof EventProperties.Type | undefined;
}

const parseSampleEventProperties = (raw: string) => {
  const trimmed = raw.trim();

  if (trimmed === "") {
    return {
      error: undefined,
      value: undefined,
    } satisfies SampleEventPropertiesResult;
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return {
      error: 'Enter a valid JSON object, such as {"order_id": "ORD-42"}.',
      value: undefined,
    } satisfies SampleEventPropertiesResult;
  }

  if (!Predicate.isObject(parsed) || Array.isArray(parsed)) {
    return {
      error: "Event properties must be a JSON object.",
      value: undefined,
    } satisfies SampleEventPropertiesResult;
  }

  const decoded = decodeEventProperties(parsed);

  if (Option.isNone(decoded)) {
    return {
      error:
        "Use valid event property keys and scalar values (strings, numbers, booleans, or null).",
      value: undefined,
    } satisfies SampleEventPropertiesResult;
  }

  return {
    error: undefined,
    value: decoded.value,
  } satisfies SampleEventPropertiesResult;
};

const OUTCOME_LABELS: Record<SimulationOutcome, string> = {
  enters: "Enters",
  exits: "Exits",
  "goal-met": "Goal met",
  matched: "Matched",
  "no-branch": "No branch",
  "path-a": "Path A",
  "path-b": "Path B",
  skipped: "Skipped",
  stopped: "Stopped",
  "timed-out": "Timed out",
  waiting: "Waiting",
  "would-apply": "Would apply",
  "would-send": "Would send",
  "yes-branch": "Yes branch",
};

const stepBlockStatus = (outcome: SimulationOutcome) => {
  if (outcome === "stopped") {
    return "failed" as const;
  }

  if (outcome === "waiting" || outcome === "timed-out") {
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
      <div className="rounded-lg border border-kumo-hairline bg-kumo-recessed px-3.5 py-2.5 text-xs text-kumo-subtle">
        <p>
          Read-only trace against{" "}
          <span className="font-medium break-words text-kumo-strong">
            <Breakable value={result.contactEmail} />
          </span>
        </p>
        {statusNote === null ? null : (
          <p className="mt-1 font-medium text-kumo-danger">{statusNote}</p>
        )}
        {result.goalSummary === null ||
        result.goalSummary === undefined ? null : (
          <p className="mt-1 text-kumo-subtle">
            <span className="font-medium text-kumo-strong">Goal:</span>{" "}
            {result.goalSummary}
          </p>
        )}
      </div>

      {result.steps.length === 0 ? (
        <p className="py-2 text-sm text-kumo-subtle">
          {result.stopReason ?? "No steps to simulate for this version."}
        </p>
      ) : (
        <ol className="m-0 max-h-72 list-none overflow-y-auto overscroll-contain p-0 pr-1">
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
                  {step.emailPreview === null ||
                  step.emailPreview === undefined ? null : (
                    <div className="mt-2 rounded-lg border border-kumo-hairline bg-kumo-elevated px-3 py-2 text-xs">
                      <p className="font-medium break-words text-kumo-strong">
                        Subject: {step.emailPreview.subject}
                      </p>
                      {step.emailPreview.preheader === null ? null : (
                        <p className="mt-0.5 break-words text-kumo-subtle">
                          Preheader: {step.emailPreview.preheader}
                        </p>
                      )}
                      {step.emailPreview.text === "" ? null : (
                        <p className="mt-1 line-clamp-3 break-words text-kumo-subtle">
                          {step.emailPreview.text}
                        </p>
                      )}
                    </div>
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
  eventPropsInvalid,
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
  readonly eventPropsInvalid: boolean;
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
      <div className="rounded-lg border border-dashed border-kumo-line bg-kumo-recessed px-4 py-6 text-center text-sm text-kumo-subtle">
        Choose a contact above to trace how they would move through{" "}
        {versionLabel} right now. Nothing is sent or changed.
      </div>
    );
  }

  if (eventPropsInvalid) {
    return (
      <div className="rounded-lg border border-dashed border-kumo-line bg-kumo-recessed px-4 py-6 text-center text-sm text-kumo-subtle">
        Fix the sample event properties JSON above to run the simulation.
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

const SimulationV2Options = ({
  eventPropsError,
  eventPropsRaw,
  goalEventMet,
  hasGoal,
  hasWaitForEvent,
  onEventPropsChange,
  onGoalEventMetChange,
  onWaitForEventOutcomeChange,
  showEventPropsInput,
  waitForEventOutcome,
}: {
  readonly eventPropsError: string | undefined;
  readonly eventPropsRaw: string;
  readonly goalEventMet: boolean;
  readonly hasGoal: boolean;
  readonly hasWaitForEvent: boolean;
  readonly onEventPropsChange: (raw: string) => void;
  readonly onGoalEventMetChange: (next: boolean) => void;
  readonly onWaitForEventOutcomeChange: (next: "matched" | "timeout") => void;
  readonly showEventPropsInput: boolean;
  readonly waitForEventOutcome: "matched" | "timeout";
}) => {
  const eventPropsId = useId();
  const eventPropsLabelId = useId();
  const eventPropsErrorId = useId();
  const goalSwitchId = useId();

  const handleWaitOutcomeKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    defaultNext: "matched" | "timeout"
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

    let nextOutcome: "matched" | "timeout" = defaultNext;

    if (event.key === "Home") {
      nextOutcome = "timeout";
    } else if (event.key === "End") {
      nextOutcome = "matched";
    }

    onWaitForEventOutcomeChange(nextOutcome);
    tabs[nextOutcome === "timeout" ? 0 : 1]?.focus();
  };

  return (
    <>
      {hasWaitForEvent || hasGoal ? (
        <div className="divide-y divide-kumo-hairline rounded-lg border border-kumo-hairline bg-kumo-recessed">
          {hasWaitForEvent ? (
            <div className="flex flex-col gap-2 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
              <span className="text-sm font-medium text-kumo-strong">
                Wait for event
              </span>
              <div
                aria-label="Simulated wait for event path"
                className="mq-auto-tabs h-8 max-sm:grid max-sm:h-11 max-sm:w-full max-sm:grid-cols-2 pointer-coarse:h-11"
                role="tablist"
              >
                <button
                  aria-selected={waitForEventOutcome === "timeout"}
                  className="mq-auto-tab h-full! max-sm:w-full max-sm:justify-center"
                  onClick={() => onWaitForEventOutcomeChange("timeout")}
                  onKeyDown={(event) =>
                    handleWaitOutcomeKeyDown(event, "matched")
                  }
                  role="tab"
                  tabIndex={waitForEventOutcome === "timeout" ? 0 : -1}
                  type="button"
                >
                  Timed out
                </button>
                <button
                  aria-selected={waitForEventOutcome === "matched"}
                  className="mq-auto-tab h-full! max-sm:w-full max-sm:justify-center"
                  onClick={() => onWaitForEventOutcomeChange("matched")}
                  onKeyDown={(event) =>
                    handleWaitOutcomeKeyDown(event, "timeout")
                  }
                  role="tab"
                  tabIndex={waitForEventOutcome === "matched" ? 0 : -1}
                  type="button"
                >
                  Matched
                </button>
              </div>
            </div>
          ) : null}

          {hasGoal ? (
            <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
              <label
                className="cursor-pointer text-sm font-medium text-kumo-strong select-none"
                htmlFor={goalSwitchId}
              >
                Simulate goal event occurring
              </label>
              <Switch
                aria-label="Simulate goal event occurring"
                checked={goalEventMet}
                id={goalSwitchId}
                onCheckedChange={onGoalEventMetChange}
              />
            </div>
          ) : null}
        </div>
      ) : null}

      {showEventPropsInput ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-baseline justify-between gap-2">
            <label
              className="text-base font-medium text-kumo-default"
              htmlFor={eventPropsId}
              id={eventPropsLabelId}
            >
              Sample event properties
            </label>
            <span className="text-xs text-kumo-subtle">Optional JSON</span>
          </div>
          <Textarea
            aria-describedby={
              eventPropsError === undefined ? undefined : eventPropsErrorId
            }
            aria-invalid={eventPropsError !== undefined || undefined}
            aria-labelledby={eventPropsLabelId}
            className={`max-h-36 w-full resize-y font-mono text-sm max-sm:text-lg pointer-coarse:text-lg ${
              eventPropsError === undefined ? "" : "!ring-kumo-danger"
            }`}
            id={eventPropsId}
            onChange={(event) => onEventPropsChange(event.target.value)}
            placeholder='{"order_id": "ORD-42", "plan": "Pro"}'
            rows={2}
            spellCheck={false}
            value={eventPropsRaw}
          />
          {eventPropsError === undefined ? (
            <p className="text-xs text-kumo-subtle">
              Used to render{" "}
              <code className="mq-inline-mono">{"{{ event.* }}"}</code> merge
              tags and evaluate event property branches.
            </p>
          ) : (
            <p
              className="text-xs text-kumo-danger"
              id={eventPropsErrorId}
              role="alert"
            >
              {eventPropsError}
            </p>
          )}
        </div>
      ) : null}
    </>
  );
};

const usesEventMergeTags = (steps: Automation["draftDefinition"]["steps"]) =>
  steps.some(
    (step) =>
      step.kind === "send" &&
      (step.subject.includes("event.") ||
        (step.preheader ?? "").includes("event.") ||
        step.html.includes("event.") ||
        (step.markdown ?? "").includes("event.") ||
        (step.text ?? "").includes("event."))
  );

const SimulationVersionTabs = ({
  effectiveVersion,
  nextVersionNumber,
  onVersionChange,
  publishedVersionNumber,
}: {
  readonly effectiveVersion: SimulationVersion;
  readonly nextVersionNumber: number;
  readonly onVersionChange: (next: SimulationVersion) => void;
  readonly publishedVersionNumber: number;
}) => {
  const handleKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    defaultNext: SimulationVersion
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

    let nextVersion: SimulationVersion = defaultNext;

    if (event.key === "Home") {
      nextVersion = "draft";
    } else if (event.key === "End") {
      nextVersion = "live";
    }

    onVersionChange(nextVersion);
    tabs[nextVersion === "draft" ? 0 : 1]?.focus();
  };

  return (
    <div className="flex shrink-0 flex-col gap-2">
      <span className="text-base font-medium text-kumo-default">Version</span>
      <div
        aria-label="Simulation version"
        className="mq-auto-tabs h-9 max-sm:grid max-sm:h-11 max-sm:w-full max-sm:grid-cols-2 pointer-coarse:h-11"
        role="tablist"
      >
        <button
          aria-selected={effectiveVersion === "draft"}
          className="mq-auto-tab h-full! max-sm:w-full max-sm:justify-center"
          onClick={() => onVersionChange("draft")}
          onKeyDown={(event) => handleKeyDown(event, "live")}
          role="tab"
          tabIndex={effectiveVersion === "draft" ? 0 : -1}
          type="button"
        >
          Draft (v{nextVersionNumber})
        </button>
        <button
          aria-selected={effectiveVersion === "live"}
          className="mq-auto-tab h-full! max-sm:w-full max-sm:justify-center"
          onClick={() => onVersionChange("live")}
          onKeyDown={(event) => handleKeyDown(event, "draft")}
          role="tab"
          tabIndex={effectiveVersion === "live" ? 0 : -1}
          type="button"
        >
          Live (v{publishedVersionNumber})
        </button>
      </div>
    </div>
  );
};

const resolveSimulationView = (
  automation: Automation,
  version: SimulationVersion
) => {
  const publishedVersionNumber =
    automation.publishedVersion?.versionNumber ?? null;

  const hasPublishedVersion = publishedVersionNumber !== null;

  const hasDistinctSavedDraft = hasUnpublishedVersionChanges(
    automation,
    automation.draftDefinition
  );

  const showVersionTabs = hasPublishedVersion && hasDistinctSavedDraft;
  const nextVersionNumber = (publishedVersionNumber ?? 0) + 1;

  let effectiveVersion: SimulationVersion;

  if (!hasPublishedVersion) {
    effectiveVersion = "draft";
  } else if (hasDistinctSavedDraft) {
    effectiveVersion = version;
  } else {
    effectiveVersion = "live";
  }

  const activeDefinition =
    effectiveVersion === "live" && automation.publishedVersion !== null
      ? {
          goal: automation.publishedVersion.goal ?? null,
          steps: automation.publishedVersion.steps,
          trigger: automation.publishedVersion.trigger,
        }
      : {
          goal: automation.draftDefinition.goal ?? null,
          steps: automation.draftDefinition.steps,
          trigger: automation.draftDefinition.trigger,
        };

  const hasGoal =
    activeDefinition.goal !== null &&
    activeDefinition.goal.conditions.length > 0;

  const hasWaitForEvent = activeDefinition.steps.some(
    (step) => step.kind === "wait_for_event"
  );

  const hasEventPropertyBranch = activeDefinition.steps.some(
    (step) => step.kind === "branch" && step.condition.kind === "event_property"
  );

  const showEventPropsInput =
    activeDefinition.trigger.kind === "event_recorded" ||
    hasGoal ||
    hasWaitForEvent ||
    hasEventPropertyBranch ||
    usesEventMergeTags(activeDefinition.steps);

  const versionLabel =
    effectiveVersion === "live" && publishedVersionNumber !== null
      ? `live v${publishedVersionNumber}`
      : `draft v${nextVersionNumber}`;

  return {
    effectiveVersion,
    hasDistinctSavedDraft,
    hasGoal,
    hasWaitForEvent,
    nextVersionNumber,
    publishedVersionNumber,
    showEventPropsInput,
    showVersionTabs,
    versionLabel,
  };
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
  const [eventPropsRaw, setEventPropsRaw] = useState("");
  const [goalEventMet, setGoalEventMet] = useState(false);

  const [waitForEventOutcome, setWaitForEventOutcome] = useState<
    "matched" | "timeout"
  >("timeout");

  const resultRegionRef = useRef<HTMLDivElement>(null);

  const {
    effectiveVersion,
    hasDistinctSavedDraft,
    hasGoal,
    hasWaitForEvent,
    nextVersionNumber,
    publishedVersionNumber,
    showEventPropsInput,
    showVersionTabs,
    versionLabel,
  } = resolveSimulationView(automation, version);

  const parsedEventProps = useMemo(
    () => parseSampleEventProperties(eventPropsRaw),
    [eventPropsRaw]
  );

  const { selectedContact } = picker;

  const simulationQuery = useSimulateAutomation(
    organization.id,
    automation.id,
    selectedContact?.id,
    effectiveVersion,
    open && parsedEventProps.error === undefined,
    {
      eventProperties: parsedEventProps.value,
      goalEventMet: hasGoal ? goalEventMet : undefined,
      waitForEventOutcome: hasWaitForEvent ? waitForEventOutcome : undefined,
    }
  );

  const isLoading =
    selectedContact !== undefined && loadingFirstTime(simulationQuery);

  const isError =
    selectedContact !== undefined && failedWithoutRealData(simulationQuery);

  const showUnsavedNote =
    isDirty && (effectiveVersion === "draft" || !hasDistinctSavedDraft);

  const unsavedNoteCopy =
    effectiveVersion === "draft"
      ? "Simulates the last saved draft. Save draft first to include unsaved edits."
      : `Simulates ${versionLabel}. Save draft first to include unsaved edits.`;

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
        <div className="flex flex-col gap-3.5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
            <div
              className="flex min-w-0 flex-1 flex-col gap-1.5 outline-none"
              tabIndex={-1}
            >
              <ContactPickerSelect
                className="h-9 w-full max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
                label="Contact"
                picker={picker}
                sampleLabel="Choose a contact…"
                searchLabel="Find contact by email"
              />
              <ContactPickerStatus picker={picker} />
            </div>

            {showVersionTabs && publishedVersionNumber !== null ? (
              <SimulationVersionTabs
                effectiveVersion={effectiveVersion}
                nextVersionNumber={nextVersionNumber}
                onVersionChange={setVersion}
                publishedVersionNumber={publishedVersionNumber}
              />
            ) : null}
          </div>

          <SimulationV2Options
            eventPropsError={parsedEventProps.error}
            eventPropsRaw={eventPropsRaw}
            goalEventMet={goalEventMet}
            hasGoal={hasGoal}
            hasWaitForEvent={hasWaitForEvent}
            onEventPropsChange={setEventPropsRaw}
            onGoalEventMetChange={setGoalEventMet}
            onWaitForEventOutcomeChange={setWaitForEventOutcome}
            showEventPropsInput={showEventPropsInput}
            waitForEventOutcome={waitForEventOutcome}
          />

          {showUnsavedNote ? (
            <p className="rounded-lg border border-kumo-hairline bg-kumo-recessed px-3 py-2 text-xs text-kumo-subtle">
              {unsavedNoteCopy}
            </p>
          ) : null}
        </div>

        <div
          className="border-t border-kumo-hairline pt-4 outline-none"
          ref={resultRegionRef}
          tabIndex={-1}
        >
          <SimulationBody
            error={
              simulationQuery.error instanceof Error
                ? simulationQuery.error
                : null
            }
            eventPropsInvalid={parsedEventProps.error !== undefined}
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
