/* oxlint-disable jsx-a11y/prefer-tag-over-role -- WARNING: virtualized rows use CSS grid positioning inside VirtualList, so ARIA table, rowgroup, row, columnheader, and cell roles preserve table semantics. */
import {
  Banner,
  Button,
  DropdownMenu,
  Input,
  LinkButton,
} from "@cloudflare/kumo";
import { hasRole } from "@repo/domain";
import type { Organization, Segment } from "@repo/domain";
import { Link } from "@tanstack/react-router";
import { useMemo, useRef, useState } from "react";

import { loadingFirstTime } from "../../api.ts";
import { useCampaignPage } from "../../campaigns/campaigns-api.ts";
import { useI18n, useT } from "../../i18n/i18n-context.tsx";
import {
  CopySimpleIcon,
  DotsThreeIcon,
  MagnifyingGlassIcon,
  PaperPlaneTiltIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrashIcon,
  XIcon,
} from "../../icons/icons.tsx";
import { useDialog } from "../../layout/action-dialog.tsx";
import { BusyButton } from "../../layout/busy-button.tsx";
import { EmptyState, LoadFailed } from "../../layout/empty-state.tsx";
import { PageAreaLoading } from "../../layout/page-states.tsx";
import { TablePage } from "../../layout/table-page.tsx";
import { TableRegion, Toolbar } from "../../layout/table-region.tsx";
import {
  MIN_SM_QUERY,
  useMediaQuery,
  VirtualList,
} from "../../layout/virtual-list.tsx";
import { CloneToOrganizationDialog } from "../../organizations/clone-to-organization-dialog.tsx";
import type { CloneTargetItem } from "../../organizations/clone-to-organization-dialog.tsx";
import {
  useContactFields,
  useLists,
  useSegments,
  useTags,
} from "../audience-api.ts";
import { formatCount, formatDay } from "../format.ts";
import { DeleteSegmentDialog } from "./delete-segment-dialog.tsx";
import { summarizeSegmentDefinition } from "./segment-summary.ts";
import type { SegmentContextData } from "./segment-summary.ts";
import { useHydratedSegmentCampaigns } from "./use-hydrated-segment-campaigns.ts";

const DESKTOP_ROW_HEIGHT = 64;
const PHONE_ROW_HEIGHT = 88;
const SEGMENTS_LIST_MAX_HEIGHT = 560;

interface SegmentRowData {
  readonly segment: Segment;
  readonly summary: string;
}

