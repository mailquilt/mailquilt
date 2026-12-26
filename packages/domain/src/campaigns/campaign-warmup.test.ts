import { Schema } from "effect";
import { describe, expect, it } from "vitest";

import {
  buildWarmupDayBatchPlan,
  CampaignWarmupRamp,
  CampaignWarmupRampInput,
  effectiveWarmupSampleSize,
  formatWarmupRampSchedule,
  parseCustomWarmupLimits,
  resolveWarmupRamp,
  WARMUP_RAMP_PRESETS,
  warmupCurrentDayLimitFor,
  warmupDayMaxBatch,
} from "./campaign-warmup.ts";

const decodeRamp = Schema.decodeUnknownSync(CampaignWarmupRamp);
const decodeRampInput = Schema.decodeUnknownSync(CampaignWarmupRampInput);

describe("CampaignWarmupRamp schemas and helpers", () => {
  it("accepts named presets with omitted or matching dailyLimits and defaults intervalHours to 24", () => {
    const standard = decodeRampInput({ preset: "standard" });

    expect(resolveWarmupRamp(standard)).toStrictEqual(
      new CampaignWarmupRamp({
        dailyLimits: [500, 2000, 10_000],
        intervalHours: 24,
        preset: "standard",
      })
    );

    const conservative = decodeRampInput({
      dailyLimits: [...WARMUP_RAMP_PRESETS.conservative],
      intervalHours: 12,
      preset: "conservative",
    });

    expect(resolveWarmupRamp(conservative)).toStrictEqual(
      new CampaignWarmupRamp({
        dailyLimits: [250, 1000, 3000, 10_000],
        intervalHours: 12,
        preset: "conservative",
      })
    );

    const aggressive = decodeRampInput({
      intervalHours: 48,
      preset: "aggressive",
    });

    expect(resolveWarmupRamp(aggressive)).toStrictEqual(
      new CampaignWarmupRamp({
        dailyLimits: [1000, 5000, 25_000],
        intervalHours: 48,
        preset: "aggressive",
      })
    );
  });

  it("rejects mismatched preset limits, missing custom limits, and decreasing steps", () => {
    expect(() =>
      decodeRampInput({ dailyLimits: [100, 200], preset: "standard" })
    ).toThrow(/Provide daily limits/u);
    expect(() => decodeRampInput({ preset: "custom" })).toThrow(
      /Provide daily limits/u
    );
    expect(() =>
      decodeRampInput({ dailyLimits: [500, 200], preset: "custom" })
    ).toThrow(/stay the same or increase/u);
  });

  it("rejects out-of-range caps, >14 steps, and out-of-range intervals", () => {
    expect(() =>
      decodeRampInput({ dailyLimits: [49, 100], preset: "custom" })
    ).toThrow(/at least 50/u);
    expect(() =>
      decodeRampInput({ dailyLimits: [500_001], preset: "custom" })
    ).toThrow(/at most 500,000/u);
    expect(() =>
      decodeRampInput({
        dailyLimits: Array.from({ length: 15 }, (_, index) => (index + 1) * 50),
        preset: "custom",
      })
    ).toThrow(/at most 14/u);
    expect(() =>
      decodeRampInput({
        dailyLimits: [50, 100],
        intervalHours: 11,
        preset: "custom",
      })
    ).toThrow(/at least 12 hours/u);
    expect(() =>
      decodeRampInput({
        dailyLimits: [50, 100],
        intervalHours: 49,
        preset: "custom",
      })
    ).toThrow(/at most 48 hours/u);
  });

  it("decodes stored CampaignWarmupRamp and resolves current day limits", () => {
    const stored = decodeRamp({
      dailyLimits: [50, 50, 200],
      intervalHours: 24,
      preset: "custom",
    });

    expect(stored.dailyLimits).toStrictEqual([50, 50, 200]);
    expect(warmupCurrentDayLimitFor(stored, null)).toBeNull();
    expect(warmupCurrentDayLimitFor(stored, 1)).toBe(50);
    expect(warmupCurrentDayLimitFor(stored, 3)).toBe(200);
    expect(warmupCurrentDayLimitFor(stored, 4)).toBeNull();
  });

  it("builds non-overlapping day-aligned batch plans without Sample-first", () => {
    const plainPlan = buildWarmupDayBatchPlan([50, 120, 300], 100, 0);

    expect(plainPlan).toStrictEqual({
      days: [
        {
          day: 1,
          maxBatch: 0,
          nonSampleEndOrdinal: 50,
          nonSampleStartBatch: 0,
          nonSampleStartOrdinal: 1,
        },
        {
          day: 2,
          maxBatch: 2,
          nonSampleEndOrdinal: 170,
          nonSampleStartBatch: 1,
          nonSampleStartOrdinal: 51,
        },
        {
          day: 3,
          maxBatch: 5,
          nonSampleEndOrdinal: 470,
          nonSampleStartBatch: 3,
          nonSampleStartOrdinal: 171,
        },
      ],
      sampleBatches: 0,
      totalCappedNonSampleRecipients: 470,
      uncappedStartBatch: 6,
    });

    expect([
      warmupDayMaxBatch({ dailyLimits: [50, 120, 300] }, 1, 100, 0),
      warmupDayMaxBatch({ dailyLimits: [50, 120, 300] }, 2, 100, 0),
      warmupDayMaxBatch({ dailyLimits: [50, 120, 300] }, 3, 100, 0),
      warmupDayMaxBatch({ dailyLimits: [50, 120, 300] }, 4, 100, 0),
    ]).toStrictEqual([0, 2, 5, null]);
  });

  it("aligns Sample-first batches cleanly inside Day 1", () => {
    const sampleFillsDay1 = buildWarmupDayBatchPlan([250, 1000], 100, 250);

    expect(sampleFillsDay1.sampleBatches).toBe(3);
    expect(sampleFillsDay1.days[0]).toStrictEqual({
      day: 1,
      maxBatch: 2,
      nonSampleEndOrdinal: null,
      nonSampleStartBatch: 3,
      nonSampleStartOrdinal: null,
    });
    expect(sampleFillsDay1.days[1]).toStrictEqual({
      day: 2,
      maxBatch: 12,
      nonSampleEndOrdinal: 1000,
      nonSampleStartBatch: 3,
      nonSampleStartOrdinal: 1,
    });

    const samplePartialDay1 = buildWarmupDayBatchPlan([500, 2000], 100, 150);

    expect(samplePartialDay1.days[0]).toStrictEqual({
      day: 1,
      maxBatch: 5,
      nonSampleEndOrdinal: 350,
      nonSampleStartBatch: 2,
      nonSampleStartOrdinal: 1,
    });
    expect(samplePartialDay1.days[1]).toStrictEqual({
      day: 2,
      maxBatch: 25,
      nonSampleEndOrdinal: 2350,
      nonSampleStartBatch: 6,
      nonSampleStartOrdinal: 351,
    });
  });

  it("clamps effective Sample-first size to Day 1 cap when both are enabled", () => {
    expect(effectiveWarmupSampleSize(null, { dailyLimits: [250] })).toBeNull();
    expect(effectiveWarmupSampleSize(1000, null)).toBe(1000);
    expect(effectiveWarmupSampleSize(1000, { dailyLimits: [250, 1000] })).toBe(
      250
    );
    expect(effectiveWarmupSampleSize(200, { dailyLimits: [500, 2000] })).toBe(
      200
    );
  });

  it("parses custom warm-up limit strings", () => {
    expect(parseCustomWarmupLimits("500, 2000, 10000")).toStrictEqual({
      limits: [500, 2000, 10_000],
      ok: true,
    });
    expect(parseCustomWarmupLimits("500, 200").ok).toBeFalsy();
    expect(parseCustomWarmupLimits("abc").ok).toBeFalsy();
    expect(parseCustomWarmupLimits("25").ok).toBeFalsy();
  });

  it("formats plain-English warm-up schedules", () => {
    expect(formatWarmupRampSchedule([500, 2000, 10_000])).toBe(
      "Day 1: 500, Day 2: 2,000, Day 3: 10,000, Day 4+: remaining"
    );
    expect(formatWarmupRampSchedule([500, 2000, 10_000], 300)).toBe(
      "Day 1: 300"
    );
    expect(formatWarmupRampSchedule([500, 2000, 10_000], 1500)).toBe(
      "Day 1: 500, Day 2: 1,000"
    );
    expect(formatWarmupRampSchedule([500, 2000, 10_000], 15_000)).toBe(
      "Day 1: 500, Day 2: 2,000, Day 3: 10,000, Day 4: 2,500"
    );
  });
});
