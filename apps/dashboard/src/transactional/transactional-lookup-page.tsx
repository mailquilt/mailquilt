/* oxlint-disable jsx-a11y/prefer-tag-over-role -- WARNING: responsive CSS Grid tables use explicit table/rowgroup/row/columnheader/cell ARIA roles so mobile restacking preserves table semantics in Safari. */
import { Banner, Button, Input } from "@cloudflare/kumo";
import { MAX_CONTACT_SEARCH_LENGTH } from "@repo/domain";
import type {
  Organization,
  ProviderConnection,
  ProviderConnectionId,
  SendingDomain,
  TemplateId,
  TransactionalMessage,
  TransactionalMessageId,
  TransactionalMessageStatus,
} from "@repo/domain";
import { Link } from "@tanstack/react-router";
import { Predicate } from "effect";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { formatCappedCount, formatDay } from "../audience/format.ts";
import { LabeledSelect } from "../audience/labeled-select.tsx";
import { SquareChip } from "../brand/quilt-block.tsx";
import { useSendingDomains } from "../domains/domains-api.ts";
import { useT } from "../i18n/i18n-context.tsx";
import {
  CaretRightIcon,
  CodeIcon,
  MagnifyingGlassIcon,
  WarningIcon,
  XIcon,
} from "../icons/icons.tsx";
import { useDialog } from "../layout/action-dialog.tsx";
import { Breakable } from "../layout/breakable.tsx";
import { CursorPager } from "../layout/cursor-pager.tsx";
import {
  currentCalendarDayInTimeZone,
  DateRangePicker,
  detectViewerTimeZone,
} from "../layout/date-range-picker.tsx";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { TableRegion, Toolbar } from "../layout/table-region.tsx";
import { UnderlineTabs } from "../layout/tabs.tsx";
import { useProviderConnections } from "../providers/providers-api.ts";
import { useAllTemplates } from "../templates/templates-api.ts";
import {
  buildAnalyticsSearchForRange,
  resolveActiveRangeState,
  TransactionalAnalyticsView,
} from "./transactional-analytics-view.tsx";
import {
  useTransactionalMessage,
  useTransactionalPage,
} from "./transactional-api.ts";
import {
  TransactionalInspector,
  TransactionalStatusLabel,
} from "./transactional-inspector.tsx";
import {
  TransactionalQuickstartCard,
  TransactionalQuickstartDialog,
} from "./transactional-quickstart.tsx";
import type { SentTransactionalTest } from "./transactional-quickstart.tsx";
import type { TransactionalSearch } from "./transactional-search.ts";

const ALL_STATUS = "__all_status__";
const ALL_TEMPLATES = "__all_templates__";
const SEARCH_DEBOUNCE_MS = 250;

const STATUSES: readonly TransactionalMessageStatus[] = [
  "scheduled",
  "queued",
  "sending",
  "sent",
  "failed",
  "cancelled",
  "sandbox",
];

type StatusSelectKey = typeof ALL_STATUS | TransactionalMessageStatus;

const transactionalStatusKey = (status: TransactionalMessageStatus) => {
  const map = {
    cancelled: "transactionalStatusCancelled",
    failed: "transactionalStatusFailed",
    queued: "transactionalStatusQueued",
    sandbox: "transactionalStatusSandbox",
    scheduled: "transactionalStatusScheduled",
    sending: "transactionalStatusSending",
    sent: "transactionalStatusSent",
  } as const;

  return map[status];
};

const isTransactionalStatus = (
  value: string
): value is TransactionalMessageStatus =>
  STATUSES.some((candidate) => candidate === value);

const hasActiveFilters = (search: TransactionalSearch) =>
  search.search !== undefined ||
  search.status !== undefined ||
  search.templateId !== undefined;

const withoutCursors = (search: TransactionalSearch) => {
  const { after: _a, before: _b, ...rest } = search;

  return rest satisfies TransactionalSearch;
};

const normalizeSearchQuery = (raw: string) => {
  const cleaned = raw.replaceAll("\0", "").trim();

  if (cleaned === "") {
    return;
  }

  return cleaned.slice(0, MAX_CONTACT_SEARCH_LENGTH);
};

