import { Chart } from "@cloudflare/kumo/components/chart";
import type {
  ChartEvents,
  KumoChartOption,
} from "@cloudflare/kumo/components/chart";
import type { EngagementDailyBucket, GrowthDailyBucket } from "@repo/domain";
import { BarChart, LineChart } from "echarts/charts";
import { GridComponent, TooltipComponent } from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import { Option, Predicate, Schema } from "effect";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";

import { formatCount } from "../audience/format.ts";
import { MAX_BELOW_SM_QUERY, useMediaQuery } from "../layout/virtual-list.tsx";
import { readChartColorVar } from "./chart-colors.ts";
import {
  formatMediumUtcDay,
  formatNegativeCount,
  formatShortUtcDay,
  formatSignedCount,
} from "./growth-format.ts";

echarts.use([
  BarChart,
  LineChart,
  GridComponent,
  TooltipComponent,
  CanvasRenderer,
]);

const CHART_HEIGHT = 224;
const BAR_MAX_WIDTH = 22;
const CHART_OPTION_UPDATE_BEHAVIOR = { notMerge: true } as const;

const CHART_FONT_FAMILY =
  "'Instrument Sans Variable', ui-sans-serif, system-ui, sans-serif";

interface ChartTokens {
  readonly accent: string;
  readonly grey: string;
  readonly hairline: string;
  readonly ink: string;
  readonly line: string;
  readonly pointerShadow: string;
  readonly strong: string;
  readonly subtle: string;
  readonly surface: string;
}

interface TooltipDataParam {
  readonly dataIndex?: number;
}

const AxisPointerPayloadSchema = Schema.Struct({
  axesInfo: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        value: Schema.optionalKey(Schema.Number),
      })
    )
  ),
});

const decodeAxisPointerPayload = Schema.decodeUnknownOption(
  AxisPointerPayloadSchema
);

type AxisPointerInput = Parameters<typeof decodeAxisPointerPayload>[0];

const LIGHT_FALLBACK_TOKENS: ChartTokens = {
  accent: "#d4380f",
  grey: "#71717a",
  hairline: "#e4e4e7",
  ink: "#111113",
  line: "rgba(17, 17, 19, 0.14)",
  pointerShadow: "rgba(17, 17, 19, 0.045)",
  strong: "#111113",
  subtle: "#6b6b73",
  surface: "#ffffff",
};

const DARK_FALLBACK_TOKENS: ChartTokens = {
  accent: "#d4380f",
  grey: "#8b949e",
  hairline: "#27272a",
  ink: "#e4e4e7",
  line: "#3f3f46",
  pointerShadow: "rgba(255, 255, 255, 0.05)",
  strong: "#f0f6fc",
  subtle: "#8b949e",
  surface: "#18181b",
};

const readIsDarkMode = () => {
  if (typeof document === "undefined") {
    return false;
  }

  return (
    document.documentElement.dataset.mode === "dark" ||
    document.documentElement.classList.contains("dark")
  );
};

const subscribeToThemeChanges = (onChange: () => void) => {
  const observer =
    typeof document === "undefined" ? null : new MutationObserver(onChange);

  if (observer !== null) {
    observer.observe(document.documentElement, {
      attributeFilter: ["data-mode", "class"],
      attributes: true,
    });
  }

  return () => observer?.disconnect();
};

const useIsDarkMode = () =>
  useSyncExternalStore(subscribeToThemeChanges, readIsDarkMode, () => false);

const resolveChartTokens = (isDarkMode: boolean) => {
  const fallback = isDarkMode ? DARK_FALLBACK_TOKENS : LIGHT_FALLBACK_TOKENS;

  if (
    typeof document === "undefined" ||
    !Predicate.isFunction(globalThis.getComputedStyle)
  ) {
    return fallback;
  }

  const style = globalThis.getComputedStyle(document.documentElement);

  return {
    accent: readChartColorVar(style, "--mq-accent", fallback.accent),
    grey: readChartColorVar(style, "--mq-logo-grey", fallback.grey),
    hairline: readChartColorVar(
      style,
      "--color-kumo-hairline",
      fallback.hairline
    ),
    ink: readChartColorVar(style, "--mq-block-ink", fallback.ink),
    line: readChartColorVar(style, "--color-kumo-line", fallback.line),
    pointerShadow: fallback.pointerShadow,
    strong: readChartColorVar(
      style,
      "--text-color-kumo-strong",
      fallback.strong
    ),
    subtle: readChartColorVar(
      style,
      "--text-color-kumo-subtle",
      fallback.subtle
    ),
    surface: readChartColorVar(style, "--color-kumo-base", fallback.surface),
  } satisfies ChartTokens;
};

