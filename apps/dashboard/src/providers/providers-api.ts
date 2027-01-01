import type {
  LettermintCredentials,
  MailgunCredentials,
  MailgunRegion,
  OrganizationId,
  PostmarkCredentials,
  PostmarkStreamType,
  ProviderConnection,
  ProviderConnectionId,
  ProviderSetupSessionId,
  Sender,
  SendGridCredentials,
  SesCredentials,
  SmtpBounceMailboxInput,
  SmtpBounceMailboxVerifyInput,
  SmtpCredentials,
  SmtpServer,
} from "@repo/domain";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Effect } from "effect";
import type { Redacted } from "effect";

import { callApi, retryUnlessSignedOut, updateQueryData } from "../api.ts";
import { invalidateSidebarCounts } from "../organizations/sidebar-counts-api.ts";

/** Where the Organization's Provider Connections are kept in the query cache. Creating an Organization seeds its key with an empty list. */
export const connectionsKey = (organizationId: OrganizationId) =>
  ["organizations", organizationId, "provider-connections"] as const;

interface SesAccessKeyAccountPayload {
  readonly authMode: "access-key";
  configurationSetName?: string | null;
  readonly region: string;
  tenantName?: string | null;
}

interface SesRoleAccountPayload {
  readonly authMode: "iam-role";
  configurationSetName?: string | null;
  readonly region: string;
  readonly roleArn: string;
  tenantName?: string | null;
}

interface MailgunAccountPayload {
  readonly domain: string;
  readonly region: MailgunRegion;
}

interface PostmarkAccountPayload {
  readonly messageStream: string;
  readonly streamType: PostmarkStreamType;
}

interface LettermintAccountPayload {
  readonly broadcastRoute: string | null;
  readonly sandboxRoute: string | null;
  readonly transactionalRoute: string;
}

interface ConnectionBasics {
  readonly name: string;
  readonly from: typeof Sender.Type;
  readonly emailsPerMinute: number | null;
}

interface SuppressionSyncPayload {
  readonly enabled: boolean;
  readonly includeUnsubscribes: boolean;
}

/**
 * A connection to save: its settings and credentials. Left out, the saved
 * credentials are kept; `null` removes an SMTP server's.
 */
export type ConnectionToSave =
  | (ConnectionBasics & {
      readonly provider: "smtp";
      readonly smtp: typeof SmtpServer.Type;
      readonly credentials?: typeof SmtpCredentials.Type | null;
    })
  | (ConnectionBasics & {
      readonly provider: "ses";
      readonly ses: SesAccessKeyAccountPayload;
      readonly credentials?: typeof SesCredentials.Type;
      readonly setupSessionId?: ProviderSetupSessionId;
      readonly suppressionSync?: SuppressionSyncPayload;
    })
  | (ConnectionBasics & {
      readonly provider: "ses";
      readonly ses: SesRoleAccountPayload;
      readonly setupSessionId?: ProviderSetupSessionId;
      readonly suppressionSync?: SuppressionSyncPayload;
    })
  | (ConnectionBasics & {
      readonly provider: "mailgun";
      readonly mailgun: MailgunAccountPayload;
      readonly credentials?: typeof MailgunCredentials.Type;
      readonly autoConfigureWebhook?: boolean;
      readonly suppressionSync?: SuppressionSyncPayload;
    })
  | (ConnectionBasics & {
      readonly provider: "postmark";
      readonly postmark: PostmarkAccountPayload;
      readonly credentials?: typeof PostmarkCredentials.Type;
      readonly autoConfigureWebhook?: boolean;
      readonly suppressionSync?: SuppressionSyncPayload;
    })
  | (ConnectionBasics & {
      readonly provider: "sendgrid";
      readonly credentials?: typeof SendGridCredentials.Type;
      readonly autoConfigureWebhook?: boolean;
      readonly suppressionSync?: SuppressionSyncPayload;
    })
  | (ConnectionBasics & {
      readonly provider: "lettermint";
      readonly lettermint: LettermintAccountPayload;
      readonly credentials?: typeof LettermintCredentials.Type;
      readonly webhookSecret?: Redacted.Redacted<string>;
    });

