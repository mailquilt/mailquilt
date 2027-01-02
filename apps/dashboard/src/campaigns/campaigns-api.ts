import {
  MAX_CAMPAIGN_LISTS,
  MAX_CAMPAIGN_SEGMENTS,
  PlanVolumeLimitReached,
} from "@repo/domain";
import type {
  AbVariantId,
  Campaign,
  CampaignArchiveUpdateInputValue,
  CampaignDeliveryIssueType,
  CampaignDraft,
  CampaignId,
  CampaignPage,
  CampaignPreflightRequest,
  CampaignPreviewRequest,
  CampaignSummary,
  CampaignTestSendRequest,
  CampaignUpdateDraft,
  ContactId,
  ListId,
  OrganizationId,
  ScheduleRequest,
  SegmentId,
} from "@repo/domain";
import {
  keepPreviousData,
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { Array as Arr, DateTime, Effect, Order } from "effect";
import { useCallback, useEffect, useMemo } from "react";

import { isApiErrorTag } from "../api-errors.ts";
import { callApi, isTerminalClientError, updateQueryData } from "../api.ts";
import { invalidateAllBillingQueries } from "../billing/billing-api.ts";
import { invalidateSidebarCounts } from "../organizations/sidebar-counts-api.ts";
import { invalidateCampaignProofing } from "../proofing/proofing-api.ts";
import type { CampaignSearch } from "./campaign-search.ts";

/** How often a Campaign that is sending is asked for again, until it's sent. */
export const SENDING_POLL_MS = 2000;

const campaignsKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "campaigns"] as const;

const pagesKey = (organizationId: OrganizationId) =>
  [...campaignsKey(organizationId), "pages"] as const;

const pickerPagesKey = (organizationId: OrganizationId) =>
  [...campaignsKey(organizationId), "picker-pages"] as const;

const DEFAULT_PICKER_AUTO_PAGES = 4;
const DEFAULT_PICKER_DRAFT_SCAN_PAGES = 10;
const DEFAULT_PICKER_MIN_ELIGIBLE = 50;

const overviewKey = (organizationId: OrganizationId) =>
  [...campaignsKey(organizationId), "overview"] as const;

/** Query key for one Campaign and its nested preview and report queries. */
export const campaignKey = (
  organizationId: OrganizationId,
  campaignId: CampaignId
) => [...campaignsKey(organizationId), "one", campaignId] as const;

/** Invalidates a Campaign's report ledger and delivery-issues drill-down queries. */
export const invalidateCampaignReportAndIssues = (
  queryClient: QueryClient,
  organizationId: OrganizationId,
  campaignId: CampaignId
) => {
  const key = campaignKey(organizationId, campaignId);

  void queryClient.invalidateQueries({
    queryKey: [...key, "report"],
  });
  void queryClient.invalidateQueries({
    queryKey: [...key, "issues"],
  });
};

/**
 * One page of the Organization's Campaigns, newest first. While another page
 * loads, the last one stays in place. While any Campaign on it is sending, it
 * is asked for again every couple of seconds, so its status moves on to Sent.
 */
export const useCampaignPage = (
  organizationId: OrganizationId,
  search: CampaignSearch,
  enabled = true,
  options?: {
    readonly poll?: boolean;
    readonly refetchOnWindowFocus?: boolean;
    readonly staleTime?: number;
  }
) => {
  const poll = options?.poll ?? false;

  return useQuery({
    enabled,
    placeholderData: (
      previousData: typeof CampaignPage.Type | undefined,
      previousQuery
    ) =>
      previousQuery?.queryKey[1] === organizationId ? previousData : undefined,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.campaigns.list({ params: { organizationId }, query: search }),
        signal
      ),
    queryKey: [...pagesKey(organizationId), search],
    refetchInterval: (query) => {
      if (!poll) {
        return false;
      }

      if (
        query.state.error !== null &&
        isTerminalClientError(query.state.error)
      ) {
        return false;
      }

      return query.state.data?.campaigns.some(
        (campaign) =>
          campaign.status === "preparing" || campaign.status === "sending"
      ) === true
        ? SENDING_POLL_MS
        : false;
    },
    refetchOnWindowFocus: options?.refetchOnWindowFocus ?? true,
    staleTime: options?.staleTime,
  });
};

