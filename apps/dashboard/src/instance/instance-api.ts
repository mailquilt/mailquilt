import type {
  BillingAccountId,
  EmailAddress,
  InstanceBillingAccount,
  InstanceBillingAccountPage,
  InstanceBillingAccountStatusFilter,
  InstanceOrganization,
  InstanceSettings,
  InstanceStatus,
  LettermintCredentials,
  LettermintTarget,
  MailgunCredentials,
  MailgunTarget,
  OrganizationId,
  PersonName,
  PostmarkCredentials,
  PostmarkTarget,
  Sender,
  SendGridCredentials,
  SesCredentials,
  SignUpPolicy,
  SmtpCredentials,
  SmtpServer,
  SystemMailerSesAccount,
} from "@repo/domain";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Redacted } from "effect";

import { callApi, updateQueryData } from "../api.ts";
import {
  authClient,
  refreshSession,
  turnstileFetchOptions,
} from "../auth/auth-client.ts";
import { invalidateAllBillingQueries } from "../billing/billing-api.ts";
import type { ConnectionToSave } from "../providers/providers-api.ts";

const STATUS_KEY = ["instance"] as const;

const SETTINGS_KEY = ["instance", "settings"] as const;

const UPDATE_KEY = ["instance", "update"] as const;

const INSTANCE_ORGS_KEY = ["instance", "organizations"] as const;

const INSTANCE_BILLING_ACCOUNTS_KEY = ["instance", "billing-accounts"] as const;

