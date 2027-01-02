import { Button, DropdownMenu, LinkButton } from "@cloudflare/kumo";
import {
  checkMarketingTransactionalDomainOverlap,
  hasRole,
} from "@repo/domain";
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

import { isApiErrorTag, matchApiError } from "../api-errors.ts";
import { loadingFirstTime } from "../api.ts";
import { DataTable } from "../audience/data-table.tsx";
import type { StackedArea } from "../audience/data-table.tsx";
import { formatCount, formatDay } from "../audience/format.ts";
import { StepUpReauthDialog } from "../auth/step-up-dialog.tsx";
import { QuiltStatusBlock, SquareChip } from "../brand/quilt-block.tsx";
import { domainOf, separateSubdomainPhrase } from "../domains/dns-records.ts";
import { useT } from "../i18n/i18n-context.tsx";
import type { PlainMessageKey } from "../i18n/namespaces.ts";
import {
  ArrowSquareOutIcon,
  CheckIcon,
  CopyIcon,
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
  WarningIcon,
} from "../icons/icons.tsx";
import { useDialog } from "../layout/action-dialog.tsx";
import { Breakable } from "../layout/breakable.tsx";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { TablePage } from "../layout/table-page.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast, useProblemToast } from "../layout/toast.tsx";
import { DeleteConnectionDialog } from "./delete-connection-dialog.tsx";
import {
  useMakeCampaignDefault,
  useMakeTransactionalDefault,
  useProviderConnections,
} from "./providers-api.ts";
import { SesHealthAlertBanner } from "./ses-readiness.tsx";
import {
  buildSesProductionAccessTemplate,
  copySesRequestTemplate,
  isSesHealthDegraded,
  isSesSandboxConnection,
  sesAccountConsoleUrl,
  sesHealthSummary,
  sesTenantHealthySummary,
} from "./ses-sandbox.ts";
import {
  getTransactionalOnlySmtpPreset,
  isTransactionalOnlySmtpConnection,
} from "./smtp-presets.ts";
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

  if (connection.provider === "lettermint") {
    return "HTTPS, with an API token (EU)";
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

  if (connection.provider === "lettermint") {
    return !connection.lettermint.webhookConfigured;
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

const ConnectButton = () => {
  const t = useT("settings");

  return (
    <LinkButton href="/providers/new" icon={PlusIcon} variant="primary">
      {t("providersConnectAction")}
    </LinkButton>
  );
};

const ColumnHeaderLabel = ({
  messageKey,
}: {
  readonly messageKey: PlainMessageKey<"settings">;
}) => {
  const t = useT("settings");

  return <>{t(messageKey)}</>;
};

const ActionsHeaderLabel = () => {
  const t = useT("settings");

  return <span className="sr-only">{t("providersColActions")}</span>;
};

const PROVIDER_NAME: Record<ProviderConnection["provider"], string> = {
  lettermint: "Lettermint EU",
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

  if (connection.provider === "lettermint") {
    const routes = [connection.lettermint.transactionalRoute];

    if (connection.lettermint.broadcastRoute !== null) {
      routes.push(connection.lettermint.broadcastRoute);
    }

    return `Lettermint EU (${routes.join(" / ")})`;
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
  const stepUp = useDialog();
  const menuButton = useRef<HTMLButtonElement>(null);
  const testButton = useRef<HTMLButtonElement>(null);

  const pendingStepUpActionRef = useRef<"campaign" | "transactional" | null>(
    null
  );

  const testing = useDialog(intro !== undefined);
  const [testIntro, setTestIntro] = useState(intro);
  const makeDefault = useMakeCampaignDefault(organization.id);
  const makeTransactionalDefault = useMakeTransactionalDefault(organization.id);
  const confirmations = useConfirmationToast();
  const t = useT("settings");
  const tCommon = useT("common");
  const canManage = hasRole(organization.role, "admin");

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
      onError: (error) => {
        if (isApiErrorTag(error, "RecentSignInRequired")) {
          problem.clear();
          pendingStepUpActionRef.current = "campaign";
          stepUp.setOpen(true);

          return;
        }

        problem.show({
          description: makeDefaultProblem(error),
          title: `${connection.name} isn’t the default yet`,
        });
      },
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
      onError: (error) => {
        if (isApiErrorTag(error, "RecentSignInRequired")) {
          transactionalProblem.clear();
          pendingStepUpActionRef.current = "transactional";
          stepUp.setOpen(true);

          return;
        }

        transactionalProblem.show({
          description: makeDefaultProblem(error),
          title: `${connection.name} isn’t the default for transactional emails yet`,
        });
      },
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
            className="h-9 px-3"
            icon={PaperPlaneTiltIcon}
            onClick={() => {
              setTestIntro(undefined);
              testing.setOpen(true);
            }}
            ref={testButton}
            size="base"
            variant="secondary"
          >
            {t("providersSendTestAction")}
            <span className="sr-only"> for {connection.name}</span>
          </Button>
          <DropdownMenu>
            <DropdownMenu.Trigger
              className="mq-press flex size-9.5 cursor-pointer items-center justify-center rounded-lg text-kumo-strong hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint"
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
                  {t("providersMenuMakeCampaignDefault")}
                </DropdownMenu.Item>
              ) : null}
              {canMakeTransactionalDefault ? (
                <DropdownMenu.Item
                  disabled={makeTransactionalDefault.isPending}
                  icon={LightningIcon}
                  onClick={makeItTransactionalDefault}
                >
                  {t("providersMenuMakeTransactionalDefault")}
                </DropdownMenu.Item>
              ) : null}
              <DropdownMenu.Item
                href={`/providers/${connection.id}/bounces`}
                icon={EnvelopeBlockIcon}
              >
                {t("providersMenuBounces")}
              </DropdownMenu.Item>
              <DropdownMenu.Item
                href={`/providers/${connection.id}/edit`}
                icon={PencilSimpleIcon}
              >
                {tCommon("edit")}
              </DropdownMenu.Item>
              <DropdownMenu.Separator />
              <DropdownMenu.Item
                icon={TrashIcon}
                onClick={() => deleting.setOpen(true)}
                variant="danger"
              >
                {tCommon("delete")}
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
      <StepUpReauthDialog
        action="Changing the default provider"
        finalFocus={menuButton}
        key={stepUp.key}
        onConfirmed={() => {
          const action = pendingStepUpActionRef.current;
          pendingStepUpActionRef.current = null;

          if (action === "campaign") {
            makeItDefault();
          } else if (action === "transactional") {
            makeItTransactionalDefault();
          }
        }}
        onExited={() => {
          pendingStepUpActionRef.current = null;
          stepUp.handleExited();
        }}
        onOpenChange={stepUp.handleOpenChange}
        open={stepUp.open}
      />
    </>
  );
};

