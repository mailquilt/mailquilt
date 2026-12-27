import { PlanVolumeLimitReached } from "@repo/domain";
import type {
  OrganizationId,
  SendTransactionalMessagePayload,
  TransactionalMessage,
  TransactionalMessageAccepted,
  TransactionalMessageId,
  TransactionalMessagePage,
} from "@repo/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { Effect } from "effect";
import type { DateTime } from "effect";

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

const listQueryFromSearch = (search: TransactionalSearch) => {
  const { messageId: _selected, ...filters } = search;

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
    },
  });
};
