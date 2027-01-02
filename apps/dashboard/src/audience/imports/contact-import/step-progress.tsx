import { Banner, LayerCard } from "@cloudflare/kumo";
import { formatSkippedRowsCsvFilename } from "@repo/domain";
import type {
  ContactImport,
  ContactImportId,
  Organization,
} from "@repo/domain";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { failedWithoutRealData } from "../../../api.ts";
import { QuiltStatusBlock } from "../../../brand/quilt-block.tsx";
import { useI18n, useT } from "../../../i18n/i18n-context.tsx";
import type { NamespaceTranslator } from "../../../i18n/namespaces.ts";
import { DownloadSimpleIcon } from "../../../icons/icons.tsx";
import { BusyButton } from "../../../layout/busy-button.tsx";
import { CursorPager } from "../../../layout/cursor-pager.tsx";
import { LoadFailed, PatchLoader } from "../../../layout/empty-state.tsx";
import { useConfirmationToast } from "../../../layout/toast.tsx";
import { invalidateSidebarCounts } from "../../../organizations/sidebar-counts-api.ts";
import {
  contactImportSkippedRowsKey,
  useContactImport,
  useContactImportSkippedRows,
} from "../../audience-api.ts";
import { fetchCsvExport, triggerDownload } from "../../csv-download.ts";
import { formatCount } from "../../format.ts";
import {
  PROGRESS_SEGMENTS,
  progressErrorMessage,
  skippedRowsErrorMessage,
} from "./shared.tsx";

const progressPercentage = (job: ContactImport) => {
  if (job.totalRows === 0) {
    return job.status === "completed" ? 100 : 0;
  }

  return Math.min(100, Math.round((job.processedRows / job.totalRows) * 100));
};

const progressToneFor = (isDone: boolean, isFailed: boolean) => {
  if (isDone) {
    return "ok" as const;
  }

  if (isFailed) {
    return "danger" as const;
  }

  return "ink" as const;
};

const consentSubnoteFor = ({
  isInProgress,
  listCount,
  locale,
  optOutUnsubscribed,
  optedOutCount,
  previewOptedOut,
  previewUnsubscribed,
  t,
  unsubscribedCount,
}: {
  readonly isInProgress: boolean;
  readonly listCount: number;
  readonly locale: ReturnType<typeof useI18n>["locale"];
  readonly optOutUnsubscribed: boolean;
  readonly optedOutCount: number;
  readonly previewOptedOut: number;
  readonly previewUnsubscribed: number;
  readonly t: NamespaceTranslator<"audience">;
  readonly unsubscribedCount: number;
}) => {
  if (unsubscribedCount > 0 && optedOutCount > 0) {
    return `${formatCount(unsubscribedCount, locale)} unsubscribed, ${formatCount(optedOutCount, locale)} opted out`;
  }

  if (optedOutCount > 0) {
    return `${formatCount(optedOutCount, locale)} opted out`;
  }

  if (unsubscribedCount > 0) {
    return `${formatCount(unsubscribedCount, locale)} unsubscribed`;
  }

  if (previewUnsubscribed > 0 || previewOptedOut > 0) {
    if (isInProgress) {
      return t("statusPending");
    }

    return listCount === 0 &&
      !optOutUnsubscribed &&
      previewUnsubscribed > 0 &&
      previewOptedOut === 0
      ? t("importsProgressConsentUnrecorded")
      : t("importsProgressNoneNewlyRecorded");
  }

  return t("importsProgressConsentPreserved");
};

