import { Button, LayerCard } from "@cloudflare/kumo";
import { calendarDaysBetweenInclusive } from "@repo/domain";
import type {
  GrowthAnalyticsWindowParam,
  Organization,
  TemplateId,
  TransactionalAnalytics,
  TransactionalDailyBucket,
  TransactionalTemplateBreakdown,
  UtcDateString,
} from "@repo/domain";
import { lazy, Suspense, useMemo } from "react";

import { formatShortUtcDay } from "../analytics/growth-format.ts";
import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { formatCount } from "../audience/format.ts";
import { QuiltStatusBlock } from "../brand/quilt-block.tsx";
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
import { PageAreaLoading } from "../layout/page-states.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { Table } from "../layout/table.tsx";
import { MAX_BELOW_SM_QUERY, useMediaQuery } from "../layout/virtual-list.tsx";
import { useTransactionalAnalytics } from "./transactional-api.ts";
import type { TransactionalSearch } from "./transactional-search.ts";

const LazyDailySendVolumeCanvas = lazy(() =>
  import("./transactional-charts.tsx").then((mod) => ({
    default: mod.DailySendVolumeCanvas,
  }))
);

const LazyDeliveryIssuesCanvas = lazy(() =>
  import("./transactional-charts.tsx").then((mod) => ({
    default: mod.DeliveryIssuesCanvas,
  }))
);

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

const formatAveragePerDay = (value: number) => {
  if (value <= 0) {
    return "0";
  }

  if (value >= 10 || Number.isInteger(value)) {
    return formatCount(Math.round(value));
  }

  return value.toFixed(1);
};

const formatRollingAverage = (value: number) =>
  Number.isInteger(value) ? formatCount(value) : value.toFixed(1);

const buildAnalyticsSearchForRange = (selection: DateRangeSelection) => {
  if (selection.preset === "last-30d") {
    return { tab: "analytics" } satisfies TransactionalSearch;
  }

  if (selection.preset === "last-7d") {
    return { days: "7", tab: "analytics" } satisfies TransactionalSearch;
  }

  if (selection.preset === "last-90d") {
    return { days: "90", tab: "analytics" } satisfies TransactionalSearch;
  }

  return {
    from: selection.from,
    tab: "analytics",
    to: selection.to,
  } satisfies TransactionalSearch;
};

