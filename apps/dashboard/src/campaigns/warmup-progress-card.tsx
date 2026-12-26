import { isAutoPauseReason } from "@repo/domain";
import type { Campaign } from "@repo/domain";

import { formatCount } from "../audience/format.ts";
import { QuiltStatusBlock } from "../brand/quilt-block.tsx";
import { CheckIcon } from "../icons/icons.tsx";
import { formatMoment } from "./campaign-dates.ts";

const STEP_MARKER_BASE =
  "flex size-5 shrink-0 items-center justify-center rounded-quilt font-display text-xs font-semibold";

type DayStepState =
  | "active"
  | "auto-paused"
  | "done"
  | "paused"
  | "queued"
  | "waiting";

const DayStepMarker = ({
  day,
  state,
}: {
  readonly day: number;
  readonly state: DayStepState;
}) => {
  if (state === "done") {
    return (
      <span
        aria-hidden="true"
        className={`${STEP_MARKER_BASE} bg-(--mq-block-ink) text-kumo-inverse`}
      >
        <CheckIcon className="size-3" weight="bold" />
      </span>
    );
  }

  if (state === "active") {
    return (
      <span
        aria-hidden="true"
        className={`${STEP_MARKER_BASE} bg-(--mq-accent) text-white`}
      >
        {day}
      </span>
    );
  }

  if (state === "auto-paused") {
    return (
      <span
        aria-hidden="true"
        className={`${STEP_MARKER_BASE} bg-kumo-danger text-white`}
      >
        {day}
      </span>
    );
  }

  if (state === "paused" || state === "waiting") {
    return (
      <span
        aria-hidden="true"
        className={`${STEP_MARKER_BASE} border border-(--mq-warning-border) bg-(--mq-warning-bg) text-(--mq-warning-text)`}
      >
        {day}
      </span>
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`${STEP_MARKER_BASE} bg-kumo-tint text-kumo-subtle`}
    >
      {day}
    </span>
  );
};

const stepStateFor = ({
  autoPaused,
  day,
  isPaused,
  isWaitingNextSlice,
  isWaitingSampleCheck,
  warmupDay,
}: {
  readonly autoPaused: boolean;
  readonly day: number;
  readonly isPaused: boolean;
  readonly isWaitingNextSlice: boolean;
  readonly isWaitingSampleCheck: boolean;
  readonly warmupDay: number;
}) => {
  if (day < warmupDay) {
    return "done" satisfies DayStepState;
  }

  if (day === warmupDay) {
    if (autoPaused) {
      return "auto-paused" satisfies DayStepState;
    }

    if (isPaused) {
      return "paused" satisfies DayStepState;
    }

    if (isWaitingNextSlice) {
      return "done" satisfies DayStepState;
    }

    if (isWaitingSampleCheck) {
      return "waiting" satisfies DayStepState;
    }

    return "active" satisfies DayStepState;
  }

  return "queued" satisfies DayStepState;
};

const cardHeadingFor = ({
  isPaused,
  isWaitingNextSlice,
  isWaitingSampleCheck,
  warmupDay,
}: {
  readonly isPaused: boolean;
  readonly isWaitingNextSlice: boolean;
  readonly isWaitingSampleCheck: boolean;
  readonly warmupDay: number;
}) => {
  if (isPaused) {
    return `Warm-up ramp paused on Day ${warmupDay}`;
  }

  if (isWaitingSampleCheck) {
    return "Warm-up ramp waiting on sample check";
  }

  if (isWaitingNextSlice) {
    return "Warm-up ramp waiting for next slice";
  }

  return "Warm-up ramp in progress";
};

const todayToneFor = ({
  isPaused,
  isWaitingNextSlice,
  isWaitingSampleCheck,
}: {
  readonly isPaused: boolean;
  readonly isWaitingNextSlice: boolean;
  readonly isWaitingSampleCheck: boolean;
}) => {
  if (isPaused) {
    return "grey" as const;
  }

  if (isWaitingNextSlice) {
    return "ink" as const;
  }

  if (isWaitingSampleCheck) {
    return "warn" as const;
  }

  return "accent" as const;
};

