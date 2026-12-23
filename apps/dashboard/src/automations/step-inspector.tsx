import { Banner, Button, Input, Switch } from "@cloudflare/kumo";
import { loadBlocksDocument } from "@mailquilt/core";
import type { BlocksDocument } from "@mailquilt/editor";
import {
  CampaignHtml,
  CampaignSubject,
  EventName,
  EventPropertyKey,
  isValidIsoDate,
  ListIdSchema,
  MailAddress,
  SenderNameInput,
  TagIdSchema,
  TemplateDocument,
} from "@repo/domain";
import type {
  AutomationDefinition,
  AutomationId,
  AutomationSendStep,
  AutomationStep,
  AutomationTrigger,
  BranchComparisonOperator,
  ContactField,
  EventNameSummary,
  Organization,
  ProviderConnectionId,
  StepId,
} from "@repo/domain";
import { Link } from "@tanstack/react-router";
import { DateTime, Option, Predicate, Schema } from "effect";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { LabeledSelect } from "../audience/labeled-select.tsx";
import {
  clockIn,
  dayIn,
  momentOf,
  typedTime,
  viewerZone,
  zonesOn,
} from "../campaigns/schedule-time.ts";
import {
  EyeIcon,
  PencilSimpleIcon,
  WarningIcon,
  XIcon,
} from "../icons/icons.tsx";
import { useDialog } from "../layout/action-dialog.tsx";
import { SearchablePicker } from "../layout/searchable-picker.tsx";
import type { SearchablePickerOption } from "../layout/searchable-picker.tsx";
import { useMediaQuery } from "../layout/virtual-list.tsx";
import {
  BRANCH_OPERATOR_LABELS,
  canMoveStepDown,
  canMoveStepUp,
  earlierSendStepsFor,
  sendingDomainStatusForEmail,
  STEP_KIND_LABELS,
  TRIGGER_KIND_LABELS,
} from "./automation-dag.ts";
import type {
  AutomationLookup,
  BranchConditionKind,
  ReEntryPolicy,
  TriggerKind,
} from "./automation-dag.ts";
import { useEventNames } from "./automations-api.ts";
import {
  SendStepEmailEditorDialog,
  SendStepPreviewDialog,
  SendStepTemplatePickerDialog,
  SendStepTestDialog,
} from "./send-email-dialogs.tsx";

export type InspectorTarget =
  | { readonly kind: "trigger" }
  | { readonly kind: "step"; readonly stepId: StepId };

const INPUT_CLASS =
  "w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg";

const DEFAULT_PROVIDER_SENTINEL = "__org_default__";
const PLACEHOLDER_LIST_ID = ListIdSchema.make("lst_00000000000000000000000000");
const PLACEHOLDER_TAG_ID = TagIdSchema.make("tag_00000000000000000000000000");

const TRIGGER_KINDS: readonly TriggerKind[] = [
  "list_joined",
  "tag_added",
  "tag_removed",
  "field_changed",
  "event_recorded",
  "link_clicked",
  "email_opened",
];

const RE_ENTRY_OPTIONS: readonly {
  readonly description: string;
  readonly label: string;
  readonly value: ReEntryPolicy;
}[] = [
  {
    description: "Each contact can enter this automation once.",
    label: "Once",
    value: "once",
  },
  {
    description:
      "A contact can re-enter after their previous run completes or exits.",
    label: "When not active",
    value: "when_not_active",
  },
  {
    description:
      "Every trigger starts a new run, capped at 10 active runs per contact.",
    label: "Always (max 10 concurrent)",
    value: "always",
  },
];

const WAIT_UNITS = [
  { label: "Minutes", value: "minutes" },
  { label: "Hours", value: "hours" },
  { label: "Days", value: "days" },
] as const;

const WAIT_UNIT_ITEMS: Record<"days" | "hours" | "minutes", string> = {
  days: "Days",
  hours: "Hours",
  minutes: "Minutes",
};

const BRANCH_CONDITION_LABELS: Record<BranchConditionKind, string> = {
  clicked_step: "Clicked a link in an earlier email",
  event_property: "Event property matches",
  field_value: "Contact field matches",
  has_tag: "Contact has tag",
  opened_step: "Opened an earlier email",
};

const BRANCH_CONDITION_KINDS: readonly BranchConditionKind[] = [
  "clicked_step",
  "opened_step",
  "has_tag",
  "field_value",
  "event_property",
];

const BRANCH_OPERATORS: readonly BranchComparisonOperator[] = [
  "eq",
  "neq",
  "contains",
  "gt",
  "gte",
  "lt",
  "lte",
  "is_set",
  "is_empty",
];

const TAG_ACTION_ITEMS: Record<"add_tag" | "remove_tag", string> = {
  add_tag: "Add tag",
  remove_tag: "Remove tag",
};

const BOOLEAN_VALUE_ITEMS = { false: "No", true: "Yes" } as const;

const OPTIONAL_BOOLEAN_ITEMS = {
  __any__: "Any value change",
  false: "No",
  true: "Yes",
} as const;

const MAX_WAIT_DURATION_AMOUNT = 365 * 24 * 60;

const decodeSubject = Schema.decodeUnknownOption(CampaignSubject);
const decodeMail = Schema.decodeUnknownOption(MailAddress);
const decodeEventName = Schema.decodeUnknownOption(EventName);
const decodePropertyKey = Schema.decodeUnknownOption(EventPropertyKey);
const decodeSenderName = Schema.decodeUnknownOption(SenderNameInput);
const decodeTemplateDocument = Schema.decodeUnknownOption(TemplateDocument);

const loadStepDocument = (step: AutomationSendStep) => {
  if (step.document === null) {
    return null;
  }

  const loaded = loadBlocksDocument(step.document);

  return loaded.ok ? loaded.document : null;
};

const encodeStepDocument = (document: BlocksDocument | null) =>
  document === null ? null : Option.getOrNull(decodeTemplateDocument(document));

const trapMobileInspectorTab = (
  event: KeyboardEvent,
  container: HTMLElement | null
) => {
  if (
    event.key !== "Tab" ||
    container === null ||
    !window.matchMedia("(max-width: 1279px)").matches
  ) {
    return;
  }

  const focusable = [
    ...container.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    ),
  ];

  if (focusable.length === 0) {
    return;
  }

  const [first] = focusable;
  const last = focusable.at(-1);

  if (!container.contains(document.activeElement)) {
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();

    return;
  }

  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first?.focus();
  }
};

const sendStepValidationMessage = ({
  fromEmailValid,
  fromNameValid,
  replyToValid,
  subjectValid,
}: {
  readonly fromEmailValid: boolean;
  readonly fromNameValid: boolean;
  readonly replyToValid: boolean;
  readonly subjectValid: boolean;
}) => {
  if (!subjectValid) {
    return "Enter a subject line before saving.";
  }

  if (!fromNameValid) {
    return "Enter a valid sender name before saving.";
  }

  if (!fromEmailValid) {
    return "Enter a valid From address before saving.";
  }

  if (!replyToValid) {
    return "Enter a valid Reply-to address before saving.";
  }

  return null;
};

const isValidHttpUrl = (value: string) => {
  try {
    const parsed = new URL(value);

    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      parsed.hostname !== ""
    );
  } catch {
    return false;
  }
};

const isTriggerKind = (value: string): value is TriggerKind =>
  TRIGGER_KINDS.some((kind) => kind === value);

const isWaitUnit = (value: string): value is "days" | "hours" | "minutes" =>
  value === "minutes" || value === "hours" || value === "days";

const isBranchConditionKind = (value: string): value is BranchConditionKind =>
  BRANCH_CONDITION_KINDS.some((kind) => kind === value);

const isBranchOperator = (value: string): value is BranchComparisonOperator =>
  BRANCH_OPERATORS.some((op) => op === value);

const operatorNeedsValue = (operator: BranchComparisonOperator) =>
  operator !== "is_set" && operator !== "is_empty";

const toSelectRecord = (entries: readonly (readonly [string, string])[]) =>
  Object.fromEntries(entries);

const parseTypedFieldValue = (field: ContactField | undefined, raw: string) => {
  if (field === undefined || field.type === "text") {
    return { ok: true as const, value: raw };
  }

  const trimmed = raw.trim();

  if (field.type === "number") {
    const parsed = Number(trimmed);

    if (trimmed === "" || !Number.isFinite(parsed)) {
      return { error: "Enter a valid number.", ok: false as const };
    }

    return { ok: true as const, value: parsed };
  }

  if (field.type === "boolean") {
    if (trimmed === "true") {
      return { ok: true as const, value: true };
    }

    if (trimmed === "false") {
      return { ok: true as const, value: false };
    }

    return { error: "Choose Yes or No.", ok: false as const };
  }

  if (!isValidIsoDate(trimmed)) {
    return { error: "Enter a valid date as YYYY-MM-DD.", ok: false as const };
  }

  return { ok: true as const, value: trimmed };
};

const parseEventPropertyScalar = (raw: string) => {
  const trimmed = raw.trim();

  if (trimmed === "true") {
    return true;
  }

  if (trimmed === "false") {
    return false;
  }

  if (trimmed !== "" && Number.isFinite(Number(trimmed))) {
    return Number(trimmed);
  }

  return raw;
};

const InspectorSearchableField = ({
  disabled,
  emptyMessage,
  itemPlural,
  itemSingular,
  label,
  onSelect,
  options,
  placeholder,
  searchPlaceholder,
  value,
}: {
  readonly disabled: boolean;
  readonly emptyMessage: string;
  readonly itemPlural: string;
  readonly itemSingular: string;
  readonly label: string;
  readonly onSelect: (id: string) => void;
  readonly options: readonly SearchablePickerOption[];
  readonly placeholder: string;
  readonly searchPlaceholder: string;
  readonly value: string;
}) => {
  const labelId = useId();
  const selected = options.find((item) => item.id === value);

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-base font-medium text-kumo-strong" id={labelId}>
        {label}
      </span>
      <SearchablePicker
        aria-labelledby={labelId}
        disabled={disabled}
        emptyMessage={emptyMessage}
        itemPlural={itemPlural}
        itemSingular={itemSingular}
        label={label}
        mode="single"
        onSelect={onSelect}
        options={options}
        searchPlaceholder={searchPlaceholder}
        triggerClassName="w-full"
        triggerDataEmpty={selected === undefined}
        triggerValue={selected?.label ?? placeholder}
        value={value}
      />
    </div>
  );
};

const MppWarningBanner = ({
  kind,
}: {
  readonly kind: "branch" | "trigger";
}) => (
  <div
    className="flex items-start gap-2.5 rounded-lg border border-(--mq-warning-border) bg-(--mq-warning-bg) px-3.5 py-2.5 text-sm text-(--mq-warning-text)"
    role="note"
  >
    <span className="flex h-lh shrink-0 items-center">
      <WarningIcon aria-hidden="true" className="size-4" />
    </span>
    <div className="flex flex-col gap-1">
      <p className="font-medium">Apple Mail opens emails automatically</p>
      <p className="text-xs leading-relaxed">
        Apple Mail Privacy Protection loads tracking images automatically, so
        contacts can be marked as opened even if they never read the email. Use
        a link click {kind === "trigger" ? "trigger" : "condition"} when you
        need a reliable signal.
      </p>
    </div>
  </div>
);

const RadioOptionCard = ({
  checked,
  description,
  disabled,
  groupName,
  label,
  onSelect,
}: {
  readonly checked: boolean;
  readonly description: string;
  readonly disabled: boolean;
  readonly groupName: string;
  readonly label: string;
  readonly onSelect: () => void;
}) => (
  <label
    className={`flex w-full cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 text-left focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-kumo-focus ${
      checked
        ? "border-kumo-brand bg-kumo-tint"
        : "border-kumo-line bg-kumo-base hover:bg-kumo-elevated"
    } ${disabled ? "cursor-default opacity-75" : ""}`}
  >
    <input
      checked={checked}
      className="sr-only"
      disabled={disabled}
      name={groupName}
      onChange={onSelect}
      type="radio"
    />
    <span className="flex h-lh shrink-0 items-center text-sm">
      <span
        aria-hidden="true"
        className={`flex size-4 items-center justify-center rounded-full border ${
          checked
            ? "border-kumo-brand bg-kumo-brand"
            : "border-(--mq-control-border) bg-kumo-base"
        }`}
      >
        {checked ? (
          <span className="size-1.5 rounded-full bg-(--text-color-kumo-inverse)" />
        ) : null}
      </span>
    </span>
    <span className="min-w-0 flex-1">
      <span className="block text-sm font-medium text-kumo-strong">
        {label}
      </span>
      <span
        className={`mt-0.5 block text-xs leading-snug ${
          checked ? "text-(--mq-body)" : "text-kumo-subtle"
        }`}
      >
        {description}
      </span>
    </span>
  </label>
);

const OpenDetectionRadioGroup = ({
  disabled,
  excludeMachineOpens,
  onChange,
}: {
  readonly disabled: boolean;
  readonly excludeMachineOpens: boolean;
  readonly onChange: (exclude: boolean) => void;
}) => {
  const groupName = useId();

  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-base font-medium text-kumo-strong">
        Open detection
      </legend>
      <div className="flex flex-col gap-2">
        <RadioOptionCard
          checked={excludeMachineOpens}
          description="Default. Ignores known image proxies and opens within 2 seconds of delivery."
          disabled={disabled}
          groupName={groupName}
          label="Opened, excluding automatic opens"
          onSelect={() => onChange(true)}
        />
        <RadioOptionCard
          checked={!excludeMachineOpens}
          description="Includes automatic preloads from Apple Mail and privacy proxies."
          disabled={disabled}
          groupName={groupName}
          label="Any recorded open"
          onSelect={() => onChange(false)}
        />
      </div>
    </fieldset>
  );
};

