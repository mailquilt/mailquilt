import { Button, DropdownMenu, LinkButton } from "@cloudflare/kumo";
import type {
  Organization,
  ProviderConnection,
  ProviderConnectionId,
  SmtpSecurity,
} from "@repo/domain";
import { Link } from "@tanstack/react-router";
import {
  createColumnHelper,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { useEffect, useRef, useState } from "react";

import { matchApiError, recentSignInMessage } from "../api-errors.ts";
import { loadingFirstTime } from "../api.ts";
import { DataTable } from "../audience/data-table.tsx";
import type { StackedArea } from "../audience/data-table.tsx";
import { formatCount, formatDay } from "../audience/format.ts";
import { SquareChip } from "../brand/quilt-block.tsx";
import {
  DotsThreeIcon,
  EnvelopeBlockIcon,
  EnvelopeSimpleIcon,
  LightningIcon,
  LockSimpleIcon,
  LockSimpleOpenIcon,
  MegaphoneIcon,
  PaperPlaneTiltIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrashIcon,
} from "../icons/icons.tsx";
import { useDialog } from "../layout/action-dialog.tsx";
import { Breakable } from "../layout/breakable.tsx";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { TablePage } from "../layout/table-page.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast, useProblemToast } from "../layout/toast.tsx";
import { hasOrgRole } from "../organizations/roles.ts";
import { DeleteConnectionDialog } from "./delete-connection-dialog.tsx";
import {
  useMakeCampaignDefault,
  useMakeTransactionalDefault,
  useProviderConnections,
} from "./providers-api.ts";
import { TestEmailDialog } from "./test-email-dialog.tsx";

const ENCRYPTION_NAME: Record<SmtpSecurity, string> = {
  none: "Not encrypted",
  starttls: "STARTTLS",
  tls: "TLS",
};

const securityOf = (connection: ProviderConnection, signIn: string) => {
  if (connection.provider === "ses") {
    return connection.ses.authMode === "iam-role"
      ? "HTTPS, with an IAM role"
      : "HTTPS, with an access key";
  }

  if (connection.provider === "mailgun" || connection.provider === "sendgrid") {
    return "HTTPS, with an API key";
  }

  if (connection.provider === "postmark") {
    return "HTTPS, with a Server API token";
  }

  return `${ENCRYPTION_NAME[connection.smtp.security]}, ${signIn}`;
};

const focusOnMount = (element: HTMLElement | null) => element?.focus();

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

  return false;
};

const introFor = (
  connection: ProviderConnection,
  justConnected?: ProviderConnectionId,
  justSaved?: ProviderConnectionId
) => {
  if (connection.id === justConnected) {
    return hasMissingApiWebhook(connection)
      ? `${connection.name} is connected, but bounce and complaint webhooks aren’t set up yet. Send yourself a test to check it works, then finish setup in Bounces and complaints.`
      : `${connection.name} is connected. Send yourself a test to check it works.`;
  }

  if (connection.id === justSaved) {
    return hasMissingApiWebhook(connection)
      ? `Saved ${connection.name}, but bounce and complaint webhooks aren’t set up yet. Send yourself a test to check it still works, then finish setup in Bounces and complaints.`
      : `Saved ${connection.name}. Send yourself a test to check it still works.`;
  }
};

const ConnectButton = () => (
  <LinkButton href="/providers/new" icon={PlusIcon} variant="primary">
    Connect a provider
  </LinkButton>
);

const PROVIDER_NAME: Record<ProviderConnection["provider"], string> = {
  mailgun: "Mailgun",
  postmark: "Postmark",
  sendgrid: "SendGrid",
  ses: "Amazon SES",
  smtp: "SMTP server",
};

const rateOf = (connection: ProviderConnection) => {
  if (connection.emailsPerMinute !== null) {
    return `${formatCount(connection.emailsPerMinute)} emails a minute`;
  }

  return connection.provider === "ses"
    ? "Your SES account’s limit"
    : "No limit";
};

