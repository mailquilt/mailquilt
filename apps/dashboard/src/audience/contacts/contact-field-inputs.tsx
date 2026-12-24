import { Input } from "@cloudflare/kumo";
import { validateContactFieldValue } from "@repo/domain";
import type {
  ContactField,
  ContactFields,
  ContactFieldsPatch,
  ContactFieldValue,
} from "@repo/domain";
import { Schema } from "effect";
import { useId, useImperativeHandle, useRef } from "react";

import { LabeledSelect } from "../labeled-select.tsx";

const BOOLEAN_UNSET = "__unset__";
const BAD_INPUT_SENTINEL = "__bad_input__";

const BOOLEAN_OPTIONS = [
  { label: "Not set", value: BOOLEAN_UNSET },
  { label: "Yes", value: "true" },
  { label: "No", value: "false" },
] as const;

const isBoolean = Schema.is(Schema.Boolean);

const ownEntry = <T,>(record: Readonly<Record<string, T>>, key: string) =>
  Object.hasOwn(record, key) ? record[key] : undefined;

/** Draft string values for custom fields in a Contact form, keyed by field `key`. */
export type CustomFieldDrafts = Readonly<Record<string, string>>;

/** Imperative handle for focusing an invalid custom field input by key. */
export interface CustomFieldInputsHandle {
  readonly focusField: (key: string) => void;
}

/** Converts a Contact's saved custom field values into editable form strings. */
export const draftsFromFields = (
  definitions: readonly ContactField[],
  values: ContactFields = {}
) => {
  const entries = definitions.map((field) => {
    const current = ownEntry(values, field.key);

    if (current === undefined) {
      return [field.key, ""] as const;
    }

    if (isBoolean(current)) {
      return [field.key, current ? "true" : "false"] as const;
    }

    return [field.key, String(current)] as const;
  });

  return Object.fromEntries(entries) satisfies CustomFieldDrafts;
};

type ParsedFieldDrafts =
  | { readonly ok: true; readonly patch: ContactFieldsPatch }
  | {
      readonly ok: false;
      readonly errors: Readonly<Record<string, string>>;
    };

/**
 * Validates and converts editable custom-field draft strings into a
 * `ContactFieldsPatch`. When `includeCleared` is true (edit mode), empty
 * strings become `null` to clear saved values; keys not present in `drafts`
 * are skipped so unloaded fields are never cleared. Text values keep their
 * original whitespace; only typed conversions (number, date, boolean) trim.
 */
export const parseCustomFieldDrafts = (
  definitions: readonly ContactField[],
  drafts: CustomFieldDrafts,
  { includeCleared }: { readonly includeCleared: boolean }
) => {
  const patch: Record<string, ContactFieldValue | null> = {};
  const errors: Record<string, string> = {};

  for (const field of definitions) {
    if (!Object.hasOwn(drafts, field.key)) {
      continue;
    }

    const raw = drafts[field.key] ?? "";

    if (field.type === "text") {
      if (raw === "") {
        if (includeCleared) {
          patch[field.key] = null;
        }

        continue;
      }

      const result = validateContactFieldValue(field.type, raw);

      if (!result.ok) {
        errors[field.key] = result.detail;
        continue;
      }

      patch[field.key] = result.value.value;
      continue;
    }

    if (raw === BAD_INPUT_SENTINEL) {
      errors[field.key] =
        field.type === "date"
          ? "Enter a valid date (YYYY-MM-DD)."
          : "Enter a valid number.";
      continue;
    }

    const trimmed = raw.trim();

    if (trimmed === "") {
      if (includeCleared) {
        patch[field.key] = null;
      }

      continue;
    }

    let candidate: ContactFieldValue | undefined;

    if (field.type === "date") {
      candidate = trimmed;
    } else if (field.type === "number") {
      const parsed = Number(trimmed);

      if (!Number.isFinite(parsed)) {
        errors[field.key] = "Enter a valid number.";
        continue;
      }

      candidate = parsed;
    } else if (trimmed === "true") {
      candidate = true;
    } else if (trimmed === "false") {
      candidate = false;
    } else {
      errors[field.key] = "Choose Yes or No.";
      continue;
    }

    const result = validateContactFieldValue(field.type, candidate);

    if (!result.ok) {
      errors[field.key] = result.detail;
      continue;
    }

    patch[field.key] = result.value.value;
  }

  if (Object.keys(errors).length > 0) {
    return { errors, ok: false } satisfies ParsedFieldDrafts;
  }

  return { ok: true, patch } satisfies ParsedFieldDrafts;
};