/** Whether first-run setup has run, and who may sign up. Anyone may ask. */
export const useInstanceStatus = (options?: { readonly enabled?: boolean }) =>
  useQuery({
    enabled: options?.enabled ?? true,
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
  readonly telemetryEnabled?: boolean | undefined;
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
          payload:
            account.telemetryEnabled === undefined
              ? {
                  email: account.email,
                  name: account.name,
                  password: Redacted.make(account.password),
                }
              : {
                  email: account.email,
                  name: account.name,
                  password: Redacted.make(account.password),
                  telemetryEnabled: account.telemetryEnabled,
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

  return () =>
    updateQueryData<InstanceStatus>(queryClient, STATUS_KEY, (cached) =>
      cached === undefined ? cached : { ...cached, setUp: true }
    );
};

/** The install's settings. Only the instance admin gets them. */
export const useInstanceSettings = (options?: { readonly enabled?: boolean }) =>
  useQuery({
    enabled: options?.enabled ?? true,
    queryFn: ({ signal }) =>
      callApi((client) => client.instance.settings(), signal),
    queryKey: SETTINGS_KEY,
  });

const useSaveSettings = () => {
  const queryClient = useQueryClient();

  return async (settings: InstanceSettings) => {
    await Promise.all([
      updateQueryData(queryClient, SETTINGS_KEY, () => settings),
      updateQueryData<InstanceStatus>(queryClient, STATUS_KEY, (cached) =>
        cached === undefined
          ? cached
          : {
              ...cached,
              magicLinkEnabled: settings.systemMailer !== null,
              signUp: settings.signUp,
            }
      ),
    ]);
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

/** Enables or disables anonymous server-side usage telemetry. */
export const useUpdateTelemetry = () => {
  const save = useSaveSettings();

  return useMutation({
    mutationFn: (enabled: boolean) =>
      callApi((client) =>
        client.instance.updateTelemetry({ payload: { enabled } })
      ),
    onSuccess: save,
  });
};

/** System Mailer settings to save from the instance settings page. */
export type SystemMailerToSave =
  | {
      readonly provider: "smtp";
      readonly from: typeof Sender.Type;
      readonly smtp: typeof SmtpServer.Type;
      readonly credentials?: typeof SmtpCredentials.Type | null;
    }
  | {
      readonly provider: "ses";
      readonly from: typeof Sender.Type;
      readonly ses: typeof SystemMailerSesAccount.Type;
      readonly credentials?: typeof SesCredentials.Type;
    }
  | {
      readonly provider: "mailgun";
      readonly from: typeof Sender.Type;
      readonly mailgun: typeof MailgunTarget.Type;
      readonly credentials?: typeof MailgunCredentials.Type;
    }
  | {
      readonly provider: "postmark";
      readonly from: typeof Sender.Type;
      readonly postmark: typeof PostmarkTarget.Type;
      readonly credentials?: typeof PostmarkCredentials.Type;
    }
  | {
      readonly provider: "sendgrid";
      readonly from: typeof Sender.Type;
      readonly credentials?: typeof SendGridCredentials.Type;
    }
  | {
      readonly provider: "lettermint";
      readonly from: typeof Sender.Type;
      readonly lettermint: typeof LettermintTarget.Type;
      readonly credentials?: typeof LettermintCredentials.Type;
    };

/** Converts a provider connection payload into a System Mailer payload. */
export const systemMailerPayloadFrom = (result: ConnectionToSave) => {
  if (result.provider === "mailgun") {
    const mailgun = {
      domain: result.mailgun.domain,
      region: result.mailgun.region,
    };

    return (
      "credentials" in result && result.credentials !== undefined
        ? {
            credentials: result.credentials,
            from: result.from,
            mailgun,
            provider: "mailgun",
          }
        : { from: result.from, mailgun, provider: "mailgun" }
    ) satisfies SystemMailerToSave;
  }

  if (result.provider === "postmark") {
    const postmark = {
      messageStream: result.postmark.messageStream,
      streamType: result.postmark.streamType,
    };

    return (
      "credentials" in result && result.credentials !== undefined
        ? {
            credentials: result.credentials,
            from: result.from,
            postmark,
            provider: "postmark",
          }
        : { from: result.from, postmark, provider: "postmark" }
    ) satisfies SystemMailerToSave;
  }

  if (result.provider === "sendgrid") {
    return (
      "credentials" in result && result.credentials !== undefined
        ? {
            credentials: result.credentials,
            from: result.from,
            provider: "sendgrid",
          }
        : { from: result.from, provider: "sendgrid" }
    ) satisfies SystemMailerToSave;
  }

  if (result.provider === "lettermint") {
    const lettermint = {
      broadcastRoute: result.lettermint.broadcastRoute,
      sandboxRoute: result.lettermint.sandboxRoute,
      transactionalRoute: result.lettermint.transactionalRoute,
    };

    return (
      "credentials" in result && result.credentials !== undefined
        ? {
            credentials: result.credentials,
            from: result.from,
            lettermint,
            provider: "lettermint",
          }
        : { from: result.from, lettermint, provider: "lettermint" }
    ) satisfies SystemMailerToSave;
  }

  if (result.provider === "ses") {
    const ses = { region: result.ses.region };

    return (
      "credentials" in result && result.credentials !== undefined
        ? {
            credentials: result.credentials,
            from: result.from,
            provider: "ses",
            ses,
          }
        : { from: result.from, provider: "ses", ses }
    ) satisfies SystemMailerToSave;
  }

  return (
    result.credentials === undefined
      ? { from: result.from, provider: "smtp", smtp: result.smtp }
      : {
          credentials: result.credentials,
          from: result.from,
          provider: "smtp",
          smtp: result.smtp,
        }
  ) satisfies SystemMailerToSave;
};

/**
 * Saves the System Mailer. Credentials left out keep the saved ones; `null`
 * removes them for SMTP.
 */
export const useUpdateSystemMailer = () => {
  const save = useSaveSettings();

  return useMutation({
    mutationFn: (mailer: SystemMailerToSave) =>
      callApi((client) =>
        client.instance.updateSystemMailer({ payload: mailer })
      ),
    onSuccess: save,
  });
};

/** Sends a test email through the active System Mailer (instance admin only). */
export const useSendSystemMailerTestEmail = () =>
  useMutation({
    mutationFn: (to: string) =>
      callApi((client) =>
        client.instance.sendSystemMailerTestEmail({ payload: { to } })
      ),
  });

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
  });

const useKeepInstanceOrganization = () => {
  const queryClient = useQueryClient();

  return async (updated: InstanceOrganization) => {
    await updateQueryData<readonly InstanceOrganization[]>(
      queryClient,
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

/** Cursor and filter parameters for `GET /api/instance/billing-accounts`. */
export interface InstanceBillingAccountsFilter {
  readonly after?: BillingAccountId | undefined;
  readonly before?: BillingAccountId | undefined;
  readonly q?: string | undefined;
  readonly status?: InstanceBillingAccountStatusFilter | undefined;
}

interface BillingAccountsQueryParams {
  after?: BillingAccountId;
  before?: BillingAccountId;
  q?: string;
  status?: InstanceBillingAccountStatusFilter;
}

const buildBillingAccountsQuery = (filter: InstanceBillingAccountsFilter) => {
  const query: BillingAccountsQueryParams = {};

  if (filter.after !== undefined) {
    query.after = filter.after;
  }

  if (filter.before !== undefined) {
    query.before = filter.before;
  }

  if (filter.q !== undefined) {
    query.q = filter.q;
  }

  if (filter.status !== undefined) {
    query.status = filter.status;
  }

  return query;
};

/** Lists one cursor-paginated page of hosted Billing Accounts on this install (instance admin only). */
export const useInstanceBillingAccounts = (
  enabled: boolean,
  filter: InstanceBillingAccountsFilter = {}
) => {
  const query = buildBillingAccountsQuery(filter);

  return useQuery({
    enabled,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      callApi(
        (client) => client.instance.listBillingAccounts({ query }),
        signal
      ),
    queryKey: [...INSTANCE_BILLING_ACCOUNTS_KEY, query] as const,
  });
};

const useKeepInstanceBillingAccount = () => {
  const queryClient = useQueryClient();

  return async (updated: InstanceBillingAccount) => {
    await queryClient.cancelQueries({
      queryKey: INSTANCE_BILLING_ACCOUNTS_KEY,
    });
    queryClient.setQueriesData<InstanceBillingAccountPage>(
      { queryKey: INSTANCE_BILLING_ACCOUNTS_KEY },
      (page) =>
        page === undefined
          ? undefined
          : {
              ...page,
              accounts: page.accounts.map((account) =>
                account.id === updated.id ? updated : account
              ),
            }
    );
    await queryClient.invalidateQueries({
      queryKey: INSTANCE_BILLING_ACCOUNTS_KEY,
    });
    void invalidateAllBillingQueries(queryClient);
  };
};

/** Sets or clears comped `beta` status and optional monthly send cap (instance admin only). */
export const useSetBillingAccountBeta = () => {
  const keep = useKeepInstanceBillingAccount();

  return useMutation({
    mutationFn: (input: {
      readonly betaMonthlyLimit: number | null;
      readonly billingAccountId: BillingAccountId;
      readonly enabled: boolean;
    }) =>
      callApi((client) =>
        client.instance.setBillingAccountBeta({
          params: { billingAccountId: input.billingAccountId },
          payload: {
            betaMonthlyLimit: input.betaMonthlyLimit,
            enabled: input.enabled,
          },
        })
      ),
    onSuccess: keep,
  });
};

/** Toggles `high_volume_verified_at` (>10M/mo gate) on a Billing Account (instance admin only). */
export const useSetBillingAccountHighVolumeVerification = () => {
  const keep = useKeepInstanceBillingAccount();

  return useMutation({
    mutationFn: (input: {
      readonly billingAccountId: BillingAccountId;
      readonly verified: boolean;
    }) =>
      callApi((client) =>
        client.instance.setBillingAccountHighVolumeVerification({
          params: { billingAccountId: input.billingAccountId },
          payload: { verified: input.verified },
        })
      ),
    onSuccess: keep,
  });
};
