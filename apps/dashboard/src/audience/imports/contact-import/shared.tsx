import { Banner, Button, LinkButton } from "@cloudflare/kumo";
import {
  buildPlatformDispositionIndex,
  classifyMailchimpFileName,
  detectPlatformColumnRoles,
  MAX_CONTACT_FIELD_KEY_LENGTH,
  MAX_CONTACT_FIELDS,
  MAX_CSV_IMPORT_BYTES,
  MAX_TAGS_PER_ORGANIZATION,
  suggestPlatformFieldKey,
} from "@repo/domain";
import type {
  ContactField,
  ContactImport,
  ContactImportId,
  ContactImportRowDisposition,
  ContactImportSourcePlatform,
  Organization,
} from "@repo/domain";
import { Predicate, Schema } from "effect";
import { useId } from "react";

import { matchApiError } from "../../../api-errors.ts";
import { useT } from "../../../i18n/i18n-context.tsx";
import type { NamespaceTranslator } from "../../../i18n/namespaces.ts";
import { WarningIcon, XIcon } from "../../../icons/icons.tsx";
import { ActionDialog } from "../../../layout/action-dialog.tsx";
import {
  readOrgStorage,
  writeOrgStorage,
} from "../../../layout/org-storage.ts";
import { useConfirmationToast } from "../../../layout/toast.tsx";
import { formatCount, formatRows, formatSize } from "../../format.ts";
import type { SuppressionSearch } from "../../suppressions/suppression-search.ts";
import { useDiscardContactImport } from "../contact-imports-api.ts";

export const EMPTY_SUPPRESSION_SEARCH: SuppressionSearch = {};

export const SUPPRESSIONS_BANNER_QUERY_OPTIONS = {
  refetchOnWindowFocus: false,
  retryWhenFailed: false,
  staleTime: 30_000,
} as const;

const SUPPRESSIONS_REMINDER_STORAGE_PREFIX =
  "mailquilt.import-suppressions-dismissed.";

export const isSuppressionsReminderDismissed = (organizationId: string) =>
  readOrgStorage(organizationId, SUPPRESSIONS_REMINDER_STORAGE_PREFIX) === "1";

export const dismissSuppressionsReminder = (organizationId: string) =>
  writeOrgStorage(organizationId, SUPPRESSIONS_REMINDER_STORAGE_PREFIX, "1");

