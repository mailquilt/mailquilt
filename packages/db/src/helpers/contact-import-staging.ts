import type {
  ContactImportPreviewSummary,
  ContactImportRowDisposition,
  ContactImportSourceFile,
  ContactImportSourcePlatform,
} from "@repo/domain";
import {
  classifyMailchimpFileName,
  createCsvStreamParser,
  detectPlatformColumnRoles,
  InvalidCsvFile,
  MAX_CSV_IMPORT_COLUMNS,
  MAX_CSV_IMPORT_ROWS,
  MAX_CSV_IMPORT_SAMPLE_ROWS,
  MAX_TAGS_PER_ORGANIZATION,
  parsePlatformTagsCell,
} from "@repo/domain";
import { Effect } from "effect";

import {
  inspectZipArchive,
  MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES,
  streamZipEntry,
} from "./zip-reader.ts";
import type { PreparedZipEntry } from "./zip-reader.ts";

const MAX_SAMPLE_TAGS = 5;

const INVALID_UTF8_DETAIL =
  "The file isn't valid UTF-8. Save it as UTF-8 CSV and try again.";

const MAILCHIMP_FILE_ORDER: Record<ContactImportRowDisposition, number> = {
  complaint: 0,
  hard_bounce: 1,
  non_subscribed: 4,
  opted_out: 2,
  subscribed: 5,
  unsubscribed: 3,
};

const MAILCHIMP_SOURCE_FILE_DISPLAY_ORDER: Record<
  ContactImportRowDisposition,
  number
> = {
  complaint: 4,
  hard_bounce: 2,
  non_subscribed: 3,
  opted_out: 5,
  subscribed: 0,
  unsubscribed: 1,
};

/** One staged row buffered during CSV or platform ZIP ingestion. */
export interface StagedImportRow {
  readonly disposition: ContactImportRowDisposition;
  readonly rowNumber: number;
  readonly values: readonly string[];
}

/**
 * Incrementally computes exact row-disposition and tag preview counts across
 * all staged rows of an upload using bounded memory.
 */
export const createPreviewAccumulator = (
  sourcePlatform: ContactImportSourcePlatform,
  headers: readonly string[]
) => {
  const { tagsColumn } = detectPlatformColumnRoles(sourcePlatform, headers);
  const seenTagsLower = new Set<string>();
  const sampleTags: string[] = [];

  let subscribed = 0;
  let unsubscribed = 0;
  let optedOut = 0;
  let hardBounce = 0;
  let complaint = 0;
  let nonSubscribed = 0;

  return {
    build: () =>
      ({
        complaint,
        detectedTagCount: seenTagsLower.size,
        hardBounce,
        nonSubscribed,
        optedOut,
        sampleTags,
        subscribed,
        unsubscribed,
      }) satisfies ContactImportPreviewSummary,

    recordRow: (
      disposition: ContactImportRowDisposition,
      values: readonly string[]
    ) => {
      if (disposition === "subscribed") {
        subscribed += 1;
      } else if (disposition === "unsubscribed") {
        unsubscribed += 1;
      } else if (disposition === "opted_out") {
        optedOut += 1;
      } else if (disposition === "hard_bounce") {
        hardBounce += 1;
      } else if (disposition === "complaint") {
        complaint += 1;
      } else {
        nonSubscribed += 1;
      }

      if (
        tagsColumn !== null &&
        seenTagsLower.size <= MAX_TAGS_PER_ORGANIZATION
      ) {
        const rawTags = values[tagsColumn] ?? "";

        if (rawTags.trim() !== "") {
          for (const tag of parsePlatformTagsCell(rawTags)) {
            const lower = tag.toLowerCase();

            if (!seenTagsLower.has(lower)) {
              seenTagsLower.add(lower);

              if (sampleTags.length < MAX_SAMPLE_TAGS) {
                sampleTags.push(tag);
              }

              if (seenTagsLower.size > MAX_TAGS_PER_ORGANIZATION) {
                break;
              }
            }
          }
        }
      }
    },
  };
};

