import { DateTime, Effect, Schema } from "effect";

import { ListIdSchema } from "../ids.ts";
import { ListName } from "./list.ts";

/**
 * Whether a Contact receives Campaigns sent to a List. Only `subscribed`
 * does; `pending` is waiting for double opt-in confirmation.
 */
export const SubscriptionStatusSchema = Schema.Literals([
  "subscribed",
  "pending",
  "unsubscribed",
]);

export type SubscriptionStatus = typeof SubscriptionStatusSchema.Type;

/**
 * Legal basis backing a Contact's Subscription (CASL / GDPR).
 * - `express`: affirmative opt-in, never expires automatically.
 * - `implied_purchase`: CASL existing business relationship (purchase), expires 2 years after consent.
 * - `implied_inquiry`: CASL existing inquiry relationship, expires 6 months after consent.
 * - `legitimate_interest`: GDPR legitimate interest, no automatic CASL expiry.
 */
export const ConsentLegalBasisSchema = Schema.Literals([
  "express",
  "implied_purchase",
  "implied_inquiry",
  "legitimate_interest",
]);

export type ConsentLegalBasis = typeof ConsentLegalBasisSchema.Type;

const CASL_IMPLIED_PURCHASE_MONTHS = 24;

const CASL_IMPLIED_INQUIRY_MONTHS = 6;

const MS_PER_DAY = 86_400_000;

const addUtcMonths = (date: Date, months: number) => {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  const targetMonthIndex = month + months;
  const targetYear = year + Math.floor(targetMonthIndex / 12);
  const targetMonth = ((targetMonthIndex % 12) + 12) % 12;

  const lastDayOfTargetMonth = new Date(
    Date.UTC(targetYear, targetMonth + 1, 0)
  ).getUTCDate();

  const clampedDay = Math.min(day, lastDayOfTargetMonth);

  return new Date(
    Date.UTC(
      targetYear,
      targetMonth,
      clampedDay,
      date.getUTCHours(),
      date.getUTCMinutes(),
      date.getUTCSeconds(),
      date.getUTCMilliseconds()
    )
  );
};

/**
 * Returns whether a legal basis supports an automatic consent expiry date.
 * Only implied CASL bases (`implied_purchase` and `implied_inquiry`) may set
 * `consentExpiresAt`.
 */
export const legalBasisSupportsExpiry = (legalBasis: ConsentLegalBasis) =>
  legalBasis === "implied_purchase" || legalBasis === "implied_inquiry";

/**
 * Computes the default CASL `consentExpiresAt` timestamp for a given legal
 * basis and reference instant:
 * - `implied_purchase`: +2 years (24 calendar months)
 * - `implied_inquiry`: +6 calendar months
 * - `express` / `legitimate_interest`: `null` (no expiry)
 */
export const defaultConsentExpiresAt = (
  legalBasis: ConsentLegalBasis,
  fromDate: DateTime.Utc
) => {
  if (legalBasis === "implied_purchase") {
    return DateTime.fromDateUnsafe(
      addUtcMonths(DateTime.toDateUtc(fromDate), CASL_IMPLIED_PURCHASE_MONTHS)
    );
  }

  if (legalBasis === "implied_inquiry") {
    return DateTime.fromDateUnsafe(
      addUtcMonths(DateTime.toDateUtc(fromDate), CASL_IMPLIED_INQUIRY_MONTHS)
    );
  }

  return null;
};

/**
 * Resolves the effective `(legalBasis, consentExpiresAt)` pair for a write.
 * Explicit `consentExpiresAt` overrides the default for implied bases; passing
 * a non-null `consentExpiresAt` on `express` or `legitimate_interest` fails
 * validation so API, domain, and Postgres CHECK constraints stay aligned.
 */
export const resolveConsentExpiryInput = (
  legalBasis: ConsentLegalBasis,
  explicitExpiresAt: DateTime.Utc | null | undefined,
  fromDate: DateTime.Utc
) => {
  if (!legalBasisSupportsExpiry(legalBasis)) {
    if (explicitExpiresAt !== undefined && explicitExpiresAt !== null) {
      return {
        detail:
          "Consent expiry can only be set for implied_purchase or implied_inquiry legal bases.",
        ok: false as const,
      };
    }

    return {
      consentExpiresAt: null,
      legalBasis,
      ok: true as const,
    };
  }

  if (explicitExpiresAt === undefined || explicitExpiresAt === null) {
    return {
      consentExpiresAt: defaultConsentExpiresAt(legalBasis, fromDate),
      legalBasis,
      ok: true as const,
    };
  }

  return {
    consentExpiresAt: explicitExpiresAt,
    legalBasis,
    ok: true as const,
  };
};

