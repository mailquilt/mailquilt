import { Effect, Option, Schema } from "effect";
import { describe, expect, it } from "vitest";

import {
  addCalendarDays,
  calendarDaysBetweenInclusive,
  IanaTimeZoneSchema,
  isValidIanaTimeZone,
  resolveGrowthAnalyticsRange,
  UtcDateStringSchema,
} from "./growth-analytics.ts";

describe("growth analytics range & timezone schemas", () => {
  it("validates Gregorian YYYY-MM-DD calendar dates and rejects impossible dates", () => {
    const decodeDate = Schema.decodeUnknownOption(UtcDateStringSchema);

    expect({
      badFormat: Option.isNone(decodeDate("2026-3-4")),
      badMonth: Option.isNone(decodeDate("2026-13-01")),
      garbage: Option.isNone(decodeDate("not-a-date")),
      impossibleLeap: Option.isNone(decodeDate("2026-02-29")),
      leapDay: Option.getOrUndefined(decodeDate("2024-02-29")),
      valid: Option.getOrUndefined(decodeDate("2026-03-04")),
    }).toStrictEqual({
      badFormat: true,
      badMonth: true,
      garbage: true,
      impossibleLeap: true,
      leapDay: "2024-02-29",
      valid: "2026-03-04",
    });
  });

  it("validates IANA time zones safely and rejects invalid or unsafe strings", () => {
    const decodeTz = Schema.decodeUnknownOption(IanaTimeZoneSchema);

    const invalidCases = [
      "",
      "Mars/Olympus_Mons",
      "+05:30",
      "UTC'; DROP TABLE contacts;--",
      "UTC\nAmerica/New_York",
      "A/B/C/D",
    ];

    expect({
      accepted: [
        Option.getOrUndefined(decodeTz("UTC")),
        Option.getOrUndefined(decodeTz("Asia/Kolkata")),
        Option.getOrUndefined(decodeTz("America/New_York")),
        Option.getOrUndefined(decodeTz("America/Argentina/Buenos_Aires")),
      ],
      rejectedPredicates: invalidCases.map((value) =>
        isValidIanaTimeZone(value)
      ),
      rejectedSchemas: invalidCases.map((value) =>
        Option.isNone(decodeTz(value))
      ),
    }).toStrictEqual({
      accepted: [
        "UTC",
        "Asia/Kolkata",
        "America/New_York",
        "America/Argentina/Buenos_Aires",
      ],
      rejectedPredicates: [false, false, false, false, false, false],
      rejectedSchemas: [true, true, true, true, true, true],
    });
  });

  it("resolves rolling days windows in UTC and non-UTC time zones", () => {
    const now = new Date("2026-03-10T20:00:00.000Z");

    const utcDefault = Effect.runSync(resolveGrowthAnalyticsRange({}, now));

    const kolkata7 = Effect.runSync(
      resolveGrowthAnalyticsRange({ days: "7", tz: "Asia/Kolkata" }, now)
    );

    expect({
      kolkata7: {
        endIso: kolkata7.endExclusiveInstantUtc.toISOString(),
        from: kolkata7.from,
        isHistorical: kolkata7.isHistorical,
        startIso: kolkata7.startInstantUtc.toISOString(),
        timeZone: kolkata7.timeZone,
        to: kolkata7.to,
        windowDays: kolkata7.windowDays,
      },
      utcDefault: {
        endIso: utcDefault.endExclusiveInstantUtc.toISOString(),
        from: utcDefault.from,
        isHistorical: utcDefault.isHistorical,
        startIso: utcDefault.startInstantUtc.toISOString(),
        timeZone: utcDefault.timeZone,
        to: utcDefault.to,
        windowDays: utcDefault.windowDays,
      },
    }).toStrictEqual({
      kolkata7: {
        endIso: "2026-03-11T18:30:00.000Z",
        from: "2026-03-05",
        isHistorical: false,
        startIso: "2026-03-04T18:30:00.000Z",
        timeZone: "Asia/Kolkata",
        to: "2026-03-11",
        windowDays: 7,
      },
      utcDefault: {
        endIso: "2026-03-11T00:00:00.000Z",
        from: "2026-02-09",
        isHistorical: false,
        startIso: "2026-02-09T00:00:00.000Z",
        timeZone: "UTC",
        to: "2026-03-10",
        windowDays: 30,
      },
    });
  });

  it("resolves custom single-day, historical, 365-day, and DST-crossing ranges", () => {
    const now = new Date("2026-04-15T12:00:00.000Z");

    const dstRange = Effect.runSync(
      resolveGrowthAnalyticsRange(
        { from: "2026-03-08", to: "2026-03-08", tz: "America/New_York" },
        now
      )
    );

    const maxSpan = Effect.runSync(
      resolveGrowthAnalyticsRange(
        { from: "2025-04-16", to: "2026-04-15", tz: "UTC" },
        now
      )
    );

    expect({
      addDayCrossMonth: addCalendarDays("2026-03-01", -1),
      dstRange: {
        endIso: dstRange.endExclusiveInstantUtc.toISOString(),
        from: dstRange.from,
        isHistorical: dstRange.isHistorical,
        startIso: dstRange.startInstantUtc.toISOString(),
        to: dstRange.to,
        windowDays: dstRange.windowDays,
      },
      inclusiveSpan: calendarDaysBetweenInclusive("2025-04-16", "2026-04-15"),
      maxSpanDays: maxSpan.windowDays,
      maxSpanHistorical: maxSpan.isHistorical,
    }).toStrictEqual({
      addDayCrossMonth: "2026-02-28",
      dstRange: {
        endIso: "2026-03-09T04:00:00.000Z",
        from: "2026-03-08",
        isHistorical: true,
        startIso: "2026-03-08T05:00:00.000Z",
        to: "2026-03-08",
        windowDays: 1,
      },
      inclusiveSpan: 365,
      maxSpanDays: 365,
      maxSpanHistorical: false,
    });
  });

  it("rejects partial, inverted, >365-day, future, and invalid-timezone ranges", () => {
    const now = new Date("2026-04-15T12:00:00.000Z");

    const cases = [
      { from: "2026-03-01" },
      { to: "2026-03-31" },
      { from: "2026-04-10", to: "2026-04-01" },
      { from: "2025-04-15", to: "2026-04-15" },
      { from: "2026-04-01", to: "2026-04-16" },
      { from: "2026-04-01", to: "2026-04-10", tz: "Mars/Olympus_Mons" },
    ] as const;

    const tags = cases.map(
      (input) =>
        Effect.runSync(Effect.flip(resolveGrowthAnalyticsRange(input, now)))
          ._tag
    );

    expect(tags).toStrictEqual([
      "InvalidGrowthAnalyticsRange",
      "InvalidGrowthAnalyticsRange",
      "InvalidGrowthAnalyticsRange",
      "InvalidGrowthAnalyticsRange",
      "InvalidGrowthAnalyticsRange",
      "InvalidGrowthAnalyticsRange",
    ]);
  });
});
