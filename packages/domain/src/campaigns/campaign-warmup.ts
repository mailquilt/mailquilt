import { Schema } from "effect";

/** Built-in progressive daily warm-up presets for new sending domains or migrated lists. */
export const WARMUP_RAMP_PRESETS = {
  aggressive: [1000, 5000, 25_000],
  conservative: [250, 1000, 3000, 10_000],
  standard: [500, 2000, 10_000],
} as const;

const WARMUP_RAMP_MIN_STEPS = 1;

const WARMUP_RAMP_MAX_STEPS = 14;

const WARMUP_RAMP_MIN_DAILY_LIMIT = 50;

const WARMUP_RAMP_MAX_DAILY_LIMIT = 500_000;

const WARMUP_RAMP_DEFAULT_INTERVAL_HOURS = 24;

const WARMUP_RAMP_MIN_INTERVAL_HOURS = 12;

const WARMUP_RAMP_MAX_INTERVAL_HOURS = 48;

/** Warm-up ramp preset identifier. */
export const WarmupRampPresetSchema = Schema.Literals([
  "conservative",
  "standard",
  "aggressive",
  "custom",
]);

export type WarmupRampPreset = typeof WarmupRampPresetSchema.Type;

/** One day's recipient cap in a warm-up ramp (50 to 500,000). */
export const WarmupDailyLimit = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(WARMUP_RAMP_MIN_DAILY_LIMIT, {
    message: `Each daily limit must be at least ${WARMUP_RAMP_MIN_DAILY_LIMIT}.`,
  }),
  Schema.isLessThanOrEqualTo(WARMUP_RAMP_MAX_DAILY_LIMIT, {
    message: `Each daily limit must be at most ${WARMUP_RAMP_MAX_DAILY_LIMIT.toLocaleString("en-US")}.`,
  })
);

const WarmupIntervalHours = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(WARMUP_RAMP_MIN_INTERVAL_HOURS, {
    message: `Warm-up interval must be at least ${WARMUP_RAMP_MIN_INTERVAL_HOURS} hours.`,
  }),
  Schema.isLessThanOrEqualTo(WARMUP_RAMP_MAX_INTERVAL_HOURS, {
    message: `Warm-up interval must be at most ${WARMUP_RAMP_MAX_INTERVAL_HOURS} hours.`,
  })
);

/** 1-indexed warm-up day counter on an active or completed ramping Campaign. */
export const WarmupDay = Schema.Int.check(
  Schema.isGreaterThan(0, { message: "Warm-up day must be at least 1." })
);

const isNonDecreasing = (limits: readonly number[]) => {
  for (let index = 1; index < limits.length; index += 1) {
    const previous = limits[index - 1];
    const current = limits[index];

    if (previous !== undefined && current !== undefined && current < previous) {
      return false;
    }
  }

  return true;
};

const sameLimits = (left: readonly number[], right: readonly number[]) =>
  left.length === right.length &&
  left.every((value, index) => value === right[index]);

const WarmupDailyLimits = Schema.Array(WarmupDailyLimit).check(
  Schema.isMinLength(WARMUP_RAMP_MIN_STEPS, {
    message: `Add at least ${WARMUP_RAMP_MIN_STEPS} daily warm-up step.`,
  }),
  Schema.isMaxLength(WARMUP_RAMP_MAX_STEPS, {
    message: `Use at most ${WARMUP_RAMP_MAX_STEPS} daily warm-up steps.`,
  }),
  Schema.makeFilter(isNonDecreasing, {
    message: "Daily warm-up limits must stay the same or increase each day.",
  })
);

const matchesNamedPreset = (ramp: {
  readonly dailyLimits?: readonly number[] | undefined;
  readonly preset: WarmupRampPreset;
}) => {
  if (ramp.preset === "custom") {
    return ramp.dailyLimits !== undefined;
  }

  if (ramp.dailyLimits === undefined) {
    return true;
  }

  return sameLimits(ramp.dailyLimits, WARMUP_RAMP_PRESETS[ramp.preset]);
};

/**
 * Stored and returned progressive warm-up ramp configuration on a Campaign.
 * Once all capped days complete, Day `dailyLimits.length + 1` sends the
 * remaining audience uncapped.
 */
export class CampaignWarmupRamp extends Schema.Class<CampaignWarmupRamp>(
  "CampaignWarmupRamp"
)(
  Schema.Struct({
    dailyLimits: WarmupDailyLimits,
    intervalHours: WarmupIntervalHours,
    preset: WarmupRampPresetSchema,
  }).check(
    Schema.makeFilter(matchesNamedPreset, {
      message: "Daily limits must match the selected warm-up preset.",
    })
  )
) {}

