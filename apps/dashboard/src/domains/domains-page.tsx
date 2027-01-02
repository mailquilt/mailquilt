import { LinkButton } from "@cloudflare/kumo";
import { hasRole } from "@repo/domain";
import type { CampaignId, Organization, SendingDomain } from "@repo/domain";
import { Link } from "@tanstack/react-router";
import {
  createColumnHelper,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { DateTime } from "effect";
import { useRef, useState } from "react";

import { loadingFirstTime } from "../api.ts";
import { DataTable } from "../audience/data-table.tsx";
import type { StackedArea } from "../audience/data-table.tsx";
import { formatDay } from "../audience/format.ts";
import { useT } from "../i18n/i18n-context.tsx";
import type { PlainMessageKey } from "../i18n/namespaces.ts";
import { PlusIcon } from "../icons/icons.tsx";
import { useDialog } from "../layout/action-dialog.tsx";
import { Breakable } from "../layout/breakable.tsx";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { TablePage } from "../layout/table-page.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import {
  checkedWhen,
  recordsOf,
  statusOf,
  summaryOf,
  warningsIn,
} from "./dns-records.ts";
import { DomainStatusLabel } from "./domain-status.tsx";
import { useSendingDomains } from "./domains-api.ts";
import { EditDomainDialog } from "./edit-domain-dialog.tsx";
import { DomainMenu, RemoveDomainDialog } from "./remove-domain-dialog.tsx";

const ON_OR_AT = /^(?:at|on) /u;

const sentenceCase = (words: string) =>
  `${words.charAt(0).toUpperCase()}${words.slice(1)}`;

const focusOnMount = (element: HTMLElement | null) => element?.focus();

