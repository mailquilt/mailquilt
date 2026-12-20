import { LinkButton } from "@cloudflare/kumo";
import type {
  Organization,
  ProviderConnection,
  ProviderConnectionId,
} from "@repo/domain";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { isApiErrorTag } from "../api-errors.ts";
import { loadingFirstTime } from "../api.ts";
import { useAddSendingDomain } from "../domains/domains-api.ts";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { hasOrgRole } from "../organizations/roles.ts";
import {
  ConnectionForm,
  connectionFailureMessage,
} from "./connection-form.tsx";
import { sesSetupSessionFailure } from "./provider-assistants.tsx";
import type { DiscoveredSendingDomain } from "./provider-assistants.tsx";
import {
  useCreateConnection,
  useProviderConnections,
  useUpdateConnection,
} from "./providers-api.ts";

interface AutoAddDomainPayload {
  readonly dkimSelectors: readonly [string, ...string[]];
  readonly domain: string;
  returnPath?: string;
}

const SENDER_DESCRIPTION = {
  mailgun:
    "Who email sent through this connection is from. It must use your Mailgun sending domain.",
  mailtrap:
    "Who email sent through this connection is from. It must use a verified sending domain in your Mailtrap account.",
  postmark:
    "Who email sent through this connection is from. It must use a sender signature or domain verified in Postmark.",
  sendgrid:
    "Who email sent through this connection is from. It must use an authenticated domain or verified sender in SendGrid.",
  ses: "Who email sent through this connection is from. It must be an address or domain verified in SES.",
  smtp: "Who email sent through this connection is from. Your provider must allow this address.",
} as const;

const SENDER_EXAMPLE = { email: "news@example.com", name: "Acme News" };

const FormPage = ({
  children,
  description,
  title,
}: {
  children: React.ReactNode;
  description: string;
  title: string;
}) => (
  <PageFrame>
    <div className="mq-capped">
      <PageHeader
        crumbs={[{ href: "/providers", label: "Providers" }]}
        description={description}
        title={title}
      />
    </div>
    {children}
  </PageFrame>
);

const senderDescription = (provider: keyof typeof SENDER_DESCRIPTION) =>
  SENDER_DESCRIPTION[provider];

const AdminOnlyConnectionState = ({ description }: { description: string }) => (
  <div className="mq-capped">
    <TableRegion label="Provider connection">
      <EmptyState
        actions={
          <LinkButton href="/providers" variant="primary">
            Go to Providers
          </LinkButton>
        }
        description={description}
        title="Admin access required"
      />
    </TableRegion>
  </div>
);

/**
 * Connects an SMTP server or an SES account, then opens its test email on
 * Providers.
 */
export const ConnectPage = ({
  organization,
}: {
  organization: Organization;
}) => {
  const create = useCreateConnection(organization.id);
  const addDomain = useAddSendingDomain(organization.id);
  const toasts = useConfirmationToast();
  const navigate = useNavigate();

  const [discoveredDomain, setDiscoveredDomain] =
    useState<DiscoveredSendingDomain>();

  const [autoAddDomain, setAutoAddDomain] = useState(true);

  if (!hasOrgRole(organization.role, "admin")) {
    return (
      <FormPage
        description="Only an organization owner or admin can connect a provider."
        title="Connect a provider"
      >
        <AdminOnlyConnectionState description="Ask an organization admin or owner to connect a sending provider for this organization." />
      </FormPage>
    );
  }

  return (
    <FormPage
      description="Verify credentials, import domain settings automatically when available, and send a test email."
      title="Connect a provider"
    >
      <ConnectionForm
        autoAddDomain={autoAddDomain}
        busy={create.isPending || addDomain.isPending}
        busyLabel="Connecting…"
        cancelHref="/providers"
        chooseProvider
        discoveredDomain={discoveredDomain}
        failureMessage={(provider, authMode) =>
          connectionFailureMessage(create.error, provider, authMode)
        }
        onAutoAddDomainChange={setAutoAddDomain}
        onDiscoveredDomain={setDiscoveredDomain}
        onProviderChange={() => {
          setDiscoveredDomain(undefined);

          if (!create.isPending) {
            create.reset();
          }
        }}
        onSesSessionChange={() => {
          if (!create.isPending) {
            create.reset();
          }
        }}
        organizationId={organization.id}
        senderDescription={senderDescription}
        senderExample={SENDER_EXAMPLE}
        sendingRate
        onSubmit={(connection, { clearSetupSession }) =>
          create.mutate(connection, {
            onError: (error) => {
              if (
                connection.provider === "ses" &&
                connection.setupSessionId !== undefined &&
                sesSetupSessionFailure(error) !== undefined
              ) {
                clearSetupSession(connection.setupSessionId);
              }
            },
            onSuccess: (created) => {
              const finish = () =>
                navigate({
                  search: { connected: created.id },
                  to: "/providers",
                });

              const fromDomain = created.from.email
                .slice(created.from.email.lastIndexOf("@") + 1)
                .toLowerCase();

              if (
                discoveredDomain !== undefined &&
                autoAddDomain &&
                discoveredDomain.domain === fromDomain
              ) {
                const payload: AutoAddDomainPayload = {
                  dkimSelectors: discoveredDomain.dkimSelectors,
                  domain: discoveredDomain.domain,
                };

                if (discoveredDomain.returnPath !== null) {
                  payload.returnPath = discoveredDomain.returnPath;
                }

                addDomain.mutate(payload, {
                  onError: (error) => {
                    if (!isApiErrorTag(error, "SendingDomainAlreadyExists")) {
                      toasts.add({
                        description: `${created.name} was connected, but ${discoveredDomain.domain} couldn’t be added to Domains automatically. Add it from the Domains page.`,
                        title: "Domain not added",
                      });
                    }

                    finish();
                  },
                  onSuccess: () => finish(),
                });

                return;
              }

              finish();
            },
          })
        }
        submitLabel="Connect"
      />
    </FormPage>
  );
};