const INITIAL_CAMPAIGN_CURSOR: CampaignId | undefined = undefined;

const nextCampaignPageCursor = (
  lastPage: { readonly next: CampaignId | null },
  allPages: readonly { readonly next: CampaignId | null }[]
) => {
  if (lastPage.next === null) {
    return;
  }

  const previousCursors = new Set(
    allPages.slice(0, -1).map((page) => page.next)
  );

  return previousCursors.has(lastPage.next) ? undefined : lastPage.next;
};

const flattenCampaignPages = (
  pages:
    | readonly { readonly campaigns: readonly CampaignSummary[] }[]
    | undefined
) => {
  if (pages === undefined) {
    return [];
  }

  const seen = new Set<CampaignId>();
  const list: CampaignSummary[] = [];

  for (const page of pages) {
    for (const campaign of page.campaigns) {
      if (!seen.has(campaign.id)) {
        seen.add(campaign.id);
        list.push(campaign);
      }
    }
  }

  return list;
};

interface CampaignPickerPageOptions {
  readonly isEligible?: (campaign: CampaignSummary) => boolean;
  readonly maxAutoPages?: number;
  readonly maxDraftScanPages?: number;
  readonly minEligible?: number;
}

const shouldAutoFetchNextCampaignPage = ({
  eligibleCount,
  hasNextPage,
  isFetchNextPageError,
  isFetchingNextPage,
  maxAutoPages,
  maxDraftScanPages,
  minEligible,
  pageCount,
}: {
  readonly eligibleCount: number;
  readonly hasNextPage: boolean;
  readonly isFetchNextPageError: boolean;
  readonly isFetchingNextPage: boolean;
  readonly maxAutoPages: number;
  readonly maxDraftScanPages: number;
  readonly minEligible: number;
  readonly pageCount: number;
}) => {
  if (!hasNextPage || isFetchingNextPage || isFetchNextPageError) {
    return false;
  }

  return (
    pageCount < maxAutoPages ||
    (eligibleCount < minEligible && pageCount < maxDraftScanPages)
  );
};

/**
 * Loads cursor-paginated Campaigns for rule pickers, auto-fetching beyond page
 * 1 up to a bounded cap (and scanning past draft-heavy pages) while exposing
 * `loadMore` when older pages still remain on the server.
 */
export const useCampaignPickerPages = (
  organizationId: OrganizationId,
  options: CampaignPickerPageOptions = {}
) => {
  const {
    isEligible,
    maxAutoPages = DEFAULT_PICKER_AUTO_PAGES,
    maxDraftScanPages = DEFAULT_PICKER_DRAFT_SCAN_PAGES,
    minEligible = DEFAULT_PICKER_MIN_ELIGIBLE,
  } = options;

  const query = useInfiniteQuery({
    getNextPageParam: nextCampaignPageCursor,
    initialPageParam: INITIAL_CAMPAIGN_CURSOR,
    queryFn: ({ pageParam, signal }) =>
      callApi(
        (client) =>
          client.campaigns.list({
            params: { organizationId },
            query: pageParam === undefined ? {} : { after: pageParam },
          }),
        signal
      ),
    queryKey: pickerPagesKey(organizationId),
  });

  const pages = query.data?.pages;
  const campaigns = useMemo(() => flattenCampaignPages(pages), [pages]);
  const pageCount = pages?.length ?? 0;
  const total = pages?.[0]?.total ?? campaigns.length;
  const lastPage = pages?.at(-1);

  const eligibleCount = useMemo(
    () =>
      isEligible === undefined
        ? campaigns.length
        : campaigns.filter(isEligible).length,
    [campaigns, isEligible]
  );

  const {
    fetchNextPage,
    hasNextPage,
    isFetchNextPageError,
    isFetchingNextPage,
  } = query;

  const shouldAutoFetch = shouldAutoFetchNextCampaignPage({
    eligibleCount,
    hasNextPage,
    isFetchNextPageError,
    isFetchingNextPage,
    maxAutoPages,
    maxDraftScanPages,
    minEligible,
    pageCount,
  });

  useEffect(() => {
    if (shouldAutoFetch && pageCount > 0) {
      void fetchNextPage();
    }
  }, [fetchNextPage, pageCount, shouldAutoFetch]);

  const loadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) {
      void fetchNextPage();
    }
  }, [fetchNextPage, hasNextPage, isFetchingNextPage]);

  const incomplete = hasNextPage || (lastPage?.next ?? null) !== null;

  return {
    campaigns,
    data: query.data,
    errorUpdatedAt: query.errorUpdatedAt,
    hasMore: hasNextPage,
    incomplete,
    isError: query.isError,
    isFetchNextPageError,
    isFetching: query.isFetching,
    isFetchingNextPage,
    isPending: query.isPending,
    loadMore,
    refetch: () => query.refetch(),
    total,
  };
};

