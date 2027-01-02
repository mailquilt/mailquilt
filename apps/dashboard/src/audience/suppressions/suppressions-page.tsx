import { Button } from "@cloudflare/kumo";
import type {
  Organization,
  OrganizationId,
  Suppression,
  SuppressionReason,
} from "@repo/domain";
import {
  createColumnHelper,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { useEffect, useRef, useState } from "react";

import { isApiErrorTag, matchApiError } from "../../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../../api.ts";
import { SquareChip } from "../../brand/quilt-block.tsx";
import { useI18n, useT } from "../../i18n/i18n-context.tsx";
import type { PlainMessageKey } from "../../i18n/namespaces.ts";
import {
  DownloadSimpleIcon,
  FileArrowUpIcon,
  LockSimpleIcon,
  PlusIcon,
} from "../../icons/icons.tsx";
import { useDialog } from "../../layout/action-dialog.tsx";
import { Breakable } from "../../layout/breakable.tsx";
import { BusyButton } from "../../layout/busy-button.tsx";
import { CursorPager } from "../../layout/cursor-pager.tsx";
import { EmptyState, LoadFailed } from "../../layout/empty-state.tsx";
import { PageAreaLoading } from "../../layout/page-states.tsx";
import { TablePage } from "../../layout/table-page.tsx";
import { TableRegion, Toolbar } from "../../layout/table-region.tsx";
import { useConfirmationToast, useProblemToast } from "../../layout/toast.tsx";
import { useSuppressionPage } from "../audience-api.ts";
import { fetchCsvExport, triggerDownload } from "../csv-download.ts";
import { DataTable } from "../data-table.tsx";
import type { StackedArea } from "../data-table.tsx";
import { EmailSearchInput } from "../email-search-input.tsx";
import { formatCappedCount, formatDay } from "../format.ts";
import { LabeledSelect } from "../labeled-select.tsx";
import { suppressionReasonLabel } from "../subscription-status.tsx";
import { ImportSuppressionsDialog } from "./import-suppressions-dialog.tsx";
import { RemoveSuppressionDialog } from "./remove-suppression-dialog.tsx";
import { SuppressAddressesDialog } from "./suppress-addresses-dialog.tsx";
import type { SuppressionSearch } from "./suppression-search.ts";

const ALL_REASONS = "all";

const REASONS: readonly SuppressionReason[] = [
  "hard-bounce",
  "soft-bounce",
  "complaint",
  "unsubscribed",
  "manual",
];

const hasActiveFilter = (search: SuppressionSearch) =>
  search.search !== undefined || search.reason !== undefined;

const exportSuppressionsFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t export suppressions. Check your connection, then try again.",
    overrides: {
      InsufficientScope:
        "You don’t have permission to export suppressions in this organization.",
      OrganizationNotFound: "This organization is no longer available.",
    },
  });

const buildSuppressionsExportUrl = (
  organizationId: OrganizationId,
  filters: {
    readonly reason?: SuppressionReason;
    readonly search?: string;
  }
) => {
  const params = new URLSearchParams();

  if (filters.reason !== undefined) {
    params.set("reason", filters.reason);
  }

  if (filters.search !== undefined) {
    params.set("search", filters.search);
  }

  const query = params.toString();
  const base = `/api/organizations/${encodeURIComponent(organizationId)}/suppressions/export`;

  return query === "" ? base : `${base}?${query}`;
};

const exportSuppressionsCsv = async ({
  controller,
  onError,
  onFinished,
  onSuccess,
  organizationId,
  reason,
  search,
}: {
  readonly controller: AbortController;
  readonly onError: (message: string) => void;
  readonly onFinished: (controller: AbortController) => void;
  readonly onSuccess: () => void;
  readonly organizationId: OrganizationId;
  readonly reason?: SuppressionReason;
  readonly search?: string;
}) => {
  try {
    const fallbackFilename =
      reason === undefined ? "suppressions.csv" : `suppressions-${reason}.csv`;

    const { blob, filename } = await fetchCsvExport(
      buildSuppressionsExportUrl(organizationId, { reason, search }),
      fallbackFilename,
      controller.signal
    );

    if (controller.signal.aborted) {
      return;
    }

    triggerDownload(blob, filename);
    onSuccess();
  } catch (error) {
    if (
      controller.signal.aborted ||
      (error instanceof DOMException && error.name === "AbortError")
    ) {
      return;
    }

    if (error instanceof Error && isApiErrorTag(error, "SignInRequired")) {
      return;
    }

    const message =
      error instanceof Error
        ? exportSuppressionsFailureMessage(error)
        : "Mailquilt couldn’t export suppressions. Check your connection, then try again.";

    onError(message);
  } finally {
    onFinished(controller);
  }
};

