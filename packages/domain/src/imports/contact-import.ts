import { Schema } from "effect";

import { AddressVerificationVendorSchema } from "../address-checks/integration.ts";
import {
  contactFieldRecordSchema,
  isValidIsoDate,
  MAX_CONTACT_FIELD_TEXT_LENGTH,
} from "../contacts/contact-field.ts";
import type {
  ContactFieldType,
  FieldValidationResult,
  TypedContactFieldValue,
} from "../contacts/contact-field.ts";
import { ContactImportIdSchema, ListIdSchema } from "../ids.ts";
import { Count } from "../shared/count.ts";
import {
  NO_NUL_CHARACTERS_MESSAGE,
  hasNoNulCharacters,
  noNulCharacters,
} from "../shared/no-nul-characters.ts";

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

const MAX_CSV_IMPORT_FILENAME_LENGTH = 255;

/** Maximum character length of a single CSV cell during streaming ingestion. */
export const MAX_CSV_IMPORT_CELL_LENGTH = 4096;

/** Optional display filename for an uploaded CSV import. */
export const ContactImportFilename = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a filename." }),
  Schema.isMaxLength(MAX_CSV_IMPORT_FILENAME_LENGTH, {
    message: `Use at most ${MAX_CSV_IMPORT_FILENAME_LENGTH} characters.`,
  }),
  noNulCharacters
);

/** Supported source platforms for Contact file-export imports. */
export const ContactImportSourcePlatformSchema = Schema.Literals([
  "csv",
  "mailchimp",
  "klaviyo",
  "beehiiv",
  "brevo",
  "kit",
  "substack",
  "sendy",
  "listmonk",
]);

export type ContactImportSourcePlatform =
  typeof ContactImportSourcePlatformSchema.Type;

/**
 * Consent and suppression disposition of a staged import row, derived from the
 * platform export file or status column.
 */
export const ContactImportRowDispositionSchema = Schema.Literals([
  "subscribed",
  "unsubscribed",
  "opted_out",
  "hard_bounce",
  "complaint",
  "non_subscribed",
]);

export type ContactImportRowDisposition =
  typeof ContactImportRowDispositionSchema.Type;

const ContactImportSourceFileSchema = Schema.Struct({
  disposition: ContactImportRowDispositionSchema,
  name: Schema.String,
  rowCount: Count,
});

export type ContactImportSourceFile = typeof ContactImportSourceFileSchema.Type;

const ContactImportPreviewSummarySchema = Schema.Struct({
  complaint: Count,
  detectedTagCount: Count,
  hardBounce: Count,
  nonSubscribed: Count,
  optedOut: Count,
  sampleTags: Schema.Array(Schema.String),
  subscribed: Count,
  unsubscribed: Count,
});

export type ContactImportPreviewSummary =
  typeof ContactImportPreviewSummarySchema.Type;

/** Default zeroed preview summary for standard CSV imports or empty rows. */
export const EMPTY_CONTACT_IMPORT_PREVIEW_SUMMARY: ContactImportPreviewSummary =
  {
    complaint: 0,
    detectedTagCount: 0,
    hardBounce: 0,
    nonSubscribed: 0,
    optedOut: 0,
    sampleTags: [],
    subscribed: 0,
    unsubscribed: 0,
  };

const ContactImportStatusSchema = Schema.Literals([
  "pending_mapping",
  "queued",
  "processing",
  "completed",
  "failed",
]);

export const ContactImportColumnIndex = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThan(MAX_CSV_IMPORT_COLUMNS)
);

const ContactImportMappingFieldsSchema = contactFieldRecordSchema(
  ContactImportColumnIndex
);

const ContactImportMappingInputSchema = Schema.Struct({
  attributesColumn: Schema.optionalKey(Schema.NullOr(ContactImportColumnIndex)),
  clickProfilingAllowedColumn: Schema.optionalKey(
    Schema.NullOr(ContactImportColumnIndex)
  ),
  consentExpiresAtColumn: Schema.optionalKey(
    Schema.NullOr(ContactImportColumnIndex)
  ),
  emailColumn: ContactImportColumnIndex,
  fields: ContactImportMappingFieldsSchema,
  legalBasisColumn: Schema.optionalKey(Schema.NullOr(ContactImportColumnIndex)),
  localeColumn: Schema.optionalKey(Schema.NullOr(ContactImportColumnIndex)),
  openPixelAllowedColumn: Schema.optionalKey(
    Schema.NullOr(ContactImportColumnIndex)
  ),
  tagsColumn: Schema.optionalKey(Schema.NullOr(ContactImportColumnIndex)),
});

export type ContactImportMappingInput =
  typeof ContactImportMappingInputSchema.Type;

/**
 * Stored column-to-field mapping for a Contact import. `emailColumn` selects
 * which column holds Contact email addresses; `fields` maps Organization-defined
 * Contact custom field keys to their column indices; `tagsColumn` maps a
 * platform tag/list column (Mailchimp `TAGS`, Kit/Beehiiv/Klaviyo `tags`, or
 * Brevo `TAGS`/`LISTS`); `attributesColumn` maps a JSON object column
 * (listmonk `attributes`). Any column not referenced is ignored.
 */
