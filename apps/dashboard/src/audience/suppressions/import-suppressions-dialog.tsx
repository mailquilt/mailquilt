import { Banner, Button } from "@cloudflare/kumo";
import { MAX_SUPPRESSIONS_ADDED_AT_ONCE } from "@repo/domain";
import type { Organization } from "@repo/domain";
import { useBlocker } from "@tanstack/react-router";
import { Array as Arr } from "effect";
import { useEffect, useId, useRef, useState } from "react";

import { matchApiError, rateLimitedMessage } from "../../api-errors.ts";
import {
  DownloadSimpleIcon,
  FileArrowUpIcon,
  FileCsvIcon,
} from "../../icons/icons.tsx";
import { ActionDialog } from "../../layout/action-dialog.tsx";
import { PatchLoader, SlotArt } from "../../layout/empty-state.tsx";
import { SearchablePicker } from "../../layout/searchable-picker.tsx";
import { useConfirmationToast } from "../../layout/toast.tsx";
import { useMediaQuery } from "../../layout/virtual-list.tsx";
import { useRefreshSuppressions, useSuppressBatch } from "../audience-api.ts";
import { downloadCsvFile } from "../csv-download.ts";
import { formatCount, formatRows, formatSize } from "../format.ts";
import { countOfAddresses, suppressedMessage } from "./addresses.ts";
import {
  addressesIn,
  EMAIL_HEADER_EXAMPLES,
  readCsv,
} from "./csv-addresses.ts";
import type { ColumnAddresses, CsvFile } from "./csv-addresses.ts";

const DESKTOP = "(min-width: 640px)";

const MAX_FILE_BYTES = 10 * 1024 * 1024;

const SKIPPED_SHOWN = 3;

const CSV_FILE = /\.csv$/iu;

interface ChosenFile {
  readonly name: string;
  readonly size: number;
}

interface Totals {
  readonly added: number;
  readonly alreadySuppressed: number;
}

type Step =
  | { readonly kind: "choose"; readonly refused?: string }
  | { readonly kind: "reading"; readonly file: ChosenFile }
  | {
      readonly kind: "read";
      readonly file: ChosenFile;
      readonly csv: CsvFile;
      readonly column: number | undefined;
      readonly found: ColumnAddresses;
    }
  | {
      readonly kind: "importing" | "done";
      readonly file: ChosenFile;
      readonly found: ColumnAddresses;
      readonly sent: number;
      readonly totals: Totals;
    }
  | {
      readonly kind: "failed";
      readonly file: ChosenFile;
      readonly found: ColumnAddresses;
      readonly sent: number;
      readonly totals: Totals;
      readonly failure: string;
    };

const importFailureMessage = (error: Error) =>
  matchApiError(error, {
    fallback: "The import stopped: Mailquilt couldn’t reach its server.",
    overrides: {
      InsufficientRole:
        "The import stopped: only an organization owner or admin can import suppressions.",
      InsufficientScope:
        "The import stopped: you don’t have permission to import suppressions.",
      OrganizationNotFound:
        "The import stopped: this organization is no longer available.",
      RateLimited: (failure) =>
        `The import stopped: ${rateLimitedMessage(failure)}`,
      SignInRequired:
        "The import stopped: you’ve been signed out. Sign in again, then continue.",
    },
  });

const refusalOf = (file: File) => {
  if (!CSV_FILE.test(file.name) && file.type !== "text/csv") {
    return `${file.name} isn’t a CSV file. Save it as CSV (comma-separated) from the program it came from, then choose the CSV file.`;
  }

  if (file.size > MAX_FILE_BYTES) {
    return `${file.name} is ${formatSize(file.size)}. Mailquilt reads CSV files up to 10 MB: split it into smaller files and import each one.`;
  }
};

