import { Combobox, DatePicker, inputVariants, Popover } from "@cloudflare/kumo";
import { Array as Arr, DateTime, Option, Order } from "effect";
import { useId, useMemo, useState } from "react";

import { CalendarIcon } from "../icons/icons.tsx";
import {
  cityOf,
  clockIn,
  dayIn,
  inZone,
  momentOf,
  shortDay,
  viewerClock,
  viewerZone,
  zoneMatches,
  zoneOf,
  zonesOn,
} from "./schedule-time.ts";
import type { Zone } from "./schedule-time.ts";

/** Ensures touch text controls stay >= 16px so iOS Safari does not auto-zoom. */
export const TEXT_SAFARI_WONT_ZOOM_INTO =
  "max-sm:text-lg pointer-coarse:text-lg";

const DAYS_OF_THE_WEEK = [0, 1, 2, 3, 4, 5, 6] as const;

type DayOfWeek = (typeof DAYS_OF_THE_WEEK)[number];

const MONDAY = 1;

interface WeekInfo {
  readonly language: string;
  readonly getWeekInfo?: () => { readonly firstDay: number };
  readonly weekInfo?: { readonly firstDay: number };
}

// WARNING: the week's first day comes from the browser's locale where it says (getWeekInfo, or weekInfo in older Chrome), and is Monday where it doesn't, as in Firefox; Intl counts Sunday as 7, the calendar as 0.
/** First day of the week (0 = Sunday .. 6 = Saturday) for the browser locale. */
export const firstDayOfWeek = () => {
  const locale: WeekInfo = new Intl.Locale(navigator.language);

  const firstDay =
    locale.getWeekInfo?.().firstDay ?? locale.weekInfo?.firstDay ?? MONDAY;

  return DAYS_OF_THE_WEEK[firstDay % DAYS_OF_THE_WEEK.length] ?? MONDAY;
};

const dayOfDate = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** Parses a `YYYY-MM-DD` day string into a local midnight `Date`. */
export const dateOfDay = (day: string) => {
  const [year, month, date] = day.split("-").map(Number);

  return new Date(year ?? 0, (month ?? 1) - 1, date ?? 1);
};

/** Formats `09:00` as `9:00` for human-readable schedule copy. */
export const shownTime = (time: string) => time.replace(/^0(?=\d:)/u, "");

/** Explains a scheduled instant in the viewer's own time zone. */
export const forYou = (at: DateTime.Utc, zone: string) => {
  const yours = viewerClock(at, zone);
  const city = cityOf(viewerZone());

  return yours === undefined
    ? `In ${city}, your time zone.`
    : `That’s ${yours} for you in ${city}.`;
};

/** Plain-English inline error when the chosen day/time has already passed. */
export const pastMessage = (
  day: string,
  time: string,
  zone: string,
  at: DateTime.Utc,
  now: DateTime.Utc
) => {
  if (DateTime.isGreaterThan(at, now)) {
    return "Mailquilt’s server says that time has passed. Check your device’s clock, or choose a later time.";
  }

  if (dayIn(now, zone) !== day) {
    return `That day has passed${inZone(zone)}. Choose a later one.`;
  }

  return zone === viewerZone()
    ? `${shownTime(time)} has passed. It’s ${clockIn(now, zone)} now.`
    : `${shownTime(time)} has passed${inZone(zone)}. It’s ${clockIn(now, zone)} there now.`;
};

/** Resolves a typed day, 24-hour time, and IANA zone into a scheduled instant. */
export const momentNamed = (
  day: string | undefined,
  time: string | undefined,
  zone: string
) =>
  day === undefined || time === undefined
    ? undefined
    : Option.getOrUndefined(
        Option.map(momentOf(day, time, zone), (found) => ({ ...found, time }))
      );

export type ScheduleMoment = ReturnType<typeof momentNamed>;

/** True when `moment` is in the past or was refused by the server as past. */
export const isPastMoment = (
  moment: ScheduleMoment,
  now: DateTime.Utc,
  refusedAsPast: boolean
) =>
  moment !== undefined &&
  (refusedAsPast || !DateTime.isGreaterThan(moment.at, now));

