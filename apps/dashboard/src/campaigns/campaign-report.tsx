/* oxlint-disable jsx-a11y/prefer-tag-over-role -- WARNING: LinkClicksLedger uses CSS Grid rows to align columns on desktop and restack on phones, which drops native <table> semantics in Safari, so each element keeps its ARIA table role explicitly. */
import { LayerCard, LinkButton } from "@cloudflare/kumo";
import {
  evaluateIspSpike,
  formatComplaintRate,
  formatHardBounceRate,
  isFeedbackCapableConnection,
} from "@repo/domain";
import type {
  Campaign,
  CampaignIspBreakdown,
  CampaignLinkClick,
  CampaignReport,
  MailboxProvider,
  OrganizationId,
  ProviderConnection,
} from "@repo/domain";
import { useLayoutEffect, useRef } from "react";

import { loadingFirstTime } from "../api.ts";
import { formatCount } from "../audience/format.ts";
import { QuiltStatusBlock } from "../brand/quilt-block.tsx";
import type { QuiltStatusTone } from "../brand/quilt-block.tsx";
import { useT } from "../i18n/i18n-context.tsx";
import { ArrowSquareOutIcon, WarningIcon } from "../icons/icons.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { PatchLoader } from "../layout/empty-state.tsx";
import { Table } from "../layout/table.tsx";
import { AbTestComparisonLedger } from "./campaign-ab-report.tsx";
import { CampaignDeliveryIssues } from "./campaign-delivery-issues.tsx";
import { useCampaignReport } from "./campaigns-api.ts";

const ONE_HUNDRED = 100;
const MAX_JOINED_TAIL_LENGTH = 8;

const pct = (part: number, total: number) =>
  total === 0 ? "0%" : `${((part / total) * ONE_HUNDRED).toFixed(1)}%`;

/**
 * Computes the hard-bounce rate denominator matching server guardrail checks:
 * accepted sends plus synchronous SMTP bounces (`sent + syncBounced`). Falls
 * back to `fallbackSent` when no campaign report has loaded yet.
 */
export const bounceDenominatorOf = (
  report: CampaignReport | undefined,
  fallbackSent: number
) => {
  if (report === undefined) {
    return fallbackSent;
  }

  const asyncBounced = Math.max(0, report.sent - report.delivered);
  const syncBounced = Math.max(0, report.bounced - asyncBounced);

  return report.sent + syncBounced;
};

type BlockTone = Extract<
  QuiltStatusTone,
  "danger" | "grey" | "ink" | "pale" | "slot"
>;

/** Computes proportional bar segment percentages for a Campaign report. */
export const proportionalBarSharesOf = (report: CampaignReport) => {
  const attempted = report.sent + report.failed;

  if (attempted === 0) {
    return { kind: "empty" as const };
  }

  if (!report.feedbackTracked) {
    return {
      failedPct: (report.failed / attempted) * ONE_HUNDRED,
      kind: "untracked" as const,
      sentPct: (report.sent / attempted) * ONE_HUNDRED,
    };
  }

  const asyncBounced = Math.max(0, report.sent - report.delivered);

  return {
    asyncBounced,
    bouncedPct: (asyncBounced / attempted) * ONE_HUNDRED,
    deliveredPct: (report.delivered / attempted) * ONE_HUNDRED,
    failedPct: (report.failed / attempted) * ONE_HUNDRED,
    kind: "tracked" as const,
  };
};

const ProportionalBar = ({ report }: { report: CampaignReport }) => {
  const shares = proportionalBarSharesOf(report);

  if (shares.kind === "empty") {
    return <div aria-hidden="true" className="mq-report-bar" />;
  }

  if (shares.kind === "untracked") {
    // SAFETY: a CSS custom property, which React passes through to the style attribute but CSSProperties doesn't list.
    const sentShare = {
      "--mq-share": `${shares.sentPct}%`,
    } as React.CSSProperties;

    // SAFETY: as above.
    const failedShare = {
      "--mq-share": `${shares.failedPct}%`,
    } as React.CSSProperties;

    return (
      <div aria-hidden="true" className="mq-report-bar">
        {report.sent > 0 ? (
          <div
            className="mq-report-seg-delivered w-(--mq-share)"
            style={sentShare}
          />
        ) : null}
        {report.failed > 0 ? (
          <div
            className="mq-report-seg-bounced w-(--mq-share)"
            style={failedShare}
          />
        ) : null}
      </div>
    );
  }

  // SAFETY: a CSS custom property, which React passes through to the style attribute but CSSProperties doesn't list.
  const deliveredShare = {
    "--mq-share": `${shares.deliveredPct}%`,
  } as React.CSSProperties;

  // SAFETY: as above.
  const bouncedShare = {
    "--mq-share": `${shares.bouncedPct}%`,
  } as React.CSSProperties;

  // SAFETY: as above.
  const failedShare = {
    "--mq-share": `${shares.failedPct}%`,
  } as React.CSSProperties;

  return (
    <div aria-hidden="true" className="mq-report-bar">
      {report.delivered > 0 ? (
        <div
          className="mq-report-seg-delivered w-(--mq-share)"
          style={deliveredShare}
        />
      ) : null}
      {shares.asyncBounced > 0 ? (
        <div
          className="mq-report-seg-bounced w-(--mq-share)"
          style={bouncedShare}
        />
      ) : null}
      {report.failed > 0 ? (
        <div
          className="mq-report-seg-other w-(--mq-share)"
          style={failedShare}
        />
      ) : null}
    </div>
  );
};