const actionLabelOf = (step: Step) => {
  switch (step.kind) {
    case "choose": {
      return "Choose file";
    }

    case "reading": {
      return "Suppress addresses";
    }

    case "read": {
      return step.found.addresses.length === 0
        ? "Choose another file"
        : `Suppress ${countOfAddresses(step.found.addresses.length)}`;
    }

    case "importing":
    case "done": {
      return `Suppress ${countOfAddresses(step.found.addresses.length)}`;
    }

    default: {
      return step.sent === 0
        ? `Suppress ${countOfAddresses(step.found.addresses.length)}`
        : `Suppress the other ${formatCount(step.found.addresses.length - step.sent)}`;
    }
  }
};

const FileRow = ({
  action,
  detail,
  name,
}: {
  action?: React.ReactNode;
  detail: React.ReactNode;
  name: string;
}) => (
  <div className="flex flex-wrap items-center gap-x-3 rounded-lg bg-kumo-elevated py-2.5 pr-2 pl-3 ring ring-kumo-hairline">
    <span
      aria-hidden="true"
      className="flex size-9 shrink-0 items-center justify-center rounded-md bg-(--mq-block-ink) text-kumo-inverse"
    >
      <FileCsvIcon className="size-5" />
    </span>
    <span className="min-w-0 flex-1 basis-40">
      <span className="block font-medium break-words text-kumo-strong">
        {name}
      </span>
      <span className="block text-sm text-kumo-subtle">{detail}</span>
    </span>
    {action}
  </div>
);

const SkippedRows = ({
  column,
  skipped,
}: {
  column: string;
  skipped: ColumnAddresses["skipped"];
}) => {
  const more = skipped.length - SKIPPED_SHOWN;

  const handleDownload = () => {
    downloadCsvFile(
      "suppressions-skipped-rows.csv",
      ["row_number", "column", "value"],
      skipped.map(({ row, value }) => [String(row), column, value])
    );
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-pretty text-kumo-default">
          <span className="font-medium text-kumo-strong">
            {formatRows(skipped.length)} skipped
          </span>
          : {skipped.length === 1 ? "its" : "their"} {column} column isn’t an
          email address.
        </p>
        <Button
          icon={DownloadSimpleIcon}
          onClick={handleDownload}
          size="sm"
          type="button"
          variant="secondary"
        >
          Download skipped rows CSV
        </Button>
      </div>
      <ul className="mt-2 border-t border-kumo-hairline text-sm">
        {skipped.slice(0, SKIPPED_SHOWN).map(({ row, value }) => (
          <li
            className="flex gap-4 border-b border-kumo-hairline py-1.5 last:border-b-0"
            key={row}
          >
            <span className="w-20 shrink-0 text-kumo-subtle tabular-nums">
              Row {formatCount(row)}
            </span>
            <span
              className={`min-w-0 wrap-anywhere ${value === "" ? "text-kumo-subtle" : "text-kumo-default"}`}
            >
              {value === "" ? "Empty" : value}
            </span>
          </li>
        ))}
      </ul>
      {more > 0 ? (
        <p className="mt-1.5 text-sm text-kumo-subtle">
          Showing {formatCount(SKIPPED_SHOWN)} of {formatCount(skipped.length)}{" "}
          skipped rows. Download the CSV for all {formatCount(skipped.length)}.
        </p>
      ) : null}
    </div>
  );
};

const noteWhileSending = (kind: Step["kind"], sent: number) => {
  if (kind !== "failed") {
    return `Keep this page open until it’s done. Mailquilt sends the addresses in parts of ${MAX_SUPPRESSIONS_ADDED_AT_ONCE} from your browser.`;
  }

  return sent === 0
    ? "Mailquilt couldn’t confirm any part of it. Trying again is safe: an address that went through already is counted, not added twice."
    : `Those ${formatCount(sent)} stay suppressed, whatever you do next. Suppressing the rest is safe to repeat: an address that went through already is counted, not added twice.`;
};

const MOST_SEGMENTS = 20;

const batchesOf = (count: number) =>
  Math.ceil(count / MAX_SUPPRESSIONS_ADDED_AT_ONCE);

