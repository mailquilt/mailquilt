import { Input, Select } from "@cloudflare/kumo";
import { validateContactFieldValue } from "@repo/domain";
import type {
  ContactField,
  ContactFields,
  ContactFieldsPatch,
  ContactFieldValue,
} from "@repo/domain";
import { Schema } from "effect";
import { useId } from "react";

const BOOLEAN_UNSET = "__unset__";

const isBoolean = Schema.is(Schema.Boolean);

/** Draft string values for custom fields in a Contact form, keyed by field `key`. */
export type CustomFieldDrafts = Readonly<Record<string, string>>;

/** Converts a Contact's saved custom field values into editable form strings. */
export const draftsFromFields = (
  definitions: readonly ContactField[],
  values: ContactFields = {}
) => {
  const entries = definitions.map((field) => {
    const current = values[field.key];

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
 * strings become `null` to clear saved values; on create, empty strings are
 * omitted.
 */
export const parseCustomFieldDrafts = (
  definitions: readonly ContactField[],
  drafts: CustomFieldDrafts,
  { includeCleared }: { readonly includeCleared: boolean }
) => {
  const patch: Record<string, ContactFieldValue | null> = {};
  const errors: Record<string, string> = {};

  for (const field of definitions) {
    const raw = (drafts[field.key] ?? "").trim();

    if (raw === "") {
      if (includeCleared) {
        patch[field.key] = null;
      }

      continue;
    }

    let candidate: ContactFieldValue | undefined;

    if (field.type === "text" || field.type === "date") {
      candidate = raw;
    } else if (field.type === "number") {
      const parsed = Number(raw);

      if (!Number.isFinite(parsed)) {
        errors[field.key] = "Enter a valid number.";
        continue;
      }

      candidate = parsed;
    } else if (raw === "true") {
      candidate = true;
    } else if (raw === "false") {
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

const INPUT_TYPES = {
  boolean: "text",
  date: "date",
  number: "number",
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
}: {
  definitions: readonly ContactField[];
  drafts: CustomFieldDrafts;
  errors: Readonly<Record<string, string>>;
  onChange: (key: string, value: string) => void;
}) => {
  const prefix = useId();

  if (definitions.length === 0) {
    return null;
  }

  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="text-base font-medium text-kumo-strong">
        Custom fields
      </legend>
      <div className="flex flex-col gap-3">
        {definitions.map((field) => {
          const inputId = `${prefix}-${field.key}`;
          const error = errors[field.key];
          const errorId = error === undefined ? undefined : `${inputId}-error`;
          const value = drafts[field.key] ?? "";

          if (field.type === "boolean") {
            return (
              <div className="flex flex-col gap-1" key={field.id}>
                <label
                  className="text-sm font-medium text-kumo-strong"
                  htmlFor={inputId}
                >
                  {field.name}
                </label>
                <Select
                  aria-label={field.name}
                  className="w-full"
                  onValueChange={(next) =>
                    onChange(
                      field.key,
                      next === BOOLEAN_UNSET ? "" : String(next)
                    )
                  }
                  value={value === "" ? BOOLEAN_UNSET : value}
                >
                  <Select.Option value={BOOLEAN_UNSET}>Not set</Select.Option>
                  <Select.Option value="true">Yes (true)</Select.Option>
                  <Select.Option value="false">No (false)</Select.Option>
                </Select>
                {error === undefined ? null : (
                  <p className="text-sm text-kumo-danger" id={errorId}>
                    {error}
                  </p>
                )}
              </div>
            );
          }

          return (
            <div className="flex flex-col gap-1" key={field.id}>
              <label
                className="text-sm font-medium text-kumo-strong"
                htmlFor={inputId}
              >
                {field.name}
              </label>
              <Input
                aria-describedby={errorId}
                aria-invalid={error !== undefined || undefined}
                className="w-full max-sm:text-lg pointer-coarse:text-lg"
                id={inputId}
                onChange={(event) => onChange(field.key, event.target.value)}
                placeholder={field.type === "date" ? "YYYY-MM-DD" : undefined}
                step={field.type === "number" ? "any" : undefined}
                type={INPUT_TYPES[field.type]}
                value={value}
              />
              {error === undefined ? null : (
                <p className="text-sm text-kumo-danger" id={errorId}>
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