const LedgerRow = ({
  detail,
  label,
  rate,
  tone,
  value,
}: {
  detail?: string;
  label: string;
  rate?: string;
  tone?: BlockTone;
  value: number;
}) => (
  <div className="flex items-start gap-2 border-b border-kumo-hairline py-2.5 last:border-b-0">
    {tone === undefined ? null : (
      <span className="flex h-lh shrink-0 items-center text-base">
        <QuiltStatusBlock tone={tone} />
      </span>
    )}
    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-base text-kumo-default">{label}</span>
        <div className="flex shrink-0 items-baseline gap-2.5 tabular-nums">
          <span className="text-base font-medium text-kumo-strong">
            {formatCount(value)}
          </span>
          {rate === undefined ? null : (
            <span className="w-12 text-right text-xs text-kumo-subtle">
              {rate}
            </span>
          )}
        </div>
      </div>
      {detail === undefined ? null : (
        <span className="text-xs text-kumo-subtle">{detail}</span>
      )}
    </div>
  </div>
);

const splitTrailingText = (text: string) => {
  if (text.length <= MAX_JOINED_TAIL_LENGTH) {
    return { lead: "", tail: text };
  }

  const splitAt = text.length - MAX_JOINED_TAIL_LENGTH;

  return {
    lead: text.slice(0, splitAt),
    tail: text.slice(splitAt),
  };
};

const parseDisplayLink = (rawUrl: string) => {
  let parsed: URL;

  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }

  const rawRest = `${parsed.pathname}${parsed.search}${parsed.hash}`;

  return {
    host: parsed.host,
    href: parsed.href,
    rest: rawRest === "/" ? "" : rawRest,
  };
};

