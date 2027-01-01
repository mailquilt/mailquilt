import type {
  CredentialCipher,
  ImportEmailVerificationResult,
  ProviderSuppressionReason,
} from "@repo/core";
import type {
  AddressFlag,
  ConsentLegalBasis,
  ContactFieldType,
  ContactImportRowDisposition,
  RecipientLocale,
  SuppressionReason,
  TypedContactFieldValue,
} from "@repo/domain";
import {
  AddressCheckSettingsSchema,
  AddressVerificationSettingsSchema,
  AddressVerificationVendorSchema,
  ContactEmail,
  ContactFieldTypeSchema,
  ContactImport,
  ContactImportMappingSchema,
  ContactImportPage,
  ContactImportRowDispositionSchema,
  ContactImportSkippedRowPage,
  ContactImportSourcePlatformSchema,
  ContactImportVerificationEstimate,
  ListIdSchema,
  PAGE_TOTAL_CAP,
  VENDOR_ADDRESS_FLAGS,
} from "@repo/domain";
import { sql } from "drizzle-orm";
import { DateTime, Effect, Schema } from "effect";
import type { SecureRandom } from "effect/crypto";

import type { Database } from "../../database.ts";
import { contactImports } from "../../schema.ts";

export type ContactImportDb = typeof Database.Service;

export interface ContactImportDeps {
  readonly cipher: CredentialCipher["Service"];
  readonly db: ContactImportDb;
  readonly random: typeof SecureRandom.SecureRandom.Service;
}

export const FIELD_UPSERT_CHUNK_SIZE = 2000;

export const NO_IMPORTED_LISTS: readonly string[] = [];

export const NO_OPTED_OUT_EMAILS: readonly string[] = [];

export const NO_SUPPRESSED_ENTRIES: readonly {
  readonly email: string;
  readonly reason: ProviderSuppressionReason;
}[] = [];

export const SUBSCRIPTION_INSERT_CHUNK_SIZE = 2000;

export const TAG_ATTACH_CHUNK_SIZE = 2000;

export const SUPPRESSION_INSERT_CHUNK_SIZE = 2000;

export const EMAIL_TRIM_CHARS = " \t\r\n\v\f\u00A0\uFEFF";

export const VENDOR_FLAG_SET: ReadonlySet<string> = new Set(
  VENDOR_ADDRESS_FLAGS
);

export const ALL_FLAG_ORDER: readonly AddressFlag[] = [
  "disposable",
  "no_mx",
  "role",
  "vendor-invalid",
  "vendor-catch-all",
  "vendor-unknown",
];

export const PRUNE_IMPORT_BATCH_SIZE = 500;

export const STAGED_ROW_DELETE_BATCH_SIZE = 5000;

export const MAX_SKIPPED_EMAIL_LENGTH = 254;

export const INVALID_UTF8_DETAIL =
  "The file isn't valid UTF-8. Save it as UTF-8 CSV and try again.";

export const ABANDONED_IMPORT_EXPIRED_MESSAGE =
  "Import expired before column mapping was started.";

export const STALE_PROCESSING_IMPORT_MESSAGE =
  "Import stalled before processing finished. Please upload the CSV and try again.";

export const decodeContactImport = Schema.decodeUnknownEffect(ContactImport);

export const decodeContactImportPage =
  Schema.decodeUnknownEffect(ContactImportPage);

export const decodeSkippedRowPage = Schema.decodeUnknownEffect(
  ContactImportSkippedRowPage
);

export const decodeStringArray = Schema.decodeUnknownSync(
  Schema.Array(Schema.String)
);

export const decodeListIds = Schema.decodeUnknownSync(
  Schema.Array(ListIdSchema)
);

export const decodeMapping = Schema.decodeUnknownSync(
  ContactImportMappingSchema
);

export const decodeFieldType = Schema.decodeUnknownSync(ContactFieldTypeSchema);

export const decodeSourcePlatform = Schema.decodeUnknownSync(
  ContactImportSourcePlatformSchema
);

export const decodeRowDisposition = Schema.decodeUnknownSync(
  ContactImportRowDispositionSchema
);

export const decodeContactEmail = Schema.decodeUnknownResult(ContactEmail);

export const decodeAddressCheckSettings = Schema.decodeUnknownSync(
  AddressCheckSettingsSchema
);

const StoredMappingJsonSchema = Schema.Union([
  Schema.Null,
  Schema.Struct({
    attributesColumn: Schema.optionalKey(Schema.NullOr(Schema.Number)),
    clickProfilingAllowedColumn: Schema.optionalKey(
      Schema.NullOr(Schema.Number)
    ),
    consentExpiresAtColumn: Schema.optionalKey(Schema.NullOr(Schema.Number)),
    emailColumn: Schema.Number,
    fields: Schema.Record(Schema.String, Schema.Number),
    legalBasisColumn: Schema.optionalKey(Schema.NullOr(Schema.Number)),
    localeColumn: Schema.optionalKey(Schema.NullOr(Schema.Number)),
    openPixelAllowedColumn: Schema.optionalKey(Schema.NullOr(Schema.Number)),
    tagsColumn: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  }),
]);

