import { Banner, LayerCard, Link } from "@cloudflare/kumo";
import { calendarDaysBetweenInclusive } from "@repo/domain";
import type {
  EngagementDailyBucket,
  GrowthAnalytics,
  GrowthAnalyticsWindowParam,
  GrowthDailyBucket,
  List,
  ListId,
  Organization,
  UtcDateString,
} from "@repo/domain";
import { DateTime } from "effect";
import { lazy, Suspense, useMemo } from "react";

import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { useLists } from "../audience/audience-api.ts";
import { formatCount } from "../audience/format.ts";
import { SquareChip } from "../brand/quilt-block.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import {
  currentCalendarDayInTimeZone,
  DateRangePicker,
  detectViewerTimeZone,
  formatCalendarDateRange,
  formatTimeZoneShort,
  matchDateRangePreset,
  resolvePresetRange,
} from "../layout/date-range-picker.tsx";
import type {
  DateRangePresetId,
  DateRangeSelection,
} from "../layout/date-range-picker.tsx";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { SearchablePicker } from "../layout/searchable-picker.tsx";
import type { SearchablePickerOption } from "../layout/searchable-picker.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { Table } from "../layout/table.tsx";
import { useGrowthAnalytics } from "./growth-analytics-api.ts";
import { formatShortUtcDay, formatSignedCount } from "./growth-format.ts";

export interface GrowthAnalyticsSearch {
  readonly days?: GrowthAnalyticsWindowParam | undefined;
  readonly from?: UtcDateString | undefined;
  readonly listId?: ListId | undefined;
  readonly to?: UtcDateString | undefined;
}

const LazySubscriberGrowthCanvas = lazy(() =>
  import("./growth-charts.tsx").then((mod) => ({
    default: mod.SubscriberGrowthCanvas,
  }))
);

const LazyEngagementTrendsCanvas = lazy(() =>
  import("./growth-charts.tsx").then((mod) => ({
    default: mod.EngagementTrendsCanvas,
  }))
);

const ALL_LISTS_VALUE = "__all__";

const presetForDays = (days: GrowthAnalyticsWindowParam) => {
  if (days === "7") {
    return "last-7d" as const;
  }

  if (days === "90") {
    return "last-90d" as const;
  }

  return "last-30d" as const;
};

const isRollingDaysPreset = (preset: DateRangePresetId | undefined) =>
  preset === "last-7d" || preset === "last-30d" || preset === "last-90d";

const formatPercent = (ratio: number) =>
  `${(Math.max(0, ratio) * 100).toFixed(1)}%`;

const formatSignedPercent = (ratio: number) => {
  const pct = (ratio * 100).toFixed(1);

  return ratio > 0 ? `+${pct}%` : `${pct}%`;
};

const formatSentDate = (sentAt: DateTime.Utc | null, timeZone: string) =>
  sentAt === null
    ? "Not sent"
    : new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium",
        timeZone,
      }).format(DateTime.toDateUtc(sentAt));

const ChartCanvasSkeleton = () => (
  <div aria-hidden="true" className="flex flex-col gap-2">
    <div className="h-9 w-full rounded-lg border border-kumo-hairline bg-kumo-recessed sm:hidden" />
    <div className="h-56 w-full rounded-lg bg-kumo-recessed" />
  </div>
);