export const ContactImportMappingSchema = Schema.Struct({
  attributesColumn: Schema.NullOr(ContactImportColumnIndex),
  clickProfilingAllowedColumn: Schema.optionalKey(
    Schema.NullOr(ContactImportColumnIndex)
  ),
  consentExpiresAtColumn: Schema.optionalKey(
    Schema.NullOr(ContactImportColumnIndex)
  ),
  emailColumn: ContactImportColumnIndex,
  fields: ContactImportMappingFieldsSchema,
  legalBasisColumn: Schema.optionalKey(Schema.NullOr(ContactImportColumnIndex)),
  localeColumn: Schema.optionalKey(Schema.NullOr(ContactImportColumnIndex)),
  openPixelAllowedColumn: Schema.optionalKey(
    Schema.NullOr(ContactImportColumnIndex)
  ),
  tagsColumn: Schema.NullOr(ContactImportColumnIndex),
});

export type ContactImportMapping = typeof ContactImportMappingSchema.Type;

/** Input to start a `pending_mapping` Contact import in the background. */
export const ContactImportStartInput = Schema.Struct({
  listIds: Schema.optionalKey(
    Schema.Array(ListIdSchema).check(Schema.isMaxLength(MAX_CSV_IMPORT_LISTS))
  ),
  mapping: ContactImportMappingInputSchema,
  optOutUnsubscribed: Schema.optionalKey(Schema.Boolean),
  skipAddressVerification: Schema.optionalKey(Schema.Boolean),
});

/** One Contact import job, its source platform metadata, column mapping, progress, and counts. */
export class ContactImport extends Schema.Class<ContactImport>("ContactImport")(
  {
    id: ContactImportIdSchema,
    filename: Schema.NullOr(ContactImportFilename),
    sourcePlatform: ContactImportSourcePlatformSchema,
    sourceFiles: Schema.Array(ContactImportSourceFileSchema),
    previewSummary: ContactImportPreviewSummarySchema,
    optOutUnsubscribed: Schema.Boolean,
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
    taggedCount: Count,
    unsubscribedCount: Count,
    pendingCount: Count,
    optedOutCount: Count,
    suppressedCount: Count,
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
    if (!hasNoNulCharacters(trimmed)) {
      return failValidation(NO_NUL_CHARACTERS_MESSAGE);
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

/** Summary of a Contact import job for paginated lists, omitting headers and sample rows. */
export class ContactImportSummary extends Schema.Class<ContactImportSummary>(
  "ContactImportSummary"
)({
  id: ContactImportIdSchema,
  filename: Schema.NullOr(ContactImportFilename),
  sourcePlatform: ContactImportSourcePlatformSchema,
  optOutUnsubscribed: Schema.Boolean,
  status: ContactImportStatusSchema,
  listIds: Schema.Array(ListIdSchema),
  mapping: Schema.NullOr(ContactImportMappingSchema),
  totalRows: Count,
  processedRows: Count,
  createdCount: Count,
  updatedCount: Count,
  skippedCount: Count,
  taggedCount: Count,
  unsubscribedCount: Count,
  pendingCount: Count,
  optedOutCount: Count,
  suppressedCount: Count,
  errorMessage: Schema.NullOr(Schema.String),
  createdAt: Schema.DateTimeUtc,
  startedAt: Schema.NullOr(Schema.DateTimeUtc),
  completedAt: Schema.NullOr(Schema.DateTimeUtc),
}) {}

/** One page of an Organization's Contact CSV imports, newest first (ADR 0008). */
export class ContactImportPage extends Schema.Class<ContactImportPage>(
  "ContactImportPage"
)({
  imports: Schema.Array(ContactImportSummary),
  total: Count,
  totalCapped: Schema.optionalKey(Schema.Boolean),
  start: Count,
  previous: Schema.NullOr(ContactImportIdSchema),
  next: Schema.NullOr(ContactImportIdSchema),
}) {}

/** Positive 1-based data row number inside an imported CSV (excluding the header). */
export const ContactImportRowNumber = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(1)
);

/** One CSV data row skipped during import, with the reason it was skipped. */
export class ContactImportSkippedRow extends Schema.Class<ContactImportSkippedRow>(
  "ContactImportSkippedRow"
)({
  rowNumber: ContactImportRowNumber,
  email: Schema.NullOr(Schema.String),
  reason: Schema.String,
}) {}

/** One page of skipped rows for a Contact CSV import, ordered by `rowNumber` ascending. */
export class ContactImportSkippedRowPage extends Schema.Class<ContactImportSkippedRowPage>(
  "ContactImportSkippedRowPage"
)({
  rows: Schema.Array(ContactImportSkippedRow),
  total: Count,
  totalCapped: Schema.optionalKey(Schema.Boolean),
  start: Count,
  previous: Schema.NullOr(ContactImportRowNumber),
  next: Schema.NullOr(ContactImportRowNumber),
}) {}

/** Pre-import billable address verification estimate for a staged CSV import. */
export class ContactImportVerificationEstimate extends Schema.Class<ContactImportVerificationEstimate>(
  "ContactImportVerificationEstimate"
)({
  alreadyMailedCount: Count,
  billableCount: Count,
  cachedCount: Count,
  enabled: Schema.Boolean,
  onlyUnmailed: Schema.Boolean,
  totalUniqueCount: Count,
  vendor: Schema.NullOr(AddressVerificationVendorSchema),
}) {}
