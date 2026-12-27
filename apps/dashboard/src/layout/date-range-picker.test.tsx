import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DateRangePicker,
  formatCalendarDateRange,
  formatDateRangeSummary,
  formatDateRangeTriggerLabel,
  matchDateRangePreset,
  nextCalendarDraftRange,
  resolvePresetRange,
} from "./date-range-picker.tsx";
import type { DateRangeSelection } from "./date-range-picker.tsx";

describe("date-range-picker pure helpers", () => {
  it("resolves all 7 presets relative to today and matches them cleanly", () => {
    const today = "2026-03-31";

    expect({
      last7d: resolvePresetRange("last-7d", today),
      last30d: resolvePresetRange("last-30d", today),
      last90d: resolvePresetRange("last-90d", today),
      mtd: resolvePresetRange("mtd", today),
      qtd: resolvePresetRange("qtd", today),
      today: resolvePresetRange("today", today),
      yesterday: resolvePresetRange("yesterday", today),
    }).toStrictEqual({
      last7d: { from: "2026-03-25", to: "2026-03-31" },
      last30d: { from: "2026-03-02", to: "2026-03-31" },
      last90d: { from: "2026-01-01", to: "2026-03-31" },
      mtd: { from: "2026-03-01", to: "2026-03-31" },
      qtd: { from: "2026-01-01", to: "2026-03-31" },
      today: { from: "2026-03-31", to: "2026-03-31" },
      yesterday: { from: "2026-03-30", to: "2026-03-30" },
    });

    expect({
      custom: matchDateRangePreset("2026-03-04", "2026-03-26", today),
      mtd: matchDateRangePreset("2026-03-01", "2026-03-31", today),
      yesterday: matchDateRangePreset("2026-03-30", "2026-03-30", today),
    }).toStrictEqual({
      custom: undefined,
      mtd: "mtd",
      yesterday: "yesterday",
    });
  });

  it("formats same-day, same-year, cross-year trigger labels and quiet summaries", () => {
    expect({
      crossYear: formatCalendarDateRange("2025-12-18", "2026-03-04"),
      sameDay: formatCalendarDateRange("2026-03-04", "2026-03-04"),
      sameYear: formatCalendarDateRange("2026-03-04", "2026-03-26"),
    }).toStrictEqual({
      crossYear: "Dec 18, 2025 \u2013 Mar 4, 2026",
      sameDay: "Mar 4, 2026",
      sameYear: "Mar 4 \u2013 Mar 26, 2026",
    });

    expect({
      customTrigger: formatDateRangeTriggerLabel({
        from: "2026-03-04",
        to: "2026-03-26",
        today: "2026-03-31",
      }),
      incompleteSummary: formatDateRangeSummary({
        from: "2026-03-04",
        timeZoneShort: "IST",
        to: undefined,
      }),
      overMaxSummary: formatDateRangeSummary({
        from: "2025-01-01",
        maxDays: 365,
        timeZoneShort: "UTC",
        to: "2026-01-01",
      }),
      presetTrigger: formatDateRangeTriggerLabel({
        from: "2026-03-02",
        preset: "last-30d",
        to: "2026-03-31",
        today: "2026-03-31",
      }),
      singleDaySummary: formatDateRangeSummary({
        from: "2026-03-31",
        timeZoneShort: "UTC",
        to: "2026-03-31",
      }),
      validSummary: formatDateRangeSummary({
        from: "2026-03-01",
        timeZoneShort: "IST",
        to: "2026-03-31",
      }),
    }).toStrictEqual({
      customTrigger: "Mar 4 \u2013 Mar 26, 2026",
      incompleteSummary: "Select an end date (IST)",
      overMaxSummary: "Range cannot exceed 365 days",
      presetTrigger: "Last 30 days",
      singleDaySummary: "Mar 31, 2026 (1 day, UTC)",
      validSummary: "Mar 1 \u2013 Mar 31, 2026 (31 days, IST)",
    });
  });

  it("resets to a fresh start date when clicking a day while both from and to are already set", () => {
    const existing = {
      from: new Date(2026, 2, 2),
      to: new Date(2026, 2, 31),
    };

    const firstClick = nextCalendarDraftRange({
      current: existing,
      nextRange: { from: new Date(2026, 2, 2), to: new Date(2026, 2, 10) },
      selectedDay: new Date(2026, 2, 10),
    });

    expect(firstClick).toStrictEqual({
      from: new Date(2026, 2, 10),
      to: undefined,
    });

    const secondClickEarlier = nextCalendarDraftRange({
      current: firstClick,
      nextRange: undefined,
      selectedDay: new Date(2026, 2, 4),
    });

    expect(secondClickEarlier).toStrictEqual({
      from: new Date(2026, 2, 4),
      to: new Date(2026, 2, 10),
    });

    const overMaxClick = nextCalendarDraftRange({
      current: { from: new Date(2026, 2, 10), to: undefined },
      maxDays: 365,
      nextRange: undefined,
      selectedDay: new Date(2024, 0, 1),
    });

    expect(overMaxClick).toStrictEqual({
      from: new Date(2024, 0, 1),
      to: undefined,
    });
  });
});

