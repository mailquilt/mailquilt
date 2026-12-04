import type { ApiKeyId, ApiKeyScope, OrganizationId } from "@repo/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Predicate } from "effect";

import { callApi, retryUnlessSignedOut } from "../api.ts";

export const apiKeysKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "api-keys"] as const;

export const useApiKeys = (organizationId: OrganizationId) =>
  useQuery({
    queryFn: ({ signal }) =>
      callApi(
        (client) => client.apiKeys.list({ params: { organizationId } }),
        signal
      ),
    queryKey: apiKeysKey(organizationId),
    retry: (failures, error) =>
      !Predicate.isTagged(error, "InsufficientRole") &&
      retryUnlessSignedOut(failures, error),
  });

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
        client.apiKeys.revoke({ params: { apiKeyId, organizationId } })
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: apiKeysKey(organizationId),
      });
    },
  });
};