const TransactionalSearchInput = ({
  onApply,
  value,
}: {
  readonly onApply: (next: string | undefined) => void;
  readonly value: string | undefined;
}) => {
  const tSending = useT("sending");
  const [draft, setDraft] = useState(value ?? "");
  const [syncedValue, setSyncedValue] = useState(value);
  const inputRef = useRef<HTMLInputElement>(null);
  const onApplyRef = useRef(onApply);

  useEffect(() => {
    onApplyRef.current = onApply;
  }, [onApply]);

  if (syncedValue !== value) {
    setSyncedValue(value);
    setDraft(value ?? "");
  }

  useEffect(() => {
    const normalized = normalizeSearchQuery(draft);

    if (normalized === value) {
      return;
    }

    const timer = setTimeout(
      () => onApplyRef.current(normalized),
      SEARCH_DEBOUNCE_MS
    );

    return () => clearTimeout(timer);
  }, [draft, value]);

  return (
    <search className="min-w-56 flex-1 max-sm:w-full sm:max-w-xs">
      <form
        className="relative w-full"
        onSubmit={(event) => {
          event.preventDefault();
          onApply(normalizeSearchQuery(draft));
        }}
      >
        <MagnifyingGlassIcon
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-kumo-subtle"
        />
        <Input
          aria-label={tSending("transactionalSearchAria")}
          className="w-full pr-8 pl-9 max-sm:text-lg pointer-coarse:text-lg"
          maxLength={MAX_CONTACT_SEARCH_LENGTH}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={tSending("transactionalSearchPlaceholder")}
          ref={inputRef}
          type="search"
          value={draft}
        />
        {draft === "" ? null : (
          <button
            aria-label={tSending("transactionalClearSearchAria")}
            className="mq-press absolute top-1/2 right-2 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-kumo-subtle hover:text-kumo-strong focus-visible:outline-2 focus-visible:outline-kumo-focus"
            onClick={() => {
              setDraft("");
              onApply(undefined);
              inputRef.current?.focus();
            }}
            type="button"
          >
            <XIcon aria-hidden="true" className="size-3.5" />
          </button>
        )}
      </form>
    </search>
  );
};

const NoDefaultProviderBanner = () => {
  const tSending = useT("sending");

  return (
    <div className="mb-5">
      <Banner
        description={
          <>
            Transactional API sends need a default provider connection.{" "}
            <Link
              className="font-medium underline underline-offset-2 focus-visible:rounded focus-visible:outline-2 focus-visible:outline-kumo-focus"
              to="/providers"
            >
              {tSending("transactionalNoDefaultProviderLink")}
            </Link>
          </>
        }
        icon={<WarningIcon />}
        title={tSending("transactionalNoDefaultProviderTitle")}
        variant="alert"
      />
    </div>
  );
};

const TransactionalFiltersToolbar = ({
  onSearch,
  search,
  templateItems,
  templateOptions,
}: {
  readonly onSearch: (next: TransactionalSearch) => void;
  readonly search: TransactionalSearch;
  readonly templateItems: Readonly<Record<string, string>>;
  readonly templateOptions: readonly (readonly [TemplateId, string])[];
}) => {
  const tSending = useT("sending");

  const statusItems = useMemo<Record<StatusSelectKey, string>>(
    () => ({
      [ALL_STATUS]: tSending("transactionalFilterAllStatuses"),
      cancelled: tSending("transactionalStatusCancelled"),
      failed: tSending("transactionalStatusFailed"),
      queued: tSending("transactionalStatusQueued"),
      sandbox: tSending("transactionalStatusSandbox"),
      scheduled: tSending("transactionalStatusScheduled"),
      sending: tSending("transactionalStatusSending"),
      sent: tSending("transactionalStatusSent"),
    }),
    [tSending]
  );

  const hasUnknownTemplate =
    search.templateId !== undefined &&
    !templateOptions.some(([id]) => id === search.templateId);

  return (
    <Toolbar>
      <TransactionalSearchInput
        onApply={(nextQuery) => {
          const base = withoutCursors(search);

          if (nextQuery === undefined) {
            const { search: _removed, ...rest } = base;
            onSearch(rest);
          } else {
            onSearch({ ...base, search: nextQuery });
          }
        }}
        value={search.search}
      />

      <div className="w-full sm:w-40">
        <LabeledSelect
          aria-label={tSending("transactionalFilterByStatusAria")}
          className="w-full"
          items={statusItems}
          onValueChange={(value) => {
            if (!Predicate.isString(value)) {
              return;
            }

            const { status: _removed, ...rest } = withoutCursors(search);

            const nextStatus =
              value !== ALL_STATUS && isTransactionalStatus(value)
                ? value
                : undefined;

            onSearch(
              nextStatus === undefined ? rest : { ...rest, status: nextStatus }
            );
          }}
          value={search.status ?? ALL_STATUS}
        >
          <LabeledSelect.Option value={ALL_STATUS}>
            {tSending("transactionalFilterAllStatuses")}
          </LabeledSelect.Option>
          {STATUSES.map((status) => (
            <LabeledSelect.Option key={status} value={status}>
              {statusItems[status]}
            </LabeledSelect.Option>
          ))}
        </LabeledSelect>
      </div>

      {templateOptions.length > 0 || hasUnknownTemplate ? (
        <div className="w-full sm:w-48">
          <LabeledSelect
            aria-label={tSending("transactionalFilterByTemplateAria")}
            className="w-full"
            items={templateItems}
            onValueChange={(value) => {
              if (!Predicate.isString(value)) {
                return;
              }

              const { templateId: _removed, ...rest } = withoutCursors(search);

              if (value === ALL_TEMPLATES) {
                onSearch(rest);

                return;
              }

              const matched = templateOptions.find(([id]) => id === value);
              const nextTemplateId = matched?.[0] ?? search.templateId;

              onSearch(
                nextTemplateId === undefined
                  ? rest
                  : { ...rest, templateId: nextTemplateId }
              );
            }}
            value={search.templateId ?? ALL_TEMPLATES}
          >
            <LabeledSelect.Option value={ALL_TEMPLATES}>
              {tSending("transactionalFilterAllTemplates")}
            </LabeledSelect.Option>
            {templateOptions.map(([id, name]) => (
              <LabeledSelect.Option key={id} value={id}>
                {name}
              </LabeledSelect.Option>
            ))}
            {hasUnknownTemplate && search.templateId !== undefined ? (
              <LabeledSelect.Option value={search.templateId}>
                {tSending("transactionalFilterSelectedTemplate")}
              </LabeledSelect.Option>
            ) : null}
          </LabeledSelect>
        </div>
      ) : null}
    </Toolbar>
  );
};

