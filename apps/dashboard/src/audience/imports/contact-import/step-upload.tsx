import { Banner, Button, LayerCard } from "@cloudflare/kumo";
import { isLiveImportPlatform } from "@repo/domain";
import type {
  ContactImport,
  ContactImportId,
  ContactImportSourcePlatform,
  Organization,
} from "@repo/domain";
import { useId, useRef, useState } from "react";

import { failedWithoutRealData } from "../../../api.ts";
import { FileArrowUpIcon } from "../../../icons/icons.tsx";
import { useDialog } from "../../../layout/action-dialog.tsx";
import { CursorPager } from "../../../layout/cursor-pager.tsx";
import { LoadFailed, PatchLoader } from "../../../layout/empty-state.tsx";
import { SettingsSection } from "../../../layout/settings-section.tsx";
import { Tabs } from "../../../layout/tabs.tsx";
import {
  useContactImports,
  useUploadContactImport,
} from "../../audience-api.ts";
import {
  formatCappedCount,
  formatCount,
  formatDay,
  formatRows,
} from "../../format.ts";
import { LiveImportPanel } from "./live-import-panel.tsx";
import {
  DiscardImportDialog,
  importActionLabelFor,
  ImportSection,
  importStatusChipFor,
  PLATFORMS,
  platformOptionFor,
  StatusChip,
  uploadErrorMessage,
  validateFile,
} from "./shared.tsx";

const recentImportRowSummary = (item: {
  readonly createdCount: number;
  readonly pendingCount: number;
  readonly processedRows: number;
  readonly skippedCount: number;
  readonly status: ContactImport["status"];
  readonly totalRows: number;
  readonly updatedCount: number;
}) => {
  if (item.status === "completed" || item.status === "failed") {
    const parts = [
      formatRows(item.totalRows),
      `${formatCount(item.createdCount)} created`,
      `${formatCount(item.updatedCount)} updated`,
    ];

    if (item.pendingCount > 0) {
      parts.push(`${formatCount(item.pendingCount)} pending confirmation`);
    }

    if (item.skippedCount > 0) {
      parts.push(`${formatCount(item.skippedCount)} skipped`);
    }

    return parts.join(", ");
  }

  if (item.status === "pending_mapping") {
    return formatRows(item.totalRows);
  }

  return `${formatCount(item.processedRows)} of ${formatRows(item.totalRows)}`;
};

const uploadHeadingFor = (
  mode: "file" | "api",
  platform: ReturnType<typeof platformOptionFor>
) => {
  if (mode === "api") {
    return `2. Pull from ${platform.name}`;
  }

  return platform.id === "csv"
    ? "2. Upload CSV file"
    : `2. Upload ${platform.name} file`;
};

const uploadAboutFor = (mode: "file" | "api") =>
  mode === "api"
    ? "Used once to fetch contacts. Credentials are never stored."
    : "Up to 10 MB, 100,000 rows.";

const ImportModeTabs = ({
  busy,
  onChange,
  value,
}: {
  readonly busy: boolean;
  readonly onChange: (next: "file" | "api") => void;
  readonly value: "file" | "api";
}) => (
  <div
    aria-disabled={busy || undefined}
    className="-m-px w-fit max-w-[calc(100%+2px)] overflow-x-auto p-px"
  >
    <Tabs
      className={busy ? "pointer-events-none opacity-50" : undefined}
      onValueChange={(next) => {
        if (!busy && (next === "file" || next === "api")) {
          onChange(next);
        }
      }}
      tabs={[
        {
          label: "Upload file",
          render: busy ? (
            <button
              aria-disabled="true"
              aria-label="Upload file"
              disabled
              type="button"
            />
          ) : undefined,
          value: "file",
        },
        {
          label: "Pull from API",
          render: busy ? (
            <button
              aria-disabled="true"
              aria-label="Pull from API"
              disabled
              type="button"
            />
          ) : undefined,
          value: "api",
        },
      ]}
      value={value}
    />
  </div>
);

