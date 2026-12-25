/* oxlint-disable jsx-a11y/prefer-tag-over-role -- WARNING: on phones the rows restack with display: grid, which drops table semantics in Safari, so each tr and td keeps its role explicitly. */
import { Table } from "@cloudflare/kumo";
import { CampaignDeliveryIssueTypeSchema } from "@repo/domain";
import type {
  CampaignDeliveryIssue,
  CampaignDeliveryIssueType,
  CampaignId,
  CampaignReport,
  ContactId,
  OrganizationId,
} from "@repo/domain";
import { Link } from "@tanstack/react-router";
import { DateTime, Schema } from "effect";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { matchApiError } from "../api-errors.ts";
import { callApi, loadingFirstTime } from "../api.ts";
import { downloadCsvFile } from "../audience/csv-download.ts";
import { formatCount } from "../audience/format.ts";
import { LabeledSelect } from "../audience/labeled-select.tsx";
import { QuiltStatusBlock } from "../brand/quilt-block.tsx";
import { DownloadSimpleIcon } from "../icons/icons.tsx";
import { Breakable } from "../layout/breakable.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { CursorPager } from "../layout/cursor-pager.tsx";
import type { PageCursor } from "../layout/cursor-pager.tsx";
import { EmptyState, LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import { TableRegion } from "../layout/table-region.tsx";
import { useConfirmationToast, useProblemToast } from "../layout/toast.tsx";
import { formatMoment } from "./campaign-dates.ts";
import { useCampaignDeliveryIssues } from "./campaigns-api.ts";

interface IssueTabMeta {
  readonly emptyDescription: string;
  readonly emptyTitle: string;
  readonly fallbackReason: string;
  readonly label: string;
  readonly type: CampaignDeliveryIssueType;
}

const ISSUE_TAB_BY_TYPE: Readonly<
  Record<CampaignDeliveryIssueType, IssueTabMeta>
> = {
  complaint: {
    emptyDescription:
      "Spam complaints appear here if a recipient marks this campaign as spam.",
    emptyTitle: "No complaints recorded",
    fallbackReason: "Recipient reported this campaign as spam.",
    label: "Complaints",
    type: "complaint",
  },
  failed: {
    emptyDescription:
      "Send failures appear here when a message could not be accepted for delivery.",
    emptyTitle: "No send failures recorded",
    fallbackReason:
      "Rejected or unreachable before the mail server accepted it.",
    label: "Couldn’t be sent",
    type: "failed",
  },
  "hard-bounce": {
    emptyDescription:
      "Hard bounces appear here when a recipient mail server permanently rejects this campaign.",
    emptyTitle: "No hard bounces recorded",
    fallbackReason: "Permanent delivery failure reported by the mail server.",
    label: "Hard bounces",
    type: "hard-bounce",
  },
  "soft-bounce": {
    emptyDescription:
      "Soft bounces appear here when a recipient mail server temporarily rejects this campaign.",
    emptyTitle: "No soft bounces recorded",
    fallbackReason: "Temporary delivery failure reported by the mail server.",
    label: "Soft bounces",
    type: "soft-bounce",
  },
};

const ISSUE_TABS: readonly IssueTabMeta[] = [
  ISSUE_TAB_BY_TYPE["hard-bounce"],
  ISSUE_TAB_BY_TYPE["soft-bounce"],
  ISSUE_TAB_BY_TYPE.complaint,
  ISSUE_TAB_BY_TYPE.failed,
];

const isIssueType = Schema.is(CampaignDeliveryIssueTypeSchema);

const countForType = (
  report: CampaignReport,
  type: CampaignDeliveryIssueType
) =>
  ({
    complaint: report.complained,
    failed: report.failed,
    "hard-bounce": report.hardBounced,
    "soft-bounce": report.softBounced,
  })[type];

const defaultIssueType = (report: CampaignReport) => {
  for (const tab of ISSUE_TABS) {
    if (countForType(report, tab.type) > 0) {
      return tab.type;
    }
  }

  return "hard-bounce" as const;
};

const CSV_HEADERS = ["Email", "Type", "Reason", "Suppressed", "Recorded"];
const MAX_EXPORT_PAGES = 100;

const collectAllIssues = async (
  organizationId: OrganizationId,
  campaignId: CampaignId,
  type: CampaignDeliveryIssueType,
  signal: AbortSignal,
  after?: ContactId,
  seenCursors = new Set<ContactId>(),
  collected: CampaignDeliveryIssue[] = [],
  pagesFetched = 0
) => {
  if (signal.aborted) {
    return { issues: collected, truncated: false };
  }

  const query = after === undefined ? { type } : { after, type };

  const page = await callApi(
    (client) =>
      client.campaigns.issues({
        params: { campaignId, organizationId },
        query,
      }),
    signal
  );

  collected.push(...page.issues);
  const nextPagesFetched = pagesFetched + 1;

  if (
    signal.aborted ||
    page.next === null ||
    page.issues.length === 0 ||
    seenCursors.has(page.next)
  ) {
    return { issues: collected, truncated: false };
  }

  if (nextPagesFetched >= MAX_EXPORT_PAGES) {
    return { issues: collected, truncated: true };
  }

  seenCursors.add(page.next);

  return collectAllIssues(
    organizationId,
    campaignId,
    type,
    signal,
    page.next,
    seenCursors,
    collected,
    nextPagesFetched
  );
};

const EXPORT_FALLBACK_MESSAGE =
  "Mailquilt couldn’t reach the server to download all rows. Try again in a moment.";

const exportIssuesErrorMessage = (failure: Error) =>
  matchApiError(failure, {
    fallback: EXPORT_FALLBACK_MESSAGE,
    overrides: {
      RateLimited:
        "Too many requests while exporting delivery issues. Wait a moment and try again.",
    },
  });

const PHONE_MEDIA_QUERY = "(max-width: 639px)";

const subscribePhoneMedia = (onChange: () => void) => {
  const media = window.matchMedia(PHONE_MEDIA_QUERY);
  media.addEventListener("change", onChange);

  return () => media.removeEventListener("change", onChange);
};

const getIsPhone = () => window.matchMedia(PHONE_MEDIA_QUERY).matches;

const SuppressionIndicator = ({
  suppressed,
}: {
  readonly suppressed: boolean;
}) => {
  if (suppressed) {
    return (
      <span className="inline-flex items-center gap-2 text-sm text-kumo-strong">
        <QuiltStatusBlock tone="danger" />
        <span>Suppressed</span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-2 text-sm text-kumo-subtle">
      <QuiltStatusBlock tone="slot" />
      <span>Not suppressed</span>
    </span>
  );
};

const IssueContactCell = ({
  issue,
}: {
  readonly issue: CampaignDeliveryIssue;
}) => {
  if (issue.email === null) {
    return <span className="text-sm text-kumo-subtle">Deleted contact</span>;
  }

  return (
    <Link
      aria-label={issue.email}
      className="rounded-xs text-sm font-medium text-kumo-strong hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
      params={{ contactId: issue.contactId }}
      to="/contacts/$contactId"
    >
      <Breakable value={issue.email} />
    </Link>
  );
};

const IssueRowsTable = ({
  fallbackReason,
  issues,
}: {
  readonly fallbackReason: string;
  readonly issues: readonly CampaignDeliveryIssue[];
}) => (
  <Table
    aria-label="Campaign delivery issues"
    className="mq-table mq-stack mq-no-check"
  >
    <Table.Header>
      <Table.Row>
        <Table.Head data-area="main">Contact</Table.Head>
        <Table.Head data-area="sub">Reason</Table.Head>
        <Table.Head className="whitespace-nowrap" data-area="side">
          Suppression
        </Table.Head>
        <Table.Head className="text-right whitespace-nowrap" data-area="foot">
          Recorded
        </Table.Head>
      </Table.Row>
    </Table.Header>
    <Table.Body>
      {issues.map((issue) => (
        <Table.Row key={issue.contactId} role="row">
          <Table.Cell className="min-w-0" data-area="main" role="cell">
            <IssueContactCell issue={issue} />
          </Table.Cell>
          <Table.Cell
            className="text-sm wrap-anywhere text-kumo-default"
            data-area="sub"
            role="cell"
          >
            {issue.reason ?? fallbackReason}
          </Table.Cell>
          <Table.Cell
            className="whitespace-nowrap"
            data-area="side"
            role="cell"
          >
            <SuppressionIndicator suppressed={issue.suppressed} />
          </Table.Cell>
          <Table.Cell
            className="text-xs text-kumo-subtle tabular-nums sm:text-right sm:text-sm sm:whitespace-nowrap"
            data-area="foot"
            role="cell"
          >
            {issue.recordedAt === null ? "—" : formatMoment(issue.recordedAt)}
          </Table.Cell>
        </Table.Row>
      ))}
    </Table.Body>
  </Table>
);

/**
 * Per-recipient delivery issue drill-down rendered below the Campaign report
 * ledger, with tabs for each failure category, cursor pagination, and
 * formula-safe CSV export.
 */
export const CampaignDeliveryIssues = ({
  campaignId,
  organizationId,
  report,
}: {
  readonly campaignId: CampaignId;
  readonly organizationId: OrganizationId;
  readonly report: CampaignReport;
}) => {
  const sectionRef = useRef<HTMLElement>(null);
  const tabsId = useId();

  const isPhone = useSyncExternalStore(
    subscribePhoneMedia,
    getIsPhone,
    () => false
  );

  const tabRefs = useRef<
    Partial<Record<CampaignDeliveryIssueType, HTMLButtonElement | null>>
  >({});

  const [activeType, setActiveType] = useState<CampaignDeliveryIssueType>(() =>
    defaultIssueType(report)
  );

  const [cursor, setCursor] = useState<PageCursor<ContactId> | undefined>(
    undefined
  );

  const [exporting, setExporting] = useState(false);
  const exportControllerRef = useRef<AbortController | null>(null);

  const toasts = useConfirmationToast();

  const exportToast = useProblemToast(
    "campaign-issues-export",
    `${campaignId}:${activeType}`
  );

  useEffect(
    () => () => {
      exportControllerRef.current?.abort();
      exportControllerRef.current = null;
    },
    []
  );

  const activeTab = ISSUE_TAB_BY_TYPE[activeType];
  const activeCount = countForType(report, activeType);

  const query =
    cursor === undefined
      ? { type: activeType }
      : { ...cursor, type: activeType };

  const issuesQuery = useCampaignDeliveryIssues(
    organizationId,
    campaignId,
    query
  );

  const selectType = (nextType: CampaignDeliveryIssueType) => {
    exportControllerRef.current?.abort();
    exportControllerRef.current = null;
    setExporting(false);
    setActiveType(nextType);
    setCursor(undefined);
  };

  const handleTabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number
  ) => {
    let nextIndex: number | null = null;

    if (event.key === "ArrowRight") {
      nextIndex = (index + 1) % ISSUE_TABS.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (index - 1 + ISSUE_TABS.length) % ISSUE_TABS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = ISSUE_TABS.length - 1;
    }

    if (nextIndex === null) {
      return;
    }

    const nextTab = ISSUE_TABS[nextIndex];

    if (nextTab === undefined) {
      return;
    }

    event.preventDefault();
    selectType(nextTab.type);
    tabRefs.current[nextTab.type]?.focus();
  };

  const handleExport = async () => {
    if (exporting || activeCount === 0) {
      return;
    }

    exportControllerRef.current?.abort();
    const controller = new AbortController();
    exportControllerRef.current = controller;

    exportToast.clear();
    setExporting(true);

    try {
      const { issues, truncated } = await collectAllIssues(
        organizationId,
        campaignId,
        activeType,
        controller.signal
      );

      if (controller.signal.aborted) {
        return;
      }

      downloadCsvFile(
        `campaign-${campaignId}-${activeType}.csv`,
        CSV_HEADERS,
        issues.map((issue) => [
          issue.email ?? "",
          issue.type,
          issue.reason ?? ISSUE_TAB_BY_TYPE[issue.type].fallbackReason,
          issue.suppressed ? "Suppressed" : "Not suppressed",
          issue.recordedAt === null ? "" : DateTime.formatIso(issue.recordedAt),
        ])
      );

      if (truncated) {
        toasts.add({
          description: `Export capped at ${MAX_EXPORT_PAGES} pages to protect browser memory.`,
          title: `Exported first ${formatCount(issues.length)} issues`,
        });
      }

      if (exportControllerRef.current === controller) {
        exportControllerRef.current = null;
        setExporting(false);
      }
    } catch (error) {
      if (controller.signal.aborted) {
        return;
      }

      if (exportControllerRef.current === controller) {
        exportControllerRef.current = null;
        setExporting(false);
      }

      exportToast.show({
        description:
          error instanceof Error
            ? exportIssuesErrorMessage(error)
            : EXPORT_FALLBACK_MESSAGE,
        title: "Couldn’t export delivery issues",
      });
    }
  };

  const selectItems: Record<CampaignDeliveryIssueType, string> = {
    complaint: `Complaints (${formatCount(report.complained)})`,
    failed: `Couldn’t be sent (${formatCount(report.failed)})`,
    "hard-bounce": `Hard bounces (${formatCount(report.hardBounced)})`,
    "soft-bounce": `Soft bounces (${formatCount(report.softBounced)})`,
  };

  const page = issuesQuery.data;

  let body: React.ReactNode;
  let footer: React.ReactNode;

  if (loadingFirstTime(issuesQuery)) {
    body = (
      <output
        aria-label="Loading delivery issues"
        className="flex min-h-36 items-center justify-center"
      >
        <PatchLoader />
      </output>
    );
  } else if (page === undefined || issuesQuery.isError) {
    body = (
      <LoadFailed
        description="Mailquilt couldn’t load the contacts affected by this delivery issue. Try again."
        onRetry={() => {
          void issuesQuery.refetch();
        }}
        restoreFocusTo={sectionRef}
        retrying={issuesQuery.isFetching}
        title="Couldn’t load delivery issues"
      />
    );
  } else if (page.issues.length === 0) {
    body = (
      <EmptyState
        description={activeTab.emptyDescription}
        icon="slot"
        title={activeTab.emptyTitle}
      />
    );
  } else {
    body = (
      <IssueRowsTable
        fallbackReason={activeTab.fallbackReason}
        issues={page.issues}
      />
    );
    footer = (
      <CursorPager
        label={`Pages of ${activeTab.label.toLowerCase()}`}
        loading={issuesQuery.isFetching}
        next={page.next}
        onPage={setCursor}
        previous={page.previous}
        shown={page.issues.length}
        start={page.start}
        total={page.total}
        totalCapped={page.totalCapped}
      />
    );
  }

  return (
    <section
      aria-label="Delivery issues"
      className="mb-8 flex flex-col gap-3 outline-none"
      ref={sectionRef}
      tabIndex={-1}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base leading-none font-semibold text-kumo-strong">
          Delivery issues
        </h2>
        <BusyButton
          busy={exporting}
          busyLabel="Exporting…"
          className="h-8 max-sm:h-9"
          disabled={activeCount === 0}
          onClick={() => {
            void handleExport();
          }}
          size="sm"
          type="button"
          variant="secondary"
        >
          <DownloadSimpleIcon aria-hidden="true" className="size-3.5" />
          Export CSV
        </BusyButton>
      </div>

      {isPhone ? (
        <div className="sm:hidden">
          <LabeledSelect
            aria-label="Delivery issue type"
            className="w-full"
            items={selectItems}
            onValueChange={(value) => {
              if (isIssueType(value)) {
                selectType(value);
              }
            }}
            value={activeType}
          >
            {ISSUE_TABS.map((tab) => (
              <LabeledSelect.Option key={tab.type} value={tab.type}>
                {selectItems[tab.type]}
              </LabeledSelect.Option>
            ))}
          </LabeledSelect>
        </div>
      ) : (
        <div className="hidden sm:block">
          <div
            aria-label="Delivery issue type"
            className="mq-auto-tabs h-8"
            role="tablist"
          >
            {ISSUE_TABS.map((tab, index) => {
              const count = countForType(report, tab.type);
              const selected = activeType === tab.type;

              return (
                <button
                  aria-controls={`${tabsId}-panel`}
                  aria-selected={selected}
                  className="mq-auto-tab h-full!"
                  id={`${tabsId}-tab-${tab.type}`}
                  key={tab.type}
                  onClick={() => selectType(tab.type)}
                  onKeyDown={(event) => handleTabKeyDown(event, index)}
                  ref={(node) => {
                    tabRefs.current[tab.type] = node;
                  }}
                  role="tab"
                  tabIndex={selected ? 0 : -1}
                  type="button"
                >
                  <span>{tab.label}</span>
                  <span className="text-xs font-normal text-kumo-subtle tabular-nums">
                    {formatCount(count)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div
        aria-labelledby={isPhone ? undefined : `${tabsId}-tab-${activeType}`}
        id={`${tabsId}-panel`}
        role={isPhone ? undefined : "tabpanel"}
      >
        <TableRegion
          bordered
          busy={issuesQuery.isPlaceholderData}
          footer={footer}
          label={activeTab.label}
        >
          {body}
        </TableRegion>
      </div>
    </section>
  );
};