let cachedCanvasSupport: boolean | null = null;

const canRenderCanvas = () => {
  if (cachedCanvasSupport !== null) {
    return cachedCanvasSupport;
  }

  if (typeof document === "undefined") {
    cachedCanvasSupport = false;

    return false;
  }

  try {
    const canvas = document.createElement("canvas");
    cachedCanvasSupport =
      Predicate.isFunction(canvas.getContext) &&
      canvas.getContext("2d") !== null;
  } catch {
    cachedCanvasSupport = false;
  }

  return cachedCanvasSupport;
};

const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

const bucketChurn = (point: GrowthDailyBucket) =>
  point.unsubscribed + point.optedOut + point.bounced + point.complained;

const extractDataIndex = (
  params: TooltipDataParam | readonly TooltipDataParam[]
) => {
  if (Array.isArray(params)) {
    const [first] = params;

    return first?.dataIndex ?? null;
  }

  return "dataIndex" in params && Predicate.isNumber(params.dataIndex)
    ? params.dataIndex
    : null;
};

const extractAxisPointerIndex = (params: AxisPointerInput) => {
  const decoded = decodeAxisPointerPayload(params);

  if (Option.isNone(decoded)) {
    return null;
  }

  const first = decoded.value.axesInfo?.[0];

  return first?.value ?? null;
};

const useAxisPointerSelection = (
  series: readonly unknown[],
  enabled: boolean
) => {
  const [selection, setSelection] = useState<{
    readonly index: number;
    readonly series: readonly unknown[];
  } | null>(null);

  const [chartInstance, setChartInstance] = useState<echarts.ECharts | null>(
    null
  );

  const setChartRef = useCallback((instance: echarts.ECharts | null) => {
    setChartInstance(instance);
  }, []);

  useEffect(() => {
    if (!(chartInstance && enabled) || chartInstance.isDisposed()) {
      return;
    }

    const handleAxisPointer = (params: AxisPointerInput) => {
      const nextIndex = extractAxisPointerIndex(params);

      if (nextIndex !== null && nextIndex >= 0 && nextIndex < series.length) {
        setSelection({ index: nextIndex, series });
      }
    };

    chartInstance.on("updateaxispointer", handleAxisPointer);

    return () => {
      if (!chartInstance.isDisposed()) {
        chartInstance.off("updateaxispointer", handleAxisPointer);
      }
    };
  }, [chartInstance, enabled, series]);

  const onEvents = useMemo<Partial<ChartEvents>>(
    () => ({
      click: (params) => {
        if (
          Predicate.isNumber(params.dataIndex) &&
          params.dataIndex >= 0 &&
          params.dataIndex < series.length
        ) {
          setSelection({ index: params.dataIndex, series });
        }
      },
    }),
    [series]
  );

  const selectedIndex = selection?.series === series ? selection.index : null;

  const activeIndex =
    selectedIndex !== null &&
    selectedIndex >= 0 &&
    selectedIndex < series.length
      ? selectedIndex
      : Math.max(0, series.length - 1);

  return { activeIndex, onEvents, setChartRef };
};

