import { Input } from "@cloudflare/kumo";
import { parseContactFieldFilterValue } from "@repo/domain";
import type { ContactField, ContactFieldFilterOperator } from "@repo/domain";
import { useId, useRef, useState } from "react";

import { ActionDialog } from "../layout/action-dialog.tsx";
import { LabeledSelect } from "./labeled-select.tsx";

const BAD_INPUT_SENTINEL = "__bad_input__";

const BOOLEAN_FILTER_OPTIONS = [
  { label: "Yes (true)", value: "true" },
  { label: "No (false)", value: "false" },
] as const;

const FILTER_INPUT_TYPES = {
  boolean: "text",
  date: "date",
  number: "text",
  text: "text",
} as const;

const OPERATOR_LABELS: Record<ContactFieldFilterOperator, string> = {
  contains: "Contains",
  eq: "Equals",
  exists: "Is set",
  gt: "Greater than",
  gte: "Greater than or equal",
  lt: "Less than",
  lte: "Less than or equal",
};

const operatorsForType = (type: ContactField["type"]) => {
  if (type === "text") {
    return [
      "eq",
      "contains",
      "exists",
    ] as const satisfies readonly ContactFieldFilterOperator[];
  }

  if (type === "number" || type === "date") {
    return [
      "eq",
      "gt",
      "gte",
      "lt",
      "lte",
      "exists",
    ] as const satisfies readonly ContactFieldFilterOperator[];
  }

  return [
    "eq",
    "exists",
  ] as const satisfies readonly ContactFieldFilterOperator[];
};

/** Short human-readable label for an active custom field filter chip. */
export const formatFieldFilterChip = (
  fields: readonly ContactField[],
  fieldKey: string,
  fieldOp: ContactFieldFilterOperator | undefined,
  fieldValue: string | undefined
) => {
  const field = fields.find((item) => item.key === fieldKey);
  const label = field?.name ?? field?.key ?? fieldKey;
  const op = fieldOp ?? "eq";

  if (op === "exists") {
    return `${label} is set`;
  }

  const symbol: Record<
    Exclude<ContactFieldFilterOperator, "exists">,
    string
  > = {
    contains: "contains",
    eq: "=",
    gt: ">",
    gte: ">=",
    lt: "<",
    lte: "<=",
  };

  return `${label} ${symbol[op]} ${fieldValue ?? ""}`;
};

const FilterValueField = ({
  error,
  field,
  inputRef,
  onChange,
  submissionAttempt,
  value,
}: {
  error: string | undefined;
  field: ContactField;
  inputRef: React.Ref<HTMLInputElement>;
  onChange: (value: string) => void;
  submissionAttempt: number;
  value: string;
}) => {
  const inputId = useId();
  const errorId = error === undefined ? undefined : `${inputId}-error`;
  const isBadInput = field.type !== "text" && value === BAD_INPUT_SENTINEL;
  const inputValue = isBadInput ? "" : value;

  return (
    <div className="flex flex-col gap-1">
      <label className="text-sm font-medium text-kumo-strong" htmlFor={inputId}>
        Value
      </label>
      {field.type === "boolean" ? (
        <LabeledSelect
          aria-describedby={errorId}
          aria-invalid={error !== undefined || undefined}
          aria-label="Value"
          className="w-full"
          id={inputId}
          items={BOOLEAN_FILTER_OPTIONS}
          onValueChange={(next) => onChange(String(next))}
          value={value === "false" ? "false" : "true"}
        />
      ) : (
        <Input
          aria-describedby={errorId}
          aria-invalid={error !== undefined || undefined}
          className="w-full max-sm:text-lg pointer-coarse:text-lg"
          id={inputId}
          inputMode={field.type === "number" ? "decimal" : undefined}
          onChange={(event) =>
            onChange(
              field.type !== "text" && event.currentTarget.validity.badInput
                ? BAD_INPUT_SENTINEL
                : event.currentTarget.value
            )
          }
          onInput={
            field.type === "date" || field.type === "number"
              ? (event) => {
                  const nextBadInput = event.currentTarget.validity.badInput;

                  if (nextBadInput !== isBadInput) {
                    onChange(
                      nextBadInput
                        ? BAD_INPUT_SENTINEL
                        : event.currentTarget.value
                    );
                  }
                }
              : undefined
          }
          placeholder={field.type === "date" ? "YYYY-MM-DD" : "Enter a value"}
          ref={inputRef}
          type={FILTER_INPUT_TYPES[field.type]}
          value={inputValue}
        />
      )}
      {error === undefined ? null : (
        <p
          className="text-sm text-kumo-danger"
          id={errorId}
          key={submissionAttempt}
          role="alert"
        >
          {error}
        </p>
      )}
    </div>
  );
};

const initialValueFor = (
  field: ContactField | undefined,
  initialValue: string | undefined
) => {
  if (field?.type === "boolean") {
    return initialValue === "false" ? "false" : "true";
  }

  return initialValue ?? "";
};

const initialFilterState = (
  fields: readonly ContactField[],
  initialKey: string | undefined,
  initialOp: ContactFieldFilterOperator | undefined,
  initialValue: string | undefined
) => {
  const key = initialKey ?? fields[0]?.key ?? "";
  const field = fields.find((item) => item.key === key) ?? fields[0];

  const allowedOperators =
    field === undefined ? (["eq"] as const) : operatorsForType(field.type);

  const operator: ContactFieldFilterOperator =
    initialOp !== undefined &&
    allowedOperators.some((candidate) => candidate === initialOp)
      ? initialOp
      : "eq";

  const value = initialValueFor(field, initialValue);

  return { key, operator, value };
};

