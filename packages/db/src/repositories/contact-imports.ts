import {
  builtInAddressFlags,
  CONTACT_IMPORT_BATCH_SIZE,
  ContactImports,
  currentOrganizationId,
  withUploadTimeouts,
} from "@repo/core";
import type {
  ImportEmailEvaluationOutcome,
  ImportEmailVerificationResult,
  PendingSubscription,
} from "@repo/core";
import type {
  AddressFlag,
  ContactFieldType,
  ContactImportMapping,
  ContactImportPreviewSummary,
  ContactImportRowDisposition,
  ContactImportSourceFile,
  ContactImportSourcePlatform,
  ListId,
  OrganizationId,
  SuppressionReason,
  TypedContactFieldValue,
} from "@repo/domain";
import {
  ADDRESS_VERIFICATION_CACHE_DAYS,
  addressBlockedImportReason,
  AddressCheckSettingsSchema,
  AddressVerificationSettingsSchema,
  AddressVerificationVendorSchema,
  BROWSER_EMAIL_INPUT_PATTERN,
  buildPlatformDispositionIndex,
  ContactEmail,
  ContactFieldTypeSchema,
  ContactIdSchema,
  ContactImport,
  ContactImportMappingSchema,
  ContactImportNotFound,
  ContactImportNotStartable,
  ContactImportPage,
  ContactImportRowDispositionSchema,
  ContactImportSkippedRowPage,
  ContactImportSourcePlatformSchema,
  ContactImportVerificationEstimate,
  createCsvStreamParser,
  EMPTY_CONTACT_IMPORT_PREVIEW_SUMMARY,
  InvalidContactImportMapping,
  InvalidCsvFile,
  ListIdSchema,
  MAX_CSV_IMPORT_BYTES,
  MAX_CSV_IMPORT_ROWS,
  MAX_CSV_IMPORT_SAMPLE_ROWS,
  MAX_EMAIL_LENGTH,
  MAX_TAGS_PER_CONTACT,
  MAX_TAGS_PER_ORGANIZATION,
  mergeRowDisposition,
  newContactId,
  newContactImportId,
  newSubscriptionId,
  newSuppressionId,
  newTagId,
  PAGE_SIZE,
  PAGE_TOTAL_CAP,
  parseListmonkAttributesCell,
  parsePlatformFieldValue,
  parsePlatformTagsCell,
  resolvePlatformRowDisposition,
  VENDOR_ADDRESS_FLAGS,
} from "@repo/domain";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  sql,
} from "drizzle-orm";
import { DateTime, Effect, Exit, Layer, Result, Schema, Stream } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import { toContactFieldValueRow } from "../helpers/contact-field-values.ts";
import type { StagedImportRow } from "../helpers/contact-import-staging.ts";
import {
  createPreviewAccumulator,
  stageMailchimpZipBuffer,
} from "../helpers/contact-import-staging.ts";
import {
  newestFirstPage,
  withRepeatableReadReadOnly,
} from "../helpers/newest-first-page.ts";
import { requireLists } from "../helpers/require-lists.ts";
import { looksLikeZipArchive } from "../helpers/zip-reader.ts";
import {
  contactConsentEvents,
  contactFields,
  contactImportRows,
  contactImports,
  contactImportSkippedRows,
  contacts,
  contactTags,
  integrations,
  lists,
  organizations,
  tags,
} from "../schema.ts";

const FIELD_UPSERT_CHUNK_SIZE = 2000;

const NO_IMPORTED_LISTS: readonly string[] = [];

const emptyBatchOutcome = (cleanupStagedRows: boolean, retry = false) => ({
  cleanupStagedRows,
  hasMore: false,
  importedListIds: NO_IMPORTED_LISTS,
  retry,
});

const buildSkippedRowPagePayload = ({
  counted,
  isBackward,
  items,
  needHasNextCheck,
  onFirstPage,
  windowOverflow,
}: {
  readonly counted:
    | {
        readonly has_next: boolean;
        readonly raw_start: number;
        readonly raw_total: number;
      }
    | undefined;
  readonly isBackward: boolean;
  readonly items: readonly {
    readonly email: string | null;
    readonly reason: string;
    readonly rowNumber: number;
  }[];
  readonly needHasNextCheck: boolean;
  readonly onFirstPage: boolean;
  readonly windowOverflow: boolean;
}) => {
  const rawTotal = counted?.raw_total ?? 0;
  const rawStart = counted?.raw_start ?? 0;

  const hasNext = needHasNextCheck
    ? (counted?.has_next ?? false)
    : windowOverflow;

  let hasPrevious = false;

  if (!onFirstPage) {
    hasPrevious = isBackward ? windowOverflow : rawStart > 0;
  }

  return {
    next: hasNext ? (items.at(-1)?.rowNumber ?? null) : null,
    previous: hasPrevious ? (items[0]?.rowNumber ?? null) : null,
    rows: items,
    start: Math.min(rawStart, PAGE_TOTAL_CAP),
    total: Math.min(rawTotal, PAGE_TOTAL_CAP),
    totalCapped: rawTotal > PAGE_TOTAL_CAP,
  };
};

const skippedBatchOutcome = (
  importRow:
    | {
        readonly mapping: unknown;
        readonly processedRows: number;
        readonly status: string;
      }
    | undefined,
  peekedProcessedRows: number | null
) => {
  if (importRow === undefined) {
    return emptyBatchOutcome(false);
  }

  if (importRow.status === "completed") {
    return emptyBatchOutcome(true);
  }

  const runnable =
    importRow.status === "queued" || importRow.status === "processing";

  if (!runnable || importRow.mapping === null) {
    return emptyBatchOutcome(false);
  }

  if (
    peekedProcessedRows !== null &&
    importRow.processedRows !== peekedProcessedRows
  ) {
    return emptyBatchOutcome(false, true);
  }

  return null;
};

const SUBSCRIPTION_INSERT_CHUNK_SIZE = 2000;

const TAG_ATTACH_CHUNK_SIZE = 2000;

const SUPPRESSION_INSERT_CHUNK_SIZE = 2000;

const EMAIL_TRIM_CHARS = " \t\r\n\v\f\u00A0\uFEFF";

const VENDOR_FLAG_SET: ReadonlySet<string> = new Set(VENDOR_ADDRESS_FLAGS);

const ALL_FLAG_ORDER: readonly AddressFlag[] = [
  "disposable",
  "no_mx",
  "role",
  "vendor-invalid",
  "vendor-catch-all",
  "vendor-unknown",
];

const PRUNE_IMPORT_BATCH_SIZE = 500;

const STAGED_ROW_DELETE_BATCH_SIZE = 5000;

const MAX_SKIPPED_EMAIL_LENGTH = 254;

const INVALID_UTF8_DETAIL =
  "The file isn't valid UTF-8. Save it as UTF-8 CSV and try again.";

const ABANDONED_IMPORT_EXPIRED_MESSAGE =
  "Import expired before column mapping was started.";

const STALE_PROCESSING_IMPORT_MESSAGE =
  "Import stalled before processing finished. Please upload the CSV and try again.";

const decodeContactImport = Schema.decodeUnknownEffect(ContactImport);

const decodeContactImportPage = Schema.decodeUnknownEffect(ContactImportPage);

const decodeSkippedRowPage = Schema.decodeUnknownEffect(
  ContactImportSkippedRowPage
);

const decodeStringArray = Schema.decodeUnknownSync(Schema.Array(Schema.String));

const decodeListIds = Schema.decodeUnknownSync(Schema.Array(ListIdSchema));

const decodeMapping = Schema.decodeUnknownSync(ContactImportMappingSchema);

const decodeFieldType = Schema.decodeUnknownSync(ContactFieldTypeSchema);

const decodeSourcePlatform = Schema.decodeUnknownSync(
  ContactImportSourcePlatformSchema
);

const decodeRowDisposition = Schema.decodeUnknownSync(
  ContactImportRowDispositionSchema
);

const decodeContactEmail = Schema.decodeUnknownResult(ContactEmail);

const decodeAddressCheckSettings = Schema.decodeUnknownSync(
  AddressCheckSettingsSchema
);

const StoredMappingJsonSchema = Schema.Union([
  Schema.Null,
  Schema.Struct({
    attributesColumn: Schema.optionalKey(Schema.NullOr(Schema.Number)),
    emailColumn: Schema.Number,
    fields: Schema.Record(Schema.String, Schema.Number),
    tagsColumn: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  }),
]);

const decodeStoredMappingJson = Schema.decodeUnknownSync(
  StoredMappingJsonSchema
);

const normalizeStoredMapping = (row: { readonly mapping: unknown }) => {
  const parsed = decodeStoredMappingJson(row.mapping);

  if (parsed === null) {
    return null;
  }

  return {
    attributesColumn: parsed.attributesColumn ?? null,
    emailColumn: parsed.emailColumn,
    fields: parsed.fields,
    tagsColumn: parsed.tagsColumn ?? null,
  };
};

const decodeVerificationEstimate = Schema.decodeUnknownEffect(
  ContactImportVerificationEstimate
);

const decodeVerificationSettings = Schema.decodeUnknownSync(
  AddressVerificationSettingsSchema
);

const decodeVerificationVendor = Schema.decodeUnknownSync(
  AddressVerificationVendorSchema
);

interface ContactImportSummaryRow {
  readonly id: string;
  readonly filename: string | null;
  readonly sourcePlatform: string;
  readonly optOutUnsubscribed: boolean;
  readonly status: string;
  readonly listIds: unknown;
  readonly mapping: unknown;
  readonly totalRows: number;
  readonly processedRows: number;
  readonly createdCount: number;
  readonly updatedCount: number;
  readonly skippedCount: number;
  readonly taggedCount: number;
  readonly unsubscribedCount: number;
  readonly pendingCount: number;
  readonly optedOutCount: number;
  readonly suppressedCount: number;
  readonly errorMessage: string | null;
  readonly createdAt: Date;
  readonly startedAt: Date | null;
  readonly completedAt: Date | null;
}

interface ContactImportRow extends ContactImportSummaryRow {
  readonly headers: unknown;
  readonly previewSummary: unknown;
  readonly sampleRows: unknown;
  readonly sourceFiles: unknown;
}

interface FieldDefinition {
  readonly id: string;
  readonly key: string;
  readonly type: ContactFieldType;
}

interface MergedImportContact {
  readonly addressFlags: readonly AddressFlag[];
  disposition: ContactImportRowDisposition;
  readonly email: string;
  readonly lowerEmail: string;
  readonly fields: Map<string, TypedContactFieldValue>;
  readonly tags: Map<string, string>;
  rowCount: number;
  verification?: ImportEmailVerificationResult | undefined;
}

interface MergedSuppressionEntry {
  readonly email: string;
  readonly lowerEmail: string;
  reason: SuppressionReason;
}

interface SkippedRowRecord {
  readonly rowNumber: number;
  readonly email: string | null;
  readonly reason: string;
}

const importSummaryColumns = {
  completedAt: contactImports.completedAt,
  createdAt: contactImports.createdAt,
  createdCount: contactImports.createdCount,
  errorMessage: contactImports.errorMessage,
  filename: contactImports.filename,
  id: contactImports.id,
  listIds: contactImports.listIds,
  mapping: contactImports.mapping,
  optedOutCount: contactImports.optedOutCount,
  optOutUnsubscribed: contactImports.optOutUnsubscribed,
  pendingCount: contactImports.pendingCount,
  processedRows: contactImports.processedRows,
  skippedCount: contactImports.skippedCount,
  sourcePlatform: contactImports.sourcePlatform,
  startedAt: contactImports.startedAt,
  status: contactImports.status,
  suppressedCount: contactImports.suppressedCount,
  taggedCount: contactImports.taggedCount,
  totalRows: contactImports.totalRows,
  unsubscribedCount: contactImports.unsubscribedCount,
  updatedCount: contactImports.updatedCount,
};

const importColumns = {
  ...importSummaryColumns,
  headers: contactImports.headers,
  previewSummary: contactImports.previewSummary,
  sampleRows: contactImports.sampleRows,
  sourceFiles: contactImports.sourceFiles,
};

const optionalDate = (date: Date | null) =>
  date === null ? null : DateTime.fromDateUnsafe(date);

const toContactImportSummary = (row: ContactImportSummaryRow) => ({
  completedAt: optionalDate(row.completedAt),
  createdAt: DateTime.fromDateUnsafe(row.createdAt),
  createdCount: row.createdCount,
  errorMessage: row.errorMessage,
  filename: row.filename,
  id: row.id,
  listIds: row.listIds,
  mapping: normalizeStoredMapping(row),
  optedOutCount: row.optedOutCount,
  optOutUnsubscribed: row.optOutUnsubscribed,
  pendingCount: row.pendingCount,
  processedRows: row.processedRows,
  skippedCount: row.skippedCount,
  sourcePlatform: row.sourcePlatform,
  startedAt: optionalDate(row.startedAt),
  status: row.status,
  suppressedCount: row.suppressedCount,
  taggedCount: row.taggedCount,
  totalRows: row.totalRows,
  unsubscribedCount: row.unsubscribedCount,
  updatedCount: row.updatedCount,
});