/**
 * Every Provider Connection in the Organization, oldest first. With
 * `retryWhenFailed: false`, a failure isn't retried.
 */
export const useProviderConnections = (
  organizationId: OrganizationId,
  {
    enabled = true,
    pollIntervalMs,
    refetchOnWindowFocus,
    retryWhenFailed = true,
    staleTime,
  }: {
    readonly enabled?: boolean;
    readonly pollIntervalMs?: number | false;
    readonly refetchOnWindowFocus?: boolean;
    readonly retryWhenFailed?: boolean;
    readonly staleTime?: number;
  } = {}
) =>
  useQuery({
    enabled,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.providerConnections.list({ params: { organizationId } }),
        signal
      ),
    queryKey: connectionsKey(organizationId),
    refetchInterval: (query) => {
      if (pollIntervalMs === undefined || pollIntervalMs === false) {
        return false;
      }

      if (
        query.state.error !== null &&
        !retryUnlessSignedOut(0, query.state.error)
      ) {
        return false;
      }

      if (
        typeof document !== "undefined" &&
        document.visibilityState !== "visible"
      ) {
        return false;
      }

      return pollIntervalMs;
    },
    refetchOnWindowFocus: refetchOnWindowFocus ?? true,
    retry: retryWhenFailed ? retryUnlessSignedOut : false,
    staleTime,
  });

// WARNING: write the change into the cached list first; a page navigated to next would otherwise draw the old list, then the new one.
const useChangeConnections = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();
  const queryKey = connectionsKey(organizationId);

  return async (
    change: (
      connections: readonly ProviderConnection[]
    ) => readonly ProviderConnection[]
  ) => {
    await updateQueryData<readonly ProviderConnection[]>(
      queryClient,
      queryKey,
      (cached) => (cached === undefined ? cached : change(cached))
    );

    void queryClient.invalidateQueries({ exact: true, queryKey });
  };
};

interface SesAccessKeyConnectionPayload {
  readonly credentials: typeof SesCredentials.Type;
  readonly emailsPerMinute: number | null;
  readonly from: typeof Sender.Type;
  readonly name: string;
  readonly provider: "ses";
  readonly ses: SesAccessKeyAccountPayload;
  setupSessionId?: ProviderSetupSessionId;
}

const withSuppressionSync = <T extends object>(
  payload: T,
  suppressionSync: SuppressionSyncPayload | undefined
) =>
  suppressionSync === undefined ? payload : { ...payload, suppressionSync };

const newSesConnectionPayload = (
  connection: Extract<ConnectionToSave, { readonly provider: "ses" }>
) => {
  if (connection.ses.authMode === "iam-role") {
    if (connection.setupSessionId === undefined) {
      return;
    }

    const ses: SesRoleAccountPayload = {
      authMode: "iam-role",
      region: connection.ses.region,
      roleArn: connection.ses.roleArn,
    };

    if (connection.ses.configurationSetName !== undefined) {
      ses.configurationSetName = connection.ses.configurationSetName;
    }

    if (connection.ses.tenantName !== undefined) {
      ses.tenantName = connection.ses.tenantName;
    }

    return withSuppressionSync(
      {
        emailsPerMinute: connection.emailsPerMinute,
        from: connection.from,
        name: connection.name,
        provider: "ses" as const,
        ses,
        setupSessionId: connection.setupSessionId,
      },
      connection.suppressionSync
    );
  }

  if (!("credentials" in connection) || connection.credentials === undefined) {
    return;
  }

  const payload: SesAccessKeyConnectionPayload = {
    credentials: connection.credentials,
    emailsPerMinute: connection.emailsPerMinute,
    from: connection.from,
    name: connection.name,
    provider: "ses",
    ses: connection.ses,
  };

  if (connection.setupSessionId !== undefined) {
    payload.setupSessionId = connection.setupSessionId;
  }

  return withSuppressionSync(payload, connection.suppressionSync);
};

