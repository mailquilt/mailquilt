import { Chart } from "@cloudflare/kumo/components/chart";
import type {
  ChartEvents,
  KumoChartOption,
} from "@cloudflare/kumo/components/chart";
import type { TransactionalDailyBucket } from "@repo/domain";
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

import {
  formatMediumUtcDay,
  formatShortUtcDay,
} from "../analytics/growth-format.ts";
import { formatCount } from "../audience/format.ts";
import { MAX_BELOW_SM_QUERY, useMediaQuery } from "../layout/virtual-list.tsx";

echarts.use([
  BarChart,
  LineChart,
  GridComponent,
  TooltipComponent,
  CanvasRenderer,
]);

const CHART_HEIGHT = 224;
const ISSUES_CHART_HEIGHT = 188;
const BAR_MAX_WIDTH = 22;
const CHART_OPTION_UPDATE_BEHAVIOR = { notMerge: true } as const;

const CHART_FONT_FAMILY =
  "'Instrument Sans Variable', ui-sans-serif, system-ui, sans-serif";

interface TransactionalChartTokens {
  readonly danger: string;
  readonly hairline: string;
  readonly ink: string;
  readonly line: string;
  readonly pointerShadow: string;
  readonly strong: string;
  readonly subtle: string;
  readonly surface: string;
  readonly warn: string;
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

const LIGHT_FALLBACK_TOKENS: TransactionalChartTokens = {
  danger: "#dc2626",
  hairline: "#e4e4e7",
  ink: "#111113",
  line: "rgba(17, 17, 19, 0.14)",
  pointerShadow: "rgba(17, 17, 19, 0.045)",
  strong: "#111113",
  subtle: "#6b6b73",
  surface: "#ffffff",
  warn: "#b45309",
};

const DARK_FALLBACK_TOKENS: TransactionalChartTokens = {
  danger: "#f87171",
  hairline: "#27272a",
  ink: "#e4e4e7",
  line: "#3f3f46",
  pointerShadow: "rgba(255, 255, 255, 0.05)",
  strong: "#f0f6fc",
  subtle: "#8b949e",
  surface: "#18181b",
  warn: "#fbbf24",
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

const useReducedMotion = () =>
  useMediaQuery("(prefers-reduced-motion: reduce)", false);

const readCssVar = (
  style: CSSStyleDeclaration | null,
  name: string,
  fallback: string
) => {
  const value = style?.getPropertyValue(name).trim() ?? "";

  return value.length > 0 ? value : fallback;
};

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
    danger: readCssVar(style, "--color-kumo-danger", fallback.danger),
    hairline: readCssVar(style, "--color-kumo-hairline", fallback.hairline),
    ink: readCssVar(style, "--mq-block-ink", fallback.ink),
    line: readCssVar(style, "--color-kumo-line", fallback.line),
    pointerShadow: fallback.pointerShadow,
    strong: readCssVar(style, "--text-color-kumo-strong", fallback.strong),
    subtle: readCssVar(style, "--text-color-kumo-subtle", fallback.subtle),
    surface: readCssVar(style, "--color-kumo-base", fallback.surface),
    warn: readCssVar(style, "--mq-warn", fallback.warn),
  } satisfies TransactionalChartTokens;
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

const formatRollingAverage = (value: number) =>
  Number.isInteger(value) ? formatCount(value) : value.toFixed(1);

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

const formatVolumeTooltipHtml = (
  point: TransactionalDailyBucket,
  tokens: TransactionalChartTokens
) => {
  const header = escapeHtml(formatMediumUtcDay(point.date));
  const sentText = escapeHtml(formatCount(point.sent));
  const deliveredText = escapeHtml(formatCount(point.delivered));
  const avgText = escapeHtml(formatRollingAverage(point.rollingAverage7d));

  return [
    `<div style="min-width:168px;font-family:${CHART_FONT_FAMILY};font-size:12px;line-height:1.4;color:${tokens.strong};">`,
    `<div style="font-weight:600;margin-bottom:6px;color:${tokens.strong};">${header}</div>`,
    `<div style="display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:3px;">`,
    `<span style="display:inline-flex;align-items:center;gap:6px;color:${tokens.subtle};">`,
    `<span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${tokens.ink};"></span>Sent`,
    `</span>`,
    `<span style="font-weight:600;font-variant-numeric:tabular-nums;color:${tokens.strong};">${sentText}</span>`,
    `</div>`,
    `<div style="display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:3px;">`,
    `<span style="color:${tokens.subtle};">Accepted</span>`,
    `<span style="font-weight:600;font-variant-numeric:tabular-nums;color:${tokens.strong};">${deliveredText}</span>`,
    `</div>`,
    `<div style="display:flex;align-items:center;justify-content:space-between;gap:16px;margin-top:6px;padding-top:6px;border-top:1px solid ${tokens.hairline};">`,
    `<span style="display:inline-flex;align-items:center;gap:6px;color:${tokens.subtle};">`,
    `<span style="display:inline-block;width:10px;height:0;border-top:2px dashed ${tokens.subtle};"></span>7-day avg`,
    `</span>`,
    `<span style="font-weight:600;font-variant-numeric:tabular-nums;color:${tokens.strong};">${avgText}</span>`,
    `</div>`,
    `</div>`,
  ].join("");
};

const formatIssuesTooltipHtml = (
  point: TransactionalDailyBucket,
  tokens: TransactionalChartTokens
) => {
  const header = escapeHtml(formatMediumUtcDay(point.date));
  const failedText = escapeHtml(formatCount(point.failed));
  const bouncedText = escapeHtml(formatCount(point.hardBounced));
  const totalText = escapeHtml(formatCount(point.failed + point.hardBounced));

  return [
    `<div style="min-width:168px;font-family:${CHART_FONT_FAMILY};font-size:12px;line-height:1.4;color:${tokens.strong};">`,
    `<div style="font-weight:600;margin-bottom:6px;color:${tokens.strong};">${header}</div>`,
    `<div style="display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:3px;">`,
    `<span style="display:inline-flex;align-items:center;gap:6px;color:${tokens.subtle};">`,
    `<span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${tokens.danger};"></span>Failed`,
    `</span>`,
    `<span style="font-weight:600;font-variant-numeric:tabular-nums;color:${tokens.strong};">${failedText}</span>`,
    `</div>`,
    `<div style="display:flex;align-items:center;justify-content:space-between;gap:16px;">`,
    `<span style="display:inline-flex;align-items:center;gap:6px;color:${tokens.subtle};">`,
    `<span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${tokens.warn};"></span>Hard bounced`,
    `</span>`,
    `<span style="font-weight:600;font-variant-numeric:tabular-nums;color:${tokens.strong};">${bouncedText}</span>`,
    `</div>`,
    `<div style="display:flex;align-items:center;justify-content:space-between;gap:16px;margin-top:6px;padding-top:6px;border-top:1px solid ${tokens.hairline};">`,
    `<span style="font-weight:500;color:${tokens.strong};">Total issues</span>`,
    `<span style="font-weight:600;font-variant-numeric:tabular-nums;color:${tokens.strong};">${totalText}</span>`,
    `</div>`,
    `</div>`,
  ].join("");
};

/**
 * Builds the ECharts option object for the daily transactional send volume
 * chart: vertical ink bars paired with a dashed `7-day avg` trend line backed
 * by a subtle 2px canvas-colored halo stroke so crossings stay crisp in both
 * light and dark mode.
 */
export const buildDailySendVolumeOption = ({
  daily,
  isDarkMode,
  isPhone,
  reducedMotion,
  tokens = resolveChartTokens(isDarkMode),
}: {
  readonly daily: readonly TransactionalDailyBucket[];
  readonly isDarkMode: boolean;
  readonly isPhone: boolean;
  readonly reducedMotion: boolean;
  readonly tokens?: TransactionalChartTokens;
}) => {
  const labels = daily.map((point) => formatShortUtcDay(point.date));
  const sentValues = daily.map((point) => point.sent);
  const rollingValues = daily.map((point) => point.rollingAverage7d);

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
        data: sentValues,
        emphasis: {
          focus: "none",
          itemStyle: { opacity: 1 },
        },
        itemStyle: {
          borderRadius: [3, 3, 0, 0],
          color: tokens.ink,
        },
        name: "Sent",
        type: "bar",
        z: 2,
      },
      {
        data: rollingValues,
        emphasis: { disabled: true },
        lineStyle: {
          cap: "round",
          color: tokens.surface,
          width: 6,
        },
        name: "7-day avg halo",
        showSymbol: false,
        silent: true,
        tooltip: { show: false },
        type: "line",
        z: 3,
      },
      {
        data: rollingValues,
        itemStyle: { color: tokens.subtle },
        lineStyle: {
          color: tokens.subtle,
          type: [5, 4],
          width: 2,
        },
        name: "7-day avg",
        showSymbol: false,
        symbol: "circle",
        symbolSize: 6,
        type: "line",
        z: 4,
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
        const point = index === null ? undefined : daily[index];

        return point === undefined
          ? ""
          : formatVolumeTooltipHtml(point, tokens);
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
      splitNumber: 4,
      type: "value",
    },
  } satisfies KumoChartOption;
};

