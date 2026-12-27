import { DateTime, Effect, Option, Schema } from "effect";

import { CampaignSubject } from "../campaigns/campaign-content.ts";
import { isValidIsoDate } from "../contacts/contact-field.ts";
import { CampaignIdSchema, ListIdSchema } from "../ids.ts";
import { Count } from "../shared/count.ts";

/** Maximum inclusive calendar day span accepted for a custom analytics date range. */
export const MAX_GROWTH_ANALYTICS_RANGE_DAYS = 365;

/** Default IANA time zone applied when `tz` is omitted. */
export const DEFAULT_GROWTH_ANALYTICS_TIME_ZONE = "UTC";

/** Query string representation of `GrowthAnalyticsWindow` (`"7" | "30" | "90"`). */
export const GrowthAnalyticsWindowParamSchema = Schema.Literals([
  "7",
  "30",
  "90",
]);

export type GrowthAnalyticsWindowParam =
  typeof GrowthAnalyticsWindowParamSchema.Type;

const UTC_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;
const MAX_IANA_TIME_ZONE_LENGTH = 64;

const IANA_TIME_ZONE_PATTERN =
  /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)?(?:\/[A-Za-z0-9_+-]+)?$/u;

const MILLISECONDS_PER_DAY = 86_400_000;

/** Calendar date string in `YYYY-MM-DD` format validated against the Gregorian calendar. */
export const UtcDateStringSchema = Schema.String.check(
  Schema.isPattern(UTC_DATE_PATTERN, {
    message: "Date must be in YYYY-MM-DD format.",
  }),
  Schema.makeFilter(isValidIsoDate, {
    message: "Date must be a valid calendar day.",
  })
);

export type UtcDateString = typeof UtcDateStringSchema.Type;

/** Checks whether `value` is a valid IANA time zone identifier safe for `Intl` and Postgres `AT TIME ZONE`. */
export const isValidIanaTimeZone = (value: string) => {
  if (
    value.length === 0 ||
    value.length > MAX_IANA_TIME_ZONE_LENGTH ||
    !IANA_TIME_ZONE_PATTERN.test(value)
  ) {
    return false;
  }

  try {
    const formatter = new Intl.DateTimeFormat("en-US", { timeZone: value });

    return (
      formatter.resolvedOptions().timeZone.length > 0 &&
      Option.isSome(DateTime.zoneMakeNamed(value))
    );
  } catch {
    return false;
  }
};

/** Validated IANA time zone identifier (for example `UTC`, `Asia/Kolkata`, `America/New_York`). */
export const IanaTimeZoneSchema = Schema.String.check(
  Schema.isMaxLength(MAX_IANA_TIME_ZONE_LENGTH, {
    message: `Time zone must be at most ${MAX_IANA_TIME_ZONE_LENGTH} characters.`,
  }),
  Schema.isPattern(IANA_TIME_ZONE_PATTERN, {
    message:
      "Time zone must be a valid IANA identifier such as UTC or America/New_York.",
  }),
  Schema.makeFilter(isValidIanaTimeZone, {
    message:
      "Time zone must be a valid IANA identifier such as UTC or America/New_York.",
  })
);

export type IanaTimeZone = typeof IanaTimeZoneSchema.Type;

const GrowthAnalyticsWindowDaysSchema = Schema.Int.check(
  Schema.isBetween({
    maximum: MAX_GROWTH_ANALYTICS_RANGE_DAYS,
    minimum: 1,
  })
);

/** The requested custom date range is incomplete, inverted, longer than 365 days, or ends in the future. */
export class InvalidGrowthAnalyticsRange extends Schema.TaggedError<InvalidGrowthAnalyticsRange>()(
  "InvalidGrowthAnalyticsRange",
  {
    detail: Schema.String,
  }
) {}

/** One calendar day (in the response's `timeZone`) of audience growth and churn metrics. */
export class GrowthDailyBucket extends Schema.Class<GrowthDailyBucket>(
  "GrowthDailyBucket"
)({
  bounced: Count,
  complained: Count,
  date: UtcDateStringSchema,
  netGrowth: Schema.Int,
  newContacts: Count,
  optedOut: Count,
  unsubscribed: Count,
}) {}

