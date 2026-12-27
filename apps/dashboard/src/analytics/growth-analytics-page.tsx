import { Banner, LayerCard, Link } from "@cloudflare/kumo";
import type {
  EngagementDailyBucket,
  GrowthAnalytics,
  GrowthAnalyticsWindowParam,
  GrowthDailyBucket,
  List,
  ListId,
  Organization,
} from "@repo/domain";
import { DateTime } from "effect";

import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { useLists } from "../audience/audience-api.ts";
import { formatCount } from "../audience/format.ts";
import { SquareChip } from "../brand/quilt-block.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { SearchablePicker } from "../layout/searchable-picker.tsx";
import type { SearchablePickerOption } from "../layout/searchable-picker.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { Table } from "../layout/table.tsx";
import { Tabs } from "../layout/tabs.tsx";
import { useGrowthAnalytics } from "./growth-analytics-api.ts";

export interface GrowthAnalyticsSearch {
  readonly days?: GrowthAnalyticsWindowParam | undefined;
  readonly listId?: ListId | undefined;
}

const ALL_LISTS_VALUE = "__all__";

const WINDOW_TABS = [
  { label: "7 days", value: "7" },
  { label: "30 days", value: "30" },
  { label: "90 days", value: "90" },
] as const;

const isWindowParam = (value: string): value is GrowthAnalyticsWindowParam =>
  value === "7" || value === "30" || value === "90";

const formatPercent = (ratio: number) =>
  `${(Math.max(0, ratio) * 100).toFixed(1)}%`;

const formatSignedPercent = (ratio: number) => {
  const pct = (ratio * 100).toFixed(1);

  return ratio > 0 ? `+${pct}%` : `${pct}%`;
};

const formatSignedCount = (value: number) =>
  value > 0 ? `+${formatCount(value)}` : formatCount(value);

const formatShortUtcDay = (isoDay: string) => {
  const parsed = new Date(`${isoDay}T00:00:00Z`);

  if (Number.isNaN(parsed.getTime())) {
    return isoDay;
  }

  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(parsed);
};

const formatSentDate = (sentAt: DateTime.Utc | null) =>
  sentAt === null
    ? "Not sent"
    : new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium",
      }).format(DateTime.toDateUtc(sentAt));

const KpiStrip = ({ analytics }: { readonly analytics: GrowthAnalytics }) => {
  const { summary } = analytics;

  const totalChurn =
    summary.unsubscribed +
    summary.optedOut +
    summary.bounced +
    summary.complained;

  return (
    <section
      aria-label="Growth and engagement summary"
      className="mt-6 grid grid-cols-2 gap-x-6 gap-y-5 border-y border-kumo-hairline py-5 lg:grid-cols-4"
    >
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-xs font-medium text-kumo-subtle">
          Active subscribed
        </span>
        <span className="font-display text-2xl font-semibold text-kumo-strong tabular-nums">
          {formatCount(summary.activeSubscribedContacts)}
        </span>
        <span className="text-xs text-kumo-subtle tabular-nums">
          {formatSignedPercent(summary.growthRate)} over {analytics.windowDays}d
        </span>
      </div>

      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-xs font-medium text-kumo-subtle">
          Net subscriber growth
        </span>
        <span className="font-display text-2xl font-semibold text-kumo-strong tabular-nums">
          {formatSignedCount(summary.netDelta)}
        </span>
        <span className="text-xs text-kumo-subtle tabular-nums">
          +{formatCount(summary.newContacts)} new, {formatCount(totalChurn)}{" "}
          lost
        </span>
      </div>

      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-xs font-medium text-kumo-subtle">
          Verified human CTR
        </span>
        <span className="font-display text-2xl font-semibold text-kumo-strong tabular-nums">
          {formatPercent(summary.verifiedHumanCtr)}
        </span>
        <span className="text-xs text-kumo-subtle tabular-nums">
          {formatCount(summary.totalHumanClicked)} human,{" "}
          {formatCount(summary.totalBotClicked)} bot/NHI filtered
        </span>
      </div>

      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-xs font-medium text-kumo-subtle">
          Sends & opens
        </span>
        <span className="font-display text-2xl font-semibold text-kumo-strong tabular-nums">
          {formatCount(summary.totalSent)}
        </span>
        <span className="text-xs text-kumo-subtle tabular-nums">
          {formatCount(summary.totalOpened)} opens recorded
        </span>
      </div>
    </section>
  );
};