/**
 * Builds the ECharts option object for the stacked daily delivery-issues bar
 * chart (`Failed` in danger red, `Hard bounced` in warm amber) on its own
 * integer scale.
 */
export const buildDeliveryIssuesOption = ({
  daily,
  isDarkMode,
  isPhone,
  reducedMotion,
  tokens = resolveChartTokens(isDarkMode),
}: {
  readonly daily: readonly TransactionalDailyBucket[];
  readonly isDarkMode: boolean;
  readonly isPhone: boolean;
  readonly reducedMotion: boolean;
  readonly tokens?: TransactionalChartTokens;
}) => {
  const labels = daily.map((point) => formatShortUtcDay(point.date));

  const failedData = daily.map((point) => ({
    itemStyle: {
      borderRadius: point.hardBounced > 0 ? [0, 0, 0, 0] : [3, 3, 0, 0],
      color: tokens.danger,
    },
    value: point.failed,
  }));

  const hardBouncedData = daily.map((point) => ({
    itemStyle: {
      borderRadius: [3, 3, 0, 0],
      color: tokens.warn,
    },
    value: point.hardBounced,
  }));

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
        data: failedData,
        emphasis: {
          focus: "none",
          itemStyle: { opacity: 1 },
        },
        itemStyle: { color: tokens.danger },
        name: "Failed",
        stack: "issues",
        type: "bar",
      },
      {
        barCategoryGap: "38%",
        barMaxWidth: BAR_MAX_WIDTH,
        data: hardBouncedData,
        emphasis: {
          focus: "none",
          itemStyle: { opacity: 1 },
        },
        itemStyle: { color: tokens.warn },
        name: "Hard bounced",
        stack: "issues",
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
        const point = index === null ? undefined : daily[index];

        return point === undefined
          ? ""
          : formatIssuesTooltipHtml(point, tokens);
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

/**
 * Interactive Kumo + ECharts v6 daily transactional send volume bar chart with
 * haloed dashed 7-day rolling average, hover tooltip on desktop, and tap
 * readout bar on phones.
 */
export const DailySendVolumeCanvas = ({
  daily,
}: {
  readonly daily: readonly TransactionalDailyBucket[];
}) => {
  const isDarkMode = useIsDarkMode();
  const isPhone = useMediaQuery(MAX_BELOW_SM_QUERY, false);
  const reducedMotion = useReducedMotion();

  const { activeIndex, onEvents, setChartRef } = useAxisPointerSelection(
    daily,
    isPhone
  );

  const activePoint = daily[activeIndex];

  const options = useMemo(
    () =>
      buildDailySendVolumeOption({
        daily,
        isDarkMode,
        isPhone,
        reducedMotion,
      }),
    [daily, isDarkMode, isPhone, reducedMotion]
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
              Sent{" "}
              <strong className="font-semibold text-kumo-strong">
                {formatCount(activePoint.sent)}
              </strong>
            </span>
            <span>
              Accepted{" "}
              <strong className="font-semibold text-kumo-strong">
                {formatCount(activePoint.delivered)}
              </strong>
            </span>
            <span>
              7d avg{" "}
              <strong className="font-semibold text-kumo-strong">
                {formatRollingAverage(activePoint.rollingAverage7d)}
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
          data-testid="transactional-volume-canvas-fallback"
        />
      )}
    </div>
  );
};

