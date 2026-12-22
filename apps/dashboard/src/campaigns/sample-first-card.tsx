import { LayerCard } from "@cloudflare/kumo";
import {
  formatComplaintRate,
  formatHardBounceRate,
  SAMPLE_FIRST_WAIT_MINUTES,
} from "@repo/domain";
import type { Campaign, CampaignReport } from "@repo/domain";
import { DateTime } from "effect";
import { useEffect, useState } from "react";

import { formatCount } from "../audience/format.ts";
import { bounceDenominatorOf } from "./campaign-report.tsx";

const MINUTE_MS = 60_000;
const TICK_MS = 30_000;
const STEP_SHARE = 33.3333;
const MIN_WAIT_FRACTION = 0.12;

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

const StepDot = ({ tone }: { readonly tone: "muted" | "ok" | "warn" }) => {
  const color = {
    muted: "bg-current opacity-45",
    ok: "bg-(--mq-ok)",
    warn: "bg-(--mq-warn)",
  }[tone];

  return (
    <span
      aria-hidden="true"
      className={`inline-block size-2 shrink-0 rounded-xs ${color}`}
    />
  );
};

const SampleStepBox = ({
  active,
  detail,
  label,
  title,
  tone,
}: {
  readonly active: boolean;
  readonly detail: string;
  readonly label: string;
  readonly title: string;
  readonly tone: "muted" | "ok" | "warn";
}) => (
  <div
    className={`rounded-lg border px-3 py-2.5 ${active ? "border-kumo-brand bg-kumo-base" : "border-kumo-hairline bg-kumo-canvas"}`}
  >
    <div className="mb-0.5 flex items-center gap-1.5 text-xs text-kumo-subtle">
      <StepDot tone={tone} />
      <span>{label}</span>
    </div>
    <div className="text-sm font-semibold text-kumo-strong">{title}</div>
    <div className="mt-0.5 text-xs text-kumo-subtle tabular-nums">{detail}</div>
  </div>
);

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
 * Live 3-step Sample-first progress card rendered on `/campaigns/$campaignId`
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

    const timer = window.setInterval(() => setNowMs(Date.now()), TICK_MS);

    return () => window.clearInterval(timer);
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

  return (
    <section aria-label="Sample-first check in progress" className="mb-6">
      <LayerCard>
        <LayerCard.Secondary className="my-0 flex-wrap justify-between gap-2 px-4 py-2.5 text-sm">
          <span className="font-semibold text-kumo-strong">
            Sample-first check in progress
          </span>
          <span className="text-xs text-kumo-subtle tabular-nums">
            {metrics.headerSub}
          </span>
        </LayerCard.Secondary>
        <LayerCard.Primary className="flex flex-col gap-3 px-4 py-3.5">
          <div aria-hidden="true" className="mq-sample-track">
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
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
            <SampleStepBox
              active={!metrics.waiting}
              detail={`${formatCount(metrics.sampleSent)} / ${formatCount(sampleSize)} via ${connectionName}`}
              label={metrics.waiting ? "Step 1: Done" : "Step 1: Sending"}
              title={metrics.waiting ? "5% sample sent" : "Sending 5% sample"}
              tone={metrics.waiting ? "ok" : "warn"}
            />
            <SampleStepBox
              active={metrics.waiting}
              detail={`${formatComplaintRate(metrics.complained, metrics.sent)} complaints, ${formatHardBounceRate(metrics.hardBounced, metrics.bounceDenominator)} hard bounces`}
              label={metrics.waiting ? "Step 2: Waiting" : "Step 2: Next"}
              title="30-minute health check"
              tone={metrics.waiting ? "warn" : "muted"}
            />
            <SampleStepBox
              active={false}
              detail={`${formatCount(metrics.remaining)} ${remainingWords} automatically if under limits`}
              label="Step 3: Queued"
              title="Remaining 95%"
              tone="muted"
            />
          </div>
        </LayerCard.Primary>
      </LayerCard>
    </section>
  );
};
