import type { BillingAccount, OrganizationBillingUsage } from "@repo/domain";

import { formatCount } from "../audience/format.ts";
import { useT } from "../i18n/i18n-context.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import {
  computeUsageMetrics,
  formatResetCountdown,
  formatResetDateLabel,
  formatUsagePeriodRange,
  primaryUsageMetrics,
} from "./billing-usage.ts";
import type { UsageMeterMetrics } from "./billing-usage.ts";

const FULL_PERCENT = 100;

const DashedSwatch = ({ tone }: { readonly tone: "slot" | "warn" }) => (
  <svg
    aria-hidden="true"
    className="block size-3 shrink-0"
    fill="none"
    viewBox="0 0 12 12"
  >
    <rect
      height="10.5"
      rx="2"
      stroke={tone === "warn" ? "var(--mq-warn)" : "var(--mq-logo-slot)"}
      strokeDasharray="2.5 2"
      strokeWidth="1.4"
      width="10.5"
      x="0.75"
      y="0.75"
    />
  </svg>
);

const SolidSwatch = ({
  tone,
}: {
  readonly tone: "danger" | "ink" | "warn";
}) => {
  let fill = "bg-(--mq-block-ink)";

  if (tone === "warn") {
    fill = "bg-(--mq-warn)";
  } else if (tone === "danger") {
    fill = "bg-kumo-danger";
  }

  return (
    <span
      aria-hidden="true"
      className={`block size-3 shrink-0 rounded-quilt ${fill}`}
    />
  );
};

const LegendItem = ({
  children,
  mark,
}: {
  readonly children: React.ReactNode;
  readonly mark: React.ReactNode;
}) => (
  <li className="inline-flex items-center gap-2 text-sm text-kumo-default tabular-nums">
    {mark}
    <span>{children}</span>
  </li>
);

const meterValueText = (metrics: UsageMeterMetrics) => {
  if (!metrics.capReached) {
    return `${formatCount(metrics.sentCount)} of ${formatCount(metrics.allowance)} sent (${metrics.percent}%), ${formatCount(metrics.remaining)} remaining`;
  }

  if (metrics.bufferSize === 0) {
    return `${formatCount(metrics.sentCount)} of ${formatCount(metrics.allowance)} included sends used (${metrics.percent}%)`;
  }

  if (metrics.softBufferExhausted) {
    return `${formatCount(metrics.allowance)} included sends used (100%), ${formatCount(metrics.bufferSize)} of ${formatCount(metrics.bufferSize)} soft buffer exhausted`;
  }

  if (metrics.bufferUsed > 0) {
    return `${formatCount(metrics.allowance)} included sends used (100%), ${formatCount(metrics.bufferUsed)} of ${formatCount(metrics.bufferSize)} soft buffer used, ${formatCount(metrics.bufferRemaining)} buffer remaining`;
  }

  return `${formatCount(metrics.allowance)} included sends used (100%), ${formatCount(metrics.bufferSize)} soft buffer remaining`;
};

const pct = (part: number, total: number) =>
  `${Math.min(FULL_PERCENT, Math.max(0, (part / total) * FULL_PERCENT))}%`;

