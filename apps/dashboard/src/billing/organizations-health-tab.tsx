import { Button, Input } from "@cloudflare/kumo";
import type { OrganizationHealthRow, OrganizationId } from "@repo/domain";
import { useContext, useRef, useState } from "react";

import { isApiErrorTag } from "../api-errors.ts";
import { formatCount } from "../audience/format.ts";
import { LabeledSelect } from "../audience/labeled-select.tsx";
import { QuiltStatusBlock, SquareChip } from "../brand/quilt-block.tsx";
import { useT } from "../i18n/i18n-context.tsx";
import { MagnifyingGlassIcon, XIcon } from "../icons/icons.tsx";
import { useDialog } from "../layout/action-dialog.tsx";
import { EmptyState, LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import { TableRegion, Toolbar } from "../layout/table-region.tsx";
import { Table } from "../layout/table.tsx";
import { Tabs } from "../layout/tabs.tsx";
import { OrganizationPatch } from "../organizations/organization-patch.tsx";
import { OrganizationsContext } from "../organizations/organizations.tsx";
import { useBillingOrganizationsHealth } from "./billing-api.ts";
import { formatBillingDate } from "./billing-plans.ts";
import { BillingTwoFactorRequiredState } from "./billing-two-factor-required.tsx";
import {
  bounceRatePercent,
  bounceRateTone,
  complaintRatePercent,
  complaintRateTone,
  computeOrgQuotaMeter,
  countHealthBuckets,
  filterAndSortHealthOrganizations,
  formatDnsStatusCell,
  formatIspAnomalyChip,
  formatPausedCampaignReason,
  formatProviderStatusCell,
  resolveOrganizationHealthBadge,
  summarizeDnsIssuesKpi,
  summarizePausedCampaignsKpi,
} from "./organizations-health.ts";
import type { HealthFilter, HealthSort } from "./organizations-health.ts";
import { SetOrgQuotaDialog } from "./set-org-quota-dialog.tsx";

const ONE_HUNDRED = 100;

const SEVERITY_TEXT_CLASS = {
  critical: "font-medium text-kumo-danger",
  healthy: "text-kumo-subtle",
  warning: "font-medium text-(--mq-warning-text)",
} as const;

const RATE_TEXT_CLASS = {
  danger: "font-medium text-kumo-danger",
  default: "font-medium text-kumo-strong",
  warn: "font-medium text-(--mq-warning-text)",
} as const;

const METER_FILL_CLASS = {
  danger: "bg-(--mq-danger-button)",
  default: "bg-(--mq-block-ink)",
  warn: "bg-(--mq-warn)",
} as const;

const METER_CAPTION_CLASS = {
  danger: "font-medium text-kumo-danger",
  default: "text-kumo-subtle",
  warn: "font-medium text-(--mq-warning-text)",
} as const;

const DNS_TEXT_CLASS = {
  failing: "font-medium text-kumo-danger",
  passing: "font-medium text-kumo-strong",
  unconfigured: "font-medium text-kumo-strong",
  warning: "font-medium text-(--mq-warning-text)",
} as const;

const SORT_LABELS: Record<HealthSort, string> = {
  attention: "Sort: Attention first",
  bounce: "Sort: Bounce rate",
  name: "Sort: Name A–Z",
  usage: "Sort: Highest usage",
};

const SORT_OPTIONS: readonly {
  readonly label: string;
  readonly value: HealthSort;
}[] = [
  { label: "Sort: Attention first", value: "attention" },
  { label: "Sort: Highest usage", value: "usage" },
  { label: "Sort: Bounce rate", value: "bounce" },
  { label: "Sort: Name A–Z", value: "name" },
];

const DeliverabilityCellContent = ({
  row,
}: {
  readonly row: OrganizationHealthRow;
}) => {
  if (row.sent30d === 0) {
    return <span className="text-sm text-kumo-subtle">No sends yet</span>;
  }

  const bouncePct = bounceRatePercent(row);
  const complaintPct = complaintRatePercent(row);

  return (
    <div className="flex flex-col gap-1">
      <div className="text-sm tabular-nums">
        <span className={RATE_TEXT_CLASS[bounceRateTone(bouncePct)]}>
          {bouncePct.toFixed(1)}%
        </span>{" "}
        <span className="text-kumo-subtle">bounce</span>
      </div>
      <div className="text-sm tabular-nums">
        <span className={RATE_TEXT_CLASS[complaintRateTone(complaintPct)]}>
          {complaintPct.toFixed(2)}%
        </span>{" "}
        <span className="text-kumo-subtle">complaint</span>
      </div>
      {row.ispAnomalies.length === 0 ? null : (
        <div className="mt-0.5 flex flex-wrap gap-1.5">
          {row.ispAnomalies.map((anomaly) => {
            const chip = formatIspAnomalyChip(anomaly);

            return (
              <SquareChip key={anomaly.provider} tone={chip.tone}>
                {chip.label}
              </SquareChip>
            );
          })}
        </div>
      )}
    </div>
  );
};

const orderHealthDnsItems = ({
  dnsNode,
  dnsUrgent,
  pausedNode,
  providerChip,
  providerDanger,
  providerNode,
}: {
  readonly dnsNode: React.ReactNode;
  readonly dnsUrgent: boolean;
  readonly pausedNode: React.ReactNode | null;
  readonly providerChip: boolean;
  readonly providerDanger: boolean;
  readonly providerNode: React.ReactNode;
}) => {
  if (dnsUrgent) {
    return pausedNode === null
      ? [dnsNode, providerNode]
      : [dnsNode, pausedNode, providerNode];
  }

  if (providerDanger) {
    return pausedNode === null
      ? [providerNode, dnsNode]
      : [providerNode, pausedNode, dnsNode];
  }

  if (pausedNode !== null) {
    return providerChip
      ? [pausedNode, providerNode, dnsNode]
      : [pausedNode, dnsNode, providerNode];
  }

  return providerChip ? [providerNode, dnsNode] : [dnsNode, providerNode];
};

const HealthDnsCellContent = ({
  row,
}: {
  readonly row: OrganizationHealthRow;
}) => {
  const dnsCell = formatDnsStatusCell(row.dns);
  const providerCell = formatProviderStatusCell(row.provider);
  const pausedCount = row.pausedCampaigns.length;

  const firstReason =
    pausedCount > 0
      ? formatPausedCampaignReason(row.pausedCampaigns[0]?.pauseReason ?? null)
      : null;

  const dnsNode = (
    <div className="flex items-start gap-1.5 text-sm" key="dns">
      <QuiltStatusBlock className="mt-1" tone={dnsCell.tone} />
      <span className={DNS_TEXT_CLASS[row.dns.status]}>{dnsCell.label}</span>
    </div>
  );

  const pausedNode =
    pausedCount === 0 ? null : (
      <div className="flex items-start gap-1.5 text-sm" key="paused">
        <QuiltStatusBlock className="mt-1" tone="warn" />
        <div className="min-w-0">
          <span className="font-medium text-(--mq-warning-text) tabular-nums">
            {formatCount(pausedCount)} paused
          </span>
          {firstReason === null ? null : (
            <span className="block text-xs text-kumo-subtle">
              {firstReason}
            </span>
          )}
        </div>
      </div>
    );

  const providerNode = providerCell.chip ? (
    <div key="provider">
      <SquareChip tone={providerCell.tone}>{providerCell.label}</SquareChip>
    </div>
  ) : (
    <span className="text-xs text-kumo-subtle" key="provider">
      {providerCell.label}
    </span>
  );

  const orderedItems = orderHealthDnsItems({
    dnsNode,
    dnsUrgent: dnsCell.urgent,
    pausedNode,
    providerChip: providerCell.chip,
    providerDanger: providerCell.chip && providerCell.tone === "danger",
    providerNode,
  });

  return <div className="flex flex-col gap-1">{orderedItems}</div>;
};

const QuotaMeterContent = ({
  combinedAllowance,
  row,
}: {
  readonly combinedAllowance: number;
  readonly row: OrganizationHealthRow;
}) => {
  const meter = computeOrgQuotaMeter(row, combinedAllowance);

  // SAFETY: CSS custom property passed via style for the dynamic quota progress bar width.
  const barStyle = {
    "--mq-share": `${meter.percent}%`,
  } as React.CSSProperties;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="text-sm tabular-nums">
        <span className="font-semibold text-kumo-strong">
          {formatCount(row.monthlySentCount)}
        </span>{" "}
        <span className="text-kumo-subtle">/ {meter.denominatorLabel}</span>
      </div>
      <div
        aria-hidden="true"
        className="h-1 w-full overflow-hidden rounded-xs bg-kumo-fill"
      >
        <div
          className={`h-full w-(--mq-share) rounded-xs ${METER_FILL_CLASS[meter.tone]}`}
          style={barStyle}
        />
      </div>
      <div className={`text-xs ${METER_CAPTION_CLASS[meter.tone]}`}>
        {meter.caption}
      </div>
    </div>
  );
};