const decodeStoredMappingJson = Schema.decodeUnknownSync(
  StoredMappingJsonSchema
);

export const normalizeStoredMapping = (row: { readonly mapping: unknown }) => {
  const parsed = decodeStoredMappingJson(row.mapping);

  if (parsed === null) {
    return null;
  }

  return {
    attributesColumn: parsed.attributesColumn ?? null,
    clickProfilingAllowedColumn: parsed.clickProfilingAllowedColumn ?? null,
    consentExpiresAtColumn: parsed.consentExpiresAtColumn ?? null,
    emailColumn: parsed.emailColumn,
    fields: parsed.fields,
    legalBasisColumn: parsed.legalBasisColumn ?? null,
    localeColumn: parsed.localeColumn ?? null,
    openPixelAllowedColumn: parsed.openPixelAllowedColumn ?? null,
    tagsColumn: parsed.tagsColumn ?? null,
  };
};

export const decodeVerificationEstimate = Schema.decodeUnknownEffect(
  ContactImportVerificationEstimate
);

export const decodeVerificationSettings = Schema.decodeUnknownSync(
  AddressVerificationSettingsSchema
);

export const decodeVerificationVendor = Schema.decodeUnknownSync(
  AddressVerificationVendorSchema
);

export interface ContactImportSummaryRow {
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

export interface ContactImportRow extends ContactImportSummaryRow {
  readonly headers: unknown;
  readonly previewSummary: unknown;
  readonly sampleRows: unknown;
  readonly sourceFiles: unknown;
}

export interface FieldDefinition {
  readonly id: string;
  readonly key: string;
  readonly type: ContactFieldType;
}

export interface MergedImportContact {
  addressFlags: readonly AddressFlag[];
  disposition: ContactImportRowDisposition;
  readonly email: string;
  hasAddressCheck: boolean;
  clickProfilingAllowed?: boolean | null | undefined;
  consentExpiresAt?: DateTime.Utc | null | undefined;
  legalBasis?: ConsentLegalBasis | null | undefined;
  locale?: RecipientLocale | undefined;
  openPixelAllowed?: boolean | null | undefined;
  readonly lowerEmail: string;
  readonly fields: Map<string, TypedContactFieldValue>;
  readonly tags: Map<string, string>;
  rowCount: number;
  verification?: ImportEmailVerificationResult | undefined;
}

export interface MergedSuppressionEntry {
  readonly email: string;
  readonly lowerEmail: string;
  reason: SuppressionReason;
}

export interface SkippedRowRecord {
  readonly rowNumber: number;
  readonly email: string | null;
  readonly reason: string;
}

export const importSummaryColumns = {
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

export const importColumns = {
  ...importSummaryColumns,
  headers: contactImports.headers,
  previewSummary: contactImports.previewSummary,
  sampleRows: contactImports.sampleRows,
  sourceFiles: contactImports.sourceFiles,
};

const optionalDate = (date: Date | null) =>
  date === null ? null : DateTime.fromDateUnsafe(date);

export const toContactImportSummary = (row: ContactImportSummaryRow) => ({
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

export const toContactImport = (row: ContactImportRow) => ({
  ...toContactImportSummary(row),
  headers: row.headers,
  previewSummary: row.previewSummary,
  sampleRows: row.sampleRows,
  sourceFiles: row.sourceFiles,
});

export const emptyBatchOutcome = (
  cleanupStagedRows: boolean,
  retry = false
) => ({
  cleanupStagedRows,
  hasMore: false,
  importedListIds: NO_IMPORTED_LISTS,
  optedOutEmails: NO_OPTED_OUT_EMAILS,
  retry,
  suppressedEntries: NO_SUPPRESSED_ENTRIES,
});

export const buildSkippedRowPagePayload = ({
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

export const skippedBatchOutcome = (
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
    peekedProcessedRows === null ||
    importRow.processedRows !== peekedProcessedRows
  ) {
    return emptyBatchOutcome(false, true);
  }

  return null;
};

export const sliceIntoChunks = <T>(items: readonly T[], size: number) => {
  const chunks: T[][] = [];

  for (let offset = 0; offset < items.length; offset += size) {
    chunks.push(items.slice(offset, offset + size));
  }

  return chunks;
};

export const deleteStagedRowsForImports = (
  db: ContactImportDb,
  importIds: readonly string[]
) =>
  Effect.gen(function* deleteStagedRowsInBatches() {
    if (importIds.length === 0) {
      return;
    }

    for (const idChunk of sliceIntoChunks(importIds, PRUNE_IMPORT_BATCH_SIZE)) {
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
