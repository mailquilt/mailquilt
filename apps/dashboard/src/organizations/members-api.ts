import type {
  InvitationId,
  MemberId,
  OrganizationId,
  Role,
} from "@repo/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Predicate } from "effect";

import { callApi, retryUnlessSignedOut } from "../api.ts";

export const membersKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "members"] as const;

export const invitationsKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "invitations"] as const;

export const useMembers = (organizationId: OrganizationId) =>
  useQuery({
    queryFn: ({ signal }) =>
      callApi(
        (client) => client.members.list({ params: { organizationId } }),
        signal
      ),
    queryKey: membersKey(organizationId),
  });

export const useUpdateMemberRole = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: { readonly memberId: MemberId; readonly role: Role }) =>
      callApi((client) =>
        client.members.updateRole({
          params: { memberId: input.memberId, organizationId },
          payload: { role: input.role },
        })
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: membersKey(organizationId),
      });
    },
  });
};

export const useRemoveMember = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (memberId: MemberId) =>
      callApi((client) =>
        client.members.remove({ params: { memberId, organizationId } })
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: membersKey(organizationId),
      });
    },
  });
};

export const useInvitations = (
  organizationId: OrganizationId,
  enabled: boolean
) =>
  useQuery({
    enabled,
    queryFn: ({ signal }) =>
      callApi(
        (client) => client.invitations.list({ params: { organizationId } }),
        signal
      ),
    queryKey: invitationsKey(organizationId),
    retry: (failures, error) =>
      !Predicate.isTagged(error, "InsufficientRole") &&
      retryUnlessSignedOut(failures, error),
  });

export const useCreateInvitation = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: { readonly email: string; readonly role: Role }) =>
      callApi((client) =>
        client.invitations.create({
          params: { organizationId },
          payload: input,
        })
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: invitationsKey(organizationId),
      });
    },
  });
};

export const useRevokeInvitation = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (invitationId: InvitationId) =>
      callApi((client) =>
        client.invitations.revoke({ params: { invitationId, organizationId } })
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: invitationsKey(organizationId),
      });
    },
  });
};

/**
 * Resends a pending invitation by revoking it and issuing a fresh link to
 * the same email and role.
 */
export const useResendInvitation = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: {
      readonly email: string;
      readonly invitationId: InvitationId;
      readonly role: Role;
    }) => {
      await callApi((client) =>
        client.invitations.revoke({
          params: { invitationId: input.invitationId, organizationId },
        })
      );

      return callApi((client) =>
        client.invitations.create({
          params: { organizationId },
          payload: { email: input.email, role: input.role },
        })
      );
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: invitationsKey(organizationId),
      });
    },
  });
};

export const useInvitationPreview = (token: string | undefined) =>
  useQuery({
    enabled: Boolean(token && token.length > 0),
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.invitations.preview({ query: { token: token ?? "" } }),
        signal
      ),
    queryKey: ["invitations", "preview", token ?? ""] as const,
    retry: (failures, error) =>
      !Predicate.isTagged(error, "InvitationNotFound") &&
      retryUnlessSignedOut(failures, error),
  });

export const useAcceptInvitation = () =>
  useMutation({
    mutationFn: (token: string) =>
      callApi((client) => client.invitations.accept({ payload: { token } })),
  });