const SkippedRowsCard = ({
  job,
  onPage,
  organizationId,
  skippedQuery,
}: {
  readonly job: ContactImport;
  readonly onPage: (cursor: {
    readonly after?: number;
    readonly before?: number;
  }) => void;
  readonly organizationId: Organization["id"];
  readonly skippedQuery: ReturnType<typeof useContactImportSkippedRows>;
}) => {
  const t = useT("audience");
  const { locale } = useI18n();
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | undefined>();
  const exportAbortRef = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      exportAbortRef.current?.abort();
      exportAbortRef.current = null;
    },
    []
  );

  if (job.skippedCount === 0) {
    return null;
  }

  const handleDownloadCsv = async () => {
    if (exporting) {
      return;
    }

    const controller = new AbortController();
    exportAbortRef.current = controller;
    setExporting(true);
    setExportError(undefined);

    try {
      const exportUrl = `/api/organizations/${encodeURIComponent(organizationId)}/contact-imports/${encodeURIComponent(job.id)}/skipped-rows/export`;

      const fallbackFilename = formatSkippedRowsCsvFilename(
        job.filename,
        job.id
      );

      const { blob, filename } = await fetchCsvExport(
        exportUrl,
        fallbackFilename,
        controller.signal
      );

      if (controller.signal.aborted) {
        return;
      }

      triggerDownload(blob, filename);

      if (exportAbortRef.current === controller) {
        exportAbortRef.current = null;
        setExporting(false);
      }
    } catch (error) {
      if (
        controller.signal.aborted ||
        (error instanceof DOMException && error.name === "AbortError")
      ) {
        if (exportAbortRef.current === controller) {
          exportAbortRef.current = null;
        }

        return;
      }

      const failure = error instanceof Error ? error : new Error(String(error));

      setExportError(skippedRowsErrorMessage(failure));

      if (exportAbortRef.current === controller) {
        exportAbortRef.current = null;
        setExporting(false);
      }
    }
  };

  const skippedHeading = t("importsSkippedHeading", {
    count: formatCount(job.skippedCount, locale),
  });

  if (failedWithoutRealData(skippedQuery)) {
    return (
      <LayerCard>
        <LayerCard.Secondary className="flex-wrap justify-between gap-2">
          <h3 className="text-sm font-semibold text-kumo-strong">
            {skippedHeading}
          </h3>
        </LayerCard.Secondary>
        <LayerCard.Primary className="gap-0 overflow-hidden p-0">
          <LoadFailed
            description={skippedRowsErrorMessage(skippedQuery.error)}
            onRetry={() => {
              if (!skippedQuery.isFetching) {
                void skippedQuery.refetch();
              }
            }}
            retrying={skippedQuery.isFetching}
            title={t("importsSkippedLoadFailed")}
          />
        </LayerCard.Primary>
      </LayerCard>
    );
  }

  if (skippedQuery.data === undefined) {
    return (
      <LayerCard>
        <LayerCard.Secondary className="flex-wrap justify-between gap-2">
          <h3 className="text-sm font-semibold text-kumo-strong">
            {skippedHeading}
          </h3>
        </LayerCard.Secondary>
        <LayerCard.Primary className="px-4 py-3.5">
          <output className="flex items-center justify-center py-2">
            <PatchLoader />
            <span className="sr-only">{t("importsSkippedLoading")}</span>
          </output>
        </LayerCard.Primary>
      </LayerCard>
    );
  }

  return (
    <LayerCard>
      <LayerCard.Secondary className="flex-wrap justify-between gap-2">
        <h3 className="text-sm font-semibold text-kumo-strong">
          {skippedHeading}
        </h3>
        <BusyButton
          busy={exporting}
          busyLabel={t("importsSkippedPreparingCsv")}
          onClick={() => {
            void handleDownloadCsv();
          }}
          size="sm"
          type="button"
          variant="secondary"
        >
          <DownloadSimpleIcon aria-hidden="true" className="size-4" />
          {t("importsSkippedDownloadCsv")}
        </BusyButton>
      </LayerCard.Secondary>
      <LayerCard.Primary className="gap-0 overflow-hidden p-0">
        {exportError === undefined ? null : (
          <div className="border-b border-kumo-hairline px-3.5 py-2.5">
            <Banner role="alert" title={exportError} variant="error" />
          </div>
        )}
        <ul className="divide-y divide-kumo-hairline">
          {skippedQuery.data.rows.map((item) => (
            <li
              className="flex flex-col gap-0.5 px-4 py-2.5 text-sm sm:flex-row sm:items-baseline sm:justify-between sm:gap-2"
              key={item.rowNumber}
            >
              <span className="mq-inline-mono min-w-0 text-kumo-strong">
                {t("importsSkippedRowLabel", {
                  number: formatCount(item.rowNumber, locale),
                })}
                {item.email === null ? "" : `: ${item.email}`}
              </span>
              <span className="min-w-0 text-kumo-subtle sm:max-w-[55%] sm:text-right">
                {item.reason}
              </span>
            </li>
          ))}
        </ul>
        {skippedQuery.data.next !== null ||
        skippedQuery.data.previous !== null ? (
          <div className="border-t border-kumo-hairline px-4 py-2">
            <CursorPager
              label={t("importsSkippedPagerLabel")}
              loading={skippedQuery.isPlaceholderData}
              next={skippedQuery.data.next}
              onPage={onPage}
              previous={skippedQuery.data.previous}
              shown={skippedQuery.data.rows.length}
              start={skippedQuery.data.start}
              total={skippedQuery.data.total}
              totalCapped={skippedQuery.data.totalCapped}
            />
          </div>
        ) : null}
      </LayerCard.Primary>
    </LayerCard>
  );
};