const resolveActiveRangeState = (
  search: TransactionalSearch,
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

const ChartCanvasSkeleton = ({
  heightClass,
}: {
  readonly heightClass: string;
}) => (
  <div aria-hidden="true" className="flex flex-col gap-2">
    <div className="h-9 w-full rounded-lg border border-kumo-hairline bg-kumo-recessed sm:hidden" />
    <div className={`${heightClass} w-full rounded-lg bg-kumo-recessed`} />
  </div>
);

const TransactionalKpiStrip = ({
  analytics,
}: {
  readonly analytics: TransactionalAnalytics;
}) => {
  const { summary } = analytics;
  const failedRate = summary.sent > 0 ? summary.failed / summary.sent : 0;

  const hardBouncedRate =
    summary.sent > 0 ? summary.hardBounced / summary.sent : 0;

  return (
    <section
      aria-label="Transactional delivery summary"
      className="grid grid-cols-2 gap-x-6 gap-y-5 border-b border-kumo-hairline pb-6 lg:grid-cols-4"
    >
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-xs font-medium text-kumo-subtle">Sent</span>
        <span className="font-display text-2xl font-semibold text-kumo-strong tabular-nums">
          {formatCount(summary.sent)}
        </span>
        <span className="text-xs text-kumo-subtle tabular-nums">
          {formatAveragePerDay(summary.averagePerDay)} / day avg
        </span>
      </div>

      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-xs font-medium text-kumo-subtle">
          Delivery rate
        </span>
        <span className="font-display text-2xl font-semibold text-kumo-strong tabular-nums">
          {formatPercent(summary.deliveryRate)}
        </span>
        <span className="text-xs text-kumo-subtle tabular-nums">
          {formatCount(summary.delivered)} accepted
        </span>
      </div>

      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-xs font-medium text-kumo-subtle">Failed</span>
        <span
          className={`font-display text-2xl font-semibold tabular-nums ${
            summary.failed > 0 ? "text-kumo-danger" : "text-kumo-subtle"
          }`}
        >
          {formatCount(summary.failed)}
        </span>
        <span className="text-xs text-kumo-subtle tabular-nums">
          {formatPercent(failedRate)} of sends
        </span>
      </div>

      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-xs font-medium text-kumo-subtle">
          Hard bounced
        </span>
        <span
          className={`font-display text-2xl font-semibold tabular-nums ${
            summary.hardBounced > 0 ? "text-(--mq-warn)" : "text-kumo-subtle"
          }`}
        >
          {formatCount(summary.hardBounced)}
        </span>
        <span className="text-xs text-kumo-subtle tabular-nums">
          {formatPercent(hardBouncedRate)} of sends
        </span>
      </div>
    </section>
  );
};

const DailySendVolumeSection = ({
  daily,
  figureRangePhrase,
  timeZoneShort,
}: {
  readonly daily: readonly TransactionalDailyBucket[];
  readonly figureRangePhrase: string;
  readonly timeZoneShort: string;
}) => (
  <figure
    aria-label={`Daily live transactional send volume ${figureRangePhrase}`}
    className="flex flex-col gap-3 border-b border-kumo-hairline pb-7"
  >
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <div>
        <h2 className="font-display text-lg font-semibold text-kumo-strong">
          Daily send volume
        </h2>
        <p className="text-sm text-kumo-subtle">
          Live transactional sends and 7-day rolling average {figureRangePhrase}
          .
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3 text-xs text-kumo-subtle tabular-nums">
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-block size-2.5 rounded-xs bg-(--mq-block-ink)"
          />
          Sent
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg
            aria-hidden="true"
            className="h-1 w-3 shrink-0"
            viewBox="0 0 12 4"
          >
            <line
              stroke="var(--text-color-kumo-subtle)"
              strokeDasharray="3 2"
              strokeWidth="2"
              x1="0"
              x2="12"
              y1="2"
              y2="2"
            />
          </svg>
          7-day avg
        </span>
      </div>
    </div>

    <Suspense fallback={<ChartCanvasSkeleton heightClass="h-56" />}>
      <LazyDailySendVolumeCanvas daily={daily} />
    </Suspense>

    {daily.length > 0 ? (
      <figcaption className="pt-1">
        <details className="text-xs text-kumo-subtle">
          <summary className="inline-flex min-h-6 cursor-pointer items-center font-medium text-kumo-strong hover:underline">
            Daily volume breakdown ({daily.length}{" "}
            {daily.length === 1 ? "day" : "days"})
          </summary>
          <div className="mt-2 max-h-60 overflow-auto rounded-lg border border-kumo-hairline">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.Head>Date ({timeZoneShort})</Table.Head>
                  <Table.Head className="text-right">Sent</Table.Head>
                  <Table.Head className="text-right">Accepted</Table.Head>
                  <Table.Head className="text-right">7-day avg</Table.Head>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {daily.map((point) => (
                  <Table.Row key={point.date}>
                    <Table.Cell className="whitespace-nowrap tabular-nums">
                      {formatShortUtcDay(point.date)}
                    </Table.Cell>
                    <Table.Cell className="text-right font-medium text-kumo-strong tabular-nums">
                      {formatCount(point.sent)}
                    </Table.Cell>
                    <Table.Cell className="text-right tabular-nums">
                      {formatCount(point.delivered)}
                    </Table.Cell>
                    <Table.Cell className="text-right tabular-nums">
                      {formatRollingAverage(point.rollingAverage7d)}
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table>
          </div>
        </details>
      </figcaption>
    ) : null}
  </figure>
);

const DeliveryIssuesSection = ({
  analytics,
  figureRangePhrase,
  onInspectFailed,
  timeZoneShort,
}: {
  readonly analytics: TransactionalAnalytics;
  readonly figureRangePhrase: string;
  readonly onInspectFailed: () => void;
  readonly timeZoneShort: string;
}) => {
  const { daily, summary, windowDays } = analytics;
  const hasIssues = summary.failed > 0 || summary.hardBounced > 0;

  return (
    <figure
      aria-label={`Daily transactional delivery issues ${figureRangePhrase}`}
      className="flex flex-col gap-3 border-b border-kumo-hairline pb-7"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div>
          <h2 className="font-display text-lg font-semibold text-kumo-strong">
            Delivery issues
          </h2>
          <p className="text-sm text-kumo-subtle tabular-nums">
            {summary.zeroIssueDays} of {windowDays}{" "}
            {windowDays === 1 ? "day" : "days"} with zero issues
          </p>
        </div>

        {hasIssues ? (
          <div className="flex flex-wrap items-center gap-3 max-sm:w-full">
            <div className="flex flex-wrap items-center gap-3 text-xs text-kumo-subtle tabular-nums">
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="inline-block size-2.5 rounded-xs bg-kumo-danger"
                />
                Failed ({formatCount(summary.failed)})
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="inline-block size-2.5 rounded-xs bg-(--mq-warn)"
                />
                Hard bounced ({formatCount(summary.hardBounced)})
              </span>
            </div>

            {summary.failed > 0 ? (
              <Button
                className="max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
                onClick={onInspectFailed}
                size="sm"
                type="button"
                variant="secondary"
              >
                Inspect failed sends
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      {hasIssues ? (
        <>
          <Suspense fallback={<ChartCanvasSkeleton heightClass="h-47" />}>
            <LazyDeliveryIssuesCanvas daily={daily} />
          </Suspense>

          {daily.length > 0 ? (
            <figcaption className="pt-1">
              <details className="text-xs text-kumo-subtle">
                <summary className="inline-flex min-h-6 cursor-pointer items-center font-medium text-kumo-strong hover:underline">
                  Daily issues breakdown ({daily.length}{" "}
                  {daily.length === 1 ? "day" : "days"})
                </summary>
                <div className="mt-2 max-h-60 overflow-auto rounded-lg border border-kumo-hairline">
                  <Table>
                    <Table.Header>
                      <Table.Row>
                        <Table.Head>Date ({timeZoneShort})</Table.Head>
                        <Table.Head className="text-right">Failed</Table.Head>
                        <Table.Head className="text-right">
                          Hard bounced
                        </Table.Head>
                        <Table.Head className="text-right">
                          Total issues
                        </Table.Head>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {daily.map((point) => (
                        <Table.Row key={point.date}>
                          <Table.Cell className="whitespace-nowrap tabular-nums">
                            {formatShortUtcDay(point.date)}
                          </Table.Cell>
                          <Table.Cell
                            className={`text-right tabular-nums ${
                              point.failed > 0
                                ? "font-medium text-kumo-danger"
                                : "text-kumo-subtle"
                            }`}
                          >
                            {formatCount(point.failed)}
                          </Table.Cell>
                          <Table.Cell
                            className={`text-right tabular-nums ${
                              point.hardBounced > 0
                                ? "font-medium text-(--mq-warn)"
                                : "text-kumo-subtle"
                            }`}
                          >
                            {formatCount(point.hardBounced)}
                          </Table.Cell>
                          <Table.Cell className="text-right font-medium text-kumo-strong tabular-nums">
                            {formatCount(point.failed + point.hardBounced)}
                          </Table.Cell>
                        </Table.Row>
                      ))}
                    </Table.Body>
                  </Table>
                </div>
              </details>
            </figcaption>
          ) : null}
        </>
      ) : (
        <div className="flex items-start gap-3 rounded-lg border border-kumo-hairline bg-kumo-recessed px-4 py-3.5">
          <QuiltStatusBlock className="mt-1" tone="ink" />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-kumo-strong">
              Zero delivery issues in this range
            </p>
            <p className="mt-0.5 text-sm text-kumo-subtle">
              All {formatCount(summary.sent)} live transactional{" "}
              {summary.sent === 1 ? "send was" : "sends were"} accepted with no
              failures or hard bounces.
            </p>
          </div>
        </div>
      )}
    </figure>
  );
};

const TemplateNameCell = ({
  onInspectTemplate,
  row,
}: {
  readonly onInspectTemplate: (templateId: TemplateId) => void;
  readonly row: TransactionalTemplateBreakdown;
}) => {
  if (row.templateId === null) {
    return <span className="font-medium text-kumo-strong">Inline HTML</span>;
  }

  const { templateId } = row;
  const label = row.templateName ?? templateId;

  return (
    <button
      className="inline-flex min-h-6 max-w-full cursor-pointer items-center text-left font-medium text-kumo-strong hover:underline focus-visible:rounded focus-visible:outline-2 focus-visible:outline-kumo-focus"
      onClick={() => onInspectTemplate(templateId)}
      type="button"
    >
      {row.templateName === null ? (
        <code className="mq-inline-mono truncate text-xs">{label}</code>
      ) : (
        <span className="truncate">{label}</span>
      )}
    </button>
  );
};

const TopTemplatesSection = ({
  onInspectTemplate,
  rangePhrase,
  topTemplates,
}: {
  readonly onInspectTemplate: (templateId: TemplateId) => void;
  readonly rangePhrase: string;
  readonly topTemplates: readonly TransactionalTemplateBreakdown[];
}) => {
  const isPhone = useMediaQuery(MAX_BELOW_SM_QUERY, false);

  let content: React.ReactNode;

  if (topTemplates.length === 0) {
    content = (
      <TableRegion bordered label="Top templates">
        <EmptyState
          description={`No live transactional sends recorded ${rangePhrase}.`}
          title="No template activity yet"
        />
      </TableRegion>
    );
  } else if (isPhone) {
    content = (
      <LayerCard>
        <ul className="divide-y divide-kumo-hairline">
          {topTemplates.map((row) => (
            <li
              className="flex flex-col gap-2 px-4 py-3"
              key={row.templateId ?? "__inline__"}
            >
              <div className="min-w-0">
                <TemplateNameCell
                  onInspectTemplate={onInspectTemplate}
                  row={row}
                />
              </div>
              <dl className="grid grid-cols-4 gap-2 text-xs tabular-nums">
                <div className="flex flex-col gap-0.5">
                  <dt className="text-kumo-subtle">Sent</dt>
                  <dd className="font-medium text-kumo-strong">
                    {formatCount(row.sent)}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-kumo-subtle">Delivered</dt>
                  <dd className="text-kumo-default">
                    {formatCount(row.delivered)}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-kumo-subtle">Failed</dt>
                  <dd
                    className={
                      row.failed > 0
                        ? "font-medium text-kumo-danger"
                        : "text-kumo-subtle"
                    }
                  >
                    {formatCount(row.failed)}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-kumo-subtle">Bounced</dt>
                  <dd
                    className={
                      row.hardBounced > 0
                        ? "font-medium text-(--mq-warn)"
                        : "text-kumo-subtle"
                    }
                  >
                    {formatCount(row.hardBounced)}
                  </dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      </LayerCard>
    );
  } else {
    content = (
      <LayerCard className="overflow-x-auto">
        <Table>
          <Table.Header>
            <Table.Row>
              <Table.Head>Template</Table.Head>
              <Table.Head className="text-right">Sent</Table.Head>
              <Table.Head className="text-right">Delivered</Table.Head>
              <Table.Head className="text-right">Failed</Table.Head>
              <Table.Head className="text-right">Hard bounced</Table.Head>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {topTemplates.map((row) => (
              <Table.Row key={row.templateId ?? "__inline__"}>
                <Table.Cell className="max-w-[20rem]">
                  <TemplateNameCell
                    onInspectTemplate={onInspectTemplate}
                    row={row}
                  />
                </Table.Cell>
                <Table.Cell className="text-right font-medium text-kumo-strong tabular-nums">
                  {formatCount(row.sent)}
                </Table.Cell>
                <Table.Cell className="text-right tabular-nums">
                  {formatCount(row.delivered)}
                </Table.Cell>
                <Table.Cell
                  className={`text-right tabular-nums ${
                    row.failed > 0
                      ? "font-medium text-kumo-danger"
                      : "text-kumo-subtle"
                  }`}
                >
                  {formatCount(row.failed)}
                </Table.Cell>
                <Table.Cell
                  className={`text-right tabular-nums ${
                    row.hardBounced > 0
                      ? "font-medium text-(--mq-warn)"
                      : "text-kumo-subtle"
                  }`}
                >
                  {formatCount(row.hardBounced)}
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table>
      </LayerCard>
    );
  }

  return (
    <section
      aria-label="Top transactional templates"
      className="flex flex-col gap-3"
    >
      <div>
        <h2 className="font-display text-lg font-semibold text-kumo-strong">
          Top templates
        </h2>
        <p className="text-sm text-kumo-subtle">
          Live transactional sends {rangePhrase} ordered by send volume.
        </p>
      </div>
      {content}
    </section>
  );
};

/**
 * Analytics tab panel for `/transactional`: shared local-timezone date range
 * picker, open 4-metric KPI strip, lazy Kumo ECharts daily send volume and
 * delivery issues charts with accessible tabular breakdowns, and clickable
 * top-template breakdown linking back to `Recent sends`.
 */
export const TransactionalAnalyticsView = ({
  onInspectFailed,
  onInspectTemplate,
  onSearch,
  organization,
  search,
}: {
  readonly onInspectFailed: () => void;
  readonly onInspectTemplate: (templateId: TemplateId) => void;
  readonly onSearch: (next: TransactionalSearch) => void;
  readonly organization: Organization;
  readonly search: TransactionalSearch;
}) => {
  const viewerTimeZone = useMemo(() => detectViewerTimeZone(), []);

  const todayInTz = useMemo(
    () => currentCalendarDayInTimeZone(viewerTimeZone),
    [viewerTimeZone]
  );

  const { activeFrom, activePreset, activeTo, days } = resolveActiveRangeState(
    search,
    todayInTz
  );

  const analyticsQuery = useTransactionalAnalytics(organization.id, {
    days,
    from: search.from,
    to: search.to,
    tz: viewerTimeZone,
  });

  const activeTimeZone = analyticsQuery.data?.timeZone ?? viewerTimeZone;
  const timeZoneShort = formatTimeZoneShort(activeTimeZone);

  const rangeLabel = formatCalendarDateRange(
    analyticsQuery.data?.from ?? activeFrom,
    analyticsQuery.data?.to ?? activeTo
  );

  const controlBar = (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm text-kumo-subtle">
        Live sends for {rangeLabel} ({timeZoneShort})
      </p>
      <div className="w-full min-w-0 sm:w-auto sm:min-w-44">
        <DateRangePicker
          align="end"
          from={activeFrom}
          label="Date range"
          onApply={(selection) => {
            onSearch(buildAnalyticsSearchForRange(selection));
          }}
          preset={activePreset}
          timeZone={viewerTimeZone}
          to={activeTo}
          today={todayInTz}
        />
      </div>
    </div>
  );

  if (loadingFirstTime(analyticsQuery)) {
    return (
      <div className="flex flex-col gap-6">
        {controlBar}
        <PageAreaLoading label="Loading transactional analytics" />
      </div>
    );
  }

  if (
    failedWithoutRealData(analyticsQuery) ||
    analyticsQuery.data === undefined
  ) {
    return (
      <div className="flex flex-col gap-6">
        {controlBar}
        <TableRegion bordered label="Transactional analytics">
          <LoadFailed
            onRetry={() => {
              void analyticsQuery.refetch();
            }}
            retrying={analyticsQuery.isFetching}
            title="Transactional analytics didn’t load"
          />
        </TableRegion>
      </div>
    );
  }

  const analytics = analyticsQuery.data;

  if (analytics.summary.sent === 0) {
    return (
      <div className="flex flex-col gap-6">
        {controlBar}
        <TableRegion bordered label="Transactional analytics">
          <EmptyState
            description="Sandbox dry-runs and unsent scheduled messages are excluded from live analytics."
            title="No live transactional sends in this range"
          />
        </TableRegion>
      </div>
    );
  }

  const rangePhrase = isRollingDaysPreset(activePreset)
    ? `in the last ${analytics.windowDays} days`
    : `for ${formatCalendarDateRange(analytics.from, analytics.to)}`;

  const figureRangePhrase = isRollingDaysPreset(activePreset)
    ? `over the last ${analytics.windowDays} days`
    : `for ${formatCalendarDateRange(analytics.from, analytics.to)}`;

  return (
    <div className="flex flex-col gap-6">
      {controlBar}
      <TransactionalKpiStrip analytics={analytics} />
      <div className="flex flex-col gap-7 pt-1">
        <DailySendVolumeSection
          daily={analytics.daily}
          figureRangePhrase={figureRangePhrase}
          timeZoneShort={timeZoneShort}
        />
        <DeliveryIssuesSection
          analytics={analytics}
          figureRangePhrase={figureRangePhrase}
          onInspectFailed={onInspectFailed}
          timeZoneShort={timeZoneShort}
        />
        <TopTemplatesSection
          onInspectTemplate={onInspectTemplate}
          rangePhrase={rangePhrase}
          topTemplates={analytics.topTemplates}
        />
      </div>
    </div>
  );
};
