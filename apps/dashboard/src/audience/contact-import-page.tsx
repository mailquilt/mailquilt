import {
  Banner,
  Button,
  Checkbox,
  LayerCard,
  LinkButton,
} from "@cloudflare/kumo";
import { MAX_CSV_IMPORT_BYTES } from "@repo/domain";
import type {
  ContactField,
  ContactImport,
  ContactImportId,
  List,
  ListId,
  Organization,
} from "@repo/domain";
import { useQueryClient } from "@tanstack/react-query";
import { Predicate } from "effect";
import { useEffect, useId, useRef, useState } from "react";

import { loadingFirstTime } from "../api.ts";
import { FileArrowUpIcon, FileCsvIcon } from "../icons/icons.tsx";
import { CursorPager } from "../layout/cursor-pager.tsx";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import {
  useContactFields,
  useContactImport,
  useContactImportSkippedRows,
  useLists,
  useStartContactImport,
  useUploadContactImport,
} from "./audience-api.ts";
import { formatCount } from "./format.ts";
import { LabeledSelect } from "./labeled-select.tsx";

const SKIP_COLUMN = "__skip__";
const EMAIL_TARGET = "__email__";
const PROGRESS_SEGMENTS = 20;
const CSV_EXTENSION = /\.csv$/iu;
const EMAIL_HEADER_PATTERN = /^e[-_ ]?mail(?:[-_ ]?address)?$/iu;

const detailOrFallback = (error: Error, fallback: string) => {
  if (
    Predicate.hasProperty(error, "detail") &&
    Predicate.isString(error.detail)
  ) {
    const detail = error.detail.trim();

    if (detail !== "") {
      return detail;
    }
  }

  return fallback;
};

const formatSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${formatCount(Math.max(1, Math.round(bytes / 1024)))} KB`
    : `${(bytes / 1024 / 1024).toLocaleString("en", { maximumFractionDigits: 1 })} MB`;

const formatRows = (count: number) =>
  `${formatCount(count)} ${count === 1 ? "row" : "rows"}`;

const validateFile = (file: File) => {
  if (!CSV_EXTENSION.test(file.name) && file.type !== "text/csv") {
    return `${file.name} isn’t a CSV file. Export it as comma-separated values (.csv) and try again.`;
  }

  if (file.size === 0) {
    return `${file.name} is empty.`;
  }

  if (file.size > MAX_CSV_IMPORT_BYTES) {
    return `${file.name} is ${formatSize(file.size)}. Mailquilt imports CSV files up to 10 MB.`;
  }
};

const initialMappingFor = (
  headers: readonly string[],
  customFields: readonly ContactField[]
) => {
  const fieldByKey = new Map(
    customFields.map((field) => [field.key.toLowerCase(), field.key])
  );

  const usedFields = new Set<string>();
  let emailAssigned = false;

  const entries = headers.map((rawHeader, index) => {
    const normalized = rawHeader.trim().toLowerCase().replaceAll(/\s+/gu, "_");

    if (!emailAssigned && EMAIL_HEADER_PATTERN.test(rawHeader.trim())) {
      emailAssigned = true;

      return [index, EMAIL_TARGET] as const;
    }

    const matchedKey = fieldByKey.get(normalized);

    if (matchedKey !== undefined && !usedFields.has(matchedKey)) {
      usedFields.add(matchedKey);

      return [index, matchedKey] as const;
    }

    return [index, SKIP_COLUMN] as const;
  });

  return Object.fromEntries(entries);
};

const sampleValuesFor = (
  sampleRows: readonly (readonly string[])[],
  columnIndex: number
) => {
  const values: string[] = [];

  for (const row of sampleRows) {
    const cell = (row[columnIndex] ?? "").trim();

    if (cell !== "") {
      values.push(cell);
    }

    if (values.length >= 3) {
      break;
    }
  }

  return values.length === 0 ? "—" : values.join(", ");
};

const StepUpload = ({
  headingRef,
  onUploaded,
  organization,
}: {
  headingRef: React.Ref<HTMLHeadingElement>;
  onUploaded: (job: ContactImport) => void;
  organization: Organization;
}) => {
  const upload = useUploadContactImport(organization.id);
  const fileInput = useRef<HTMLInputElement>(null);
  const [clientError, setClientError] = useState<string | undefined>();

  const handleFile = (file: File | undefined) => {
    if (file === undefined) {
      return;
    }

    const problem = validateFile(file);

    if (problem !== undefined) {
      setClientError(problem);

      return;
    }

    setClientError(undefined);
    upload.mutate(file, {
      onSuccess: (job) => {
        onUploaded(job);
      },
    });
  };

  const serverError = () => {
    if (!upload.isError) {
      return;
    }

    if (Predicate.isTagged(upload.error, "InvalidCsvFile")) {
      return detailOrFallback(
        upload.error,
        "That CSV file couldn’t be read. Check the format and try again."
      );
    }

    return "Mailquilt couldn’t upload that CSV file. Check your connection, then try again.";
  };

  const error = clientError ?? serverError();

  return (
    <div className="flex flex-col gap-5">
      <LayerCard className="p-6">
        <div className="flex flex-col items-start gap-4">
          <div className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-(--mq-block-ink) text-kumo-inverse"
            >
              <FileCsvIcon className="size-5" />
            </span>
            <div className="flex flex-col gap-0.5">
              <h2
                className="font-display text-display-xs font-semibold text-kumo-strong focus:outline-none focus-visible:outline-2 focus-visible:outline-kumo-focus"
                ref={headingRef}
                tabIndex={-1}
              >
                Choose a CSV file
              </h2>
              <p className="text-sm text-kumo-subtle">
                Up to 10 MB and 100,000 rows. First row should contain column
                headers.
              </p>
            </div>
          </div>

          <input
            accept=".csv,text/csv"
            aria-label="CSV file"
            className="sr-only"
            onChange={(event) => {
              handleFile(event.target.files?.[0]);
              event.target.value = "";
            }}
            ref={fileInput}
            type="file"
          />

          <div className="flex flex-wrap items-center gap-3">
            <Button
              aria-busy={upload.isPending}
              icon={FileArrowUpIcon}
              onClick={() => fileInput.current?.click()}
              type="button"
              variant="primary"
            >
              {upload.isPending ? "Uploading…" : "Choose CSV file"}
            </Button>
            <span className="text-sm text-kumo-subtle">
              Existing opt-outs are always preserved.
            </span>
          </div>

          {error === undefined ? null : (
            <Banner role="alert" title={error} variant="error" />
          )}
        </div>
      </LayerCard>
    </div>
  );
};

const StepMapping = ({
  customFields,
  headingRef,
  job,
  lists,
  onCancel,
  onStarted,
  organization,
}: {
  customFields: readonly ContactField[];
  headingRef: React.Ref<HTMLHeadingElement>;
  job: ContactImport;
  lists: readonly List[];
  onCancel: () => void;
  onStarted: (started: ContactImport) => void;
  organization: Organization;
}) => {
  const start = useStartContactImport(organization.id);

  const [columnTargets, setColumnTargets] = useState<Record<number, string>>(
    () => initialMappingFor(job.headers, customFields)
  );

  const [selectedLists, setSelectedLists] = useState<readonly ListId[]>([]);
  const [validationError, setValidationError] = useState<string | undefined>();
  const listHeadingId = useId();

  const handleStart = (event: React.FormEvent) => {
    event.preventDefault();

    if (start.isPending) {
      return;
    }

    let emailColumn: number | undefined;
    const fields: Record<string, number> = {};

    for (const [index] of job.headers.entries()) {
      const target = columnTargets[index] ?? SKIP_COLUMN;

      if (target === SKIP_COLUMN) {
        continue;
      }

      if (target === EMAIL_TARGET) {
        if (emailColumn !== undefined) {
          setValidationError("Map only one CSV column to Email.");

          return;
        }

        emailColumn = index;
        continue;
      }

      if (Object.hasOwn(fields, target)) {
        const name = customFields.find((f) => f.key === target)?.name ?? target;

        setValidationError(`Map only one CSV column to ${name}.`);

        return;
      }

      fields[target] = index;
    }

    if (emailColumn === undefined) {
      setValidationError("Choose which CSV column holds the Email address.");

      return;
    }

    setValidationError(undefined);
    start.mutate(
      {
        importId: job.id,
        listIds: selectedLists,
        mapping: { emailColumn, fields },
      },
      {
        onSuccess: (started) => {
          onStarted(started);
        },
      }
    );
  };

  const serverError = () => {
    if (!start.isError) {
      return;
    }

    if (Predicate.isTagged(start.error, "InvalidContactImportMapping")) {
      return detailOrFallback(
        start.error,
        "That column mapping isn’t valid. Check your selections and try again."
      );
    }

    return "Mailquilt couldn’t start the import. Check your connection, then try again.";
  };

  const error = validationError ?? serverError();

  const targetItems = {
    [EMAIL_TARGET]: "Email (required)",
    [SKIP_COLUMN]: "Skip column",
    ...Object.fromEntries(
      customFields.map((field) => [field.key, `${field.name} (${field.type})`])
    ),
  };

  return (
    <form className="flex flex-col gap-6" noValidate onSubmit={handleStart}>
      <h2
        className="font-display text-display-xs font-semibold text-kumo-strong focus:outline-none focus-visible:outline-2 focus-visible:outline-kumo-focus"
        ref={headingRef}
        tabIndex={-1}
      >
        Map CSV columns
      </h2>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-kumo-recessed px-4 py-3 text-sm">
        <div>
          <span className="font-medium text-kumo-strong">
            {job.filename ?? "Uploaded CSV"}
          </span>{" "}
          <span className="text-kumo-subtle">
            · {formatRows(job.totalRows)}
          </span>
        </div>
        <span className="text-sm text-kumo-subtle">
          Existing opt-outs are always preserved
        </span>
      </div>

      {error === undefined ? null : (
        <Banner role="alert" title={error} variant="error" />
      )}

      <div className="divide-y divide-kumo-hairline rounded-xl border border-kumo-line bg-kumo-base">
        <div className="hidden grid-cols-[1.2fr_1.4fr_1.4fr] gap-4 bg-kumo-elevated px-4 py-2.5 text-sm font-medium text-kumo-subtle sm:grid">
          <span>CSV column</span>
          <span>Sample values</span>
          <span>Map to</span>
        </div>
        {job.headers.map((header, index) => (
          <div
            className="grid grid-cols-1 gap-2 px-4 py-3 text-sm sm:grid-cols-[1.2fr_1.4fr_1.4fr] sm:items-center sm:gap-4"
            key={`${index}-${header}`}
          >
            <span className="font-mono text-xs font-medium text-kumo-strong">
              {header || `Column ${index + 1}`}
            </span>
            <span className="truncate text-sm text-kumo-subtle">
              {sampleValuesFor(job.sampleRows, index)}
            </span>
            <LabeledSelect
              aria-label={`Map ${header || `Column ${index + 1}`}`}
              className="w-full"
              items={targetItems}
              onValueChange={(next) => {
                setColumnTargets((current) => ({
                  ...current,
                  [index]: String(next),
                }));
                setValidationError(undefined);
              }}
              value={columnTargets[index] ?? SKIP_COLUMN}
            >
              <LabeledSelect.Option value={EMAIL_TARGET}>
                Email (required)
              </LabeledSelect.Option>
              {customFields.length === 0 ? null : (
                <LabeledSelect.Group>
                  <LabeledSelect.GroupLabel>
                    Custom fields
                  </LabeledSelect.GroupLabel>
                  {customFields.map((field) => (
                    <LabeledSelect.Option key={field.id} value={field.key}>
                      {field.name} ({field.type})
                    </LabeledSelect.Option>
                  ))}
                </LabeledSelect.Group>
              )}
              <LabeledSelect.Option value={SKIP_COLUMN}>
                Skip column
              </LabeledSelect.Option>
            </LabeledSelect>
          </div>
        ))}
      </div>

      {lists.length === 0 ? null : (
        <fieldset
          aria-labelledby={listHeadingId}
          className="flex flex-col gap-2"
        >
          <legend
            className="text-sm font-medium text-kumo-strong"
            id={listHeadingId}
          >
            Add imported contacts to lists
          </legend>
          <p className="text-sm text-kumo-subtle">
            Optional. Already-unsubscribed contacts stay unsubscribed.
          </p>
          <ul className="flex flex-col divide-y divide-kumo-hairline rounded-xl border border-kumo-line bg-kumo-base">
            {lists.map((list) => {
              const checked = selectedLists.includes(list.id);

              return (
                <li
                  className="flex min-h-11 items-center gap-3 px-4 py-2"
                  key={list.id}
                >
                  <Checkbox
                    checked={checked}
                    label={list.name}
                    onCheckedChange={(isChecked) =>
                      setSelectedLists((current) =>
                        isChecked
                          ? [...current, list.id]
                          : current.filter((id) => id !== list.id)
                      )
                    }
                  />
                </li>
              );
            })}
          </ul>
        </fieldset>
      )}

      <div className="flex items-center justify-end gap-2 pt-2">
        <Button onClick={onCancel} type="button" variant="secondary">
          Cancel
        </Button>
        <Button aria-busy={start.isPending} type="submit" variant="primary">
          {start.isPending
            ? "Starting import…"
            : `Start import (${formatRows(job.totalRows)})`}
        </Button>
      </div>
    </form>
  );
};

const progressPercentage = (job: ContactImport) => {
  if (job.totalRows === 0) {
    return job.status === "completed" ? 100 : 0;
  }

  return Math.min(100, Math.round((job.processedRows / job.totalRows) * 100));
};

const StepProgress = ({
  headingRef,
  importId,
  initialJob,
  onStartAnother,
  organization,
}: {
  headingRef: React.Ref<HTMLHeadingElement>;
  importId: ContactImportId;
  initialJob: ContactImport;
  onStartAnother: () => void;
  organization: Organization;
}) => {
  const queryClient = useQueryClient();
  const toasts = useConfirmationToast();
  const jobQuery = useContactImport(organization.id, importId);
  const job = jobQuery.data ?? initialJob;

  const [skippedCursor, setSkippedCursor] = useState<{
    readonly after?: number;
    readonly before?: number;
  }>({});

  const notifiedComplete = useRef(false);

  const isDone = job.status === "completed";
  const isFailed = job.status === "failed";

  useEffect(() => {
    if (isDone && !notifiedComplete.current) {
      notifiedComplete.current = true;
      queryClient.invalidateQueries({
        queryKey: ["organizations", organization.id, "audience"],
      });
      toasts.add({
        title: `Imported ${formatCount(job.createdCount + job.updatedCount)} contacts`,
      });
    }
  }, [
    isDone,
    job.createdCount,
    job.updatedCount,
    organization.id,
    queryClient,
    toasts,
  ]);

  const skippedQuery = useContactImportSkippedRows(
    organization.id,
    importId,
    skippedCursor,
    { enabled: job.skippedCount > 0 }
  );

  const percentage = progressPercentage(job);
  const filledSegments = Math.round((percentage / 100) * PROGRESS_SEGMENTS);

  const statusHeadline = () => {
    if (isDone) {
      return `Finished importing ${job.filename ?? "CSV"}`;
    }

    if (isFailed) {
      return `Import failed for ${job.filename ?? "CSV"}`;
    }

    return `Importing ${job.filename ?? "CSV"}`;
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
          <h2
            className="font-medium text-kumo-strong focus:outline-none focus-visible:outline-2 focus-visible:outline-kumo-focus"
            ref={headingRef}
            tabIndex={-1}
          >
            {statusHeadline()}
          </h2>
          <span className="font-mono text-xs text-kumo-subtle tabular-nums">
            {formatCount(job.processedRows)} / {formatCount(job.totalRows)} rows
            ({percentage}%)
          </span>
        </div>

        <progress
          aria-label="Import progress"
          className="sr-only"
          max={100}
          value={percentage}
        />
        <div aria-hidden="true" className="flex gap-1">
          {Array.from({ length: PROGRESS_SEGMENTS }, (_, segmentIndex) => (
            <span
              className={`h-2.5 flex-1 rounded-xs ${
                segmentIndex < filledSegments
                  ? "bg-(--mq-block-ink)"
                  : "border border-dashed border-(--mq-logo-slot)"
              }`}
              key={segmentIndex}
            />
          ))}
        </div>

        <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-kumo-subtle tabular-nums">
          <span>
            <strong className="font-medium text-kumo-strong">
              {formatCount(job.createdCount)}
            </strong>{" "}
            created
          </span>
          <span>
            <strong className="font-medium text-kumo-strong">
              {formatCount(job.updatedCount)}
            </strong>{" "}
            updated
          </span>
          <span>
            <strong className="font-medium text-kumo-strong">
              {formatCount(job.skippedCount)}
            </strong>{" "}
            skipped
          </span>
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

      {job.skippedCount > 0 && skippedQuery.data !== undefined ? (
        <div className="overflow-hidden rounded-xl border border-kumo-line bg-kumo-base">
          <div className="border-b border-kumo-hairline bg-kumo-elevated px-4 py-2.5 text-sm font-medium text-kumo-subtle">
            Skipped rows ({formatCount(job.skippedCount)})
          </div>
          <ul className="divide-y divide-kumo-hairline">
            {skippedQuery.data.rows.map((item) => (
              <li
                className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2.5 text-sm"
                key={item.rowNumber}
              >
                <span className="font-mono text-xs text-kumo-strong">
                  Row {formatCount(item.rowNumber)}
                  {item.email === null ? "" : `: ${item.email}`}
                </span>
                <span className="text-kumo-subtle">{item.reason}</span>
              </li>
            ))}
          </ul>
          {skippedQuery.data.next !== null ||
          skippedQuery.data.previous !== null ? (
            <div className="border-t border-kumo-hairline px-4 py-2">
              <CursorPager
                label="Pages of skipped rows"
                loading={skippedQuery.isPlaceholderData}
                next={skippedQuery.data.next}
                onPage={(cursor) => setSkippedCursor(cursor)}
                previous={skippedQuery.data.previous}
                shown={skippedQuery.data.rows.length}
                start={skippedQuery.data.start}
                total={skippedQuery.data.total}
              />
            </div>
          ) : null}
        </div>
      ) : null}

      {isDone || isFailed ? (
        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
          <Button onClick={onStartAnother} type="button" variant="secondary">
            Import another file
          </Button>
          <LinkButton href="/contacts" variant="primary">
            View contacts
          </LinkButton>
        </div>
      ) : null}
    </div>
  );
};

type RenderedImportStep = "upload" | "mapping" | "progress";

/**
 * Stepped 3-step CSV contact import page (Direction A):
 * 1. Choose & upload CSV file
 * 2. Map CSV columns to Email + custom fields and pick target Lists
 * 3. Watch background progress and inspect paginated skipped rows
 */
export const ContactImportPage = ({
  importId: routeImportId,
  onImportIdChange,
  organization,
}: {
  importId?: ContactImportId;
  onImportIdChange?: (importId: ContactImportId | undefined) => void;
  organization: Organization;
}) => {
  const listsQuery = useLists(organization.id);
  const customFieldsQuery = useContactFields(organization.id);

  const [localImportId, setLocalImportId] = useState<
    ContactImportId | undefined
  >(routeImportId);

  const [localJob, setLocalJob] = useState<ContactImport | undefined>();
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);
  const previousStepRef = useRef<RenderedImportStep | undefined>(undefined);

  const activeImportId =
    onImportIdChange === undefined ? localImportId : routeImportId;

  const hasLocalJob =
    activeImportId !== undefined && localJob?.id === activeImportId;

  const activeImportQuery = useContactImport(
    organization.id,
    hasLocalJob ? undefined : activeImportId
  );

  const setActiveImportId = (next: ContactImportId | undefined) => {
    setLocalImportId(next);
    onImportIdChange?.(next);
  };

  const handleUploaded = (job: ContactImport) => {
    setLocalJob(job);
    setActiveImportId(job.id);
  };

  const handleStarted = (started: ContactImport) => {
    setLocalJob(started);
    setActiveImportId(started.id);
  };

  const clearImport = () => {
    setLocalJob(undefined);
    setActiveImportId(undefined);
  };

  const job =
    activeImportId === undefined
      ? undefined
      : (activeImportQuery.data ??
        (localJob?.id === activeImportId ? localJob : undefined));

  const stepKind = () => {
    if (activeImportId === undefined) {
      return "upload" as const;
    }

    if (job === undefined) {
      return "loading" as const;
    }

    if (job.status === "pending_mapping") {
      return "mapping" as const;
    }

    return "progress" as const;
  };

  const currentStep = stepKind();

  const mappingReady =
    listsQuery.data !== undefined && customFieldsQuery.data !== undefined;

  const renderedStep = () => {
    if (currentStep === "upload") {
      return "upload" as const;
    }

    if (currentStep === "mapping") {
      return mappingReady ? ("mapping" as const) : undefined;
    }

    if (currentStep === "progress") {
      return "progress" as const;
    }
  };

  const visibleStep = renderedStep();

  useEffect(() => {
    if (visibleStep === undefined) {
      return;
    }

    if (
      previousStepRef.current !== undefined &&
      previousStepRef.current !== visibleStep
    ) {
      stepHeadingRef.current?.focus();
    }

    previousStepRef.current = visibleStep;
  }, [visibleStep]);

  const descriptionFor = () => {
    if (currentStep === "upload") {
      return "Step 1 of 3: upload a CSV file of contacts to import into your audience.";
    }

    if (currentStep === "mapping") {
      return "Step 2 of 3: match your CSV columns to Contact fields and choose target Lists.";
    }

    return "Step 3 of 3: runs in the background — you can leave this page and check back anytime.";
  };

  const retryMappingDependencies = () => {
    if (listsQuery.isError) {
      listsQuery.refetch();
    }

    if (customFieldsQuery.isError) {
      customFieldsQuery.refetch();
    }
  };

  const body = () => {
    if (activeImportId === undefined) {
      return (
        <StepUpload
          headingRef={stepHeadingRef}
          onUploaded={handleUploaded}
          organization={organization}
        />
      );
    }

    if (job === undefined) {
      if (loadingFirstTime(activeImportQuery)) {
        return <PageAreaLoading label="Loading import" />;
      }

      if (
        activeImportQuery.isError &&
        Predicate.isTagged(activeImportQuery.error, "ContactImportNotFound")
      ) {
        return (
          <EmptyState
            actions={
              <Button onClick={clearImport} variant="secondary">
                Start a new import
              </Button>
            }
            description="It may have expired or belong to another organization."
            title="That import wasn’t found"
          />
        );
      }

      return (
        <LoadFailed
          onRetry={() => activeImportQuery.refetch()}
          retrying={activeImportQuery.isFetching}
          title="This import didn’t load"
        />
      );
    }

    if (job.status === "pending_mapping") {
      if (loadingFirstTime(listsQuery) || loadingFirstTime(customFieldsQuery)) {
        return <PageAreaLoading label="Loading import options" />;
      }

      if (
        listsQuery.data === undefined ||
        customFieldsQuery.data === undefined
      ) {
        return (
          <LoadFailed
            onRetry={retryMappingDependencies}
            retrying={listsQuery.isFetching || customFieldsQuery.isFetching}
            title="Import options didn’t load"
          />
        );
      }

      return (
        <StepMapping
          customFields={customFieldsQuery.data}
          headingRef={stepHeadingRef}
          job={job}
          key={job.id}
          lists={listsQuery.data}
          onCancel={clearImport}
          onStarted={handleStarted}
          organization={organization}
        />
      );
    }

    return (
      <StepProgress
        headingRef={stepHeadingRef}
        importId={job.id}
        initialJob={job}
        key={job.id}
        onStartAnother={clearImport}
        organization={organization}
      />
    );
  };

  return (
    <PageFrame>
      <div className="mq-capped">
        <PageHeader
          crumbs={[{ href: "/contacts", label: "Contacts" }]}
          description={descriptionFor()}
          title={
            currentStep === "progress" ? "Import progress" : "Import contacts"
          }
        />
        {body()}
      </div>
    </PageFrame>
  );
};