/**
 * Input schema accepted when creating or updating a Campaign draft with a
 * progressive warm-up ramp. Named presets (`conservative`, `standard`,
 * `aggressive`) may omit `dailyLimits`; `custom` requires `dailyLimits`.
 * `intervalHours` defaults to `24`.
 */
export const CampaignWarmupRampInput = Schema.Struct({
  dailyLimits: Schema.optionalKey(WarmupDailyLimits),
  intervalHours: Schema.optionalKey(WarmupIntervalHours),
  preset: WarmupRampPresetSchema,
}).check(
  Schema.makeFilter(matchesNamedPreset, {
    message:
      "Provide daily limits for custom warm-up ramps, or omit or match the selected preset limits.",
  })
);

/** Normalizes a validated `CampaignWarmupRampInput` into its stored `CampaignWarmupRamp` form. */
export const resolveWarmupRamp = (input: typeof CampaignWarmupRampInput.Type) =>
  new CampaignWarmupRamp({
    dailyLimits:
      input.preset === "custom"
        ? [...(input.dailyLimits ?? [])]
        : [...WARMUP_RAMP_PRESETS[input.preset]],
    intervalHours: input.intervalHours ?? WARMUP_RAMP_DEFAULT_INTERVAL_HOURS,
    preset: input.preset,
  });

/**
 * Returns the daily recipient cap for `warmupDay` (1-indexed), or `null` when
 * no ramp is configured, the Campaign has not started ramping yet, or the ramp
 * has reached its final uncapped day (`warmupDay > dailyLimits.length`).
 */
export const warmupCurrentDayLimitFor = (
  ramp: Pick<CampaignWarmupRamp, "dailyLimits"> | null,
  warmupDay: number | null
) => {
  if (ramp === null || warmupDay === null || warmupDay < 1) {
    return null;
  }

  return ramp.dailyLimits[warmupDay - 1] ?? null;
};

interface WarmupDayBatchSlice {
  readonly day: number;
  readonly maxBatch: number;
  readonly nonSampleEndOrdinal: number | null;
  readonly nonSampleStartBatch: number;
  readonly nonSampleStartOrdinal: number | null;
}

/** Deterministic non-overlapping batch-index layout for a warm-up ramp Campaign. */
export interface WarmupDayBatchPlan {
  readonly days: readonly WarmupDayBatchSlice[];
  readonly sampleBatches: number;
  readonly totalCappedNonSampleRecipients: number;
  readonly uncappedStartBatch: number;
}

/**
 * Computes non-overlapping batch ranges aligned to `dailyLimits` so concurrent
 * batch workers can never overshoot a day's cap or send duplicate recipients.
 * When `sampleSize > 0`, sample recipients occupy batches `0..sampleBatches-1`
 * and count against Day 1's cap (`sampleSize <= dailyLimits[0]`).
 */
export const buildWarmupDayBatchPlan = (
  dailyLimits: readonly number[],
  batchSize: number,
  sampleSize: number
) => {
  const safeBatchSize = Math.max(1, batchSize);
  const effectiveSampleSize = Math.max(0, sampleSize);

  const sampleBatches =
    effectiveSampleSize > 0
      ? Math.ceil(effectiveSampleSize / safeBatchSize)
      : 0;

  let cursorBatch = sampleBatches;
  let cursorOrdinal = 1;
  const days: WarmupDayBatchSlice[] = [];

  for (let index = 0; index < dailyLimits.length; index += 1) {
    const day = index + 1;
    const limit = dailyLimits[index] ?? 0;

    const nonSampleCap =
      index === 0 ? Math.max(0, limit - effectiveSampleSize) : limit;

    if (nonSampleCap === 0) {
      days.push({
        day,
        maxBatch: cursorBatch - 1,
        nonSampleEndOrdinal: null,
        nonSampleStartBatch: cursorBatch,
        nonSampleStartOrdinal: null,
      });
    } else {
      const batchesForDay = Math.ceil(nonSampleCap / safeBatchSize);
      const startOrdinal = cursorOrdinal;
      const endOrdinal = cursorOrdinal + nonSampleCap - 1;
      const startBatch = cursorBatch;
      const maxBatch = startBatch + batchesForDay - 1;

      days.push({
        day,
        maxBatch,
        nonSampleEndOrdinal: endOrdinal,
        nonSampleStartBatch: startBatch,
        nonSampleStartOrdinal: startOrdinal,
      });

      cursorOrdinal = endOrdinal + 1;
      cursorBatch = maxBatch + 1;
    }
  }

  return {
    days,
    sampleBatches,
    totalCappedNonSampleRecipients: cursorOrdinal - 1,
    uncappedStartBatch: cursorBatch,
  } satisfies WarmupDayBatchPlan;
};

