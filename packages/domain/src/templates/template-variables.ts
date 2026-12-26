import { Schema } from "effect";

import { noNulCharacters } from "../shared/no-nul-characters.ts";

/** Supported runtime value types for Template required-variable validation. */
export const TEMPLATE_VARIABLE_TYPES = [
  "string",
  "number",
  "boolean",
  "array",
  "object",
] as const;

const TemplateVariableTypeSchema = Schema.Literals(TEMPLATE_VARIABLE_TYPES);

export type TemplateVariableType = typeof TemplateVariableTypeSchema.Type;

/** Maximum number of variable definitions a Template may declare. */
export const MAX_TEMPLATE_REQUIRED_VARIABLES = 50;

const MAX_TEMPLATE_VARIABLE_KEY_LENGTH = 100;

const MAX_TEMPLATE_VARIABLE_DESCRIPTION_LENGTH = 200;

const FORBIDDEN_VARIABLE_SEGMENTS = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

const VARIABLE_KEY_SEGMENT_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_-]*$/u;

const isValidTemplateVariableKey = (key: string) => {
  const segments = key.split(".");

  if (segments.length === 0 || segments.length > 8) {
    return false;
  }

  for (const segment of segments) {
    if (
      !VARIABLE_KEY_SEGMENT_PATTERN.test(segment) ||
      FORBIDDEN_VARIABLE_SEGMENTS.has(segment.toLowerCase())
    ) {
      return false;
    }
  }

  return true;
};

/**
 * Key of a declared Template variable (for example `first_name`, `resetUrl`,
 * or `order.total`). Dot-separated segments must start with a letter or
 * underscore and contain only letters, digits, underscores, and hyphens.
 */
export const TemplateVariableKey = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a variable key." }),
  Schema.isMaxLength(MAX_TEMPLATE_VARIABLE_KEY_LENGTH, {
    message: `Use at most ${MAX_TEMPLATE_VARIABLE_KEY_LENGTH} characters.`,
  }),
  noNulCharacters,
  Schema.makeFilter(isValidTemplateVariableKey, {
    message:
      "Start each segment with a letter or underscore and use only letters, numbers, underscores, hyphens, or dots.",
  })
);

/** Validated optional input description for a declared Template variable (up to 200 chars, no NUL). */
export const TemplateVariableDescriptionInput = Schema.Trim.check(
  Schema.isMaxLength(MAX_TEMPLATE_VARIABLE_DESCRIPTION_LENGTH, {
    message: `Use at most ${MAX_TEMPLATE_VARIABLE_DESCRIPTION_LENGTH} characters.`,
  }),
  noNulCharacters
);

const TemplateVariableDescription = Schema.Trim.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(MAX_TEMPLATE_VARIABLE_DESCRIPTION_LENGTH, {
    message: `Use at most ${MAX_TEMPLATE_VARIABLE_DESCRIPTION_LENGTH} characters.`,
  }),
  noNulCharacters
);

const TemplateVariable = Schema.Struct({
  description: Schema.NullOr(TemplateVariableDescription),
  key: TemplateVariableKey,
  required: Schema.Boolean,
  type: TemplateVariableTypeSchema,
});

export type TemplateVariableValue = typeof TemplateVariable.Type;

const TemplateVariableInput = Schema.Struct({
  description: Schema.optionalKey(
    Schema.NullOr(TemplateVariableDescriptionInput)
  ),
  key: TemplateVariableKey,
  required: Schema.optionalKey(Schema.Boolean),
  type: Schema.optionalKey(TemplateVariableTypeSchema),
});

type TemplateVariableInputValue = typeof TemplateVariableInput.Type;

const hasUniqueVariableKeys = (items: readonly { readonly key: string }[]) => {
  const seen = new Set<string>();

  for (const item of items) {
    const normalized = item.key.toLowerCase();

    if (seen.has(normalized)) {
      return false;
    }

    seen.add(normalized);
  }

  return true;
};

/** Validated, deduplicated stored Template variable definitions (up to 50). */
export const TemplateVariables = Schema.Array(TemplateVariable).check(
  Schema.isMaxLength(MAX_TEMPLATE_REQUIRED_VARIABLES, {
    message: `Define at most ${MAX_TEMPLATE_REQUIRED_VARIABLES} template variables.`,
  }),
  Schema.makeFilter(hasUniqueVariableKeys, {
    message: "Each template variable key can only be listed once.",
  })
);

/** Validated, deduplicated input Template variable definitions (up to 50). */
export const TemplateVariableInputs = Schema.Array(TemplateVariableInput).check(
  Schema.isMaxLength(MAX_TEMPLATE_REQUIRED_VARIABLES, {
    message: `Define at most ${MAX_TEMPLATE_REQUIRED_VARIABLES} template variables.`,
  }),
  Schema.makeFilter(hasUniqueVariableKeys, {
    message: "Each template variable key can only be listed once.",
  })
);

/** Normalizes optional Template variable inputs into canonical stored rows. */
export const normalizeTemplateVariables = (
  inputs: readonly TemplateVariableInputValue[] | undefined
) => {
  if (inputs === undefined || inputs.length === 0) {
    return [] satisfies readonly TemplateVariableValue[];
  }

  return inputs.map((item) => {
    const rawDescription =
      item.description === undefined || item.description === null
        ? ""
        : item.description.trim();

    return {
      description: rawDescription === "" ? null : rawDescription,
      key: item.key,
      required: item.required ?? true,
      type: item.type ?? "string",
    } satisfies TemplateVariableValue;
  });
};