/** Builds a re-announced Kumo `Input` error object keyed by submit attempt. */
export const alertOf = (message: string | undefined, attempt: number) =>
  message === undefined
    ? undefined
    : {
        match: true as const,
        // WARNING: keyed by attempt so a repeated error is a new alert, which screen readers announce again.
        message: (
          <span key={attempt} role="alert">
            {message}
          </span>
        ),
      };

const ZoneValue = ({
  id,
  zone,
}: {
  readonly id?: string;
  readonly zone: Zone;
}) => (
  <span className="flex min-w-0 items-baseline gap-2" id={id}>
    <span className="shrink-0">{zone.city}</span>
    <span className="min-w-0 truncate text-kumo-subtle">
      {zone.name}, {zone.offset}
    </span>
  </span>
);

const ZoneOption = ({ zone }: { readonly zone: Zone }) => (
  <span className="mq-zone-option">
    <span className="flex min-w-0 items-baseline gap-2">
      <span className="shrink-0">{zone.city}</span>
      <span className="min-w-0 truncate text-sm text-kumo-subtle">
        {zone.name}
      </span>
    </span>
    <span className="shrink-0 text-sm text-kumo-subtle tabular-nums">
      {zone.offset}
    </span>
  </span>
);

const startsWithFirst = (zone: Zone, sought: string) => {
  const city = zone.city.toLowerCase();

  if (city.startsWith(sought)) {
    return 0;
  }

  return city.includes(sought) ? 1 : 2;
};

/** Searchable IANA time zone combobox with the viewer's zone pinned first. */
export const ZoneField = ({
  day,
  onChange,
  zone,
}: {
  readonly day: string;
  readonly onChange: (zone: string) => void;
  readonly zone: string;
}) => {
  const [query, setQuery] = useState("");
  const triggerId = useId();
  const labelId = useId();
  const valueId = useId();
  const mine = viewerZone();
  const onDay = new Date(`${day}T12:00:00Z`);

  // WARNING: about 420 zones, each named through Intl; worked out again only when the day changes, since an offset depends on the day.
  const zones = useMemo(() => zonesOn(new Date(`${day}T12:00:00Z`)), [day]);

  const sought = query.trim().toLowerCase();

  const chosen =
    zones.find((candidate) => candidate.id === zone) ?? zoneOf(zone, onDay);

  const yours = zones.find((candidate) => candidate.id === mine);

  const found =
    sought === ""
      ? [
          ...(yours === undefined ? [] : [yours]),
          ...zones.filter((candidate) => candidate !== yours),
        ]
      : Arr.sort(
          zones.filter((candidate) => zoneMatches(candidate, sought)),
          Order.mapInput(Order.Number, (candidate: Zone) =>
            startsWithFirst(candidate, sought)
          )
        );

  return (
    <div className="grid gap-2">
      <label
        className="m-0 text-base font-medium text-kumo-default select-none"
        htmlFor={triggerId}
        id={labelId}
      >
        Time zone
      </label>
      <Combobox
        filter={null}
        inputValue={query}
        isItemEqualToValue={(item: Zone, value: Zone) => item.id === value.id}
        items={found}
        itemToStringLabel={(item: Zone) => item.city}
        onInputValueChange={setQuery}
        onValueChange={(value: Zone | null) => {
          if (value !== null) {
            onChange(value.id);
          }
        }}
        value={chosen}
      >
        <Combobox.TriggerValue
          aria-labelledby={`${labelId} ${valueId}`}
          className={`w-full min-w-0 overflow-hidden ${TEXT_SAFARI_WONT_ZOOM_INTO}`}
          id={triggerId}
        >
          <ZoneValue id={valueId} zone={chosen} />
        </Combobox.TriggerValue>
        <Combobox.Content align="start" className="mq-zone-list">
          <Combobox.Input
            aria-label="Search time zones"
            className={`mq-zone-search ${TEXT_SAFARI_WONT_ZOOM_INTO}`}
            placeholder="Search by city, zone or GMT offset"
          />
          <Combobox.List>
            {sought === "" && yours !== undefined ? (
              <>
                <Combobox.Group>
                  <Combobox.GroupLabel>Your time zone</Combobox.GroupLabel>
                  <Combobox.Item value={yours}>
                    <ZoneOption zone={yours} />
                  </Combobox.Item>
                </Combobox.Group>
                <Combobox.Group>
                  <Combobox.GroupLabel>All time zones</Combobox.GroupLabel>
                  {found.slice(1).map((candidate) => (
                    <Combobox.Item key={candidate.id} value={candidate}>
                      <ZoneOption zone={candidate} />
                    </Combobox.Item>
                  ))}
                </Combobox.Group>
              </>
            ) : (
              found.map((candidate) => (
                <Combobox.Item key={candidate.id} value={candidate}>
                  <ZoneOption zone={candidate} />
                </Combobox.Item>
              ))
            )}
          </Combobox.List>
          {found.length === 0 ? (
            <Combobox.Empty>
              No time zone matches “{query.trim()}”.
            </Combobox.Empty>
          ) : null}
        </Combobox.Content>
      </Combobox>
    </div>
  );
};

