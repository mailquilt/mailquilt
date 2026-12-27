import { Banner, Input } from "@cloudflare/kumo";
import {
  MAX_TRANSACTIONAL_SCHEDULE_AHEAD_DAYS,
  ScheduleInPast,
  TransactionalMessageNotScheduled,
  TransactionalScheduleTooFar,
} from "@repo/domain";
import type {
  OrganizationId,
  TransactionalMessage,
  TransactionalMessageId,
} from "@repo/domain";
import { useQueryClient } from "@tanstack/react-query";
import { DateTime } from "effect";
import { useEffect, useId, useRef, useState } from "react";

import { matchApiError } from "../api-errors.ts";
import { QuiltStatusBlock } from "../brand/quilt-block.tsx";
import {
  alertOf,
  dateOfDay,
  DayField,
  firstDayOfWeek,
  forYou,
  isPastMoment,
  momentNamed,
  pastMessage,
  shownTime,
  TEXT_SAFARI_WONT_ZOOM_INTO,
  ZoneField,
} from "../campaigns/schedule-fields.tsx";
import type { ScheduleMoment } from "../campaigns/schedule-fields.tsx";
import {
  clockIn,
  dayIn,
  inZone,
  longDayIn,
  typedTime,
  viewerZone,
  zoneOf,
} from "../campaigns/schedule-time.ts";
import { InfoIcon } from "../icons/icons.tsx";
import { ActionDialog } from "../layout/action-dialog.tsx";
import {
  invalidateTransactionalMessage,
  useRescheduleTransactionalMessage,
} from "./transactional-api.ts";

const MS_PER_MINUTE = 60_000;

const TOO_FAR_MESSAGE = `Choose a time within ${MAX_TRANSACTIONAL_SCHEDULE_AHEAD_DAYS} days from now.`;

/** Snapshot of the scheduled Transactional Message being rescheduled. */
export interface RescheduleTarget {
  readonly id: TransactionalMessageId;
  readonly scheduledFor: DateTime.Utc | null;
  readonly to: string;
}

const isSameScheduledMinute = (
  chosen: DateTime.Utc,
  current: DateTime.Utc | null
) =>
  current !== null &&
  Math.floor(DateTime.toEpochMillis(chosen) / MS_PER_MINUTE) ===
    Math.floor(DateTime.toEpochMillis(current) / MS_PER_MINUTE);

const isTooFarMoment = (
  moment: ScheduleMoment,
  now: DateTime.Utc,
  refusedAsTooFar: boolean
) =>
  moment !== undefined &&
  (refusedAsTooFar ||
    DateTime.isGreaterThan(
      moment.at,
      DateTime.add(now, { days: MAX_TRANSACTIONAL_SCHEDULE_AHEAD_DAYS })
    ));

const fieldsAt = (instant: DateTime.Utc, zone: string) => {
  const day = dayIn(instant, zone);
  const time = clockIn(instant, zone);

  return {
    day,
    moment: momentNamed(day, typedTime(time), zone),
    time,
  };
};

const startingFields = (
  scheduledFor: DateTime.Utc | null,
  now: DateTime.Utc
) => {
  const zone = viewerZone();

  const maxAllowed = DateTime.add(now, {
    days: MAX_TRANSACTIONAL_SCHEDULE_AHEAD_DAYS,
  });

  if (scheduledFor !== null) {
    const existing = fieldsAt(scheduledFor, zone);

    if (
      existing.moment !== undefined &&
      DateTime.isGreaterThan(existing.moment.at, now) &&
      !DateTime.isGreaterThan(existing.moment.at, maxAllowed)
    ) {
      return { day: existing.day, time: existing.time, zone };
    }
  }

  const nextMinute = fieldsAt(DateTime.add(now, { minutes: 1 }), zone);

  if (
    nextMinute.moment !== undefined &&
    DateTime.isGreaterThan(nextMinute.moment.at, now)
  ) {
    return { day: nextMinute.day, time: nextMinute.time, zone };
  }

  const afterFallBack = fieldsAt(
    DateTime.add(now, { hours: 1, minutes: 1 }),
    zone
  );

  return { day: afterFallBack.day, time: afterFallBack.time, zone };
};

const messagesOf = ({
  attempt,
  day,
  exactTime,
  moment,
  now,
  past,
  tooFar,
  zone,
}: {
  readonly attempt: number;
  readonly day: string | undefined;
  readonly exactTime: string | undefined;
  readonly moment: ScheduleMoment;
  readonly now: DateTime.Utc;
  readonly past: boolean;
  readonly tooFar: boolean;
  readonly zone: string;
}) => {
  const submitted = attempt > 0;

  let timeMessage: string | undefined;

  if (past && day !== undefined && moment !== undefined) {
    timeMessage = pastMessage(day, moment.time, zone, moment.at, now);
  } else if (tooFar) {
    timeMessage = TOO_FAR_MESSAGE;
  } else if (submitted && exactTime === undefined) {
    timeMessage = "Give a time on the 24-hour clock, such as 9:00 or 14:30.";
  }

  return {
    dayMessage: submitted && day === undefined ? "Choose a day." : undefined,
    timeMessage,
  };
};

const rescheduleErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t reschedule this message. Check your connection, then try again.",
    overrides: {
      InsufficientScope:
        "You don’t have permission to reschedule transactional messages in this organization.",
      OrganizationSuspended:
        "Sending for this organization is suspended. Contact your instance administrator before rescheduling.",
      TransactionalMessageNotFound:
        "This message could not be found in this organization.",
      TransactionalMessageNotScheduled:
        "This message is no longer scheduled. It may have already been sent or cancelled.",
    },
  });

const rescheduleDescription = (target: RescheduleTarget | null) =>
  target === null
    ? `Choose any time up to ${MAX_TRANSACTIONAL_SCHEDULE_AHEAD_DAYS} days ahead.`
    : `Moves the scheduled delivery to ${target.to}. Choose any time up to ${MAX_TRANSACTIONAL_SCHEDULE_AHEAD_DAYS} days ahead.`;

const problemOf = (failure: Error | null) => {
  if (
    failure === null ||
    failure instanceof ScheduleInPast ||
    failure instanceof TransactionalScheduleTooFar
  ) {
    return;
  }

  return rescheduleErrorMessage(failure);
};

const WhenItSends = ({
  currentScheduledFor,
  moment,
  unchanged,
  zone,
}: {
  readonly currentScheduledFor: DateTime.Utc | null;
  readonly moment: ScheduleMoment;
  readonly unchanged: boolean;
  readonly zone: string;
}) => {
  if (moment === undefined) {
    return (
      <div className="mq-when">
        <span className="mq-when-mark">
          <QuiltStatusBlock tone="slot" />
        </span>
        <p className="mq-when-main" data-empty="">
          Choose a day and a time to see when this message will send.
        </p>
      </div>
    );
  }

  const offset = moment.repeated
    ? zoneOf(zone, DateTime.toDate(moment.at)).offset
    : "";

  const currentLine =
    currentScheduledFor === null
      ? null
      : `Currently scheduled for ${longDayIn(currentScheduledFor, zone)} at ${clockIn(currentScheduledFor, zone)}${inZone(zone)}.${unchanged ? " Choose a different day or time to reschedule." : ""}`;

  return (
    <div className="mq-when">
      <span className="mq-when-mark">
        <QuiltStatusBlock tone="slot-warn" />
      </span>
      <div className="min-w-0">
        <p className="mq-when-main">
          {longDayIn(moment.at, zone)} at {clockIn(moment.at, zone)}
          {inZone(zone)}
        </p>
        <p className="mq-when-line">{forYou(moment.at, zone)}</p>
        {moment.skipped ? (
          <p className="mq-when-note">
            <span className="flex h-lh shrink-0 items-center">
              <InfoIcon
                aria-hidden="true"
                className="text-kumo-subtle"
                size={16}
              />
            </span>
            <span>
              {`There’s no ${shownTime(moment.time)}${inZone(zone)} that night: the clocks go forward. It sends at ${clockIn(moment.at, zone)} instead.`}
            </span>
          </p>
        ) : null}
        {moment.repeated ? (
          <p className="mq-when-note">
            <span className="flex h-lh shrink-0 items-center">
              <InfoIcon
                aria-hidden="true"
                className="text-kumo-subtle"
                size={16}
              />
            </span>
            <span>
              {`The clocks go back${inZone(zone)} that night, so ${shownTime(moment.time)} happens twice. It sends on the first one (${offset}).`}
            </span>
          </p>
        ) : null}
        {currentLine === null ? null : (
          <p className="mq-when-note">{currentLine}</p>
        )}
      </div>
    </div>
  );
};

/**
 * Moves a `scheduled` Transactional Message to a new future UTC time up to 30
 * days ahead, reusing Mailquilt's schedule picker grammar (`ActionDialog`,
 * `DatePicker`, 24-hour time `Input`, timezone `Combobox`, and `.mq-when` live
 * preview).
 */