export const StepProgress = ({
  headingRef,
  importId,
  initialJob,
  organization,
}: {
  readonly headingRef: React.Ref<HTMLHeadingElement>;
  readonly importId: ContactImportId;
  readonly initialJob: ContactImport;
  readonly organization: Organization;
}) => {
  const t = useT("audience");
  const tCommon = useT("common");
  const { locale } = useI18n();
  const queryClient = useQueryClient();
  const toasts = useConfirmationToast();
  const jobQuery = useContactImport(organization.id, importId);
  const job = jobQuery.data ?? initialJob;

  const [skippedCursor, setSkippedCursor] = useState<{
    readonly after?: number;
    readonly before?: number;
  }>({});

  const invalidatedAudience = useRef(false);
  const notifiedComplete = useRef(initialJob.status === "completed");

  const lastSkippedSnapshot = useRef({
    count: job.skippedCount,
    status: job.status,
  });

  const isDone = job.status === "completed";
  const isFailed = job.status === "failed";

  useEffect(() => {
    if ((isDone || isFailed) && !invalidatedAudience.current) {
      invalidatedAudience.current = true;
      void queryClient.invalidateQueries({
        queryKey: ["organizations", organization.id, "audience"],
      });
      invalidateSidebarCounts(queryClient, organization.id);
    }

    if (isDone && !notifiedComplete.current) {
      notifiedComplete.current = true;
      toasts.add({
        title: `Imported ${formatCount(job.createdCount + job.updatedCount)} contacts`,
      });
    }
  }, [
    isDone,
    isFailed,
    job.createdCount,
    job.updatedCount,
    organization.id,
    queryClient,
    toasts,
  ]);

  useEffect(() => {
    const previous = lastSkippedSnapshot.current;

    const changed =
      previous.count !== job.skippedCount || previous.status !== job.status;

    lastSkippedSnapshot.current = {
      count: job.skippedCount,
      status: job.status,
    };

    if (changed && previous.count > 0 && job.skippedCount > 0) {
      void queryClient.invalidateQueries({
        queryKey: contactImportSkippedRowsKey(organization.id, importId),
      });
    }
  }, [importId, job.skippedCount, job.status, organization.id, queryClient]);

  const skippedQuery = useContactImportSkippedRows(
    organization.id,
    importId,
    skippedCursor,
    { enabled: job.skippedCount > 0 }
  );

  const percentage = progressPercentage(job);
  const filledSegments = Math.round((percentage / 100) * PROGRESS_SEGMENTS);

  const hasOverlappingConsentCounts =
    job.optOutUnsubscribed &&
    job.unsubscribedCount > 0 &&
    job.optedOutCount > 0;

  const consentPreservedTotal = job.unsubscribedCount + job.optedOutCount;

  const progressTone = progressToneFor(isDone, isFailed);

  const consentSubnote = hasOverlappingConsentCounts
    ? t("importsProgressConsentOverlap")
    : consentSubnoteFor({
        isInProgress: !isDone && !isFailed,
        listCount: job.listIds.length,
        locale,
        optOutUnsubscribed: job.optOutUnsubscribed,
        optedOutCount: job.optedOutCount,
        previewOptedOut: job.previewSummary.optedOut,
        previewUnsubscribed: job.previewSummary.unsubscribed,
        t,
        unsubscribedCount: job.unsubscribedCount,
      });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            className="flex items-start gap-2 font-display text-display-xs font-semibold text-kumo-strong focus:outline-none focus-visible:outline-2 focus-visible:outline-kumo-focus"
            ref={headingRef}
            tabIndex={-1}
          >
            <span
              className="flex h-lh shrink-0 items-center"
              data-done-mark={isDone ? "" : undefined}
            >
              <QuiltStatusBlock tone={progressTone} />
            </span>
            <span className="tabular-nums">
              {t("importsProgressProcessed", {
                processed: formatCount(job.processedRows, locale),
                total: formatCount(job.totalRows, locale),
              })}
            </span>
          </h2>
          <span className="text-sm font-normal text-kumo-subtle tabular-nums">
            {job.taggedCount > 0
              ? t("importsProgressTagged", {
                  count: formatCount(job.taggedCount, locale),
                })
              : `${percentage}%`}
          </span>
        </div>

        <div className="flex flex-col gap-3">
          <div>
            <progress
              aria-label={t("importsProgressAria")}
              className="sr-only"
              max={100}
              value={percentage}
            />
            <div aria-hidden="true" className="mq-batches">
              {Array.from({ length: PROGRESS_SEGMENTS }, (_, segmentIndex) => {
                let state: "done" | "sending" | "waiting" = "waiting";

                if (segmentIndex < filledSegments) {
                  state = "done";
                } else if (
                  !isDone &&
                  !isFailed &&
                  segmentIndex === filledSegments
                ) {
                  state = "sending";
                }

                return <i data-state={state} key={segmentIndex} />;
              })}
            </div>
          </div>

          <dl className="mq-meta-row">
            <div className="mq-meta-item">
              <dt className="text-sm text-kumo-subtle">
                {t("importsProgressCreated")}
              </dt>
              <dd className="text-base font-semibold text-kumo-strong tabular-nums">
                {formatCount(job.createdCount, locale)}
              </dd>
            </div>
            <div className="mq-meta-item">
              <dt className="text-sm text-kumo-subtle">
                {t("importsProgressUpdated")}
              </dt>
              <dd className="text-base font-semibold text-kumo-strong tabular-nums">
                {formatCount(job.updatedCount, locale)}
              </dd>
            </div>
            <div className="mq-meta-item">
              <dt className="text-sm text-kumo-subtle">
                {t("importsProgressUnsubOptOut")}
              </dt>
              <dd className="text-base font-semibold text-kumo-strong tabular-nums">
                {hasOverlappingConsentCounts
                  ? `${formatCount(job.unsubscribedCount, locale)} unsubscribed, ${formatCount(job.optedOutCount, locale)} opted out`
                  : formatCount(consentPreservedTotal, locale)}
              </dd>
              <dd className="text-sm text-kumo-subtle">{consentSubnote}</dd>
            </div>
            <div className="mq-meta-item">
              <dt className="text-sm text-kumo-subtle">
                {t("importsProgressSuppressed")}
              </dt>
              <dd className="text-base font-semibold text-kumo-strong tabular-nums">
                {formatCount(job.suppressedCount, locale)}
              </dd>
              <dd className="text-sm text-kumo-subtle">
                {job.suppressedCount > 0
                  ? t("importsProgressSuppressedDetail")
                  : tCommon("none")}
              </dd>
            </div>
          </dl>

          {job.pendingCount > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-kumo-hairline pb-3">
              <div className="flex flex-col gap-0.5">
                <span className="text-sm text-kumo-subtle">
                  {t("importsProgressPendingLabel")}
                </span>
                <span className="text-xs text-kumo-subtle">
                  {t("importsProgressPendingSub")}
                </span>
              </div>
              <span className="text-sm font-semibold text-kumo-strong tabular-nums">
                {formatCount(job.pendingCount, locale)}
              </span>
            </div>
          ) : null}

          {job.skippedCount === 0 ? (
            <p className="text-sm text-kumo-subtle">
              {t("importsProgressNoRowsSkipped")}
            </p>
          ) : null}
        </div>
      </div>

      {isFailed ? (
        <Banner
          role="alert"
          title={
            job.errorMessage ??
            "Mailquilt hit an error while processing this import."
          }
          variant="error"
        />
      ) : null}

      {jobQuery.isError ? (
        <Banner
          action={
            <BusyButton
              busy={jobQuery.isFetching}
              busyLabel={t("actionRetrying")}
              onClick={() => {
                jobQuery.refetch();
              }}
              size="sm"
              type="button"
              variant="secondary"
            >
              {tCommon("tryAgain")}
            </BusyButton>
          }
          className="[&>div]:flex-wrap"
          role="alert"
          title={progressErrorMessage(jobQuery.error)}
          variant="error"
        />
      ) : null}

      <SkippedRowsCard
        job={job}
        key={job.id}
        onPage={(cursor) => setSkippedCursor(cursor)}
        organizationId={organization.id}
        skippedQuery={skippedQuery}
      />
    </div>
  );
};
