import { Button, Input, Switch } from "@cloudflare/kumo";
import {
  formatWarmupRampSchedule,
  parseCustomWarmupLimits,
  WARMUP_RAMP_PRESETS,
} from "@repo/domain";
import type { WarmupRampPreset } from "@repo/domain";
import { useId } from "react";

import { formatCount } from "../audience/format.ts";
import { CardRadioGroup, Radio } from "../layout/radio.tsx";

const FIELD =
  "w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg";

const WHOLE_NUMBER_PATTERN = /^\d+$/u;
const WARMUP_INTERVAL_MIN_HOURS = 12;
const WARMUP_INTERVAL_MAX_HOURS = 48;
const WARMUP_INTERVAL_PRESETS = [12, 24, 36, 48] as const;

/** Default number of hours between progressive warm-up ramp slices. */
export const WARMUP_INTERVAL_DEFAULT_HOURS = 24;

/** Inline validation message when `warmupIntervalHours` is not a whole integer between 12 and 48. */
export const WARMUP_INTERVAL_ERROR =
  "Enter a whole number between 12 and 48 hours.";

/**
 * Parses a warm-up interval hours string into a whole integer between 12 and
 * 48 inclusive, or `null` when empty, non-integer, or out of range.
 */
export const parseWarmupIntervalHours = (raw: string) => {
  const trimmed = raw.trim();

  if (!WHOLE_NUMBER_PATTERN.test(trimmed)) {
    return null;
  }

  const parsed = Number(trimmed);

  if (
    !Number.isSafeInteger(parsed) ||
    parsed < WARMUP_INTERVAL_MIN_HOURS ||
    parsed > WARMUP_INTERVAL_MAX_HOURS
  ) {
    return null;
  }

  return parsed;
};

const PRESET_OPTIONS: readonly {
  readonly description: string;
  readonly label: string;
  readonly value: WarmupRampPreset;
}[] = [
  {
    description: "250, 1,000, 3,000, 10,000, then remaining",
    label: "Conservative",
    value: "conservative",
  },
  {
    description: "500, 2,000, 10,000, then remaining",
    label: "Standard",
    value: "standard",
  },
  {
    description: "1,000, 5,000, 25,000, then remaining",
    label: "Aggressive",
    value: "aggressive",
  },
  {
    description: "Set 1 to 14 daily caps",
    label: "Custom",
    value: "custom",
  },
];

const resolvePreviewLimits = (
  preset: WarmupRampPreset,
  customLimitsRaw: string
) => {
  if (preset !== "custom") {
    return WARMUP_RAMP_PRESETS[preset];
  }

  const parsed = parseCustomWarmupLimits(customLimitsRaw);

  return parsed.ok ? parsed.limits : null;
};

/**
 * Progressive multi-day warm-up ramp toggle, preset selector, custom daily
 * limits input, slice interval control, and plain-English schedule preview.
 */