const OrganizationIdentityCell = ({
  canSwitch,
  onSwitch,
  row,
}: {
  readonly canSwitch: boolean;
  readonly onSwitch: (organizationId: OrganizationId) => void;
  readonly row: OrganizationHealthRow;
}) => {
  const badge = resolveOrganizationHealthBadge(row);

  return (
    <div className="flex min-w-0 items-start gap-2.5">
      <span className="flex h-6 shrink-0 items-center">
        <OrganizationPatch
          className="size-4.5"
          organizationId={row.organizationId}
        />
      </span>
      <div className="flex min-w-0 flex-col items-start">
        {canSwitch ? (
          <button
            className="inline-flex min-h-6 cursor-pointer items-center text-left text-base font-medium break-words text-kumo-strong underline-offset-2 hover:underline focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
            onClick={() => onSwitch(row.organizationId)}
            type="button"
          >
            {row.organizationName}
          </button>
        ) : (
          <span className="inline-flex min-h-6 items-center text-base font-medium break-words text-kumo-strong">
            {row.organizationName}
          </span>
        )}
        <div
          className={`mt-0.5 flex items-start gap-1.5 text-xs ${SEVERITY_TEXT_CLASS[badge.severity]}`}
        >
          <QuiltStatusBlock className="mt-0.5" tone={badge.tone} />
          <span>{badge.label}</span>
        </div>
        {badge.detail === null ? null : (
          <p className="mt-0.5 text-xs break-words text-kumo-subtle">
            {badge.detail}
          </p>
        )}
      </div>
    </div>
  );
};