const AddButton = () => {
  const t = useT("settings");

  return (
    <LinkButton href="/domains/new" icon={PlusIcon} variant="primary">
      {t("domainsAddAction")}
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

  return <span className="sr-only">{t("domainsColActions")}</span>;
};

const LastCheckedCell = ({
  check,
}: {
  readonly check: SendingDomain["check"];
}) => {
  const t = useT("settings");

  return (
    <span className="text-kumo-default tabular-nums">
      {check === null
        ? t("domainsNeverChecked")
        : sentenceCase(
            checkedWhen(check.checkedAt, DateTime.nowUnsafe()).replace(
              ON_OR_AT,
              ""
            )
          )}
    </span>
  );
};

const features = tableFeatures({});

// WARNING: TanStack renders each cell as a component, so new columns would remount every row's open dialog; rows carry what the actions need and COLUMNS stays module-level.
interface DomainRow {
  readonly domain: SendingDomain;
  readonly onRemoved: (domain: string) => void;
  readonly organization: Organization;
}

const RowActions = ({ domain, onRemoved, organization }: DomainRow) => {
  const editing = useDialog();
  const removing = useDialog();
  const menuButton = useRef<HTMLButtonElement>(null);
  const canManage = hasRole(organization.role, "admin");

  return (
    <>
      {canManage ? (
        <span className="flex items-center justify-end">
          <DomainMenu
            domain={domain}
            onEdit={() => editing.setOpen(true)}
            onRemove={() => removing.setOpen(true)}
            triggerRef={menuButton}
          />
        </span>
      ) : null}
      <EditDomainDialog
        domain={domain}
        finalFocus={menuButton}
        key={editing.key}
        onExited={editing.handleExited}
        onOpenChange={editing.handleOpenChange}
        open={editing.open}
        organization={organization}
      />
      <RemoveDomainDialog
        domain={domain}
        finalFocus={menuButton}
        key={removing.key}
        onExited={removing.handleExited}
        onOpenChange={removing.handleOpenChange}
        onRemoved={() => onRemoved(domain.domain)}
        open={removing.open}
        organization={organization}
      />
    </>
  );
};

const helper = createColumnHelper<typeof features, DomainRow>();

const COLUMNS = helper.columns([
  helper.accessor((row) => row.domain.domain, {
    cell: ({ row: { original } }) => (
      <span className="block py-2">
        <Link
          className="inline-flex min-h-6 max-w-full items-center font-medium text-kumo-strong underline-offset-4 hover:underline focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-kumo-focus"
          params={{ sendingDomainId: original.domain.id }}
          to="/domains/$sendingDomainId"
        >
          <span className="min-w-0">
            <Breakable value={original.domain.domain} />
          </span>
        </Link>
        <span className="block text-sm text-kumo-subtle">
          Added {formatDay(original.domain.createdAt)}
        </span>
      </span>
    ),
    header: () => <ColumnHeaderLabel messageKey="domainsColDomain" />,
    id: "domain",
  }),
  helper.accessor((row) => row.domain, {
    cell: ({ getValue }) => {
      const domain = getValue();
      const records = recordsOf(domain, []);

      return (
        <span className="block py-2">
          <DomainStatusLabel
            status={statusOf(domain)}
            warnings={warningsIn(records)}
          />
          <span className="block pl-5 text-sm text-kumo-subtle">
            {summaryOf(domain, records)}
          </span>
        </span>
      );
    },
    header: () => <ColumnHeaderLabel messageKey="domainsColStatus" />,
    id: "status",
  }),
  helper.accessor((row) => row.domain.check, {
    cell: ({ getValue }) => <LastCheckedCell check={getValue()} />,
    header: () => <ColumnHeaderLabel messageKey="domainsColLastChecked" />,
    id: "checked",
  }),
  helper.display({
    cell: ({ row: { original } }) => <RowActions {...original} />,
    header: () => <ActionsHeaderLabel />,
    id: "actions",
  }),
]);

const COLUMN_CLASSES = {
  actions: "whitespace-nowrap sm:w-px",
  checked: "whitespace-nowrap max-xl:hidden",
  domain: "sm:min-w-44",
  status: "sm:min-w-44",
};

const AREAS = {
  actions: "side",
  checked: "hide",
  domain: "main",
  status: "sub",
} satisfies Record<string, StackedArea>;

const DomainsTable = ({
  domains,
  onRemoved,
  organization,
}: {
  domains: readonly SendingDomain[];
  onRemoved: (domain: string) => void;
  organization: Organization;
}) => {
  const t = useT("settings");

  const table = useTable({
    columns: COLUMNS,
    data: domains.map((domain) => ({ domain, onRemoved, organization })),
    features,
    getRowId: (row) => row.domain.id,
  });

  return (
    <DataTable
      areas={AREAS}
      columnClassNames={COLUMN_CLASSES}
      label={t("domainsPageTitle")}
      table={table}
    />
  );
};

/** The Organization's Sending Domains, each with its status from its last check. */
export const DomainsPage = ({
  organization,
  returnToCampaign,
}: {
  organization: Organization;
  returnToCampaign?: CampaignId;
}) => {
  const t = useT("settings");
  const domains = useSendingDomains(organization.id);

  const [lastRemoved, setLastRemoved] = useState<{
    readonly count: number;
    readonly domain: string;
  }>();

  // WARNING: a removed domain's row goes, and its menu button with it, so focus moves to a line saying so, or it would drop to the page.
  const removedNote =
    lastRemoved === undefined ? null : (
      <p
        className="sr-only"
        key={lastRemoved.count}
        ref={focusOnMount}
        tabIndex={-1}
      >
        Removed {lastRemoved.domain}.
      </p>
    );

  const onRemoved = (domain: string) =>
    setLastRemoved((last) => ({ count: (last?.count ?? 0) + 1, domain }));

  if (loadingFirstTime(domains)) {
    return <PageAreaLoading label={t("domainsLoading")} />;
  }

  const empty = domains.data?.length === 0;
  const loaded = domains.data !== undefined;
  const canManage = hasRole(organization.role, "admin");

  const body = () => {
    if (domains.data === undefined) {
      return (
        <LoadFailed
          onRetry={() => domains.refetch()}
          retrying={domains.isFetching}
          title={t("domainsLoadFailed")}
        />
      );
    }

    if (domains.data.length === 0) {
      return (
        <EmptyState
          actions={canManage ? <AddButton /> : undefined}
          description={
            canManage
              ? t("domainsEmptyDescriptionAdmin")
              : t("domainsEmptyDescriptionMember")
          }
          title={t("domainsEmptyTitle")}
        />
      );
    }

    return (
      <DomainsTable
        domains={domains.data}
        onRemoved={onRemoved}
        organization={organization}
      />
    );
  };

  return (
    <TablePage
      actions={
        returnToCampaign === undefined &&
        !(canManage && loaded && !empty) ? undefined : (
          <>
            {returnToCampaign === undefined ? null : (
              <LinkButton
                href={`/campaigns/${returnToCampaign}`}
                variant="secondary"
              >
                {t("orgBackToCampaign")}
              </LinkButton>
            )}
            {canManage && loaded && !empty ? <AddButton /> : null}
          </>
        )
      }
      description={t("domainsPageDescription")}
      title={t("domainsPageTitle")}
      titleDetail={
        loaded && !empty ? `${domains.data?.length ?? 0}` : undefined
      }
    >
      {removedNote}
      <TableRegion bordered label={t("domainsPageTitle")}>
        {body()}
      </TableRegion>
    </TablePage>
  );
};
