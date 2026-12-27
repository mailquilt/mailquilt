import { Button, Input, Switch } from "@cloudflare/kumo";
import {
  formatWarmupRampSchedule,
  parseCustomWarmupLimits,
  WARMUP_RAMP_PRESETS,
} from "@repo/domain";
import type { WarmupRampPreset } from "@repo/domain";
import type { AnyFieldApi } from "@tanstack/react-form";
import { useId } from "react";

import { formatCount } from "../audience/format.ts";
import { useFieldError } from "../forms/field-error.tsx";
import { FormField } from "../forms/form-field.tsx";
import { Radio } from "../layout/radio.tsx";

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
 * limits input, slice interval control, and plain-English schedule preview
 * inside `CampaignForm`.
 */
export const WarmupRampFields = ({
  customLimitsField,
  enabled,
  intervalHoursField,
  onEnabledChange,
  onPresetChange,
  preset,
  recipientCount,
  sampleFirstActive,
}: {
  readonly customLimitsField: AnyFieldApi;
  readonly enabled: boolean;
  readonly intervalHoursField: AnyFieldApi;
  readonly onEnabledChange: (checked: boolean) => void;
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

  const customLimitsRaw = String(customLimitsField.state.value ?? "");
  const previewLimits = resolvePreviewLimits(preset, customLimitsRaw);

  const intervalHoursRaw = String(intervalHoursField.state.value ?? "");
  const parsedIntervalHours = parseWarmupIntervalHours(intervalHoursRaw);

  const { message: intervalErrorMessage, submissions: intervalSubmissions } =
    useFieldError(intervalHoursField);

  const intervalInvalid = intervalErrorMessage !== undefined;

  const day1Cap = previewLimits?.[0];

  const fitsInDay1 =
    day1Cap !== undefined &&
    recipientCount !== undefined &&
    recipientCount > 0 &&
    recipientCount <= day1Cap;

  return (
    <div className="py-4">
      <div className="flex items-start justify-between gap-6">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <label
            className="text-base font-medium text-kumo-strong"
            htmlFor={toggleId}
            id={labelId}
          >
            Progressive warm-up ramp
          </label>
          <span className="text-sm text-kumo-subtle" id={descId}>
            Spread sending across multiple days for newly verified domains or
            migrated lists. Auto-pause guardrails remain active on every day.
          </span>
        </div>
        <div className="shrink-0 pt-0.5">
          <Switch
            aria-describedby={descId}
            aria-labelledby={labelId}
            checked={enabled}
            id={toggleId}
            onCheckedChange={onEnabledChange}
          />
        </div>
      </div>

      {enabled ? (
        <div className="mt-4 flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <span
              className="text-sm font-medium text-kumo-strong"
              id={presetLegendId}
            >
              Warm-up pace
            </span>
            <Radio.Group
              aria-labelledby={presetLegendId}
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
              <Radio.Legend className="sr-only">Warm-up pace</Radio.Legend>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-2.5">
                {PRESET_OPTIONS.map((option) => (
                  <Radio.Item
                    appearance="card"
                    className="rounded-lg border border-kumo-line bg-kumo-base p-3 has-data-checked:border-kumo-brand has-data-checked:bg-kumo-tint max-sm:px-3 max-sm:py-2"
                    description={option.description}
                    key={option.value}
                    label={option.label}
                    value={option.value}
                  />
                ))}
              </div>
            </Radio.Group>
          </div>

          {preset === "custom" ? (
            <FormField
              autoComplete="off"
              className={FIELD}
              description="Comma-separated daily caps (1 to 14 non-decreasing steps, 50 to 500,000 each). Remaining recipients send on the final day."
              field={customLimitsField}
              label="Daily limits"
              placeholder="500, 2000, 10000"
              size="base"
              type="text"
            />
          ) : null}

          <div className="flex flex-col gap-2">
            <label
              className="text-base font-medium text-kumo-default"
              htmlFor={intervalInputId}
              id={intervalLabelId}
            >
              Hours between slices
            </label>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
              <Input
                aria-describedby={intervalHintId}
                aria-invalid={intervalInvalid}
                aria-labelledby={intervalLabelId}
                autoComplete="off"
                className={`${FIELD} tabular-nums sm:w-28 sm:shrink-0${intervalInvalid ? " !ring-kumo-danger" : ""}`}
                id={intervalInputId}
                inputMode="numeric"
                name={intervalHoursField.name}
                onBlur={intervalHoursField.handleBlur}
                onChange={(event) =>
                  intervalHoursField.handleChange(event.target.value)
                }
                placeholder="24"
                size="base"
                type="text"
                value={intervalHoursRaw}
              />
              <fieldset className="m-0 w-full min-w-0 border-0 p-0 sm:w-auto">
                <legend className="sr-only">Quick interval presets</legend>
                <div className="flex w-full items-center gap-2 sm:w-auto">
                  {WARMUP_INTERVAL_PRESETS.map((hours) => {
                    const active = parsedIntervalHours === hours;

                    return (
                      <Button
                        aria-pressed={active}
                        className="w-auto min-w-0 flex-1 justify-center tabular-nums max-sm:h-11 sm:flex-none pointer-coarse:h-11"
                        key={hours}
                        onClick={() =>
                          intervalHoursField.handleChange(String(hours))
                        }
                        size="base"
                        type="button"
                        variant={active ? "primary" : "secondary"}
                      >
                        {hours}h
                      </Button>
                    );
                  })}
                </div>
              </fieldset>
            </div>
            {intervalInvalid ? (
              <p
                className="text-sm leading-snug text-kumo-danger"
                id={intervalHintId}
                key={intervalSubmissions}
                role="alert"
              >
                {intervalErrorMessage}
              </p>
            ) : (
              <p
                className="text-sm leading-snug text-kumo-subtle"
                id={intervalHintId}
              >
                Time to wait before sending the next warm-up slice (12 to 48
                hours; default 24).
              </p>
            )}
          </div>

          {previewLimits === null ? null : (
            <div className="rounded-lg border border-kumo-hairline bg-kumo-recessed px-3.5 py-2.5">
              <div className="text-xs font-medium text-kumo-subtle">
                {parsedIntervalHours === null
                  ? "Schedule preview"
                  : `Schedule preview (${parsedIntervalHours} hours between slices)`}
              </div>
              <p className="mt-1 text-sm text-kumo-strong tabular-nums">
                {formatWarmupRampSchedule(previewLimits, recipientCount)}
              </p>
              {fitsInDay1 && recipientCount !== undefined ? (
                <p className="mt-1 text-xs text-kumo-subtle">
                  All {formatCount(recipientCount)}{" "}
                  {recipientCount === 1 ? "contact fits" : "contacts fit"} in
                  Day 1, so this campaign finishes in a single day without
                  delayed slices.
                </p>
              ) : null}
              {sampleFirstActive ? (
                <p className="mt-1 text-xs text-kumo-subtle">
                  Day 1 starts with your 5% sample, waits 30 minutes, then sends
                  up to Day 1’s cap if bounce and complaint rates stay healthy.
                </p>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
};
