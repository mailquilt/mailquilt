import {
  formatContactImportSkippedRowCsvHeader,
  formatContactImportSkippedRowCsvRows,
  formatSkippedRowsCsvFilename,
} from "@repo/domain";
import type {
  AddressCheckSettings,
  AddressFlag,
  AddressVerificationSettings,
  AddressVerificationStatus,
  ContactImport,
  ContactImportId,
  ContactImportMappingInput,
  ContactImportNotFound,
  ContactImportNotStartable,
  ContactImportPage,
  ContactImportSkippedRowCsvRow,
  ContactImportSkippedRowPage,
  ContactImportSourcePlatform,
  ContactImportVerificationEstimate,
  InvalidContactImportMapping,
  InvalidCsvFile,
  ListId,
  ListNotFound,
} from "@repo/domain";
import { Cause, Context, DateTime, Effect, Option, Stream } from "effect";
import { Dns } from "effect/net";

import { evaluateEmailAddressBatch } from "../address-checks/address-checks.ts";
import {
  AddressVerifier,
  applyVerificationVerdict,
} from "../address-checks/address-verifier.ts";
import {
  Integrations,
  isAlreadyMailedWithoutBounces,
  isVerificationFresh,
} from "../address-checks/integrations.ts";
import type { AddressVerificationWithCredentials } from "../address-checks/integrations.ts";
import { isOrganizationBillingReadOnly } from "../billing/billing.ts";
import {
  newConfirmationClaimId,
  SendConfirmationEmail,
} from "../lists/list-jobs.ts";
import {
  bucketCount,
  bucketDurationMs,
  captureTelemetry,
  whenTelemetryEnabled,
} from "../observability/telemetry-port.ts";
import {
  CurrentOrganization,
  currentOrganizationId,
} from "../organizations/current-organization.ts";
import {
  enqueueProviderSuppressionSync,
  enqueueProviderSuppressionSyncEntries,
} from "../providers/suppression-sync-service.ts";
import type { ProviderSuppressionReason } from "../providers/suppression-sync.ts";
import { asQueuedFor, Queue, QUEUE_RETRIES } from "../queue/queue.ts";
import { catchNonInterruptCause } from "../shared/catch-non-interrupt.ts";
import type { PendingSubscription } from "./contacts.ts";
import { ProcessContactImport } from "./process-contact-import.ts";

const IMPORT_VERIFIER_CONCURRENCY = 4;

/** Verification metadata produced by a third-party verifier for one imported address. */
export interface ImportEmailVerificationResult {
  readonly status: AddressVerificationStatus;
  readonly verifiedAt: DateTime.Utc;
}

/** Combined built-in + optional third-party verification outcome for one imported email. */
export type ImportEmailEvaluationOutcome =
  | {
      readonly flags: readonly AddressFlag[];
      readonly status: "allowed";
      readonly verification?: ImportEmailVerificationResult | undefined;
    }
  | { readonly reason: AddressFlag; readonly status: "blocked" };

/** Number of CSV data rows staged or imported per set-based database batch. */
export const CONTACT_IMPORT_BATCH_SIZE = 2000;

const CONTACT_IMPORT_SKIPPED_ROW_EXPORT_BATCH_SIZE = 2000;

/**
 * Maximum number of batches processed in one queue delivery before
 * re-enqueueing to continue, keeping each worker invocation bounded.
 */
export const MAX_IMPORT_BATCHES_PER_DELIVERY = 20;

const PENDING_CONTACT_IMPORT_TTL_HOURS = 24;

/** User-facing error message recorded when a Contact CSV import exhausts all queue retries. */
export const CONTACT_IMPORT_FAILED_MESSAGE =
  "Import failed after repeated processing errors. Please upload the CSV and try again.";

const BILLING_READ_ONLY_IMPORT_MESSAGE =
  "Import stopped because billing is read-only for this organization. Update billing and re-upload the CSV to import.";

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

/** One cursor batch of skipped rows for streaming CSV export. */
export interface ContactImportSkippedRowExportBatch {
  readonly filename: string | null;
  readonly nextCursor: number | null;
  readonly rows: readonly ContactImportSkippedRowCsvRow[];
}

