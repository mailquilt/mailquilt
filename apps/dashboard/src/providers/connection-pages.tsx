import { Banner, LinkButton } from "@cloudflare/kumo";
import { hasRole } from "@repo/domain";
import type {
  Organization,
  ProviderConnection,
  ProviderConnectionId,
} from "@repo/domain";
import { useNavigate } from "@tanstack/react-router";
import { useContext, useState } from "react";

import { isApiErrorTag } from "../api-errors.ts";
import { loadingFirstTime } from "../api.ts";
import { useAddSendingDomain } from "../domains/domains-api.ts";
import { useT } from "../i18n/i18n-context.tsx";
import { ArrowSquareOutIcon } from "../icons/icons.tsx";
import {
  systemMailerPayloadFrom,
  useInstanceSettings,
  useInstanceStatus,
  useUpdateSystemMailer,
} from "../instance/instance-api.ts";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { AccountContext } from "../layout/session-gates.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import {
  clearProviderDraft,
  ConnectionForm,
  connectionFailureMessage,
  isAccountEmailEligible,
} from "./connection-form.tsx";
import type { ConnectionFormResult } from "./connection-form.tsx";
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
  lettermint:
    "Who email sent through this connection is from. It must use a sending domain verified in Lettermint.",
  mailgun:
    "Who email sent through this connection is from. It must use your Mailgun sending domain.",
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
}) => {
  const t = useT("settings");

  return (
    <PageFrame>
      <div className="mq-capped">
        <PageHeader
          crumbs={[{ href: "/providers", label: t("providersPageTitle") }]}
          description={
            <>
              {description}{" "}
              <a
                className="inline-flex min-h-6 items-center gap-1 font-medium text-kumo-strong underline underline-offset-2 hover:text-kumo-default focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
                href="https://mailquilt.com/docs/providers"
                rel="noopener noreferrer"
                target="_blank"
              >
                {t("domainsReadGuide")}
                <ArrowSquareOutIcon
                  aria-hidden="true"
                  className="size-3.5 shrink-0"
                />
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </>
          }
          title={title}
        />
      </div>
      {children}
    </PageFrame>
  );
};

const senderDescription = (provider: keyof typeof SENDER_DESCRIPTION) =>
  SENDER_DESCRIPTION[provider];

type PendingWebhook =
  | {
      readonly autoAttempted: boolean;
      readonly connection: ProviderConnection;
      readonly mode: "created";
    }
  | {
      readonly connection: ProviderConnection;
      readonly mode: "saved";
      readonly targetChanged: boolean;
    };

const hasMissingApiWebhook = (connection: ProviderConnection) => {
  if (connection.provider === "mailgun") {
    return !connection.mailgun.webhookConfigured;
  }

  if (connection.provider === "postmark") {
    return !connection.postmark.webhookConfigured;
  }

  if (connection.provider === "sendgrid") {
    return !connection.sendgrid.webhookConfigured;
  }

  if (connection.provider === "lettermint") {
    return !connection.lettermint.webhookConfigured;
  }

  return false;
};

const didWebhookTargetChange = (
  previous: ProviderConnection,
  changes: ConnectionFormResult
) => {
  if (previous.provider === "mailgun" && changes.provider === "mailgun") {
    return (
      changes.mailgun.region !== previous.mailgun.region ||
      changes.mailgun.domain !== previous.mailgun.domain
    );
  }

  if (previous.provider === "postmark" && changes.provider === "postmark") {
    return changes.postmark.messageStream !== previous.postmark.messageStream;
  }

  if (previous.provider === "lettermint" && changes.provider === "lettermint") {
    return (
      changes.lettermint.transactionalRoute !==
        previous.lettermint.transactionalRoute ||
      (changes.lettermint.broadcastRoute ?? "") !==
        (previous.lettermint.broadcastRoute ?? "") ||
      (changes.lettermint.sandboxRoute ?? "") !==
        (previous.lettermint.sandboxRoute ?? "")
    );
  }

  return false;
};

const focusOnMount = (element: HTMLElement | null) => element?.focus();