/**
 * Organization-wide Campaign summary for the Home overview and onboarding
 * progress, aggregated across every Campaign in the Organization.
 */
export const useCampaignOverview = (
  organizationId: OrganizationId,
  enabled = true
) =>
  useQuery({
    enabled,
    queryFn: ({ signal }) =>
      callApi(
        (client) => client.campaigns.overview({ params: { organizationId } }),
        signal
      ),
    queryKey: overviewKey(organizationId),
  });

const SCHEDULED_POLL_MAX_MS = 60 * 60 * 1000;

// WARNING: a start can fail through every retry and leave the Campaign scheduled at a time that has passed (ADR 0017), so the quick asking stops after a while.
const SCHEDULED_START_GRACE_MS = 15 * 60 * 1000;

// WARNING: a timer can't wait longer than about 24 days, so a schedule further ahead is asked for again within the hour, and the wait shortens as its time comes.
// WARNING: a paused Campaign is asked for too: an email being handed to the Provider when it paused still finishes and can leave it sent, and another member can resume or cancel it.
const nextAsk = (campaign: Campaign | null | undefined) => {
  if (
    campaign?.status === "preparing" ||
    campaign?.status === "sending" ||
    campaign?.status === "paused"
  ) {
    return SENDING_POLL_MS;
  }

  if (campaign?.status !== "scheduled" || campaign.schedule === null) {
    return false;
  }

  const untilDue = DateTime.toEpochMillis(campaign.schedule.at) - Date.now();

  if (untilDue < -SCHEDULED_START_GRACE_MS) {
    return SCHEDULED_POLL_MAX_MS;
  }

  return Math.min(Math.max(untilDue, SENDING_POLL_MS), SCHEDULED_POLL_MAX_MS);
};

/** Shared query options for one Campaign, or `null` when missing. */
export const campaignQueryOptions = (
  organizationId: OrganizationId,
  campaignId: CampaignId
) =>
  queryOptions({
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.campaigns
            .get({ params: { campaignId, organizationId } })
            .pipe(
              Effect.catchTag("CampaignNotFound", () => Effect.succeed(null))
            ),
        signal
      ),
    queryKey: campaignKey(organizationId, campaignId),
  });

/**
 * One Campaign, or `null` when the Organization has no such Campaign: a
 * definite answer, so it isn't retried as a failure would be. While it is
 * sending or paused, it is asked for again every couple of seconds.
 * While it is scheduled, it is asked for again at its time, and then every
 * couple of seconds until it has started, for a quarter of an hour.
 */
