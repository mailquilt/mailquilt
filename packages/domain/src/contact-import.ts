import { Schema } from "effect";

import {
  ContactFieldKey,
  isValidIsoDate,
  MAX_CONTACT_FIELD_TEXT_LENGTH,
} from "./contact-field.ts";
import type {
  ContactFieldType,
  FieldValidationResult,
  TypedContactFieldValue,
} from "./contact-field.ts";
import { Count } from "./count.ts";
import { ContactImportIdSchema, ListIdSchema } from "./ids.ts";

/** Maximum byte size of an uploaded CSV file (10 MiB). */
export const MAX_CSV_IMPORT_BYTES = 10 * 1024 * 1024;

/** Maximum number of columns accepted in an uploaded CSV file. */
export const MAX_CSV_IMPORT_COLUMNS = 100;

/** Maximum number of data rows accepted in an uploaded CSV file. */
export const MAX_CSV_IMPORT_ROWS = 100_000;

/** Number of leading data rows kept on the import record for column-mapping previews. */
export const MAX_CSV_IMPORT_SAMPLE_ROWS = 5;

/** Maximum number of Lists a single CSV import can subscribe Contacts to. */
export const MAX_CSV_IMPORT_LISTS = 20;

/** Maximum length of the optional display filename attached to a CSV import. */
export const MAX_CSV_IMPORT_FILENAME_LENGTH = 255;

/** Maximum character length of a single CSV cell during streaming ingestion. */
export const MAX_CSV_IMPORT_CELL_LENGTH = 4096;

const noNulCharacters = Schema.makeFilter(
  (value: string) => !value.includes("\0"),
  { message: "Text cannot contain NUL characters." }
);

/** Optional display filename for an uploaded CSV import. */
export const ContactImportFilename = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a filename." }),
  Schema.isMaxLength(MAX_CSV_IMPORT_FILENAME_LENGTH, {
    message: `Use at most ${MAX_CSV_IMPORT_FILENAME_LENGTH} characters.`,
  }),
  noNulCharacters
);

/** Lifecycle state of a Contact CSV import job. */
export const ContactImportStatusSchema = Schema.Literals([
  "pending_mapping",
  "queued",
  "processing",
  "completed",
  "failed",
]);

export type ContactImportStatus = typeof ContactImportStatusSchema.Type;

/** Zero-based index into a CSV import's `headers` array. */
export const ContactImportColumnIndex = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThan(MAX_CSV_IMPORT_COLUMNS)
);

/**
 * Column-to-field mapping for a CSV import. `emailColumn` selects which CSV
 * column holds Contact email addresses; `fields` maps Organization-defined
 * Contact custom field keys to their CSV column indices. Any column not
 * referenced is ignored.
 */
export const ContactImportMappingSchema = Schema.Struct({
  emailColumn: ContactImportColumnIndex,
  fields: Schema.Record(ContactFieldKey, ContactImportColumnIndex),
});

export type ContactImportMapping = typeof ContactImportMappingSchema.Type;

/** Input to start a `pending_mapping` CSV import in the background. */
export const ContactImportStartInput = Schema.Struct({
  listIds: Schema.optionalKey(
    Schema.Array(ListIdSchema).check(Schema.isMaxLength(MAX_CSV_IMPORT_LISTS))
  ),
  mapping: ContactImportMappingSchema,
});

/** One Contact CSV import job, its column-mapping metadata, progress, and counts. */
export class ContactImport extends Schema.Class<ContactImport>("ContactImport")(
  {
    id: ContactImportIdSchema,
    filename: Schema.NullOr(ContactImportFilename),
    status: ContactImportStatusSchema,
    headers: Schema.Array(Schema.String),
    sampleRows: Schema.Array(Schema.Array(Schema.String)),
    listIds: Schema.Array(ListIdSchema),
    mapping: Schema.NullOr(ContactImportMappingSchema),
    totalRows: Count,
    processedRows: Count,
    createdCount: Count,
    updatedCount: Count,
    skippedCount: Count,
    errorMessage: Schema.NullOr(Schema.String),
    createdAt: Schema.DateTimeUtc,
    startedAt: Schema.NullOr(Schema.DateTimeUtc),
    completedAt: Schema.NullOr(Schema.DateTimeUtc),
  }
) {}

const TRUE_CSV_BOOLEANS = new Set(["true", "1", "yes"]);

const FALSE_CSV_BOOLEANS = new Set(["false", "0", "no"]);

const failValidation = (detail: string) =>
  ({ detail, ok: false }) satisfies FieldValidationResult<never>;

/**
 * Parses and validates a non-empty CSV cell string according to a Contact
 * custom field's defined type.
 */
export const parseCsvFieldValue = (
  type: ContactFieldType,
  rawValue: string
) => {
  const trimmed = rawValue.trim();

  if (type === "text") {
    if (trimmed.includes("\0")) {
      return failValidation("Text cannot contain NUL characters.");
    }

    if (trimmed.length > MAX_CONTACT_FIELD_TEXT_LENGTH) {
      return failValidation(
        `Text value must be at most ${MAX_CONTACT_FIELD_TEXT_LENGTH} characters.`
      );
    }

    return {
      ok: true,
      value: { type: "text", value: trimmed },
    } satisfies FieldValidationResult<TypedContactFieldValue>;
  }

  if (type === "number") {
    const parsed = Number(trimmed);

    if (trimmed.length === 0 || !Number.isFinite(parsed)) {
      return failValidation("Expected a finite number.");
    }

    return {
      ok: true,
      value: { type: "number", value: parsed },
    } satisfies FieldValidationResult<TypedContactFieldValue>;
  }

  if (type === "date") {
    if (!isValidIsoDate(trimmed)) {
      return failValidation("Expected a valid date in YYYY-MM-DD format.");
    }

    return {
      ok: true,
      value: { type: "date", value: trimmed },
    } satisfies FieldValidationResult<TypedContactFieldValue>;
  }

  const normalized = trimmed.toLowerCase();

  if (TRUE_CSV_BOOLEANS.has(normalized)) {
    return {
      ok: true,
      value: { type: "boolean", value: true },
    } satisfies FieldValidationResult<TypedContactFieldValue>;
  }

  if (FALSE_CSV_BOOLEANS.has(normalized)) {
    return {
      ok: true,
      value: { type: "boolean", value: false },
    } satisfies FieldValidationResult<TypedContactFieldValue>;
  }

  return failValidation("Expected a boolean value (true/false, yes/no, 1/0).");
};
