import { CONTACT_IMPORT_BATCH_SIZE, ContactImports } from "@repo/core";
import {
  createCsvStreamParser,
  InvalidCsvFile,
  MAX_CSV_IMPORT_ROWS,
  MAX_CSV_IMPORT_SAMPLE_ROWS,
} from "@repo/domain";
import { Effect, Layer, Stream } from "effect";
import { SecureRandom } from "effect/crypto";

import { Database } from "../database.ts";
import { createBatchProcessingMethods } from "./contact-imports/batch-processing.ts";
import { createCrudMethods } from "./contact-imports/crud-methods.ts";
import { INVALID_UTF8_DETAIL } from "./contact-imports/shared.ts";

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
    const deps = { db, random };

    return {
      ...createCrudMethods(deps),
      ...createBatchProcessingMethods(deps),
    };
  })
);
