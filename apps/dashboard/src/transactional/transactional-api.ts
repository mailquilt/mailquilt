import { PlanVolumeLimitReached } from "@repo/domain";
import type {
  GrowthAnalyticsWindowParam,
  IanaTimeZone,
  OrganizationId,
  SendTransactionalMessagePayload,
  TransactionalAnalytics,
  TransactionalMessage,
  TransactionalMessageAccepted,
  TransactionalMessageId,
  TransactionalMessagePage,
  UtcDateString,
} from "@repo/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { Effect } from "effect";
import type { DateTime, Types } from "effect";

import {
  callApi,
  isTerminalClientError,
  retryUnlessSignedOut,
  updateQueryData,
} from "../api.ts";
import { invalidateAllBillingQueries } from "../billing/billing-api.ts";
import type { TransactionalSearch } from "./transactional-search.ts";

const TRANSACTIONAL_POLL_MS = 3000;

const transactionalKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "transactional"] as const;

const transactionalAnalyticsPrefix = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "analytics", "transactional"] as const;

/** Query options for Organization-scoped live transactional analytics. */
export interface TransactionalAnalyticsQueryParams {
  readonly days?: GrowthAnalyticsWindowParam | undefined;
  readonly from?: UtcDateString | undefined;
  readonly to?: UtcDateString | undefined;
  readonly tz?: IanaTimeZone | undefined;
}

const buildAnalyticsQuery = (params: TransactionalAnalyticsQueryParams) => {
  const query: Types.Mutable<TransactionalAnalyticsQueryParams> = {};

  if (params.from !== undefined && params.to !== undefined) {
    query.from = params.from;
    query.to = params.to;
  } else {
    query.days = params.days ?? "30";
  }

  if (params.tz !== undefined) {
    query.tz = params.tz;
  }

  return query;
};

const listQueryFromSearch = (search: TransactionalSearch) => {
  const {
    days: _days,
    from: _from,
    messageId: _selected,
    tab: _tab,
    to: _to,
    ...filters
  } = search;

  return filters;
};

const isInFlightMessage = (message: TransactionalMessage | null | undefined) =>
  message?.status === "queued" || message?.status === "sending";

const replaceMessageInPage = (
  page: TransactionalMessagePage | undefined,
  fresh: TransactionalMessage
) => {
  if (page === undefined) {
    return page;
  }

  let changed = false;

  const messages = page.messages.map((item) => {
    if (item.id !== fresh.id) {
      return item;
    }

    if (
      item.status === fresh.status &&
      item.updatedAt.toString() === fresh.updatedAt.toString() &&
      item.scheduledFor?.toString() === fresh.scheduledFor?.toString()
    ) {
      return item;
    }

    changed = true;

    return fresh;
  });

  return changed ? { ...page, messages } : page;
};

/** One cursor-paged slice of an Organization's Transactional Messages, newest first. */
export const useTransactionalPage = (
  organizationId: OrganizationId,
  search: TransactionalSearch,
  options?: {
    readonly enabled?: boolean;
    readonly retryWhenFailed?: boolean;
  }
) => {
  const query = listQueryFromSearch(search);

  return useQuery({
    enabled: options?.enabled ?? true,
    placeholderData: (
      previousData: TransactionalMessagePage | undefined,
      previousQuery
    ) =>
      previousQuery?.queryKey[1] === organizationId ? previousData : undefined,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.transactional.list({
            params: { organizationId },
            query,
          }),
        signal
      ),
    queryKey: [...transactionalKey(organizationId), "pages", query],
    retry: options?.retryWhenFailed === false ? false : retryUnlessSignedOut,
  });
};

/**
 * Fetches one Transactional Message by ID, returning `null` on 404. Polls every
 * 3 seconds while the message is still `queued` or `sending` and syncs settled
 * status updates back into cached activity-feed pages.
 */
export const useTransactionalMessage = (
  organizationId: OrganizationId,
  messageId: TransactionalMessageId | undefined
) => {
  const queryClient = useQueryClient();

  return useQuery({
    enabled: messageId !== undefined,
    queryFn: async ({ signal }) => {
      if (messageId === undefined) {
        throw new Error("Missing transactional message ID");
      }

      const fresh = await callApi(
        (client) =>
          client.transactional
            .get({ params: { messageId, organizationId } })
            .pipe(
              Effect.catchTag("TransactionalMessageNotFound", () =>
                Effect.succeed(null)
              )
            ),
        signal
      );

      if (fresh !== null) {
        queryClient.setQueriesData<TransactionalMessagePage>(
          { queryKey: [...transactionalKey(organizationId), "pages"] },
          (existing) => replaceMessageInPage(existing, fresh)
        );
      }

      return fresh;
    },
    queryKey: [...transactionalKey(organizationId), "one", messageId ?? ""],
    refetchInterval: (query) => {
      if (
        query.state.error !== null &&
        isTerminalClientError(query.state.error)
      ) {
        return false;
      }

      return isInFlightMessage(query.state.data)
        ? TRANSACTIONAL_POLL_MS
        : false;
    },
    retry: (count, error) => !isTerminalClientError(error) && count < 2,
  });
};