/** Outcome of processing one batch of a started Contact CSV import. */
export interface ContactImportBatchResult {
  readonly hasMore: boolean;
  readonly optedOutEmails?: readonly string[];
  readonly suppressedEntries?: readonly {
    readonly email: string;
    readonly reason: ProviderSuppressionReason;
  }[];
}

/** Port: Contact CSV import jobs and staged rows for the current Organization. */
export class ContactImports extends Context.Service<
  ContactImports,
  {
    /** Counts active (`pending_mapping`, `queued`, `processing`) imports in the Organization. */
    readonly countActive: () => Effect.Effect<
      number,
      never,
      CurrentOrganization
    >;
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
    /**
     * Deletes a `pending_mapping` Contact CSV import and cascades its staged
     * rows. Refuses imports that have already started or finished.
     */
    readonly discard: (
      id: ContactImportId
    ) => Effect.Effect<
      void,
      ContactImportNotFound | ContactImportNotStartable,
      CurrentOrganization
    >;
    /** One page of the Organization's Contact CSV imports, newest first. */
    readonly page: (
      filter: ContactImportFilter
    ) => Effect.Effect<ContactImportPage, never, CurrentOrganization>;
    /**
     * Computes the exact pre-import count of unique valid email addresses in a
     * staged `pending_mapping` import that would be sent to the Organization's
     * configured address verification vendor (accounting for deduplication,
     * 90-day cache reuse, and `onlyUnmailed`).
     */
    readonly estimateVerification: (
      id: ContactImportId,
      emailColumn: number,
      now: DateTime.Utc
    ) => Effect.Effect<
      ContactImportVerificationEstimate,
      ContactImportNotFound | InvalidContactImportMapping,
      CurrentOrganization
    >;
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
      optOutUnsubscribed?: boolean,
      skipAddressVerification?: boolean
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
    /** One cursor batch of skipped rows for an import, ordered by `rowNumber` ascending, for CSV export. */
    readonly skippedRowsBatch: (
      id: ContactImportId,
      after: number | undefined,
      limit: number
    ) => Effect.Effect<
      ContactImportSkippedRowExportBatch,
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
        settings: AddressCheckSettings,
        skipAddressVerification: boolean
      ) => Effect.Effect<ReadonlyMap<string, ImportEmailEvaluationOutcome>>,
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

/** Counts active (`pending_mapping`, `queued`, `processing`) Contact imports in the current Organization. */
export const countActiveContactImports = Effect.gen(
  function* countActiveImports() {
    const contactImports = yield* ContactImports;

    return yield* contactImports.countActive();
  }
);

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

/** Discards a `pending_mapping` Contact CSV import and deletes its staged rows. */
export const discardContactImport = (id: ContactImportId) =>
  Effect.gen(function* discardImport() {
    const contactImports = yield* ContactImports;

    return yield* contactImports.discard(id);
  });

/** One page of the Organization's Contact CSV imports, newest first. */
export const listContactImports = (filter: ContactImportFilter) =>
  Effect.gen(function* listImports() {
    const contactImports = yield* ContactImports;

    return yield* contactImports.page(filter);
  });

/**
 * Returns the exact pre-import count of unique valid email addresses in a
 * staged CSV import that will be sent to the Organization's third-party
 * address verification vendor, accounting for deduplication, 90-day cache
 * reuse, and `onlyUnmailed`.
 */
export const estimateContactImportVerification = (
  id: ContactImportId,
  emailColumn: number
) =>
  Effect.gen(function* estimateImportVerification() {
    const contactImports = yield* ContactImports;
    const now = yield* DateTime.now;

    return yield* contactImports.estimateVerification(id, emailColumn, now);
  });

/**
 * Validates the column-to-field mapping and target Lists, transitions the
 * import to `queued`, and enqueues its background job in the same transaction.
 */
