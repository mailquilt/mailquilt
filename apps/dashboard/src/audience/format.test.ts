import { DateTime } from "effect";
import { describe, expect, it } from "vitest";

import {
  formatCappedCount,
  formatCount,
  formatDateTime,
  formatDay,
  formatRows,
  formatSize,
  WRAP_POINT,
  wrappableAddress,
} from "./format.ts";
import { suppressedMessage } from "./suppressions/addresses.ts";

const shown = (address: string) =>
  wrappableAddress(address).replaceAll(WRAP_POINT, "|");

describe(wrappableAddress, () => {
  it.each([
    ["ada@example.com", "ada@|example.com"],
    ["ada@localhost", "ada@|localhost"],
  ])(
    "lets %s break only after its @ or a dot, keeping the domain's ending whole",
    (address, expected) => {
      expect(shown(address)).toBe(expected);
    }
  );
});

describe(formatSize, () => {
  it.each([
    [0, "0 B"],
    [512, "1 KB"],
    [10 * 1024 * 1024, "10 MB"],
    [10 * 1024 * 1024 + 1, "10.1 MB"],
  ])("formats %i bytes as %s", (bytes, expected) => {
    expect(formatSize(bytes)).toBe(expected);
  });
});

describe(formatCappedCount, () => {
  it("formats uncapped totals normally and appends a plus sign when capped", () => {
    expect(formatCappedCount(1204)).toBe("1,204");
    expect(formatCappedCount(10_000, false)).toBe("10,000");
    expect(formatCappedCount(10_000, true)).toBe("10,000+");
  });

  it("supports non-English dashboard UI locales without changing English defaults", () => {
    const instant = DateTime.makeUnsafe("2025-11-22T09:18:00.000Z");

    expect({
      cappedDe: formatCappedCount(10_000, true, "de"),
      countDe: formatCount(1204, "de"),
      dateTimeDe: formatDateTime(instant, "de"),
      dayDe: formatDay(instant, "de"),
    }).toStrictEqual({
      cappedDe: `${(10_000).toLocaleString("de")}+`,
      countDe: (1204).toLocaleString("de"),
      dateTimeDe: DateTime.toDate(instant).toLocaleString("de", {
        day: "numeric",
        hour: "2-digit",
        hour12: false,
        minute: "2-digit",
        month: "short",
        year: "numeric",
      }),
      dayDe: DateTime.toDate(instant).toLocaleDateString("de", {
        day: "numeric",
        month: "short",
        year: "numeric",
      }),
    });
  });
});

describe(formatRows, () => {
  it("uses singular and plural row counts", () => {
    expect(formatRows(1)).toBe("1 row");
    expect(formatRows(2)).toBe("2 rows");
  });
});

describe(suppressedMessage, () => {
  it("uses singular grammar when one already-suppressed address has no named address", () => {
    expect(suppressedMessage({ added: 0, alreadySuppressed: 1 }).title).toBe(
      "1 address was already suppressed"
    );
    expect(suppressedMessage({ added: 0, alreadySuppressed: 2 }).title).toBe(
      "All 2 were already suppressed"
    );
  });
});