/**
 * Inclusive maximum batch index eligible for dispatch on `warmupDay`
 * (1-indexed), or `null` once the ramp reaches its uncapped final phase
 * (`warmupDay > dailyLimits.length`).
 */
export const warmupDayMaxBatch = (
  ramp: Pick<CampaignWarmupRamp, "dailyLimits">,
  warmupDay: number,
  batchSize: number,
  sampleSize: number
) => {
  if (warmupDay < 1 || warmupDay > ramp.dailyLimits.length) {
    return null;
  }

  const plan = buildWarmupDayBatchPlan(ramp.dailyLimits, batchSize, sampleSize);

  return plan.days[warmupDay - 1]?.maxBatch ?? null;
};

/**
 * Computes the effective Sample-first slice size when composed with an optional
 * warm-up ramp, clamping the sample to Day 1's daily limit so Sample-first
 * never overshoots Day 1.
 */
export const effectiveWarmupSampleSize = (
  baseSampleSize: number | null,
  ramp: Pick<CampaignWarmupRamp, "dailyLimits"> | null
) => {
  if (baseSampleSize === null) {
    return null;
  }

  const day1Limit = ramp?.dailyLimits[0];

  if (day1Limit === undefined) {
    return baseSampleSize;
  }

  return Math.min(baseSampleSize, day1Limit);
};

const WHOLE_NUMBER_PATTERN = /^\d+$/u;

/**
 * Parses a comma-separated custom warm-up limit string (e.g. `"500, 2000, 10000"`)
 * into a validated list of daily caps, returning an actionable error message
 * when empty, malformed, out of range, or decreasing.
 */
export const parseCustomWarmupLimits = (raw: string) => {
  const parts = raw
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  if (parts.length < WARMUP_RAMP_MIN_STEPS) {
    return {
      message: "Enter at least one daily limit, such as 500, 2000, 10000.",
      ok: false as const,
    };
  }

  if (parts.length > WARMUP_RAMP_MAX_STEPS) {
    return {
      message: `Use at most ${WARMUP_RAMP_MAX_STEPS} daily warm-up steps.`,
      ok: false as const,
    };
  }

  const limits: number[] = [];

  for (const part of parts) {
    if (!WHOLE_NUMBER_PATTERN.test(part)) {
      return {
        message: "Use whole numbers separated by commas, such as 500, 2000.",
        ok: false as const,
      };
    }

    const value = Number(part);

    if (
      !Number.isSafeInteger(value) ||
      value < WARMUP_RAMP_MIN_DAILY_LIMIT ||
      value > WARMUP_RAMP_MAX_DAILY_LIMIT
    ) {
      return {
        message: `Each daily limit must be between ${WARMUP_RAMP_MIN_DAILY_LIMIT} and ${WARMUP_RAMP_MAX_DAILY_LIMIT.toLocaleString("en-US")}.`,
        ok: false as const,
      };
    }

    const previous = limits.at(-1);

    if (previous !== undefined && value < previous) {
      return {
        message:
          "Daily warm-up limits must stay the same or increase each day.",
        ok: false as const,
      };
    }

    limits.push(value);
  }

  return {
    limits,
    ok: true as const,
  };
};

const formatWarmupCount = (value: number) => value.toLocaleString("en-US");

/**
 * Formats a concise plain-English summary of a warm-up ramp's daily schedule
 * (e.g. `"Day 1: 500, Day 2: 2,000, Day 3: 10,000, Day 4+: remaining"`).
 */
export const formatWarmupRampSchedule = (
  dailyLimits: readonly number[],
  recipientCount?: number
) => {
  const steps: string[] = [];

  if (recipientCount !== undefined && recipientCount > 0) {
    let remaining = recipientCount;

    for (let index = 0; index < dailyLimits.length; index += 1) {
      const limit = dailyLimits[index] ?? 0;
      const daySend = Math.min(remaining, limit);

      steps.push(`Day ${index + 1}: ${formatWarmupCount(daySend)}`);
      remaining -= daySend;

      if (remaining <= 0) {
        return steps.join(", ");
      }
    }

    steps.push(
      `Day ${dailyLimits.length + 1}: ${formatWarmupCount(remaining)}`
    );

    return steps.join(", ");
  }

  for (let index = 0; index < dailyLimits.length; index += 1) {
    const limit = dailyLimits[index] ?? 0;

    steps.push(`Day ${index + 1}: ${formatWarmupCount(limit)}`);
  }

  steps.push(`Day ${dailyLimits.length + 1}+: remaining`);

  return steps.join(", ");
};