const TrackedLinkDestination = ({ url }: { readonly url: string }) => {
  const parsed = parseDisplayLink(url);

  if (parsed === null) {
    return (
      <span
        className="inline text-sm leading-5.5 wrap-anywhere text-kumo-default"
        title={url}
      >
        {url}
      </span>
    );
  }

  const icon = (
    <ArrowSquareOutIcon
      aria-hidden="true"
      className="ml-1 inline-block size-3.5 align-[-2px] text-kumo-subtle group-hover:text-kumo-strong"
    />
  );

  if (parsed.rest.length === 0) {
    const { lead, tail } = splitTrailingText(parsed.host);

    return (
      <a
        className="group inline rounded-xs py-0.5 text-sm leading-5.5 wrap-anywhere no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
        href={parsed.href}
        rel="noopener noreferrer"
        target="_blank"
        title={url}
      >
        {lead.length > 0 ? (
          <span className="font-medium text-kumo-strong group-hover:underline group-hover:underline-offset-2">
            {lead}
          </span>
        ) : null}
        <span className="font-medium whitespace-nowrap text-kumo-strong group-hover:underline group-hover:underline-offset-2">
          {tail}
          {icon}
        </span>
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    );
  }

  const { lead, tail } = splitTrailingText(parsed.rest);

  return (
    <a
      className="group inline rounded-xs py-0.5 text-sm leading-5.5 wrap-anywhere no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
      href={parsed.href}
      rel="noopener noreferrer"
      target="_blank"
      title={url}
    >
      <span className="font-medium text-kumo-strong group-hover:underline group-hover:underline-offset-2">
        {parsed.host}
      </span>
      {lead.length > 0 ? (
        <span className="font-normal text-kumo-subtle group-hover:underline group-hover:underline-offset-2">
          {lead}
        </span>
      ) : null}
      <span className="font-normal whitespace-nowrap text-kumo-subtle group-hover:underline group-hover:underline-offset-2">
        {tail}
        {icon}
      </span>
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
};

/**
 * Whether a Campaign report carries pre-NHI legacy click totals where raw
 * `clicked` is populated but per-event human, bot, and review counters are all
 * zero.
 */
export const isLegacyClickReport = (report: CampaignReport) =>
  report.clicked > 0 &&
  report.humanClicked === 0 &&
  report.botClicks === 0 &&
  report.reviewClicks === 0;

const filteredClickCountsDetail = (botClicks: number, reviewClicks: number) => {
  if (botClicks > 0 && reviewClicks > 0) {
    return `${formatCount(botClicks)} ${botClicks === 1 ? "bot click" : "bot clicks"} and ${formatCount(reviewClicks)} flagged for review`;
  }

  if (botClicks > 0) {
    return `${formatCount(botClicks)} automated ${botClicks === 1 ? "bot click" : "bot clicks"} filtered`;
  }

  if (reviewClicks > 0) {
    return `${formatCount(reviewClicks)} ${reviewClicks === 1 ? "click" : "clicks"} flagged for review`;
  }

  return "Includes all recorded clicks";
};

const linkRowDetail = (link: CampaignLinkClick) => {
  const parts: string[] = [];

  if (link.humanClicks > link.uniqueHumanClicks) {
    parts.push(`${formatCount(link.humanClicks)} human total`);
  }

  if (link.botClicks > 0) {
    parts.push(
      `${formatCount(link.botClicks)} ${link.botClicks === 1 ? "bot click" : "bot clicks"} filtered`
    );
  }

  if (link.reviewClicks > 0) {
    parts.push(`${formatCount(link.reviewClicks)} flagged for review`);
  }

  return parts.length > 0 ? parts.join(", ") : null;
};

const LinkClicksLedger = ({
  legacy,
  links,
}: {
  readonly legacy: boolean;
  readonly links: readonly CampaignLinkClick[];
}) => {
  const hasLinks = links.length > 0;

  return (
    <div className="flex flex-col gap-2">
      <div
        className={
          legacy
            ? "flex items-baseline justify-between pb-1.5 sm:grid sm:grid-cols-[minmax(0,1fr)_4.75rem_4.75rem] sm:gap-4"
            : "flex items-baseline justify-between pb-1.5 sm:grid sm:grid-cols-[minmax(0,1fr)_6.25rem_5.5rem_5.25rem] sm:gap-4"
        }
      >
        <div className="inline-flex items-baseline gap-2">
          <h2 className="text-base font-semibold text-kumo-strong">
            Link clicks
          </h2>
          {hasLinks ? (
            <span className="text-sm font-normal text-kumo-subtle tabular-nums">
              {formatCount(links.length)}
            </span>
          ) : null}
        </div>
        {hasLinks && legacy ? (
          <>
            <span
              aria-hidden="true"
              className="hidden text-right text-xs font-medium text-kumo-subtle sm:block"
            >
              Unique
            </span>
            <span
              aria-hidden="true"
              className="hidden text-right text-xs font-medium text-kumo-subtle sm:block"
            >
              Total
            </span>
          </>
        ) : null}
        {hasLinks && !legacy ? (
          <>
            <span
              aria-hidden="true"
              className="hidden text-right text-xs font-medium whitespace-nowrap text-kumo-subtle sm:block"
            >
              Human unique
            </span>
            <span
              aria-hidden="true"
              className="hidden text-right text-xs font-medium whitespace-nowrap text-kumo-subtle sm:block"
            >
              Raw unique
            </span>
            <span
              aria-hidden="true"
              className="hidden text-right text-xs font-medium whitespace-nowrap text-kumo-subtle sm:block"
            >
              Raw total
            </span>
          </>
        ) : null}
      </div>

      {hasLinks ? (
        <div aria-label="Link clicks" className="w-full" role="table">
          <div className="sr-only" role="rowgroup">
            <div role="row">
              <div role="columnheader">Link</div>
              {legacy ? (
                <>
                  <div role="columnheader">Unique</div>
                  <div role="columnheader">Total</div>
                </>
              ) : (
                <>
                  <div role="columnheader">Human unique</div>
                  <div role="columnheader">Raw unique</div>
                  <div role="columnheader">Raw total</div>
                </>
              )}
            </div>
          </div>
          <div className="border-t border-kumo-hairline" role="rowgroup">
            {links.map((link) => {
              const subline = legacy ? null : linkRowDetail(link);

              return (
                <div
                  className={
                    legacy
                      ? "grid grid-cols-2 items-baseline gap-x-3 gap-y-1.5 border-b border-kumo-hairline py-3 text-sm leading-5.5 last:border-b-0 sm:grid-cols-[minmax(0,1fr)_4.75rem_4.75rem] sm:gap-4 sm:py-2.5"
                      : "grid grid-cols-3 items-baseline gap-x-3 gap-y-2 border-b border-kumo-hairline py-3 text-sm leading-5.5 last:border-b-0 sm:grid-cols-[minmax(0,1fr)_6.25rem_5.5rem_5.25rem] sm:gap-4 sm:py-2.5"
                  }
                  key={link.url}
                  role="row"
                >
                  <div
                    className="flex min-w-0 flex-col gap-0.5 max-sm:col-span-full"
                    role="cell"
                  >
                    <TrackedLinkDestination url={link.url} />
                    {subline === null ? null : (
                      <span className="text-xs text-kumo-subtle tabular-nums">
                        {subline}
                      </span>
                    )}
                  </div>
                  {legacy ? (
                    <>
                      <div
                        className="font-medium whitespace-nowrap text-kumo-strong tabular-nums max-sm:flex max-sm:items-baseline max-sm:gap-2 max-sm:text-left sm:text-right"
                        role="cell"
                      >
                        <span
                          aria-hidden="true"
                          className="text-xs font-normal text-kumo-subtle sm:hidden"
                        >
                          Unique
                        </span>
                        <span>{formatCount(link.uniqueClicks)}</span>
                      </div>
                      <div
                        className="whitespace-nowrap text-kumo-subtle tabular-nums max-sm:flex max-sm:items-baseline max-sm:gap-2 max-sm:text-left sm:text-right"
                        role="cell"
                      >
                        <span
                          aria-hidden="true"
                          className="text-xs font-normal text-kumo-subtle sm:hidden"
                        >
                          Total
                        </span>
                        <span>{formatCount(link.totalClicks)}</span>
                      </div>
                    </>
                  ) : (
                    <>
                      <div
                        className="font-medium whitespace-nowrap text-kumo-strong tabular-nums max-sm:flex max-sm:flex-col max-sm:gap-0.5 max-sm:text-left sm:text-right"
                        role="cell"
                      >
                        <span
                          aria-hidden="true"
                          className="text-xs font-normal text-kumo-subtle sm:hidden"
                        >
                          Human unique
                        </span>
                        <span>{formatCount(link.uniqueHumanClicks)}</span>
                      </div>
                      <div
                        className="whitespace-nowrap text-kumo-subtle tabular-nums max-sm:flex max-sm:flex-col max-sm:gap-0.5 max-sm:text-left sm:text-right"
                        role="cell"
                      >
                        <span
                          aria-hidden="true"
                          className="text-xs font-normal text-kumo-subtle sm:hidden"
                        >
                          Raw unique
                        </span>
                        <span>{formatCount(link.uniqueClicks)}</span>
                      </div>
                      <div
                        className="whitespace-nowrap text-kumo-subtle tabular-nums max-sm:flex max-sm:flex-col max-sm:gap-0.5 max-sm:text-left sm:text-right"
                        role="cell"
                      >
                        <span
                          aria-hidden="true"
                          className="text-xs font-normal text-kumo-subtle sm:hidden"
                        >
                          Raw total
                        </span>
                        <span>{formatCount(link.totalClicks)}</span>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-1.5 border-t border-kumo-hairline py-5">
          <div className="flex items-start gap-2">
            <span className="inline-flex h-lh shrink-0 items-center">
              <QuiltStatusBlock tone="slot" />
            </span>
            <p className="text-sm font-medium text-kumo-strong">
              No link clicks recorded yet
            </p>
          </div>
          <p className="text-sm text-kumo-subtle">
            Clicks appear here once contacts follow a tracked link in this
            campaign.
          </p>
        </div>
      )}
    </div>
  );
};

const MAILBOX_PROVIDER_LABEL: Record<MailboxProvider, string> = {
  apple: "Apple / iCloud",
  gmail: "Gmail",
  other: "Corporate / Other",
  outlook: "Outlook / Hotmail",
  yahoo: "Yahoo / AOL",
};

const ispSpikeMessages = (
  rows: readonly CampaignIspBreakdown[],
  includeComplaints: boolean
) => {
  const alerts: string[] = [];

  for (const row of rows) {
    const spike = evaluateIspSpike(row);
    const complaintSpike = includeComplaints && spike.complaintSpike;

    if (!spike.hardBounceSpike && !complaintSpike) {
      continue;
    }

    const label = MAILBOX_PROVIDER_LABEL[row.provider];
    const reasons: string[] = [];

    if (spike.hardBounceSpike) {
      reasons.push(
        `hard-bounce rate reached ${formatHardBounceRate(row.hardBounced, spike.bounceDenominator)} (limit: 2.0%)`
      );
    }

    if (complaintSpike) {
      reasons.push(
        `complaint rate reached ${formatComplaintRate(row.complained, row.sent)} (limit: 0.08%)`
      );
    }

    alerts.push(`${label} ${reasons.join(" and ")}.`);
  }

  return alerts;
};

const IspMetricCell = ({
  col,
  danger = false,
  label,
  rate,
  rateWidthClass = "w-12",
  strongValue = false,
  value,
}: {
  readonly col: string;
  readonly danger?: boolean;
  readonly label: string;
  readonly rate: string | null;
  readonly rateWidthClass?: string;
  readonly strongValue?: boolean;
  readonly value: number;
}) => {
  let valueClass = "text-kumo-default";

  if (danger) {
    valueClass = "font-medium text-kumo-danger";
  } else if (strongValue) {
    valueClass = "font-medium text-kumo-strong";
  }

  const rateClass = danger
    ? "font-medium text-kumo-danger"
    : "text-kumo-subtle";

  return (
    <Table.Cell
      className="px-4 py-3 text-right align-middle whitespace-nowrap tabular-nums"
      data-col={col}
      role="cell"
    >
      <span
        aria-hidden="true"
        className="block text-xs text-kumo-subtle sm:hidden"
      >
        {label}
      </span>
      <span className={valueClass}>{formatCount(value)}</span>
      {rate === null ? null : (
        <span
          className={`ml-2 inline-block ${rateWidthClass} text-right text-xs max-sm:w-auto max-sm:text-left ${rateClass}`}
        >
          {rate}
        </span>
      )}
    </Table.Cell>
  );
};

const MailboxProviderRow = ({
  feedbackTracked,
  row,
  showHardBounces,
  trackClicks,
}: {
  readonly feedbackTracked: boolean;
  readonly row: CampaignIspBreakdown;
  readonly showHardBounces: boolean;
  readonly trackClicks: boolean;
}) => {
  const rawSpike = showHardBounces ? evaluateIspSpike(row) : null;
  const hardBounceSpike = rawSpike?.hardBounceSpike ?? false;
  const complaintSpike = feedbackTracked && (rawSpike?.complaintSpike ?? false);
  const hasSpike = hardBounceSpike || complaintSpike;
  const bounceDenominator = rawSpike?.bounceDenominator ?? row.sent;
  const primaryCount = feedbackTracked ? row.delivered : row.sent;
  const primaryRate = feedbackTracked ? pct(row.delivered, row.sent) : null;

  return (
    <Table.Row role="row">
      <Table.Cell
        className="px-4 py-3 text-left align-middle font-medium text-kumo-strong"
        data-col="provider"
        role="cell"
      >
        <span className="inline-flex items-center gap-2">
          <QuiltStatusBlock tone={hasSpike ? "danger" : "ink"} />
          <span>{MAILBOX_PROVIDER_LABEL[row.provider]}</span>
        </span>
      </Table.Cell>
      <IspMetricCell
        col="delivered"
        label={feedbackTracked ? "Delivered" : "Sent"}
        rate={primaryRate}
        strongValue
        value={primaryCount}
      />
      {showHardBounces ? (
        <IspMetricCell
          col="hardBounced"
          danger={hardBounceSpike}
          label="Hard bounced"
          rate={formatHardBounceRate(row.hardBounced, bounceDenominator)}
          rateWidthClass="w-11"
          value={row.hardBounced}
        />
      ) : null}
      {feedbackTracked ? (
        <IspMetricCell
          col="complained"
          danger={complaintSpike}
          label="Complained"
          rate={formatComplaintRate(row.complained, row.sent)}
          value={row.complained}
        />
      ) : null}
      {trackClicks ? (
        <IspMetricCell
          col="clicked"
          label="Clicked"
          rate={pct(row.clicked, feedbackTracked ? row.delivered : row.sent)}
          value={row.clicked}
        />
      ) : null}
    </Table.Row>
  );
};

const DeliverabilitySpikeAlert = ({
  spikeAlerts,
}: {
  readonly spikeAlerts: readonly string[];
}) => {
  if (spikeAlerts.length === 0) {
    return null;
  }

  return (
    <div
      className="flex items-start gap-2.5 rounded-xl border border-(--mq-danger-border) bg-(--mq-danger-bg) px-4 py-3 text-sm text-(--mq-danger-text)"
      role="alert"
    >
      <WarningIcon
        aria-hidden="true"
        className="mt-0.5 size-4 shrink-0 text-(--mq-danger-text)"
      />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-semibold">
          Single-provider deliverability spike detected
        </p>
        <p className="text-pretty">
          {spikeAlerts.join(" ")} Check DNS authentication and provider bounce
          logs for affected domains.
        </p>
      </div>
    </div>
  );
};

const MailboxProvidersLedger = ({
  feedbackTracked,
  hideSpikeAlert = false,
  rows,
  trackClicks,
}: {
  readonly feedbackTracked: boolean;
  readonly hideSpikeAlert?: boolean;
  readonly rows: readonly CampaignIspBreakdown[];
  readonly trackClicks: boolean;
}) => {
  if (rows.length === 0) {
    return null;
  }

  const showHardBounces =
    feedbackTracked || rows.some((row) => row.bounced > 0);

  const spikeAlerts = showHardBounces
    ? ispSpikeMessages(rows, feedbackTracked)
    : [];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold text-kumo-strong">
          Mailbox providers
        </h2>
        <span className="text-xs text-kumo-subtle">
          Grouped by recipient domain
        </span>
      </div>

      {hideSpikeAlert ? null : (
        <DeliverabilitySpikeAlert spikeAlerts={spikeAlerts} />
      )}

      <LayerCard className="overflow-hidden">
        <Table
          aria-label="Mailbox providers"
          className="mq-isp-table w-full border-collapse text-sm"
        >
          <Table.Header>
            <Table.Row className="border-b border-kumo-hairline">
              <Table.Head className="px-4 py-2.5 text-left">
                Provider
              </Table.Head>
              <Table.Head className="px-4 py-2.5 text-right">
                {feedbackTracked ? "Delivered" : "Sent"}
              </Table.Head>
              {showHardBounces ? (
                <Table.Head className="px-4 py-2.5 text-right">
                  Hard bounced
                </Table.Head>
              ) : null}
              {feedbackTracked ? (
                <Table.Head className="px-4 py-2.5 text-right">
                  Complained
                </Table.Head>
              ) : null}
              {trackClicks ? (
                <Table.Head className="px-4 py-2.5 text-right">
                  Clicked
                </Table.Head>
              ) : null}
            </Table.Row>
          </Table.Header>
          <Table.Body className="divide-y divide-kumo-hairline">
            {rows.map((row) => (
              <MailboxProviderRow
                feedbackTracked={feedbackTracked}
                key={row.provider}
                row={row}
                showHardBounces={showHardBounces}
                trackClicks={trackClicks}
              />
            ))}
          </Table.Body>
        </Table>
      </LayerCard>
    </div>
  );
};

const ReportLoadFailed = ({
  onRetry,
  retrying,
  returnFocusTo,
}: {
  onRetry: () => void;
  retrying: boolean;
  returnFocusTo: React.RefObject<HTMLElement | null>;
}) => {
  const container = useRef<HTMLDivElement>(null);

  // WARNING: when Try again succeeds and unmounts, focus would drop to body unless moved to the report section that took its place.
  useLayoutEffect(() => {
    const node = container.current;
    const target = returnFocusTo.current;

    return () => {
      if (node?.contains(document.activeElement)) {
        target?.focus({ preventScroll: true });
      }
    };
  }, [returnFocusTo]);

  return (
    <div
      className="flex flex-col items-start gap-3 rounded-xl border border-kumo-line bg-kumo-elevated px-4 py-3"
      ref={container}
      role="alert"
    >
      <div className="flex items-start gap-2.5">
        <span className="flex h-lh shrink-0 items-center text-sm">
          <QuiltStatusBlock tone="slot" />
        </span>
        <p className="text-sm font-medium text-kumo-strong">
          Couldn’t load the campaign report
        </p>
      </div>
      <p className="text-sm text-kumo-subtle">
        Mailquilt couldn’t reach the server for delivery counts. The email sent
        to recipients is shown below.
      </p>
      <BusyButton
        busy={retrying}
        busyLabel="Trying again…"
        onClick={onRetry}
        size="sm"
        type="button"
        variant="secondary"
      >
        Try again
      </BusyButton>
    </div>
  );
};

/** Resolves untracked-feedback notice copy and whether to render the setup link. */
export const untrackedFeedbackNoticeOf = ({
  canManage,
  connection,
}: {
  readonly canManage: boolean;
  readonly connection: ProviderConnection | undefined;
}) => {
  const nowTracked =
    connection !== undefined && isFeedbackCapableConnection(connection);

  const isSmtp = connection?.provider === "smtp";

  const recordedLead = isSmtp
    ? "Immediate SMTP rejections and unsubscribes"
    : "Send-time failures and unsubscribes";

  let body = `${recordedLead} are recorded, along with opens and clicks when enabled. Set up bounce and complaint tracking on your provider connection so future sends track delayed bounces and complaints.`;

  if (nowTracked) {
    body = `${recordedLead} were recorded, along with opens and clicks when enabled. ${connection.name} now has bounce tracking configured, so future sends will track delayed bounces and complaints.`;
  } else if (connection !== undefined && canManage) {
    body = isSmtp
      ? `${recordedLead} are recorded, along with opens and clicks when enabled. Connect a bounce mailbox or feedback webhook on ${connection.name} so future sends track delayed bounces and complaints.`
      : `${recordedLead} are recorded, along with opens and clicks when enabled. Set up bounce and complaint webhooks on ${connection.name} so future sends track delayed bounces and complaints.`;
  } else if (connection !== undefined) {
    body = isSmtp
      ? `${recordedLead} are recorded, along with opens and clicks when enabled. Ask an organization admin or owner to set up bounce tracking on ${connection.name} for future sends.`
      : `${recordedLead} are recorded, along with opens and clicks when enabled. Ask an organization admin or owner to set up bounce and complaint webhooks on ${connection.name} for future sends.`;
  }

  return {
    body,
    setupHref:
      canManage && connection !== undefined && !nowTracked
        ? `/providers/${connection.id}/bounces`
        : null,
  };
};

const UntrackedFeedbackNotice = ({
  canManage,
  connection,
}: {
  readonly canManage: boolean;
  readonly connection: ProviderConnection | undefined;
}) => {
  const { body, setupHref } = untrackedFeedbackNoticeOf({
    canManage,
    connection,
  });

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-dashed border-(--mq-logo-slot) px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="flex flex-col gap-1">
        <p className="text-sm font-medium text-kumo-strong">
          Delayed bounces and spam complaints weren’t tracked for this campaign
        </p>
        <p className="text-sm text-kumo-subtle">{body}</p>
      </div>
      {setupHref === null ? null : (
        <LinkButton
          className="shrink-0 self-start sm:self-center"
          href={setupHref}
          size="sm"
          variant="secondary"
        >
          Set up bounce tracking
        </LinkButton>
      )}
    </div>
  );
};

const reportScopeNote = (campaign: Campaign) => {
  if (campaign.status === "cancelled") {
    return `Partial report: ${formatCount(campaign.recipients.sent)} sent before cancellation`;
  }

  if (campaign.status === "paused") {
    return `Paused report: ${formatCount(campaign.recipients.sent)} sent so far`;
  }

  if (campaign.status === "sending") {
    return "Live report: updates as delivery feedback arrives";
  }

  return "Totals are kept after raw events expire";
};

/** Whether the full or partial Campaign report should be shown. */
export const shouldShowCampaignReport = (campaign: Campaign) => {
  if (campaign.status === "sent") {
    return true;
  }

  const hasDeliveryActivity =
    campaign.recipients.sent > 0 || campaign.recipients.failed > 0;

  if (!hasDeliveryActivity) {
    return false;
  }

  return (
    campaign.status === "cancelled" ||
    campaign.status === "paused" ||
    campaign.status === "sending"
  );
};

const EngagementClickMetrics = ({
  legacyClicks,
  report,
  trackClicks,
}: {
  readonly legacyClicks: boolean;
  readonly report: CampaignReport;
  readonly trackClicks: boolean;
}) => {
  if (!trackClicks) {
    return (
      <p className="py-2.5 text-sm text-kumo-subtle">
        Click tracking was off for this campaign.
      </p>
    );
  }

  if (legacyClicks) {
    return (
      <LedgerRow
        detail="Recorded before bot-click filtering"
        label="Clicked"
        rate={pct(report.clicked, report.delivered)}
        tone="ink"
        value={report.clicked}
      />
    );
  }

  const hasNonHumanClicks = report.botClicks > 0 || report.reviewClicks > 0;
  const showRawClicksRow = report.clicked > 0 || hasNonHumanClicks;
  const hasPrivacyUntracked = report.untrackedDeliveredCount > 0;

  const clickDenominator = hasPrivacyUntracked
    ? report.trackedDeliveredCount
    : report.delivered;

  const baseVerifiedHumanDetail =
    hasNonHumanClicks || report.clicked === 0
      ? "Excludes automated scanner and prefetch clicks"
      : "No automated bot clicks detected";

  const verifiedHumanDetail = hasPrivacyUntracked
    ? `${formatCount(report.humanClicked)} of ${formatCount(clickDenominator)} tracked deliveries`
    : baseVerifiedHumanDetail;

  return (
    <>
      <LedgerRow
        detail={verifiedHumanDetail}
        label="Verified human clicks"
        rate={pct(report.humanClicked, clickDenominator)}
        tone="ink"
        value={report.humanClicked}
      />
      {showRawClicksRow ? (
        <LedgerRow
          detail={filteredClickCountsDetail(
            report.botClicks,
            report.reviewClicks
          )}
          label="Raw clicks"
          rate={pct(report.clicked, clickDenominator)}
          tone="grey"
          value={report.clicked}
        />
      ) : null}
    </>
  );
};

const reportHeroSummaryOf = (
  report: CampaignReport,
  connection: ProviderConnection | undefined
) => {
  const acceptedBy = connection?.provider === "smtp" ? "SMTP" : "provider";

  if (!report.feedbackTracked) {
    return {
      acceptedBy,
      heroSubtitle:
        report.failed > 0
          ? `accepted by ${acceptedBy} (${formatCount(report.failed)} couldn’t be sent)`
          : `accepted by ${acceptedBy}`,
      heroValue: formatCount(report.sent),
    };
  }

  return {
    acceptedBy,
    heroSubtitle:
      report.failed > 0
        ? `delivered (${formatCount(report.delivered)} of ${formatCount(report.sent)} sent, ${formatCount(report.failed)} couldn’t be sent)`
        : `delivered (${formatCount(report.delivered)} of ${formatCount(report.sent)} sent)`,
    heroValue: pct(report.delivered, report.sent),
  };
};

const openMetricsOf = (campaign: Campaign, report: CampaignReport) => {
  const isOpenOnlyWithUntracked =
    campaign.trackOpens &&
    !campaign.trackClicks &&
    report.untrackedDeliveredCount > 0;

  const denominator = isOpenOnlyWithUntracked
    ? report.trackedDeliveredCount
    : report.delivered;

  if (isOpenOnlyWithUntracked) {
    const trackedSummary = `${formatCount(report.opened)} of ${formatCount(denominator)} tracked deliveries`;

    return {
      denominator,
      detail: report.opensInflatedByPrivacyProtection
        ? `${trackedSummary}. Inflated by Apple Mail Privacy Protection pre-fetches`
        : trackedSummary,
    };
  }

  return {
    denominator,
    detail: report.opensInflatedByPrivacyProtection
      ? "Inflated by Apple Mail Privacy Protection pre-fetches"
      : undefined,
  };
};

const UntrackedDeliveriesNotice = ({
  campaign,
  report,
}: {
  readonly campaign: Campaign;
  readonly report: CampaignReport;
}) => {
  if (
    report.untrackedDeliveredCount <= 0 ||
    (!campaign.trackClicks && !campaign.trackOpens)
  ) {
    return null;
  }

  const denominatorLabel = campaign.trackClicks
    ? "Verified human CTR"
    : "Open rate";

  return (
    <div
      className="rounded-xl border border-kumo-hairline bg-kumo-elevated px-4 py-3 text-sm text-kumo-default"
      role="status"
    >
      <span className="font-medium text-kumo-strong">
        {formatCount(report.untrackedDeliveredCount)}{" "}
        {report.untrackedDeliveredCount === 1
          ? "recipient received"
          : "recipients received"}{" "}
        this campaign without tracking
      </span>{" "}
      due to organization privacy defaults or individual tracking consent.{" "}
      {denominatorLabel} uses{" "}
      <span className="tabular-nums">
        {formatCount(report.trackedDeliveredCount)}
      </span>{" "}
      tracked deliveries as its denominator.
    </div>
  );
};

const ReportLedger = ({
  campaign,
  canManage,
  connection,
  organizationId,
  report,
}: {
  campaign: Campaign;
  canManage: boolean;
  connection: ProviderConnection | undefined;
  organizationId: OrganizationId;
  report: CampaignReport;
}) => {
  const tSending = useT("sending");
  const attempted = report.sent + report.failed;
  const bounceDenominator = bounceDenominatorOf(report, report.sent);

  const bounceDetail =
    report.bounced > 0
      ? `${formatCount(report.hardBounced)} hard, ${formatCount(report.softBounced)} soft. Auto-pause limit: 2.0% hard bounces`
      : "Auto-pause limit: 2.0% hard bounces";

  const syncBounceDetail =
    report.bounced > 0
      ? `Includes ${formatCount(report.bounced)} ${report.bounced === 1 ? "bounce" : "bounces"} rejected at send time`
      : "Rejected or unreachable before the mail server accepted them";

  const legacyClicks = isLegacyClickReport(report);
  const openMetrics = openMetricsOf(campaign, report);

  const { acceptedBy, heroSubtitle, heroValue } = reportHeroSummaryOf(
    report,
    connection
  );

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="mq-stat-value-lg">{heroValue}</span>
            <span className="text-sm text-kumo-subtle">{heroSubtitle}</span>
          </div>
          <span className="text-xs text-kumo-subtle">
            {reportScopeNote(campaign)}
          </span>
        </div>
        <ProportionalBar report={report} />
      </div>

      <div className="grid gap-8 lg:grid-cols-2 lg:gap-12">
        <div className="flex flex-col gap-1">
          <h2 className="pb-1 text-base font-semibold text-kumo-strong">
            {tSending("campaignsReportDeliveryHeading")}
          </h2>
          {report.feedbackTracked ? (
            <>
              <LedgerRow
                label={tSending("campaignsReportDelivered")}
                rate={pct(report.delivered, report.sent)}
                tone="ink"
                value={report.delivered}
              />
              <LedgerRow
                detail={bounceDetail}
                label={tSending("campaignsReportBounced")}
                rate={pct(report.bounced, bounceDenominator)}
                tone="danger"
                value={report.bounced}
              />
              {report.failed > 0 ? (
                <LedgerRow
                  detail="Rejected or unreachable before the mail server accepted them"
                  label={tSending("campaignsReportCouldntBeSent")}
                  rate={pct(report.failed, attempted)}
                  tone="grey"
                  value={report.failed}
                />
              ) : null}
              <LedgerRow
                detail="Auto-pause limit: 0.08%"
                label={tSending("campaignsReportComplained")}
                rate={pct(report.complained, report.sent)}
                tone="pale"
                value={report.complained}
              />
              <LedgerRow
                label={tSending("campaignsReportUnsubscribed")}
                rate={pct(report.unsubscribed, report.sent)}
                tone="grey"
                value={report.unsubscribed}
              />
            </>
          ) : (
            <>
              <LedgerRow
                label={tSending("campaignsReportAcceptedBy", {
                  provider: acceptedBy,
                })}
                rate={pct(report.sent, attempted)}
                tone="ink"
                value={report.sent}
              />
              {report.failed > 0 ? (
                <LedgerRow
                  detail={syncBounceDetail}
                  label={tSending("campaignsReportCouldntBeSent")}
                  rate={pct(report.failed, attempted)}
                  tone="danger"
                  value={report.failed}
                />
              ) : null}
              <LedgerRow
                label={tSending("campaignsReportUnsubscribed")}
                rate={pct(report.unsubscribed, report.sent)}
                tone="grey"
                value={report.unsubscribed}
              />
            </>
          )}
        </div>

        <div className="flex flex-col gap-1">
          <h2 className="pb-1 text-base font-semibold text-kumo-strong">
            {tSending("campaignsReportEngagementHeading")}
          </h2>
          {campaign.trackOpens || campaign.trackClicks ? (
            <>
              {campaign.trackOpens ? (
                <LedgerRow
                  detail={openMetrics.detail}
                  label={tSending("campaignsReportOpened")}
                  rate={pct(report.opened, openMetrics.denominator)}
                  tone="ink"
                  value={report.opened}
                />
              ) : (
                <p className="border-b border-kumo-hairline py-2.5 text-sm text-kumo-subtle">
                  {tSending("campaignsReportOpenTrackingOff")}
                </p>
              )}
              <EngagementClickMetrics
                legacyClicks={legacyClicks}
                report={report}
                trackClicks={campaign.trackClicks}
              />
              {report.untrackedDeliveredCount > 0 ? (
                <LedgerRow
                  detail="Delivered without tracking pixels or personalized click links"
                  label={tSending("campaignsReportPrivacyProtected")}
                  rate={pct(report.untrackedDeliveredCount, report.delivered)}
                  tone="pale"
                  value={report.untrackedDeliveredCount}
                />
              ) : null}
            </>
          ) : (
            <div className="flex flex-col gap-1.5 rounded-xl border border-dashed border-(--mq-logo-slot) px-4 py-3">
              <p className="text-sm font-medium text-kumo-strong">
                {tSending("campaignsReportTrackingOffTitle")}
              </p>
              <p className="text-sm text-kumo-subtle">
                {tSending("campaignsReportTrackingOffDescription")}
              </p>
            </div>
          )}
        </div>
      </div>

      {report.feedbackTracked ? null : (
        <UntrackedFeedbackNotice
          canManage={canManage}
          connection={connection}
        />
      )}

      <UntrackedDeliveriesNotice campaign={campaign} report={report} />

      {report.abTest === null ? null : (
        <>
          <DeliverabilitySpikeAlert
            spikeAlerts={
              report.feedbackTracked ||
              report.ispBreakdown.some((row) => row.bounced > 0)
                ? ispSpikeMessages(report.ispBreakdown, report.feedbackTracked)
                : []
            }
          />
          <AbTestComparisonLedger
            ab={report.abTest}
            campaign={campaign}
            organizationId={organizationId}
          />
        </>
      )}

      <MailboxProvidersLedger
        feedbackTracked={report.feedbackTracked}
        hideSpikeAlert={report.abTest !== null}
        rows={report.ispBreakdown}
        trackClicks={campaign.trackClicks}
      />

      {campaign.trackClicks ? (
        <LinkClicksLedger legacy={legacyClicks} links={report.links} />
      ) : null}
    </div>
  );
};

/**
 * Delivery and engagement ledger for a sent Campaign, shown above the
 * read-only email summary. Waits quietly inline while loading, and shows an
 * inline retry panel if the report request fails while keeping the email
 * readable below.
 */
export const CampaignReportSection = ({
  campaign,
  canManage = false,
  connection,
  organizationId,
  reportQuery,
}: {
  campaign: Campaign;
  canManage?: boolean;
  connection?: ProviderConnection;
  organizationId: OrganizationId;
  reportQuery?: ReturnType<typeof useCampaignReport>;
}) => {
  const tSending = useT("sending");
  const sectionRef = useRef<HTMLElement>(null);
  const visible = shouldShowCampaignReport(campaign);
  const poll = campaign.status === "sending";

  const internalReport = useCampaignReport(
    organizationId,
    campaign.id,
    visible && reportQuery === undefined,
    { poll }
  );

  const report = reportQuery ?? internalReport;

  if (!visible) {
    return null;
  }

  let body: React.ReactNode;
  let deliveryIssues: React.ReactNode = null;

  if (loadingFirstTime(report)) {
    body = (
      <output
        aria-label={tSending("campaignsReportLoadingAria")}
        className="flex min-h-36 items-center justify-center"
      >
        <PatchLoader />
      </output>
    );
  } else if (report.data === undefined) {
    body = (
      <ReportLoadFailed
        onRetry={() => report.refetch()}
        retrying={report.isFetching}
        returnFocusTo={sectionRef}
      />
    );
  } else {
    const hasDeliveryIssues =
      report.data.hardBounced +
        report.data.softBounced +
        report.data.complained +
        report.data.failed >
      0;

    body = (
      <ReportLedger
        campaign={campaign}
        canManage={canManage}
        connection={connection}
        organizationId={organizationId}
        report={report.data}
      />
    );
    deliveryIssues = hasDeliveryIssues ? (
      <CampaignDeliveryIssues
        campaignId={campaign.id}
        key={`${organizationId}:${campaign.id}`}
        organizationId={organizationId}
        report={report.data}
      />
    ) : null;
  }

  return (
    <>
      <section
        aria-label="Campaign report"
        className="mb-8 outline-none"
        ref={sectionRef}
        tabIndex={-1}
      >
        {body}
      </section>
      {deliveryIssues}
    </>
  );
};
