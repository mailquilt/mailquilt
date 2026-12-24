import {
  Banner,
  Button,
  Checkbox,
  LayerCard,
  LinkButton,
  Switch,
} from "@cloudflare/kumo";
import {
  buildPlatformDispositionIndex,
  classifyMailchimpFileName,
  ContactFieldKey,
  ContactFieldName,
  ContactFieldTypeSchema,
  detectPlatformColumnRoles,
  MAX_CONTACT_FIELD_KEY_LENGTH,
  MAX_CONTACT_FIELDS,
  MAX_CSV_IMPORT_BYTES,
  MAX_CSV_IMPORT_LISTS,
  MAX_TAGS_PER_ORGANIZATION,
  suggestPlatformFieldKey,
} from "@repo/domain";
import type {
  AddressVerificationVendor,
  ContactField,
  ContactImport,
  ContactImportId,
  ContactImportRowDisposition,
  ContactImportSourcePlatform,
  List,
  ListId,
  Organization,
} from "@repo/domain";
import { useForm } from "@tanstack/react-form";
import { useQueryClient } from "@tanstack/react-query";
import { Predicate, Schema } from "effect";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { isApiErrorTag, matchApiError } from "../../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../../api.ts";
import { notifySignInRequired } from "../../auth/auth-client.ts";
import { QuiltStatusBlock } from "../../brand/quilt-block.tsx";
import { FormField } from "../../forms/form-field.tsx";
import { submitForm } from "../../forms/submit-form.ts";
import {
  DownloadSimpleIcon,
  FileArrowUpIcon,
  PlusIcon,
  WarningIcon,
  XIcon,
} from "../../icons/icons.tsx";
import { ActionDialog, useDialog } from "../../layout/action-dialog.tsx";
import { BusyButton } from "../../layout/busy-button.tsx";
import { CursorPager } from "../../layout/cursor-pager.tsx";
import {
  EmptyState,
  LoadFailed,
  PatchLoader,
} from "../../layout/empty-state.tsx";
import { PageFrame } from "../../layout/page-frame.tsx";
import { PageHeader } from "../../layout/page-header.tsx";
import { PageAreaLoading } from "../../layout/page-states.tsx";
import {
  SearchablePicker,
  SearchablePickerList,
} from "../../layout/searchable-picker.tsx";
import type { SearchablePickerOption } from "../../layout/searchable-picker.tsx";
import { SettingsSection } from "../../layout/settings-section.tsx";
import { useConfirmationToast } from "../../layout/toast.tsx";
import { addressVerificationVendorInfo } from "../../organizations/address-verification-vendors.ts";
import { invalidateSidebarCounts } from "../../organizations/sidebar-counts-api.ts";
import {
  contactImportSkippedRowsKey,
  fetchAllContactImportSkippedRows,
  useContactFields,
  useContactImport,
  useContactImports,
  useContactImportSkippedRows,
  useContactImportVerificationEstimate,
  useCreateContactField,
  useLists,
  useStartContactImport,
  useSuppressionPage,
  useTags,
  useUploadContactImport,
} from "../audience-api.ts";
import { downloadCsvFile } from "../csv-download.ts";
import {
  formatCappedCount,
  formatCount,
  formatDay,
  formatRows,
  formatSize,
} from "../format.ts";
import { LabeledSelect } from "../labeled-select.tsx";
import {
  importDoubleOptInSummary,
  listPickerDetail,
} from "../lists/list-copy.ts";
import type { SuppressionSearch } from "../suppressions/suppression-search.ts";
import { useDiscardContactImport } from "./contact-imports-api.ts";

const EMPTY_SUPPRESSION_SEARCH: SuppressionSearch = {};

const SUPPRESSIONS_BANNER_QUERY_OPTIONS = {
  refetchOnWindowFocus: false,
  retryWhenFailed: false,
  staleTime: 30_000,
} as const;

const suppressionsReminderStorageKey = (organizationId: string) =>
  `mailquilt.import-suppressions-dismissed.${organizationId}`;

const isSuppressionsReminderDismissed = (organizationId: string) => {
  try {
    return (
      localStorage.getItem(suppressionsReminderStorageKey(organizationId)) ===
      "1"
    );
  } catch {
    return false;
  }
};

const dismissSuppressionsReminder = (organizationId: string) => {
  try {
    localStorage.setItem(suppressionsReminderStorageKey(organizationId), "1");

    return true;
  } catch {
    return false;
  }
};

const SuppressionsFirstCallout = ({
  onDismiss,
}: {
  readonly onDismiss: () => void;
}) => (
  <div className="mb-6">
    <Banner icon={<WarningIcon />} variant="alert">
      <div className="flex min-w-0 flex-1 flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="min-w-0 flex-1 text-sm leading-snug text-pretty">
          <span className="font-semibold">
            Importing a CSV of active subscribers only?
          </span>{" "}
          Import your unsubscribes and bounces first so opted-out contacts stay
          suppressed.
        </p>
        <div className="flex shrink-0 items-center gap-1.5 max-sm:w-full">
          <LinkButton
            className="max-sm:h-10 max-sm:flex-1 max-sm:justify-center max-sm:text-base"
            href="/suppressions"
            size="sm"
            variant="secondary"
          >
            Import suppressions
          </LinkButton>
          <Button
            aria-label="Dismiss suppressions reminder"
            className="size-8 shrink-0 justify-center px-0 max-sm:size-10"
            onClick={onDismiss}
            size="xs"
            type="button"
            variant="ghost"
          >
            <XIcon aria-hidden="true" className="size-4" />
          </Button>
        </div>
      </div>
    </Banner>
  </div>
);

const SKIP_COLUMN = "__skip__";
const EMAIL_TARGET = "__email__";
const TAGS_TARGET = "__tags__";
const ATTRIBUTES_TARGET = "__attributes__";
const CREATE_FIELD_TARGET = "__create_field__";
const PROGRESS_SEGMENTS = 20;
const CSV_EXTENSION = /\.csv$/iu;
const ZIP_EXTENSION = /\.zip$/iu;
const HEADER_NORMALIZE_PATTERN = /[^a-z0-9]+/gu;
const FORBIDDEN_JSON_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const NewInlineFieldSchema = Schema.Struct({
  key: ContactFieldKey,
  name: ContactFieldName,
  type: ContactFieldTypeSchema,
});

const INLINE_FIELD_TYPE_OPTIONS = [
  { label: "Text", value: "text" },
  { label: "Number", value: "number" },
  { label: "Date", value: "date" },
  { label: "Boolean", value: "boolean" },
] as const;

const suggestInlineFieldKey = (name: string) => {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replaceAll(HEADER_NORMALIZE_PATTERN, "_")
    .replaceAll(/^_+|_+$/gu, "");

  if (cleaned === "") {
    return "";
  }

  const suggested = /^[a-z]/u.test(cleaned) ? cleaned : `f_${cleaned}`;

  return suggested
    .slice(0, MAX_CONTACT_FIELD_KEY_LENGTH)
    .replaceAll(/_+$/gu, "");
};

const normalizeAttrKey = (raw: string) =>
  raw
    .trim()
    .toLowerCase()
    .replaceAll(HEADER_NORMALIZE_PATTERN, "_")
    .replaceAll(/^_+|_+$/gu, "");

const createInlineFieldErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t add the field. Check your connection, then try again.",
    overrides: {
      ContactFieldLimitReached: `You’ve reached the limit of ${MAX_CONTACT_FIELDS} custom fields.`,
      InsufficientScope:
        "You don’t have permission to manage custom fields in this organization.",
      OrganizationNotFound: "This organization is no longer available.",
    },
  });

const importStatusChipFor = (status: ContactImport["status"]) => {
  switch (status) {
    case "pending_mapping": {
      return { label: "Needs mapping", tone: "warn" as const };
    }

    case "queued": {
      return { label: "Queued", tone: "ink" as const };
    }

    case "processing": {
      return { label: "Processing", tone: "ink" as const };
    }

    case "completed": {
      return { label: "Completed", tone: "ok" as const };
    }

    default: {
      return { label: "Failed", tone: "danger" as const };
    }
  }
};

const importActionLabelFor = (status: ContactImport["status"]) => {
  if (status === "pending_mapping") {
    return "Continue mapping";
  }

  if (status === "queued" || status === "processing") {
    return "View progress";
  }

  return "View summary";
};

const JsonObjectSchema = Schema.Record(Schema.String, Schema.Unknown);

const decodeJsonObject = Schema.decodeUnknownOption(JsonObjectSchema);

const collectUnmappedListmonkKeys = (
  sampleRows: readonly (readonly string[])[],
  attributesColumnIndex: number,
  customFields: readonly ContactField[]
) => {
  const exactKeys = new Set(customFields.map((field) => field.key));

  const lowerKeys = new Set(
    customFields.map((field) => normalizeAttrKey(field.key))
  );

  const missing: string[] = [];
  const seenMissing = new Set<string>();

  for (const row of sampleRows) {
    const raw = (row[attributesColumnIndex] ?? "").trim();

    if (raw === "" || raw === "{}" || raw === "null") {
      continue;
    }

    let parsed: unknown;

    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }

    const decoded = decodeJsonObject(parsed);

    if (decoded._tag === "None") {
      continue;
    }

    for (const key of Object.keys(decoded.value)) {
      if (FORBIDDEN_JSON_KEYS.has(key)) {
        continue;
      }

      const normalized = normalizeAttrKey(key);

      if (
        exactKeys.has(key) ||
        lowerKeys.has(normalized) ||
        seenMissing.has(key)
      ) {
        continue;
      }

      seenMissing.add(key);
      missing.push(key);
    }
  }

  return missing;
};