const dayPositionLabel = (warmupDay: number, cappedDayCount: number) => {
  if (warmupDay > cappedDayCount) {
    return `Day ${warmupDay} (final remaining)`;
  }

  return `Day ${warmupDay} of ${cappedDayCount + 1}`;
};

const dailyProgressPercent = (sentToday: number, dayLimit: number | null) => {
  if (dayLimit === null || dayLimit <= 0) {
    return 0;
  }

  return Math.min(100, Math.round((sentToday / dayLimit) * 100));
};

const buildWarmupSteps = (dailyLimits: readonly number[]) => {
  const totalSteps = dailyLimits.length + 1;

  return [
    ...dailyLimits.map((limit, index) => ({
      day: index + 1,
      detail: formatCount(limit),
      label: `Day ${index + 1}`,
    })),
    {
      day: totalSteps,
      detail: "Remaining",
      label: `Day ${totalSteps}+`,
    },
  ];
};

const WarmupSentTodayLabel = ({
  dayLimit,
  warmupDaySentCount,
}: {
  readonly dayLimit: number | null;
  readonly warmupDaySentCount: number;
}) => {
  if (dayLimit === null) {
    return (
      <span>
        <strong className="font-medium text-kumo-strong">
          {formatCount(warmupDaySentCount)}
        </strong>{" "}
        sent on final day
      </span>
    );
  }

  return (
    <span>
      <strong className="font-medium text-kumo-strong">
        {formatCount(warmupDaySentCount)}
      </strong>{" "}
      of{" "}
      <strong className="font-medium text-kumo-strong">
        {formatCount(dayLimit)}
      </strong>{" "}
      sent today
    </span>
  );
};

const WarmupProgressStatusList = ({
  autoPaused,
  dayLimit,
  isActivelySending,
  isPaused,
  isWaitingNextSlice,
  isWaitingSampleCheck,
  todayTone,
  warmupDay,
  warmupDaySentCount,
  warmupNextSliceAt,
}: {
  readonly autoPaused: boolean;
  readonly dayLimit: number | null;
  readonly isActivelySending: boolean;
  readonly isPaused: boolean;
  readonly isWaitingNextSlice: boolean;
  readonly isWaitingSampleCheck: boolean;
  readonly todayTone: ReturnType<typeof todayToneFor>;
  readonly warmupDay: number;
  readonly warmupDaySentCount: number;
  readonly warmupNextSliceAt: Campaign["warmupNextSliceAt"];
}) => (
  <ul className="mt-3.5 flex flex-wrap gap-x-6 gap-y-2 text-sm text-kumo-default tabular-nums">
    <li className="inline-flex items-center gap-2">
      <QuiltStatusBlock pulse={isActivelySending} tone={todayTone} />
      <WarmupSentTodayLabel
        dayLimit={dayLimit}
        warmupDaySentCount={warmupDaySentCount}
      />
    </li>

    {isWaitingSampleCheck ? (
      <li className="inline-flex items-center gap-2">
        <QuiltStatusBlock tone="warn" />
        <span>
          Sample health check underway. Remaining warm-up sends wait until it
          passes.
        </span>
      </li>
    ) : null}

    {isWaitingNextSlice && warmupNextSliceAt !== null ? (
      <li className="inline-flex items-center gap-2">
        <QuiltStatusBlock tone="grey" />
        <span>
          Next slice (Day {warmupDay + 1}){" "}
          <strong className="font-medium text-kumo-strong">
            {formatMoment(warmupNextSliceAt)}
          </strong>
        </span>
      </li>
    ) : null}

    {isPaused ? (
      <li className="inline-flex items-center gap-2">
        <QuiltStatusBlock tone={autoPaused ? "danger" : "warn"} />
        <span>
          {autoPaused
            ? "Paused by deliverability guardrails. Delayed slices wait until you resume."
            : "Paused manually. Delayed slices wait until you resume."}
        </span>
      </li>
    ) : null}
  </ul>
);

