import type {
  FailedJobKind,
  OrganizationId,
  OutboundWebhookDeliveryId,
  OutboundWebhookDeliveryStatus,
  OutboundWebhookEvent,
  OutboundWebhookId,
  ProviderWebhookDeliveryId,
  ProviderWebhookDeliveryStatus,
  ProviderWebhookProvider,
} from "@repo/domain";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import { isApiErrorTag } from "../api-errors.ts";
import { callApi } from "../api.ts";
import { invalidateAllBillingQueries } from "../billing/billing-api.ts";

interface OutboundDeliveriesRequestQuery {
  after?: OutboundWebhookDeliveryId;
  before?: OutboundWebhookDeliveryId;
  outboundWebhookId?: OutboundWebhookId;
  status?: OutboundWebhookDeliveryStatus;
}

interface ProviderDeliveriesRequestQuery {
  after?: ProviderWebhookDeliveryId;
  before?: ProviderWebhookDeliveryId;
  provider?: ProviderWebhookProvider;
  status?: ProviderWebhookDeliveryStatus;
}

export interface OutboundDeliveriesQueryFilter {
  readonly after?: OutboundWebhookDeliveryId | undefined;
  readonly before?: OutboundWebhookDeliveryId | undefined;
  readonly outboundWebhookId?: OutboundWebhookId | undefined;
  readonly status?: OutboundWebhookDeliveryStatus | undefined;
}

export interface ProviderDeliveriesQueryFilter {
  readonly after?: ProviderWebhookDeliveryId | undefined;
  readonly before?: ProviderWebhookDeliveryId | undefined;
  readonly provider?: ProviderWebhookProvider | undefined;
  readonly status?: ProviderWebhookDeliveryStatus | undefined;
}

const outboundWebhooksKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "outbound-webhooks"] as const;

const outboundDeliveriesRootKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "outbound-webhook-deliveries"] as const;

const providerDeliveriesRootKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "provider-webhook-deliveries"] as const;

const failedJobsKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "failed-jobs"] as const;

export const useOutboundWebhooks = (
  organizationId: OrganizationId,
  enabled = true
) =>
  useQuery({
    enabled,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.outboundWebhooks.list({ params: { organizationId } }),
        signal
      ),
    queryKey: outboundWebhooksKey(organizationId),
  });

export const useCreateOutboundWebhook = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: {
      readonly description?: string | null;
      readonly enabled?: boolean;
      readonly events: readonly [
        OutboundWebhookEvent,
        ...OutboundWebhookEvent[],
      ];
      readonly url: string;
    }) =>
      callApi((client) =>
        client.outboundWebhooks.create({
          params: { organizationId },
          payload,
        })
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: outboundWebhooksKey(organizationId),
      });
    },
  });
};

export const useUpdateOutboundWebhook = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      outboundWebhookId,
      ...payload
    }: {
      readonly description?: string | null;
      readonly enabled?: boolean;
      readonly events?: readonly [
        OutboundWebhookEvent,
        ...OutboundWebhookEvent[],
      ];
      readonly outboundWebhookId: OutboundWebhookId;
      readonly url?: string;
    }) =>
      callApi((client) =>
        client.outboundWebhooks.update({
          params: { organizationId, outboundWebhookId },
          payload,
        })
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: outboundWebhooksKey(organizationId),
      });
      void queryClient.invalidateQueries({
        queryKey: failedJobsKey(organizationId),
      });
    },
  });
};

export const useDeleteOutboundWebhook = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (outboundWebhookId: OutboundWebhookId) =>
      callApi((client) =>
        client.outboundWebhooks.remove({
          params: { organizationId, outboundWebhookId },
        })
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: outboundWebhooksKey(organizationId),
      });
      void queryClient.invalidateQueries({
        queryKey: outboundDeliveriesRootKey(organizationId),
      });
      void queryClient.invalidateQueries({
        queryKey: failedJobsKey(organizationId),
      });
    },
  });
};

export const useRotateOutboundWebhookSecret = (
  organizationId: OrganizationId
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (outboundWebhookId: OutboundWebhookId) =>
      callApi((client) =>
        client.outboundWebhooks.rotateSecret({
          params: { organizationId, outboundWebhookId },
        })
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: outboundWebhooksKey(organizationId),
      });
    },
  });
};