const tagCapWarningFor = (
  tagsColumnMapped: boolean,
  detectedTagCount: number,
  existingTagCount: number | undefined
) => {
  if (!tagsColumnMapped || detectedTagCount === 0) {
    return;
  }

  if (detectedTagCount > MAX_TAGS_PER_ORGANIZATION) {
    return `This file has ${formatCount(detectedTagCount)} detected tags, which exceeds the ${formatCount(MAX_TAGS_PER_ORGANIZATION)}-tag organization limit. Any new tags beyond ${formatCount(MAX_TAGS_PER_ORGANIZATION)} won’t be created.`;
  }

  if (
    existingTagCount !== undefined &&
    existingTagCount + detectedTagCount > MAX_TAGS_PER_ORGANIZATION
  ) {
    return `This organization already has ${formatCount(existingTagCount)} tags and this file has ${formatCount(detectedTagCount)} detected tags. Any new tags beyond the ${formatCount(MAX_TAGS_PER_ORGANIZATION)}-tag organization limit won’t be created.`;
  }
};

interface PlatformOption {
  readonly acceptsZip: boolean;
  readonly ext: string;
  readonly hint: string;
  readonly id: ContactImportSourcePlatform;
  readonly name: string;
}

const PLATFORMS: readonly PlatformOption[] = [
  {
    acceptsZip: true,
    ext: "Audience .zip or .csv",
    hint: "Export from Audience > All contacts > Export Audience. Upload the full ZIP to preserve subscribed, unsubscribed, cleaned bounces, and tags in one pass.",
    id: "mailchimp",
    name: "Mailchimp",
  },
  {
    acceptsZip: false,
    ext: "Subscribers .csv",
    hint: "Export from Grow > Subscribers > Bulk Actions > Export. Preserves active, cancelled, bounced, complained statuses and tags.",
    id: "kit",
    name: "Kit",
  },
  {
    acceptsZip: false,
    ext: "Subscribers .csv",
    hint: "Export from Subscribers > Export. Preserves active status, disabled emails, and subscription tier.",
    id: "substack",
    name: "Substack",
  },
  {
    acceptsZip: false,
    ext: "List export .csv",
    hint: "Upload subscribed, unsubscribed, bounced, or complained CSVs from your Sendy list.",
    id: "sendy",
    name: "Sendy",
  },
  {
    acceptsZip: false,
    ext: "Subscribers .csv",
    hint: "Export subscribers CSV from listmonk. Preserves enabled/blocklisted status and JSON attributes.",
    id: "listmonk",
    name: "listmonk",
  },
  {
    acceptsZip: false,
    ext: "Any .csv up to 10 MB",
    hint: "Map any email column and custom fields manually.",
    id: "csv",
    name: "Standard CSV",
  },
];