/**
 * Live progressive warm-up progress strip rendered on `/campaigns/$campaignId`
 * while a ramping Campaign is `sending` or `paused`.
 */
export const WarmupProgressCard = ({
  campaign,
}: {
  readonly campaign: Campaign;
}) => {
  if (
    campaign.warmupRamp === null ||
    campaign.warmupDay === null ||
    (campaign.status !== "sending" && campaign.status !== "paused")
  ) {
    return null;
  }

  const { warmupDay, warmupDaySentCount, warmupNextSliceAt, warmupRamp } =
    campaign;

  const { dailyLimits } = warmupRamp;
  const dayLimit = campaign.warmupCurrentDayLimit;
  const isPaused = campaign.status === "paused";
  const autoPaused = isPaused && isAutoPauseReason(campaign.pauseReason);
  const isWaitingNextSlice = !isPaused && warmupNextSliceAt !== null;

  const isWaitingSampleCheck =
    !isPaused &&
    campaign.sampleSize !== null &&
    campaign.sampleEvaluateAt !== null &&
    campaign.sampleEvaluatedAt === null;

  const heading = cardHeadingFor({
    isPaused,
    isWaitingNextSlice,
    isWaitingSampleCheck,
    warmupDay,
  });

  const progressPct = dailyProgressPercent(warmupDaySentCount, dayLimit);

  // SAFETY: CSS custom property passed to the style attribute for the meter share.
  const shareStyle = {
    "--mq-share": `${progressPct}%`,
  } as React.CSSProperties;

  const steps = buildWarmupSteps(dailyLimits);

  const todayTone = todayToneFor({
    isPaused,
    isWaitingNextSlice,
    isWaitingSampleCheck,
  });

  const isActivelySending =
    !isPaused && !isWaitingNextSlice && !isWaitingSampleCheck;

  return (
    <section
      aria-label="Warm-up ramp progress"
      className="mb-8 border-b border-kumo-hairline pb-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-base font-semibold text-kumo-strong">
          {heading}
        </h2>
        <span className="text-sm text-kumo-subtle tabular-nums">
          {dayPositionLabel(warmupDay, dailyLimits.length)}
        </span>
      </div>

      {dayLimit === null ? null : (
        <div aria-hidden="true" className="mq-sample-track mt-3">
          {progressPct > 0 ? (
            <div
              className={`${isWaitingNextSlice ? "mq-sample-seg-ok" : "mq-sample-seg-warn"} w-(--mq-share)`}
              style={shareStyle}
            />
          ) : null}
        </div>
      )}

      <WarmupProgressStatusList
        autoPaused={autoPaused}
        dayLimit={dayLimit}
        isActivelySending={isActivelySending}
        isPaused={isPaused}
        isWaitingNextSlice={isWaitingNextSlice}
        isWaitingSampleCheck={isWaitingSampleCheck}
        todayTone={todayTone}
        warmupDay={warmupDay}
        warmupDaySentCount={warmupDaySentCount}
        warmupNextSliceAt={warmupNextSliceAt}
      />

      <ol className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {steps.map((step) => {
          const state = stepStateFor({
            autoPaused,
            day: step.day,
            isPaused,
            isWaitingNextSlice,
            isWaitingSampleCheck,
            warmupDay,
          });

          return (
            <li
              className="flex items-center gap-2.5 rounded-lg border border-kumo-hairline bg-kumo-recessed px-3 py-2"
              key={step.day}
            >
              <DayStepMarker day={step.day} state={state} />
              <div className="min-w-0">
                <div className="text-xs font-medium text-kumo-subtle">
                  {step.label}
                </div>
                <div className="text-sm font-medium text-kumo-strong tabular-nums">
                  {step.detail}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
};
