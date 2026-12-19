import type {
  AddressCheckSettings,
  ContactImport,
  ContactImportId,
  ContactImportMappingInput,
  ContactImportNotFound,
  ContactImportNotStartable,
  ContactImportPage,
  ContactImportSkippedRowPage,
  ContactImportSourcePlatform,
  InvalidContactImportMapping,
  InvalidCsvFile,
  ListId,
  ListNotFound,
} from "@repo/domain";
import { Cause, Context, DateTime, Effect, Option } from "effect";
import type { Stream } from "effect";
import { Dns } from "effect/net";

import type { AddressCheckOutcome } from "./address-checks.ts";
import { evaluateEmailAddressBatch } from "./address-checks.ts";
import { catchNonInterruptCause } from "./catch-non-interrupt.ts";
import type { PendingSubscription } from "./contacts.ts";
import { currentOrganizationId } from "./current-organization.ts";
import type { CurrentOrganization } from "./current-organization.ts";
import { ProcessContactImport } from "./process-contact-import.ts";
import { asQueuedFor, Queue, QUEUE_RETRIES } from "./queue.ts";
import { SendConfirmationEmail } from "./send-confirmation-email.ts";
import {
  bucketCount,
  bucketDurationMs,
  captureTelemetry,
  whenTelemetryEnabled,
} from "./telemetry-port.ts";

/** Number of CSV data rows staged or imported per set-based database batch. */
export const CONTACT_IMPORT_BATCH_SIZE = 500;

/**
 * Maximum number of batches processed in one queue delivery before
 * re-enqueueing to continue, keeping each worker invocation bounded.
 */
export const MAX_IMPORT_BATCHES_PER_DELIVERY = 20;

/**
 * Hours an unstarted `pending_mapping` Contact CSV import is kept before daily
 * maintenance expires it and deletes its staged rows.
 */
export const PENDING_CONTACT_IMPORT_TTL_HOURS = 24;

/** User-facing error message recorded when a Contact CSV import exhausts all queue retries. */
export const CONTACT_IMPORT_FAILED_MESSAGE =
  "Import failed after repeated processing errors. Please upload the CSV and try again.";

/** Cursor pagination filter for listing Contact CSV imports (ADR 0008). */
export interface ContactImportFilter {
  readonly after?: ContactImportId;
  readonly before?: ContactImportId;
}

/** Cursor pagination filter for listing skipped rows of a Contact CSV import. */
export interface ContactImportSkippedRowFilter {
  readonly after?: number;
  readonly before?: number;
}

/** Outcome of processing one batch of a started Contact CSV import. */
export interface ContactImportBatchResult {
  readonly hasMore: boolean;
}