/** One type mismatch reported when validating Transactional variables against a Template schema. */
export const TemplateVariableTypeMismatch = Schema.Struct({
  actualType: Schema.String,
  expectedType: TemplateVariableTypeSchema,
  key: Schema.String,
});

type TemplateVariableTypeMismatchValue =
  typeof TemplateVariableTypeMismatch.Type;

const isString = Schema.is(Schema.String);
const isFiniteNumber = Schema.is(Schema.Finite);
const isBoolean = Schema.is(Schema.Boolean);
const isNumber = Schema.is(Schema.Number);

const isJsonObject = (
  value: Schema.Json | undefined
): value is { readonly [key: string]: Schema.Json } =>
  value !== null &&
  value !== undefined &&
  !Array.isArray(value) &&
  !isString(value) &&
  !isNumber(value) &&
  !isBoolean(value);

const runtimeTypeOf = (value: Schema.Json) => {
  if (value === null) {
    return "null";
  }

  if (Array.isArray(value)) {
    return "array";
  }

  if (isString(value)) {
    return "string";
  }

  if (isFiniteNumber(value)) {
    return "number";
  }

  if (isNumber(value)) {
    return "invalid-number";
  }

  if (isBoolean(value)) {
    return "boolean";
  }

  return "object";
};

const matchesDeclaredType = (
  value: Schema.Json,
  expected: TemplateVariableType
) => {
  if (expected === "string") {
    return isString(value);
  }

  if (expected === "number") {
    return isFiniteNumber(value);
  }

  if (expected === "boolean") {
    return isBoolean(value);
  }

  if (expected === "array") {
    return Array.isArray(value);
  }

  return isJsonObject(value);
};

const lookupCaseInsensitive = (
  record: Readonly<Record<string, Schema.Json>>,
  key: string
) => {
  if (Object.hasOwn(record, key)) {
    return { found: true as const, value: record[key] };
  }

  const lower = key.toLowerCase();

  for (const [entryKey, entryValue] of Object.entries(record)) {
    if (entryKey.toLowerCase() === lower) {
      return { found: true as const, value: entryValue };
    }
  }

  return { found: false as const, value: undefined };
};

const resolveSuppliedVariable = (
  supplied: Readonly<Record<string, Schema.Json>> | undefined,
  key: string
) => {
  if (supplied === undefined) {
    return;
  }

  const direct = lookupCaseInsensitive(supplied, key);

  if (direct.found) {
    return direct.value;
  }

  if (!key.includes(".")) {
    return;
  }

  const segments = key.split(".");
  let cursor: Schema.Json | undefined = supplied;

  for (const segment of segments) {
    if (
      FORBIDDEN_VARIABLE_SEGMENTS.has(segment.toLowerCase()) ||
      !isJsonObject(cursor)
    ) {
      return;
    }

    const next = lookupCaseInsensitive(cursor, segment);

    if (!next.found) {
      return;
    }

    cursor = next.value;
  }

  return cursor;
};

type TemplateVariablesValidationResult =
  | { readonly ok: true }
  | {
      readonly detail: string;
      readonly invalid: readonly TemplateVariableTypeMismatchValue[];
      readonly missing: readonly string[];
      readonly ok: false;
    };

/**
 * Validates caller-supplied Transactional `variables` against a Template's
 * declared `requiredVariables` schema. Required variables must be present and
 * non-null; any supplied variable (required or optional) must match its
 * declared JSON type.
 */
export const validateTemplateVariables = (
  definitions: readonly TemplateVariableValue[],
  supplied: Readonly<Record<string, Schema.Json>> | undefined
) => {
  if (definitions.length === 0) {
    return { ok: true } satisfies TemplateVariablesValidationResult;
  }

  const missing: string[] = [];
  const invalid: TemplateVariableTypeMismatchValue[] = [];

  for (const definition of definitions) {
    const value = resolveSuppliedVariable(supplied, definition.key);

    if (value === undefined || value === null) {
      if (definition.required) {
        missing.push(definition.key);
      }

      continue;
    }

    if (!matchesDeclaredType(value, definition.type)) {
      invalid.push({
        actualType: runtimeTypeOf(value),
        expectedType: definition.type,
        key: definition.key,
      });
    }
  }

  if (missing.length === 0 && invalid.length === 0) {
    return { ok: true } satisfies TemplateVariablesValidationResult;
  }

  const parts: string[] = [];

  if (missing.length > 0) {
    parts.push(
      `Missing required template ${missing.length === 1 ? "variable" : "variables"}: ${missing.join(", ")}.`
    );
  }

  if (invalid.length > 0) {
    const summary = invalid
      .map(
        (entry) =>
          `${entry.key} (expected ${entry.expectedType}, got ${entry.actualType})`
      )
      .join(", ");

    parts.push(
      `Invalid template ${invalid.length === 1 ? "variable" : "variables"}: ${summary}.`
    );
  }

  return {
    detail: parts.join(" "),
    invalid,
    missing,
    ok: false,
  } satisfies TemplateVariablesValidationResult;
};
