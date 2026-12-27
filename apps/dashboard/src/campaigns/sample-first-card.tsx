import {
  formatComplaintRate,
  formatHardBounceRate,
  SAMPLE_FIRST_WAIT_MINUTES,
} from "@repo/domain";
import type { Campaign, CampaignReport } from "@repo/domain";
import { DateTime } from "effect";
import { useEffect, useState } from "react";

import { formatCount } from "../audience/format.ts";
import { CheckIcon } from "../icons/icons.tsx";
import { bounceDenominatorOf } from "./campaign-report.tsx";

const MINUTE_MS = 60_000;
const TICK_MS = 30_000;
const STEP_SHARE = 33.3333;
const MIN_WAIT_FRACTION = 0.12;

type SampleStepState = "active" | "done" | "queued";

const clockLabel = (at: DateTime.Utc) =>
  new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(DateTime.toDateUtc(at));

const evaluateCountdown = (at: DateTime.Utc, nowMs: number) => {
  const remainingMs = DateTime.toEpochMillis(at) - nowMs;

  if (remainingMs <= 0) {
    return `Evaluating shortly (${clockLabel(at)})`;
  }

  const minutes = Math.ceil(remainingMs / MINUTE_MS);

  return `Evaluates in ${minutes} min (${clockLabel(at)})`;
};

const waitFraction = (at: DateTime.Utc, nowMs: number) => {
  const totalMs = SAMPLE_FIRST_WAIT_MINUTES * MINUTE_MS;
  const remainingMs = Math.max(0, DateTime.toEpochMillis(at) - nowMs);
  const elapsed = Math.max(0, totalMs - remainingMs);

  return Math.min(1, Math.max(MIN_WAIT_FRACTION, elapsed / totalMs));
};

const MARKER_BASE =
  "absolute inset-0 flex items-center justify-center rounded-quilt font-display text-xs font-semibold";

const SampleStepMarker = ({
  number,
  state,
}: {
  readonly number: number;
  readonly state: SampleStepState;
}) => {
  let mark: React.ReactNode = (
    <span className={`${MARKER_BASE} bg-kumo-tint text-kumo-subtle`}>
      {number}
    </span>
  );

  if (state === "done") {
    mark = (
      <span className={`${MARKER_BASE} bg-(--mq-block-ink) text-kumo-inverse`}>
        <CheckIcon className="size-3.5" weight="bold" />
      </span>
    );
  } else if (state === "active") {
    mark = (
      <>
        <span className="absolute inset-0 rounded-quilt-slot border border-dashed border-(--mq-logo-slot)" />
        <span
          className={`${MARKER_BASE} translate-x-0.5 -translate-y-0.5 bg-(--mq-accent) text-white`}
        >
          {number}
        </span>
      </>
    );
  }

  return (
    <span aria-hidden="true" className="relative block size-[22px] shrink-0">
      {mark}
    </span>
  );
};

const SampleStepItem = ({
  detail,
  isLast = false,
  label,
  number,
  state,
  title,
}: {
  readonly detail: string;
  readonly isLast?: boolean;
  readonly label: string;
  readonly number: number;
  readonly state: SampleStepState;
  readonly title: string;
}) => {
  const seamClass =
    state === "done"
      ? "border-solid border-(--mq-block-ink)"
      : "border-dashed border-kumo-fill";

  return (
    <li className="relative flex gap-3 pb-4 last:pb-0 md:flex-col md:gap-2 md:pb-0">
      <div className="relative flex flex-col items-center md:flex-row md:items-center">
        <SampleStepMarker number={number} state={state} />
        {isLast ? null : (
          <>
            <span
              aria-hidden="true"
              className={`mt-1.5 flex-1 border-l-2 md:hidden ${seamClass}`}
            />
            <span
              aria-hidden="true"
              className={`ml-2.5 hidden flex-1 border-t-2 md:block ${seamClass}`}
            />
          </>
        )}
      </div>
      <div className="min-w-0 md:pr-4">
        <div className="text-xs font-medium text-kumo-subtle">{label}</div>
        <div className="mt-0.5 text-sm font-semibold text-kumo-strong">
          {title}
        </div>
        <div className="mt-0.5 text-sm text-kumo-subtle tabular-nums">
          {detail}
        </div>
      </div>
    </li>
  );
};