// WARNING: SES always needs its access key, and a new SMTP server without a sign-in leaves `credentials` out rather than sending `null`, which create refuses.
const newConnectionPayload = (connection: ConnectionToSave) => {
  if (connection.provider === "ses") {
    return newSesConnectionPayload(connection);
  }

  if (connection.provider === "mailgun") {
    if (connection.credentials === undefined) {
      return;
    }

    const base = withSuppressionSync(
      {
        credentials: connection.credentials,
        emailsPerMinute: connection.emailsPerMinute,
        from: connection.from,
        mailgun: connection.mailgun,
        name: connection.name,
        provider: "mailgun" as const,
      },
      connection.suppressionSync
    );

    return connection.autoConfigureWebhook === undefined
      ? base
      : { ...base, autoConfigureWebhook: connection.autoConfigureWebhook };
  }

  if (connection.provider === "postmark") {
    if (connection.credentials === undefined) {
      return;
    }

    const base = withSuppressionSync(
      {
        credentials: connection.credentials,
        emailsPerMinute: connection.emailsPerMinute,
        from: connection.from,
        name: connection.name,
        postmark: connection.postmark,
        provider: "postmark" as const,
      },
      connection.suppressionSync
    );

    return connection.autoConfigureWebhook === undefined
      ? base
      : { ...base, autoConfigureWebhook: connection.autoConfigureWebhook };
  }

  if (connection.provider === "sendgrid") {
    if (connection.credentials === undefined) {
      return;
    }

    const base = withSuppressionSync(
      {
        credentials: connection.credentials,
        emailsPerMinute: connection.emailsPerMinute,
        from: connection.from,
        name: connection.name,
        provider: "sendgrid" as const,
      },
      connection.suppressionSync
    );

    return connection.autoConfigureWebhook === undefined
      ? base
      : { ...base, autoConfigureWebhook: connection.autoConfigureWebhook };
  }

  if (connection.provider === "lettermint") {
    if (connection.credentials === undefined) {
      return;
    }

    const base = {
      credentials: connection.credentials,
      emailsPerMinute: connection.emailsPerMinute,
      from: connection.from,
      lettermint: connection.lettermint,
      name: connection.name,
      provider: "lettermint" as const,
    };

    return connection.webhookSecret === undefined
      ? base
      : { ...base, webhookSecret: connection.webhookSecret };
  }

  const { credentials, ...settings } = connection;

  return credentials === undefined || credentials === null
    ? settings
    : { ...settings, credentials };
};

const updateConnectionPayload = (connection: ConnectionToSave) => {
  if (connection.provider === "mailgun") {
    const base = withSuppressionSync(
      {
        emailsPerMinute: connection.emailsPerMinute,
        from: connection.from,
        mailgun: connection.mailgun,
        name: connection.name,
        provider: "mailgun" as const,
      },
      connection.suppressionSync
    );

    return connection.credentials === undefined
      ? base
      : { ...base, credentials: connection.credentials };
  }

  if (connection.provider === "postmark") {
    const base = withSuppressionSync(
      {
        emailsPerMinute: connection.emailsPerMinute,
        from: connection.from,
        name: connection.name,
        postmark: connection.postmark,
        provider: "postmark" as const,
      },
      connection.suppressionSync
    );

    return connection.credentials === undefined
      ? base
      : { ...base, credentials: connection.credentials };
  }

  if (connection.provider === "sendgrid") {
    const base = withSuppressionSync(
      {
        emailsPerMinute: connection.emailsPerMinute,
        from: connection.from,
        name: connection.name,
        provider: "sendgrid" as const,
      },
      connection.suppressionSync
    );

    return connection.credentials === undefined
      ? base
      : { ...base, credentials: connection.credentials };
  }

  if (connection.provider === "lettermint") {
    const base = {
      emailsPerMinute: connection.emailsPerMinute,
      from: connection.from,
      lettermint: connection.lettermint,
      name: connection.name,
      provider: "lettermint" as const,
    };

    return connection.credentials === undefined
      ? base
      : { ...base, credentials: connection.credentials };
  }

  if (connection.provider !== "ses") {
    return connection;
  }

  if (connection.ses.authMode === "iam-role") {
    return withSuppressionSync(
      {
        emailsPerMinute: connection.emailsPerMinute,
        from: connection.from,
        name: connection.name,
        provider: "ses" as const,
        ses: connection.ses,
      },
      connection.suppressionSync
    );
  }

  const base = withSuppressionSync(
    {
      emailsPerMinute: connection.emailsPerMinute,
      from: connection.from,
      name: connection.name,
      provider: "ses" as const,
      ses: connection.ses,
    },
    connection.suppressionSync
  );

  return "credentials" in connection && connection.credentials !== undefined
    ? { ...base, credentials: connection.credentials }
    : base;
};

