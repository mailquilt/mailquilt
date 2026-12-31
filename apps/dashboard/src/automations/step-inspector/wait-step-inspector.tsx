import { Input } from "@cloudflare/kumo";
import { isValidIsoDate, MAX_WAIT_DURATION_BY_UNIT } from "@repo/domain";
import type { AutomationId, AutomationStep, Organization } from "@repo/domain";
import { DateTime, Option, Predicate } from "effect";
import { useEffect, useId, useMemo, useState } from "react";

import { LabeledSelect } from "../../audience/labeled-select.tsx";
import {
  clockIn,
  dayIn,
  momentOf,
  typedTime,
  viewerZone,
  zonesOn,
} from "../../campaigns/schedule-time.ts";
import { readOrgStorage, writeOrgStorage } from "../../layout/org-storage.ts";
import type { SearchablePickerOption } from "../../layout/searchable-picker.tsx";
import {
  INPUT_CLASS,
  InspectorSearchableField,
  RadioOptionCard,
  SELECT_CLASS,
} from "./shared.tsx";

const WAIT_UNITS = [
  { label: "Minutes", value: "minutes" },
  { label: "Hours", value: "hours" },
  { label: "Days", value: "days" },
] as const;

const WAIT_UNIT_ITEMS: Record<"days" | "hours" | "minutes", string> = {
  days: "Days",
  hours: "Hours",
  minutes: "Minutes",
};

const isWaitUnit = (value: string): value is "days" | "hours" | "minutes" =>
  value === "minutes" || value === "hours" || value === "days";

const validateDuration = (raw: string, unit: "days" | "hours" | "minutes") => {
  const maxAmount = MAX_WAIT_DURATION_BY_UNIT[unit];
  const trimmed = raw.trim();
  const parsed = Number(trimmed);

  if (
    trimmed === "" ||
    !Number.isInteger(parsed) ||
    parsed < 1 ||
    parsed > maxAmount
  ) {
    return {
      error: `Enter a whole number between 1 and ${maxAmount}.`,
      ok: false as const,
    };
  }

  return { amount: parsed, ok: true as const };
};

type WaitSchedule = Extract<
  AutomationStep,
  { readonly kind: "wait" }
>["schedule"];

const waitSchedulesMatch = (left: WaitSchedule, right: WaitSchedule) => {
  if (left.kind !== right.kind) {
    return false;
  }

  if (left.kind === "duration" && right.kind === "duration") {
    return left.amount === right.amount && left.unit === right.unit;
  }

  if (left.kind === "until" && right.kind === "until") {
    return (
      DateTime.toEpochMillis(left.until) === DateTime.toEpochMillis(right.until)
    );
  }

  return false;
};

