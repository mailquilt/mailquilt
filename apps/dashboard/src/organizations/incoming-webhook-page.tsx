import {
  Banner,
  Button,
  Input,
  LayerCard,
  LinkButton,
  Switch,
} from "@cloudflare/kumo";
import {
  EventPropertyKey,
  evaluateJsonPath,
  extractJsonPathEntries,
  INCOMING_WEBHOOK_AUTH_MODES,
  IncomingWebhookAuthModeSchema,
  isSensitiveIncomingWebhookHeader,
  MAX_EVENT_PROPERTY_KEYS,
  MAX_INCOMING_WEBHOOK_CUSTOM_FIELDS,
  MAX_INCOMING_WEBHOOK_EVENT_RULES,
  MAX_INCOMING_WEBHOOK_FALLBACK_EMAIL_PATHS,
  MAX_INCOMING_WEBHOOK_TAGS,
  parseJsonPath,
  hasRole,
} from "@repo/domain";
import type {
  ContactField,
  ExtractedJsonPathEntry,
  IncomingWebhook,
  IncomingWebhookAuthMode,
  IncomingWebhookDeduplication,
  IncomingWebhookDelivery,
  IncomingWebhookDeliveryOutcome,
  IncomingWebhookEventRouting,
  IncomingWebhookEventRule,
  IncomingWebhookId,
  IncomingWebhookMapping,
  IncomingWebhookSample,
  IncomingWebhookValueSource,
  JsonValue,
  List,
  Organization,
  Tag,
  TagId,
} from "@repo/domain";
import { Link, useNavigate } from "@tanstack/react-router";
import { DateTime, Option, Predicate, Schema } from "effect";
import { useId, useMemo, useRef, useState } from "react";

import { isApiErrorTag } from "../api-errors.ts";
import { failedWithoutRealData, loadingFirstTime } from "../api.ts";
import {
  useContactFields,
  useLists,
  useTags,
} from "../audience/audience-api.ts";
import { LabeledSelect } from "../audience/labeled-select.tsx";
import { QuiltStatusBlock, SquareChip } from "../brand/quilt-block.tsx";
import type { QuiltStatusTone } from "../brand/quilt-block.tsx";
import { useSyncedDraft } from "../forms/use-synced-draft.ts";
import {
  ArrowSquareOutIcon,
  CheckIcon,
  LockSimpleIcon,
  PlusIcon,
  WarningCircleIcon,
  XIcon,
} from "../icons/icons.tsx";
import { ActionDialog, useDialog } from "../layout/action-dialog.tsx";
import { Breakable } from "../layout/breakable.tsx";
import { BusyButton } from "../layout/busy-button.tsx";
import { CopyableUrlRow } from "../layout/copyable-url-row.tsx";
import { EmptyState, LoadFailed, PatchLoader } from "../layout/empty-state.tsx";
import { PageFrame } from "../layout/page-frame.tsx";
import { PageHeader } from "../layout/page-header.tsx";
import { PageAreaLoading } from "../layout/page-states.tsx";
import { SearchablePicker } from "../layout/searchable-picker.tsx";
import type { SearchablePickerOption } from "../layout/searchable-picker.tsx";
import { SettingsSection } from "../layout/settings-section.tsx";
import { Table } from "../layout/table.tsx";
import { Tabs } from "../layout/tabs.tsx";
import { useConfirmationToast } from "../layout/toast.tsx";
import {
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
} from "../layout/unsaved-changes-guard.tsx";
import {
  useIncomingWebhook,
  useIncomingWebhookDeliveries,
  useIncomingWebhookSamples,
  useUpdateIncomingWebhook,
} from "./incoming-webhooks-api.ts";
import {
  defaultHeaderPlaceholder,
  formatPayloadBytes,
  formatWebhookDateTime,
  incomingWebhookErrorMessage,
  supportsCustomAuthHeader,
  validateIncomingWebhookAuthHeader,
  validateIncomingWebhookEventName,
  validateIncomingWebhookName,
  validateIncomingWebhookSafeHeader,
  validateIncomingWebhookSourceEvent,
  WEBHOOK_AUTH_MODE_SELECT_ITEMS,
  WEBHOOK_AUTH_MODE_SHORT_LABELS,
} from "./incoming-webhooks-shared.ts";
import { RotateSecretDialog } from "./incoming-webhooks-tab.tsx";

const NO_LIST_VALUE = "__none__";

const VALUE_SOURCE_SELECT_ITEMS: Record<IncomingWebhookValueSource, string> = {
  body: "Body",
  header: "Header",
};

const EVENT_MODE_TABS = [
  { label: "Single event", value: "single" },
  { label: "Route by event type", value: "route" },
];

type EventRoutingMode = "route" | "single";

const decodeAuthMode = Schema.decodeUnknownSync(IncomingWebhookAuthModeSchema);
const decodeEventPropertyKey = Schema.decodeUnknownOption(EventPropertyKey);

interface CustomFieldRowError {
  readonly field: "fieldKey" | "path";
  readonly message: string;
}

interface EventPropertyRowError {
  readonly field: "key" | "path";
  readonly message: string;
}

interface EventRuleRowError {
  readonly field: "incomingEvent" | "mailquiltEvent";
  readonly message: string;
}

interface EventRuleRow {
  readonly id: string;
  readonly incomingEvent: string;
  readonly mailquiltEvent: string;
}

const omitRowError = <T,>(
  record: Readonly<Record<string, T>> | undefined,
  id: string
) => {
  if (record === undefined || !(id in record)) {
    return record;
  }

  const next: Record<string, T> = {};

  for (const [key, value] of Object.entries(record)) {
    if (key !== id) {
      next[key] = value;
    }
  }

  return Object.keys(next).length > 0 ? next : undefined;
};

const registerMapRef = <T extends HTMLElement>(
  map: Map<string, T>,
  id: string,
  node: T | null
) => {
  if (node === null) {
    map.delete(id);
  } else {
    map.set(id, node);
  }
};

const focusFirstCustomFieldError = (
  customFields: Readonly<Record<string, CustomFieldRowError>>,
  rows: readonly CustomFieldRow[],
  triggers: ReadonlyMap<string, HTMLButtonElement>,
  paths: ReadonlyMap<string, HTMLInputElement>
) => {
  const firstCustomRow = rows.find((row) => customFields[row.id] !== undefined);

  if (firstCustomRow === undefined) {
    return false;
  }

  const customError = customFields[firstCustomRow.id];

  const target =
    customError?.field === "fieldKey"
      ? triggers.get(firstCustomRow.id)
      : paths.get(firstCustomRow.id);

  target?.focus();

  return true;
};

const focusFirstRuleError = (
  eventRules: Readonly<Record<string, EventRuleRowError>>,
  rows: readonly EventRuleRow[],
  incoming: ReadonlyMap<string, HTMLInputElement>,
  mailquilt: ReadonlyMap<string, HTMLInputElement>
) => {
  const firstRuleRow = rows.find((row) => eventRules[row.id] !== undefined);

  if (firstRuleRow === undefined) {
    return false;
  }

  const ruleError = eventRules[firstRuleRow.id];

  const map = ruleError?.field === "incomingEvent" ? incoming : mailquilt;

  map.get(firstRuleRow.id)?.focus();

  return true;
};

const focusFirstEventPropertyError = (
  eventProperties: Readonly<Record<string, EventPropertyRowError>>,
  rows: readonly EventPropertyRow[],
  keys: ReadonlyMap<string, HTMLInputElement>,
  paths: ReadonlyMap<string, HTMLInputElement>
) => {
  const firstEventRow = rows.find(
    (row) => eventProperties[row.id] !== undefined
  );

  if (firstEventRow === undefined) {
    return false;
  }

  const rowError = eventProperties[firstEventRow.id];
  const map = rowError?.field === "key" ? keys : paths;

  map.get(firstEventRow.id)?.focus();

  return true;
};

const focusFirstInvalidField = (
  formErrors: Readonly<WebhookFormErrors>,
  refs: {
    readonly authHeader: HTMLInputElement | null;
    readonly customFieldPaths: ReadonlyMap<string, HTMLInputElement>;
    readonly customFieldRows: readonly CustomFieldRow[];
    readonly customFieldTriggers: ReadonlyMap<string, HTMLButtonElement>;
    readonly deduplicationInput: HTMLInputElement | null;
    readonly dynamicTagPath: HTMLInputElement | null;
    readonly emailPath: HTMLInputElement | null;
    readonly eventName: HTMLInputElement | null;
    readonly eventPropertyKeys: ReadonlyMap<string, HTMLInputElement>;
    readonly eventPropertyPaths: ReadonlyMap<string, HTMLInputElement>;
    readonly eventPropertyRows: readonly EventPropertyRow[];
    readonly eventRuleIncoming: ReadonlyMap<string, HTMLInputElement>;
    readonly eventRuleMailquilt: ReadonlyMap<string, HTMLInputElement>;
    readonly eventRuleRows: readonly EventRuleRow[];
    readonly eventTypeInput: HTMLInputElement | null;
    readonly fallbackEmailPaths: HTMLInputElement | null;
    readonly name: HTMLInputElement | null;
  }
) => {
  const topFields: readonly [unknown, HTMLInputElement | null][] = [
    [formErrors.name, refs.name],
    [formErrors.authHeader, refs.authHeader],
    [formErrors.eventName, refs.eventName],
    [formErrors.eventType, refs.eventTypeInput],
    [formErrors.deduplication, refs.deduplicationInput],
  ];

  const firstTop = topFields.find(([err]) => err !== undefined)?.[1] ?? null;

  if (firstTop !== null) {
    firstTop.focus();

    return;
  }

  if (
    formErrors.eventRules !== undefined &&
    focusFirstRuleError(
      formErrors.eventRules,
      refs.eventRuleRows,
      refs.eventRuleIncoming,
      refs.eventRuleMailquilt
    )
  ) {
    return;
  }

  if (
    formErrors.eventProperties !== undefined &&
    focusFirstEventPropertyError(
      formErrors.eventProperties,
      refs.eventPropertyRows,
      refs.eventPropertyKeys,
      refs.eventPropertyPaths
    )
  ) {
    return;
  }

  const contactTarget =
    (formErrors.emailPath === undefined ? null : refs.emailPath) ??
    (formErrors.fallbackEmailPaths === undefined
      ? null
      : refs.fallbackEmailPaths);

  if (contactTarget !== null) {
    contactTarget.focus();

    return;
  }

  if (
    formErrors.customFields !== undefined &&
    focusFirstCustomFieldError(
      formErrors.customFields,
      refs.customFieldRows,
      refs.customFieldTriggers,
      refs.customFieldPaths
    )
  ) {
    return;
  }

  if (formErrors.dynamicTagPath !== undefined) {
    refs.dynamicTagPath?.focus();
  }
};

interface CustomFieldRow {
  readonly fieldKey: string;
  readonly id: string;
  readonly path: string;
}

interface EventPropertyRow {
  readonly id: string;
  readonly key: string;
  readonly path: string;
}

interface PickerTarget {
  readonly currentPath: string;
  readonly label: string;
  readonly onPick: (path: string) => void;
}

interface WebhookFormErrors {
  authHeader?: string;
  customFields?: Record<string, CustomFieldRowError>;
  deduplication?: string;
  dynamicTagPath?: string;
  emailPath?: string;
  eventName?: string;
  eventProperties?: Record<string, EventPropertyRowError>;
  eventRules?: Record<string, EventRuleRowError>;
  eventType?: string;
  fallbackEmailPaths?: string;
  name?: string;
}

const formatSamplePreviewValue = (value: JsonValue | undefined) => {
  if (value === undefined) {
    return { kind: "missing" as const, text: "Not found in selected sample" };
  }

  if (value === null) {
    return { kind: "null" as const, text: "null" };
  }

  if (
    Predicate.isString(value) ||
    Predicate.isNumber(value) ||
    Predicate.isBoolean(value)
  ) {
    return { kind: "value" as const, text: String(value) };
  }

  return {
    kind: "object" as const,
    text: Array.isArray(value)
      ? "Array (select a nested value)"
      : "Object (select a nested value)",
  };
};

const PathPreviewLine = ({
  path,
  sample,
  sampleIndex,
}: {
  readonly path: string;
  readonly sample: IncomingWebhookSample | undefined;
  readonly sampleIndex: number;
}) => {
  const trimmed = path.trim();

  if (trimmed === "" || sample === undefined) {
    return null;
  }

  const parsed = parseJsonPath(trimmed);

  if (!parsed.ok) {
    return null;
  }

  const evaluated = evaluateJsonPath(sample.payload, trimmed);
  const preview = formatSamplePreviewValue(evaluated);

  if (preview.kind === "value") {
    return (
      <p className="text-sm text-kumo-subtle">
        From Sample {sampleIndex + 1}:{" "}
        <span className="mq-inline-mono text-kumo-strong">{preview.text}</span>
      </p>
    );
  }

  return (
    <p className="text-sm text-kumo-subtle">
      From Sample {sampleIndex + 1}:{" "}
      <span className="text-kumo-subtle">{preview.text}</span>
    </p>
  );
};

