import type {
  GrowthAnalyticsWindowParam,
  ListId,
  OrganizationId,
} from "@repo/domain";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { callApi } from "../api.ts";

const growthAnalyticsKey = (
  organizationId: OrganizationId,
  params: {
    readonly days: GrowthAnalyticsWindowParam;
    readonly listId?: ListId | undefined;
  }
) => ["organizations", organizationId, "analytics", "growth", params] as const;

/**
 * Loads Organization-scoped subscriber growth, churn, email engagement trends
 * (verified human clicks vs. bot/NHI clicks), and top recent sent Campaigns
 * for a rolling 7-, 30-, or 90-day UTC window.
 */
export const useGrowthAnalytics = (
  organizationId: OrganizationId,
  params: {
    readonly days: GrowthAnalyticsWindowParam;
    readonly listId?: ListId | undefined;
  },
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
            query:
              params.listId === undefined
                ? { days: params.days }
                : { days: params.days, listId: params.listId },
          }),
        signal
      ),
    queryKey: growthAnalyticsKey(organizationId, params),
  });
