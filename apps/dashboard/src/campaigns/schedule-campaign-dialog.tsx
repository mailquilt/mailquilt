import { Banner, Input, LinkButton } from "@cloudflare/kumo";
import {
  InvalidSegmentDefinition,
  PlanVolumeLimitReached,
  ScheduleInPast,
} from "@repo/domain";
import type { Campaign, Organization } from "@repo/domain";
import { useQueryClient } from "@tanstack/react-query";
import { DateTime } from "effect";
import { useEffect, useId, useRef, useState } from "react";

import { matchApiError, rateLimitedMessage } from "../api-errors.ts";
import { formatCount } from "../audience/format.ts";
import { invalidateAllBillingQueries } from "../billing/billing-api.ts";
import { planVolumeLimitMessage } from "../billing/billing-errors.ts";
import { InfoIcon } from "../icons/icons.tsx";
import { ActionDialog } from "../layout/action-dialog.tsx";
import { CampaignBlock } from "./campaign-status.tsx";
import { useScheduleCampaign } from "./campaigns-api.ts";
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
} from "./schedule-fields.tsx";
import type { ScheduleMoment } from "./schedule-fields.tsx";
import {
  clockIn,
  dayIn,
  inZone,
  longDayIn,
  typedTime,
  viewerZone,
  zoneOf,
} from "./schedule-time.ts";
import { dnsProblemOf, refusalOf } from "./send-campaign-dialog.tsx";
import type { SendRefusal } from "./send-campaign-dialog.tsx";

const contacts = (count: number) =>
  `${formatCount(count)} ${count === 1 ? "contact" : "contacts"}`;

// WARNING: Change time keeps the schedule it had when it's refused, so it isn't "not scheduled".
const problemOf = (failure: Error, moving: boolean) => {
  const outcome = moving
    ? "Its time hasn’t changed."
    : "It hasn’t been scheduled.";

  return matchApiError(failure, {
    fallback: (error) =>
      dnsProblemOf(error, outcome) ??
      "Mailquilt couldn’t reach its server. Check your connection, then try again. It won’t be scheduled twice.",
    overrides: {
      InvalidSegmentDefinition: (error) =>
        error instanceof InvalidSegmentDefinition && error.detail.trim() !== ""
          ? `${error.detail.trim()} ${outcome}`
          : `One of this campaign’s segments has unresolved rules. Update the segment first. ${outcome}`,
      RateLimited: (error) => `${rateLimitedMessage(error)} ${outcome}`,
      SignInRequired: `You’ve been signed out. Sign in again, then schedule it. ${outcome}`,
    },
  });
};

const DashedSlot = () => <CampaignBlock status="draft" />;

const WhenItGoes = ({
  moment,
  scheduled,
  zone,
}: {
  moment:
    | {
        at: DateTime.Utc;
        repeated: boolean;
        skipped: boolean;
        time: string;
      }
    | undefined;
  scheduled: Campaign["schedule"];
  zone: string;
}) => {
  if (moment === undefined) {
    return (
      <div className="mq-when">
        <span className="mq-when-mark">
          <DashedSlot />
        </span>
        <p className="mq-when-main" data-empty="">
          Choose a day and a time to see exactly when it goes.
        </p>
      </div>
    );
  }

  const moved =
    scheduled !== null &&
    DateTime.toEpochMillis(scheduled.at) !== DateTime.toEpochMillis(moment.at);

  const offset = moment.repeated
    ? zoneOf(zone, DateTime.toDate(moment.at)).offset
    : "";

  return (
    <div className="mq-when">
      <span className="mq-when-mark">
        <CampaignBlock status="scheduled" />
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
              {`There’s no ${shownTime(moment.time)}${inZone(zone)} that night: the clocks go forward. It goes at ${clockIn(moment.at, zone)} instead.`}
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
              {`The clocks go back${inZone(zone)} that night, so ${shownTime(moment.time)} happens twice. It goes on the first one (${offset}).`}
            </span>
          </p>
        ) : null}
        {moved ? (
          <p className="mq-when-note">
            {`It’s set for ${longDayIn(scheduled.at, scheduled.timeZone)} at ${clockIn(scheduled.at, scheduled.timeZone)}${inZone(scheduled.timeZone)} now.`}
          </p>
        ) : null}
      </div>
    </div>
  );
};