const platformOptionFor = (id: ContactImportSourcePlatform) =>
  PLATFORMS.find((item) => item.id === id) ??
  PLATFORMS.at(-1) ?? {
    acceptsZip: false,
    ext: "Any .csv up to 10 MB",
    hint: "Map any email column and custom fields manually.",
    id: "csv" as const,
    name: "Standard CSV",
  };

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
      "Mailquilt couldn’t upload that file. Check your connection, then try again.",
    overrides: {
      InsufficientScope:
        "You don’t have permission to import contacts into this organization.",
      InvalidCsvFile: (failure) =>
        detailOrFallback(
          failure,
          "That file couldn’t be read. Check the export format and try again."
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
        "This import is no longer available. Upload the file again.",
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

const discardImportErrorMessage = (error: Error) =>
  matchApiError(error, {
    fallback:
      "Mailquilt couldn’t discard this import. Check your connection, then try again.",
    overrides: {
      ContactImportNotFound:
        "This import is no longer available. It may have already been discarded or expired.",
      ContactImportNotStartable:
        "This import has already been started and can’t be discarded.",
      InsufficientScope:
        "You don’t have permission to discard contact imports.",
      OrganizationNotFound: "This organization is no longer available.",
    },
  });

const DiscardImportDialog = ({
  finalFocus,
  importId,
  onDiscarded,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly importId: ContactImportId | undefined;
  readonly onDiscarded?: () => void;
  readonly onExited?: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
}) => {
  const discard = useDiscardContactImport(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();

  return (
    <ActionDialog
      actionLabel="Discard import"
      busy={discard.isPending}
      description="Discard this uploaded file? The staged rows will be permanently removed and nothing will be imported."
      destructive
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Discard import?"
    >
      <form
        className="flex flex-col gap-3"
        id={formId}
        onSubmit={(event) => {
          event.preventDefault();

          if (importId === undefined || discard.isPending) {
            return;
          }

          discard.mutate(importId, {
            onSuccess: () => {
              onOpenChange(false);
              toasts.add({ title: "Import discarded" });
              onDiscarded?.();
            },
          });
        }}
      >
        {discard.isError ? (
          <Banner
            role="alert"
            title={discardImportErrorMessage(discard.error)}
            variant="error"
          />
        ) : null}
      </form>
    </ActionDialog>
  );
};

const FIELD_TYPE_LABELS: Record<ContactField["type"], string> = {
  boolean: "Boolean",
  date: "Date",
  number: "Number",
  text: "Text",
};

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

const validateFile = (file: File, platform: PlatformOption) => {
  const isCsv = CSV_EXTENSION.test(file.name) || file.type === "text/csv";

  const isZip =
    ZIP_EXTENSION.test(file.name) ||
    file.type === "application/zip" ||
    file.type === "application/x-zip-compressed";

  if (platform.acceptsZip) {
    if (!isCsv && !isZip) {
      return `${file.name} isn’t a ZIP or CSV file. Export your audience from Mailchimp and upload the .zip or .csv file.`;
    }
  } else if (!isCsv) {
    return `${file.name} isn’t a CSV file. Export it as comma-separated values (.csv) and try again.`;
  }

  if (file.size === 0) {
    return `${file.name} is empty.`;
  }

  if (file.size > MAX_CSV_IMPORT_BYTES) {
    return `${file.name} is ${formatSize(file.size)}. Mailquilt imports files up to 10 MB.`;
  }
};

const initialMappingFor = (
  sourcePlatform: ContactImportSourcePlatform,
  headers: readonly string[],
  customFields: readonly ContactField[]
) => {
  const roles = detectPlatformColumnRoles(sourcePlatform, headers);

  const fieldByLowerKey = new Map(
    customFields.map((field) => [field.key.toLowerCase(), field.key])
  );

  const usedFields = new Set<string>();

  const entries = headers.map((rawHeader, index) => {
    if (roles.emailColumn === index) {
      return [index, EMAIL_TARGET] as const;
    }

    if (roles.tagsColumn === index) {
      return [index, TAGS_TARGET] as const;
    }

    if (roles.attributesColumn === index) {
      return [index, ATTRIBUTES_TARGET] as const;
    }

    const matchedKey = suggestPlatformFieldKey(
      sourcePlatform,
      rawHeader,
      fieldByLowerKey
    );

    if (matchedKey !== null && !usedFields.has(matchedKey)) {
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

const formatTagPreview = (
  detectedTagCount: number,
  sampleTags: readonly string[]
) => {
  if (detectedTagCount === 0) {
    return "No tags found in this column.";
  }

  const shown = sampleTags.slice(0, 3);
  const remaining = Math.max(0, detectedTagCount - shown.length);
  const tagWord = detectedTagCount === 1 ? "tag" : "tags";

  if (shown.length === 0) {
    return `${formatCount(detectedTagCount)} ${tagWord} detected`;
  }

  const suffix = remaining > 0 ? `, and ${formatCount(remaining)} more` : "";

  return `${formatCount(detectedTagCount)} ${tagWord} detected (${shown.join(", ")}${suffix})`;
};

type ChipTone = "danger" | "ink" | "muted" | "ok" | "warn";

const StatusChip = ({
  label,
  tone,
}: {
  readonly label: string;
  readonly tone: ChipTone;
}) => (
  <span className="mq-import-status-chip">
    <span aria-hidden="true" className="mq-import-sq" data-tone={tone} />
    {label}
  </span>
);

interface StatusChipSpec {
  readonly label: string;
  readonly tone: ChipTone;
}

const dispositionChipFor = (disposition: ContactImportRowDisposition) => {
  if (disposition === "subscribed") {
    return { label: "Subscribed", tone: "ok" } satisfies StatusChipSpec;
  }

  if (disposition === "unsubscribed") {
    return { label: "Unsubscribed", tone: "muted" } satisfies StatusChipSpec;
  }

  if (disposition === "opted_out") {
    return { label: "Opted out", tone: "muted" } satisfies StatusChipSpec;
  }

  if (disposition === "hard_bounce" || disposition === "complaint") {
    return { label: "Suppressed", tone: "danger" } satisfies StatusChipSpec;
  }

  return { label: "Non-subscribed", tone: "muted" } satisfies StatusChipSpec;
};

const statusColumnIndicesFor = (job: ContactImport) => {
  const result = new Set<number>();

  if (job.sourcePlatform === "csv") {
    return result;
  }

  const index = buildPlatformDispositionIndex(job.headers);

  if (job.sourcePlatform === "mailchimp") {
    if (
      job.sourceFiles.length === 0 &&
      (job.filename === null ||
        classifyMailchimpFileName(job.filename) === null) &&
      index.statusCol >= 0
    ) {
      result.add(index.statusCol);
    }

    return result;
  }

  if (job.sourcePlatform === "substack") {
    if (index.emailDisabledCol >= 0) {
      result.add(index.emailDisabledCol);
    } else if (index.activeSubscriptionCol >= 0) {
      result.add(index.activeSubscriptionCol);
    }

    return result;
  }

  if (job.sourcePlatform === "sendy") {
    for (const column of [
      index.statusCol,
      index.complainedCol,
      index.bouncedCol,
      index.unsubscribedCol,
    ]) {
      if (column >= 0) {
        result.add(column);
      }
    }

    return result;
  }

  if (index.statusCol >= 0) {
    result.add(index.statusCol);
  }

  return result;
};

const subscribedCopyFor = (
  rowCount: number,
  selectedListCount: number,
  detectedTagCount = 0
) => {
  const rows = formatRows(rowCount);

  const tagSuffix =
    detectedTagCount > 0
      ? ` and attach ${formatCount(detectedTagCount)} ${detectedTagCount === 1 ? "tag" : "tags"} from TAGS`
      : "";

  if (selectedListCount > 0) {
    const listWord = selectedListCount === 1 ? "list" : "lists";

    return {
      chip: { label: "Subscribed", tone: "ok" } satisfies StatusChipSpec,
      description: `${rows} will subscribe to your selected ${listWord}${tagSuffix}.`,
    };
  }

  return {
    chip: { label: "Contacts only", tone: "muted" } satisfies StatusChipSpec,
    description: `${rows} will be imported as contacts without subscribing to a list${tagSuffix}.`,
  };
};

const unsubscribedCopyFor = (
  rowCount: number,
  selectedListCount: number,
  optOutUnsubscribed: boolean
) => {
  const rows = formatRows(rowCount);

  if (selectedListCount > 0) {
    const listWord = selectedListCount === 1 ? "list" : "lists";

    return {
      chip: { label: "Unsubscribed", tone: "muted" } satisfies StatusChipSpec,
      description: optOutUnsubscribed
        ? `${rows} will be recorded as unsubscribed on your selected ${listWord} and opted out across the organization so they are never emailed.`
        : `${rows} will be recorded as unsubscribed on your selected ${listWord} so they are never emailed.`,
    };
  }

  if (optOutUnsubscribed) {
    return {
      chip: { label: "Opted out", tone: "muted" } satisfies StatusChipSpec,
      description: `${rows} will be recorded with an organization-wide opt-out so they are never emailed.`,
    };
  }

  return {
    chip: { label: "Not preserved", tone: "warn" } satisfies StatusChipSpec,
    description: `${rows} will be imported as contacts without recording an unsubscribe or opt-out.`,
  };
};

const mailchimpFileRowCopy = (
  disposition: ContactImportRowDisposition,
  rowCount: number,
  detectedTagCount: number,
  selectedListCount: number,
  optOutUnsubscribed: boolean
) => {
  if (disposition === "subscribed") {
    return subscribedCopyFor(rowCount, selectedListCount, detectedTagCount);
  }

  if (disposition === "unsubscribed") {
    return unsubscribedCopyFor(rowCount, selectedListCount, optOutUnsubscribed);
  }

  const rows = formatRows(rowCount);

  if (disposition === "hard_bounce") {
    return {
      chip: dispositionChipFor(disposition),
      description: `${rows} will be added as permanent hard-bounce suppressions.`,
    };
  }

  return {
    chip: dispositionChipFor(disposition),
    description: `${rows} will be imported as contacts without subscribing them to marketing lists.`,
  };
};

const ImportSection = ({
  about,
  children,
  headingRef,
  meta,
  title,
}: {
  readonly about: string;
  readonly children: React.ReactNode;
  readonly headingRef?: React.Ref<HTMLHeadingElement>;
  readonly meta?: React.ReactNode;
  readonly title: string;
}) => {
  const headingId = useId();

  return (
    <section aria-labelledby={headingId} className="mq-section">
      <div>
        <h2
          className="font-display text-display-xs font-semibold text-kumo-strong focus:outline-none focus-visible:outline-2 focus-visible:outline-kumo-focus"
          id={headingId}
          ref={headingRef}
          tabIndex={headingRef === undefined ? undefined : -1}
        >
          {title}
        </h2>
        <p className="mt-1.5 max-w-[30ch] text-sm leading-5 text-pretty text-kumo-subtle max-lg:max-w-[60ch]">
          {about}
        </p>
        {meta}
      </div>
      <div className="flex min-w-0 flex-col gap-5">{children}</div>
    </section>
  );
};

const ColumnMappingRow = ({
  currentTarget,
  header,
  helperText,
  index,
  isEmailSample,
  mappingOptions,
  onSelect,
  triggerLabel,
  triggerRef,
}: {
  readonly currentTarget: string;
  readonly header: string;
  readonly helperText: string;
  readonly index: number;
  readonly isEmailSample: boolean;
  readonly mappingOptions: readonly SearchablePickerOption[];
  readonly onSelect: (next: string) => void;
  readonly triggerLabel: string;
  readonly triggerRef: React.Ref<HTMLButtonElement>;
}) => {
  const pickerId = useId();
  const columnLabel = header || `Column ${index + 1}`;

  return (
    <div className="flex flex-col gap-1.5">
      <label
        className="mq-inline-mono text-sm font-medium text-kumo-strong"
        htmlFor={pickerId}
      >
        {columnLabel}
      </label>
      <SearchablePicker
        align="start"
        emptyMessage="No matching fields"
        id={pickerId}
        itemPlural="fields"
        itemSingular="field"
        label={`Map ${columnLabel}`}
        mode="single"
        onSelect={onSelect}
        options={mappingOptions}
        searchPlaceholder="Search fields"
        triggerClassName="w-full"
        triggerRef={triggerRef}
        triggerValue={triggerLabel}
        value={currentTarget}
      />
      <p className="truncate text-xs text-kumo-subtle">
        {isEmailSample ? (
          <span className="mq-inline-mono">{helperText}</span>
        ) : (
          helperText
        )}
      </p>
    </div>
  );
};

const StepUpload = ({
  headingRef,
  onSelectPlatform,
  onUploaded,
  organization,
  selectedPlatform,
}: {
  readonly headingRef: React.Ref<HTMLHeadingElement>;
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

  const platform = platformOptionFor(selectedPlatform);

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

  const uploadHeading =
    platform.id === "csv"
      ? "2. Upload CSV file"
      : `2. Upload ${platform.name} file`;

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
          {PLATFORMS.map((item) => {
            const selected = item.id === platform.id;

            return (
              <button
                aria-pressed={selected}
                className="mq-import-plat-tile"
                disabled={upload.isPending}
                key={item.id}
                onClick={() => {
                  if (!upload.isPending) {
                    onSelectPlatform(item.id);
                    setClientError(undefined);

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

      <SettingsSection about="Up to 10 MB, 100,000 rows." title={uploadHeading}>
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
              {platform.acceptsZip ? ".zip or .csv" : ".csv"} here, or click to
              choose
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
      </SettingsSection>
    </div>
  );
};

const RecentImportsCard = ({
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
    <>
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
    </>
  );
};

const OptOutUnsubscribedRow = ({
  checked,
  disabled,
  hasLists,
  onChange,
  selectedListCount,
  unsubscribedCount,
}: {
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly hasLists: boolean;
  readonly onChange: (next: boolean) => void;
  readonly selectedListCount: number;
  readonly unsubscribedCount: number;
}) => {
  const switchId = useId();
  const labelId = useId();
  const descId = useId();

  const needsListWarning = selectedListCount === 0 && !checked;
  const usingOptOutFallback = selectedListCount === 0 && checked;

  const warningDescription = hasLists
    ? "Without a target list, unsubscribed rows are imported as regular contacts unless you turn organization-wide opt-out on or select a target list below."
    : "Without a target list, unsubscribed rows are imported as regular contacts unless you turn organization-wide opt-out on.";

  const fallbackDescription = hasLists
    ? "No target list is selected, so unsubscribed rows will be recorded as organization-wide opt-outs. Select a list below to also record list-level unsubscribes (you can then turn organization-wide opt-out off)."
    : "No target list is available yet, so unsubscribed rows will be recorded as organization-wide opt-outs.";

  return (
    <div className="flex flex-col gap-3 py-3.5 last:pb-0">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="min-w-48 flex-1">
          <label
            className="block text-sm font-semibold text-kumo-strong"
            htmlFor={switchId}
            id={labelId}
          >
            Also mark unsubscribed rows as organization-wide opt-out
          </label>
          <p className="mt-0.5 text-sm text-kumo-subtle" id={descId}>
            Prevents these {formatCount(unsubscribedCount)}{" "}
            {unsubscribedCount === 1 ? "address" : "addresses"} from receiving
            any marketing campaign across all lists.
          </p>
        </div>
        <Switch
          aria-describedby={descId}
          aria-labelledby={labelId}
          checked={checked}
          disabled={disabled}
          id={switchId}
          onCheckedChange={onChange}
        />
      </div>

      {needsListWarning ? (
        <Banner
          description={warningDescription}
          role="alert"
          title="Unsubscribed rows won’t be recorded"
          variant="alert"
        />
      ) : null}

      {usingOptOutFallback ? (
        <Banner
          description={fallbackDescription}
          title="Preserving unsubscribed rows via opt-out"
        />
      ) : null}
    </div>
  );
};

const PlatformFidelityCard = ({
  disabled,
  hasLists,
  headingRef,
  job,
  onOptOutChange,
  optOutUnsubscribed,
  selectedListCount,
}: {
  readonly disabled: boolean;
  readonly hasLists: boolean;
  readonly headingRef: React.Ref<HTMLHeadingElement>;
  readonly job: ContactImport;
  readonly onOptOutChange: (next: boolean) => void;
  readonly optOutUnsubscribed: boolean;
  readonly selectedListCount: number;
}) => {
  const platform = platformOptionFor(job.sourcePlatform);
  const summary = job.previewSummary;
  const suppressedTotal = summary.hardBounce + summary.complaint;

  const subscribedCopy = subscribedCopyFor(
    summary.subscribed,
    selectedListCount
  );

  const unsubscribedCopy = unsubscribedCopyFor(
    summary.unsubscribed,
    selectedListCount,
    optOutUnsubscribed
  );

  if (job.sourcePlatform === "mailchimp" && job.sourceFiles.length > 0) {
    return (
      <ImportSection
        about="Existing unsubscribes and opt-outs are never overwritten."
        headingRef={headingRef}
        title="Detected Mailchimp files"
      >
        <div className="divide-y divide-kumo-hairline">
          {job.sourceFiles.map((file) => {
            const rowCopy = mailchimpFileRowCopy(
              file.disposition,
              file.rowCount,
              summary.detectedTagCount,
              selectedListCount,
              optOutUnsubscribed
            );

            return (
              <div
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0"
                key={file.name}
              >
                <div className="min-w-48 flex-1">
                  <p className="mq-inline-mono font-semibold text-kumo-strong">
                    {file.name}
                  </p>
                  <p className="mt-0.5 text-sm text-kumo-subtle">
                    {rowCopy.description}
                  </p>
                </div>
                <StatusChip
                  label={rowCopy.chip.label}
                  tone={rowCopy.chip.tone}
                />
              </div>
            );
          })}

          {summary.unsubscribed > 0 ? (
            <OptOutUnsubscribedRow
              checked={optOutUnsubscribed}
              disabled={disabled}
              hasLists={hasLists}
              onChange={onOptOutChange}
              selectedListCount={selectedListCount}
              unsubscribedCount={summary.unsubscribed}
            />
          ) : null}
        </div>
      </ImportSection>
    );
  }

  return (
    <ImportSection
      about="Detected automatically from export columns."
      headingRef={headingRef}
      title={`${platform.name} status & consent mapping`}
    >
      <div className="divide-y divide-kumo-hairline">
        {summary.subscribed > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
            <div className="min-w-48 flex-1">
              <p className="text-sm font-semibold text-kumo-strong">
                Active subscribers
              </p>
              <p className="mt-0.5 text-sm text-kumo-subtle">
                {subscribedCopy.description}
              </p>
            </div>
            <StatusChip
              label={subscribedCopy.chip.label}
              tone={subscribedCopy.chip.tone}
            />
          </div>
        ) : null}

        {summary.unsubscribed > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
            <div className="min-w-48 flex-1">
              <p className="text-sm font-semibold text-kumo-strong">
                Unsubscribed or disabled rows
              </p>
              <p className="mt-0.5 text-sm text-kumo-subtle">
                {unsubscribedCopy.description}
              </p>
            </div>
            <StatusChip
              label={unsubscribedCopy.chip.label}
              tone={unsubscribedCopy.chip.tone}
            />
          </div>
        ) : null}

        {summary.optedOut > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
            <div className="min-w-48 flex-1">
              <p className="text-sm font-semibold text-kumo-strong">
                Blocklisted rows
              </p>
              <p className="mt-0.5 text-sm text-kumo-subtle">
                {formatRows(summary.optedOut)} will be recorded with an
                organization-wide opt-out.
              </p>
            </div>
            <StatusChip label="Opted out" tone="muted" />
          </div>
        ) : null}

        {suppressedTotal > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
            <div className="min-w-48 flex-1">
              <p className="text-sm font-semibold text-kumo-strong">
                Bounced &amp; complained rows
              </p>
              <p className="mt-0.5 text-sm text-kumo-subtle">
                {formatCount(suppressedTotal)}{" "}
                {suppressedTotal === 1 ? "address" : "addresses"} will be added
                as permanent bounce or complaint suppressions.
              </p>
            </div>
            <StatusChip label="Suppressed" tone="danger" />
          </div>
        ) : null}

        {summary.nonSubscribed > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
            <div className="min-w-48 flex-1">
              <p className="text-sm font-semibold text-kumo-strong">
                Non-subscribed rows
              </p>
              <p className="mt-0.5 text-sm text-kumo-subtle">
                {formatRows(summary.nonSubscribed)} will be imported as contacts
                without subscribing to marketing lists.
              </p>
            </div>
            <StatusChip label="Non-subscribed" tone="muted" />
          </div>
        ) : null}

        {summary.unsubscribed > 0 ? (
          <OptOutUnsubscribedRow
            checked={optOutUnsubscribed}
            disabled={disabled}
            hasLists={hasLists}
            onChange={onOptOutChange}
            selectedListCount={selectedListCount}
            unsubscribedCount={summary.unsubscribed}
          />
        ) : null}
      </div>
    </ImportSection>
  );
};

interface MutableMappingDraft {
  attributesColumn?: number;
  emailColumn: number;
  fields: Record<string, number>;
  tagsColumn?: number;
}

interface StartImportMutationDraft {
  importId: ContactImportId;
  listIds: readonly ListId[];
  mapping: MutableMappingDraft;
  optOutUnsubscribed?: boolean;
  skipAddressVerification?: boolean;
}

const buildMappingDraft = (
  headers: readonly string[],
  columnTargets: Readonly<Record<number, string>>,
  customFields: readonly ContactField[]
) => {
  let emailColumn: number | undefined;
  let tagsColumn: number | undefined;
  let attributesColumn: number | undefined;
  const fields: Record<string, number> = {};

  for (const [index] of headers.entries()) {
    const target = columnTargets[index] ?? SKIP_COLUMN;

    if (target === SKIP_COLUMN) {
      continue;
    }

    if (target === EMAIL_TARGET) {
      if (emailColumn !== undefined) {
        return { error: "Map only one column to Email.", ok: false as const };
      }

      emailColumn = index;
      continue;
    }

    if (target === TAGS_TARGET) {
      if (tagsColumn !== undefined) {
        return { error: "Map only one column to Tags.", ok: false as const };
      }

      tagsColumn = index;
      continue;
    }

    if (target === ATTRIBUTES_TARGET) {
      if (attributesColumn !== undefined) {
        return {
          error: "Map only one column to JSON attributes.",
          ok: false as const,
        };
      }

      attributesColumn = index;
      continue;
    }

    if (Object.hasOwn(fields, target)) {
      const name = customFields.find((f) => f.key === target)?.name ?? target;

      return {
        error: `Map only one column to ${name}.`,
        ok: false as const,
      };
    }

    fields[target] = index;
  }

  if (emailColumn === undefined) {
    return {
      error: "Choose which column holds the Email address.",
      ok: false as const,
    };
  }

  const mapping: MutableMappingDraft = {
    emailColumn,
    fields,
  };

  if (attributesColumn !== undefined) {
    mapping.attributesColumn = attributesColumn;
  }

  if (tagsColumn !== undefined) {
    mapping.tagsColumn = tagsColumn;
  }

  return { mapping, ok: true as const };
};

const InlineCreateFieldDialog = ({
  finalFocus,
  initialName,
  mappedForColumn,
  onCreated,
  onExited,
  onOpenChange,
  open,
  organization,
}: {
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly initialName: string;
  readonly mappedForColumn: boolean;
  readonly onCreated: (field: ContactField) => void;
  readonly onExited?: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly organization: Organization;
}) => {
  const create = useCreateContactField(organization.id);
  const toasts = useConfirmationToast();
  const formId = useId();
  const nameInput = useRef<HTMLInputElement>(null);
  const keyInput = useRef<HTMLInputElement>(null);
  const [keyEdited, setKeyEdited] = useState(false);

  const clearCreateError = () => {
    if (create.isError) {
      create.reset();
    }
  };

  const defaultValues: typeof NewInlineFieldSchema.Encoded = {
    key: suggestInlineFieldKey(initialName),
    name: initialName,
    type: "text",
  };

  const form = useForm({
    defaultValues,
    onSubmit: ({ value }) => {
      if (create.isPending) {
        return;
      }

      const decoded = Schema.decodeSync(NewInlineFieldSchema)(value);

      create.mutate(decoded, {
        onError: (error) => {
          if (isApiErrorTag(error, "ContactFieldAlreadyExists")) {
            form.setFieldMeta("key", (meta) => ({
              ...meta,
              errorMap: {
                ...meta.errorMap,
                onSubmit: {
                  message: `${organization.name} already has a custom field with this key.`,
                },
              },
            }));
            keyInput.current?.focus();
          }
        },
        onSuccess: (created) => {
          onOpenChange(false);
          onCreated(created);

          if (mappedForColumn) {
            toasts.add({
              description: "Mapped for this import.",
              title: `Added ${created.name}`,
            });
          } else {
            toasts.add({
              title: `Created custom field “${created.name}”.`,
            });
          }
        },
      });
    },
    validators: { onSubmit: Schema.toStandardSchemaV1(NewInlineFieldSchema) },
  });

  const problem =
    create.isError && !isApiErrorTag(create.error, "ContactFieldAlreadyExists")
      ? createInlineFieldErrorMessage(create.error)
      : undefined;

  return (
    <ActionDialog
      actionLabel="Create field"
      busy={create.isPending}
      description="Key and type are fixed once created. You can rename the display name anytime."
      finalFocus={finalFocus}
      formId={formId}
      initialFocus={nameInput}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Create custom field"
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={(event) => submitForm(event, form)}
      >
        {problem === undefined ? null : (
          <Banner role="alert" title={problem} variant="error" />
        )}
        <form.Field
          listeners={{
            onChange: ({ value }) => {
              clearCreateError();

              if (!keyEdited) {
                form.setFieldValue("key", suggestInlineFieldKey(value), {
                  dontRunListeners: true,
                });
              }
            },
          }}
          name="name"
        >
          {(field) => (
            <FormField
              autoComplete="off"
              className="w-full"
              field={field}
              label="Field name"
              placeholder="First name"
              ref={nameInput}
            />
          )}
        </form.Field>
        <form.Field
          listeners={{
            onChange: () => {
              clearCreateError();
              setKeyEdited(true);
            },
          }}
          name="key"
        >
          {(field) => (
            <FormField
              autoCapitalize="none"
              autoComplete="off"
              autoCorrect="off"
              className="w-full font-mono"
              description="Lowercase letters, numbers, and underscores."
              field={field}
              label="Field key"
              placeholder="first_name"
              ref={keyInput}
              spellCheck={false}
            />
          )}
        </form.Field>
        <form.Field name="type">
          {(field) => (
            <LabeledSelect
              className="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
              items={INLINE_FIELD_TYPE_OPTIONS}
              label="Field type"
              onValueChange={(next) => {
                const parsed = Schema.decodeUnknownOption(
                  ContactFieldTypeSchema
                )(next);

                if (parsed._tag === "Some") {
                  field.handleChange(parsed.value);
                }
              }}
              value={field.state.value}
            />
          )}
        </form.Field>
      </form>
    </ActionDialog>
  );
};

const VerificationEstimateCard = ({
  estimate,
  onSkipChange,
  skipAddressVerification,
}: {
  readonly estimate: {
    readonly alreadyMailedCount: number;
    readonly billableCount: number;
    readonly cachedCount: number;
    readonly onlyUnmailed: boolean;
    readonly totalUniqueCount: number;
    readonly vendor: AddressVerificationVendor | null;
  };
  readonly onSkipChange: (skip: boolean) => void;
  readonly skipAddressVerification: boolean;
}) => {
  const vendor = addressVerificationVendorInfo(estimate.vendor ?? "zerobounce");

  return (
    <SettingsSection
      about="Third-party verification connected."
      title={`${vendor.name} verification estimate`}
    >
      <div className="flex flex-col gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-kumo-strong tabular-nums">
            {skipAddressVerification
              ? `0 addresses will be sent to ${vendor.name} (skipped for this import)`
              : `${formatCount(estimate.billableCount)} of ${formatCount(estimate.totalUniqueCount)} unique addresses will be sent to ${vendor.name}`}
          </p>
          <p className="mt-0.5 text-sm text-kumo-subtle tabular-nums">
            {estimate.onlyUnmailed
              ? `${formatCount(estimate.cachedCount)} skipped (verified within 90 days), ${formatCount(estimate.alreadyMailedCount)} skipped (already received a campaign).`
              : `${formatCount(estimate.cachedCount)} skipped (verified within 90 days).`}
          </p>
        </div>
        <div>
          <Checkbox
            checked={skipAddressVerification}
            label={`Skip ${vendor.name} for this import`}
            onCheckedChange={(checked) => onSkipChange(checked === true)}
          />
        </div>
      </div>
    </SettingsSection>
  );
};

const VerificationEstimateSection = ({
  mappedEmailColumn,
  onSkipChange,
  skipAddressVerification,
  verificationEstimate,
}: {
  readonly mappedEmailColumn: number | undefined;
  readonly onSkipChange: (skip: boolean) => void;
  readonly skipAddressVerification: boolean;
  readonly verificationEstimate: ReturnType<
    typeof useContactImportVerificationEstimate
  >;
}) => {
  if (mappedEmailColumn === undefined) {
    return null;
  }

  if (verificationEstimate.isError) {
    return (
      <SettingsSection
        about="Check whether verification credits will apply before starting."
        title="Address verification estimate"
      >
        <Banner
          action={
            <BusyButton
              busy={verificationEstimate.isFetching}
              busyLabel="Retrying…"
              onClick={() => {
                verificationEstimate.refetch();
              }}
              size="sm"
              type="button"
              variant="secondary"
            >
              Try again
            </BusyButton>
          }
          className="[&>div]:flex-wrap"
          description="Mailquilt couldn’t check whether an address verification integration will bill credits for this import. Retry before starting so you don’t spend credits unexpectedly."
          role="alert"
          title="Couldn’t load verification estimate"
          variant="error"
        />
      </SettingsSection>
    );
  }

  if (verificationEstimate.isPending) {
    return (
      <SettingsSection
        about="Checking whether verification credits will apply."
        title="Address verification estimate"
      >
        <output className="flex items-center py-2">
          <PatchLoader />
          <span className="sr-only">
            Checking address verification estimate…
          </span>
        </output>
      </SettingsSection>
    );
  }

  if (verificationEstimate.data?.enabled) {
    return (
      <VerificationEstimateCard
        estimate={verificationEstimate.data}
        onSkipChange={onSkipChange}
        skipAddressVerification={skipAddressVerification}
      />
    );
  }

  return null;
};

const MappingWarnings = ({
  atFieldLimit,
  onCreateField,
  skippedListmonkAttributesColumn,
  tagCapWarning,
  unmappedListmonkKeys,
}: {
  readonly atFieldLimit: boolean;
  readonly onCreateField: (
    initialName: string,
    triggerElement: HTMLElement | null
  ) => void;
  readonly skippedListmonkAttributesColumn: string | undefined;
  readonly tagCapWarning: string | undefined;
  readonly unmappedListmonkKeys: readonly string[];
}) => (
  <>
    {tagCapWarning === undefined ? null : (
      <Banner
        description={tagCapWarning}
        role="alert"
        title="Tag limit may be reached"
        variant="alert"
      />
    )}

    {skippedListmonkAttributesColumn === undefined ? null : (
      <Banner
        description={`Your listmonk “${skippedListmonkAttributesColumn}” column is currently set to Skip column. Map it to “Map JSON attributes” to import matching custom fields.`}
        title="listmonk attributes are unmapped"
        variant="alert"
      />
    )}

    {unmappedListmonkKeys.length === 0 ? null : (
      <Banner
        description={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Sample rows contain JSON attributes without matching custom fields
              ({unmappedListmonkKeys.slice(0, 6).join(", ")}
              {unmappedListmonkKeys.length > 6
                ? `, and ${formatCount(unmappedListmonkKeys.length - 6)} more`
                : ""}
              ). Create matching custom fields before importing or those
              attributes will be skipped.
            </span>
            {atFieldLimit ? null : (
              <Button
                icon={PlusIcon}
                onClick={(event) =>
                  onCreateField(
                    unmappedListmonkKeys[0] ?? "",
                    event.currentTarget
                  )
                }
                size="sm"
                type="button"
                variant="secondary"
              >
                Create custom field
              </Button>
            )}
          </div>
        }
        title="Unmapped listmonk attributes detected"
        variant="alert"
      />
    )}
  </>
);

const StepMapping = ({
  customFields,
  headingRef,
  job,
  lists,
  onCancel,
  onStarted,
  onStartingChange,
  organization,
}: {
  readonly customFields: readonly ContactField[];
  readonly headingRef: React.Ref<HTMLHeadingElement>;
  readonly job: ContactImport;
  readonly lists: readonly List[];
  readonly onCancel: () => void;
  readonly onStarted: (started: ContactImport) => void;
  readonly onStartingChange: (starting: boolean) => void;
  readonly organization: Organization;
}) => {
  const start = useStartContactImport(organization.id);

  useEffect(() => {
    onStartingChange(start.isPending);

    return () => {
      onStartingChange(false);
    };
  }, [onStartingChange, start.isPending]);
  const tagsQuery = useTags(organization.id);
  const createFieldDialog = useDialog();
  const discardDialog = useDialog();
  const createFieldButtonRef = useRef<HTMLButtonElement>(null);
  const discardButtonRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const columnPickerRefs = useRef(new Map<number, HTMLButtonElement | null>());

  const [createFieldTarget, setCreateFieldTarget] = useState<{
    readonly columnIndex: number | undefined;
    readonly initialName: string;
  }>({ columnIndex: undefined, initialName: "" });

  const [createdFields, setCreatedFields] = useState<readonly ContactField[]>(
    []
  );

  const allCustomFields = useMemo(() => {
    const merged = [...customFields];
    const existingKeys = new Set(customFields.map((field) => field.key));

    for (const field of createdFields) {
      if (!existingKeys.has(field.key)) {
        merged.push(field);
        existingKeys.add(field.key);
      }
    }

    return merged;
  }, [createdFields, customFields]);

  const [columnTargets, setColumnTargets] = useState<Record<number, string>>(
    () => initialMappingFor(job.sourcePlatform, job.headers, customFields)
  );

  const [selectedLists, setSelectedLists] = useState<readonly ListId[]>([]);

  const [optOutUnsubscribed, setOptOutUnsubscribed] = useState(
    () =>
      job.previewSummary.unsubscribed > 0 &&
      (lists.length === 0 || job.sourcePlatform === "mailchimp")
  );

  const [skipAddressVerification, setSkipAddressVerification] = useState(false);
  const [validationError, setValidationError] = useState<string | undefined>();

  const hasPlatformFidelityCard = job.sourcePlatform !== "csv";
  const hasLists = lists.length > 0;
  const statusColumns = useMemo(() => statusColumnIndicesFor(job), [job]);

  const matchedColumnCount = useMemo(
    () =>
      job.headers.filter(
        (_, index) =>
          (columnTargets[index] ?? SKIP_COLUMN) !== SKIP_COLUMN ||
          statusColumns.has(index)
      ).length,
    [columnTargets, job.headers, statusColumns]
  );

  const mappedEmailColumn = useMemo(() => {
    let found: number | undefined;

    for (const [index] of job.headers.entries()) {
      if ((columnTargets[index] ?? SKIP_COLUMN) === EMAIL_TARGET) {
        if (found !== undefined) {
          return;
        }

        found = index;
      }
    }

    return found;
  }, [columnTargets, job.headers]);

  const verificationEstimate = useContactImportVerificationEstimate(
    organization.id,
    job.id,
    mappedEmailColumn
  );

  const handleStart = (event: React.FormEvent) => {
    event.preventDefault();

    if (start.isPending) {
      return;
    }

    const mappingResult = buildMappingDraft(
      job.headers,
      columnTargets,
      allCustomFields
    );

    if (!mappingResult.ok) {
      setValidationError(mappingResult.error);

      return;
    }

    if (selectedLists.length > MAX_CSV_IMPORT_LISTS) {
      setValidationError(
        `Choose up to ${formatCount(MAX_CSV_IMPORT_LISTS)} lists per import.`
      );

      return;
    }

    setValidationError(undefined);

    const mutationInput: StartImportMutationDraft = {
      importId: job.id,
      listIds: selectedLists,
      mapping: mappingResult.mapping,
    };

    if (optOutUnsubscribed) {
      mutationInput.optOutUnsubscribed = true;
    }

    if (verificationEstimate.data?.enabled) {
      mutationInput.skipAddressVerification = skipAddressVerification;
    }

    start.mutate(mutationInput, {
      onSuccess: (started) => {
        onStarted(started);
      },
    });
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

  const atFieldLimit = allCustomFields.length >= MAX_CONTACT_FIELDS;

  const mappingOptions = useMemo<readonly SearchablePickerOption[]>(() => {
    const specialOptions: SearchablePickerOption[] = [
      {
        detail: "Required",
        id: EMAIL_TARGET,
        label: "Email (required)",
        searchText: "email required",
      },
    ];

    if (
      job.sourcePlatform === "mailchimp" ||
      job.sourcePlatform === "kit" ||
      job.previewSummary.detectedTagCount > 0
    ) {
      specialOptions.push({
        detail: "Organization tags",
        id: TAGS_TARGET,
        label: "Import as Tags",
        searchText: "tags labels mailchimp kit",
      });
    }

    if (job.sourcePlatform === "listmonk") {
      specialOptions.push({
        detail: "JSON object",
        id: ATTRIBUTES_TARGET,
        label: "Map JSON attributes",
        searchText: "attributes json listmonk custom fields",
      });
    }

    const createOption: readonly SearchablePickerOption[] = atFieldLimit
      ? []
      : [
          {
            detail: "New field",
            id: CREATE_FIELD_TARGET,
            label: "+ Create custom field",
            searchText: "create add new custom field",
          },
        ];

    return [
      ...specialOptions,
      ...allCustomFields.map((field) => ({
        detail: FIELD_TYPE_LABELS[field.type],
        id: field.key,
        label: field.name,
        searchText: `${field.name} ${field.key} ${FIELD_TYPE_LABELS[field.type]}`,
      })),
      ...createOption,
      {
        id: SKIP_COLUMN,
        label: "Skip column",
        searchText: "skip ignore none",
      },
    ];
  }, [
    allCustomFields,
    atFieldLimit,
    job.previewSummary.detectedTagCount,
    job.sourcePlatform,
  ]);

  const statusMappingOptions = useMemo<readonly SearchablePickerOption[]>(
    () =>
      mappingOptions.map((option) =>
        option.id === SKIP_COLUMN
          ? {
              detail: "Auto-detected",
              id: SKIP_COLUMN,
              label: "Mapped as status",
              searchText: "mapped status auto detected skip ignore none",
            }
          : option
      ),
    [mappingOptions]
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
        detail: listPickerDetail(list),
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

  const openCreateField = (
    columnIndex: number | undefined,
    initialName: string,
    triggerElement?: HTMLElement | null
  ) => {
    returnFocusRef.current =
      triggerElement ??
      (columnIndex === undefined
        ? createFieldButtonRef.current
        : (columnPickerRefs.current.get(columnIndex) ??
          createFieldButtonRef.current));
    setCreateFieldTarget({ columnIndex, initialName });
    createFieldDialog.setOpen(true);
  };

  const tagsColumnMapped = Object.values(columnTargets).includes(TAGS_TARGET);

  const { detectedTagCount } = job.previewSummary;

  const tagCapWarning = tagCapWarningFor(
    tagsColumnMapped,
    detectedTagCount,
    tagsQuery.data?.length
  );

  const mappedAttributesEntry = Object.entries(columnTargets).find(
    ([, target]) => target === ATTRIBUTES_TARGET
  );

  const unmappedListmonkKeys = useMemo(() => {
    if (
      job.sourcePlatform !== "listmonk" ||
      mappedAttributesEntry === undefined
    ) {
      return [];
    }

    return collectUnmappedListmonkKeys(
      job.sampleRows,
      Number(mappedAttributesEntry[0]),
      allCustomFields
    );
  }, [
    allCustomFields,
    job.sampleRows,
    job.sourcePlatform,
    mappedAttributesEntry,
  ]);

  const skippedListmonkAttributesColumn = useMemo(() => {
    if (job.sourcePlatform !== "listmonk") {
      return;
    }

    const index = job.headers.findIndex(
      (header) => normalizeAttrKey(header) === "attributes"
    );

    if (index === -1) {
      return;
    }

    const target = columnTargets[index] ?? SKIP_COLUMN;

    return target === SKIP_COLUMN
      ? job.headers[index] || "attributes"
      : undefined;
  }, [columnTargets, job.headers, job.sourcePlatform]);

  const selectedListItems = useMemo(
    () => lists.filter((list) => selectedListSet.has(list.id)),
    [lists, selectedListSet]
  );

  const doubleOptInNote = importDoubleOptInSummary(selectedListItems);

  const hasMappingAlerts =
    error !== undefined ||
    tagCapWarning !== undefined ||
    skippedListmonkAttributesColumn !== undefined ||
    unmappedListmonkKeys.length > 0;

  const listSectionAbout =
    lists.length > MAX_CSV_IMPORT_LISTS
      ? `Opted-out, unsubscribed, and suppressed addresses are never re-subscribed. Choose up to ${formatCount(MAX_CSV_IMPORT_LISTS)} lists.`
      : "Opted-out, unsubscribed, and suppressed addresses are never re-subscribed.";

  return (
    <>
      <form className="flex flex-col" noValidate onSubmit={handleStart}>
        {hasMappingAlerts ? (
          <div className="mb-5 flex flex-col gap-3">
            {error === undefined ? null : (
              <Banner role="alert" title={error} variant="error" />
            )}

            <MappingWarnings
              atFieldLimit={atFieldLimit}
              onCreateField={(initialName, triggerElement) =>
                openCreateField(undefined, initialName, triggerElement)
              }
              skippedListmonkAttributesColumn={skippedListmonkAttributesColumn}
              tagCapWarning={tagCapWarning}
              unmappedListmonkKeys={unmappedListmonkKeys}
            />
          </div>
        ) : null}

        {hasPlatformFidelityCard ? (
          <PlatformFidelityCard
            disabled={start.isPending}
            hasLists={hasLists}
            headingRef={headingRef}
            job={job}
            onOptOutChange={(next) => {
              clearStartError();
              setOptOutUnsubscribed(next);
            }}
            optOutUnsubscribed={optOutUnsubscribed}
            selectedListCount={selectedLists.length}
          />
        ) : null}

        <ImportSection
          about="Email is required. Unmapped columns are ignored and never stored."
          headingRef={hasPlatformFidelityCard ? undefined : headingRef}
          meta={
            <p className="mt-2 text-sm text-kumo-subtle tabular-nums">
              {formatCount(matchedColumnCount)} of{" "}
              {formatCount(job.headers.length)} mapped
            </p>
          }
          title="Columns"
        >
          <div className="flex flex-col gap-4">
            {job.headers.map((header, index) => {
              const currentTarget = columnTargets[index] ?? SKIP_COLUMN;

              let helperText: string;

              if (currentTarget === TAGS_TARGET) {
                helperText = formatTagPreview(
                  job.previewSummary.detectedTagCount,
                  job.previewSummary.sampleTags
                );
              } else if (currentTarget === ATTRIBUTES_TARGET) {
                helperText = "Parsed into matching organization custom fields";
              } else {
                helperText = sampleValuesFor(job.sampleRows, index);
              }

              const isStatusColumn = statusColumns.has(index);

              const emptyTargetLabel = isStatusColumn
                ? "Mapped as status"
                : "Skip column";

              const triggerLabel =
                currentTarget === SKIP_COLUMN
                  ? emptyTargetLabel
                  : (targetLabels.get(currentTarget) ?? emptyTargetLabel);

              return (
                <ColumnMappingRow
                  currentTarget={currentTarget}
                  header={header}
                  helperText={helperText}
                  index={index}
                  isEmailSample={
                    currentTarget === EMAIL_TARGET && helperText !== "—"
                  }
                  key={`${index}-${header}`}
                  mappingOptions={
                    isStatusColumn ? statusMappingOptions : mappingOptions
                  }
                  onSelect={(next) => {
                    if (next === CREATE_FIELD_TARGET) {
                      openCreateField(index, header);

                      return;
                    }

                    setColumnTargets((current) => ({
                      ...current,
                      [index]: next,
                    }));
                    clearStartError();
                  }}
                  triggerLabel={triggerLabel}
                  triggerRef={(node) => {
                    if (node === null) {
                      columnPickerRefs.current.delete(index);
                    } else {
                      columnPickerRefs.current.set(index, node);
                    }
                  }}
                />
              );
            })}
          </div>

          <div className="flex flex-col items-start gap-2">
            {allCustomFields.length === 0 ? (
              <p className="text-sm text-kumo-subtle">
                No custom fields defined yet. Create one right here to map extra
                columns without leaving this import.
              </p>
            ) : null}
            <Button
              disabled={start.isPending || atFieldLimit}
              icon={PlusIcon}
              onClick={(event) =>
                openCreateField(undefined, "", event.currentTarget)
              }
              ref={createFieldButtonRef}
              type="button"
              variant="secondary"
            >
              Create custom field
            </Button>
          </div>
        </ImportSection>

        <ImportSection
          about={listSectionAbout}
          meta={
            selectedLists.length > 0 ? (
              <p className="mt-2 text-sm text-kumo-subtle tabular-nums">
                {formatCount(selectedLists.length)} selected
              </p>
            ) : null
          }
          title="Subscribe to lists"
        >
          {lists.length === 0 ? (
            <p className="text-sm text-kumo-subtle">
              No lists in this organization yet. Rows will be imported without
              list subscriptions.
            </p>
          ) : (
            <div className="mq-pick">
              <div className="p-3">
                <SearchablePickerList
                  emptyMessage="No matching lists"
                  itemPlural="lists"
                  itemSingular="list"
                  label="Lists"
                  maxHeight={220}
                  mode="multiple"
                  onSelect={toggleList}
                  options={listOptions}
                  searchPlaceholder="Search lists"
                  values={selectedLists}
                />
              </div>
              {selectedLists.length === 0 ? null : (
                <div className="flex items-center justify-between border-t border-kumo-hairline px-3 py-2 text-xs text-kumo-subtle">
                  <span className="tabular-nums">
                    {formatCount(selectedLists.length)}{" "}
                    {selectedLists.length === 1 ? "list" : "lists"} selected
                  </span>
                  <button
                    className="inline-flex min-h-6 cursor-pointer items-center rounded px-1.5 font-medium text-kumo-strong hover:underline focus-visible:outline-2 focus-visible:outline-kumo-focus"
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
          )}

          {doubleOptInNote === null ? null : (
            <Banner description={doubleOptInNote} variant="secondary" />
          )}
        </ImportSection>

        <VerificationEstimateSection
          mappedEmailColumn={mappedEmailColumn}
          onSkipChange={(skip) => {
            setSkipAddressVerification(skip);
            clearStartError();
          }}
          skipAddressVerification={skipAddressVerification}
          verificationEstimate={verificationEstimate}
        />

        <div className="mx-auto grid w-full max-w-(--mq-form-width) grid-cols-1 gap-x-12 gap-y-2 pb-2 lg:grid-cols-[16rem_minmax(0,35rem)]">
          <div aria-hidden="true" className="hidden lg:block" />
          <div className="flex min-w-0 flex-col gap-3">
            <p className="text-sm text-kumo-subtle">
              Runs in background batches of 500 rows. You can leave this page
              once started.
            </p>
            <div className="mq-form-end">
              <Button
                className="mr-auto text-kumo-danger max-sm:mr-0"
                disabled={start.isPending}
                onClick={() => {
                  if (!start.isPending) {
                    discardDialog.setOpen(true);
                  }
                }}
                ref={discardButtonRef}
                type="button"
                variant="ghost"
              >
                Discard import
              </Button>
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
                Finish later
              </Button>
              <BusyButton
                busy={start.isPending}
                busyLabel="Starting import…"
                type="submit"
                variant="primary"
              >
                Start import ({formatRows(job.totalRows)})
              </BusyButton>
            </div>
          </div>
        </div>
      </form>

      <DiscardImportDialog
        finalFocus={discardButtonRef}
        importId={job.id}
        key={discardDialog.key}
        onDiscarded={onCancel}
        onExited={discardDialog.handleExited}
        onOpenChange={discardDialog.handleOpenChange}
        open={discardDialog.open}
        organization={organization}
      />

      <InlineCreateFieldDialog
        finalFocus={returnFocusRef}
        initialName={createFieldTarget.initialName}
        key={createFieldDialog.key}
        mappedForColumn={createFieldTarget.columnIndex !== undefined}
        onCreated={(created) => {
          setCreatedFields((current) => [...current, created]);

          if (createFieldTarget.columnIndex !== undefined) {
            const targetIndex = createFieldTarget.columnIndex;
            setColumnTargets((current) => ({
              ...current,
              [targetIndex]: created.key,
            }));
          }

          clearStartError();
        }}
        onExited={createFieldDialog.handleExited}
        onOpenChange={createFieldDialog.handleOpenChange}
        open={createFieldDialog.open}
        organization={organization}
      />
    </>
  );
};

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
  optOutUnsubscribed,
  optedOutCount,
  previewOptedOut,
  previewUnsubscribed,
  unsubscribedCount,
}: {
  readonly isInProgress: boolean;
  readonly listCount: number;
  readonly optOutUnsubscribed: boolean;
  readonly optedOutCount: number;
  readonly previewOptedOut: number;
  readonly previewUnsubscribed: number;
  readonly unsubscribedCount: number;
}) => {
  if (unsubscribedCount > 0 && optedOutCount > 0) {
    return `${formatCount(unsubscribedCount)} unsubscribed, ${formatCount(optedOutCount)} opted out`;
  }

  if (optedOutCount > 0) {
    return `${formatCount(optedOutCount)} opted out`;
  }

  if (unsubscribedCount > 0) {
    return `${formatCount(unsubscribedCount)} unsubscribed`;
  }

  if (previewUnsubscribed > 0 || previewOptedOut > 0) {
    if (isInProgress) {
      return "Pending";
    }

    return listCount === 0 &&
      !optOutUnsubscribed &&
      previewUnsubscribed > 0 &&
      previewOptedOut === 0
      ? "Not recorded (no list selected)"
      : "None newly recorded";
  }

  return "Consent preserved";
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
      const current = skippedQuery.data;

      const allRows =
        !skippedQuery.isFetching &&
        current !== undefined &&
        current.previous === null &&
        current.next === null &&
        current.total === job.skippedCount
          ? current.rows
          : await fetchAllContactImportSkippedRows(
              organizationId,
              job.id,
              controller.signal
            );

      if (controller.signal.aborted) {
        return;
      }

      const safeBase = (job.filename ?? job.id).replaceAll(
        /[^a-zA-Z0-9._-]+/gu,
        "-"
      );

      downloadCsvFile(
        `skipped-${safeBase.replace(/\.csv$/iu, "")}.csv`,
        ["row_number", "email", "reason"],
        allRows.map((item) => [
          String(item.rowNumber),
          item.email ?? "",
          item.reason,
        ])
      );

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

      if (isApiErrorTag(failure, "SignInRequired")) {
        notifySignInRequired();
      }

      setExportError(skippedRowsErrorMessage(failure));

      if (exportAbortRef.current === controller) {
        exportAbortRef.current = null;
        setExporting(false);
      }
    }
  };

  if (failedWithoutRealData(skippedQuery)) {
    return (
      <LayerCard>
        <LayerCard.Secondary className="flex-wrap justify-between gap-2">
          <h3 className="text-sm font-semibold text-kumo-strong">
            Skipped rows ({formatCount(job.skippedCount)})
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
            title="Skipped rows didn’t load"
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
            Skipped rows ({formatCount(job.skippedCount)})
          </h3>
        </LayerCard.Secondary>
        <LayerCard.Primary className="px-4 py-3.5">
          <output className="flex items-center justify-center py-2">
            <PatchLoader />
            <span className="sr-only">Loading skipped rows…</span>
          </output>
        </LayerCard.Primary>
      </LayerCard>
    );
  }

  return (
    <LayerCard>
      <LayerCard.Secondary className="flex-wrap justify-between gap-2">
        <h3 className="text-sm font-semibold text-kumo-strong">
          Skipped rows ({formatCount(job.skippedCount)})
        </h3>
        <BusyButton
          busy={exporting}
          busyLabel="Preparing CSV…"
          onClick={() => {
            void handleDownloadCsv();
          }}
          size="sm"
          type="button"
          variant="secondary"
        >
          <DownloadSimpleIcon aria-hidden="true" className="size-4" />
          Download skipped rows CSV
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
                Row {formatCount(item.rowNumber)}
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
              label="Pages of skipped rows"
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

const StepProgress = ({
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

  const consentPreservedTotal = job.optOutUnsubscribed
    ? Math.max(job.unsubscribedCount, job.optedOutCount)
    : job.unsubscribedCount + job.optedOutCount;

  const progressTone = progressToneFor(isDone, isFailed);

  const consentSubnote = consentSubnoteFor({
    isInProgress: !isDone && !isFailed,
    listCount: job.listIds.length,
    optOutUnsubscribed: job.optOutUnsubscribed,
    optedOutCount: job.optedOutCount,
    previewOptedOut: job.previewSummary.optedOut,
    previewUnsubscribed: job.previewSummary.unsubscribed,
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
              {formatCount(job.processedRows)} of {formatCount(job.totalRows)}{" "}
              rows processed
            </span>
          </h2>
          <span className="text-sm font-normal text-kumo-subtle tabular-nums">
            {job.taggedCount > 0
              ? `${formatCount(job.taggedCount)} contacts tagged`
              : `${percentage}%`}
          </span>
        </div>

        <div className="flex flex-col gap-3">
          <div>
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
          </div>

          <dl className="mq-meta-row">
            <div className="mq-meta-item">
              <dt className="text-sm text-kumo-subtle">Created</dt>
              <dd className="text-base font-semibold text-kumo-strong tabular-nums">
                {formatCount(job.createdCount)}
              </dd>
            </div>
            <div className="mq-meta-item">
              <dt className="text-sm text-kumo-subtle">Updated</dt>
              <dd className="text-base font-semibold text-kumo-strong tabular-nums">
                {formatCount(job.updatedCount)}
              </dd>
            </div>
            <div className="mq-meta-item">
              <dt className="text-sm text-kumo-subtle">
                Unsubscribed / Opted out
              </dt>
              <dd className="text-base font-semibold text-kumo-strong tabular-nums">
                {formatCount(consentPreservedTotal)}
              </dd>
              <dd className="text-sm text-kumo-subtle">{consentSubnote}</dd>
            </div>
            <div className="mq-meta-item">
              <dt className="text-sm text-kumo-subtle">Suppressed</dt>
              <dd className="text-base font-semibold text-kumo-strong tabular-nums">
                {formatCount(job.suppressedCount)}
              </dd>
              <dd className="text-sm text-kumo-subtle">
                {job.suppressedCount > 0 ? "Hard-bounce and complaint" : "None"}
              </dd>
            </div>
          </dl>

          {job.pendingCount > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-kumo-hairline pb-3">
              <div className="flex flex-col gap-0.5">
                <span className="text-sm text-kumo-subtle">
                  Pending confirmation
                </span>
                <span className="text-xs text-kumo-subtle">
                  Waiting for double opt-in confirmation
                </span>
              </div>
              <span className="text-sm font-semibold text-kumo-strong tabular-nums">
                {formatCount(job.pendingCount)}
              </span>
            </div>
          ) : null}

          {job.skippedCount === 0 ? (
            <p className="text-sm text-kumo-subtle">No rows skipped.</p>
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
              busyLabel="Retrying…"
              onClick={() => {
                jobQuery.refetch();
              }}
              size="sm"
              type="button"
              variant="secondary"
            >
              Try again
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

const shouldSubscribeImport = (
  activeImportId: ContactImportId | undefined,
  localJob: ContactImport | undefined
) =>
  activeImportId !== undefined &&
  (localJob?.id !== activeImportId ||
    localJob.status === "queued" ||
    localJob.status === "processing");

const resolveImportJob = (
  activeImportId: ContactImportId | undefined,
  queriedJob: ContactImport | undefined,
  localJob: ContactImport | undefined
) => {
  if (activeImportId === undefined) {
    return;
  }

  return queriedJob ?? (localJob?.id === activeImportId ? localJob : undefined);
};

const findSingleTargetList = (
  job: ContactImport | undefined,
  lists: readonly List[] | undefined
) =>
  job !== undefined && job.listIds.length === 1
    ? lists?.find((item) => item.id === job.listIds[0])
    : undefined;

const resolveImportStep = (
  activeImportId: ContactImportId | undefined,
  job: ContactImport | undefined
) => {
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

const resolveVisibleImportStep = (
  currentStep: ReturnType<typeof resolveImportStep>,
  mappingReady: boolean
) => {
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

const useFocusHeadingOnStepChange = (
  visibleStep: ReturnType<typeof resolveVisibleImportStep>,
  headingRef: React.RefObject<HTMLHeadingElement | null>
) => {
  const previousStepRef = useRef<{
    value: ReturnType<typeof resolveVisibleImportStep>;
  }>({ value: undefined });

  useEffect(() => {
    if (visibleStep === undefined) {
      return;
    }

    const previous = previousStepRef.current.value;

    if (previous !== undefined && previous !== visibleStep) {
      headingRef.current?.focus();
    }

    previousStepRef.current.value = visibleStep;
  }, [headingRef, visibleStep]);
};

/**
 * Stepped 3-step guided platform contact importer (Design Pack C):
 * 1. Choose export source (Mailchimp, Kit, Substack, Sendy, listmonk, Standard CSV) & upload file
 * 2. Review detected files/statuses, map columns & custom fields, pick target Lists, and toggle opt-out
 * 3. Watch background batch progress and inspect flush hairline summary counts + paginated skipped rows
 */
export const ContactImportPage = ({
  importId: routeImportId,
  onImportIdChange,
  organization,
}: {
  readonly importId?: ContactImportId;
  readonly onImportIdChange?: (importId: ContactImportId | undefined) => void;
  readonly organization: Organization;
}) => {
  const listsQuery = useLists(organization.id);
  const customFieldsQuery = useContactFields(organization.id);

  const [selectedPlatform, setSelectedPlatform] =
    useState<ContactImportSourcePlatform>("mailchimp");

  const [localImportId, setLocalImportId] = useState<
    ContactImportId | undefined
  >(routeImportId);

  const [localJob, setLocalJob] = useState<ContactImport | undefined>();
  const [startingImport, setStartingImport] = useState(false);

  const [reminderDismissedFor, setReminderDismissedFor] = useState<
    ReadonlySet<string>
  >(() =>
    isSuppressionsReminderDismissed(organization.id)
      ? new Set([organization.id])
      : new Set()
  );

  const stepHeadingRef = useRef<HTMLHeadingElement>(null);

  const activeImportId =
    onImportIdChange === undefined ? localImportId : routeImportId;

  const suppressionsQuery = useSuppressionPage(
    organization.id,
    EMPTY_SUPPRESSION_SEARCH,
    {
      enabled: activeImportId === undefined,
      ...SUPPRESSIONS_BANNER_QUERY_OPTIONS,
    }
  );

  const shouldSubscribeToImport = shouldSubscribeImport(
    activeImportId,
    localJob
  );

  const activeImportQuery = useContactImport(
    organization.id,
    shouldSubscribeToImport ? activeImportId : undefined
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

  const job = resolveImportJob(
    activeImportId,
    activeImportQuery.data,
    localJob
  );

  const currentStep = resolveImportStep(activeImportId, job);

  const mappingReady =
    listsQuery.data !== undefined && customFieldsQuery.data !== undefined;

  const visibleStep = resolveVisibleImportStep(currentStep, mappingReady);

  useFocusHeadingOnStepChange(visibleStep, stepHeadingRef);

  const activePlatform = platformOptionFor(
    job?.sourcePlatform ?? selectedPlatform
  );

  const singleTargetList = findSingleTargetList(job, listsQuery.data);

  const titleFor = () => {
    if (currentStep === "mapping" && job !== undefined) {
      return job.sourcePlatform === "csv"
        ? "Review CSV import"
        : `Review ${activePlatform.name} import`;
    }

    if (currentStep === "progress" && job !== undefined) {
      if (job.status === "completed") {
        return job.sourcePlatform === "csv"
          ? "Import complete"
          : `${activePlatform.name} import complete`;
      }

      if (job.status === "failed") {
        return "Import failed";
      }

      return job.sourcePlatform === "csv"
        ? "Importing contacts"
        : `Importing ${activePlatform.name} contacts`;
    }

    return "Import contacts";
  };

  const descriptionFor = () => {
    if (currentStep === "upload") {
      return "Bring contacts from another email platform or upload a standard CSV.";
    }

    if (currentStep === "mapping" && job !== undefined) {
      const name = job.filename ?? "Uploaded file";

      if (job.sourceFiles.length > 0) {
        const fileWord = job.sourceFiles.length === 1 ? "file" : "files";

        return `${name} (${formatRows(job.totalRows)} across ${formatCount(job.sourceFiles.length)} matched ${fileWord})`;
      }

      return `${name} (${formatRows(job.totalRows)} detected)`;
    }

    if (job?.status === "completed") {
      if (singleTargetList !== undefined) {
        return `Imported into ${singleTargetList.name}.`;
      }

      if (job.listIds.length > 1) {
        return `Imported into ${formatCount(job.listIds.length)} lists.`;
      }

      return `Finished importing ${job.filename ?? "uploaded file"}.`;
    }

    if (job?.status === "failed") {
      return `Import stopped before finishing ${job.filename ?? "uploaded file"}.`;
    }

    return "Processing rows in background batches of 500. You can leave this page safely.";
  };

  const headerActions = () => {
    if (currentStep === "mapping" && job !== undefined) {
      return (
        <Button
          disabled={startingImport}
          onClick={clearImport}
          type="button"
          variant="secondary"
        >
          Change file
        </Button>
      );
    }

    if (
      currentStep === "progress" &&
      job !== undefined &&
      (job.status === "completed" || job.status === "failed")
    ) {
      return (
        <>
          <Button onClick={clearImport} type="button" variant="secondary">
            Import another file
          </Button>
          <LinkButton
            className="max-w-full min-w-0"
            href={
              singleTargetList === undefined
                ? "/contacts"
                : `/lists/${singleTargetList.id}`
            }
            variant="primary"
          >
            <span className="truncate">
              {singleTargetList === undefined
                ? "View contacts"
                : `View ${singleTargetList.name}`}
            </span>
          </LinkButton>
        </>
      );
    }
  };

  const retryMappingDependencies = () => {
    if (listsQuery.isError) {
      listsQuery.refetch();
    }

    if (customFieldsQuery.isError) {
      customFieldsQuery.refetch();
    }
  };

  const handleOpenRecentImport = (importId: ContactImportId) => {
    setLocalJob(undefined);
    setActiveImportId(importId);
  };

  const body = () => {
    if (activeImportId === undefined) {
      return (
        <div className="flex flex-col">
          <StepUpload
            headingRef={stepHeadingRef}
            onSelectPlatform={setSelectedPlatform}
            onUploaded={handleUploaded}
            organization={organization}
            selectedPlatform={selectedPlatform}
          />
          <div className="border-t border-kumo-hairline pt-7">
            <RecentImportsCard
              onOpenImport={handleOpenRecentImport}
              organization={organization}
            />
          </div>
        </div>
      );
    }

    if (job === undefined) {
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
          onStartingChange={setStartingImport}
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
        organization={organization}
      />
    );
  };

  if (
    activeImportId !== undefined &&
    job === undefined &&
    loadingFirstTime(activeImportQuery)
  ) {
    return <PageAreaLoading label="Loading import" />;
  }

  const showSuppressionsCallout =
    currentStep === "upload" &&
    selectedPlatform !== "mailchimp" &&
    suppressionsQuery.data !== undefined &&
    suppressionsQuery.data.total === 0 &&
    !reminderDismissedFor.has(organization.id) &&
    !isSuppressionsReminderDismissed(organization.id);

  const handleDismissSuppressionsReminder = () => {
    dismissSuppressionsReminder(organization.id);
    setReminderDismissedFor((current) => {
      const next = new Set(current);
      next.add(organization.id);

      return next;
    });
    stepHeadingRef.current?.focus();
  };

  return (
    <PageFrame>
      <div className="mq-capped">
        <PageHeader
          actions={headerActions()}
          crumbs={[{ href: "/contacts", label: "Contacts" }]}
          description={descriptionFor()}
          title={titleFor()}
          titleRunsToActions
        />
        {showSuppressionsCallout ? (
          <SuppressionsFirstCallout
            onDismiss={handleDismissSuppressionsReminder}
          />
        ) : null}
        <div className="mq-step-enter" key={visibleStep ?? "loading"}>
          {body()}
        </div>
      </div>
    </PageFrame>
  );
};
