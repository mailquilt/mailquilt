import { Button, Checkbox, Input } from "@cloudflare/kumo";
import {
  MAX_TEMPLATE_REQUIRED_VARIABLES,
  TEMPLATE_VARIABLE_TYPES,
  TemplateVariableDescriptionInput,
  TemplateVariableKey,
} from "@repo/domain";
import type { TemplateVariableType, TemplateVariableValue } from "@repo/domain";
import { Result, Schema } from "effect";
import { useEffect, useId, useRef } from "react";

import { LabeledSelect } from "../audience/labeled-select.tsx";
import { PlusIcon, TrashIcon } from "../icons/icons.tsx";

const TEMPLATE_VARIABLE_TYPE_LABELS: Record<TemplateVariableType, string> = {
  array: "array",
  boolean: "boolean",
  number: "number",
  object: "object",
  string: "string",
};

/** Editable draft row for one declared Template variable. */
export interface EditableTemplateVariable {
  readonly description: string;
  readonly id: string;
  readonly key: string;
  readonly required: boolean;
  readonly type: TemplateVariableType;
}

const decodeVariableKey = Schema.decodeUnknownResult(TemplateVariableKey);

const decodeVariableDescription = Schema.decodeUnknownResult(
  TemplateVariableDescriptionInput
);

let nextVariableRowCounter = 0;

const nextVariableRowId = () => {
  nextVariableRowCounter += 1;

  return `tpl-var-${nextVariableRowCounter}`;
};

/** Converts stored `Template.requiredVariables` rows into editable form state. */
export const toEditableVariables = (
  variables: readonly TemplateVariableValue[] | undefined
) =>
  (variables ?? []).map(
    (variable, index) =>
      ({
        description: variable.description ?? "",
        id: `stored-${index}-${variable.key}`,
        key: variable.key,
        required: variable.required,
        type: variable.type,
      }) satisfies EditableTemplateVariable
  );

const createBlankEditableVariable = () =>
  ({
    description: "",
    id: nextVariableRowId(),
    key: "",
    required: true,
    type: "string",
  }) satisfies EditableTemplateVariable;

interface VariableRowValidation {
  readonly descriptionError?: string;
  readonly keyError?: string;
}

const validateVariableRows = (rows: readonly EditableTemplateVariable[]) => {
  const details = new Map<string, VariableRowValidation>();
  const seenKeys = new Map<string, string>();

  for (const row of rows) {
    let keyError: string | undefined;
    const trimmed = row.key.trim();

    if (trimmed === "") {
      keyError = "Enter a variable key or remove this row.";
    } else {
      const decoded = decodeVariableKey(trimmed);

      if (Result.isFailure(decoded)) {
        keyError =
          decoded.failure.message.split("\n")[0] ?? "Invalid variable key.";
      } else {
        const normalized = decoded.success.toLowerCase();
        const existingRowId = seenKeys.get(normalized);

        if (existingRowId === undefined) {
          seenKeys.set(normalized, row.id);
        } else {
          keyError = `Duplicate variable key “${decoded.success}”.`;
        }
      }
    }

    let descriptionError: string | undefined;
    const decodedDescription = decodeVariableDescription(row.description);

    if (Result.isFailure(decodedDescription)) {
      descriptionError =
        decodedDescription.failure.message.split("\n")[0] ??
        "Use at most 200 characters for the description.";
    }

    if (keyError !== undefined || descriptionError !== undefined) {
      details.set(row.id, { descriptionError, keyError });
    }
  }

  return details;
};

/** Validates editable Template variable rows and returns per-row error messages. */
export const validateEditableVariables = (
  rows: readonly EditableTemplateVariable[]
) => {
  const errors = new Map<string, string>();

  for (const [id, detail] of validateVariableRows(rows)) {
    const message = detail.keyError ?? detail.descriptionError;

    if (message !== undefined) {
      errors.set(id, message);
    }
  }

  return errors;
};

/**
 * Inline collapsible editor for a Template's `requiredVariables` schema,
 * validated synchronously on Transactional Message sends.
 */
