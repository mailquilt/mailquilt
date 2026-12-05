import type {
  InvitationId,
  Member,
  MemberId,
  OrganizationId,
  Role,
} from "@repo/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Predicate } from "effect";

import { callApi, retryUnlessSignedOut } from "../api.ts";
import { useAccount } from "../layout/session-gates.tsx";
import { organizationsQueryKey } from "./organizations.tsx";

const isSignedInMember = (
  members: readonly Member[] | undefined,
  memberId: MemberId,
  accountEmail: string
) => {
  const target = members?.find((member) => member.id === memberId);

  return (
    target !== undefined &&
    target.email.toLowerCase() === accountEmail.toLowerCase()
  );
};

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
  const account = useAccount();

  return useMutation({
    mutationFn: (input: { readonly memberId: MemberId; readonly role: Role }) =>
      callApi((client) =>
        client.members.updateRole({
          params: { memberId: input.memberId, organizationId },
          payload: { role: input.role },
        })
      ),
    onSuccess: (_data, input) => {
      const members = queryClient.getQueryData<readonly Member[]>(
        membersKey(organizationId)
      );

      const affectsSelf = isSignedInMember(
        members,
        input.memberId,
        account.email
      );

      void queryClient.invalidateQueries({
        queryKey: membersKey(organizationId),
      });

      if (affectsSelf) {
        void queryClient.invalidateQueries({
          queryKey: organizationsQueryKey(account.id),
        });
      }
    },
  });
};

export const useRemoveMember = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();
  const account = useAccount();

  return useMutation({
    mutationFn: (memberId: MemberId) =>
      callApi((client) =>
        client.members.remove({ params: { memberId, organizationId } })
      ),
    onSuccess: (_data, memberId) => {
      const members = queryClient.getQueryData<readonly Member[]>(
        membersKey(organizationId)
      );

      const affectsSelf = isSignedInMember(members, memberId, account.email);

      void queryClient.invalidateQueries({
        queryKey: membersKey(organizationId),
      });

      if (affectsSelf) {
        void queryClient.invalidateQueries({
          queryKey: organizationsQueryKey(account.id),
        });
      }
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
 * Atomically replaces a pending invitation with a fresh link to the same
 * email and role. If recent sign-in is required or the request fails, the
 * existing pending invitation remains intact.
 */
export const useResendInvitation = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (invitationId: InvitationId) =>
      callApi((client) =>
        client.invitations.resend({
          params: { invitationId, organizationId },
        })
      ),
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
