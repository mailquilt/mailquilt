import type {
  GrowthAnalytics,
  GrowthAnalyticsWindow,
  ListId,
  ListNotFound,
} from "@repo/domain";
import { Context, Effect } from "effect";

import type { CurrentOrganization } from "../organizations/current-organization.ts";

/** Input options for querying Organization growth and engagement analytics. */
export interface GrowthAnalyticsQuery {
  readonly days: GrowthAnalyticsWindow;
  readonly listId?: ListId | undefined;
}

/** Port: Organization-scoped subscriber growth and email engagement analytics. */
export class GrowthAnalyticsPort extends Context.Service<
  GrowthAnalyticsPort,
  {
    /**
     * Aggregates daily subscriber growth, churn, email engagement, and top
     * recent sent Campaigns over the rolling `days` window (`7 | 30 | 90`),
     * optionally scoped to a single List belonging to `CurrentOrganization`.
     */
    readonly getGrowthAnalytics: (
      query: GrowthAnalyticsQuery
    ) => Effect.Effect<GrowthAnalytics, ListNotFound, CurrentOrganization>;
  }
>()("@repo/core/GrowthAnalyticsPort") {}

/** Returns daily subscriber growth, engagement trends, and top Campaigns for the active Organization. */
export const getGrowthAnalytics = (query: GrowthAnalyticsQuery) =>
  Effect.gen(function* readGrowthAnalytics() {
    const port = yield* GrowthAnalyticsPort;

    return yield* port.getGrowthAnalytics(query);
  });