const CapReachedLegend = ({
  hasBuffer,
  metrics,
}: {
  readonly hasBuffer: boolean;
  readonly metrics: UsageMeterMetrics;
}) => (
  <>
    <LegendItem mark={<SolidSwatch tone="ink" />}>
      <strong className="font-medium text-kumo-strong">
        {formatCount(metrics.allowance)}
      </strong>{" "}
      included sends used (100%)
    </LegendItem>
    {hasBuffer && metrics.softBufferExhausted ? (
      <LegendItem mark={<SolidSwatch tone="danger" />}>
        <strong className="font-medium text-kumo-strong">
          {formatCount(metrics.bufferSize)}
        </strong>{" "}
        of {formatCount(metrics.bufferSize)} soft buffer exhausted
      </LegendItem>
    ) : null}
    {hasBuffer && !metrics.softBufferExhausted && metrics.bufferUsed > 0 ? (
      <LegendItem mark={<SolidSwatch tone="warn" />}>
        <strong className="font-medium text-kumo-strong">
          {formatCount(metrics.bufferUsed)}
        </strong>{" "}
        of {formatCount(metrics.bufferSize)} soft buffer used
      </LegendItem>
    ) : null}
    {hasBuffer && metrics.bufferRemaining > 0 ? (
      <LegendItem
        mark={<DashedSwatch tone={metrics.bufferUsed > 0 ? "slot" : "warn"} />}
      >
        <strong className="font-medium text-kumo-strong">
          {metrics.bufferUsed > 0
            ? formatCount(metrics.bufferRemaining)
            : `+${formatCount(metrics.bufferRemaining)}`}
        </strong>{" "}
        {metrics.bufferUsed > 0
          ? "buffer remaining"
          : "soft buffer remaining (transactional & automations)"}
      </LegendItem>
    ) : null}
  </>
);

const UnderCapLegend = ({
  hasBuffer,
  metrics,
}: {
  readonly hasBuffer: boolean;
  readonly metrics: UsageMeterMetrics;
}) => (
  <>
    <LegendItem mark={<SolidSwatch tone="ink" />}>
      <strong className="font-medium text-kumo-strong">
        {formatCount(metrics.sentCount)}
      </strong>{" "}
      of {formatCount(metrics.allowance)} sent ({metrics.percent}%)
    </LegendItem>
    <LegendItem mark={<DashedSwatch tone="slot" />}>
      <strong className="font-medium text-kumo-strong">
        {formatCount(metrics.remaining)}
      </strong>{" "}
      remaining
    </LegendItem>
    {hasBuffer ? (
      <LegendItem mark={<DashedSwatch tone="warn" />}>
        <strong className="font-medium text-kumo-strong">
          +{formatCount(metrics.bufferSize)}
        </strong>{" "}
        soft buffer (transactional &amp; automations)
      </LegendItem>
    ) : null}
  </>
);

const UsageMeter = ({
  label = "Monthly sends",
  metrics,
}: {
  readonly label?: string;
  readonly metrics: UsageMeterMetrics;
}) => {
  const hasBuffer = metrics.bufferSize > 0;
  const trackMax = hasBuffer ? metrics.softBufferLimit : metrics.allowance;
  const capShare = hasBuffer ? pct(metrics.allowance, trackMax) : "100%";
  const includedFilled = Math.min(metrics.sentCount, metrics.allowance);
  const usedShare = pct(includedFilled, metrics.allowance);

  const bufferShare =
    hasBuffer && metrics.bufferUsed > 0
      ? pct(metrics.bufferUsed, metrics.bufferSize)
      : "0%";

  // SAFETY: CSS custom properties passed via style are valid in React at runtime.
  const includedStyle = {
    "--mq-cap-share": capShare,
  } as React.CSSProperties;

  // SAFETY: as above.
  const fillStyle = {
    "--mq-used-share": usedShare,
  } as React.CSSProperties;

  // SAFETY: as above.
  const bufferFillStyle = {
    "--mq-buffer-share": bufferShare,
  } as React.CSSProperties;

  return (
    <div className="flex flex-col gap-2.5">
      <progress
        aria-label={label}
        aria-valuetext={meterValueText(metrics)}
        className="sr-only"
        max={metrics.allowance}
        value={includedFilled}
      />
      <div aria-hidden="true" className="mq-usage-meter">
        <div className="mq-usage-meter-track">
          <div
            className="mq-usage-meter-included"
            data-has-buffer={hasBuffer ? "true" : "false"}
            style={includedStyle}
          >
            {includedFilled > 0 ? (
              <span
                className="mq-usage-meter-fill"
                data-full={metrics.capReached ? "true" : "false"}
                style={fillStyle}
              />
            ) : null}
          </div>
          {hasBuffer ? (
            <>
              <span
                className="mq-usage-meter-tick"
                data-active={metrics.capReached ? "true" : "false"}
              />
              <div className="mq-usage-meter-buffer">
                {metrics.bufferUsed > 0 ? (
                  <span
                    className="mq-usage-meter-buffer-fill"
                    data-exhausted={
                      metrics.softBufferExhausted ? "true" : "false"
                    }
                    style={bufferFillStyle}
                  />
                ) : null}
              </div>
            </>
          ) : null}
        </div>
      </div>

      <ul className="flex flex-wrap gap-x-5 gap-y-1.5">
        {metrics.capReached ? (
          <CapReachedLegend hasBuffer={hasBuffer} metrics={metrics} />
        ) : (
          <UnderCapLegend hasBuffer={hasBuffer} metrics={metrics} />
        )}
      </ul>
    </div>
  );
};