// WARNING: a draft that missed its time starts from the zone and time it had, so typing "9:00" means the same place as before; its day has passed, so it starts empty.
const startingFields = (campaign: Campaign) => {
  const { schedule } = campaign;

  if (schedule === null) {
    return { day: undefined, time: "", zone: viewerZone() };
  }

  return {
    day:
      campaign.status === "scheduled"
        ? dayIn(schedule.at, schedule.timeZone)
        : undefined,
    time: clockIn(schedule.at, schedule.timeZone),
    zone: schedule.timeZone,
  };
};

const messagesOf = ({
  attempt,
  day,
  exactTime,
  moment,
  now,
  past,
  zone,
}: {
  attempt: number;
  day: string | undefined;
  exactTime: string | undefined;
  moment: ScheduleMoment;
  now: DateTime.Utc;
  past: boolean;
  zone: string;
}) => {
  const submitted = attempt > 0;

  let timeMessage: string | undefined;

  if (past && day !== undefined && moment !== undefined) {
    timeMessage = pastMessage(day, moment.time, zone, moment.at, now);
  } else if (submitted && exactTime === undefined) {
    timeMessage = "Give a time on the 24-hour clock, such as 9:00 or 14:30.";
  }

  return {
    dayMessage: submitted && day === undefined ? "Choose a day." : undefined,
    timeMessage,
  };
};

const whatItSays = (
  moving: boolean,
  connectionName: string,
  count: number | undefined
) => {
  const goesTo =
    count === undefined
      ? "to whoever is subscribed to its lists then"
      : `to whoever is subscribed to its lists then: ${contacts(count)} now`;

  return moving
    ? `It still goes through ${connectionName} ${goesTo}.`
    : `It starts sending at the time you choose, through ${connectionName}, ${goesTo}. You can change the time or cancel it until it starts.`;
};

/**
 * Schedules a draft to start sending at a day and time in a time zone, or
 * moves a scheduled Campaign's time. Under the fields it says the moment in
 * plain words and what that is on the viewer's clock, and when the clocks
 * skip the time chosen. A time that has passed is said on the Time field,
 * also when the API is the one to say so. A refusal that changes what the
 * page shows, such as no one being subscribed, is handed to the page through
 * `onRefused`; a failure to reach the server stays in the dialog to try
 * again.
 */
