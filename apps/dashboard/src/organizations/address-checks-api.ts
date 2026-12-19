import type { AddressCheckSettings, OrganizationId } from "@repo/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { callApi, updateQueryData } from "../api.ts";

const addressCheckSettingsKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "settings", "address-checks"] as const;

/** Reads an Organization's built-in address check policy. */
export const useAddressCheckSettings = (organizationId: OrganizationId) =>
  useQuery({
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.organizations.getAddressCheckSettings({
            params: { organizationId },
          }),
        signal
      ),
    queryKey: addressCheckSettingsKey(organizationId),
  });

/** Updates an Organization's built-in address check policy (admin or owner). */
export const useUpdateAddressCheckSettings = (
  organizationId: OrganizationId
) => {
  const queryClient = useQueryClient();
  const queryKey = addressCheckSettingsKey(organizationId);

  return useMutation({
    mutationFn: (payload: AddressCheckSettings) =>
      callApi((client) =>
        client.organizations.updateAddressCheckSettings({
          params: { organizationId },
          payload,
        })
      ),
    onSuccess: async (saved) => {
      await updateQueryData<AddressCheckSettings>(queryClient, queryKey, saved);
    },
  });
};
