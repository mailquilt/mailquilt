import {
  AutomationStepSchema,
  AutomationTriggerSchema,
  isValidIsoDate,
  MAX_CONTACT_FIELD_TEXT_LENGTH,
  TagIdSchema,
} from "@repo/domain";
import type { ContactField, ProviderConnectionId } from "@repo/domain";
import { DateTime, Option, Schema } from "effect";
import { useId } from "react";

import { dayIn, viewerZone } from "../../campaigns/schedule-time.ts";
import { WarningIcon } from "../../icons/icons.tsx";
import { SearchablePicker } from "../../layout/searchable-picker.tsx";
import type { SearchablePickerOption } from "../../layout/searchable-picker.tsx";
import type { AutomationLookup } from "../automation-dag.ts";

export const INPUT_CLASS =
  "w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg";

export const SELECT_CLASS =
  "min-w-0 max-w-full w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg";

export const PLACEHOLDER_TAG_ID = TagIdSchema.make(
  "tag_00000000000000000000000000"
);

export const BOOLEAN_VALUE_ITEMS = { false: "No", true: "Yes" } as const;

const MAX_EVENT_SUGGESTIONS = 8;

const MAX_TRIGGER_URL_LENGTH = 4096;

const decodeAutomationTrigger = Schema.decodeUnknownOption(
  AutomationTriggerSchema
);

const decodeAutomationStep = Schema.decodeUnknownOption(AutomationStepSchema);

export const isValidHttpUrl = (value: string) =>
  Option.isSome(
    decodeAutomationTrigger({
      kind: "link_clicked",
      reEntry: "once",
      url: value,
    })
  );

export const triggerUrlErrorMessage = (value: string) => {
  if (value.includes("\0")) {
    return "URLs cannot contain NUL characters.";
  }

  if (value.trim().length > MAX_TRIGGER_URL_LENGTH) {
    return `Use at most ${MAX_TRIGGER_URL_LENGTH} characters.`;
  }

  return "Enter a valid http:// or https:// URL.";
};

export const isValidEventPropertyValue = (
  value: boolean | number | string | null
) =>
  Option.isSome(
    decodeAutomationStep({
      condition: {
        kind: "event_property",
        operator: "eq",
        propertyKey: "p",
        value,
      },
      id: "b_1",
      kind: "branch",
      noStepId: null,
      yesStepId: null,
    })
  );

export const toSelectRecord = (
  entries: readonly (readonly [string, string])[]
) => Object.fromEntries(entries);

export const parseTypedFieldValue = (
  field: ContactField | undefined,
  raw: string
) => {
  if (field === undefined || field.type === "text") {
    const valid = Option.isSome(
      decodeAutomationTrigger({
        fieldKey: "a",
        kind: "field_changed",
        reEntry: "once",
        value: raw,
      })
    );

    if (!valid) {
      if (raw.includes("\0")) {
        return {
          error: "Value cannot contain NUL characters.",
          ok: false as const,
        };
      }

      if (raw.length > MAX_CONTACT_FIELD_TEXT_LENGTH) {
        return {
          error: `Use at most ${MAX_CONTACT_FIELD_TEXT_LENGTH} characters.`,
          ok: false as const,
        };
      }

      return { error: "Enter a valid text value.", ok: false as const };
    }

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

export const starterFieldValue = (field: ContactField | undefined) => {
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

export const resolveAutomationDefaultConnection = (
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

export const InspectorSearchableField = ({
  disabled,
  emptyMessage,
  errorMessage,
  invalid = false,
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
  readonly errorMessage?: string | undefined;
  readonly invalid?: boolean | undefined;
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
  const errorId = useId();
  const selected = options.find((item) => item.id === value);
  const showError = invalid && errorMessage !== undefined;

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-base font-medium text-kumo-strong" id={labelId}>
        {label}
      </span>
      <SearchablePicker
        aria-describedby={showError ? errorId : undefined}
        aria-labelledby={labelId}
        disabled={disabled}
        emptyMessage={emptyMessage}
        invalid={invalid}
        itemPlural={itemPlural}
        itemSingular={itemSingular}
        label={label}
        mode="single"
        onSelect={onSelect}
        options={options}
        searchPlaceholder={searchPlaceholder}
        triggerClassName="min-w-0 max-w-full w-full max-sm:h-11 pointer-coarse:h-11"
        triggerDataEmpty={selected === undefined}
        triggerValue={selected?.label ?? placeholder}
        value={value}
      />
      {showError ? (
        <p className="text-xs text-kumo-danger" id={errorId} role="alert">
          {errorMessage}
        </p>
      ) : null}
    </div>
  );
};

export const MppWarningBanner = ({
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

export const RadioOptionCard = ({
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

export const OpenDetectionRadioGroup = ({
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

export const QuickPickSuggestions = ({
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