const sampleMetrics = (
  campaign: Campaign,
  report: CampaignReport | undefined,
  sampleSize: number,
  nowMs: number
) => {
  const waiting = campaign.sampleEvaluateAt !== null;
  const sent = report?.sent ?? campaign.recipients.sent;
  const bounceDenominator = bounceDenominatorOf(report, sent);
  const sampleSent = Math.min(sent, sampleSize);
  const remaining = Math.max(0, campaign.recipients.total - sampleSize);
  const complained = report?.complained ?? 0;
  const hardBounced = report?.hardBounced ?? 0;

  const step1Width = waiting
    ? STEP_SHARE
    : STEP_SHARE * Math.min(1, sampleSent / sampleSize);

  const step2Width =
    campaign.sampleEvaluateAt === null
      ? 0
      : STEP_SHARE * waitFraction(campaign.sampleEvaluateAt, nowMs);

  const headerSub =
    campaign.sampleEvaluateAt === null
      ? `Sending sample (${formatCount(sampleSent)} / ${formatCount(sampleSize)})`
      : evaluateCountdown(campaign.sampleEvaluateAt, nowMs);

  return {
    bounceDenominator,
    complained,
    hardBounced,
    headerSub,
    remaining,
    sampleSent,
    sent,
    step1Width,
    step2Width,
    waiting,
  };
};

/**
 * Live 3-step Sample-first progress strip rendered on `/campaigns/$campaignId`
 * while the initial 5% sample sends or waits through its 30-minute health
 * check before dispatching the remaining 95%.
 */
export const SampleFirstCard = ({
  campaign,
  connectionName,
  report,
}: {
  readonly campaign: Campaign;
  readonly connectionName: string;
  readonly report: CampaignReport | undefined;
}) => {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (campaign.sampleEvaluateAt === null) {
      return;
    }

    const immediate = window.setTimeout(() => setNowMs(Date.now()), 0);
    const timer = window.setInterval(() => setNowMs(Date.now()), TICK_MS);

    return () => {
      window.clearTimeout(immediate);
      window.clearInterval(timer);
    };
  }, [campaign.sampleEvaluateAt]);

  if (
    campaign.status !== "sending" ||
    campaign.sampleSize === null ||
    campaign.sampleEvaluatedAt !== null
  ) {
    return null;
  }

  const { sampleSize } = campaign;
  const metrics = sampleMetrics(campaign, report, sampleSize, nowMs);

  // SAFETY: a CSS custom property, which React passes through to the style attribute but CSSProperties doesn't list.
  const step1Style = {
    "--mq-share": `${metrics.step1Width}%`,
  } as React.CSSProperties;

  // SAFETY: as above.
  const step2Style = {
    "--mq-share": `${metrics.step2Width}%`,
  } as React.CSSProperties;

  const remainingWords =
    metrics.remaining === 1 ? "contact sends" : "contacts send";

  const step3Detail =
    campaign.warmupRamp === null
      ? `${formatCount(metrics.remaining)} ${remainingWords} automatically if under limits`
      : "Sends continue up to Day 1’s cap, then remaining recipients follow the warm-up schedule";

  return (
    <section
      aria-label="Sample-first check in progress"
      className="mb-8 border-b border-kumo-hairline pb-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-base font-semibold text-kumo-strong">
          Sample-first check in progress
        </h2>
        <span className="text-sm text-kumo-subtle tabular-nums">
          {metrics.headerSub}
        </span>
      </div>

      <div aria-hidden="true" className="mq-sample-track mt-3">
        {metrics.step1Width > 0 ? (
          <div
            className={`${metrics.waiting ? "mq-sample-seg-ok" : "mq-sample-seg-warn"} w-(--mq-share)`}
            style={step1Style}
          />
        ) : null}
        {metrics.step2Width > 0 ? (
          <div
            className="mq-sample-seg-warn w-(--mq-share)"
            style={step2Style}
          />
        ) : null}
      </div>

      <ol className="mt-5 grid grid-cols-1 md:grid-cols-3 md:gap-4">
        <SampleStepItem
          detail={`${formatCount(metrics.sampleSent)} / ${formatCount(sampleSize)} via ${connectionName}`}
          label={metrics.waiting ? "Step 1: Done" : "Step 1: Sending"}
          number={1}
          state={metrics.waiting ? "done" : "active"}
          title={metrics.waiting ? "5% sample sent" : "Sending 5% sample"}
        />
        <SampleStepItem
          detail={`${formatComplaintRate(metrics.complained, metrics.sent)} complaints, ${formatHardBounceRate(metrics.hardBounced, metrics.bounceDenominator)} hard bounces`}
          label={metrics.waiting ? "Step 2: Waiting" : "Step 2: Next"}
          number={2}
          state={metrics.waiting ? "active" : "queued"}
          title="30-minute health check"
        />
        <SampleStepItem
          detail={step3Detail}
          isLast
          label="Step 3: Queued"
          number={3}
          state="queued"
          title="Remaining 95%"
        />
      </ol>
    </section>
  );
};