/** Port: Contact CSV import jobs and staged rows for the current Organization. */
export class ContactImports extends Context.Service<
  ContactImports,
  {
    /**
     * Streams a CSV byte stream outside a single long-lived transaction,
     * validates its structure and row/column limits, stages its data rows in
     * short set-based batches, finalizes the `pending_mapping` ContactImport
     * on EOF, and cleans up staged rows if the upload fails or is interrupted.
     */
    readonly createFromStream: (
      filename: string | null,
      stream: Stream.Stream<Uint8Array, never, never>,
      sourcePlatform?: ContactImportSourcePlatform
    ) => Effect.Effect<ContactImport, InvalidCsvFile, CurrentOrganization>;
    /** Returns one Contact CSV import in the Organization. */
    readonly get: (
      id: ContactImportId
    ) => Effect.Effect<
      ContactImport,
      ContactImportNotFound,
      CurrentOrganization
    >;
    /** One page of the Organization's Contact CSV imports, newest first. */
    readonly page: (
      filter: ContactImportFilter
    ) => Effect.Effect<ContactImportPage, never, CurrentOrganization>;
    /**
     * Validates `listIds` and `mapping` against the Organization's Lists and
     * Contact custom fields, transitions the import from `pending_mapping` to
     * `queued`, and runs `onStarted` inside the same transaction so the
     * background job message commits atomically with the state change.
     */
    readonly start: (
      id: ContactImportId,
      listIds: readonly ListId[],
      mapping: ContactImportMappingInput,
      onStarted: () => Effect.Effect<void>,
      optOutUnsubscribed?: boolean
    ) => Effect.Effect<
      ContactImport,
      | ContactImportNotFound
      | ContactImportNotStartable
      | ListNotFound
      | InvalidContactImportMapping,
      CurrentOrganization
    >;
    /** One page of skipped rows for an import, ordered by `rowNumber` ascending. */
    readonly skippedRows: (
      id: ContactImportId,
      filter: ContactImportSkippedRowFilter
    ) => Effect.Effect<
      ContactImportSkippedRowPage,
      ContactImportNotFound,
      CurrentOrganization
    >;
    /**
     * Processes the next set-based batch of staged rows for a queued or
     * processing import, updating progress and counts atomically. When no
     * rows remain, marks the import `completed` and cleans up its staged rows.
     * `onPending` runs inside the batch transaction with any `pending`
     * Subscriptions created for double opt-in Lists. When provided and more
     * rows remain after this batch, `onContinue` runs inside the same
     * transaction so continuation jobs commit atomically with batch progress.
     */
    readonly processNextBatch: (
      id: ContactImportId,
      batchSize: number,
      evaluateEmails: (
        emails: readonly string[],
        settings: AddressCheckSettings
      ) => Effect.Effect<ReadonlyMap<string, AddressCheckOutcome>>,
      onPending: (
        pending: readonly PendingSubscription[]
      ) => Effect.Effect<void>,
      onContinue?: () => Effect.Effect<void>
    ) => Effect.Effect<ContactImportBatchResult, never, CurrentOrganization>;
    /**
     * Marks a `queued` or `processing` import as `failed` with a user-facing
     * `errorMessage`, sets `completedAt`, and deletes all remaining staged rows
     * inside one transaction.
     */
    readonly markFailed: (
      id: ContactImportId,
      errorMessage: string
    ) => Effect.Effect<void, never, CurrentOrganization>;
    /**
     * Expires abandoned `pending_mapping` imports created before `olderThan`
     * (and deletes incomplete uploads whose staging never finished), fails
     * stale `queued` or `processing` imports whose `updated_at` is before
     * `olderThan`, and deletes their staged rows in bounded batches, returning
     * how many imports were pruned.
     */
    readonly pruneAbandonedPendingMapping: (
      olderThan: DateTime.Utc
    ) => Effect.Effect<number>;
  }
>()("@repo/core/ContactImports") {}

/** Streams and stages a CSV or platform export archive for column mapping. */
export const uploadContactImport = (
  filename: string | null,
  stream: Stream.Stream<Uint8Array, never, never>,
  sourcePlatform: ContactImportSourcePlatform = "csv"
) =>
  Effect.gen(function* uploadImport() {
    const contactImports = yield* ContactImports;

    return yield* contactImports.createFromStream(
      filename,
      stream,
      sourcePlatform
    );
  });

/** Returns one Contact CSV import in the Organization this request acts in. */
export const getContactImport = (id: ContactImportId) =>
  Effect.gen(function* getImport() {
    const contactImports = yield* ContactImports;

    return yield* contactImports.get(id);
  });

/** One page of the Organization's Contact CSV imports, newest first. */
export const listContactImports = (filter: ContactImportFilter) =>
  Effect.gen(function* listImports() {
    const contactImports = yield* ContactImports;

    return yield* contactImports.page(filter);
  });

/**
 * Validates the column-to-field mapping and target Lists, transitions the
 * import to `queued`, and enqueues its background job in the same transaction.
 */
export const startContactImport = (
  id: ContactImportId,
  listIds: readonly ListId[],
  mapping: ContactImportMappingInput,
  optOutUnsubscribed = false
) =>
  Effect.gen(function* startImport() {
    const contactImports = yield* ContactImports;
    const queue = yield* Queue;
    const organizationId = yield* currentOrganizationId;

    return yield* contactImports.start(
      id,
      listIds,
      mapping,
      () =>
        queue.enqueue([
          new ProcessContactImport({
            importId: id,
            organizationId,
          }),
        ]),
      optOutUnsubscribed
    );
  });

/** One page of skipped rows with reasons for a Contact CSV import. */
export const listContactImportSkippedRows = (
  id: ContactImportId,
  filter: ContactImportSkippedRowFilter
) =>
  Effect.gen(function* listSkippedRows() {
    const contactImports = yield* ContactImports;

    return yield* contactImports.skippedRows(id, filter);
  });

/**
 * Queue handler for `ProcessContactImport`: runs up to
 * `MAX_IMPORT_BATCHES_PER_DELIVERY` set-based batches inside the message's
 * Organization and re-enqueues itself transactionally on the last batch of the
 * delivery if more rows remain. When the queue's final delivery attempt
 * (`attempt > QUEUE_RETRIES`) fails, marks the import `failed` and cleans up
 * its staged rows.
 */
