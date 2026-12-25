import { CONTACT_IMPORT_BATCH_SIZE } from "@repo/core";
import type {
  ContactImportPreviewSummary,
  ContactImportSourceFile,
  ContactImportSourcePlatform,
} from "@repo/domain";
import {
  buildPlatformDispositionIndex,
  createCsvStreamParser,
  EMPTY_CONTACT_IMPORT_PREVIEW_SUMMARY,
  InvalidCsvFile,
  MAX_CSV_IMPORT_BYTES,
  MAX_CSV_IMPORT_ROWS,
  MAX_CSV_IMPORT_SAMPLE_ROWS,
  resolvePlatformRowDisposition,
} from "@repo/domain";
import { Effect, Stream } from "effect";

import type { StagedImportRow } from "../../helpers/contact-import-staging.ts";
import {
  createPreviewAccumulator,
  stageMailchimpZipBuffer,
} from "../../helpers/contact-import-staging.ts";
import { looksLikeZipArchive } from "../../helpers/zip-reader.ts";
import { INVALID_UTF8_DETAIL } from "./shared.ts";

export interface StagedCsvRow {
  readonly rowNumber: number;
  readonly values: readonly string[];
}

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

export const csvUploadTimeoutError = () =>
  new InvalidCsvFile({
    detail: "CSV upload timed out.",
  });

const concatBytes = (chunks: readonly Uint8Array[], totalBytes: number) => {
  const [singleChunk] = chunks;

  if (chunks.length === 1 && singleChunk !== undefined) {
    return singleChunk;
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;

  for (const part of chunks) {
    merged.set(part, offset);
    offset += part.byteLength;
  }

  return merged;
};

interface PlatformUploadState {
  dispositionIndex: ReturnType<typeof buildPlatformDispositionIndex> | null;
  headers: readonly string[] | null;
  mode: "undecided" | "csv" | "zip";
  pendingBatch: StagedImportRow[];
  preview: ReturnType<typeof createPreviewAccumulator> | null;
  totalRows: number;
  zipByteLength: number;
}

export const streamPlatformUpload = <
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
    const prefixChunks: Uint8Array[] = [];
    let prefixByteLength = 0;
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

    const feedCsvChunk = (chunk: Uint8Array) =>
      Effect.gen(function* parseCsvBytes() {
        const text = yield* decodeUtf8(chunk);
        const parsed = parser.push(text);

        if (!parsed.ok) {
          return yield* new InvalidCsvFile({ detail: parsed.detail });
        }

        yield* acceptCsvRows(parsed.rows);
      });

    yield* Stream.runForEach(stream, (chunk) =>
      Effect.gen(function* handleUploadChunk() {
        if (chunk.byteLength === 0) {
          return;
        }

        let currentChunk = chunk;

        if (uploadState.mode === "undecided") {
          let detectedZip: boolean;

          if (isZipFilename) {
            detectedZip = true;
          } else {
            prefixChunks.push(chunk);
            prefixByteLength += chunk.byteLength;

            if (prefixByteLength < 4) {
              return;
            }

            currentChunk = concatBytes(prefixChunks, prefixByteLength);
            prefixChunks.length = 0;
            prefixByteLength = 0;
            detectedZip = looksLikeZipArchive(currentChunk);
          }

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
          uploadState.zipByteLength += currentChunk.byteLength;

          if (uploadState.zipByteLength > MAX_CSV_IMPORT_BYTES) {
            return yield* new InvalidCsvFile({
              detail: "ZIP archive exceeds the 10 MB upload size limit.",
            });
          }

          zipChunks.push(currentChunk);

          return;
        }

        yield* feedCsvChunk(currentChunk);
      })
    );

    if (uploadState.mode === "undecided" && prefixByteLength > 0) {
      const prefix = concatBytes(prefixChunks, prefixByteLength);
      prefixChunks.length = 0;
      prefixByteLength = 0;
      uploadState.mode = "csv";
      yield* feedCsvChunk(prefix);
    }

    if (uploadState.mode === "zip") {
      const archiveBytes = concatBytes(zipChunks, uploadState.zipByteLength);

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
