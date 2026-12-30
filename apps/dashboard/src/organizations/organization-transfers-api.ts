import type {
  OrganizationId,
  OrganizationTransfer,
  OrganizationTransferId,
} from "@repo/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Effect } from "effect";

import { callApi, updateQueryData } from "../api.ts";

const organizationTransferKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "ownership-transfer"] as const;

export const usePendingOrganizationTransfer = (
  organizationId: OrganizationId,
  enabled: boolean
) =>
  useQuery({
    enabled,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.organizationTransfers.getPending({
            params: { organizationId },
          }),
        signal
      ),
    queryKey: organizationTransferKey(organizationId),
  });

export const useInitiateOrganizationTransfer = (
  organizationId: OrganizationId
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (payload: {
      readonly initiatorStaysAsAdmin: boolean;
      readonly targetOwnerEmail: string;
    }) =>
      callApi((client) =>
        client.organizationTransfers.create({
          params: { organizationId },
          payload,
        })
      ),
    onSuccess: async (created: OrganizationTransfer) => {
      await updateQueryData<OrganizationTransfer | null>(
        queryClient,
        organizationTransferKey(organizationId),
        () => created
      );
      void queryClient.invalidateQueries({
        queryKey: ["organizations", organizationId, "security-events"],
      });
    },
  });
};

export const useCancelOrganizationTransfer = (
  organizationId: OrganizationId
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (transferId: OrganizationTransferId) =>
      callApi((client) =>
        client.organizationTransfers
          .cancel({ params: { organizationId, transferId } })
          .pipe(
            Effect.catchTag("OrganizationTransferNotFound", () => Effect.void)
          )
      ),
    onSuccess: async () => {
      await updateQueryData<OrganizationTransfer | null>(
        queryClient,
        organizationTransferKey(organizationId),
        () => null
      );
      void queryClient.invalidateQueries({
        queryKey: ["organizations", organizationId, "security-events"],
      });
    },
  });
};

export const useOrganizationTransferPreview = (
  token: string | undefined,
  enabled: boolean
) =>
  useQuery({
    enabled: enabled && Boolean(token && token.length > 0),
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.organizationTransfers.preview({
            query: { token: token ?? "" },
          }),
        signal
      ),
    queryKey: ["transfers", "preview", token ?? ""] as const,
  });

export const useAcceptOrganizationTransfer = () =>
  useMutation({
    mutationFn: (token: string) =>
      callApi((client) =>
        client.organizationTransfers.accept({ payload: { token } })
      ),
  });
