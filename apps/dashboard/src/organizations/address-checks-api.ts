import type {
  AddressCheckSettings,
  AddressVerificationIntegration,
  AddressVerificationSettings,
  AddressVerificationVendor,
  OrganizationId,
} from "@repo/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Redacted } from "effect";

import { callApi, updateQueryData } from "../api.ts";

const addressCheckSettingsKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "settings", "address-checks"] as const;

const addressVerificationIntegrationKey = (organizationId: OrganizationId) =>
  [
    "organizations",
    organizationId,
    "integrations",
    "address-verification",
  ] as const;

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

/** Reads the Organization's configured third-party address verification Integration, or `null`. */
export const useAddressVerificationIntegration = (
  organizationId: OrganizationId
) =>
  useQuery({
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.integrations.getAddressVerification({
            params: { organizationId },
          }),
        signal
      ),
    queryKey: addressVerificationIntegrationKey(organizationId),
  });

interface ConnectAddressVerificationPayload {
  apiKey: Redacted.Redacted<string>;
  enabled?: boolean;
  settings?: AddressVerificationSettings;
  vendor: AddressVerificationVendor;
}

interface UpdateAddressVerificationPayload {
  apiKey?: Redacted.Redacted<string>;
  enabled?: boolean;
  settings?: AddressVerificationSettings;
}

/** Validates and connects a customer-owned third-party address verification Integration (admin+). */
export const useConnectAddressVerification = (
  organizationId: OrganizationId
) => {
  const queryClient = useQueryClient();
  const queryKey = addressVerificationIntegrationKey(organizationId);

  return useMutation({
    mutationFn: ({
      apiKey,
      enabled,
      settings,
      vendor,
    }: {
      readonly apiKey: string;
      readonly enabled?: boolean;
      readonly settings?: AddressVerificationSettings;
      readonly vendor: AddressVerificationVendor;
    }) => {
      const payload: ConnectAddressVerificationPayload = {
        apiKey: Redacted.make(apiKey),
        vendor,
      };

      if (enabled !== undefined) {
        payload.enabled = enabled;
      }

      if (settings !== undefined) {
        payload.settings = settings;
      }

      return callApi((client) =>
        client.integrations.connectAddressVerification({
          params: { organizationId },
          payload,
        })
      );
    },
    onSuccess: async (saved) => {
      await updateQueryData<AddressVerificationIntegration | null>(
        queryClient,
        queryKey,
        saved
      );
    },
  });
};

/** Updates an existing address verification Integration's toggle, policy, or rotated API key (admin+). */
export const useUpdateAddressVerification = (
  organizationId: OrganizationId
) => {
  const queryClient = useQueryClient();
  const queryKey = addressVerificationIntegrationKey(organizationId);

  return useMutation({
    mutationFn: ({
      apiKey,
      enabled,
      settings,
    }: {
      readonly apiKey?: string;
      readonly enabled?: boolean;
      readonly settings?: AddressVerificationSettings;
    }) => {
      const payload: UpdateAddressVerificationPayload = {};

      if (apiKey !== undefined) {
        payload.apiKey = Redacted.make(apiKey);
      }

      if (enabled !== undefined) {
        payload.enabled = enabled;
      }

      if (settings !== undefined) {
        payload.settings = settings;
      }

      return callApi((client) =>
        client.integrations.updateAddressVerification({
          params: { organizationId },
          payload,
        })
      );
    },
    onSuccess: async (saved) => {
      await updateQueryData<AddressVerificationIntegration | null>(
        queryClient,
        queryKey,
        saved
      );
    },
  });
};

/** Disconnects the Organization's address verification Integration and deletes its sealed API key (admin+). */
export const useDisconnectAddressVerification = (
  organizationId: OrganizationId
) => {
  const queryClient = useQueryClient();
  const queryKey = addressVerificationIntegrationKey(organizationId);

  return useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.integrations.disconnectAddressVerification({
          params: { organizationId },
        })
      ),
    onSuccess: async () => {
      await updateQueryData<AddressVerificationIntegration | null>(
        queryClient,
        queryKey,
        null
      );
    },
  });
};
