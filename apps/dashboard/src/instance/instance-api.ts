import type {
  EmailAddress,
  InstanceOrganization,
  InstanceSettings,
  InstanceStatus,
  OrganizationId,
  PersonName,
  Sender,
  SignUpPolicy,
  SmtpCredentials,
  SmtpServer,
} from "@repo/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Predicate, Redacted } from "effect";

import { callApi, retryUnlessSignedOut } from "../api.ts";
import {
  authClient,
  refreshSession,
  turnstileFetchOptions,
} from "../auth/auth-client.ts";

const STATUS_KEY = ["instance"] as const;

const SETTINGS_KEY = ["instance", "settings"] as const;

const UPDATE_KEY = ["instance", "update"] as const;

const INSTANCE_ORGS_KEY = ["instance", "organizations"] as const;

/** Whether first-run setup has run, and who may sign up. Anyone may ask. */
export const useInstanceStatus = () =>
  useQuery({
    retry: 1,
    queryFn: ({ signal }) =>
      callApi((client) => client.instance.status(), signal),
    queryKey: STATUS_KEY,
  });

/** The first account, which runs the install. */
export interface InstanceAdminAccount {
  readonly name: typeof PersonName.Type;
  readonly email: typeof EmailAddress.Type;
  readonly password: string;
  readonly turnstileToken?: string | null | undefined;
}

const signInAfterSetUp = async (account: InstanceAdminAccount) => {
  try {
    const { error } = await authClient.signIn.email({
      email: account.email,
      fetchOptions: turnstileFetchOptions(account.turnstileToken ?? null),
      password: account.password,
    });

    if (error) {
      return "set up" as const;
    }

    // WARNING: a session store read as signed-out before setup keeps that answer until it refetches, and signed-in pages would send the new admin back to sign in.
    const refreshed = await refreshSession();

    if (!refreshed.ok || !refreshed.hasSession) {
      return "set up" as const;
    }

    return "signed in" as const;
  } catch {
    return "set up" as const;
  }
};

/**
 * First-run setup: makes the instance admin, then signs them in. Resolves
 * with whether the sign-in worked, its failure included, since the account
 * exists either way; setup itself failing, such as with `SetupClosed`,
 * rejects.
 */
export const useSetUpInstance = () =>
  useMutation({
    mutationFn: async (account: InstanceAdminAccount) => {
      await callApi((client) =>
        client.instance.setUp({
          payload: {
            email: account.email,
            name: account.name,
            password: Redacted.make(account.password),
          },
        })
      );

      return signInAfterSetUp(account);
    },
  });

/**
 * Records in the cached status that setup has run, after cancelling any
 * status request still on its way, whose older answer would undo it. Signed-out pages send
 * people to setup until it says so, so it changes only once the person has
 * left the setup page, or setup sends them to sign in.
 */
export const useMarkSetUp = () => {
  const queryClient = useQueryClient();

  return async () => {
    await queryClient.cancelQueries({ queryKey: STATUS_KEY });
    queryClient.setQueryData<InstanceStatus>(STATUS_KEY, (cached) =>
      cached === undefined ? cached : { ...cached, setUp: true }
    );
  };
};

/** The install's settings. Only the instance admin gets them. */
export const useInstanceSettings = () =>
  useQuery({
    queryFn: ({ signal }) =>
      callApi((client) => client.instance.settings(), signal),
    queryKey: SETTINGS_KEY,
    retry: (failures, error) =>
      !Predicate.isTagged(error, "InstanceAdminRequired") &&
      retryUnlessSignedOut(failures, error),
  });

const useSaveSettings = () => {
  const queryClient = useQueryClient();

  return (settings: InstanceSettings) => {
    queryClient.setQueryData(SETTINGS_KEY, settings);
    queryClient.setQueryData<InstanceStatus>(STATUS_KEY, (cached) =>
      cached === undefined ? cached : { ...cached, signUp: settings.signUp }
    );
  };
};

/** Sets who may sign up. */
export const useUpdateSignUp = () => {
  const save = useSaveSettings();

  return useMutation({
    mutationFn: (signUp: SignUpPolicy) =>
      callApi((client) =>
        client.instance.updateSignUp({ payload: { signUp } })
      ),
    onSuccess: save,
  });
};

/**
 * Saves the System Mailer. Credentials left out keep the saved ones; `null`
 * removes them.
 */
export const useUpdateSystemMailer = () => {
  const save = useSaveSettings();

  return useMutation({
    mutationFn: (mailer: {
      readonly from: typeof Sender.Type;
      readonly smtp: typeof SmtpServer.Type;
      readonly credentials?: typeof SmtpCredentials.Type | null;
    }) =>
      callApi((client) =>
        client.instance.updateSystemMailer({ payload: mailer })
      ),
    onSuccess: save,
  });
};

/** Checks whether a newer Mailquilt release is available (instance admin only). */
export const useUpdateCheck = (enabled: boolean) =>
  useQuery({
    enabled,
    queryFn: ({ signal }) =>
      callApi((client) => client.instance.update(), signal),
    queryKey: UPDATE_KEY,
    retry: false,
    staleTime: 5 * 60_000,
  });

/** Lists every Organization on this install (instance admin only). */
export const useInstanceOrganizations = () =>
  useQuery({
    queryFn: ({ signal }) =>
      callApi((client) => client.instance.listOrganizations(), signal),
    queryKey: INSTANCE_ORGS_KEY,
    retry: (failures, error) =>
      !Predicate.isTagged(error, "InstanceAdminRequired") &&
      retryUnlessSignedOut(failures, error),
  });

const useKeepInstanceOrganization = () => {
  const queryClient = useQueryClient();

  return (updated: InstanceOrganization) => {
    queryClient.setQueryData<readonly InstanceOrganization[]>(
      INSTANCE_ORGS_KEY,
      (organizations = []) =>
        organizations.map((org) => (org.id === updated.id ? updated : org))
    );
    void queryClient.invalidateQueries({
      predicate: (query) =>
        query.queryKey.length === 2 && query.queryKey[0] === "organizations",
    });
  };
};

/** Suspends sending for an Organization (instance admin only). */
export const useSuspendOrganization = () => {
  const keep = useKeepInstanceOrganization();

  return useMutation({
    mutationFn: (input: {
      readonly organizationId: OrganizationId;
      readonly reason: string;
    }) =>
      callApi((client) =>
        client.instance.suspendOrganization({
          params: { organizationId: input.organizationId },
          payload: { reason: input.reason },
        })
      ),
    onSuccess: keep,
  });
};

/** Lifts suspension on an Organization (instance admin only). */
export const useUnsuspendOrganization = () => {
  const keep = useKeepInstanceOrganization();

  return useMutation({
    mutationFn: (organizationId: OrganizationId) =>
      callApi((client) =>
        client.instance.unsuspendOrganization({ params: { organizationId } })
      ),
    onSuccess: keep,
  });
};