export const StepUpload = ({
  headingRef,
  importMode,
  onImportModeChange,
  onSelectPlatform,
  onUploaded,
  organization,
  selectedPlatform,
}: {
  readonly headingRef: React.Ref<HTMLHeadingElement>;
  readonly importMode: "file" | "api";
  readonly onImportModeChange: (next: "file" | "api") => void;
  readonly onSelectPlatform: (next: ContactImportSourcePlatform) => void;
  readonly onUploaded: (job: ContactImport) => void;
  readonly organization: Organization;
  readonly selectedPlatform: ContactImportSourcePlatform;
}) => {
  const upload = useUploadContactImport(organization.id);
  const fileInput = useRef<HTMLInputElement>(null);
  const uploadingRef = useRef(false);
  const hintId = useId();
  const [clientError, setClientError] = useState<string | undefined>();
  const [dragging, setDragging] = useState(false);
  const [liveBusy, setLiveBusy] = useState(false);

  const platform = platformOptionFor(selectedPlatform);
  const supportsLiveApi = isLiveImportPlatform(platform.id);
  const effectiveMode = supportsLiveApi ? importMode : "file";
  const busy = upload.isPending || liveBusy;

  const handleFile = (file: File | undefined) => {
    if (file === undefined || upload.isPending || uploadingRef.current) {
      return;
    }

    if (upload.isError) {
      upload.reset();
    }

    const problem = validateFile(file, platform);

    if (problem !== undefined) {
      setClientError(problem);

      return;
    }

    setClientError(undefined);
    uploadingRef.current = true;
    upload.mutate(
      { file, sourcePlatform: platform.id },
      {
        onSettled: () => {
          uploadingRef.current = false;
        },
        onSuccess: (job) => {
          onUploaded(job);
        },
      }
    );
  };

  const error =
    clientError ??
    (upload.isError ? uploadErrorMessage(upload.error) : undefined);

  const openPicker = () => {
    if (!upload.isPending && !uploadingRef.current) {
      fileInput.current?.click();
    }
  };

  const uploadHeading = uploadHeadingFor(effectiveMode, platform);
  const uploadAbout = uploadAboutFor(effectiveMode);

  const chooseLabel = platform.acceptsZip
    ? "Choose ZIP or CSV file"
    : "Choose CSV file";

  const acceptAttr = platform.acceptsZip
    ? ".zip,.csv,text/csv,application/zip,application/x-zip-compressed"
    : ".csv,text/csv";

  return (
    <div className="flex flex-col">
      <ImportSection
        about="Preserves subscriptions, tags, unsubscribes, and bounces."
        headingRef={headingRef}
        title="1. Choose export source"
      >
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {PLATFORMS.map((item, index) => {
            const selected = item.id === platform.id;

            const spanFullOnMobile =
              PLATFORMS.length % 2 === 1 && index === PLATFORMS.length - 1;

            return (
              <button
                aria-pressed={selected}
                className={
                  spanFullOnMobile
                    ? "mq-import-plat-tile max-sm:col-span-2"
                    : "mq-import-plat-tile"
                }
                disabled={busy}
                key={item.id}
                onClick={() => {
                  if (!busy) {
                    onSelectPlatform(item.id);
                    setClientError(undefined);

                    if (!isLiveImportPlatform(item.id)) {
                      onImportModeChange("file");
                    }

                    if (upload.isError) {
                      upload.reset();
                    }
                  }
                }}
                type="button"
              >
                <span className="text-sm font-semibold text-kumo-strong">
                  {item.name}
                </span>
                <span className="text-xs text-kumo-subtle">{item.ext}</span>
              </button>
            );
          })}
        </div>
        <p className="text-sm text-kumo-subtle">{platform.hint}</p>
      </ImportSection>

      <SettingsSection about={uploadAbout} title={uploadHeading}>
        {supportsLiveApi ? (
          <ImportModeTabs
            busy={busy}
            onChange={(next) => {
              onImportModeChange(next);
              setClientError(undefined);
            }}
            value={effectiveMode}
          />
        ) : null}

        {effectiveMode === "api" && isLiveImportPlatform(platform.id) ? (
          <LiveImportPanel
            key={platform.id}
            onBusyChange={setLiveBusy}
            onPulled={onUploaded}
            organization={organization}
            platform={platform.id}
          />
        ) : (
          <>
            {error === undefined ? null : (
              <Banner role="alert" title={error} variant="error" />
            )}

            <div
              className="mq-dropzone relative flex flex-col items-center justify-center gap-1 px-6 py-9 text-center max-sm:py-7"
              data-dragging={dragging ? "" : undefined}
              data-invalid={error === undefined ? undefined : ""}
              onDragEnter={(event) => {
                event.preventDefault();

                if (!upload.isPending && !uploadingRef.current) {
                  setDragging(true);
                }
              }}
              onDragLeave={(event) => {
                if (
                  !(
                    event.relatedTarget instanceof Node &&
                    event.currentTarget.contains(event.relatedTarget)
                  )
                ) {
                  setDragging(false);
                }
              }}
              onDragOver={(event) => {
                event.preventDefault();

                if (!dragging && !upload.isPending && !uploadingRef.current) {
                  setDragging(true);
                }
              }}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                handleFile(event.dataTransfer.files[0]);
              }}
            >
              <FileArrowUpIcon
                aria-hidden="true"
                className="pointer-events-none size-7 text-kumo-subtle"
              />
              <p className="pointer-events-none mt-2 text-sm font-semibold text-kumo-strong">
                <span className="max-sm:hidden">
                  Drop {platform.name}{" "}
                  {platform.acceptsZip ? ".zip or .csv" : ".csv"} here, or click
                  to choose
                </span>
                <span className="sm:hidden">
                  Tap to choose a {platform.name}{" "}
                  {platform.acceptsZip ? ".zip or .csv" : ".csv"} file
                </span>
              </p>
              <p
                className="pointer-events-none text-sm text-kumo-subtle"
                id={hintId}
              >
                Mailquilt checks file contents and previews every column before
                importing anything.
              </p>

              <span
                aria-hidden="true"
                className="mq-dropzone-cta pointer-events-none mt-3 inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-(--color-kumo-brand) px-3 text-sm leading-5 font-medium text-kumo-inverse shadow-xs select-none"
              >
                {upload.isPending ? (
                  <>
                    <PatchLoader size="sm" />
                    Uploading…
                  </>
                ) : (
                  chooseLabel
                )}
              </span>

              <button
                aria-busy={upload.isPending}
                aria-describedby={hintId}
                aria-disabled={upload.isPending || undefined}
                aria-label={upload.isPending ? "Uploading…" : chooseLabel}
                className="absolute inset-0 cursor-pointer rounded-xl focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-kumo-focus aria-disabled:cursor-default"
                onClick={openPicker}
                type="button"
              />

              <input
                accept={acceptAttr}
                aria-label="Import file"
                className="sr-only"
                onChange={(event) => {
                  handleFile(event.target.files?.[0]);
                  event.target.value = "";
                }}
                ref={fileInput}
                tabIndex={-1}
                type="file"
              />
            </div>
          </>
        )}
      </SettingsSection>
    </div>
  );
};