const editDescription = (connection: ProviderConnection | undefined) => {
  if (connection?.provider === "ses") {
    return connection.ses.authMode === "iam-role"
      ? "Change this connection’s display name, sender, configuration set, or sending rate."
      : "Changing the Region asks for the access key again.";
  }

  if (connection?.provider === "mailgun") {
    return "Changing the region or sending domain asks for the Mailgun API key again.";
  }

  if (connection?.provider === "mailtrap") {
    return "Changing the sending stream asks for the Mailtrap API token again.";
  }

  if (connection?.provider === "postmark") {
    return "Changing the Message Stream ID asks for the Postmark Server API token again.";
  }

  if (connection?.provider === "sendgrid") {
    return "Change this connection’s display name, sender, sending rate, or rotate its SendGrid API key.";
  }

  return connection?.signsIn === true
    ? "Changing the host, port or encryption asks for the username and password again."
    : "Change where and how this connection sends.";
};

/** Changes a connection's settings, then opens its test email on Providers. */
export const EditPage = ({
  organization,
  providerConnectionId,
}: {
  organization: Organization;
  providerConnectionId: ProviderConnectionId;
}) => {
  const canManage = hasOrgRole(organization.role, "admin");

  const connections = useProviderConnections(organization.id, {
    enabled: canManage,
  });

  const update = useUpdateConnection(organization.id, providerConnectionId);
  const navigate = useNavigate();

  if (!canManage) {
    return (
      <FormPage
        description="Only an organization owner or admin can edit a provider connection."
        title="Edit connection"
      >
        <AdminOnlyConnectionState description="Ask an organization admin or owner to change provider settings for this organization." />
      </FormPage>
    );
  }

  if (loadingFirstTime(connections)) {
    return <PageAreaLoading label="Loading the connection" />;
  }

  const connection = connections.data?.find(
    (candidate) => candidate.id === providerConnectionId
  );

  const body = () => {
    if (connections.data === undefined) {
      return (
        <div className="mq-capped">
          <TableRegion label="Connection">
            <LoadFailed
              onRetry={() => connections.refetch()}
              retrying={connections.isFetching}
              title="The connection didn’t load"
            />
          </TableRegion>
        </div>
      );
    }

    if (connection === undefined) {
      return (
        <div className="mq-capped">
          <TableRegion label="Connection">
            <EmptyState
              actions={
                <LinkButton href="/providers" variant="primary">
                  Go to Providers
                </LinkButton>
              }
              description={`${organization.name} has no such connection. Someone may have deleted it.`}
              title="This connection isn’t here"
            />
          </TableRegion>
        </div>
      );
    }

    return (
      <ConnectionForm
        busy={update.isPending}
        key={providerConnectionId}
        busyLabel="Saving…"
        connection={connection}
        cancelHref="/providers"
        failureMessage={(provider, authMode) =>
          connectionFailureMessage(update.error, provider, authMode)
        }
        senderDescription={senderDescription}
        senderExample={SENDER_EXAMPLE}
        sendingRate
        onSubmit={(changes) =>
          update.mutate(changes, {
            onSuccess: (saved) => {
              navigate({ search: { saved: saved.id }, to: "/providers" });
            },
          })
        }
        submitLabel="Save changes"
      />
    );
  };

  return (
    <FormPage
      description={editDescription(connection)}
      title={
        connection === undefined ? "Edit connection" : `Edit ${connection.name}`
      }
    >
      {body()}
    </FormPage>
  );
};