const formatGrowthTooltipHtml = (
  point: GrowthDailyBucket,
  tokens: ChartTokens
) => {
  const churn = bucketChurn(point);
  const header = escapeHtml(formatMediumUtcDay(point.date));
  const newText = escapeHtml(formatSignedCount(point.newContacts));
  const churnText = escapeHtml(formatNegativeCount(churn));
  const netText = escapeHtml(formatSignedCount(point.netGrowth));

  return [
    `<div style="min-width:148px;font-family:${CHART_FONT_FAMILY};font-size:12px;line-height:1.4;color:${tokens.strong};">`,
    `<div style="font-weight:600;margin-bottom:6px;color:${tokens.strong};">${header}</div>`,
    `<div style="display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:3px;">`,
    `<span style="display:inline-flex;align-items:center;gap:6px;color:${tokens.subtle};">`,
    `<span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${tokens.ink};"></span>New`,
    `</span>`,
    `<span style="font-weight:600;font-variant-numeric:tabular-nums;color:${tokens.strong};">${newText}</span>`,
    `</div>`,
    `<div style="display:flex;align-items:center;justify-content:space-between;gap:16px;">`,
    `<span style="display:inline-flex;align-items:center;gap:6px;color:${tokens.subtle};">`,
    `<span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${tokens.accent};"></span>Churn`,
    `</span>`,
    `<span style="font-weight:600;font-variant-numeric:tabular-nums;color:${tokens.strong};">${churnText}</span>`,
    `</div>`,
    `<div style="display:flex;align-items:center;justify-content:space-between;gap:16px;margin-top:6px;padding-top:6px;border-top:1px solid ${tokens.hairline};">`,
    `<span style="font-weight:500;color:${tokens.strong};">Net</span>`,
    `<span style="font-weight:600;font-variant-numeric:tabular-nums;color:${tokens.strong};">${netText}</span>`,
    `</div>`,
    `</div>`,
  ].join("");
};

const formatEngagementTooltipHtml = (
  point: EngagementDailyBucket,
  tokens: ChartTokens
) => {
  const header = escapeHtml(formatMediumUtcDay(point.date));
  const humanText = escapeHtml(formatCount(point.humanClicked));
  const opensText = escapeHtml(formatCount(point.opened));
  const botText = escapeHtml(formatCount(point.botClicked));

  return [
    `<div style="min-width:176px;font-family:${CHART_FONT_FAMILY};font-size:12px;line-height:1.4;color:${tokens.strong};">`,
    `<div style="font-weight:600;margin-bottom:6px;color:${tokens.strong};">${header}</div>`,
    `<div style="display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:3px;">`,
    `<span style="display:inline-flex;align-items:center;gap:6px;color:${tokens.subtle};">`,
    `<span style="display:inline-block;width:10px;height:2px;background:${tokens.ink};"></span>Verified human clicks`,
    `</span>`,
    `<span style="font-weight:600;font-variant-numeric:tabular-nums;color:${tokens.strong};">${humanText}</span>`,
    `</div>`,
    `<div style="display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:3px;">`,
    `<span style="display:inline-flex;align-items:center;gap:6px;color:${tokens.subtle};">`,
    `<span style="display:inline-block;width:10px;height:2px;background:${tokens.grey};"></span>Opens`,
    `</span>`,
    `<span style="font-weight:600;font-variant-numeric:tabular-nums;color:${tokens.strong};">${opensText}</span>`,
    `</div>`,
    `<div style="display:flex;align-items:center;justify-content:space-between;gap:16px;">`,
    `<span style="display:inline-flex;align-items:center;gap:6px;color:${tokens.subtle};">`,
    `<span style="display:inline-block;width:10px;height:0;border-top:2px dashed ${tokens.accent};"></span>Bot/NHI clicks`,
    `</span>`,
    `<span style="font-weight:600;font-variant-numeric:tabular-nums;color:${tokens.strong};">${botText}</span>`,
    `</div>`,
    `</div>`,
  ].join("");
};

/**
 * Builds the ECharts option object for the diverging daily subscriber growth
 * and churn bar chart.
 */
