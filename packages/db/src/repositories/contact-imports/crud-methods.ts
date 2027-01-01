import { currentOrganizationId, withUploadTimeouts } from "@repo/core";
import type {
  ContactImportFilter,
  ContactImports,
  ContactImportSkippedRowFilter,
} from "@repo/core";
import type {
  ContactImportId,
  ContactImportMapping,
  ContactImportMappingInput,
  ContactImportSourcePlatform,
  ListId,
  OrganizationId,
} from "@repo/domain";
import {
  ADDRESS_VERIFICATION_CACHE_DAYS,
  BROWSER_EMAIL_INPUT_PATTERN,
  ContactImportNotFound,
  ContactImportNotStartable,
  InvalidContactImportMapping,
  MAX_EMAIL_LENGTH,
  newContactImportId,
  PAGE_SIZE,
  PAGE_TOTAL_CAP,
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
import { DateTime, Effect, Exit } from "effect";
import type { Stream } from "effect";
import { SecureRandom } from "effect/crypto";

import {
  newestFirstPage,
  withRepeatableReadReadOnly,
} from "../../helpers/newest-first-page.ts";
import { requireLists } from "../../helpers/require-lists.ts";
import {
  contactFields,
  contactImports,
  contactImportSkippedRows,
  integrations,
} from "../../schema.ts";
import {
  ABANDONED_IMPORT_EXPIRED_MESSAGE,
  buildSkippedRowPagePayload,
  decodeContactImport,
  decodeContactImportPage,
  decodeSkippedRowPage,
  decodeStringArray,
  decodeVerificationEstimate,
  decodeVerificationSettings,
  decodeVerificationVendor,
  deleteStagedRowsForImports,
  EMAIL_TRIM_CHARS,
  importColumns,
  importSummaryColumns,
  PRUNE_IMPORT_BATCH_SIZE,
  STAGED_ROW_DELETE_BATCH_SIZE,
  STALE_PROCESSING_IMPORT_MESSAGE,
  toContactImport,
  toContactImportSummary,
} from "./shared.ts";
import type { ContactImportDeps } from "./shared.ts";
import {
  csvUploadTimeoutError,
  streamPlatformUpload,
} from "./upload-stream.ts";

const validateTrackingColumnsRange = (
  mapping: ContactImportMapping,
  headerCount: number
) => {
  if (
    isOutOfRangeOptionalColumn(
      mapping.openPixelAllowedColumn ?? null,
      headerCount
    )
  ) {
    return `Open tracking column index ${mapping.openPixelAllowedColumn} is out of range for ${headerCount} CSV columns.`;
  }

  if (
    isOutOfRangeOptionalColumn(
      mapping.clickProfilingAllowedColumn ?? null,
      headerCount
    )
  ) {
    return `Click tracking column index ${mapping.clickProfilingAllowedColumn} is out of range for ${headerCount} CSV columns.`;
  }

  if (
    isOutOfRangeOptionalColumn(mapping.legalBasisColumn ?? null, headerCount)
  ) {
    return `Legal basis column index ${mapping.legalBasisColumn} is out of range for ${headerCount} CSV columns.`;
  }

  if (
    isOutOfRangeOptionalColumn(
      mapping.consentExpiresAtColumn ?? null,
      headerCount
    )
  ) {
    return `Consent expiry column index ${mapping.consentExpiresAtColumn} is out of range for ${headerCount} CSV columns.`;
  }

  return null;
};

const validateNormalizedImportMapping = (
  normalizedMapping: ContactImportMapping,
  headerCount: number
) => {
  if (normalizedMapping.emailColumn >= headerCount) {
    return `Email column index ${normalizedMapping.emailColumn} is out of range for ${headerCount} CSV columns.`;
  }

  if (isOutOfRangeOptionalColumn(normalizedMapping.localeColumn, headerCount)) {
    return `Locale column index ${normalizedMapping.localeColumn} is out of range for ${headerCount} CSV columns.`;
  }

  const trackingRangeError = validateTrackingColumnsRange(
    normalizedMapping,
    headerCount
  );

  if (trackingRangeError !== null) {
    return trackingRangeError;
  }

  if (
    normalizedMapping.tagsColumn !== null &&
    normalizedMapping.tagsColumn >= headerCount
  ) {
    return `Tags column index ${normalizedMapping.tagsColumn} is out of range for ${headerCount} CSV columns.`;
  }

  return null;
};

const isOutOfRangeOptionalColumn = (
  column: number | null | undefined,
  headerCount: number
) => column !== null && column !== undefined && column >= headerCount;

export const makeCrudMethods = ({ db, random }: ContactImportDeps) => {
  const withRandom = Effect.provideService(SecureRandom.SecureRandom, random);

  const cleanupAbortedUpload = (
    organization: OrganizationId,
    importId: string
  ) =>
    Effect.gen(function* cleanupUpload() {
      yield* deleteStagedRowsForImports(db, [importId]);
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
    countActive: () =>
      Effect.gen(function* countActiveImports() {
        const organization = yield* currentOrganizationId;

        const { rows } = yield* db
          .execute<{ readonly count: number }>(sql`
            select count(*)::int as count
            from contact_imports
            where organization_id = ${organization}
              and status in ('pending_mapping', 'queued', 'processing')
          `)
          .pipe(Effect.orDie);

        return rows[0]?.count ?? 0;
      }),

    // WARNING: never wrap upload stream parsing in a single Postgres transaction; a slow client stream would hold a pooled connection and transaction open for the entire upload. Each staged batch writes in its own short statement, and `staged_at` stays NULL until EOF so incomplete uploads remain invisible and unstartable.
    createFromStream: (
      filename: string | null,
      stream: Stream.Stream<Uint8Array, never, never>,
      sourcePlatform: ContactImportSourcePlatform = "csv"
    ) =>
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

    discard: (id: ContactImportId) =>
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

        yield* deleteStagedRowsForImports(db, [id]);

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

    estimateVerification: (
      id: ContactImportId,
      emailColumn: number,
      now: DateTime.Utc
    ) =>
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

    get: (id: ContactImportId) =>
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

    markFailed: (id: ContactImportId, errorMessage: string) =>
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

        yield* deleteStagedRowsForImports(db, [id]);
      }),

    page: (filter: ContactImportFilter) =>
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

    pruneAbandonedPendingMapping: (olderThan: DateTime.Utc) =>
      Effect.gen(function* pruneAbandoned() {
        const cutoffDate = DateTime.toDateUtc(olderThan);
        let totalPruned = 0;

        for (;;) {
          const batchResult = yield* db
            .transaction(() =>
              Effect.gen(function* pruneAbandonedBatch() {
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
                  .orderBy(
                    asc(contactImports.createdAt),
                    asc(contactImports.id)
                  )
                  .limit(PRUNE_IMPORT_BATCH_SIZE)
                  .for("update", { skipLocked: true })
                  .pipe(Effect.orDie);

                if (abandonedUploads.length === 0) {
                  return { deletedCount: 0, done: true };
                }

                const uploadIds = abandonedUploads.map((row) => row.id);

                yield* deleteStagedRowsForImports(db, uploadIds);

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

                return {
                  deletedCount: deletedUploads.length,
                  done:
                    deletedUploads.length === 0 ||
                    abandonedUploads.length < PRUNE_IMPORT_BATCH_SIZE,
                };
              })
            )
            .pipe(Effect.orDie);

          totalPruned += batchResult.deletedCount;

          if (batchResult.done) {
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

          yield* deleteStagedRowsForImports(db, expiredIds);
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

          yield* deleteStagedRowsForImports(db, staleIds);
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

    skippedRows: (id: ContactImportId, filter: ContactImportSkippedRowFilter) =>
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
            ? yield* selectRows(scope, asc(contactImportSkippedRows.rowNumber))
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

    skippedRowsBatch: (
      id: ContactImportId,
      after: number | undefined,
      limit: number
    ) =>
      withRepeatableReadReadOnly(db, () =>
        Effect.gen(function* skippedRowsBatch() {
          const organization = yield* currentOrganizationId;

          const [foundImport] = yield* db
            .select({
              filename: contactImports.filename,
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

          if (foundImport === undefined) {
            return yield* new ContactImportNotFound();
          }

          const fetched = yield* db
            .select({
              email: contactImportSkippedRows.email,
              reason: contactImportSkippedRows.reason,
              rowNumber: contactImportSkippedRows.rowNumber,
            })
            .from(contactImportSkippedRows)
            .where(
              and(
                eq(contactImportSkippedRows.organizationId, organization),
                eq(contactImportSkippedRows.importId, id),
                after === undefined
                  ? undefined
                  : gt(contactImportSkippedRows.rowNumber, after)
              )
            )
            .orderBy(asc(contactImportSkippedRows.rowNumber))
            .limit(limit + 1)
            .pipe(Effect.orDie);

          const hasMore = fetched.length > limit;
          const items = hasMore ? fetched.slice(0, limit) : fetched;
          const lastItem = items.at(-1);

          return {
            filename: foundImport.filename,
            nextCursor:
              hasMore && lastItem !== undefined ? lastItem.rowNumber : null,
            rows: items,
          };
        })
      ).pipe(Effect.catchTag("SqlError", Effect.die)),

    start: (
      id: ContactImportId,
      listIds: readonly ListId[],
      mappingInput: ContactImportMappingInput,
      onStarted: () => Effect.Effect<void>,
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
              clickProfilingAllowedColumn:
                mappingInput.clickProfilingAllowedColumn ?? null,
              consentExpiresAtColumn:
                mappingInput.consentExpiresAtColumn ?? null,
              emailColumn: mappingInput.emailColumn,
              fields: mappingInput.fields,
              legalBasisColumn: mappingInput.legalBasisColumn ?? null,
              localeColumn: mappingInput.localeColumn ?? null,
              openPixelAllowedColumn:
                mappingInput.openPixelAllowedColumn ?? null,
              tagsColumn: mappingInput.tagsColumn ?? null,
            };

            const mappingRangeError = validateNormalizedImportMapping(
              normalizedMapping,
              headers.length
            );

            if (mappingRangeError !== null) {
              return yield* new InvalidContactImportMapping({
                detail: mappingRangeError,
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

            const mappedFieldEntries = Object.entries(normalizedMapping.fields);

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
  } satisfies Pick<
    ContactImports["Service"],
    | "countActive"
    | "createFromStream"
    | "discard"
    | "estimateVerification"
    | "get"
    | "markFailed"
    | "page"
    | "pruneAbandonedPendingMapping"
    | "skippedRows"
    | "skippedRowsBatch"
    | "start"
  >;
};
