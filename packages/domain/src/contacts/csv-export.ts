import { DateTime, Schema } from "effect";

import type { ListId } from "../ids.ts";
import type { SubscriptionStatus } from "../lists/subscription.ts";
import type { SuppressionReason } from "../suppressions/suppression-reason.ts";
import type { ContactFieldValue } from "./contact-field.ts";
import type { EmailFrequency } from "./email-frequency.ts";

const FORMULA_INJECTION_PREFIX = /^[=+\-@\t\r]/u;

const NEEDS_CSV_QUOTING = /[",\r\n]/u;

const isBoolean = Schema.is(Schema.Boolean);

const isNumber = Schema.is(Schema.Number);

/** A custom field column included in a Contact CSV export. */
export interface ContactCsvFieldColumn {
  readonly key: string;
}

/** A List subscription-status column included in a Contact CSV export. */
export interface ContactCsvListColumn {
  readonly id: ListId;
  readonly name: string;
}

/** One Contact row to serialize into a Contact CSV export. */
export interface ContactCsvRow {
  readonly email: string;
  readonly createdAt: DateTime.Utc;
  readonly optedOutAt: DateTime.Utc | null;
  readonly snoozedUntil?: DateTime.Utc | null | undefined;
  readonly emailFrequency?: EmailFrequency | undefined;
  readonly fields: Readonly<Record<string, ContactFieldValue>>;
  readonly subscriptions: ReadonlyMap<ListId, SubscriptionStatus>;
}

/**
 * Escapes one CSV cell for spreadsheet safety and RFC 4180 compliance.
 *
 * Cells starting with `=`, `+`, `-`, `@`, tab, or carriage return are prefixed
 * with a single quote (`'`) so spreadsheet applications never evaluate them as
 * formulas. Cells containing commas, double quotes, or line breaks are wrapped
 * in double quotes with internal double quotes doubled.
 */
export const escapeCsvCell = (value: string) => {
  const formulaSafe = FORMULA_INJECTION_PREFIX.test(value)
    ? `'${value}`
    : value;

  if (!NEEDS_CSV_QUOTING.test(formulaSafe)) {
    return formulaSafe;
  }

  return `"${formulaSafe.replaceAll('"', '""')}"`;
};

/** Formats one CSV row with RFC 4180 quoting, formula escaping, and CRLF ending. */
export const formatCsvRow = (cells: readonly string[]) =>
  `${cells.map(escapeCsvCell).join(",")}\r\n`;

/** Formats a Contact custom field value for CSV output. */
export const formatContactFieldCsvValue = (
  value: ContactFieldValue | undefined
) => {
  if (value === undefined) {
    return "";
  }

  if (isBoolean(value)) {
    return value ? "true" : "false";
  }

  if (isNumber(value)) {
    return String(value);
  }

  return value;
};

const BUILTIN_CONTACT_CSV_COLUMNS = new Set([
  "email",
  "created_at",
  "opted_out_at",
  "snoozed_until",
  "email_frequency",
]);

/** Formats the header row for a Contact CSV export. */
export const formatContactCsvHeader = (
  fields: readonly ContactCsvFieldColumn[],
  lists: readonly ContactCsvListColumn[]
) =>
  formatCsvRow([
    "email",
    "created_at",
    "opted_out_at",
    "snoozed_until",
    "email_frequency",
    ...fields.map((field) =>
      BUILTIN_CONTACT_CSV_COLUMNS.has(field.key)
        ? `field.${field.key}`
        : field.key
    ),
    ...lists.map((list) => `list:${list.name}`),
  ]);

/** Formats one Contact row for a Contact CSV export. */
export const formatContactCsvRow = (
  contact: ContactCsvRow,
  fields: readonly ContactCsvFieldColumn[],
  lists: readonly ContactCsvListColumn[]
) =>
  formatCsvRow([
    contact.email,
    DateTime.formatIso(contact.createdAt),
    contact.optedOutAt === null ? "" : DateTime.formatIso(contact.optedOutAt),
    contact.snoozedUntil === null || contact.snoozedUntil === undefined
      ? ""
      : DateTime.formatIso(contact.snoozedUntil),
    contact.emailFrequency ?? "all",
    ...fields.map((field) =>
      formatContactFieldCsvValue(
        Object.hasOwn(contact.fields, field.key)
          ? contact.fields[field.key]
          : undefined
      )
    ),
    ...lists.map((list) => contact.subscriptions.get(list.id) ?? ""),
  ]);

/** Formats a batch of Contact rows into one CSV chunk. */
export const formatContactCsvRows = (
  contacts: readonly ContactCsvRow[],
  fields: readonly ContactCsvFieldColumn[],
  lists: readonly ContactCsvListColumn[]
) => {
  let output = "";

  for (const contact of contacts) {
    output += formatContactCsvRow(contact, fields, lists);
  }

  return output;
};

/** One Suppression row to serialize into a Suppression CSV export. */
export interface SuppressionCsvRow {
  readonly email: string | null;
  readonly keyedHashPrefix?: string | null;
  readonly reason: SuppressionReason;
  readonly createdAt: DateTime.Utc;
}

/** Formats the header row for a Suppression CSV export. */
export const formatSuppressionCsvHeader = () =>
  formatCsvRow(["email", "reason", "created_at"]);

const formatSuppressionCsvEmail = (row: SuppressionCsvRow) => {
  if (row.email !== null) {
    return row.email;
  }

  return row.keyedHashPrefix === undefined || row.keyedHashPrefix === null
    ? "[erased]"
    : `[erased:${row.keyedHashPrefix}]`;
};

const formatSuppressionCsvRow = (row: SuppressionCsvRow) =>
  formatCsvRow([
    formatSuppressionCsvEmail(row),
    row.reason,
    DateTime.formatIso(row.createdAt),
  ]);

/** Formats a batch of Suppression rows into one CSV chunk. */
export const formatSuppressionCsvRows = (
  rows: readonly SuppressionCsvRow[]
) => {
  let output = "";

  for (const row of rows) {
    output += formatSuppressionCsvRow(row);
  }

  return output;
};

/** One Contact Import skipped row to serialize into a CSV export. */
export interface ContactImportSkippedRowCsvRow {
  readonly rowNumber: number;
  readonly email: string | null;
  readonly reason: string;
}

/** Formats the header row for a Contact Import skipped-rows CSV export. */
export const formatContactImportSkippedRowCsvHeader = () =>
  formatCsvRow(["row_number", "email", "reason"]);

const formatContactImportSkippedRowCsvRow = (
  row: ContactImportSkippedRowCsvRow
) => formatCsvRow([String(row.rowNumber), row.email ?? "", row.reason]);

/** Formats a batch of Contact Import skipped rows into one CSV chunk. */
export const formatContactImportSkippedRowCsvRows = (
  rows: readonly ContactImportSkippedRowCsvRow[]
) => {
  let output = "";

  for (const row of rows) {
    output += formatContactImportSkippedRowCsvRow(row);
  }

  return output;
};

const UNSAFE_FILENAME_CHARS = /[^a-zA-Z0-9._-]+/gu;
const CSV_EXTENSION = /\.csv$/iu;
const LEADING_DOTS_OR_DASHES = /^[.-]+/u;
const MAX_SKIPPED_EXPORT_BASENAME_LENGTH = 120;

/**
 * Builds a header-safe download filename for a Contact Import skipped-rows
 * CSV export, stripping unsafe characters and any trailing `.csv` extension.
 */
export const formatSkippedRowsCsvFilename = (
  filename: string | null,
  importId: string
) => {
  const safeBase = (filename ?? importId)
    .replaceAll(UNSAFE_FILENAME_CHARS, "-")
    .replace(CSV_EXTENSION, "")
    .replace(LEADING_DOTS_OR_DASHES, "")
    .slice(0, MAX_SKIPPED_EXPORT_BASENAME_LENGTH);

  return `skipped-${safeBase === "" ? importId : safeBase}.csv`;
};