describe(DateRangePicker, () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("opens desktop popover, switches presets, picks a fresh custom range, disables Apply while incomplete, and emits on Apply", async () => {
    const applied: DateRangeSelection[] = [];

    render(
      <DateRangePicker
        from="2026-03-02"
        onApply={(next) => applied.push(next)}
        preset="last-30d"
        timeZone="UTC"
        to="2026-03-31"
        today="2026-03-31"
      />
    );

    const trigger = screen.getByRole("button", { name: /Date range/u });

    fireEvent.click(trigger);

    const mtdButton = await screen.findByRole("button", {
      name: "Month to date",
    });

    fireEvent.click(mtdButton);

    const mtdSummaryVisible =
      screen.queryByText("Mar 1 \u2013 Mar 31, 2026 (31 days, UTC)") !== null;

    const mtdPressed = mtdButton.getAttribute("aria-pressed");

    const day4 = screen.getByRole("button", { name: /March 4th, 2026/u });
    fireEvent.click(day4);

    const applyButton = screen.getByRole("button", { name: "Apply" });
    const disabledWhileIncomplete = applyButton.hasAttribute("disabled");

    const incompleteSummaryVisible =
      screen.queryByText("Select an end date (UTC)") !== null;

    const day26 = screen.getByRole("button", { name: /March 26th, 2026/u });
    fireEvent.click(day26);

    const enabledOnceComplete = !applyButton.hasAttribute("disabled");

    const completeSummaryVisible =
      screen.queryByText("Mar 4 \u2013 Mar 26, 2026 (23 days, UTC)") !== null;

    fireEvent.click(applyButton);

    expect({
      applied,
      completeSummaryVisible,
      disabledWhileIncomplete,
      enabledOnceComplete,
      incompleteSummaryVisible,
      mtdPressed,
      mtdSummaryVisible,
      triggerHasLast30: trigger.textContent.includes("Last 30 days"),
    }).toStrictEqual({
      applied: [
        {
          from: "2026-03-04",
          preset: undefined,
          to: "2026-03-26",
        },
      ],
      completeSummaryVisible: true,
      disabledWhileIncomplete: true,
      enabledOnceComplete: true,
      incompleteSummaryVisible: true,
      mtdPressed: "true",
      mtdSummaryVisible: true,
      triggerHasLast30: true,
    });
  });

  it("discards draft edits on Cancel without calling onApply", async () => {
    const onApply = vi.fn<(selection: DateRangeSelection) => void>();

    render(
      <DateRangePicker
        from="2026-03-02"
        onApply={onApply}
        preset="last-30d"
        timeZone="UTC"
        to="2026-03-31"
        today="2026-03-31"
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Date range/u }));
    fireEvent.click(await screen.findByRole("button", { name: "Last 7 days" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onApply).not.toHaveBeenCalled();
  });
});