export const processContactImport = (
  message: ProcessContactImport,
  attempt = 1
) =>
  Effect.gen(function* runContactImport() {
    const contactImports = yield* ContactImports;
    const dns = yield* Dns.Dns;
    const queue = yield* Queue;
    const mxCache = new Map<string, boolean>();

    const evaluateEmails = (
      emails: readonly string[],
      settings: AddressCheckSettings
    ) =>
      evaluateEmailAddressBatch(emails, settings, "import", mxCache).pipe(
        Effect.provideService(Dns.Dns, dns)
      );

    const enqueuePending = (pending: readonly PendingSubscription[]) =>
      pending.length === 0
        ? Effect.void
        : queue.enqueue(
            pending.map(
              ({ contactId, listId }) =>
                new SendConfirmationEmail({
                  contactId,
                  listId,
                  organizationId: message.organizationId,
                })
            )
          );

    const runBatches = Effect.gen(function* processBatches() {
      for (let batch = 0; batch < MAX_IMPORT_BATCHES_PER_DELIVERY; batch += 1) {
        const isLastBatchInDelivery =
          batch === MAX_IMPORT_BATCHES_PER_DELIVERY - 1;

        const result = yield* contactImports.processNextBatch(
          message.importId,
          CONTACT_IMPORT_BATCH_SIZE,
          evaluateEmails,
          enqueuePending,
          isLastBatchInDelivery ? () => queue.enqueue([message]) : undefined
        );

        if (!result.hasMore) {
          yield* whenTelemetryEnabled(
            Effect.gen(function* recordContactImportCompleted() {
              const completed = yield* contactImports
                .get(message.importId)
                .pipe(Effect.option);

              if (
                Option.isSome(completed) &&
                completed.value.status === "completed"
              ) {
                const info = completed.value;
                const startedAtMs = DateTime.toEpochMillis(info.createdAt);

                const completedAtMs = DateTime.toEpochMillis(
                  info.completedAt ?? (yield* DateTime.now)
                );

                yield* captureTelemetry({
                  dedupKey: info.id,
                  event: "contact_import_completed",
                  organizationId: message.organizationId,
                  properties: {
                    duration_bucket: bucketDurationMs(
                      Math.max(0, completedAtMs - startedAtMs)
                    ),
                    had_skipped_rows: info.skippedCount > 0,
                    imported_bucket: bucketCount(
                      info.createdCount + info.updatedCount
                    ),
                    mapped_custom_field_count: Object.keys(
                      info.mapping?.fields ?? {}
                    ).length,
                    skipped_bucket: bucketCount(info.skippedCount),
                    source_platform: info.sourcePlatform,
                    target_list_count: info.listIds.length,
                  },
                });
              }
            })
          );

          return;
        }
      }
    });

    return yield* runBatches.pipe(
      Effect.catchCause((cause) => {
        if (attempt <= QUEUE_RETRIES || Cause.hasInterruptsOnly(cause)) {
          return Effect.failCause(cause);
        }

        return contactImports
          .markFailed(message.importId, CONTACT_IMPORT_FAILED_MESSAGE)
          .pipe(
            catchNonInterruptCause(() => Effect.void),
            Effect.andThen(Effect.failCause(cause))
          );
      })
    );
  }).pipe(asQueuedFor(message));

/**
 * Daily maintenance: expires abandoned `pending_mapping` Contact CSV imports
 * and stale `queued`/`processing` imports older than
 * `PENDING_CONTACT_IMPORT_TTL_HOURS` (24 hours) and deletes their staged rows
 * in bounded batches.
 */
export const pruneAbandonedContactImports = Effect.gen(
  function* pruneAbandonedImports() {
    const contactImports = yield* ContactImports;
    const now = yield* DateTime.now;

    const cutoff = DateTime.subtract(now, {
      hours: PENDING_CONTACT_IMPORT_TTL_HOURS,
    });

    const pruned = yield* contactImports.pruneAbandonedPendingMapping(cutoff);

    if (pruned > 0) {
      yield* Effect.logInfo(
        `Pruned ${pruned} abandoned contact import${pruned === 1 ? "" : "s"} older than ${PENDING_CONTACT_IMPORT_TTL_HOURS} hours`
      );
    }

    return pruned;
  }
);