export const RecentImportsCard = ({
  onOpenImport,
  organization,
}: {
  readonly onOpenImport: (importId: ContactImportId) => void;
  readonly organization: Organization;
}) => {
  const [cursor, setCursor] = useState<{
    readonly after?: ContactImportId;
    readonly before?: ContactImportId;
  }>({});

  const importsQuery = useContactImports(organization.id, cursor);
  const discardDialog = useDialog();
  const discardTriggerRef = useRef<HTMLButtonElement | null>(null);

  const [discardTargetId, setDiscardTargetId] = useState<
    ContactImportId | undefined
  >();

  const failed = failedWithoutRealData(importsQuery);
  const { data } = importsQuery;

  if (!failed && (data === undefined || data.imports.length === 0)) {
    return null;
  }

  const countBadge =
    data === undefined || data.total === 0 ? null : (
      <span className="text-sm font-normal text-kumo-subtle tabular-nums">
        {formatCappedCount(data.total, data.totalCapped)}
      </span>
    );

  const body =
    failed || data === undefined ? (
      <LoadFailed
        onRetry={() => importsQuery.refetch()}
        retrying={importsQuery.isFetching}
        title="Recent imports didn’t load"
      />
    ) : (
      <>
        <ul
          className={`divide-y divide-kumo-hairline ${importsQuery.isPlaceholderData ? "opacity-60" : ""}`}
        >
          {data.imports.map((item) => {
            const chip = importStatusChipFor(item.status);
            const platform = platformOptionFor(item.sourcePlatform);
            const name = item.filename ?? "Uploaded file";
            const rowSummary = recentImportRowSummary(item);

            return (
              <li
                className="flex flex-col gap-2 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                key={item.id}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="mq-inline-mono max-w-full min-w-0 truncate font-semibold text-kumo-strong">
                      {name}
                    </span>
                    <StatusChip label={chip.label} tone={chip.tone} />
                  </div>
                  <p className="mt-0.5 text-xs text-kumo-subtle tabular-nums">
                    {platform.name}, {formatDay(item.createdAt)}, {rowSummary}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {item.status === "pending_mapping" ? (
                    <Button
                      aria-label={`Discard ${name}`}
                      onClick={(event) => {
                        discardTriggerRef.current = event.currentTarget;
                        setDiscardTargetId(item.id);
                        discardDialog.setOpen(true);
                      }}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Discard
                    </Button>
                  ) : null}
                  <Button
                    onClick={() => onOpenImport(item.id)}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    {importActionLabelFor(item.status)}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
        {data.next !== null || data.previous !== null ? (
          <div className="border-t border-kumo-hairline px-4 py-2">
            <CursorPager
              label="Pages of recent imports"
              loading={importsQuery.isPlaceholderData}
              next={data.next}
              onPage={setCursor}
              previous={data.previous}
              shown={data.imports.length}
              start={data.start}
              total={data.total}
              totalCapped={data.totalCapped}
            />
          </div>
        ) : null}
      </>
    );

  return (
    <div className="border-t border-kumo-hairline pt-7">
      <LayerCard>
        <LayerCard.Secondary className="flex-wrap justify-between gap-2">
          <h2 className="text-sm font-semibold text-kumo-strong">
            Recent imports
          </h2>
          {countBadge}
        </LayerCard.Secondary>
        <LayerCard.Primary className="gap-0 overflow-hidden p-0">
          {body}
        </LayerCard.Primary>
      </LayerCard>
      <DiscardImportDialog
        finalFocus={discardTriggerRef}
        importId={discardTargetId}
        key={discardDialog.key}
        onExited={discardDialog.handleExited}
        onOpenChange={discardDialog.handleOpenChange}
        open={discardDialog.open}
        organization={organization}
      />
    </div>
  );
};
