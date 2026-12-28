import type {
  CreateIncomingWebhookInput,
  IncomingWebhook,
  IncomingWebhookAuthMode,
  IncomingWebhookId,
  IncomingWebhookMapping,
  IncomingWebhookMappingInput,
  OrganizationId,
} from "@repo/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Effect, Redacted } from "effect";

import { callApi, isTerminalClientError, updateQueryData } from "../api.ts";

const incomingWebhooksKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "incoming-webhooks"] as const;

const incomingWebhookKey = (
  organizationId: OrganizationId,
  webhookId: IncomingWebhookId
) => [...incomingWebhooksKey(organizationId), webhookId] as const;

const incomingWebhookSamplesKey = (
  organizationId: OrganizationId,
  webhookId: IncomingWebhookId
) => [...incomingWebhookKey(organizationId, webhookId), "samples"] as const;

const incomingWebhookDeliveriesKey = (
  organizationId: OrganizationId,
  webhookId: IncomingWebhookId
) => [...incomingWebhookKey(organizationId, webhookId), "deliveries"] as const;

const CAPTURE_POLL_INTERVAL_MS = 3000;

/** Lists all Incoming Webhooks in an Organization. */
export const useIncomingWebhooks = (
  organizationId: OrganizationId,
  enabled = true
) =>
  useQuery({
    enabled,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.incomingWebhooks.list({ params: { organizationId } }),
        signal
      ),
    queryKey: incomingWebhooksKey(organizationId),
  });

/** Loads one Incoming Webhook (`null` if not found). */
export const useIncomingWebhook = (
  organizationId: OrganizationId,
  webhookId: IncomingWebhookId,
  enabled = true
) =>
  useQuery({
    enabled,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.incomingWebhooks
            .get({ params: { organizationId, webhookId } })
            .pipe(
              Effect.catchTag("IncomingWebhookNotFound", () =>
                Effect.succeed(null)
              )
            ),
        signal
      ),
    queryKey: incomingWebhookKey(organizationId, webhookId),
    retry: (count, error) => !isTerminalClientError(error) && count < 2,
  });

/** Lists up to 5 non-expired captured sample payloads for one Incoming Webhook. */
export const useIncomingWebhookSamples = (
  organizationId: OrganizationId,
  webhookId: IncomingWebhookId,
  enabled = true,
  pollWhileCapturing = false
) =>
  useQuery({
    enabled,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.incomingWebhooks
            .listSamples({ params: { organizationId, webhookId } })
            .pipe(
              Effect.catchTag("IncomingWebhookNotFound", () =>
                Effect.succeed([])
              )
            ),
        signal
      ),
    queryKey: incomingWebhookSamplesKey(organizationId, webhookId),
    refetchInterval: (query) =>
      pollWhileCapturing && query.state.status !== "error"
        ? CAPTURE_POLL_INTERVAL_MS
        : false,
  });

/** Lists up to 20 recent diagnostic delivery entries for one Incoming Webhook. */
export const useIncomingWebhookDeliveries = (
  organizationId: OrganizationId,
  webhookId: IncomingWebhookId,
  enabled = true,
  pollWhileCapturing = false
) =>
  useQuery({
    enabled,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.incomingWebhooks
            .listDeliveries({ params: { organizationId, webhookId } })
            .pipe(
              Effect.catchTag("IncomingWebhookNotFound", () =>
                Effect.succeed([])
              )
            ),
        signal
      ),
    queryKey: incomingWebhookDeliveriesKey(organizationId, webhookId),
    refetchInterval: (query) =>
      pollWhileCapturing && query.state.status !== "error"
        ? CAPTURE_POLL_INTERVAL_MS
        : false,
  });

