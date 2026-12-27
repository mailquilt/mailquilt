import type {
  GrowthAnalyticsWindowParam,
  IanaTimeZone,
  ListId,
  OrganizationId,
  UtcDateString,
} from "@repo/domain";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { Types } from "effect";

import { callApi } from "../api.ts";

export interface GrowthAnalyticsQueryParams {
  readonly days?: GrowthAnalyticsWindowParam | undefined;
  readonly from?: UtcDateString | undefined;
  readonly listId?: ListId | undefined;
  readonly to?: UtcDateString | undefined;
  readonly tz?: IanaTimeZone | undefined;
}

const growthAnalyticsKey = (
  organizationId: OrganizationId,
  params: GrowthAnalyticsQueryParams
) => ["organizations", organizationId, "analytics", "growth", params] as const;

const buildQuery = (params: GrowthAnalyticsQueryParams) => {
  const query: Types.Mutable<GrowthAnalyticsQueryParams> = {};

  if (params.from !== undefined && params.to !== undefined) {
    query.from = params.from;
    query.to = params.to;
  } else {
    query.days = params.days ?? "30";
  }

  if (params.listId !== undefined) {
    query.listId = params.listId;
  }

  if (params.tz !== undefined) {
    query.tz = params.tz;
  }

  return query;
};

/**
 * Loads Organization-scoped subscriber growth, churn, email engagement trends
 * (verified human clicks vs. bot/NHI clicks), and top sent Campaigns over a
 * custom `[from, to]` range or rolling 7-, 30-, or 90-day window in `tz`.
 */
export const useGrowthAnalytics = (
  organizationId: OrganizationId,
  params: GrowthAnalyticsQueryParams,
  enabled = true
) =>
  useQuery({
    enabled,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.analytics.growth({
            params: { organizationId },
            query: buildQuery(params),
          }),
        signal
      ),
    queryKey: growthAnalyticsKey(organizationId, params),
  });