const readHeaderRowFromEntry = (zipEntry: PreparedZipEntry) =>
  Effect.gen(function* peekEntryHeaders() {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const parser = createCsvStreamParser();
    let foundHeaders: readonly string[] | null = null;
    let parseError: string | null = null;

    const streamed = yield* streamZipEntry(
      zipEntry,
      MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES,
      (chunk) =>
        Effect.sync(() => {
          let text: string;

          try {
            text = decoder.decode(chunk, { stream: true });
          } catch {
            parseError = INVALID_UTF8_DETAIL;

            return "stop" as const;
          }

          const parsed = parser.push(text);

          if (!parsed.ok) {
            parseError = parsed.detail;

            return "stop" as const;
          }

          if (parsed.rows.length > 0) {
            foundHeaders = parsed.rows[0] ?? [];

            return "stop" as const;
          }

          return "continue" as const;
        })
    );

    if (!streamed.ok) {
      return { detail: streamed.detail, ok: false as const };
    }

    if (parseError !== null) {
      return { detail: parseError, ok: false as const };
    }

    if (foundHeaders !== null) {
      return { headers: foundHeaders, ok: true as const };
    }

    let trailing: string;

    try {
      trailing = decoder.decode();
    } catch {
      return { detail: INVALID_UTF8_DETAIL, ok: false as const };
    }

    if (trailing.length > 0) {
      const parsedTrailing = parser.push(trailing);

      if (!parsedTrailing.ok) {
        return { detail: parsedTrailing.detail, ok: false as const };
      }

      if (parsedTrailing.rows.length > 0) {
        return { headers: parsedTrailing.rows[0] ?? [], ok: true as const };
      }
    }

    const finished = parser.finish();

    if (!finished.ok) {
      return { detail: finished.detail, ok: false as const };
    }

    if (finished.rows.length === 0) {
      return {
        detail: "CSV file inside ZIP archive is empty.",
        ok: false as const,
      };
    }

    return { headers: finished.rows[0] ?? [], ok: true as const };
  });

const baseFileName = (fileName: string) => {
  const normalized = fileName.replaceAll("\\", "/");

  return normalized.slice(normalized.lastIndexOf("/") + 1);
};

interface ClassifiedMailchimpEntry {
  readonly baseName: string;
  readonly columnMap: readonly number[];
  readonly disposition: ContactImportRowDisposition;
  readonly name: string;
  readonly zipEntry: PreparedZipEntry;
}

const prepareMailchimpEntries = (archiveBytes: Uint8Array) =>
  Effect.gen(function* inspectMailchimpZip() {
    const inspected = inspectZipArchive(
      archiveBytes,
      (name) => classifyMailchimpFileName(name) !== null
    );

    if (!inspected.ok) {
      return yield* new InvalidCsvFile({ detail: inspected.detail });
    }

    if (inspected.entries.length === 0) {
      return yield* new InvalidCsvFile({
        detail:
          "No Mailchimp member CSV files (subscribed, unsubscribed, cleaned, or nonsubscribed) were found inside this archive. Export your audience from Mailchimp and try again.",
      });
    }

    const sorted = inspected.entries
      .map((zipEntry) => ({
        baseName: baseFileName(zipEntry.name),
        disposition: classifyMailchimpFileName(zipEntry.name) ?? "subscribed",
        name: zipEntry.name,
        zipEntry,
      }))
      .toSorted((left, right) => {
        const orderDiff =
          MAILCHIMP_FILE_ORDER[left.disposition] -
          MAILCHIMP_FILE_ORDER[right.disposition];

        if (orderDiff !== 0) {
          return orderDiff;
        }

        if (left.baseName < right.baseName) {
          return -1;
        }

        if (left.baseName > right.baseName) {
          return 1;
        }

        return 0;
      });

    const unifiedHeaders: string[] = [];
    const indexByLowerHeader = new Map<string, number>();
    const prepared: ClassifiedMailchimpEntry[] = [];

    for (const entry of sorted) {
      const headerResult = yield* readHeaderRowFromEntry(entry.zipEntry);

      if (!headerResult.ok) {
        return yield* new InvalidCsvFile({
          detail: `${entry.baseName}: ${headerResult.detail}`,
        });
      }

      const trimmedHeaders = headerResult.headers.map((cell) => cell.trim());

      if (trimmedHeaders.every((header) => header.length === 0)) {
        return yield* new InvalidCsvFile({
          detail: `${entry.baseName}: CSV header row cannot be empty.`,
        });
      }

      const columnMap: number[] = [];

      for (const header of trimmedHeaders) {
        const lower = header.toLowerCase();

        const existingIndex =
          lower === "" ? undefined : indexByLowerHeader.get(lower);

        if (existingIndex !== undefined) {
          columnMap.push(existingIndex);
          continue;
        }

        if (unifiedHeaders.length >= MAX_CSV_IMPORT_COLUMNS) {
          return yield* new InvalidCsvFile({
            detail: `Mailchimp archive exceeds the maximum of ${MAX_CSV_IMPORT_COLUMNS} combined columns.`,
          });
        }

        const nextIndex = unifiedHeaders.length;
        unifiedHeaders.push(header);

        if (lower !== "") {
          indexByLowerHeader.set(lower, nextIndex);
        }

        columnMap.push(nextIndex);
      }

      prepared.push({ ...entry, columnMap });
    }

    return { prepared, unifiedHeaders };
  });

/**
 * Validates and stages all recognized Mailchimp CSV files inside a ZIP archive
 * in bounded set-based row batches using streaming inflation (never buffering
 * uncompressed entries in memory), unifying headers and tracking per-file
 * counts and preview summaries.
 */