export const buildSubscriberGrowthOption = ({
  isDarkMode,
  isPhone,
  reducedMotion,
  series,
  tokens = resolveChartTokens(isDarkMode),
}: {
  readonly isDarkMode: boolean;
  readonly isPhone: boolean;
  readonly reducedMotion: boolean;
  readonly series: readonly GrowthDailyBucket[];
  readonly tokens?: ChartTokens;
}) => {
  const labels = series.map((point) => formatShortUtcDay(point.date));
  const newValues = series.map((point) => point.newContacts);
  const churnValues = series.map((point) => -bucketChurn(point));

  return {
    animation: !reducedMotion,
    animationDuration: 220,
    backgroundColor: "transparent",
    grid: {
      bottom: 4,
      containLabel: true,
      left: 4,
      right: 8,
      top: 14,
    },
    series: [
      {
        barCategoryGap: "38%",
        barMaxWidth: BAR_MAX_WIDTH,
        data: newValues,
        emphasis: {
          focus: "none",
          itemStyle: {
            color: tokens.ink,
            opacity: 1,
          },
        },
        itemStyle: {
          borderRadius: [3, 3, 0, 0],
          color: tokens.ink,
        },
        name: "New",
        stack: "growth",
        type: "bar",
      },
      {
        barCategoryGap: "38%",
        barMaxWidth: BAR_MAX_WIDTH,
        data: churnValues,
        emphasis: {
          focus: "none",
          itemStyle: {
            color: tokens.accent,
            opacity: 1,
          },
        },
        itemStyle: {
          borderRadius: [0, 0, 3, 3],
          color: tokens.accent,
        },
        name: "Churn",
        stack: "growth",
        type: "bar",
      },
    ],
    tooltip: {
      axisPointer: {
        shadowStyle: {
          color: tokens.pointerShadow,
        },
        type: "shadow",
      },
      backgroundColor: tokens.surface,
      borderColor: tokens.line,
      borderWidth: 1,
      confine: true,
      dangerousHtmlFormatter: (params) => {
        const index = extractDataIndex(params);
        const point = index === null ? undefined : series[index];

        return point === undefined
          ? ""
          : formatGrowthTooltipHtml(point, tokens);
      },
      extraCssText:
        "border-radius: 8px; box-shadow: 0 4px 16px rgb(0 0 0 / 0.12);",
      padding: [10, 12],
      showContent: !isPhone,
      trigger: "axis",
    },
    xAxis: [
      {
        axisLabel: {
          color: tokens.subtle,
          fontFamily: CHART_FONT_FAMILY,
          fontSize: 11,
          hideOverlap: true,
          margin: 12,
        },
        axisLine: { show: false },
        axisTick: { show: false },
        data: labels,
        splitLine: { show: false },
        type: "category",
      },
      {
        axisLabel: { show: false },
        axisLine: {
          lineStyle: {
            color: tokens.line,
            width: 1,
          },
          onZero: true,
          onZeroAxisIndex: 0,
          show: true,
        },
        axisTick: { show: false },
        data: labels,
        position: "bottom",
        splitLine: { show: false },
        type: "category",
      },
    ],
    yAxis: {
      axisLabel: {
        align: "right",
        color: tokens.subtle,
        fontFamily: CHART_FONT_FAMILY,
        fontSize: 11,
        formatter: (value: number) => formatSignedCount(value),
        margin: 10,
      },
      axisLine: { show: false },
      axisTick: { show: false },
      minInterval: 1,
      splitLine: {
        lineStyle: {
          color: tokens.hairline,
          type: "dashed",
          width: 1,
        },
        show: true,
      },
      splitNumber: 4,
      type: "value",
    },
  } satisfies KumoChartOption;
};

/**
 * Builds the ECharts option object for the multi-series daily engagement
 * trends line chart (`Opens`, `Verified human clicks`, dashed `Bot/NHI clicks`).
 */
