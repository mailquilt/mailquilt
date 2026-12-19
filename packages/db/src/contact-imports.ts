import {
  CONTACT_IMPORT_BATCH_SIZE,
  ContactImports,
  currentOrganizationId,
  withUploadTimeouts,
} from "@repo/core";
import type { AddressCheckOutcome, PendingSubscription } from "@repo/core";
import type {
  AddressFlag,
  ContactFieldType,
  ContactImportMapping,
  ListId,
  OrganizationId,
  TypedContactFieldValue,
} from "@repo/domain";
import {
  addressBlockedImportReason,
  AddressCheckSettingsSchema,
  ContactEmail,
  ContactFieldTypeSchema,
  ContactIdSchema,
  ContactImport,
  ContactImportMappingSchema,
  ContactImportNotFound,
  ContactImportNotStartable,
  ContactImportPage,
  ContactImportSkippedRowPage,
  createCsvStreamParser,
  InvalidContactImportMapping,
  InvalidCsvFile,
  ListIdSchema,
  MAX_CSV_IMPORT_ROWS,
  MAX_CSV_IMPORT_SAMPLE_ROWS,
  newContactId,
  newContactImportId,
  newSubscriptionId,
  PAGE_SIZE,
  parseCsvFieldValue,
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

import { toContactFieldValueRow } from "./contact-field-values.ts";
import { Database } from "./database.ts";
import { newestFirstPage } from "./newest-first-page.ts";
import { requireLists } from "./require-lists.ts";
import {
  contactConsentEvents,
  contactFields,
  contactFieldValues,
  contactImportRows,
  contactImports,
  contactImportSkippedRows,
  contacts,
  lists,
  organizations,
  subscriptions,
} from "./schema.ts";

const FIELD_UPSERT_CHUNK_SIZE = 2000;

const NO_IMPORTED_LISTS: readonly string[] = [];

const emptyBatchOutcome = (cleanupStagedRows: boolean, retry = false) => ({
  cleanupStagedRows,
  hasMore: false,
  importedListIds: NO_IMPORTED_LISTS,
  retry,
});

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

const decodeContactEmail = Schema.decodeUnknownResult(ContactEmail);

const decodeAddressCheckSettings = Schema.decodeUnknownSync(
  AddressCheckSettingsSchema
);

interface ContactImportSummaryRow {
  readonly id: string;
  readonly filename: string | null;
  readonly status: string;
  readonly listIds: unknown;
  readonly mapping: unknown;
  readonly totalRows: number;
  readonly processedRows: number;
  readonly createdCount: number;
  readonly updatedCount: number;
  readonly skippedCount: number;
  readonly errorMessage: string | null;
  readonly createdAt: Date;
  readonly startedAt: Date | null;
  readonly completedAt: Date | null;
}

interface ContactImportRow extends ContactImportSummaryRow {
  readonly headers: unknown;
  readonly sampleRows: unknown;
}

interface FieldDefinition {
  readonly id: string;
  readonly key: string;
  readonly type: ContactFieldType;
}

interface MergedImportContact {
  readonly addressFlags: readonly AddressFlag[];
  readonly email: string;
  readonly lowerEmail: string;
  readonly fields: Map<string, TypedContactFieldValue>;
  rowCount: number;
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
  processedRows: contactImports.processedRows,
  skippedCount: contactImports.skippedCount,
  startedAt: contactImports.startedAt,
  status: contactImports.status,
  totalRows: contactImports.totalRows,
  updatedCount: contactImports.updatedCount,
};

const importColumns = {
  ...importSummaryColumns,
  headers: contactImports.headers,
  sampleRows: contactImports.sampleRows,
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
  mapping: row.mapping,
  processedRows: row.processedRows,
  skippedCount: row.skippedCount,
  startedAt: optionalDate(row.startedAt),
  status: row.status,
  totalRows: row.totalRows,
  updatedCount: row.updatedCount,
});

const toContactImport = (row: ContactImportRow) => ({
  ...toContactImportSummary(row),
  headers: row.headers,
  sampleRows: row.sampleRows,
});

const sliceIntoChunks = <T>(items: readonly T[], size: number) => {
  const chunks: T[][] = [];

  for (let offset = 0; offset < items.length; offset += size) {
    chunks.push(items.slice(offset, offset + size));
  }

  return chunks;
};