const withoutCursors = (search: SuppressionSearch) => {
  const { after: _a, before: _b, ...rest } = search;

  return rest satisfies SuppressionSearch;
};

const REASON_FILLS: Record<SuppressionReason, string> = {
  complaint: "bg-(--mq-patch-pale)",
  "hard-bounce": "bg-(--mq-patch-grey)",
  manual: "bg-(--mq-block-ink)",
  "soft-bounce": "bg-(--mq-patch-grey)",
  unsubscribed: "bg-(--mq-patch-pale)",
};

const ColumnHeaderLabel = ({
  messageKey,
}: {
  readonly messageKey: PlainMessageKey<"audience">;
}) => {
  const t = useT("audience");

  return <>{t(messageKey)}</>;
};

const SrColumnHeaderLabel = ({
  messageKey,
}: {
  readonly messageKey: PlainMessageKey<"audience">;
}) => {
  const t = useT("audience");

  return <span className="sr-only">{t(messageKey)}</span>;
};

const ReasonLabel = ({
  day,
  reason,
}: {
  day?: string;
  reason: SuppressionReason;
}) => {
  const t = useT("audience");

  return (
    <span className="inline-flex items-center gap-2 text-sm text-kumo-default">
      <span
        aria-hidden="true"
        className={`inline-block size-3 shrink-0 rounded-quilt ${REASON_FILLS[reason]}`}
      />
      <span>
        {suppressionReasonLabel(t, reason)}
        {day === undefined ? null : (
          <span className="text-kumo-subtle"> on {day}</span>
        )}
      </span>
    </span>
  );
};

const CantBeRemoved = () => {
  const t = useT("audience");

  return (
    <span className="inline-flex items-center gap-1.5 text-sm whitespace-nowrap text-kumo-subtle">
      <LockSimpleIcon aria-hidden="true" className="size-4" />
      {t("suppressionsCantBeRemoved")}
    </span>
  );
};

const SuppressedEmailCell = ({
  suppression,
}: {
  readonly suppression: Suppression;
}) => {
  const t = useT("audience");
  const { email, erased, keyedHashPrefix } = suppression;

  if (erased || email === null) {
    return (
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 sm:py-2.5">
        <span className="inline-flex items-center gap-2 whitespace-nowrap">
          <span className="font-medium text-kumo-strong">
            {t("suppressionsErasedContact")}
          </span>
          <SquareChip>{t("badgeKeyedHash")}</SquareChip>
        </span>
        {keyedHashPrefix === null ? null : (
          <span className="font-mono text-xs text-kumo-subtle tabular-nums">
            {keyedHashPrefix}
          </span>
        )}
      </span>
    );
  }

  return (
    <span className="block font-medium text-kumo-strong sm:py-2.5">
      <Breakable value={email} />
    </span>
  );
};

const SuppressedDayCell = ({
  date,
}: {
  readonly date: Suppression["createdAt"];
}) => {
  const { locale } = useI18n();

  return (
    <span className="text-sm text-kumo-subtle tabular-nums">
      {formatDay(date, locale)}
    </span>
  );
};

// WARNING: TanStack renders each cell as a component, so new columns remount every row's open dialog; rows carry what the actions need and COLUMNS stays module-level.
interface SuppressionRow {
  readonly suppression: Suppression;
  readonly organization: Organization;
  readonly onRemoved: (email: string) => void;
  readonly removedFocus: React.RefObject<HTMLElement | null>;
}

