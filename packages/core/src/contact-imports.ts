import type {
  ContactImport,
  ContactImportId,
  ContactImportMapping,
  ContactImportNotFound,
  ContactImportNotStartable,
  ContactImportPage,
  ContactImportSkippedRowPage,
  InvalidContactImportMapping,
  InvalidCsvFile,
  ListId,
  ListNotFound,
} from "@repo/domain";
import { Context, Effect } from "effect";
import type { Stream } from "effect";

import type { PendingSubscription } from "./contacts.ts";
import { currentOrganizationId } from "./current-organization.ts";
import type { CurrentOrganization } from "./current-organization.ts";
import { ProcessContactImport } from "./process-contact-import.ts";
import { asQueuedFor, Queue } from "./queue.ts";
import { SendConfirmationEmail } from "./send-confirmation-email.ts";

/** Number of CSV data rows staged or imported per set-based database batch. */
export const CONTACT_IMPORT_BATCH_SIZE = 500;

/**
 * Maximum number of batches processed in one queue delivery before
 * re-enqueueing to continue, keeping each worker invocation bounded.
 */
export const MAX_IMPORT_BATCHES_PER_DELIVERY = 20;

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
     * Streams a CSV byte stream, validates its structure and row/column
     * limits, stages its data rows in set-based batches, and creates a
     * `pending_mapping` ContactImport in one transaction.
     */
    readonly createFromStream: (
      filename: string | null,
      stream: Stream.Stream<Uint8Array, never, never>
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
      mapping: ContactImportMapping,
      onStarted: () => Effect.Effect<void>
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
     * Subscriptions created for double opt-in Lists.
     */
    readonly processNextBatch: (
      id: ContactImportId,
      batchSize: number,
      onPending: (
        pending: readonly PendingSubscription[]
      ) => Effect.Effect<void>
    ) => Effect.Effect<ContactImportBatchResult, never, CurrentOrganization>;
  }
>()("@repo/core/ContactImports") {}

/** Streams and stages a CSV file for column mapping. */
export const uploadContactImport = (
  filename: string | null,
  stream: Stream.Stream<Uint8Array, never, never>
) =>
  Effect.gen(function* uploadImport() {
    const contactImports = yield* ContactImports;

    return yield* contactImports.createFromStream(filename, stream);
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
  mapping: ContactImportMapping
) =>
  Effect.gen(function* startImport() {
    const contactImports = yield* ContactImports;
    const queue = yield* Queue;
    const organizationId = yield* currentOrganizationId;

    return yield* contactImports.start(id, listIds, mapping, () =>
      queue.enqueue([
        new ProcessContactImport({
          importId: id,
          organizationId,
        }),
      ])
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
 * Organization and re-enqueues itself if more rows remain.
 */
export const processContactImport = (message: ProcessContactImport) =>
  Effect.gen(function* runContactImport() {
    const contactImports = yield* ContactImports;
    const queue = yield* Queue;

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

    for (let batch = 0; batch < MAX_IMPORT_BATCHES_PER_DELIVERY; batch += 1) {
      const result = yield* contactImports.processNextBatch(
        message.importId,
        CONTACT_IMPORT_BATCH_SIZE,
        enqueuePending
      );

      if (!result.hasMore) {
        return;
      }
    }

    yield* queue.enqueue([message]);
  }).pipe(asQueuedFor(message));