/** Connects an SMTP server or an SES account, with its credentials. */
export const useCreateConnection = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();
  const changeConnections = useChangeConnections(organizationId);

  return useMutation({
    mutationFn: (connection: ConnectionToSave) =>
      callApi((client) => {
        const payload = newConnectionPayload(connection);

        return payload === undefined
          ? Effect.die(new Error("A new connection needs its credentials"))
          : client.providerConnections.create({
              params: { organizationId },
              payload,
            });
      }),
    onSuccess: async (created) => {
      await changeConnections((connections) => [...connections, created]);
      invalidateSidebarCounts(queryClient, organizationId);
    },
  });
};

/**
 * Changes a connection. Credentials left out keep the saved ones; `null`
 * removes them.
 */
export const useUpdateConnection = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId
) => {
  const changeConnections = useChangeConnections(organizationId);

  return useMutation({
    mutationFn: (connection: ConnectionToSave) =>
      callApi((client) =>
        client.providerConnections.update({
          params: { organizationId, providerConnectionId },
          payload: updateConnectionPayload(connection),
        })
      ),
    onSuccess: (saved) =>
      changeConnections((connections) =>
        connections.map((connection) =>
          connection.id === saved.id ? saved : connection
        )
      ),
  });
};

/**
 * Deletes a connection and its saved sign-in. One someone else already
 * deleted counts as deleted.
 */
export const useDeleteConnection = (organizationId: OrganizationId) => {
  const queryClient = useQueryClient();
  const changeConnections = useChangeConnections(organizationId);

  return useMutation({
    mutationFn: (providerConnectionId: ProviderConnectionId) =>
      callApi((client) =>
        client.providerConnections
          .delete({ params: { organizationId, providerConnectionId } })
          .pipe(
            Effect.catchTag("ProviderConnectionNotFound", () => Effect.void)
          )
      ),
    onSuccess: async (_, deleted) => {
      await changeConnections((connections) =>
        connections.filter((connection) => connection.id !== deleted)
      );
      invalidateSidebarCounts(queryClient, organizationId);
    },
  });
};

/**
 * Makes a connection the one new Campaigns start with, and every other
 * not, in the cached list too.
 */
export const useMakeCampaignDefault = (organizationId: OrganizationId) => {
  const changeConnections = useChangeConnections(organizationId);

  return useMutation({
    mutationFn: (providerConnectionId: ProviderConnectionId) =>
      callApi((client) =>
        client.providerConnections.makeCampaignDefault({
          params: { organizationId, providerConnectionId },
        })
      ),
    onSuccess: (made) =>
      changeConnections((connections) =>
        connections.map((connection) => ({
          ...connection,
          defaultForCampaigns: connection.id === made.id,
        }))
      ),
  });
};

/**
 * Makes a connection the default for Transactional Messages, and every other
 * not, in the cached list too.
 */
export const useMakeTransactionalDefault = (organizationId: OrganizationId) => {
  const changeConnections = useChangeConnections(organizationId);

  return useMutation({
    mutationFn: (providerConnectionId: ProviderConnectionId) =>
      callApi((client) =>
        client.providerConnections.makeTransactionalDefault({
          params: { organizationId, providerConnectionId },
        })
      ),
    onSuccess: (made) =>
      changeConnections((connections) =>
        connections.map((connection) => ({
          ...connection,
          defaultForTransactional: connection.id === made.id,
        }))
      ),
  });
};

