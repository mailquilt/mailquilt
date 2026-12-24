import { DateTime, Schema } from "effect";

import type { ListId } from "../ids.ts";
import type { SubscriptionStatus } from "../lists/subscription.ts";
import type { ContactFieldValue } from "./contact-field.ts";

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

/** Formats the header row for a Contact CSV export. */
export const formatContactCsvHeader = (
  fields: readonly ContactCsvFieldColumn[],
  lists: readonly ContactCsvListColumn[]
) =>
  formatCsvRow([
    "email",
    "created_at",
    "opted_out_at",
    ...fields.map((field) => field.key),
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