/** One calendar day (in the response's `timeZone`) of email delivery and engagement metrics. */
export class EngagementDailyBucket extends Schema.Class<EngagementDailyBucket>(
  "EngagementDailyBucket"
)({
  botClicked: Count,
  bounced: Count,
  date: UtcDateStringSchema,
  humanClicked: Count,
  opened: Count,
  sent: Count,
}) {}

class TopCampaignPerformance extends Schema.Class<TopCampaignPerformance>(
  "TopCampaignPerformance"
)({
  humanClickRate: Schema.Finite,
  id: CampaignIdSchema,
  name: CampaignSubject,
  openRate: Schema.Finite,
  sentAt: Schema.NullOr(Schema.DateTimeUtc),
  sentCount: Count,
}) {}

class GrowthAnalyticsSummary extends Schema.Class<GrowthAnalyticsSummary>(
  "GrowthAnalyticsSummary"
)({
  activeSubscribedContacts: Count,
  bounced: Count,
  complained: Count,
  growthRate: Schema.Finite,
  netDelta: Schema.Int,
  newContacts: Count,
  optedOut: Count,
  totalBotClicked: Count,
  totalHumanClicked: Count,
  totalOpened: Count,
  totalSent: Count,
  unsubscribed: Count,
  verifiedHumanCtr: Schema.Finite,
}) {}

/** Organization-scoped audience growth and engagement analytics payload. */
export class GrowthAnalytics extends Schema.Class<GrowthAnalytics>(
  "GrowthAnalytics"
)({
  engagementSeries: Schema.Array(EngagementDailyBucket),
  from: UtcDateStringSchema,
  growthSeries: Schema.Array(GrowthDailyBucket),
  listId: Schema.NullOr(ListIdSchema),
  summary: GrowthAnalyticsSummary,
  timeZone: IanaTimeZoneSchema,
  to: UtcDateStringSchema,
  topCampaigns: Schema.Array(TopCampaignPerformance),
  windowDays: GrowthAnalyticsWindowDaysSchema,
}) {}

const parseGrowthAnalyticsWindow = (
  value: GrowthAnalyticsWindowParam | undefined
) => {
  if (value === "7") {
    return 7 as const;
  }

  if (value === "90") {
    return 90 as const;
  }

  return 30 as const;
};

const parseCalendarParts = (isoDay: string) => {
  const [yearStr, monthStr, dayStr] = isoDay.split("-");

  return {
    day: Number(dayStr),
    month: Number(monthStr),
    year: Number(yearStr),
  };
};

const formatUtcDateParts = (date: Date) => {
  const year = String(date.getUTCFullYear()).padStart(4, "0");
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
};

/** Formats an instant as a `YYYY-MM-DD` calendar day in the given IANA `timeZone`. */
export const formatCalendarDayInTimeZone = (
  date: Date,
  timeZone: IanaTimeZone
) => {
  const parts: Record<string, string> = {};

  for (const part of new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    month: "2-digit",
    timeZone,
    year: "numeric",
  }).formatToParts(date)) {
    parts[part.type] = part.value;
  }

  return `${parts.year}-${parts.month}-${parts.day}`;
};

/** Adds `deltaDays` Gregorian calendar days to an ISO `YYYY-MM-DD` date string. */
export const addCalendarDays = (isoDay: UtcDateString, deltaDays: number) => {
  const { day, month, year } = parseCalendarParts(isoDay);
  const utc = new Date(Date.UTC(year, month - 1, day + deltaDays));

  return formatUtcDateParts(utc);
};

/** Inclusive count of calendar days between `from` and `to` (`from === to` returns `1`). */
export const calendarDaysBetweenInclusive = (
  from: UtcDateString,
  to: UtcDateString
) => {
  const start = parseCalendarParts(from);
  const end = parseCalendarParts(to);
  const startMs = Date.UTC(start.year, start.month - 1, start.day);
  const endMs = Date.UTC(end.year, end.month - 1, end.day);

  return Math.round((endMs - startMs) / MILLISECONDS_PER_DAY) + 1;
};