export const useCampaign = (
  organizationId: OrganizationId,
  campaignId: CampaignId,
  options?: {
    readonly poll?: boolean;
  }
) => {
  const poll = options?.poll ?? false;

  return useQuery({
    ...campaignQueryOptions(organizationId, campaignId),
    refetchInterval: (query) => {
      if (!poll) {
        return false;
      }

      if (
        query.state.error !== null &&
        isTerminalClientError(query.state.error)
      ) {
        return false;
      }

      return nextAsk(query.state.data);
    },
  });
};

/** The Lists and Segments a Campaign goes to and leaves out, as the recipient count takes them. */
export interface TargetedLists {
  readonly excludedListIds: readonly ListId[];
  readonly excludedSegmentIds?: readonly SegmentId[];
  readonly listIds: readonly ListId[];
  readonly segmentIds?: readonly SegmentId[];
}

const recipientSnoozedKey = (
  organizationId: OrganizationId,
  query: {
    readonly excludedListIds: readonly ListId[];
    readonly excludedSegmentIds: readonly SegmentId[];
    readonly listIds: readonly ListId[];
    readonly segmentIds: readonly SegmentId[];
  }
) =>
  [
    ...campaignsKey(organizationId),
    "recipient-snoozed-excluded",
    query,
  ] as const;

/**
 * How many Contacts a Campaign to these Lists and Segments would be sent to
 * now. It waits until at least one List or Segment is chosen and `enabled`.
 * After a change, the last count stays as placeholder data (`isPlaceholderData`)
 * until the new one comes, so it can be shown as being counted again, never as
 * current.
 */
export const useRecipientCount = (
  organizationId: OrganizationId,
  audience: TargetedLists,
  enabled = true
) => {
  const queryClient = useQueryClient();

  // WARNING: sorted, so the form and the Campaign page, which list them in different orders, share one cached count.
  const listIds = Arr.sort(audience.listIds, Order.String);
  const excludedListIds = Arr.sort(audience.excludedListIds, Order.String);
  const segmentIds = Arr.sort(audience.segmentIds ?? [], Order.String);

  const excludedSegmentIds = Arr.sort(
    audience.excludedSegmentIds ?? [],
    Order.String
  );

  const query = {
    excludedListIds,
    excludedSegmentIds,
    listIds,
    segmentIds,
  };

  const hasTargets = listIds.length + segmentIds.length > 0;

  return useQuery({
    enabled:
      enabled &&
      hasTargets &&
      listIds.length <= MAX_CAMPAIGN_LISTS &&
      excludedListIds.length <= MAX_CAMPAIGN_LISTS &&
      segmentIds.length <= MAX_CAMPAIGN_SEGMENTS &&
      excludedSegmentIds.length <= MAX_CAMPAIGN_SEGMENTS,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => {
      const count = await callApi(
        (client) =>
          client.campaigns.countRecipients({
            params: { organizationId },
            query,
          }),
        signal
      );

      await updateQueryData(
        queryClient,
        recipientSnoozedKey(organizationId, query),
        count.snoozedExcluded ?? 0
      );

      return count.recipients;
    },
    queryKey: [...campaignsKey(organizationId), "recipient-count", query],
    staleTime: 0,
  });
};

/**
 * Reads the number of otherwise-eligible Contacts excluded due to an active
 * Snooze (`snoozed_until > now()`) populated alongside `useRecipientCount`
 * without issuing a duplicate network request.
 */
export const useRecipientSnoozedExcluded = (
  organizationId: OrganizationId,
  audience: TargetedLists
) => {
  const listIds = Arr.sort(audience.listIds, Order.String);
  const excludedListIds = Arr.sort(audience.excludedListIds, Order.String);
  const segmentIds = Arr.sort(audience.segmentIds ?? [], Order.String);

  const excludedSegmentIds = Arr.sort(
    audience.excludedSegmentIds ?? [],
    Order.String
  );

  const query = {
    excludedListIds,
    excludedSegmentIds,
    listIds,
    segmentIds,
  };

  return useQuery({
    enabled: false,
    initialData: 0,
    queryFn: () => 0,
    queryKey: recipientSnoozedKey(organizationId, query),
  });
};