const isTransactionalOnlyCampaignConnection = (
  connection: ProviderConnection
) =>
  isTransactionalOnlySmtpConnection(connection) ||
  (connection.provider === "lettermint" &&
    connection.lettermint.broadcastRoute === null);

const ConnectionBadges = ({
  connection,
}: {
  connection: ProviderConnection;
}) => {
  const t = useT("settings");
  const transactionalOnly = isTransactionalOnlyCampaignConnection(connection);

  const sesTenantName =
    connection.provider === "ses" ? connection.ses.tenantName : null;

  if (
    !connection.defaultForCampaigns &&
    !connection.defaultForTransactional &&
    !transactionalOnly &&
    sesTenantName === null
  ) {
    return null;
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {connection.defaultForCampaigns && connection.defaultForTransactional ? (
        <SquareChip tone="strong">{t("providersBadgeDefault")}</SquareChip>
      ) : (
        <>
          {connection.defaultForCampaigns ? (
            <SquareChip tone="strong">
              {t("providersBadgeCampaignsDefault")}
            </SquareChip>
          ) : null}
          {connection.defaultForTransactional ? (
            <SquareChip>{t("providersBadgeTransactionalDefault")}</SquareChip>
          ) : null}
        </>
      )}
      {transactionalOnly ? (
        <SquareChip>{t("providersBadgeTransactionalOnly")}</SquareChip>
      ) : null}
      {sesTenantName === null ? null : (
        <SquareChip>Tenant: {sesTenantName}</SquareChip>
      )}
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
    connection.provider === "sendgrid" ||
    connection.provider === "lettermint"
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
      const canManage = hasRole(organization.role, "admin");

      const redundantProviderName =
        connection.provider === "ses" &&
        connection.name.toLowerCase().includes("amazon ses");

      const degradedSes =
        connection.provider === "ses" ? sesHealthSummary(connection) : null;

      const healthySesTenant =
        connection.provider === "ses" && degradedSes === null
          ? sesTenantHealthySummary(connection)
          : null;

      return (
        <span className="flex items-center gap-3 py-3.5 max-sm:py-0">
          <span
            aria-hidden="true"
            className="flex size-8 shrink-0 items-center justify-center rounded-md bg-(--mq-block-ink) text-kumo-inverse max-sm:hidden"
          >
            <EnvelopeSimpleIcon className="size-4" />
          </span>
          <span className="min-w-0 space-y-1">
            <span className="flex flex-wrap items-center gap-2">
              {canManage ? (
                <Link
                  className="inline-flex min-h-6 w-fit max-w-full items-center font-medium wrap-anywhere text-kumo-strong underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-kumo-focus"
                  params={{ providerConnectionId: connection.id }}
                  to="/providers/$providerConnectionId/edit"
                >
                  {connection.name}
                </Link>
              ) : (
                <span className="font-medium wrap-anywhere text-kumo-strong">
                  {connection.name}
                </span>
              )}
              <ConnectionBadges connection={connection} />
            </span>
            <span className="block text-sm text-kumo-subtle">
              {redundantProviderName ? (
                <>
                  Connected{" "}
                  <span className="whitespace-nowrap">
                    {formatDay(connection.createdAt)}
                  </span>
                </>
              ) : (
                <>
                  {PROVIDER_NAME[connection.provider]}, connected{" "}
                  <span className="whitespace-nowrap">
                    {formatDay(connection.createdAt)}
                  </span>
                </>
              )}
            </span>
            {degradedSes === null ? null : (
              <span
                className={`hidden items-center gap-1.5 text-sm font-medium max-xl:flex ${
                  degradedSes.severity === "danger"
                    ? "text-kumo-danger"
                    : "text-(--mq-warning-text)"
                }`}
              >
                <QuiltStatusBlock tone={degradedSes.severity} />
                {degradedSes.rowLabel}
              </span>
            )}
            {healthySesTenant === null ? null : (
              <span className="flex items-center gap-1.5 text-sm text-kumo-subtle">
                <QuiltStatusBlock tone={healthySesTenant.tone} />
                {healthySesTenant.label}
              </span>
            )}
            <FeedbackStatus canManage={canManage} connection={connection} />
          </span>
        </span>
      );
    },
    header: () => <ColumnHeaderLabel messageKey="providersColName" />,
    id: "name",
  }),
  helper.accessor((row) => row.connection.from, {
    cell: ({ getValue }) => {
      const from = getValue();

      return from.name === null ? (
        <span className="block py-3.5 text-base text-kumo-strong max-sm:py-0">
          <Breakable value={from.email} />
        </span>
      ) : (
        <span className="block space-y-0.5 py-3.5 max-sm:py-0">
          <span className="block text-base font-medium text-kumo-strong sm:font-normal">
            {from.name}
          </span>
          <span className="block text-sm text-kumo-subtle">
            <Breakable value={from.email} />
          </span>
        </span>
      );
    },
    header: () => <ColumnHeaderLabel messageKey="providersColSendsAs" />,
    id: "sendsAs",
  }),
  helper.accessor((row) => row.connection, {
    cell: ({ getValue }) => {
      const connection = getValue();
      const sandbox = isSesSandboxConnection(connection);

      const degradedSes =
        connection.provider === "ses" ? sesHealthSummary(connection) : null;

      let statusLine: React.ReactNode = (
        <span className="block text-sm text-kumo-subtle">
          {rateOf(connection)}
        </span>
      );

      if (degradedSes !== null) {
        statusLine = (
          <span
            className={`inline-flex items-center gap-1.5 text-sm font-medium ${
              degradedSes.severity === "danger"
                ? "text-kumo-danger"
                : "text-(--mq-warning-text)"
            }`}
          >
            <QuiltStatusBlock tone={degradedSes.severity} />
            {degradedSes.rowLabel}
          </span>
        );
      } else if (sandbox) {
        statusLine = (
          <span className="inline-flex items-center gap-1.5 text-sm font-medium text-(--mq-warning-text)">
            <QuiltStatusBlock tone="warn" />
            Sandbox, 200/day
          </span>
        );
      }

      return (
        <span className="block space-y-1 py-3.5">
          <span className="block">
            <Breakable value={sendsThrough(connection)} />
          </span>
          {statusLine}
        </span>
      );
    },
    header: () => <ColumnHeaderLabel messageKey="providersColServer" />,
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
    header: () => <ColumnHeaderLabel messageKey="providersColSecurity" />,
    id: "security",
  }),
  helper.display({
    cell: ({ row }) => <ConnectionActions {...row.original} />,
    header: () => <ActionsHeaderLabel />,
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

type SesConnection = Extract<ProviderConnection, { readonly provider: "ses" }>;

const formatConnectionNames = (connections: readonly SesConnection[]) => {
  const [first, second] = connections;

  if (connections.length === 1 && first !== undefined) {
    return first.name;
  }

  if (connections.length === 2 && first !== undefined && second !== undefined) {
    return `${first.name} and ${second.name}`;
  }

  const leading = connections.slice(0, -1).map((item) => item.name);
  const last = connections.at(-1)?.name ?? "";

  return `${leading.join(", ")}, and ${last}`;
};

const SesSandboxBanner = ({
  connections,
  organization,
}: {
  readonly connections: readonly SesConnection[];
  readonly organization: Organization;
}) => {
  const toasts = useConfirmationToast();
  const [copiedId, setCopiedId] = useState<ProviderConnectionId | null>(null);

  const [selectedId, setSelectedId] = useState<ProviderConnectionId | null>(
    null
  );

  const [primary] = connections;

  if (primary === undefined) {
    return null;
  }

  const isMultiple = connections.length > 1;

  const selectedConnection =
    connections.find((connection) => connection.id === selectedId) ?? primary;

  const templateFor = (connection: SesConnection) => ({
    bouncePreflightVerified:
      connection.ses.bouncePreflight?.status === "passed",
    domain: domainOf(connection.from.email),
    organizationName: organization.name,
    postalAddress: organization.postalAddress,
    region: connection.ses.region,
    snsConfigured: connection.ses.snsConfirmedAt !== null,
  });

  const template = buildSesProductionAccessTemplate(
    templateFor(selectedConnection)
  );

  const handleCopy = async (connection: SesConnection) => {
    const ok = await copySesRequestTemplate({
      ...templateFor(connection),
      toasts,
    });

    if (ok) {
      setCopiedId(connection.id);
      window.setTimeout(() => {
        setCopiedId((current) => (current === connection.id ? null : current));
      }, 2000);
    }
  };

  const title = isMultiple
    ? `${connections.length} Amazon SES connections are in Sandbox mode`
    : `${primary.name} is in Sandbox mode`;

  const description = isMultiple
    ? `${formatConnectionNames(connections)} can only deliver to verified addresses (200 emails/day). Request production access in AWS for each region (allow up to 96 hours; choose À-la-carte at $0.10/1k instead of AWS’s $0.16/1k Essentials default if you don’t need VDM).`
    : "AWS only delivers to verified addresses (200 emails/day). Request production access in AWS (allow up to 96 hours; choose À-la-carte at $0.10/1k instead of AWS’s $0.16/1k Essentials default if you don’t need VDM).";

  return (
    <section
      aria-label="Amazon SES Sandbox mode"
      className="mt-4 rounded-xl border border-(--mq-warning-border) bg-(--mq-warning-bg) p-4 sm:px-5 sm:py-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4 max-sm:flex-col max-sm:items-stretch">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <WarningIcon
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-(--mq-warning-text)"
          />
          <div className="min-w-0 flex-1 space-y-1.5">
            <h2 className="text-base font-semibold text-(--mq-warning-text)">
              {title}
            </h2>
            <p className="text-sm leading-5 text-pretty text-(--mq-warning-text)">
              {description}
            </p>
            {isMultiple ? (
              <ul className="mt-2.5 space-y-2 max-sm:space-y-0 max-sm:divide-y max-sm:divide-(--mq-warning-border)">
                {connections.map((connection) => {
                  const rowCopied = copiedId === connection.id;

                  return (
                    <li
                      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-sm text-(--mq-warning-text) max-sm:flex-col max-sm:items-start max-sm:py-2 max-sm:first:pt-0 max-sm:last:pb-0"
                      key={connection.id}
                    >
                      <span className="min-w-0 wrap-anywhere">
                        <strong className="font-medium">
                          {connection.name}
                        </strong>{" "}
                        ({connection.ses.region})
                      </span>
                      <div className="flex flex-wrap items-center gap-3">
                        <Button
                          className="h-8 max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
                          icon={rowCopied ? CheckIcon : CopyIcon}
                          onClick={() => {
                            void handleCopy(connection);
                          }}
                          size="sm"
                          type="button"
                          variant="secondary"
                        >
                          {rowCopied ? "Copied" : "Copy brief"}
                          <span className="sr-only">
                            {" "}
                            for {connection.name}
                          </span>
                        </Button>
                        <a
                          className="inline-flex shrink-0 items-center gap-1 rounded-sm font-medium underline decoration-current/50 underline-offset-4 hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
                          href={sesAccountConsoleUrl(connection.ses.region)}
                          rel="noopener noreferrer"
                          target="_blank"
                        >
                          Open AWS console
                          <ArrowSquareOutIcon
                            aria-hidden="true"
                            className="size-3.5 shrink-0"
                          />
                          <span className="sr-only">
                            {" "}
                            for {connection.name} (opens in a new tab)
                          </span>
                        </a>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
        </div>
        {isMultiple ? null : (
          <div className="flex shrink-0 flex-wrap items-center gap-2 max-sm:w-full max-sm:flex-col max-sm:items-stretch">
            <Button
              className="h-9 max-sm:h-11 max-sm:w-full max-sm:justify-center"
              icon={copiedId === primary.id ? CheckIcon : CopyIcon}
              onClick={() => {
                void handleCopy(primary);
              }}
              size="base"
              type="button"
              variant="secondary"
            >
              {copiedId === primary.id ? "Copied" : "Copy 5-part AWS brief"}
            </Button>
            <LinkButton
              className="h-9 max-sm:h-11 max-sm:w-full max-sm:justify-center"
              href={sesAccountConsoleUrl(primary.ses.region)}
              rel="noopener noreferrer"
              size="base"
              target="_blank"
              variant="secondary"
            >
              Open AWS console
              <ArrowSquareOutIcon
                aria-hidden="true"
                className="size-3.5 shrink-0"
              />
              <span className="sr-only"> (opens in a new tab)</span>
            </LinkButton>
          </div>
        )}
      </div>
      <details className="mt-3 pl-6.5 max-sm:pl-0">
        <summary className="inline-flex min-h-6 w-fit cursor-pointer items-center rounded-sm text-sm font-medium text-(--mq-warning-text) underline decoration-current/50 underline-offset-4 hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus">
          Preview 5-part AWS brief
        </summary>
        {isMultiple ? (
          <fieldset className="mt-3 flex flex-wrap gap-2 border-0 p-0">
            <legend className="sr-only">
              Choose connection brief to preview
            </legend>
            {connections.map((connection) => {
              const selected = connection.id === selectedConnection.id;

              return (
                <Button
                  aria-pressed={selected}
                  className="max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
                  key={connection.id}
                  onClick={() => setSelectedId(connection.id)}
                  size="sm"
                  type="button"
                  variant={selected ? "primary" : "secondary"}
                >
                  {connection.name} ({connection.ses.region})
                </Button>
              );
            })}
          </fieldset>
        ) : null}
        <pre className="mt-3 max-w-full min-w-0 overflow-x-auto rounded-lg border border-(--mq-warning-border) bg-kumo-base p-3.5 font-mono text-xs leading-5 whitespace-pre-wrap text-kumo-default">
          {template}
        </pre>
      </details>
    </section>
  );
};

const TransactionalOnlyCampaignDefaultBanner = ({
  connection,
}: {
  readonly connection: ProviderConnection;
}) => {
  if (
    connection.provider === "lettermint" &&
    connection.lettermint.broadcastRoute === null
  ) {
    return (
      <section
        aria-label="Lettermint Broadcast route missing"
        className="mb-4 rounded-xl border border-(--mq-warning-border) bg-(--mq-warning-bg) p-4 sm:px-5 sm:py-4"
        role="alert"
      >
        <div className="flex items-start gap-2.5">
          <WarningIcon
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-(--mq-warning-text)"
          />
          <div className="min-w-0 flex-1 space-y-1">
            <h2 className="text-base font-semibold text-(--mq-warning-text)">
              {connection.name} is set as Campaigns default, but has no
              Broadcast route configured
            </h2>
            <p className="text-sm leading-5 text-pretty text-(--mq-warning-text)">
              Lettermint marketing Campaigns and Automations require a dedicated
              Broadcast route separate from your Transactional route. Edit this
              connection to add a Broadcast route, or choose another Campaigns
              default.
            </p>
          </div>
        </div>
      </section>
    );
  }

  if (connection.provider !== "smtp") {
    return null;
  }

  const preset = getTransactionalOnlySmtpPreset(connection.smtp.host);

  if (preset === undefined) {
    return null;
  }

  return (
    <section
      aria-label={`${preset.label} is transactional only`}
      className="mb-4 rounded-xl border border-(--mq-warning-border) bg-(--mq-warning-bg) p-4 sm:px-5 sm:py-4"
      role="alert"
    >
      <div className="flex items-start gap-2.5">
        <WarningIcon
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-(--mq-warning-text)"
        />
        <div className="min-w-0 flex-1 space-y-1">
          <h2 className="text-base font-semibold text-(--mq-warning-text)">
            {connection.name} is set as Campaigns default, but {preset.label} is
            transactional only
          </h2>
          <p className="text-sm leading-5 text-pretty text-(--mq-warning-text)">
            {preset.transactionalOnlyReason}
          </p>
        </div>
      </div>
    </section>
  );
};

const SharedDomainWarningBanner = ({
  campaignDefault,
  overlap,
  transactionalDefault,
}: {
  readonly campaignDefault: ProviderConnection;
  readonly overlap: NonNullable<
    ReturnType<typeof checkMarketingTransactionalDomainOverlap>
  >;
  readonly transactionalDefault: ProviderConnection;
}) => {
  const sameConnection = campaignDefault.id === transactionalDefault.id;

  const title =
    overlap.kind === "same-address"
      ? `Campaigns and transactional emails share ${overlap.email}`
      : `Campaigns and transactional emails share ${overlap.domain}`;

  const connectionContext = sameConnection
    ? `${campaignDefault.name} is set as default for both Campaigns and Transactional Messages.`
    : `${campaignDefault.name} (Campaigns default) and ${transactionalDefault.name} (Transactional default) both send from ${overlap.domain}.`;

  return (
    <section
      aria-label="Shared marketing and transactional sending domain"
      className="mt-4 rounded-xl border border-(--mq-warning-border) bg-(--mq-warning-bg) p-4 sm:px-5 sm:py-4"
      role="note"
    >
      <div className="flex items-start gap-2.5">
        <WarningIcon
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-(--mq-warning-text)"
        />
        <div className="min-w-0 flex-1 space-y-1">
          <h2 className="text-base font-semibold text-(--mq-warning-text)">
            {title}
          </h2>
          <p className="text-sm leading-5 text-pretty text-(--mq-warning-text)">
            {connectionContext} {separateSubdomainPhrase(overlap.domain)}{" "}
            protects transactional receipts and password resets from Gmail’s
            Manage Subscriptions unsubscribes and bulk-sender reputation shifts.
          </p>
        </div>
      </div>
    </section>
  );
};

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
  const t = useT("settings");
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
    return <PageAreaLoading label={t("providersLoading")} />;
  }

  const connected = connections.data ?? [];
  const canManage = hasRole(organization.role, "admin");
  const degradedSesConnections = connected.filter(isSesHealthDegraded);
  const sandboxConnections = connected.filter(isSesSandboxConnection);

  const campaignDefault = connected.find(
    (connection) => connection.defaultForCampaigns
  );

  const transactionalDefault = connected.find(
    (connection) => connection.defaultForTransactional
  );

  const transactionalOnlyCampaignDefault =
    campaignDefault !== undefined &&
    isTransactionalOnlyCampaignConnection(campaignDefault)
      ? campaignDefault
      : undefined;

  const sharedDomainOverlap =
    campaignDefault !== undefined && transactionalDefault !== undefined
      ? checkMarketingTransactionalDomainOverlap({
          campaignFromEmail: campaignDefault.from.email,
          transactionalFromEmail: transactionalDefault.from.email,
        })
      : null;

  const body = () => {
    if (connections.data === undefined) {
      return (
        <LoadFailed
          onRetry={() => connections.refetch()}
          retrying={connections.isFetching}
          title={t("providersLoadFailed")}
        />
      );
    }

    if (connected.length === 0) {
      return (
        <EmptyState
          actions={canManage ? <ConnectButton /> : undefined}
          description={
            canManage
              ? t("providersEmptyDescriptionAdmin")
              : t("providersEmptyDescriptionMember")
          }
          title={t("providersEmptyTitle")}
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
      description={t("providersPageDescription", {
        organization: organization.name,
      })}
      title={t("providersPageTitle")}
      titleDetail={
        connected.length === 0
          ? undefined
          : t("providersConnectedCount", { count: connected.length })
      }
    >
      {deleted}
      {degradedSesConnections.length > 0 ? (
        <div className="mb-4">
          <SesHealthAlertBanner connections={degradedSesConnections} />
        </div>
      ) : null}
      {transactionalOnlyCampaignDefault === undefined ? null : (
        <TransactionalOnlyCampaignDefaultBanner
          connection={transactionalOnlyCampaignDefault}
        />
      )}
      <TableRegion bordered label={t("providersPageTitle")}>
        {body()}
      </TableRegion>
      {sharedDomainOverlap !== null &&
      campaignDefault !== undefined &&
      transactionalDefault !== undefined ? (
        <SharedDomainWarningBanner
          campaignDefault={campaignDefault}
          overlap={sharedDomainOverlap}
          transactionalDefault={transactionalDefault}
        />
      ) : null}
      {sandboxConnections.length > 0 ? (
        <SesSandboxBanner
          connections={sandboxConnections}
          organization={organization}
        />
      ) : null}
    </TablePage>
  );
};