export const ScheduleCampaignDialog = ({
  campaign,
  connectionName,
  count,
  finalFocus,
  onExited,
  onOpenChange,
  onOutdated,
  onRefused,
  onScheduled,
  open,
  organization,
}: {
  campaign: Campaign;
  connectionName: string;
  /** How many it goes to now; undefined when it couldn't be counted. */
  count: number | undefined;
  finalFocus: React.RefObject<HTMLElement | null>;
  onExited: () => void;
  onOpenChange: (open: boolean) => void;
  /** Called when polling shows the Campaign is no longer a draft or scheduled while the dialog is open. */
  onOutdated?: () => void;
  onRefused: (refusal: SendRefusal) => void;
  onScheduled: (scheduled: Campaign) => void;
  open: boolean;
  organization: Organization;
}) => {
  const { schedule } = campaign;
  const moving = campaign.status === "scheduled" && schedule !== null;
  const [day, setDay] = useState(() => startingFields(campaign).day);
  const [time, setTime] = useState(() => startingFields(campaign).time);
  const [zone, setZone] = useState(() => startingFields(campaign).zone);
  const [now, setNow] = useState(DateTime.nowUnsafe);
  const [attempt, setAttempt] = useState(0);
  const [refusedAsPast, setRefusedAsPast] = useState(false);
  const [openedAt, setOpenedAt] = useState(open);

  // WARNING: the dialog is mounted, closed, long before it opens, and the Campaign can change in the meantime (another member moves its time), so each opening starts from the Campaign as it is then, not as it was when the page loaded.
  if (open !== openedAt) {
    setOpenedAt(open);

    if (open) {
      const fields = startingFields(campaign);

      setDay(fields.day);
      setTime(fields.time);
      setZone(fields.zone);
      setNow(() => DateTime.nowUnsafe());
    }
  }

  const dayButton = useRef<HTMLButtonElement>(null);
  const timeInput = useRef<HTMLInputElement>(null);
  const formId = useId();
  const scheduling = useScheduleCampaign(organization.id, campaign.id);
  const queryClient = useQueryClient();

  const schedulable =
    campaign.status === "draft" || campaign.status === "scheduled";

  const { isPending, isSuccess } = scheduling;

  // WARNING: the page polls a scheduled Campaign near its send time; once it starts sending or moves on elsewhere, this dialog would offer to schedule what can't be, so close it.
  useEffect(() => {
    if (open && !schedulable && !isPending && !isSuccess) {
      if (onOutdated === undefined) {
        onOpenChange(false);
      } else {
        onOutdated();
      }
    }
  }, [isPending, isSuccess, onOpenChange, onOutdated, open, schedulable]);

  const exactTime = typedTime(time);
  const moment = momentNamed(day, exactTime, zone);
  const past = isPastMoment(moment, now, refusedAsPast);

  const { dayMessage, timeMessage } = messagesOf({
    attempt,
    day,
    exactTime,
    moment,
    now,
    past,
    zone,
  });

  const failure = scheduling.error;

  const volumeLimitError =
    failure instanceof PlanVolumeLimitReached ? failure : null;

  const problem =
    failure === null ||
    volumeLimitError !== null ||
    refusalOf(failure) !== undefined ||
    failure instanceof ScheduleInPast
      ? undefined
      : problemOf(failure, moving);

  const submit = () => {
    const current = DateTime.nowUnsafe();

    setNow(current);
    setAttempt((attempts) => attempts + 1);

    if (day === undefined) {
      dayButton.current?.focus();

      return;
    }

    if (
      exactTime === undefined ||
      moment === undefined ||
      isPastMoment(moment, current, refusedAsPast)
    ) {
      timeInput.current?.focus();

      return;
    }

    if (scheduling.isPending) {
      return;
    }

    scheduling.mutate(
      { localDateTime: `${day}T${exactTime}`, timeZone: zone },
      {
        onError: (error) => {
          if (error instanceof ScheduleInPast) {
            setRefusedAsPast(true);
            timeInput.current?.focus();

            return;
          }

          if (error instanceof PlanVolumeLimitReached) {
            void invalidateAllBillingQueries(queryClient);

            return;
          }

          const refusal = refusalOf(error);

          if (refusal !== undefined) {
            onRefused(refusal);
          }
        },
        onSuccess: onScheduled,
      }
    );
  };

  return (
    <ActionDialog
      actionLabel={moving ? "Change time" : "Schedule"}
      busy={scheduling.isPending}
      description={whatItSays(moving, connectionName, count)}
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={moving ? "Change when it sends" : "Schedule this campaign"}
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
        {volumeLimitError === null ? null : (
          <Banner role="alert" variant="error">
            <div className="flex flex-col items-start gap-2.5">
              <p className="text-sm leading-snug text-pretty">
                {planVolumeLimitMessage(volumeLimitError)}
              </p>
              <LinkButton href="/billing" size="sm" variant="secondary">
                Go to Billing
              </LinkButton>
            </div>
          </Banner>
        )}
        {problem === undefined ? null : (
          <Banner role="alert" title={problem} variant="error" />
        )}
        <div className="grid grid-cols-1 items-start gap-3 min-[26.25rem]:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          <DayField
            day={day}
            error={alertOf(dayMessage, attempt)?.message}
            onChange={(picked) => {
              setDay(picked);
              setRefusedAsPast(false);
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
            label="Time (24-hour)"
            onChange={(event) => {
              setTime(event.target.value);
              setRefusedAsPast(false);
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
            setRefusedAsPast(false);
          }}
          zone={zone}
        />
        <div aria-live="polite">
          <WhenItGoes
            moment={moment}
            scheduled={moving ? schedule : null}
            zone={zone}
          />
        </div>
      </form>
    </ActionDialog>
  );
};