const JsonPathPickerDialog = ({
  entries,
  finalFocus,
  onExited,
  onOpenChange,
  open,
  sampleIndex,
  target,
}: {
  readonly entries: readonly ExtractedJsonPathEntry[];
  readonly finalFocus: React.RefObject<HTMLElement | null>;
  readonly onExited: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly open: boolean;
  readonly sampleIndex: number;
  readonly target: PickerTarget | null;
}) => {
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();

    if (term === "") {
      return entries;
    }

    return entries.filter(
      (entry) =>
        entry.path.toLowerCase().includes(term) ||
        String(entry.value).toLowerCase().includes(term)
    );
  }, [entries, query]);

  return (
    <ActionDialog
      busy={false}
      description={`Select any value from Sample ${sampleIndex + 1} to bind its JSON path.`}
      dismissLabel="Close"
      finalFocus={finalFocus}
      initialFocus={searchRef}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title={target ? `Pick a field for ${target.label}` : "Pick a JSON path"}
    >
      <div className="flex flex-col gap-3">
        <Input
          aria-label="Filter paths or values"
          className="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Filter paths or values"
          ref={searchRef}
          type="search"
          value={query}
        />

        {filtered.length === 0 ? (
          <p className="py-6 text-center text-sm text-kumo-subtle">
            {entries.length === 0
              ? "No captured samples yet. Send a signed request to inspect its fields."
              : "No fields match that filter."}
          </p>
        ) : (
          <ul
            aria-label="Available JSON fields"
            className="max-h-72 divide-y divide-kumo-hairline overflow-y-auto rounded-lg border border-kumo-line bg-kumo-elevated"
          >
            {filtered.map((entry) => {
              const selected = target?.currentPath.trim() === entry.path;

              return (
                <li key={entry.path}>
                  <button
                    aria-pressed={selected}
                    className={`flex w-full cursor-pointer flex-col gap-0.5 px-3 py-2.5 text-left hover:bg-kumo-tint focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-kumo-focus ${selected ? "bg-kumo-tint" : ""}`}
                    onClick={() => {
                      target?.onPick(entry.path);
                      onOpenChange(false);
                    }}
                    type="button"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="mq-inline-mono text-kumo-strong">
                        <Breakable value={entry.path} />
                      </span>
                      {selected ? (
                        <span className="flex h-lh shrink-0 items-center">
                          <CheckIcon
                            aria-hidden="true"
                            className="size-4 text-kumo-strong"
                          />
                        </span>
                      ) : null}
                    </div>
                    <span className="truncate text-sm text-kumo-subtle">
                      {entry.value === null ? "null" : String(entry.value)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </ActionDialog>
  );
};

const countErrors = (errors: Readonly<WebhookFormErrors>) => {
  let count = 0;

  if (errors.name) {
    count += 1;
  }

  if (errors.authHeader) {
    count += 1;
  }

  if (errors.emailPath) {
    count += 1;
  }

  if (errors.fallbackEmailPaths) {
    count += 1;
  }

  if (errors.dynamicTagPath) {
    count += 1;
  }

  if (errors.eventName) {
    count += 1;
  }

  if (errors.eventType) {
    count += 1;
  }

  if (errors.deduplication) {
    count += 1;
  }

  if (errors.customFields) {
    count += Object.keys(errors.customFields).length;
  }

  if (errors.eventRules) {
    count += Object.keys(errors.eventRules).length;
  }

  if (errors.eventProperties) {
    count += Object.keys(errors.eventProperties).length;
  }

  return count;
};

const validateCustomFieldRows = (rows: readonly CustomFieldRow[]) => {
  const customFieldMap: Record<string, string> = {};
  const customFieldErrors: Record<string, CustomFieldRowError> = {};
  const seenKeys = new Set<string>();

  for (const row of rows) {
    const trimmedPath = row.path.trim();

    if (row.fieldKey === "" && trimmedPath === "") {
      continue;
    }

    if (row.fieldKey === "") {
      customFieldErrors[row.id] = {
        field: "fieldKey",
        message: "Choose a custom field.",
      };
      continue;
    }

    if (seenKeys.has(row.fieldKey)) {
      customFieldErrors[row.id] = {
        field: "fieldKey",
        message: "This custom field is already mapped above.",
      };
      continue;
    }

    seenKeys.add(row.fieldKey);

    const parsedPath = parseJsonPath(trimmedPath);

    if (!parsedPath.ok) {
      customFieldErrors[row.id] = {
        field: "path",
        message: parsedPath.error,
      };
      continue;
    }

    customFieldMap[row.fieldKey] = trimmedPath;
  }

  return { customFieldErrors, customFieldMap };
};

const validateEventPropertyRows = (rows: readonly EventPropertyRow[]) => {
  const eventPropMap: Record<string, string> = {};
  const eventPropErrors: Record<string, EventPropertyRowError> = {};
  const seenPropKeys = new Set<string>();

  for (const row of rows) {
    const trimmedKey = row.key.trim();
    const trimmedPath = row.path.trim();

    if (trimmedKey === "" && trimmedPath === "") {
      continue;
    }

    if (trimmedKey === "") {
      eventPropErrors[row.id] = {
        field: "key",
        message: "Enter an event property name.",
      };
      continue;
    }

    if (Option.isNone(decodeEventPropertyKey(trimmedKey))) {
      eventPropErrors[row.id] = {
        field: "key",
        message:
          "Use a valid property name (at most 128 characters, not a reserved name).",
      };
      continue;
    }

    if (seenPropKeys.has(trimmedKey)) {
      eventPropErrors[row.id] = {
        field: "key",
        message: "This event property is already mapped above.",
      };
      continue;
    }

    seenPropKeys.add(trimmedKey);

    const parsedPath = parseJsonPath(trimmedPath);

    if (!parsedPath.ok) {
      eventPropErrors[row.id] = {
        field: "path",
        message: parsedPath.error,
      };
      continue;
    }

    eventPropMap[trimmedKey] = trimmedPath;
  }

  return { eventPropErrors, eventPropMap };
};

const validateEventMapping = (
  rawEventName: string,
  rows: readonly EventPropertyRow[]
) => {
  const trimmedEventName = rawEventName.trim();

  if (trimmedEventName.length === 0) {
    return {
      event: null,
      eventNameError: undefined,
      eventPropErrors: {},
    };
  }

  const checkedEventName = validateIncomingWebhookEventName(trimmedEventName);

  const eventNameError = checkedEventName.ok
    ? undefined
    : checkedEventName.error;

  const { eventPropErrors, eventPropMap } = validateEventPropertyRows(rows);

  return {
    event: { name: trimmedEventName, properties: eventPropMap },
    eventNameError,
    eventPropErrors,
  };
};

const validateSourceTarget = (
  source: IncomingWebhookValueSource,
  rawValue: string,
  configuredAuthHeader: string | null,
  requiredMessage?: string
) => {
  const trimmed = rawValue.trim();

  if (trimmed.length === 0) {
    return { error: requiredMessage, value: null };
  }

  if (source === "body") {
    const parsed = parseJsonPath(trimmed);

    if (!parsed.ok) {
      return { error: parsed.error, value: null };
    }

    return { error: undefined, value: trimmed };
  }

  const checkedHeader = validateIncomingWebhookSafeHeader(trimmed);

  if (!checkedHeader.ok) {
    return { error: checkedHeader.error, value: null };
  }

  if (
    configuredAuthHeader !== null &&
    isSensitiveIncomingWebhookHeader(checkedHeader.value, configuredAuthHeader)
  ) {
    return {
      error:
        "This header matches the webhook’s signature header and cannot be used.",
      value: null,
    };
  }

  return { error: undefined, value: checkedHeader.value };
};

const validateEventRuleRows = (rows: readonly EventRuleRow[]) => {
  const rules: IncomingWebhookEventRule[] = [];
  const ruleErrors: Record<string, EventRuleRowError> = {};
  const seenIncoming = new Set<string>();

  for (const row of rows) {
    const incoming = row.incomingEvent.trim();
    const target = row.mailquiltEvent.trim();

    if (incoming === "" && target === "") {
      continue;
    }

    const checkedIncoming = validateIncomingWebhookSourceEvent(incoming);

    if (!checkedIncoming.ok) {
      ruleErrors[row.id] = {
        field: "incomingEvent",
        message: checkedIncoming.error,
      };
      continue;
    }

    if (seenIncoming.has(checkedIncoming.value)) {
      ruleErrors[row.id] = {
        field: "incomingEvent",
        message: "This incoming event is already mapped above.",
      };
      continue;
    }

    seenIncoming.add(checkedIncoming.value);

    const checkedTarget = validateIncomingWebhookEventName(target);

    if (!checkedTarget.ok) {
      ruleErrors[row.id] = {
        field: "mailquiltEvent",
        message: checkedTarget.error,
      };
      continue;
    }

    rules.push({
      incomingEvent: checkedIncoming.value,
      mailquiltEvent: checkedTarget.value,
    });
  }

  return { ruleErrors, rules };
};

const EMPTY_FALLBACK_PATHS: readonly string[] = [];

const validateFallbackEmailPathsInput = (raw: string) => {
  const trimmed = raw.trim();

  if (trimmed.length === 0) {
    return { error: undefined, paths: EMPTY_FALLBACK_PATHS };
  }

  const parts = trimmed
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  if (parts.length > MAX_INCOMING_WEBHOOK_FALLBACK_EMAIL_PATHS) {
    return {
      error: `Add at most ${MAX_INCOMING_WEBHOOK_FALLBACK_EMAIL_PATHS} fallback email paths.`,
      paths: EMPTY_FALLBACK_PATHS,
    };
  }

  const seen = new Set<string>();

  for (const part of parts) {
    if (seen.has(part)) {
      return {
        error: "Each fallback email path can only be added once.",
        paths: EMPTY_FALLBACK_PATHS,
      };
    }

    seen.add(part);

    const parsed = parseJsonPath(part);

    if (!parsed.ok) {
      return { error: parsed.error, paths: EMPTY_FALLBACK_PATHS };
    }
  }

  return { error: undefined, paths: parts };
};

interface ValidatedWebhookSubmission {
  readonly authHeader: string | null;
  readonly authMode: IncomingWebhookAuthMode;
  readonly enabled: boolean;
  readonly mapping: IncomingWebhookMapping;
  readonly name: string;
}

type WebhookValidationResult =
  | { readonly ok: true; readonly payload: ValidatedWebhookSubmission }
  | { readonly ok: false; readonly errors: WebhookFormErrors };

const validateAuthHeaderField = (
  authMode: IncomingWebhookAuthMode,
  rawAuthHeader: string
) => {
  if (
    !supportsCustomAuthHeader(authMode) ||
    rawAuthHeader.trim().length === 0
  ) {
    return { error: undefined, header: null };
  }

  const checked = validateIncomingWebhookAuthHeader(rawAuthHeader);

  if (!checked.ok) {
    return {
      error: checked.error,
      header: null,
    };
  }

  return { error: undefined, header: checked.value };
};

const validateOptionalJsonPath = (
  rawPath: string,
  requiredMessage?: string
) => {
  const trimmed = rawPath.trim();

  if (trimmed.length === 0) {
    return { error: requiredMessage, path: null };
  }

  const parsed = parseJsonPath(trimmed);

  if (!parsed.ok) {
    return { error: parsed.error, path: null };
  }

  return { error: undefined, path: trimmed };
};

const validateEventAndDedupSubmission = (input: {
  readonly configuredAuthHeader: string | null;
  readonly deduplicationSource: IncomingWebhookValueSource;
  readonly deduplicationValue: string;
  readonly eventMode: EventRoutingMode;
  readonly eventName: string;
  readonly eventPropertyRows: readonly EventPropertyRow[];
  readonly eventRuleRows: readonly EventRuleRow[];
  readonly eventTypeSource: IncomingWebhookValueSource;
  readonly eventTypeValue: string;
}) => {
  const errors: Pick<
    WebhookFormErrors,
    | "deduplication"
    | "eventName"
    | "eventProperties"
    | "eventRules"
    | "eventType"
  > = {};

  const dedupResult = validateSourceTarget(
    input.deduplicationSource,
    input.deduplicationValue,
    input.configuredAuthHeader
  );

  if (dedupResult.error !== undefined) {
    errors.deduplication = dedupResult.error;
  }

  let deduplication: IncomingWebhookDeduplication | null = null;

  if (dedupResult.value !== null) {
    deduplication =
      input.deduplicationSource === "body"
        ? { path: dedupResult.value, source: "body" }
        : { header: dedupResult.value, source: "header" };
  }

  if (input.eventMode === "single") {
    const eventResult = validateEventMapping(
      input.eventName,
      input.eventPropertyRows
    );

    if (eventResult.eventNameError !== undefined) {
      errors.eventName = eventResult.eventNameError;
    }

    if (Object.keys(eventResult.eventPropErrors).length > 0) {
      errors.eventProperties = eventResult.eventPropErrors;
    }

    return {
      deduplication,
      errors,
      eventRouting: null,
      singleEvent: eventResult.event,
    };
  }

  const eventTypeResult = validateSourceTarget(
    input.eventTypeSource,
    input.eventTypeValue,
    input.configuredAuthHeader,
    input.eventTypeSource === "body"
      ? "Enter the JSON path for the incoming event type."
      : "Enter the HTTP header name for the incoming event type."
  );

  if (eventTypeResult.error !== undefined) {
    errors.eventType = eventTypeResult.error;
  }

  const { ruleErrors, rules } = validateEventRuleRows(input.eventRuleRows);

  if (Object.keys(ruleErrors).length > 0) {
    errors.eventRules = ruleErrors;
  }

  const { eventPropErrors, eventPropMap } = validateEventPropertyRows(
    input.eventPropertyRows
  );

  if (Object.keys(eventPropErrors).length > 0) {
    errors.eventProperties = eventPropErrors;
  }

  let eventRouting: IncomingWebhookEventRouting | null = null;

  if (eventTypeResult.value !== null) {
    eventRouting =
      input.eventTypeSource === "body"
        ? {
            path: eventTypeResult.value,
            properties: eventPropMap,
            rules,
            source: "body",
          }
        : {
            header: eventTypeResult.value,
            properties: eventPropMap,
            rules,
            source: "header",
          };
  }

  return {
    deduplication,
    errors,
    eventRouting,
    singleEvent: null,
  };
};

const validateWebhookSubmission = (input: {
  readonly authHeader: string;
  readonly authMode: IncomingWebhookAuthMode;
  readonly customFieldRows: readonly CustomFieldRow[];
  readonly deduplicationSource: IncomingWebhookValueSource;
  readonly deduplicationValue: string;
  readonly dynamicTagPath: string;
  readonly emailPath: string;
  readonly enabled: boolean;
  readonly eventMode: EventRoutingMode;
  readonly eventName: string;
  readonly eventPropertyRows: readonly EventPropertyRow[];
  readonly eventRuleRows: readonly EventRuleRow[];
  readonly eventTypeSource: IncomingWebhookValueSource;
  readonly eventTypeValue: string;
  readonly fallbackEmailPathsText: string;
  readonly listId: string;
  readonly lists: readonly List[];
  readonly name: string;
  readonly selectedTagIds: readonly TagId[];
}) => {
  const nextErrors: WebhookFormErrors = {};
  const nameResult = validateIncomingWebhookName(input.name);

  if (!nameResult.ok) {
    nextErrors.name = nameResult.error;
  }

  const headerResult = validateAuthHeaderField(
    input.authMode,
    input.authHeader
  );

  if (headerResult.error !== undefined) {
    nextErrors.authHeader = headerResult.error;
  }

  const emailResult = validateOptionalJsonPath(input.emailPath);

  if (emailResult.error !== undefined) {
    nextErrors.emailPath = emailResult.error;
  }

  const fallbackResult = validateFallbackEmailPathsInput(
    input.fallbackEmailPathsText
  );

  if (fallbackResult.error !== undefined) {
    nextErrors.fallbackEmailPaths = fallbackResult.error;
  }

  const { customFieldErrors, customFieldMap } = validateCustomFieldRows(
    input.customFieldRows
  );

  if (Object.keys(customFieldErrors).length > 0) {
    nextErrors.customFields = customFieldErrors;
  }

  const dynamicTagResult = validateOptionalJsonPath(input.dynamicTagPath);

  if (dynamicTagResult.error !== undefined) {
    nextErrors.dynamicTagPath = dynamicTagResult.error;
  }

  const eventAndDedup = validateEventAndDedupSubmission({
    configuredAuthHeader: headerResult.header,
    deduplicationSource: input.deduplicationSource,
    deduplicationValue: input.deduplicationValue,
    eventMode: input.eventMode,
    eventName: input.eventName,
    eventPropertyRows: input.eventPropertyRows,
    eventRuleRows: input.eventRuleRows,
    eventTypeSource: input.eventTypeSource,
    eventTypeValue: input.eventTypeValue,
  });

  Object.assign(nextErrors, eventAndDedup.errors);

  if (countErrors(nextErrors) > 0 || !nameResult.ok) {
    return { errors: nextErrors, ok: false } satisfies WebhookValidationResult;
  }

  const resolvedListId =
    input.listId === NO_LIST_VALUE
      ? null
      : (input.lists.find((list) => list.id === input.listId)?.id ?? null);

  return {
    ok: true,
    payload: {
      authHeader: headerResult.header,
      authMode: input.authMode,
      enabled: emailResult.path === null ? false : input.enabled,
      mapping: {
        customFields: customFieldMap,
        deduplication: eventAndDedup.deduplication,
        dynamicTagPath: dynamicTagResult.path,
        emailPath: emailResult.path,
        event: eventAndDedup.singleEvent,
        eventRouting: eventAndDedup.eventRouting,
        fallbackEmailPaths: fallbackResult.paths,
        listId: resolvedListId,
        tagIds: input.selectedTagIds,
      },
      name: nameResult.value,
    },
  } satisfies WebhookValidationResult;
};

const enabledSwitchLabel = (canEnable: boolean, enabled: boolean) => {
  if (!canEnable) {
    return "Disabled until mapped";
  }

  return enabled ? "Enabled" : "Disabled";
};

const ConnectionSection = ({
  authHeader,
  authHeaderError,
  authHeaderRef,
  authMode,
  canEnable,
  enabled,
  endpointUrl,
  name,
  nameError,
  nameRef,
  onAuthHeaderChange,
  onAuthModeChange,
  onEnabledChange,
  onNameChange,
  onRotateClick,
  onUrlCopied,
  onUrlCopyFailed,
  rotateButtonRef,
}: {
  readonly authHeader: string;
  readonly authHeaderError: string | undefined;
  readonly authHeaderRef: React.RefObject<HTMLInputElement | null>;
  readonly authMode: IncomingWebhookAuthMode;
  readonly canEnable: boolean;
  readonly enabled: boolean;
  readonly endpointUrl: string;
  readonly name: string;
  readonly nameError: string | undefined;
  readonly nameRef: React.RefObject<HTMLInputElement | null>;
  readonly onAuthHeaderChange: (value: string) => void;
  readonly onAuthModeChange: (mode: IncomingWebhookAuthMode) => void;
  readonly onEnabledChange: (value: boolean) => void;
  readonly onNameChange: (value: string) => void;
  readonly onRotateClick: () => void;
  readonly onUrlCopied: () => void;
  readonly onUrlCopyFailed: () => void;
  readonly rotateButtonRef: React.RefObject<HTMLButtonElement | null>;
}) => {
  const nameId = useId();
  const urlId = useId();
  const headerId = useId();
  const enabledId = useId();
  const nameErrorId = `${nameId}-error`;
  const headerErrorId = `${headerId}-error`;

  return (
    <SettingsSection
      about="Paste the endpoint URL into your provider and verify requests with your signing secret."
      title="Connection"
    >
      <div className="flex flex-col gap-1.5">
        <label
          className="text-sm font-medium text-kumo-strong"
          htmlFor={nameId}
          id={`${nameId}-label`}
        >
          Webhook name
        </label>
        <Input
          aria-describedby={nameError ? nameErrorId : undefined}
          aria-invalid={nameError ? true : undefined}
          aria-labelledby={`${nameId}-label`}
          autoComplete="off"
          className={`w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg ${nameError ? "!ring-kumo-danger" : ""}`}
          id={nameId}
          onChange={(event) => onNameChange(event.target.value)}
          ref={nameRef}
          value={name}
        />
        {nameError ? (
          <p className="text-sm text-kumo-danger" id={nameErrorId} role="alert">
            {nameError}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-kumo-strong" id={urlId}>
          Endpoint URL
        </span>
        <CopyableUrlRow
          ariaLabelledBy={urlId}
          copyLabel="Copy URL"
          onCopied={onUrlCopied}
          onCopyFailed={onUrlCopyFailed}
          url={endpointUrl}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <LabeledSelect
          className="w-full"
          items={WEBHOOK_AUTH_MODE_SELECT_ITEMS}
          label="Signature preset"
          onValueChange={(value) => {
            if (Predicate.isString(value)) {
              onAuthModeChange(decodeAuthMode(value));
            }
          }}
          touchTall
          value={authMode}
        >
          {INCOMING_WEBHOOK_AUTH_MODES.map((mode) => (
            <LabeledSelect.Option key={mode} value={mode}>
              {WEBHOOK_AUTH_MODE_SELECT_ITEMS[mode]}
            </LabeledSelect.Option>
          ))}
        </LabeledSelect>
      </div>

      {supportsCustomAuthHeader(authMode) ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-baseline justify-between gap-2">
            <label
              className="text-sm font-medium text-kumo-strong"
              htmlFor={headerId}
              id={`${headerId}-label`}
            >
              Header name
            </label>
            <span className="text-xs text-kumo-subtle">Optional</span>
          </div>
          <Input
            aria-describedby={authHeaderError ? headerErrorId : undefined}
            aria-invalid={authHeaderError ? true : undefined}
            aria-labelledby={`${headerId}-label`}
            autoComplete="off"
            className={`w-full font-mono max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg ${authHeaderError ? "!ring-kumo-danger" : ""}`}
            id={headerId}
            onChange={(event) => onAuthHeaderChange(event.target.value)}
            placeholder={defaultHeaderPlaceholder(authMode)}
            ref={authHeaderRef}
            spellCheck={false}
            value={authHeader}
          />
          {authHeaderError ? (
            <p
              className="text-sm text-kumo-danger"
              id={headerErrorId}
              role="alert"
            >
              {authHeaderError}
            </p>
          ) : (
            <p className="text-sm text-kumo-subtle">
              Leave blank to use {defaultHeaderPlaceholder(authMode)}.
            </p>
          )}
        </div>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-kumo-strong">
          Signing secret
        </span>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="flex h-9 min-w-0 items-center gap-2 rounded-lg bg-kumo-recessed px-3 text-sm text-kumo-subtle ring ring-kumo-hairline max-sm:h-11 sm:flex-1 pointer-coarse:h-11">
            <LockSimpleIcon aria-hidden="true" className="size-3.5 shrink-0" />
            <span aria-hidden="true" className="truncate font-mono">
              ••••••••••••••••••••••••••••
            </span>
            <span className="sr-only">Signing secret set</span>
          </div>
          <Button
            className="shrink-0 whitespace-nowrap max-sm:h-11 max-sm:w-full max-sm:justify-center pointer-coarse:h-11"
            onClick={onRotateClick}
            ref={rotateButtonRef}
            type="button"
            variant="secondary"
          >
            Rotate secret
          </Button>
        </div>
      </div>

      <div className="flex items-start justify-between gap-4 border-t border-kumo-hairline pt-4">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span
            className={`text-sm font-medium ${canEnable ? "text-kumo-strong" : "text-kumo-subtle"}`}
            id={enabledId}
          >
            {enabledSwitchLabel(canEnable, enabled)}
          </span>
          <p className="text-sm text-kumo-subtle">
            {canEnable
              ? "Accept and process signed requests sent to this endpoint."
              : "Add a contact email JSON path below before turning this webhook on."}
          </p>
        </div>
        <Switch
          aria-labelledby={enabledId}
          checked={canEnable ? enabled : false}
          className="mt-0.5 shrink-0"
          disabled={!canEnable}
          onCheckedChange={onEnabledChange}
        />
      </div>
    </SettingsSection>
  );
};

const SampleViewerBody = ({
  activeSample,
  authMode,
  mappedPathLabels,
  onRefreshSamples,
  onSelectSample,
  sampleEntries,
  sampleSelectItems,
  samples,
  samplesFetching,
}: {
  readonly activeSample: IncomingWebhookSample | undefined;
  readonly authMode: IncomingWebhookAuthMode;
  readonly mappedPathLabels: ReadonlyMap<string, string>;
  readonly onRefreshSamples: () => void;
  readonly onSelectSample: (sampleId: string) => void;
  readonly sampleEntries: readonly ExtractedJsonPathEntry[];
  readonly sampleSelectItems: Readonly<Record<string, string>>;
  readonly samples: readonly IncomingWebhookSample[];
  readonly samplesFetching: boolean;
}) => {
  if (samples.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 px-5 py-8 text-center">
        <div className="flex flex-col gap-1">
          <h3 className="font-display text-base font-semibold text-kumo-strong">
            Waiting for a sample payload
          </h3>
          <p className="mx-auto max-w-[40ch] text-sm text-kumo-subtle">
            Send a signed test request from{" "}
            {WEBHOOK_AUTH_MODE_SHORT_LABELS[authMode]} to the endpoint URL
            above. Mailquilt keeps the last 5 samples for 24 hours with auth
            headers stripped.
          </p>
        </div>
        <BusyButton
          busy={samplesFetching}
          busyLabel="Checking…"
          onClick={onRefreshSamples}
          size="sm"
          type="button"
          variant="secondary"
        >
          Check for sample
        </BusyButton>
      </div>
    );
  }

  return (
    <div className="flex flex-col">
      <div className="border-b border-kumo-hairline px-3.5 py-2.5">
        <LabeledSelect
          aria-label="Choose captured sample"
          className="w-full"
          items={sampleSelectItems}
          onValueChange={(value) => {
            if (Predicate.isString(value)) {
              onSelectSample(value);
            }
          }}
          value={activeSample?.id ?? ""}
        >
          {samples.map((sample) => (
            <LabeledSelect.Option key={sample.id} value={sample.id}>
              {sampleSelectItems[sample.id]}
            </LabeledSelect.Option>
          ))}
        </LabeledSelect>
      </div>

      <div
        aria-label="Captured sample JSON fields"
        className="max-h-72 divide-y divide-kumo-hairline overflow-y-auto bg-kumo-elevated"
      >
        {sampleEntries.length === 0 ? (
          <pre className="mq-inline-mono max-w-full min-w-0 overflow-x-auto px-4 py-3 whitespace-pre-wrap text-kumo-default">
            {JSON.stringify(activeSample?.payload ?? {}, null, 2)}
          </pre>
        ) : (
          sampleEntries.map((entry) => {
            const mappedLabel = mappedPathLabels.get(entry.path);

            return (
              <div
                className={`flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 text-sm ${mappedLabel ? "bg-kumo-tint" : ""}`}
                key={entry.path}
              >
                <div className="mq-inline-mono min-w-0 flex-1">
                  <span className="text-kumo-strong">
                    <Breakable value={entry.path} />
                  </span>
                  <span className="text-kumo-subtle">: </span>
                  <span className="break-all text-kumo-subtle">
                    {JSON.stringify(entry.value)}
                  </span>
                </div>
                {mappedLabel ? <SquareChip>{mappedLabel}</SquareChip> : null}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

const FixedTagsSelector = ({
  availableTags,
  onAddTag,
  selectedTagCount,
  totalTagCount,
}: {
  readonly availableTags: readonly Tag[];
  readonly onAddTag: (tagId: TagId) => void;
  readonly selectedTagCount: number;
  readonly totalTagCount: number;
}) => {
  const tagOptions = useMemo<readonly SearchablePickerOption[]>(
    () =>
      availableTags.map((tag) => ({
        id: tag.id,
        label: tag.name,
      })),
    [availableTags]
  );

  if (
    availableTags.length > 0 &&
    selectedTagCount < MAX_INCOMING_WEBHOOK_TAGS
  ) {
    return (
      <SearchablePicker
        emptyMessage="No matching tags"
        itemPlural="tags"
        itemSingular="tag"
        label="Add fixed tag"
        mode="single"
        onSelect={(value) => {
          const found = availableTags.find((tag) => tag.id === value);

          if (found !== undefined) {
            onAddTag(found.id);
          }
        }}
        options={tagOptions}
        searchPlaceholder="Search tags"
        triggerClassName="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
        triggerDataEmpty
        triggerValue="Add tag…"
      />
    );
  }

  if (totalTagCount === 0) {
    return (
      <p className="text-sm text-kumo-subtle">
        No tags created yet. Create tags under Tags to attach them here.
      </p>
    );
  }

  return null;
};

const ContactFieldsSection = ({
  activeSample,
  activeSampleIndex,
  contactFields,
  customFieldErrors,
  customFieldRows,
  emailPath,
  emailPathError,
  emailPathRef,
  fallbackEmailPathsError,
  fallbackEmailPathsRef,
  fallbackEmailPathsText,
  hasSamples,
  onAddCustomField,
  onEmailPathChange,
  onFallbackEmailPathsChange,
  onOpenPicker,
  onRegisterCustomFieldPathRef,
  onRegisterCustomFieldTriggerRef,
  onRemoveCustomField,
  onUpdateCustomField,
}: {
  readonly activeSample: IncomingWebhookSample | undefined;
  readonly activeSampleIndex: number;
  readonly contactFields: readonly ContactField[];
  readonly customFieldErrors:
    | Readonly<Record<string, CustomFieldRowError>>
    | undefined;
  readonly customFieldRows: readonly CustomFieldRow[];
  readonly emailPath: string;
  readonly emailPathError: string | undefined;
  readonly emailPathRef: React.RefObject<HTMLInputElement | null>;
  readonly fallbackEmailPathsError: string | undefined;
  readonly fallbackEmailPathsRef: React.RefObject<HTMLInputElement | null>;
  readonly fallbackEmailPathsText: string;
  readonly hasSamples: boolean;
  readonly onAddCustomField: () => void;
  readonly onEmailPathChange: (value: string) => void;
  readonly onFallbackEmailPathsChange: (value: string) => void;
  readonly onOpenPicker: (
    trigger: HTMLElement | null,
    target: PickerTarget
  ) => void;
  readonly onRegisterCustomFieldPathRef: (
    id: string,
    node: HTMLInputElement | null
  ) => void;
  readonly onRegisterCustomFieldTriggerRef: (
    id: string,
    node: HTMLButtonElement | null
  ) => void;
  readonly onRemoveCustomField: (id: string) => void;
  readonly onUpdateCustomField: (
    id: string,
    patch: { readonly fieldKey?: string; readonly path?: string }
  ) => void;
}) => {
  const emailPathId = useId();
  const emailPathErrorId = `${emailPathId}-error`;
  const fallbackId = useId();
  const fallbackErrorId = `${fallbackId}-error`;

  const fieldOptions = useMemo<readonly SearchablePickerOption[]>(
    () =>
      contactFields.map((field) => ({
        detail: field.key,
        id: field.key,
        label: field.name,
        searchText: `${field.name} ${field.key}`,
      })),
    [contactFields]
  );

  const fieldsByKey = useMemo(
    () => new Map(contactFields.map((field) => [field.key, field])),
    [contactFields]
  );

  return (
    <SettingsSection
      about="Choose the primary and fallback JSON paths used to match or create the contact."
      title="Contact email"
    >
      <div className="flex flex-col gap-1.5">
        <label
          className="text-sm font-medium text-kumo-strong"
          htmlFor={emailPathId}
          id={`${emailPathId}-label`}
        >
          Email JSON path
        </label>
        <div className="flex items-stretch gap-2">
          <Input
            aria-describedby={emailPathError ? emailPathErrorId : undefined}
            aria-invalid={emailPathError ? true : undefined}
            aria-labelledby={`${emailPathId}-label`}
            autoComplete="off"
            className={`min-w-0 flex-1 font-mono max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg ${emailPathError ? "!ring-kumo-danger" : ""}`}
            id={emailPathId}
            onChange={(event) => onEmailPathChange(event.target.value)}
            placeholder="data.customer.email"
            ref={emailPathRef}
            spellCheck={false}
            value={emailPath}
          />
          <Button
            className="shrink-0 max-sm:h-11 pointer-coarse:h-11"
            disabled={!hasSamples}
            onClick={(event) =>
              onOpenPicker(event.currentTarget, {
                currentPath: emailPath,
                label: "Contact email",
                onPick: onEmailPathChange,
              })
            }
            type="button"
            variant="secondary"
          >
            Browse
          </Button>
        </div>
        {emailPathError ? (
          <p
            className="text-sm text-kumo-danger"
            id={emailPathErrorId}
            role="alert"
          >
            {emailPathError}
          </p>
        ) : (
          <PathPreviewLine
            path={emailPath}
            sample={activeSample}
            sampleIndex={activeSampleIndex}
          />
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline gap-1.5">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={fallbackId}
            id={`${fallbackId}-label`}
          >
            Fallback email paths
          </label>
          <span className="text-sm text-kumo-subtle">(optional)</span>
        </div>
        <Input
          aria-describedby={
            fallbackEmailPathsError ? fallbackErrorId : undefined
          }
          aria-invalid={fallbackEmailPathsError ? true : undefined}
          aria-labelledby={`${fallbackId}-label`}
          autoComplete="off"
          className={`w-full font-mono max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg ${fallbackEmailPathsError ? "!ring-kumo-danger" : ""}`}
          id={fallbackId}
          onChange={(event) => onFallbackEmailPathsChange(event.target.value)}
          placeholder="data.billing_details.email"
          ref={fallbackEmailPathsRef}
          spellCheck={false}
          value={fallbackEmailPathsText}
        />
        {fallbackEmailPathsError ? (
          <p
            className="text-sm text-kumo-danger"
            id={fallbackErrorId}
            role="alert"
          >
            {fallbackEmailPathsError}
          </p>
        ) : (
          <p className="text-sm text-kumo-subtle">
            Checked in order if the primary email path is missing or null.
          </p>
        )}
      </div>

      {customFieldRows.map((row, index) => {
        const rowError = customFieldErrors?.[row.id];
        const fieldKeyError = rowError?.field === "fieldKey";
        const pathError = rowError?.field === "path";
        const rowErrorId = `${emailPathId}-cf-${row.id}-error`;
        const selectedField = fieldsByKey.get(row.fieldKey);

        const fieldLabel =
          selectedField === undefined
            ? row.fieldKey
            : `${selectedField.name} (${selectedField.key})`;

        return (
          <div
            className="grid grid-cols-1 gap-2 sm:grid-cols-[12rem_minmax(0,1fr)_auto] sm:items-start"
            key={row.id}
          >
            <div className="flex min-w-0 flex-col gap-1">
              <SearchablePicker
                aria-describedby={fieldKeyError ? rowErrorId : undefined}
                emptyMessage="No matching fields"
                invalid={fieldKeyError}
                itemPlural="fields"
                itemSingular="field"
                label={`Custom field ${index + 1}`}
                mode="single"
                onSelect={(value) => {
                  onUpdateCustomField(row.id, { fieldKey: value });
                }}
                options={fieldOptions}
                searchPlaceholder="Search fields"
                triggerClassName="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
                triggerRef={(node) =>
                  onRegisterCustomFieldTriggerRef(row.id, node)
                }
                triggerValue={fieldLabel}
                value={row.fieldKey}
              />
              {fieldKeyError ? (
                <p
                  className="text-sm text-kumo-danger"
                  id={rowErrorId}
                  role="alert"
                >
                  {rowError.message}
                </p>
              ) : null}
            </div>

            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex items-stretch gap-2">
                <Input
                  aria-describedby={pathError ? rowErrorId : undefined}
                  aria-invalid={pathError ? true : undefined}
                  aria-label={`Path for ${row.fieldKey || `custom field ${index + 1}`}`}
                  autoComplete="off"
                  className={`min-w-0 flex-1 font-mono max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg ${pathError ? "!ring-kumo-danger" : ""}`}
                  onChange={(event) =>
                    onUpdateCustomField(row.id, { path: event.target.value })
                  }
                  placeholder="form_response.answers[1].text"
                  ref={(node) => onRegisterCustomFieldPathRef(row.id, node)}
                  spellCheck={false}
                  value={row.path}
                />
                <Button
                  className="shrink-0 max-sm:h-11 pointer-coarse:h-11"
                  disabled={!hasSamples}
                  onClick={(event) =>
                    onOpenPicker(event.currentTarget, {
                      currentPath: row.path,
                      label: row.fieldKey || `Custom field ${index + 1}`,
                      onPick: (path) => onUpdateCustomField(row.id, { path }),
                    })
                  }
                  type="button"
                  variant="secondary"
                >
                  Browse
                </Button>
              </div>
              {pathError ? (
                <p
                  className="text-sm text-kumo-danger"
                  id={rowErrorId}
                  role="alert"
                >
                  {rowError.message}
                </p>
              ) : (
                <PathPreviewLine
                  path={row.path}
                  sample={activeSample}
                  sampleIndex={activeSampleIndex}
                />
              )}
            </div>

            <Button
              aria-label={`Remove ${row.fieldKey || `custom field ${index + 1}`}`}
              className="size-9.5 shrink-0 justify-center justify-self-end px-0 max-sm:size-11.5 pointer-coarse:size-11.5"
              onClick={() => onRemoveCustomField(row.id)}
              type="button"
              variant="ghost"
            >
              <XIcon aria-hidden="true" className="size-4" />
            </Button>
          </div>
        );
      })}

      <div>
        <Button
          disabled={
            contactFields.length === 0 ||
            customFieldRows.length >= MAX_INCOMING_WEBHOOK_CUSTOM_FIELDS ||
            contactFields.every((field) =>
              customFieldRows.some((row) => row.fieldKey === field.key)
            )
          }
          onClick={onAddCustomField}
          size="sm"
          type="button"
          variant="secondary"
        >
          <PlusIcon aria-hidden="true" className="size-4" />
          Add custom field
        </Button>
        {contactFields.length === 0 ? (
          <p className="mt-1.5 text-sm text-kumo-subtle">
            Create custom fields under Contacts to map additional values.
          </p>
        ) : null}
      </div>
    </SettingsSection>
  );
};

const ListAndTagsSection = ({
  activeSample,
  activeSampleIndex,
  availableTags,
  dynamicTagPath,
  dynamicTagPathError,
  dynamicTagPathRef,
  hasSamples,
  listId,
  lists,
  onAddTag,
  onDynamicTagPathChange,
  onListIdChange,
  onOpenPicker,
  onRemoveTag,
  selectedTagIds,
  tagsById,
  totalTagCount,
}: {
  readonly activeSample: IncomingWebhookSample | undefined;
  readonly activeSampleIndex: number;
  readonly availableTags: readonly Tag[];
  readonly dynamicTagPath: string;
  readonly dynamicTagPathError: string | undefined;
  readonly dynamicTagPathRef: React.RefObject<HTMLInputElement | null>;
  readonly hasSamples: boolean;
  readonly listId: string;
  readonly lists: readonly List[];
  readonly onAddTag: (tagId: TagId) => void;
  readonly onDynamicTagPathChange: (value: string) => void;
  readonly onListIdChange: (value: string) => void;
  readonly onOpenPicker: (
    trigger: HTMLElement | null,
    target: PickerTarget
  ) => void;
  readonly onRemoveTag: (tagId: TagId) => void;
  readonly selectedTagIds: readonly TagId[];
  readonly tagsById: ReadonlyMap<TagId, Tag>;
  readonly totalTagCount: number;
}) => {
  const listPickerId = useId();
  const listLabelId = `${listPickerId}-label`;
  const dynamicTagId = useId();
  const dynamicTagErrorId = `${dynamicTagId}-error`;

  const listOptions = useMemo<readonly SearchablePickerOption[]>(
    () =>
      lists.map((list) => ({
        id: list.id,
        label: list.name,
      })),
    [lists]
  );

  const selectedList =
    listId === NO_LIST_VALUE
      ? undefined
      : lists.find((list) => list.id === listId);

  return (
    <SettingsSection
      about="Optionally add contacts to a list or apply tags when a request arrives."
      title="List and tags"
    >
      <div className="flex flex-col gap-1.5">
        <label
          className="text-sm font-medium text-kumo-strong"
          htmlFor={listPickerId}
          id={listLabelId}
        >
          Target list
        </label>
        <SearchablePicker
          aria-labelledby={listLabelId}
          clearOption={{ label: "Do not subscribe to a list" }}
          emptyMessage="No matching lists"
          id={listPickerId}
          itemPlural="lists"
          itemSingular="list"
          label="Target list"
          mode="single"
          onClear={() => onListIdChange(NO_LIST_VALUE)}
          onSelect={(value) => onListIdChange(value)}
          options={listOptions}
          searchPlaceholder="Search lists"
          triggerClassName="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
          triggerDataEmpty={selectedList === undefined}
          triggerValue={selectedList?.name ?? "Do not subscribe to a list"}
          value={selectedList?.id}
        />
        <p className="text-sm text-kumo-subtle">
          Follows the list’s double opt-in setting and never resubscribes
          contacts who opted out or unsubscribed.
        </p>
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={dynamicTagId}
            id={`${dynamicTagId}-label`}
          >
            Dynamic tag JSON path
          </label>
          <span className="text-xs text-kumo-subtle">Optional</span>
        </div>
        <div className="flex items-stretch gap-2">
          <Input
            aria-describedby={
              dynamicTagPathError ? dynamicTagErrorId : undefined
            }
            aria-invalid={dynamicTagPathError ? true : undefined}
            aria-labelledby={`${dynamicTagId}-label`}
            autoComplete="off"
            className={`min-w-0 flex-1 font-mono max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg ${dynamicTagPathError ? "!ring-kumo-danger" : ""}`}
            id={dynamicTagId}
            onChange={(event) => onDynamicTagPathChange(event.target.value)}
            placeholder="form_response.answers[3].choice.label"
            ref={dynamicTagPathRef}
            spellCheck={false}
            value={dynamicTagPath}
          />
          <Button
            className="shrink-0 max-sm:h-11 pointer-coarse:h-11"
            disabled={!hasSamples}
            onClick={(event) =>
              onOpenPicker(event.currentTarget, {
                currentPath: dynamicTagPath,
                label: "Dynamic tag",
                onPick: onDynamicTagPathChange,
              })
            }
            type="button"
            variant="secondary"
          >
            Browse
          </Button>
        </div>
        {dynamicTagPathError ? (
          <p
            className="text-sm text-kumo-danger"
            id={dynamicTagErrorId}
            role="alert"
          >
            {dynamicTagPathError}
          </p>
        ) : (
          <PathPreviewLine
            path={dynamicTagPath}
            sample={activeSample}
            sampleIndex={activeSampleIndex}
          />
        )}
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium text-kumo-strong">Fixed tags</span>
        {selectedTagIds.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {selectedTagIds.map((tagId) => {
              const tag = tagsById.get(tagId);
              const label = tag?.name ?? tagId;

              return (
                <span className="mq-tag-chip" key={tagId}>
                  <span>{label}</span>
                  <button
                    aria-label={`Remove ${label}`}
                    className="mq-tag-chip-remove size-6"
                    onClick={() => onRemoveTag(tagId)}
                    type="button"
                  >
                    <XIcon aria-hidden="true" className="size-3.5" />
                  </button>
                </span>
              );
            })}
          </div>
        ) : null}

        <FixedTagsSelector
          availableTags={availableTags}
          onAddTag={onAddTag}
          selectedTagCount={selectedTagIds.length}
          totalTagCount={totalTagCount}
        />
      </div>
    </SettingsSection>
  );
};

const EventPropertiesEditor = ({
  activeSample,
  activeSampleIndex,
  eventName,
  eventNameError,
  eventNameId,
  eventPropertyErrors,
  eventPropertyRows,
  hasSamples,
  onAddProperty,
  onOpenPicker,
  onRegisterPropertyKeyRef,
  onRegisterPropertyPathRef,
  onRemoveProperty,
  onUpdateProperty,
  showCreateAutomationLink,
}: {
  readonly activeSample: IncomingWebhookSample | undefined;
  readonly activeSampleIndex: number;
  readonly eventName: string;
  readonly eventNameError: string | undefined;
  readonly eventNameId: string;
  readonly eventPropertyErrors:
    | Readonly<Record<string, EventPropertyRowError>>
    | undefined;
  readonly eventPropertyRows: readonly EventPropertyRow[];
  readonly hasSamples: boolean;
  readonly onAddProperty: () => void;
  readonly onOpenPicker: (
    trigger: HTMLElement | null,
    target: PickerTarget
  ) => void;
  readonly onRegisterPropertyKeyRef: (
    id: string,
    node: HTMLInputElement | null
  ) => void;
  readonly onRegisterPropertyPathRef: (
    id: string,
    node: HTMLInputElement | null
  ) => void;
  readonly onRemoveProperty: (id: string) => void;
  readonly onUpdateProperty: (
    id: string,
    patch: { readonly key?: string; readonly path?: string }
  ) => void;
  readonly showCreateAutomationLink: boolean;
}) => (
  <>
    {eventPropertyRows.map((row, index) => {
      const rowError = eventPropertyErrors?.[row.id];
      const keyError = rowError?.field === "key";
      const pathError = rowError?.field === "path";
      const rowErrorId = `${eventNameId}-ep-${row.id}-error`;

      return (
        <div
          className="grid grid-cols-1 gap-2 sm:grid-cols-[12rem_minmax(0,1fr)_auto] sm:items-start"
          key={row.id}
        >
          <div className="flex min-w-0 flex-col gap-1">
            <Input
              aria-describedby={keyError ? rowErrorId : undefined}
              aria-invalid={keyError ? true : undefined}
              aria-label={`Event property name ${index + 1}`}
              autoComplete="off"
              className={`w-full font-mono max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg ${keyError ? "!ring-kumo-danger" : ""}`}
              onChange={(event) =>
                onUpdateProperty(row.id, { key: event.target.value })
              }
              placeholder="monthly_kg"
              ref={(node) => onRegisterPropertyKeyRef(row.id, node)}
              spellCheck={false}
              value={row.key}
            />
            {keyError ? (
              <p
                className="text-sm text-kumo-danger"
                id={rowErrorId}
                role="alert"
              >
                {rowError.message}
              </p>
            ) : null}
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex items-stretch gap-2">
              <Input
                aria-describedby={pathError ? rowErrorId : undefined}
                aria-invalid={pathError ? true : undefined}
                aria-label={`Path for ${row.key || `event property ${index + 1}`}`}
                autoComplete="off"
                className={`min-w-0 flex-1 font-mono max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg ${pathError ? "!ring-kumo-danger" : ""}`}
                onChange={(event) =>
                  onUpdateProperty(row.id, { path: event.target.value })
                }
                placeholder="form_response.answers[4].number"
                ref={(node) => onRegisterPropertyPathRef(row.id, node)}
                spellCheck={false}
                value={row.path}
              />
              <Button
                className="shrink-0 max-sm:h-11 pointer-coarse:h-11"
                disabled={!hasSamples}
                onClick={(event) =>
                  onOpenPicker(event.currentTarget, {
                    currentPath: row.path,
                    label: row.key || `Event property ${index + 1}`,
                    onPick: (path) => onUpdateProperty(row.id, { path }),
                  })
                }
                type="button"
                variant="secondary"
              >
                Browse
              </Button>
            </div>
            {pathError ? (
              <p
                className="text-sm text-kumo-danger"
                id={rowErrorId}
                role="alert"
              >
                {rowError.message}
              </p>
            ) : (
              <PathPreviewLine
                path={row.path}
                sample={activeSample}
                sampleIndex={activeSampleIndex}
              />
            )}
          </div>
          <Button
            aria-label={`Remove ${row.key || `event property ${index + 1}`}`}
            className="size-9.5 shrink-0 justify-center justify-self-end px-0 max-sm:size-11.5 pointer-coarse:size-11.5"
            onClick={() => onRemoveProperty(row.id)}
            type="button"
            variant="ghost"
          >
            <XIcon aria-hidden="true" className="size-4" />
          </Button>
        </div>
      );
    })}

    <div className="flex flex-wrap items-center gap-2">
      <Button
        disabled={eventPropertyRows.length >= MAX_EVENT_PROPERTY_KEYS}
        onClick={onAddProperty}
        size="sm"
        type="button"
        variant="secondary"
      >
        <PlusIcon aria-hidden="true" className="size-4" />
        Add property
      </Button>
      {showCreateAutomationLink &&
      eventNameError === undefined &&
      validateIncomingWebhookEventName(eventName.trim()).ok ? (
        <LinkButton
          href={`/automations?event=${encodeURIComponent(eventName.trim())}`}
          size="sm"
          variant="secondary"
        >
          Create automation for this event
        </LinkButton>
      ) : null}
    </div>
  </>
);

const SourceInputRow = ({
  browseLabel,
  error,
  hasSamples,
  helper,
  inputId,
  inputPlaceholder,
  inputRef,
  label,
  onOpenPicker,
  onSourceChange,
  onValueChange,
  optional = false,
  source,
  sourceAriaLabel,
  value,
}: {
  readonly browseLabel?: string;
  readonly error: string | undefined;
  readonly hasSamples?: boolean;
  readonly helper: string;
  readonly inputId: string;
  readonly inputPlaceholder: string;
  readonly inputRef: React.RefObject<HTMLInputElement | null>;
  readonly label: string;
  readonly onOpenPicker?: (
    trigger: HTMLElement | null,
    target: PickerTarget
  ) => void;
  readonly onSourceChange: (source: IncomingWebhookValueSource) => void;
  readonly onValueChange: (value: string) => void;
  readonly optional?: boolean;
  readonly source: IncomingWebhookValueSource;
  readonly sourceAriaLabel: string;
  readonly value: string;
}) => {
  const errorId = `${inputId}-error`;
  const labelId = `${inputId}-label`;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline gap-1.5">
        <label
          className="text-sm font-medium text-kumo-strong"
          htmlFor={inputId}
          id={labelId}
        >
          {label}
        </label>
        {optional ? (
          <span className="text-sm text-kumo-subtle">(optional)</span>
        ) : null}
      </div>
      <div className="flex items-stretch gap-2">
        <div className="w-28 shrink-0">
          <LabeledSelect
            aria-label={sourceAriaLabel}
            className="w-full"
            items={VALUE_SOURCE_SELECT_ITEMS}
            onValueChange={(next) => {
              if (next === "body" || next === "header") {
                onSourceChange(next);
              }
            }}
            touchTall
            value={source}
          >
            <LabeledSelect.Option value="body">Body</LabeledSelect.Option>
            <LabeledSelect.Option value="header">Header</LabeledSelect.Option>
          </LabeledSelect>
        </div>
        <Input
          aria-describedby={error ? errorId : undefined}
          aria-invalid={error ? true : undefined}
          aria-labelledby={labelId}
          autoComplete="off"
          className={`min-w-0 flex-1 font-mono max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg ${error ? "!ring-kumo-danger" : ""}`}
          id={inputId}
          onChange={(event) => onValueChange(event.target.value)}
          placeholder={inputPlaceholder}
          ref={inputRef}
          spellCheck={false}
          value={value}
        />
        {source === "body" &&
        browseLabel !== undefined &&
        onOpenPicker !== undefined &&
        hasSamples ? (
          <Button
            className="shrink-0 max-sm:h-11 pointer-coarse:h-11"
            onClick={(event) =>
              onOpenPicker(event.currentTarget, {
                currentPath: value,
                label: browseLabel,
                onPick: onValueChange,
              })
            }
            type="button"
            variant="secondary"
          >
            Browse
          </Button>
        ) : null}
      </div>
      {error ? (
        <p className="text-sm text-kumo-danger" id={errorId} role="alert">
          {error}
        </p>
      ) : (
        <p className="text-sm text-kumo-subtle">{helper}</p>
      )}
    </div>
  );
};

const EventRoutingSection = ({
  activeSample,
  activeSampleIndex,
  deduplicationError,
  deduplicationRef,
  deduplicationSource,
  deduplicationValue,
  eventMode,
  eventName,
  eventNameError,
  eventNameRef,
  eventPropertyErrors,
  eventPropertyRows,
  eventRuleErrors,
  eventRuleRows,
  eventTypeError,
  eventTypeRef,
  eventTypeSource,
  eventTypeValue,
  hasSamples,
  onAddProperty,
  onAddRule,
  onDeduplicationSourceChange,
  onDeduplicationValueChange,
  onEventModeChange,
  onEventNameChange,
  onEventTypeSourceChange,
  onEventTypeValueChange,
  onOpenPicker,
  onRegisterPropertyKeyRef,
  onRegisterPropertyPathRef,
  onRegisterRuleIncomingRef,
  onRegisterRuleMailquiltRef,
  onRemoveProperty,
  onRemoveRule,
  onUpdateProperty,
  onUpdateRule,
}: {
  readonly activeSample: IncomingWebhookSample | undefined;
  readonly activeSampleIndex: number;
  readonly deduplicationError: string | undefined;
  readonly deduplicationRef: React.RefObject<HTMLInputElement | null>;
  readonly deduplicationSource: IncomingWebhookValueSource;
  readonly deduplicationValue: string;
  readonly eventMode: EventRoutingMode;
  readonly eventName: string;
  readonly eventNameError: string | undefined;
  readonly eventNameRef: React.RefObject<HTMLInputElement | null>;
  readonly eventPropertyErrors:
    | Readonly<Record<string, EventPropertyRowError>>
    | undefined;
  readonly eventPropertyRows: readonly EventPropertyRow[];
  readonly eventRuleErrors:
    | Readonly<Record<string, EventRuleRowError>>
    | undefined;
  readonly eventRuleRows: readonly EventRuleRow[];
  readonly eventTypeError: string | undefined;
  readonly eventTypeRef: React.RefObject<HTMLInputElement | null>;
  readonly eventTypeSource: IncomingWebhookValueSource;
  readonly eventTypeValue: string;
  readonly hasSamples: boolean;
  readonly onAddProperty: () => void;
  readonly onAddRule: () => void;
  readonly onDeduplicationSourceChange: (
    source: IncomingWebhookValueSource
  ) => void;
  readonly onDeduplicationValueChange: (value: string) => void;
  readonly onEventModeChange: (mode: EventRoutingMode) => void;
  readonly onEventNameChange: (value: string) => void;
  readonly onEventTypeSourceChange: (
    source: IncomingWebhookValueSource
  ) => void;
  readonly onEventTypeValueChange: (value: string) => void;
  readonly onOpenPicker: (
    trigger: HTMLElement | null,
    target: PickerTarget
  ) => void;
  readonly onRegisterPropertyKeyRef: (
    id: string,
    node: HTMLInputElement | null
  ) => void;
  readonly onRegisterPropertyPathRef: (
    id: string,
    node: HTMLInputElement | null
  ) => void;
  readonly onRegisterRuleIncomingRef: (
    id: string,
    node: HTMLInputElement | null
  ) => void;
  readonly onRegisterRuleMailquiltRef: (
    id: string,
    node: HTMLInputElement | null
  ) => void;
  readonly onRemoveProperty: (id: string) => void;
  readonly onRemoveRule: (id: string) => void;
  readonly onUpdateProperty: (
    id: string,
    patch: { readonly key?: string; readonly path?: string }
  ) => void;
  readonly onUpdateRule: (
    id: string,
    patch: {
      readonly incomingEvent?: string;
      readonly mailquiltEvent?: string;
    }
  ) => void;
}) => {
  const eventNameId = useId();
  const eventNameErrorId = `${eventNameId}-error`;
  const eventTypeId = useId();
  const dedupId = useId();

  return (
    <SettingsSection
      about="Map incoming events from JSON body paths or HTTP headers and deduplicate retries."
      title="Event routing"
    >
      <div className="-m-px w-fit max-w-[calc(100%+2px)] self-start p-px">
        <Tabs
          onValueChange={(next) => {
            if (next === "single" || next === "route") {
              onEventModeChange(next);
            }
          }}
          tabs={EVENT_MODE_TABS}
          value={eventMode}
        />
      </div>

      {eventMode === "single" ? (
        <>
          <div className="flex flex-col gap-1.5">
            <label
              className="text-sm font-medium text-kumo-strong"
              htmlFor={eventNameId}
              id={`${eventNameId}-label`}
            >
              Event name
            </label>
            <Input
              aria-describedby={eventNameError ? eventNameErrorId : undefined}
              aria-invalid={eventNameError ? true : undefined}
              aria-labelledby={`${eventNameId}-label`}
              autoComplete="off"
              className={`w-full font-mono max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg ${eventNameError ? "!ring-kumo-danger" : ""}`}
              id={eventNameId}
              onChange={(event) => onEventNameChange(event.target.value)}
              placeholder="subscription_created"
              ref={eventNameRef}
              spellCheck={false}
              value={eventName}
            />
            {eventNameError ? (
              <p
                className="text-sm text-kumo-danger"
                id={eventNameErrorId}
                role="alert"
              >
                {eventNameError}
              </p>
            ) : (
              <p className="text-sm text-kumo-subtle">
                Every verified delivery records this event name for triggering
                Automations.
              </p>
            )}
          </div>

          <SourceInputRow
            browseLabel="Deduplication ID"
            error={deduplicationError}
            hasSamples={hasSamples}
            helper="Read from a header like webhook-id or X-GitHub-Delivery, or a JSON body path."
            inputId={dedupId}
            inputPlaceholder={
              deduplicationSource === "header" ? "webhook-id" : "id"
            }
            inputRef={deduplicationRef}
            label="Deduplication ID"
            onOpenPicker={onOpenPicker}
            onSourceChange={onDeduplicationSourceChange}
            onValueChange={onDeduplicationValueChange}
            optional
            source={deduplicationSource}
            sourceAriaLabel="Deduplication ID source"
            value={deduplicationValue}
          />

          {eventName.trim().length > 0 ? (
            <EventPropertiesEditor
              activeSample={activeSample}
              activeSampleIndex={activeSampleIndex}
              eventName={eventName}
              eventNameError={eventNameError}
              eventNameId={eventNameId}
              eventPropertyErrors={eventPropertyErrors}
              eventPropertyRows={eventPropertyRows}
              hasSamples={hasSamples}
              onAddProperty={onAddProperty}
              onOpenPicker={onOpenPicker}
              onRegisterPropertyKeyRef={onRegisterPropertyKeyRef}
              onRegisterPropertyPathRef={onRegisterPropertyPathRef}
              onRemoveProperty={onRemoveProperty}
              onUpdateProperty={onUpdateProperty}
              showCreateAutomationLink
            />
          ) : null}
        </>
      ) : (
        <>
          <SourceInputRow
            browseLabel="Event type"
            error={eventTypeError}
            hasSamples={hasSamples}
            helper="Read from a JSON path or an HTTP header such as X-GitHub-Event."
            inputId={eventTypeId}
            inputPlaceholder={
              eventTypeSource === "header" ? "X-GitHub-Event" : "event_type"
            }
            inputRef={eventTypeRef}
            label="Event type"
            onOpenPicker={onOpenPicker}
            onSourceChange={onEventTypeSourceChange}
            onValueChange={onEventTypeValueChange}
            source={eventTypeSource}
            sourceAriaLabel="Event type source"
            value={eventTypeValue}
          />

          <SourceInputRow
            browseLabel="Deduplication ID"
            error={deduplicationError}
            hasSamples={hasSamples}
            helper="Read from a header like webhook-id or X-GitHub-Delivery, or a JSON body path."
            inputId={dedupId}
            inputPlaceholder={
              deduplicationSource === "header" ? "webhook-id" : "id"
            }
            inputRef={deduplicationRef}
            label="Deduplication ID"
            onOpenPicker={onOpenPicker}
            onSourceChange={onDeduplicationSourceChange}
            onValueChange={onDeduplicationValueChange}
            optional
            source={deduplicationSource}
            sourceAriaLabel="Deduplication ID source"
            value={deduplicationValue}
          />

          {eventRuleRows.length > 0 ? (
            <div className="overflow-hidden rounded-lg border border-kumo-line bg-kumo-base">
              <div className="hidden border-b border-kumo-hairline bg-kumo-elevated px-3 py-2 text-xs font-medium text-kumo-subtle sm:grid sm:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)_2.25rem] sm:gap-2">
                <span>Incoming event</span>
                <span>Mailquilt event</span>
                <span className="sr-only">Remove rule</span>
              </div>
              <div className="divide-y divide-kumo-hairline">
                {eventRuleRows.map((row, index) => {
                  const rowError = eventRuleErrors?.[row.id];
                  const incomingError = rowError?.field === "incomingEvent";
                  const mailquiltError = rowError?.field === "mailquiltEvent";
                  const rowErrorId = `${eventTypeId}-rule-${row.id}-error`;

                  return (
                    <div
                      className="flex items-center gap-2 px-3 py-2.5 sm:grid sm:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)_2.25rem] sm:items-start"
                      key={row.id}
                    >
                      <div className="flex min-w-0 flex-1 flex-col gap-2 sm:contents">
                        <div className="flex min-w-0 flex-col gap-1">
                          <span className="text-xs font-medium text-kumo-subtle sm:hidden">
                            Incoming event
                          </span>
                          <Input
                            aria-describedby={
                              incomingError ? rowErrorId : undefined
                            }
                            aria-invalid={incomingError ? true : undefined}
                            aria-label={`Incoming event ${index + 1}`}
                            autoComplete="off"
                            className={`w-full font-mono max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg ${incomingError ? "!ring-kumo-danger" : ""}`}
                            onChange={(event) =>
                              onUpdateRule(row.id, {
                                incomingEvent: event.target.value,
                              })
                            }
                            placeholder="invoice.payment_failed"
                            ref={(node) =>
                              onRegisterRuleIncomingRef(row.id, node)
                            }
                            spellCheck={false}
                            value={row.incomingEvent}
                          />
                          {incomingError ? (
                            <p
                              className="text-sm text-kumo-danger"
                              id={rowErrorId}
                              role="alert"
                            >
                              {rowError.message}
                            </p>
                          ) : null}
                        </div>

                        <div className="flex min-w-0 flex-col gap-1">
                          <span className="text-xs font-medium text-kumo-subtle sm:hidden">
                            Mailquilt event
                          </span>
                          <Input
                            aria-describedby={
                              mailquiltError ? rowErrorId : undefined
                            }
                            aria-invalid={mailquiltError ? true : undefined}
                            aria-label={`Mailquilt event ${index + 1}`}
                            autoComplete="off"
                            className={`w-full font-mono max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg ${mailquiltError ? "!ring-kumo-danger" : ""}`}
                            onChange={(event) =>
                              onUpdateRule(row.id, {
                                mailquiltEvent: event.target.value,
                              })
                            }
                            placeholder="payment_failed"
                            ref={(node) =>
                              onRegisterRuleMailquiltRef(row.id, node)
                            }
                            spellCheck={false}
                            value={row.mailquiltEvent}
                          />
                          {mailquiltError ? (
                            <p
                              className="text-sm text-kumo-danger"
                              id={rowErrorId}
                              role="alert"
                            >
                              {rowError.message}
                            </p>
                          ) : null}
                        </div>
                      </div>

                      <Button
                        aria-label={`Remove event rule ${row.incomingEvent || index + 1}`}
                        className="size-9.5 shrink-0 justify-center justify-self-end px-0 max-sm:size-11.5 pointer-coarse:size-11.5"
                        onClick={() => onRemoveRule(row.id)}
                        type="button"
                        variant="ghost"
                      >
                        <XIcon aria-hidden="true" className="size-4" />
                      </Button>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <p className="text-sm text-kumo-subtle">
              No routing rules yet. Add rules to map provider events to
              Mailquilt event names and ignore everything else, or leave empty
              to forward valid event names directly.
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              disabled={
                eventRuleRows.length >= MAX_INCOMING_WEBHOOK_EVENT_RULES
              }
              onClick={onAddRule}
              size="sm"
              type="button"
              variant="secondary"
            >
              <PlusIcon aria-hidden="true" className="size-4" />
              Add event rule
            </Button>
            <p className="text-sm text-kumo-subtle">
              Ready for lifecycle blueprints in{" "}
              <Link
                className="font-medium text-kumo-strong underline underline-offset-2 hover:text-kumo-default focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
                to="/automations"
              >
                Automations
              </Link>
              .
            </p>
          </div>

          <EventPropertiesEditor
            activeSample={activeSample}
            activeSampleIndex={activeSampleIndex}
            eventName=""
            eventNameError={undefined}
            eventNameId={eventTypeId}
            eventPropertyErrors={eventPropertyErrors}
            eventPropertyRows={eventPropertyRows}
            hasSamples={hasSamples}
            onAddProperty={onAddProperty}
            onOpenPicker={onOpenPicker}
            onRegisterPropertyKeyRef={onRegisterPropertyKeyRef}
            onRegisterPropertyPathRef={onRegisterPropertyPathRef}
            onRemoveProperty={onRemoveProperty}
            onUpdateProperty={onUpdateProperty}
            showCreateAutomationLink={false}
          />
        </>
      )}
    </SettingsSection>
  );
};

interface WebhookDraft {
  readonly authHeader: string;
  readonly authMode: IncomingWebhookAuthMode;
  readonly customFieldRows: readonly CustomFieldRow[];
  readonly deduplicationSource: IncomingWebhookValueSource;
  readonly deduplicationValue: string;
  readonly dynamicTagPath: string;
  readonly emailPath: string;
  readonly enabled: boolean;
  readonly eventMode: EventRoutingMode;
  readonly eventName: string;
  readonly eventPropertyRows: readonly EventPropertyRow[];
  readonly eventRuleRows: readonly EventRuleRow[];
  readonly eventTypeSource: IncomingWebhookValueSource;
  readonly eventTypeValue: string;
  readonly fallbackEmailPathsText: string;
  readonly listId: string;
  readonly name: string;
  readonly selectedTagIds: readonly TagId[];
}

const snapshotOfWebhook = (values: WebhookDraft) =>
  JSON.stringify({
    authHeader: values.authHeader,
    authMode: values.authMode,
    customFieldRows: values.customFieldRows.map((row) => [
      row.fieldKey,
      row.path,
    ]),
    deduplicationSource: values.deduplicationSource,
    deduplicationValue: values.deduplicationValue,
    dynamicTagPath: values.dynamicTagPath,
    emailPath: values.emailPath,
    enabled: values.enabled,
    eventMode: values.eventMode,
    eventName: values.eventName,
    eventPropertyRows: values.eventPropertyRows.map((row) => [
      row.key,
      row.path,
    ]),
    eventRuleRows: values.eventRuleRows.map((row) => [
      row.incomingEvent,
      row.mailquiltEvent,
    ]),
    eventTypeSource: values.eventTypeSource,
    eventTypeValue: values.eventTypeValue,
    fallbackEmailPathsText: values.fallbackEmailPathsText,
    listId: values.listId,
    name: values.name,
    selectedTagIds: values.selectedTagIds,
  });

const areWebhookDraftsEqual = (left: WebhookDraft, right: WebhookDraft) =>
  snapshotOfWebhook(left) === snapshotOfWebhook(right);

const sourceTargetValue = (
  target: IncomingWebhookDeduplication | IncomingWebhookEventRouting | null
) => {
  if (target === null) {
    return "";
  }

  return target.source === "header" ? target.header : target.path;
};

const draftFromWebhook = (webhook: IncomingWebhook) => {
  const routing = webhook.mapping.eventRouting;
  const dedup = webhook.mapping.deduplication;

  const propertySource =
    routing === null
      ? (webhook.mapping.event?.properties ?? {})
      : routing.properties;

  return {
    authHeader: webhook.authHeader ?? "",
    authMode: webhook.authMode,
    customFieldRows: Object.entries(webhook.mapping.customFields).map(
      ([fieldKey, path], idx) => ({
        fieldKey,
        id: `cf-${idx}-${fieldKey}`,
        path,
      })
    ),
    deduplicationSource: dedup?.source ?? "header",
    deduplicationValue: sourceTargetValue(dedup),
    dynamicTagPath: webhook.mapping.dynamicTagPath ?? "",
    emailPath: webhook.mapping.emailPath ?? "",
    enabled: webhook.enabled,
    eventMode: routing === null ? "single" : "route",
    eventName: webhook.mapping.event?.name ?? "",
    eventPropertyRows: Object.entries(propertySource).map(
      ([key, path], idx) => ({
        id: `ep-${idx}-${key}`,
        key,
        path,
      })
    ),
    eventRuleRows: (routing?.rules ?? []).map((rule, idx) => ({
      id: `er-${idx}-${rule.incomingEvent}`,
      incomingEvent: rule.incomingEvent,
      mailquiltEvent: rule.mailquiltEvent,
    })),
    eventTypeSource: routing?.source ?? "body",
    eventTypeValue: sourceTargetValue(routing),
    fallbackEmailPathsText: webhook.mapping.fallbackEmailPaths.join(", "),
    listId: webhook.mapping.listId ?? NO_LIST_VALUE,
    name: webhook.name,
    selectedTagIds: webhook.mapping.tagIds,
  } satisfies WebhookDraft;
};

const WebhookEditorForm = ({
  contactFields,
  lists,
  organization,
  samples,
  samplesFetching,
  tags,
  webhook,
  onRefreshSamples,
}: {
  readonly contactFields: readonly ContactField[];
  readonly lists: readonly List[];
  readonly onRefreshSamples: () => void;
  readonly organization: Organization;
  readonly samples: readonly IncomingWebhookSample[];
  readonly samplesFetching: boolean;
  readonly tags: readonly Tag[];
  readonly webhook: IncomingWebhook;
}) => {
  const navigate = useNavigate();
  const toasts = useConfirmationToast();
  const updateWebhook = useUpdateIncomingWebhook(organization.id);
  const formId = useId();

  const rotateDialog = useDialog();
  const pickerDialog = useDialog();

  const rotateButtonRef = useRef<HTMLButtonElement>(null);
  const pickerTriggerRef = useRef<HTMLElement | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const authHeaderRef = useRef<HTMLInputElement>(null);
  const emailPathRef = useRef<HTMLInputElement>(null);
  const fallbackEmailPathsRef = useRef<HTMLInputElement>(null);
  const dynamicTagPathRef = useRef<HTMLInputElement>(null);
  const eventNameRef = useRef<HTMLInputElement>(null);
  const eventTypeRef = useRef<HTMLInputElement>(null);
  const deduplicationRef = useRef<HTMLInputElement>(null);
  const customFieldPathRefs = useRef(new Map<string, HTMLInputElement>());
  const customFieldTriggerRefs = useRef(new Map<string, HTMLButtonElement>());
  const eventPropertyKeyRefs = useRef(new Map<string, HTMLInputElement>());
  const eventPropertyPathRefs = useRef(new Map<string, HTMLInputElement>());
  const eventRuleIncomingRefs = useRef(new Map<string, HTMLInputElement>());
  const eventRuleMailquiltRefs = useRef(new Map<string, HTMLInputElement>());

  const sourceDraft = useMemo(() => draftFromWebhook(webhook), [webhook]);

  const { draft, isDirty, markSaved, setDraft } = useSyncedDraft<WebhookDraft>(
    sourceDraft,
    {
      isEqual: areWebhookDraftsEqual,
      resetKey: webhook.id,
    }
  );

  const {
    authHeader,
    authMode,
    customFieldRows,
    deduplicationSource,
    deduplicationValue,
    dynamicTagPath,
    emailPath,
    enabled,
    eventMode,
    eventName,
    eventPropertyRows,
    eventRuleRows,
    eventTypeSource,
    eventTypeValue,
    fallbackEmailPathsText,
    listId,
    name,
    selectedTagIds,
  } = draft;

  const updateDraft = (patch: Partial<WebhookDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
  };

  const guard = useUnsavedChangesGuard(isDirty);

  const [selectedSampleId, setSelectedSampleId] = useState<string>(
    samples[0]?.id ?? ""
  );

  const [sampleViewerOpen, setSampleViewerOpen] = useState(true);
  const [pickerTarget, setPickerTarget] = useState<PickerTarget | null>(null);
  const [errors, setErrors] = useState<Readonly<WebhookFormErrors>>({});

  const nextRowCounterRef = useRef(100);

  const nextRowId = (prefix: string) => {
    nextRowCounterRef.current += 1;

    return `${prefix}-${nextRowCounterRef.current}`;
  };

  const activeSampleIndex = useMemo(() => {
    const found = samples.findIndex((sample) => sample.id === selectedSampleId);

    return found === -1 ? 0 : found;
  }, [samples, selectedSampleId]);

  const activeSample = samples[activeSampleIndex];

  const sampleEntries = useMemo(
    () => (activeSample ? extractJsonPathEntries(activeSample.payload) : []),
    [activeSample]
  );

  const sampleSelectItems = useMemo(
    () =>
      Object.fromEntries(
        samples.map((sample, index) => [
          sample.id,
          `Sample ${index + 1}, ${formatWebhookDateTime(sample.receivedAt)} (${formatPayloadBytes(sample.sizeBytes)})`,
        ])
      ),
    [samples]
  );

  const mappedPathLabels = useMemo(() => {
    const map = new Map<string, string>();

    if (emailPath.trim() !== "") {
      map.set(emailPath.trim(), "Contact email");
    }

    for (const part of fallbackEmailPathsText.split(",")) {
      const trimmed = part.trim();

      if (trimmed !== "" && !map.has(trimmed)) {
        map.set(trimmed, "Fallback email");
      }
    }

    if (
      eventMode === "route" &&
      eventTypeSource === "body" &&
      eventTypeValue.trim() !== ""
    ) {
      map.set(eventTypeValue.trim(), "Event type");
    }

    if (deduplicationSource === "body" && deduplicationValue.trim() !== "") {
      map.set(deduplicationValue.trim(), "Deduplication ID");
    }

    for (const row of customFieldRows) {
      if (row.path.trim() !== "" && row.fieldKey !== "") {
        map.set(row.path.trim(), row.fieldKey);
      }
    }

    if (dynamicTagPath.trim() !== "") {
      map.set(dynamicTagPath.trim(), "Dynamic tag");
    }

    for (const row of eventPropertyRows) {
      if (row.path.trim() !== "" && row.key.trim() !== "") {
        map.set(row.path.trim(), row.key.trim());
      }
    }

    return map;
  }, [
    customFieldRows,
    deduplicationSource,
    deduplicationValue,
    dynamicTagPath,
    emailPath,
    eventMode,
    eventPropertyRows,
    eventTypeSource,
    eventTypeValue,
    fallbackEmailPathsText,
  ]);

  const tagsById = useMemo(
    () => new Map(tags.map((tag) => [tag.id, tag])),
    [tags]
  );

  const availableTags = useMemo(
    () => tags.filter((tag) => !selectedTagIds.includes(tag.id)),
    [selectedTagIds, tags]
  );

  const openPathPicker = (
    trigger: HTMLElement | null,
    target: PickerTarget
  ) => {
    pickerTriggerRef.current = trigger;
    setPickerTarget(target);
    pickerDialog.setOpen(true);
  };

  const handleToggleCaptureMode = () => {
    if (updateWebhook.isPending) {
      return;
    }

    updateWebhook.mutate(
      { captureMode: !webhook.captureMode, webhookId: webhook.id },
      {
        onSuccess: (updated) => {
          toasts.add({
            title: updated.captureMode
              ? "Listening for next payload"
              : "Paused sample capture",
          });
        },
      }
    );
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();

    if (updateWebhook.isPending) {
      return;
    }

    const result = validateWebhookSubmission({
      authHeader,
      authMode,
      customFieldRows,
      deduplicationSource,
      deduplicationValue,
      dynamicTagPath,
      emailPath,
      enabled,
      eventMode,
      eventName,
      eventPropertyRows,
      eventRuleRows,
      eventTypeSource,
      eventTypeValue,
      fallbackEmailPathsText,
      listId,
      lists,
      name,
      selectedTagIds,
    });

    if (!result.ok) {
      setErrors(result.errors);
      focusFirstInvalidField(result.errors, {
        authHeader: authHeaderRef.current,
        customFieldPaths: customFieldPathRefs.current,
        customFieldRows,
        customFieldTriggers: customFieldTriggerRefs.current,
        deduplicationInput: deduplicationRef.current,
        dynamicTagPath: dynamicTagPathRef.current,
        emailPath: emailPathRef.current,
        eventName: eventNameRef.current,
        eventPropertyKeys: eventPropertyKeyRefs.current,
        eventPropertyPaths: eventPropertyPathRefs.current,
        eventPropertyRows,
        eventRuleIncoming: eventRuleIncomingRefs.current,
        eventRuleMailquilt: eventRuleMailquiltRefs.current,
        eventRuleRows,
        eventTypeInput: eventTypeRef.current,
        fallbackEmailPaths: fallbackEmailPathsRef.current,
        name: nameRef.current,
      });

      return;
    }

    setErrors({});
    updateWebhook.mutate(
      { ...result.payload, webhookId: webhook.id },
      {
        onSuccess: (updated) => {
          markSaved(draftFromWebhook(updated));
          toasts.add({ title: "Saved incoming webhook" });
        },
      }
    );
  };

  const totalErrorCount = countErrors(errors);
  const canEnable = emailPath.trim().length > 0;

  const isTogglingCapture =
    updateWebhook.isPending &&
    updateWebhook.variables.captureMode !== undefined;

  const isSavingForm = updateWebhook.isPending && !isTogglingCapture;

  let captureBusyLabel: string | undefined;

  if (isTogglingCapture) {
    captureBusyLabel = webhook.captureMode ? "Stopping…" : "Listening…";
  }

  return (
    <>
      <PageHeader
        crumbs={[
          { href: "/settings", label: "Settings" },
          {
            href: "/settings?tab=incoming-webhooks",
            label: "Incoming webhooks",
          },
        ]}
        description={
          <>
            Configure signature verification and map JSON paths from captured
            requests.{" "}
            <a
              className="inline-flex min-h-6 items-center gap-1 font-medium text-kumo-strong underline underline-offset-2 hover:text-kumo-default focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-focus"
              href="https://mailquilt.com/docs/guides/events-and-incoming-webhooks"
              rel="noopener noreferrer"
              target="_blank"
            >
              Read the guide
              <ArrowSquareOutIcon
                aria-hidden="true"
                className="size-3.5 shrink-0"
              />
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </>
        }
        title={webhook.name}
      />

      <form id={formId} noValidate onSubmit={handleSubmit}>
        {updateWebhook.isError ? (
          <div className="mb-5">
            <Banner
              icon={<WarningCircleIcon />}
              role="alert"
              title={incomingWebhookErrorMessage(
                updateWebhook.error,
                "Mailquilt couldn’t save this incoming webhook. Check your connection, then try again."
              )}
              variant="error"
            />
          </div>
        ) : null}

        <ConnectionSection
          authHeader={authHeader}
          authHeaderError={errors.authHeader}
          authHeaderRef={authHeaderRef}
          authMode={authMode}
          canEnable={canEnable}
          enabled={enabled}
          endpointUrl={webhook.endpointUrl}
          name={name}
          nameError={errors.name}
          nameRef={nameRef}
          onAuthHeaderChange={(value) => {
            updateDraft({ authHeader: value });

            if (errors.authHeader) {
              setErrors((prev) => ({ ...prev, authHeader: undefined }));
            }
          }}
          onAuthModeChange={(nextMode) => {
            updateDraft({ authMode: nextMode });

            if (
              !supportsCustomAuthHeader(nextMode) &&
              errors.authHeader !== undefined
            ) {
              setErrors((prev) => ({ ...prev, authHeader: undefined }));
            }
          }}
          onEnabledChange={(nextEnabled) =>
            updateDraft({ enabled: nextEnabled })
          }
          onNameChange={(value) => {
            updateDraft({ name: value });

            if (errors.name) {
              setErrors((prev) => ({ ...prev, name: undefined }));
            }
          }}
          onRotateClick={() => rotateDialog.setOpen(true)}
          onUrlCopied={() => {
            toasts.add({ title: "Copied endpoint URL" });
          }}
          onUrlCopyFailed={() => {
            toasts.add({
              description: "Copy the endpoint URL by hand instead.",
              title: "Couldn’t reach the clipboard",
              tone: "warning",
            });
          }}
          rotateButtonRef={rotateButtonRef}
        />

        <EventRoutingSection
          activeSample={activeSample}
          activeSampleIndex={activeSampleIndex}
          deduplicationError={errors.deduplication}
          deduplicationRef={deduplicationRef}
          deduplicationSource={deduplicationSource}
          deduplicationValue={deduplicationValue}
          eventMode={eventMode}
          eventName={eventName}
          eventNameError={errors.eventName}
          eventNameRef={eventNameRef}
          eventPropertyErrors={errors.eventProperties}
          eventPropertyRows={eventPropertyRows}
          eventRuleErrors={errors.eventRules}
          eventRuleRows={eventRuleRows}
          eventTypeError={errors.eventType}
          eventTypeRef={eventTypeRef}
          eventTypeSource={eventTypeSource}
          eventTypeValue={eventTypeValue}
          hasSamples={samples.length > 0}
          onAddProperty={() =>
            setDraft((current) => ({
              ...current,
              eventPropertyRows: [
                ...current.eventPropertyRows,
                { id: nextRowId("ep"), key: "", path: "" },
              ],
            }))
          }
          onAddRule={() =>
            setDraft((current) => ({
              ...current,
              eventRuleRows: [
                ...current.eventRuleRows,
                {
                  id: nextRowId("er"),
                  incomingEvent: "",
                  mailquiltEvent: "",
                },
              ],
            }))
          }
          onDeduplicationSourceChange={(nextSource) => {
            updateDraft({ deduplicationSource: nextSource });

            if (errors.deduplication !== undefined) {
              setErrors((prev) => ({ ...prev, deduplication: undefined }));
            }
          }}
          onDeduplicationValueChange={(value) => {
            updateDraft({ deduplicationValue: value });

            if (errors.deduplication !== undefined) {
              setErrors((prev) => ({ ...prev, deduplication: undefined }));
            }
          }}
          onEventModeChange={(nextMode) => {
            updateDraft({ eventMode: nextMode });
            setErrors((prev) => ({
              ...prev,
              eventName: undefined,
              eventRules: undefined,
              eventType: undefined,
            }));
          }}
          onEventNameChange={(value) => {
            updateDraft({ eventName: value });

            if (
              errors.eventName !== undefined ||
              (value.trim() === "" && errors.eventProperties !== undefined)
            ) {
              setErrors((prev) => ({
                ...prev,
                eventName: undefined,
                eventProperties:
                  value.trim() === "" ? undefined : prev.eventProperties,
              }));
            }
          }}
          onEventTypeSourceChange={(nextSource) => {
            updateDraft({ eventTypeSource: nextSource });

            if (errors.eventType !== undefined) {
              setErrors((prev) => ({ ...prev, eventType: undefined }));
            }
          }}
          onEventTypeValueChange={(value) => {
            updateDraft({ eventTypeValue: value });

            if (errors.eventType !== undefined) {
              setErrors((prev) => ({ ...prev, eventType: undefined }));
            }
          }}
          onOpenPicker={openPathPicker}
          onRegisterPropertyKeyRef={(id, node) =>
            registerMapRef(eventPropertyKeyRefs.current, id, node)
          }
          onRegisterPropertyPathRef={(id, node) =>
            registerMapRef(eventPropertyPathRefs.current, id, node)
          }
          onRegisterRuleIncomingRef={(id, node) =>
            registerMapRef(eventRuleIncomingRefs.current, id, node)
          }
          onRegisterRuleMailquiltRef={(id, node) =>
            registerMapRef(eventRuleMailquiltRefs.current, id, node)
          }
          onRemoveProperty={(id) => {
            setDraft((current) => ({
              ...current,
              eventPropertyRows: current.eventPropertyRows.filter(
                (item) => item.id !== id
              ),
            }));
            setErrors((prev) => ({
              ...prev,
              eventProperties: omitRowError(prev.eventProperties, id),
            }));
          }}
          onRemoveRule={(id) => {
            setDraft((current) => ({
              ...current,
              eventRuleRows: current.eventRuleRows.filter(
                (item) => item.id !== id
              ),
            }));
            setErrors((prev) => ({
              ...prev,
              eventRules: omitRowError(prev.eventRules, id),
            }));
          }}
          onUpdateProperty={(id, patch) => {
            setDraft((current) => ({
              ...current,
              eventPropertyRows: current.eventPropertyRows.map((item) =>
                item.id === id ? { ...item, ...patch } : item
              ),
            }));
            setErrors((prev) => ({
              ...prev,
              eventProperties: omitRowError(prev.eventProperties, id),
            }));
          }}
          onUpdateRule={(id, patch) => {
            setDraft((current) => ({
              ...current,
              eventRuleRows: current.eventRuleRows.map((item) =>
                item.id === id ? { ...item, ...patch } : item
              ),
            }));
            setErrors((prev) => ({
              ...prev,
              eventRules: omitRowError(prev.eventRules, id),
            }));
          }}
        />

        <ContactFieldsSection
          activeSample={activeSample}
          activeSampleIndex={activeSampleIndex}
          contactFields={contactFields}
          customFieldErrors={errors.customFields}
          customFieldRows={customFieldRows}
          emailPath={emailPath}
          emailPathError={errors.emailPath}
          emailPathRef={emailPathRef}
          fallbackEmailPathsError={errors.fallbackEmailPaths}
          fallbackEmailPathsRef={fallbackEmailPathsRef}
          fallbackEmailPathsText={fallbackEmailPathsText}
          hasSamples={samples.length > 0}
          onAddCustomField={() => {
            const used = new Set(customFieldRows.map((row) => row.fieldKey));

            const nextField = contactFields.find(
              (field) => !used.has(field.key)
            );

            if (nextField === undefined) {
              return;
            }

            setDraft((current) => ({
              ...current,
              customFieldRows: [
                ...current.customFieldRows,
                {
                  fieldKey: nextField.key,
                  id: nextRowId("cf"),
                  path: "",
                },
              ],
            }));
          }}
          onEmailPathChange={(value) => {
            setDraft((current) => ({
              ...current,
              emailPath: value,
            }));

            if (errors.emailPath) {
              setErrors((prev) => ({ ...prev, emailPath: undefined }));
            }
          }}
          onFallbackEmailPathsChange={(value) => {
            updateDraft({ fallbackEmailPathsText: value });

            if (errors.fallbackEmailPaths !== undefined) {
              setErrors((prev) => ({ ...prev, fallbackEmailPaths: undefined }));
            }
          }}
          onOpenPicker={openPathPicker}
          onRegisterCustomFieldPathRef={(id, node) =>
            registerMapRef(customFieldPathRefs.current, id, node)
          }
          onRegisterCustomFieldTriggerRef={(id, node) =>
            registerMapRef(customFieldTriggerRefs.current, id, node)
          }
          onRemoveCustomField={(id) => {
            setDraft((current) => ({
              ...current,
              customFieldRows: current.customFieldRows.filter(
                (item) => item.id !== id
              ),
            }));
            setErrors((prev) => ({
              ...prev,
              customFields: omitRowError(prev.customFields, id),
            }));
          }}
          onUpdateCustomField={(id, patch) => {
            setDraft((current) => ({
              ...current,
              customFieldRows: current.customFieldRows.map((item) =>
                item.id === id ? { ...item, ...patch } : item
              ),
            }));
            setErrors((prev) => ({
              ...prev,
              customFields: omitRowError(prev.customFields, id),
            }));
          }}
        />

        <ListAndTagsSection
          activeSample={activeSample}
          activeSampleIndex={activeSampleIndex}
          availableTags={availableTags}
          dynamicTagPath={dynamicTagPath}
          dynamicTagPathError={errors.dynamicTagPath}
          dynamicTagPathRef={dynamicTagPathRef}
          hasSamples={samples.length > 0}
          listId={listId}
          lists={lists}
          onAddTag={(tagId) =>
            setDraft((current) => ({
              ...current,
              selectedTagIds: [...current.selectedTagIds, tagId],
            }))
          }
          onDynamicTagPathChange={(value) => {
            updateDraft({ dynamicTagPath: value });

            if (errors.dynamicTagPath) {
              setErrors((prev) => ({ ...prev, dynamicTagPath: undefined }));
            }
          }}
          onListIdChange={(nextListId) => updateDraft({ listId: nextListId })}
          onOpenPicker={openPathPicker}
          onRemoveTag={(tagId) =>
            setDraft((current) => ({
              ...current,
              selectedTagIds: current.selectedTagIds.filter(
                (id) => id !== tagId
              ),
            }))
          }
          selectedTagIds={selectedTagIds}
          tagsById={tagsById}
          totalTagCount={tags.length}
        />

        <SettingsSection
          about="Recent signed requests are kept for 24 hours (up to 5 samples) so you can inspect keys and preview extracted values."
          footer={
            <>
              {totalErrorCount > 0 ? (
                <p className="mr-auto text-sm text-kumo-danger">
                  Fix {totalErrorCount}{" "}
                  {totalErrorCount === 1 ? "field" : "fields"} to save changes.
                </p>
              ) : null}
              <Button
                onClick={() => {
                  void navigate({
                    search: { tab: "incoming-webhooks" },
                    to: "/settings",
                  });
                }}
                type="button"
                variant="secondary"
              >
                Cancel
              </Button>
              <BusyButton
                busy={isSavingForm}
                busyLabel="Saving…"
                type="submit"
                variant="primary"
              >
                Save changes
              </BusyButton>
            </>
          }
          title="Sample payload"
        >
          <div className="overflow-hidden rounded-xl border border-kumo-line bg-kumo-elevated">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-kumo-hairline bg-kumo-recessed px-3.5 py-2.5">
              <span className="text-sm font-semibold text-kumo-strong">
                Captured samples ({samples.length})
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <BusyButton
                  busy={isTogglingCapture || isSavingForm}
                  busyLabel={captureBusyLabel}
                  onClick={handleToggleCaptureMode}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  {webhook.captureMode
                    ? "Stop listening"
                    : "Listen for next payload"}
                </BusyButton>
                <BusyButton
                  busy={samplesFetching}
                  busyLabel="Checking…"
                  onClick={onRefreshSamples}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Refresh
                </BusyButton>
                <Button
                  aria-expanded={sampleViewerOpen}
                  className="h-7"
                  onClick={() => setSampleViewerOpen((prev) => !prev)}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  {sampleViewerOpen ? "Hide" : "Show"}
                </Button>
              </div>
            </div>

            {sampleViewerOpen ? (
              <SampleViewerBody
                activeSample={activeSample}
                authMode={authMode}
                mappedPathLabels={mappedPathLabels}
                onRefreshSamples={onRefreshSamples}
                onSelectSample={setSelectedSampleId}
                sampleEntries={sampleEntries}
                sampleSelectItems={sampleSelectItems}
                samples={samples}
                samplesFetching={samplesFetching}
              />
            ) : null}
          </div>
        </SettingsSection>
      </form>

      <RotateSecretDialog
        finalFocus={rotateButtonRef}
        key={rotateDialog.key}
        onExited={rotateDialog.handleExited}
        onOpenChange={rotateDialog.handleOpenChange}
        open={rotateDialog.open}
        organization={organization}
        webhook={webhook}
      />

      <JsonPathPickerDialog
        entries={sampleEntries}
        finalFocus={pickerTriggerRef}
        key={pickerDialog.key}
        onExited={() => {
          setPickerTarget(null);
          pickerDialog.handleExited();
        }}
        onOpenChange={pickerDialog.handleOpenChange}
        open={pickerDialog.open}
        sampleIndex={activeSampleIndex}
        target={pickerTarget}
      />

      <UnsavedChangesDialog guard={guard} />
    </>
  );
};

const DELIVERY_OUTCOME_LABELS: Record<IncomingWebhookDeliveryOutcome, string> =
  {
    auth_failed: "Auth failed",
    captured: "Captured",
    duplicate: "Duplicate",
    ignored: "Ignored",
    invalid_json: "Invalid JSON",
    processed: "Processed",
    skipped: "Skipped",
  };

const DELIVERY_OUTCOME_TONES: Record<
  IncomingWebhookDeliveryOutcome,
  QuiltStatusTone
> = {
  auth_failed: "danger",
  captured: "slot",
  duplicate: "grey",
  ignored: "grey",
  invalid_json: "danger",
  processed: "ok",
  skipped: "grey",
};

const isErrorOutcome = (outcome: IncomingWebhookDeliveryOutcome) =>
  outcome === "auth_failed" || outcome === "invalid_json";

const LONG_DELIVERY_DETAIL_THRESHOLD = 140;

const ClampedDeliveryDetail = ({
  text,
  tone,
}: {
  readonly text: string;
  readonly tone: "danger" | "subtle";
}) => {
  const [expanded, setExpanded] = useState(false);
  const contentId = useId();

  const isLong =
    text.length > LONG_DELIVERY_DETAIL_THRESHOLD || text.includes("\n");

  const colorClass =
    tone === "danger" ? "text-kumo-danger" : "text-kumo-subtle";

  if (!isLong) {
    return <p className={`text-xs wrap-anywhere ${colorClass}`}>{text}</p>;
  }

  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <p
        className={`w-full text-xs wrap-anywhere ${colorClass} ${
          expanded
            ? "max-h-40 overflow-y-auto overscroll-contain rounded border border-kumo-hairline bg-kumo-recessed px-2 py-1.5 whitespace-pre-wrap"
            : "line-clamp-2"
        }`}
        id={contentId}
        title={expanded ? undefined : text}
      >
        {text}
      </p>
      <button
        aria-controls={contentId}
        aria-expanded={expanded}
        className="inline-flex min-h-6 cursor-pointer items-center text-xs font-medium text-kumo-subtle underline decoration-kumo-line underline-offset-2 hover:text-kumo-strong focus-visible:rounded focus-visible:outline-2 focus-visible:outline-kumo-focus"
        onClick={() => setExpanded((current) => !current)}
        type="button"
      >
        {expanded ? "Hide details" : "Show full details"}
      </button>
    </div>
  );
};

const RecentDeliveriesSection = ({
  deliveries,
  fetching,
  isError,
  isPending,
  onRefresh,
  polling,
}: {
  readonly deliveries: readonly IncomingWebhookDelivery[] | undefined;
  readonly fetching: boolean;
  readonly isError: boolean;
  readonly isPending: boolean;
  readonly onRefresh: () => void;
  readonly polling: boolean;
}) => {
  let body: React.ReactNode;

  if (isError) {
    body = (
      <LayerCard className="px-4 py-3">
        <LoadFailed
          onRetry={onRefresh}
          retrying={fetching}
          title="Recent deliveries didn’t load"
        />
      </LayerCard>
    );
  } else if (isPending || deliveries === undefined) {
    body = (
      <LayerCard className="flex flex-col items-center justify-center py-8">
        <PatchLoader />
        <span className="sr-only">Loading recent deliveries</span>
      </LayerCard>
    );
  } else if (deliveries.length === 0) {
    body = (
      <LayerCard>
        <EmptyState
          description="Webhook requests appear here once your provider posts to this endpoint."
          title="No delivery attempts recorded yet"
        />
      </LayerCard>
    );
  } else {
    body = (
      <>
        <LayerCard className="hidden overflow-x-auto sm:block">
          <Table aria-label="Recent webhook deliveries">
            <Table.Header>
              <Table.Row>
                <Table.Head>Outcome</Table.Head>
                <Table.Head>Detail</Table.Head>
                <Table.Head className="text-right">Received</Table.Head>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {deliveries.map((entry) => (
                <Table.Row key={entry.id}>
                  <Table.Cell className="whitespace-nowrap">
                    <div className="flex items-center gap-1.5 text-sm">
                      <QuiltStatusBlock
                        tone={DELIVERY_OUTCOME_TONES[entry.outcome]}
                      />
                      <span className="text-kumo-strong">
                        {DELIVERY_OUTCOME_LABELS[entry.outcome]}
                      </span>
                      <SquareChip className="mq-inline-mono">
                        {entry.httpStatus}
                      </SquareChip>
                    </div>
                  </Table.Cell>
                  <Table.Cell className="min-w-0">
                    <ClampedDeliveryDetail
                      text={entry.detail}
                      tone={isErrorOutcome(entry.outcome) ? "danger" : "subtle"}
                    />
                  </Table.Cell>
                  <Table.Cell className="text-right whitespace-nowrap text-kumo-subtle tabular-nums">
                    <time dateTime={DateTime.formatIso(entry.receivedAt)}>
                      {formatWebhookDateTime(entry.receivedAt)}
                    </time>
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
        </LayerCard>

        <LayerCard className="overflow-hidden sm:hidden">
          <div className="divide-y divide-kumo-hairline">
            {deliveries.map((entry) => (
              <div
                className="flex min-w-0 flex-col gap-2 px-4 py-3.5"
                key={entry.id}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-sm">
                    <QuiltStatusBlock
                      tone={DELIVERY_OUTCOME_TONES[entry.outcome]}
                    />
                    <span className="font-medium text-kumo-strong">
                      {DELIVERY_OUTCOME_LABELS[entry.outcome]}
                    </span>
                    <SquareChip className="mq-inline-mono">
                      {entry.httpStatus}
                    </SquareChip>
                  </div>
                  <time
                    className="text-xs whitespace-nowrap text-kumo-subtle tabular-nums"
                    dateTime={DateTime.formatIso(entry.receivedAt)}
                  >
                    {formatWebhookDateTime(entry.receivedAt)}
                  </time>
                </div>
                <ClampedDeliveryDetail
                  text={entry.detail}
                  tone={isErrorOutcome(entry.outcome) ? "danger" : "subtle"}
                />
              </div>
            ))}
          </div>
        </LayerCard>
      </>
    );
  }

  return (
    <SettingsSection
      about="Shows the last 20 webhook requests with outcome and HTTP status. Secrets, signatures, and raw payload bodies are never stored."
      title="Recent deliveries"
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {polling ? (
            <span className="text-xs text-kumo-subtle">
              Auto-refreshing every 3s
            </span>
          ) : null}
          <BusyButton
            busy={fetching}
            busyLabel="Refreshing…"
            className="ml-auto h-8 max-sm:h-11 max-sm:w-full max-sm:justify-center max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
            onClick={onRefresh}
            size="sm"
            type="button"
            variant="secondary"
          >
            Refresh
          </BusyButton>
        </div>
        {body}
      </div>
    </SettingsSection>
  );
};

/**
 * Dedicated `/settings/webhooks/$webhookId` page following Direction B
 * (`SettingsSection` flow inside `.mq-capped`).
 */
export const IncomingWebhookDetailPage = ({
  organization,
  webhookId,
}: {
  readonly organization: Organization;
  readonly webhookId: IncomingWebhookId;
}) => {
  const canManage = hasRole(organization.role, "admin");
  const navigate = useNavigate();

  const webhookQuery = useIncomingWebhook(
    organization.id,
    webhookId,
    canManage
  );

  const webhookLoaded =
    canManage && webhookQuery.data !== null && webhookQuery.data !== undefined;

  const isCapturing = webhookQuery.data?.captureMode === true;

  const samplesQuery = useIncomingWebhookSamples(
    organization.id,
    webhookId,
    webhookLoaded,
    isCapturing
  );

  const deliveriesQuery = useIncomingWebhookDeliveries(
    organization.id,
    webhookId,
    webhookLoaded,
    isCapturing
  );

  const listsQuery = useLists(organization.id, { enabled: canManage });
  const tagsQuery = useTags(organization.id, { enabled: canManage });
  const fieldsQuery = useContactFields(organization.id, { enabled: canManage });

  const notAllowed =
    !canManage || isApiErrorTag(webhookQuery.error, "InsufficientRole");

  if (notAllowed) {
    return (
      <PageFrame>
        <div className="mq-capped">
          <PageHeader
            crumbs={[
              { href: "/settings", label: "Settings" },
              {
                href: "/settings?tab=incoming-webhooks",
                label: "Incoming webhooks",
              },
            ]}
            description="Only organization owners and admins can configure incoming webhooks."
            title="Incoming webhook"
          />
          <EmptyState
            description="Ask an organization owner or admin to configure incoming webhooks."
            icon="slot"
            title="Incoming webhooks are restricted"
          />
        </div>
      </PageFrame>
    );
  }

  if (loadingFirstTime(webhookQuery)) {
    return <PageAreaLoading label="Loading incoming webhook" />;
  }

  if (failedWithoutRealData(webhookQuery) || webhookQuery.data === undefined) {
    return (
      <PageFrame>
        <div className="mq-capped">
          <PageHeader
            crumbs={[
              { href: "/settings", label: "Settings" },
              {
                href: "/settings?tab=incoming-webhooks",
                label: "Incoming webhooks",
              },
            ]}
            description="Configure signature verification and map JSON paths from captured requests."
            title="Incoming webhook"
          />
          <LoadFailed
            onRetry={() => {
              void webhookQuery.refetch();
            }}
            retrying={webhookQuery.isFetching}
            title="Incoming webhook didn’t load"
          />
        </div>
      </PageFrame>
    );
  }

  const webhook = webhookQuery.data;

  if (webhook === null) {
    return (
      <PageFrame>
        <div className="mq-capped">
          <PageHeader
            crumbs={[
              { href: "/settings", label: "Settings" },
              {
                href: "/settings?tab=incoming-webhooks",
                label: "Incoming webhooks",
              },
            ]}
            description="This incoming webhook may have been deleted or belongs to another organization."
            title="Webhook not found"
          />
          <EmptyState
            actions={
              <Button
                onClick={() => {
                  void navigate({
                    search: { tab: "incoming-webhooks" },
                    to: "/settings",
                  });
                }}
                type="button"
                variant="primary"
              >
                Back to incoming webhooks
              </Button>
            }
            description="Choose another incoming webhook from organization settings."
            icon="slot"
            title="Incoming webhook not found"
          />
        </div>
      </PageFrame>
    );
  }

  const supportingQueries = [
    samplesQuery,
    listsQuery,
    tagsQuery,
    fieldsQuery,
  ] as const;

  if (supportingQueries.some((query) => loadingFirstTime(query))) {
    return <PageAreaLoading label="Loading incoming webhook" />;
  }

  if (
    supportingQueries.some((query) => failedWithoutRealData(query)) ||
    samplesQuery.data === undefined ||
    listsQuery.data === undefined ||
    tagsQuery.data === undefined ||
    fieldsQuery.data === undefined
  ) {
    return (
      <PageFrame>
        <div className="mq-capped">
          <PageHeader
            crumbs={[
              { href: "/settings", label: "Settings" },
              {
                href: "/settings?tab=incoming-webhooks",
                label: "Incoming webhooks",
              },
            ]}
            description="Configure signature verification and map JSON paths from captured requests."
            title={webhook.name}
          />
          <LoadFailed
            onRetry={() => {
              for (const query of supportingQueries) {
                if (failedWithoutRealData(query) || query.data === undefined) {
                  void query.refetch();
                }
              }
            }}
            retrying={supportingQueries.some((query) => query.isFetching)}
            title="Incoming webhook details didn’t load"
          />
        </div>
      </PageFrame>
    );
  }

  return (
    <PageFrame>
      <div className="mq-capped">
        <WebhookEditorForm
          contactFields={fieldsQuery.data}
          key={webhook.id}
          lists={listsQuery.data}
          onRefreshSamples={() => {
            void samplesQuery.refetch();
            void deliveriesQuery.refetch();
            void webhookQuery.refetch();
          }}
          organization={organization}
          samples={samplesQuery.data}
          samplesFetching={samplesQuery.isFetching}
          tags={tagsQuery.data}
          webhook={webhook}
        />

        <div className="mt-8">
          <RecentDeliveriesSection
            deliveries={deliveriesQuery.data}
            fetching={deliveriesQuery.isFetching}
            isError={
              deliveriesQuery.isError && deliveriesQuery.data === undefined
            }
            isPending={
              deliveriesQuery.isPending && deliveriesQuery.data === undefined
            }
            onRefresh={() => {
              void deliveriesQuery.refetch();
              void webhookQuery.refetch();
            }}
            polling={webhook.captureMode && deliveriesQuery.status !== "error"}
          />
        </div>
      </div>
    </PageFrame>
  );
};