const syncWebhookCaches = async (
  queryClient: ReturnType<typeof useQueryClient>,
  organizationId: OrganizationId,
  webhook: IncomingWebhook
) => {
  await Promise.all([
    updateQueryData<IncomingWebhook | null>(
      queryClient,
      incomingWebhookKey(organizationId, webhook.id),
      webhook
    ),
    updateQueryData<readonly IncomingWebhook[]>(
      queryClient,
      incomingWebhooksKey(organizationId),
      (existing) => {
        if (existing === undefined) {
          return existing;
        }

        const found = existing.some((item) => item.id === webhook.id);

        return found
          ? existing.map((item) => (item.id === webhook.id ? webhook : item))
          : [webhook, ...existing];
      }
    ),
  ]);
};

/** Creates a new Incoming Webhook and updates the cache. */
export const useCreateIncomingWebhook = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: {
      readonly authHeader?: string | null;
      readonly authMode: IncomingWebhookAuthMode;
      readonly captureMode?: boolean;
      readonly enabled?: boolean;
      readonly mapping?: IncomingWebhookMappingInput;
      readonly name: string;
      readonly secret: string;
    }) => {
      const base = {
        authMode: input.authMode,
        name: input.name,
        secret: Redacted.make(input.secret),
      };

      const payload = Object.assign(
        base,
        input.authHeader === undefined
          ? undefined
          : { authHeader: input.authHeader },
        input.captureMode === undefined
          ? undefined
          : { captureMode: input.captureMode },
        input.enabled === undefined ? undefined : { enabled: input.enabled },
        input.mapping === undefined ? undefined : { mapping: input.mapping }
      ) satisfies typeof CreateIncomingWebhookInput.Type;

      return callApi((client) =>
        client.incomingWebhooks.create({
          params: { organizationId },
          payload,
        })
      );
    },
    onSuccess: async (created) => {
      await syncWebhookCaches(queryClient, organizationId, created);
      void queryClient.invalidateQueries({
        queryKey: incomingWebhooksKey(organizationId),
      });
    },
  });
};

/** Updates an Incoming Webhook's settings, mapping, enabled state, or capture toggle. */
export const useUpdateIncomingWebhook = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: {
      readonly authHeader?: string | null;
      readonly authMode?: IncomingWebhookAuthMode;
      readonly captureMode?: boolean;
      readonly enabled?: boolean;
      readonly mapping?: IncomingWebhookMapping;
      readonly name?: string;
      readonly webhookId: IncomingWebhookId;
    }) => {
      const { webhookId, ...payload } = input;

      return callApi((client) =>
        client.incomingWebhooks.update({
          params: { organizationId, webhookId },
          payload,
        })
      );
    },
    onSuccess: async (updated) => {
      await syncWebhookCaches(queryClient, organizationId, updated);
      void queryClient.invalidateQueries({
        queryKey: incomingWebhooksKey(organizationId),
      });
    },
  });
};

/** Rotates an Incoming Webhook's write-only signing secret. */
export const useRotateIncomingWebhookSecret = (
  organizationId: OrganizationId
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: {
      readonly secret: string;
      readonly webhookId: IncomingWebhookId;
    }) =>
      callApi((client) =>
        client.incomingWebhooks.rotateSecret({
          params: { organizationId, webhookId: input.webhookId },
          payload: { secret: Redacted.make(input.secret) },
        })
      ),
    onSuccess: async (updated) => {
      await syncWebhookCaches(queryClient, organizationId, updated);
    },
  });
};

/** Deletes an Incoming Webhook and its captured samples. */
export const useDeleteIncomingWebhook = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (webhookId: IncomingWebhookId) =>
      callApi((client) =>
        client.incomingWebhooks
          .remove({ params: { organizationId, webhookId } })
          .pipe(Effect.catchTag("IncomingWebhookNotFound", () => Effect.void))
      ),
    onSuccess: (_data, webhookId) => {
      queryClient.removeQueries({
        queryKey: incomingWebhookKey(organizationId, webhookId),
      });
      void queryClient.invalidateQueries({
        queryKey: incomingWebhooksKey(organizationId),
      });
    },
  });
};
