import { Schema } from "effect";

import type { LiquidValue } from "./liquid-ast.ts";

const isString = Schema.is(Schema.String);
const isNumber = Schema.is(Schema.Number);
const isBoolean = Schema.is(Schema.Boolean);

/** Supported built-in Liquid filter names (lowercased). */
export const KNOWN_LIQUID_FILTERS = new Set([
  "capitalize",
  "currency",
  "date",
  "default",
  "downcase",
  "money",
  "round",
  "size",
  "strip",
  "truncate",
  "upcase",
]);

const MAX_DATE_FORMAT_LENGTH = 128;
const MAX_TRUNCATE_ELLIPSIS_LENGTH = 32;
const MAX_ROUND_PRECISION = 10;
const MAX_CURRENCY_MAGNITUDE = 1e15;
const SECONDS_TO_MS_THRESHOLD = 1e11;
const NUMBER_FORMAT_CACHE_LIMIT = 64;

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const MONTH_ABBR = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

const WEEKDAY_ABBR = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const ISO_DATE_PREFIX_PATTERN =
  /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})/u;

const CURRENCY_CODE_PATTERN = /^[A-Za-z]{3}$/u;

const numberFormatCache = new Map<string, Intl.NumberFormat>();

const isAsciiLetter = (code: number) =>
  (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);

const isAsciiAlnum = (code: number) =>
  isAsciiLetter(code) || (code >= 0x30 && code <= 0x39);

const isSafeLocaleTag = (locale: string) => {
  if (locale.length < 2 || locale.length > 35) {
    return false;
  }

  const parts = locale.split("-");

  if (parts.length === 0 || parts.length > 4) {
    return false;
  }

  const [primary = ""] = parts;

  if (primary.length < 2 || primary.length > 3) {
    return false;
  }

  for (let i = 0; i < primary.length; i += 1) {
    if (!isAsciiLetter(primary.codePointAt(i) ?? 0)) {
      return false;
    }
  }

  for (let p = 1; p < parts.length; p += 1) {
    const subtag = parts[p] ?? "";

    if (subtag.length < 1 || subtag.length > 8) {
      return false;
    }

    for (let i = 0; i < subtag.length; i += 1) {
      if (!isAsciiAlnum(subtag.codePointAt(i) ?? 0)) {
        return false;
      }
    }
  }

  return true;
};

const formatLiquidScalar = (value: LiquidValue) => {
  if (value === null || value === undefined) {
    return null;
  }

  if (isString(value)) {
    return value;
  }

  if (isNumber(value)) {
    return Number.isFinite(value) ? String(value) : null;
  }

  if (isBoolean(value)) {
    return String(value);
  }

  return null;
};

/** Converts a Liquid value to its final rendered string (empty string for null/objects/arrays). */
export const stringifyLiquidValue = (value: LiquidValue) =>
  formatLiquidScalar(value) ?? "";

const isMissingForDefault = (value: LiquidValue) => {
  if (value === null || value === undefined) {
    return true;
  }

  if (isString(value)) {
    return value.trim().length === 0;
  }

  if (isNumber(value)) {
    return !Number.isFinite(value);
  }

  if (isBoolean(value)) {
    return false;
  }

  return true;
};

const toFiniteNumber = (value: LiquidValue) => {
  if (isNumber(value)) {
    return Number.isFinite(value) ? value : null;
  }

  if (isString(value)) {
    const trimmed = value.trim();

    if (trimmed.length === 0) {
      return null;
    }

    const parsed = Number(trimmed);

    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
};

const isValidCalendarPrefix = (raw: string) => {
  const match = ISO_DATE_PREFIX_PATTERN.exec(raw);

  if (match?.groups === undefined) {
    return true;
  }

  const year = Number(match.groups.year);
  const month = Number(match.groups.month);
  const day = Number(match.groups.day);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }

  const probe = new Date(0);
  probe.setUTCFullYear(year, month - 1, day);

  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
};

const parseLiquidDate = (value: LiquidValue) => {
  if (isNumber(value)) {
    if (!Number.isFinite(value)) {
      return null;
    }

    const ms = Math.abs(value) < SECONDS_TO_MS_THRESHOLD ? value * 1000 : value;

    const date = new Date(ms);

    return Number.isNaN(date.getTime()) ? null : date;
  }

  if (!isString(value)) {
    return null;
  }

  const trimmed = value.trim();

  if (trimmed.length === 0 || trimmed.length > 64) {
    return null;
  }

  if (!isValidCalendarPrefix(trimmed)) {
    return null;
  }

  let normalized = trimmed;

  if (
    normalized.length >= 19 &&
    normalized[10] === " " &&
    ISO_DATE_PREFIX_PATTERN.test(normalized)
  ) {
    normalized = `${normalized.slice(0, 10)}T${normalized.slice(11)}`;
  }

  const hasZone =
    normalized.endsWith("Z") ||
    normalized.endsWith("z") ||
    (normalized.length > 10 &&
      (normalized.includes("+", 10) || normalized.includes("-", 10)));

  if (normalized.includes("T") && !hasZone) {
    normalized = `${normalized}Z`;
  }

  const date = new Date(normalized);

  return Number.isNaN(date.getTime()) ? null : date;
};