export const startContactImport = (
  id: ContactImportId,
  listIds: readonly ListId[],
  mapping: ContactImportMappingInput,
  optOutUnsubscribed = false,
  skipAddressVerification = false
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
      optOutUnsubscribed,
      skipAddressVerification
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
 * Exports all skipped rows of a Contact CSV import as an RFC 4180 CSV byte
 * stream with spreadsheet formula-injection escaping. Validates import
 * existence on the first batch before returning the stream, then lazily
 * streams remaining cursor pages via `Stream.paginate`.
 */
export const exportContactImportSkippedRows = (id: ContactImportId) =>
  Effect.gen(function* exportSkippedRows() {
    const contactImports = yield* ContactImports;
    const organization = yield* CurrentOrganization;

    const firstBatch = yield* contactImports.skippedRowsBatch(
      id,
      undefined,
      CONTACT_IMPORT_SKIPPED_ROW_EXPORT_BATCH_SIZE
    );

    const filename = formatSkippedRowsCsvFilename(firstBatch.filename, id);

    const body = Stream.suspend(() => {
      const initialChunks: string[] = [
        formatContactImportSkippedRowCsvHeader(),
      ];

      if (firstBatch.rows.length > 0) {
        initialChunks.push(
          formatContactImportSkippedRowCsvRows(firstBatch.rows)
        );
      }

      const tailPages =
        firstBatch.rows.length === 0 || firstBatch.nextCursor === null
          ? Stream.empty
          : Stream.paginate(firstBatch.nextCursor, (cursor) =>
              contactImports
                .skippedRowsBatch(
                  id,
                  cursor,
                  CONTACT_IMPORT_SKIPPED_ROW_EXPORT_BATCH_SIZE
                )
                .pipe(
                  Effect.provideService(CurrentOrganization, organization),
                  Effect.orDie,
                  Effect.map((batch) => {
                    if (batch.rows.length === 0) {
                      return [[], Option.none<number>()] as const;
                    }

                    return [
                      [formatContactImportSkippedRowCsvRows(batch.rows)],
                      batch.nextCursor === null
                        ? Option.none<number>()
                        : Option.some(batch.nextCursor),
                    ] as const;
                  })
                )
            );

      return Stream.fromIterable(initialChunks).pipe(
        Stream.concat(tailPages),
        Stream.encodeText
      );
    });

    return { body, filename };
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

    if (yield* isOrganizationBillingReadOnly) {
      yield* contactImports.markFailed(
        message.importId,
        BILLING_READ_ONLY_IMPORT_MESSAGE
      );

      return;
    }

    const dns = yield* Dns.Dns;
    const integrations = yield* Integrations;
    const verifier = yield* AddressVerifier;
    const queue = yield* Queue;
    const mxCache = new Map<string, boolean>();

    const verifiedInImportCache = new Map<
      string,
      ImportEmailVerificationResult
    >();

    const applyCachedVerification = (
      outcomes: Map<string, ImportEmailEvaluationOutcome>,
      lower: string,
      settings: AddressVerificationSettings,
      verification: ImportEmailVerificationResult
    ) => {
      const current = outcomes.get(lower);

      if (current === undefined || current.status !== "allowed") {
        return;
      }

      const merged = applyVerificationVerdict({
        existingFlags: current.flags,
        mode: "import",
        settings,
        verdict: verification.status,
      });

      outcomes.set(
        lower,
        merged.status === "blocked" ? merged : { ...merged, verification }
      );
    };

    const activeIntegration =
      yield* integrations.withAddressVerificationCredentials.pipe(
        Effect.catchTag("CredentialsUnreadable", () =>
          Effect.logWarning(
            "Skipped third-party address verification during import: integration credentials could not be unsealed"
          ).pipe(
            Effect.annotateLogs({ organizationId: message.organizationId }),
            Effect.as(Option.none<AddressVerificationWithCredentials>())
          )
        )
      );

    const evaluateEmails = (
      emails: readonly string[],
      settings: AddressCheckSettings,
      skipAddressVerification: boolean
    ) =>
      Effect.gen(function* evaluateImportBatch() {
        const builtIn = yield* evaluateEmailAddressBatch(
          emails,
          settings,
          "import",
          mxCache
        ).pipe(Effect.provideService(Dns.Dns, dns));

        const outcomes = new Map<string, ImportEmailEvaluationOutcome>(builtIn);

        if (
          skipAddressVerification ||
          Option.isNone(activeIntegration) ||
          !activeIntegration.value.enabled ||
          !activeIntegration.value.settings.runOnImports
        ) {
          return outcomes;
        }

        const integration = activeIntegration.value;

        const allowedEmails = emails.flatMap((email) => {
          const lower = email.trim().toLowerCase();

          return outcomes.get(lower)?.status === "allowed"
            ? [{ email, lower }]
            : [];
        });

        if (allowedEmails.length === 0) {
          return outcomes;
        }

        const now = yield* DateTime.now;

        const existingStates = yield* integrations
          .loadVerificationStates(allowedEmails.map((entry) => entry.lower))
          .pipe(asQueuedFor(message));

        const toVerify: { readonly email: string; readonly lower: string }[] =
          [];

        for (const entry of allowedEmails) {
          const inImportCached = verifiedInImportCache.get(entry.lower);

          if (inImportCached !== undefined) {
            applyCachedVerification(
              outcomes,
              entry.lower,
              integration.settings,
              inImportCached
            );
            continue;
          }

          const state = existingStates.get(entry.lower);

          const hasFreshCache =
            state !== undefined &&
            state.addressVerificationStatus !== null &&
            state.addressVerifiedAt !== null &&
            isVerificationFresh(state.addressVerifiedAt, now);

          if (
            hasFreshCache &&
            state.addressVerificationStatus !== null &&
            state.addressVerifiedAt !== null
          ) {
            const cachedResult: ImportEmailVerificationResult = {
              status: state.addressVerificationStatus,
              verifiedAt: state.addressVerifiedAt,
            };

            verifiedInImportCache.set(entry.lower, cachedResult);
            applyCachedVerification(
              outcomes,
              entry.lower,
              integration.settings,
              cachedResult
            );
            continue;
          }

          if (
            integration.settings.onlyUnmailed &&
            state !== undefined &&
            isAlreadyMailedWithoutBounces(state)
          ) {
            continue;
          }

          toVerify.push(entry);
        }

        if (toVerify.length === 0) {
          return outcomes;
        }

        yield* Effect.forEach(
          toVerify,
          (entry) =>
            verifier
              .verify(integration.vendor, integration.apiKey, entry.email)
              .pipe(
                Effect.matchEffect({
                  onFailure: (error) =>
                    Effect.logWarning(
                      "Import address verification failed open after vendor error"
                    ).pipe(
                      Effect.annotateLogs({
                        organizationId: message.organizationId,
                        reason: error._tag,
                        vendor: integration.vendor,
                      })
                    ),
                  onSuccess: (verdict) =>
                    Effect.sync(() => {
                      const verification: ImportEmailVerificationResult = {
                        status: verdict,
                        verifiedAt: now,
                      };

                      verifiedInImportCache.set(entry.lower, verification);
                      applyCachedVerification(
                        outcomes,
                        entry.lower,
                        integration.settings,
                        verification
                      );
                    }),
                })
              ),
          { concurrency: IMPORT_VERIFIER_CONCURRENCY, discard: true }
        );

        return outcomes;
      });

    const enqueuePending = (pending: readonly PendingSubscription[]) =>
      Effect.gen(function* enqueueConfirmations() {
        if (pending.length === 0) {
          return;
        }

        const jobs: SendConfirmationEmail[] = [];

        for (const { contactId, listId } of pending) {
          const claimId = yield* newConfirmationClaimId;

          jobs.push(
            new SendConfirmationEmail({
              bulk: true,
              claimId,
              contactId,
              listId,
              organizationId: message.organizationId,
            })
          );
        }

        yield* queue.enqueue(jobs);
      });

    const runBatches = Effect.gen(function* processBatches() {
      for (let batch = 0; batch < MAX_IMPORT_BATCHES_PER_DELIVERY; batch += 1) {
        if (batch > 0 && (yield* isOrganizationBillingReadOnly)) {
          yield* contactImports.markFailed(
            message.importId,
            BILLING_READ_ONLY_IMPORT_MESSAGE
          );

          return;
        }

        const isLastBatchInDelivery =
          batch === MAX_IMPORT_BATCHES_PER_DELIVERY - 1;

        const result = yield* contactImports.processNextBatch(
          message.importId,
          CONTACT_IMPORT_BATCH_SIZE,
          evaluateEmails,
          enqueuePending,
          isLastBatchInDelivery ? () => queue.enqueue([message]) : undefined
        );

        if (
          result.suppressedEntries !== undefined &&
          result.suppressedEntries.length > 0
        ) {
          yield* enqueueProviderSuppressionSyncEntries(
            message.organizationId,
            result.suppressedEntries
          );
        }

        if (
          result.optedOutEmails !== undefined &&
          result.optedOutEmails.length > 0
        ) {
          yield* enqueueProviderSuppressionSync(
            message.organizationId,
            "unsubscribe",
            result.optedOutEmails
          );
        }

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