const toContactImport = (row: ContactImportRow) => ({
  ...toContactImportSummary(row),
  headers: row.headers,
  previewSummary: row.previewSummary,
  sampleRows: row.sampleRows,
  sourceFiles: row.sourceFiles,
});

const sliceIntoChunks = <T>(items: readonly T[], size: number) => {
  const chunks: T[][] = [];

  for (let offset = 0; offset < items.length; offset += size) {
    chunks.push(items.slice(offset, offset + size));
  }

  return chunks;
};

const extractCandidateEmails = (
  rows: readonly {
    readonly disposition: string;
    readonly rowNumber: number;
    readonly values: unknown;
  }[],
  mapping: ContactImportMapping
) => {
  const seen = new Set<string>();
  const emails: string[] = [];

  for (const row of rows) {
    // WARNING: never let built-in MX/disposable/role blocks skip recording Suppressions, Opt-outs, or unsubscribes from a platform export.
    if (
      row.disposition !== "subscribed" &&
      row.disposition !== "non_subscribed"
    ) {
      continue;
    }

    const cells = decodeStringArray(row.values);
    const rawEmail = (cells[mapping.emailColumn] ?? "").trim();

    if (rawEmail.length === 0) {
      continue;
    }

    const emailResult = decodeContactEmail(rawEmail);

    if (Result.isFailure(emailResult)) {
      continue;
    }

    const lower = emailResult.success.toLowerCase();

    if (!seen.has(lower)) {
      seen.add(lower);
      emails.push(emailResult.success);
    }
  }

  return emails;
};

const sameFlags = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length &&
  left.every((value, index) => value === right[index]);

const mergeSuppressionReason = (
  left: SuppressionReason,
  right: SuppressionReason
) => (left === "complaint" || right === "complaint" ? "complaint" : left);

const mergeBuiltInWithExistingVendorFlags = (
  newBuiltInFlags: readonly AddressFlag[],
  existingFlags: readonly string[]
) => {
  const merged = new Set<string>(builtInAddressFlags(newBuiltInFlags));

  for (const flag of existingFlags) {
    if (VENDOR_FLAG_SET.has(flag)) {
      merged.add(flag);
    }
  }

  return ALL_FLAG_ORDER.filter((flag) => merged.has(flag));
};

const parseContactRowFields = (
  cells: readonly string[],
  mapping: ContactImportMapping,
  mappedFields: readonly (readonly [string, number])[],
  sourcePlatform: ContactImportSourcePlatform,
  fieldDefinitionsByKey: ReadonlyMap<string, FieldDefinition>,
  fieldTypesByKey: ReadonlyMap<string, ContactFieldType>
) => {
  const parsedFields = new Map<string, TypedContactFieldValue>();

  if (mapping.attributesColumn !== null) {
    const rawAttributes = cells[mapping.attributesColumn] ?? "";

    const parsedAttributes = parseListmonkAttributesCell(
      rawAttributes,
      fieldTypesByKey
    );

    if (!parsedAttributes.ok) {
      return { error: parsedAttributes.detail, ok: false as const };
    }

    for (const [key, value] of parsedAttributes.fields) {
      parsedFields.set(key, value);
    }
  }

  for (const [key, columnIndex] of mappedFields) {
    const definition = fieldDefinitionsByKey.get(key);

    if (definition === undefined) {
      continue;
    }

    const rawCell = (cells[columnIndex] ?? "").trim();

    if (rawCell.length === 0) {
      continue;
    }

    const parsed = parsePlatformFieldValue(
      definition.type,
      rawCell,
      sourcePlatform
    );

    if (!parsed.ok) {
      return {
        error: `Invalid value for field "${key}": ${parsed.detail}`,
        ok: false as const,
      };
    }

    parsedFields.set(key, parsed.value);
  }

  return { fields: parsedFields, ok: true as const };
};

const recordSuppressionRow = (
  email: string,
  lowerEmail: string,
  disposition: "complaint" | "hard_bounce",
  suppressionsByLowerEmail: Map<string, MergedSuppressionEntry>,
  mergedByLowerEmail: Map<string, MergedImportContact>
) => {
  const reason: SuppressionReason =
    disposition === "complaint" ? "complaint" : "hard-bounce";

  const existingSuppression = suppressionsByLowerEmail.get(lowerEmail);

  if (existingSuppression === undefined) {
    suppressionsByLowerEmail.set(lowerEmail, { email, lowerEmail, reason });
  } else {
    existingSuppression.reason = mergeSuppressionReason(
      existingSuppression.reason,
      reason
    );
  }

  const existingContact = mergedByLowerEmail.get(lowerEmail);

  if (existingContact !== undefined) {
    existingContact.disposition = mergeRowDisposition(
      existingContact.disposition,
      disposition
    );
  }
};

const mergeValidatedContactRow = (
  mergedByLowerEmail: Map<string, MergedImportContact>,
  suppressionsByLowerEmail: ReadonlyMap<string, MergedSuppressionEntry>,
  entry: {
    readonly addressFlags: readonly AddressFlag[];
    readonly disposition: ContactImportRowDisposition;
    readonly email: string;
    readonly fields: Map<string, TypedContactFieldValue>;
    readonly lowerEmail: string;
    readonly rowTags: readonly string[];
    readonly verification?: ImportEmailVerificationResult | undefined;
  }
) => {
  const existingSuppression = suppressionsByLowerEmail.get(entry.lowerEmail);

  const effectiveDisposition =
    existingSuppression === undefined
      ? entry.disposition
      : mergeRowDisposition(
          entry.disposition,
          existingSuppression.reason === "complaint"
            ? "complaint"
            : "hard_bounce"
        );

  const existing = mergedByLowerEmail.get(entry.lowerEmail);

  if (existing === undefined) {
    const tagMap = new Map<string, string>();

    for (const tagName of entry.rowTags) {
      tagMap.set(tagName.toLowerCase(), tagName);
    }

    mergedByLowerEmail.set(entry.lowerEmail, {
      addressFlags: entry.addressFlags,
      disposition: effectiveDisposition,
      email: entry.email,
      fields: entry.fields,
      lowerEmail: entry.lowerEmail,
      rowCount: 1,
      tags: tagMap,
      verification: entry.verification,
    });

    return;
  }

  existing.rowCount += 1;
  existing.disposition = mergeRowDisposition(
    existing.disposition,
    effectiveDisposition
  );

  if (existing.verification === undefined && entry.verification !== undefined) {
    existing.verification = entry.verification;
  }

  for (const [key, typedValue] of entry.fields) {
    existing.fields.set(key, typedValue);
  }

  for (const tagName of entry.rowTags) {
    const lowerTag = tagName.toLowerCase();

    if (!existing.tags.has(lowerTag)) {
      existing.tags.set(lowerTag, tagName);
    }
  }
};

const validateBatchRows = (
  rows: readonly {
    readonly disposition: string;
    readonly rowNumber: number;
    readonly values: unknown;
  }[],
  mapping: ContactImportMapping,
  sourcePlatform: ContactImportSourcePlatform,
  fieldDefinitionsByKey: ReadonlyMap<string, FieldDefinition>,
  addressOutcomes: ReadonlyMap<string, ImportEmailEvaluationOutcome>
) => {
  const mergedByLowerEmail = new Map<string, MergedImportContact>();
  const suppressionsByLowerEmail = new Map<string, MergedSuppressionEntry>();
  const skipped: SkippedRowRecord[] = [];
  const mappedFields = Object.entries(mapping.fields);

  const fieldTypesByKey = new Map<string, ContactFieldType>(
    [...fieldDefinitionsByKey.entries()].map(([key, def]) => [key, def.type])
  );

  for (const row of rows) {
    const disposition = decodeRowDisposition(row.disposition);
    const cells = decodeStringArray(row.values);
    const rawEmail = (cells[mapping.emailColumn] ?? "").trim();

    if (rawEmail.length === 0) {
      skipped.push({
        email: null,
        reason: "Missing email address.",
        rowNumber: row.rowNumber,
      });
      continue;
    }

    const emailResult = decodeContactEmail(rawEmail);

    if (Result.isFailure(emailResult)) {
      skipped.push({
        email: rawEmail.slice(0, MAX_SKIPPED_EMAIL_LENGTH),
        reason: "Invalid email address.",
        rowNumber: row.rowNumber,
      });
      continue;
    }

    const email = emailResult.success;
    const lowerEmail = email.toLowerCase();

    if (disposition === "hard_bounce" || disposition === "complaint") {
      recordSuppressionRow(
        email,
        lowerEmail,
        disposition,
        suppressionsByLowerEmail,
        mergedByLowerEmail
      );
      continue;
    }

    const shouldApplyAddressBlock =
      disposition === "subscribed" || disposition === "non_subscribed";

    const addressOutcome = shouldApplyAddressBlock
      ? addressOutcomes.get(lowerEmail)
      : undefined;

    if (addressOutcome?.status === "blocked") {
      skipped.push({
        email,
        reason: addressBlockedImportReason(addressOutcome.reason),
        rowNumber: row.rowNumber,
      });
      continue;
    }

    const addressFlags =
      addressOutcome?.status === "allowed" ? addressOutcome.flags : [];

    const verification =
      addressOutcome?.status === "allowed"
        ? addressOutcome.verification
        : undefined;

    const fieldsResult = parseContactRowFields(
      cells,
      mapping,
      mappedFields,
      sourcePlatform,
      fieldDefinitionsByKey,
      fieldTypesByKey
    );

    if (!fieldsResult.ok) {
      skipped.push({
        email,
        reason: fieldsResult.error,
        rowNumber: row.rowNumber,
      });
      continue;
    }

    const rowTags =
      mapping.tagsColumn === null
        ? []
        : parsePlatformTagsCell(cells[mapping.tagsColumn] ?? "");

    mergeValidatedContactRow(mergedByLowerEmail, suppressionsByLowerEmail, {
      addressFlags,
      disposition,
      email,
      fields: fieldsResult.fields,
      lowerEmail,
      rowTags,
      verification,
    });
  }

  return {
    mergedByLowerEmail,
    skipped,
    suppressionsByLowerEmail,
  };
};

export interface StagedCsvRow {
  readonly rowNumber: number;
  readonly values: readonly string[];
}

const csvUploadTimeoutError = () =>
  new InvalidCsvFile({
    detail: "CSV upload timed out.",
  });

export const streamCsvUpload = <
  EStream = never,
  E1 = never,
  R1 = never,
  E2 = never,
  R2 = never,
>(
  stream: Stream.Stream<Uint8Array, EStream, never>,
  handlers: {
    readonly batchSize?: number;
    readonly onHeaders?: (
      headers: readonly string[]
    ) => Effect.Effect<void, E1, R1>;
    readonly onBatch: (
      rows: readonly StagedCsvRow[]
    ) => Effect.Effect<void, E2, R2>;
  }
) =>
  Effect.gen(function* parseUploadStream() {
    const batchSize = handlers.batchSize ?? CONTACT_IMPORT_BATCH_SIZE;
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const parser = createCsvStreamParser();

    const decodeUtf8 = (chunk?: Uint8Array) =>
      Effect.suspend(() => {
        try {
          const text =
            chunk === undefined
              ? decoder.decode()
              : decoder.decode(chunk, { stream: true });

          return Effect.succeed(text);
        } catch (error) {
          if (error instanceof TypeError) {
            return Effect.fail(
              new InvalidCsvFile({ detail: INVALID_UTF8_DETAIL })
            );
          }

          return Effect.die(error);
        }
      });

    let headers: readonly string[] | null = null;
    const sampleRows: (readonly string[])[] = [];
    let totalRows = 0;
    let pendingBatch: StagedCsvRow[] = [];

    const flushBatch = Effect.suspend(() => {
      if (pendingBatch.length === 0) {
        return Effect.void;
      }

      const batch = pendingBatch;
      pendingBatch = [];

      return handlers.onBatch(batch);
    });

    const acceptRows = (rows: readonly (readonly string[])[]) =>
      Effect.gen(function* handleParsedRows() {
        for (const row of rows) {
          if (headers === null) {
            const trimmedHeaders = row.map((cell) => cell.trim());

            if (trimmedHeaders.every((header) => header.length === 0)) {
              return yield* new InvalidCsvFile({
                detail: "CSV header row cannot be empty.",
              });
            }

            headers = trimmedHeaders;

            if (handlers.onHeaders !== undefined) {
              yield* handlers.onHeaders(headers);
            }

            continue;
          }

          totalRows += 1;

          if (totalRows > MAX_CSV_IMPORT_ROWS) {
            return yield* new InvalidCsvFile({
              detail: `CSV has more than the maximum of ${MAX_CSV_IMPORT_ROWS} rows.`,
            });
          }

          if (sampleRows.length < MAX_CSV_IMPORT_SAMPLE_ROWS) {
            sampleRows.push(row);
          }

          pendingBatch.push({
            rowNumber: totalRows,
            values: row,
          });

          if (pendingBatch.length >= batchSize) {
            yield* flushBatch;
          }
        }
      });

    yield* Stream.runForEach(stream, (chunk) =>
      Effect.gen(function* processChunk() {
        const text = yield* decodeUtf8(chunk);
        const parsed = parser.push(text);

        if (!parsed.ok) {
          return yield* new InvalidCsvFile({
            detail: parsed.detail,
          });
        }

        yield* acceptRows(parsed.rows);
      })
    );

    const trailingText = yield* decodeUtf8();

    if (trailingText.length > 0) {
      const parsedTrailing = parser.push(trailingText);

      if (!parsedTrailing.ok) {
        return yield* new InvalidCsvFile({
          detail: parsedTrailing.detail,
        });
      }

      yield* acceptRows(parsedTrailing.rows);
    }

    const finished = parser.finish();

    if (!finished.ok) {
      return yield* new InvalidCsvFile({ detail: finished.detail });
    }

    yield* acceptRows(finished.rows);

    if (headers === null) {
      return yield* new InvalidCsvFile({
        detail: "CSV file is empty.",
      });
    }

    yield* flushBatch;

    return { headers, sampleRows, totalRows };
  });