/** Candidate credentials to inspect before saving a Provider Connection. */
export type InspectConnectionInput =
  | {
      readonly credentials: typeof SesCredentials.Type;
      readonly provider: "ses";
      readonly ses: SesAccessKeyAccountPayload;
    }
  | {
      readonly provider: "ses";
      readonly ses: SesRoleAccountPayload;
      readonly setupSessionId: ProviderSetupSessionId;
    }
  | {
      readonly credentials: typeof MailgunCredentials.Type;
      readonly mailgun: {
        readonly domain?: string;
        readonly region: MailgunRegion;
      };
      readonly provider: "mailgun";
    }
  | {
      readonly credentials: typeof PostmarkCredentials.Type;
      readonly provider: "postmark";
    }
  | {
      readonly credentials: typeof SendGridCredentials.Type;
      readonly provider: "sendgrid";
    }
  | {
      readonly credentials: typeof LettermintCredentials.Type;
      readonly provider: "lettermint";
    }
  | {
      readonly credentials?: typeof SmtpCredentials.Type;
      readonly provider: "smtp";
      readonly smtp: typeof SmtpServer.Type;
    };

/** Inspects candidate Provider Connection credentials before saving. */
export const useInspectProviderConnection = (organizationId: OrganizationId) =>
  useMutation({
    mutationFn: (payload: InspectConnectionInput) =>
      callApi((client) =>
        client.providerConnections.inspect({
          params: { organizationId },
          payload,
        })
      ),
  });

/** Starts a guided 1-click AWS CloudFormation SES setup session. */
export const useCreateSesSetupSession = (organizationId: OrganizationId) =>
  useMutation({
    mutationFn: (payload: {
      readonly configurationSetName?: string;
      readonly domain?: string;
      readonly region: string;
    }) =>
      callApi((client) =>
        client.providerConnections.createSesSetupSession({
          params: { organizationId },
          payload,
        })
      ),
  });

const SETUP_SESSION_POLL_MS = 3000;

/** Polls a guided AWS SES setup session until SNS confirms its webhook subscription. */
export const useSesSetupSession = (
  organizationId: OrganizationId,
  setupSessionId: ProviderSetupSessionId | undefined,
  { poll = false }: { readonly poll?: boolean } = {}
) =>
  useQuery({
    enabled: setupSessionId !== undefined,
    queryFn: ({ signal }) =>
      setupSessionId === undefined
        ? Promise.reject(new Error("Missing setup session ID"))
        : callApi(
            (client) =>
              client.providerConnections.getSesSetupSession({
                params: { organizationId, setupSessionId },
              }),
            signal
          ),
    queryKey: [
      ...connectionsKey(organizationId),
      "ses-setup-session",
      setupSessionId ?? "",
    ],
    refetchInterval: (query) =>
      poll &&
      query.state.error === null &&
      query.state.data?.snsConfirmedAt === null
        ? SETUP_SESSION_POLL_MS
        : false,
    retry: false,
  });

/** Sends a test email through a connection. */
export const useSendTestEmail = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId
) =>
  useMutation({
    mutationFn: (to: string) =>
      callApi((client) =>
        client.providerConnections.sendTestEmail({
          params: { organizationId, providerConnectionId },
          payload: { to },
        })
      ),
  });

/** Starts a guided bounce-loop simulator preflight check for an Amazon SES connection. */
export const useRunSesBouncePreflight = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId
) => {
  const queryClient = useQueryClient();
  const changeConnections = useChangeConnections(organizationId);

  return useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.providerConnections.runSesBouncePreflight({
          params: { organizationId, providerConnectionId },
        })
      ),
    onError: () => {
      void queryClient.invalidateQueries({
        exact: true,
        queryKey: connectionsKey(organizationId),
      });
    },
    onSuccess: (result) =>
      changeConnections((connections) =>
        connections.map((connection) =>
          connection.id === result.connection.id
            ? result.connection
            : connection
        )
      ),
  });
};