// WARNING: write the Campaign into the cache first; the Campaign page navigated to next would otherwise load it again, or draw the draft it was before sending.
const useKeepCampaign = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return async (campaign: Campaign) => {
    const key = campaignKey(organizationId, campaign.id);

    await updateQueryData(queryClient, key, campaign);

    queryClient.removeQueries({
      queryKey: [...key, "preview"],
    });
    queryClient.removeQueries({
      queryKey: [...key, "preflight"],
    });
    void queryClient.invalidateQueries({
      queryKey: pagesKey(organizationId),
    });
    void queryClient.invalidateQueries({
      queryKey: pickerPagesKey(organizationId),
    });
    void queryClient.invalidateQueries({
      queryKey: overviewKey(organizationId),
    });
    invalidateSidebarCounts(queryClient, organizationId);
  };
};

/** Asks again for the pages of Campaigns and their overview, such as once one has been sent. */
export const useRefreshCampaignPages = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: pagesKey(organizationId) }),
      queryClient.invalidateQueries({
        queryKey: pickerPagesKey(organizationId),
      }),
      queryClient.invalidateQueries({ queryKey: overviewKey(organizationId) }),
    ]);
};

/** Saves a new draft. */
export const useCreateCampaign = (organizationId: OrganizationId) => {
  const keep = useKeepCampaign(organizationId);

  return useMutation({
    mutationFn: (draft: typeof CampaignDraft.Type) =>
      callApi((client) =>
        client.campaigns.create({ params: { organizationId }, payload: draft })
      ),
    onSuccess: keep,
  });
};

/** Replaces a draft's content, optionally enforcing `expectedRevision`. */
export const useUpdateCampaign = (organizationId: OrganizationId) => {
  const keep = useKeepCampaign(organizationId);
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      campaignId,
      draft,
    }: {
      readonly campaignId: CampaignId;
      readonly draft: typeof CampaignUpdateDraft.Type;
    }) =>
      callApi((client) =>
        client.campaigns.update({
          params: { campaignId, organizationId },
          payload: draft,
        })
      ),
    onSuccess: async (updated) => {
      await keep(updated);
      invalidateCampaignProofing(queryClient, organizationId, updated.id);
    },
  });
};

/** Duplicates any Campaign into a fresh independent draft copy. */
export const useDuplicateCampaign = (organizationId: OrganizationId) => {
  const keep = useKeepCampaign(organizationId);

  return useMutation({
    mutationFn: (campaignId: CampaignId) =>
      callApi((client) =>
        client.campaigns.duplicate({
          params: { campaignId, organizationId },
        })
      ),
    onSuccess: keep,
  });
};

/** Deletes a draft Campaign and clears it from cached lists and overview. */
export const useDeleteCampaign = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (campaignId: CampaignId) =>
      callApi((client) =>
        client.campaigns.delete({
          params: { campaignId, organizationId },
        })
      ),
    onError: (error, campaignId) => {
      const isNotDraft = isApiErrorTag(error, "CampaignNotDraft");
      const isNotFound = isApiErrorTag(error, "CampaignNotFound");

      if (!isNotDraft && !isNotFound) {
        return;
      }

      if (isNotDraft) {
        void queryClient.invalidateQueries({
          queryKey: campaignKey(organizationId, campaignId),
        });
      }

      void queryClient.invalidateQueries({
        queryKey: pagesKey(organizationId),
      });
      void queryClient.invalidateQueries({
        queryKey: pickerPagesKey(organizationId),
      });
      void queryClient.invalidateQueries({
        queryKey: overviewKey(organizationId),
      });
      invalidateSidebarCounts(queryClient, organizationId);
    },
    onSuccess: (_data, campaignId) => {
      queryClient.removeQueries({
        queryKey: campaignKey(organizationId, campaignId),
        type: "inactive",
      });
      void queryClient.invalidateQueries({
        queryKey: pagesKey(organizationId),
      });
      void queryClient.invalidateQueries({
        queryKey: pickerPagesKey(organizationId),
      });
      void queryClient.invalidateQueries({
        queryKey: overviewKey(organizationId),
      });
      invalidateSidebarCounts(queryClient, organizationId);
    },
  });
};

