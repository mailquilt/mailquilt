import {
  formatSuppressionCsvHeader,
  formatSuppressionCsvRows,
} from "@repo/domain";
import type {
  SuppressionCsvRow,
  SuppressionId,
  SuppressionNotFound,
  SuppressionNotRemovable,
  SuppressionPage,
  SuppressionReason,
  SuppressionsAdded,
} from "@repo/domain";
import { Context, Effect, Option, Stream } from "effect";

import {
  bucketCount,
  captureTelemetry,
} from "../observability/telemetry-port.ts";
import {
  CurrentOrganization,
  currentOrganizationId,
} from "../organizations/current-organization.ts";

const SUPPRESSION_EXPORT_BATCH_SIZE = 2000;

/** Which page of Suppressions to list (ADR 0008). */
export interface SuppressionFilter {
  readonly after?: SuppressionId;
  readonly before?: SuppressionId;
  readonly reason?: SuppressionReason;
  readonly search?: string;
}

/** Which Suppressions to include in a streaming CSV export. */
export interface SuppressionExportFilter {
  readonly reason?: SuppressionReason;
  readonly search?: string;
}

/** One cursor batch of Suppressions for streaming CSV export. */
export interface SuppressionExportBatch {
  readonly nextCursor: SuppressionId | null;
  readonly rows: readonly SuppressionCsvRow[];
}

/** Port: the Suppressions of the Organization a request acts in. */
export class Suppressions extends Context.Service<
  Suppressions,
  {
    /** One page of the Suppressions, newest first. */
    readonly page: (
      filter: SuppressionFilter
    ) => Effect.Effect<SuppressionPage, never, CurrentOrganization>;
    /** One cursor batch of matching Suppressions, newest first, for CSV export. */
    readonly exportBatch: (
      filter: SuppressionExportFilter,
      after: SuppressionId | undefined,
      limit: number
    ) => Effect.Effect<SuppressionExportBatch, never, CurrentOrganization>;
    /**
     * Suppresses each address by hand (`manual`), in one statement, counting
     * each once whatever its case. An address already Suppressed keeps its
     * Suppression and reason.
     */
    readonly add: (
      emails: readonly string[]
    ) => Effect.Effect<SuppressionsAdded, never, CurrentOrganization>;
    /** Removes a Suppression added by hand. One from a bounce or complaint stays. */
    readonly remove: (
      id: SuppressionId
    ) => Effect.Effect<
      void,
      SuppressionNotFound | SuppressionNotRemovable,
      CurrentOrganization
    >;
  }
>()("@repo/core/Suppressions") {}

/** One page of the Organization's Suppressions, newest first. */
export const listSuppressions = (filter: SuppressionFilter) =>
  Effect.gen(function* listOrganizationSuppressions() {
    const suppressions = yield* Suppressions;

    return yield* suppressions.page(filter);
  });

/**
 * Exports matching Suppressions as an RFC 4180 CSV byte stream with
 * spreadsheet formula-injection escaping. Fetches the first batch eagerly
 * before returning the stream, then lazily streams remaining cursor pages via
 * `Stream.paginate` so peak memory stays O(batch size).
 */
export const exportSuppressions = (filter: SuppressionExportFilter) =>
  Effect.gen(function* exportOrganizationSuppressions() {
    const suppressions = yield* Suppressions;
    const organization = yield* CurrentOrganization;

    const firstBatch = yield* suppressions.exportBatch(
      filter,
      undefined,
      SUPPRESSION_EXPORT_BATCH_SIZE
    );

    return Stream.suspend(() => {
      const initialChunks: string[] = [formatSuppressionCsvHeader()];

      if (firstBatch.rows.length > 0) {
        initialChunks.push(formatSuppressionCsvRows(firstBatch.rows));
      }

      const tailPages =
        firstBatch.rows.length === 0 || firstBatch.nextCursor === null
          ? Stream.empty
          : Stream.paginate(firstBatch.nextCursor, (cursor) =>
              suppressions
                .exportBatch(filter, cursor, SUPPRESSION_EXPORT_BATCH_SIZE)
                .pipe(
                  Effect.provideService(CurrentOrganization, organization),
                  Effect.orDie,
                  Effect.map((batch) => {
                    if (batch.rows.length === 0) {
                      return [[], Option.none<SuppressionId>()] as const;
                    }

                    return [
                      [formatSuppressionCsvRows(batch.rows)],
                      batch.nextCursor === null
                        ? Option.none<SuppressionId>()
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
  });

/** Suppresses addresses by hand in the Organization this request acts in. */
export const addSuppressions = (emails: readonly string[]) =>
  Effect.gen(function* addOrganizationSuppressions() {
    const suppressions = yield* Suppressions;
    const organizationId = yield* currentOrganizationId;
    const result = yield* suppressions.add(emails);

    if (result.added > 0) {
      yield* captureTelemetry({
        event: "suppressions_added_manually",
        organizationId,
        properties: { count_bucket: bucketCount(result.added) },
      });
    }

    return result;
  });

/** Removes a Suppression a member added. */
export const removeSuppression = (id: SuppressionId) =>
  Effect.gen(function* removeOrganizationSuppression() {
    const suppressions = yield* Suppressions;

    return yield* suppressions.remove(id);
  });