const capRuleExplanationFor = ({
  hasPerOrgCap,
  isAgency,
  isAgencyCombined,
  isTrial,
  metrics,
  orgMetrics,
  organizationName,
  resetDate,
}: {
  readonly hasPerOrgCap: boolean;
  readonly isAgency: boolean;
  readonly isAgencyCombined: boolean;
  readonly isTrial: boolean;
  readonly metrics: UsageMeterMetrics;
  readonly orgMetrics: UsageMeterMetrics | null;
  readonly organizationName: string;
  readonly resetDate: string;
}) => {
  if (isTrial) {
    return metrics.capReached
      ? `In-flight campaigns finish normally, and Mailquilt never auto-charges overages. Starting or scheduling new campaigns is paused until you choose a paid plan. Transactional emails and active automations keep sending through the ${formatCount(metrics.bufferSize)}-send soft buffer and stop at ${formatCount(metrics.softBufferLimit)}.`
      : "In-flight campaigns always finish. At 100%, new campaigns pause until you choose a paid plan, while transactional emails and active automations continue through the 10% soft buffer.";
  }

  if (isAgencyCombined) {
    if (
      hasPerOrgCap &&
      orgMetrics !== null &&
      orgMetrics.capReached &&
      !metrics.capReached
    ) {
      return `In-flight campaigns finish normally, and Mailquilt never auto-charges overages. ${organizationName} reached its ${formatCount(orgMetrics.allowance)} per-organization cap, so new campaigns for this organization pause until ${resetDate}. Transactional emails and active automations continue through its ${formatCount(orgMetrics.bufferSize)}-send soft buffer and stop at ${formatCount(orgMetrics.softBufferLimit)}.`;
    }

    if (metrics.capReached) {
      return `In-flight campaigns finish normally, and Mailquilt never auto-charges overages. Your combined billing account pool reached ${formatCount(metrics.allowance)} sends, so starting or scheduling new campaigns pauses until ${resetDate} or a capacity add-on. Transactional emails and active automations continue through the ${formatCount(metrics.bufferSize)}-send soft buffer and stop at ${formatCount(metrics.softBufferLimit)}.`;
    }

    if (hasPerOrgCap) {
      return "In-flight campaigns always finish. Both the combined billing account pool and each organization’s individual monthly cap apply; hitting either pauses new campaigns until the next period, while transactional emails and active automations continue through the 10% soft buffer.";
    }

    return "In-flight campaigns always finish. Organizations on this billing account share the combined monthly pool; reaching 100% pauses new campaigns until the next period or a capacity add-on, while transactional emails and active automations continue through the 10% soft buffer.";
  }

  if (isAgency && hasPerOrgCap) {
    return metrics.capReached
      ? `In-flight campaigns finish normally, and Mailquilt never auto-charges overages. ${organizationName} reached its ${formatCount(metrics.allowance)} per-organization cap, so new campaigns pause until ${resetDate} (the billing account’s combined pool cap also applies). Transactional emails and active automations continue through the ${formatCount(metrics.bufferSize)}-send soft buffer and stop at ${formatCount(metrics.softBufferLimit)}.`
      : "This meter shows this organization’s own monthly cap. The billing account’s combined pool cap also applies across organizations; hitting either pauses new campaigns until the next period, while transactional emails and active automations continue through the 10% soft buffer.";
  }

  if (metrics.capReached) {
    return `In-flight campaigns finish normally, and Mailquilt never auto-charges overages. Starting or scheduling new campaigns is paused until ${resetDate} or an upgrade. Transactional emails and active automations keep sending through the ${formatCount(metrics.bufferSize)}-send soft buffer and stop at ${formatCount(metrics.softBufferLimit)}.`;
  }

  return "In-flight campaigns always finish. At 100%, new campaigns pause until the next period or a capacity upgrade, while transactional emails and active automations continue through the 10% soft buffer.";
};