export const stageMailchimpZipBuffer = <E1, R1, E2, R2>(
  archiveBytes: Uint8Array,
  handlers: {
    readonly batchSize: number;
    readonly onBatch: (
      rows: readonly StagedImportRow[]
    ) => Effect.Effect<void, E2, R2>;
    readonly onHeaders: (
      headers: readonly string[]
    ) => Effect.Effect<void, E1, R1>;
  }
) =>
  Effect.gen(function* stageZip() {
    const { prepared, unifiedHeaders } =
      yield* prepareMailchimpEntries(archiveBytes);

    yield* handlers.onHeaders(unifiedHeaders);

    const preview = createPreviewAccumulator("mailchimp", unifiedHeaders);
    const sourceFiles: ContactImportSourceFile[] = [];
    const sampleRows: (readonly string[])[] = [];
    let totalRows = 0;
    let remainingBudget = MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES;
    let pendingBatch: StagedImportRow[] = [];

    const flushBatch = Effect.suspend(() => {
      if (pendingBatch.length === 0) {
        return Effect.void;
      }

      const batch = pendingBatch;
      pendingBatch = [];

      return handlers.onBatch(batch);
    });

    const stageSingleEntry = (entry: ClassifiedMailchimpEntry) =>
      Effect.gen(function* processMailchimpEntry() {
        const decoder = new TextDecoder("utf-8", { fatal: true });
        const parser = createCsvStreamParser();
        let skippedHeader = false;
        let fileRowCount = 0;

        const acceptRows = (rows: readonly (readonly string[])[]) =>
          Effect.gen(function* handleEntryRows() {
            for (const row of rows) {
              if (!skippedHeader) {
                skippedHeader = true;
                continue;
              }

              totalRows += 1;
              fileRowCount += 1;

              if (totalRows > MAX_CSV_IMPORT_ROWS) {
                return yield* new InvalidCsvFile({
                  detail: `Import has more than the maximum of ${MAX_CSV_IMPORT_ROWS} rows across archive files.`,
                });
              }

              const normalizedRow = Array.from<string>({
                length: unifiedHeaders.length,
              }).fill("");

              for (const [colIdx, cell] of row.entries()) {
                const targetIdx = entry.columnMap[colIdx];

                if (
                  targetIdx !== undefined &&
                  targetIdx < normalizedRow.length
                ) {
                  normalizedRow[targetIdx] = cell;
                }
              }

              preview.recordRow(entry.disposition, normalizedRow);

              if (sampleRows.length < MAX_CSV_IMPORT_SAMPLE_ROWS) {
                sampleRows.push(normalizedRow);
              }

              pendingBatch.push({
                disposition: entry.disposition,
                rowNumber: totalRows,
                values: normalizedRow,
              });

              if (pendingBatch.length >= handlers.batchSize) {
                yield* flushBatch;
              }
            }
          });

        const streamed = yield* streamZipEntry(
          entry.zipEntry,
          remainingBudget,
          (chunk) =>
            Effect.gen(function* processEntryChunk() {
              let text: string;

              try {
                text = decoder.decode(chunk, { stream: true });
              } catch {
                return yield* new InvalidCsvFile({
                  detail: `${entry.baseName}: ${INVALID_UTF8_DETAIL}`,
                });
              }

              const parsed = parser.push(text);

              if (!parsed.ok) {
                return yield* new InvalidCsvFile({
                  detail: `${entry.baseName}: ${parsed.detail}`,
                });
              }

              yield* acceptRows(parsed.rows);

              return "continue" as const;
            })
        );

        if (!streamed.ok) {
          return yield* new InvalidCsvFile({ detail: streamed.detail });
        }

        remainingBudget -= streamed.bytesRead;

        let trailing: string;

        try {
          trailing = decoder.decode();
        } catch {
          return yield* new InvalidCsvFile({
            detail: `${entry.baseName}: ${INVALID_UTF8_DETAIL}`,
          });
        }

        if (trailing.length > 0) {
          const parsedTrailing = parser.push(trailing);

          if (!parsedTrailing.ok) {
            return yield* new InvalidCsvFile({
              detail: `${entry.baseName}: ${parsedTrailing.detail}`,
            });
          }

          yield* acceptRows(parsedTrailing.rows);
        }

        const finished = parser.finish();

        if (!finished.ok) {
          return yield* new InvalidCsvFile({
            detail: `${entry.baseName}: ${finished.detail}`,
          });
        }

        yield* acceptRows(finished.rows);

        sourceFiles.push({
          disposition: entry.disposition,
          name: entry.baseName,
          rowCount: fileRowCount,
        });
      });

    for (const entry of prepared) {
      yield* stageSingleEntry(entry);
    }

    yield* flushBatch;

    sourceFiles.sort((left, right) => {
      const orderDiff =
        MAILCHIMP_SOURCE_FILE_DISPLAY_ORDER[left.disposition] -
        MAILCHIMP_SOURCE_FILE_DISPLAY_ORDER[right.disposition];

      if (orderDiff !== 0) {
        return orderDiff;
      }

      if (left.name < right.name) {
        return -1;
      }

      if (left.name > right.name) {
        return 1;
      }

      return 0;
    });

    return {
      headers: unifiedHeaders,
      previewSummary: preview.build(),
      sampleRows,
      sourceFiles,
      totalRows,
    };
  });