const sendsThrough = (connection: ProviderConnection) => {
  if (connection.provider === "ses") {
    return `Amazon SES, ${connection.ses.region}`;
  }

  if (connection.provider === "mailgun") {
    return `Mailgun ${connection.mailgun.region.toUpperCase()}, ${connection.mailgun.domain}`;
  }

  if (connection.provider === "postmark") {
    return `Postmark, ${connection.postmark.messageStream}`;
  }

  if (connection.provider === "sendgrid") {
    return "SendGrid (api.sendgrid.com)";
  }

  return `${connection.smtp.host}:${connection.smtp.port}`;
};

const makeDefaultProblem = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t reach its server. Check your connection, then try again.",
    overrides: {
      InsufficientRole:
        "Only an organization owner or admin can change the default provider.",
      ProviderConnectionNotFound:
        "It no longer exists. Someone may have deleted it.",
      RecentSignInRequired: recentSignInMessage(
        "Changing the default provider"
      ),
    },
  });

const features = tableFeatures({});

// WARNING: TanStack renders each cell as a component, so new columns remount every row's open dialog; rows carry what the actions need and COLUMNS stays module-level.
interface ConnectionRow {
  readonly canMakeCampaignDefault: boolean;
  readonly canMakeTransactionalDefault: boolean;
  readonly connection: ProviderConnection;
  readonly defaultTo: string;
  readonly intro?: string;
  readonly onDeleted: (name: string) => void;
  readonly organization: Organization;
}

const ConnectionActions = ({
  canMakeCampaignDefault,
  canMakeTransactionalDefault,
  connection,
  defaultTo,
  intro,
  onDeleted,
  organization,
}: ConnectionRow) => {
  const deleting = useDialog();
  const menuButton = useRef<HTMLButtonElement>(null);
  const testButton = useRef<HTMLButtonElement>(null);

  const testing = useDialog(intro !== undefined);
  const [testIntro, setTestIntro] = useState(intro);
  const makeDefault = useMakeCampaignDefault(organization.id);
  const makeTransactionalDefault = useMakeTransactionalDefault(organization.id);
  const confirmations = useConfirmationToast();
  const canManage = hasOrgRole(organization.role, "admin");

  const problem = useProblemToast(
    `make-default-${connection.id}`,
    canMakeCampaignDefault && canManage
  );

  const transactionalProblem = useProblemToast(
    `make-transactional-default-${connection.id}`,
    canMakeTransactionalDefault && canManage
  );

  const makeItDefault = () => {
    if (makeDefault.isPending) {
      return;
    }

    makeDefault.mutate(connection.id, {
      onError: (error) =>
        problem.show({
          description: makeDefaultProblem(error),
          title: `${connection.name} isn’t the default yet`,
        }),
      onSuccess: () => {
        problem.clear();
        confirmations.add({
          title: `New Campaigns now start with ${connection.name}`,
        });
      },
    });
  };

  const makeItTransactionalDefault = () => {
    if (makeTransactionalDefault.isPending) {
      return;
    }

    makeTransactionalDefault.mutate(connection.id, {
      onError: (error) =>
        transactionalProblem.show({
          description: makeDefaultProblem(error),
          title: `${connection.name} isn’t the default for transactional emails yet`,
        }),
      onSuccess: () => {
        transactionalProblem.clear();
        confirmations.add({
          title: `Made ${connection.name} the default for transactional emails`,
        });
      },
    });
  };

  return (
    <>
      {canManage ? (
        <span className="flex items-center justify-end gap-2 max-sm:justify-start">
          <Button
            className="max-sm:h-9 max-sm:px-3"
            icon={PaperPlaneTiltIcon}
            onClick={() => {
              setTestIntro(undefined);
              testing.setOpen(true);
            }}
            ref={testButton}
            size="sm"
            variant="secondary"
          >
            Send test
            <span className="sr-only"> for {connection.name}</span>
          </Button>
          <DropdownMenu>
            <DropdownMenu.Trigger
              className="mq-press flex size-9 cursor-pointer items-center justify-center rounded-lg text-kumo-strong hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint"
              ref={menuButton}
              render={
                <button
                  aria-label={`More for ${connection.name}`}
                  type="button"
                />
              }
            >
              <DotsThreeIcon
                aria-hidden="true"
                className="size-5"
                weight="bold"
              />
            </DropdownMenu.Trigger>
            <DropdownMenu.Content align="end" className="min-w-64 rounded-xl">
              {canMakeCampaignDefault ? (
                <DropdownMenu.Item
                  disabled={makeDefault.isPending}
                  icon={MegaphoneIcon}
                  onClick={makeItDefault}
                >
                  Make default for new Campaigns
                </DropdownMenu.Item>
              ) : null}
              {canMakeTransactionalDefault ? (
                <DropdownMenu.Item
                  disabled={makeTransactionalDefault.isPending}
                  icon={LightningIcon}
                  onClick={makeItTransactionalDefault}
                >
                  Make default for Transactional
                </DropdownMenu.Item>
              ) : null}
              <DropdownMenu.Item
                href={`/providers/${connection.id}/bounces`}
                icon={EnvelopeBlockIcon}
              >
                Bounces and complaints
              </DropdownMenu.Item>
              <DropdownMenu.Item
                href={`/providers/${connection.id}/edit`}
                icon={PencilSimpleIcon}
              >
                Edit
              </DropdownMenu.Item>
              <DropdownMenu.Item
                icon={TrashIcon}
                onClick={() => deleting.setOpen(true)}
                variant="danger"
              >
                Delete
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu>
        </span>
      ) : null}
      <TestEmailDialog
        connection={connection}
        defaultTo={defaultTo}
        finalFocus={testButton}
        intro={testIntro}
        key={testing.key}
        onExited={testing.handleExited}
        onOpenChange={testing.handleOpenChange}
        open={testing.open}
        organization={organization}
      />
      <DeleteConnectionDialog
        connection={connection}
        finalFocus={menuButton}
        onDeleted={onDeleted}
        key={deleting.key}
        onExited={deleting.handleExited}
        onOpenChange={deleting.handleOpenChange}
        open={deleting.open}
        organization={organization}
      />
    </>
  );
};