/**
 * The URL an SES connection's SNS topic posts its bounces and complaints
 * to. It doesn't change, so it's asked for once per page. Only an SES
 * connection has one, so it waits (`enabled`) until the connection is known
 * to be one.
 */
export const useSesNotificationsUrl = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId,
  { enabled = true }: { readonly enabled?: boolean } = {}
) =>
  useQuery({
    enabled,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.providerConnections.sesNotificationsUrl({
            params: { organizationId, providerConnectionId },
          }),
        signal
      ),
    queryKey: [
      ...connectionsKey(organizationId),
      providerConnectionId,
      "ses-notifications-url",
    ],
    retry: retryUnlessSignedOut,
    staleTime: Number.POSITIVE_INFINITY,
  });

/** The permanent signed webhook URL for a Mailgun Provider Connection. */
export const useMailgunNotificationsUrl = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId,
  { enabled = true }: { readonly enabled?: boolean } = {}
) =>
  useQuery({
    enabled,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.providerConnections.mailgunNotificationsUrl({
            params: { organizationId, providerConnectionId },
          }),
        signal
      ),
    queryKey: [
      ...connectionsKey(organizationId),
      providerConnectionId,
      "mailgun-notifications-url",
    ],
    retry: retryUnlessSignedOut,
    staleTime: Number.POSITIVE_INFINITY,
  });

/** Automatically configures or repairs Mailgun bounce and complaint webhooks. */
export const useConfigureMailgunWebhooks = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.providerConnections.configureMailgunWebhooks({
          params: { organizationId, providerConnectionId },
        })
      ),
    onSuccess: (result) => {
      if (result.webhookConfigured) {
        void queryClient.invalidateQueries({
          exact: true,
          queryKey: connectionsKey(organizationId),
        });
      }
    },
  });
};

/** Manually saves a Mailgun HTTP webhook signing key for a send-only API key. */
export const useSaveMailgunSigningKey = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId
) => {
  const changeConnections = useChangeConnections(organizationId);

  return useMutation({
    mutationFn: (httpSigningKey: Redacted.Redacted<string>) =>
      callApi((client) =>
        client.providerConnections.saveMailgunSigningKey({
          params: { organizationId, providerConnectionId },
          payload: { httpSigningKey },
        })
      ),
    onSuccess: (saved) =>
      changeConnections((connections) =>
        connections.map((connection) =>
          connection.id === saved.id ? saved : connection
        )
      ),
  });
};

/** Creates a new Postmark Broadcast Message Stream using a Server API token. */
export const useCreatePostmarkBroadcastStream = (
  organizationId: OrganizationId
) =>
  useMutation({
    mutationFn: (payload: {
      readonly credentials: typeof PostmarkCredentials.Type;
      readonly id?: string;
      readonly name?: string;
    }) =>
      callApi((client) =>
        client.providerConnections.createPostmarkBroadcastStream({
          params: { organizationId },
          payload,
        })
      ),
  });

/** The permanent signed webhook URL for a Postmark Provider Connection. */
export const usePostmarkNotificationsUrl = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId,
  { enabled = true }: { readonly enabled?: boolean } = {}
) =>
  useQuery({
    enabled,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.providerConnections.postmarkNotificationsUrl({
            params: { organizationId, providerConnectionId },
          }),
        signal
      ),
    queryKey: [
      ...connectionsKey(organizationId),
      providerConnectionId,
      "postmark-notifications-url",
    ],
    retry: retryUnlessSignedOut,
    staleTime: Number.POSITIVE_INFINITY,
  });

/** Automatically configures or repairs Postmark bounce and spam complaint webhooks. */
export const useConfigurePostmarkWebhooks = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.providerConnections.configurePostmarkWebhooks({
          params: { organizationId, providerConnectionId },
        })
      ),
    onSuccess: (result) => {
      if (result.webhookConfigured) {
        void queryClient.invalidateQueries({
          exact: true,
          queryKey: connectionsKey(organizationId),
        });
      }
    },
  });
};