const TransactionalFeedRows = ({
  messages,
  onRowButtonRef,
  onSelectMessage,
  selectedMessageId,
  selectedRowRef,
  templatesById,
}: {
  readonly messages: readonly TransactionalMessage[];
  readonly onRowButtonRef: (
    messageId: TransactionalMessageId,
    node: HTMLButtonElement | null
  ) => void;
  readonly onSelectMessage: (messageId: TransactionalMessageId) => void;
  readonly selectedMessageId: TransactionalMessageId | undefined;
  readonly selectedRowRef: React.RefObject<HTMLElement | null>;
  readonly templatesById: ReadonlyMap<TemplateId, string>;
}) => {
  const tSending = useT("sending");

  return (
    <div aria-label={tSending("transactionalRegionLabel")} role="table">
      <div
        className="hidden border-b border-kumo-hairline bg-kumo-elevated sm:block"
        role="rowgroup"
      >
        <div
          className="grid grid-cols-[minmax(0,1.4fr)_5.5rem_minmax(0,0.85fr)_5.25rem_1.25rem] items-center gap-3 px-4 py-2.5 text-sm font-medium text-kumo-subtle 2xl:grid-cols-[minmax(0,1.6fr)_6rem_minmax(0,0.9fr)_6rem_1.25rem]"
          role="row"
        >
          <div role="columnheader">
            {tSending("transactionalColRecipientSubject")}
          </div>
          <div role="columnheader">{tSending("transactionalColStatus")}</div>
          <div role="columnheader">{tSending("transactionalColTemplate")}</div>
          <div className="text-right" role="columnheader">
            {tSending("transactionalColSent")}
          </div>
          <div role="columnheader">
            <span className="sr-only">
              {tSending("transactionalColInspect")}
            </span>
          </div>
        </div>
      </div>

      <div role="rowgroup">
        {messages.map((message) => {
          const isSelected = selectedMessageId === message.id;

          const sentLabel = formatDay(
            message.sentAt ?? message.scheduledFor ?? message.createdAt
          );

          const knownTemplateName =
            message.templateId === null
              ? null
              : templatesById.get(message.templateId);

          const isDeletedTemplateFallback =
            message.templateId !== null && knownTemplateName === undefined;

          const templateLabel =
            message.templateId === null
              ? tSending("transactionalInlineHtml")
              : (knownTemplateName ?? message.templateId);

          return (
            <div
              className="mq-run-row relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-b border-kumo-hairline px-4 py-3 last:border-b-0 hover:bg-kumo-elevated has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-kumo-focus sm:grid-cols-[minmax(0,1.4fr)_5.5rem_minmax(0,0.85fr)_5.25rem_1.25rem] sm:gap-3 2xl:grid-cols-[minmax(0,1.6fr)_6rem_minmax(0,0.9fr)_6rem_1.25rem]"
              data-selected={isSelected ? "true" : undefined}
              key={message.id}
              role="row"
            >
              <div className="min-w-0" role="cell">
                <button
                  aria-current={isSelected ? "true" : undefined}
                  aria-label={`Inspect message to ${message.to}, ${tSending(transactionalStatusKey(message.status))}, ${message.subject}`}
                  className="block w-full cursor-pointer text-left after:absolute after:inset-0 focus-visible:outline-none"
                  onClick={(event) => {
                    selectedRowRef.current = event.currentTarget;
                    onSelectMessage(message.id);
                  }}
                  ref={(node) => onRowButtonRef(message.id, node)}
                  type="button"
                >
                  <span className="block text-base font-medium text-kumo-strong">
                    <Breakable value={message.to} />
                  </span>
                  <span className="mt-0.5 flex items-baseline justify-between gap-2 text-sm text-kumo-subtle">
                    <span className="min-w-0 truncate">{message.subject}</span>
                    <span className="shrink-0 tabular-nums sm:hidden">
                      {sentLabel}
                    </span>
                  </span>
                  {message.attachments.length > 0 ||
                  message.cc.length > 0 ||
                  message.bcc.length > 0 ||
                  message.bodyRedactedAt !== null ? (
                    <span className="mt-1 flex flex-wrap items-center gap-1.5">
                      {message.attachments.length > 0 ? (
                        <SquareChip>
                          {message.attachments.length}{" "}
                          {message.attachments.length === 1
                            ? "attachment"
                            : "attachments"}
                        </SquareChip>
                      ) : null}
                      {message.cc.length + message.bcc.length > 0 ? (
                        <SquareChip>
                          +{message.cc.length + message.bcc.length} cc/bcc
                        </SquareChip>
                      ) : null}
                      {message.bodyRedactedAt === null ? null : (
                        <SquareChip>
                          {tSending("transactionalRedactedChip")}
                        </SquareChip>
                      )}
                    </span>
                  ) : null}
                </button>
              </div>

              <div className="flex justify-end sm:justify-start" role="cell">
                <TransactionalStatusLabel status={message.status} />
              </div>

              <div
                className="hidden min-w-0 text-base text-kumo-subtle sm:block"
                role="cell"
              >
                {isDeletedTemplateFallback ? (
                  <code className="mq-inline-mono block truncate text-xs text-kumo-subtle">
                    {templateLabel}
                  </code>
                ) : (
                  <span className="block truncate">{templateLabel}</span>
                )}
              </div>

              <div
                className="hidden text-right text-sm text-kumo-subtle tabular-nums sm:block"
                role="cell"
              >
                {sentLabel}
              </div>

              <div
                className={`hidden justify-end sm:flex ${isSelected ? "text-kumo-strong" : "text-kumo-subtle"}`}
                role="cell"
              >
                <CaretRightIcon aria-hidden="true" className="size-4" />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

const buildTemplateItems = (
  templateOptions: readonly (readonly [TemplateId, string])[],
  templatesById: ReadonlyMap<TemplateId, string>,
  selectedTemplateId: TemplateId | undefined,
  labels: {
    readonly allTemplates: string;
    readonly selectedTemplate: string;
  }
) => {
  const entries: (readonly [string, string])[] = [
    [ALL_TEMPLATES, labels.allTemplates],
    ...templateOptions,
  ];

  if (
    selectedTemplateId !== undefined &&
    !templatesById.has(selectedTemplateId)
  ) {
    entries.push([selectedTemplateId, labels.selectedTemplate]);
  }

  return Object.fromEntries(entries);
};

const mergeFreshSelected = (
  rows: readonly TransactionalMessage[],
  freshSelected: TransactionalMessage | null
) => {
  if (freshSelected === null) {
    return rows;
  }

  return rows.map((row) => (row.id === freshSelected.id ? freshSelected : row));
};

const TransactionalPageBody = ({
  defaultTransactionalProvider,
  displayedMessages,
  domains,
  domainsFailed,
  domainsLoaded,
  domainsPending,
  failed,
  onClearSentTest,
  onRetryPrerequisites,
  onRowButtonRef,
  onSearch,
  onSelectMessage,
  onSentTest,
  onViewSentTestInLog,
  organizationId,
  page,
  providersFailed,
  providersPending,
  retryingPrerequisites,
  search,
  selectedMessageId,
  selectedRowRef,
  sentTest,
  showQuickstart,
  templateItems,
  templateOptions,
  templatesById,
  total,
}: {
  readonly defaultTransactionalProvider: ProviderConnection | undefined;
  readonly displayedMessages: readonly TransactionalMessage[];
  readonly domains: readonly SendingDomain[] | undefined;
  readonly domainsFailed: boolean;
  readonly domainsLoaded: boolean;
  readonly domainsPending: boolean;
  readonly failed: boolean;
  readonly onClearSentTest: () => void;
  readonly onRetryPrerequisites: () => void;
  readonly onRowButtonRef: (
    messageId: TransactionalMessageId,
    node: HTMLButtonElement | null
  ) => void;
  readonly onSearch: (next: TransactionalSearch) => void;
  readonly onSelectMessage: (messageId: TransactionalMessageId) => void;
  readonly onSentTest: (sent: SentTransactionalTest) => void;
  readonly onViewSentTestInLog: (messageId: TransactionalMessageId) => void;
  readonly organizationId: Organization["id"];
  readonly page: ReturnType<typeof useTransactionalPage>;
  readonly providersFailed: boolean;
  readonly providersPending: boolean;
  readonly retryingPrerequisites: boolean;
  readonly search: TransactionalSearch;
  readonly selectedMessageId: TransactionalMessageId | undefined;
  readonly selectedRowRef: React.RefObject<HTMLElement | null>;
  readonly sentTest: SentTransactionalTest | null;
  readonly showQuickstart: boolean;
  readonly templateItems: Readonly<Record<string, string>>;
  readonly templateOptions: readonly (readonly [TemplateId, string])[];
  readonly templatesById: ReadonlyMap<TemplateId, string>;
  readonly total: number;
}) => {
  const tSending = useT("sending");

  if (failed || page.data === undefined) {
    return (
      <TableRegion bordered label={tSending("transactionalRegionLabel")}>
        <LoadFailed
          onRetry={() => {
            void page.refetch();
          }}
          retrying={page.isFetching}
          title={tSending("transactionalLoadFailedTitle")}
        />
      </TableRegion>
    );
  }

  if (showQuickstart) {
    return (
      <TableRegion bordered label={tSending("transactionalRegionLabel")}>
        <TransactionalQuickstartCard
          defaultProvider={defaultTransactionalProvider}
          domains={domains}
          domainsFailed={domainsFailed}
          domainsLoaded={domainsLoaded}
          domainsPending={domainsPending}
          onClearSent={onClearSentTest}
          onRetryPrerequisites={onRetryPrerequisites}
          onSent={onSentTest}
          onViewInLog={onViewSentTestInLog}
          organizationId={organizationId}
          providersFailed={providersFailed}
          providersPending={providersPending}
          retryingPrerequisites={retryingPrerequisites}
          sentTest={sentTest}
        />
      </TableRegion>
    );
  }

  const toolbar = (
    <TransactionalFiltersToolbar
      onSearch={onSearch}
      search={search}
      templateItems={templateItems}
      templateOptions={templateOptions}
    />
  );

  if (total === 0) {
    return (
      <>
        {toolbar}
        <TableRegion
          bordered
          busy={page.isPlaceholderData}
          label={tSending("transactionalRegionLabel")}
        >
          <EmptyState
            actions={
              <Button onClick={() => onSearch({})} variant="secondary">
                {tSending("transactionalActionClearFilters")}
              </Button>
            }
            description={tSending("transactionalNoMatchesDescription")}
            title={tSending("transactionalNoMatchesTitle")}
          />
        </TableRegion>
      </>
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
            label={tSending("transactionalPagerLabel")}
            loading={page.isPlaceholderData}
            next={shown.next}
            onPage={(cursor) =>
              onSearch({
                ...withoutCursors(search),
                ...cursor,
              })
            }
            previous={shown.previous}
            shown={displayedMessages.length}
            start={shown.start}
            total={shown.total}
            totalCapped={shown.totalCapped}
          />
        }
        label={tSending("transactionalRegionLabel")}
      >
        <TransactionalFeedRows
          messages={displayedMessages}
          onRowButtonRef={onRowButtonRef}
          onSelectMessage={onSelectMessage}
          selectedMessageId={selectedMessageId}
          selectedRowRef={selectedRowRef}
          templatesById={templatesById}
        />
      </TableRegion>
    </>
  );
};

const useTransactionalReferenceMaps = (
  organizationId: Organization["id"],
  selectedTemplateId: TemplateId | undefined,
  templateLabels: {
    readonly allTemplates: string;
    readonly selectedTemplate: string;
  }
) => {
  const providersQuery = useProviderConnections(organizationId);
  const domainsQuery = useSendingDomains(organizationId);
  const templatesQuery = useAllTemplates(organizationId);

  const defaultTransactionalProvider = useMemo(
    () =>
      providersQuery.data?.find(
        (connection) => connection.defaultForTransactional
      ),
    [providersQuery.data]
  );

  const providersById = useMemo(() => {
    const map = new Map<ProviderConnectionId, string>();

    for (const connection of providersQuery.data ?? []) {
      map.set(connection.id, connection.name);
    }

    return map;
  }, [providersQuery.data]);

  const templateOptions = useMemo(
    () =>
      (templatesQuery.data ?? []).map(
        (template) => [template.id, template.name] as const
      ),
    [templatesQuery.data]
  );

  const templatesById = useMemo(() => {
    const map = new Map<TemplateId, string>();

    for (const [id, name] of templateOptions) {
      map.set(id, name);
    }

    return map;
  }, [templateOptions]);

  const templateItems = useMemo(
    () =>
      buildTemplateItems(
        templateOptions,
        templatesById,
        selectedTemplateId,
        templateLabels
      ),
    [selectedTemplateId, templateLabels, templateOptions, templatesById]
  );

  return {
    defaultTransactionalProvider,
    domains: domainsQuery.data,
    domainsFailed: failedWithoutRealData(domainsQuery),
    domainsLoaded: domainsQuery.isSuccess,
    domainsPending: loadingFirstTime(domainsQuery),
    missingDefaultProvider:
      providersQuery.isSuccess && defaultTransactionalProvider === undefined,
    providersById,
    providersFailed: failedWithoutRealData(providersQuery),
    providersLoaded: providersQuery.isSuccess,
    providersPending: loadingFirstTime(providersQuery),
    retryPrerequisites: () => {
      if (providersQuery.isError) {
        void providersQuery.refetch();
      }

      if (domainsQuery.isError) {
        void domainsQuery.refetch();
      }
    },
    retryingPrerequisites: providersQuery.isFetching || domainsQuery.isFetching,
    templateItems,
    templateOptions,
    templatesById,
  };
};

const searchFilterKey = (search: TransactionalSearch) =>
  JSON.stringify({
    search: search.search,
    status: search.status,
    templateId: search.templateId,
  });

const computeTransactionalView = (input: {
  readonly data: unknown;
  readonly failed: boolean;
  readonly filtered: boolean;
  readonly quickstartHold: boolean;
  readonly total: number;
  readonly totalCapped?: boolean | undefined;
}) => {
  const { data, failed, filtered, quickstartHold, total, totalCapped } = input;
  const loaded = !failed && data !== undefined;
  const isEmpty = loaded && total === 0 && !filtered;
  const showQuickstart = loaded && (isEmpty || quickstartHold);

  return {
    showQuickstart,
    titleDetail:
      total === 0 || showQuickstart
        ? undefined
        : formatCappedCount(total, totalCapped),
  };
};

const TransactionalHeaderActions = ({
  onOpenQuickstart,
  onReturnToLog,
  quickstartButtonRef,
  quickstartHold,
  sentTest,
  showQuickstart,
  total,
}: {
  readonly onOpenQuickstart: () => void;
  readonly onReturnToLog: () => void;
  readonly quickstartButtonRef: React.RefObject<HTMLButtonElement | null>;
  readonly quickstartHold: boolean;
  readonly sentTest: SentTransactionalTest | null;
  readonly showQuickstart: boolean;
  readonly total: number;
}) => {
  const tSending = useT("sending");

  if (showQuickstart && quickstartHold && total > 0 && sentTest === null) {
    return (
      <Button onClick={onReturnToLog} variant="secondary">
        {tSending("transactionalActionViewLog")}
      </Button>
    );
  }

  if (showQuickstart) {
    return null;
  }

  return (
    <Button
      icon={CodeIcon}
      onClick={onOpenQuickstart}
      ref={quickstartButtonRef}
      variant="secondary"
    >
      {tSending("transactionalActionApiQuickstart")}
    </Button>
  );
};

const isTransactionalTab = (value: string): value is "recent" | "analytics" =>
  value === "recent" || value === "analytics";

const buildTransactionalTabs = (
  tabsId: string,
  activeTab: "recent" | "analytics",
  labels: {
    readonly analytics: string;
    readonly recent: string;
  }
) => [
  {
    label: labels.recent,
    render: (props: React.ComponentPropsWithoutRef<"button">) => (
      <button
        {...props}
        aria-controls={
          activeTab === "recent" ? `${tabsId}-panel-recent` : undefined
        }
        id={`${tabsId}-tab-recent`}
        type="button"
      />
    ),
    value: "recent",
  },
  {
    label: labels.analytics,
    render: (props: React.ComponentPropsWithoutRef<"button">) => (
      <button
        {...props}
        aria-controls={
          activeTab === "analytics" ? `${tabsId}-panel-analytics` : undefined
        }
        id={`${tabsId}-tab-analytics`}
        type="button"
      />
    ),
    value: "analytics",
  },
];

const focusMain = () => {
  requestAnimationFrame(() => {
    document
      .querySelector<HTMLElement>("#main")
      ?.focus({ preventScroll: true });
  });
};

const shouldSyncShownSearch = (
  isRecentTab: boolean,
  page: ReturnType<typeof useTransactionalPage>,
  shownSearch: TransactionalSearch,
  search: TransactionalSearch
) =>
  isRecentTab &&
  page.data !== undefined &&
  !page.isPlaceholderData &&
  searchFilterKey(shownSearch) !== searchFilterKey(search);

const resolveLookupState = ({
  isAnalytics,
  missingDefaultProvider,
  page,
  quickstartHold,
  shownSearch,
}: {
  readonly isAnalytics: boolean;
  readonly missingDefaultProvider: boolean;
  readonly page: ReturnType<typeof useTransactionalPage>;
  readonly quickstartHold: boolean;
  readonly shownSearch: TransactionalSearch;
}) => {
  const failed = failedWithoutRealData(page);
  const total = failed ? 0 : (page.data?.total ?? 0);

  const { showQuickstart, titleDetail } = computeTransactionalView({
    data: page.data,
    failed,
    filtered: hasActiveFilters(shownSearch),
    quickstartHold,
    total,
    totalCapped: !failed && page.data?.totalCapped === true,
  });

  return {
    failed,
    headerTitleDetail: isAnalytics ? undefined : titleDetail,
    showMissingProviderBanner:
      !isAnalytics && missingDefaultProvider && !showQuickstart,
    showQuickstart,
    showRecentQuickstart: !isAnalytics && showQuickstart,
    total,
  };
};

/**
 * Activity feed, delivery analytics, and inspector for `/transactional`:
 * switch between `Recent sends` (default) and `Analytics`, search/filter/page
 * through one-to-one API emails, inspect delivery details in a responsive
 * overlay sheet without shifting the table, and copy the organization-scoped
 * cURL quickstart.
 */
export const TransactionalLookupPage = ({
  onSearch,
  organization,
  search,
}: {
  readonly onSearch: (next: TransactionalSearch) => void;
  readonly organization: Organization;
  readonly search: TransactionalSearch;
}) => {
  const tSending = useT("sending");
  const tabsId = useId();
  const isAnalytics = search.tab === "analytics";
  const activeTab = isAnalytics ? "analytics" : "recent";
  const viewerTimeZone = useMemo(() => detectViewerTimeZone(), []);

  const todayInTz = useMemo(
    () => currentCalendarDayInTimeZone(viewerTimeZone),
    [viewerTimeZone]
  );

  const analyticsRange = resolveActiveRangeState(search, todayInTz);
  const quickstart = useDialog();
  const quickstartButtonRef = useRef<HTMLButtonElement>(null);
  const selectedRowRef = useRef<HTMLElement | null>(null);

  const rowButtonsRef = useRef(
    new Map<TransactionalMessageId, HTMLButtonElement>()
  );

  const [sentTest, setSentTest] = useState<SentTransactionalTest | null>(null);
  const [quickstartHold, setQuickstartHold] = useState(false);

  const page = useTransactionalPage(organization.id, search, {
    enabled: !isAnalytics,
  });

  const selectedMessageId = isAnalytics ? undefined : search.messageId;

  const selectedMessageQuery = useTransactionalMessage(
    organization.id,
    selectedMessageId
  );

  const templateLabels = useMemo(
    () => ({
      allTemplates: tSending("transactionalFilterAllTemplates"),
      selectedTemplate: tSending("transactionalFilterSelectedTemplate"),
    }),
    [tSending]
  );

  const refs = useTransactionalReferenceMaps(
    organization.id,
    search.templateId,
    templateLabels
  );

  const [shownSearch, setShownSearch] = useState(search);

  if (shouldSyncShownSearch(!isAnalytics, page, shownSearch, search)) {
    setShownSearch(search);
  }

  const freshSelected = selectedMessageQuery.data ?? null;

  const displayedMessages = useMemo(
    () => mergeFreshSelected(page.data?.messages ?? [], freshSelected),
    [freshSelected, page.data?.messages]
  );

  const selectedIndex =
    selectedMessageId === undefined
      ? -1
      : displayedMessages.findIndex((row) => row.id === selectedMessageId);

  const previousMessageId =
    selectedIndex > 0 ? displayedMessages[selectedIndex - 1]?.id : undefined;

  const nextMessageId =
    selectedIndex >= 0 && selectedIndex < displayedMessages.length - 1
      ? displayedMessages[selectedIndex + 1]?.id
      : undefined;

  useEffect(() => {
    if (selectedMessageId === undefined) {
      return;
    }

    const rowButton = rowButtonsRef.current.get(selectedMessageId);

    if (rowButton !== undefined) {
      selectedRowRef.current = rowButton;
    }
  }, [selectedMessageId]);

  const setRowButtonNode = (
    messageId: TransactionalMessageId,
    node: HTMLButtonElement | null
  ) => {
    if (node === null) {
      rowButtonsRef.current.delete(messageId);
    } else {
      rowButtonsRef.current.set(messageId, node);

      if (messageId === selectedMessageId) {
        selectedRowRef.current = node;
      }
    }
  };

  const selectMessage = (nextId: TransactionalMessageId | undefined) => {
    if (nextId !== undefined) {
      const rowButton = rowButtonsRef.current.get(nextId);

      if (rowButton !== undefined) {
        selectedRowRef.current = rowButton;
      }
    }

    const { messageId: _removed, ...rest } = search;

    onSearch(nextId === undefined ? rest : { ...rest, messageId: nextId });
  };

  const recentLoading = !isAnalytics && loadingFirstTime(page);

  const {
    failed,
    headerTitleDetail,
    showMissingProviderBanner,
    showQuickstart,
    showRecentQuickstart,
    total,
  } = resolveLookupState({
    isAnalytics,
    missingDefaultProvider: refs.missingDefaultProvider,
    page,
    quickstartHold,
    shownSearch,
  });

  const clearQuickstartHold = () => {
    setQuickstartHold(false);
    setSentTest(null);
  };

  const handleSentTest = (sent: SentTransactionalTest) => {
    setQuickstartHold(true);
    setSentTest(sent);
  };

  const handleViewSentTestInLog = (messageId: TransactionalMessageId) => {
    clearQuickstartHold();
    selectMessage(messageId);
  };

  const handleReturnToLog = () => {
    clearQuickstartHold();
    focusMain();
  };

  const handleSearch = (next: TransactionalSearch) => {
    clearQuickstartHold();
    onSearch(next);
  };

  const handleInspectFailed = () => {
    clearQuickstartHold();
    onSearch({ status: "failed" });
  };

  const handleInspectTemplate = (templateId: TemplateId) => {
    clearQuickstartHold();
    onSearch({ templateId });
  };

  const handleTabChange = (value: string) => {
    if (!isTransactionalTab(value)) {
      return;
    }

    clearQuickstartHold();
    onSearch(value === "analytics" ? { tab: "analytics" } : {});
  };

  const tabs = buildTransactionalTabs(tabsId, activeTab, {
    analytics: tSending("transactionalTabAnalytics"),
    recent: tSending("transactionalTabRecentSends"),
  });

  let tabPanelContent: React.ReactNode;

  if (isAnalytics) {
    tabPanelContent = (
      <TransactionalAnalyticsView
        activeFrom={analyticsRange.activeFrom}
        activePreset={analyticsRange.activePreset}
        activeTo={analyticsRange.activeTo}
        days={analyticsRange.days}
        onInspectFailed={handleInspectFailed}
        onInspectTemplate={handleInspectTemplate}
        organization={organization}
        search={search}
        viewerTimeZone={viewerTimeZone}
      />
    );
  } else if (recentLoading) {
    tabPanelContent = (
      <PageAreaLoading label={tSending("transactionalLoadingLabel")} />
    );
  } else {
    tabPanelContent = (
      <>
        {showMissingProviderBanner ? <NoDefaultProviderBanner /> : null}

        <TransactionalPageBody
          defaultTransactionalProvider={refs.defaultTransactionalProvider}
          displayedMessages={displayedMessages}
          domains={refs.domains}
          domainsFailed={refs.domainsFailed}
          domainsLoaded={refs.domainsLoaded}
          domainsPending={refs.domainsPending}
          failed={failed}
          onClearSentTest={() => setSentTest(null)}
          onRetryPrerequisites={() => refs.retryPrerequisites()}
          onRowButtonRef={setRowButtonNode}
          onSearch={handleSearch}
          onSelectMessage={(id) => selectMessage(id)}
          onSentTest={handleSentTest}
          onViewSentTestInLog={handleViewSentTestInLog}
          organizationId={organization.id}
          page={page}
          providersFailed={refs.providersFailed}
          providersPending={refs.providersPending}
          retryingPrerequisites={refs.retryingPrerequisites}
          search={search}
          selectedMessageId={selectedMessageId}
          selectedRowRef={selectedRowRef}
          sentTest={sentTest}
          showQuickstart={showQuickstart}
          templateItems={refs.templateItems}
          templateOptions={refs.templateOptions}
          templatesById={refs.templatesById}
          total={total}
        />
      </>
    );
  }

  return (
    <>
      <PageFrame>
        <PageHeader
          actions={
            <TransactionalHeaderActions
              onOpenQuickstart={() => quickstart.setOpen(true)}
              onReturnToLog={handleReturnToLog}
              quickstartButtonRef={quickstartButtonRef}
              quickstartHold={quickstartHold}
              sentTest={sentTest}
              showQuickstart={showRecentQuickstart}
              total={total}
            />
          }
          description={tSending("transactionalPageDescription")}
          title={tSending("transactionalPageTitle")}
          titleDetail={headerTitleDetail}
        />

        <div className="flex flex-col gap-3 sm:min-h-[calc(2.75rem+1px)] sm:flex-row sm:items-end sm:justify-between sm:border-b sm:border-kumo-hairline">
          <UnderlineTabs
            listClassName="sm:border-b-0"
            onValueChange={handleTabChange}
            tabs={tabs}
            value={activeTab}
            wrapperClassName="min-w-0"
          />

          {isAnalytics ? (
            <div className="w-full min-w-0 sm:w-auto sm:min-w-44 sm:pb-2">
              <DateRangePicker
                align="end"
                from={analyticsRange.activeFrom}
                label={tSending("analyticsDateRangeLabel")}
                onApply={(selection) => {
                  handleSearch(buildAnalyticsSearchForRange(selection));
                }}
                preset={analyticsRange.activePreset}
                timeZone={viewerTimeZone}
                to={analyticsRange.activeTo}
                today={todayInTz}
              />
            </div>
          ) : null}
        </div>

        <div
          aria-labelledby={`${tabsId}-tab-${activeTab}`}
          className="mt-6"
          id={`${tabsId}-panel-${activeTab}`}
          role="tabpanel"
        >
          {tabPanelContent}
        </div>
      </PageFrame>

      <TransactionalInspector
        blockedByDialog={quickstart.open}
        nextMessageId={nextMessageId}
        onClose={() => selectMessage(undefined)}
        onSelectMessage={(id) => selectMessage(id)}
        open={selectedMessageId !== undefined}
        organizationId={organization.id}
        previousMessageId={previousMessageId}
        providersById={refs.providersById}
        providersLoaded={refs.providersLoaded}
        query={selectedMessageQuery}
        returnFocusRef={selectedRowRef}
        templatesById={refs.templatesById}
      />

      <TransactionalQuickstartDialog
        defaultFromEmail={refs.defaultTransactionalProvider?.from.email}
        finalFocus={quickstartButtonRef}
        key={quickstart.key}
        onExited={quickstart.handleExited}
        onOpenChange={quickstart.handleOpenChange}
        open={quickstart.open}
        organizationId={organization.id}
      />
    </>
  );
};