const FieldChangedTriggerControls = ({
  fieldItems,
  fieldValError,
  lookup,
  onChange,
  onFieldValError,
  readOnly,
  trigger,
}: {
  readonly fieldItems: Record<string, string>;
  readonly fieldValError: string | undefined;
  readonly lookup: AutomationLookup;
  readonly onChange: (next: AutomationTrigger) => void;
  readonly onFieldValError: (message: string | undefined) => void;
  readonly readOnly: boolean;
  readonly trigger: Extract<
    AutomationTrigger,
    { readonly kind: "field_changed" }
  >;
}) => {
  const fieldValId = useId();
  const fieldValLabelId = useId();
  const fieldValErrorId = useId();

  const [rawValue, setRawValue] = useState(
    trigger.value === null ? "" : String(trigger.value)
  );

  const [prevFieldKey, setPrevFieldKey] = useState(trigger.fieldKey);

  if (prevFieldKey !== trigger.fieldKey) {
    setPrevFieldKey(trigger.fieldKey);
    setRawValue(trigger.value === null ? "" : String(trigger.value));
  }

  const selectedField = lookup.fields.find(
    (item) => item.key === trigger.fieldKey
  );

  return (
    <>
      {lookup.fields.length === 0 ? (
        <p className="text-sm text-kumo-subtle">
          No custom fields yet. Create a custom field under Contacts first.
        </p>
      ) : (
        <LabeledSelect
          className="w-full"
          disabled={readOnly}
          items={fieldItems}
          label="Contact field"
          onValueChange={(value) => {
            const found = lookup.fields.find((item) => item.key === value);

            if (found !== undefined) {
              onFieldValError(undefined);
              setRawValue("");
              onChange({ ...trigger, fieldKey: found.key, value: null });
            }
          }}
          value={trigger.fieldKey}
        >
          {lookup.fields.map((item) => (
            <LabeledSelect.Option key={item.id} value={item.key}>
              {item.name}
            </LabeledSelect.Option>
          ))}
        </LabeledSelect>
      )}

      {selectedField?.type === "boolean" ? (
        <LabeledSelect
          className="w-full"
          disabled={readOnly}
          items={OPTIONAL_BOOLEAN_ITEMS}
          label="Match specific value (optional)"
          onValueChange={(value) => {
            onFieldValError(undefined);

            if (value === "true" || value === "false") {
              onChange({ ...trigger, value: value === "true" });
            } else {
              onChange({ ...trigger, value: null });
            }
          }}
          value={trigger.value === null ? "__any__" : String(trigger.value)}
        >
          <LabeledSelect.Option value="__any__">
            Any value change
          </LabeledSelect.Option>
          <LabeledSelect.Option value="true">Yes</LabeledSelect.Option>
          <LabeledSelect.Option value="false">No</LabeledSelect.Option>
        </LabeledSelect>
      ) : (
        <div className="flex flex-col gap-1.5">
          <label
            className="text-base font-medium text-kumo-strong"
            htmlFor={fieldValId}
            id={fieldValLabelId}
          >
            Match specific value (optional)
          </label>
          <Input
            aria-describedby={
              fieldValError === undefined ? undefined : fieldValErrorId
            }
            aria-invalid={fieldValError !== undefined || undefined}
            aria-labelledby={fieldValLabelId}
            className={`${INPUT_CLASS} ${fieldValError === undefined ? "" : "!ring-kumo-danger"}`}
            disabled={readOnly}
            id={fieldValId}
            onChange={(event) => {
              const raw = event.target.value;
              setRawValue(raw);

              if (raw.trim() === "") {
                onFieldValError(undefined);
                onChange({ ...trigger, value: null });

                return;
              }

              const parsed = parseTypedFieldValue(selectedField, raw);

              if (!parsed.ok) {
                onFieldValError(parsed.error);

                return;
              }

              onFieldValError(undefined);
              onChange({ ...trigger, value: parsed.value });
            }}
            placeholder={
              selectedField?.type === "date"
                ? "YYYY-MM-DD"
                : "Leave blank for any value change"
            }
            type={selectedField?.type === "date" ? "date" : "text"}
            value={rawValue}
          />
          {fieldValError === undefined ? null : (
            <p
              className="text-xs text-kumo-danger"
              id={fieldValErrorId}
              role="alert"
            >
              {fieldValError}
            </p>
          )}
        </div>
      )}
    </>
  );
};

const MAX_EVENT_SUGGESTIONS = 8;

const validPropertyKeysForEvent = (
  eventNames: readonly EventNameSummary[],
  triggerEventName: typeof EventName.Type | undefined
) => {
  if (triggerEventName === undefined) {
    return [];
  }

  const matched = eventNames.find((entry) => entry.name === triggerEventName);

  if (matched === undefined) {
    return [];
  }

  const keys: string[] = [];

  for (const key of matched.propertyKeys) {
    if (Option.isSome(decodePropertyKey(key))) {
      keys.push(key);
    }
  }

  return keys;
};

const QuickPickSuggestions = ({
  activeValue,
  disabled,
  label,
  onSelect,
  suggestions,
}: {
  readonly activeValue: string;
  readonly disabled: boolean;
  readonly label: string;
  readonly onSelect: (value: string) => void;
  readonly suggestions: readonly string[];
}) => {
  if (disabled || suggestions.length === 0) {
    return null;
  }

  const shown = suggestions.slice(0, MAX_EVENT_SUGGESTIONS);

  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-kumo-subtle">{label}</span>
      <div className="flex flex-wrap gap-1.5">
        {shown.map((item) => {
          const isSelected = item === activeValue;

          return (
            <button
              aria-pressed={isSelected}
              className={`mq-inline-mono min-h-6 cursor-pointer rounded border px-2 py-0.5 text-xs focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-kumo-focus ${
                isSelected
                  ? "border-kumo-brand bg-kumo-tint text-kumo-strong"
                  : "border-kumo-hairline bg-kumo-base text-kumo-subtle hover:border-kumo-line hover:text-kumo-strong"
              }`}
              key={item}
              onClick={() => onSelect(item)}
              type="button"
            >
              {item}
            </button>
          );
        })}
      </div>
    </div>
  );
};

const EventRecordedTriggerControl = ({
  eventError,
  eventNames,
  onChange,
  onEventError,
  readOnly,
  trigger,
}: {
  readonly eventError: string | undefined;
  readonly eventNames: readonly EventNameSummary[];
  readonly onChange: (next: AutomationTrigger) => void;
  readonly onEventError: (message: string | undefined) => void;
  readonly readOnly: boolean;
  readonly trigger: Extract<
    AutomationTrigger,
    { readonly kind: "event_recorded" }
  >;
}) => {
  const eventId = useId();
  const eventLabelId = useId();
  const eventErrorId = useId();
  const [eventText, setEventText] = useState(String(trigger.eventName));

  const suggestions = useMemo(
    () => eventNames.map((entry) => String(entry.name)),
    [eventNames]
  );

  return (
    <div className="flex flex-col gap-1.5">
      <label
        className="text-base font-medium text-kumo-strong"
        htmlFor={eventId}
        id={eventLabelId}
      >
        Event name
      </label>
      <Input
        aria-describedby={eventError === undefined ? undefined : eventErrorId}
        aria-invalid={eventError !== undefined || undefined}
        aria-labelledby={eventLabelId}
        className={`${INPUT_CLASS} font-mono ${eventError === undefined ? "" : "!ring-kumo-danger"}`}
        disabled={readOnly}
        id={eventId}
        onChange={(event) => {
          const raw = event.target.value;
          setEventText(raw);
          const parsed = decodeEventName(raw);

          if (Option.isNone(parsed)) {
            onEventError(
              "Use lowercase letters, numbers, dots, underscores, or hyphens."
            );
          } else {
            onEventError(undefined);
            onChange({ ...trigger, eventName: parsed.value });
          }
        }}
        placeholder="signed_up"
        spellCheck={false}
        value={eventText}
      />
      <QuickPickSuggestions
        activeValue={eventText}
        disabled={readOnly}
        label="Recent events"
        onSelect={(name) => {
          const parsed = decodeEventName(name);

          if (Option.isSome(parsed)) {
            setEventText(name);
            onEventError(undefined);
            onChange({ ...trigger, eventName: parsed.value });
          }
        }}
        suggestions={suggestions}
      />
      {eventError === undefined ? (
        <p className="text-xs text-kumo-subtle">
          Matches events sent via{" "}
          <code className="mq-inline-mono">POST /events</code> or an incoming
          webhook.
        </p>
      ) : (
        <p className="text-xs text-kumo-danger" id={eventErrorId} role="alert">
          {eventError}
        </p>
      )}
    </div>
  );
};

const LinkClickedTriggerControl = ({
  onChange,
  onUrlError,
  readOnly,
  trigger,
  urlError,
}: {
  readonly onChange: (next: AutomationTrigger) => void;
  readonly onUrlError: (message: string | undefined) => void;
  readonly readOnly: boolean;
  readonly trigger: Extract<
    AutomationTrigger,
    { readonly kind: "link_clicked" }
  >;
  readonly urlError: string | undefined;
}) => {
  const urlId = useId();
  const urlLabelId = useId();
  const urlErrorId = useId();
  const [urlText, setUrlText] = useState(trigger.url ?? "");

  return (
    <div className="flex flex-col gap-1.5">
      <label
        className="text-base font-medium text-kumo-strong"
        htmlFor={urlId}
        id={urlLabelId}
      >
        Link URL filter (optional)
      </label>
      <Input
        aria-describedby={urlError === undefined ? undefined : urlErrorId}
        aria-invalid={urlError !== undefined || undefined}
        aria-labelledby={urlLabelId}
        className={`${INPUT_CLASS} ${urlError === undefined ? "" : "!ring-kumo-danger"}`}
        disabled={readOnly}
        id={urlId}
        onChange={(event) => {
          const raw = event.target.value;
          setUrlText(raw);
          const trimmed = raw.trim();

          if (trimmed === "") {
            onUrlError(undefined);
            onChange({ ...trigger, url: null });

            return;
          }

          if (!isValidHttpUrl(trimmed)) {
            onUrlError("Enter a valid http:// or https:// URL.");

            return;
          }

          onUrlError(undefined);
          onChange({ ...trigger, url: trimmed });
        }}
        placeholder="https://example.com/pricing"
        type="url"
        value={urlText}
      />
      {urlError === undefined ? (
        <p className="text-xs text-kumo-subtle">
          Leave blank to trigger on any tracked link click.
        </p>
      ) : (
        <p className="text-xs text-kumo-danger" id={urlErrorId} role="alert">
          {urlError}
        </p>
      )}
    </div>
  );
};

const TriggerTargetControls = ({
  eventError,
  eventNames,
  fieldValError,
  lookup,
  onChange,
  onEventError,
  onFieldValError,
  onUrlError,
  readOnly,
  trigger,
  urlError,
}: {
  readonly eventError: string | undefined;
  readonly eventNames: readonly EventNameSummary[];
  readonly fieldValError: string | undefined;
  readonly lookup: AutomationLookup;
  readonly onChange: (next: AutomationTrigger) => void;
  readonly onEventError: (message: string | undefined) => void;
  readonly onFieldValError: (message: string | undefined) => void;
  readonly onUrlError: (message: string | undefined) => void;
  readonly readOnly: boolean;
  readonly trigger: AutomationTrigger;
  readonly urlError: string | undefined;
}) => {
  const listOptions = useMemo<readonly SearchablePickerOption[]>(
    () => lookup.lists.map((item) => ({ id: item.id, label: item.name })),
    [lookup.lists]
  );

  const tagOptions = useMemo<readonly SearchablePickerOption[]>(
    () => lookup.tags.map((item) => ({ id: item.id, label: item.name })),
    [lookup.tags]
  );

  const fieldItems = useMemo(
    () =>
      toSelectRecord(
        lookup.fields.map((item) => [item.key, item.name] as const)
      ),
    [lookup.fields]
  );

  if (trigger.kind === "list_joined") {
    return (
      <div className="flex flex-col gap-1.5">
        {lookup.lists.length === 0 ? (
          <p className="text-sm text-kumo-subtle">
            No lists yet. Create a list under Audience first.
          </p>
        ) : (
          <InspectorSearchableField
            disabled={readOnly}
            emptyMessage="No lists match."
            itemPlural="lists"
            itemSingular="list"
            label="List"
            onSelect={(value) => {
              const found = lookup.lists.find((item) => item.id === value);

              if (found !== undefined) {
                onChange({ ...trigger, listId: found.id });
              }
            }}
            options={listOptions}
            placeholder="Choose a list"
            searchPlaceholder="Filter lists…"
            value={trigger.listId}
          />
        )}
        <p className="text-xs text-kumo-subtle">
          Contacts already on this list are not enrolled retroactively.
        </p>
      </div>
    );
  }

  if (trigger.kind === "tag_added" || trigger.kind === "tag_removed") {
    if (lookup.tags.length === 0) {
      return (
        <p className="text-sm text-kumo-subtle">
          No tags yet. Create a tag under Contacts first.
        </p>
      );
    }

    return (
      <InspectorSearchableField
        disabled={readOnly}
        emptyMessage="No tags match."
        itemPlural="tags"
        itemSingular="tag"
        label="Tag"
        onSelect={(value) => {
          const found = lookup.tags.find((item) => item.id === value);

          if (found !== undefined) {
            onChange({ ...trigger, tagId: found.id });
          }
        }}
        options={tagOptions}
        placeholder="Choose a tag"
        searchPlaceholder="Filter tags…"
        value={trigger.tagId}
      />
    );
  }

  if (trigger.kind === "field_changed") {
    return (
      <FieldChangedTriggerControls
        fieldItems={fieldItems}
        fieldValError={fieldValError}
        lookup={lookup}
        onChange={onChange}
        onFieldValError={onFieldValError}
        readOnly={readOnly}
        trigger={trigger}
      />
    );
  }

  if (trigger.kind === "event_recorded") {
    return (
      <EventRecordedTriggerControl
        eventError={eventError}
        eventNames={eventNames}
        onChange={onChange}
        onEventError={onEventError}
        readOnly={readOnly}
        trigger={trigger}
      />
    );
  }

  if (trigger.kind === "link_clicked") {
    return (
      <LinkClickedTriggerControl
        onChange={onChange}
        onUrlError={onUrlError}
        readOnly={readOnly}
        trigger={trigger}
        urlError={urlError}
      />
    );
  }

  return (
    <>
      <MppWarningBanner kind="trigger" />
      <OpenDetectionRadioGroup
        disabled={readOnly}
        excludeMachineOpens={trigger.excludeMachineOpens}
        onChange={(excludeMachineOpens) =>
          onChange({ ...trigger, excludeMachineOpens })
        }
      />
    </>
  );
};