/**
 * Unified Multi-Organization Health & per-Organization Monthly Send Quotas view
 * rendered on `/billing` for hosted Billing Account owners.
 */
export const OrganizationsHealthTab = ({
  organizationId,
}: {
  readonly organizationId: OrganizationId;
}) => {
  const t = useT("settings");
  const health = useBillingOrganizationsHealth(organizationId);
  const orgState = useContext(OrganizationsContext);
  const [filter, setFilter] = useState<HealthFilter>("all");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<HealthSort>("attention");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const quotaDialog = useDialog();

  const [quotaTarget, setQuotaTarget] = useState<OrganizationHealthRow | null>(
    null
  );

  const quotaTriggerRef = useRef<HTMLElement | null>(null);

  const handleOpenQuotaDialog = (
    row: OrganizationHealthRow,
    trigger: HTMLElement
  ) => {
    quotaTriggerRef.current = trigger;
    setQuotaTarget(row);
    quotaDialog.setOpen(true);
  };

  const handleQuotaOpenChange = (open: boolean) => {
    quotaDialog.handleOpenChange(open);
  };

  const handleQuotaExited = () => {
    quotaDialog.handleExited();
    setQuotaTarget(null);
  };

  const handleSwitchOrganization = (targetId: OrganizationId) => {
    orgState?.choose(targetId);
  };

  const canSwitchTo = (targetId: OrganizationId) =>
    orgState !== null &&
    orgState.organizations.some((org) => org.id === targetId);

  if (health.isPending) {
    return (
      <div className="mt-6">
        <TableRegion bordered label={t("billingHealthRegionLabel")}>
          <div className="flex justify-center py-14">
            <output aria-label={t("billingHealthLoading")}>
              <PatchLoader />
            </output>
          </div>
        </TableRegion>
      </div>
    );
  }

  if (health.isError || health.data === undefined) {
    if (
      health.error !== null &&
      isApiErrorTag(health.error, "OrganizationTwoFactorRequired")
    ) {
      return (
        <div className="mt-6">
          <TableRegion bordered label={t("billingHealthRegionLabel")}>
            <BillingTwoFactorRequiredState error={health.error} />
          </TableRegion>
        </div>
      );
    }

    return (
      <div className="mt-6">
        <TableRegion bordered label={t("billingHealthRegionLabel")}>
          <LoadFailed
            onRetry={() => {
              void health.refetch();
            }}
            retrying={health.isFetching}
            title={t("billingHealthLoadFailed")}
          />
        </TableRegion>
      </div>
    );
  }

  const { data } = health;
  const buckets = countHealthBuckets(data.organizations);
  const pausedKpi = summarizePausedCampaignsKpi(data.organizations);
  const dnsKpi = summarizeDnsIssuesKpi(data.organizations);

  const poolPercent =
    data.combinedAllowance > 0
      ? Math.round(
          (data.combinedSentCount / data.combinedAllowance) * ONE_HUNDRED
        )
      : 0;

  const visibleRows = filterAndSortHealthOrganizations(data.organizations, {
    filter,
    search,
    sort,
  });

  const filterSelectItems: Record<HealthFilter, string> = {
    all: `Filter: All organizations (${formatCount(buckets.all)})`,
    attention: `Filter: Attention needed (${formatCount(buckets.attention)})`,
    paused: `Filter: Paused (${formatCount(buckets.paused)})`,
    quota: `Filter: Quota reached (${formatCount(buckets.quota)})`,
  };

  const hasActiveFilters = filter !== "all" || search.trim() !== "";

  const clearFilters = () => {
    setFilter("all");
    setSearch("");
  };

  const resetDateLabel = formatBillingDate(data.periodEnd);

  const footer = (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-kumo-subtle">
      <span className="tabular-nums">
        Showing {formatCount(visibleRows.length)} of{" "}
        {formatCount(data.organizations.length)}{" "}
        {data.organizations.length === 1 ? "organization" : "organizations"}
      </span>
      <span>Resets {resetDateLabel} (UTC)</span>
    </div>
  );

  return (
    <div className="mt-6 flex flex-col gap-6">
      <dl
        aria-label="Billing account health summary"
        className="grid grid-cols-2 border-y border-kumo-hairline sm:grid-cols-4 sm:divide-x sm:divide-kumo-hairline"
      >
        <div className="py-4 pr-4 max-sm:border-r max-sm:border-kumo-hairline sm:pr-6">
          <dt className="text-xs text-kumo-subtle">Pool sends this month</dt>
          <dd className="mt-1.5 font-display text-2xl font-semibold text-kumo-strong tabular-nums">
            {formatCount(data.combinedSentCount)}
          </dd>
          <dd className="mt-1 text-xs text-kumo-subtle tabular-nums">
            {poolPercent}% of {formatCount(data.combinedAllowance)} shared pool
          </dd>
        </div>

        <div className="py-4 pl-4 sm:px-6">
          <dt className="text-xs text-kumo-subtle">Attention needed</dt>
          <dd className="mt-1.5 font-display text-2xl font-semibold text-kumo-strong tabular-nums">
            {formatCount(buckets.attention)}
          </dd>
          <dd className="mt-1 text-xs text-kumo-subtle">
            Across {formatCount(data.organizations.length)}{" "}
            {data.organizations.length === 1 ? "organization" : "organizations"}
          </dd>
        </div>

        <div className="py-4 pr-4 max-sm:border-t max-sm:border-r max-sm:border-kumo-hairline sm:px-6">
          <dt className="text-xs text-kumo-subtle">Paused campaigns</dt>
          <dd className="mt-1.5 font-display text-2xl font-semibold text-kumo-strong tabular-nums">
            {formatCount(pausedKpi.total)}
          </dd>
          <dd
            className={`mt-1 text-xs ${pausedKpi.urgent ? "font-medium text-kumo-danger" : "text-kumo-subtle"}`}
          >
            {pausedKpi.detail}
          </dd>
        </div>

        <div className="py-4 pl-4 max-sm:border-t max-sm:border-kumo-hairline sm:pl-6">
          <dt className="text-xs text-kumo-subtle">DNS issues</dt>
          <dd className="mt-1.5 font-display text-2xl font-semibold text-kumo-strong tabular-nums">
            {formatCount(dnsKpi.total)}
          </dd>
          <dd
            className={`mt-1 text-xs ${dnsKpi.urgent ? "font-medium text-kumo-danger" : "text-kumo-subtle"}`}
          >
            {dnsKpi.detail}
          </dd>
        </div>
      </dl>

      <div>
        <Toolbar>
          <div className="-m-px hidden max-w-[calc(100%+2px)] overflow-x-auto p-px sm:block">
            <Tabs
              onValueChange={(next) => {
                if (
                  next === "all" ||
                  next === "attention" ||
                  next === "paused" ||
                  next === "quota"
                ) {
                  setFilter(next);
                }
              }}
              tabs={[
                {
                  label: (
                    <span className="inline-flex items-center gap-1.5">
                      <span>All</span>
                      <span className="text-xs text-kumo-subtle tabular-nums">
                        {formatCount(buckets.all)}
                      </span>
                    </span>
                  ),
                  value: "all",
                },
                {
                  label: (
                    <span className="inline-flex items-center gap-1.5">
                      <span>Attention needed</span>
                      <span className="text-xs text-kumo-subtle tabular-nums">
                        {formatCount(buckets.attention)}
                      </span>
                    </span>
                  ),
                  value: "attention",
                },
                {
                  label: (
                    <span className="inline-flex items-center gap-1.5">
                      <span>Paused</span>
                      <span className="text-xs text-kumo-subtle tabular-nums">
                        {formatCount(buckets.paused)}
                      </span>
                    </span>
                  ),
                  value: "paused",
                },
                {
                  label: (
                    <span className="inline-flex items-center gap-1.5">
                      <span>Quota reached</span>
                      <span className="text-xs text-kumo-subtle tabular-nums">
                        {formatCount(buckets.quota)}
                      </span>
                    </span>
                  ),
                  value: "quota",
                },
              ]}
              value={filter}
            />
          </div>

          <div className="w-full sm:hidden">
            <LabeledSelect
              aria-label="Filter organizations"
              className="w-full"
              items={filterSelectItems}
              onValueChange={(next) => {
                if (
                  next === "all" ||
                  next === "attention" ||
                  next === "paused" ||
                  next === "quota"
                ) {
                  setFilter(next);
                }
              }}
              touchTall
              value={filter}
            >
              <LabeledSelect.Option value="all">
                {filterSelectItems.all}
              </LabeledSelect.Option>
              <LabeledSelect.Option value="attention">
                {filterSelectItems.attention}
              </LabeledSelect.Option>
              <LabeledSelect.Option value="paused">
                {filterSelectItems.paused}
              </LabeledSelect.Option>
              <LabeledSelect.Option value="quota">
                {filterSelectItems.quota}
              </LabeledSelect.Option>
            </LabeledSelect>
          </div>

          <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:flex-col max-sm:items-stretch sm:ml-auto">
            <search className="min-w-52 max-sm:w-full sm:w-56">
              <div className="relative w-full">
                <MagnifyingGlassIcon
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-kumo-subtle"
                />
                <Input
                  aria-label="Search organizations"
                  className="w-full pr-8 pl-9 max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search organizations"
                  ref={searchInputRef}
                  type="search"
                  value={search}
                />
                {search === "" ? null : (
                  <button
                    aria-label="Clear organization search"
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

            <LabeledSelect
              aria-label="Sort organizations"
              className="max-sm:w-full"
              items={SORT_LABELS}
              onValueChange={(next) => {
                if (
                  next === "attention" ||
                  next === "usage" ||
                  next === "bounce" ||
                  next === "name"
                ) {
                  setSort(next);
                }
              }}
              touchTall
              value={sort}
            >
              {SORT_OPTIONS.map((option) => (
                <LabeledSelect.Option key={option.value} value={option.value}>
                  {option.label}
                </LabeledSelect.Option>
              ))}
            </LabeledSelect>
          </div>
        </Toolbar>

        <TableRegion
          bordered
          footer={visibleRows.length === 0 ? undefined : footer}
          label="Organizations health"
        >
          {visibleRows.length === 0 ? (
            <EmptyState
              actions={
                hasActiveFilters ? (
                  <Button
                    onClick={clearFilters}
                    type="button"
                    variant="secondary"
                  >
                    Clear filters
                  </Button>
                ) : undefined
              }
              description={
                hasActiveFilters
                  ? `No organizations match your current filter and search. Clear filters to view all ${formatCount(data.organizations.length)} ${data.organizations.length === 1 ? "organization" : "organizations"} in your billing account.`
                  : "Organizations under your billing account will appear here."
              }
              title={
                search.trim() === ""
                  ? "No organizations match this filter"
                  : `No organizations match “${search.trim()}”`
              }
            />
          ) : (
            <>
              <div className="hidden overflow-x-auto sm:block">
                <Table
                  aria-label="Organizations health"
                  className="w-full border-collapse text-base"
                >
                  <Table.Header>
                    <Table.Row className="border-b border-kumo-hairline bg-kumo-elevated text-sm font-medium text-kumo-subtle">
                      <Table.Head className="px-4 py-2.5 text-left">
                        Organization
                      </Table.Head>
                      <Table.Head className="px-4 py-2.5 text-left">
                        Deliverability (30d)
                      </Table.Head>
                      <Table.Head className="px-4 py-2.5 text-left">
                        Health &amp; DNS
                      </Table.Head>
                      <Table.Head className="min-w-44 px-4 py-2.5 text-left">
                        Monthly quota
                      </Table.Head>
                      <Table.Head className="px-4 py-2.5 text-right">
                        Actions
                      </Table.Head>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body className="divide-y divide-kumo-hairline">
                    {visibleRows.map((row) => (
                      <Table.Row key={row.organizationId}>
                        <Table.Cell className="max-w-64 px-4 py-3.5 align-top">
                          <OrganizationIdentityCell
                            canSwitch={canSwitchTo(row.organizationId)}
                            onSwitch={handleSwitchOrganization}
                            row={row}
                          />
                        </Table.Cell>
                        <Table.Cell className="px-4 py-3.5 align-top">
                          <DeliverabilityCellContent row={row} />
                        </Table.Cell>
                        <Table.Cell className="px-4 py-3.5 align-top">
                          <HealthDnsCellContent row={row} />
                        </Table.Cell>
                        <Table.Cell className="px-4 py-3.5 align-top">
                          <QuotaMeterContent
                            combinedAllowance={data.combinedAllowance}
                            row={row}
                          />
                        </Table.Cell>
                        <Table.Cell className="px-4 py-3.5 text-right align-middle whitespace-nowrap">
                          <Button
                            onClick={(event) => {
                              handleOpenQuotaDialog(row, event.currentTarget);
                            }}
                            size="sm"
                            type="button"
                            variant="secondary"
                          >
                            Set quota
                          </Button>
                        </Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table>
              </div>

              <ul
                aria-label="Organizations health list"
                className="divide-y divide-kumo-hairline sm:hidden"
              >
                {visibleRows.map((row) => (
                  <li
                    className="flex flex-col gap-3.5 px-4 py-4"
                    key={row.organizationId}
                  >
                    <OrganizationIdentityCell
                      canSwitch={canSwitchTo(row.organizationId)}
                      onSwitch={handleSwitchOrganization}
                      row={row}
                    />

                    <div className="grid grid-cols-2 gap-3">
                      <div className="flex min-w-0 flex-col gap-1">
                        <span className="text-xs text-kumo-subtle">
                          Deliverability (30d)
                        </span>
                        <DeliverabilityCellContent row={row} />
                      </div>
                      <div className="flex min-w-0 flex-col gap-1">
                        <span className="text-xs text-kumo-subtle">
                          Health &amp; DNS
                        </span>
                        <HealthDnsCellContent row={row} />
                      </div>
                    </div>

                    <div className="flex flex-col gap-1">
                      <span className="text-xs text-kumo-subtle">
                        Monthly quota
                      </span>
                      <QuotaMeterContent
                        combinedAllowance={data.combinedAllowance}
                        row={row}
                      />
                    </div>

                    <Button
                      className="h-11 w-full justify-center text-base"
                      onClick={(event) => {
                        handleOpenQuotaDialog(row, event.currentTarget);
                      }}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Set quota
                    </Button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </TableRegion>
      </div>

      {quotaTarget === null ? null : (
        <SetOrgQuotaDialog
          billingOrganizationId={organizationId}
          combinedAllowance={data.combinedAllowance}
          combinedSentCount={data.combinedSentCount}
          finalFocus={quotaTriggerRef}
          key={quotaDialog.key}
          onExited={handleQuotaExited}
          onOpenChange={handleQuotaOpenChange}
          open={quotaDialog.open}
          organization={quotaTarget}
          plan={data.plan}
        />
      )}
    </div>
  );
};