const ImportProgress = ({
  failed,
  sent,
  total,
}: {
  failed: boolean;
  sent: number;
  total: number;
}) => {
  const batches = batchesOf(total);
  const segments = Math.min(batches, MOST_SEGMENTS);
  const sentBatches = batchesOf(sent);

  const lastBatchOf = (segment: number) =>
    Math.ceil(((segment + 1) * batches) / segments);

  const stateOf = (segment: number) => {
    if (lastBatchOf(segment) <= sentBatches) {
      return "done";
    }

    const sending =
      !failed && (segment === 0 || lastBatchOf(segment - 1) <= sentBatches);

    return sending ? "sending" : "waiting";
  };

  return (
    <div className="flex flex-col gap-2.5">
      <div aria-hidden="true" className="mq-batches">
        {Array.from({ length: segments }, (_, index) => (
          <i data-state={stateOf(index)} key={index} />
        ))}
      </div>
      <output className="block text-sm text-kumo-default tabular-nums">
        {failed && sent === 0 ? (
          "None confirmed before it stopped"
        ) : (
          <>
            {failed ? null : "Suppressing "}
            <span className="font-medium text-kumo-strong">
              {formatCount(sent)} of {formatCount(total)}
            </span>
            {failed ? " suppressed before it stopped" : "…"}
          </>
        )}
      </output>
    </div>
  );
};

/**
 * Imports Suppressions from a CSV file. The file is read in the browser:
 * only its addresses are sent, 250 to a request, one request at a time.
 * If a request fails, the ones before it stay Suppressed, and the rest can
 * be sent again; an address already Suppressed is counted, not added twice.
 * Give it `useDialog`'s `key` and `handleExited`, so each opening starts
 * with no file.
 */