/** Manually saves a Postmark webhook secret header value. */
export const useSavePostmarkWebhookSecret = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId
) => {
  const changeConnections = useChangeConnections(organizationId);

  return useMutation({
    mutationFn: (webhookSecret: Redacted.Redacted<string>) =>
      callApi((client) =>
        client.providerConnections.savePostmarkWebhookSecret({
          params: { organizationId, providerConnectionId },
          payload: { webhookSecret },
        })
      ),
    onSuccess: (saved) =>
      changeConnections((connections) =>
        connections.map((connection) =>
          connection.id === saved.id ? saved : connection
        )
      ),
  });
};

/** The permanent signed Event Webhook URL for a SendGrid Provider Connection. */
export const useSendGridNotificationsUrl = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId,
  { enabled = true }: { readonly enabled?: boolean } = {}
) =>
  useQuery({
    enabled,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.providerConnections.sendGridNotificationsUrl({
            params: { organizationId, providerConnectionId },
          }),
        signal
      ),
    queryKey: [
      ...connectionsKey(organizationId),
      providerConnectionId,
      "sendgrid-notifications-url",
    ],
    retry: retryUnlessSignedOut,
    staleTime: Number.POSITIVE_INFINITY,
  });

/** Automatically configures or repairs a signed SendGrid Event Webhook. */
export const useConfigureSendGridWebhooks = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.providerConnections.configureSendGridWebhooks({
          params: { organizationId, providerConnectionId },
        })
      ),
    onSuccess: (result) => {
      if (result.webhookConfigured) {
        void queryClient.invalidateQueries({
          exact: true,
          queryKey: connectionsKey(organizationId),
        });
      }
    },
  });
};

/** Manually saves a SendGrid Event Webhook ECDSA verification key. */
export const useSaveSendGridPublicKey = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId
) => {
  const changeConnections = useChangeConnections(organizationId);

  return useMutation({
    mutationFn: (webhookPublicKey: Redacted.Redacted<string>) =>
      callApi((client) =>
        client.providerConnections.saveSendGridPublicKey({
          params: { organizationId, providerConnectionId },
          payload: { webhookPublicKey },
        })
      ),
    onSuccess: (saved) =>
      changeConnections((connections) =>
        connections.map((connection) =>
          connection.id === saved.id ? saved : connection
        )
      ),
  });
};

/** The permanent signed webhook URL for a Lettermint Provider Connection. */
export const useLettermintNotificationsUrl = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId,
  { enabled = true }: { readonly enabled?: boolean } = {}
) =>
  useQuery({
    enabled,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.providerConnections.lettermintNotificationsUrl({
            params: { organizationId, providerConnectionId },
          }),
        signal
      ),
    queryKey: [
      ...connectionsKey(organizationId),
      providerConnectionId,
      "lettermint-notifications-url",
    ],
    retry: retryUnlessSignedOut,
    staleTime: Number.POSITIVE_INFINITY,
  });

/** Saves or rotates the HMAC-SHA256 webhook signing secret for a Lettermint connection. */
export const useSaveLettermintWebhookSecret = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId
) => {
  const changeConnections = useChangeConnections(organizationId);

  return useMutation({
    mutationFn: (webhookSecret: Redacted.Redacted<string>) =>
      callApi((client) =>
        client.providerConnections.saveLettermintWebhookSecret({
          params: { organizationId, providerConnectionId },
          payload: { webhookSecret },
        })
      ),
    onSuccess: (saved) =>
      changeConnections((connections) =>
        connections.map((connection) =>
          connection.id === saved.id ? saved : connection
        )
      ),
  });
};

/** Removes the sealed webhook signing secret from a Lettermint connection. */
export const useRemoveLettermintWebhookSecret = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId
) => {
  const changeConnections = useChangeConnections(organizationId);

  return useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.providerConnections.removeLettermintWebhookSecret({
          params: { organizationId, providerConnectionId },
        })
      ),
    onSuccess: (saved) =>
      changeConnections((connections) =>
        connections.map((connection) =>
          connection.id === saved.id ? saved : connection
        )
      ),
  });
};