const SegmentRow = ({
  isLast,
  onClone,
  onDelete,
  row,
}: {
  isLast: boolean;
  onClone?: (row: SegmentRowData, trigger: HTMLButtonElement) => void;
  onDelete: (segment: Segment, trigger: HTMLButtonElement) => void;
  row: SegmentRowData;
}) => {
  const t = useT("audience");
  const tCommon = useT("common");
  const { locale } = useI18n();
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const { segment, summary } = row;

  return (
    <div
      className={[
        "relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 bg-kumo-base px-4 py-3 hover:bg-kumo-elevated sm:grid-cols-[minmax(0,1fr)_10.5rem_3rem] sm:gap-x-4",
        isLast ? "" : "border-b border-kumo-hairline",
      ].join(" ")}
      role="row"
    >
      <div className="min-w-0" role="cell">
        <Link
          className="block truncate font-medium text-kumo-strong hover:underline focus-visible:outline-2 focus-visible:outline-kumo-focus"
          params={{ segmentId: segment.id }}
          to="/segments/$segmentId"
        >
          {segment.name}
        </Link>
        <p className="mt-0.5 truncate text-sm text-kumo-subtle">{summary}</p>
        <span className="mt-1 block text-xs text-kumo-subtle tabular-nums sm:hidden">
          {t("segmentsUpdatedDate", {
            date: formatDay(segment.updatedAt, locale),
          })}
        </span>
      </div>

      <div
        className="hidden text-right text-sm text-kumo-subtle tabular-nums sm:block"
        role="cell"
      >
        {formatDay(segment.updatedAt, locale)}
      </div>

      <div className="flex justify-end" role="cell">
        <DropdownMenu>
          <DropdownMenu.Trigger
            className="mq-press flex size-8 cursor-pointer items-center justify-center rounded-lg text-kumo-subtle hover:bg-kumo-tint hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus data-popup-open:bg-kumo-tint"
            ref={menuTriggerRef}
            render={
              <button
                aria-label={t("segmentsMoreForAria", { name: segment.name })}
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
          <DropdownMenu.Content align="end" className="min-w-44 rounded-xl">
            <DropdownMenu.Item
              href={`/campaigns/new?segmentId=${segment.id}`}
              icon={PaperPlaneTiltIcon}
            >
              {t("actionUseInCampaign")}
            </DropdownMenu.Item>
            <DropdownMenu.Item
              href={`/segments/${segment.id}`}
              icon={PencilSimpleIcon}
            >
              {t("actionEditRules")}
            </DropdownMenu.Item>
            {onClone === undefined ? null : (
              <DropdownMenu.Item
                icon={CopySimpleIcon}
                onClick={() => {
                  if (menuTriggerRef.current !== null) {
                    onClone(row, menuTriggerRef.current);
                  }
                }}
              >
                {t("actionCloneToOrg")}
              </DropdownMenu.Item>
            )}
            <DropdownMenu.Separator />
            <DropdownMenu.Item
              icon={TrashIcon}
              onClick={() => {
                if (menuTriggerRef.current !== null) {
                  onDelete(segment, menuTriggerRef.current);
                }
              }}
              variant="danger"
            >
              {tCommon("delete")}
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu>
      </div>
    </div>
  );
};

const SegmentsVirtualTable = ({
  onClone,
  onDelete,
  rows,
}: {
  onClone?: (row: SegmentRowData, trigger: HTMLButtonElement) => void;
  onDelete: (segment: Segment, trigger: HTMLButtonElement) => void;
  rows: readonly SegmentRowData[];
}) => {
  const t = useT("audience");
  const isDesktop = useMediaQuery(MIN_SM_QUERY);

  return (
    <VirtualList
      aria-label={t("segmentsTitle")}
      aria-rowcount={rows.length + 1}
      estimateSize={isDesktop ? DESKTOP_ROW_HEIGHT : PHONE_ROW_HEIGHT}
      getItemKey={(row) => row.segment.id}
      header={
        <div
          className="sticky top-0 z-20 hidden grid-cols-[minmax(0,1fr)_10.5rem_3rem] items-center gap-x-4 border-b border-kumo-hairline bg-kumo-elevated px-4 py-2.5 text-sm font-medium text-kumo-subtle sm:grid"
          role="rowgroup"
        >
          <div className="contents" role="row">
            <div role="columnheader">{t("colSegment")}</div>
            <div className="text-right" role="columnheader">
              {t("colUpdated")}
            </div>
            <div role="columnheader">
              <span className="sr-only">{t("colActions")}</span>
            </div>
          </div>
        </div>
      }
      items={rows}
      maxHeight={SEGMENTS_LIST_MAX_HEIGHT}
      measureRows
      renderItem={(row, index) => (
        <SegmentRow
          isLast={index === rows.length - 1}
          onClone={onClone}
          onDelete={onDelete}
          row={row}
        />
      )}
      role="table"
    />
  );
};

/**
 * The Organization's saved Segments, rendered as plain-text rows with readable
 * rule summaries in a virtualized table.
 */
export const SegmentsPage = ({
  organization,
}: {
  organization: Organization;
}) => {
  const t = useT("audience");
  const tCommon = useT("common");
  const { locale } = useI18n();
  const segments = useSegments(organization.id);
  const lists = useLists(organization.id);
  const tags = useTags(organization.id);
  const fields = useContactFields(organization.id);

  const campaignsPage = useCampaignPage(organization.id, {}, true, {
    poll: false,
  });

  const deleting = useDialog();
  const cloning = useDialog();
  const [search, setSearch] = useState("");
  const [activeSegment, setActiveSegment] = useState<Segment | undefined>();
  const [cloneItem, setCloneItem] = useState<CloneTargetItem | null>(null);
  const rowTriggerRef = useRef<HTMLButtonElement | null>(null);
  const cloneTriggerRef = useRef<HTMLElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const canClone = hasRole(organization.role, "admin");

  const campaignsIncomplete =
    campaignsPage.data !== undefined && campaignsPage.data.next !== null;

  const segmentDefinitions = useMemo(
    () => (segments.data ?? []).map((segment) => segment.definition),
    [segments.data]
  );

  const hydratedCampaigns = useHydratedSegmentCampaigns({
    definitions: segmentDefinitions,
    loadedCampaigns: campaignsPage.data?.campaigns,
    organizationId: organization.id,
  });

  const context = useMemo<SegmentContextData>(
    () => ({
      campaigns: hydratedCampaigns.campaigns,
      campaignsIncomplete,
      deletedCampaignIds: hydratedCampaigns.deletedCampaignIds,
      failedCampaignIds: hydratedCampaigns.failedCampaignIds,
      fields: fields.data ?? [],
      lists: lists.data ?? [],
      tags: tags.data ?? [],
    }),
    [
      campaignsIncomplete,
      fields.data,
      hydratedCampaigns.campaigns,
      hydratedCampaigns.deletedCampaignIds,
      hydratedCampaigns.failedCampaignIds,
      lists.data,
      tags.data,
    ]
  );

  const rows = useMemo<readonly SegmentRowData[]>(() => {
    const all = segments.data ?? [];

    return all.map((segment) => ({
      segment,
      summary: summarizeSegmentDefinition(segment.definition, context),
    }));
  }, [context, segments.data]);

  const normalizedSearch = search.trim().toLowerCase();

  const filteredRows = useMemo(() => {
    if (normalizedSearch === "") {
      return rows;
    }

    return rows.filter(
      ({ segment, summary }) =>
        segment.name.toLowerCase().includes(normalizedSearch) ||
        summary.toLowerCase().includes(normalizedSearch)
    );
  }, [normalizedSearch, rows]);

  if (
    loadingFirstTime(segments) ||
    loadingFirstTime(lists) ||
    loadingFirstTime(tags) ||
    loadingFirstTime(fields) ||
    loadingFirstTime(campaignsPage) ||
    hydratedCampaigns.isPending
  ) {
    return <PageAreaLoading label={t("segmentsLoading")} />;
  }

  const startDeleting = (segment: Segment, trigger: HTMLButtonElement) => {
    rowTriggerRef.current = trigger;
    setActiveSegment(segment);
    deleting.setOpen(true);
  };

  const startCloning = (row: SegmentRowData, trigger: HTMLButtonElement) => {
    cloneTriggerRef.current = trigger;
    setCloneItem({
      id: row.segment.id,
      kind: "segment",
      name: row.segment.name,
      subtitle: row.summary,
    });
    cloning.setOpen(true);
  };

  const newSegmentButton = (
    <LinkButton href="/segments/new" icon={PlusIcon} variant="primary">
      {t("actionNewSegment")}
    </LinkButton>
  );

  const missingNames: string[] = [];

  if (lists.data === undefined) {
    missingNames.push("lists");
  }

  if (tags.data === undefined) {
    missingNames.push("tags");
  }

  if (fields.data === undefined) {
    missingNames.push("custom fields");
  }

  if (campaignsPage.data === undefined) {
    missingNames.push("campaigns");
  }

  const retryMissing = () => {
    if (lists.data === undefined) {
      lists.refetch();
    }

    if (tags.data === undefined) {
      tags.refetch();
    }

    if (fields.data === undefined) {
      fields.refetch();
    }

    if (campaignsPage.data === undefined) {
      campaignsPage.refetch();
    }
  };

  const retryingMissing =
    lists.isFetching ||
    tags.isFetching ||
    fields.isFetching ||
    campaignsPage.isFetching;

  const body = () => {
    if (segments.data === undefined) {
      return (
        <TableRegion bordered label={t("segmentsTitle")}>
          <LoadFailed
            onRetry={() => segments.refetch()}
            retrying={segments.isFetching}
            title={t("segmentsLoadFailed")}
          />
        </TableRegion>
      );
    }

    if (missingNames.length > 0) {
      return (
        <TableRegion bordered label={t("segmentsTitle")}>
          <LoadFailed
            onRetry={retryMissing}
            retrying={retryingMissing}
            title={`Couldn’t load ${missingNames.join(", ")}`}
          />
        </TableRegion>
      );
    }

    if (segments.data.length === 0) {
      return (
        <TableRegion bordered label={t("segmentsTitle")}>
          <EmptyState
            actions={newSegmentButton}
            description={t("segmentsEmptyDesc")}
            title={t("segmentsEmptyTitle")}
          />
        </TableRegion>
      );
    }

    const failedCampaignCount = hydratedCampaigns.failedCampaignIds.size;

    return (
      <>
        {failedCampaignCount === 0 ? null : (
          <Banner
            action={
              <BusyButton
                busy={hydratedCampaigns.isFetching}
                busyLabel={t("actionRetrying")}
                onClick={() => hydratedCampaigns.retryFailed()}
                size="sm"
                type="button"
                variant="secondary"
              >
                {tCommon("tryAgain")}
              </BusyButton>
            }
            className="mb-4 [&>div]:flex-wrap"
            role="alert"
            title={
              failedCampaignCount === 1
                ? "Couldn’t load 1 referenced campaign. Its ID is shown until it loads."
                : `Couldn’t load ${formatCount(failedCampaignCount, locale)} referenced campaigns. Their IDs are shown until they load.`
            }
            variant="alert"
          />
        )}
        <Toolbar>
          <search className="min-w-56 flex-1 max-sm:w-full sm:max-w-xs">
            <div className="relative w-full">
              <MagnifyingGlassIcon
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-kumo-subtle"
              />
              <Input
                aria-label={t("segmentsSearchPlaceholder")}
                className="w-full pr-8 pl-9 max-sm:text-lg pointer-coarse:text-lg"
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t("segmentsSearchPlaceholder")}
                ref={searchInputRef}
                type="search"
                value={search}
              />
              {search === "" ? null : (
                <button
                  aria-label={t("segmentsClearSearchAria")}
                  className="mq-press absolute top-1/2 right-2 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-kumo-subtle hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus"
                  onClick={() => {
                    setSearch("");
                    searchInputRef.current?.focus();
                  }}
                  type="button"
                >
                  <XIcon aria-hidden="true" className="size-3.5" />
                </button>
              )}
            </div>
          </search>
        </Toolbar>
        <TableRegion bordered label={t("segmentsTitle")}>
          {filteredRows.length === 0 ? (
            <EmptyState
              actions={
                <Button
                  onClick={() => {
                    setSearch("");
                    searchInputRef.current?.focus();
                  }}
                  variant="secondary"
                >
                  {t("actionClearSearch")}
                </Button>
              }
              description={t("segmentsEmptyMatchDesc")}
              title={t("segmentsEmptyMatchTitle")}
            />
          ) : (
            <SegmentsVirtualTable
              onClone={canClone ? startCloning : undefined}
              onDelete={startDeleting}
              rows={filteredRows}
            />
          )}
        </TableRegion>
      </>
    );
  };

  return (
    <TablePage
      actions={
        segments.data === undefined || segments.data.length === 0
          ? undefined
          : newSegmentButton
      }
      description={t("segmentsDescription")}
      title={t("segmentsTitle")}
      titleDetail={
        segments.data === undefined || segments.data.length === 0
          ? undefined
          : formatCount(segments.data.length, locale)
      }
    >
      {body()}
      <DeleteSegmentDialog
        finalFocus={rowTriggerRef}
        key={deleting.key}
        onExited={() => {
          deleting.handleExited();
          setActiveSegment(undefined);
        }}
        onOpenChange={deleting.handleOpenChange}
        open={deleting.open}
        organization={organization}
        segment={activeSegment}
      />
      <CloneToOrganizationDialog
        finalFocus={cloneTriggerRef}
        item={cloneItem}
        key={cloning.key}
        onExited={() => {
          cloning.handleExited();
          setCloneItem(null);
        }}
        onOpenChange={cloning.handleOpenChange}
        open={cloning.open}
        sourceOrganization={organization}
      />
    </TablePage>
  );
};
