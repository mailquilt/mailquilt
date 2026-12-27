import { resolveGrowthAnalyticsRange } from "@repo/domain";
import type {
  GrowthAnalytics,
  GrowthAnalyticsWindowParam,
  IanaTimeZone,
  InvalidGrowthAnalyticsRange,
  ListId,
  ListNotFound,
  ResolvedGrowthAnalyticsRange,
  UtcDateString,
} from "@repo/domain";
import { Context, DateTime, Effect } from "effect";

import type { CurrentOrganization } from "../organizations/current-organization.ts";

/** Input options for querying Organization growth and engagement analytics. */
export interface GrowthAnalyticsQuery {
  readonly days?: GrowthAnalyticsWindowParam | undefined;
  readonly from?: UtcDateString | undefined;
  readonly listId?: ListId | undefined;
  readonly to?: UtcDateString | undefined;
  readonly tz?: IanaTimeZone | undefined;
}

/** Validated repository query carrying exact UTC instant boundaries and time zone. */
interface GrowthAnalyticsRepositoryQuery {
  readonly listId?: ListId | undefined;
  readonly range: ResolvedGrowthAnalyticsRange;
}

/** Port: Organization-scoped subscriber growth and email engagement analytics. */
export class GrowthAnalyticsPort extends Context.Service<
  GrowthAnalyticsPort,
  {
    /**
     * Aggregates daily subscriber growth, churn, email engagement, and top
     * sent Campaigns over `range` (`[startInstantUtc, endExclusiveInstantUtc)`
     * bucketed in `range.timeZone`), optionally scoped to a single List
     * belonging to `CurrentOrganization`.
     */
    readonly getGrowthAnalytics: (
      query: GrowthAnalyticsRepositoryQuery
    ) => Effect.Effect<
      GrowthAnalytics,
      InvalidGrowthAnalyticsRange | ListNotFound,
      CurrentOrganization
    >;
  }
>()("@repo/core/GrowthAnalyticsPort") {}

/** Returns daily subscriber growth, engagement trends, and top Campaigns for the active Organization. */
export const getGrowthAnalytics = (query: GrowthAnalyticsQuery) =>
  Effect.gen(function* readGrowthAnalytics() {
    const now = DateTime.toDateUtc(yield* DateTime.now);
    const range = yield* resolveGrowthAnalyticsRange(query, now);
    const port = yield* GrowthAnalyticsPort;

    return yield* port.getGrowthAnalytics({
      listId: query.listId,
      range,
    });
  });