/** The permanent signed webhook URL for an SMTP Provider Connection. */
export const useSmtpNotificationsUrl = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId,
  { enabled = true }: { readonly enabled?: boolean } = {}
) =>
  useQuery({
    enabled,
    queryFn: ({ signal }) =>
      callApi(
        (client) =>
          client.providerConnections.smtpNotificationsUrl({
            params: { organizationId, providerConnectionId },
          }),
        signal
      ),
    queryKey: [
      ...connectionsKey(organizationId),
      providerConnectionId,
      "smtp-notifications-url",
    ],
    retry: retryUnlessSignedOut,
    staleTime: Number.POSITIVE_INFINITY,
  });

/** Saves or rotates the HMAC-SHA256 signing secret for an SMTP feedback webhook. */
export const useSaveSmtpWebhookSecret = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId
) => {
  const changeConnections = useChangeConnections(organizationId);

  return useMutation({
    mutationFn: (signingSecret: Redacted.Redacted<string>) =>
      callApi((client) =>
        client.providerConnections.saveSmtpWebhookSecret({
          params: { organizationId, providerConnectionId },
          payload: { signingSecret },
        })
      ),
    onSuccess: (saved) =>
      changeConnections((connections) =>
        connections.map((connection) =>
          connection.id === saved.id ? saved : connection
        )
      ),
  });
};

/** Removes the HMAC-SHA256 signing secret from an SMTP feedback webhook. */
export const useRemoveSmtpWebhookSecret = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId
) => {
  const changeConnections = useChangeConnections(organizationId);

  return useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.providerConnections.removeSmtpWebhookSecret({
          params: { organizationId, providerConnectionId },
        })
      ),
    onSuccess: (saved) =>
      changeConnections((connections) =>
        connections.map((connection) =>
          connection.id === saved.id ? saved : connection
        )
      ),
  });
};

/** Verifies IMAP connectivity for an SMTP bounce mailbox before saving. */
export const useVerifySmtpBounceMailbox = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId
) =>
  useMutation({
    mutationFn: (payload: typeof SmtpBounceMailboxVerifyInput.Type) =>
      callApi((client) =>
        client.providerConnections.verifySmtpBounceMailbox({
          params: { organizationId, providerConnectionId },
          payload,
        })
      ),
  });

/** Creates or updates an SMTP connection's IMAP bounce mailbox settings. */
export const useSaveSmtpBounceMailbox = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId
) => {
  const changeConnections = useChangeConnections(organizationId);

  return useMutation({
    mutationFn: (payload: typeof SmtpBounceMailboxInput.Type) =>
      callApi((client) =>
        client.providerConnections.saveSmtpBounceMailbox({
          params: { organizationId, providerConnectionId },
          payload,
        })
      ),
    onSuccess: (saved) =>
      changeConnections((connections) =>
        connections.map((connection) =>
          connection.id === saved.id ? saved : connection
        )
      ),
  });
};

/** Removes an SMTP connection's IMAP bounce mailbox and saved credentials. */
export const useRemoveSmtpBounceMailbox = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId
) => {
  const changeConnections = useChangeConnections(organizationId);

  return useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.providerConnections.removeSmtpBounceMailbox({
          params: { organizationId, providerConnectionId },
        })
      ),
    onSuccess: (saved) =>
      changeConnections((connections) =>
        connections.map((connection) =>
          connection.id === saved.id ? saved : connection
        )
      ),
  });
};

/** Triggers an immediate poll of an SMTP connection's IMAP bounce mailbox. */
export const usePollSmtpBounceMailbox = (
  organizationId: OrganizationId,
  providerConnectionId: ProviderConnectionId
) => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () =>
      callApi((client) =>
        client.providerConnections.pollSmtpBounceMailbox({
          params: { organizationId, providerConnectionId },
        })
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        exact: true,
        queryKey: connectionsKey(organizationId),
      });
    },
  });
};
