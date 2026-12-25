import { Button } from "@cloudflare/kumo";
import type {
  Organization,
  OrganizationId,
  Suppression,
  SuppressionId,
  SuppressionReason,
} from "@repo/domain";
import {
  createColumnHelper,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { DateTime } from "effect";
import { useEffect, useRef, useState } from "react";

import { isApiErrorTag, matchApiError } from "../../api-errors.ts";
import { callApi, failedWithoutRealData, loadingFirstTime } from "../../api.ts";
import { notifySignInRequired } from "../../auth/auth-client.ts";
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
import { downloadCsvFile } from "../csv-download.ts";
import { DataTable } from "../data-table.tsx";
import type { StackedArea } from "../data-table.tsx";
import { EmailSearchInput } from "../email-search-input.tsx";
import { formatCappedCount, formatCount, formatDay } from "../format.ts";
import { LabeledSelect } from "../labeled-select.tsx";
import { SUPPRESSION_REASON_LABELS } from "../subscription-status.tsx";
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
      RateLimited: "Too many requests. Wait a moment and try exporting again.",
    },
  });

interface SuppressionsPageQuery {
  after?: SuppressionId;
  reason?: SuppressionReason;
  search?: string;
}

const buildSuppressionsPageQuery = (
  after: SuppressionId | undefined,
  filters: {
    readonly reason?: SuppressionReason;
    readonly search?: string;
  }
) => {
  const query: SuppressionsPageQuery = {};

  if (after !== undefined) {
    query.after = after;
  }

  if (filters.reason !== undefined) {
    query.reason = filters.reason;
  }

  if (filters.search !== undefined) {
    query.search = filters.search;
  }

  return query;
};