export const TemplateVariablesPanel = ({
  onChange,
  variables,
}: {
  readonly onChange: (next: readonly EditableTemplateVariable[]) => void;
  readonly variables: readonly EditableTemplateVariable[];
}) => {
  const headingId = useId();
  const addButtonRef = useRef<HTMLButtonElement | null>(null);
  const keyInputRefs = useRef(new Map<string, HTMLInputElement>());
  const pendingFocusTargetRef = useRef<string | "add" | null>(null);
  const rowDetails = validateVariableRows(variables);
  const canAddMore = variables.length < MAX_TEMPLATE_REQUIRED_VARIABLES;

  useEffect(() => {
    const target = pendingFocusTargetRef.current;

    if (target === null) {
      return;
    }

    pendingFocusTargetRef.current = null;

    if (target === "add" || !variables.some((row) => row.id === target)) {
      addButtonRef.current?.focus();

      return;
    }

    keyInputRefs.current.get(target)?.focus();
  }, [variables]);

  const updateRow = (
    id: string,
    patch: Partial<Omit<EditableTemplateVariable, "id">>
  ) => {
    onChange(
      variables.map((row) => (row.id === id ? { ...row, ...patch } : row))
    );
  };

  const removeRow = (id: string) => {
    const index = variables.findIndex((row) => row.id === id);
    const nextRows = variables.filter((row) => row.id !== id);

    if (nextRows.length === 0) {
      pendingFocusTargetRef.current = "add";
    } else if (index !== -1 && index < nextRows.length) {
      pendingFocusTargetRef.current = nextRows[index]?.id ?? "add";
    } else {
      pendingFocusTargetRef.current = nextRows.at(-1)?.id ?? "add";
    }

    onChange(nextRows);
  };

  return (
    <section
      aria-labelledby={headingId}
      className="border-b border-kumo-line bg-kumo-base px-4 py-3.5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-kumo-strong" id={headingId}>
            Required variables
          </h2>
          <p className="mt-0.5 text-xs text-kumo-subtle">
            Transactional sends check these keys and value types synchronously
            before queueing. Changes apply to live sends once you publish.
          </p>
        </div>
        <Button
          className="h-8 shrink-0 max-sm:h-11 max-sm:text-base pointer-coarse:h-11 pointer-coarse:text-base"
          disabled={!canAddMore}
          icon={PlusIcon}
          onClick={() =>
            onChange([...variables, createBlankEditableVariable()])
          }
          ref={addButtonRef}
          size="sm"
          type="button"
          variant="secondary"
        >
          Add variable
        </Button>
      </div>

      {variables.length === 0 ? (
        <p className="mt-3 text-xs text-kumo-subtle">
          No variables declared yet. Add a variable to require keys or enforce
          JSON types on transactional sends.
        </p>
      ) : (
        <div className="mt-3 divide-y divide-kumo-hairline rounded-lg border border-kumo-hairline bg-kumo-base">
          {variables.map((row, index) => {
            const detail = rowDetails.get(row.id);
            const keyError = detail?.keyError;
            const descriptionError = detail?.descriptionError;
            const rowLabel = row.key.trim() || `variable ${index + 1}`;
            const keyInputId = `${headingId}-key-${row.id}`;
            const descInputId = `${headingId}-desc-${row.id}`;
            const keyErrorId = `${headingId}-key-err-${row.id}`;
            const descErrorId = `${headingId}-desc-err-${row.id}`;

            return (
              <div className="flex flex-col gap-2 p-3" key={row.id}>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(10rem,1.2fr)_8.5rem_auto_minmax(10rem,1.5fr)_auto] sm:items-center">
                  <div className="min-w-0">
                    <label className="sr-only" htmlFor={keyInputId}>
                      {`Variable ${index + 1} key`}
                    </label>
                    <Input
                      aria-describedby={
                        keyError === undefined ? undefined : keyErrorId
                      }
                      aria-invalid={keyError === undefined ? undefined : true}
                      aria-label={`Variable ${index + 1} key`}
                      className={`h-8 w-full min-w-0 max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg${keyError === undefined ? "" : " !ring-kumo-danger"}`}
                      id={keyInputId}
                      onValueChange={(value) =>
                        updateRow(row.id, { key: value })
                      }
                      placeholder="first_name"
                      ref={(node) => {
                        if (node === null) {
                          keyInputRefs.current.delete(row.id);
                        } else {
                          keyInputRefs.current.set(row.id, node);
                        }
                      }}
                      size="sm"
                      value={row.key}
                    />
                  </div>
                  <div className="min-w-0">
                    <LabeledSelect
                      aria-label={`Type for ${rowLabel}`}
                      className="h-8 w-full max-sm:h-11 pointer-coarse:h-11"
                      items={TEMPLATE_VARIABLE_TYPE_LABELS}
                      onValueChange={(value) => {
                        const matched = TEMPLATE_VARIABLE_TYPES.find(
                          (option) => option === value
                        );

                        if (matched !== undefined) {
                          updateRow(row.id, { type: matched });
                        }
                      }}
                      value={row.type}
                    >
                      {TEMPLATE_VARIABLE_TYPES.map((typeOption) => (
                        <LabeledSelect.Option
                          key={typeOption}
                          value={typeOption}
                        >
                          {typeOption}
                        </LabeledSelect.Option>
                      ))}
                    </LabeledSelect>
                  </div>
                  <div className="flex min-h-8 items-center max-sm:min-h-11">
                    <Checkbox
                      aria-label={`Required for ${rowLabel}`}
                      checked={row.required}
                      label="Required"
                      onCheckedChange={(checked) =>
                        updateRow(row.id, { required: checked === true })
                      }
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="sr-only" htmlFor={descInputId}>
                      {`Description for ${rowLabel}`}
                    </label>
                    <Input
                      aria-describedby={
                        descriptionError === undefined ? undefined : descErrorId
                      }
                      aria-invalid={
                        descriptionError === undefined ? undefined : true
                      }
                      aria-label={`Description for ${rowLabel}`}
                      className={`h-8 w-full min-w-0 max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg${descriptionError === undefined ? "" : " !ring-kumo-danger"}`}
                      id={descInputId}
                      onValueChange={(value) =>
                        updateRow(row.id, { description: value })
                      }
                      placeholder="Description (optional)"
                      size="sm"
                      value={row.description}
                    />
                  </div>
                  <div className="flex justify-end">
                    <Button
                      aria-label={`Remove ${rowLabel}`}
                      className="size-8 shrink-0 justify-center px-0 max-sm:size-11 pointer-coarse:size-11"
                      onClick={() => removeRow(row.id)}
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      <TrashIcon aria-hidden="true" className="size-4" />
                    </Button>
                  </div>
                </div>
                {keyError === undefined ? null : (
                  <p
                    className="text-xs text-kumo-danger"
                    id={keyErrorId}
                    role="alert"
                  >
                    {keyError}
                  </p>
                )}
                {descriptionError === undefined ? null : (
                  <p
                    className="text-xs text-kumo-danger"
                    id={descErrorId}
                    role="alert"
                  >
                    {descriptionError}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
