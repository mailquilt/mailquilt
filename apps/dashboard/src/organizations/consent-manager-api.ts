import type {
  ConsentManagerSecretRotated,
  ConsentManagerSecretStatus,
  OrganizationId,
} from "@repo/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { callApi, updateQueryData } from "../api.ts";

const consentManagerSecretKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "consent-manager-secret"] as const;

export const useConsentManagerSecretStatus = (
  organizationId: OrganizationId,
  enabled = true
) =>
  useQuery({
    enabled,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.organizations.getConsentManagerSecret({
            params: { organizationId },
          }),
        signal
      ),
    queryKey: consentManagerSecretKey(organizationId),
  });

export const useRotateConsentManagerSecret = (
  organizationId: OrganizationId
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.organizations.rotateConsentManagerSecret({
          params: { organizationId },
        })
      ),
    onSuccess: async (rotated: ConsentManagerSecretRotated) => {
      await updateQueryData<ConsentManagerSecretStatus>(
        queryClient,
        consentManagerSecretKey(organizationId),
        () => ({ configured: true, prefix: rotated.prefix })
      );

      void queryClient.invalidateQueries({
        queryKey: ["organizations", organizationId, "security-events"],
      });
    },
  });
};