const pendingWebhookCopy = (pending: PendingWebhook) => {
  if (pending.mode === "created") {
    return pending.autoAttempted
      ? {
          description: `${pending.connection.name} is connected, but automatic webhook registration didn’t complete. Bounces and spam complaints aren’t tracked yet, and sample-first sending stays off until you set up webhooks.`,
          title: "Automatic webhook setup didn’t finish",
        }
      : {
          description: `${pending.connection.name} is connected without bounce and complaint webhooks. Bounces and spam complaints aren’t tracked yet, and sample-first sending stays off until you set up webhooks.`,
          title: "Webhook tracking isn’t set up yet",
        };
  }

  return pending.targetChanged
    ? {
        description: `Saved ${pending.connection.name}. Changing the target reset webhook registration, so bounces and spam complaints aren’t tracked yet and sample-first sending stays off until you set up webhooks again.`,
        title: "Webhook registration was reset",
      }
    : {
        description: `Saved ${pending.connection.name}, but bounce and complaint webhooks aren’t configured yet. Bounces and spam complaints aren’t tracked yet, and sample-first sending stays off until you set up webhooks.`,
        title: "Webhook tracking isn’t set up yet",
      };
};

const WebhookPendingNotice = ({ pending }: { pending: PendingWebhook }) => {
  const copy = pendingWebhookCopy(pending);

  return (
    <div
      className="mq-capped flex flex-col gap-5 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
      ref={focusOnMount}
      tabIndex={-1}
    >
      <Banner
        description={copy.description}
        role="alert"
        title={copy.title}
        variant="alert"
      />
      <div className="flex flex-wrap items-center gap-3">
        <LinkButton
          href={`/providers/${pending.connection.id}/bounces`}
          variant="primary"
        >
          Set up bounce tracking
        </LinkButton>
        <LinkButton href="/providers" variant="secondary">
          Back to Providers
        </LinkButton>
      </div>
    </div>
  );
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
 * Connects a Provider Connection, then opens its test email on Providers.
 */
export const ConnectPage = ({
  organization,
}: {
  organization: Organization;
}) => {
  const canManage = hasRole(organization.role, "admin");
  const t = useT("settings");
  const account = useContext(AccountContext);
  const canCheckInstance = canManage && account?.instanceAdmin === true;
  const instanceStatus = useInstanceStatus({ enabled: canCheckInstance });

  const canCheckSystemMailer =
    canCheckInstance && instanceStatus.data?.hosted === false;

  const instanceSettings = useInstanceSettings({
    enabled: canCheckSystemMailer,
  });

  const updateSystemMailer = useUpdateSystemMailer();

  const offerAccountEmails =
    canCheckSystemMailer && instanceSettings.data?.systemMailer === null;

  const create = useCreateConnection(organization.id);
  const addDomain = useAddSendingDomain(organization.id);
  const toasts = useConfirmationToast();
  const navigate = useNavigate();

  const [discoveredDomain, setDiscoveredDomain] =
    useState<DiscoveredSendingDomain>();

  const [autoAddDomain, setAutoAddDomain] = useState(true);
  const [pendingWebhook, setPendingWebhook] = useState<PendingWebhook>();

  if (!canManage) {
    return (
      <FormPage
        description="Only an organization owner or admin can connect a provider."
        title={t("providersConnectPageTitle")}
      >
        <AdminOnlyConnectionState description="Ask an organization admin or owner to connect a sending provider for this organization." />
      </FormPage>
    );
  }

  if (pendingWebhook !== undefined) {
    return (
      <FormPage
        description="Finish setting up bounce and complaint webhooks before sending Campaigns."
        title={`${pendingWebhook.connection.name} connected`}
      >
        <WebhookPendingNotice pending={pendingWebhook} />
      </FormPage>
    );
  }

  return (
    <FormPage
      description={t("providersConnectPageDescription")}
      title={t("providersConnectPageTitle")}
    >
      <ConnectionForm
        autoAddDomain={autoAddDomain}
        busy={
          create.isPending ||
          addDomain.isPending ||
          updateSystemMailer.isPending
        }
        busyLabel={t("providersConnectBusy")}
        cancelHref="/providers"
        chooseProvider
        discoveredDomain={discoveredDomain}
        failure={create.error}
        failureMessage={(provider, authMode) =>
          connectionFailureMessage(create.error, provider, authMode)
        }
        offerAccountEmails={offerAccountEmails}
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
        onSubmit={(connection, { clearSetupSession, saveAsAccountEmails }) =>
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
              clearProviderDraft(organization.id);

              const autoAttempted =
                (connection.provider === "mailgun" ||
                  connection.provider === "postmark" ||
                  connection.provider === "sendgrid") &&
                connection.autoConfigureWebhook !== false;

              const finish = () => {
                if (hasMissingApiWebhook(created)) {
                  setPendingWebhook({
                    autoAttempted,
                    connection: created,
                    mode: "created",
                  });

                  return;
                }

                navigate({
                  search: { connected: created.id },
                  to: "/providers",
                });
              };

              const finishAndMaybeAddDomain = () => {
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
                    onSuccess: (added) => {
                      toasts.add({
                        action: {
                          label: "View domain",
                          onClick: () =>
                            navigate({
                              params: { sendingDomainId: added.id },
                              to: "/domains/$sendingDomainId",
                            }),
                        },
                        description: `${added.domain} was added with ${added.dkimSelectors.length} discovered DKIM ${added.dkimSelectors.length === 1 ? "selector" : "selectors"}.`,
                        title: "Domain added",
                      });
                      finish();
                    },
                  });

                  return;
                }

                finish();
              };

              const eligibleForAccountEmails =
                saveAsAccountEmails && isAccountEmailEligible(connection);

              if (eligibleForAccountEmails) {
                updateSystemMailer.mutate(systemMailerPayloadFrom(connection), {
                  onError: () => {
                    toasts.add({
                      title:
                        "Provider connected, but Account emails couldn’t be saved. Configure it in Instance settings.",
                      tone: "warning",
                    });
                    finishAndMaybeAddDomain();
                  },
                  onSuccess: () => {
                    toasts.add({ title: "Saved Account emails too" });
                    finishAndMaybeAddDomain();
                  },
                });

                return;
              }

              finishAndMaybeAddDomain();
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
    return "Changing the region or sending domain asks for the Mailgun API key again and resets webhook registration.";
  }

  if (connection?.provider === "postmark") {
    return "Changing the Message Stream ID asks for the Postmark Server API token again and resets webhook registration.";
  }

  if (connection?.provider === "sendgrid") {
    return "Change this connection’s display name, sender, sending rate, or rotate its SendGrid API key.";
  }

  if (connection?.provider === "lettermint") {
    return "Changing the Transactional, Broadcast, or Sandbox route asks for the Lettermint API token again and resets webhook registration.";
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
  const canManage = hasRole(organization.role, "admin");
  const t = useT("settings");
  const tCommon = useT("common");

  const connections = useProviderConnections(organization.id, {
    enabled: canManage,
  });

  const update = useUpdateConnection(organization.id, providerConnectionId);
  const navigate = useNavigate();
  const [pendingWebhook, setPendingWebhook] = useState<PendingWebhook>();

  if (!canManage) {
    return (
      <FormPage
        description="Only an organization owner or admin can edit a provider connection."
        title={t("providersEditPageTitle")}
      >
        <AdminOnlyConnectionState description="Ask an organization admin or owner to change provider settings for this organization." />
      </FormPage>
    );
  }

  if (pendingWebhook !== undefined) {
    return (
      <FormPage
        description="Finish setting up bounce and complaint webhooks before sending Campaigns."
        title={`Saved ${pendingWebhook.connection.name}`}
      >
        <WebhookPendingNotice pending={pendingWebhook} />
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
                  {t("providersGoToProviders")}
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
        busyLabel={t("orgSaving")}
        connection={connection}
        cancelHref="/providers"
        failure={update.error}
        failureMessage={(provider, authMode) =>
          connectionFailureMessage(update.error, provider, authMode)
        }
        organizationId={organization.id}
        senderDescription={senderDescription}
        senderExample={SENDER_EXAMPLE}
        sendingRate
        onSubmit={(changes) => {
          const targetChanged = didWebhookTargetChange(connection, changes);

          update.mutate(changes, {
            onSuccess: (saved) => {
              if (hasMissingApiWebhook(saved)) {
                setPendingWebhook({
                  connection: saved,
                  mode: "saved",
                  targetChanged,
                });

                return;
              }

              navigate({ search: { saved: saved.id }, to: "/providers" });
            },
          });
        }}
        submitLabel={tCommon("saveChanges")}
      />
    );
  };

  return (
    <FormPage
      description={editDescription(connection)}
      title={
        connection === undefined
          ? t("providersEditPageTitle")
          : t("providersEditConnectionTitle", { name: connection.name })
      }
    >
      {body()}
    </FormPage>
  );
};
