import { SidebarCounts } from "@repo/domain";
import type { OrganizationId } from "@repo/domain";
import type { QueryClient } from "@tanstack/react-query";
import { useQuery } from "@tanstack/react-query";

import { callApi } from "../api.ts";

/** Zeroed sidebar counts used to seed a newly created Organization's cache. */
export const EMPTY_SIDEBAR_COUNTS = new SidebarCounts({
  automations: 0,
  campaigns: 0,
  campaignsCapped: false,
  contactFields: 0,
  contacts: 0,
  contactsCapped: false,
  domains: 0,
  lists: 0,
  providers: 0,
  segments: 0,
  suppressions: 0,
  suppressionsCapped: false,
  tags: 0,
  templates: 0,
  templatesCapped: false,
});

/** Query key for the Organization's aggregated navigation badge counts. */
export const sidebarCountsKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "sidebar-counts"] as const;

/** Marks the Organization's sidebar badge counts stale after a resource is created or removed. */
export const invalidateSidebarCounts = (
  queryClient: QueryClient,
  organizationId: OrganizationId
) => {
  void queryClient.invalidateQueries({
    queryKey: sidebarCountsKey(organizationId),
  });
};

/**
 * Fetches all navigation sidebar badge counts for `organizationId` in a single
 * HTTP request, avoiding a multi-endpoint boot fan-out.
 */
export const useSidebarCounts = (
  organizationId: OrganizationId,
  options?: {
    readonly enabled?: boolean;
  }
) =>
  useQuery({
    enabled: options?.enabled ?? true,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.organizations.sidebarCounts({ params: { organizationId } }),
        signal
      ),
    queryKey: sidebarCountsKey(organizationId),
    refetchOnWindowFocus: false,
    retry: false,
    staleTime: 30_000,
  });