const EmptyQuiltMark = () => (
  <svg
    aria-hidden="true"
    className="size-7 shrink-0"
    focusable="false"
    viewBox="0 0 28 28"
  >
    <rect
      className="stroke-(--mq-logo-slot)"
      fill="none"
      height="11"
      rx="2"
      strokeDasharray="2.5 2"
      strokeWidth="1.25"
      width="11"
      x="1.25"
      y="1.25"
    />
    <rect
      className="stroke-(--mq-logo-slot)"
      fill="none"
      height="11"
      rx="2"
      strokeDasharray="2.5 2"
      strokeWidth="1.25"
      width="11"
      x="15.75"
      y="1.25"
    />
    <rect
      className="stroke-(--mq-logo-slot)"
      fill="none"
      height="11"
      rx="2"
      strokeDasharray="2.5 2"
      strokeWidth="1.25"
      width="11"
      x="1.25"
      y="15.75"
    />
    <rect
      className="fill-(--mq-block-ink)"
      height="12"
      rx="2"
      width="12"
      x="15.25"
      y="15.25"
    />
  </svg>
);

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
      className="grid grid-cols-2 gap-x-6 gap-y-5 border-y border-kumo-hairline py-5 lg:grid-cols-4"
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
  rangePhrase,
  series,
  timeZoneShort,
  windowDays,
}: {
  readonly rangePhrase: string;
  readonly series: readonly GrowthDailyBucket[];
  readonly timeZoneShort: string;
  readonly windowDays: number;
}) => {
  const totalNew = series.reduce((sum, item) => sum + item.newContacts, 0);
  const totalUnsub = series.reduce((sum, item) => sum + item.unsubscribed, 0);
  const totalOptOut = series.reduce((sum, item) => sum + item.optedOut, 0);

  const totalSuppressed = series.reduce(
    (sum, item) => sum + item.bounced + item.complained,
    0
  );

  const totalChurn = totalUnsub + totalOptOut + totalSuppressed;
  const hasData = totalNew > 0 || totalChurn > 0;

  return (
    <figure
      aria-label={`Daily subscriber growth and churn ${rangePhrase}`}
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
        {hasData ? (
          <div className="flex flex-wrap items-center gap-3 text-xs text-kumo-subtle tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="inline-block size-2.5 rounded-xs bg-(--mq-block-ink)"
              />
              New ({formatCount(totalNew)})
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="inline-block size-2.5 rounded-xs bg-(--mq-accent)"
              />
              Churn ({formatCount(totalChurn)})
            </span>
          </div>
        ) : null}
      </div>

      {hasData ? (
        <Suspense fallback={<ChartCanvasSkeleton />}>
          <LazySubscriberGrowthCanvas series={series} />
        </Suspense>
      ) : (
        <div className="flex min-h-44 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-kumo-line bg-kumo-recessed px-4 py-8 text-center">
          <EmptyQuiltMark />
          <p className="text-sm font-semibold text-kumo-strong">
            No subscriber activity in this window
          </p>
          <p className="max-w-sm text-xs text-kumo-subtle">
            {windowDays >= 90
              ? "Import contacts to start tracking daily growth and churn."
              : "Try expanding the date range or import contacts to start tracking daily growth and churn."}
          </p>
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
              Daily growth breakdown ({series.length}{" "}
              {series.length === 1 ? "day" : "days"})
            </summary>
            <div className="mt-2 max-h-60 overflow-auto rounded-lg border border-kumo-hairline">
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.Head>Date ({timeZoneShort})</Table.Head>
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

const EngagementTrendsChart = ({
  rangePhrase,
  series,
  timeZoneShort,
}: {
  readonly rangePhrase: string;
  readonly series: readonly EngagementDailyBucket[];
  readonly timeZoneShort: string;
}) => {
  const totalOpened = series.reduce((sum, item) => sum + item.opened, 0);
  const totalHuman = series.reduce((sum, item) => sum + item.humanClicked, 0);
  const totalBot = series.reduce((sum, item) => sum + item.botClicked, 0);
  const totalBounced = series.reduce((sum, item) => sum + item.bounced, 0);

  const hasEngagement =
    totalOpened > 0 || totalHuman > 0 || totalBot > 0 || totalBounced > 0;

  return (
    <figure
      aria-label={`Daily email opens, verified human clicks, and filtered bot clicks ${rangePhrase}`}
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
        {hasEngagement ? (
          <div className="flex flex-wrap items-center gap-3 text-xs text-kumo-subtle tabular-nums">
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
                  stroke="var(--mq-logo-grey)"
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
        ) : null}
      </div>

      {hasEngagement ? (
        <Suspense fallback={<ChartCanvasSkeleton />}>
          <LazyEngagementTrendsCanvas series={series} />
        </Suspense>
      ) : (
        <div className="flex h-40 items-center justify-center rounded-lg border border-dashed border-kumo-line bg-kumo-recessed px-4 text-center text-sm text-kumo-subtle">
          No opens, clicks, or bounces recorded {rangePhrase}.
        </div>
      )}

      <figcaption className="flex flex-col gap-3 pt-1">
        <div className="flex flex-wrap gap-2">
          <SquareChip>Bounces: {formatCount(totalBounced)}</SquareChip>
        </div>
        {series.length > 0 ? (
          <details className="text-xs text-kumo-subtle">
            <summary className="inline-flex min-h-6 cursor-pointer items-center font-medium text-kumo-strong hover:underline">
              Daily engagement breakdown ({series.length}{" "}
              {series.length === 1 ? "day" : "days"})
            </summary>
            <div className="mt-2 max-h-60 overflow-auto rounded-lg border border-kumo-hairline">
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.Head>Date ({timeZoneShort})</Table.Head>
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
  rangePhrase,
}: {
  readonly analytics: GrowthAnalytics;
  readonly rangePhrase: string;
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
        Sent campaigns {rangePhrase} ranked by verified human click rate.
      </p>
    </div>

    {analytics.topCampaigns.length === 0 ? (
      <TableRegion label="Top campaigns">
        <EmptyState
          description={`No campaigns finished sending ${rangePhrase} for this view.`}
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
                  {formatSentDate(campaign.sentAt, analytics.timeZone)}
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

const buildSearchForRange = (
  selection: DateRangeSelection,
  listId: ListId | undefined
) => {
  if (selection.preset === "last-30d") {
    return listId === undefined ? {} : { listId };
  }

  if (selection.preset === "last-7d") {
    return listId === undefined
      ? ({ days: "7" } satisfies GrowthAnalyticsSearch)
      : ({ days: "7", listId } satisfies GrowthAnalyticsSearch);
  }

  if (selection.preset === "last-90d") {
    return listId === undefined
      ? ({ days: "90" } satisfies GrowthAnalyticsSearch)
      : ({ days: "90", listId } satisfies GrowthAnalyticsSearch);
  }

  return listId === undefined
    ? ({
        from: selection.from,
        to: selection.to,
      } satisfies GrowthAnalyticsSearch)
    : ({
        from: selection.from,
        listId,
        to: selection.to,
      } satisfies GrowthAnalyticsSearch);
};

const buildSearchForList = (
  search: GrowthAnalyticsSearch,
  listId: ListId | undefined
) => {
  if (search.from !== undefined && search.to !== undefined) {
    return listId === undefined
      ? ({ from: search.from, to: search.to } satisfies GrowthAnalyticsSearch)
      : ({
          from: search.from,
          listId,
          to: search.to,
        } satisfies GrowthAnalyticsSearch);
  }

  if (search.days !== undefined && search.days !== "30") {
    return listId === undefined
      ? ({ days: search.days } satisfies GrowthAnalyticsSearch)
      : ({ days: search.days, listId } satisfies GrowthAnalyticsSearch);
  }

  return listId === undefined
    ? ({} satisfies GrowthAnalyticsSearch)
    : ({ listId } satisfies GrowthAnalyticsSearch);
};

const resolveActiveRangeState = (
  search: GrowthAnalyticsSearch,
  todayInTz: UtcDateString
) => {
  const days: GrowthAnalyticsWindowParam = search.days ?? "30";

  if (search.from !== undefined && search.to !== undefined) {
    return {
      activeFrom: search.from,
      activePreset: matchDateRangePreset(search.from, search.to, todayInTz),
      activeTo: search.to,
      days: undefined,
      expectedSpanDays: calendarDaysBetweenInclusive(search.from, search.to),
    };
  }

  const activePreset = presetForDays(days);
  const fallbackRange = resolvePresetRange(activePreset, todayInTz);

  return {
    activeFrom: fallbackRange.from,
    activePreset,
    activeTo: fallbackRange.to,
    days,
    expectedSpanDays: calendarDaysBetweenInclusive(
      fallbackRange.from,
      fallbackRange.to
    ),
  };
};

const resolveSelectedListLabel = (
  listId: ListId | undefined,
  lists: readonly List[],
  listsLoaded: boolean
) => {
  if (listId === undefined) {
    return "All lists";
  }

  const matched = lists.find((list) => list.id === listId);

  if (matched !== undefined) {
    return matched.name;
  }

  return listsLoaded ? "Unavailable list" : "Selected list";
};

/**
 * Organization-scoped Growth & engagement dashboard showing subscriber growth,
 * unsubscribes/opt-outs/suppressions, opens, verified human clicks vs. bot/NHI
 * clicks, and top sent Campaigns over a custom or preset local-timezone range.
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
  const viewerTimeZone = useMemo(() => detectViewerTimeZone(), []);

  const todayInTz = useMemo(
    () => currentCalendarDayInTimeZone(viewerTimeZone),
    [viewerTimeZone]
  );

  const { activeFrom, activePreset, activeTo, days, expectedSpanDays } =
    resolveActiveRangeState(search, todayInTz);

  const listsQuery = useLists(organization.id);

  const analyticsQuery = useGrowthAnalytics(organization.id, {
    days,
    from: search.from,
    listId: search.listId,
    to: search.to,
    tz: viewerTimeZone,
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
          titleDetail={`${expectedSpanDays}d`}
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
  const timeZoneShort = formatTimeZoneShort(analytics.timeZone);

  const rangePhrase = isRollingDaysPreset(activePreset)
    ? `in the last ${analytics.windowDays} days`
    : `for ${formatCalendarDateRange(analytics.from, analytics.to)}`;

  const figureRangePhrase = isRollingDaysPreset(activePreset)
    ? `over the last ${analytics.windowDays} days`
    : `for ${formatCalendarDateRange(analytics.from, analytics.to)}`;

  const selectedListLabel = resolveSelectedListLabel(
    search.listId,
    lists,
    listsQuery.data !== undefined
  );

  const listsLoadFailed =
    search.listId !== undefined && failedWithoutRealData(listsQuery);

  return (
    <PageFrame>
      <PageHeader
        actions={
          <div className="grid w-full min-w-0 grid-cols-2 gap-2 max-sm:!h-auto max-sm:!min-w-0 sm:flex sm:w-auto sm:items-center">
            <div className="min-w-0 sm:min-w-44">
              <DateRangePicker
                align="end"
                from={activeFrom}
                label="Date range"
                onApply={(selection) => {
                  onSearch(buildSearchForRange(selection, search.listId));
                }}
                preset={activePreset}
                timeZone={viewerTimeZone}
                to={activeTo}
                today={todayInTz}
              />
            </div>

            <div className="min-w-0 sm:w-44">
              <SearchablePicker
                align="end"
                label="Filter by list"
                mode="single"
                onSelect={(id) => {
                  if (id === ALL_LISTS_VALUE) {
                    onSearch(buildSearchForList(search, undefined));

                    return;
                  }

                  const matched = lists.find((list) => list.id === id);

                  if (matched !== undefined) {
                    onSearch(buildSearchForList(search, matched.id));
                  }
                }}
                options={listOptionsFor(lists)}
                searchPlaceholder="Search lists…"
                triggerClassName="h-9 w-full min-w-0 max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
                triggerValue={selectedListLabel}
                value={search.listId ?? ALL_LISTS_VALUE}
              />
            </div>
          </div>
        }
        description="Subscriber growth, unsubscribes, suppressions, verified human clicks, and campaign performance."
        title="Growth & engagement"
        titleDetail={`${analytics.windowDays}d`}
      />

      {listsLoadFailed ? (
        <div className="mb-6">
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
          rangePhrase={figureRangePhrase}
          series={analytics.growthSeries}
          timeZoneShort={timeZoneShort}
          windowDays={analytics.windowDays}
        />
        <EngagementTrendsChart
          rangePhrase={figureRangePhrase}
          series={analytics.engagementSeries}
          timeZoneShort={timeZoneShort}
        />
        <TopCampaignsSection analytics={analytics} rangePhrase={rangePhrase} />
      </div>
    </PageFrame>
  );
};
