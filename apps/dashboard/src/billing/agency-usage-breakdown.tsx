/* oxlint-disable jsx-a11y/prefer-tag-over-role -- WARNING: on phones the rows restack with display: grid, which drops table semantics in Safari, so each row and cell keeps its role explicitly. */
import { Button, LayerCard } from "@cloudflare/kumo";
import type { AgencyOrganizationUsage } from "@repo/domain";
import { useContext, useEffect, useRef, useState } from "react";

import { formatCount } from "../audience/format.ts";
import { useT } from "../i18n/i18n-context.tsx";
import { CaretLeftIcon, CaretRightIcon } from "../icons/icons.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { Table } from "../layout/table.tsx";
import { OrganizationPatch } from "../organizations/organization-patch.tsx";
import { OrganizationsContext } from "../organizations/organizations.tsx";
import { usagePercentage } from "./billing-usage.ts";

const PAGE_SIZE = 5;
const FULL_PERCENT = 100;

/**
 * Agency Billing Account per-Organization send breakdown in a Direction 1
 * `SettingsSection` + `LayerCard` table with focus-preserving pagination.
 * Renders nothing when `breakdown` is null or empty.
 */
export const AgencyUsageBreakdownSection = ({
  breakdown,
  perOrganizationAllowance,
}: {
  readonly breakdown: readonly AgencyOrganizationUsage[] | null;
  readonly perOrganizationAllowance: number | null;
}) => {
  const t = useT("settings");
  const [page, setPage] = useState(0);
  const pagerRef = useRef<HTMLDivElement>(null);
  const pagerPressedRef = useRef(false);
  const orgState = useContext(OrganizationsContext);

  const total = breakdown?.length ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const atFirstPage = safePage === 0;
  const atLastPage = safePage >= totalPages - 1;

  // WARNING: reaching the first or last page disables the arrow just pressed, so move focus to the opposite enabled arrow before the browser drops it to document.body.
  useEffect(() => {
    const focused = document.activeElement;

    const lostFocus =
      focused === document.body ||
      (focused instanceof HTMLButtonElement &&
        focused.disabled &&
        pagerRef.current?.contains(focused) === true);

    if (pagerPressedRef.current && (atFirstPage || atLastPage) && lostFocus) {
      pagerRef.current
        ?.querySelector<HTMLButtonElement>("button:not(:disabled)")
        ?.focus();
    }

    pagerPressedRef.current = false;
  }, [atFirstPage, atLastPage]);

  if (breakdown === null || breakdown.length === 0) {
    return null;
  }

  const pageStart = safePage * PAGE_SIZE;
  const pageRows = breakdown.slice(pageStart, pageStart + PAGE_SIZE);
  const rangeStart = pageStart + 1;
  const rangeEnd = pageStart + pageRows.length;

  const aboutText =
    perOrganizationAllowance === null
      ? "Organizations share this billing account’s monthly send pool while keeping contacts, lists, and sending domains isolated."
      : `Each organization keeps its own ${formatCount(perOrganizationAllowance)} monthly cap and stays isolated from the others.`;

  const shareColumnLabel =
    perOrganizationAllowance === null
      ? t("billingColPoolShare")
      : t("billingColPerOrgShare");

  return (
    <SettingsSection about={aboutText} title={t("billingUsageByOrgTitle")}>
      <LayerCard className="overflow-hidden">
        <Table
          aria-label={t("billingUsageByOrgTitle")}
          className="mq-usage-table w-full border-collapse text-base"
        >
          <Table.Header>
            <Table.Row className="border-b border-kumo-hairline bg-kumo-elevated text-sm font-medium text-kumo-subtle">
              <Table.Head className="px-4 py-2.5 text-left">
                {t("billingColOrganization")}
              </Table.Head>
              <Table.Head className="px-4 py-2.5 text-right">
                {t("billingColSentThisPeriod")}
              </Table.Head>
              <Table.Head className="px-4 py-2.5 text-right">
                {shareColumnLabel}
              </Table.Head>
            </Table.Row>
          </Table.Header>
          <Table.Body className="divide-y divide-kumo-hairline">
            {pageRows.map((row) => {
              const percent = usagePercentage(row.sentCount, row.allowance);
              const barWidth = `${Math.min(FULL_PERCENT, percent)}%`;
              const atCap = percent >= FULL_PERCENT;

              // SAFETY: CSS custom property passed via style for the mini bar width.
              const barStyle = {
                "--mq-share": barWidth,
              } as React.CSSProperties;

              const canSwitch =
                orgState !== null &&
                orgState.active?.id !== row.organizationId &&
                orgState.organizations.some(
                  (org) => org.id === row.organizationId
                );

              const isCurrent = orgState?.active?.id === row.organizationId;

              const orgContent = (
                <>
                  <span className="flex h-lh shrink-0 items-center">
                    <OrganizationPatch
                      className="size-4.5"
                      organizationId={row.organizationId}
                    />
                  </span>
                  <span className="min-w-0 font-medium break-words text-kumo-strong">
                    {row.organizationName}
                  </span>
                  {isCurrent ? (
                    <span className="text-xs font-normal text-kumo-subtle">
                      (current)
                    </span>
                  ) : null}
                </>
              );

              return (
                <Table.Row key={row.organizationId} role="row">
                  <Table.Cell
                    className="px-4 py-3 text-left align-middle"
                    data-col="organization"
                    role="cell"
                  >
                    {canSwitch ? (
                      <button
                        aria-label={`Switch to ${row.organizationName}`}
                        className="flex min-h-6 min-w-0 cursor-pointer items-start gap-2.5 rounded-md py-0.5 text-left underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
                        onClick={() => orgState.choose(row.organizationId)}
                        type="button"
                      >
                        {orgContent}
                      </button>
                    ) : (
                      <div className="flex min-w-0 items-start gap-2.5">
                        {orgContent}
                      </div>
                    )}
                  </Table.Cell>
                  <Table.Cell
                    className="px-4 py-3 text-right align-middle whitespace-nowrap tabular-nums"
                    data-col="sent"
                    role="cell"
                  >
                    <span className="font-medium text-kumo-strong">
                      {formatCount(row.sentCount)}
                    </span>
                    <span className="text-kumo-subtle">
                      {" "}
                      / {formatCount(row.allowance)}
                    </span>
                  </Table.Cell>
                  <Table.Cell
                    className="px-4 py-3 text-right align-middle whitespace-nowrap"
                    data-col="share"
                    role="cell"
                  >
                    <div className="inline-flex items-center justify-end gap-2.5">
                      <span
                        aria-hidden="true"
                        className="block h-1.5 w-20 overflow-hidden rounded-xs bg-kumo-fill"
                      >
                        {row.sentCount > 0 ? (
                          <span
                            className={`mq-usage-mini-bar block h-full min-w-[2px] rounded-xs ${atCap ? "bg-(--mq-warn)" : "bg-(--mq-block-ink)"}`}
                            style={barStyle}
                          />
                        ) : null}
                      </span>
                      <span className="w-9 text-right text-xs text-kumo-subtle tabular-nums">
                        {percent}%
                      </span>
                    </div>
                  </Table.Cell>
                </Table.Row>
              );
            })}
          </Table.Body>
        </Table>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-kumo-hairline px-4 py-2.5 text-xs text-kumo-subtle">
          <span className="tabular-nums">
            {formatCount(rangeStart)}–{formatCount(rangeEnd)} of{" "}
            {formatCount(total)}{" "}
            {total === 1 ? "organization" : "organizations"}
          </span>
          {totalPages > 1 ? (
            <div className="flex items-center gap-1" ref={pagerRef}>
              <Button
                aria-label="Previous organizations page"
                className="size-7 justify-center px-0"
                disabled={atFirstPage}
                onClick={() => {
                  pagerPressedRef.current = true;
                  setPage((current) => Math.max(0, current - 1));
                }}
                size="xs"
                type="button"
                variant="secondary"
              >
                <CaretLeftIcon aria-hidden="true" className="size-3.5" />
              </Button>
              <Button
                aria-label="Next organizations page"
                className="size-7 justify-center px-0"
                disabled={atLastPage}
                onClick={() => {
                  pagerPressedRef.current = true;
                  setPage((current) => Math.min(totalPages - 1, current + 1));
                }}
                size="xs"
                type="button"
                variant="secondary"
              >
                <CaretRightIcon aria-hidden="true" className="size-3.5" />
              </Button>
            </div>
          ) : null}
        </div>
      </LayerCard>
    </SettingsSection>
  );
};