const fetchAllSuppressions = async (
  organizationId: OrganizationId,
  filters: {
    readonly reason?: SuppressionReason;
    readonly search?: string;
  },
  signal: AbortSignal
) => {
  const collected: Suppression[] = [];
  const seenCursors = new Set<SuppressionId>();
  let after: SuppressionId | undefined;

  while (true) {
    if (signal.aborted) {
      throw new DOMException("Export aborted", "AbortError");
    }

    const query = buildSuppressionsPageQuery(after, filters);

    // oxlint-disable-next-line no-await-in-loop -- cursor pagination requires each page's next cursor before requesting the following page.
    const page = await callApi(
      (client) =>
        client.suppressions.list({
          params: { organizationId },
          query,
        }),
      signal
    );

    for (const item of page.suppressions) {
      collected.push(item);
    }

    if (
      page.next === null ||
      page.suppressions.length === 0 ||
      seenCursors.has(page.next)
    ) {
      break;
    }

    seenCursors.add(page.next);
    after = page.next;
  }

  return collected;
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
  readonly onSuccess: (count: number) => void;
  readonly organizationId: OrganizationId;
  readonly reason?: SuppressionReason;
  readonly search?: string;
}) => {
  try {
    const items = await fetchAllSuppressions(
      organizationId,
      { reason, search },
      controller.signal
    );

    if (controller.signal.aborted) {
      return;
    }

    const filename =
      reason === undefined ? "suppressions.csv" : `suppressions-${reason}.csv`;

    downloadCsvFile(
      filename,
      ["email", "reason", "created_at"],
      items.map((item) => [
        item.email,
        item.reason,
        DateTime.formatIso(item.createdAt),
      ])
    );

    onSuccess(items.length);
  } catch (error) {
    if (
      controller.signal.aborted ||
      (error instanceof DOMException && error.name === "AbortError")
    ) {
      return;
    }

    if (error instanceof Error && isApiErrorTag(error, "SignInRequired")) {
      notifySignInRequired();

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

const ReasonLabel = ({
  day,
  reason,
}: {
  day?: string;
  reason: SuppressionReason;
}) => (
  <span className="inline-flex items-center gap-2 text-sm text-kumo-default">
    <span
      aria-hidden="true"
      className={`inline-block size-3 shrink-0 rounded-quilt ${REASON_FILLS[reason]}`}
    />
    <span>
      {SUPPRESSION_REASON_LABELS[reason]}
      {day === undefined ? null : (
        <span className="text-kumo-subtle"> on {day}</span>
      )}
    </span>
  </span>
);

const CantBeRemoved = () => (
  <span className="inline-flex items-center gap-1.5 text-sm whitespace-nowrap text-kumo-subtle">
    <LockSimpleIcon aria-hidden="true" className="size-4" />
    Can’t be removed
  </span>
);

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
  const removing = useDialog();
  const button = useRef<HTMLButtonElement>(null);

  return (
    <span className="flex justify-end">
      <Button
        className="-mr-3 max-sm:-my-1.5 max-sm:-ml-3"
        onClick={() => removing.setOpen(true)}
        ref={button}
        variant="ghost"
      >
        Remove
        <span className="sr-only"> suppression of {suppression.email}</span>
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
  helper.accessor((row) => row.suppression.email, {
    cell: ({ getValue }) => (
      <span className="block font-medium text-kumo-strong sm:py-2.5">
        <Breakable value={getValue()} />
      </span>
    ),
    header: "Email",
    id: "email",
  }),
  helper.accessor((row) => row.suppression, {
    cell: ({ getValue }) => {
      const { reason } = getValue();

      return <ReasonLabel reason={reason} />;
    },
    header: "Reason",
    id: "reason",
  }),
  helper.accessor((row) => row.suppression.createdAt, {
    cell: ({ getValue }) => (
      <span className="text-sm text-kumo-subtle tabular-nums">
        {formatDay(getValue())}
      </span>
    ),
    header: "Suppressed",
    id: "day",
  }),
  helper.display({
    cell: ({ row }) =>
      row.original.suppression.reason === "manual" ? (
        <RemoveAction {...row.original} />
      ) : (
        <CantBeRemoved />
      ),
    header: () => <span className="sr-only">Actions</span>,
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
      label="Suppressions"
      table={table}
    />
  );
};

const SuppressionsExportButton = ({
  disabled,
  organizationId,
  reason,
  search,
}: {
  readonly disabled: boolean;
  readonly organizationId: OrganizationId;
  readonly reason?: SuppressionReason;
  readonly search?: string;
}) => {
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
      onSuccess: (count) => {
        if (exportAbortRef.current !== controller) {
          return;
        }

        confirmToast.add({
          title: `Exported ${formatCount(count)} suppressed ${count === 1 ? "address" : "addresses"}`,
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
      busyLabel="Exporting…"
      disabled={disabled}
      onClick={handleExportCsv}
      variant="secondary"
    >
      <DownloadSimpleIcon aria-hidden="true" className="size-4" />
      Export CSV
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
    return <PageAreaLoading label="Loading suppressions" />;
  }

  const importCsv = (
    <Button
      icon={FileArrowUpIcon}
      onClick={() => importing.setOpen(true)}
      ref={importButton}
      variant="secondary"
    >
      Import CSV
    </Button>
  );

  const suppress = (
    <Button
      icon={PlusIcon}
      onClick={() => adding.setOpen(true)}
      ref={addButton}
      variant="primary"
    >
      Suppress addresses
    </Button>
  );

  const failed = failedWithoutRealData(page);
  const total = failed ? 0 : (page.data?.total ?? 0);
  const totalCapped = !failed && page.data?.totalCapped === true;
  const filtered = hasActiveFilter(shownSearch);
  const completelyEmpty = !failed && total === 0 && !filtered;

  const exportCsv = (
    <SuppressionsExportButton
      disabled={total === 0 || page.isPlaceholderData}
      key={organization.id}
      organizationId={organization.id}
      reason={search.reason}
      search={search.search}
    />
  );

  const toolbar = (
    <Toolbar>
      <EmailSearchInput
        ariaLabel="Search suppressions"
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
        aria-label="Reason"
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
            <span className="text-kumo-subtle">Reason </span>
            {search.reason === undefined
              ? "All"
              : SUPPRESSION_REASON_LABELS[search.reason]}
          </span>
        )}
        value={search.reason ?? ALL_REASONS}
      >
        <LabeledSelect.Option value={ALL_REASONS}>
          All reasons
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
        <TableRegion bordered label="Suppressions">
          <LoadFailed
            onRetry={() => page.refetch()}
            retrying={page.isFetching}
            title="Your suppressions didn’t load"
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
              label="Suppressions"
            >
              <EmptyState
                actions={
                  <Button onClick={() => onSearch({})} variant="secondary">
                    Clear filters
                  </Button>
                }
                description="No suppressed addresses match your current search or reason filter."
                title="No matching suppressions"
              />
            </TableRegion>
          </>
        );
      }

      return (
        <TableRegion bordered label="Suppressions">
          <EmptyState
            actions={
              <>
                {suppress}
                {importCsv}
              </>
            }
            description="Suppress an address to keep every campaign away from it, such as someone who asked not to be emailed again, or import the list from the tool you used before."
            title="No suppressed addresses yet"
          />
        </TableRegion>
      );
    }

    const shown = page.data;

    return (
      <>
        {toolbar}
        <TableRegion
          bordered
          busy={page.isPlaceholderData}
          footer={
            <CursorPager
              label="Pages of suppressions"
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
          label="Suppressions"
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
      description={`Addresses no campaign from ${organization.name} will reach, whatever lists they’re on and whether or not they’re a contact.`}
      title="Suppressions"
      titleDetail={
        total === 0 ? undefined : formatCappedCount(total, totalCapped)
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