const LEGAL_BASIS_RANK: Readonly<Record<ConsentLegalBasis, number>> = {
  express: 3,
  implied_inquiry: 0,
  implied_purchase: 1,
  legitimate_interest: 2,
};

/** Returns the numeric monotonic rank for `legalBasis` (higher is stronger). */
export const legalBasisRank = (legalBasis: ConsentLegalBasis) =>
  LEGAL_BASIS_RANK[legalBasis];

/**
 * Returns `true` when `consentExpiresAt` is set and at or before `now`
 * (matching Postgres `consent_expires_at <= now()`).
 */
export const isSubscriptionConsentExpired = (
  subscription: { readonly consentExpiresAt: DateTime.Utc | null },
  now: DateTime.Utc
) =>
  subscription.consentExpiresAt !== null &&
  DateTime.toEpochMillis(subscription.consentExpiresAt) <=
    DateTime.toEpochMillis(now);

/**
 * Returns `true` when a Subscription is `subscribed` and its consent has not
 * expired as of `now`.
 */
export const isSubscriptionActive = (
  subscription: {
    readonly consentExpiresAt: DateTime.Utc | null;
    readonly status: SubscriptionStatus;
  },
  now: DateTime.Utc
) =>
  subscription.status === "subscribed" &&
  !isSubscriptionConsentExpired(subscription, now);

/**
 * Returns whole days remaining until consent expiry (rounded up when positive),
 * `0` or negative when expired, or `null` when the Subscription has no expiry.
 */
export const daysUntilConsentExpiry = (
  subscription: { readonly consentExpiresAt: DateTime.Utc | null },
  now: DateTime.Utc
) => {
  if (subscription.consentExpiresAt === null) {
    return null;
  }

  const diffMs =
    DateTime.toEpochMillis(subscription.consentExpiresAt) -
    DateTime.toEpochMillis(now);

  return diffMs <= 0
    ? Math.floor(diffMs / MS_PER_DAY)
    : Math.ceil(diffMs / MS_PER_DAY);
};

const CSV_LEGAL_BASIS_ALIASES = new Map<string, ConsentLegalBasis>([
  ["express", "express"],
  ["explicit", "express"],
  ["opt-in", "express"],
  ["opt_in", "express"],
  ["double_opt_in", "express"],
  ["double-opt-in", "express"],
  ["implied_purchase", "implied_purchase"],
  ["implied-purchase", "implied_purchase"],
  ["implied purchase", "implied_purchase"],
  ["purchase", "implied_purchase"],
  ["implied_inquiry", "implied_inquiry"],
  ["implied-inquiry", "implied_inquiry"],
  ["implied inquiry", "implied_inquiry"],
  ["inquiry", "implied_inquiry"],
  ["legitimate_interest", "legitimate_interest"],
  ["legitimate-interest", "legitimate_interest"],
  ["legitimate interest", "legitimate_interest"],
]);

/**
 * Parses a CSV cell into a `ConsentLegalBasis`, returning `null` for blank
 * cells (meaning "leave existing untouched") or an error message if invalid.
 */
export const parseCsvLegalBasisValue = (raw: string) => {
  const normalized = raw.trim().toLowerCase();

  if (normalized === "") {
    return { ok: true as const, value: null };
  }

  const matched = CSV_LEGAL_BASIS_ALIASES.get(normalized);

  if (matched === undefined) {
    return {
      detail:
        "Expected legal basis (express, implied_purchase, implied_inquiry, or legitimate_interest).",
      ok: false as const,
    };
  }

  return { ok: true as const, value: matched };
};

const ISO_CONSENT_EXPIRES_AT =
  /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})(?:[T ](?<hour>\d{2}):(?<minute>\d{2})(?::(?<second>\d{2})(?:\.(?<fraction>\d{1,9}))?)?(?<tz>[Zz]|[+-](?<tzHour>\d{2}):(?<tzMinute>\d{2}))?)?$/u;

const INVALID_EXPIRY_FORMAT_DETAIL =
  "Expected an ISO date or timestamp (for example 2028-04-15 or 2028-04-15T00:00:00Z).";