const localMidnightToUtcDate = (
  isoDay: UtcDateString,
  timeZone: IanaTimeZone
) =>
  DateTime.makeZoned(`${isoDay}T00:00:00`, {
    adjustForTimeZone: true,
    disambiguation: "compatible",
    timeZone,
  }).pipe(Option.map((zoned) => DateTime.toDateUtc(DateTime.toUtc(zoned))));

/** Resolved half-open UTC instant bounds and calendar span for a growth analytics query. */
export interface ResolvedGrowthAnalyticsRange {
  readonly endExclusiveInstantUtc: Date;
  readonly from: UtcDateString;
  readonly isHistorical: boolean;
  readonly startInstantUtc: Date;
  readonly timeZone: IanaTimeZone;
  readonly to: UtcDateString;
  readonly windowDays: number;
}

/**
 * Validates and resolves either an explicit `[from, to]` calendar range or a
 * backward-compatible rolling `days` window (`7` / `30` / `90`, default `30`)
 * in the requested IANA time zone (default `"UTC"`).
 */
export const resolveGrowthAnalyticsRange = (
  input: {
    readonly days?: GrowthAnalyticsWindowParam | undefined;
    readonly from?: UtcDateString | undefined;
    readonly to?: UtcDateString | undefined;
    readonly tz?: IanaTimeZone | undefined;
  },
  now: Date = new Date()
) =>
  Effect.gen(function* resolveRange() {
    const timeZone = input.tz ?? DEFAULT_GROWTH_ANALYTICS_TIME_ZONE;

    if (!isValidIanaTimeZone(timeZone)) {
      return yield* new InvalidGrowthAnalyticsRange({
        detail:
          "Time zone must be a valid IANA identifier such as UTC or America/New_York.",
      });
    }

    const todayInTz = formatCalendarDayInTimeZone(now, timeZone);
    const hasFrom = input.from !== undefined;
    const hasTo = input.to !== undefined;

    if (hasFrom !== hasTo) {
      return yield* new InvalidGrowthAnalyticsRange({
        detail: "Provide both 'from' and 'to' dates together.",
      });
    }

    let from: UtcDateString;
    let to: UtcDateString;
    let windowDays: number;

    if (input.from !== undefined && input.to !== undefined) {
      const { from: requestedFrom, to: requestedTo } = input;

      if (!(isValidIsoDate(requestedFrom) && isValidIsoDate(requestedTo))) {
        return yield* new InvalidGrowthAnalyticsRange({
          detail: "'from' and 'to' must be valid YYYY-MM-DD calendar dates.",
        });
      }

      if (requestedFrom > requestedTo) {
        return yield* new InvalidGrowthAnalyticsRange({
          detail: "'from' date must be on or before 'to' date.",
        });
      }

      windowDays = calendarDaysBetweenInclusive(requestedFrom, requestedTo);

      if (windowDays > MAX_GROWTH_ANALYTICS_RANGE_DAYS) {
        return yield* new InvalidGrowthAnalyticsRange({
          detail: `Date range cannot exceed ${MAX_GROWTH_ANALYTICS_RANGE_DAYS} days.`,
        });
      }

      if (requestedTo > todayInTz) {
        return yield* new InvalidGrowthAnalyticsRange({
          detail: "'to' date cannot be in the future.",
        });
      }

      from = requestedFrom;
      to = requestedTo;
    } else {
      windowDays = parseGrowthAnalyticsWindow(input.days);
      to = todayInTz;
      from = addCalendarDays(todayInTz, -(windowDays - 1));
    }

    const startInstant = localMidnightToUtcDate(from, timeZone);

    const endExclusiveInstant = localMidnightToUtcDate(
      addCalendarDays(to, 1),
      timeZone
    );

    if (Option.isNone(startInstant) || Option.isNone(endExclusiveInstant)) {
      return yield* new InvalidGrowthAnalyticsRange({
        detail: "Could not resolve calendar boundaries for the requested zone.",
      });
    }

    return {
      endExclusiveInstantUtc: endExclusiveInstant.value,
      from,
      isHistorical: to < todayInTz,
      startInstantUtc: startInstant.value,
      timeZone,
      to,
      windowDays,
    } satisfies ResolvedGrowthAnalyticsRange;
  });