const RemoveAction = ({
  onRemoved,
  organization,
  removedFocus,
  suppression,
}: SuppressionRow) => {
  const t = useT("audience");
  const removing = useDialog();
  const button = useRef<HTMLButtonElement>(null);

  return (
    <span className="flex justify-end">
      <Button
        className="max-sm:h-9"
        onClick={() => removing.setOpen(true)}
        ref={button}
        size="sm"
        variant="secondary"
      >
        {t("actionRemove")}
        <span className="sr-only">
          {" "}
          {t("suppressionsRemoveSr", { email: suppression.email ?? "" })}
        </span>
      </Button>
      <RemoveSuppressionDialog
        finalFocus={button}
        key={removing.key}
        onExited={removing.handleExited}
        onOpenChange={removing.handleOpenChange}
        onRemoved={onRemoved}
        open={removing.open}
        organization={organization}
        removedFocus={removedFocus}
        suppression={suppression}
      />
    </span>
  );
};

const features = tableFeatures({});

const helper = createColumnHelper<typeof features, SuppressionRow>();

const COLUMNS = helper.columns([
  helper.accessor((row) => row.suppression, {
    cell: ({ getValue }) => <SuppressedEmailCell suppression={getValue()} />,
    header: () => <ColumnHeaderLabel messageKey="colEmail" />,
    id: "email",
  }),
  helper.accessor((row) => row.suppression, {
    cell: ({ getValue }) => {
      const { reason } = getValue();

      return <ReasonLabel reason={reason} />;
    },
    header: () => <ColumnHeaderLabel messageKey="colReason" />,
    id: "reason",
  }),
  helper.accessor((row) => row.suppression.createdAt, {
    cell: ({ getValue }) => <SuppressedDayCell date={getValue()} />,
    header: () => <ColumnHeaderLabel messageKey="colSuppressed" />,
    id: "day",
  }),
  helper.display({
    cell: ({ row }) =>
      row.original.suppression.reason === "manual" &&
      !row.original.suppression.erased &&
      row.original.suppression.email !== null ? (
        <RemoveAction {...row.original} />
      ) : (
        <CantBeRemoved />
      ),
    header: () => <SrColumnHeaderLabel messageKey="colActions" />,
    id: "actions",
  }),
]);

const COLUMN_CLASSES = {
  actions: "whitespace-nowrap text-right sm:w-px",
  day: "whitespace-nowrap pr-10 max-sm:pr-0 sm:w-px sm:max-md:hidden",
  email: "min-w-0 sm:max-w-[34rem]",
  reason: "whitespace-nowrap",
};

const AREAS = {
  actions: "action",
  day: "side",
  email: "main",
  reason: "sub",
} satisfies Record<string, StackedArea>;

const SuppressionsTable = ({ rows }: { rows: readonly SuppressionRow[] }) => {
  const t = useT("audience");

  const table = useTable({
    columns: COLUMNS,
    data: rows,
    features,
    getRowId: (row) => row.suppression.id,
  });

  return (
    <DataTable
      areas={AREAS}
      columnClassNames={COLUMN_CLASSES}
      label={t("suppressionsTitle")}
      table={table}
    />
  );
};

const SuppressionsExportButton = ({
  count,
  disabled,
  organizationId,
  reason,
  search,
  totalCapped,
}: {
  readonly count: number;
  readonly disabled: boolean;
  readonly organizationId: OrganizationId;
  readonly reason?: SuppressionReason;
  readonly search?: string;
  readonly totalCapped: boolean;
}) => {
  const t = useT("audience");
  const { locale } = useI18n();
  const exportAbortRef = useRef<AbortController | null>(null);
  const [exporting, setExporting] = useState(false);
  const confirmToast = useConfirmationToast();

  const exportProblemToast = useProblemToast(
    `suppressions-export-${organizationId}`,
    `${organizationId}-${reason ?? ""}-${search ?? ""}`
  );

  useEffect(
    () => () => {
      const active = exportAbortRef.current;

      if (active !== null) {
        exportAbortRef.current = null;
        active.abort();
      }
    },
    []
  );

  const handleExportCsv = () => {
    if (disabled || exportAbortRef.current !== null) {
      return;
    }

    const controller = new AbortController();

    exportAbortRef.current = controller;
    setExporting(true);
    exportProblemToast.clear();

    void exportSuppressionsCsv({
      controller,
      onError: (message) => {
        if (exportAbortRef.current !== controller) {
          return;
        }

        exportProblemToast.show({ title: message });
      },
      onFinished: (activeController) => {
        if (exportAbortRef.current === activeController) {
          exportAbortRef.current = null;
          setExporting(false);
        }
      },
      onSuccess: () => {
        if (exportAbortRef.current !== controller) {
          return;
        }

        const formattedCount = formatCappedCount(count, totalCapped, locale);

        confirmToast.add({
          title: `Exported ${formattedCount} suppressed ${count === 1 && !totalCapped ? "address" : "addresses"}`,
        });
      },
      organizationId,
      reason,
      search,
    });
  };

  return (
    <BusyButton
      busy={exporting}
      busyLabel={t("actionExporting")}
      disabled={disabled}
      onClick={handleExportCsv}
      variant="secondary"
    >
      <DownloadSimpleIcon aria-hidden="true" className="size-4" />
      {t("actionExportCsv")}
    </BusyButton>
  );
};

