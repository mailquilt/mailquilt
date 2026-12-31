import { Input } from "@cloudflare/kumo";
import type { AutomationStep } from "@repo/domain";
import { useEffect, useId, useMemo, useState } from "react";

import { LabeledSelect } from "../../audience/labeled-select.tsx";
import type { SearchablePickerOption } from "../../layout/searchable-picker.tsx";
import type { AutomationLookup } from "../automation-dag.ts";
import {
  BOOLEAN_VALUE_ITEMS,
  INPUT_CLASS,
  InspectorSearchableField,
  parseTypedFieldValue,
  RadioOptionCard,
  SELECT_CLASS,
  starterFieldValue,
  toSelectRecord,
} from "./shared.tsx";

const TAG_ACTION_ITEMS: Record<"add_tag" | "remove_tag", string> = {
  add_tag: "Add tag",
  remove_tag: "Remove tag",
};

export const TagStepInspectorBody = ({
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
  const tagUnresolved = !readOnly && selectedTag === undefined;

  const tagErrorMessage =
    step.kind === "add_tag"
      ? "Choose a tag to apply before publishing this automation."
      : "Choose a tag to remove before publishing this automation.";

  return (
    <div className="flex flex-col gap-4">
      <LabeledSelect
        className={SELECT_CLASS}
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
            errorMessage={tagUnresolved ? tagErrorMessage : undefined}
            invalid={tagUnresolved}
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
            value={step.tagId ?? ""}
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

export const UpdateFieldStepInspectorBody = ({
  lookup,
  onChange,
  onValidationErrorChange,
  readOnly,
  step,
  syncRevision = 0,
}: {
  readonly lookup: AutomationLookup;
  readonly onChange: (
    next: Extract<AutomationStep, { readonly kind: "update_field" }>
  ) => void;
  readonly onValidationErrorChange: (message: string | null) => void;
  readonly readOnly: boolean;
  readonly step: Extract<AutomationStep, { readonly kind: "update_field" }>;
  readonly syncRevision?: number;
}) => {
  const opGroupName = useId();
  const fieldErrorId = useId();
  const valueId = useId();
  const valueLabelId = useId();
  const valueErrorId = useId();

  const [syncedRevision, setSyncedRevision] = useState(syncRevision);

  const [syncedField, setSyncedField] = useState(() => ({
    fieldKey: step.fieldKey,
    value: step.value,
  }));

  const [rawValue, setRawValue] = useState(
    step.value === null ? "" : String(step.value)
  );

  const [valError, setValError] = useState<string | undefined>();

  if (
    syncedRevision !== syncRevision ||
    syncedField.fieldKey !== step.fieldKey ||
    !Object.is(syncedField.value, step.value)
  ) {
    setSyncedRevision(syncRevision);
    setSyncedField({ fieldKey: step.fieldKey, value: step.value });
    setRawValue(step.value === null ? "" : String(step.value));
    setValError(undefined);
  }

  const commitStep = (
    next: Extract<AutomationStep, { readonly kind: "update_field" }>
  ) => {
    setSyncedField({ fieldKey: next.fieldKey, value: next.value });
    onChange(next);
  };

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

  const fieldUnresolved =
    !readOnly && lookup.fields.length > 0 && selectedField === undefined;

  const isClearMode = step.value === null;

  const renderValueControl = () => {
    if (isClearMode) {
      return null;
    }

    if (selectedField?.type === "boolean") {
      return (
        <LabeledSelect
          className={SELECT_CLASS}
          disabled={readOnly}
          items={BOOLEAN_VALUE_ITEMS}
          label="Value"
          onValueChange={(value) => {
            if (value === "true" || value === "false") {
              commitStep({ ...step, value: value === "true" });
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
            commitStep({ ...step, value: parsed.value });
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
                setValError(undefined);
                setRawValue("");
                commitStep({ ...step, fieldKey: found.key, value: null });
              }
            }}
            placeholder="Choose a contact field"
            value={step.fieldKey}
          >
            {lookup.fields.map((item) => (
              <LabeledSelect.Option key={item.id} value={item.key}>
                {item.name}
              </LabeledSelect.Option>
            ))}
          </LabeledSelect>
          {fieldUnresolved ? (
            <p
              className="text-xs text-kumo-danger"
              id={fieldErrorId}
              role="alert"
            >
              Choose a contact field before publishing this automation.
            </p>
          ) : null}
        </div>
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
              commitStep({ ...step, value: starter });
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
              commitStep({ ...step, value: null });
            }}
          />
        </div>
      </fieldset>

      {renderValueControl()}
    </div>
  );
};