/**
 * Dialog for picking a custom field, operator, and value to filter the
 * Contacts table.
 */
export const FieldFilterDialog = ({
  fields,
  finalFocus,
  initialKey,
  initialOp,
  initialValue,
  onApply,
  onExited,
  onOpenChange,
  open,
}: {
  fields: readonly ContactField[];
  finalFocus: React.RefObject<HTMLElement | null>;
  initialKey?: string;
  initialOp?: ContactFieldFilterOperator;
  initialValue?: string;
  onApply: (filter: {
    readonly fieldKey: string;
    readonly fieldOp?: ContactFieldFilterOperator;
    readonly fieldValue?: string;
  }) => void;
  onExited?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}) => {
  const formId = useId();
  const valueInputRef = useRef<HTMLInputElement>(null);

  const initial = initialFilterState(
    fields,
    initialKey,
    initialOp,
    initialValue
  );

  const [selectedKey, setSelectedKey] = useState(initial.key);

  const [operator, setOperator] = useState<ContactFieldFilterOperator>(
    initial.operator
  );

  const [rawValue, setRawValue] = useState(initial.value);
  const [error, setError] = useState<string | undefined>();
  const [submissionAttempt, setSubmissionAttempt] = useState(0);
  const [wasOpen, setWasOpen] = useState(open);

  if (open !== wasOpen) {
    setWasOpen(open);

    if (open) {
      setSelectedKey(initial.key);
      setOperator(initial.operator);
      setRawValue(initial.value);
      setError(undefined);
    }
  }

  const selectedField =
    fields.find((field) => field.key === selectedKey) ?? fields[0];

  const allowedOperators =
    selectedField === undefined
      ? (["eq"] as const)
      : operatorsForType(selectedField.type);

  const handleFieldChange = (nextKey: string) => {
    setSelectedKey(nextKey);
    const nextField = fields.find((field) => field.key === nextKey);

    const nextOps =
      nextField === undefined
        ? (["eq"] as const)
        : operatorsForType(nextField.type);

    if (!nextOps.some((candidate) => candidate === operator)) {
      setOperator("eq");
    }

    setRawValue(nextField?.type === "boolean" ? "true" : "");
    setError(undefined);
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();

    if (selectedField === undefined) {
      return;
    }

    if (operator === "exists") {
      onApply({ fieldKey: selectedField.key, fieldOp: "exists" });
      onOpenChange(false);

      return;
    }

    if (rawValue === BAD_INPUT_SENTINEL) {
      setSubmissionAttempt((count) => count + 1);
      setError(
        selectedField.type === "date"
          ? "Enter a valid date (YYYY-MM-DD)."
          : "Enter a valid number."
      );
      valueInputRef.current?.focus();

      return;
    }

    const parsed = parseContactFieldFilterValue(
      selectedField.type,
      operator,
      rawValue
    );

    if (!parsed.ok) {
      setSubmissionAttempt((count) => count + 1);
      setError(parsed.detail);
      valueInputRef.current?.focus();

      return;
    }

    onApply({
      fieldKey: selectedField.key,
      fieldOp: operator === "eq" ? undefined : operator,
      fieldValue: rawValue.trim(),
    });
    onOpenChange(false);
  };

  return (
    <ActionDialog
      actionLabel="Apply filter"
      busy={false}
      description="Show only contacts whose custom field matches this rule."
      finalFocus={finalFocus}
      formId={formId}
      onExited={onExited}
      onOpenChange={onOpenChange}
      open={open}
      title="Filter by custom field"
    >
      <form
        className="flex flex-col gap-4"
        id={formId}
        noValidate
        onSubmit={handleSubmit}
      >
        <div className="flex flex-col gap-1">
          <span className="text-sm font-medium text-kumo-strong">Field</span>
          <LabeledSelect
            aria-label="Custom field"
            className="w-full"
            items={fields.map((field) => ({
              label: field.name,
              value: field.key,
            }))}
            onValueChange={(next) => handleFieldChange(String(next))}
            value={selectedField?.key ?? ""}
          />
        </div>

        <div className="flex flex-col gap-1">
          <span className="text-sm font-medium text-kumo-strong">
            Condition
          </span>
          <LabeledSelect
            aria-label="Condition"
            className="w-full"
            items={allowedOperators.map((op) => ({
              label: OPERATOR_LABELS[op],
              value: op,
            }))}
            onValueChange={(next) => {
              const nextOp = allowedOperators.find((item) => item === next);

              if (nextOp !== undefined) {
                setOperator(nextOp);
                setError(undefined);
              }
            }}
            value={operator}
          />
        </div>

        {operator === "exists" || selectedField === undefined ? null : (
          <FilterValueField
            error={error}
            field={selectedField}
            inputRef={valueInputRef}
            onChange={(nextValue) => {
              setRawValue(nextValue);
              setError(undefined);
            }}
            submissionAttempt={submissionAttempt}
            value={rawValue}
          />
        )}
      </form>
    </ActionDialog>
  );
};