const pad2 = (value: number) => String(value).padStart(2, "0");

const pad3 = (value: number) => String(value).padStart(3, "0");

const dayOfYearUtc = (date: Date) => {
  const startOfYear = Date.UTC(date.getUTCFullYear(), 0, 1);

  const currentDay = Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate()
  );

  return Math.floor((currentDay - startOfYear) / 86_400_000) + 1;
};

const hour12Of = (date: Date) => {
  const hour24 = date.getUTCHours();

  return hour24 % 12 === 0 ? 12 : hour24 % 12;
};

const DATE_TOKEN_FORMATTERS = new Map<string, (date: Date) => string>([
  ["Y", (date) => String(date.getUTCFullYear()).padStart(4, "0")],
  ["y", (date) => pad2(Math.abs(date.getUTCFullYear()) % 100)],
  ["m", (date) => pad2(date.getUTCMonth() + 1)],
  ["-m", (date) => String(date.getUTCMonth() + 1)],
  ["d", (date) => pad2(date.getUTCDate())],
  ["-d", (date) => String(date.getUTCDate())],
  [
    "e",
    (date) => {
      const day = date.getUTCDate();

      return day < 10 ? ` ${day}` : String(day);
    },
  ],
  ["B", (date) => MONTH_NAMES[date.getUTCMonth()] ?? ""],
  ["b", (date) => MONTH_ABBR[date.getUTCMonth()] ?? ""],
  ["h", (date) => MONTH_ABBR[date.getUTCMonth()] ?? ""],
  ["A", (date) => WEEKDAY_NAMES[date.getUTCDay()] ?? ""],
  ["a", (date) => WEEKDAY_ABBR[date.getUTCDay()] ?? ""],
  ["H", (date) => pad2(date.getUTCHours())],
  ["-H", (date) => String(date.getUTCHours())],
  ["I", (date) => pad2(hour12Of(date))],
  ["-I", (date) => String(hour12Of(date))],
  ["M", (date) => pad2(date.getUTCMinutes())],
  ["S", (date) => pad2(date.getUTCSeconds())],
  ["p", (date) => (date.getUTCHours() < 12 ? "AM" : "PM")],
  ["P", (date) => (date.getUTCHours() < 12 ? "am" : "pm")],
  ["Z", () => "UTC"],
  ["z", () => "+0000"],
  ["s", (date) => String(Math.floor(date.getTime() / 1000))],
  [
    "F",
    (date) =>
      `${String(date.getUTCFullYear()).padStart(4, "0")}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`,
  ],
  [
    "T",
    (date) =>
      `${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}:${pad2(date.getUTCSeconds())}`,
  ],
  ["R", (date) => `${pad2(date.getUTCHours())}:${pad2(date.getUTCMinutes())}`],
  ["w", (date) => String(date.getUTCDay())],
  [
    "u",
    (date) => {
      const day = date.getUTCDay();

      return String(day === 0 ? 7 : day);
    },
  ],
  ["j", (date) => pad3(dayOfYearUtc(date))],
  ["%", () => "%"],
]);

const formatUtcDate = (date: Date, rawFormat: string) => {
  const format =
    rawFormat.length > MAX_DATE_FORMAT_LENGTH
      ? rawFormat.slice(0, MAX_DATE_FORMAT_LENGTH)
      : rawFormat;

  const parts: string[] = [];
  let i = 0;

  while (i < format.length) {
    const ch = format[i] ?? "";

    if (ch !== "%" || i + 1 >= format.length) {
      parts.push(ch);
      i += 1;
      continue;
    }

    const next = format[i + 1] ?? "";

    if (next === "-" && i + 2 < format.length) {
      const formatter = DATE_TOKEN_FORMATTERS.get(`-${format[i + 2] ?? ""}`);

      if (formatter !== undefined) {
        parts.push(formatter(date));
        i += 3;
        continue;
      }
    }

    const formatter = DATE_TOKEN_FORMATTERS.get(next);

    if (formatter !== undefined) {
      parts.push(formatter(date));
      i += 2;
      continue;
    }

    parts.push("%", next);
    i += 2;
  }

  return parts.join("");
};

const getCurrencyFormatter = (currencyCode: string, locale: string) => {
  const safeCurrency = CURRENCY_CODE_PATTERN.test(currencyCode)
    ? currencyCode.toUpperCase()
    : "USD";

  const safeLocale = isSafeLocaleTag(locale) ? locale : "en-US";
  const cacheKey = `${safeLocale}|${safeCurrency}`;
  const cached = numberFormatCache.get(cacheKey);

  if (cached !== undefined) {
    return cached;
  }

  let formatter: Intl.NumberFormat;

  try {
    formatter = new Intl.NumberFormat(safeLocale, {
      currency: safeCurrency,
      style: "currency",
    });
  } catch {
    try {
      formatter = new Intl.NumberFormat("en-US", {
        currency: safeCurrency,
        style: "currency",
      });
    } catch {
      formatter = new Intl.NumberFormat("en-US", {
        currency: "USD",
        style: "currency",
      });
    }
  }

  if (numberFormatCache.size >= NUMBER_FORMAT_CACHE_LIMIT) {
    const oldest = numberFormatCache.keys().next().value;

    if (oldest !== undefined) {
      numberFormatCache.delete(oldest);
    }
  }

  numberFormatCache.set(cacheKey, formatter);

  return formatter;
};