/** Sends a draft now. The API answers with it sending. */
export const useSendCampaign = (
  organizationId: OrganizationId,
  campaignId: CampaignId
) => {
  const keep = useKeepCampaign(organizationId);

  return useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.campaigns.send({ params: { campaignId, organizationId } })
      ),
    onSuccess: keep,
  });
};

/** Schedules a draft, or moves a schedule. The API answers with it scheduled. */
export const useScheduleCampaign = (
  organizationId: OrganizationId,
  campaignId: CampaignId
) => {
  const keep = useKeepCampaign(organizationId);

  return useMutation({
    mutationFn: (request: typeof ScheduleRequest.Type) =>
      callApi((client) =>
        client.campaigns.schedule({
          params: { campaignId, organizationId },
          payload: request,
        })
      ),
    onSuccess: keep,
  });
};

/** Cancels a schedule. The API answers with the Campaign a draft again. */
export const useCancelSchedule = (
  organizationId: OrganizationId,
  campaignId: CampaignId
) => {
  const keep = useKeepCampaign(organizationId);

  return useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.campaigns.cancelSchedule({
          params: { campaignId, organizationId },
        })
      ),
    onSuccess: keep,
  });
};

const useMoveSending = (
  organizationId: OrganizationId,
  campaignId: CampaignId,
  move: "pause" | "resume" | "cancel"
) => {
  const keep = useKeepCampaign(organizationId);
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.campaigns[move]({ params: { campaignId, organizationId } })
      ),
    onError: (error) => {
      if (error instanceof PlanVolumeLimitReached) {
        void invalidateAllBillingQueries(queryClient);
      }
    },
    onSuccess: async (campaign) => {
      await keep(campaign);

      if (move === "pause" || move === "cancel") {
        invalidateCampaignReportAndIssues(
          queryClient,
          organizationId,
          campaignId
        );
      }
    },
  });
};

/** Holds a sending Campaign's emails not yet sent. The API answers with it paused. */
export const usePauseCampaign = (
  organizationId: OrganizationId,
  campaignId: CampaignId
) => useMoveSending(organizationId, campaignId, "pause");

/** Sends a paused Campaign's emails not yet sent. The API answers with it sending. */
export const useResumeCampaign = (
  organizationId: OrganizationId,
  campaignId: CampaignId
) => useMoveSending(organizationId, campaignId, "resume");

/** Stops a sending or paused Campaign for good. The API answers with it cancelled. */
export const useCancelCampaign = (
  organizationId: OrganizationId,
  campaignId: CampaignId
) => useMoveSending(organizationId, campaignId, "cancel");

/** Manually locks the winning variant of an A/B Campaign and releases holdout delivery. */
export const usePickCampaignAbWinner = (
  organizationId: OrganizationId,
  campaignId: CampaignId
) => {
  const keep = useKeepCampaign(organizationId);
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (variantId: AbVariantId) =>
      callApi((client) =>
        client.campaigns.pickAbWinner({
          params: { campaignId, organizationId },
          payload: { variantId },
        })
      ),
    onError: (error) => {
      if (error instanceof PlanVolumeLimitReached) {
        void invalidateAllBillingQueries(queryClient);
      }
    },
    onSuccess: async (campaign) => {
      await keep(campaign);
      invalidateCampaignReportAndIssues(
        queryClient,
        organizationId,
        campaignId
      );
    },
  });
};