const SubscriberGrowthChart = ({
  series,
  windowDays,
}: {
  readonly series: readonly GrowthDailyBucket[];
  readonly windowDays: number;
}) => {
  const width = 640;
  const height = 210;
  const padX = 12;
  const padTop = 16;
  const padBottom = 26;
  const plotHeight = height - padTop - padBottom;
  const baselineY = padTop + plotHeight * 0.62;
  const positiveSpan = baselineY - padTop;
  const negativeSpan = padTop + plotHeight - baselineY;

  let maxPositive = 1;
  let maxNegative = 1;

  for (const point of series) {
    const churn =
      point.unsubscribed + point.optedOut + point.bounced + point.complained;

    if (point.newContacts > maxPositive) {
      maxPositive = point.newContacts;
    }

    if (churn > maxNegative) {
      maxNegative = churn;
    }
  }

  const slotWidth =
    series.length > 0 ? (width - padX * 2) / series.length : width - padX * 2;

  const barWidth = Math.max(3, Math.min(18, slotWidth * 0.68));
  const firstDay = series[0]?.date;
  const midDay = series[Math.floor(series.length / 2)]?.date;
  const lastDay = series.at(-1)?.date;

  const totalNew = series.reduce((sum, item) => sum + item.newContacts, 0);
  const totalUnsub = series.reduce((sum, item) => sum + item.unsubscribed, 0);
  const totalOptOut = series.reduce((sum, item) => sum + item.optedOut, 0);

  const totalSuppressed = series.reduce(
    (sum, item) => sum + item.bounced + item.complained,
    0
  );

  const hasData =
    totalNew > 0 || totalUnsub > 0 || totalOptOut > 0 || totalSuppressed > 0;

  return (
    <figure
      aria-label={`Daily subscriber growth and churn over the last ${windowDays} days`}
      className="flex flex-col gap-3 border-b border-kumo-hairline pb-7"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="font-display text-lg font-semibold text-kumo-strong">
            Subscriber growth
          </h2>
          <p className="text-sm text-kumo-subtle">
            Daily new contacts above the baseline and unsubscribes, opt-outs,
            and suppressions below.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-kumo-subtle">
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block size-2.5 rounded-xs bg-kumo-brand"
            />
            New ({formatCount(totalNew)})
          </span>
          <span className="inline-flex items-center gap-1.5">
            <svg
              aria-hidden="true"
              className="size-2.5 shrink-0"
              viewBox="0 0 10 10"
            >
              <rect fill="var(--mq-accent)" height="10" rx="2" width="10" />
            </svg>
            Churn ({formatCount(totalUnsub + totalOptOut + totalSuppressed)})
          </span>
        </div>
      </div>

      {hasData ? (
        <>
          <svg
            aria-hidden="true"
            className="h-52 w-full overflow-visible"
            preserveAspectRatio="none"
            viewBox={`0 0 ${width} ${height}`}
          >
            <line
              stroke="var(--color-kumo-hairline)"
              strokeDasharray="3 3"
              strokeWidth="1"
              x1={padX}
              x2={width - padX}
              y1={padTop}
              y2={padTop}
            />
            <line
              stroke="var(--color-kumo-line)"
              strokeWidth="1"
              x1={padX}
              x2={width - padX}
              y1={baselineY}
              y2={baselineY}
            />
            {series.map((point, index) => {
              const cx = padX + index * slotWidth + slotWidth / 2;
              const x = cx - barWidth / 2;

              const churn =
                point.unsubscribed +
                point.optedOut +
                point.bounced +
                point.complained;

              const newH =
                point.newContacts > 0
                  ? Math.max(
                      2,
                      (point.newContacts / maxPositive) * positiveSpan
                    )
                  : 0;

              const churnH =
                churn > 0
                  ? Math.max(2, (churn / maxNegative) * negativeSpan)
                  : 0;

              return (
                <g key={point.date}>
                  {newH > 0 ? (
                    <rect
                      fill="var(--mq-block-ink)"
                      height={newH}
                      rx={1.5}
                      width={barWidth}
                      x={x}
                      y={baselineY - newH}
                    />
                  ) : null}
                  {churnH > 0 ? (
                    <rect
                      fill="var(--mq-accent)"
                      height={churnH}
                      opacity={0.85}
                      rx={1.5}
                      width={barWidth}
                      x={x}
                      y={baselineY + 1}
                    />
                  ) : null}
                </g>
              );
            })}
          </svg>

          <div className="flex items-center justify-between text-xs text-kumo-subtle tabular-nums">
            <span>
              {firstDay === undefined ? "" : formatShortUtcDay(firstDay)}
            </span>
            <span>{midDay === undefined ? "" : formatShortUtcDay(midDay)}</span>
            <span>
              {lastDay === undefined ? "" : formatShortUtcDay(lastDay)}
            </span>
          </div>
        </>
      ) : (
        <div className="flex h-36 items-center justify-center rounded-lg border border-kumo-hairline bg-kumo-recessed px-4 text-center text-sm text-kumo-subtle">
          No subscriber additions or churn recorded in the last {windowDays}{" "}
          days.
        </div>
      )}

      <figcaption className="flex flex-col gap-3 pt-1">
        <div className="flex flex-wrap gap-2">
          <SquareChip>Unsubscribed: {formatCount(totalUnsub)}</SquareChip>
          <SquareChip>Opted out: {formatCount(totalOptOut)}</SquareChip>
          <SquareChip>
            Bounced & complained: {formatCount(totalSuppressed)}
          </SquareChip>
        </div>
        {series.length > 0 ? (
          <details className="text-xs text-kumo-subtle">
            <summary className="inline-flex min-h-6 cursor-pointer items-center font-medium text-kumo-strong hover:underline">
              Daily growth breakdown ({series.length} days)
            </summary>
            <div className="mt-2 max-h-60 overflow-auto rounded-lg border border-kumo-hairline">
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.Head>Date (UTC)</Table.Head>
                    <Table.Head className="text-right">New</Table.Head>
                    <Table.Head className="text-right">Unsub</Table.Head>
                    <Table.Head className="text-right">Opt-out</Table.Head>
                    <Table.Head className="text-right">Suppressed</Table.Head>
                    <Table.Head className="text-right">Net</Table.Head>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {series.map((point) => (
                    <Table.Row key={point.date}>
                      <Table.Cell className="whitespace-nowrap tabular-nums">
                        {formatShortUtcDay(point.date)}
                      </Table.Cell>
                      <Table.Cell className="text-right tabular-nums">
                        {formatCount(point.newContacts)}
                      </Table.Cell>
                      <Table.Cell className="text-right tabular-nums">
                        {formatCount(point.unsubscribed)}
                      </Table.Cell>
                      <Table.Cell className="text-right tabular-nums">
                        {formatCount(point.optedOut)}
                      </Table.Cell>
                      <Table.Cell className="text-right tabular-nums">
                        {formatCount(point.bounced + point.complained)}
                      </Table.Cell>
                      <Table.Cell className="text-right font-medium text-kumo-strong tabular-nums">
                        {formatSignedCount(point.netGrowth)}
                      </Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table>
            </div>
          </details>
        ) : null}
      </figcaption>
    </figure>
  );
};

const polylinePoints = (
  values: readonly number[],
  maxVal: number,
  width: number,
  padX: number,
  padTop: number,
  plotHeight: number
) => {
  if (values.length === 0) {
    return "";
  }

  const usableWidth = width - padX * 2;

  return values
    .map((val, index) => {
      const x =
        values.length === 1
          ? padX + usableWidth / 2
          : padX + (index / (values.length - 1)) * usableWidth;

      const y = padTop + plotHeight - (val / maxVal) * plotHeight;

      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
};

const EngagementTrendsChart = ({
  series,
  windowDays,
}: {
  readonly series: readonly EngagementDailyBucket[];
  readonly windowDays: number;
}) => {
  const width = 640;
  const height = 210;
  const padX = 12;
  const padTop = 16;
  const padBottom = 26;
  const plotHeight = height - padTop - padBottom;

  let maxVal = 1;

  for (const point of series) {
    const peak = Math.max(
      point.opened,
      point.humanClicked,
      point.botClicked,
      point.bounced
    );

    if (peak > maxVal) {
      maxVal = peak;
    }
  }

  const openedValues = series.map((point) => point.opened);
  const humanValues = series.map((point) => point.humanClicked);
  const botValues = series.map((point) => point.botClicked);

  const openedLine = polylinePoints(
    openedValues,
    maxVal,
    width,
    padX,
    padTop,
    plotHeight
  );

  const humanLine = polylinePoints(
    humanValues,
    maxVal,
    width,
    padX,
    padTop,
    plotHeight
  );

  const botLine = polylinePoints(
    botValues,
    maxVal,
    width,
    padX,
    padTop,
    plotHeight
  );

  const totalOpened = series.reduce((sum, item) => sum + item.opened, 0);
  const totalHuman = series.reduce((sum, item) => sum + item.humanClicked, 0);
  const totalBot = series.reduce((sum, item) => sum + item.botClicked, 0);
  const totalBounced = series.reduce((sum, item) => sum + item.bounced, 0);

  const hasEngagement =
    totalOpened > 0 || totalHuman > 0 || totalBot > 0 || totalBounced > 0;

  const firstDay = series[0]?.date;
  const midDay = series[Math.floor(series.length / 2)]?.date;
  const lastDay = series.at(-1)?.date;

  return (
    <figure
      aria-label={`Daily email opens, verified human clicks, and filtered bot clicks over the last ${windowDays} days`}
      className="flex flex-col gap-3 border-b border-kumo-hairline pb-7"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="font-display text-lg font-semibold text-kumo-strong">
            Engagement trends
          </h2>
          <p className="text-sm text-kumo-subtle">
            Opens, verified human clicks, and non-human (bot/scanner) clicks
            separated daily.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-kumo-subtle">
          <span className="inline-flex items-center gap-1.5">
            <svg
              aria-hidden="true"
              className="h-1 w-3 shrink-0"
              viewBox="0 0 12 4"
            >
              <line
                stroke="var(--mq-block-ink)"
                strokeWidth="2.5"
                x1="0"
                x2="12"
                y1="2"
                y2="2"
              />
            </svg>
            Verified human clicks ({formatCount(totalHuman)})
          </span>
          <span className="inline-flex items-center gap-1.5">
            <svg
              aria-hidden="true"
              className="h-1 w-3 shrink-0"
              viewBox="0 0 12 4"
            >
              <line
                stroke="var(--text-color-kumo-subtle)"
                strokeWidth="2"
                x1="0"
                x2="12"
                y1="2"
                y2="2"
              />
            </svg>
            Opens ({formatCount(totalOpened)})
          </span>
          <span className="inline-flex items-center gap-1.5">
            <svg
              aria-hidden="true"
              className="h-1 w-3 shrink-0"
              viewBox="0 0 12 4"
            >
              <line
                stroke="var(--mq-accent)"
                strokeDasharray="3 2"
                strokeWidth="2"
                x1="0"
                x2="12"
                y1="2"
                y2="2"
              />
            </svg>
            Bot/NHI clicks ({formatCount(totalBot)})
          </span>
        </div>
      </div>

      {hasEngagement ? (
        <>
          <svg
            aria-hidden="true"
            className="h-52 w-full overflow-visible"
            preserveAspectRatio="none"
            viewBox={`0 0 ${width} ${height}`}
          >
            <line
              stroke="var(--color-kumo-hairline)"
              strokeDasharray="3 3"
              strokeWidth="1"
              x1={padX}
              x2={width - padX}
              y1={padTop}
              y2={padTop}
            />
            <line
              stroke="var(--color-kumo-hairline)"
              strokeDasharray="3 3"
              strokeWidth="1"
              x1={padX}
              x2={width - padX}
              y1={padTop + plotHeight / 2}
              y2={padTop + plotHeight / 2}
            />
            <line
              stroke="var(--color-kumo-line)"
              strokeWidth="1"
              x1={padX}
              x2={width - padX}
              y1={padTop + plotHeight}
              y2={padTop + plotHeight}
            />
            {openedLine.length > 0 ? (
              <polyline
                fill="none"
                points={openedLine}
                stroke="var(--text-color-kumo-subtle)"
                strokeLinejoin="round"
                strokeWidth="1.75"
              />
            ) : null}
            {botLine.length > 0 ? (
              <polyline
                fill="none"
                points={botLine}
                stroke="var(--mq-accent)"
                strokeDasharray="4 3"
                strokeLinejoin="round"
                strokeWidth="1.75"
              />
            ) : null}
            {humanLine.length > 0 ? (
              <polyline
                fill="none"
                points={humanLine}
                stroke="var(--mq-block-ink)"
                strokeLinejoin="round"
                strokeWidth="2.25"
              />
            ) : null}
          </svg>

          <div className="flex items-center justify-between text-xs text-kumo-subtle tabular-nums">
            <span>
              {firstDay === undefined ? "" : formatShortUtcDay(firstDay)}
            </span>
            <span>{midDay === undefined ? "" : formatShortUtcDay(midDay)}</span>
            <span>
              {lastDay === undefined ? "" : formatShortUtcDay(lastDay)}
            </span>
          </div>
        </>
      ) : (
        <div className="flex h-36 items-center justify-center rounded-lg border border-kumo-hairline bg-kumo-recessed px-4 text-center text-sm text-kumo-subtle">
          No opens, clicks, or bounces recorded in the last {windowDays} days.
        </div>
      )}

      <figcaption className="flex flex-col gap-3 pt-1">
        <div className="flex flex-wrap gap-2">
          <SquareChip>Bounces: {formatCount(totalBounced)}</SquareChip>
        </div>
        {series.length > 0 ? (
          <details className="text-xs text-kumo-subtle">
            <summary className="inline-flex min-h-6 cursor-pointer items-center font-medium text-kumo-strong hover:underline">
              Daily engagement breakdown ({series.length} days)
            </summary>
            <div className="mt-2 max-h-60 overflow-auto rounded-lg border border-kumo-hairline">
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.Head>Date (UTC)</Table.Head>
                    <Table.Head className="text-right">Sent</Table.Head>
                    <Table.Head className="text-right">Opens</Table.Head>
                    <Table.Head className="text-right">Human clicks</Table.Head>
                    <Table.Head className="text-right">Bot clicks</Table.Head>
                    <Table.Head className="text-right">Bounces</Table.Head>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {series.map((point) => (
                    <Table.Row key={point.date}>
                      <Table.Cell className="whitespace-nowrap tabular-nums">
                        {formatShortUtcDay(point.date)}
                      </Table.Cell>
                      <Table.Cell className="text-right tabular-nums">
                        {formatCount(point.sent)}
                      </Table.Cell>
                      <Table.Cell className="text-right tabular-nums">
                        {formatCount(point.opened)}
                      </Table.Cell>
                      <Table.Cell className="text-right font-medium text-kumo-strong tabular-nums">
                        {formatCount(point.humanClicked)}
                      </Table.Cell>
                      <Table.Cell className="text-right tabular-nums">
                        {formatCount(point.botClicked)}
                      </Table.Cell>
                      <Table.Cell className="text-right tabular-nums">
                        {formatCount(point.bounced)}
                      </Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table>
            </div>
          </details>
        ) : null}
      </figcaption>
    </figure>
  );
};

const TopCampaignsSection = ({
  analytics,
}: {
  readonly analytics: GrowthAnalytics;
}) => (
  <section
    aria-label="Top recent sent campaigns"
    className="flex flex-col gap-3"
  >
    <div>
      <h2 className="font-display text-lg font-semibold text-kumo-strong">
        Top campaigns
      </h2>
      <p className="text-sm text-kumo-subtle">
        Recent sent campaigns in the last {analytics.windowDays} days ranked by
        verified human click rate.
      </p>
    </div>

    {analytics.topCampaigns.length === 0 ? (
      <TableRegion label="Top campaigns">
        <EmptyState
          description={`No campaigns finished sending in the last ${analytics.windowDays} days for this view.`}
          title="No sent campaigns yet"
        />
      </TableRegion>
    ) : (
      <LayerCard className="overflow-x-auto">
        <Table>
          <Table.Header>
            <Table.Row>
              <Table.Head>Campaign</Table.Head>
              <Table.Head className="text-right">Sent</Table.Head>
              <Table.Head className="text-right">Open rate</Table.Head>
              <Table.Head className="text-right">Human CTR</Table.Head>
              <Table.Head className="text-right">Sent date</Table.Head>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {analytics.topCampaigns.map((campaign) => (
              <Table.Row key={campaign.id}>
                <Table.Cell className="max-w-[20rem] font-medium text-kumo-strong">
                  <Link
                    className="inline-flex min-h-6 items-center hover:underline"
                    href={`/campaigns/${campaign.id}`}
                  >
                    <span className="truncate">{campaign.name}</span>
                  </Link>
                </Table.Cell>
                <Table.Cell className="text-right tabular-nums">
                  {formatCount(campaign.sentCount)}
                </Table.Cell>
                <Table.Cell className="text-right tabular-nums">
                  {formatPercent(campaign.openRate)}
                </Table.Cell>
                <Table.Cell className="text-right font-medium text-kumo-strong tabular-nums">
                  {formatPercent(campaign.humanClickRate)}
                </Table.Cell>
                <Table.Cell className="text-right whitespace-nowrap text-kumo-subtle tabular-nums">
                  {formatSentDate(campaign.sentAt)}
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table>
      </LayerCard>
    )}
  </section>
);

const listOptionsFor = (lists: readonly List[]) =>
  [
    { id: ALL_LISTS_VALUE, label: "All lists" },
    ...lists.map((list) => ({
      detail: `${formatCount(list.subscriptions.subscribed)} subscribed`,
      id: list.id,
      label: list.name,
    })),
  ] satisfies readonly SearchablePickerOption[];

/**
 * Organization-scoped Growth & engagement dashboard showing rolling 7d/30d/90d
 * subscriber growth, unsubscribes/opt-outs/suppressions, opens, verified human
 * clicks vs. bot/NHI clicks, and top-performing recent sent Campaigns.
 */
export const GrowthAnalyticsPage = ({
  onSearch,
  organization,
  search,
}: {
  readonly onSearch: (next: GrowthAnalyticsSearch) => void;
  readonly organization: Organization;
  readonly search: GrowthAnalyticsSearch;
}) => {
  const days: GrowthAnalyticsWindowParam = search.days ?? "30";
  const listsQuery = useLists(organization.id);

  const analyticsQuery = useGrowthAnalytics(organization.id, {
    days,
    listId: search.listId,
  });

  const lists = listsQuery.data ?? [];

  if (
    loadingFirstTime(analyticsQuery) ||
    (search.listId !== undefined && loadingFirstTime(listsQuery))
  ) {
    return <PageAreaLoading label="Loading growth analytics" />;
  }

  if (
    failedWithoutRealData(analyticsQuery) ||
    analyticsQuery.data === undefined
  ) {
    return (
      <PageFrame>
        <PageHeader
          description="Subscriber growth, churn, verified human clicks, and campaign trends."
          title="Growth & engagement"
          titleDetail={`${days}d`}
        />
        <div className="mt-6">
          <TableRegion label="Growth and engagement analytics">
            <LoadFailed
              onRetry={() => {
                void analyticsQuery.refetch();
              }}
              retrying={analyticsQuery.isFetching}
              title="Growth analytics didn’t load"
            />
          </TableRegion>
        </div>
      </PageFrame>
    );
  }

  const analytics = analyticsQuery.data;

  const selectedList =
    search.listId === undefined
      ? undefined
      : lists.find((list) => list.id === search.listId);

  let selectedListLabel = "All lists";

  if (search.listId !== undefined) {
    if (selectedList === undefined) {
      selectedListLabel =
        listsQuery.data === undefined ? "Selected list" : "Unavailable list";
    } else {
      selectedListLabel = selectedList.name;
    }
  }

  const listsLoadFailed =
    search.listId !== undefined && failedWithoutRealData(listsQuery);

  return (
    <PageFrame>
      <PageHeader
        description="Subscriber growth, unsubscribes, suppressions, verified human clicks, and campaign performance."
        title="Growth & engagement"
        titleDetail={`${analytics.windowDays}d`}
      />

      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="-m-px max-w-[calc(100%+2px)] overflow-x-auto p-px">
          <Tabs
            onValueChange={(value) => {
              if (isWindowParam(value)) {
                onSearch(
                  search.listId === undefined
                    ? { days: value }
                    : { days: value, listId: search.listId }
                );
              }
            }}
            tabs={[...WINDOW_TABS]}
            value={days}
          />
        </div>

        <div className="w-full sm:w-64">
          <SearchablePicker
            label="Filter by list"
            mode="single"
            onSelect={(id) => {
              if (id === ALL_LISTS_VALUE) {
                onSearch(days === "30" ? {} : { days });

                return;
              }

              const matched = lists.find((list) => list.id === id);

              if (matched !== undefined) {
                onSearch({ days, listId: matched.id });
              }
            }}
            options={listOptionsFor(lists)}
            searchPlaceholder="Search lists…"
            triggerClassName="h-9 max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
            triggerValue={selectedListLabel}
            value={search.listId ?? ALL_LISTS_VALUE}
          />
        </div>
      </div>

      {listsLoadFailed ? (
        <div className="mt-4">
          <Banner
            action={
              <BusyButton
                busy={listsQuery.isFetching}
                busyLabel="Retrying…"
                onClick={() => {
                  void listsQuery.refetch();
                }}
                size="sm"
                type="button"
                variant="secondary"
              >
                Try again
              </BusyButton>
            }
            className="[&>div]:flex-wrap"
            role="alert"
            title="List names didn’t load. Analytics are still filtered to the selected list."
            variant="alert"
          />
        </div>
      ) : null}

      <KpiStrip analytics={analytics} />

      <div className="mt-7 flex flex-col gap-7">
        <SubscriberGrowthChart
          series={analytics.growthSeries}
          windowDays={analytics.windowDays}
        />
        <EngagementTrendsChart
          series={analytics.engagementSeries}
          windowDays={analytics.windowDays}
        />
        <TopCampaignsSection analytics={analytics} />
      </div>
    </PageFrame>
  );
};
