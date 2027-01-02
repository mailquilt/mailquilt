import { DropdownMenu, LinkButton } from "@cloudflare/kumo";
import { hasRole } from "@repo/domain";
import type {
  CampaignId,
  CampaignSummary,
  List,
  Organization,
  ProviderConnection,
  Segment,
} from "@repo/domain";
import { Link } from "@tanstack/react-router";
import {
  createColumnHelper,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { useRef, useState } from "react";

import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { useLists, useSegments } from "../audience/audience-api.ts";
import { DataTable } from "../audience/data-table.tsx";
import type { StackedArea } from "../audience/data-table.tsx";
import {
  formatCappedCount,
  formatCount,
  formatDay,
} from "../audience/format.ts";
import { useT } from "../i18n/i18n-context.tsx";
import {
  CopyIcon,
  DotsThreeIcon,
  PlusIcon,
  TrashIcon,
} from "../icons/icons.tsx";
import { useDialog } from "../layout/action-dialog.tsx";
import { CursorPager } from "../layout/cursor-pager.tsx";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { TablePage } from "../layout/table-page.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import { useProviderConnections } from "../providers/providers-api.ts";
import { formatSince, formatTime } from "./campaign-dates.ts";
import { audienceNamesOf, listSummary } from "./campaign-lists.tsx";
import type { CampaignSearch } from "./campaign-search.ts";
import { CampaignSetupNeeded, isReadyToWrite } from "./campaign-setup.tsx";
import { CampaignStatusLabel } from "./campaign-status.tsx";
import { useCampaignPage } from "./campaigns-api.ts";
import { DeleteDraftDialog } from "./delete-draft-dialog.tsx";
import { useDuplicateCampaignAction } from "./use-duplicate-campaign.ts";

const NewCampaignButton = () => {
  const tSending = useT("sending");

  return (
    <LinkButton href="/campaigns/new" icon={PlusIcon} variant="primary">
      {tSending("campaignsActionNew")}
    </LinkButton>
  );
};

interface CampaignRow {
  readonly campaign: CampaignSummary;
  readonly canDelete: boolean;
  readonly duplicating: boolean;
  readonly listNames: readonly string[];
  readonly onDelete: (
    campaign: CampaignSummary,
    trigger: HTMLButtonElement | null
  ) => void;
  readonly onDuplicate: (
    campaignId: CampaignId,
    trigger: HTMLButtonElement | null
  ) => void;
}

const CampaignRowActions = ({
  campaign,
  canDelete,
  duplicating,
  onDelete,
  onDuplicate,
}: CampaignRow) => {
  const tSending = useT("sending");
  const menuButton = useRef<HTMLButtonElement>(null);

  return (
    <span className="relative z-10 flex items-center justify-end">
      <DropdownMenu>
        <DropdownMenu.Trigger
          aria-busy={duplicating || undefined}
          className="mq-press flex size-9 cursor-pointer items-center justify-center rounded-lg text-kumo-strong hover:bg-kumo-tint focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint"
          ref={menuButton}
          render={
            <button
              aria-label={tSending("campaignsActionMoreFor", {
                subject: campaign.subject,
              })}
              type="button"
            />
          }
        >
          <DotsThreeIcon aria-hidden="true" className="size-5" weight="bold" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end" className="min-w-40 rounded-xl">
          <DropdownMenu.Item
            disabled={duplicating}
            icon={CopyIcon}
            onClick={() => onDuplicate(campaign.id, menuButton.current)}
          >
            {duplicating
              ? tSending("campaignsActionDuplicating")
              : tSending("campaignsActionDuplicate")}
          </DropdownMenu.Item>
          {canDelete ? (
            <>
              <DropdownMenu.Separator />
              <DropdownMenu.Item
                icon={TrashIcon}
                onClick={() => onDelete(campaign, menuButton.current)}
                variant="danger"
              >
                {tSending("campaignsActionDeleteDraft")}
              </DropdownMenu.Item>
            </>
          ) : null}
        </DropdownMenu.Content>
      </DropdownMenu>
    </span>
  );
};

const ListsCell = ({ names }: { names: readonly string[] }) => {
  const [first, ...rest] = names;

  return (
    <span
      className="flex min-w-0 items-baseline gap-1.5"
      title={names.join(", ")}
    >
      <span className="min-w-0 truncate">{first}</span>
      {rest.length === 0 ? null : (
        <>
          <span
            aria-hidden="true"
            className="shrink-0 text-sm text-kumo-subtle tabular-nums"
          >
            +{rest.length}
          </span>
          <span className="sr-only">, {rest.join(", ")}</span>
        </>
      )}
    </span>
  );
};

const startedButNotSent = ({ status }: CampaignSummary) =>
  status === "sending" || status === "paused" || status === "cancelled";

const sentOfTotal = ({ recipients }: CampaignSummary) =>
  `${formatCount(recipients.sent)} of ${formatCount(recipients.total)}`;

// WARNING: a scheduled time is shown on the viewer's own clock, like every other date in the column, so rows can be compared; the Campaign's page also gives it in the zone it was scheduled in.
const dateOf = (campaign: CampaignSummary) => {
  const { schedule } = campaign;

  if (campaign.status === "scheduled" && schedule !== null) {
    const day = formatDay(schedule.at);
    const time = formatTime(schedule.at);

    return {
      line: `goes ${day} at ${time}`,
      short: `Goes ${day}, ${time}`,
      tone: "text-kumo-strong",
    };
  }

  if (campaign.status === "draft" && schedule?.missed) {
    const day = formatDay(schedule.at);

    return {
      line: `missed its time ${day}`,
      short: `Missed ${day}`,
      tone: "text-kumo-danger",
    };
  }

  if (campaign.status === "sent" && campaign.sentAt !== null) {
    return {
      line: `sent ${formatDay(campaign.sentAt)}`,
      short: formatDay(campaign.sentAt),
      tone: undefined,
    };
  }

  if (
    (campaign.status === "preparing" || startedButNotSent(campaign)) &&
    campaign.sendingStartedAt !== null
  ) {
    const since = formatSince(campaign.sendingStartedAt);

    return {
      line: `started ${since}`,
      short: `Started ${since}`,
      tone: undefined,
    };
  }

  const created = formatDay(campaign.createdAt);

  return {
    line: `created ${created}`,
    short: `Created ${created}`,
    tone: undefined,
  };
};

const features = tableFeatures({});

const helper = createColumnHelper<typeof features, CampaignRow>();

const CampaignColHeader = ({
  messageKey,
}: {
  readonly messageKey:
    | "campaignsColAudience"
    | "campaignsColDate"
    | "campaignsColSentTo"
    | "campaignsColStatus"
    | "campaignsColSubject";
}) => {
  const tSending = useT("sending");

  return <>{tSending(messageKey)}</>;
};

const CampaignSrHeader = ({
  messageKey,
}: {
  readonly messageKey: "campaignsColActions" | "campaignsColSummary";
}) => {
  const tSending = useT("sending");

  return <span className="sr-only">{tSending(messageKey)}</span>;
};

const CampaignSentToCell = ({
  campaign,
}: {
  readonly campaign: CampaignSummary;
}) => {
  const tSending = useT("sending");

  if (campaign.status === "preparing") {
    return campaign.recipients.total > 0 ? (
      <span>
        <span className="font-medium text-kumo-strong">
          {formatCount(campaign.recipients.total)}
        </span>
        <span className="text-kumo-subtle"> prepared</span>
      </span>
    ) : (
      <span className="text-kumo-subtle">
        {tSending("campaignsRowPreparing")}
      </span>
    );
  }

  if (campaign.status === "sent") {
    return (
      <span className="font-medium text-kumo-strong">
        {formatCount(campaign.recipients.sent)}
      </span>
    );
  }

  if (campaign.status === "cancelled" && campaign.recipients.total === 0) {
    return null;
  }

  return startedButNotSent(campaign) ? (
    <span>
      <span className="font-medium text-kumo-strong">
        {formatCount(campaign.recipients.sent)}
      </span>
      <span className="text-kumo-subtle">
        {" "}
        of {formatCount(campaign.recipients.total)}
      </span>
    </span>
  ) : null;
};

const CampaignSummaryCell = ({ row }: { readonly row: CampaignRow }) => {
  const tSending = useT("sending");
  const { campaign } = row;
  const date = dateOf(campaign);

  let lead = listSummary(row.listNames);

  if (campaign.status === "preparing") {
    lead =
      campaign.recipients.total > 0
        ? `${formatCount(campaign.recipients.total)} prepared`
        : tSending("campaignsRowPreparingRecipients");
  } else if (
    campaign.status === "cancelled" &&
    campaign.recipients.total === 0
  ) {
    lead = tSending("campaignsRowCancelledBeforeSending");
  } else if (startedButNotSent(campaign)) {
    lead = `${sentOfTotal(campaign)} sent`;
  }

  return (
    <span className="line-clamp-2 text-sm text-kumo-subtle">
      {lead},{" "}
      <span
        className={
          date.tone === undefined
            ? "whitespace-nowrap"
            : `${date.tone} whitespace-nowrap`
        }
      >
        {date.line}
      </span>
    </span>
  );
};

const COLUMNS = helper.columns([
  helper.accessor((row) => row.campaign.subject, {
    cell: ({ row }) => (
      <Link
        className="font-medium text-kumo-strong after:absolute after:inset-0 after:content-[''] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus max-sm:line-clamp-2"
        params={{ campaignId: row.original.campaign.id }}
        title={row.original.campaign.subject}
        to="/campaigns/$campaignId"
      >
        {row.original.campaign.subject}
      </Link>
    ),
    header: () => <CampaignColHeader messageKey="campaignsColSubject" />,
    id: "subject",
  }),
  helper.accessor((row) => row.campaign.status, {
    cell: ({ getValue }) => <CampaignStatusLabel status={getValue()} />,
    header: () => <CampaignColHeader messageKey="campaignsColStatus" />,
    id: "status",
  }),
  helper.accessor((row) => row.listNames, {
    cell: ({ getValue }) => <ListsCell names={getValue()} />,
    header: () => <CampaignColHeader messageKey="campaignsColAudience" />,
    id: "list",
  }),
  helper.accessor((row) => row.campaign, {
    cell: ({ getValue }) => <CampaignSentToCell campaign={getValue()} />,
    header: () => <CampaignColHeader messageKey="campaignsColSentTo" />,
    id: "sentTo",
  }),
  helper.accessor((row) => row.campaign, {
    cell: ({ getValue }) => {
      const date = dateOf(getValue());

      return (
        <span
          className={`text-sm tabular-nums ${date.tone ?? "text-kumo-subtle"}`}
        >
          {date.short}
        </span>
      );
    },
    header: () => <CampaignColHeader messageKey="campaignsColDate" />,
    id: "date",
  }),
  helper.display({
    cell: ({ row }) => <CampaignSummaryCell row={row.original} />,
    header: () => <CampaignSrHeader messageKey="campaignsColSummary" />,
    id: "summary",
  }),
  helper.display({
    cell: ({ row }) => <CampaignRowActions {...row.original} />,
    header: () => <CampaignSrHeader messageKey="campaignsColActions" />,
    id: "actions",
  }),
]);

const COLUMN_CLASSES = {
  actions: "w-px whitespace-nowrap",
  date: "w-40 whitespace-nowrap max-sm:hidden",
  list: "w-64 max-w-64 whitespace-nowrap text-kumo-default max-lg:hidden",
  sentTo: "text-right whitespace-nowrap tabular-nums max-xl:hidden",
  status: "w-32 whitespace-nowrap max-sm:w-auto",
  subject:
    "w-full max-w-0 truncate whitespace-nowrap max-sm:w-auto max-sm:max-w-none max-sm:whitespace-normal max-sm:wrap-anywhere",
  summary: "wrap-anywhere sm:hidden",
};

const AREAS = {
  actions: "action",
  date: "hide",
  list: "hide",
  sentTo: "hide",
  status: "side",
  subject: "main",
  summary: "sub",
} satisfies Record<string, StackedArea>;

const CampaignsTable = ({ rows }: { rows: readonly CampaignRow[] }) => {
  const tSending = useT("sending");

  const table = useTable({
    columns: COLUMNS,
    data: rows,
    features,
    getRowId: (row) => row.campaign.id,
  });

  return (
    <div className="[&_tbody_tr]:relative">
      <DataTable
        areas={AREAS}
        columnClassNames={COLUMN_CLASSES}
        label={tSending("campaignsPageTitle")}
        table={table}
      />
    </div>
  );
};

const NoCampaigns = ({
  connections,
  lists,
  segments,
}: {
  connections: readonly ProviderConnection[];
  lists: readonly List[];
  segments: readonly Segment[];
}) => {
  const tSending = useT("sending");

  if (!isReadyToWrite(lists, segments)) {
    return <CampaignSetupNeeded lists={lists} segments={segments} />;
  }

  const [only] = connections;

  const description =
    connections.length === 0
      ? "Pick a template or paste HTML, choose a list, and save a draft now. You can connect a provider before sending."
      : `Pick a template or paste HTML, choose a list, and send it through ${connections.length === 1 && only !== undefined ? only.name : "your provider"}.`;

  return (
    <EmptyState
      actions={<NewCampaignButton />}
      description={description}
      title={tSending("campaignsEmptyTitle")}
    />
  );
};

/**
 * The Organization's Campaigns, newest first, as a table: each one's subject,
 * status, List, how many it was sent to, and when. It pages through the URL,
 * like Contacts. Before the first Campaign, it says what's missing: a
 * Provider Connection, a List, or neither.
 */
export const CampaignsPage = ({
  onSearch,
  organization,
  search,
}: {
  onSearch: (search: CampaignSearch) => void;
  organization: Organization;
  search: CampaignSearch;
}) => {
  const tSending = useT("sending");
  const page = useCampaignPage(organization.id, search, true, { poll: true });
  const lists = useLists(organization.id);
  const segments = useSegments(organization.id);
  const connections = useProviderConnections(organization.id);
  const duplicating = useDuplicateCampaignAction(organization.id);
  const deleting = useDialog();

  const [deletingCampaign, setDeletingCampaign] =
    useState<CampaignSummary | null>(null);

  const deleteTrigger = useRef<HTMLButtonElement | null>(null);
  const toasts = useConfirmationToast();
  const canWrite = hasRole(organization.role, "member");

  const loading = [page, lists, segments, connections].some(loadingFirstTime);

  if (loading) {
    return <PageAreaLoading label={tSending("campaignsLoadingLabel")} />;
  }

  const failed = [page, lists, segments, connections].some(
    failedWithoutRealData
  );

  const total = failed ? 0 : (page.data?.total ?? 0);
  const totalCapped = !failed && page.data?.totalCapped === true;

  const body = () => {
    if (
      failed ||
      page.data === undefined ||
      lists.data === undefined ||
      segments.data === undefined ||
      connections.data === undefined
    ) {
      return (
        <TableRegion bordered label={tSending("campaignsPageTitle")}>
          <LoadFailed
            onRetry={() => {
              for (const query of [page, lists, segments, connections]) {
                if (query.isError) {
                  query.refetch();
                }
              }
            }}
            retrying={
              page.isFetching ||
              lists.isFetching ||
              segments.isFetching ||
              connections.isFetching
            }
            title={tSending("campaignsLoadFailedTitle")}
          />
        </TableRegion>
      );
    }

    if (total === 0) {
      return (
        <TableRegion bordered label={tSending("campaignsPageTitle")}>
          <NoCampaigns
            connections={connections.data}
            lists={lists.data}
            segments={segments.data}
          />
        </TableRegion>
      );
    }

    const shown = page.data;

    return (
      <TableRegion
        bordered
        busy={page.isPlaceholderData}
        footer={
          <CursorPager
            label={tSending("campaignsPagerLabel")}
            loading={page.isPlaceholderData}
            next={shown.next}
            onPage={onSearch}
            previous={shown.previous}
            shown={shown.campaigns.length}
            start={shown.start}
            total={shown.total}
            totalCapped={shown.totalCapped}
          />
        }
        label={tSending("campaignsPageTitle")}
      >
        <CampaignsTable
          rows={shown.campaigns.map((campaign) => ({
            campaign,
            canDelete: campaign.status === "draft" && canWrite,
            duplicating: duplicating.duplicatingId === campaign.id,
            listNames: audienceNamesOf(
              campaign.listIds,
              campaign.segmentIds,
              lists.data,
              segments.data
            ),
            onDelete: (target, trigger) => {
              deleteTrigger.current = trigger;
              setDeletingCampaign(target);
              deleting.setOpen(true);
            },
            onDuplicate: duplicating.duplicate,
          }))}
        />
      </TableRegion>
    );
  };

  return (
    <TablePage
      actions={total === 0 ? undefined : <NewCampaignButton />}
      description={tSending("campaignsPageDescription")}
      title={tSending("campaignsPageTitle")}
      titleDetail={
        total === 0 ? undefined : formatCappedCount(total, totalCapped)
      }
    >
      {body()}
      <DeleteDraftDialog
        campaign={deletingCampaign}
        finalFocus={deleteTrigger}
        key={deleting.key}
        onDeleted={(deleted) => {
          deleteTrigger.current = null;
          deleting.setOpen(false);
          toasts.add({ title: `Deleted draft “${deleted.subject}”` });
        }}
        onExited={() => {
          deleting.handleExited();
          setDeletingCampaign(null);
        }}
        onOpenChange={deleting.handleOpenChange}
        open={deleting.open}
        organizationId={organization.id}
      />
    </TablePage>
  );
};