/** Day picker button opening a Kumo `DatePicker` popover with accessible labelling. */
export const DayField = ({
  day,
  error,
  onChange,
  ref,
  today,
  weekStartsOn,
}: {
  readonly day: string | undefined;
  readonly error: React.ReactNode;
  readonly onChange: (day: string) => void;
  readonly ref: React.RefObject<HTMLButtonElement | null>;
  readonly today: Date;
  readonly weekStartsOn: DayOfWeek;
}) => {
  const [open, setOpen] = useState(false);
  const id = useId();
  const shown = day === undefined ? "Choose a day" : shortDay(day);

  // WARNING: Kumo's Field ties its label and error only to Base UI's own controls, and the calendar's trigger is a plain button, so the label, value and error are tied to it here.
  return (
    <div className="grid gap-2">
      <label
        className="m-0 text-base font-medium text-kumo-default select-none"
        htmlFor={`${id}-button`}
        id={`${id}-label`}
      >
        Day
      </label>
      <Popover onOpenChange={setOpen} open={open}>
        <Popover.Trigger
          render={
            <button
              aria-describedby={error === undefined ? undefined : `${id}-error`}
              // oxlint-disable-next-line jsx-a11y/role-supports-aria-props -- WARNING: form-bound picker triggers expose invalid validation state alongside aria-describedby so assistive tech announces field errors.
              aria-invalid={error === undefined ? undefined : true}
              aria-labelledby={`${id}-label ${id}-value`}
              className={`${inputVariants({ variant: error === undefined ? "default" : "error" })} mq-picker-button flex w-full items-center ${TEXT_SAFARI_WONT_ZOOM_INTO}`}
              data-empty={day === undefined ? "" : undefined}
              id={`${id}-button`}
              ref={ref}
              type="button"
            />
          }
        >
          <span className="truncate" id={`${id}-value`}>
            {shown}
          </span>
          <CalendarIcon
            aria-hidden="true"
            className="shrink-0 text-kumo-subtle"
            size={16}
          />
        </Popover.Trigger>
        <Popover.Content
          align="start"
          className="max-w-[calc(100vw-2rem)] p-0 ease-out-strong motion-reduce:data-ending-style:scale-100 motion-reduce:data-starting-style:scale-100"
          side="bottom"
        >
          <div className="max-h-[var(--available-height)] overflow-y-auto px-3.5 py-2.5">
            <DatePicker
              defaultMonth={day === undefined ? today : dateOfDay(day)}
              disabled={{ before: today }}
              mode="single"
              onChange={(picked?: Date) => {
                if (picked !== undefined) {
                  onChange(dayOfDate(picked));
                  setOpen(false);
                }
              }}
              selected={day === undefined ? undefined : dateOfDay(day)}
              startMonth={today}
              weekStartsOn={weekStartsOn}
            />
          </div>
        </Popover.Content>
      </Popover>
      {error === undefined ? null : (
        <p className="text-sm leading-snug text-kumo-danger" id={`${id}-error`}>
          {error}
        </p>
      )}
    </div>
  );
};
