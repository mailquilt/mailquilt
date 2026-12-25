import { DateTime, Option } from "effect";
import { describe, expect, it } from "vitest";

import {
  cityOf,
  clockIn,
  momentOf,
  typedTime,
  viewerClock,
  zoneMatches,
  zoneOf,
} from "./schedule-time.ts";

describe("schedule-time DST and timezone helpers", () => {
  it("detects spring-forward skipped DST hours and advances to the valid wall time", () => {
    const skipped = Option.getOrThrow(
      momentOf("2026-03-08", "02:30", "America/New_York")
    );

    expect({
      clock: clockIn(skipped.at, "America/New_York"),
      repeated: skipped.repeated,
      skipped: skipped.skipped,
    }).toStrictEqual({
      clock: "3:30",
      repeated: false,
      skipped: true,
    });
  });

  it("detects fall-back repeated DST hours and normal wall times", () => {
    const repeated = Option.getOrThrow(
      momentOf("2026-11-01", "01:30", "America/New_York")
    );

    const normal = Option.getOrThrow(
      momentOf("2026-06-15", "09:30", "America/New_York")
    );

    expect({
      normalRepeated: normal.repeated,
      normalSkipped: normal.skipped,
      repeatedIso: DateTime.formatIso(repeated.at),
      repeatedRepeated: repeated.repeated,
      repeatedSkipped: repeated.skipped,
    }).toStrictEqual({
      normalRepeated: false,
      normalSkipped: false,
      repeatedIso: "2026-11-01T05:30:00.000Z",
      repeatedRepeated: true,
      repeatedSkipped: false,
    });
  });

  it.each([
    { expected: "09:00", input: "9:00" },
    { expected: "09:00", input: "0900" },
    { expected: "09:00", input: "900" },
    { expected: "00:00", input: " 0:00 " },
    { expected: "23:59", input: "23:59" },
    { expected: undefined, input: "24:00" },
    { expected: undefined, input: "12:60" },
    { expected: undefined, input: "-1:00" },
    { expected: undefined, input: "" },
    { expected: undefined, input: "noon" },
  ])("parses typedTime($input) -> $expected", ({ expected, input }) => {
    expect(typedTime(input)).toBe(expected);
  });

  it("formats viewerClock across viewer-zone, same-day, and midnight-crossing instants", () => {
    const viewerZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

    const farZone =
      viewerZone === "Pacific/Kiritimati"
        ? "Pacific/Pago_Pago"
        : "Pacific/Kiritimati";

    const midnightInstant = DateTime.makeUnsafe("2026-12-01T12:00:00.000Z");
    const sameZoneResult = viewerClock(midnightInstant, viewerZone);
    const farZoneResult = viewerClock(midnightInstant, farZone);

    expect({
      farHasDateChange: farZoneResult?.includes(" on ") ?? false,
      sameZoneResult,
    }).toStrictEqual({
      farHasDateChange: true,
      sameZoneResult: undefined,
    });
  });

  it("maps renamed legacy IANA cities and normalizes Unicode minus signs in zoneMatches", () => {
    const ny = zoneOf("America/New_York", new Date("2026-01-15T12:00:00.000Z"));

    const kolkata = zoneOf(
      "Asia/Calcutta",
      new Date("2026-01-15T12:00:00.000Z")
    );

    expect({
      calcutta: cityOf("Asia/Calcutta"),
      kiev: cityOf("Europe/Kiev"),
      matchesAsciiMinus: zoneMatches(ny, "GMT-5"),
      matchesCalcutta: zoneMatches(kolkata, "calcutta"),
      matchesKolkata: zoneMatches(kolkata, "kolkata"),
      matchesOther: zoneMatches(ny, "tokyo"),
      matchesUnicodeMinus: zoneMatches(ny, "GMT−5"),
      newYork: cityOf("America/New_York"),
      nyHasMinus: ny.offset.includes("−"),
      saigon: cityOf("Asia/Saigon"),
      stJohns: cityOf("America/St_Johns"),
    }).toStrictEqual({
      calcutta: "Kolkata",
      kiev: "Kyiv",
      matchesAsciiMinus: true,
      matchesCalcutta: true,
      matchesKolkata: true,
      matchesOther: false,
      matchesUnicodeMinus: true,
      newYork: "New York",
      nyHasMinus: true,
      saigon: "Ho Chi Minh City",
      stJohns: "St. John’s",
    });
  });
});
