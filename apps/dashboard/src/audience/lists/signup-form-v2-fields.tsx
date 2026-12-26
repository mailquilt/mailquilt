import { Button, Checkbox, Input, LinkButton } from "@cloudflare/kumo";
import type {
  ContactField,
  List,
  ListId,
  SignupFormFieldConfig,
  SignupFormSpamProtection,
} from "@repo/domain";
import {
  MAX_SIGNUP_FORM_ADDITIONAL_LISTS,
  MAX_SIGNUP_FORM_FIELDS,
} from "@repo/domain";
import { useId, useMemo } from "react";

import { SquareChip } from "../../brand/quilt-block.tsx";
import { CaretDownIcon, CaretUpIcon, XIcon } from "../../icons/icons.tsx";
import { CardRadioGroup, Radio } from "../../layout/radio.tsx";
import { SearchablePicker } from "../../layout/searchable-picker.tsx";
import type { SearchablePickerOption } from "../../layout/searchable-picker.tsx";

const FIELD_TYPE_LABELS: Readonly<Record<ContactField["type"], string>> = {
  boolean: "Checkbox",
  date: "Date",
  number: "Number",
  text: "Text",
};

/**
 * Configures which Organization custom fields appear on a List's hosted signup
 * page, their order, optional display label override, and required flag.
 */
