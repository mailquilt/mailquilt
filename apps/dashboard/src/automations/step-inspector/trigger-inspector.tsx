import { Input } from "@cloudflare/kumo";
import { EventName, ListIdSchema } from "@repo/domain";
import type {
  AutomationTrigger,
  EventNameSummary,
  ProviderConnectionId,
} from "@repo/domain";
import { Option, Predicate, Schema } from "effect";
import { useEffect, useId, useMemo, useState } from "react";

import { LabeledSelect } from "../../audience/labeled-select.tsx";
import type { SearchablePickerOption } from "../../layout/searchable-picker.tsx";
import { TRIGGER_KIND_LABELS } from "../automation-dag.ts";
import type {
  AutomationLookup,
  ReEntryPolicy,
  TriggerKind,
} from "../automation-dag.ts";
import {
  INPUT_CLASS,
  InspectorSearchableField,
  isValidHttpUrl,
  MppWarningBanner,
  OpenDetectionRadioGroup,
  parseTypedFieldValue,
  PLACEHOLDER_TAG_ID,
  QuickPickSuggestions,
  RadioOptionCard,
  resolveAutomationDefaultConnection,
  SELECT_CLASS,
  toSelectRecord,
  triggerUrlErrorMessage,
} from "./shared.tsx";

const PLACEHOLDER_LIST_ID = ListIdSchema.make("lst_00000000000000000000000000");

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

const OPTIONAL_BOOLEAN_ITEMS = {
  __any__: "Any value change",
  false: "No",
  true: "Yes",
} as const;

const decodeEventName = Schema.decodeUnknownOption(EventName);

const isTriggerKind = (value: string): value is TriggerKind =>
  TRIGGER_KINDS.some((kind) => kind === value);

const TriggerFieldSelect = ({
  fieldItems,
  fieldKey,
  lookup,
  onSelectField,
  readOnly,
}: {
  readonly fieldItems: Record<string, string>;
  readonly fieldKey: string | null;
  readonly lookup: AutomationLookup;
  readonly onSelectField: (fieldKey: string) => void;
  readonly readOnly: boolean;
}) => {
  const fieldErrorId = useId();

  if (lookup.fields.length === 0) {
    return (
      <p className="text-sm text-kumo-subtle">
        No custom fields yet. Create a custom field under Contacts first.
      </p>
    );
  }

  const fieldUnresolved =
    !readOnly && !lookup.fields.some((item) => item.key === fieldKey);

  return (
    <div className="flex flex-col gap-1.5">
      <LabeledSelect
        aria-describedby={fieldUnresolved ? fieldErrorId : undefined}
        aria-invalid={fieldUnresolved || undefined}
        className={`${SELECT_CLASS} ${fieldUnresolved ? "!ring-kumo-danger" : ""}`}
        disabled={readOnly}
        items={fieldItems}
        label="Contact field"
        onValueChange={(value) => {
          const found = lookup.fields.find((item) => item.key === value);

          if (found !== undefined) {
            onSelectField(found.key);
          }
        }}
        placeholder="Choose a contact field"
        value={fieldKey}
      >
        {lookup.fields.map((item) => (
          <LabeledSelect.Option key={item.id} value={item.key}>
            {item.name}
          </LabeledSelect.Option>
        ))}
      </LabeledSelect>
      {fieldUnresolved ? (
        <p className="text-xs text-kumo-danger" id={fieldErrorId} role="alert">
          Choose a contact field before publishing this automation.
        </p>
      ) : null}
    </div>
  );
};

