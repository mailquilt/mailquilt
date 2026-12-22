/* oxlint-disable jsx-a11y/prefer-tag-over-role -- WARNING: LinkClicksLedger uses CSS Grid rows to align columns on desktop and restack on phones, which drops native <table> semantics in Safari, so each element keeps its ARIA table role explicitly. */
import { Button, LinkButton } from "@cloudflare/kumo";
import {
  exceedsComplaintRateLimit,
  exceedsHardBounceRateLimit,
  formatComplaintRate,
  formatHardBounceRate,
  isFeedbackCapableConnection,
} from "@repo/domain";
import type {
  Campaign,
  CampaignLinkClick,
  CampaignReport,
  OrganizationId,
  ProviderConnection,
} from "@repo/domain";
import { useLayoutEffect, useRef } from "react";

import { loadingFirstTime } from "../api.ts";
import { formatCount } from "../audience/format.ts";
import { ArrowSquareOutIcon } from "../icons/icons.tsx";
import { PatchLoader } from "../layout/empty-state.tsx";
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

type BlockTone = "danger" | "grey" | "ink" | "pale" | "slot";

const StatusBlock = ({ tone }: { tone: BlockTone }) => {
  if (tone === "slot") {
    return (
      <span
        aria-hidden="true"
        className="inline-block size-2.5 shrink-0 rounded-xs border border-dashed border-(--mq-logo-slot)"
      />
    );
  }

  const bg = {
    danger: "bg-kumo-danger",
    grey: "bg-(--mq-patch-grey)",
    ink: "bg-(--mq-block-ink)",
    pale: "bg-(--mq-patch-pale)",
  }[tone];

  return (
    <span
      aria-hidden="true"
      className={`inline-block size-2.5 shrink-0 rounded-xs ${bg}`}
    />
  );
};