const extractCandidateEmails = (
  rows: readonly { readonly rowNumber: number; readonly values: unknown }[],
  mapping: ContactImportMapping
) => {
  const seen = new Set<string>();
  const emails: string[] = [];

  for (const row of rows) {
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

const validateBatchRows = (
  rows: readonly { readonly rowNumber: number; readonly values: unknown }[],
  mapping: ContactImportMapping,
  fieldDefinitionsByKey: ReadonlyMap<string, FieldDefinition>,
  addressOutcomes: ReadonlyMap<string, AddressCheckOutcome>
) => {
  const mergedByLowerEmail = new Map<string, MergedImportContact>();
  const skipped: SkippedRowRecord[] = [];
  const mappedFields = Object.entries(mapping.fields);
  let validRowCount = 0;

  for (const row of rows) {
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
    const addressOutcome = addressOutcomes.get(lowerEmail);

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

    const parsedFields = new Map<string, TypedContactFieldValue>();
    let fieldError: string | null = null;

    for (const [key, columnIndex] of mappedFields) {
      const definition = fieldDefinitionsByKey.get(key);

      if (definition === undefined) {
        continue;
      }

      const rawCell = (cells[columnIndex] ?? "").trim();

      if (rawCell.length === 0) {
        continue;
      }

      const parsed = parseCsvFieldValue(definition.type, rawCell);

      if (!parsed.ok) {
        fieldError = `Invalid value for field "${key}": ${parsed.detail}`;
        break;
      }

      parsedFields.set(key, parsed.value);
    }

    if (fieldError !== null) {
      skipped.push({
        email,
        reason: fieldError,
        rowNumber: row.rowNumber,
      });
      continue;
    }

    validRowCount += 1;
    const existing = mergedByLowerEmail.get(lowerEmail);

    if (existing === undefined) {
      mergedByLowerEmail.set(lowerEmail, {
        addressFlags,
        email,
        fields: parsedFields,
        lowerEmail,
        rowCount: 1,
      });
    } else {
      existing.rowCount += 1;

      for (const [key, typedValue] of parsedFields) {
        existing.fields.set(key, typedValue);
      }
    }
  }

  return { mergedByLowerEmail, skipped, validRowCount };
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

        for (const row of existingContacts) {
          const entry = mergedByLowerEmail.get(row.lowerEmail);

          if (
            entry !== undefined &&
            !sameFlags(row.addressFlags, entry.addressFlags)
          ) {
            const key = entry.addressFlags.join(",");
            const group = existingIdsByFlagKey.get(key);

            if (group === undefined) {
              existingIdsByFlagKey.set(key, {
                flags: entry.addressFlags,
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
                inArray(contacts.id, group.ids)
              )
            )
            .pipe(Effect.orDie);
        }

        const contactByLowerEmail = new Map<
          string,
          { readonly id: string; readonly optedOut: boolean }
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

        const inserted = yield* db
          .insert(contacts)
          .values(
            toInsert.map((entry, index) => ({
              addressFlags: [...entry.addressFlags],
              email: entry.email,
              id: newIds[index] ?? "",
              organizationId: organization,
            }))
          )
          .onConflictDoNothing()
          .returning({
            id: contacts.id,
            lowerEmail: sql<string>`lower(${contacts.email})`,
          })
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
          yield* db
            .insert(contactFieldValues)
            .values(chunk)
            .onConflictDoUpdate({
              set: {
                updatedAt: sql`now()`,
                valueBoolean: sql`excluded.value_boolean`,
                valueDate: sql`excluded.value_date`,
                valueNumber: sql`excluded.value_number`,
                valueText: sql`excluded.value_text`,
              },
              target: [
                contactFieldValues.contactId,
                contactFieldValues.fieldId,
              ],
            })
            .pipe(Effect.orDie);
        }
      });

    const subscribeBatchContacts = (
      organization: OrganizationId,
      targetLists: readonly {
        readonly doubleOptIn: boolean;
        readonly id: string;
      }[],
      contactByLowerEmail: ReadonlyMap<
        string,
        { readonly id: string; readonly optedOut: boolean }
      >,
      onPending: (
        pending: readonly PendingSubscription[]
      ) => Effect.Effect<void>
    ) =>
      Effect.gen(function* insertBatchSubscriptions() {
        if (targetLists.length === 0) {
          return;
        }

        // WARNING: Opted-out Contacts are never subscribed by an import; existing Subscriptions (including unsubscribed) are preserved by ON CONFLICT DO NOTHING.
        const eligibleContactIds: string[] = [];

        for (const entry of contactByLowerEmail.values()) {
          if (!entry.optedOut) {
            eligibleContactIds.push(entry.id);
          }
        }

        if (eligibleContactIds.length === 0) {
          return;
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

          const insertedSubs = yield* db
            .insert(subscriptions)
            .values(
              chunk.map((pair, index) => ({
                consentSource: pair.doubleOptIn ? null : "import",
                consentedAt: pair.doubleOptIn ? null : sql`now()`,
                contactId: pair.contactId,
                id: subIds[index] ?? "",
                listId: pair.listId,
                organizationId: organization,
                status: pair.doubleOptIn ? "pending" : "subscribed",
              }))
            )
            .onConflictDoNothing({
              target: [subscriptions.listId, subscriptions.contactId],
            })
            .returning({
              contactId: subscriptions.contactId,
              listId: subscriptions.listId,
            })
            .pipe(Effect.orDie);

          if (insertedSubs.length > 0) {
            yield* db
              .insert(contactConsentEvents)
              .values(
                insertedSubs.map((row) => ({
                  action: "subscribed",
                  contactId: row.contactId,
                  ipAddress: null,
                  listId: row.listId,
                  organizationId: organization,
                  source: "import",
                  userAgent: null,
                }))
              )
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

    return {
      // WARNING: never wrap upload stream parsing in a single Postgres transaction; a slow client stream would hold a pooled connection and transaction open for the entire upload. Each staged batch writes in its own short statement, and `staged_at` stays NULL until EOF so incomplete uploads remain invisible and unstartable.
      createFromStream: (filename, stream) =>
        Effect.gen(function* stageCsvImport() {
          const organization = yield* currentOrganizationId;
          const importId = yield* withRandom(newContactImportId);
          let uploadRowAttempted = false;
          let finalized = false;

          return yield* Effect.gen(function* persistStagedCsv() {
            const { sampleRows, totalRows } = yield* withUploadTimeouts(
              stream,
              csvUploadTimeoutError,
              (timedStream) =>
                streamCsvUpload(timedStream, {
                  onBatch: (batch) =>
                    db
                      .insert(contactImportRows)
                      .values(
                        batch.map((row) => ({
                          importId,
                          organizationId: organization,
                          rowNumber: row.rowNumber,
                          values: row.values,
                        }))
                      )
                      .pipe(Effect.orDie),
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
                          stagedAt: null,
                          status: "pending_mapping",
                          totalRows: 0,
                        })
                        .pipe(Effect.orDie);
                    }),
                })
            );

            const [created] = yield* db
              .update(contactImports)
              .set({
                sampleRows: sampleRows.map((row) => [...row]),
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
        db
          .transaction(
            () =>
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
                }).pipe(Effect.orDie);
              }),
            { accessMode: "read only", isolationLevel: "repeatable read" }
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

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
            // WARNING: evaluate DNS/MX address checks outside the Postgres transaction so slow DNS lookups never hold row locks or hit statement_timeout.
            const [peekImport] = yield* db
              .select({
                addressCheckSettings: organizations.addressCheckSettings,
                mapping: contactImports.mapping,
                processedRows: contactImports.processedRows,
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

            let addressOutcomes: ReadonlyMap<string, AddressCheckOutcome> =
              new Map();

            if (
              peekImport !== undefined &&
              (peekImport.status === "queued" ||
                peekImport.status === "processing") &&
              peekImport.mapping !== null
            ) {
              peekedProcessedRows = peekImport.processedRows;
              const peekMapping = decodeMapping(peekImport.mapping);

              const settings = decodeAddressCheckSettings(
                peekImport.addressCheckSettings
              );

              const peekRows = yield* db
                .select({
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

              if (peekRows.length > 0) {
                const candidateEmails = extractCandidateEmails(
                  peekRows,
                  peekMapping
                );

                if (candidateEmails.length > 0) {
                  addressOutcomes = yield* evaluateEmails(
                    candidateEmails,
                    settings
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

                  const mapping = decodeMapping(importRow.mapping);
                  const listIds = decodeListIds(importRow.listIds);

                  const stagedRows = yield* db
                    .select({
                      rowNumber: contactImportRows.rowNumber,
                      values: contactImportRows.values,
                    })
                    .from(contactImportRows)
                    .where(
                      and(
                        eq(contactImportRows.organizationId, organization),
                        eq(contactImportRows.importId, id),
                        gt(contactImportRows.rowNumber, importRow.processedRows)
                      )
                    )
                    .orderBy(asc(contactImportRows.rowNumber))
                    .limit(batchSize)
                    .pipe(Effect.orDie);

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

                  const mappedKeys = Object.keys(mapping.fields);

                  const fieldRows =
                    mappedKeys.length === 0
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
                              inArray(contactFields.key, mappedKeys)
                            )
                          )
                          .orderBy(asc(contactFields.id))
                          .for("key share")
                          .pipe(Effect.orDie);

                  const fieldDefinitionsByKey = new Map<
                    string,
                    FieldDefinition
                  >(
                    fieldRows.map((row) => [
                      row.key,
                      {
                        id: row.id,
                        key: row.key,
                        type: decodeFieldType(row.type),
                      },
                    ])
                  );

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

                  const { mergedByLowerEmail, skipped, validRowCount } =
                    validateBatchRows(
                      stagedRows,
                      mapping,
                      fieldDefinitionsByKey,
                      addressOutcomes
                    );

                  let batchCreated = 0;
                  let batchUpdated = 0;

                  if (mergedByLowerEmail.size > 0) {
                    const { batchCreated: created, contactByLowerEmail } =
                      yield* resolveBatchContacts(
                        organization,
                        mergedByLowerEmail
                      );

                    batchCreated = created;
                    batchUpdated = validRowCount - batchCreated;

                    yield* upsertBatchFieldValues(
                      organization,
                      mergedByLowerEmail,
                      contactByLowerEmail,
                      fieldDefinitionsByKey
                    );

                    yield* subscribeBatchContacts(
                      organization,
                      targetLists,
                      contactByLowerEmail,
                      onPending
                    );
                  }

                  if (skipped.length > 0) {
                    yield* db
                      .insert(contactImportSkippedRows)
                      .values(
                        skipped.map((entry) => ({
                          email: entry.email,
                          importId: id,
                          organizationId: organization,
                          reason: entry.reason,
                          rowNumber: entry.rowNumber,
                        }))
                      )
                      .onConflictDoNothing({
                        target: [
                          contactImportSkippedRows.importId,
                          contactImportSkippedRows.rowNumber,
                        ],
                      })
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
                      processedRows: lastRowNumber,
                      skippedCount: sql`${contactImports.skippedCount} + ${skipped.length}`,
                      status: isFinalBatch ? "completed" : "processing",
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
        db
          .transaction(
            () =>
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
                    .limit(PAGE_SIZE)
                    .pipe(Effect.orDie);

                const inWindow =
                  filter.before === undefined
                    ? yield* selectRows(
                        and(
                          scope,
                          filter.after === undefined
                            ? undefined
                            : gt(
                                contactImportSkippedRows.rowNumber,
                                filter.after
                              )
                        ),
                        asc(contactImportSkippedRows.rowNumber)
                      )
                    : (yield* selectRows(
                        and(
                          scope,
                          lt(contactImportSkippedRows.rowNumber, filter.before)
                        ),
                        desc(contactImportSkippedRows.rowNumber)
                      )).toReversed();

                const cursorPassedEveryMatch =
                  inWindow.length === 0 &&
                  (filter.after !== undefined || filter.before !== undefined);

                const items = cursorPassedEveryMatch
                  ? yield* selectRows(
                      scope,
                      asc(contactImportSkippedRows.rowNumber)
                    )
                  : inWindow;

                const firstRowNumber = items[0]?.rowNumber ?? 0;

                const [counted] = yield* db
                  .select({
                    start: sql<number>`(count(*) filter (where ${contactImportSkippedRows.rowNumber} < ${firstRowNumber}))::int`,
                    total: sql<number>`count(*)::int`,
                  })
                  .from(contactImportSkippedRows)
                  .where(scope)
                  .pipe(Effect.orDie);

                const start = counted?.start ?? 0;
                const total = counted?.total ?? 0;

                return yield* decodeSkippedRowPage({
                  next:
                    start + items.length < total
                      ? (items.at(-1)?.rowNumber ?? null)
                      : null,
                  previous: start > 0 ? (items[0]?.rowNumber ?? null) : null,
                  rows: items,
                  start,
                  total,
                }).pipe(Effect.orDie);
              }),
            { accessMode: "read only", isolationLevel: "repeatable read" }
          )
          .pipe(Effect.catchTag("SqlError", Effect.die)),

      start: (id, listIds, mapping, onStarted) =>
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

              if (mapping.emailColumn >= headers.length) {
                return yield* new InvalidContactImportMapping({
                  detail: `Email column index ${mapping.emailColumn} is out of range for ${headers.length} CSV columns.`,
                });
              }

              const mappedFieldEntries = Object.entries(mapping.fields);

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
                  mapping,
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
