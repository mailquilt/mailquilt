import { Button, DatePicker, Popover } from "@cloudflare/kumo";
import type { DateRange } from "@cloudflare/kumo";
import { Drawer } from "@cloudflare/kumo/primitives/drawer";
import {
  addCalendarDays,
  calendarDaysBetweenInclusive,
  DEFAULT_GROWTH_ANALYTICS_TIME_ZONE,
  formatCalendarDayInTimeZone,
  isValidIanaTimeZone,
  MAX_GROWTH_ANALYTICS_RANGE_DAYS,
} from "@repo/domain";
import type { IanaTimeZone, UtcDateString } from "@repo/domain";
import { Predicate } from "effect";
import { useId, useMemo, useRef, useState } from "react";

import { LabeledSelect } from "../audience/labeled-select.tsx";
import { useT } from "../i18n/i18n-context.tsx";
import { EN_BASE_CATALOGS, interpolateMessage } from "../i18n/namespaces.ts";
import type { NamespaceTranslator } from "../i18n/namespaces.ts";
import {
  CalendarIcon,
  CaretUpDownIcon,
  CheckIcon,
  XIcon,
} from "../icons/icons.tsx";
import { DESKTOP, isReachableFocusTarget } from "./dialog-helpers.ts";
import { useMediaQuery } from "./virtual-list.tsx";

const EN_DASH = "\u2013";
const CUSTOM_PRESET_VALUE = "__custom__";
const SHEET_MOTION = "mq-sheet-motion";

/** Built-in quick range preset identifiers shared across analytics screens. */
export type DateRangePresetId =
  | "today"
  | "yesterday"
  | "last-7d"
  | "last-30d"
  | "last-90d"
  | "mtd"
  | "qtd";

type DateRangePresetMessageKey =
  | "layoutDateRangePresetLast30d"
  | "layoutDateRangePresetLast7d"
  | "layoutDateRangePresetLast90d"
  | "layoutDateRangePresetMtd"
  | "layoutDateRangePresetQtd"
  | "layoutDateRangePresetToday"
  | "layoutDateRangePresetYesterday";

const DATE_RANGE_PRESET_KEYS: readonly {
  readonly id: DateRangePresetId;
  readonly labelKey: DateRangePresetMessageKey;
}[] = [
  { id: "today", labelKey: "layoutDateRangePresetToday" },
  { id: "yesterday", labelKey: "layoutDateRangePresetYesterday" },
  { id: "last-7d", labelKey: "layoutDateRangePresetLast7d" },
  { id: "last-30d", labelKey: "layoutDateRangePresetLast30d" },
  { id: "last-90d", labelKey: "layoutDateRangePresetLast90d" },
  { id: "mtd", labelKey: "layoutDateRangePresetMtd" },
  { id: "qtd", labelKey: "layoutDateRangePresetQtd" },
];

const isPresetId = (value: string): value is DateRangePresetId =>
  DATE_RANGE_PRESET_KEYS.some((preset) => preset.id === value);

/** Resolved inclusive calendar range and optional matched preset emitted on Apply. */
export interface DateRangeSelection {
  readonly from: UtcDateString;
  readonly preset?: DateRangePresetId | undefined;
  readonly to: UtcDateString;
}

/** Detects the browser's current IANA time zone with a safe fallback to `"UTC"`. */
export const detectViewerTimeZone = () => {
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;

    if (Predicate.isString(resolved) && isValidIanaTimeZone(resolved)) {
      return resolved;
    }
  } catch {
    return DEFAULT_GROWTH_ANALYTICS_TIME_ZONE;
  }

  return DEFAULT_GROWTH_ANALYTICS_TIME_ZONE;
};

/** Returns today's calendar day (`YYYY-MM-DD`) in the given IANA time zone. */
export const currentCalendarDayInTimeZone = (timeZone: IanaTimeZone) =>
  formatCalendarDayInTimeZone(new Date(), timeZone);

/** Formats a short timezone label (for example `IST`, `EDT`, `UTC`) for compact summaries. */
export const formatTimeZoneShort = (
  timeZone: IanaTimeZone,
  at: Date = new Date()
) => {
  if (timeZone === "UTC") {
    return "UTC";
  }

  try {
    const shortName = new Intl.DateTimeFormat(undefined, {
      timeZone,
      timeZoneName: "short",
    })
      .formatToParts(at)
      .find((part) => part.type === "timeZoneName")
      ?.value.trim();

    if (shortName !== undefined && shortName.length > 0) {
      return shortName;
    }
  } catch {
    return timeZone;
  }

  return timeZone;
};

