import type {
  Organization,
  OrganizationId,
  OrganizationTwoFactorPolicy,
  TrackingPrivacyProfile,
} from "@repo/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { callApi, updateQueryData } from "../api.ts";
import { useAccount } from "../layout/session-gates.tsx";
import { organizationsQueryKey } from "./organizations.tsx";

const twoFactorPolicyKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "two-factor-policy"] as const;

export const useOrganizationTwoFactorPolicy = (
  organizationId: OrganizationId,
  enabled = true
) =>
  useQuery({
    enabled,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.organizations.getTwoFactorPolicy({
            params: { organizationId },
          }),
        signal
      ),
    queryKey: twoFactorPolicyKey(organizationId),
  });

export const useUpdateOrganizationTwoFactorPolicy = (
  organizationId: OrganizationId
) => {
  const queryClient = useQueryClient();
  const account = useAccount();

  return useMutation({
    mutationFn: (requireTwoFactor: boolean) =>
      callApi((client) =>
        client.organizations.updateTwoFactorPolicy({
          params: { organizationId },
          payload: { requireTwoFactor },
        })
      ),
    onSuccess: async (saved: OrganizationTwoFactorPolicy) => {
      await updateQueryData<OrganizationTwoFactorPolicy>(
        queryClient,
        twoFactorPolicyKey(organizationId),
        () => saved
      );

      await updateQueryData<readonly Organization[]>(
        queryClient,
        organizationsQueryKey(account.id),
        (organizations = []) =>
          organizations.map((org) =>
            org.id === organizationId
              ? { ...org, requireTwoFactor: saved.requireTwoFactor }
              : org
          )
      );

      void queryClient.invalidateQueries({
        queryKey: ["organizations", organizationId, "security-events"],
      });
    },
  });
};

/** Updates an Organization's default tracking privacy profile (`standard` or `strict_default_off`). */
export const useUpdateTrackingPrivacyProfile = (
  organizationId: OrganizationId
) => {
  const queryClient = useQueryClient();
  const account = useAccount();

  return useMutation({
    mutationFn: (trackingPrivacyProfile: TrackingPrivacyProfile) =>
      callApi((client) =>
        client.organizations.updateTrackingPrivacyProfile({
          params: { organizationId },
          payload: { trackingPrivacyProfile },
        })
      ),
    onSuccess: async (saved: Organization) => {
      await updateQueryData<readonly Organization[]>(
        queryClient,
        organizationsQueryKey(account.id),
        (organizations = []) =>
          organizations.map((org) =>
            org.id === organizationId
              ? {
                  ...org,
                  trackingPrivacyProfile: saved.trackingPrivacyProfile,
                }
              : org
          )
      );
    },
  });
};