/**
 * Interactive Kumo + ECharts v6 stacked bar chart for daily transactional
 * delivery issues (`Failed` and `Hard bounced`) on an integer Y-axis.
 */
export const DeliveryIssuesCanvas = ({
  daily,
}: {
  readonly daily: readonly TransactionalDailyBucket[];
}) => {
  const isDarkMode = useIsDarkMode();
  const isPhone = useMediaQuery(MAX_BELOW_SM_QUERY, false);
  const reducedMotion = useReducedMotion();

  const { activeIndex, onEvents, setChartRef } = useAxisPointerSelection(
    daily,
    isPhone
  );

  const activePoint = daily[activeIndex];

  const options = useMemo(
    () =>
      buildDeliveryIssuesOption({
        daily,
        isDarkMode,
        isPhone,
        reducedMotion,
      }),
    [daily, isDarkMode, isPhone, reducedMotion]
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
              Failed{" "}
              <strong className="font-semibold text-kumo-strong">
                {formatCount(activePoint.failed)}
              </strong>
            </span>
            <span>
              Hard bounced{" "}
              <strong className="font-semibold text-kumo-strong">
                {formatCount(activePoint.hardBounced)}
              </strong>
            </span>
          </span>
        </div>
      ) : null}

      {canvasReady ? (
        // WARNING: Kumo's Chart ResizeObserver effect runs with [] deps, so keying by theme guarantees it re-binds when ECharts re-initializes on dark-mode toggle.
        <Chart
          echarts={echarts}
          height={ISSUES_CHART_HEIGHT}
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
          className="h-47 w-full rounded-lg bg-kumo-recessed"
          data-testid="transactional-issues-canvas-fallback"
        />
      )}
    </div>
  );
};