interface PlatformUploadState {
  dispositionIndex: ReturnType<typeof buildPlatformDispositionIndex> | null;
  headers: readonly string[] | null;
  mode: "undecided" | "csv" | "zip";
  pendingBatch: StagedImportRow[];
  preview: ReturnType<typeof createPreviewAccumulator> | null;
  totalRows: number;
  zipByteLength: number;
}

const streamPlatformUpload = <
  EStream = never,
  E1 = never,
  R1 = never,
  E2 = never,
  R2 = never,
>(
  stream: Stream.Stream<Uint8Array, EStream, never>,
  options: {
    readonly batchSize?: number;
    readonly filename: string | null;
    readonly onBatch: (
      rows: readonly StagedImportRow[]
    ) => Effect.Effect<void, E2, R2>;
    readonly onHeaders: (
      headers: readonly string[]
    ) => Effect.Effect<void, E1, R1>;
    readonly sourcePlatform: ContactImportSourcePlatform;
  }
) =>
  Effect.gen(function* ingestUploadStream() {
    const batchSize = options.batchSize ?? CONTACT_IMPORT_BATCH_SIZE;
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const parser = createCsvStreamParser();

    const isZipFilename =
      options.filename !== null &&
      options.filename.toLowerCase().endsWith(".zip");

    const uploadState: PlatformUploadState = {
      dispositionIndex: null,
      headers: null,
      mode: "undecided",
      pendingBatch: [],
      preview: null,
      totalRows: 0,
      zipByteLength: 0,
    };

    const zipChunks: Uint8Array[] = [];
    const sampleRows: (readonly string[])[] = [];

    const decodeUtf8 = (chunk?: Uint8Array) =>
      Effect.suspend(() => {
        try {
          const text =
            chunk === undefined
              ? decoder.decode()
              : decoder.decode(chunk, { stream: true });

          return Effect.succeed(text);
        } catch (error) {
          if (error instanceof TypeError) {
            return Effect.fail(
              new InvalidCsvFile({ detail: INVALID_UTF8_DETAIL })
            );
          }

          return Effect.die(error);
        }
      });

    const flushBatch = Effect.suspend(() => {
      if (uploadState.pendingBatch.length === 0) {
        return Effect.void;
      }

      const batch = uploadState.pendingBatch;
      uploadState.pendingBatch = [];

      return options.onBatch(batch);
    });

    const acceptCsvRows = (rows: readonly (readonly string[])[]) =>
      Effect.gen(function* handleCsvRows() {
        for (const row of rows) {
          if (uploadState.headers === null) {
            const trimmedHeaders = row.map((cell) => cell.trim());

            if (trimmedHeaders.every((header) => header.length === 0)) {
              return yield* new InvalidCsvFile({
                detail: "CSV header row cannot be empty.",
              });
            }

            uploadState.headers = trimmedHeaders;
            uploadState.dispositionIndex =
              buildPlatformDispositionIndex(trimmedHeaders);
            uploadState.preview = createPreviewAccumulator(
              options.sourcePlatform,
              trimmedHeaders
            );
            yield* options.onHeaders(trimmedHeaders);
            continue;
          }

          uploadState.totalRows += 1;

          if (uploadState.totalRows > MAX_CSV_IMPORT_ROWS) {
            return yield* new InvalidCsvFile({
              detail: `CSV has more than the maximum of ${MAX_CSV_IMPORT_ROWS} rows.`,
            });
          }

          const disposition =
            uploadState.dispositionIndex === null
              ? "subscribed"
              : resolvePlatformRowDisposition(
                  options.sourcePlatform,
                  uploadState.dispositionIndex,
                  row,
                  null,
                  options.filename
                );

          uploadState.preview?.recordRow(disposition, row);

          if (sampleRows.length < MAX_CSV_IMPORT_SAMPLE_ROWS) {
            sampleRows.push(row);
          }

          uploadState.pendingBatch.push({
            disposition,
            rowNumber: uploadState.totalRows,
            values: row,
          });

          if (uploadState.pendingBatch.length >= batchSize) {
            yield* flushBatch;
          }
        }
      });

    yield* Stream.runForEach(stream, (chunk) =>
      Effect.gen(function* handleUploadChunk() {
        if (chunk.byteLength === 0) {
          return;
        }

        if (uploadState.mode === "undecided") {
          const detectedZip = isZipFilename || looksLikeZipArchive(chunk);

          if (detectedZip) {
            if (options.sourcePlatform !== "mailchimp") {
              return yield* new InvalidCsvFile({
                detail:
                  "Only Mailchimp imports accept ZIP archives. Choose Mailchimp or upload a CSV file.",
              });
            }

            uploadState.mode = "zip";
          } else {
            uploadState.mode = "csv";
          }
        }

        if (uploadState.mode === "zip") {
          uploadState.zipByteLength += chunk.byteLength;

          if (uploadState.zipByteLength > MAX_CSV_IMPORT_BYTES) {
            return yield* new InvalidCsvFile({
              detail: "ZIP archive exceeds the 10 MB upload size limit.",
            });
          }

          zipChunks.push(chunk);

          return;
        }

        const text = yield* decodeUtf8(chunk);
        const parsed = parser.push(text);

        if (!parsed.ok) {
          return yield* new InvalidCsvFile({ detail: parsed.detail });
        }

        yield* acceptCsvRows(parsed.rows);
      })
    );

    if (uploadState.mode === "zip") {
      const [singleChunk] = zipChunks;
      let archiveBytes: Uint8Array;

      if (zipChunks.length === 1 && singleChunk !== undefined) {
        archiveBytes = singleChunk;
      } else {
        archiveBytes = new Uint8Array(uploadState.zipByteLength);
        let offset = 0;

        for (const chunk of zipChunks) {
          archiveBytes.set(chunk, offset);
          offset += chunk.byteLength;
        }
      }

      zipChunks.length = 0;

      return yield* stageMailchimpZipBuffer(archiveBytes, {
        batchSize,
        onBatch: options.onBatch,
        onHeaders: options.onHeaders,
      });
    }

    const trailingText = yield* decodeUtf8();

    if (trailingText.length > 0) {
      const parsedTrailing = parser.push(trailingText);

      if (!parsedTrailing.ok) {
        return yield* new InvalidCsvFile({ detail: parsedTrailing.detail });
      }

      yield* acceptCsvRows(parsedTrailing.rows);
    }

    const finished = parser.finish();

    if (!finished.ok) {
      return yield* new InvalidCsvFile({ detail: finished.detail });
    }

    yield* acceptCsvRows(finished.rows);

    if (uploadState.headers === null) {
      return yield* new InvalidCsvFile({
        detail: "CSV file is empty.",
      });
    }

    yield* flushBatch;

    const previewSummary: ContactImportPreviewSummary =
      uploadState.preview?.build() ?? EMPTY_CONTACT_IMPORT_PREVIEW_SUMMARY;

    const sourceFiles: readonly ContactImportSourceFile[] = [];

    return {
      headers: uploadState.headers,
      previewSummary,
      sampleRows,
      sourceFiles,
      totalRows: uploadState.totalRows,
    };
  });

/**
 * Contact CSV import jobs, staged rows, and set-based batch ingestion in
 * Postgres. Every query is scoped to the request's or queued job's
 * `CurrentOrganization`. A failed query is a defect.
 */
