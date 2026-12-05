import { LinkButton } from "@cloudflare/kumo";
import type {
  Organization,
  ProviderConnection,
  ProviderConnectionId,
} from "@repo/domain";
import { useNavigate } from "@tanstack/react-router";
import { Predicate } from "effect";

import { loadingFirstTime } from "../api.ts";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { hasOrgRole } from "../organizations/roles.ts";
import {
  ConnectionForm,
  connectionFailureMessage,
} from "./connection-form.tsx";
import {
  useCreateConnection,
  useProviderConnections,
  useUpdateConnection,
} from "./providers-api.ts";

const SENDER_DESCRIPTION = {
  cloudflare:
    "Who email sent through this connection is from. Its domain must be set up for Email Sending in Cloudflare.",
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

const saveFailureMessage = (
  failure: Error | null,
  provider: Parameters<typeof connectionFailureMessage>[1]
) => {
  if (failure !== null && Predicate.isTagged(failure, "InsufficientRole")) {
    return "Only an organization owner or admin can manage provider connections.";
  }

  return connectionFailureMessage(failure, provider);
};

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
 * Connects an SMTP server, an SES account or a Cloudflare Email account, then opens its test email on
 * Providers.
 */
export const ConnectPage = ({
  organization,
}: {
  organization: Organization;
}) => {
  const create = useCreateConnection(organization.id);
  const navigate = useNavigate();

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
      description="You’ll send yourself a test email next, to check it works."
      title="Connect a provider"
    >
      <ConnectionForm
        busy={create.isPending}
        busyLabel="Connecting…"
        cancelHref="/providers"
        chooseProvider
        failureMessage={(provider) =>
          saveFailureMessage(create.error, provider)
        }
        onProviderChange={() => {
          if (!create.isPending) {
            create.reset();
          }
        }}
        senderDescription={senderDescription}
        senderExample={SENDER_EXAMPLE}
        sendingRate
        onSubmit={(connection) =>
          create.mutate(connection, {
            onSuccess: (created) => {
              navigate({
                search: { connected: created.id },
                to: "/providers",
              });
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
    return "Changing the Region asks for the access key again.";
  }

  if (connection?.provider === "cloudflare") {
    return "Changing the account ID asks for the API token again.";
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
        failureMessage={(provider) =>
          saveFailureMessage(update.error, provider)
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
