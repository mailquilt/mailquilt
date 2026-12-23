import type { ApiKeyId, ApiKeyScope, OrganizationId } from "@repo/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Effect } from "effect";

import { callApi } from "../api.ts";

const apiKeysKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "api-keys"] as const;

export const useApiKeys = (
  organizationId: OrganizationId,
  enabled = true,
  options?: {
    readonly retryWhenFailed?: boolean;
  }
) => {
  const baseOptions = {
    enabled,
    queryFn: ({ signal }: { readonly signal: AbortSignal }) =>
      callApi(
        (client) => client.apiKeys.list({ params: { organizationId } }),
        signal
      ),
    queryKey: apiKeysKey(organizationId),
  };

  return useQuery(
    options?.retryWhenFailed === false
      ? { ...baseOptions, retry: false }
      : baseOptions
  );
};

export const useCreateApiKey = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: {
      readonly name: string;
      readonly scopes: readonly [ApiKeyScope, ...ApiKeyScope[]];
    }) =>
      callApi((client) =>
        client.apiKeys.create({
          params: { organizationId },
          payload: input,
        })
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: apiKeysKey(organizationId),
      });
    },
  });
};

export const useRevokeApiKey = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (apiKeyId: ApiKeyId) =>
      callApi((client) =>
        client.apiKeys
          .revoke({ params: { apiKeyId, organizationId } })
          .pipe(Effect.catchTag("ApiKeyNotFound", () => Effect.void))
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: apiKeysKey(organizationId),
      });
    },
  });
};