export const buildEngagementTrendsOption = ({
  isDarkMode,
  isPhone,
  reducedMotion,
  series,
  tokens = resolveChartTokens(isDarkMode),
}: {
  readonly isDarkMode: boolean;
  readonly isPhone: boolean;
  readonly reducedMotion: boolean;
  readonly series: readonly EngagementDailyBucket[];
  readonly tokens?: ChartTokens;
}) => {
  const labels = series.map((point) => formatShortUtcDay(point.date));

  return {
    animation: !reducedMotion,
    animationDuration: 220,
    backgroundColor: "transparent",
    grid: {
      bottom: 4,
      containLabel: true,
      left: 4,
      right: 12,
      top: 14,
    },
    series: [
      {
        data: series.map((point) => point.opened),
        itemStyle: { color: tokens.grey },
        lineStyle: { color: tokens.grey, width: 1.75 },
        name: "Opens",
        showSymbol: false,
        symbol: "circle",
        symbolSize: 6,
        type: "line",
        z: 1,
      },
      {
        data: series.map((point) => point.botClicked),
        itemStyle: { color: tokens.accent },
        lineStyle: { color: tokens.accent, type: "dashed", width: 1.75 },
        name: "Bot/NHI clicks",
        showSymbol: false,
        symbol: "circle",
        symbolSize: 6,
        type: "line",
        z: 2,
      },
      {
        data: series.map((point) => point.humanClicked),
        itemStyle: { color: tokens.ink },
        lineStyle: { color: tokens.ink, width: 2.25 },
        name: "Verified human clicks",
        showSymbol: false,
        symbol: "circle",
        symbolSize: 6,
        type: "line",
        z: 3,
      },
    ],
    tooltip: {
      axisPointer: {
        lineStyle: {
          color: tokens.line,
          type: "dashed",
          width: 1,
        },
        type: "line",
      },
      backgroundColor: tokens.surface,
      borderColor: tokens.line,
      borderWidth: 1,
      confine: true,
      dangerousHtmlFormatter: (params) => {
        const index = extractDataIndex(params);
        const point = index === null ? undefined : series[index];

        return point === undefined
          ? ""
          : formatEngagementTooltipHtml(point, tokens);
      },
      extraCssText:
        "border-radius: 8px; box-shadow: 0 4px 16px rgb(0 0 0 / 0.12);",
      padding: [10, 12],
      showContent: !isPhone,
      trigger: "axis",
    },
    xAxis: {
      axisLabel: {
        color: tokens.subtle,
        fontFamily: CHART_FONT_FAMILY,
        fontSize: 11,
        hideOverlap: true,
        margin: 12,
      },
      axisLine: {
        lineStyle: {
          color: tokens.line,
          width: 1,
        },
        show: true,
      },
      axisTick: { show: false },
      boundaryGap: false,
      data: labels,
      splitLine: { show: false },
      type: "category",
    },
    yAxis: {
      axisLabel: {
        align: "right",
        color: tokens.subtle,
        fontFamily: CHART_FONT_FAMILY,
        fontSize: 11,
        formatter: (value: number) => formatCount(value),
        margin: 10,
      },
      axisLine: { show: false },
      axisTick: { show: false },
      min: 0,
      minInterval: 1,
      splitLine: {
        lineStyle: {
          color: tokens.hairline,
          type: "dashed",
          width: 1,
        },
        show: true,
      },
      splitNumber: 3,
      type: "value",
    },
  } satisfies KumoChartOption;
};

const useReducedMotion = () =>
  useMediaQuery("(prefers-reduced-motion: reduce)", false);

/**
 * Interactive Kumo + ECharts v6 diverging bar chart for daily subscriber growth
 * and churn, with desktop hover tooltips and a phone tap readout bar.
 */