export const SuppressionsFirstCallout = ({
  onDismiss,
}: {
  readonly onDismiss: () => void;
}) => {
  const t = useT("audience");

  return (
    <div className="mb-6">
      <Banner icon={<WarningIcon />} variant="alert">
        <div className="flex min-w-0 flex-1 flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="min-w-0 flex-1 text-sm leading-snug text-pretty">
            <span className="font-semibold">{t("importsCalloutLead")}</span>{" "}
            {t("importsCalloutBody")}
          </p>
          <div className="flex shrink-0 items-center gap-1.5 max-sm:w-full">
            <LinkButton
              className="max-sm:h-10 max-sm:flex-1 max-sm:justify-center max-sm:text-base"
              href="/suppressions"
              size="sm"
              variant="secondary"
            >
              {t("actionImportSuppressions")}
            </LinkButton>
            <Button
              aria-label={t("importsCalloutDismissAria")}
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
};

export const SKIP_COLUMN = "__skip__";
export const EMAIL_TARGET = "__email__";
export const LOCALE_TARGET = "__locale__";
export const LEGAL_BASIS_TARGET = "__legal_basis__";
export const CONSENT_EXPIRES_AT_TARGET = "__consent_expires_at__";
export const TAGS_TARGET = "__tags__";
export const ATTRIBUTES_TARGET = "__attributes__";
export const CREATE_FIELD_TARGET = "__create_field__";
export const PROGRESS_SEGMENTS = 20;
const CSV_EXTENSION = /\.csv$/iu;
const ZIP_EXTENSION = /\.zip$/iu;
const HEADER_NORMALIZE_PATTERN = /[^a-z0-9]+/gu;
const FORBIDDEN_JSON_KEYS = new Set(["__proto__", "constructor", "prototype"]);

const trimEdgeUnderscores = (value: string) => {
  let start = 0;
  let end = value.length;

  while (start < end && value[start] === "_") {
    start += 1;
  }

  while (end > start && value[end - 1] === "_") {
    end -= 1;
  }

  return value.slice(start, end);
};

const trimTrailingUnderscores = (value: string) => {
  let end = value.length;

  while (end > 0 && value[end - 1] === "_") {
    end -= 1;
  }

  return value.slice(0, end);
};

export const suggestInlineFieldKey = (name: string) => {
  const cleaned = trimEdgeUnderscores(
    name.trim().toLowerCase().replaceAll(HEADER_NORMALIZE_PATTERN, "_")
  );

  if (cleaned === "") {
    return "";
  }

  const suggested = /^[a-z]/u.test(cleaned) ? cleaned : `f_${cleaned}`;

  return trimTrailingUnderscores(
    suggested.slice(0, MAX_CONTACT_FIELD_KEY_LENGTH)
  );
};

export const normalizeAttrKey = (raw: string) =>
  trimEdgeUnderscores(
    raw.trim().toLowerCase().replaceAll(HEADER_NORMALIZE_PATTERN, "_")
  );

export const createInlineFieldErrorMessage = (error: Error) =>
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

export const importStatusChipFor = (
  status: ContactImport["status"],
  t?: NamespaceTranslator<"audience">
) => {
  switch (status) {
    case "pending_mapping": {
      return {
        label: t ? t("importsStatusNeedsMapping") : "Needs mapping",
        tone: "warn" as const,
      };
    }

    case "queued": {
      return {
        label: t ? t("importsStatusQueued") : "Queued",
        tone: "ink" as const,
      };
    }

    case "processing": {
      return {
        label: t ? t("importsStatusProcessing") : "Processing",
        tone: "ink" as const,
      };
    }

    case "completed": {
      return {
        label: t ? t("importsStatusCompleted") : "Completed",
        tone: "ok" as const,
      };
    }

    default: {
      return {
        label: t ? t("importsStatusFailed") : "Failed",
        tone: "danger" as const,
      };
    }
  }
};

export const importActionLabelFor = (
  status: ContactImport["status"],
  t?: NamespaceTranslator<"audience">
) => {
  if (status === "pending_mapping") {
    return t ? t("importsActionContinueMapping") : "Continue mapping";
  }

  if (status === "queued" || status === "processing") {
    return t ? t("importsActionViewProgress") : "View progress";
  }

  return t ? t("importsActionViewSummary") : "View summary";
};

const JsonObjectSchema = Schema.Record(Schema.String, Schema.Unknown);

const decodeJsonObject = Schema.decodeUnknownOption(JsonObjectSchema);

export const collectUnmappedListmonkKeys = (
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

export const tagCapWarningFor = (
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

export const PLATFORMS: readonly PlatformOption[] = [
  {
    acceptsZip: true,
    ext: "Audience .zip or .csv",
    hint: "Export from Audience > All contacts > Export Audience. Upload the full ZIP to preserve subscribed, unsubscribed, cleaned bounces, and tags in one pass.",
    id: "mailchimp",
    name: "Mailchimp",
  },
  {
    acceptsZip: false,
    ext: "Profiles .csv",
    hint: "Export profiles or suppressions as CSV from Lists & Segments or Profiles > Suppressed Profiles. Preserves consent, never-subscribed, unsubscribes, bounces, and spam complaints.",
    id: "klaviyo",
    name: "Klaviyo",
  },
  {
    acceptsZip: false,
    ext: "Subscribers .csv",
    hint: "Export subscribers as CSV from Audience > Subscribers > Export. Preserves active, inactive, validating, invalid, pending, and unsubscribed statuses plus tags.",
    id: "beehiiv",
    name: "Beehiiv",
  },
  {
    acceptsZip: false,
    ext: "Contacts .csv",
    hint: "Export contacts or blocklisted contacts as comma-separated CSV from CRM > Contacts > Export. Preserves opt-in, blocklist, hard bounces, complaints, and lists.",
    id: "brevo",
    name: "Brevo",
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

export const platformOptionFor = (id: ContactImportSourcePlatform) =>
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

export const uploadErrorMessage = (error: Error) =>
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

export const liveImportErrorMessage = (
  error: Error,
  action: "lists" | "pull"
) =>
  matchApiError(error, {
    fallback:
      action === "lists"
        ? "Mailquilt couldn’t fetch lists from that account. Check your credentials and try again."
        : "Mailquilt couldn’t pull contacts from that source. Check your connection and try again.",
    overrides: {
      InvalidCsvFile: (failure) =>
        detailOrFallback(
          failure,
          "That source couldn’t be staged for import. Narrow the list or upload a CSV export."
        ),
      LiveImportFailed: (failure) =>
        detailOrFallback(
          failure,
          action === "lists"
            ? "Mailquilt couldn’t reach that platform. Check your credentials and try again."
            : "Mailquilt couldn’t pull contacts from that platform. Try again or upload a CSV export."
        ),
      OrganizationNotFound: "This organization is no longer available.",
    },
  });

export const startImportErrorMessage = (error: Error) =>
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

export const progressErrorMessage = (error: Error) =>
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

export const skippedRowsErrorMessage = (error: Error | null) =>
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

export const DiscardImportDialog = ({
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

export const FIELD_TYPE_LABELS: Record<ContactField["type"], string> = {
  boolean: "Boolean",
  date: "Date",
  number: "Number",
  text: "Text",
};

export const validateFile = (file: File, platform: PlatformOption) => {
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

export const initialMappingFor = (
  sourcePlatform: ContactImportSourcePlatform,
  headers: readonly string[],
  customFields: readonly ContactField[]
) => {
  const roles = detectPlatformColumnRoles(sourcePlatform, headers);

  const fieldByLowerKey = new Map(
    customFields.map((field) => [field.key.toLowerCase(), field.key])
  );

  const usedFields = new Set<string>();
  let usedLocale = false;
  let usedLegalBasis = false;
  let usedConsentExpiresAt = false;

  const LOCALE_HEADERS = new Set([
    "locale",
    "language",
    "lang",
    "preferred_language",
    "preferred_locale",
  ]);

  const LEGAL_BASIS_HEADERS = new Set(["legal_basis", "consent_basis"]);

  const CONSENT_EXPIRES_AT_HEADERS = new Set([
    "consent_expires_at",
    "consent_expiry",
    "consent_expires",
  ]);

  const hasLegalBasisColumn = headers.some(
    (rawHeader, index) =>
      roles.emailColumn !== index &&
      roles.tagsColumn !== index &&
      roles.attributesColumn !== index &&
      LEGAL_BASIS_HEADERS.has(normalizeAttrKey(rawHeader))
  );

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

    if (!usedLocale && LOCALE_HEADERS.has(normalizeAttrKey(rawHeader))) {
      usedLocale = true;

      return [index, LOCALE_TARGET] as const;
    }

    if (
      !usedLegalBasis &&
      LEGAL_BASIS_HEADERS.has(normalizeAttrKey(rawHeader))
    ) {
      usedLegalBasis = true;

      return [index, LEGAL_BASIS_TARGET] as const;
    }

    if (
      hasLegalBasisColumn &&
      !usedConsentExpiresAt &&
      CONSENT_EXPIRES_AT_HEADERS.has(normalizeAttrKey(rawHeader))
    ) {
      usedConsentExpiresAt = true;

      return [index, CONSENT_EXPIRES_AT_TARGET] as const;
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

export const sampleValuesFor = (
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

export const formatTagPreview = (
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

export const StatusChip = ({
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

const hasAnyColumn = (groups: readonly (readonly number[])[]) =>
  groups.some((group) => group.length > 0);

const addColumnGroups = (
  target: Set<number>,
  groups: readonly (readonly number[])[]
) => {
  for (const group of groups) {
    for (const column of group) {
      target.add(column);
    }
  }
};

export const statusColumnIndicesFor = (job: ContactImport) => {
  const result = new Set<number>();

  if (job.sourcePlatform === "csv") {
    return result;
  }

  const index = buildPlatformDispositionIndex(job.headers);

  if (job.sourcePlatform === "mailchimp") {
    if (
      job.sourceFiles.length === 0 &&
      (job.filename === null ||
        classifyMailchimpFileName(job.filename) === null)
    ) {
      addColumnGroups(result, [index.statusCols]);
    }

    return result;
  }

  if (job.sourcePlatform === "klaviyo") {
    const explicitGroups = [
      index.consentCols,
      index.neverSubscribedCols,
      index.suppressionsCols,
      index.listSuppressionsCols,
      index.statusCols,
      index.complainedCols,
      index.bouncedCols,
      index.unsubscribedCols,
    ];

    const hasExplicitCols = hasAnyColumn(explicitGroups);

    addColumnGroups(result, [
      ...explicitGroups,
      index.suppressionReasonCols,
      index.unsubscribeReasonCols,
      ...(hasExplicitCols ? [] : [index.genericReasonCols]),
    ]);

    return result;
  }

  if (job.sourcePlatform === "beehiiv") {
    addColumnGroups(result, [
      index.statusCols,
      index.suppressionsCols,
      index.listSuppressionsCols,
      index.suppressionReasonCols,
      index.unsubscribeReasonCols,
      index.complainedCols,
      index.bouncedCols,
      index.unsubscribedCols,
    ]);

    return result;
  }

  if (job.sourcePlatform === "brevo") {
    const explicitGroups = [
      index.blacklistedCols,
      index.optInCols,
      index.doubleOptInCols,
      index.complainedCols,
      index.bouncedCols,
      index.unsubscribedCols,
      index.statusCols,
    ];

    const hasExplicitCols = hasAnyColumn(explicitGroups);

    addColumnGroups(result, [
      ...explicitGroups,
      index.suppressionReasonCols,
      ...(hasExplicitCols ? [] : [index.genericReasonCols]),
    ]);

    return result;
  }

  if (job.sourcePlatform === "substack") {
    addColumnGroups(result, [
      index.emailDisabledCols.length > 0
        ? index.emailDisabledCols
        : index.activeSubscriptionCols,
    ]);

    return result;
  }

  if (job.sourcePlatform === "sendy") {
    addColumnGroups(result, [
      index.statusCols,
      index.complainedCols,
      index.bouncedCols,
      index.unsubscribedCols,
    ]);

    return result;
  }

  addColumnGroups(result, [index.statusCols]);

  return result;
};

export const subscribedCopyFor = (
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

export const unsubscribedCopyFor = (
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

export const mailchimpFileRowCopy = (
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

export const ImportSection = ({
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
