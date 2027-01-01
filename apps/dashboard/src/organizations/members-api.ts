import type {
  InvitationId,
  Member,
  MemberId,
  Organization,
  OrganizationId,
  PendingInvitation,
  Role,
} from "@repo/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Effect, Redacted } from "effect";
import { useContext } from "react";

import { isApiErrorTag } from "../api-errors.ts";
import { callApi, updateQueryData } from "../api.ts";
import { refreshSession } from "../auth/auth-client.ts";
import { useAccount } from "../layout/session-gates.tsx";
import {
  OrganizationsContext,
  organizationsQueryKey,
} from "./organizations.tsx";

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

const membersKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "members"] as const;

const invitationsKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "invitations"] as const;

export const useMembers = (
  organizationId: OrganizationId,
  options?: {
    readonly enabled?: boolean;
    readonly refetchOnWindowFocus?: boolean;
    readonly retryWhenFailed?: boolean;
    readonly staleTime?: number;
  }
) => {
  const baseOptions = {
    enabled: options?.enabled ?? true,
    queryFn: ({ signal }: { readonly signal: AbortSignal }) =>
      callApi(
        (client) => client.members.list({ params: { organizationId } }),
        signal
      ),
    queryKey: membersKey(organizationId),
    refetchOnWindowFocus: options?.refetchOnWindowFocus ?? true,
    staleTime: options?.staleTime,
  };

  return useQuery(
    options?.retryWhenFailed === false
      ? { ...baseOptions, retry: false }
      : baseOptions
  );
};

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
  const organizationsState = useContext(OrganizationsContext);
  const account = useAccount();

  return useMutation({
    mutationFn: (memberId: MemberId) =>
      callApi((client) =>
        client.members
          .remove({ params: { memberId, organizationId } })
          .pipe(Effect.catchTag("MemberNotFound", () => Effect.void))
      ),
    onSuccess: async (_data, memberId) => {
      const members = queryClient.getQueryData<readonly Member[]>(
        membersKey(organizationId)
      );

      const affectsSelf = isSignedInMember(members, memberId, account.email);

      void queryClient.invalidateQueries({
        queryKey: membersKey(organizationId),
      });

      if (affectsSelf) {
        organizationsState?.suppressFallback(organizationId);

        const orgQueryKey = organizationsQueryKey(account.id);

        const currentList =
          queryClient.getQueryData<readonly Organization[]>(orgQueryKey) ?? [];

        if (organizationsState?.active?.id === organizationId) {
          const next = currentList.find(
            (organization) => organization.id !== organizationId
          );

          if (next) {
            organizationsState.choose(next.id);
          } else {
            organizationsState.clearChoice();
          }
        }

        await updateQueryData<readonly Organization[]>(
          queryClient,
          orgQueryKey,
          (organizations = []) =>
            organizations.filter(
              (organization) => organization.id !== organizationId
            )
        );
        void queryClient.invalidateQueries({
          queryKey: orgQueryKey,
        });
      }
    },
  });
};

export const useLeaveOrganization = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();
  const organizationsState = useContext(OrganizationsContext);
  const account = useAccount();

  return useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.members
          .leave({ params: { organizationId } })
          .pipe(Effect.catchTag("OrganizationNotFound", () => Effect.void))
      ),
    onSuccess: async () => {
      organizationsState?.suppressFallback(organizationId);

      const orgQueryKey = organizationsQueryKey(account.id);

      const currentList =
        queryClient.getQueryData<readonly Organization[]>(orgQueryKey) ?? [];

      if (organizationsState?.active?.id === organizationId) {
        const next = currentList.find(
          (organization) => organization.id !== organizationId
        );

        if (next) {
          organizationsState.choose(next.id);
        } else {
          organizationsState.clearChoice();
        }
      }

      await updateQueryData<readonly Organization[]>(
        queryClient,
        orgQueryKey,
        (organizations = []) =>
          organizations.filter(
            (organization) => organization.id !== organizationId
          )
      );

      void queryClient.invalidateQueries({
        queryKey: orgQueryKey,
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
        client.invitations
          .revoke({ params: { invitationId, organizationId } })
          .pipe(Effect.catchTag("InvitationNotFound", () => Effect.void))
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
  });

const pendingInvitationsKey = (accountId: string) =>
  ["invitations", "pending", accountId] as const;

export const useAcceptInvitation = () =>
  useMutation({
    mutationFn: (token: string) =>
      callApi((client) => client.invitations.accept({ payload: { token } })),
  });

export const useAcceptInvitationWithNewAccount = () =>
  useMutation({
    mutationFn: async (input: {
      readonly name: string;
      readonly password: string;
      readonly token: string;
      readonly turnstileToken?: string | null | undefined;
    }) => {
      const organization = await callApi((client) =>
        client.invitations.acceptNewAccount({
          payload:
            input.turnstileToken && input.turnstileToken.length > 0
              ? {
                  captchaToken: input.turnstileToken,
                  name: input.name,
                  password: Redacted.make(input.password),
                  token: input.token,
                }
              : {
                  name: input.name,
                  password: Redacted.make(input.password),
                  token: input.token,
                },
        })
      );

      const refreshed = await refreshSession();

      return {
        organization,
        signedIn: refreshed.ok && refreshed.hasSession,
        userId: refreshed.userId,
      };
    },
  });

export const usePendingInvitations = () => {
  const account = useAccount();

  return useQuery({
    queryFn: ({ signal }) =>
      callApi((client) => client.invitations.listPending(), signal),
    queryKey: pendingInvitationsKey(account.id),
  });
};

export const useAcceptPendingInvitation = () => {
  const queryClient = useQueryClient();
  const account = useAccount();

  return useMutation({
    mutationFn: (invitationId: InvitationId) =>
      callApi((client) =>
        client.invitations.acceptPending({ params: { invitationId } })
      ),
    onError: (error) => {
      if (isApiErrorTag(error, "InvitationNotFound")) {
        void queryClient.invalidateQueries({
          queryKey: pendingInvitationsKey(account.id),
        });
      }
    },
    onSuccess: async (joined, invitationId) => {
      await Promise.all([
        updateQueryData<readonly Organization[]>(
          queryClient,
          organizationsQueryKey(account.id),
          (organizations = []) =>
            organizations.some((org) => org.id === joined.id)
              ? organizations.map((org) =>
                  org.id === joined.id ? joined : org
                )
              : [...organizations, joined]
        ),
        updateQueryData<readonly PendingInvitation[]>(
          queryClient,
          pendingInvitationsKey(account.id),
          (invitations = []) =>
            invitations.filter((invitation) => invitation.id !== invitationId)
        ),
      ]);
      void queryClient.invalidateQueries({
        queryKey: organizationsQueryKey(account.id),
      });
      void queryClient.invalidateQueries({
        queryKey: pendingInvitationsKey(account.id),
      });
    },
  });
};