export const SubscriberGrowthCanvas = ({
  series,
}: {
  readonly series: readonly GrowthDailyBucket[];
}) => {
  const isDarkMode = useIsDarkMode();
  const isPhone = useMediaQuery(MAX_BELOW_SM_QUERY, false);
  const reducedMotion = useReducedMotion();

  const { activeIndex, onEvents, setChartRef } = useAxisPointerSelection(
    series,
    isPhone
  );

  const activePoint = series[activeIndex];
  const activeChurn = activePoint === undefined ? 0 : bucketChurn(activePoint);

  const options = useMemo(
    () =>
      buildSubscriberGrowthOption({
        isDarkMode,
        isPhone,
        reducedMotion,
        series,
      }),
    [isDarkMode, isPhone, reducedMotion, series]
  );

  const canvasReady = canRenderCanvas();

  return (
    <div className="flex flex-col gap-2">
      {isPhone && activePoint !== undefined ? (
        <div
          aria-live="polite"
          className="flex items-center justify-between gap-2 rounded-lg border border-kumo-hairline bg-kumo-elevated px-3 py-2 text-xs tabular-nums"
        >
          <span className="font-semibold text-kumo-strong">
            {formatShortUtcDay(activePoint.date)}
          </span>
          <span className="flex flex-wrap items-center justify-end gap-x-3 gap-y-0.5 text-kumo-subtle">
            <span>
              New{" "}
              <strong className="font-semibold text-kumo-strong">
                {formatSignedCount(activePoint.newContacts)}
              </strong>
            </span>
            <span>
              Churn{" "}
              <strong className="font-semibold text-kumo-strong">
                {formatNegativeCount(activeChurn)}
              </strong>
            </span>
            <span>
              Net{" "}
              <strong className="font-semibold text-kumo-strong">
                {formatSignedCount(activePoint.netGrowth)}
              </strong>
            </span>
          </span>
        </div>
      ) : null}

      {canvasReady ? (
        // WARNING: Kumo's Chart ResizeObserver effect runs with [] deps, so keying by theme guarantees it re-binds when ECharts re-initializes on dark-mode toggle.
        <Chart
          echarts={echarts}
          height={CHART_HEIGHT}
          isDarkMode={isDarkMode}
          key={isDarkMode ? "dark" : "light"}
          onEvents={onEvents}
          optionUpdateBehavior={CHART_OPTION_UPDATE_BEHAVIOR}
          options={options}
          ref={setChartRef}
        />
      ) : (
        <div
          aria-hidden="true"
          className="h-56 w-full rounded-lg bg-kumo-recessed"
          data-testid="subscriber-growth-canvas-fallback"
        />
      )}
    </div>
  );
};

/**
 * Interactive Kumo + ECharts v6 multi-series line chart for daily email opens,
 * verified human clicks, and filtered bot/NHI clicks.
 */
export const EngagementTrendsCanvas = ({
  series,
}: {
  readonly series: readonly EngagementDailyBucket[];
}) => {
  const isDarkMode = useIsDarkMode();
  const isPhone = useMediaQuery(MAX_BELOW_SM_QUERY, false);
  const reducedMotion = useReducedMotion();

  const { activeIndex, onEvents, setChartRef } = useAxisPointerSelection(
    series,
    isPhone
  );

  const activePoint = series[activeIndex];

  const options = useMemo(
    () =>
      buildEngagementTrendsOption({
        isDarkMode,
        isPhone,
        reducedMotion,
        series,
      }),
    [isDarkMode, isPhone, reducedMotion, series]
  );

  const canvasReady = canRenderCanvas();

  return (
    <div className="flex flex-col gap-2">
      {isPhone && activePoint !== undefined ? (
        <div
          aria-live="polite"
          className="flex items-center justify-between gap-2 rounded-lg border border-kumo-hairline bg-kumo-elevated px-3 py-2 text-xs tabular-nums"
        >
          <span className="font-semibold text-kumo-strong">
            {formatShortUtcDay(activePoint.date)}
          </span>
          <span className="flex flex-wrap items-center justify-end gap-x-3 gap-y-0.5 text-kumo-subtle">
            <span>
              Opens{" "}
              <strong className="font-semibold text-kumo-strong">
                {formatCount(activePoint.opened)}
              </strong>
            </span>
            <span>
              Human{" "}
              <strong className="font-semibold text-kumo-strong">
                {formatCount(activePoint.humanClicked)}
              </strong>
            </span>
            <span>
              Bot{" "}
              <strong className="font-semibold text-kumo-strong">
                {formatCount(activePoint.botClicked)}
              </strong>
            </span>
          </span>
        </div>
      ) : null}

      {canvasReady ? (
        <Chart
          echarts={echarts}
          height={CHART_HEIGHT}
          isDarkMode={isDarkMode}
          key={isDarkMode ? "dark" : "light"}
          onEvents={onEvents}
          optionUpdateBehavior={CHART_OPTION_UPDATE_BEHAVIOR}
          options={options}
          ref={setChartRef}
        />
      ) : (
        <div
          aria-hidden="true"
          className="h-56 w-full rounded-lg bg-kumo-recessed"
          data-testid="engagement-trends-canvas-fallback"
        />
      )}
    </div>
  );
};
