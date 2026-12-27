import { collectSegmentReferences } from "@repo/domain";
import type {
  CampaignId,
  CampaignSummary,
  OrganizationId,
  SegmentDefinition,
} from "@repo/domain";
import { useQueries } from "@tanstack/react-query";
import { Array as Arr, Order } from "effect";
import { useMemo } from "react";

import { campaignQueryOptions } from "../../campaigns/campaigns-api.ts";

/**
 * Hydrates any Campaigns referenced by one or more Segment definitions that
 * were not present in the loaded Campaign pages, tracking `404 CampaignNotFound`
 * responses so summaries and pickers render real subjects or deleted labels
 * instead of raw `cmp_…` IDs.
 */
export const useHydratedSegmentCampaigns = ({
  definitions,
  loadedCampaigns,
  organizationId,
}: {
  readonly definitions: readonly SegmentDefinition[];
  readonly loadedCampaigns: readonly CampaignSummary[] | undefined;
  readonly organizationId: OrganizationId;
}) => {
  const missingCampaignIds = useMemo(() => {
    if (loadedCampaigns === undefined) {
      return [];
    }

    const loadedIds = new Set(loadedCampaigns.map((campaign) => campaign.id));
    const missing = new Set<CampaignId>();

    for (const definition of definitions) {
      for (const campaignId of collectSegmentReferences(definition)
        .campaignIds) {
        if (!loadedIds.has(campaignId)) {
          missing.add(campaignId);
        }
      }
    }

    return Arr.sort([...missing], Order.String);
  }, [definitions, loadedCampaigns]);

  const extraCampaignQueries = useQueries({
    queries: missingCampaignIds.map((campaignId) =>
      campaignQueryOptions(organizationId, campaignId)
    ),
  });

  const isPending = extraCampaignQueries.some(
    (query) => query.isPending && query.data === undefined
  );

  const isFetching = extraCampaignQueries.some((query) => query.isFetching);

  const hydrated = useMemo(() => {
    const resolved: CampaignSummary[] = [];
    const deleted = new Set<string>();
    const failed = new Set<string>();

    for (const [index, campaignId] of missingCampaignIds.entries()) {
      const result = extraCampaignQueries[index];

      if (result === undefined) {
        continue;
      }

      if (result.data === null) {
        deleted.add(campaignId);
      } else if (result.data !== undefined) {
        resolved.push(result.data);
      } else if (result.isError) {
        failed.add(campaignId);
      }
    }

    return {
      campaigns: [...(loadedCampaigns ?? []), ...resolved],
      deletedCampaignIds: deleted,
      failedCampaignIds: failed,
    };
  }, [extraCampaignQueries, loadedCampaigns, missingCampaignIds]);

  const retryFailed = () => {
    for (const result of extraCampaignQueries) {
      if (result.isError && result.data === undefined) {
        void result.refetch();
      }
    }
  };

  return {
    campaigns: hydrated.campaigns,
    deletedCampaignIds: hydrated.deletedCampaignIds,
    failedCampaignIds: hydrated.failedCampaignIds,
    isFetching,
    isPending,
    retryFailed,
  };
};