/**
 * The Organization's Suppressions, newest first, as a table: each address,
 * why it's Suppressed and since when. Members Suppress addresses by hand or
 * from a CSV file, and remove the ones added by hand; a bounce or complaint
 * can't be removed. It pages through the URL, like Contacts.
 */
export const SuppressionsPage = ({
  onSearch,
  organization,
  search,
}: {
  onSearch: (search: SuppressionSearch) => void;
  organization: Organization;
  search: SuppressionSearch;
}) => {
  const t = useT("audience");
  const { locale } = useI18n();
  const page = useSuppressionPage(organization.id, search);
  const adding = useDialog();
  const importing = useDialog();
  const addButton = useRef<HTMLButtonElement>(null);
  const importButton = useRef<HTMLButtonElement>(null);

  const removedAnnouncementRef = useRef<HTMLParagraphElement>(null);

  const [lastRemoved, setLastRemoved] = useState<{
    readonly count: number;
    readonly email: string;
  }>();

  const [shownSearch, setShownSearch] = useState(search);
  const searchKey = JSON.stringify(search);

  if (
    page.data !== undefined &&
    !page.isPlaceholderData &&
    JSON.stringify(shownSearch) !== searchKey
  ) {
    setShownSearch(search);
  }

  useEffect(() => {
    const element = removedAnnouncementRef.current;

    if (lastRemoved === undefined || element === null) {
      return;
    }

    element.focus();

    const clear = () => {
      setLastRemoved((current) =>
        current?.count === lastRemoved.count ? undefined : current
      );
    };

    element.addEventListener("blur", clear, { once: true });

    return () => {
      element.removeEventListener("blur", clear);
    };
  }, [lastRemoved]);

  const onRemoved = (email: string) =>
    setLastRemoved((last) => ({ count: (last?.count ?? 0) + 1, email }));

  if (loadingFirstTime(page)) {
    return <PageAreaLoading label={t("suppressionsLoading")} />;
  }

  const importCsv = (
    <Button
      icon={FileArrowUpIcon}
      onClick={() => importing.setOpen(true)}
      ref={importButton}
      variant="secondary"
    >
      {t("actionImportCsv")}
    </Button>
  );

  const suppress = (
    <Button
      icon={PlusIcon}
      onClick={() => adding.setOpen(true)}
      ref={addButton}
      variant="primary"
    >
      {t("actionSuppressAddresses")}
    </Button>
  );

  const failed = failedWithoutRealData(page);
  const total = failed ? 0 : (page.data?.total ?? 0);
  const totalCapped = !failed && page.data?.totalCapped === true;
  const filtered = hasActiveFilter(shownSearch);
  const completelyEmpty = !failed && total === 0 && !filtered;

  const exportCsv = (
    <SuppressionsExportButton
      count={total}
      disabled={total === 0 || page.isPlaceholderData}
      key={organization.id}
      organizationId={organization.id}
      reason={search.reason}
      search={search.search}
      totalCapped={totalCapped}
    />
  );

  const toolbar = (
    <Toolbar>
      <EmailSearchInput
        ariaLabel={t("suppressionsSearchAria")}
        onApply={(emailQuery) => {
          const base = withoutCursors(search);

          if (emailQuery === undefined) {
            const { search: _removed, ...rest } = base;
            onSearch(rest);
          } else {
            onSearch({ ...base, search: emailQuery });
          }
        }}
        value={search.search}
      />
      <LabeledSelect
        aria-label={t("suppressionsReasonLabel")}
        className="max-sm:w-full sm:min-w-48"
        onValueChange={(value) => {
          const { reason: _removed, ...rest } = withoutCursors(search);
          const nextReason = REASONS.find((reason) => reason === value);

          onSearch(
            nextReason === undefined ? rest : { ...rest, reason: nextReason }
          );
        }}
        renderValue={() => (
          <span>
            <span className="text-kumo-subtle">
              {t("suppressionsReasonLabel")}{" "}
            </span>
            {search.reason === undefined
              ? t("suppressionsReasonAll")
              : suppressionReasonLabel(t, search.reason)}
          </span>
        )}
        value={search.reason ?? ALL_REASONS}
      >
        <LabeledSelect.Option value={ALL_REASONS}>
          {t("suppressionsAllReasons")}
        </LabeledSelect.Option>
        {REASONS.map((reason) => (
          <LabeledSelect.Option key={reason} value={reason}>
            <ReasonLabel reason={reason} />
          </LabeledSelect.Option>
        ))}
      </LabeledSelect>
    </Toolbar>
  );

  const body = () => {
    if (failed || page.data === undefined) {
      return (
        <TableRegion bordered label={t("suppressionsTitle")}>
          <LoadFailed
            onRetry={() => page.refetch()}
            retrying={page.isFetching}
            title={t("suppressionsLoadFailed")}
          />
        </TableRegion>
      );
    }

    if (total === 0) {
      if (filtered) {
        return (
          <>
            {toolbar}
            <TableRegion
              bordered
              busy={page.isPlaceholderData}
              label={t("suppressionsTitle")}
            >
              <EmptyState
                actions={
                  <Button onClick={() => onSearch({})} variant="secondary">
                    {t("actionClearFilters")}
                  </Button>
                }
                description={t("suppressionsEmptyMatchDesc")}
                title={t("suppressionsEmptyMatchTitle")}
              />
            </TableRegion>
          </>
        );
      }

      return (
        <TableRegion bordered label={t("suppressionsTitle")}>
          <EmptyState
            actions={
              <>
                {suppress}
                {importCsv}
              </>
            }
            description={t("suppressionsEmptyAllDesc")}
            title={t("suppressionsEmptyAllTitle")}
          />
        </TableRegion>
      );
    }

    const shown = page.data;

    const hasErasedRows = shown.suppressions.some(
      (item) => item.erased || item.email === null
    );

    return (
      <>
        {toolbar}
        <TableRegion
          bordered
          busy={page.isPlaceholderData}
          footer={
            <CursorPager
              label={t("suppressionsPagerLabel")}
              loading={page.isPlaceholderData}
              next={shown.next}
              onPage={(cursor) =>
                onSearch({
                  ...withoutCursors(search),
                  ...cursor,
                })
              }
              previous={shown.previous}
              shown={shown.suppressions.length}
              start={shown.start}
              total={shown.total}
              totalCapped={shown.totalCapped}
            />
          }
          label={t("suppressionsTitle")}
        >
          <SuppressionsTable
            rows={shown.suppressions.map((suppression) => ({
              onRemoved,
              organization,
              removedFocus: removedAnnouncementRef,
              suppression,
            }))}
          />
        </TableRegion>
        {hasErasedRows ? (
          <p className="mt-3 text-sm text-kumo-subtle">
            {t("suppressionsErasedFootnote")}
          </p>
        ) : null}
      </>
    );
  };

  return (
    <TablePage
      actions={
        failed || completelyEmpty ? undefined : (
          <>
            {exportCsv}
            {importCsv}
            {suppress}
          </>
        )
      }
      description={t("suppressionsDescription", {
        organization: organization.name,
      })}
      title={t("suppressionsTitle")}
      titleDetail={
        total === 0 ? undefined : formatCappedCount(total, totalCapped, locale)
      }
    >
      {lastRemoved === undefined ? null : (
        <p
          className="sr-only"
          key={lastRemoved.count}
          ref={removedAnnouncementRef}
          tabIndex={-1}
        >
          Removed the suppression of {lastRemoved.email}.
        </p>
      )}
      {body()}
      <SuppressAddressesDialog
        finalFocus={addButton}
        key={adding.key}
        onExited={adding.handleExited}
        onOpenChange={adding.handleOpenChange}
        open={adding.open}
        organization={organization}
      />
      <ImportSuppressionsDialog
        finalFocus={importButton}
        key={importing.key}
        onExited={importing.handleExited}
        onOpenChange={importing.handleOpenChange}
        open={importing.open}
        organization={organization}
      />
    </TablePage>
  );
};