export const ImportSuppressionsDialog = ({
  finalFocus,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  finalFocus: React.RefObject<HTMLElement | null>;
  /** `useDialog`'s `handleExited`, so it starts fresh after each close. */
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  organization: Organization;
}) => {
  const [step, setStep] = useState<Step>({ kind: "choose" });
  const [dragging, setDragging] = useState(false);
  const refresh = useRefreshSuppressions(organization.id);
  const sendBatch = useSuppressBatch(organization.id);
  const toasts = useConfirmationToast();
  const isDesktop = useMediaQuery(DESKTOP);
  const formId = useId();
  const columnLabelId = useId();
  const columnTriggerId = useId();
  const dropzoneLabelId = useId();
  const dropzoneHintId = useId();
  const picker = useRef<HTMLInputElement>(null);

  // WARNING: a file dropped beside the drop zone would otherwise be opened by the browser, leaving the app.
  useEffect(() => {
    if (!open) {
      return;
    }

    const keepFile = (event: DragEvent) => event.preventDefault();

    window.addEventListener("dragover", keepFile);
    window.addEventListener("drop", keepFile);

    return () => {
      window.removeEventListener("dragover", keepFile);
      window.removeEventListener("drop", keepFile);
    };
  }, [open]);

  const importing = step.kind === "importing";

  useBlocker({
    enableBeforeUnload: () => importing,
    shouldBlockFn: () => importing,
  });

  const shown = useRef(true);

  useEffect(() => {
    shown.current = true;

    return () => {
      shown.current = false;
    };
  }, []);

  const read = async (file: File) => {
    const refused = refusalOf(file);

    if (refused !== undefined) {
      setStep({ kind: "choose", refused });

      return;
    }

    const chosen = { name: file.name, size: file.size };
    setStep({ file: chosen, kind: "reading" });

    const text = await file.text().catch(() => null);

    if (text === null) {
      setStep({
        kind: "choose",
        refused: `Mailquilt couldn’t read ${file.name}. Choose it again.`,
      });

      return;
    }

    const csv = readCsv(text);

    setStep({
      column: csv.column,
      csv,
      file: chosen,
      found:
        csv.column === undefined
          ? { addresses: [], skipped: [] }
          : addressesIn(csv, csv.column),
      kind: "read",
    });
  };

  const finish = (file: ChosenFile, found: ColumnAddresses, totals: Totals) => {
    setStep({
      file,
      found,
      kind: "done",
      sent: found.addresses.length,
      totals,
    });
    refresh();
    onOpenChange(false);
    toasts.add(
      suppressedMessage(totals, {
        alsoSkipped:
          found.skipped.length === 0
            ? undefined
            : `${formatRows(found.skipped.length)} ${found.skipped.length === 1 ? "wasn’t an address" : "weren’t addresses"}`,
      })
    );
  };

  const send: (
    file: ChosenFile,
    found: ColumnAddresses,
    sent: number,
    totals: Totals
  ) => Promise<void> = async (file, found, sent, totals) => {
    const batch = found.addresses.slice(
      sent,
      sent + MAX_SUPPRESSIONS_ADDED_AT_ONCE
    );

    if (!shown.current) {
      return;
    }

    if (!Arr.isReadonlyArrayNonEmpty(batch)) {
      finish(file, found, totals);

      return;
    }

    setStep({ file, found, kind: "importing", sent, totals });

    try {
      const result = await sendBatch.mutateAsync(batch);

      return send(file, found, sent + batch.length, {
        added: totals.added + result.added,
        alreadySuppressed: totals.alreadySuppressed + result.alreadySuppressed,
      });
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));

      setStep({
        failure: importFailureMessage(failure),
        file,
        found,
        kind: "failed",
        sent,
        totals,
      });
      refresh();
    }
  };

  const act = () => {
    switch (step.kind) {
      case "read": {
        if (step.found.addresses.length === 0) {
          picker.current?.click();
        } else {
          send(step.file, step.found, 0, { added: 0, alreadySuppressed: 0 });
        }

        return;
      }

      case "failed": {
        send(step.file, step.found, step.sent, step.totals);

        return;
      }

      default: {
        if (step.kind === "choose") {
          picker.current?.click();
        }
      }
    }
  };

  const chooseAnother = (
    <Button
      className="shrink-0 max-sm:ml-9"
      onClick={() => picker.current?.click()}
      type="button"
      variant="ghost"
    >
      Choose another
    </Button>
  );

  const body = () => {
    switch (step.kind) {
      case "choose": {
        const dropzoneLabel = isDesktop
          ? "Drop a CSV file here"
          : "Tap to choose a CSV file";

        const dropzoneHint = isDesktop
          ? "or click to choose. Up to 10 MB."
          : "Up to 10 MB.";

        return (
          <>
            {step.refused === undefined ? null : (
              <Banner role="alert" title={step.refused} variant="error" />
            )}
            <div
              className="mq-dropzone relative flex flex-col items-center justify-center gap-1 px-6 py-8 text-center max-sm:py-6"
              data-dragging={dragging ? "" : undefined}
              data-invalid={step.refused === undefined ? undefined : ""}
              onDragLeave={(event) => {
                const stillInside =
                  event.relatedTarget instanceof Node &&
                  event.currentTarget.contains(event.relatedTarget);

                if (!stillInside) {
                  setDragging(false);
                }
              }}
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);

                const [file] = event.dataTransfer.files;

                if (file !== undefined) {
                  read(file);
                }
              }}
            >
              <FileArrowUpIcon
                aria-hidden="true"
                className="pointer-events-none size-7 text-kumo-subtle"
              />
              <p
                className="pointer-events-none mt-3 text-base font-medium text-kumo-strong"
                id={dropzoneLabelId}
              >
                {dropzoneLabel}
              </p>
              <p
                className="pointer-events-none text-sm text-kumo-subtle"
                id={dropzoneHintId}
              >
                {dropzoneHint}
              </p>
              <button
                aria-describedby={dropzoneHintId}
                aria-labelledby={dropzoneLabelId}
                className="absolute inset-0 cursor-pointer rounded-xl focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-kumo-focus"
                onClick={() => picker.current?.click()}
                type="button"
              />
            </div>
            <p className="text-sm text-pretty text-kumo-subtle">
              Mailquilt uses the column named {EMAIL_HEADER_EXAMPLES}, or else
              the first column of addresses. You can change it once the file is
              read.
            </p>
          </>
        );
      }

      case "reading": {
        return (
          <FileRow
            detail={
              <span className="inline-flex items-center gap-2">
                <PatchLoader size="sm" />
                Reading the file…
              </span>
            }
            name={step.file.name}
          />
        );
      }

      case "read": {
        const { column } = step;
        const { columns } = step.csv;
        const detail = `${formatRows(step.csv.rows)}, ${formatSize(step.file.size)}`;

        if (column === undefined) {
          return (
            <>
              <FileRow detail={detail} name={step.file.name} />
              <div className="flex gap-3 px-1">
                <span className="pt-0.5">
                  <SlotArt size={20} />
                </span>
                <div className="flex flex-col gap-1">
                  <p className="font-medium text-kumo-strong">
                    No email addresses in this file
                  </p>
                  <p className="text-sm text-pretty text-kumo-subtle">
                    Mailquilt looked in every column. Check it’s the list of
                    addresses you meant to import, then choose another file.
                  </p>
                </div>
              </div>
            </>
          );
        }

        const columnName = columns[column] ?? "";

        const columnOptions = columns.map((name, index) => ({
          id: String(index),
          label: name,
        }));

        return (
          <>
            <FileRow
              action={chooseAnother}
              detail={detail}
              name={step.file.name}
            />
            <div className="flex flex-col gap-1">
              <label
                className="text-base font-medium text-kumo-strong"
                htmlFor={columnTriggerId}
                id={columnLabelId}
              >
                Addresses from column
              </label>
              <SearchablePicker
                aria-labelledby={columnLabelId}
                emptyMessage="No matching columns"
                id={columnTriggerId}
                itemPlural="columns"
                itemSingular="column"
                label="Addresses from column"
                mode="single"
                onSelect={(value) =>
                  setStep({
                    ...step,
                    column: Number(value),
                    found: addressesIn(step.csv, Number(value)),
                  })
                }
                options={columnOptions}
                searchPlaceholder="Search columns"
                triggerClassName="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
                triggerValue={columnName}
                value={String(column)}
              />
            </div>
            <div className="flex flex-col gap-4">
              <p className="font-display text-display-sm font-semibold text-kumo-strong tabular-nums">
                {step.found.addresses.length === 0
                  ? `No addresses in the ${columnName} column`
                  : `${countOfAddresses(step.found.addresses.length)} to suppress`}
              </p>
              {step.found.skipped.length === 0 ? null : (
                <SkippedRows column={columnName} skipped={step.found.skipped} />
              )}
            </div>
          </>
        );
      }

      default: {
        const total = step.found.addresses.length;
        const note = noteWhileSending(step.kind, step.sent);

        return (
          <>
            {step.kind === "failed" ? (
              <Banner role="alert" title={step.failure} variant="error" />
            ) : null}
            <FileRow detail={countOfAddresses(total)} name={step.file.name} />
            <ImportProgress
              failed={step.kind === "failed"}
              sent={step.sent}
              total={total}
            />
            <p className="text-sm text-pretty text-kumo-subtle">{note}</p>
          </>
        );
      }
    }
  };

  return (
    <ActionDialog
      actionLabel={actionLabelOf(step)}
      busy={step.kind === "reading" || step.kind === "importing"}
      description="Mailquilt suppresses the addresses in one column of the file. Only those addresses leave your computer; the rest of the file isn’t sent."
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Import a CSV"
    >
      <form
        className="flex flex-col gap-5"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();
          act();
        }}
      >
        <input
          accept=".csv,text/csv"
          aria-label="CSV file"
          className="sr-only"
          onChange={(event) => {
            const [file] = event.currentTarget.files ?? [];
            event.currentTarget.value = "";

            if (file !== undefined) {
              read(file);
            }
          }}
          ref={picker}
          tabIndex={-1}
          type="file"
        />
        {body()}
      </form>
    </ActionDialog>
  );
};