export const ContactImportsLive = Layer.effect(
  ContactImports,
  Effect.gen(function* contactImportsRepository() {
    const db = yield* Database;
    const random = yield* SecureRandom.SecureRandom;

    const withRandom = Effect.provideService(SecureRandom.SecureRandom, random);

    const resolveBatchContacts = (
      organization: OrganizationId,
      mergedByLowerEmail: ReadonlyMap<string, MergedImportContact>
    ) =>
      Effect.gen(function* upsertContacts() {
        const lowerEmails = [...mergedByLowerEmail.keys()];

        const existingContacts = yield* db
          .select({
            addressFlags: contacts.addressFlags,
            addressVerificationStatus: contacts.addressVerificationStatus,
            addressVerifiedAt: contacts.addressVerifiedAt,
            id: contacts.id,
            lowerEmail: sql<string>`lower(${contacts.email})`,
            optedOutAt: contacts.optedOutAt,
          })
          .from(contacts)
          .where(
            and(
              eq(contacts.organizationId, organization),
              inArray(sql`lower(${contacts.email})`, lowerEmails)
            )
          )
          .orderBy(asc(contacts.id))
          .for("no key update")
          .pipe(Effect.orDie);

        const existingIdsByFlagKey = new Map<
          string,
          { readonly flags: readonly AddressFlag[]; readonly ids: string[] }
        >();

        const verificationUpdates: {
          readonly flags: readonly AddressFlag[];
          readonly id: string;
          readonly status: string;
          readonly verifiedAt: Date;
        }[] = [];

        for (const row of existingContacts) {
          const entry = mergedByLowerEmail.get(row.lowerEmail);

          if (entry === undefined) {
            continue;
          }

          if (entry.verification !== undefined) {
            const nextVerifiedAt = DateTime.toDateUtc(
              entry.verification.verifiedAt
            );

            const verificationChanged =
              row.addressVerificationStatus !== entry.verification.status ||
              row.addressVerifiedAt?.getTime() !== nextVerifiedAt.getTime();

            if (
              verificationChanged ||
              !sameFlags(row.addressFlags, entry.addressFlags)
            ) {
              verificationUpdates.push({
                flags: entry.addressFlags,
                id: row.id,
                status: entry.verification.status,
                verifiedAt: nextVerifiedAt,
              });
            }

            continue;
          }

          const mergedFlags = mergeBuiltInWithExistingVendorFlags(
            entry.addressFlags,
            row.addressFlags
          );

          if (!sameFlags(row.addressFlags, mergedFlags)) {
            const key = mergedFlags.join(",");
            const group = existingIdsByFlagKey.get(key);

            if (group === undefined) {
              existingIdsByFlagKey.set(key, {
                flags: mergedFlags,
                ids: [row.id],
              });
            } else {
              group.ids.push(row.id);
            }
          }
        }

        for (const group of existingIdsByFlagKey.values()) {
          yield* db
            .update(contacts)
            .set({
              addressFlags: [...group.flags],
              updatedAt: sql`now()`,
            })
            .where(
              and(
                eq(contacts.organizationId, organization),
                inArray(contacts.id, group.ids),
                sql`${contacts.addressFlags} is distinct from ${sql.param([...group.flags])}::text[]`
              )
            )
            .pipe(Effect.orDie);
        }

        if (verificationUpdates.length > 0) {
          const ids = verificationUpdates.map((item) => item.id);

          const flagsJson = verificationUpdates.map((item) =>
            JSON.stringify(item.flags)
          );

          const statuses = verificationUpdates.map((item) => item.status);

          const verifiedAts = verificationUpdates.map((item) =>
            item.verifiedAt.toISOString()
          );

          yield* db
            .execute(sql`
              update contacts as c
              set address_flags = v.flags,
                  address_verification_status = v.status,
                  address_verified_at = v.verified_at,
                  updated_at = now()
              from (
                select
                  u.id,
                  array(select jsonb_array_elements_text(u.flags_json)) as flags,
                  u.status,
                  u.verified_at
                from unnest(
                  ${sql.param(ids)}::text[],
                  ${sql.param(flagsJson)}::jsonb[],
                  ${sql.param(statuses)}::text[],
                  ${sql.param(verifiedAts)}::timestamptz[]
                ) as u(id, flags_json, status, verified_at)
              ) as v
              where c.organization_id = ${organization}
                and c.id = v.id
                and (
                  c.address_flags is distinct from v.flags
                  or c.address_verification_status is distinct from v.status
                  or c.address_verified_at is distinct from v.verified_at
                )
            `)
            .pipe(Effect.orDie);
        }

        const contactByLowerEmail = new Map<
          string,
          { readonly id: string; optedOut: boolean }
        >(
          existingContacts.map((row) => [
            row.lowerEmail,
            { id: row.id, optedOut: row.optedOutAt !== null },
          ])
        );

        const toInsert = [...mergedByLowerEmail.values()]
          .filter((entry) => !contactByLowerEmail.has(entry.lowerEmail))
          .toSorted((a, b) => {
            if (a.lowerEmail < b.lowerEmail) {
              return -1;
            }

            if (a.lowerEmail > b.lowerEmail) {
              return 1;
            }

            return 0;
          });

        if (toInsert.length === 0) {
          return { batchCreated: 0, contactByLowerEmail };
        }

        const newIds = yield* Effect.all(
          toInsert.map(() => withRandom(newContactId))
        );

        const insertEmails = toInsert.map((entry) => entry.email);

        const insertFlagsJson = toInsert.map((entry) =>
          JSON.stringify(entry.addressFlags)
        );

        const insertStatuses = toInsert.map(
          (entry) => entry.verification?.status ?? null
        );

        const insertVerifiedAts = toInsert.map((entry) =>
          entry.verification === undefined
            ? null
            : DateTime.formatIso(entry.verification.verifiedAt)
        );

        const { rows: inserted } = yield* db
          .execute<{ readonly id: string; readonly lowerEmail: string }>(sql`
            insert into contacts (
              id,
              organization_id,
              email,
              address_flags,
              address_verification_status,
              address_verified_at
            )
            select
              u.id,
              ${organization},
              u.email,
              array(select jsonb_array_elements_text(u.flags_json)),
              u.status,
              u.verified_at
            from unnest(
              ${sql.param(newIds)}::text[],
              ${sql.param(insertEmails)}::text[],
              ${sql.param(insertFlagsJson)}::jsonb[],
              ${sql.param(insertStatuses)}::text[],
              ${sql.param(insertVerifiedAts)}::timestamptz[]
            ) as u(id, email, flags_json, status, verified_at)
            on conflict do nothing
            returning id, lower(email) as "lowerEmail"
          `)
          .pipe(Effect.orDie);

        for (const row of inserted) {
          contactByLowerEmail.set(row.lowerEmail, {
            id: row.id,
            optedOut: false,
          });
        }

        if (inserted.length < toInsert.length) {
          const missingLowerEmails: string[] = [];

          for (const entry of toInsert) {
            if (!contactByLowerEmail.has(entry.lowerEmail)) {
              missingLowerEmails.push(entry.lowerEmail);
            }
          }

          if (missingLowerEmails.length > 0) {
            const raced = yield* db
              .select({
                id: contacts.id,
                lowerEmail: sql<string>`lower(${contacts.email})`,
                optedOutAt: contacts.optedOutAt,
              })
              .from(contacts)
              .where(
                and(
                  eq(contacts.organizationId, organization),
                  inArray(sql`lower(${contacts.email})`, missingLowerEmails)
                )
              )
              .orderBy(asc(contacts.id))
              .for("key share")
              .pipe(Effect.orDie);

            for (const row of raced) {
              contactByLowerEmail.set(row.lowerEmail, {
                id: row.id,
                optedOut: row.optedOutAt !== null,
              });
            }
          }
        }

        return { batchCreated: inserted.length, contactByLowerEmail };
      });

    const upsertBatchFieldValues = (
      organization: OrganizationId,
      mergedByLowerEmail: ReadonlyMap<string, MergedImportContact>,
      contactByLowerEmail: ReadonlyMap<
        string,
        { readonly id: string; readonly optedOut: boolean }
      >,
      fieldDefinitionsByKey: ReadonlyMap<string, FieldDefinition>
    ) =>
      Effect.gen(function* upsertFields() {
        const fieldValuesToUpsert: {
          readonly contactId: string;
          readonly fieldId: string;
          readonly organizationId: OrganizationId;
          readonly valueBoolean: boolean | null;
          readonly valueDate: string | null;
          readonly valueNumber: number | null;
          readonly valueText: string | null;
        }[] = [];

        for (const entry of mergedByLowerEmail.values()) {
          const resolved = contactByLowerEmail.get(entry.lowerEmail);

          if (resolved === undefined || entry.fields.size === 0) {
            continue;
          }

          for (const [key, typed] of entry.fields) {
            const definition = fieldDefinitionsByKey.get(key);

            if (definition === undefined) {
              continue;
            }

            fieldValuesToUpsert.push(
              toContactFieldValueRow(
                organization,
                resolved.id,
                definition.id,
                typed
              )
            );
          }
        }

        fieldValuesToUpsert.sort((a, b) => {
          if (a.contactId !== b.contactId) {
            return a.contactId < b.contactId ? -1 : 1;
          }

          if (a.fieldId !== b.fieldId) {
            return a.fieldId < b.fieldId ? -1 : 1;
          }

          return 0;
        });

        for (const chunk of sliceIntoChunks(
          fieldValuesToUpsert,
          FIELD_UPSERT_CHUNK_SIZE
        )) {
          const contactIds = chunk.map((row) => row.contactId);
          const fieldIds = chunk.map((row) => row.fieldId);
          const textValues = chunk.map((row) => row.valueText);

          const numberValues = chunk.map((row) =>
            row.valueNumber === null ? null : String(row.valueNumber)
          );

          const dateValues = chunk.map((row) => row.valueDate);

          const booleanValues = chunk.map((row) =>
            row.valueBoolean === null ? null : String(row.valueBoolean)
          );

          yield* db
            .execute(sql`
              insert into contact_field_values (
                organization_id,
                contact_id,
                field_id,
                value_text,
                value_number,
                value_date,
                value_boolean
              )
              select
                ${organization},
                u.contact_id,
                u.field_id,
                u.value_text,
                u.value_number,
                u.value_date,
                u.value_boolean
              from unnest(
                ${sql.param(contactIds)}::text[],
                ${sql.param(fieldIds)}::text[],
                ${sql.param(textValues)}::text[],
                ${sql.param(numberValues)}::double precision[],
                ${sql.param(dateValues)}::date[],
                ${sql.param(booleanValues)}::boolean[]
              ) as u(contact_id, field_id, value_text, value_number, value_date, value_boolean)
              on conflict (contact_id, field_id) do update
                set value_text = excluded.value_text,
                    value_number = excluded.value_number,
                    value_date = excluded.value_date,
                    value_boolean = excluded.value_boolean,
                    updated_at = now()
                where contact_field_values.value_text is distinct from excluded.value_text
                   or contact_field_values.value_number is distinct from excluded.value_number
                   or contact_field_values.value_date is distinct from excluded.value_date
                   or contact_field_values.value_boolean is distinct from excluded.value_boolean
            `)
            .pipe(Effect.orDie);
        }
      });

    const insertBatchSuppressions = (
      organization: OrganizationId,
      suppressionsByLowerEmail: ReadonlyMap<string, MergedSuppressionEntry>
    ) =>
      Effect.gen(function* insertSuppressions() {
        if (suppressionsByLowerEmail.size === 0) {
          return 0;
        }

        const entries = [...suppressionsByLowerEmail.values()].toSorted(
          (left, right) => {
            if (left.lowerEmail < right.lowerEmail) {
              return -1;
            }

            if (left.lowerEmail > right.lowerEmail) {
              return 1;
            }

            return 0;
          }
        );

        let insertedCount = 0;

        for (const chunk of sliceIntoChunks(
          entries,
          SUPPRESSION_INSERT_CHUNK_SIZE
        )) {
          const ids = yield* Effect.all(
            chunk.map(() => withRandom(newSuppressionId))
          );

          const emails = chunk.map((entry) => entry.email);
          const reasons = chunk.map((entry) => entry.reason);

          const { rows: inserted } = yield* db
            .execute<{ readonly id: string }>(sql`
              insert into suppressions (id, organization_id, email, reason)
              select
                u.id,
                ${organization},
                u.email,
                u.reason
              from unnest(
                ${sql.param(ids)}::text[],
                ${sql.param(emails)}::text[],
                ${sql.param(reasons)}::text[]
              ) as u(id, email, reason)
              on conflict do nothing
              returning id
            `)
            .pipe(Effect.orDie);

          insertedCount += inserted.length;
        }

        return insertedCount;
      });

    const resolveBatchTags = (
      organization: OrganizationId,
      mergedByLowerEmail: ReadonlyMap<string, MergedImportContact>
    ) =>
      Effect.gen(function* ensureBatchTags() {
        const neededByLower = new Map<string, string>();

        for (const contact of mergedByLowerEmail.values()) {
          for (const [lower, displayName] of contact.tags) {
            if (!neededByLower.has(lower)) {
              neededByLower.set(lower, displayName);
            }
          }
        }

        const tagIdByLowerName = new Map<string, string>();

        if (neededByLower.size === 0) {
          return tagIdByLowerName;
        }

        const existingTags = yield* db
          .select({ id: tags.id, name: tags.name })
          .from(tags)
          .where(eq(tags.organizationId, organization))
          .pipe(Effect.orDie);

        for (const row of existingTags) {
          tagIdByLowerName.set(row.name.toLowerCase(), row.id);
        }

        const hasMissing = [...neededByLower.keys()].some(
          (lower) => !tagIdByLowerName.has(lower)
        );

        if (!hasMissing || existingTags.length >= MAX_TAGS_PER_ORGANIZATION) {
          return tagIdByLowerName;
        }

        // WARNING: lock the Organization row so concurrent tag creation during imports cannot bypass MAX_TAGS_PER_ORGANIZATION.
        yield* db
          .select({ id: organizations.id })
          .from(organizations)
          .where(eq(organizations.id, organization))
          .for("no key update")
          .pipe(Effect.orDie);

        const refreshedTags = yield* db
          .select({ id: tags.id, name: tags.name })
          .from(tags)
          .where(eq(tags.organizationId, organization))
          .pipe(Effect.orDie);

        tagIdByLowerName.clear();

        for (const row of refreshedTags) {
          tagIdByLowerName.set(row.name.toLowerCase(), row.id);
        }

        const capacity = Math.max(
          0,
          MAX_TAGS_PER_ORGANIZATION - refreshedTags.length
        );

        if (capacity === 0) {
          return tagIdByLowerName;
        }

        const toCreate = [...neededByLower.entries()]
          .filter(([lower]) => !tagIdByLowerName.has(lower))
          .toSorted(([left], [right]) => {
            if (left < right) {
              return -1;
            }

            if (left > right) {
              return 1;
            }

            return 0;
          })
          .slice(0, capacity);

        if (toCreate.length === 0) {
          return tagIdByLowerName;
        }

        const tagIds = yield* Effect.all(
          toCreate.map(() => withRandom(newTagId))
        );

        const created = yield* db
          .insert(tags)
          .values(
            toCreate.map(([, displayName], index) => ({
              id: tagIds[index] ?? "",
              name: displayName,
              organizationId: organization,
            }))
          )
          .onConflictDoNothing()
          .returning({ id: tags.id, name: tags.name })
          .pipe(Effect.orDie);

        for (const row of created) {
          tagIdByLowerName.set(row.name.toLowerCase(), row.id);
        }

        return tagIdByLowerName;
      });

    const attachBatchTags = (
      organization: OrganizationId,
      mergedByLowerEmail: ReadonlyMap<string, MergedImportContact>,
      contactByLowerEmail: ReadonlyMap<
        string,
        { readonly id: string; optedOut: boolean }
      >,
      tagIdByLowerName: ReadonlyMap<string, string>
    ) =>
      Effect.gen(function* insertContactTags() {
        if (tagIdByLowerName.size === 0) {
          return 0;
        }

        const candidateContactIds: string[] = [];

        for (const entry of mergedByLowerEmail.values()) {
          if (entry.tags.size === 0) {
            continue;
          }

          const resolved = contactByLowerEmail.get(entry.lowerEmail);

          if (resolved !== undefined) {
            candidateContactIds.push(resolved.id);
          }
        }

        if (candidateContactIds.length === 0) {
          return 0;
        }

        const existingLinks = yield* db
          .select({
            contactId: contactTags.contactId,
            tagId: contactTags.tagId,
          })
          .from(contactTags)
          .where(
            and(
              eq(contactTags.organizationId, organization),
              inArray(contactTags.contactId, candidateContactIds)
            )
          )
          .pipe(Effect.orDie);

        const existingByContact = new Map<string, Set<string>>();

        for (const link of existingLinks) {
          const set = existingByContact.get(link.contactId);

          if (set === undefined) {
            existingByContact.set(link.contactId, new Set([link.tagId]));
          } else {
            set.add(link.tagId);
          }
        }

        const pairs: {
          readonly contactId: string;
          readonly organizationId: OrganizationId;
          readonly tagId: string;
        }[] = [];

        for (const entry of mergedByLowerEmail.values()) {
          if (entry.tags.size === 0) {
            continue;
          }

          const resolved = contactByLowerEmail.get(entry.lowerEmail);

          if (resolved === undefined) {
            continue;
          }

          const attachedSet = existingByContact.get(resolved.id) ?? new Set();
          let remaining = Math.max(0, MAX_TAGS_PER_CONTACT - attachedSet.size);

          for (const lowerTag of entry.tags.keys()) {
            if (remaining <= 0) {
              break;
            }

            const tagId = tagIdByLowerName.get(lowerTag);

            if (tagId === undefined || attachedSet.has(tagId)) {
              continue;
            }

            attachedSet.add(tagId);
            remaining -= 1;
            pairs.push({
              contactId: resolved.id,
              organizationId: organization,
              tagId,
            });
          }
        }

        if (pairs.length === 0) {
          return 0;
        }

        pairs.sort((left, right) => {
          if (left.contactId !== right.contactId) {
            return left.contactId < right.contactId ? -1 : 1;
          }

          if (left.tagId !== right.tagId) {
            return left.tagId < right.tagId ? -1 : 1;
          }

          return 0;
        });

        const taggedContactIds = new Set<string>();

        for (const chunk of sliceIntoChunks(pairs, TAG_ATTACH_CHUNK_SIZE)) {
          const contactIds = chunk.map((pair) => pair.contactId);
          const tagIds = chunk.map((pair) => pair.tagId);

          const { rows: inserted } = yield* db
            .execute<{ readonly contactId: string }>(sql`
              insert into contact_tags (organization_id, contact_id, tag_id)
              select
                ${organization},
                u.contact_id,
                u.tag_id
              from unnest(
                ${sql.param(contactIds)}::text[],
                ${sql.param(tagIds)}::text[]
              ) as u(contact_id, tag_id)
              on conflict (contact_id, tag_id) do nothing
              returning contact_id as "contactId"
            `)
            .pipe(Effect.orDie);

          for (const row of inserted) {
            taggedContactIds.add(row.contactId);
          }
        }

        return taggedContactIds.size;
      });

    const applyBatchOptOuts = (
      organization: OrganizationId,
      mergedByLowerEmail: ReadonlyMap<string, MergedImportContact>,
      contactByLowerEmail: Map<
        string,
        { readonly id: string; optedOut: boolean }
      >,
      optOutUnsubscribed: boolean
    ) =>
      Effect.gen(function* optOutBatchContacts() {
        const optOutIds: string[] = [];

        for (const entry of mergedByLowerEmail.values()) {
          const shouldOptOut =
            entry.disposition === "opted_out" ||
            (optOutUnsubscribed && entry.disposition === "unsubscribed");

          if (!shouldOptOut) {
            continue;
          }

          const resolved = contactByLowerEmail.get(entry.lowerEmail);

          if (resolved !== undefined && !resolved.optedOut) {
            optOutIds.push(resolved.id);
          }
        }

        if (optOutIds.length === 0) {
          return 0;
        }

        optOutIds.sort();

        const updated = yield* db
          .update(contacts)
          .set({
            optedOutAt: sql`now()`,
            updatedAt: sql`now()`,
          })
          .where(
            and(
              eq(contacts.organizationId, organization),
              inArray(contacts.id, optOutIds),
              isNull(contacts.optedOutAt)
            )
          )
          .returning({ id: contacts.id })
          .pipe(Effect.orDie);

        if (updated.length > 0) {
          yield* db
            .insert(contactConsentEvents)
            .values(
              updated.map((row) => ({
                action: "opted_out",
                contactId: row.id,
                ipAddress: null,
                listId: null,
                organizationId: organization,
                source: "import",
                userAgent: null,
              }))
            )
            .pipe(Effect.orDie);

          const newlyOptedOutSet = new Set(updated.map((row) => row.id));

          for (const state of contactByLowerEmail.values()) {
            if (newlyOptedOutSet.has(state.id)) {
              state.optedOut = true;
            }
          }
        }

        return updated.length;
      });

    const applyBatchUnsubscribes = (
      organization: OrganizationId,
      targetLists: readonly {
        readonly doubleOptIn: boolean;
        readonly id: string;
      }[],
      mergedByLowerEmail: ReadonlyMap<string, MergedImportContact>,
      contactByLowerEmail: ReadonlyMap<
        string,
        { readonly id: string; optedOut: boolean }
      >
    ) =>
      Effect.gen(function* upsertUnsubscribedSubscriptions() {
        if (targetLists.length === 0) {
          return 0;
        }

        const unsubContactIds: string[] = [];

        for (const entry of mergedByLowerEmail.values()) {
          if (entry.disposition !== "unsubscribed") {
            continue;
          }

          const resolved = contactByLowerEmail.get(entry.lowerEmail);

          if (resolved !== undefined) {
            unsubContactIds.push(resolved.id);
          }
        }

        if (unsubContactIds.length === 0) {
          return 0;
        }

        const pairs: { readonly contactId: string; readonly listId: string }[] =
          [];

        for (const list of targetLists) {
          for (const contactId of unsubContactIds) {
            pairs.push({ contactId, listId: list.id });
          }
        }

        pairs.sort((left, right) => {
          if (left.listId !== right.listId) {
            return left.listId < right.listId ? -1 : 1;
          }

          if (left.contactId !== right.contactId) {
            return left.contactId < right.contactId ? -1 : 1;
          }

          return 0;
        });

        const unsubscribedContacts = new Set<string>();

        for (const chunk of sliceIntoChunks(
          pairs,
          SUBSCRIPTION_INSERT_CHUNK_SIZE
        )) {
          const subIds = yield* Effect.all(
            chunk.map(() => withRandom(newSubscriptionId))
          );

          const listIds = chunk.map((pair) => pair.listId);
          const contactIds = chunk.map((pair) => pair.contactId);

          const { rows: changed } = yield* db
            .execute<{ readonly contactId: string; readonly listId: string }>(
              sql`
                insert into subscriptions (
                  id,
                  organization_id,
                  list_id,
                  contact_id,
                  status,
                  consent_source,
                  consented_at
                )
                select
                  u.id,
                  ${organization},
                  u.list_id,
                  u.contact_id,
                  'unsubscribed',
                  null,
                  null
                from unnest(
                  ${sql.param(subIds)}::text[],
                  ${sql.param(listIds)}::text[],
                  ${sql.param(contactIds)}::text[]
                ) as u(id, list_id, contact_id)
                on conflict (list_id, contact_id) do update
                  set status = 'unsubscribed',
                      updated_at = now()
                  where subscriptions.status is distinct from 'unsubscribed'
                returning contact_id as "contactId", list_id as "listId"
              `
            )
            .pipe(Effect.orDie);

          if (changed.length > 0) {
            const changedContactIds = changed.map((row) => row.contactId);
            const changedListIds = changed.map((row) => row.listId);

            yield* db
              .execute(sql`
                insert into contact_consent_events (
                  organization_id,
                  contact_id,
                  list_id,
                  action,
                  source,
                  ip_address,
                  user_agent
                )
                select
                  ${organization},
                  u.contact_id,
                  u.list_id,
                  'unsubscribed',
                  'import',
                  null,
                  null
                from unnest(
                  ${sql.param(changedContactIds)}::text[],
                  ${sql.param(changedListIds)}::text[]
                ) as u(contact_id, list_id)
              `)
              .pipe(Effect.orDie);

            for (const row of changed) {
              unsubscribedContacts.add(row.contactId);
            }
          }
        }

        return unsubscribedContacts.size;
      });

    const subscribeBatchContacts = (
      organization: OrganizationId,
      targetLists: readonly {
        readonly doubleOptIn: boolean;
        readonly id: string;
      }[],
      mergedByLowerEmail: ReadonlyMap<string, MergedImportContact>,
      contactByLowerEmail: ReadonlyMap<
        string,
        { readonly id: string; optedOut: boolean }
      >,
      suppressionsByLowerEmail: ReadonlyMap<string, MergedSuppressionEntry>,
      onPending: (
        pending: readonly PendingSubscription[]
      ) => Effect.Effect<void>
    ) =>
      Effect.gen(function* insertBatchSubscriptions() {
        if (targetLists.length === 0) {
          return 0;
        }

        // WARNING: Opted-out Contacts, non-subscribed/unsubscribed/suppressed rows are never subscribed by an import; existing Subscriptions (including unsubscribed) are preserved by ON CONFLICT DO NOTHING.
        const eligibleContactIds: string[] = [];

        for (const entry of mergedByLowerEmail.values()) {
          if (
            entry.disposition !== "subscribed" ||
            suppressionsByLowerEmail.has(entry.lowerEmail)
          ) {
            continue;
          }

          const resolved = contactByLowerEmail.get(entry.lowerEmail);

          if (resolved !== undefined && !resolved.optedOut) {
            eligibleContactIds.push(resolved.id);
          }
        }

        if (eligibleContactIds.length === 0) {
          return 0;
        }

        const doubleOptInListIds = new Set<string>();

        for (const list of targetLists) {
          if (list.doubleOptIn) {
            doubleOptInListIds.add(list.id);
          }
        }

        const subscriptionPairs: {
          readonly contactId: string;
          readonly doubleOptIn: boolean;
          readonly listId: string;
        }[] = [];

        for (const list of targetLists) {
          for (const contactId of eligibleContactIds) {
            subscriptionPairs.push({
              contactId,
              doubleOptIn: list.doubleOptIn,
              listId: list.id,
            });
          }
        }

        subscriptionPairs.sort((a, b) => {
          if (a.listId !== b.listId) {
            return a.listId < b.listId ? -1 : 1;
          }

          if (a.contactId !== b.contactId) {
            return a.contactId < b.contactId ? -1 : 1;
          }

          return 0;
        });

        const pendingToEnqueue: PendingSubscription[] = [];

        for (const chunk of sliceIntoChunks(
          subscriptionPairs,
          SUBSCRIPTION_INSERT_CHUNK_SIZE
        )) {
          const subIds = yield* Effect.all(
            chunk.map(() => withRandom(newSubscriptionId))
          );

          const listIds = chunk.map((pair) => pair.listId);
          const contactIds = chunk.map((pair) => pair.contactId);

          const statuses = chunk.map((pair) =>
            pair.doubleOptIn ? "pending" : "subscribed"
          );

          const consentSources = chunk.map((pair) =>
            pair.doubleOptIn ? null : "import"
          );

          const hasConsents = chunk.map((pair) =>
            pair.doubleOptIn ? "false" : "true"
          );

          const { rows: insertedSubs } = yield* db
            .execute<{ readonly contactId: string; readonly listId: string }>(
              sql`
                insert into subscriptions (
                  id,
                  organization_id,
                  list_id,
                  contact_id,
                  status,
                  consent_source,
                  consented_at
                )
                select
                  u.id,
                  ${organization},
                  u.list_id,
                  u.contact_id,
                  u.status,
                  u.consent_source,
                  case when u.has_consent then now() else null end
                from unnest(
                  ${sql.param(subIds)}::text[],
                  ${sql.param(listIds)}::text[],
                  ${sql.param(contactIds)}::text[],
                  ${sql.param(statuses)}::text[],
                  ${sql.param(consentSources)}::text[],
                  ${sql.param(hasConsents)}::boolean[]
                ) as u(id, list_id, contact_id, status, consent_source, has_consent)
                on conflict (list_id, contact_id) do nothing
                returning contact_id as "contactId", list_id as "listId"
              `
            )
            .pipe(Effect.orDie);

          if (insertedSubs.length > 0) {
            const insertedContactIds = insertedSubs.map((row) => row.contactId);
            const insertedListIds = insertedSubs.map((row) => row.listId);

            yield* db
              .execute(sql`
                insert into contact_consent_events (
                  organization_id,
                  contact_id,
                  list_id,
                  action,
                  source,
                  ip_address,
                  user_agent
                )
                select
                  ${organization},
                  u.contact_id,
                  u.list_id,
                  'subscribed',
                  'import',
                  null,
                  null
                from unnest(
                  ${sql.param(insertedContactIds)}::text[],
                  ${sql.param(insertedListIds)}::text[]
                ) as u(contact_id, list_id)
              `)
              .pipe(Effect.orDie);
          }

          for (const row of insertedSubs) {
            if (doubleOptInListIds.has(row.listId)) {
              pendingToEnqueue.push({
                contactId: ContactIdSchema.make(row.contactId),
                listId: ListIdSchema.make(row.listId),
              });
            }
          }
        }

        if (pendingToEnqueue.length > 0) {
          yield* onPending(pendingToEnqueue);
        }

        const pendingContactIds = new Set<string>();

        for (const item of pendingToEnqueue) {
          pendingContactIds.add(item.contactId);
        }

        return pendingContactIds.size;
      });

    const deleteStagedRowsForImports = (importIds: readonly string[]) =>
      Effect.gen(function* deleteStagedRowsInBatches() {
        if (importIds.length === 0) {
          return;
        }

        for (const idChunk of sliceIntoChunks(
          importIds,
          PRUNE_IMPORT_BATCH_SIZE
        )) {
          for (;;) {
            const { rows } = yield* db
              .execute<{ readonly deleted: number }>(sql`
                with doomed as (
                  select import_id, row_number
                  from contact_import_rows
                  where import_id in (${sql.join(
                    idChunk.map((id) => sql`${id}`),
                    sql`, `
                  )})
                  order by import_id asc, row_number asc
                  limit ${STAGED_ROW_DELETE_BATCH_SIZE}
                  for update skip locked
                ),
                removed as (
                  delete from contact_import_rows as r
                  using doomed as d
                  where r.import_id = d.import_id
                    and r.row_number = d.row_number
                  returning 1
                )
                select count(*)::int as deleted from removed
              `)
              .pipe(Effect.orDie);

            const deleted = rows[0]?.deleted ?? 0;

            if (deleted < STAGED_ROW_DELETE_BATCH_SIZE) {
              break;
            }
          }
        }
      });

    const cleanupAbortedUpload = (
      organization: OrganizationId,
      importId: string
    ) =>
      Effect.gen(function* cleanupUpload() {
        yield* deleteStagedRowsForImports([importId]);
        yield* db
          .delete(contactImports)
          .where(
            and(
              eq(contactImports.organizationId, organization),
              eq(contactImports.id, importId),
              isNull(contactImports.stagedAt)
            )
          )
          .pipe(Effect.orDie);
      }).pipe(Effect.catchCause(() => Effect.void));

    const loadBatchFieldDefinitions = (
      organization: OrganizationId,
      mapping: ContactImportMapping
    ) =>
      Effect.gen(function* queryFieldDefinitions() {
        const mappedKeys = Object.keys(mapping.fields);
        const loadAllFields = mapping.attributesColumn !== null;

        const fieldRows =
          !loadAllFields && mappedKeys.length === 0
            ? []
            : yield* db
                .select({
                  id: contactFields.id,
                  key: contactFields.key,
                  type: contactFields.type,
                })
                .from(contactFields)
                .where(
                  and(
                    eq(contactFields.organizationId, organization),
                    loadAllFields
                      ? undefined
                      : inArray(contactFields.key, mappedKeys)
                  )
                )
                .orderBy(asc(contactFields.id))
                .for("key share")
                .pipe(Effect.orDie);

        return new Map<string, FieldDefinition>(
          fieldRows.map((row) => [
            row.key,
            {
              id: row.id,
              key: row.key,
              type: decodeFieldType(row.type),
            },
          ])
        );
      });

    return {
      // WARNING: never wrap upload stream parsing in a single Postgres transaction; a slow client stream would hold a pooled connection and transaction open for the entire upload. Each staged batch writes in its own short statement, and `staged_at` stays NULL until EOF so incomplete uploads remain invisible and unstartable.
      createFromStream: (filename, stream, sourcePlatform = "csv") =>
        Effect.gen(function* stageCsvImport() {
          const organization = yield* currentOrganizationId;
          const importId = yield* withRandom(newContactImportId);
          let uploadRowAttempted = false;
          let finalized = false;

          return yield* Effect.gen(function* persistStagedCsv() {
            const { previewSummary, sampleRows, sourceFiles, totalRows } =
              yield* withUploadTimeouts(
                stream,
                csvUploadTimeoutError,
                (timedStream) =>
                  streamPlatformUpload(timedStream, {
                    filename,
                    onBatch: (batch) => {
                      const rowNumbers = batch.map((row) => row.rowNumber);
                      const dispositions = batch.map((row) => row.disposition);

                      const valuesJson = batch.map((row) =>
                        JSON.stringify(row.values)
                      );

                      return db
                        .execute(sql`
                          insert into contact_import_rows (
                            organization_id,
                            import_id,
                            row_number,
                            disposition,
                            values
                          )
                          select
                            ${organization},
                            ${importId},
                            u.row_number,
                            u.disposition,
                            u.values
                          from unnest(
                            ${sql.param(rowNumbers)}::int[],
                            ${sql.param(dispositions)}::text[],
                            ${sql.param(valuesJson)}::jsonb[]
                          ) as u(row_number, disposition, values)
                        `)
                        .pipe(Effect.asVoid, Effect.orDie);
                    },
                    onHeaders: (headers) =>
                      Effect.suspend(() => {
                        uploadRowAttempted = true;

                        return db
                          .insert(contactImports)
                          .values({
                            filename,
                            headers: [...headers],
                            id: importId,
                            organizationId: organization,
                            sampleRows: [],
                            sourcePlatform,
                            stagedAt: null,
                            status: "pending_mapping",
                            totalRows: 0,
                          })
                          .pipe(Effect.orDie);
                      }),
                    sourcePlatform,
                  })
              );

            const [created] = yield* db
              .update(contactImports)
              .set({
                previewSummary,
                sampleRows: sampleRows.map((row) => [...row]),
                sourceFiles: [...sourceFiles],
                stagedAt: sql`now()`,
                totalRows,
                updatedAt: sql`now()`,
              })
              .where(
                and(
                  eq(contactImports.organizationId, organization),
                  eq(contactImports.id, importId),
                  isNull(contactImports.stagedAt)
                )
              )
              .returning(importColumns)
              .pipe(Effect.orDie);

            if (created === undefined) {
              return yield* Effect.die(
                new Error("Uploaded contact import row disappeared")
              );
            }

            finalized = true;

            return yield* decodeContactImport(toContactImport(created)).pipe(
              Effect.orDie
            );
          }).pipe(
            Effect.onExit((exit) =>
              !finalized && uploadRowAttempted && Exit.isFailure(exit)
                ? cleanupAbortedUpload(organization, importId)
                : Effect.void
            )
          );
        }),

      estimateVerification: (id, emailColumn, now) =>
        Effect.gen(function* computeVerificationEstimate() {
          const organization = yield* currentOrganizationId;

          const [importRow] = yield* db
            .select({
              headers: contactImports.headers,
              id: contactImports.id,
            })
            .from(contactImports)
            .where(
              and(
                eq(contactImports.organizationId, organization),
                eq(contactImports.id, id),
                isNotNull(contactImports.stagedAt)
              )
            )
            .pipe(Effect.orDie);

          if (importRow === undefined) {
            return yield* new ContactImportNotFound();
          }

          const headers = decodeStringArray(importRow.headers);

          if (emailColumn < 0 || emailColumn >= headers.length) {
            return yield* new InvalidContactImportMapping({
              detail: `Email column index ${emailColumn} is out of range for ${headers.length} CSV columns.`,
            });
          }

          const [integrationRow] = yield* db
            .select({
              enabled: integrations.enabled,
              settings: integrations.settings,
              vendor: integrations.vendor,
            })
            .from(integrations)
            .where(
              and(
                eq(integrations.organizationId, organization),
                eq(integrations.kind, "address-verification")
              )
            )
            .pipe(Effect.orDie);

          const parsedSettings =
            integrationRow === undefined
              ? null
              : decodeVerificationSettings(integrationRow.settings);

          const parsedVendor =
            integrationRow === undefined
              ? null
              : decodeVerificationVendor(integrationRow.vendor);

          const emailPattern = BROWSER_EMAIL_INPUT_PATTERN.source;

          const isEnabled =
            integrationRow !== undefined &&
            integrationRow.enabled &&
            parsedSettings !== null &&
            parsedSettings.runOnImports;

          if (!isEnabled) {
            const { rows } = yield* db
              .execute<{ readonly total_unique_count: number }>(sql`
                with trimmed as (
                  select btrim(
                    coalesce(r.values ->> ${emailColumn}, ''),
                    ${EMAIL_TRIM_CHARS}
                  ) as raw_email
                  from contact_import_rows r
                  where r.organization_id = ${organization}
                    and r.import_id = ${id}
                    and r.disposition in ('subscribed', 'non_subscribed')
                )
                select count(distinct lower(raw_email))::int as total_unique_count
                from trimmed
                where char_length(raw_email) between 1 and ${MAX_EMAIL_LENGTH}
                  and raw_email ~ ${emailPattern}
              `)
              .pipe(Effect.orDie);

            return yield* decodeVerificationEstimate({
              alreadyMailedCount: 0,
              billableCount: 0,
              cachedCount: 0,
              enabled: false,
              onlyUnmailed: parsedSettings?.onlyUnmailed ?? false,
              totalUniqueCount: rows[0]?.total_unique_count ?? 0,
              vendor: parsedVendor,
            }).pipe(Effect.orDie);
          }

          const freshCutoff = DateTime.toDateUtc(
            DateTime.subtract(now, { days: ADDRESS_VERIFICATION_CACHE_DAYS })
          );

          const { onlyUnmailed } = parsedSettings;

          const { rows } = yield* db
            .execute<{
              readonly already_mailed_count: number;
              readonly cached_count: number;
              readonly total_unique_count: number;
            }>(sql`
              with trimmed as (
                select btrim(
                  coalesce(r.values ->> ${emailColumn}, ''),
                  ${EMAIL_TRIM_CHARS}
                ) as raw_email
                from contact_import_rows r
                where r.organization_id = ${organization}
                  and r.import_id = ${id}
                  and r.disposition in ('subscribed', 'non_subscribed')
              ),
              candidate_emails as (
                select distinct lower(raw_email) as lower_email
                from trimmed
                where char_length(raw_email) between 1 and ${MAX_EMAIL_LENGTH}
                  and raw_email ~ ${emailPattern}
              )
              select
                count(*)::int as total_unique_count,
                count(*) filter (
                  where c.address_verified_at is not null
                    and c.address_verified_at >= ${freshCutoff}
                )::int as cached_count,
                count(*) filter (
                  where (c.address_verified_at is null or c.address_verified_at < ${freshCutoff})
                    and ${onlyUnmailed}
                    and coalesce(ce.sent_count, 0) > 0
                    and coalesce(ce.bounced_count, 0) = 0
                )::int as already_mailed_count
              from candidate_emails e
              left join contacts c
                on c.organization_id = ${organization}
                and lower(c.email) = e.lower_email
              left join contact_engagement ce
                on ce.organization_id = c.organization_id
                and ce.contact_id = c.id
            `)
            .pipe(Effect.orDie);

          const [counts] = rows;
          const totalUniqueCount = counts?.total_unique_count ?? 0;
          const cachedCount = counts?.cached_count ?? 0;
          const alreadyMailedCount = counts?.already_mailed_count ?? 0;

          const billableCount = Math.max(
            0,
            totalUniqueCount - cachedCount - alreadyMailedCount
          );

          return yield* decodeVerificationEstimate({
            alreadyMailedCount,
            billableCount,
            cachedCount,
            enabled: true,
            onlyUnmailed,
            totalUniqueCount,
            vendor: parsedVendor,
          }).pipe(Effect.orDie);
        }),

      get: (id) =>
        Effect.gen(function* getImport() {
          const organization = yield* currentOrganizationId;

          const [row] = yield* db
            .select(importColumns)
            .from(contactImports)
            .where(
              and(
                eq(contactImports.organizationId, organization),
                eq(contactImports.id, id),
                isNotNull(contactImports.stagedAt)
              )
            )
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new ContactImportNotFound();
          }

          return yield* decodeContactImport(toContactImport(row)).pipe(
            Effect.orDie
          );
        }),

      page: (filter) =>
        withRepeatableReadReadOnly(db, () =>
          Effect.gen(function* pageImports() {
            const organization = yield* currentOrganizationId;

            const page = yield* newestFirstPage(db, {
              cursor: filter,
              id: contactImports.id,
              matching: isNotNull(contactImports.stagedAt),
              rows: (where, order, limit) =>
                db
                  .select(importSummaryColumns)
                  .from(contactImports)
                  .where(where)
                  .orderBy(order)
                  .limit(limit),
              scope: eq(contactImports.organizationId, organization),
              table: contactImports,
            });

            return yield* decodeContactImportPage({
              imports: page.items.map(toContactImportSummary),
              next: page.next,
              previous: page.previous,
              start: page.start,
              total: page.total,
              totalCapped: page.totalCapped,
            }).pipe(Effect.orDie);
          })
        ).pipe(Effect.catchTag("SqlError", Effect.die)),

      markFailed: (id, errorMessage) =>
        Effect.gen(function* failImport() {
          const organization = yield* currentOrganizationId;

          const updated = yield* db
            .update(contactImports)
            .set({
              completedAt: sql`now()`,
              errorMessage,
              status: "failed",
              updatedAt: sql`now()`,
            })
            .where(
              and(
                eq(contactImports.organizationId, organization),
                eq(contactImports.id, id),
                inArray(contactImports.status, ["queued", "processing"])
              )
            )
            .returning({ id: contactImports.id })
            .pipe(Effect.orDie);

          if (updated.length === 0) {
            return;
          }

          yield* deleteStagedRowsForImports([id]);
        }),

      pruneAbandonedPendingMapping: (olderThan) =>
        Effect.gen(function* pruneAbandoned() {
          const cutoffDate = DateTime.toDateUtc(olderThan);
          let totalPruned = 0;

          for (;;) {
            const abandonedUploads = yield* db
              .select({ id: contactImports.id })
              .from(contactImports)
              .where(
                and(
                  eq(contactImports.status, "pending_mapping"),
                  isNull(contactImports.stagedAt),
                  lt(contactImports.createdAt, cutoffDate)
                )
              )
              .orderBy(asc(contactImports.createdAt), asc(contactImports.id))
              .limit(PRUNE_IMPORT_BATCH_SIZE)
              .pipe(Effect.orDie);

            if (abandonedUploads.length === 0) {
              break;
            }

            const uploadIds = abandonedUploads.map((row) => row.id);

            yield* deleteStagedRowsForImports(uploadIds);

            const deletedUploads = yield* db
              .delete(contactImports)
              .where(
                and(
                  inArray(contactImports.id, uploadIds),
                  isNull(contactImports.stagedAt)
                )
              )
              .returning({ id: contactImports.id })
              .pipe(Effect.orDie);

            totalPruned += deletedUploads.length;

            if (abandonedUploads.length < PRUNE_IMPORT_BATCH_SIZE) {
              break;
            }
          }

          for (;;) {
            const expiredPending = yield* db
              .execute<{ readonly id: string }>(sql`
                with doomed as (
                  select id
                  from contact_imports
                  where status = 'pending_mapping'
                    and staged_at is not null
                    and created_at < ${cutoffDate}
                  order by created_at asc, id asc
                  limit ${PRUNE_IMPORT_BATCH_SIZE}
                  for update skip locked
                )
                update contact_imports as ci
                set status = 'failed',
                    error_message = ${ABANDONED_IMPORT_EXPIRED_MESSAGE},
                    completed_at = now(),
                    updated_at = now()
                from doomed
                where ci.id = doomed.id
                returning ci.id
              `)
              .pipe(Effect.orDie);

            const expiredIds = expiredPending.rows.map((row) => row.id);

            if (expiredIds.length === 0) {
              break;
            }

            yield* deleteStagedRowsForImports(expiredIds);
            totalPruned += expiredIds.length;

            if (expiredIds.length < PRUNE_IMPORT_BATCH_SIZE) {
              break;
            }
          }

          for (;;) {
            const staleProcessing = yield* db
              .execute<{ readonly id: string }>(sql`
                with doomed as (
                  select id
                  from contact_imports
                  where status in ('queued', 'processing')
                    and updated_at < ${cutoffDate}
                  order by updated_at asc, id asc
                  limit ${PRUNE_IMPORT_BATCH_SIZE}
                  for update skip locked
                )
                update contact_imports as ci
                set status = 'failed',
                    error_message = ${STALE_PROCESSING_IMPORT_MESSAGE},
                    completed_at = now(),
                    updated_at = now()
                from doomed
                where ci.id = doomed.id
                returning ci.id
              `)
              .pipe(Effect.orDie);

            const staleIds = staleProcessing.rows.map((row) => row.id);

            if (staleIds.length === 0) {
              break;
            }

            yield* deleteStagedRowsForImports(staleIds);
            totalPruned += staleIds.length;

            if (staleIds.length < PRUNE_IMPORT_BATCH_SIZE) {
              break;
            }
          }

          for (;;) {
            const { rows } = yield* db
              .execute<{ readonly deleted: number }>(sql`
                with doomed as (
                  select r.import_id, r.row_number
                  from contact_import_rows as r
                  join contact_imports as ci
                    on ci.organization_id = r.organization_id
                   and ci.id = r.import_id
                  where ci.status in ('completed', 'failed')
                  order by r.import_id asc, r.row_number asc
                  limit ${STAGED_ROW_DELETE_BATCH_SIZE}
                  for update of r skip locked
                ),
                removed as (
                  delete from contact_import_rows as r
                  using doomed as d
                  where r.import_id = d.import_id
                    and r.row_number = d.row_number
                  returning 1
                )
                select count(*)::int as deleted from removed
              `)
              .pipe(Effect.orDie);

            const deleted = rows[0]?.deleted ?? 0;

            if (deleted < STAGED_ROW_DELETE_BATCH_SIZE) {
              break;
            }
          }

          return totalPruned;
        }),

      processNextBatch: (
        id,
        batchSize,
        evaluateEmails,
        onPending,
        onContinue
      ) =>
        Effect.gen(function* runBatchAndCleanup() {
          const organization = yield* currentOrganizationId;

          let outcome: {
            readonly cleanupStagedRows: boolean;
            readonly hasMore: boolean;
            readonly importedListIds: readonly string[];
          };

          for (;;) {
            // WARNING: evaluate DNS/MX and optional third-party address verification outside the Postgres transaction so slow network calls never hold row locks or hit statement_timeout.
            const [peekImport] = yield* db
              .select({
                addressCheckSettings: organizations.addressCheckSettings,
                mapping: contactImports.mapping,
                processedRows: contactImports.processedRows,
                skipAddressVerification: contactImports.skipAddressVerification,
                status: contactImports.status,
              })
              .from(contactImports)
              .innerJoin(
                organizations,
                eq(organizations.id, contactImports.organizationId)
              )
              .where(
                and(
                  eq(contactImports.organizationId, organization),
                  eq(contactImports.id, id),
                  isNotNull(contactImports.stagedAt)
                )
              )
              .pipe(Effect.orDie);

            let peekedProcessedRows: number | null = null;

            let peekedStagedRows:
              | readonly {
                  readonly disposition: string;
                  readonly rowNumber: number;
                  readonly values: unknown;
                }[]
              | null = null;

            let addressOutcomes: ReadonlyMap<
              string,
              ImportEmailEvaluationOutcome
            > = new Map();

            if (
              peekImport !== undefined &&
              (peekImport.status === "queued" ||
                peekImport.status === "processing") &&
              peekImport.mapping !== null
            ) {
              peekedProcessedRows = peekImport.processedRows;

              const peekMapping = decodeMapping(
                normalizeStoredMapping(peekImport)
              );

              const settings = decodeAddressCheckSettings(
                peekImport.addressCheckSettings
              );

              const peekRows = yield* db
                .select({
                  disposition: contactImportRows.disposition,
                  rowNumber: contactImportRows.rowNumber,
                  values: contactImportRows.values,
                })
                .from(contactImportRows)
                .where(
                  and(
                    eq(contactImportRows.organizationId, organization),
                    eq(contactImportRows.importId, id),
                    gt(contactImportRows.rowNumber, peekImport.processedRows)
                  )
                )
                .orderBy(asc(contactImportRows.rowNumber))
                .limit(batchSize)
                .pipe(Effect.orDie);

              peekedStagedRows = peekRows;

              if (peekRows.length > 0) {
                const candidateEmails = extractCandidateEmails(
                  peekRows,
                  peekMapping
                );

                if (candidateEmails.length > 0) {
                  addressOutcomes = yield* evaluateEmails(
                    candidateEmails,
                    settings,
                    peekImport.skipAddressVerification
                  );
                }
              }
            }

            const attempt = yield* db
              .transaction(() =>
                Effect.gen(function* runBatch() {
                  const [importRow] = yield* db
                    .select(importColumns)
                    .from(contactImports)
                    .where(
                      and(
                        eq(contactImports.organizationId, organization),
                        eq(contactImports.id, id),
                        isNotNull(contactImports.stagedAt)
                      )
                    )
                    .for("no key update")
                    .pipe(Effect.orDie);

                  const earlyOutcome = skippedBatchOutcome(
                    importRow,
                    peekedProcessedRows
                  );

                  if (earlyOutcome !== null) {
                    return earlyOutcome;
                  }

                  if (importRow === undefined || importRow.mapping === null) {
                    return emptyBatchOutcome(false);
                  }

                  const mapping = decodeMapping(
                    normalizeStoredMapping(importRow)
                  );

                  const listIds = decodeListIds(importRow.listIds);

                  const sourcePlatform = decodeSourcePlatform(
                    importRow.sourcePlatform
                  );

                  // WARNING: `contact_import_rows` is immutable once `staged_at IS NOT NULL`, and `skippedBatchOutcome` already verified `importRow.processedRows === peekedProcessedRows` under `FOR NO KEY UPDATE`, so reusing `peekedStagedRows` avoids a duplicate JSONB scan.
                  const stagedRows =
                    peekedStagedRows ??
                    (yield* db
                      .select({
                        disposition: contactImportRows.disposition,
                        rowNumber: contactImportRows.rowNumber,
                        values: contactImportRows.values,
                      })
                      .from(contactImportRows)
                      .where(
                        and(
                          eq(contactImportRows.organizationId, organization),
                          eq(contactImportRows.importId, id),
                          gt(
                            contactImportRows.rowNumber,
                            importRow.processedRows
                          )
                        )
                      )
                      .orderBy(asc(contactImportRows.rowNumber))
                      .limit(batchSize)
                      .pipe(Effect.orDie));

                  if (stagedRows.length === 0) {
                    yield* db
                      .update(contactImports)
                      .set({
                        completedAt: sql`now()`,
                        status: "completed",
                        updatedAt: sql`now()`,
                      })
                      .where(
                        and(
                          eq(contactImports.organizationId, organization),
                          eq(contactImports.id, id)
                        )
                      )
                      .pipe(Effect.orDie);

                    return {
                      cleanupStagedRows: true,
                      hasMore: false,
                      importedListIds:
                        importRow.createdCount + importRow.updatedCount > 0
                          ? listIds
                          : NO_IMPORTED_LISTS,
                      retry: false,
                    };
                  }

                  const fieldDefinitionsByKey =
                    yield* loadBatchFieldDefinitions(organization, mapping);

                  const targetLists =
                    listIds.length === 0
                      ? []
                      : yield* db
                          .select({
                            doubleOptIn: lists.doubleOptIn,
                            id: lists.id,
                          })
                          .from(lists)
                          .where(
                            and(
                              eq(lists.organizationId, organization),
                              inArray(lists.id, [...listIds])
                            )
                          )
                          .orderBy(asc(lists.id))
                          .for("key share")
                          .pipe(Effect.orDie);

                  const {
                    mergedByLowerEmail,
                    skipped,
                    suppressionsByLowerEmail,
                  } = validateBatchRows(
                    stagedRows,
                    mapping,
                    sourcePlatform,
                    fieldDefinitionsByKey,
                    addressOutcomes
                  );

                  const batchSuppressed = yield* insertBatchSuppressions(
                    organization,
                    suppressionsByLowerEmail
                  );

                  let batchCreated = 0;
                  let batchUpdated = 0;
                  let batchTagged = 0;
                  let batchOptedOut = 0;
                  let batchUnsubscribed = 0;
                  let batchPending = 0;

                  if (mergedByLowerEmail.size > 0) {
                    const tagIdByLowerName = yield* resolveBatchTags(
                      organization,
                      mergedByLowerEmail
                    );

                    const { batchCreated: created, contactByLowerEmail } =
                      yield* resolveBatchContacts(
                        organization,
                        mergedByLowerEmail
                      );

                    batchCreated = created;
                    batchUpdated = mergedByLowerEmail.size - batchCreated;

                    yield* upsertBatchFieldValues(
                      organization,
                      mergedByLowerEmail,
                      contactByLowerEmail,
                      fieldDefinitionsByKey
                    );

                    batchTagged = yield* attachBatchTags(
                      organization,
                      mergedByLowerEmail,
                      contactByLowerEmail,
                      tagIdByLowerName
                    );

                    batchOptedOut = yield* applyBatchOptOuts(
                      organization,
                      mergedByLowerEmail,
                      contactByLowerEmail,
                      importRow.optOutUnsubscribed
                    );

                    batchUnsubscribed = yield* applyBatchUnsubscribes(
                      organization,
                      targetLists,
                      mergedByLowerEmail,
                      contactByLowerEmail
                    );

                    batchPending = yield* subscribeBatchContacts(
                      organization,
                      targetLists,
                      mergedByLowerEmail,
                      contactByLowerEmail,
                      suppressionsByLowerEmail,
                      onPending
                    );
                  }

                  if (skipped.length > 0) {
                    const skippedRowNumbers = skipped.map(
                      (entry) => entry.rowNumber
                    );

                    const skippedEmails = skipped.map((entry) => entry.email);
                    const skippedReasons = skipped.map((entry) => entry.reason);

                    yield* db
                      .execute(sql`
                        insert into contact_import_skipped_rows (
                          organization_id,
                          import_id,
                          row_number,
                          email,
                          reason
                        )
                        select
                          ${organization},
                          ${id},
                          u.row_number,
                          u.email,
                          u.reason
                        from unnest(
                          ${sql.param(skippedRowNumbers)}::int[],
                          ${sql.param(skippedEmails)}::text[],
                          ${sql.param(skippedReasons)}::text[]
                        ) as u(row_number, email, reason)
                        on conflict (import_id, row_number) do nothing
                      `)
                      .pipe(Effect.orDie);
                  }

                  const lastRowNumber =
                    stagedRows.at(-1)?.rowNumber ?? importRow.processedRows;

                  const isFinalBatch =
                    stagedRows.length < batchSize ||
                    lastRowNumber >= importRow.totalRows;

                  yield* db
                    .update(contactImports)
                    .set({
                      completedAt: isFinalBatch ? sql`now()` : null,
                      createdCount: sql`${contactImports.createdCount} + ${batchCreated}`,
                      optedOutCount: sql`${contactImports.optedOutCount} + ${batchOptedOut}`,
                      pendingCount: sql`${contactImports.pendingCount} + ${batchPending}`,
                      processedRows: lastRowNumber,
                      skippedCount: sql`${contactImports.skippedCount} + ${skipped.length}`,
                      status: isFinalBatch ? "completed" : "processing",
                      suppressedCount: sql`${contactImports.suppressedCount} + ${batchSuppressed}`,
                      taggedCount: sql`${contactImports.taggedCount} + ${batchTagged}`,
                      unsubscribedCount: sql`${contactImports.unsubscribedCount} + ${batchUnsubscribed}`,
                      updatedAt: sql`now()`,
                      updatedCount: sql`${contactImports.updatedCount} + ${batchUpdated}`,
                    })
                    .where(
                      and(
                        eq(contactImports.organizationId, organization),
                        eq(contactImports.id, id)
                      )
                    )
                    .pipe(Effect.orDie);

                  if (!isFinalBatch && onContinue !== undefined) {
                    yield* onContinue();
                  }

                  const importedCount =
                    importRow.createdCount +
                    importRow.updatedCount +
                    batchCreated +
                    batchUpdated;

                  return {
                    cleanupStagedRows: isFinalBatch,
                    hasMore: !isFinalBatch,
                    importedListIds:
                      isFinalBatch && importedCount > 0
                        ? targetLists.map((list) => list.id)
                        : NO_IMPORTED_LISTS,
                    retry: false,
                  };
                })
              )
              .pipe(Effect.catchTag("SqlError", Effect.die));

            if (!attempt.retry) {
              outcome = attempt;
              break;
            }
          }

          if (outcome.importedListIds.length > 0) {
            yield* db
              .update(lists)
              .set({
                lastImportedAt: sql`greatest(coalesce(${lists.lastImportedAt}, now()), now())`,
                updatedAt: sql`now()`,
              })
              .where(
                and(
                  eq(lists.organizationId, organization),
                  inArray(lists.id, [...outcome.importedListIds])
                )
              )
              .pipe(Effect.orDie);
          }

          // WARNING: delete staged rows outside the batch transaction in bounded batches so a 100,000-row import completion never exceeds the 30s statement_timeout; retries and daily pruning sweep any rows left if cleanup is interrupted after commit.
          if (outcome.cleanupStagedRows) {
            yield* deleteStagedRowsForImports([id]);
          }

          return { hasMore: outcome.hasMore };
        }),

      skippedRows: (id, filter) =>
        withRepeatableReadReadOnly(db, () =>
          Effect.gen(function* pageSkippedRows() {
            const organization = yield* currentOrganizationId;

            const [foundImport] = yield* db
              .select({ id: contactImports.id })
              .from(contactImports)
              .where(
                and(
                  eq(contactImports.organizationId, organization),
                  eq(contactImports.id, id),
                  isNotNull(contactImports.stagedAt)
                )
              )
              .pipe(Effect.orDie);

            if (foundImport === undefined) {
              return yield* new ContactImportNotFound();
            }

            const scope = and(
              eq(contactImportSkippedRows.organizationId, organization),
              eq(contactImportSkippedRows.importId, id)
            );

            const pageProbe = PAGE_SIZE + 1;
            const probeCap = PAGE_TOTAL_CAP + 1;

            const selectRows = (
              where: ReturnType<typeof and>,
              order: ReturnType<typeof asc>
            ) =>
              db
                .select({
                  email: contactImportSkippedRows.email,
                  reason: contactImportSkippedRows.reason,
                  rowNumber: contactImportSkippedRows.rowNumber,
                })
                .from(contactImportSkippedRows)
                .where(where)
                .orderBy(order)
                .limit(pageProbe)
                .pipe(Effect.orDie);

            const hasCursor =
              filter.after !== undefined || filter.before !== undefined;

            const isBackward = filter.before !== undefined;

            const inWindow = isBackward
              ? yield* selectRows(
                  and(
                    scope,
                    lt(contactImportSkippedRows.rowNumber, filter.before)
                  ),
                  desc(contactImportSkippedRows.rowNumber)
                )
              : yield* selectRows(
                  and(
                    scope,
                    filter.after === undefined
                      ? undefined
                      : gt(contactImportSkippedRows.rowNumber, filter.after)
                  ),
                  asc(contactImportSkippedRows.rowNumber)
                );

            const fellBack = inWindow.length === 0 && hasCursor;
            const onFirstPage = !hasCursor || fellBack;

            const rawWindow = fellBack
              ? yield* selectRows(
                  scope,
                  asc(contactImportSkippedRows.rowNumber)
                )
              : inWindow;

            const windowOverflow = rawWindow.length > PAGE_SIZE;

            const slicedWindow = windowOverflow
              ? rawWindow.slice(0, PAGE_SIZE)
              : rawWindow;

            const items =
              !onFirstPage && isBackward
                ? slicedWindow.toReversed()
                : slicedWindow;

            const needStart = items.length > 0 && !onFirstPage;
            const needHasNextCheck = needStart && isBackward;

            const queryCounts = () => {
              const firstRowNumber = items[0]?.rowNumber ?? 0;
              const lastRowNumber = items.at(-1)?.rowNumber ?? 0;

              const startSubquery = needStart
                ? sql`(select count(*)::int from (select 1 from ${contactImportSkippedRows} where ${and(scope, lt(contactImportSkippedRows.rowNumber, firstRowNumber))} limit ${probeCap}) as _bs)`
                : sql`0::int`;

              const hasNextSubquery = needHasNextCheck
                ? sql`exists (select 1 from ${contactImportSkippedRows} where ${and(scope, gt(contactImportSkippedRows.rowNumber, lastRowNumber))})`
                : sql`false`;

              return db
                .execute<{
                  readonly has_next: boolean;
                  readonly raw_start: number;
                  readonly raw_total: number;
                }>(sql`
                  select
                    (select count(*)::int from (
                      select 1 from ${contactImportSkippedRows} where ${scope} limit ${probeCap}
                    ) as _bt) as raw_total,
                    ${startSubquery} as raw_start,
                    ${hasNextSubquery} as has_next
                `)
                .pipe(
                  Effect.map(({ rows }) => rows[0]),
                  Effect.orDie
                );
            };

            const counted =
              onFirstPage && !windowOverflow
                ? {
                    has_next: false,
                    raw_start: 0,
                    raw_total: items.length,
                  }
                : yield* queryCounts();

            return yield* decodeSkippedRowPage(
              buildSkippedRowPagePayload({
                counted,
                isBackward,
                items,
                needHasNextCheck,
                onFirstPage,
                windowOverflow,
              })
            ).pipe(Effect.orDie);
          })
        ).pipe(Effect.catchTag("SqlError", Effect.die)),

      discard: (id) =>
        Effect.gen(function* discardImport() {
          const organization = yield* currentOrganizationId;

          yield* db
            .transaction(() =>
              Effect.gen(function* hideImportForDiscard() {
                const [importRow] = yield* db
                  .select({
                    id: contactImports.id,
                    status: contactImports.status,
                  })
                  .from(contactImports)
                  .where(
                    and(
                      eq(contactImports.organizationId, organization),
                      eq(contactImports.id, id),
                      isNotNull(contactImports.stagedAt)
                    )
                  )
                  .for("update")
                  .pipe(Effect.orDie);

                if (importRow === undefined) {
                  return yield* new ContactImportNotFound();
                }

                if (importRow.status !== "pending_mapping") {
                  return yield* new ContactImportNotStartable();
                }

                // WARNING: clear staged_at under lock before batched staged-row deletion so concurrent start/get calls immediately treat the import as discarded and daily pruning sweeps any leftovers on crash.
                yield* db
                  .update(contactImports)
                  .set({
                    stagedAt: null,
                    updatedAt: sql`now()`,
                  })
                  .where(
                    and(
                      eq(contactImports.organizationId, organization),
                      eq(contactImports.id, id)
                    )
                  )
                  .pipe(Effect.orDie);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));

          yield* deleteStagedRowsForImports([id]);

          yield* db
            .delete(contactImports)
            .where(
              and(
                eq(contactImports.organizationId, organization),
                eq(contactImports.id, id),
                isNull(contactImports.stagedAt)
              )
            )
            .pipe(Effect.orDie);
        }),

      start: (
        id,
        listIds,
        mappingInput,
        onStarted,
        optOutUnsubscribed = false,
        skipAddressVerification = false
      ) =>
        db
          .transaction(() =>
            Effect.gen(function* startImport() {
              const organization = yield* currentOrganizationId;

              const [importRow] = yield* db
                .select(importColumns)
                .from(contactImports)
                .where(
                  and(
                    eq(contactImports.organizationId, organization),
                    eq(contactImports.id, id),
                    isNotNull(contactImports.stagedAt)
                  )
                )
                .for("no key update")
                .pipe(Effect.orDie);

              if (importRow === undefined) {
                return yield* new ContactImportNotFound();
              }

              if (importRow.status !== "pending_mapping") {
                return yield* new ContactImportNotStartable();
              }

              const headers = decodeStringArray(importRow.headers);

              const normalizedMapping: ContactImportMapping = {
                attributesColumn: mappingInput.attributesColumn ?? null,
                emailColumn: mappingInput.emailColumn,
                fields: mappingInput.fields,
                tagsColumn: mappingInput.tagsColumn ?? null,
              };

              if (normalizedMapping.emailColumn >= headers.length) {
                return yield* new InvalidContactImportMapping({
                  detail: `Email column index ${normalizedMapping.emailColumn} is out of range for ${headers.length} CSV columns.`,
                });
              }

              if (
                normalizedMapping.tagsColumn !== null &&
                normalizedMapping.tagsColumn >= headers.length
              ) {
                return yield* new InvalidContactImportMapping({
                  detail: `Tags column index ${normalizedMapping.tagsColumn} is out of range for ${headers.length} CSV columns.`,
                });
              }

              if (
                normalizedMapping.attributesColumn !== null &&
                normalizedMapping.attributesColumn >= headers.length
              ) {
                return yield* new InvalidContactImportMapping({
                  detail: `Attributes column index ${normalizedMapping.attributesColumn} is out of range for ${headers.length} CSV columns.`,
                });
              }

              const mappedFieldEntries = Object.entries(
                normalizedMapping.fields
              );

              for (const [key, columnIndex] of mappedFieldEntries) {
                if (columnIndex >= headers.length) {
                  return yield* new InvalidContactImportMapping({
                    detail: `Column index ${columnIndex} for field "${key}" is out of range for ${headers.length} CSV columns.`,
                  });
                }
              }

              const mappedKeys = mappedFieldEntries.map(([key]) => key);

              if (mappedKeys.length > 0) {
                const foundFields = yield* db
                  .select({ key: contactFields.key })
                  .from(contactFields)
                  .where(
                    and(
                      eq(contactFields.organizationId, organization),
                      inArray(contactFields.key, mappedKeys)
                    )
                  )
                  .orderBy(asc(contactFields.id))
                  .for("key share")
                  .pipe(Effect.orDie);

                const foundKeys = new Set(foundFields.map((row) => row.key));

                for (const key of mappedKeys) {
                  if (!foundKeys.has(key)) {
                    return yield* new InvalidContactImportMapping({
                      detail: `Unknown Contact custom field "${key}".`,
                    });
                  }
                }
              }

              const uniqueListIds: readonly ListId[] = [...new Set(listIds)];

              if (uniqueListIds.length > 0) {
                yield* requireLists(db, organization, uniqueListIds, {
                  lock: true,
                });
              }

              const [updated] = yield* db
                .update(contactImports)
                .set({
                  listIds: [...uniqueListIds],
                  mapping: normalizedMapping,
                  optOutUnsubscribed,
                  skipAddressVerification,
                  startedAt: sql`now()`,
                  status: "queued",
                  updatedAt: sql`now()`,
                })
                .where(
                  and(
                    eq(contactImports.organizationId, organization),
                    eq(contactImports.id, id)
                  )
                )
                .returning(importColumns)
                .pipe(Effect.orDie);

              if (updated === undefined) {
                return yield* new ContactImportNotFound();
              }

              yield* onStarted();

              return yield* decodeContactImport(toContactImport(updated)).pipe(
                Effect.orDie
              );
            })
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),
    };
  })
);
