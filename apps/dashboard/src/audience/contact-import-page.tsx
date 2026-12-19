import { Banner, Button, LinkButton, Loader } from "@cloudflare/kumo";
import { MAX_CSV_IMPORT_BYTES, MAX_CSV_IMPORT_LISTS } from "@repo/domain";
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
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { isApiErrorTag, matchApiError } from "../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import { FileArrowUpIcon } from "../icons/icons.tsx";
import { CursorPager } from "../layout/cursor-pager.tsx";
import { EmptyState, LoadFailed } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import {
  SearchablePicker,
  SearchablePickerList,
} from "../layout/searchable-picker.tsx";
import type { SearchablePickerOption } from "../layout/searchable-picker.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import {
  contactImportSkippedRowsKey,
  useContactFields,
  useContactImport,
  useContactImportSkippedRows,
  useLists,
  useStartContactImport,
  useUploadContactImport,
} from "./audience-api.ts";
import { ADDRESS_HEADER } from "./csv-addresses.ts";
import { formatCount, formatRows, formatSize } from "./format.ts";
import { addContactListsDescription } from "./list-copy.ts";

const SKIP_COLUMN = "__skip__";
const EMAIL_TARGET = "__email__";
const PROGRESS_SEGMENTS = 20;
const CSV_EXTENSION = /\.csv$/iu;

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

const uploadErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t upload that CSV file. Check your connection, then try again.",
    overrides: {
      InsufficientScope:
        "You don’t have permission to import contacts into this organization.",
      InvalidCsvFile: (failure) =>
        detailOrFallback(
          failure,
          "That CSV file couldn’t be read. Check the format and try again."
        ),
      OrganizationNotFound: "This organization is no longer available.",
    },
  });

const startImportErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t start the import. Check your connection, then try again.",
    overrides: {
      ContactImportNotFound:
        "This import is no longer available. Upload the CSV file again.",
      ContactImportNotStartable: "This import has already been started.",
      InsufficientScope: "You don’t have permission to start contact imports.",
      InvalidContactImportMapping: (failure) =>
        detailOrFallback(
          failure,
          "That column mapping isn’t valid. Check your selections and try again."
        ),
      ListNotFound:
        "One of the lists you chose no longer exists. Reload the page, then try again.",
      OrganizationNotFound: "This organization is no longer available.",
    },
  });

const progressErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t refresh this import’s progress. Check your connection, then try again.",
    overrides: {
      ContactImportNotFound:
        "This import is no longer available. It may have expired or belong to another organization.",
      InsufficientScope:
        "You don’t have permission to view this contact import.",
      OrganizationNotFound: "This organization is no longer available.",
    },
  });