export const WaitStepInspectorBody = ({
  automationId,
  onChange,
  onValidationErrorChange,
  organizationId,
  readOnly,
  step,
  syncRevision = 0,
}: {
  readonly automationId: AutomationId;
  readonly onChange: (
    next: Extract<AutomationStep, { readonly kind: "wait" }>
  ) => void;
  readonly onValidationErrorChange: (message: string | null) => void;
  readonly organizationId: Organization["id"];
  readonly readOnly: boolean;
  readonly step: Extract<AutomationStep, { readonly kind: "wait" }>;
  readonly syncRevision?: number;
}) => {
  const modeGroupName = useId();
  const amountId = useId();
  const amountLabelId = useId();
  const dateId = useId();
  const dateLabelId = useId();
  const timeId = useId();
  const timeLabelId = useId();
  const durationErrorId = useId();
  const untilErrorId = useId();
  const defaultZone = viewerZone();
  const stepZoneSuffix = `${automationId}:${step.id}`;

  const readPreferredZone = () => {
    const saved = readOrgStorage(
      organizationId,
      "mailquilt-wait-until-tz:",
      stepZoneSuffix
    );

    if (saved !== null && Option.isSome(DateTime.zoneMakeNamed(saved))) {
      return saved;
    }

    return defaultZone;
  };

  const persistZone = (nextZone: string) => {
    writeOrgStorage(
      organizationId,
      "mailquilt-wait-until-tz:",
      nextZone,
      stepZoneSuffix
    );
  };

  const [syncedRevision, setSyncedRevision] = useState(syncRevision);

  const [syncedSchedule, setSyncedSchedule] = useState<WaitSchedule>(
    step.schedule
  );

  const [durationText, setDurationText] = useState(
    step.schedule.kind === "duration" ? String(step.schedule.amount) : "3"
  );

  const [durationUnit, setDurationUnit] = useState<
    "days" | "hours" | "minutes"
  >(step.schedule.kind === "duration" ? step.schedule.unit : "days");

  const [durationError, setDurationError] = useState<string | undefined>();
  const [untilError, setUntilError] = useState<string | undefined>();

  const [untilZone, setUntilZone] = useState(readPreferredZone);

  const [untilDay, setUntilDay] = useState(() => {
    const initial =
      step.schedule.kind === "until"
        ? step.schedule.until
        : DateTime.addDuration(DateTime.nowUnsafe(), "1 days");

    return dayIn(initial, untilZone);
  });

  const [untilTime, setUntilTime] = useState(() => {
    const initial =
      step.schedule.kind === "until"
        ? step.schedule.until
        : DateTime.addDuration(DateTime.nowUnsafe(), "1 days");

    return clockIn(initial, untilZone);
  });

  if (
    syncedRevision !== syncRevision ||
    !waitSchedulesMatch(syncedSchedule, step.schedule)
  ) {
    setSyncedRevision(syncRevision);
    setSyncedSchedule(step.schedule);
    setDurationError(undefined);
    setUntilError(undefined);

    if (step.schedule.kind === "duration") {
      setDurationText(String(step.schedule.amount));
      setDurationUnit(step.schedule.unit);
    } else {
      setUntilDay(dayIn(step.schedule.until, untilZone));
      setUntilTime(clockIn(step.schedule.until, untilZone));
    }
  }

  const commitSchedule = (nextSchedule: WaitSchedule) => {
    setSyncedSchedule(nextSchedule);
    onChange({
      ...step,
      schedule: nextSchedule,
    });
  };

  useEffect(() => {
    if (step.schedule.kind === "duration") {
      onValidationErrorChange(durationError ?? null);
    } else {
      onValidationErrorChange(untilError ?? null);
    }
  }, [durationError, onValidationErrorChange, step.schedule.kind, untilError]);

  const fallbackDate = useMemo(
    () => DateTime.toDateUtc(DateTime.makeUnsafe("2026-01-01T12:00:00Z")),
    []
  );

  const zones = useMemo(() => {
    const safeDate = isValidIsoDate(untilDay)
      ? new Date(`${untilDay}T12:00:00Z`)
      : fallbackDate;

    return zonesOn(Number.isNaN(safeDate.getTime()) ? fallbackDate : safeDate);
  }, [fallbackDate, untilDay]);

  const zoneOptions = useMemo<readonly SearchablePickerOption[]>(
    () =>
      zones.map((z) => ({
        detail: z.name,
        id: z.id,
        label: `${z.city} (${z.offset})`,
        searchText: `${z.city} ${z.name} ${z.id} ${z.offset}`,
      })),
    [zones]
  );

  const updateUntilSchedule = (
    nextDay: string,
    nextTime: string,
    nextZone: string
  ) => {
    if (!isValidIsoDate(nextDay)) {
      setUntilError("Enter a valid date as YYYY-MM-DD.");

      return;
    }

    const normalizedTime = typedTime(nextTime);

    if (normalizedTime === undefined) {
      setUntilError("Enter a valid 24-hour time such as 09:00.");

      return;
    }

    const resolved = momentOf(nextDay, normalizedTime, nextZone);

    if (Option.isNone(resolved)) {
      setUntilError("Enter a valid date and time for this time zone.");

      return;
    }

    setUntilError(undefined);
    commitSchedule({
      kind: "until",
      until: resolved.value.at,
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-base font-medium text-kumo-strong">
          Wait mode
        </legend>
        <div className="flex flex-col gap-2">
          <RadioOptionCard
            checked={step.schedule.kind === "duration"}
            description="Pause for a number of minutes, hours, or days."
            disabled={readOnly}
            groupName={modeGroupName}
            label="For a duration"
            onSelect={() => {
              setDurationText("3");
              setDurationUnit("days");
              setDurationError(undefined);
              setUntilError(undefined);
              commitSchedule({ amount: 3, kind: "duration", unit: "days" });
            }}
          />
          <RadioOptionCard
            checked={step.schedule.kind === "until"}
            description="Hold until a chosen date and time in an IANA time zone."
            disabled={readOnly}
            groupName={modeGroupName}
            label="Until a date and time"
            onSelect={() => {
              const target = DateTime.addDuration(
                DateTime.nowUnsafe(),
                "1 days"
              );

              setDurationError(undefined);
              setUntilError(undefined);
              setUntilDay(dayIn(target, untilZone));
              setUntilTime(clockIn(target, untilZone));
              commitSchedule({ kind: "until", until: target });
            }}
          />
        </div>
      </fieldset>

      {step.schedule.kind === "duration" ? (
        <div className="flex flex-col gap-1.5">
          <label
            className="text-base font-medium text-kumo-strong"
            htmlFor={amountId}
            id={amountLabelId}
          >
            Duration
          </label>
          <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-2">
            <Input
              aria-describedby={
                durationError === undefined ? undefined : durationErrorId
              }
              aria-invalid={durationError !== undefined || undefined}
              aria-labelledby={amountLabelId}
              className={`${INPUT_CLASS} tabular-nums ${durationError === undefined ? "" : "!ring-kumo-danger"}`}
              disabled={readOnly}
              id={amountId}
              max={MAX_WAIT_DURATION_BY_UNIT[durationUnit]}
              min={1}
              onChange={(event) => {
                const raw = event.target.value;
                setDurationText(raw);

                const checked = validateDuration(raw, durationUnit);

                if (!checked.ok) {
                  setDurationError(checked.error);

                  return;
                }

                setDurationError(undefined);
                commitSchedule({
                  amount: checked.amount,
                  kind: "duration",
                  unit: durationUnit,
                });
              }}
              type="number"
              value={durationText}
            />
            <LabeledSelect
              aria-label="Duration unit"
              className={SELECT_CLASS}
              disabled={readOnly}
              items={WAIT_UNIT_ITEMS}
              onValueChange={(value) => {
                if (Predicate.isString(value) && isWaitUnit(value)) {
                  setDurationUnit(value);

                  const checked = validateDuration(durationText, value);

                  if (!checked.ok) {
                    setDurationError(checked.error);

                    return;
                  }

                  setDurationError(undefined);
                  commitSchedule({
                    amount: checked.amount,
                    kind: "duration",
                    unit: value,
                  });
                }
              }}
              value={durationUnit}
            >
              {WAIT_UNITS.map((unit) => (
                <LabeledSelect.Option key={unit.value} value={unit.value}>
                  {unit.label}
                </LabeledSelect.Option>
              ))}
            </LabeledSelect>
          </div>
          {durationError === undefined ? (
            <p className="text-xs text-kumo-subtle">
              If the automation is paused, elapsed waits run once resumed.
            </p>
          ) : (
            <p
              className="text-xs text-kumo-danger"
              id={durationErrorId}
              role="alert"
            >
              {durationError}
            </p>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label
                className="text-base font-medium text-kumo-strong"
                htmlFor={dateId}
                id={dateLabelId}
              >
                Date
              </label>
              <Input
                aria-describedby={
                  untilError === undefined ? undefined : untilErrorId
                }
                aria-invalid={untilError !== undefined || undefined}
                aria-labelledby={dateLabelId}
                className={`${INPUT_CLASS} ${untilError === undefined ? "" : "!ring-kumo-danger"}`}
                disabled={readOnly}
                id={dateId}
                onChange={(event) => {
                  const nextDay = event.target.value;
                  setUntilDay(nextDay);
                  updateUntilSchedule(nextDay, untilTime, untilZone);
                }}
                type="date"
                value={untilDay}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label
                className="text-base font-medium text-kumo-strong"
                htmlFor={timeId}
                id={timeLabelId}
              >
                Time (24-hour)
              </label>
              <Input
                aria-describedby={
                  untilError === undefined ? undefined : untilErrorId
                }
                aria-invalid={untilError !== undefined || undefined}
                aria-labelledby={timeLabelId}
                className={`${INPUT_CLASS} ${untilError === undefined ? "" : "!ring-kumo-danger"}`}
                disabled={readOnly}
                id={timeId}
                onChange={(event) => {
                  const nextTime = event.target.value;
                  setUntilTime(nextTime);
                  updateUntilSchedule(untilDay, nextTime, untilZone);
                }}
                placeholder="09:00"
                value={untilTime}
              />
            </div>
          </div>

          {untilError === undefined ? null : (
            <p
              className="text-xs text-kumo-danger"
              id={untilErrorId}
              role="alert"
            >
              {untilError}
            </p>
          )}

          <InspectorSearchableField
            disabled={readOnly}
            emptyMessage="No time zones match."
            itemPlural="time zones"
            itemSingular="time zone"
            label="Time zone"
            onSelect={(value) => {
              setUntilZone(value);
              persistZone(value);
              updateUntilSchedule(untilDay, untilTime, value);
            }}
            options={zoneOptions}
            placeholder="Choose a time zone"
            searchPlaceholder="Search city or time zone…"
            value={untilZone}
          />

          <p className="text-xs text-kumo-subtle">
            If this date and time has already passed when a contact reaches this
            step, Mailquilt skips the wait and continues immediately. Your time
            zone choice is saved in this browser.
          </p>
        </div>
      )}
    </div>
  );
};