export const RescheduleTransactionalDialog = ({
  finalFocus,
  onExited,
  onNotScheduled,
  onOpenChange,
  onRescheduled,
  open,
  organizationId,
  target,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited: () => void;
  readonly onNotScheduled: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly onRescheduled: (updated: TransactionalMessage) => void;
  readonly open: boolean;
  readonly organizationId: OrganizationId;
  readonly target: RescheduleTarget | null;
}) => {
  const [now, setNow] = useState(DateTime.nowUnsafe);

  const [day, setDay] = useState<string | undefined>(
    () => startingFields(target?.scheduledFor ?? null, now).day
  );

  const [time, setTime] = useState(
    () => startingFields(target?.scheduledFor ?? null, now).time
  );

  const [zone, setZone] = useState(
    () => startingFields(target?.scheduledFor ?? null, now).zone
  );

  const [attempt, setAttempt] = useState(0);
  const [refusedAsPast, setRefusedAsPast] = useState(false);
  const [refusedAsTooFar, setRefusedAsTooFar] = useState(false);
  const [openedAt, setOpenedAt] = useState(open);

  const dayButton = useRef<HTMLButtonElement>(null);
  const timeInput = useRef<HTMLInputElement>(null);
  const formId = useId();
  const queryClient = useQueryClient();
  const reschedule = useRescheduleTransactionalMessage(organizationId);
  const { reset: resetReschedule } = reschedule;

  useEffect(() => {
    if (open) {
      resetReschedule();
    }
  }, [open, resetReschedule]);

  // WARNING: the dialog is mounted before it opens, so each opening initializes from the target message's current schedule and fresh wall clock.
  if (open !== openedAt) {
    setOpenedAt(open);

    if (open) {
      const current = DateTime.nowUnsafe();
      const fields = startingFields(target?.scheduledFor ?? null, current);

      setNow(current);
      setDay(fields.day);
      setTime(fields.time);
      setZone(fields.zone);
      setAttempt(0);
      setRefusedAsPast(false);
      setRefusedAsTooFar(false);
    }
  }

  const exactTime = typedTime(time);
  const moment = momentNamed(day, exactTime, zone);
  const past = isPastMoment(moment, now, refusedAsPast);
  const tooFar = isTooFarMoment(moment, now, refusedAsTooFar);

  const unchanged =
    moment !== undefined &&
    !past &&
    !tooFar &&
    isSameScheduledMinute(moment.at, target?.scheduledFor ?? null);

  const { dayMessage, timeMessage } = messagesOf({
    attempt,
    day,
    exactTime,
    moment,
    now,
    past,
    tooFar,
    zone,
  });

  const failure = reschedule.error;
  const notScheduled = failure instanceof TransactionalMessageNotScheduled;
  const problem = problemOf(failure);

  const clearInlineAndTransientErrors = () => {
    setRefusedAsPast(false);
    setRefusedAsTooFar(false);

    if (reschedule.isError && !notScheduled) {
      reschedule.reset();
    }
  };

  const submit = () => {
    if (target === null || reschedule.isPending || notScheduled) {
      return;
    }

    const current = DateTime.nowUnsafe();

    setNow(current);
    setAttempt((attempts) => attempts + 1);

    if (day === undefined) {
      dayButton.current?.focus();

      return;
    }

    const currentPast = isPastMoment(moment, current, refusedAsPast);
    const currentTooFar = isTooFarMoment(moment, current, refusedAsTooFar);

    if (
      exactTime === undefined ||
      moment === undefined ||
      currentPast ||
      currentTooFar
    ) {
      timeInput.current?.focus();

      return;
    }

    if (isSameScheduledMinute(moment.at, target.scheduledFor)) {
      return;
    }

    reschedule.mutate(
      { messageId: target.id, sendAt: moment.at },
      {
        onError: (error) => {
          if (error instanceof ScheduleInPast) {
            setRefusedAsPast(true);
            timeInput.current?.focus();

            return;
          }

          if (error instanceof TransactionalScheduleTooFar) {
            setRefusedAsTooFar(true);
            timeInput.current?.focus();

            return;
          }

          if (error instanceof TransactionalMessageNotScheduled) {
            onNotScheduled();
            void invalidateTransactionalMessage(
              queryClient,
              organizationId,
              target.id
            );
          }
        },
        onSuccess: onRescheduled,
      }
    );
  };

  const description = rescheduleDescription(target);

  return (
    <ActionDialog
      actionDisabled={unchanged || notScheduled}
      actionLabel="Save new time"
      busy={reschedule.isPending}
      busyLabel="Saving…"
      description={description}
      dismissLabel="Cancel"
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Reschedule message"
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        {problem === undefined ? null : (
          <Banner role="alert" title={problem} variant="error" />
        )}
        <div className="grid grid-cols-1 items-start gap-3 min-[26.25rem]:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          <DayField
            day={day}
            error={alertOf(dayMessage, attempt)?.message}
            onChange={(picked) => {
              setDay(picked);
              clearInlineAndTransientErrors();
            }}
            ref={dayButton}
            today={dateOfDay(dayIn(now, zone))}
            weekStartsOn={firstDayOfWeek()}
          />
          <Input
            aria-invalid={timeMessage === undefined ? undefined : true}
            autoComplete="off"
            className={`w-full ${TEXT_SAFARI_WONT_ZOOM_INTO}`}
            error={alertOf(timeMessage, attempt)}
            inputMode="numeric"
            label="Time (24-hour)"
            onChange={(event) => {
              setTime(event.target.value);
              clearInlineAndTransientErrors();
            }}
            placeholder="9:00"
            ref={timeInput}
            value={time}
          />
        </div>
        <ZoneField
          day={day ?? dayIn(now, viewerZone())}
          onChange={(picked) => {
            setZone(picked);
            clearInlineAndTransientErrors();
          }}
          zone={zone}
        />
        <div aria-live="polite">
          <WhenItSends
            currentScheduledFor={target?.scheduledFor ?? null}
            moment={moment}
            unchanged={unchanged}
            zone={zone}
          />
        </div>
      </form>
    </ActionDialog>
  );
};
