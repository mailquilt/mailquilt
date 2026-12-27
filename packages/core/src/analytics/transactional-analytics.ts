import { resolveGrowthAnalyticsRange } from "@repo/domain";
import type {
  GrowthAnalyticsWindowParam,
  IanaTimeZone,
  InvalidGrowthAnalyticsRange,
  ResolvedGrowthAnalyticsRange,
  TransactionalAnalytics,
  UtcDateString,
} from "@repo/domain";
import { Context, DateTime, Effect } from "effect";

import type { CurrentOrganization } from "../organizations/current-organization.ts";

/** Input options for querying Organization live transactional analytics. */
export interface TransactionalAnalyticsQuery {
  readonly days?: GrowthAnalyticsWindowParam | undefined;
  readonly from?: UtcDateString | undefined;
  readonly to?: UtcDateString | undefined;
  readonly tz?: IanaTimeZone | undefined;
}

/** Validated repository query carrying exact UTC instant boundaries and time zone. */
interface TransactionalAnalyticsRepositoryQuery {
  readonly range: ResolvedGrowthAnalyticsRange;
}

/** Port: Organization-scoped live transactional send and delivery-issue analytics. */
export class TransactionalAnalyticsPort extends Context.Service<
  TransactionalAnalyticsPort,
  {
    /**
     * Aggregates daily live transactional send volume, 7-day rolling average,
     * delivery issues (failures and hard bounces), and top templates over
     * `range` (`[startInstantUtc, endExclusiveInstantUtc)` bucketed in
     * `range.timeZone`) for `CurrentOrganization`.
     */
    readonly getTransactionalAnalytics: (
      query: TransactionalAnalyticsRepositoryQuery
    ) => Effect.Effect<
      TransactionalAnalytics,
      InvalidGrowthAnalyticsRange,
      CurrentOrganization
    >;
  }
>()("@repo/core/TransactionalAnalyticsPort") {}

/** Returns live transactional send volume, delivery issues, and top templates for the active Organization. */
export const getTransactionalAnalytics = (query: TransactionalAnalyticsQuery) =>
  Effect.gen(function* readTransactionalAnalytics() {
    const now = DateTime.toDateUtc(yield* DateTime.now);
    const range = yield* resolveGrowthAnalyticsRange(query, now);
    const port = yield* TransactionalAnalyticsPort;

    return yield* port.getTransactionalAnalytics({ range });
  });