const ConnectionBadges = ({
  connection,
}: {
  connection: ProviderConnection;
}) => {
  if (!connection.defaultForCampaigns && !connection.defaultForTransactional) {
    return null;
  }

  return (
    <span className="mt-1.5 mb-1 flex flex-wrap gap-1.5">
      {connection.defaultForCampaigns ? (
        <SquareChip tone="strong">Campaigns default</SquareChip>
      ) : null}
      {connection.defaultForTransactional ? (
        <SquareChip>Transactional default</SquareChip>
      ) : null}
    </span>
  );
};

const feedbackSummary = (connection: ProviderConnection) => {
  if (connection.provider === "ses") {
    return connection.ses.snsConfirmedAt === null
      ? {
          danger: false,
          label: "SNS confirmation not recorded",
          linkToBounces: true,
        }
      : {
          danger: false,
          label: "SNS confirmed",
          linkToBounces: false,
        };
  }

  if (
    connection.provider === "mailgun" ||
    connection.provider === "postmark" ||
    connection.provider === "sendgrid"
  ) {
    return hasMissingApiWebhook(connection)
      ? {
          danger: true,
          label: "Webhook not set up",
          linkToBounces: true,
        }
      : {
          danger: false,
          label: "Webhook configured",
          linkToBounces: false,
        };
  }

  const mailbox = connection.bounceMailbox;

  if (mailbox !== null && mailbox.consecutiveFailures > 0) {
    return {
      danger: true,
      label: "Bounce mailbox check failing",
      linkToBounces: false,
    };
  }

  if (mailbox !== null && connection.webhookConfigured) {
    return {
      danger: false,
      label: "Bounce mailbox and webhook",
      linkToBounces: false,
    };
  }

  if (mailbox !== null) {
    return {
      danger: false,
      label: "Bounce mailbox",
      linkToBounces: false,
    };
  }

  if (connection.webhookConfigured) {
    return {
      danger: false,
      label: "Feedback webhook",
      linkToBounces: false,
    };
  }

  return null;
};