/**
 * Sends a single-recipient Transactional Message via the authenticated member
 * session endpoint and invalidates cached activity-feed pages on success.
 */
export const useSendTransactionalTest = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: SendTransactionalMessagePayload) =>
      callApi((client) =>
        client.transactional.send({
          headers: {},
          params: { organizationId },
          payload,
        })
      ),
    onError: (error) => {
      if (error instanceof PlanVolumeLimitReached) {
        void invalidateAllBillingQueries(queryClient);
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: [...transactionalKey(organizationId), "pages"],
      });
      void queryClient.invalidateQueries({
        queryKey: transactionalAnalyticsPrefix(organizationId),
      });
    },
  });
};

/**
 * Invalidates cached detail and activity-feed queries for one Transactional
 * Message so stale status or schedule state refreshes immediately.
 */
export const invalidateTransactionalMessage = (
  queryClient: QueryClient,
  organizationId: OrganizationId,
  messageId: TransactionalMessageId
) =>
  Promise.all([
    queryClient.invalidateQueries({
      queryKey: [...transactionalKey(organizationId), "one", messageId],
    }),
    queryClient.invalidateQueries({
      queryKey: [...transactionalKey(organizationId), "pages"],
    }),
  ]);

/**
 * Reschedules a `scheduled` Transactional Message to a new future UTC time
 * (up to 30 days ahead) and syncs the updated record into cached detail and
 * activity-feed queries.
 */
export const useRescheduleTransactionalMessage = (
  organizationId: OrganizationId
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      messageId,
      sendAt,
    }: {
      readonly messageId: TransactionalMessageId;
      readonly sendAt: DateTime.Utc;
    }) =>
      callApi((client) =>
        client.transactional.reschedule({
          params: { messageId, organizationId },
          payload: { sendAt },
        })
      ),
    onSuccess: (updated) => {
      void updateQueryData<TransactionalMessage | null>(
        queryClient,
        [...transactionalKey(organizationId), "one", updated.id],
        () => updated
      );
      queryClient.setQueriesData<TransactionalMessagePage>(
        { queryKey: [...transactionalKey(organizationId), "pages"] },
        (existing) => replaceMessageInPage(existing, updated)
      );
    },
  });
};

/**
 * Cancels a `scheduled` Transactional Message (`scheduled` -> `cancelled`)
 * and syncs the updated record into cached detail and activity-feed queries.
 */
export const useCancelTransactionalMessage = (
  organizationId: OrganizationId
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (messageId: TransactionalMessageId) =>
      callApi((client) =>
        client.transactional.cancel({
          params: { messageId, organizationId },
        })
      ),
    onSuccess: (updated) => {
      void updateQueryData<TransactionalMessage | null>(
        queryClient,
        [...transactionalKey(organizationId), "one", updated.id],
        () => updated
      );
      queryClient.setQueriesData<TransactionalMessagePage>(
        { queryKey: [...transactionalKey(organizationId), "pages"] },
        (existing) => replaceMessageInPage(existing, updated)
      );
    },
  });
};

/**
 * Replays a `failed` Transactional Message (when its body has not been
 * redacted), creating a new queued `trx_...` message and refreshing the feed.
 */
export const useReplayTransactionalMessage = (
  organizationId: OrganizationId
) => {
  const queryClient = useQueryClient();

  return useMutation<
    TransactionalMessageAccepted,
    Error,
    TransactionalMessageId
  >({
    mutationFn: (messageId) =>
      callApi((client) =>
        client.transactional.replay({
          params: { messageId, organizationId },
        })
      ),
    onError: (error) => {
      if (error instanceof PlanVolumeLimitReached) {
        void invalidateAllBillingQueries(queryClient);
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: [...transactionalKey(organizationId), "pages"],
      });
      void queryClient.invalidateQueries({
        queryKey: transactionalAnalyticsPrefix(organizationId),
      });
    },
  });
};

/**
 * Loads Organization-scoped live transactional send volume, 7-day rolling
 * averages, delivery issues, and top templates over a custom `[from, to]`
 * range or rolling 7-, 30-, or 90-day window in `tz`.
 */
export const useTransactionalAnalytics = (
  organizationId: OrganizationId,
  params: TransactionalAnalyticsQueryParams,
  enabled = true
) => {
  const query = buildAnalyticsQuery(params);

  return useQuery({
    enabled,
    placeholderData: (
      previousData: TransactionalAnalytics | undefined,
      previousQuery
    ) =>
      previousQuery?.queryKey[1] === organizationId ? previousData : undefined,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.analytics.transactional({
            params: { organizationId },
            query,
          }),
        signal
      ),
    queryKey: [...transactionalAnalyticsPrefix(organizationId), query],
  });
};