const resolveAutomationDefaultConnection = (
  lookup: AutomationLookup,
  automationProviderConnectionId: ProviderConnectionId | null | undefined
) => {
  if (
    automationProviderConnectionId !== undefined &&
    automationProviderConnectionId !== null
  ) {
    const pinned = lookup.connections.find(
      (c) => c.id === automationProviderConnectionId
    );

    if (pinned !== undefined) {
      return pinned;
    }
  }

  return (
    lookup.connections.find((c) => c.defaultForCampaigns) ??
    lookup.connections.at(0)
  );
};

const TriggerInspectorBody = ({
  automationProviderConnectionId,
  eventNames,
  lookup,
  onChange,
  onUpdateProviderConnection,
  onValidationErrorChange,
  readOnly,
  trigger,
}: {
  readonly automationProviderConnectionId?: ProviderConnectionId | null;
  readonly eventNames: readonly EventNameSummary[];
  readonly lookup: AutomationLookup;
  readonly onChange: (next: AutomationTrigger) => void;
  readonly onUpdateProviderConnection?: (
    connectionId: ProviderConnectionId
  ) => void;
  readonly onValidationErrorChange: (message: string | null) => void;
  readonly readOnly: boolean;
  readonly trigger: AutomationTrigger;
}) => {
  const reEntryGroupName = useId();
  const [eventError, setEventError] = useState<string | undefined>();
  const [urlError, setUrlError] = useState<string | undefined>();
  const [fieldValError, setFieldValError] = useState<string | undefined>();

  useEffect(() => {
    onValidationErrorChange(eventError ?? urlError ?? fieldValError ?? null);
  }, [eventError, fieldValError, onValidationErrorChange, urlError]);

  const handleKindChange = (nextKind: TriggerKind) => {
    setEventError(undefined);
    setUrlError(undefined);
    setFieldValError(undefined);
    const { reEntry } = trigger;

    if (nextKind === "list_joined") {
      onChange({
        kind: "list_joined",
        listId: lookup.lists.at(0)?.id ?? PLACEHOLDER_LIST_ID,
        reEntry,
      });

      return;
    }

    if (nextKind === "tag_added" || nextKind === "tag_removed") {
      onChange({
        kind: nextKind,
        reEntry,
        tagId: lookup.tags.at(0)?.id ?? PLACEHOLDER_TAG_ID,
      });

      return;
    }

    if (nextKind === "field_changed") {
      onChange({
        fieldKey: lookup.fields.at(0)?.key ?? "custom_field",
        kind: "field_changed",
        reEntry,
        value: null,
      });

      return;
    }

    if (nextKind === "event_recorded") {
      onChange({
        eventName: EventName.make("signed_up"),
        kind: "event_recorded",
        reEntry,
      });

      return;
    }

    if (nextKind === "link_clicked") {
      onChange({
        kind: "link_clicked",
        reEntry,
        url: null,
      });

      return;
    }

    onChange({
      excludeMachineOpens: true,
      kind: "email_opened",
      reEntry,
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <LabeledSelect
        className="w-full"
        disabled={readOnly}
        items={TRIGGER_KIND_LABELS}
        label="Trigger type"
        onValueChange={(value) => {
          if (Predicate.isString(value) && isTriggerKind(value)) {
            handleKindChange(value);
          }
        }}
        value={trigger.kind}
      >
        {TRIGGER_KINDS.map((kind) => (
          <LabeledSelect.Option key={kind} value={kind}>
            {TRIGGER_KIND_LABELS[kind]}
          </LabeledSelect.Option>
        ))}
      </LabeledSelect>

      <TriggerTargetControls
        eventError={eventError}
        eventNames={eventNames}
        fieldValError={fieldValError}
        lookup={lookup}
        onChange={onChange}
        onEventError={setEventError}
        onFieldValError={setFieldValError}
        onUrlError={setUrlError}
        readOnly={readOnly}
        trigger={trigger}
        urlError={urlError}
      />

      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-sm font-medium text-kumo-strong">
          Re-entry policy
        </legend>
        <div className="flex flex-col gap-2">
          {RE_ENTRY_OPTIONS.map((option) => (
            <RadioOptionCard
              checked={trigger.reEntry === option.value}
              description={option.description}
              disabled={readOnly}
              groupName={reEntryGroupName}
              key={option.value}
              label={option.label}
              onSelect={() => onChange({ ...trigger, reEntry: option.value })}
            />
          ))}
        </div>
      </fieldset>

      {onUpdateProviderConnection !== undefined &&
      lookup.connections.length > 0 ? (
        <div className="flex flex-col gap-1.5 border-t border-kumo-hairline pt-4">
          <LabeledSelect
            className="w-full"
            disabled={readOnly}
            items={toSelectRecord(
              lookup.connections.map((conn) => [conn.id, conn.name] as const)
            )}
            label="Default provider connection"
            onValueChange={(value) => {
              const found = lookup.connections.find(
                (conn) => conn.id === value
              );

              if (found !== undefined) {
                onUpdateProviderConnection(found.id);
              }
            }}
            value={
              resolveAutomationDefaultConnection(
                lookup,
                automationProviderConnectionId
              )?.id ?? ""
            }
          >
            {lookup.connections.map((conn) => (
              <LabeledSelect.Option key={conn.id} value={conn.id}>
                {conn.name}
              </LabeledSelect.Option>
            ))}
          </LabeledSelect>
          <p className="text-xs text-kumo-subtle">
            Used by every Send email step in this automation unless overridden
            on that step.
          </p>
        </div>
      ) : null}
    </div>
  );
};

const SendingDomainHint = ({
  domainsCount,
  domainStatus,
  errorId,
  fromEmailValid,
}: {
  readonly domainsCount: number;
  readonly domainStatus: ReturnType<typeof sendingDomainStatusForEmail>;
  readonly errorId: string;
  readonly fromEmailValid: boolean;
}) => {
  if (!fromEmailValid) {
    return (
      <p className="text-xs text-kumo-danger" id={errorId} role="alert">
        Enter a valid email address.
      </p>
    );
  }

  if (domainStatus.status === "ready") {
    return (
      <p className="text-xs text-kumo-subtle">
        Sending domain {domainStatus.domain} is ready.
      </p>
    );
  }

  if (domainStatus.domain !== "" && domainsCount > 0) {
    return (
      <p className="text-xs text-kumo-danger">
        Sending domain {domainStatus.domain} cannot send yet.{" "}
        <Link
          className="underline underline-offset-2 hover:text-kumo-strong"
          to="/domains"
        >
          Check DNS records
        </Link>
      </p>
    );
  }

  return null;
};

const SendStepProviderAndTracking = ({
  dependentBranches,
  lookup,
  onChange,
  providerItems,
  readOnly,
  step,
}: {
  readonly dependentBranches: {
    readonly clicks: boolean;
    readonly opens: boolean;
  };
  readonly lookup: AutomationLookup;
  readonly onChange: (next: AutomationSendStep) => void;
  readonly providerItems: Record<string, string>;
  readonly readOnly: boolean;
  readonly step: AutomationSendStep;
}) => (
  <>
    <div className="flex flex-col gap-1.5">
      <LabeledSelect
        className="w-full"
        disabled={readOnly}
        items={providerItems}
        label="Provider connection"
        onValueChange={(value) => {
          if (!Predicate.isString(value)) {
            return;
          }

          if (value === DEFAULT_PROVIDER_SENTINEL) {
            onChange({ ...step, providerConnectionId: null });

            return;
          }

          const found = lookup.connections.find((c) => c.id === value);

          if (found !== undefined) {
            onChange({
              ...step,
              providerConnectionId: found.id,
            });
          }
        }}
        value={step.providerConnectionId ?? DEFAULT_PROVIDER_SENTINEL}
      >
        <LabeledSelect.Option value={DEFAULT_PROVIDER_SENTINEL}>
          {providerItems[DEFAULT_PROVIDER_SENTINEL]}
        </LabeledSelect.Option>
        {lookup.connections.map((conn) => (
          <LabeledSelect.Option key={conn.id} value={conn.id}>
            {conn.name}
          </LabeledSelect.Option>
        ))}
      </LabeledSelect>
      <p className="text-xs text-kumo-subtle">
        Override this automation’s provider connection for this email only.
      </p>
    </div>

    <div className="flex flex-col divide-y divide-kumo-hairline">
      <div className="flex flex-col gap-1.5 py-2.5">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-kumo-strong">
              Track link clicks
            </p>
            <p className="text-xs text-kumo-subtle">
              Required for downstream click branch steps.
            </p>
          </div>
          <Switch
            aria-label="Track link clicks"
            checked={step.trackClicks}
            disabled={readOnly}
            onCheckedChange={(checked) =>
              onChange({ ...step, trackClicks: checked })
            }
          />
        </div>
        {!step.trackClicks && dependentBranches.clicks ? (
          <p className="text-xs text-kumo-danger" role="alert">
            A downstream branch checks clicks on this email and will always take
            the No path while click tracking is off.
          </p>
        ) : null}
      </div>
      <div className="flex flex-col gap-1.5 py-2.5">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-kumo-strong">Track opens</p>
            <p className="text-xs text-kumo-subtle">
              Uses a tracking pixel. Apple Mail may preload it.
            </p>
          </div>
          <Switch
            aria-label="Track opens"
            checked={step.trackOpens}
            disabled={readOnly}
            onCheckedChange={(checked) =>
              onChange({ ...step, trackOpens: checked })
            }
          />
        </div>
        {!step.trackOpens && dependentBranches.opens ? (
          <p className="text-xs text-kumo-danger" role="alert">
            A downstream branch checks opens on this email and will always take
            the No path while open tracking is off.
          </p>
        ) : null}
      </div>
    </div>
  </>
);

const SendStepSenderFields = ({
  domainsCount,
  domainStatus,
  fromEmailText,
  fromEmailValid,
  fromNameText,
  fromNameValid,
  onFromEmailChange,
  onFromNameChange,
  onReplyToChange,
  readOnly,
  replyToText,
  replyToValid,
}: {
  readonly domainsCount: number;
  readonly domainStatus: ReturnType<typeof sendingDomainStatusForEmail>;
  readonly fromEmailText: string;
  readonly fromEmailValid: boolean;
  readonly fromNameText: string;
  readonly fromNameValid: boolean;
  readonly onFromEmailChange: (raw: string) => void;
  readonly onFromNameChange: (raw: string) => void;
  readonly onReplyToChange: (raw: string) => void;
  readonly readOnly: boolean;
  readonly replyToText: string;
  readonly replyToValid: boolean;
}) => {
  const fromNameId = useId();
  const fromNameLabelId = useId();
  const fromNameErrorId = useId();
  const fromEmailId = useId();
  const fromEmailLabelId = useId();
  const fromEmailErrorId = useId();
  const replyToId = useId();
  const replyToLabelId = useId();
  const replyToErrorId = useId();

  return (
    <>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <label
            className="text-base font-medium text-kumo-strong"
            htmlFor={fromNameId}
            id={fromNameLabelId}
          >
            From name
          </label>
          <span className="text-xs text-kumo-subtle">Optional</span>
        </div>
        <Input
          aria-describedby={fromNameValid ? undefined : fromNameErrorId}
          aria-invalid={!fromNameValid || undefined}
          aria-labelledby={fromNameLabelId}
          className={`${INPUT_CLASS} ${fromNameValid ? "" : "!ring-kumo-danger"}`}
          disabled={readOnly}
          id={fromNameId}
          onChange={(event) => onFromNameChange(event.target.value)}
          placeholder="Fernhill Coffee"
          value={fromNameText}
        />
        {fromNameValid ? null : (
          <p
            className="text-xs text-kumo-danger"
            id={fromNameErrorId}
            role="alert"
          >
            Enter a valid sender name before publishing.
          </p>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <label
          className="text-base font-medium text-kumo-strong"
          htmlFor={fromEmailId}
          id={fromEmailLabelId}
        >
          From address
        </label>
        <Input
          aria-describedby={fromEmailValid ? undefined : fromEmailErrorId}
          aria-invalid={!fromEmailValid || undefined}
          aria-labelledby={fromEmailLabelId}
          className={`${INPUT_CLASS} ${fromEmailValid ? "" : "!ring-kumo-danger"}`}
          disabled={readOnly}
          id={fromEmailId}
          onChange={(event) => onFromEmailChange(event.target.value)}
          placeholder="hello@example.com"
          type="email"
          value={fromEmailText}
        />
        <SendingDomainHint
          domainsCount={domainsCount}
          domainStatus={domainStatus}
          errorId={fromEmailErrorId}
          fromEmailValid={fromEmailValid}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <label
            className="text-base font-medium text-kumo-strong"
            htmlFor={replyToId}
            id={replyToLabelId}
          >
            Reply-to address
          </label>
          <span className="text-xs text-kumo-subtle">Optional</span>
        </div>
        <Input
          aria-describedby={replyToValid ? undefined : replyToErrorId}
          aria-invalid={!replyToValid || undefined}
          aria-labelledby={replyToLabelId}
          className={`${INPUT_CLASS} ${replyToValid ? "" : "!ring-kumo-danger"}`}
          disabled={readOnly}
          id={replyToId}
          onChange={(event) => onReplyToChange(event.target.value)}
          placeholder="replies@example.com"
          type="email"
          value={replyToText}
        />
        {replyToValid ? null : (
          <p
            className="text-xs text-kumo-danger"
            id={replyToErrorId}
            role="alert"
          >
            Enter a valid reply-to email address.
          </p>
        )}
      </div>
    </>
  );
};

const SendStepInspectorBody = ({
  automationProviderConnectionId,
  copiedTemplateName,
  dependentBranches,
  lookup,
  onChange,
  onOpenEditor,
  onOpenPreview,
  onOpenTemplatePicker,
  onOpenTestSend,
  onValidationErrorChange,
  readOnly,
  step,
}: {
  readonly automationProviderConnectionId?: ProviderConnectionId | null;
  readonly copiedTemplateName: string | undefined;
  readonly dependentBranches: {
    readonly clicks: boolean;
    readonly opens: boolean;
  };
  readonly lookup: AutomationLookup;
  readonly onChange: (next: AutomationSendStep) => void;
  readonly onOpenEditor: (trigger: HTMLButtonElement | null) => void;
  readonly onOpenPreview: (trigger: HTMLButtonElement | null) => void;
  readonly onOpenTemplatePicker: (trigger: HTMLButtonElement | null) => void;
  readonly onOpenTestSend: (trigger: HTMLButtonElement | null) => void;
  readonly onValidationErrorChange: (message: string | null) => void;
  readonly readOnly: boolean;
  readonly step: AutomationSendStep;
}) => {
  const subjectId = useId();
  const subjectLabelId = useId();
  const subjectErrorId = useId();

  const editBtnRef = useRef<HTMLButtonElement>(null);
  const templateBtnRef = useRef<HTMLButtonElement>(null);
  const previewBtnRef = useRef<HTMLButtonElement>(null);
  const testBtnRef = useRef<HTMLButtonElement>(null);

  const [subjectText, setSubjectText] = useState<string>(step.subject);
  const [fromNameText, setFromNameText] = useState<string>(step.fromName ?? "");
  const [fromEmailText, setFromEmailText] = useState<string>(step.fromEmail);
  const [replyToText, setReplyToText] = useState<string>(step.replyTo ?? "");

  const subjectValid = Option.isSome(decodeSubject(subjectText));

  const fromNameValid =
    fromNameText.trim() === "" || Option.isSome(decodeSenderName(fromNameText));

  const fromEmailValid = Option.isSome(decodeMail(fromEmailText));

  const replyToValid =
    replyToText.trim() === "" || Option.isSome(decodeMail(replyToText));

  const validationError = sendStepValidationMessage({
    fromEmailValid,
    fromNameValid,
    replyToValid,
    subjectValid,
  });

  useEffect(() => {
    onValidationErrorChange(validationError);
  }, [onValidationErrorChange, validationError]);

  const domainStatus = useMemo(
    () => sendingDomainStatusForEmail(fromEmailText, lookup.domains),
    [fromEmailText, lookup.domains]
  );

  const defaultConn = resolveAutomationDefaultConnection(
    lookup,
    automationProviderConnectionId
  );

  const providerItems = useMemo(
    () =>
      toSelectRecord([
        [
          DEFAULT_PROVIDER_SENTINEL,
          defaultConn === undefined
            ? "Automation default"
            : `Automation default: ${defaultConn.name}`,
        ],
        ...lookup.connections.map((conn) => [conn.id, conn.name] as const),
      ]),
    [defaultConn, lookup.connections]
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <label
          className="text-base font-medium text-kumo-strong"
          htmlFor={subjectId}
          id={subjectLabelId}
        >
          Subject
        </label>
        <Input
          aria-describedby={subjectValid ? undefined : subjectErrorId}
          aria-invalid={!subjectValid || undefined}
          aria-labelledby={subjectLabelId}
          className={`${INPUT_CLASS} ${subjectValid ? "" : "!ring-kumo-danger"}`}
          disabled={readOnly}
          id={subjectId}
          onChange={(event) => {
            const raw = event.target.value;
            setSubjectText(raw);
            const parsed = decodeSubject(raw);

            if (Option.isSome(parsed)) {
              onChange({ ...step, subject: parsed.value });
            }
          }}
          placeholder="Enter a subject line"
          value={subjectText}
        />
        {subjectValid ? null : (
          <p
            className="text-xs text-kumo-danger"
            id={subjectErrorId}
            role="alert"
          >
            Enter a subject line before publishing.
          </p>
        )}
      </div>

      <SendStepSenderFields
        domainsCount={lookup.domains.length}
        domainStatus={domainStatus}
        fromEmailText={fromEmailText}
        fromEmailValid={fromEmailValid}
        fromNameText={fromNameText}
        fromNameValid={fromNameValid}
        onFromEmailChange={(raw) => {
          setFromEmailText(raw);
          const parsed = decodeMail(raw);

          if (Option.isSome(parsed)) {
            onChange({ ...step, fromEmail: parsed.value });
          }
        }}
        onFromNameChange={(raw) => {
          setFromNameText(raw);

          if (raw.trim() === "") {
            onChange({ ...step, fromName: null });

            return;
          }

          const parsed = decodeSenderName(raw);

          if (Option.isSome(parsed)) {
            onChange({ ...step, fromName: parsed.value });
          }
        }}
        onReplyToChange={(raw) => {
          setReplyToText(raw);

          if (raw.trim() === "") {
            onChange({ ...step, replyTo: null });

            return;
          }

          const parsed = decodeMail(raw);

          if (Option.isSome(parsed)) {
            onChange({ ...step, replyTo: parsed.value });
          }
        }}
        readOnly={readOnly}
        replyToText={replyToText}
        replyToValid={replyToValid}
      />

      <div className="flex flex-col gap-2.5 border-y border-kumo-hairline py-3.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-sm font-medium text-kumo-strong">
            Email content
          </span>
          {copiedTemplateName === undefined ? null : (
            <span className="text-xs text-kumo-subtle">
              Copied from {copiedTemplateName}
            </span>
          )}
        </div>
        <p className="text-xs leading-relaxed text-kumo-subtle">
          This step owns its own copy of the email content. Editing it will not
          change any template.
        </p>

        <div className="flex flex-col gap-2">
          {readOnly ? null : (
            <Button
              className="w-full justify-center"
              onClick={() => onOpenEditor(editBtnRef.current)}
              ref={editBtnRef}
              size="sm"
              type="button"
              variant="secondary"
            >
              <PencilSimpleIcon aria-hidden="true" className="size-4" />
              Edit email
            </Button>
          )}
          <div className="grid grid-cols-2 gap-2">
            {readOnly ? null : (
              <Button
                className="w-full justify-center px-2.5"
                onClick={() => onOpenTemplatePicker(templateBtnRef.current)}
                ref={templateBtnRef}
                size="sm"
                type="button"
                variant="secondary"
              >
                Copy template
              </Button>
            )}
            <Button
              className={`w-full justify-center px-2.5 ${readOnly ? "col-span-2" : ""}`}
              onClick={() => onOpenPreview(previewBtnRef.current)}
              ref={previewBtnRef}
              size="sm"
              type="button"
              variant="secondary"
            >
              <EyeIcon aria-hidden="true" className="size-4" />
              Preview
            </Button>
          </div>
          <Button
            className="w-full justify-center"
            onClick={() => onOpenTestSend(testBtnRef.current)}
            ref={testBtnRef}
            size="sm"
            type="button"
            variant="secondary"
          >
            Send test
          </Button>
        </div>
      </div>

      <SendStepProviderAndTracking
        dependentBranches={dependentBranches}
        lookup={lookup}
        onChange={onChange}
        providerItems={providerItems}
        readOnly={readOnly}
        step={step}
      />
    </div>
  );
};

const WaitStepInspectorBody = ({
  automationId,
  onChange,
  onValidationErrorChange,
  organizationId,
  readOnly,
  step,
}: {
  readonly automationId: AutomationId;
  readonly onChange: (
    next: Extract<AutomationStep, { readonly kind: "wait" }>
  ) => void;
  readonly onValidationErrorChange: (message: string | null) => void;
  readonly organizationId: Organization["id"];
  readonly readOnly: boolean;
  readonly step: Extract<AutomationStep, { readonly kind: "wait" }>;
}) => {
  const modeGroupName = useId();
  const amountId = useId();
  const amountLabelId = useId();
  const dateId = useId();
  const dateLabelId = useId();
  const timeId = useId();
  const timeLabelId = useId();
  const durationErrorId = useId();
  const untilErrorId = useId();
  const defaultZone = viewerZone();
  const stepZoneStorageKey = `mailquilt-wait-until-tz:${organizationId}:${automationId}:${step.id}`;

  const readPreferredZone = () => {
    try {
      const saved = localStorage.getItem(stepZoneStorageKey);

      if (saved !== null && Option.isSome(DateTime.zoneMakeNamed(saved))) {
        return saved;
      }
    } catch {
      return defaultZone;
    }

    return defaultZone;
  };

  const persistZone = (nextZone: string) => {
    try {
      localStorage.setItem(stepZoneStorageKey, nextZone);
    } catch {
      void 0;
    }
  };

  const [durationText, setDurationText] = useState(
    step.schedule.kind === "duration" ? String(step.schedule.amount) : "3"
  );

  const [durationError, setDurationError] = useState<string | undefined>();
  const [untilError, setUntilError] = useState<string | undefined>();

  const [untilZone, setUntilZone] = useState(readPreferredZone);

  const [untilDay, setUntilDay] = useState(() => {
    const initial =
      step.schedule.kind === "until"
        ? step.schedule.until
        : DateTime.addDuration(DateTime.nowUnsafe(), "1 days");

    return dayIn(initial, untilZone);
  });

  const [untilTime, setUntilTime] = useState(() => {
    const initial =
      step.schedule.kind === "until"
        ? step.schedule.until
        : DateTime.addDuration(DateTime.nowUnsafe(), "1 days");

    return clockIn(initial, untilZone);
  });

  useEffect(() => {
    if (step.schedule.kind === "duration") {
      onValidationErrorChange(durationError ?? null);
    } else {
      onValidationErrorChange(untilError ?? null);
    }
  }, [durationError, onValidationErrorChange, step.schedule.kind, untilError]);

  const fallbackDate = useMemo(
    () => DateTime.toDateUtc(DateTime.makeUnsafe("2026-01-01T12:00:00Z")),
    []
  );

  const zones = useMemo(() => {
    const safeDate = isValidIsoDate(untilDay)
      ? new Date(`${untilDay}T12:00:00Z`)
      : fallbackDate;

    return zonesOn(Number.isNaN(safeDate.getTime()) ? fallbackDate : safeDate);
  }, [fallbackDate, untilDay]);

  const zoneOptions = useMemo<readonly SearchablePickerOption[]>(
    () =>
      zones.map((z) => ({
        detail: z.name,
        id: z.id,
        label: `${z.city} (${z.offset})`,
        searchText: `${z.city} ${z.name} ${z.id} ${z.offset}`,
      })),
    [zones]
  );

  const updateUntilSchedule = (
    nextDay: string,
    nextTime: string,
    nextZone: string
  ) => {
    if (!isValidIsoDate(nextDay)) {
      setUntilError("Enter a valid date as YYYY-MM-DD.");

      return;
    }

    const normalizedTime = typedTime(nextTime);

    if (normalizedTime === undefined) {
      setUntilError("Enter a valid 24-hour time such as 09:00.");

      return;
    }

    const resolved = momentOf(nextDay, normalizedTime, nextZone);

    if (Option.isNone(resolved)) {
      setUntilError("Enter a valid date and time for this time zone.");

      return;
    }

    setUntilError(undefined);
    onChange({
      ...step,
      schedule: {
        kind: "until",
        until: resolved.value.at,
      },
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-base font-medium text-kumo-strong">
          Wait mode
        </legend>
        <div className="flex flex-col gap-2">
          <RadioOptionCard
            checked={step.schedule.kind === "duration"}
            description="Pause for a number of minutes, hours, or days."
            disabled={readOnly}
            groupName={modeGroupName}
            label="For a duration"
            onSelect={() => {
              setDurationText("3");
              setDurationError(undefined);
              setUntilError(undefined);
              onChange({
                ...step,
                schedule: { amount: 3, kind: "duration", unit: "days" },
              });
            }}
          />
          <RadioOptionCard
            checked={step.schedule.kind === "until"}
            description="Hold until a chosen date and time in an IANA time zone."
            disabled={readOnly}
            groupName={modeGroupName}
            label="Until a date and time"
            onSelect={() => {
              const target = DateTime.addDuration(
                DateTime.nowUnsafe(),
                "1 days"
              );

              setDurationError(undefined);
              setUntilError(undefined);
              setUntilDay(dayIn(target, untilZone));
              setUntilTime(clockIn(target, untilZone));
              onChange({
                ...step,
                schedule: { kind: "until", until: target },
              });
            }}
          />
        </div>
      </fieldset>

      {step.schedule.kind === "duration" ? (
        <div className="flex flex-col gap-1.5">
          <label
            className="text-base font-medium text-kumo-strong"
            htmlFor={amountId}
            id={amountLabelId}
          >
            Duration
          </label>
          <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-2">
            <Input
              aria-describedby={
                durationError === undefined ? undefined : durationErrorId
              }
              aria-invalid={durationError !== undefined || undefined}
              aria-labelledby={amountLabelId}
              className={`${INPUT_CLASS} tabular-nums ${durationError === undefined ? "" : "!ring-kumo-danger"}`}
              disabled={readOnly}
              id={amountId}
              max={MAX_WAIT_DURATION_AMOUNT}
              min={1}
              onChange={(event) => {
                const raw = event.target.value;
                setDurationText(raw);

                const trimmed = raw.trim();
                const parsed = Number(trimmed);

                if (
                  trimmed === "" ||
                  !Number.isInteger(parsed) ||
                  parsed < 1 ||
                  parsed > MAX_WAIT_DURATION_AMOUNT
                ) {
                  setDurationError(
                    `Enter a whole number between 1 and ${MAX_WAIT_DURATION_AMOUNT}.`
                  );

                  return;
                }

                setDurationError(undefined);
                onChange({
                  ...step,
                  schedule: {
                    amount: parsed,
                    kind: "duration",
                    unit:
                      step.schedule.kind === "duration"
                        ? step.schedule.unit
                        : "days",
                  },
                });
              }}
              type="number"
              value={durationText}
            />
            <LabeledSelect
              aria-label="Duration unit"
              className="w-full"
              disabled={readOnly}
              items={WAIT_UNIT_ITEMS}
              onValueChange={(value) => {
                if (Predicate.isString(value) && isWaitUnit(value)) {
                  onChange({
                    ...step,
                    schedule: {
                      amount:
                        step.schedule.kind === "duration"
                          ? step.schedule.amount
                          : 1,
                      kind: "duration",
                      unit: value,
                    },
                  });
                }
              }}
              value={step.schedule.unit}
            >
              {WAIT_UNITS.map((unit) => (
                <LabeledSelect.Option key={unit.value} value={unit.value}>
                  {unit.label}
                </LabeledSelect.Option>
              ))}
            </LabeledSelect>
          </div>
          {durationError === undefined ? (
            <p className="text-xs text-kumo-subtle">
              If the automation is paused, elapsed waits run once resumed.
            </p>
          ) : (
            <p
              className="text-xs text-kumo-danger"
              id={durationErrorId}
              role="alert"
            >
              {durationError}
            </p>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label
                className="text-base font-medium text-kumo-strong"
                htmlFor={dateId}
                id={dateLabelId}
              >
                Date
              </label>
              <Input
                aria-describedby={
                  untilError === undefined ? undefined : untilErrorId
                }
                aria-invalid={untilError !== undefined || undefined}
                aria-labelledby={dateLabelId}
                className={`${INPUT_CLASS} ${untilError === undefined ? "" : "!ring-kumo-danger"}`}
                disabled={readOnly}
                id={dateId}
                onChange={(event) => {
                  const nextDay = event.target.value;
                  setUntilDay(nextDay);
                  updateUntilSchedule(nextDay, untilTime, untilZone);
                }}
                type="date"
                value={untilDay}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label
                className="text-base font-medium text-kumo-strong"
                htmlFor={timeId}
                id={timeLabelId}
              >
                Time (24-hour)
              </label>
              <Input
                aria-describedby={
                  untilError === undefined ? undefined : untilErrorId
                }
                aria-invalid={untilError !== undefined || undefined}
                aria-labelledby={timeLabelId}
                className={`${INPUT_CLASS} ${untilError === undefined ? "" : "!ring-kumo-danger"}`}
                disabled={readOnly}
                id={timeId}
                onChange={(event) => {
                  const nextTime = event.target.value;
                  setUntilTime(nextTime);
                  updateUntilSchedule(untilDay, nextTime, untilZone);
                }}
                placeholder="09:00"
                value={untilTime}
              />
            </div>
          </div>

          {untilError === undefined ? null : (
            <p
              className="text-xs text-kumo-danger"
              id={untilErrorId}
              role="alert"
            >
              {untilError}
            </p>
          )}

          <InspectorSearchableField
            disabled={readOnly}
            emptyMessage="No time zones match."
            itemPlural="time zones"
            itemSingular="time zone"
            label="Time zone"
            onSelect={(value) => {
              setUntilZone(value);
              persistZone(value);
              updateUntilSchedule(untilDay, untilTime, value);
            }}
            options={zoneOptions}
            placeholder="Choose a time zone"
            searchPlaceholder="Search city or time zone…"
            value={untilZone}
          />

          <p className="text-xs text-kumo-subtle">
            If this date and time has already passed when a contact reaches this
            step, Mailquilt skips the wait and continues immediately. Your time
            zone choice is saved in this browser.
          </p>
        </div>
      )}
    </div>
  );
};

const BranchFieldValueConditionControl = ({
  condition,
  fieldItems,
  lookup,
  onChange,
  onErrorChange,
  readOnly,
  step,
}: {
  readonly condition: Extract<
    Extract<AutomationStep, { readonly kind: "branch" }>["condition"],
    { readonly kind: "field_value" }
  >;
  readonly fieldItems: Record<string, string>;
  readonly lookup: AutomationLookup;
  readonly onChange: (
    next: Extract<AutomationStep, { readonly kind: "branch" }>
  ) => void;
  readonly onErrorChange: (message: string | undefined) => void;
  readonly readOnly: boolean;
  readonly step: Extract<AutomationStep, { readonly kind: "branch" }>;
}) => {
  const fieldValId = useId();
  const fieldValLabelId = useId();
  const fieldValErrorId = useId();

  const [fieldValText, setFieldValText] = useState(
    condition.value === null ? "" : String(condition.value)
  );

  const [fieldValError, setFieldValError] = useState<string | undefined>();

  const selectedField = lookup.fields.find(
    (item) => item.key === condition.fieldKey
  );

  if (lookup.fields.length === 0) {
    return (
      <p className="text-sm text-kumo-subtle">
        No custom fields yet. Create a custom field under Contacts first.
      </p>
    );
  }

  const renderValueField = () => {
    if (!operatorNeedsValue(condition.operator)) {
      return null;
    }

    if (selectedField?.type === "boolean") {
      return (
        <LabeledSelect
          className="w-full"
          disabled={readOnly}
          items={BOOLEAN_VALUE_ITEMS}
          label="Value"
          onValueChange={(value) => {
            if (value === "true" || value === "false") {
              setFieldValError(undefined);
              onErrorChange(undefined);
              onChange({
                ...step,
                condition: { ...condition, value: value === "true" },
              });
            }
          }}
          value={condition.value === true ? "true" : "false"}
        >
          <LabeledSelect.Option value="true">Yes</LabeledSelect.Option>
          <LabeledSelect.Option value="false">No</LabeledSelect.Option>
        </LabeledSelect>
      );
    }

    return (
      <div className="flex flex-col gap-1.5">
        <label
          className="text-base font-medium text-kumo-strong"
          htmlFor={fieldValId}
          id={fieldValLabelId}
        >
          Value
        </label>
        <Input
          aria-describedby={
            fieldValError === undefined ? undefined : fieldValErrorId
          }
          aria-invalid={fieldValError !== undefined || undefined}
          aria-labelledby={fieldValLabelId}
          className={`${INPUT_CLASS} ${fieldValError === undefined ? "" : "!ring-kumo-danger"}`}
          disabled={readOnly}
          id={fieldValId}
          onChange={(event) => {
            const raw = event.target.value;
            setFieldValText(raw);
            const parsed = parseTypedFieldValue(selectedField, raw);

            if (!parsed.ok) {
              setFieldValError(parsed.error);
              onErrorChange(parsed.error);

              return;
            }

            setFieldValError(undefined);
            onErrorChange(undefined);
            onChange({
              ...step,
              condition: { ...condition, value: parsed.value },
            });
          }}
          placeholder={
            selectedField?.type === "date" ? "YYYY-MM-DD" : "Enter value"
          }
          type={selectedField?.type === "date" ? "date" : "text"}
          value={fieldValText}
        />
        {fieldValError === undefined ? null : (
          <p
            className="text-xs text-kumo-danger"
            id={fieldValErrorId}
            role="alert"
          >
            {fieldValError}
          </p>
        )}
      </div>
    );
  };

  return (
    <>
      <LabeledSelect
        className="w-full"
        disabled={readOnly}
        items={fieldItems}
        label="Contact field"
        onValueChange={(value) => {
          const found = lookup.fields.find((item) => item.key === value);

          if (found !== undefined) {
            setFieldValError(undefined);
            onErrorChange(undefined);

            const nextVal = operatorNeedsValue(condition.operator)
              ? starterFieldValue(found)
              : null;

            setFieldValText(nextVal === null ? "" : String(nextVal));
            onChange({
              ...step,
              condition: {
                ...condition,
                fieldKey: found.key,
                value: nextVal,
              },
            });
          }
        }}
        value={condition.fieldKey}
      >
        {lookup.fields.map((item) => (
          <LabeledSelect.Option key={item.id} value={item.key}>
            {item.name}
          </LabeledSelect.Option>
        ))}
      </LabeledSelect>

      <LabeledSelect
        className="w-full"
        disabled={readOnly}
        items={BRANCH_OPERATOR_LABELS}
        label="Operator"
        onValueChange={(value) => {
          if (Predicate.isString(value) && isBranchOperator(value)) {
            setFieldValError(undefined);
            onErrorChange(undefined);

            const nextVal = operatorNeedsValue(value)
              ? (condition.value ?? starterFieldValue(selectedField))
              : null;

            setFieldValText(nextVal === null ? "" : String(nextVal));
            onChange({
              ...step,
              condition: {
                ...condition,
                operator: value,
                value: nextVal,
              },
            });
          }
        }}
        value={condition.operator}
      >
        {BRANCH_OPERATORS.map((op) => (
          <LabeledSelect.Option key={op} value={op}>
            {BRANCH_OPERATOR_LABELS[op]}
          </LabeledSelect.Option>
        ))}
      </LabeledSelect>

      {renderValueField()}
    </>
  );
};

const BranchEventPropertyConditionControl = ({
  condition,
  eventNames,
  onChange,
  onErrorChange,
  readOnly,
  step,
  triggerEventName,
}: {
  readonly condition: Extract<
    Extract<AutomationStep, { readonly kind: "branch" }>["condition"],
    { readonly kind: "event_property" }
  >;
  readonly eventNames: readonly EventNameSummary[];
  readonly onChange: (
    next: Extract<AutomationStep, { readonly kind: "branch" }>
  ) => void;
  readonly onErrorChange: (message: string | undefined) => void;
  readonly readOnly: boolean;
  readonly step: Extract<AutomationStep, { readonly kind: "branch" }>;
  readonly triggerEventName: typeof EventName.Type | undefined;
}) => {
  const propKeyId = useId();
  const propKeyLabelId = useId();
  const propKeyErrorId = useId();
  const propValId = useId();
  const propValLabelId = useId();

  const [propKeyText, setPropKeyText] = useState(String(condition.propertyKey));
  const [propKeyError, setPropKeyError] = useState<string | undefined>();

  const [propValText, setPropValText] = useState(
    condition.value === null ? "" : String(condition.value)
  );

  const propertySuggestions = useMemo(
    () => validPropertyKeysForEvent(eventNames, triggerEventName),
    [eventNames, triggerEventName]
  );

  return (
    <>
      <div className="flex flex-col gap-1.5">
        <label
          className="text-base font-medium text-kumo-strong"
          htmlFor={propKeyId}
          id={propKeyLabelId}
        >
          Property name
        </label>
        <Input
          aria-describedby={
            propKeyError === undefined ? undefined : propKeyErrorId
          }
          aria-invalid={propKeyError !== undefined || undefined}
          aria-labelledby={propKeyLabelId}
          className={`${INPUT_CLASS} font-mono ${propKeyError === undefined ? "" : "!ring-kumo-danger"}`}
          disabled={readOnly}
          id={propKeyId}
          onChange={(event) => {
            const raw = event.target.value;
            setPropKeyText(raw);
            const parsed = decodePropertyKey(raw);

            if (Option.isSome(parsed)) {
              setPropKeyError(undefined);
              onErrorChange(undefined);
              onChange({
                ...step,
                condition: { ...condition, propertyKey: parsed.value },
              });
            } else {
              const message =
                "Use letters, numbers, dots, underscores, or hyphens.";

              setPropKeyError(message);
              onErrorChange(message);
            }
          }}
          placeholder="plan"
          spellCheck={false}
          value={propKeyText}
        />
        <QuickPickSuggestions
          activeValue={propKeyText}
          disabled={readOnly}
          label="Known properties"
          onSelect={(key) => {
            const parsed = decodePropertyKey(key);

            if (Option.isSome(parsed)) {
              setPropKeyText(key);
              setPropKeyError(undefined);
              onErrorChange(undefined);
              onChange({
                ...step,
                condition: { ...condition, propertyKey: parsed.value },
              });
            }
          }}
          suggestions={propertySuggestions}
        />
        {propKeyError === undefined ? null : (
          <p
            className="text-xs text-kumo-danger"
            id={propKeyErrorId}
            role="alert"
          >
            {propKeyError}
          </p>
        )}
      </div>

      <LabeledSelect
        className="w-full"
        disabled={readOnly}
        items={BRANCH_OPERATOR_LABELS}
        label="Operator"
        onValueChange={(value) => {
          if (Predicate.isString(value) && isBranchOperator(value)) {
            onChange({
              ...step,
              condition: {
                ...condition,
                operator: value,
                value: operatorNeedsValue(value)
                  ? (condition.value ?? "")
                  : null,
              },
            });
          }
        }}
        value={condition.operator}
      >
        {BRANCH_OPERATORS.map((op) => (
          <LabeledSelect.Option key={op} value={op}>
            {BRANCH_OPERATOR_LABELS[op]}
          </LabeledSelect.Option>
        ))}
      </LabeledSelect>

      {operatorNeedsValue(condition.operator) ? (
        <div className="flex flex-col gap-1.5">
          <label
            className="text-sm font-medium text-kumo-strong"
            htmlFor={propValId}
            id={propValLabelId}
          >
            Value
          </label>
          <Input
            aria-labelledby={propValLabelId}
            className={INPUT_CLASS}
            disabled={readOnly}
            id={propValId}
            onChange={(event) => {
              const raw = event.target.value;
              setPropValText(raw);
              onChange({
                ...step,
                condition: {
                  ...condition,
                  value: parseEventPropertyScalar(raw),
                },
              });
            }}
            value={propValText}
          />
        </div>
      ) : null}
    </>
  );
};

const MissingSendTrackingBanner = ({
  onEnableSendTracking,
  readOnly,
  targetSend,
  trackingKind,
}: {
  readonly onEnableSendTracking?: (
    targetSend: AutomationSendStep,
    kind: "clicks" | "opens"
  ) => void;
  readonly readOnly: boolean;
  readonly targetSend: AutomationSendStep | undefined;
  readonly trackingKind: "clicks" | "opens";
}) => {
  if (targetSend === undefined) {
    return null;
  }

  const disabled =
    trackingKind === "clicks"
      ? !targetSend.trackClicks
      : !targetSend.trackOpens;

  if (!disabled) {
    return null;
  }

  const targetLabel =
    targetSend.subject.trim() === "" ? "this email" : `“${targetSend.subject}”`;

  const kindWord = trackingKind === "clicks" ? "Click" : "Open";

  return (
    <Banner role="alert" variant="alert">
      <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
        <p className="text-xs leading-relaxed">
          {kindWord} tracking is off on {targetLabel}, so every contact will
          take the No path.
        </p>
        {!readOnly && onEnableSendTracking !== undefined ? (
          <Button
            onClick={() => onEnableSendTracking(targetSend, trackingKind)}
            size="sm"
            type="button"
            variant="secondary"
          >
            Turn on {kindWord.toLowerCase()} tracking
          </Button>
        ) : null}
      </div>
    </Banner>
  );
};

const BranchConditionFields = ({
  earlierSends,
  eventNames,
  lookup,
  onChange,
  onEnableSendTracking,
  onValidationErrorChange,
  readOnly,
  step,
  triggerEventName,
}: {
  readonly earlierSends: readonly AutomationSendStep[];
  readonly eventNames: readonly EventNameSummary[];
  readonly lookup: AutomationLookup;
  readonly onChange: (
    next: Extract<AutomationStep, { readonly kind: "branch" }>
  ) => void;
  readonly onEnableSendTracking?: (
    targetSend: AutomationSendStep,
    kind: "clicks" | "opens"
  ) => void;
  readonly onValidationErrorChange: (message: string | null) => void;
  readonly readOnly: boolean;
  readonly step: Extract<AutomationStep, { readonly kind: "branch" }>;
  readonly triggerEventName: typeof EventName.Type | undefined;
}) => {
  const urlId = useId();
  const urlLabelId = useId();
  const urlErrorId = useId();
  const { condition } = step;

  const [clickedUrlText, setClickedUrlText] = useState(
    condition.kind === "clicked_step" ? (condition.url ?? "") : ""
  );

  const [activeError, setActiveError] = useState<string | undefined>();
  const [prevConditionKind, setPrevConditionKind] = useState(condition.kind);

  if (prevConditionKind !== condition.kind) {
    setPrevConditionKind(condition.kind);
    setActiveError(undefined);
    setClickedUrlText(
      condition.kind === "clicked_step" ? (condition.url ?? "") : ""
    );
  }

  useEffect(() => {
    onValidationErrorChange(activeError ?? null);
  }, [activeError, onValidationErrorChange]);

  const sendItems = useMemo(
    () =>
      toSelectRecord(
        earlierSends.map(
          (s) =>
            [
              s.id,
              s.subject.trim() === "" ? "Untitled email" : s.subject,
            ] as const
        )
      ),
    [earlierSends]
  );

  const tagOptions = useMemo<readonly SearchablePickerOption[]>(
    () => lookup.tags.map((item) => ({ id: item.id, label: item.name })),
    [lookup.tags]
  );

  const fieldItems = useMemo(
    () =>
      toSelectRecord(
        lookup.fields.map((item) => [item.key, item.name] as const)
      ),
    [lookup.fields]
  );

  if (condition.kind === "clicked_step" || condition.kind === "opened_step") {
    if (earlierSends.length === 0) {
      return (
        <p className="text-sm text-kumo-danger" role="alert">
          Add a Send email step before this branch to check clicks or opens.
        </p>
      );
    }

    const targetSend = earlierSends.find((s) => s.id === condition.stepId);
    const trackingKind = condition.kind === "clicked_step" ? "clicks" : "opens";

    return (
      <>
        <LabeledSelect
          className="w-full"
          disabled={readOnly}
          items={sendItems}
          label="Email to check"
          onValueChange={(value) => {
            const found = earlierSends.find((s) => s.id === value);

            if (found !== undefined) {
              onChange({
                ...step,
                condition: { ...condition, stepId: found.id },
              });
            }
          }}
          value={condition.stepId}
        >
          {earlierSends.map((send) => (
            <LabeledSelect.Option key={send.id} value={send.id}>
              {sendItems[send.id]}
            </LabeledSelect.Option>
          ))}
        </LabeledSelect>

        <MissingSendTrackingBanner
          onEnableSendTracking={onEnableSendTracking}
          readOnly={readOnly}
          targetSend={targetSend}
          trackingKind={trackingKind}
        />

        {condition.kind === "clicked_step" ? (
          <div className="flex flex-col gap-1.5">
            <label
              className="text-base font-medium text-kumo-strong"
              htmlFor={urlId}
              id={urlLabelId}
            >
              Specific link URL (optional)
            </label>
            <Input
              aria-describedby={
                activeError === undefined ? undefined : urlErrorId
              }
              aria-invalid={activeError !== undefined || undefined}
              aria-labelledby={urlLabelId}
              className={`${INPUT_CLASS} ${activeError === undefined ? "" : "!ring-kumo-danger"}`}
              disabled={readOnly}
              id={urlId}
              onChange={(event) => {
                const raw = event.target.value;
                setClickedUrlText(raw);
                const trimmed = raw.trim();

                if (trimmed === "") {
                  setActiveError(undefined);
                  onChange({
                    ...step,
                    condition: { ...condition, url: null },
                  });
                } else if (isValidHttpUrl(trimmed)) {
                  setActiveError(undefined);
                  onChange({
                    ...step,
                    condition: { ...condition, url: trimmed },
                  });
                } else {
                  setActiveError("Enter a valid http:// or https:// URL.");
                }
              }}
              placeholder="Any tracked link"
              type="url"
              value={clickedUrlText}
            />
            {activeError === undefined ? null : (
              <p
                className="text-xs text-kumo-danger"
                id={urlErrorId}
                role="alert"
              >
                {activeError}
              </p>
            )}
          </div>
        ) : (
          <OpenDetectionRadioGroup
            disabled={readOnly}
            excludeMachineOpens={condition.excludeMachineOpens}
            onChange={(excludeMachineOpens) =>
              onChange({
                ...step,
                condition: { ...condition, excludeMachineOpens },
              })
            }
          />
        )}
      </>
    );
  }

  if (condition.kind === "has_tag") {
    if (lookup.tags.length === 0) {
      return (
        <p className="text-sm text-kumo-subtle">
          No tags yet. Create a tag under Contacts first.
        </p>
      );
    }

    return (
      <InspectorSearchableField
        disabled={readOnly}
        emptyMessage="No tags match."
        itemPlural="tags"
        itemSingular="tag"
        label="Tag"
        onSelect={(value) => {
          const found = lookup.tags.find((item) => item.id === value);

          if (found !== undefined) {
            onChange({
              ...step,
              condition: { kind: "has_tag", tagId: found.id },
            });
          }
        }}
        options={tagOptions}
        placeholder="Choose a tag"
        searchPlaceholder="Filter tags…"
        value={condition.tagId}
      />
    );
  }

  if (condition.kind === "field_value") {
    return (
      <BranchFieldValueConditionControl
        condition={condition}
        fieldItems={fieldItems}
        lookup={lookup}
        onChange={onChange}
        onErrorChange={setActiveError}
        readOnly={readOnly}
        step={step}
      />
    );
  }

  return (
    <BranchEventPropertyConditionControl
      condition={condition}
      eventNames={eventNames}
      onChange={onChange}
      onErrorChange={setActiveError}
      readOnly={readOnly}
      step={step}
      triggerEventName={triggerEventName}
    />
  );
};

const BranchStepInspectorBody = ({
  definition,
  eventNames,
  lookup,
  onChange,
  onEnableSendTracking,
  onValidationErrorChange,
  readOnly,
  step,
}: {
  readonly definition: AutomationDefinition;
  readonly eventNames: readonly EventNameSummary[];
  readonly lookup: AutomationLookup;
  readonly onChange: (
    next: Extract<AutomationStep, { readonly kind: "branch" }>
  ) => void;
  readonly onEnableSendTracking?: (
    targetSend: AutomationSendStep,
    kind: "clicks" | "opens"
  ) => void;
  readonly onValidationErrorChange: (message: string | null) => void;
  readonly readOnly: boolean;
  readonly step: Extract<AutomationStep, { readonly kind: "branch" }>;
}) => {
  const earlierSends = useMemo(
    () => earlierSendStepsFor(definition, step.id),
    [definition, step.id]
  );

  const handleConditionKindChange = (nextKind: BranchConditionKind) => {
    const fallbackSendId = earlierSends.at(-1)?.id ?? step.id;

    if (nextKind === "clicked_step") {
      onChange({
        ...step,
        condition: { kind: "clicked_step", stepId: fallbackSendId, url: null },
      });

      return;
    }

    if (nextKind === "opened_step") {
      onChange({
        ...step,
        condition: {
          excludeMachineOpens: true,
          kind: "opened_step",
          stepId: fallbackSendId,
        },
      });

      return;
    }

    if (nextKind === "has_tag") {
      onChange({
        ...step,
        condition: {
          kind: "has_tag",
          tagId: lookup.tags.at(0)?.id ?? PLACEHOLDER_TAG_ID,
        },
      });

      return;
    }

    if (nextKind === "field_value") {
      onChange({
        ...step,
        condition: {
          fieldKey: lookup.fields.at(0)?.key ?? "custom_field",
          kind: "field_value",
          operator: "is_set",
          value: null,
        },
      });

      return;
    }

    onChange({
      ...step,
      condition: {
        kind: "event_property",
        operator: "is_set",
        propertyKey: "plan",
        value: null,
      },
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <LabeledSelect
        className="w-full"
        disabled={readOnly}
        items={BRANCH_CONDITION_LABELS}
        label="Condition"
        onValueChange={(value) => {
          if (Predicate.isString(value) && isBranchConditionKind(value)) {
            handleConditionKindChange(value);
          }
        }}
        value={step.condition.kind}
      >
        {BRANCH_CONDITION_KINDS.map((kind) => (
          <LabeledSelect.Option key={kind} value={kind}>
            {BRANCH_CONDITION_LABELS[kind]}
          </LabeledSelect.Option>
        ))}
      </LabeledSelect>

      {step.condition.kind === "opened_step" ? (
        <MppWarningBanner kind="branch" />
      ) : null}

      <BranchConditionFields
        earlierSends={earlierSends}
        eventNames={eventNames}
        lookup={lookup}
        onChange={onChange}
        onEnableSendTracking={onEnableSendTracking}
        onValidationErrorChange={onValidationErrorChange}
        readOnly={readOnly}
        step={step}
        triggerEventName={
          definition.trigger.kind === "event_recorded"
            ? definition.trigger.eventName
            : undefined
        }
      />
    </div>
  );
};

const TagStepInspectorBody = ({
  lookup,
  onChange,
  readOnly,
  step,
}: {
  readonly lookup: AutomationLookup;
  readonly onChange: (
    next: Extract<AutomationStep, { readonly kind: "add_tag" | "remove_tag" }>
  ) => void;
  readonly readOnly: boolean;
  readonly step: Extract<
    AutomationStep,
    { readonly kind: "add_tag" | "remove_tag" }
  >;
}) => {
  const tagOptions = useMemo<readonly SearchablePickerOption[]>(
    () => lookup.tags.map((item) => ({ id: item.id, label: item.name })),
    [lookup.tags]
  );

  const selectedTag = lookup.tags.find((item) => item.id === step.tagId);

  return (
    <div className="flex flex-col gap-4">
      <LabeledSelect
        className="w-full"
        disabled={readOnly}
        items={TAG_ACTION_ITEMS}
        label="Action"
        onValueChange={(value) => {
          if (value === "add_tag" || value === "remove_tag") {
            onChange({ ...step, kind: value });
          }
        }}
        value={step.kind}
      >
        <LabeledSelect.Option value="add_tag">Add tag</LabeledSelect.Option>
        <LabeledSelect.Option value="remove_tag">
          Remove tag
        </LabeledSelect.Option>
      </LabeledSelect>

      {lookup.tags.length === 0 ? (
        <p className="text-sm text-kumo-subtle">
          No tags yet. Create a tag under Contacts first.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          <InspectorSearchableField
            disabled={readOnly}
            emptyMessage="No tags match."
            itemPlural="tags"
            itemSingular="tag"
            label="Tag"
            onSelect={(value) => {
              const found = lookup.tags.find((item) => item.id === value);

              if (found !== undefined) {
                onChange({ ...step, tagId: found.id });
              }
            }}
            options={tagOptions}
            placeholder="Choose a tag"
            searchPlaceholder="Filter tags…"
            value={step.tagId}
          />

          {selectedTag === undefined ? null : (
            <div className="flex flex-wrap gap-1.5">
              <span className="mq-tag-chip">{selectedTag.name}</span>
            </div>
          )}

          <p className="text-xs text-kumo-subtle">
            Tag changes can trigger other automations up to 5 hops deep and
            never re-trigger this automation.
          </p>
        </div>
      )}
    </div>
  );
};

const starterFieldValue = (field: ContactField | undefined) => {
  if (field?.type === "boolean") {
    return true;
  }

  if (field?.type === "number") {
    return 0;
  }

  if (field?.type === "date") {
    return dayIn(DateTime.nowUnsafe(), viewerZone());
  }

  return "";
};

const UpdateFieldStepInspectorBody = ({
  lookup,
  onChange,
  onValidationErrorChange,
  readOnly,
  step,
}: {
  readonly lookup: AutomationLookup;
  readonly onChange: (
    next: Extract<AutomationStep, { readonly kind: "update_field" }>
  ) => void;
  readonly onValidationErrorChange: (message: string | null) => void;
  readonly readOnly: boolean;
  readonly step: Extract<AutomationStep, { readonly kind: "update_field" }>;
}) => {
  const opGroupName = useId();
  const valueId = useId();
  const valueLabelId = useId();
  const valueErrorId = useId();

  const [rawValue, setRawValue] = useState(
    step.value === null ? "" : String(step.value)
  );

  const [valError, setValError] = useState<string | undefined>();

  useEffect(() => {
    onValidationErrorChange(valError ?? null);
  }, [onValidationErrorChange, valError]);

  const fieldItems = useMemo(
    () =>
      toSelectRecord(
        lookup.fields.map((item) => [item.key, item.name] as const)
      ),
    [lookup.fields]
  );

  const selectedField = lookup.fields.find((f) => f.key === step.fieldKey);
  const isClearMode = step.value === null;

  const renderValueControl = () => {
    if (isClearMode) {
      return null;
    }

    if (selectedField?.type === "boolean") {
      return (
        <LabeledSelect
          className="w-full"
          disabled={readOnly}
          items={BOOLEAN_VALUE_ITEMS}
          label="Value"
          onValueChange={(value) => {
            if (value === "true" || value === "false") {
              onChange({ ...step, value: value === "true" });
            }
          }}
          value={step.value === true ? "true" : "false"}
        >
          <LabeledSelect.Option value="true">Yes</LabeledSelect.Option>
          <LabeledSelect.Option value="false">No</LabeledSelect.Option>
        </LabeledSelect>
      );
    }

    return (
      <div className="flex flex-col gap-1.5">
        <label
          className="text-base font-medium text-kumo-strong"
          htmlFor={valueId}
          id={valueLabelId}
        >
          Value
        </label>
        <Input
          aria-describedby={valError === undefined ? undefined : valueErrorId}
          aria-invalid={valError !== undefined || undefined}
          aria-labelledby={valueLabelId}
          className={`${INPUT_CLASS} ${valError === undefined ? "" : "!ring-kumo-danger"}`}
          disabled={readOnly}
          id={valueId}
          onChange={(event) => {
            const raw = event.target.value;
            setRawValue(raw);
            const parsed = parseTypedFieldValue(selectedField, raw);

            if (!parsed.ok) {
              setValError(parsed.error);

              return;
            }

            setValError(undefined);
            onChange({ ...step, value: parsed.value });
          }}
          placeholder={
            selectedField?.type === "date" ? "YYYY-MM-DD" : "Enter value"
          }
          type={selectedField?.type === "date" ? "date" : "text"}
          value={rawValue}
        />
        {valError === undefined ? null : (
          <p
            className="text-xs text-kumo-danger"
            id={valueErrorId}
            role="alert"
          >
            {valError}
          </p>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      {lookup.fields.length === 0 ? (
        <p className="text-sm text-kumo-subtle">
          No custom fields yet. Create a custom field under Contacts first.
        </p>
      ) : (
        <LabeledSelect
          className="w-full"
          disabled={readOnly}
          items={fieldItems}
          label="Contact field"
          onValueChange={(value) => {
            const found = lookup.fields.find((item) => item.key === value);

            if (found !== undefined) {
              setValError(undefined);
              setRawValue("");
              onChange({ ...step, fieldKey: found.key, value: null });
            }
          }}
          value={step.fieldKey}
        >
          {lookup.fields.map((item) => (
            <LabeledSelect.Option key={item.id} value={item.key}>
              {item.name}
            </LabeledSelect.Option>
          ))}
        </LabeledSelect>
      )}

      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-sm font-medium text-kumo-strong">
          Operation
        </legend>
        <div className="flex flex-col gap-2">
          <RadioOptionCard
            checked={!isClearMode}
            description="Write a value to this contact field."
            disabled={readOnly}
            groupName={opGroupName}
            label="Set value"
            onSelect={() => {
              const starter = starterFieldValue(selectedField);
              setValError(undefined);
              setRawValue(String(starter));
              onChange({ ...step, value: starter });
            }}
          />
          <RadioOptionCard
            checked={isClearMode}
            description="Clear this contact field."
            disabled={readOnly}
            groupName={opGroupName}
            label="Clear value"
            onSelect={() => {
              setValError(undefined);
              setRawValue("");
              onChange({ ...step, value: null });
            }}
          />
        </div>
      </fieldset>

      {renderValueControl()}
    </div>
  );
};

const inspectorHeadingFor = (
  target: InspectorTarget,
  definition: AutomationDefinition,
  selectedStep: AutomationStep | undefined
) => {
  if (target.kind === "trigger") {
    return TRIGGER_KIND_LABELS[definition.trigger.kind];
  }

  if (selectedStep?.kind === "send") {
    return selectedStep.subject.trim() === ""
      ? "Untitled email"
      : selectedStep.subject;
  }

  return STEP_KIND_LABELS[selectedStep?.kind ?? "exit"];
};

const shouldLoadEventNames = (
  target: InspectorTarget,
  definition: AutomationDefinition,
  selectedStep: AutomationStep | undefined
) => {
  if (target.kind === "trigger") {
    return definition.trigger.kind === "event_recorded";
  }

  return (
    selectedStep?.kind === "branch" &&
    selectedStep.condition.kind === "event_property"
  );
};

const InspectorContent = ({
  automationId,
  automationProviderConnectionId,
  copiedTemplateName,
  definition,
  eventNames,
  lookup,
  onOpenEditor,
  onOpenPreview,
  onOpenTemplatePicker,
  onOpenTestSend,
  onUpdateProviderConnection,
  onUpdateStep,
  onUpdateTrigger,
  onValidationErrorChange,
  organizationId,
  readOnly,
  selectedStep,
  sendRevision,
  target,
}: {
  readonly automationId: AutomationId;
  readonly automationProviderConnectionId?: ProviderConnectionId | null;
  readonly copiedTemplateName: string | undefined;
  readonly definition: AutomationDefinition;
  readonly eventNames: readonly EventNameSummary[];
  readonly lookup: AutomationLookup;
  readonly onOpenEditor: (trigger: HTMLButtonElement | null) => void;
  readonly onOpenPreview: (trigger: HTMLButtonElement | null) => void;
  readonly onOpenTemplatePicker: (trigger: HTMLButtonElement | null) => void;
  readonly onOpenTestSend: (trigger: HTMLButtonElement | null) => void;
  readonly onUpdateProviderConnection?: (
    connectionId: ProviderConnectionId
  ) => void;
  readonly onUpdateStep: (step: AutomationStep) => void;
  readonly onUpdateTrigger: (trigger: AutomationTrigger) => void;
  readonly onValidationErrorChange: (message: string | null) => void;
  readonly organizationId: Organization["id"];
  readonly readOnly: boolean;
  readonly selectedStep: AutomationStep | undefined;
  readonly sendRevision: number;
  readonly target: InspectorTarget;
}) => {
  if (target.kind === "trigger") {
    return (
      <TriggerInspectorBody
        automationProviderConnectionId={automationProviderConnectionId}
        eventNames={eventNames}
        key="trigger"
        lookup={lookup}
        onChange={onUpdateTrigger}
        onUpdateProviderConnection={onUpdateProviderConnection}
        onValidationErrorChange={onValidationErrorChange}
        readOnly={readOnly}
        trigger={definition.trigger}
      />
    );
  }

  if (selectedStep?.kind === "send") {
    let clicks = false;
    let opens = false;

    for (const candidate of definition.steps) {
      if (candidate.kind !== "branch") {
        continue;
      }

      if (
        candidate.condition.kind === "clicked_step" &&
        candidate.condition.stepId === selectedStep.id
      ) {
        clicks = true;
      }

      if (
        candidate.condition.kind === "opened_step" &&
        candidate.condition.stepId === selectedStep.id
      ) {
        opens = true;
      }
    }

    return (
      <SendStepInspectorBody
        automationProviderConnectionId={automationProviderConnectionId}
        copiedTemplateName={copiedTemplateName}
        dependentBranches={{ clicks, opens }}
        key={`${selectedStep.id}:${sendRevision}`}
        lookup={lookup}
        onChange={onUpdateStep}
        onOpenEditor={onOpenEditor}
        onOpenPreview={onOpenPreview}
        onOpenTemplatePicker={onOpenTemplatePicker}
        onOpenTestSend={onOpenTestSend}
        onValidationErrorChange={onValidationErrorChange}
        readOnly={readOnly}
        step={selectedStep}
      />
    );
  }

  if (selectedStep?.kind === "wait") {
    return (
      <WaitStepInspectorBody
        automationId={automationId}
        key={`${organizationId}:${automationId}:${selectedStep.id}`}
        onChange={onUpdateStep}
        onValidationErrorChange={onValidationErrorChange}
        organizationId={organizationId}
        readOnly={readOnly}
        step={selectedStep}
      />
    );
  }

  if (selectedStep?.kind === "branch") {
    return (
      <BranchStepInspectorBody
        definition={definition}
        eventNames={eventNames}
        key={selectedStep.id}
        lookup={lookup}
        onChange={onUpdateStep}
        onEnableSendTracking={(targetSend, kind) => {
          onUpdateStep(
            kind === "clicks"
              ? { ...targetSend, trackClicks: true }
              : { ...targetSend, trackOpens: true }
          );
        }}
        onValidationErrorChange={onValidationErrorChange}
        readOnly={readOnly}
        step={selectedStep}
      />
    );
  }

  if (selectedStep?.kind === "add_tag" || selectedStep?.kind === "remove_tag") {
    return (
      <TagStepInspectorBody
        key={selectedStep.id}
        lookup={lookup}
        onChange={onUpdateStep}
        readOnly={readOnly}
        step={selectedStep}
      />
    );
  }

  if (selectedStep?.kind === "update_field") {
    return (
      <UpdateFieldStepInspectorBody
        key={selectedStep.id}
        lookup={lookup}
        onChange={onUpdateStep}
        onValidationErrorChange={onValidationErrorChange}
        readOnly={readOnly}
        step={selectedStep}
      />
    );
  }

  return (
    <p className="text-sm text-kumo-subtle">
      Ends this contact’s automation run immediately when reached.
    </p>
  );
};

const inspectorChromeFor = (
  target: InspectorTarget,
  definition: AutomationDefinition,
  selectedStep: AutomationStep | undefined
) => {
  const stepLabel = STEP_KIND_LABELS[selectedStep?.kind ?? "exit"];

  return {
    ariaLabel:
      target.kind === "trigger"
        ? "Trigger inspector"
        : `${stepLabel} step inspector`,
    heading: inspectorHeadingFor(target, definition, selectedStep),
    kicker: target.kind === "trigger" ? "Trigger" : `${stepLabel} step`,
  };
};

const SendStepModalSuite = ({
  automationId,
  document,
  editorOpen,
  fields,
  onCloseEditor,
  onSaveEditor,
  onTemplatePicked,
  organization,
  previewDialog,
  step,
  subDialogTriggerRef,
  templateDialog,
  testDialog,
}: {
  readonly automationId: AutomationId;
  readonly document: BlocksDocument | null;
  readonly editorOpen: boolean;
  readonly fields: readonly ContactField[];
  readonly onCloseEditor: () => void;
  readonly onSaveEditor: (next: {
    readonly document: BlocksDocument | null;
    readonly html: string;
    readonly text: string | null;
  }) => void;
  readonly onTemplatePicked: (copied: {
    readonly document: BlocksDocument | null;
    readonly html: string;
    readonly subject: string | null;
    readonly templateName: string;
    readonly text: string | null;
  }) => void;
  readonly organization: Organization;
  readonly previewDialog: ReturnType<typeof useDialog>;
  readonly step: AutomationSendStep;
  readonly subDialogTriggerRef: React.RefObject<HTMLElement | null>;
  readonly templateDialog: ReturnType<typeof useDialog>;
  readonly testDialog: ReturnType<typeof useDialog>;
}) => (
  <>
    <SendStepTemplatePickerDialog
      finalFocus={subDialogTriggerRef}
      key={templateDialog.key}
      onExited={templateDialog.handleExited}
      onOpenChange={templateDialog.handleOpenChange}
      onPicked={onTemplatePicked}
      open={templateDialog.open}
      organization={organization}
    />

    <SendStepPreviewDialog
      finalFocus={subDialogTriggerRef}
      key={previewDialog.key}
      onExited={previewDialog.handleExited}
      onOpenChange={previewDialog.handleOpenChange}
      open={previewDialog.open}
      organization={organization}
      step={step}
    />

    <SendStepTestDialog
      automationId={automationId}
      finalFocus={subDialogTriggerRef}
      key={testDialog.key}
      onExited={testDialog.handleExited}
      onOpenChange={testDialog.handleOpenChange}
      open={testDialog.open}
      organization={organization}
      step={step}
    />

    <SendStepEmailEditorDialog
      fields={fields}
      finalFocus={subDialogTriggerRef}
      initialDocument={document}
      key={step.id}
      onClose={onCloseEditor}
      onSave={onSaveEditor}
      open={editorOpen}
      organization={organization}
      step={step}
    />
  </>
);

const InspectorFooter = ({
  canDeleteStep,
  definition,
  onClose,
  onDeleteStep,
  onMoveStep,
  selectedStep,
}: {
  readonly canDeleteStep: boolean;
  readonly definition: AutomationDefinition;
  readonly onClose: () => void;
  readonly onDeleteStep: (
    stepId: StepId,
    triggerEl?: HTMLElement | null
  ) => void;
  readonly onMoveStep: (stepId: StepId, direction: "down" | "up") => void;
  readonly selectedStep: AutomationStep | undefined;
}) => {
  const moveUpRef = useRef<HTMLButtonElement>(null);
  const moveDownRef = useRef<HTMLButtonElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  const lastMoveDirectionRef = useRef<"down" | "up" | null>(null);

  const canMoveUp =
    canDeleteStep &&
    selectedStep !== undefined &&
    canMoveStepUp(definition, selectedStep.id);

  const canMoveDown =
    canDeleteStep &&
    selectedStep !== undefined &&
    canMoveStepDown(definition, selectedStep.id);

  const showReorderControls =
    selectedStep !== undefined && (canMoveUp || canMoveDown);

  useEffect(() => {
    const direction = lastMoveDirectionRef.current;

    if (direction === null) {
      return;
    }

    lastMoveDirectionRef.current = null;

    if (direction === "up" && !canMoveUp) {
      if (canMoveDown) {
        moveDownRef.current?.focus();
      } else {
        doneRef.current?.focus();
      }
    } else if (direction === "down" && !canMoveDown) {
      if (canMoveUp) {
        moveUpRef.current?.focus();
      } else {
        doneRef.current?.focus();
      }
    }
  }, [canMoveDown, canMoveUp]);

  return (
    <div className="flex shrink-0 flex-col gap-2 border-t border-kumo-hairline bg-kumo-base px-5 py-3 max-xl:px-4 max-xl:pb-sheet-bottom">
      {showReorderControls ? (
        <div className="grid grid-cols-2 gap-2">
          <Button
            aria-label="Move step up"
            className="w-full justify-center max-xl:h-10 max-xl:text-base"
            disabled={!canMoveUp}
            onClick={() => {
              lastMoveDirectionRef.current = "up";
              onMoveStep(selectedStep.id, "up");
            }}
            ref={moveUpRef}
            size="sm"
            type="button"
            variant="secondary"
          >
            Move up
          </Button>
          <Button
            aria-label="Move step down"
            className="w-full justify-center max-xl:h-10 max-xl:text-base"
            disabled={!canMoveDown}
            onClick={() => {
              lastMoveDirectionRef.current = "down";
              onMoveStep(selectedStep.id, "down");
            }}
            ref={moveDownRef}
            size="sm"
            type="button"
            variant="secondary"
          >
            Move down
          </Button>
        </div>
      ) : null}
      <div className="flex items-center justify-between gap-2 max-xl:flex-col-reverse max-xl:items-stretch">
        {canDeleteStep && selectedStep !== undefined ? (
          <Button
            className="max-xl:h-11 max-xl:w-full max-xl:justify-center max-xl:text-base"
            onClick={(event) =>
              onDeleteStep(selectedStep.id, event.currentTarget)
            }
            size="sm"
            type="button"
            variant="secondary-destructive"
          >
            Delete step
          </Button>
        ) : (
          <span />
        )}
        <Button
          className="max-xl:h-11 max-xl:w-full max-xl:justify-center max-xl:text-base"
          onClick={onClose}
          ref={doneRef}
          size="sm"
          type="button"
          variant="primary"
        >
          Done
        </Button>
      </div>
    </div>
  );
};

const useInspectorKeydown = ({
  anyModalOpen,
  asideRef,
  requestClose,
}: {
  readonly anyModalOpen: boolean;
  readonly asideRef: React.RefObject<HTMLElement | null>;
  readonly requestClose: () => void;
}) => {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (anyModalOpen) {
        return;
      }

      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        document.querySelector("[data-popup-open]") === null
      ) {
        event.preventDefault();
        requestClose();

        return;
      }

      trapMobileInspectorTab(event, asideRef.current);
    };

    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  }, [anyModalOpen, asideRef, requestClose]);
};

const useInvalidEditCloseGuard = ({
  invalidCloseRequestCount,
  keepEditingBtnRef,
  onClose,
  onValidationErrorChange,
  returnFocusRef,
  targetKey,
}: {
  readonly invalidCloseRequestCount: number;
  readonly keepEditingBtnRef: React.RefObject<HTMLButtonElement | null>;
  readonly onClose: () => void;
  readonly onValidationErrorChange:
    | ((message: string | null) => void)
    | undefined;
  readonly returnFocusRef: React.RefObject<HTMLElement | null>;
  readonly targetKey: string;
}) => {
  const [activeValidationError, setActiveValidationError] = useState<
    string | null
  >(null);

  const [confirmDiscardInvalid, setConfirmDiscardInvalid] = useState(false);

  const [trackedCloseRequestCount, setTrackedCloseRequestCount] = useState(
    invalidCloseRequestCount
  );

  const [trackedTargetKey, setTrackedTargetKey] = useState(targetKey);

  if (trackedTargetKey !== targetKey) {
    setTrackedTargetKey(targetKey);
    setActiveValidationError(null);
    setConfirmDiscardInvalid(false);
  }

  if (trackedCloseRequestCount !== invalidCloseRequestCount) {
    setTrackedCloseRequestCount(invalidCloseRequestCount);

    if (activeValidationError !== null) {
      setConfirmDiscardInvalid(true);
    }
  }

  useEffect(() => {
    if (confirmDiscardInvalid) {
      keepEditingBtnRef.current?.focus();
    }
  }, [confirmDiscardInvalid, keepEditingBtnRef]);

  const reportValidationError = useMemo(
    () => (message: string | null) => {
      setActiveValidationError(message);

      if (message === null) {
        setConfirmDiscardInvalid(false);
      }

      onValidationErrorChange?.(message);
    },
    [onValidationErrorChange]
  );

  const forceClose = useMemo(
    () => () => {
      setConfirmDiscardInvalid(false);
      onClose();
      returnFocusRef.current?.focus();
    },
    [onClose, returnFocusRef]
  );

  const requestClose = useMemo(
    () => () => {
      if (activeValidationError !== null) {
        setConfirmDiscardInvalid(true);

        return;
      }

      forceClose();
    },
    [activeValidationError, forceClose]
  );

  return {
    activeValidationError,
    confirmDiscardInvalid,
    dismissConfirm: () => setConfirmDiscardInvalid(false),
    forceClose,
    reportValidationError,
    requestClose,
  };
};

const InvalidEditBanner = ({
  error,
  keepEditingBtnRef,
  onDiscard,
  onKeepEditing,
  visible,
}: {
  readonly error: string | null;
  readonly keepEditingBtnRef: React.RefObject<HTMLButtonElement | null>;
  readonly onDiscard: () => void;
  readonly onKeepEditing: () => void;
  readonly visible: boolean;
}) => {
  if (!visible || error === null) {
    return null;
  }

  return (
    <div className="shrink-0 border-t border-kumo-hairline bg-kumo-base px-5 py-3 max-xl:px-4">
      <Banner role="alert" variant="alert">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <p className="text-xs font-medium">
            This field isn’t valid and hasn’t been applied yet: {error}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={onKeepEditing}
              ref={keepEditingBtnRef}
              size="sm"
              type="button"
              variant="secondary"
            >
              Keep editing
            </Button>
            <Button onClick={onDiscard} size="sm" type="button" variant="ghost">
              Discard invalid edit
            </Button>
          </div>
        </div>
      </Banner>
    </div>
  );
};

/**
 * Slide-over right inspector (desktop >= 1280px) and fixed bottom sheet over
 * `--mq-scrim` (mobile/tablet < 1280px) for configuring the Trigger and all 7
 * ADR 0026 Step types.
 */
export const StepInspector = ({
  automationId,
  automationProviderConnectionId,
  definition,
  invalidCloseRequestCount = 0,
  lookup,
  onClose,
  onDeleteStep,
  onMoveStep,
  onUpdateProviderConnection,
  onUpdateStep,
  onUpdateTrigger,
  onValidationErrorChange,
  organization,
  readOnly,
  returnFocusRef,
  suppressEscape = false,
  target,
}: {
  readonly automationId: AutomationId;
  readonly automationProviderConnectionId?: ProviderConnectionId | null;
  readonly definition: AutomationDefinition;
  readonly invalidCloseRequestCount?: number;
  readonly lookup: AutomationLookup;
  readonly onClose: () => void;
  readonly onDeleteStep: (
    stepId: StepId,
    triggerEl?: HTMLElement | null
  ) => void;
  readonly onMoveStep: (stepId: StepId, direction: "down" | "up") => void;
  readonly onUpdateProviderConnection?: (
    connectionId: ProviderConnectionId
  ) => void;
  readonly onUpdateStep: (step: AutomationStep) => void;
  readonly onUpdateTrigger: (trigger: AutomationTrigger) => void;
  readonly onValidationErrorChange?: (message: string | null) => void;
  readonly organization: Organization;
  readonly readOnly: boolean;
  readonly returnFocusRef: React.RefObject<HTMLElement | null>;
  readonly suppressEscape?: boolean;
  readonly target: InspectorTarget;
}) => {
  const asideRef = useRef<HTMLElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const keepEditingBtnRef = useRef<HTMLButtonElement>(null);
  const isMobileSheet = useMediaQuery("(max-width: 1279px)", false);

  const [templateNamesByStep, setTemplateNamesByStep] = useState<
    Readonly<Record<string, string>>
  >({});

  const [sendRevisionByStep, setSendRevisionByStep] = useState<
    Readonly<Record<string, number>>
  >({});

  const templateDialog = useDialog();
  const previewDialog = useDialog();
  const testDialog = useDialog();
  const [editorOpen, setEditorOpen] = useState(false);
  const subDialogTriggerRef = useRef<HTMLElement | null>(null);

  const selectedStep =
    target.kind === "step"
      ? definition.steps.find((item) => item.id === target.stepId)
      : undefined;

  const eventNamesQuery = useEventNames(
    organization.id,
    shouldLoadEventNames(target, definition, selectedStep)
  );

  const targetKey =
    target.kind === "trigger" ? "trigger" : `step:${target.stepId}`;

  const {
    activeValidationError,
    confirmDiscardInvalid,
    dismissConfirm,
    forceClose,
    reportValidationError,
    requestClose,
  } = useInvalidEditCloseGuard({
    invalidCloseRequestCount,
    keepEditingBtnRef,
    onClose,
    onValidationErrorChange,
    returnFocusRef,
    targetKey,
  });

  useEffect(() => {
    onValidationErrorChange?.(null);

    if (targetKey !== "") {
      closeBtnRef.current?.focus();
    }
  }, [onValidationErrorChange, targetKey]);

  useEffect(() => {
    if (!isMobileSheet) {
      return;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [isMobileSheet]);

  const anyModalOpen =
    suppressEscape ||
    templateDialog.open ||
    previewDialog.open ||
    testDialog.open ||
    editorOpen;

  useInspectorKeydown({ anyModalOpen, asideRef, requestClose });

  const handleClose = requestClose;

  if (target.kind === "step" && selectedStep === undefined) {
    return null;
  }

  const { ariaLabel, heading, kicker } = inspectorChromeFor(
    target,
    definition,
    selectedStep
  );

  const canDeleteStep =
    target.kind === "step" && selectedStep !== undefined && !readOnly;

  const copiedTemplateName =
    selectedStep === undefined
      ? undefined
      : templateNamesByStep[selectedStep.id];

  const sendRevision =
    selectedStep === undefined ? 0 : (sendRevisionByStep[selectedStep.id] ?? 0);

  return (
    <>
      <div
        aria-hidden="true"
        className="fixed inset-0 z-60 bg-(--mq-scrim) xl:hidden"
        onClick={handleClose}
      />
      <aside
        aria-label={ariaLabel}
        className="mq-auto-inspector"
        ref={asideRef}
        {...(isMobileSheet
          ? ({ "aria-modal": true, role: "dialog" } as const)
          : {})}
      >
        <span
          aria-hidden="true"
          className="mx-auto mt-2 block h-1 w-9 shrink-0 rounded-full bg-kumo-line xl:hidden"
        />
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-kumo-hairline px-5 py-3.5 max-xl:px-4">
          <div className="min-w-0">
            <p className="text-xs font-medium text-kumo-subtle">{kicker}</p>
            <h2
              className="mt-0.5 truncate font-display text-display-xs font-semibold text-kumo-strong"
              title={heading}
            >
              {heading}
            </h2>
          </div>
          <Button
            aria-label="Close inspector"
            onClick={handleClose}
            ref={closeBtnRef}
            size="sm"
            type="button"
            variant="ghost"
          >
            <XIcon aria-hidden="true" className="size-4" />
          </Button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-4 pb-6 max-xl:px-4">
          <InspectorContent
            automationId={automationId}
            automationProviderConnectionId={automationProviderConnectionId}
            copiedTemplateName={copiedTemplateName}
            definition={definition}
            eventNames={eventNamesQuery.data ?? []}
            lookup={lookup}
            onOpenEditor={(triggerBtn) => {
              subDialogTriggerRef.current = triggerBtn;
              setEditorOpen(true);
            }}
            onOpenPreview={(triggerBtn) => {
              subDialogTriggerRef.current = triggerBtn;
              previewDialog.setOpen(true);
            }}
            onOpenTemplatePicker={(triggerBtn) => {
              subDialogTriggerRef.current = triggerBtn;
              templateDialog.setOpen(true);
            }}
            onOpenTestSend={(triggerBtn) => {
              subDialogTriggerRef.current = triggerBtn;
              testDialog.setOpen(true);
            }}
            onUpdateProviderConnection={onUpdateProviderConnection}
            onUpdateStep={onUpdateStep}
            onUpdateTrigger={onUpdateTrigger}
            onValidationErrorChange={reportValidationError}
            organizationId={organization.id}
            readOnly={readOnly}
            selectedStep={selectedStep}
            sendRevision={sendRevision}
            target={target}
          />
        </div>

        <InvalidEditBanner
          error={activeValidationError}
          keepEditingBtnRef={keepEditingBtnRef}
          onDiscard={forceClose}
          onKeepEditing={dismissConfirm}
          visible={confirmDiscardInvalid}
        />

        <InspectorFooter
          canDeleteStep={canDeleteStep}
          definition={definition}
          onClose={handleClose}
          onDeleteStep={onDeleteStep}
          onMoveStep={onMoveStep}
          selectedStep={selectedStep}
        />
      </aside>

      {selectedStep?.kind === "send" ? (
        <SendStepModalSuite
          automationId={automationId}
          document={loadStepDocument(selectedStep)}
          editorOpen={editorOpen}
          fields={lookup.fields}
          onCloseEditor={() => setEditorOpen(false)}
          onSaveEditor={(next) => {
            onUpdateStep({
              ...selectedStep,
              document: encodeStepDocument(next.document),
              html: CampaignHtml.make(next.html),
              text: next.text,
            });
          }}
          onTemplatePicked={(copied) => {
            const nextSubject =
              copied.subject !== null && copied.subject.trim() !== ""
                ? CampaignSubject.make(copied.subject.trim())
                : selectedStep.subject;

            onUpdateStep({
              ...selectedStep,
              document: encodeStepDocument(copied.document),
              html: CampaignHtml.make(copied.html),
              subject: nextSubject,
              text: copied.text,
            });
            setSendRevisionByStep((prev) => ({
              ...prev,
              [selectedStep.id]: (prev[selectedStep.id] ?? 0) + 1,
            }));
            setTemplateNamesByStep((prev) => ({
              ...prev,
              [selectedStep.id]: copied.templateName,
            }));
          }}
          organization={organization}
          previewDialog={previewDialog}
          step={selectedStep}
          subDialogTriggerRef={subDialogTriggerRef}
          templateDialog={templateDialog}
          testDialog={testDialog}
        />
      ) : null}
    </>
  );
};