const FeedbackStatus = ({
  canManage,
  connection,
}: {
  canManage: boolean;
  connection: ProviderConnection;
}) => {
  const feedback = feedbackSummary(connection);

  if (feedback === null) {
    return null;
  }

  if (feedback.linkToBounces && canManage) {
    const tone = feedback.danger
      ? "font-medium text-kumo-danger"
      : "text-kumo-subtle hover:text-kumo-strong";

    return (
      <Link
        className={`inline-flex min-h-6 w-fit items-center rounded-sm text-sm underline decoration-current/40 underline-offset-4 hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus ${tone}`}
        params={{ providerConnectionId: connection.id }}
        to="/providers/$providerConnectionId/bounces"
      >
        {feedback.label}
        <span className="sr-only"> for {connection.name}</span>
      </Link>
    );
  }

  return (
    <span
      className={`block text-sm ${
        feedback.danger ? "text-kumo-danger" : "text-kumo-subtle"
      }`}
    >
      {feedback.label}
    </span>
  );
};

const helper = createColumnHelper<typeof features, ConnectionRow>();

const COLUMNS = helper.columns([
  helper.accessor((row) => row.connection.name, {
    cell: ({ row }) => {
      const { connection, organization } = row.original;
      const canManage = hasOrgRole(organization.role, "admin");

      return (
        <span className="flex items-center gap-3 py-2 max-sm:py-0">
          <span
            aria-hidden="true"
            className="flex size-8 shrink-0 items-center justify-center rounded-md bg-(--mq-block-ink) text-kumo-inverse max-sm:hidden"
          >
            <EnvelopeSimpleIcon className="size-4" />
          </span>
          <span className="min-w-0">
            <span className="block font-medium wrap-anywhere text-kumo-strong">
              {connection.name}
            </span>
            <ConnectionBadges connection={connection} />
            <span className="block text-sm text-kumo-subtle">
              {PROVIDER_NAME[connection.provider]}, connected{" "}
              <span className="whitespace-nowrap">
                {formatDay(connection.createdAt)}
              </span>
            </span>
            <FeedbackStatus canManage={canManage} connection={connection} />
          </span>
        </span>
      );
    },
    header: "Name",
    id: "name",
  }),
  helper.accessor((row) => row.connection.from, {
    cell: ({ getValue }) => {
      const from = getValue();

      return from.name === null ? (
        <span className="block py-2 text-base text-kumo-strong max-sm:py-0">
          <Breakable value={from.email} />
        </span>
      ) : (
        <span className="block py-2 max-sm:py-0">
          <span className="block text-base font-medium text-kumo-strong sm:font-normal">
            {from.name}
          </span>
          <span className="block text-sm text-kumo-subtle">
            <Breakable value={from.email} />
          </span>
        </span>
      );
    },
    header: "Sends as",
    id: "sendsAs",
  }),
  helper.accessor((row) => row.connection, {
    cell: ({ getValue }) => {
      const connection = getValue();

      return (
        <span className="block py-2">
          <span className="block">
            <Breakable value={sendsThrough(connection)} />
          </span>
          <span className="block text-sm text-kumo-subtle">
            {rateOf(connection)}
          </span>
        </span>
      );
    },
    header: "Server",
    id: "server",
  }),
  helper.accessor((row) => row.connection, {
    cell: ({ getValue }) => {
      const connection = getValue();

      const SecurityIcon =
        connection.provider === "smtp" && connection.smtp.security === "none"
          ? LockSimpleOpenIcon
          : LockSimpleIcon;

      const signIn =
        connection.provider === "smtp" && connection.signsIn
          ? "with sign-in"
          : "without sign-in";

      const security = securityOf(connection, signIn);

      return (
        <span className="inline-flex items-center gap-1.5">
          <SecurityIcon
            aria-hidden="true"
            className="size-3.5 shrink-0 text-kumo-subtle"
          />
          {security}
        </span>
      );
    },
    header: "Security",
    id: "security",
  }),
  helper.display({
    cell: ({ row }) => <ConnectionActions {...row.original} />,
    header: () => <span className="sr-only">Actions</span>,
    id: "actions",
  }),
]);

