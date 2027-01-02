import type { DashboardUiLocale } from "@repo/domain";
import { DateTime } from "effect";

const BYTES_PER_KB = 1024;
const BYTES_PER_MB = BYTES_PER_KB * BYTES_PER_KB;

/** A whole number as people read it: 1,204. */
export const formatCount = (value: number, locale: DashboardUiLocale = "en") =>
  value.toLocaleString(locale);

/** A paginated total as people read it: "1,204", or "10,000+" when capped (ADR 0008). */
export const formatCappedCount = (
  count: number,
  capped = false,
  locale: DashboardUiLocale = "en"
) => (capped ? `${formatCount(count, locale)}+` : formatCount(count, locale));

/**
 * A file size as people read it: "0 B", "1 KB", "10.1 MB". Megabyte values
 * round up to the tenth so a file slightly over a limit (such as 10 MiB)
 * never displays as the limit itself.
 */
export const formatSize = (bytes: number, locale: DashboardUiLocale = "en") => {
  if (bytes <= 0) {
    return "0 B";
  }

  if (bytes < BYTES_PER_MB) {
    return `${formatCount(Math.max(1, Math.round(bytes / BYTES_PER_KB)), locale)} KB`;
  }

  const megabytes = Math.ceil((bytes / BYTES_PER_MB) * 10) / 10;

  return `${megabytes.toLocaleString(locale, { maximumFractionDigits: 1 })} MB`;
};

/** "1 row", "1,204 rows". */
export const formatRows = (count: number, locale: DashboardUiLocale = "en") =>
  `${formatCount(count, locale)} ${count === 1 ? "row" : "rows"}`;

/** A day as the audience tables show it: "Nov 22", with the year when it isn't this one. */
export const formatDay = (
  date: DateTime.Utc,
  locale: DashboardUiLocale = "en"
) => {
  const value = DateTime.toDate(date);

  return value.getFullYear() === new Date().getFullYear()
    ? value.toLocaleDateString(locale, { day: "numeric", month: "short" })
    : value.toLocaleDateString(locale, {
        day: "numeric",
        month: "short",
        year: "numeric",
      });
};

/** A date and 24-hour time for audit ledgers: "Dec 14, 2026, 09:18". */
export const formatDateTime = (
  date: DateTime.Utc,
  locale: DashboardUiLocale = "en"
) =>
  DateTime.toDate(date).toLocaleString(locale === "en" ? "en-US" : locale, {
    day: "numeric",
    hour: "2-digit",
    hour12: false,
    minute: "2-digit",
    month: "short",
    year: "numeric",
  });

/** Ends a phrase cleanly with one period, avoiding "Co.." when a name already ends in ".". */
export const sentenceEnd = (text: string) =>
  text.endsWith(".") ? text : `${text}.`;

/** A zero-width space: where a line may break, unseen. */
export const WRAP_POINT = String.fromCodePoint(0x20_0b);

/**
 * An email address that a line can break only after its "@" or a dot,
 * never mid-word or before its ending: "wholesale@" / "fernhillcoffee.com".
 * For text that wraps, such as a toast's title.
 */
export const wrappableAddress = (address: string) => {
  const parts = address.split(/(?<=[@.])/u);
  const ending = parts.at(-1);
  const beforeEnding = parts.at(-2);

  if (
    ending !== undefined &&
    beforeEnding !== undefined &&
    beforeEnding.endsWith(".")
  ) {
    parts.splice(-2, 2, `${beforeEnding}${ending}`);
  }

  return parts.join(WRAP_POINT);
};