const isValidCalendarDate = (year: number, month: number, day: number) => {
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }

  const check = new Date(0);
  check.setUTCFullYear(year, month - 1, day);

  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() + 1 === month &&
    check.getUTCDate() === day
  );
};

const buildNormalizedIsoTimestamp = (
  groups: Readonly<Record<string, string | undefined>>
) => {
  const datePart = `${groups.year}-${groups.month}-${groups.day}`;

  if (groups.hour === undefined || groups.minute === undefined) {
    return `${datePart}T00:00:00.000Z`;
  }

  const hour = Number(groups.hour);
  const minute = Number(groups.minute);
  const second = groups.second === undefined ? 0 : Number(groups.second);

  if (hour > 23 || minute > 59 || second > 59) {
    return null;
  }

  if (
    groups.tzHour !== undefined &&
    groups.tzMinute !== undefined &&
    (Number(groups.tzHour) > 23 || Number(groups.tzMinute) > 59)
  ) {
    return null;
  }

  const normalizedSecond = groups.second ?? "00";
  const normalizedMs = (groups.fraction ?? "").padEnd(3, "0").slice(0, 3);

  const normalizedTz =
    groups.tz === undefined || groups.tz === "z" || groups.tz === "Z"
      ? "Z"
      : groups.tz;

  return `${datePart}T${groups.hour}:${groups.minute}:${normalizedSecond}.${normalizedMs}${normalizedTz}`;
};

/**
 * Parses a CSV cell into a UTC `consentExpiresAt` timestamp, accepting strict
 * ISO 8601 datetimes (`YYYY-MM-DD[T ]HH:MM[:SS[.fraction]][Z|±HH:MM]`,
 * defaulting to UTC when no timezone offset is present) or `YYYY-MM-DD` dates
 * (interpreted as `00:00:00Z`). Returns `null` for blank cells (meaning "leave
 * existing untouched").
 */
export const parseCsvConsentExpiresAtValue = (raw: string) => {
  const trimmed = raw.trim();

  if (trimmed === "") {
    return { ok: true as const, value: null };
  }

  const match = ISO_CONSENT_EXPIRES_AT.exec(trimmed);
  const groups = match?.groups;

  if (groups === undefined) {
    return {
      detail: INVALID_EXPIRY_FORMAT_DETAIL,
      ok: false as const,
    };
  }

  if (
    !isValidCalendarDate(
      Number(groups.year),
      Number(groups.month),
      Number(groups.day)
    )
  ) {
    return {
      detail: "Expected a valid calendar date in YYYY-MM-DD format.",
      ok: false as const,
    };
  }

  const isoCandidate = buildNormalizedIsoTimestamp(groups);

  if (isoCandidate === null) {
    return {
      detail: INVALID_EXPIRY_FORMAT_DETAIL,
      ok: false as const,
    };
  }

  const parsedMs = Date.parse(isoCandidate);

  if (Number.isNaN(parsedMs)) {
    return {
      detail: INVALID_EXPIRY_FORMAT_DETAIL,
      ok: false as const,
    };
  }

  return {
    ok: true as const,
    value: DateTime.fromDateUnsafe(new Date(parsedMs)),
  };
};

const ConsentSourceSchema = Schema.Literals([
  "api",
  "automation",
  "double-opt-in",
  "import",
  "incoming-webhook",
  "member",
  "preferences",
  "reconfirm-link",
  "signup-form",
]);

/**
 * A Contact's Subscription to one List: the List's ID and name, its status,
 * legal basis and optional CASL expiry timestamp, how and when consent was
 * recorded (`null` while pending or before consent tracking), when it began,
 * and when its status last changed.
 */
export class Subscription extends Schema.Class<Subscription>("Subscription")({
  listId: ListIdSchema,
  listName: ListName,
  status: SubscriptionStatusSchema,
  legalBasis: ConsentLegalBasisSchema.pipe(
    Schema.withConstructorDefault(Effect.succeed("express" as const))
  ),
  consentExpiresAt: Schema.NullOr(Schema.DateTimeUtc).pipe(
    Schema.withConstructorDefault(Effect.succeed(null))
  ),
  consentSource: Schema.NullOr(ConsentSourceSchema),
  consentedAt: Schema.NullOr(Schema.DateTimeUtc),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
}) {}