const COLUMN_CLASSES = {
  actions: "whitespace-nowrap sm:w-px",
  name: "sm:min-w-[14rem]",
  security: "whitespace-nowrap max-[90rem]:hidden",
  sendsAs: "text-kumo-default xl:min-w-48",
  server: "text-kumo-default max-xl:hidden xl:min-w-48",
};

const AREAS = {
  actions: "foot",
  name: "main",
  security: "hide",
  sendsAs: "sub",
  server: "hide",
} satisfies Record<string, StackedArea>;

const ConnectionsTable = ({ rows }: { rows: readonly ConnectionRow[] }) => {
  const table = useTable({
    columns: COLUMNS,
    data: rows,
    features,
    getRowId: (row) => row.connection.id,
  });

  return (
    <DataTable
      areas={AREAS}
      columnClassNames={COLUMN_CLASSES}
      label="Provider connections"
      table={table}
    />
  );
};

/**
 * The Organization's Provider Connections, in a bordered table like Contacts
 * and Lists: who each sends as, its server and security, Send test, and its
 * Edit, Bounces and complaints, and Delete actions across Amazon SES,
 * Mailgun, Postmark, SendGrid, and SMTP. A connection that was just
 * connected or saved opens its test by itself, as the next step.
 */
export const ProvidersPage = ({
  justConnected,
  justSaved,
  onNewsShown,
  organization,
  testEmailTo,
}: {
  justConnected?: ProviderConnectionId;
  justSaved?: ProviderConnectionId;
  /**
   * Called once the connections have drawn, with the news of one just
   * connected or saved shown in its card, so the URL can forget it.
   */
  onNewsShown?: () => void;
  organization: Organization;
  /** Where a test email goes unless the person changes it: their own address. */
  testEmailTo: string;
}) => {
  const connections = useProviderConnections(organization.id);
  const shown = connections.data !== undefined;

  useEffect(() => {
    if (shown) {
      onNewsShown?.();
    }
  }, [onNewsShown, shown]);

  const [lastDeleted, setLastDeleted] = useState<{
    readonly count: number;
    readonly name: string;
  }>();

  const deleted =
    lastDeleted === undefined ? null : (
      <p
        className="sr-only"
        key={lastDeleted.count}
        ref={focusOnMount}
        tabIndex={-1}
      >
        Deleted {lastDeleted.name}.
      </p>
    );

  const onDeleted = (name: string) =>
    setLastDeleted((last) => ({ count: (last?.count ?? 0) + 1, name }));

  if (loadingFirstTime(connections)) {
    return <PageAreaLoading label="Loading providers" />;
  }

  const connected = connections.data ?? [];
  const canManage = hasOrgRole(organization.role, "admin");

  const body = () => {
    if (connections.data === undefined) {
      return (
        <LoadFailed
          onRetry={() => connections.refetch()}
          retrying={connections.isFetching}
          title="Your providers didn’t load"
        />
      );
    }

    if (connected.length === 0) {
      return (
        <EmptyState
          actions={canManage ? <ConnectButton /> : undefined}
          description={
            canManage
              ? "Connect Amazon SES, Mailgun, Postmark, SendGrid, or the SMTP server you send with."
              : "Ask an organization admin or owner to connect Amazon SES, Mailgun, Postmark, SendGrid, or an SMTP provider."
          }
          title="No provider connected yet"
        />
      );
    }

    return (
      <ConnectionsTable
        rows={connected.map((connection) => ({
          canMakeCampaignDefault: !connection.defaultForCampaigns,
          canMakeTransactionalDefault: !connection.defaultForTransactional,
          connection,
          defaultTo: testEmailTo,
          intro: introFor(connection, justConnected, justSaved),
          onDeleted,
          organization,
        }))}
      />
    );
  };

  return (
    <TablePage
      actions={
        canManage && connected.length > 0 ? <ConnectButton /> : undefined
      }
      description={`${organization.name} sends through these, at your provider’s own price. Mailquilt never sends your email itself.`}
      title="Providers"
      titleDetail={
        connected.length === 0 ? undefined : `${connected.length} connected`
      }
    >
      {deleted}
      <TableRegion bordered label="Providers">
        {body()}
      </TableRegion>
    </TablePage>
  );
};
