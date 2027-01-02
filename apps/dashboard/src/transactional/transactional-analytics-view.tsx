import { Button, LayerCard } from "@cloudflare/kumo";
import type {
  GrowthAnalyticsWindowParam,
  IanaTimeZone,
  Organization,
  TemplateId,
  TransactionalAnalytics,
  TransactionalDailyBucket,
  TransactionalTemplateBreakdown,
  UtcDateString,
} from "@repo/domain";
import { lazy, Suspense, useId, useState } from "react";

import { formatShortUtcDay } from "../analytics/growth-format.ts";
import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { formatCount } from "../audience/format.ts";
import { QuiltStatusBlock } from "../brand/quilt-block.tsx";
import { useT } from "../i18n/i18n-context.tsx";
import {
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

export const buildAnalyticsSearchForRange = (selection: DateRangeSelection) => {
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

export const resolveActiveRangeState = (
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
    };
  }

  const activePreset = presetForDays(days);
  const fallbackRange = resolvePresetRange(activePreset, todayInTz);

  return {
    activeFrom: fallbackRange.from,
    activePreset,
    activeTo: fallbackRange.to,
    days,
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
  const tSending = useT("sending");
  const { summary } = analytics;
  const failedRate = summary.sent > 0 ? summary.failed / summary.sent : 0;

  const hardBouncedRate =
    summary.sent > 0 ? summary.hardBounced / summary.sent : 0;

  return (
    <section
      aria-label={tSending("transactionalAnalyticsKpiSectionAria")}
      className="grid grid-cols-2 gap-x-6 gap-y-5 border-b border-kumo-hairline pb-6 lg:grid-cols-4"
    >
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-xs font-medium text-kumo-subtle">
          {tSending("transactionalAnalyticsKpiSent")}
        </span>
        <span className="font-display text-2xl font-semibold text-kumo-strong tabular-nums">
          {formatCount(summary.sent)}
        </span>
        <span className="text-xs text-kumo-subtle tabular-nums">
          {tSending("transactionalAnalyticsKpiAvgPerDay", {
            value: formatAveragePerDay(summary.averagePerDay),
          })}
        </span>
      </div>

      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-xs font-medium text-kumo-subtle">
          {tSending("transactionalAnalyticsKpiDeliveryRate")}
        </span>
        <span className="font-display text-2xl font-semibold text-kumo-strong tabular-nums">
          {formatPercent(summary.deliveryRate)}
        </span>
        <span className="text-xs text-kumo-subtle tabular-nums">
          {tSending("transactionalAnalyticsKpiAccepted", {
            count: formatCount(summary.delivered),
          })}
        </span>
      </div>

      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-xs font-medium text-kumo-subtle">
          {tSending("transactionalAnalyticsKpiFailed")}
        </span>
        <span
          className={`font-display text-2xl font-semibold tabular-nums ${
            summary.failed > 0 ? "text-kumo-danger" : "text-kumo-subtle"
          }`}
        >
          {formatCount(summary.failed)}
        </span>
        <span className="text-xs text-kumo-subtle tabular-nums">
          {tSending("transactionalAnalyticsKpiOfSends", {
            rate: formatPercent(failedRate),
          })}
        </span>
      </div>

      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-xs font-medium text-kumo-subtle">
          {tSending("transactionalAnalyticsKpiHardBounced")}
        </span>
        <span
          className={`font-display text-2xl font-semibold tabular-nums ${
            summary.hardBounced > 0 ? "text-(--mq-warn)" : "text-kumo-subtle"
          }`}
        >
          {formatCount(summary.hardBounced)}
        </span>
        <span className="text-xs text-kumo-subtle tabular-nums">
          {tSending("transactionalAnalyticsKpiOfSends", {
            rate: formatPercent(hardBouncedRate),
          })}
        </span>
      </div>
    </section>
  );
};

const DailySendVolumeSection = ({
  daily,
  figureRangePhrase,
  rangeLabel,
  timeZoneShort,
}: {
  readonly daily: readonly TransactionalDailyBucket[];
  readonly figureRangePhrase: string;
  readonly rangeLabel: string;
  readonly timeZoneShort: string;
}) => {
  const tSending = useT("sending");

  return (
    <figure
      aria-label={`Daily live transactional send volume ${figureRangePhrase}`}
      className="flex flex-col gap-3 border-b border-kumo-hairline pb-7"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="font-display text-lg font-semibold text-kumo-strong">
            {tSending("transactionalAnalyticsDailyVolumeHeading")}
          </h2>
          <p className="text-sm text-kumo-subtle">
            Live transactional sends per day, {rangeLabel} ({timeZoneShort}).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs text-kumo-subtle tabular-nums">
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="inline-block size-2.5 rounded-xs bg-(--mq-block-ink)"
            />
            {tSending("transactionalAnalyticsColSent")}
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
              {daily.length === 1
                ? tSending("transactionalAnalyticsVolumeBreakdownDay")
                : tSending("transactionalAnalyticsVolumeBreakdownDays", {
                    count: daily.length,
                  })}
            </summary>
            <div className="mt-2 max-h-60 overflow-auto rounded-lg border border-kumo-hairline">
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.Head>
                      {tSending("transactionalAnalyticsColDate", {
                        timeZone: timeZoneShort,
                      })}
                    </Table.Head>
                    <Table.Head className="text-right">
                      {tSending("transactionalAnalyticsColSent")}
                    </Table.Head>
                    <Table.Head className="text-right">
                      {tSending("transactionalAnalyticsColAccepted")}
                    </Table.Head>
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
};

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
  const tSending = useT("sending");
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const breakdownTableId = useId();
  const { daily, summary, windowDays } = analytics;
  const hasIssues = summary.failed > 0 || summary.hardBounced > 0;
  const showFooterRow = daily.length > 0 || summary.failed > 0;

  return (
    <figure
      aria-label={`Daily transactional delivery issues ${figureRangePhrase}`}
      className="flex flex-col gap-3 border-b border-kumo-hairline pb-7"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="font-display text-lg font-semibold text-kumo-strong">
            {tSending("transactionalAnalyticsDailyIssuesHeading")}
          </h2>
          <p className="text-sm text-kumo-subtle tabular-nums">
            {summary.zeroIssueDays} of {windowDays}{" "}
            {windowDays === 1 ? "day" : "days"} with zero issues
          </p>
        </div>

        {hasIssues ? (
          <div className="flex flex-wrap items-center gap-3 text-xs text-kumo-subtle tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="inline-block size-2.5 rounded-xs bg-kumo-danger"
              />
              {tSending("transactionalAnalyticsColFailed")} (
              {formatCount(summary.failed)})
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="inline-block size-2.5 rounded-xs bg-(--mq-warn)"
              />
              {tSending("transactionalAnalyticsColHardBounced")} (
              {formatCount(summary.hardBounced)})
            </span>
          </div>
        ) : null}
      </div>

      {hasIssues ? (
        <>
          <Suspense fallback={<ChartCanvasSkeleton heightClass="h-47" />}>
            <LazyDeliveryIssuesCanvas daily={daily} />
          </Suspense>

          {showFooterRow ? (
            <figcaption className="pt-1">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                {daily.length > 0 ? (
                  <button
                    aria-controls={breakdownTableId}
                    aria-expanded={breakdownOpen}
                    className="inline-flex min-h-6 w-fit cursor-pointer items-center rounded-xs text-xs font-medium text-kumo-strong hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
                    onClick={() => setBreakdownOpen((open) => !open)}
                    type="button"
                  >
                    {daily.length === 1
                      ? tSending("transactionalAnalyticsIssuesBreakdownDay")
                      : tSending("transactionalAnalyticsIssuesBreakdownDays", {
                          count: daily.length,
                        })}
                  </button>
                ) : null}

                {summary.failed > 0 ? (
                  <Button
                    className="shrink-0 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base sm:ml-auto pointer-coarse:h-11 pointer-coarse:text-base"
                    onClick={onInspectFailed}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    {tSending("transactionalActionInspectFailed")}
                  </Button>
                ) : null}
              </div>

              {breakdownOpen && daily.length > 0 ? (
                <div
                  className="mt-2 max-h-60 overflow-auto rounded-lg border border-kumo-hairline"
                  id={breakdownTableId}
                >
                  <Table>
                    <Table.Header>
                      <Table.Row>
                        <Table.Head>
                          {tSending("transactionalAnalyticsColDate", {
                            timeZone: timeZoneShort,
                          })}
                        </Table.Head>
                        <Table.Head className="text-right">
                          {tSending("transactionalAnalyticsColFailed")}
                        </Table.Head>
                        <Table.Head className="text-right">
                          {tSending("transactionalAnalyticsColHardBounced")}
                        </Table.Head>
                        <Table.Head className="text-right">
                          {tSending("transactionalAnalyticsColTotalIssues")}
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
              ) : null}
            </figcaption>
          ) : null}
        </>
      ) : (
        <div className="flex items-start gap-3 rounded-lg border border-kumo-hairline bg-kumo-recessed px-4 py-3.5">
          <QuiltStatusBlock className="mt-1" tone="ink" />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-kumo-strong">
              {tSending("transactionalAnalyticsZeroIssuesTitle")}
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
  inlineHtmlLabel,
  onInspectTemplate,
  row,
}: {
  readonly inlineHtmlLabel: string;
  readonly onInspectTemplate: (templateId: TemplateId) => void;
  readonly row: TransactionalTemplateBreakdown;
}) => {
  if (row.templateId === null) {
    return (
      <span className="font-medium text-kumo-strong">{inlineHtmlLabel}</span>
    );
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
  const tSending = useT("sending");
  const isPhone = useMediaQuery(MAX_BELOW_SM_QUERY, false);
  const inlineHtmlLabel = tSending("transactionalInlineHtml");

  let content: React.ReactNode;

  if (topTemplates.length === 0) {
    content = (
      <TableRegion
        bordered
        label={tSending("transactionalAnalyticsTopTemplatesHeading")}
      >
        <EmptyState
          description={`No live transactional sends recorded ${rangePhrase}.`}
          title={tSending("transactionalAnalyticsTopTemplatesEmptyTitle")}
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
                  inlineHtmlLabel={inlineHtmlLabel}
                  onInspectTemplate={onInspectTemplate}
                  row={row}
                />
              </div>
              <dl className="grid grid-cols-4 gap-2 text-xs tabular-nums">
                <div className="flex flex-col gap-0.5">
                  <dt className="text-kumo-subtle">
                    {tSending("transactionalAnalyticsColSent")}
                  </dt>
                  <dd className="font-medium text-kumo-strong">
                    {formatCount(row.sent)}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-kumo-subtle">
                    {tSending("transactionalAnalyticsColDelivered")}
                  </dt>
                  <dd className="text-kumo-default">
                    {formatCount(row.delivered)}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-kumo-subtle">
                    {tSending("transactionalAnalyticsColFailed")}
                  </dt>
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
                  <dt className="text-kumo-subtle">
                    {tSending("transactionalAnalyticsColBounced")}
                  </dt>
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
              <Table.Head>
                {tSending("transactionalAnalyticsColTemplate")}
              </Table.Head>
              <Table.Head className="text-right">
                {tSending("transactionalAnalyticsColSent")}
              </Table.Head>
              <Table.Head className="text-right">
                {tSending("transactionalAnalyticsColDelivered")}
              </Table.Head>
              <Table.Head className="text-right">
                {tSending("transactionalAnalyticsColFailed")}
              </Table.Head>
              <Table.Head className="text-right">
                {tSending("transactionalAnalyticsColHardBounced")}
              </Table.Head>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {topTemplates.map((row) => (
              <Table.Row key={row.templateId ?? "__inline__"}>
                <Table.Cell className="max-w-[20rem]">
                  <TemplateNameCell
                    inlineHtmlLabel={inlineHtmlLabel}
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
      aria-label={tSending("transactionalAnalyticsTopTemplatesSectionAria")}
      className="flex flex-col gap-3"
    >
      <div>
        <h2 className="font-display text-lg font-semibold text-kumo-strong">
          {tSending("transactionalAnalyticsTopTemplatesHeading")}
        </h2>
        <p className="text-sm text-kumo-subtle">
          {tSending("transactionalAnalyticsTopTemplatesDescription", {
            rangePhrase,
          })}
        </p>
      </div>
      {content}
    </section>
  );
};

/**
 * Analytics tab panel for `/transactional`: open 4-metric KPI strip, lazy Kumo
 * ECharts daily send volume and delivery issues charts with accessible tabular
 * breakdowns, and clickable top-template breakdown linking back to `Recent
 * sends`.
 */
export const TransactionalAnalyticsView = ({
  activeFrom,
  activePreset,
  activeTo,
  days,
  onInspectFailed,
  onInspectTemplate,
  organization,
  search,
  viewerTimeZone,
}: {
  readonly activeFrom: UtcDateString;
  readonly activePreset: DateRangePresetId | undefined;
  readonly activeTo: UtcDateString;
  readonly days: GrowthAnalyticsWindowParam | undefined;
  readonly onInspectFailed: () => void;
  readonly onInspectTemplate: (templateId: TemplateId) => void;
  readonly organization: Organization;
  readonly search: TransactionalSearch;
  readonly viewerTimeZone: IanaTimeZone;
}) => {
  const tSending = useT("sending");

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

  if (loadingFirstTime(analyticsQuery)) {
    return (
      <PageAreaLoading label={tSending("transactionalAnalyticsLoadingLabel")} />
    );
  }

  if (
    failedWithoutRealData(analyticsQuery) ||
    analyticsQuery.data === undefined
  ) {
    return (
      <TableRegion
        bordered
        label={tSending("transactionalAnalyticsRegionLabel")}
      >
        <LoadFailed
          onRetry={() => {
            void analyticsQuery.refetch();
          }}
          retrying={analyticsQuery.isFetching}
          title={tSending("transactionalAnalyticsLoadFailedTitle")}
        />
      </TableRegion>
    );
  }

  const analytics = analyticsQuery.data;

  if (analytics.summary.sent === 0) {
    return (
      <TableRegion
        bordered
        label={tSending("transactionalAnalyticsRegionLabel")}
      >
        <EmptyState
          description={`No live sends recorded for ${rangeLabel} (${timeZoneShort}). Sandbox dry-runs and unsent scheduled messages are excluded.`}
          title={tSending("transactionalAnalyticsEmptyTitle")}
        />
      </TableRegion>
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
      <TransactionalKpiStrip analytics={analytics} />
      <div className="flex flex-col gap-7 pt-1">
        <DailySendVolumeSection
          daily={analytics.daily}
          figureRangePhrase={figureRangePhrase}
          rangeLabel={rangeLabel}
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
