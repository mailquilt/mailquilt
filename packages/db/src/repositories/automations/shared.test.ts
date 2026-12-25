import { assert, describe, it } from "@effect/vitest";

import { compareOrdered, compareScalar } from "./shared.ts";

describe("automation branch ordered comparisons", () => {
  it("compares numeric strings numerically against numbers", () => {
    assert.isTrue(compareOrdered("10", "gt", 2));
    assert.isTrue(compareOrdered("10", "gte", 10));
    assert.isFalse(compareOrdered("2", "gt", 10));
    assert.isTrue(compareOrdered(2, "lt", "10"));
    assert.isTrue(compareOrdered(" 42.5 ", "lte", 42.5));
  });

  it("returns false when comparing non-numeric strings against numbers", () => {
    assert.isFalse(compareOrdered("abc", "gt", 2));
    assert.isFalse(compareOrdered("", "lt", 5));
    assert.isFalse(compareOrdered("   ", "gte", 0));
    assert.isFalse(compareOrdered(10, "gt", "NaN"));
    assert.isFalse(compareOrdered("Infinity", "gt", 10));
    assert.isFalse(compareOrdered(true, "gt", 0));
    assert.isFalse(compareOrdered(false, "lt", true));
  });

  it("compares ISO date strings lexicographically", () => {
    assert.isTrue(compareOrdered("2026-12-25", "gt", "2026-12-01"));
    assert.isTrue(compareOrdered("2026-12-25", "gte", "2026-12-25"));
    assert.isTrue(compareOrdered("2026-01-01", "lt", "2026-12-31"));
    assert.isFalse(compareOrdered("2026-12-25", "lt", "2026-12-01"));
    assert.isTrue(compareScalar("2026-12-25", "lte", "2026-12-25"));
  });
});