/**
 * Pure Direction 1 hairline `SettingsSection` showing current-period send
 * volume, soft buffer zone, reset countdown, and non-punitive cap rules.
 * Renders nothing when `usage === null`.
 */
export const MonthlySendsSection = ({
  account,
  organizationName,
  usage,
}: {
  readonly account: BillingAccount;
  readonly organizationName: string;
  readonly usage: OrganizationBillingUsage | null;
}) => {
  const t = useT("settings");

  if (usage === null) {
    return null;
  }

  const isTrial = account.status === "trialing";
  const metrics = primaryUsageMetrics(usage);

  const effectivePeriodEnd =
    isTrial && account.trialEndsAt !== null
      ? account.trialEndsAt
      : usage.periodEnd;

  const periodRange = formatUsagePeriodRange(
    usage.periodStart,
    effectivePeriodEnd,
    isTrial
  );

  const countdown = formatResetCountdown(effectivePeriodEnd, isTrial);
  const resetDate = formatResetDateLabel(effectivePeriodEnd);

  const isAgencyCombined =
    usage.combinedAllowance !== null &&
    usage.combinedSentCount !== null &&
    usage.combinedSoftBufferLimit !== null;

  const hasPerOrgCap = account.perOrganizationMonthlySendLimit !== null;

  const orgMetrics =
    isAgencyCombined && hasPerOrgCap
      ? computeUsageMetrics({
          allowance: usage.monthlyAllowance,
          sentCount: usage.sentCount,
          softBufferLimit: usage.softBufferLimit,
        })
      : null;

  const hasBreakdownTable =
    usage.organizationBreakdown !== null &&
    usage.organizationBreakdown.length > 0;

  const showOrgCapNote =
    orgMetrics !== null && (!hasBreakdownTable || orgMetrics.capReached);

  const capRuleExplanation = capRuleExplanationFor({
    hasPerOrgCap,
    isAgency: account.plan === "agency",
    isAgencyCombined,
    isTrial,
    metrics,
    orgMetrics,
    organizationName,
    resetDate,
  });

  return (
    <SettingsSection
      about={t("billingMonthlySendsAbout")}
      title={t("billingMonthlySendsTitle")}
    >
      <div className="flex flex-col gap-3.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-xs text-kumo-subtle">
          <span className="tabular-nums">
            {periodRange}, {countdown}
          </span>
          {metrics.bufferSize > 0 ? (
            <span>100% cap, +10% soft buffer</span>
          ) : null}
        </div>

        <UsageMeter metrics={metrics} />

        {showOrgCapNote ? (
          <p className="text-sm leading-5 text-pretty text-kumo-default tabular-nums">
            <span className="font-medium text-kumo-strong">
              {organizationName}
            </span>
            : {formatCount(orgMetrics.sentCount)} of{" "}
            {formatCount(orgMetrics.allowance)} per-organization cap used (
            {orgMetrics.percent}%).
          </p>
        ) : null}

        <p className="text-sm leading-5 text-pretty text-kumo-subtle">
          {capRuleExplanation}
        </p>
      </div>
    </SettingsSection>
  );
};