const parseIsoDayParts = (isoDay: UtcDateString) => {
  const [yearStr, monthStr, dayStr] = isoDay.split("-");

  return {
    day: Number(dayStr),
    month: Number(monthStr),
    year: Number(yearStr),
  };
};

const toCalendarDate = (isoDay: UtcDateString) => {
  const { day, month, year } = parseIsoDayParts(isoDay);

  return new Date(year, month - 1, day);
};

const fromCalendarDate = (date: Date) => {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
};

const monthStartOf = (isoDay: UtcDateString) => {
  const { month, year } = parseIsoDayParts(isoDay);

  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-01`;
};

const quarterStartOf = (isoDay: UtcDateString) => {
  const { month, year } = parseIsoDayParts(isoDay);
  const quarterMonth = Math.floor((month - 1) / 3) * 3 + 1;

  return `${String(year).padStart(4, "0")}-${String(quarterMonth).padStart(2, "0")}-01`;
};

/** Computes the exact inclusive `[from, to]` calendar dates for a preset relative to `today`. */
export const resolvePresetRange = (
  preset: DateRangePresetId,
  today: UtcDateString
) => {
  switch (preset) {
    case "today": {
      return { from: today, to: today };
    }

    case "yesterday": {
      const yesterday = addCalendarDays(today, -1);

      return { from: yesterday, to: yesterday };
    }

    case "last-7d": {
      return { from: addCalendarDays(today, -6), to: today };
    }

    case "last-30d": {
      return { from: addCalendarDays(today, -29), to: today };
    }

    case "last-90d": {
      return { from: addCalendarDays(today, -89), to: today };
    }

    case "mtd": {
      return { from: monthStartOf(today), to: today };
    }

    case "qtd": {
      return { from: quarterStartOf(today), to: today };
    }

    default: {
      return { from: addCalendarDays(today, -29), to: today };
    }
  }
};

/** Matches an inclusive `[from, to]` range against the canonical presets relative to `today`. */
export const matchDateRangePreset = (
  from: UtcDateString,
  to: UtcDateString,
  today: UtcDateString
) => {
  for (const preset of DATE_RANGE_PRESET_KEYS) {
    const resolved = resolvePresetRange(preset.id, today);

    if (resolved.from === from && resolved.to === to) {
      return preset.id;
    }
  }
};

const formatUtcDate = (
  isoDay: UtcDateString,
  options: Intl.DateTimeFormatOptions
) => {
  const parsed = new Date(`${isoDay}T00:00:00Z`);

  if (Number.isNaN(parsed.getTime())) {
    return isoDay;
  }

  return new Intl.DateTimeFormat("en-US", {
    ...options,
    timeZone: "UTC",
  }).format(parsed);
};

/**
 * Formats an inclusive calendar range for triggers and summaries:
 * - Same day: `Mar 4, 2026`
 * - Same year: `Mar 4 – Mar 26, 2026`
 * - Across years: `Dec 18, 2025 – Mar 4, 2026`
 */
export const formatCalendarDateRange = (
  from: UtcDateString,
  to: UtcDateString
) => {
  if (from === to) {
    return formatUtcDate(from, {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  }

  const sameYear = from.slice(0, 4) === to.slice(0, 4);

  if (sameYear) {
    const startLabel = formatUtcDate(from, { day: "numeric", month: "short" });

    const endLabel = formatUtcDate(to, {
      day: "numeric",
      month: "short",
      year: "numeric",
    });

    return `${startLabel} ${EN_DASH} ${endLabel}`;
  }

  const startLabel = formatUtcDate(from, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  const endLabel = formatUtcDate(to, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  return `${startLabel} ${EN_DASH} ${endLabel}`;
};

const presetLabelFor = (
  preset: DateRangePresetId,
  t?: NamespaceTranslator<"homeAuth">
) => {
  const key =
    DATE_RANGE_PRESET_KEYS.find((item) => item.id === preset)?.labelKey ??
    "layoutDateRangePresetLast30d";

  return t ? t(key) : EN_BASE_CATALOGS.homeAuth[key];
};

/** Computes the compact trigger button label (preset name when active, formatted span when custom). */
export const formatDateRangeTriggerLabel = ({
  from,
  preset,
  t,
  to,
  today,
}: {
  readonly from: UtcDateString;
  readonly preset?: DateRangePresetId | undefined;
  readonly t?: NamespaceTranslator<"homeAuth">;
  readonly to: UtcDateString;
  readonly today: UtcDateString;
}) => {
  const resolvedPreset = preset ?? matchDateRangePreset(from, to, today);

  if (resolvedPreset !== undefined) {
    return presetLabelFor(resolvedPreset, t);
  }

  return formatCalendarDateRange(from, to);
};

/** Computes the quiet footer summary line (e.g. `Mar 1 – Mar 31, 2026 (31 days, IST)`). */
export const formatDateRangeSummary = ({
  from,
  maxDays = MAX_GROWTH_ANALYTICS_RANGE_DAYS,
  t,
  timeZoneShort,
  to,
}: {
  readonly from: UtcDateString | undefined;
  readonly maxDays?: number;
  readonly t?: NamespaceTranslator<"homeAuth">;
  readonly timeZoneShort: string;
  readonly to: UtcDateString | undefined;
}) => {
  if (from === undefined) {
    return t
      ? t("layoutDateRangeSelectRange", { timeZone: timeZoneShort })
      : interpolateMessage(
          EN_BASE_CATALOGS.homeAuth.layoutDateRangeSelectRange,
          {
            timeZone: timeZoneShort,
          }
        );
  }

  if (to === undefined) {
    return t
      ? t("layoutDateRangeSelectEnd", { timeZone: timeZoneShort })
      : interpolateMessage(EN_BASE_CATALOGS.homeAuth.layoutDateRangeSelectEnd, {
          timeZone: timeZoneShort,
        });
  }

  const span = calendarDaysBetweenInclusive(from, to);

  if (span > maxDays) {
    return t
      ? t("layoutDateRangeExceeded", { maxDays })
      : interpolateMessage(EN_BASE_CATALOGS.homeAuth.layoutDateRangeExceeded, {
          maxDays,
        });
  }

  const range = formatCalendarDateRange(from, to);
  const summaryParams = { count: span, range, timeZone: timeZoneShort };

  if (span === 1) {
    return t
      ? t("layoutDateRangeSummaryOne", summaryParams)
      : interpolateMessage(
          EN_BASE_CATALOGS.homeAuth.layoutDateRangeSummaryOne,
          summaryParams
        );
  }

  return t
    ? t("layoutDateRangeSummaryMany", summaryParams)
    : interpolateMessage(
        EN_BASE_CATALOGS.homeAuth.layoutDateRangeSummaryMany,
        summaryParams
      );
};

/**
 * Computes the next range selection when a calendar day is clicked, resetting
 * to a fresh start date whenever both `from` and `to` are already selected
 * (since `react-day-picker@9.13.2` ignores `resetOnSelect`).
 */
export const nextCalendarDraftRange = ({
  current,
  maxDays = MAX_GROWTH_ANALYTICS_RANGE_DAYS,
  nextRange,
  selectedDay,
}: {
  readonly current: DateRange | undefined;
  readonly maxDays?: number;
  readonly nextRange: DateRange | undefined;
  readonly selectedDay: Date;
}) => {
  if (current?.from !== undefined && current.to !== undefined) {
    return { from: selectedDay, to: undefined };
  }

  if (current?.from !== undefined && current.to === undefined) {
    const start = selectedDay < current.from ? selectedDay : current.from;
    const end = selectedDay < current.from ? current.from : selectedDay;

    const span = calendarDaysBetweenInclusive(
      fromCalendarDate(start),
      fromCalendarDate(end)
    );

    if (span > maxDays) {
      return { from: selectedDay, to: undefined };
    }

    return { from: start, to: end };
  }

  return nextRange;
};

const resolveFinalFocus = (target: HTMLElement | null) =>
  isReachableFocusTarget(target)
    ? target
    : document.querySelector<HTMLElement>("#main");

export interface DateRangePickerProps {
  readonly align?: "start" | "center" | "end";
  readonly disabled?: boolean;
  readonly from: UtcDateString;
  readonly label?: string;
  readonly maxDays?: number;
  readonly onApply: (selection: DateRangeSelection) => void;
  readonly preset?: DateRangePresetId | undefined;
  readonly timeZone: IanaTimeZone;
  readonly to: UtcDateString;
  readonly today?: UtcDateString | undefined;
  readonly triggerClassName?: string;
}

/**
 * Reusable Kumo-based date range picker with a desktop presets rail + single
 * calendar popover (`>= 40rem`) and a phone swipeable bottom sheet (`< 40rem`).
 */
export const DateRangePicker = ({
  align = "end",
  disabled = false,
  from,
  label,
  maxDays = MAX_GROWTH_ANALYTICS_RANGE_DAYS,
  onApply,
  preset,
  timeZone,
  to,
  today: todayOverride,
  triggerClassName,
}: DateRangePickerProps) => {
  const tCommon = useT("common");
  const t = useT("homeAuth");
  const resolvedLabel = label ?? t("layoutDateRangeLabel");
  const isDesktop = useMediaQuery(DESKTOP, true);
  const labelId = useId();
  const valueId = useId();
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const presets = useMemo(
    () =>
      DATE_RANGE_PRESET_KEYS.map((item) => ({
        id: item.id,
        label: t(item.labelKey),
      })),
    [t]
  );

  const phonePresetItems = useMemo<Record<string, string>>(
    () => ({
      [CUSTOM_PRESET_VALUE]: t("layoutDateRangeCustom"),
      "last-30d": t("layoutDateRangePresetLast30d"),
      "last-7d": t("layoutDateRangePresetLast7d"),
      "last-90d": t("layoutDateRangePresetLast90d"),
      mtd: t("layoutDateRangePresetMtd"),
      qtd: t("layoutDateRangePresetQtd"),
      today: t("layoutDateRangePresetToday"),
      yesterday: t("layoutDateRangePresetYesterday"),
    }),
    [t]
  );

  const today = useMemo(
    () => todayOverride ?? currentCalendarDayInTimeZone(timeZone),
    [timeZone, todayOverride]
  );

  const todayDate = toCalendarDate(today);
  const timeZoneShort = formatTimeZoneShort(timeZone);

  const [open, setOpen] = useState(false);

  const [draftRange, setDraftRange] = useState<DateRange | undefined>(() => ({
    from: toCalendarDate(from),
    to: toCalendarDate(to),
  }));

  const [draftPreset, setDraftPreset] = useState<DateRangePresetId | undefined>(
    () => preset ?? matchDateRangePreset(from, to, today)
  );

  const [displayMonth, setDisplayMonth] = useState<Date>(() =>
    toCalendarDate(to)
  );

  const syncDraftFromProps = () => {
    setDraftRange({
      from: toCalendarDate(from),
      to: toCalendarDate(to),
    });
    setDraftPreset(preset ?? matchDateRangePreset(from, to, today));
    setDisplayMonth(toCalendarDate(to));
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      syncDraftFromProps();
    }

    setOpen(nextOpen);
  };

  const handleSelectPreset = (nextPreset: DateRangePresetId) => {
    const resolved = resolvePresetRange(nextPreset, today);

    setDraftPreset(nextPreset);
    setDraftRange({
      from: toCalendarDate(resolved.from),
      to: toCalendarDate(resolved.to),
    });
    setDisplayMonth(toCalendarDate(resolved.to));
  };

  const handleCalendarChange = (
    nextRange: DateRange | undefined,
    selectedDay: Date
  ) => {
    const updated = nextCalendarDraftRange({
      current: draftRange,
      maxDays,
      nextRange,
      selectedDay,
    });

    setDraftRange(updated);

    if (updated?.from !== undefined && updated.to !== undefined) {
      setDraftPreset(
        matchDateRangePreset(
          fromCalendarDate(updated.from),
          fromCalendarDate(updated.to),
          today
        )
      );
    } else {
      setDraftPreset(undefined);
    }
  };

  const draftFromIso =
    draftRange?.from === undefined
      ? undefined
      : fromCalendarDate(draftRange.from);

  const draftToIso =
    draftRange?.to === undefined ? undefined : fromCalendarDate(draftRange.to);

  const draftSpan =
    draftFromIso !== undefined && draftToIso !== undefined
      ? calendarDaysBetweenInclusive(draftFromIso, draftToIso)
      : 0;

  const canApply =
    draftFromIso !== undefined &&
    draftToIso !== undefined &&
    draftFromIso <= draftToIso &&
    draftToIso <= today &&
    draftSpan >= 1 &&
    draftSpan <= maxDays;

  const summaryText = formatDateRangeSummary({
    from: draftFromIso,
    maxDays,
    t,
    timeZoneShort,
    to: draftToIso,
  });

  const handleCancel = () => {
    setOpen(false);
  };

  const handleApply = () => {
    if (!(canApply && draftFromIso !== undefined && draftToIso !== undefined)) {
      return;
    }

    const appliedPreset =
      draftPreset ?? matchDateRangePreset(draftFromIso, draftToIso, today);

    onApply({
      from: draftFromIso,
      preset: appliedPreset,
      to: draftToIso,
    });
    setOpen(false);
  };

  const triggerLabel = formatDateRangeTriggerLabel({
    from,
    preset,
    t,
    to,
    today,
  });

  const triggerClasses = [
    "mq-picker-button inline-flex h-9 w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-lg bg-kumo-control px-3 text-base text-kumo-strong ring ring-kumo-line hover:bg-kumo-tint disabled:cursor-not-allowed disabled:opacity-50 max-sm:h-11 max-sm:w-full max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg",
    triggerClassName ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  const triggerContent = (
    <>
      <span className="sr-only" id={labelId}>
        {resolvedLabel}
      </span>
      <span className="flex min-w-0 items-center gap-2">
        <CalendarIcon
          aria-hidden="true"
          className="size-4 shrink-0 text-kumo-subtle"
        />
        <span className="min-w-0 truncate" id={valueId}>
          {triggerLabel}
        </span>
      </span>
      <CaretUpDownIcon
        aria-hidden="true"
        className="size-4 shrink-0 text-kumo-subtle"
      />
    </>
  );

  const calendar = (
    <DatePicker
      animate={false}
      className="rounded-none bg-transparent max-sm:[--cell-size:--spacing(9)] max-sm:[--cell-width:--spacing(10)]"
      disabled={{ after: todayDate }}
      endMonth={todayDate}
      max={maxDays - 1}
      min={0}
      mode="range"
      month={displayMonth}
      numberOfMonths={1}
      onChange={handleCalendarChange}
      onMonthChange={setDisplayMonth}
      selected={draftRange}
      today={todayDate}
    />
  );

  if (isDesktop) {
    return (
      <Popover onOpenChange={handleOpenChange} open={open}>
        <Popover.Trigger
          render={
            <button
              aria-labelledby={`${labelId} ${valueId}`}
              className={triggerClasses}
              disabled={disabled}
              ref={triggerRef}
              type="button"
            >
              {triggerContent}
            </button>
          }
        />
        <Popover.Portal>
          <Popover.Positioner align={align} side="bottom" sideOffset={6}>
            <Popover.Popup
              aria-label={resolvedLabel}
              className="flex max-h-[min(32rem,var(--available-height))] w-[428px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden p-0 ease-out-strong motion-reduce:data-ending-style:scale-100 motion-reduce:data-starting-style:scale-100"
              finalFocus={() => resolveFinalFocus(triggerRef.current)}
            >
              <div className="min-h-0 flex-1 overflow-y-auto">
                <div className="flex">
                  <fieldset
                    aria-label={t("layoutDateRangeQuickRanges")}
                    className="m-0 flex w-[152px] shrink-0 flex-col gap-0.5 border-0 border-r border-kumo-hairline p-2"
                  >
                    {presets.map((item) => {
                      const active = draftPreset === item.id;

                      return (
                        <button
                          aria-pressed={active}
                          className={[
                            "flex min-h-8 w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-sm",
                            active
                              ? "bg-kumo-tint font-medium text-kumo-strong ring-1 ring-kumo-line ring-inset"
                              : "text-kumo-default hover:bg-kumo-tint hover:text-kumo-strong",
                          ].join(" ")}
                          key={item.id}
                          onClick={() => handleSelectPreset(item.id)}
                          type="button"
                        >
                          <span className="truncate">{item.label}</span>
                          {active ? (
                            <CheckIcon
                              aria-hidden="true"
                              className="size-3.5 shrink-0 text-kumo-strong"
                            />
                          ) : null}
                        </button>
                      );
                    })}
                  </fieldset>

                  <div className="flex flex-1 justify-center p-3">
                    {calendar}
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center justify-between gap-3 border-t border-kumo-hairline bg-kumo-base px-3 py-2.5">
                <span
                  className="min-w-0 truncate text-xs text-kumo-subtle tabular-nums"
                  title={summaryText}
                >
                  {summaryText}
                </span>
                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    onClick={handleCancel}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    {tCommon("cancel")}
                  </Button>
                  <Button
                    disabled={!canApply}
                    onClick={handleApply}
                    size="sm"
                    type="button"
                    variant="primary"
                  >
                    {t("layoutDateRangeApply")}
                  </Button>
                </div>
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover>
    );
  }

  return (
    <>
      <button
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-labelledby={`${labelId} ${valueId}`}
        className={triggerClasses}
        disabled={disabled}
        onClick={() => handleOpenChange(true)}
        ref={triggerRef}
        type="button"
      >
        {triggerContent}
      </button>

      <Drawer.Root
        onOpenChange={handleOpenChange}
        open={open}
        swipeDirection="down"
      >
        <Drawer.Portal>
          <Drawer.Backdrop
            className={`fixed inset-0 z-60 bg-(--mq-scrim) transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0 ${SHEET_MOTION}`}
          />
          <Drawer.Viewport className="fixed inset-0 z-61 flex items-end">
            <Drawer.Popup
              className={`mq-sheet-popup flex max-h-[calc(100svh-3rem)] w-full [transform:translate3d(0,var(--drawer-swipe-movement-y,0px),0)] flex-col overflow-hidden rounded-t-2xl bg-kumo-base shadow-sheet outline-none data-[ending-style]:[transform:translate3d(0,100%,0)] data-[starting-style]:[transform:translate3d(0,100%,0)] ${SHEET_MOTION}`}
              finalFocus={() => resolveFinalFocus(triggerRef.current)}
            >
              <span
                aria-hidden="true"
                className="mx-auto mt-2 block h-1 w-9 shrink-0 rounded-full bg-kumo-line"
              />
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-kumo-hairline px-4 pt-2 pb-3">
                <Drawer.Title className="font-display text-display-sm font-semibold text-kumo-strong">
                  {resolvedLabel}
                </Drawer.Title>
                <Drawer.Close
                  render={
                    <Button
                      aria-label={t("layoutDateRangeCloseAria")}
                      className="size-8 shrink-0 justify-center px-0 max-sm:size-10"
                      variant="ghost"
                    />
                  }
                >
                  <XIcon aria-hidden="true" className="size-4" />
                </Drawer.Close>
              </div>

              <div className="flex min-h-0 flex-col gap-4 overflow-y-auto px-4 py-4">
                <LabeledSelect
                  className="w-full"
                  items={phonePresetItems}
                  label={t("layoutDateRangeQuickRange")}
                  onValueChange={(value) => {
                    if (Predicate.isString(value) && isPresetId(value)) {
                      handleSelectPreset(value);
                    }
                  }}
                  touchTall
                  value={draftPreset ?? CUSTOM_PRESET_VALUE}
                >
                  {presets.map((item) => (
                    <LabeledSelect.Option key={item.id} value={item.id}>
                      {item.label}
                    </LabeledSelect.Option>
                  ))}
                  <LabeledSelect.Option disabled value={CUSTOM_PRESET_VALUE}>
                    {t("layoutDateRangeCustom")}
                  </LabeledSelect.Option>
                </LabeledSelect>

                <div className="flex justify-center">{calendar}</div>
              </div>

              <div className="flex shrink-0 flex-col gap-3 border-t border-kumo-hairline bg-kumo-base px-4 pt-3 pb-sheet-bottom">
                <span className="text-center text-xs text-kumo-subtle tabular-nums">
                  {summaryText}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    className="max-sm:h-11 max-sm:flex-1 max-sm:justify-center max-sm:text-base pointer-coarse:h-11"
                    onClick={handleCancel}
                    type="button"
                    variant="secondary"
                  >
                    {tCommon("cancel")}
                  </Button>
                  <Button
                    className="max-sm:h-11 max-sm:flex-1 max-sm:justify-center max-sm:text-base pointer-coarse:h-11"
                    disabled={!canApply}
                    onClick={handleApply}
                    type="button"
                    variant="primary"
                  >
                    {t("layoutDateRangeApply")}
                  </Button>
                </div>
              </div>
            </Drawer.Popup>
          </Drawer.Viewport>
        </Drawer.Portal>
      </Drawer.Root>
    </>
  );
};