const FieldChangedTriggerControls = ({
  fieldItems,
  fieldValError,
  lookup,
  onChange,
  onFieldValError,
  readOnly,
  syncRevision,
  trigger,
}: {
  readonly fieldItems: Record<string, string>;
  readonly fieldValError: string | undefined;
  readonly lookup: AutomationLookup;
  readonly onChange: (next: AutomationTrigger) => void;
  readonly onFieldValError: (message: string | undefined) => void;
  readonly readOnly: boolean;
  readonly syncRevision: number;
  readonly trigger: Extract<
    AutomationTrigger,
    { readonly kind: "field_changed" }
  >;
}) => {
  const fieldValId = useId();
  const fieldValLabelId = useId();
  const fieldValErrorId = useId();

  const [syncedRevision, setSyncedRevision] = useState(syncRevision);

  const [syncedField, setSyncedField] = useState(() => ({
    fieldKey: trigger.fieldKey,
    value: trigger.value,
  }));

  const [rawValue, setRawValue] = useState(
    trigger.value === null ? "" : String(trigger.value)
  );

  if (
    syncedRevision !== syncRevision ||
    syncedField.fieldKey !== trigger.fieldKey ||
    !Object.is(syncedField.value, trigger.value)
  ) {
    setSyncedRevision(syncRevision);
    setSyncedField({ fieldKey: trigger.fieldKey, value: trigger.value });
    setRawValue(trigger.value === null ? "" : String(trigger.value));
  }

  const commitFieldTrigger = (
    next: Extract<AutomationTrigger, { readonly kind: "field_changed" }>
  ) => {
    setSyncedField({ fieldKey: next.fieldKey, value: next.value });
    onChange(next);
  };

  const selectedField = lookup.fields.find(
    (item) => item.key === trigger.fieldKey
  );

  return (
    <>
      <TriggerFieldSelect
        fieldItems={fieldItems}
        fieldKey={trigger.fieldKey}
        lookup={lookup}
        onSelectField={(nextKey) => {
          onFieldValError(undefined);
          setRawValue("");
          commitFieldTrigger({
            ...trigger,
            fieldKey: nextKey,
            value: null,
          });
        }}
        readOnly={readOnly}
      />

      {selectedField?.type === "boolean" ? (
        <LabeledSelect
          className={SELECT_CLASS}
          disabled={readOnly}
          items={OPTIONAL_BOOLEAN_ITEMS}
          label="Match specific value (optional)"
          onValueChange={(value) => {
            onFieldValError(undefined);

            if (value === "true" || value === "false") {
              commitFieldTrigger({ ...trigger, value: value === "true" });
            } else {
              commitFieldTrigger({ ...trigger, value: null });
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
                commitFieldTrigger({ ...trigger, value: null });

                return;
              }

              const parsed = parseTypedFieldValue(selectedField, raw);

              if (!parsed.ok) {
                onFieldValError(parsed.error);

                return;
              }

              onFieldValError(undefined);
              commitFieldTrigger({ ...trigger, value: parsed.value });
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

const EventRecordedTriggerControl = ({
  eventError,
  eventNames,
  onChange,
  onEventError,
  readOnly,
  syncRevision,
  trigger,
}: {
  readonly eventError: string | undefined;
  readonly eventNames: readonly EventNameSummary[];
  readonly onChange: (next: AutomationTrigger) => void;
  readonly onEventError: (message: string | undefined) => void;
  readonly readOnly: boolean;
  readonly syncRevision: number;
  readonly trigger: Extract<
    AutomationTrigger,
    { readonly kind: "event_recorded" }
  >;
}) => {
  const eventId = useId();
  const eventLabelId = useId();
  const eventErrorId = useId();
  const [syncedRevision, setSyncedRevision] = useState(syncRevision);
  const [syncedEventName, setSyncedEventName] = useState(trigger.eventName);
  const [eventText, setEventText] = useState(String(trigger.eventName));

  if (
    syncedRevision !== syncRevision ||
    syncedEventName !== trigger.eventName
  ) {
    setSyncedRevision(syncRevision);
    setSyncedEventName(trigger.eventName);
    setEventText(String(trigger.eventName));
  }

  const commitEventName = (nextName: typeof EventName.Type) => {
    setSyncedEventName(nextName);
    onChange({ ...trigger, eventName: nextName });
  };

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
            commitEventName(parsed.value);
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
            commitEventName(parsed.value);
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
  syncRevision,
  trigger,
  urlError,
}: {
  readonly onChange: (next: AutomationTrigger) => void;
  readonly onUrlError: (message: string | undefined) => void;
  readonly readOnly: boolean;
  readonly syncRevision: number;
  readonly trigger: Extract<
    AutomationTrigger,
    { readonly kind: "link_clicked" }
  >;
  readonly urlError: string | undefined;
}) => {
  const urlId = useId();
  const urlLabelId = useId();
  const urlErrorId = useId();
  const [syncedRevision, setSyncedRevision] = useState(syncRevision);
  const [syncedUrl, setSyncedUrl] = useState(trigger.url);
  const [urlText, setUrlText] = useState(trigger.url ?? "");

  if (syncedRevision !== syncRevision || syncedUrl !== trigger.url) {
    setSyncedRevision(syncRevision);
    setSyncedUrl(trigger.url);
    setUrlText(trigger.url ?? "");
  }

  const commitUrl = (nextUrl: string | null) => {
    setSyncedUrl(nextUrl);
    onChange({ ...trigger, url: nextUrl });
  };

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
            commitUrl(null);

            return;
          }

          if (!isValidHttpUrl(trimmed)) {
            onUrlError(triggerUrlErrorMessage(trimmed));

            return;
          }

          onUrlError(undefined);
          commitUrl(trimmed);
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
  syncRevision,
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
  readonly syncRevision: number;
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
    const listUnresolved =
      !readOnly && !lookup.lists.some((item) => item.id === trigger.listId);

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
            errorMessage={
              listUnresolved
                ? "Choose a list before publishing this automation."
                : undefined
            }
            invalid={listUnresolved}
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
            value={trigger.listId ?? ""}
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

    const tagUnresolved =
      !readOnly && !lookup.tags.some((item) => item.id === trigger.tagId);

    return (
      <InspectorSearchableField
        disabled={readOnly}
        emptyMessage="No tags match."
        errorMessage={
          tagUnresolved
            ? "Choose a tag before publishing this automation."
            : undefined
        }
        invalid={tagUnresolved}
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
        value={trigger.tagId ?? ""}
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
        syncRevision={syncRevision}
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
        syncRevision={syncRevision}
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
        syncRevision={syncRevision}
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

const triggerValueChanged = (
  previous: AutomationTrigger,
  next: AutomationTrigger
) => {
  if (previous.kind !== next.kind) {
    return true;
  }

  if (previous.kind === "event_recorded" && next.kind === "event_recorded") {
    return previous.eventName !== next.eventName;
  }

  if (previous.kind === "link_clicked" && next.kind === "link_clicked") {
    return previous.url !== next.url;
  }

  if (previous.kind === "field_changed" && next.kind === "field_changed") {
    return (
      previous.fieldKey !== next.fieldKey ||
      !Object.is(previous.value, next.value)
    );
  }

  return false;
};

export const TriggerInspectorBody = ({
  automationProviderConnectionId,
  eventNames,
  lookup,
  onChange,
  onUpdateProviderConnection,
  onValidationErrorChange,
  readOnly,
  syncRevision = 0,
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
  readonly syncRevision?: number;
  readonly trigger: AutomationTrigger;
}) => {
  const reEntryGroupName = useId();
  const [syncedRevision, setSyncedRevision] = useState(syncRevision);
  const [syncedTrigger, setSyncedTrigger] = useState(trigger);
  const [eventError, setEventError] = useState<string | undefined>();
  const [urlError, setUrlError] = useState<string | undefined>();
  const [fieldValError, setFieldValError] = useState<string | undefined>();

  if (
    syncedRevision !== syncRevision ||
    triggerValueChanged(syncedTrigger, trigger)
  ) {
    setSyncedRevision(syncRevision);
    setSyncedTrigger(trigger);
    setEventError(undefined);
    setUrlError(undefined);
    setFieldValError(undefined);
  }

  const commitTrigger = (next: AutomationTrigger) => {
    setSyncedTrigger(next);
    onChange(next);
  };

  useEffect(() => {
    onValidationErrorChange(eventError ?? urlError ?? fieldValError ?? null);
  }, [eventError, fieldValError, onValidationErrorChange, urlError]);

  const handleKindChange = (nextKind: TriggerKind) => {
    setEventError(undefined);
    setUrlError(undefined);
    setFieldValError(undefined);
    const { reEntry } = trigger;

    if (nextKind === "list_joined") {
      commitTrigger({
        kind: "list_joined",
        listId: lookup.lists.at(0)?.id ?? PLACEHOLDER_LIST_ID,
        reEntry,
      });

      return;
    }

    if (nextKind === "tag_added" || nextKind === "tag_removed") {
      commitTrigger({
        kind: nextKind,
        reEntry,
        tagId: lookup.tags.at(0)?.id ?? PLACEHOLDER_TAG_ID,
      });

      return;
    }

    if (nextKind === "field_changed") {
      commitTrigger({
        fieldKey: lookup.fields.at(0)?.key ?? "custom_field",
        kind: "field_changed",
        reEntry,
        value: null,
      });

      return;
    }

    if (nextKind === "event_recorded") {
      commitTrigger({
        eventName: EventName.make("signed_up"),
        kind: "event_recorded",
        reEntry,
      });

      return;
    }

    if (nextKind === "link_clicked") {
      commitTrigger({
        kind: "link_clicked",
        reEntry,
        url: null,
      });

      return;
    }

    commitTrigger({
      excludeMachineOpens: true,
      kind: "email_opened",
      reEntry,
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <LabeledSelect
        className={SELECT_CLASS}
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
        onChange={commitTrigger}
        onEventError={setEventError}
        onFieldValError={setFieldValError}
        onUrlError={setUrlError}
        readOnly={readOnly}
        syncRevision={syncRevision}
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
            className={SELECT_CLASS}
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