/** Returns the first field key in definition order that has a validation error. */
export const firstInvalidFieldKey = (
  definitions: readonly ContactField[],
  errors: Readonly<Record<string, string>>
) => definitions.find((field) => Object.hasOwn(errors, field.key))?.key;

const INPUT_TYPES = {
  boolean: "text",
  date: "date",
  number: "text",
  text: "text",
} as const;

/**
 * Renders typed inputs for an Organization's defined Contact custom fields,
 * shared by Add contact and Edit contact dialogs.
 */
export const CustomFieldInputs = ({
  definitions,
  drafts,
  errors,
  onChange,
  ref,
  showLegend = true,
  submissionAttempt = 0,
}: {
  definitions: readonly ContactField[];
  drafts: CustomFieldDrafts;
  errors: Readonly<Record<string, string>>;
  onChange: (key: string, value: string) => void;
  ref?: React.Ref<CustomFieldInputsHandle>;
  showLegend?: boolean;
  submissionAttempt?: number;
}) => {
  const prefix = useId();
  const containersRef = useRef(new Map<string, HTMLDivElement>());

  useImperativeHandle(ref, () => ({
    focusField: (key: string) => {
      const container = containersRef.current.get(key);

      const control = container?.querySelector<HTMLElement>(
        "input, button, select, textarea"
      );

      control?.focus();
    },
  }));

  if (definitions.length === 0) {
    return null;
  }

  const bindContainer = (key: string) => (node: HTMLDivElement | null) => {
    if (node === null) {
      containersRef.current.delete(key);
    } else {
      containersRef.current.set(key, node);
    }
  };

  return (
    <fieldset className="flex flex-col">
      <legend
        className={
          showLegend ? "mb-3 text-base font-medium text-kumo-strong" : "sr-only"
        }
      >
        Custom fields
      </legend>
      <div
        className={
          definitions.length > 1
            ? "grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2"
            : "flex flex-col gap-3"
        }
      >
        {definitions.map((field) => {
          const inputId = `${prefix}-${field.key}`;
          const error = ownEntry(errors, field.key);
          const errorId = error === undefined ? undefined : `${inputId}-error`;
          const value = ownEntry(drafts, field.key) ?? "";

          if (field.type === "boolean") {
            return (
              <div
                className="flex flex-col gap-1"
                key={field.id}
                ref={bindContainer(field.key)}
              >
                <label
                  className="text-base font-medium text-kumo-strong"
                  htmlFor={inputId}
                >
                  {field.name}
                </label>
                <LabeledSelect
                  aria-describedby={errorId}
                  aria-invalid={error !== undefined || undefined}
                  aria-label={field.name}
                  className="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
                  id={inputId}
                  items={BOOLEAN_OPTIONS}
                  onValueChange={(next) =>
                    onChange(
                      field.key,
                      next === BOOLEAN_UNSET ? "" : String(next)
                    )
                  }
                  value={value === "" ? BOOLEAN_UNSET : value}
                />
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
          }

          const isBadInput =
            field.type !== "text" && value === BAD_INPUT_SENTINEL;

          const inputValue = isBadInput ? "" : value;

          return (
            <div
              className="flex flex-col gap-1"
              key={field.id}
              ref={bindContainer(field.key)}
            >
              <label
                className="text-base font-medium text-kumo-strong"
                htmlFor={inputId}
              >
                {field.name}
              </label>
              <Input
                aria-describedby={errorId}
                aria-invalid={error !== undefined || undefined}
                className="w-full max-sm:h-11 max-sm:text-lg pointer-coarse:h-11 pointer-coarse:text-lg"
                id={inputId}
                inputMode={field.type === "number" ? "decimal" : undefined}
                onChange={(event) =>
                  onChange(
                    field.key,
                    field.type !== "text" &&
                      event.currentTarget.validity.badInput
                      ? BAD_INPUT_SENTINEL
                      : event.currentTarget.value
                  )
                }
                onInput={
                  field.type === "date"
                    ? (event) => {
                        const nextBadInput =
                          event.currentTarget.validity.badInput;

                        if (nextBadInput !== isBadInput) {
                          onChange(
                            field.key,
                            nextBadInput
                              ? BAD_INPUT_SENTINEL
                              : event.currentTarget.value
                          );
                        }
                      }
                    : undefined
                }
                placeholder={field.type === "date" ? "YYYY-MM-DD" : undefined}
                type={INPUT_TYPES[field.type]}
                value={inputValue}
              />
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
        })}
      </div>
    </fieldset>
  );
};
