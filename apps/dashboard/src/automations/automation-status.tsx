import type {
  AutomationRunExitReason,
  AutomationRunStatus,
  AutomationRunStepStatus,
  AutomationSummary,
} from "@repo/domain";

import { QuiltStatusBlock } from "../brand/quilt-block.tsx";
import { useT } from "../i18n/i18n-context.tsx";

export type AutomationStatus = AutomationSummary["status"];

const AUTOMATION_STATUS_KEYS = {
  active: "automationsStatusActive",
  archived: "automationsStatusArchived",
  draft: "automationsStatusDraft",
  paused: "automationsStatusPaused",
} as const satisfies Record<AutomationStatus, string>;

const RUN_STATUS_KEYS = {
  completed: "automationsRunStatusCompleted",
  exited: "automationsRunStatusExited",
  failed: "automationsRunStatusFailed",
  paused: "automationsRunStatusPaused",
  running: "automationsRunStatusRunning",
  waiting: "automationsRunStatusWaiting",
} as const satisfies Record<AutomationRunStatus, string>;

const DashedSlot = ({ children }: { readonly children?: React.ReactNode }) => (
  <svg
    aria-hidden="true"
    className="size-3 shrink-0"
    focusable="false"
    viewBox="0 0 12 12"
  >
    <rect
      className="stroke-(--mq-logo-slot)"
      fill="none"
      height="10.5"
      rx="2"
      strokeDasharray="2.25 1.5"
      strokeWidth="1.5"
      width="10.5"
      x="0.75"
      y="0.75"
    />
    {children}
  </svg>
);

const CompletedCheckBlock = () => (
  <svg
    aria-hidden="true"
    className="size-3 shrink-0"
    focusable="false"
    viewBox="0 0 12 12"
  >
    <rect
      className="fill-(--mq-block-ink)"
      height="12"
      rx="2.5"
      width="12"
      x="0"
      y="0"
    />
    <path
      className="stroke-(--text-color-kumo-inverse)"
      d="M3.2 6.2L5.2 8.2L8.9 4.1"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.6"
    />
  </svg>
);

const PausedBlock = () => (
  <DashedSlot>
    <rect
      className="fill-(--mq-warn)"
      height="5"
      rx="1"
      width="5"
      x="3.5"
      y="3.5"
    />
  </DashedSlot>
);

const WaitingBlock = () => (
  <DashedSlot>
    <rect
      className="fill-(--mq-block-ink)"
      height="5"
      rx="1"
      width="5"
      x="3.5"
      y="3.5"
    />
  </DashedSlot>
);

const ExitedBlock = () => (
  <DashedSlot>
    <path
      className="fill-(--mq-block-ink)"
      d="M2 0h4v12H2A2 2 0 0 1 0 10V2A2 2 0 0 1 2 0Z"
    />
  </DashedSlot>
);

const AutomationStatusBlock = ({
  status,
}: {
  readonly status: AutomationStatus;
}) => {
  if (status === "draft") {
    return <QuiltStatusBlock tone="slot" />;
  }

  if (status === "paused") {
    return <PausedBlock />;
  }

  if (status === "archived") {
    return <QuiltStatusBlock tone="pale" />;
  }

  return <QuiltStatusBlock tone="ink" />;
};

/** Automation status label paired with its 12x12 status block. */
export const AutomationStatusLabel = ({
  status,
  versionNumber,
}: {
  readonly status: AutomationStatus;
  readonly versionNumber?: number | null;
}) => {
  const tSending = useT("sending");
  const isSubtle = status === "draft" || status === "archived";
  const label = tSending(AUTOMATION_STATUS_KEYS[status]);

  const suffix =
    versionNumber !== undefined && versionNumber !== null && status !== "draft"
      ? `, v${versionNumber}`
      : "";

  return (
    <span
      className={`inline-flex items-center gap-2 text-sm whitespace-nowrap ${isSubtle ? "text-kumo-subtle" : "text-kumo-strong"}`}
    >
      <AutomationStatusBlock status={status} />
      <span>
        {label}
        {suffix}
      </span>
    </span>
  );
};

const RunStatusBlock = ({
  exitReason,
  status,
}: {
  readonly exitReason?: AutomationRunExitReason | null | undefined;
  readonly status: AutomationRunStatus;
}) => {
  if (status === "completed") {
    return <CompletedCheckBlock />;
  }

  if (status === "exited" && exitReason === "goal_met") {
    return <CompletedCheckBlock />;
  }

  if (status === "waiting") {
    return <WaitingBlock />;
  }

  if (status === "paused") {
    return <PausedBlock />;
  }

  if (status === "exited") {
    return <ExitedBlock />;
  }

  if (status === "failed") {
    return <QuiltStatusBlock tone="danger" />;
  }

  return <QuiltStatusBlock tone="ink" />;
};

/** Automation Run status label paired with its 12x12 status block. */
export const RunStatusLabel = ({
  exitReason,
  status,
}: {
  readonly exitReason?: AutomationRunExitReason | null | undefined;
  readonly status: AutomationRunStatus;
}) => {
  const tSending = useT("sending");
  const isGoalMet = status === "exited" && exitReason === "goal_met";

  const label = isGoalMet
    ? tSending("automationsRunStatusGoalMet")
    : tSending(RUN_STATUS_KEYS[status]);

  return (
    <span
      className={`inline-flex items-center gap-2 text-sm whitespace-nowrap ${
        status === "exited" && !isGoalMet
          ? "text-kumo-subtle"
          : "text-kumo-strong"
      }`}
    >
      <RunStatusBlock exitReason={exitReason} status={status} />
      <span>{label}</span>
    </span>
  );
};

/** Uniform 12x12 status block for a single executed Step in a Run's timeline. */
export const RunStepStatusBlock = ({
  status,
}: {
  readonly status: AutomationRunStepStatus;
}) => {
  if (status === "completed") {
    return <CompletedCheckBlock />;
  }

  if (status === "waiting") {
    return <WaitingBlock />;
  }

  if (status === "failed") {
    return <QuiltStatusBlock tone="danger" />;
  }

  return <ExitedBlock />;
};