/** Delivery and engagement counts for a Campaign; polls while `poll` is true. */
export const useCampaignReport = (
  organizationId: OrganizationId,
  campaignId: CampaignId,
  enabled: boolean,
  options?: {
    readonly poll?: boolean;
  }
) => {
  const poll = options?.poll ?? false;

  return useQuery({
    enabled,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.campaigns.report({ params: { campaignId, organizationId } }),
        signal
      ),
    queryKey: [...campaignKey(organizationId, campaignId), "report"],
    refetchInterval: (query) => {
      if (!poll) {
        return false;
      }

      if (
        query.state.error !== null &&
        isTerminalClientError(query.state.error)
      ) {
        return false;
      }

      return SENDING_POLL_MS;
    },
  });
};

/**
 * One page of Contacts affected by a Campaign delivery issue category, keeping
 * the previous page visible while loading the next.
 */
export const useCampaignDeliveryIssues = (
  organizationId: OrganizationId,
  campaignId: CampaignId,
  query: {
    readonly after?: ContactId;
    readonly before?: ContactId;
    readonly type: CampaignDeliveryIssueType;
  },
  enabled = true
) =>
  useQuery({
    enabled,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.campaigns.issues({
            params: { campaignId, organizationId },
            query,
          }),
        signal
      ),
    queryKey: [...campaignKey(organizationId, campaignId), "issues", query],
  });

/**
 * Rendered preview of a saved Campaign with merge tags substituted for a
 * chosen Contact or sample values. Keeps the last preview while switching
 * Contacts so the frame never flashes empty.
 */
export const useCampaignPreview = (
  organizationId: OrganizationId,
  campaignId: CampaignId | undefined,
  request: typeof CampaignPreviewRequest.Type,
  enabled: boolean
) =>
  useQuery({
    enabled: enabled && campaignId !== undefined,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => {
      if (campaignId === undefined) {
        throw new Error("Missing campaignId");
      }

      return callApi(
        (client) =>
          client.campaigns.preview({
            params: { campaignId, organizationId },
            payload: request,
          }),
        signal
      );
    },
    queryKey: [
      ...campaignsKey(organizationId),
      "one",
      campaignId ?? "unsaved",
      "preview",
      request,
    ],
  });

/** Runs server-side Campaign preflight checks and multilingual locale breakdown. */
export const useCampaignPreflight = (
  organizationId: OrganizationId,
  campaignId: CampaignId | undefined,
  request: typeof CampaignPreflightRequest.Type,
  enabled: boolean
) =>
  useQuery({
    enabled: enabled && campaignId !== undefined,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => {
      if (campaignId === undefined) {
        throw new Error("Missing campaignId");
      }

      return callApi(
        (client) =>
          client.campaigns.preflight({
            params: { campaignId, organizationId },
            payload: request,
          }),
        signal
      );
    },
    queryKey: [
      ...campaignsKey(organizationId),
      "one",
      campaignId ?? "unsaved",
      "preflight",
      request,
    ],
    staleTime: 0,
  });

/** Sends a test copy of a Campaign (defaults to the signed-in member's email). */
export const useSendCampaignTest = (
  organizationId: OrganizationId,
  campaignId: CampaignId
) =>
  useMutation({
    mutationFn: (payload: typeof CampaignTestSendRequest.Type) =>
      callApi((client) =>
        client.campaigns.testSend({
          params: { campaignId, organizationId },
          payload,
        })
      ),
  });

/** Toggles whether a Campaign is published to the Organization's public web archive. */
export const useUpdateCampaignArchive = (
  organizationId: OrganizationId,
  campaignId: CampaignId
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: CampaignArchiveUpdateInputValue) =>
      callApi((client) =>
        client.campaigns.updateArchive({
          params: { campaignId, organizationId },
          payload,
        })
      ),
    onSuccess: async (updated) => {
      await updateQueryData<Campaign | null>(
        queryClient,
        campaignKey(organizationId, campaignId),
        () => updated
      );
      void queryClient.invalidateQueries({
        queryKey: pagesKey(organizationId),
      });
    },
  });
};
