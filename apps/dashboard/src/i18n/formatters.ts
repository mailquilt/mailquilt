import type { DashboardUiLocale } from "@repo/domain";
import { DateTime, Predicate } from "effect";

export type FormattableDate = Date | DateTime.Utc | number | string;

const DEFAULT_DATE_OPTIONS: Intl.DateTimeFormatOptions = {
  dateStyle: "medium",
};

const DEFAULT_DATE_TIME_OPTIONS: Intl.DateTimeFormatOptions = {
  dateStyle: "medium",
  timeStyle: "short",
};

const DEFAULT_PERCENT_OPTIONS: Intl.NumberFormatOptions = {
  maximumFractionDigits: 1,
};

const toJsDate = (value: FormattableDate) => {
  if (value instanceof Date) {
    return value;
  }

  if (Predicate.isNumber(value) || Predicate.isString(value)) {
    return new Date(value);
  }

  return DateTime.toDate(value);
};

/**
 * Formats a calendar date using the viewer's active dashboard UI locale
 * (independent of Organization `recipientLocale`).
 */
export const formatLocaleDate = (
  value: FormattableDate,
  locale: DashboardUiLocale,
  options: Intl.DateTimeFormatOptions = DEFAULT_DATE_OPTIONS
) => {
  const date = toJsDate(value);

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return new Intl.DateTimeFormat(locale, options).format(date);
};

/**
 * Formats a date and time using the viewer's active dashboard UI locale
 * (independent of Organization `recipientLocale`).
 */
export const formatLocaleDateTime = (
  value: FormattableDate,
  locale: DashboardUiLocale,
  options: Intl.DateTimeFormatOptions = DEFAULT_DATE_TIME_OPTIONS
) => {
  const date = toJsDate(value);

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return new Intl.DateTimeFormat(locale, options).format(date);
};

/**
 * Formats a numeric value using the viewer's active dashboard UI locale.
 */
export const formatLocaleNumber = (
  value: number,
  locale: DashboardUiLocale,
  options?: Intl.NumberFormatOptions
) => new Intl.NumberFormat(locale, options).format(value);

/**
 * Formats a ratio (for example `0.245` -> `"24.5%"`) as a percentage using the
 * viewer's active dashboard UI locale.
 */
export const formatLocalePercent = (
  value: number,
  locale: DashboardUiLocale,
  options: Intl.NumberFormatOptions = DEFAULT_PERCENT_OPTIONS
) =>
  new Intl.NumberFormat(locale, {
    ...options,
    style: "percent",
  }).format(value);