const ProportionalBar = ({ report }: { report: CampaignReport }) => {
  const attempted = report.sent + report.failed;

  if (attempted === 0) {
    return <div aria-hidden="true" className="mq-report-bar" />;
  }

  if (!report.feedbackTracked) {
    const sentPct = (report.sent / attempted) * ONE_HUNDRED;
    const failedPct = (report.failed / attempted) * ONE_HUNDRED;

    // SAFETY: a CSS custom property, which React passes through to the style attribute but CSSProperties doesn't list.
    const sentShare = { "--mq-share": `${sentPct}%` } as React.CSSProperties;

    // SAFETY: as above.
    const failedShare = {
      "--mq-share": `${failedPct}%`,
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

  const asyncBounced = Math.max(0, report.sent - report.delivered);
  const deliveredPct = (report.delivered / attempted) * ONE_HUNDRED;
  const bouncedPct = (asyncBounced / attempted) * ONE_HUNDRED;
  const failedPct = (report.failed / attempted) * ONE_HUNDRED;

  // SAFETY: a CSS custom property, which React passes through to the style attribute but CSSProperties doesn't list.
  const deliveredShare = {
    "--mq-share": `${deliveredPct}%`,
  } as React.CSSProperties;

  // SAFETY: as above.
  const bouncedShare = {
    "--mq-share": `${bouncedPct}%`,
  } as React.CSSProperties;

  // SAFETY: as above.
  const failedShare = { "--mq-share": `${failedPct}%` } as React.CSSProperties;

  return (
    <div aria-hidden="true" className="mq-report-bar">
      {report.delivered > 0 ? (
        <div
          className="mq-report-seg-delivered w-(--mq-share)"
          style={deliveredShare}
        />
      ) : null}
      {asyncBounced > 0 ? (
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
      <span className="flex h-lh shrink-0 items-center text-sm">
        <StatusBlock tone={tone} />
      </span>
    )}
    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      <div className="flex items-baseline justify-between gap-4">
        <span className="text-sm text-kumo-default">{label}</span>
        <div className="flex shrink-0 items-baseline gap-2.5 tabular-nums">
          <span className="text-sm font-medium text-kumo-strong">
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

const LinkClicksLedger = ({
  links,
}: {
  readonly links: readonly CampaignLinkClick[];
}) => {
  const hasLinks = links.length > 0;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between pb-1.5 sm:grid sm:grid-cols-[minmax(0,1fr)_4.75rem_4.75rem] sm:gap-4">
        <div className="inline-flex items-baseline gap-2">
          <h2 className="text-sm font-semibold text-kumo-strong">
            Link clicks
          </h2>
          {hasLinks ? (
            <span className="text-sm font-normal text-kumo-subtle tabular-nums">
              {formatCount(links.length)}
            </span>
          ) : null}
        </div>
        {hasLinks ? (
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
      </div>

      {hasLinks ? (
        <div aria-label="Link clicks" className="w-full" role="table">
          <div className="sr-only" role="rowgroup">
            <div role="row">
              <div role="columnheader">Link</div>
              <div role="columnheader">Unique</div>
              <div role="columnheader">Total</div>
            </div>
          </div>
          <div className="border-t border-kumo-hairline" role="rowgroup">
            {links.map((link) => (
              <div
                className="grid grid-cols-2 items-baseline gap-x-3 gap-y-1.5 border-b border-kumo-hairline py-3 text-sm leading-5.5 last:border-b-0 sm:grid-cols-[minmax(0,1fr)_4.75rem_4.75rem] sm:gap-4 sm:py-2.5"
                key={link.url}
                role="row"
              >
                <div className="min-w-0 max-sm:col-span-full" role="cell">
                  <TrackedLinkDestination url={link.url} />
                </div>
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
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-1.5 border-t border-kumo-hairline py-5">
          <div className="flex items-start gap-2">
            <span className="inline-flex h-lh shrink-0 items-center">
              <StatusBlock tone="slot" />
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
      className="flex flex-col items-start gap-3 rounded-xl border border-kumo-line bg-kumo-elevated px-5 py-4"
      ref={container}
      role="alert"
    >
      <div className="flex items-center gap-2.5">
        <StatusBlock tone="slot" />
        <p className="text-sm font-medium text-kumo-strong">
          Couldn’t load the campaign report
        </p>
      </div>
      <p className="text-sm text-kumo-subtle">
        Mailquilt couldn’t reach the server for delivery counts. The email sent
        to recipients is shown below.
      </p>
      <Button
        aria-disabled={retrying || undefined}
        onClick={() => {
          if (!retrying) {
            onRetry();
          }
        }}
        size="sm"
        type="button"
        variant="secondary"
      >
        {retrying ? "Trying again…" : "Try again"}
      </Button>
    </div>
  );
};

const UntrackedFeedbackNotice = ({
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

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-dashed border-(--mq-logo-slot) px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="flex flex-col gap-1">
        <p className="text-sm font-medium text-kumo-strong">
          Delayed bounces and spam complaints weren’t tracked for this campaign
        </p>
        <p className="text-sm text-kumo-subtle">{body}</p>
      </div>
      {canManage && connection !== undefined && !nowTracked ? (
        <LinkButton
          className="shrink-0 self-start sm:self-center"
          href={`/providers/${connection.id}/bounces`}
          size="sm"
          variant="secondary"
        >
          Set up bounce tracking
        </LinkButton>
      ) : null}
    </div>
  );
};

const reportScopeNote = (campaign: Campaign) => {
  if (campaign.status === "cancelled") {
    return `Partial report — ${formatCount(campaign.recipients.sent)} sent before cancellation`;
  }

  if (campaign.status === "sending" || campaign.status === "paused") {
    return "Live report — updates as delivery feedback arrives";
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

const ReportLedger = ({
  campaign,
  canManage,
  connection,
  report,
}: {
  campaign: Campaign;
  canManage: boolean;
  connection: ProviderConnection | undefined;
  report: CampaignReport;
}) => {
  const attempted = report.sent + report.failed;
  const bounceDenominator = bounceDenominatorOf(report, report.sent);

  const bounceDetail =
    report.bounced > 0
      ? `${formatCount(report.hardBounced)} hard, ${formatCount(report.softBounced)} soft. Auto-pause limit: 5% hard bounces`
      : "Auto-pause limit: 5% hard bounces";

  const syncBounceDetail =
    report.bounced > 0
      ? `Includes ${formatCount(report.bounced)} ${report.bounced === 1 ? "bounce" : "bounces"} rejected at send time`
      : "Rejected or unreachable before the mail server accepted them";

  const isSmtp = connection?.provider === "smtp";
  const acceptedBy = isSmtp ? "SMTP" : "provider";

  let heroValue = pct(report.delivered, report.sent);

  let heroSubtitle =
    report.failed > 0
      ? `delivered (${formatCount(report.delivered)} of ${formatCount(report.sent)} sent, ${formatCount(report.failed)} couldn’t be sent)`
      : `delivered (${formatCount(report.delivered)} of ${formatCount(report.sent)} sent)`;

  if (!report.feedbackTracked) {
    heroValue = formatCount(report.sent);
    heroSubtitle =
      report.failed > 0
        ? `accepted by ${acceptedBy} (${formatCount(report.failed)} couldn’t be sent)`
        : `accepted by ${acceptedBy}`;
  }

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
          <h2 className="pb-1 text-sm font-semibold text-kumo-strong">
            Delivery
          </h2>
          {report.feedbackTracked ? (
            <>
              <LedgerRow
                label="Delivered"
                rate={pct(report.delivered, report.sent)}
                tone="ink"
                value={report.delivered}
              />
              <LedgerRow
                detail={bounceDetail}
                label="Bounced"
                rate={pct(report.bounced, bounceDenominator)}
                tone="danger"
                value={report.bounced}
              />
              {report.failed > 0 ? (
                <LedgerRow
                  detail="Rejected or unreachable before the mail server accepted them"
                  label="Couldn’t be sent"
                  rate={pct(report.failed, attempted)}
                  tone="grey"
                  value={report.failed}
                />
              ) : null}
              <LedgerRow
                detail="Auto-pause limit: 0.2%"
                label="Complained"
                rate={pct(report.complained, report.sent)}
                tone="pale"
                value={report.complained}
              />
              <LedgerRow
                label="Unsubscribed"
                rate={pct(report.unsubscribed, report.sent)}
                tone="grey"
                value={report.unsubscribed}
              />
            </>
          ) : (
            <>
              <LedgerRow
                label={`Accepted by ${acceptedBy}`}
                rate={pct(report.sent, attempted)}
                tone="ink"
                value={report.sent}
              />
              {report.failed > 0 ? (
                <LedgerRow
                  detail={syncBounceDetail}
                  label="Couldn’t be sent"
                  rate={pct(report.failed, attempted)}
                  tone="danger"
                  value={report.failed}
                />
              ) : null}
              <LedgerRow
                label="Unsubscribed"
                rate={pct(report.unsubscribed, report.sent)}
                tone="grey"
                value={report.unsubscribed}
              />
            </>
          )}
        </div>

        <div className="flex flex-col gap-1">
          <h2 className="pb-1 text-sm font-semibold text-kumo-strong">
            Engagement
          </h2>
          {campaign.trackOpens || campaign.trackClicks ? (
            <>
              {campaign.trackOpens ? (
                <LedgerRow
                  detail={
                    report.opensInflatedByPrivacyProtection
                      ? "Inflated by Apple Mail Privacy Protection pre-fetches"
                      : undefined
                  }
                  label="Opened"
                  rate={pct(report.opened, report.delivered)}
                  tone="ink"
                  value={report.opened}
                />
              ) : (
                <p className="border-b border-kumo-hairline py-2.5 text-sm text-kumo-subtle">
                  Open tracking was off for this campaign.
                </p>
              )}
              {campaign.trackClicks ? (
                <LedgerRow
                  label="Clicked"
                  rate={pct(report.clicked, report.delivered)}
                  tone="ink"
                  value={report.clicked}
                />
              ) : (
                <p className="py-2.5 text-sm text-kumo-subtle">
                  Click tracking was off for this campaign.
                </p>
              )}
            </>
          ) : (
            <div className="flex flex-col gap-1.5 rounded-xl border border-dashed border-(--mq-logo-slot) px-4 py-4">
              <p className="text-sm font-medium text-kumo-strong">
                Open and click tracking were off
              </p>
              <p className="text-sm text-kumo-subtle">
                Links went straight to their destinations and no tracking pixel
                was added.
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

      {campaign.trackClicks ? <LinkClicksLedger links={report.links} /> : null}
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
        aria-label="Loading campaign report"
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

/**
 * Compact 4-cell live delivery health strip shown during Sample-first checks
 * and on automatically paused Campaigns, displaying exact Sent, Delivered,
 * Hard bounces, and Complaints with auto-pause limit sub-notes.
 */
export const CampaignHealthStrip = ({
  campaign,
  report,
}: {
  readonly campaign: Campaign;
  readonly report: CampaignReport | undefined;
}) => {
  const hasReport = report !== undefined;
  const sent = report?.sent ?? campaign.recipients.sent;
  const bounceDenominator = bounceDenominatorOf(report, sent);
  const delivered = report?.delivered ?? Math.max(0, sent);
  const hardBounced = report?.hardBounced ?? 0;
  const complained = report?.complained ?? 0;

  const hardBounceDanger =
    hasReport &&
    (campaign.pauseReason === "hard-bounce-rate" ||
      (campaign.pauseReason === "sample-failed" &&
        exceedsHardBounceRateLimit(hardBounced, bounceDenominator)));

  const complaintDanger =
    hasReport &&
    (campaign.pauseReason === "complaint-rate" ||
      (campaign.pauseReason === "sample-failed" &&
        exceedsComplaintRateLimit(complained, sent)));

  return (
    <section
      aria-label="Delivery health summary"
      className="mq-contact-summary mb-7"
    >
      <div className="mq-contact-summary-cell">
        <span className="text-xs text-kumo-subtle">Sent</span>
        <span className="text-sm font-semibold text-kumo-strong tabular-nums">
          {formatCount(sent)}
        </span>
      </div>
      <div className="mq-contact-summary-cell">
        <span className="text-xs text-kumo-subtle">Delivered</span>
        <span className="text-sm font-semibold text-kumo-strong tabular-nums">
          {hasReport ? formatCount(delivered) : "—"}
        </span>
      </div>
      <div className="mq-contact-summary-cell">
        <span className="text-xs text-kumo-subtle">Hard bounces</span>
        <span
          className={`text-sm font-semibold tabular-nums ${hardBounceDanger ? "text-kumo-danger" : "text-kumo-strong"}`}
        >
          {hasReport
            ? `${formatCount(hardBounced)} (${formatHardBounceRate(hardBounced, bounceDenominator)})`
            : "—"}
        </span>
        <span className="text-xs text-kumo-subtle">Auto-pause limit: 5%</span>
      </div>
      <div className="mq-contact-summary-cell">
        <span className="text-xs text-kumo-subtle">Complaints</span>
        <span
          className={`text-sm font-semibold tabular-nums ${complaintDanger ? "text-kumo-danger" : "text-kumo-strong"}`}
        >
          {hasReport
            ? `${formatCount(complained)} (${formatComplaintRate(complained, sent)})`
            : "—"}
        </span>
        <span className="text-xs text-kumo-subtle">Auto-pause limit: 0.2%</span>
      </div>
    </section>
  );
};