export const SignupFormCustomFieldsSection = ({
  availableFields,
  error,
  fields,
  onChange,
}: {
  availableFields: readonly ContactField[];
  error?: string | undefined;
  fields: readonly SignupFormFieldConfig[];
  onChange: (next: readonly SignupFormFieldConfig[]) => void;
}) => {
  const pickerLabelId = useId();
  const pickerId = useId();

  const fieldByKey = useMemo(
    () => new Map(availableFields.map((field) => [field.key, field])),
    [availableFields]
  );

  const selectedKeys = useMemo(
    () => new Set(fields.map((field) => field.fieldKey)),
    [fields]
  );

  const remainingOptions = useMemo<readonly SearchablePickerOption[]>(
    () =>
      availableFields
        .filter((field) => !selectedKeys.has(field.key))
        .map((field) => ({
          detail: FIELD_TYPE_LABELS[field.type],
          id: field.key,
          label: field.name,
          searchText: `${field.name} ${field.key} ${field.type}`,
        })),
    [availableFields, selectedKeys]
  );

  const moveField = (index: number, delta: -1 | 1) => {
    const target = index + delta;

    if (target < 0 || target >= fields.length) {
      return;
    }

    const next = [...fields];
    const current = next[index];
    const swapped = next[target];

    if (current === undefined || swapped === undefined) {
      return;
    }

    next[index] = swapped;
    next[target] = current;
    onChange(next);
  };

  const updateField = (
    index: number,
    patch: Partial<Pick<SignupFormFieldConfig, "label" | "required">>
  ) => {
    const next = fields.map((item, idx) =>
      idx === index ? { ...item, ...patch } : item
    );

    onChange(next);
  };

  const removeField = (index: number) => {
    onChange(fields.filter((_, idx) => idx !== index));
  };

  const canAddMore =
    fields.length < MAX_SIGNUP_FORM_FIELDS && remainingOptions.length > 0;

  return (
    <div className="flex flex-col gap-3 border-t border-kumo-hairline pt-5">
      <div className="flex flex-col gap-1">
        <label
          className="text-base font-medium text-kumo-strong"
          htmlFor={pickerId}
          id={pickerLabelId}
        >
          Custom fields
        </label>
        <p className="text-sm text-kumo-subtle">
          Collect Organization custom fields alongside email. Visitors can also
          pre-fill fields via URL query parameters.
        </p>
      </div>

      {availableFields.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-(--mq-logo-slot) px-4 py-3 text-sm text-kumo-subtle">
          <span>No custom fields defined yet.</span>
          <LinkButton
            className="max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
            href="/contact-fields"
            size="sm"
            variant="secondary"
          >
            Manage custom fields
          </LinkButton>
        </div>
      ) : (
        <>
          {canAddMore ? (
            <SearchablePicker
              aria-labelledby={pickerLabelId}
              emptyMessage="No matching custom fields"
              id={pickerId}
              itemPlural="fields"
              itemSingular="field"
              label="Custom fields"
              mode="single"
              onSelect={(fieldKey) => {
                const definition = fieldByKey.get(fieldKey);

                if (definition === undefined) {
                  return;
                }

                onChange([
                  ...fields,
                  {
                    fieldKey: definition.key,
                    label: null,
                    required: false,
                  },
                ]);
              }}
              options={remainingOptions}
              searchPlaceholder="Search custom fields"
              triggerClassName="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
              triggerValue="Add a custom field"
            />
          ) : null}

          {fields.length > 0 ? (
            <div className="divide-y divide-kumo-hairline rounded-lg border border-kumo-hairline bg-kumo-base">
              {fields.map((entry, index) => {
                const definition = fieldByKey.get(entry.fieldKey);
                const displayName = definition?.name ?? entry.fieldKey;

                const typeLabel =
                  definition === undefined
                    ? "Field"
                    : FIELD_TYPE_LABELS[definition.type];

                const labelInputId = `${pickerId}-lbl-${entry.fieldKey}`;

                return (
                  <div
                    className="flex flex-col gap-3 px-3.5 py-3"
                    key={entry.fieldKey}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-kumo-strong">
                          {displayName}
                        </span>
                        <SquareChip>{typeLabel}</SquareChip>
                        <span className="mq-inline-mono text-xs text-kumo-subtle">
                          {entry.fieldKey}
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        {fields.length > 1 ? (
                          <>
                            <Button
                              aria-label={`Move ${displayName} up`}
                              className="size-8 justify-center px-0 max-sm:size-10 pointer-coarse:size-10"
                              disabled={index === 0}
                              icon={CaretUpIcon}
                              onClick={() => moveField(index, -1)}
                              size="sm"
                              type="button"
                              variant="ghost"
                            />
                            <Button
                              aria-label={`Move ${displayName} down`}
                              className="size-8 justify-center px-0 max-sm:size-10 pointer-coarse:size-10"
                              disabled={index === fields.length - 1}
                              icon={CaretDownIcon}
                              onClick={() => moveField(index, 1)}
                              size="sm"
                              type="button"
                              variant="ghost"
                            />
                          </>
                        ) : null}
                        <Button
                          aria-label={`Remove ${displayName}`}
                          className="size-8 justify-center px-0 max-sm:size-10 pointer-coarse:size-10"
                          icon={XIcon}
                          onClick={() => removeField(index)}
                          size="sm"
                          type="button"
                          variant="ghost"
                        />
                      </div>
                    </div>

                    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:gap-4">
                      <div className="min-w-0 flex-1">
                        <label className="sr-only" htmlFor={labelInputId}>
                          Display label for {displayName}
                        </label>
                        <Input
                          aria-label={`Display label for ${displayName}`}
                          className="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
                          id={labelInputId}
                          onChange={(event) => {
                            const raw = event.target.value;

                            updateField(index, {
                              label: raw === "" ? null : raw,
                            });
                          }}
                          placeholder={`Label (defaults to "${displayName}")`}
                          size="sm"
                          value={entry.label ?? ""}
                        />
                      </div>
                      <div className="inline-flex min-h-9 shrink-0 items-center max-sm:min-h-11 pointer-coarse:min-h-11">
                        <Checkbox
                          checked={entry.required}
                          label="Required"
                          onCheckedChange={(checked) => {
                            updateField(index, { required: checked });
                          }}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}
        </>
      )}

      {error === undefined ? null : (
        <p className="text-sm text-kumo-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
};

/**
 * Configures optional multi-list opt-in checkboxes shown on a hosted signup
 * page, strictly excluding the primary List itself.
 */
export const SignupFormAdditionalListsSection = ({
  availableLists,
  currentListId,
  error,
  onChange,
  selectedListIds,
}: {
  availableLists: readonly List[];
  currentListId: ListId;
  error?: string | undefined;
  onChange: (next: readonly ListId[]) => void;
  selectedListIds: readonly ListId[];
}) => {
  const pickerLabelId = useId();
  const pickerId = useId();

  const otherLists = useMemo(
    () => availableLists.filter((item) => item.id !== currentListId),
    [availableLists, currentListId]
  );

  const listById = useMemo(
    () => new Map(otherLists.map((item) => [item.id, item])),
    [otherLists]
  );

  const selectedSet = useMemo(
    () => new Set(selectedListIds),
    [selectedListIds]
  );

  const remainingOptions = useMemo<readonly SearchablePickerOption[]>(
    () =>
      otherLists
        .filter((item) => !selectedSet.has(item.id))
        .map((item) => ({
          detail: item.doubleOptIn ? "Double opt-in" : "Single opt-in",
          id: item.id,
          label: item.name,
          searchText: item.name,
        })),
    [otherLists, selectedSet]
  );

  const canAddMore =
    selectedListIds.length < MAX_SIGNUP_FORM_ADDITIONAL_LISTS &&
    remainingOptions.length > 0;

  return (
    <div className="flex flex-col gap-3 border-t border-kumo-hairline pt-5">
      <div className="flex flex-col gap-1">
        <label
          className="text-base font-medium text-kumo-strong"
          htmlFor={pickerId}
          id={pickerLabelId}
        >
          Additional opt-in lists
        </label>
        <p className="text-sm text-kumo-subtle">
          Let visitors optionally subscribe to other lists in this organization
          from the same form.
        </p>
      </div>

      {otherLists.length === 0 ? (
        <p className="text-sm text-kumo-subtle">
          Create another list to offer multi-list opt-in checkboxes here.
        </p>
      ) : (
        <>
          {canAddMore ? (
            <SearchablePicker
              aria-labelledby={pickerLabelId}
              emptyMessage="No matching lists"
              id={pickerId}
              itemPlural="lists"
              itemSingular="list"
              label="Additional opt-in lists"
              mode="single"
              onSelect={(id) => {
                const matched = otherLists.find((item) => item.id === id);

                if (matched === undefined) {
                  return;
                }

                onChange([...selectedListIds, matched.id]);
              }}
              options={remainingOptions}
              searchPlaceholder="Search lists"
              triggerClassName="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
              triggerValue="Add an optional list"
            />
          ) : null}

          {selectedListIds.length > 0 ? (
            <div className="divide-y divide-kumo-hairline rounded-lg border border-kumo-hairline bg-kumo-base">
              {selectedListIds.map((listId) => {
                const item = listById.get(listId);
                const label = item?.name ?? listId;

                return (
                  <div
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                    key={listId}
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-kumo-strong">
                        {label}
                      </span>
                      {item === undefined ? null : (
                        <SquareChip>
                          {item.doubleOptIn ? "Double opt-in" : "Single opt-in"}
                        </SquareChip>
                      )}
                    </div>
                    <Button
                      aria-label={`Remove ${label}`}
                      className="size-8 justify-center px-0 max-sm:size-10 pointer-coarse:size-10"
                      icon={XIcon}
                      onClick={() =>
                        onChange(selectedListIds.filter((id) => id !== listId))
                      }
                      size="sm"
                      type="button"
                      variant="ghost"
                    />
                  </div>
                );
              })}
            </div>
          ) : null}
        </>
      )}

      {error === undefined ? null : (
        <p className="text-sm text-kumo-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
};

/**
 * Selects between the instance's default spam protection (Turnstile or
 * honeypot) and Mailquilt's self-hosted, zero-cookie ALTCHA proof-of-work.
 */
export const SignupFormSpamProtectionField = ({
  instanceUsesTurnstile,
  onChange,
  value,
}: {
  instanceUsesTurnstile: boolean;
  onChange: (next: SignupFormSpamProtection) => void;
  value: SignupFormSpamProtection;
}) => (
  <div className="flex flex-col gap-2 border-t border-kumo-hairline pt-5">
    <CardRadioGroup<SignupFormSpamProtection>
      legend="Spam protection"
      onValueChange={(next) => {
        if (next === "none" || next === "altcha") {
          onChange(next);
        }
      }}
      value={value}
    >
      <Radio.Item
        description={
          instanceUsesTurnstile
            ? "Uses Cloudflare Turnstile and IP rate limits."
            : "Uses a hidden honeypot field and IP rate limits."
        }
        label="Default protection"
        value="none"
      />
      <Radio.Item
        description="Zero third-party scripts and zero cookies. Solved in the visitor’s browser using SHA-256 proof-of-work."
        label="Self-hosted ALTCHA"
        value="altcha"
      />
    </CardRadioGroup>
  </div>
);