const skippedRowsErrorMessage = (error: Error | null) =>
  error === null
    ? "Mailquilt couldn’t load the skipped rows. Check your connection, then try again."
    : matchApiError(error, {
        fallback:
          "Mailquilt couldn’t load the skipped rows. Check your connection, then try again.",
        overrides: {
          ContactImportNotFound:
            "This import is no longer available. It may have expired or belong to another organization.",
          InsufficientScope:
            "You don’t have permission to view skipped rows for this import.",
          OrganizationNotFound: "This organization is no longer available.",
        },
      });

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

    if (!emailAssigned && ADDRESS_HEADER.test(rawHeader.trim())) {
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
  const uploadingRef = useRef(false);
  const hintId = useId();
  const [clientError, setClientError] = useState<string | undefined>();
  const [dragging, setDragging] = useState(false);

  const handleFile = (file: File | undefined) => {
    if (file === undefined || upload.isPending || uploadingRef.current) {
      return;
    }

    if (upload.isError) {
      upload.reset();
    }

    const problem = validateFile(file);

    if (problem !== undefined) {
      setClientError(problem);

      return;
    }

    setClientError(undefined);
    uploadingRef.current = true;
    upload.mutate(file, {
      onSettled: () => {
        uploadingRef.current = false;
      },
      onSuccess: (job) => {
        onUploaded(job);
      },
    });
  };

  const error =
    clientError ??
    (upload.isError ? uploadErrorMessage(upload.error) : undefined);

  const openPicker = () => {
    if (!upload.isPending && !uploadingRef.current) {
      fileInput.current?.click();
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {error === undefined ? null : (
        <Banner role="alert" title={error} variant="error" />
      )}

      <div
        className="mq-dropzone relative flex flex-col items-center justify-center gap-1 px-6 py-10 text-center max-sm:py-8"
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
        <h2
          className="pointer-events-none mt-3 text-base font-medium text-kumo-strong focus:outline-none focus-visible:outline-2 focus-visible:outline-kumo-focus"
          ref={headingRef}
          tabIndex={-1}
        >
          Upload a CSV file
        </h2>
        <p className="pointer-events-none text-sm text-kumo-subtle" id={hintId}>
          <span className="max-sm:hidden">
            Drop one here, or click to choose.{" "}
          </span>
          <span className="sm:hidden">Tap here to choose. </span>
          Up to 10 MB and 100,000 rows.
        </p>

        <span
          aria-hidden="true"
          className="mq-dropzone-cta pointer-events-none mt-4 inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-(--color-kumo-brand) px-3 text-base leading-5 font-medium text-kumo-inverse shadow-xs select-none"
        >
          {upload.isPending ? (
            <>
              <Loader size={14} />
              Uploading…
            </>
          ) : (
            "Choose CSV file"
          )}
        </span>

        <button
          aria-busy={upload.isPending}
          aria-describedby={hintId}
          aria-disabled={upload.isPending || undefined}
          aria-label={upload.isPending ? "Uploading…" : "Choose CSV file"}
          className="absolute inset-0 cursor-pointer rounded-xl focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-kumo-focus aria-disabled:cursor-default"
          onClick={openPicker}
          type="button"
        />

        <input
          accept=".csv,text/csv"
          aria-label="CSV file"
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

      <p className="text-sm text-pretty text-kumo-subtle">
        Include column headers in the first row.{" "}
        <span>Existing opt-outs are always preserved.</span>
      </p>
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

    if (selectedLists.length > MAX_CSV_IMPORT_LISTS) {
      setValidationError(
        `Choose up to ${formatCount(MAX_CSV_IMPORT_LISTS)} lists per import.`
      );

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

  const clearStartError = () => {
    setValidationError(undefined);

    if (start.isError) {
      start.reset();
    }
  };

  const error =
    validationError ??
    (start.isError ? startImportErrorMessage(start.error) : undefined);

  const mappingOptions = useMemo<readonly SearchablePickerOption[]>(
    () => [
      {
        detail: "Required",
        id: EMAIL_TARGET,
        label: "Email (required)",
        searchText: "email required",
      },
      ...customFields.map((field) => ({
        detail: field.type,
        id: field.key,
        label: `${field.name} (${field.type})`,
        searchText: `${field.name} ${field.key} ${field.type}`,
      })),
      {
        id: SKIP_COLUMN,
        label: "Skip column",
        searchText: "skip ignore none",
      },
    ],
    [customFields]
  );

  const targetLabels = useMemo(
    () =>
      new Map<string, string>(
        mappingOptions.map((option) => [option.id, option.label])
      ),
    [mappingOptions]
  );

  const selectedListSet = useMemo(
    () => new Set<string>(selectedLists),
    [selectedLists]
  );

  const listOptions = useMemo<readonly SearchablePickerOption[]>(() => {
    const atListLimit = selectedListSet.size >= MAX_CSV_IMPORT_LISTS;

    return lists.map((list) => {
      const checked = selectedListSet.has(list.id);

      return {
        detail: `${formatCount(list.subscriptions.subscribed)} subscribed`,
        disabled: !checked && atListLimit,
        id: list.id,
        label: list.name,
      };
    });
  }, [lists, selectedListSet]);

  const toggleList = (id: string) => {
    const matched = lists.find((item) => item.id === id);

    if (matched === undefined) {
      return;
    }

    clearStartError();
    setSelectedLists((current) => {
      if (current.includes(matched.id)) {
        return current.filter((item) => item !== matched.id);
      }

      if (current.length >= MAX_CSV_IMPORT_LISTS) {
        return current;
      }

      return [...current, matched.id];
    });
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
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-kumo-hairline bg-kumo-elevated px-4 py-3 text-sm">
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

      <div className="divide-y divide-kumo-hairline overflow-hidden rounded-xl border border-kumo-line bg-kumo-base">
        <div className="hidden min-h-11 grid-cols-[1.2fr_1.4fr_1.4fr] items-center gap-4 bg-kumo-elevated px-4 py-2.5 text-sm font-medium text-kumo-subtle sm:grid">
          <span>CSV column</span>
          <span>Sample values</span>
          <span>Map to</span>
        </div>
        {job.headers.map((header, index) => {
          const currentTarget = columnTargets[index] ?? SKIP_COLUMN;
          const columnLabel = header || `Column ${index + 1}`;

          return (
            <div
              className="grid grid-cols-1 gap-2 px-4 py-3 text-sm sm:grid-cols-[1.2fr_1.4fr_1.4fr] sm:items-center sm:gap-4"
              key={`${index}-${header}`}
            >
              <span className="font-mono text-xs font-medium text-kumo-strong">
                {columnLabel}
              </span>
              <span className="truncate text-sm text-kumo-subtle">
                {sampleValuesFor(job.sampleRows, index)}
              </span>
              <SearchablePicker
                align="end"
                emptyMessage="No matching fields"
                itemPlural="fields"
                itemSingular="field"
                label={`Map ${columnLabel}`}
                mode="single"
                onSelect={(next) => {
                  setColumnTargets((current) => ({
                    ...current,
                    [index]: next,
                  }));
                  clearStartError();
                }}
                options={mappingOptions}
                searchPlaceholder="Search fields"
                triggerClassName="w-full"
                triggerValue={targetLabels.get(currentTarget) ?? "Skip column"}
                value={currentTarget}
              />
            </div>
          );
        })}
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
            {addContactListsDescription(lists)} Already-unsubscribed contacts
            stay unsubscribed.
            {lists.length > MAX_CSV_IMPORT_LISTS
              ? ` Choose up to ${formatCount(MAX_CSV_IMPORT_LISTS)} lists.`
              : ""}
          </p>
          <div className="flex flex-col gap-2 rounded-xl border border-kumo-line bg-kumo-base p-3">
            <SearchablePickerList
              emptyMessage="No matching lists"
              itemPlural="lists"
              itemSingular="list"
              label="Lists"
              maxHeight={240}
              mode="multiple"
              onSelect={toggleList}
              options={listOptions}
              searchPlaceholder="Search lists"
              values={selectedLists}
            />
            {selectedLists.length === 0 ? null : (
              <div className="flex items-center justify-between text-xs text-kumo-subtle">
                <span className="tabular-nums">
                  {formatCount(selectedLists.length)}{" "}
                  {selectedLists.length === 1 ? "list" : "lists"} selected
                </span>
                <button
                  className="cursor-pointer font-medium text-kumo-strong hover:underline focus-visible:outline-2 focus-visible:outline-kumo-focus"
                  onClick={() => {
                    clearStartError();
                    setSelectedLists([]);
                  }}
                  type="button"
                >
                  Clear selection
                </button>
              </div>
            )}
          </div>
        </fieldset>
      )}

      <div className="mq-form-end pt-2">
        <Button
          disabled={start.isPending}
          onClick={() => {
            if (!start.isPending) {
              onCancel();
            }
          }}
          type="button"
          variant="secondary"
        >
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

  const invalidatedAudience = useRef(false);
  const notifiedComplete = useRef(false);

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
            className="flex items-center gap-2.5 font-medium text-kumo-strong focus:outline-none focus-visible:outline-2 focus-visible:outline-kumo-focus"
            ref={headingRef}
            tabIndex={-1}
          >
            {isDone ? (
              <span
                aria-hidden="true"
                className="mq-done-block"
                data-done-mark=""
              />
            ) : null}
            <span>{statusHeadline()}</span>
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

      {jobQuery.isError ? (
        <div className="flex flex-col items-start gap-2">
          <Banner
            role="alert"
            title={progressErrorMessage(jobQuery.error)}
            variant="error"
          />
          <Button
            aria-busy={jobQuery.isFetching}
            onClick={() => {
              if (!jobQuery.isFetching) {
                jobQuery.refetch();
              }
            }}
            size="sm"
            type="button"
            variant="secondary"
          >
            {jobQuery.isFetching ? "Retrying…" : "Try again"}
          </Button>
        </div>
      ) : null}

      {job.skippedCount > 0 && failedWithoutRealData(skippedQuery) ? (
        <div className="flex flex-col items-start gap-2">
          <Banner
            role="alert"
            title={skippedRowsErrorMessage(skippedQuery.error)}
            variant="error"
          />
          <Button
            aria-busy={skippedQuery.isFetching}
            onClick={() => {
              if (!skippedQuery.isFetching) {
                skippedQuery.refetch();
              }
            }}
            size="sm"
            type="button"
            variant="secondary"
          >
            {skippedQuery.isFetching ? "Retrying…" : "Try again"}
          </Button>
        </div>
      ) : null}

      {job.skippedCount > 0 &&
      !failedWithoutRealData(skippedQuery) &&
      skippedQuery.data !== undefined ? (
        <div className="overflow-hidden rounded-xl border border-kumo-line bg-kumo-base">
          <div className="border-b border-kumo-hairline bg-kumo-elevated px-4 py-2.5 text-sm font-medium text-kumo-subtle">
            Skipped rows ({formatCount(job.skippedCount)})
          </div>
          <ul className="divide-y divide-kumo-hairline">
            {skippedQuery.data.rows.map((item) => (
              <li
                className="flex flex-col gap-0.5 px-4 py-2.5 text-sm sm:flex-row sm:items-baseline sm:justify-between sm:gap-2"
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
        <div className="mq-form-end pt-2">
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
      return "Step 2 of 3: match your CSV columns to contact fields and choose target lists.";
    }

    if (job?.status === "completed") {
      return "Step 3 of 3: import finished. Review created, updated, and skipped rows below.";
    }

    if (job?.status === "failed") {
      return "Step 3 of 3: import stopped before finishing. Review the error below.";
    }

    return "Step 3 of 3: importing your CSV rows now. Keep this tab open to watch progress.";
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
        isApiErrorTag(activeImportQuery.error, "ContactImportNotFound")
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
        <div className="mq-step-enter" key={visibleStep ?? "loading"}>
          {body()}
        </div>
      </div>
    </PageFrame>
  );
};