const applyCurrencyFilter = (
  value: LiquidValue,
  args: readonly LiquidValue[]
) => {
  if (value === null || value === undefined) {
    return "";
  }

  const numeric = toFiniteNumber(value);

  if (numeric === null || Math.abs(numeric) > MAX_CURRENCY_MAGNITUDE) {
    return formatLiquidScalar(value) ?? "";
  }

  const currencyArg = formatLiquidScalar(args[0])?.trim() ?? "USD";
  const localeArg = formatLiquidScalar(args[1])?.trim() ?? "en-US";

  return getCurrencyFormatter(currencyArg, localeArg).format(numeric);
};

const applyDateFilter = (value: LiquidValue, args: readonly LiquidValue[]) => {
  if (value === null || value === undefined) {
    return "";
  }

  if (isString(value) && value.trim().length === 0) {
    return "";
  }

  const parsed = parseLiquidDate(value);

  if (parsed === null) {
    return formatLiquidScalar(value) ?? "";
  }

  const formatArg = formatLiquidScalar(args[0]);

  const format =
    formatArg !== null && formatArg.length > 0 ? formatArg : "%Y-%m-%d";

  return formatUtcDate(parsed, format);
};

const applyTruncateFilter = (
  value: LiquidValue,
  args: readonly LiquidValue[]
) => {
  const text = stringifyLiquidValue(value);
  const rawMax = toFiniteNumber(args[0]);
  const maxLength = rawMax === null ? 50 : Math.max(0, Math.floor(rawMax));
  const rawEllipsis = formatLiquidScalar(args[1]);

  const ellipsis =
    rawEllipsis === null
      ? "..."
      : rawEllipsis.slice(0, MAX_TRUNCATE_ELLIPSIS_LENGTH);

  const chars = [...text];

  if (chars.length <= maxLength) {
    return text;
  }

  const ellipsisChars = [...ellipsis];

  if (maxLength <= ellipsisChars.length) {
    return ellipsisChars.slice(0, maxLength).join("");
  }

  return `${chars.slice(0, maxLength - ellipsisChars.length).join("")}${ellipsis}`;
};

const applySizeFilter = (value: LiquidValue) => {
  if (
    value === null ||
    value === undefined ||
    isNumber(value) ||
    isBoolean(value)
  ) {
    return 0;
  }

  if (isString(value) || Array.isArray(value)) {
    return value.length;
  }

  return Object.keys(value).length;
};

const applyRoundFilter = (value: LiquidValue, args: readonly LiquidValue[]) => {
  const numeric = toFiniteNumber(value);

  if (numeric === null) {
    return formatLiquidScalar(value) ?? "";
  }

  const rawPrecision = toFiniteNumber(args[0]);

  const precision =
    rawPrecision === null
      ? 0
      : Math.min(MAX_ROUND_PRECISION, Math.max(0, Math.floor(rawPrecision)));

  if (precision === 0) {
    return Math.round(numeric);
  }

  const factor = 10 ** precision;
  const scaled = Math.round((numeric + Number.EPSILON) * factor) / factor;

  return Number.isFinite(scaled) ? scaled : numeric;
};

const applyCapitalizeFilter = (value: LiquidValue) => {
  const text = stringifyLiquidValue(value);

  if (text.length === 0) {
    return "";
  }

  const chars = [...text];
  const [first = ""] = chars;

  return `${first.toUpperCase()}${chars.slice(1).join("").toLowerCase()}`;
};

type FilterHandler = (
  value: LiquidValue,
  args: readonly LiquidValue[]
) => LiquidValue;

const FILTER_HANDLERS = new Map<string, FilterHandler>([
  [
    "default",
    (value, args) => (isMissingForDefault(value) ? (args[0] ?? "") : value),
  ],
  ["upcase", (value) => stringifyLiquidValue(value).toUpperCase()],
  ["downcase", (value) => stringifyLiquidValue(value).toLowerCase()],
  ["capitalize", (value) => applyCapitalizeFilter(value)],
  ["strip", (value) => stringifyLiquidValue(value).trim()],
  ["truncate", applyTruncateFilter],
  ["size", (value) => applySizeFilter(value)],
  ["round", applyRoundFilter],
  ["date", applyDateFilter],
  ["currency", applyCurrencyFilter],
  ["money", applyCurrencyFilter],
]);

/** Evaluates one built-in Liquid filter deterministically without throwing. */
export const applyLiquidFilter = (
  name: string,
  value: LiquidValue,
  args: readonly LiquidValue[]
) => {
  const handler = FILTER_HANDLERS.get(name);

  if (handler === undefined) {
    return value;
  }

  return handler(value, args);
};