export const useSendTestOutboundWebhook = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (outboundWebhookId: OutboundWebhookId) =>
      callApi((client) =>
        client.outboundWebhooks.test({
          params: { organizationId, outboundWebhookId },
        })
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: outboundWebhooksKey(organizationId),
      });
      void queryClient.invalidateQueries({
        queryKey: outboundDeliveriesRootKey(organizationId),
      });
    },
  });
};

export const useOutboundWebhookDeliveries = (
  organizationId: OrganizationId,
  filter: OutboundDeliveriesQueryFilter,
  enabled = true
) =>
  useQuery({
    enabled,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => {
      const query: OutboundDeliveriesRequestQuery = {};

      if (filter.after !== undefined) {
        query.after = filter.after;
      }

      if (filter.before !== undefined) {
        query.before = filter.before;
      }

      if (filter.outboundWebhookId !== undefined) {
        query.outboundWebhookId = filter.outboundWebhookId;
      }

      if (filter.status !== undefined) {
        query.status = filter.status;
      }

      return callApi(
        (client) =>
          client.outboundWebhooks.listDeliveries({
            params: { organizationId },
            query,
          }),
        signal
      );
    },
    queryKey: [...outboundDeliveriesRootKey(organizationId), filter] as const,
  });

export const useRetryOutboundWebhookDelivery = (
  organizationId: OrganizationId
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (outboundDeliveryId: OutboundWebhookDeliveryId) =>
      callApi((client) =>
        client.outboundWebhooks.retryDelivery({
          params: { organizationId, outboundDeliveryId },
        })
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: outboundDeliveriesRootKey(organizationId),
      });
      void queryClient.invalidateQueries({
        queryKey: failedJobsKey(organizationId),
      });
    },
  });
};

export const useProviderWebhookDeliveries = (
  organizationId: OrganizationId,
  filter: ProviderDeliveriesQueryFilter,
  enabled = true
) =>
  useQuery({
    enabled,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => {
      const query: ProviderDeliveriesRequestQuery = {};

      if (filter.after !== undefined) {
        query.after = filter.after;
      }

      if (filter.before !== undefined) {
        query.before = filter.before;
      }

      if (filter.provider !== undefined) {
        query.provider = filter.provider;
      }

      if (filter.status !== undefined) {
        query.status = filter.status;
      }

      return callApi(
        (client) =>
          client.operations.listIncomingWebhooks({
            params: { organizationId },
            query,
          }),
        signal
      );
    },
    queryKey: [...providerDeliveriesRootKey(organizationId), filter] as const,
  });

export const useRetryProviderWebhookDelivery = (
  organizationId: OrganizationId
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (providerDeliveryId: ProviderWebhookDeliveryId) =>
      callApi((client) =>
        client.operations.retryIncomingWebhook({
          params: { organizationId, providerDeliveryId },
        })
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: providerDeliveriesRootKey(organizationId),
      });
      void queryClient.invalidateQueries({
        queryKey: failedJobsKey(organizationId),
      });
    },
  });
};

export const useFailedJobs = (organizationId: OrganizationId, enabled = true) =>
  useQuery({
    enabled,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.operations.listFailedJobs({ params: { organizationId } }),
        signal
      ),
    queryKey: failedJobsKey(organizationId),
  });

export const useRetryFailedJob = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: {
      readonly id: string;
      readonly kind: FailedJobKind;
    }) =>
      callApi((client) =>
        client.operations.retryFailedJob({
          params: { organizationId },
          payload,
        })
      ),
    onError: (error) => {
      if (isApiErrorTag(error, "PlanVolumeLimitReached")) {
        void invalidateAllBillingQueries(queryClient);
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: failedJobsKey(organizationId),
      });
      void queryClient.invalidateQueries({
        queryKey: outboundDeliveriesRootKey(organizationId),
      });
      void queryClient.invalidateQueries({
        queryKey: providerDeliveriesRootKey(organizationId),
      });
    },
  });
};
