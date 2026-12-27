import { formatCount } from "../audience/format.ts";

const MINUS_SIGN = "\u2212";

/** Formats a signed integer count with `+` for positives and real minus for negatives. */
export const formatSignedCount = (value: number) => {
  if (value > 0) {
    return `+${formatCount(value)}`;
  }

  if (value < 0) {
    return `${MINUS_SIGN}${formatCount(Math.abs(value))}`;
  }

  return "0";
};

/** Formats a non-negative churn magnitude as a negative display string (`−4` or `0`). */
export const formatNegativeCount = (magnitude: number) =>
  magnitude > 0 ? `${MINUS_SIGN}${formatCount(magnitude)}` : "0";

/** Formats an ISO calendar day (`YYYY-MM-DD`) as a compact UTC label (`Mar 30`). */
export const formatShortUtcDay = (isoDay: string) => {
  const parsed = new Date(`${isoDay}T00:00:00Z`);

  if (Number.isNaN(parsed.getTime())) {
    return isoDay;
  }

  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(parsed);
};

/** Formats an ISO calendar day (`YYYY-MM-DD`) with year for tooltip headers (`Mar 30, 2026`). */
export const formatMediumUtcDay = (isoDay: string) => {
  const parsed = new Date(`${isoDay}T00:00:00Z`);

  if (Number.isNaN(parsed.getTime())) {
    return isoDay;
  }

  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
    year: "numeric",
  }).format(parsed);
};