export const WarmupRampFields = ({
  customLimits,
  customLimitsError,
  disabled = false,
  disabledReason,
  enabled,
  intervalHours,
  intervalHoursError,
  onCustomLimitsChange,
  onEnabledChange,
  onIntervalHoursChange,
  onPresetChange,
  preset,
  recipientCount,
  sampleFirstActive,
}: {
  readonly customLimits: string;
  readonly customLimitsError?: string | undefined;
  readonly disabled?: boolean | undefined;
  readonly disabledReason?: string | undefined;
  readonly enabled: boolean;
  readonly intervalHours: string;
  readonly intervalHoursError?: string | undefined;
  readonly onCustomLimitsChange: (value: string) => void;
  readonly onEnabledChange: (checked: boolean) => void;
  readonly onIntervalHoursChange: (value: string) => void;
  readonly onPresetChange: (preset: WarmupRampPreset) => void;
  readonly preset: WarmupRampPreset;
  readonly recipientCount: number | undefined;
  readonly sampleFirstActive: boolean;
}) => {
  const toggleId = useId();
  const labelId = useId();
  const descId = useId();
  const presetLegendId = useId();
  const intervalInputId = useId();
  const intervalLabelId = useId();
  const intervalHintId = useId();

  const previewLimits = resolvePreviewLimits(preset, customLimits);
  const parsedIntervalHours = parseWarmupIntervalHours(intervalHours);
  const intervalInvalid = intervalHoursError !== undefined;
  const day1Cap = previewLimits?.[0];

  const fitsInDay1 =
    day1Cap !== undefined &&
    recipientCount !== undefined &&
    recipientCount > 0 &&
    recipientCount <= day1Cap;

  const schedulePreview =
    previewLimits === null
      ? null
      : formatWarmupRampSchedule(previewLimits, recipientCount);

  const schedulePreviewHeading =
    parsedIntervalHours === null
      ? "Schedule preview"
      : `Schedule preview (${parsedIntervalHours} hours between slices)`;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={toggleId}
            id={labelId}
          >
            Progressive warm-up ramp
          </label>
          <p
            className="mt-0.5 text-xs leading-snug text-pretty text-kumo-subtle"
            id={descId}
          >
            {disabled && disabledReason !== undefined
              ? disabledReason
              : "Spread delivery across scheduled batches to build domain reputation."}
          </p>
        </div>
        <Switch
          aria-describedby={descId}
          aria-labelledby={labelId}
          checked={!disabled && enabled}
          disabled={disabled}
          id={toggleId}
          onCheckedChange={onEnabledChange}
        />
      </div>

      {!disabled && enabled ? (
        <div className="flex flex-col gap-3.5 border-l-2 border-kumo-hairline pl-3.5">
          <div className="flex flex-col gap-1.5">
            <p
              className="text-xs font-medium text-kumo-strong"
              id={presetLegendId}
            >
              Warm-up schedule
            </p>
            <CardRadioGroup
              aria-labelledby={presetLegendId}
              className="grid grid-cols-1 gap-2 sm:grid-cols-2"
              name="warmupPreset"
              onValueChange={(value) => {
                if (
                  value === "conservative" ||
                  value === "standard" ||
                  value === "aggressive" ||
                  value === "custom"
                ) {
                  onPresetChange(value);
                }
              }}
              value={preset}
            >
              {PRESET_OPTIONS.map((option) => (
                <Radio.Item
                  description={option.description}
                  key={option.value}
                  label={option.label}
                  value={option.value}
                />
              ))}
            </CardRadioGroup>
          </div>

          {preset === "custom" ? (
            <Input
              aria-invalid={customLimitsError === undefined ? undefined : true}
              className={FIELD}
              description="Comma-separated daily caps (1 to 14 ascending numbers). Remaining recipients go on the final day."
              error={customLimitsError}
              label="Daily limits"
              onChange={(event) => onCustomLimitsChange(event.target.value)}
              placeholder="250, 1000, 3000, 10000"
              type="text"
              value={customLimits}
            />
          ) : null}

          <div className="flex flex-col gap-1.5">
            <label
              className="text-xs font-medium text-kumo-strong"
              htmlFor={intervalInputId}
              id={intervalLabelId}
            >
              Hours between slices
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <div className="w-24">
                <Input
                  aria-describedby={intervalHintId}
                  aria-invalid={intervalInvalid ? true : undefined}
                  aria-labelledby={intervalLabelId}
                  className={FIELD}
                  id={intervalInputId}
                  inputMode="numeric"
                  onChange={(event) =>
                    onIntervalHoursChange(event.target.value)
                  }
                  placeholder="24"
                  type="text"
                  value={intervalHours}
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {WARMUP_INTERVAL_PRESETS.map((hours) => {
                  const selected = parsedIntervalHours === hours;

                  return (
                    <Button
                      aria-pressed={selected}
                      className="h-9 tabular-nums max-sm:h-11"
                      key={hours}
                      onClick={() => onIntervalHoursChange(String(hours))}
                      size="sm"
                      type="button"
                      variant={selected ? "primary" : "secondary"}
                    >
                      {hours}h
                    </Button>
                  );
                })}
              </div>
            </div>
            <p className="text-xs text-kumo-subtle" id={intervalHintId}>
              Choose 12 to 48 hours between slices (default 24 hours).
            </p>
            {intervalHoursError === undefined ? null : (
              <p className="text-xs text-kumo-danger" role="alert">
                {intervalHoursError}
              </p>
            )}
          </div>

          {schedulePreview === null ? null : (
            <div className="flex flex-col gap-1 text-xs leading-relaxed text-kumo-subtle">
              <p className="font-medium text-kumo-strong">
                {schedulePreviewHeading}
              </p>
              <p>{schedulePreview}</p>
              {fitsInDay1 ? (
                <p>
                  This audience ({formatCount(recipientCount)}) fits inside Day
                  1’s {formatCount(day1Cap)}-recipient cap, so it will finish on
                  Day 1.
                </p>
              ) : null}
              {sampleFirstActive ? (
                <p>
                  Sample-first runs before the rest of Day 1 and stays within
                  Day 1’s cap.
                </p>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
};
