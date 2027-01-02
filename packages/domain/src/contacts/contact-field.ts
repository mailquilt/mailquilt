import { Schema, SchemaTransformation } from "effect";

import { ContactFieldIdSchema } from "../ids.ts";
import {
  hasNoNulCharacters,
  NO_NUL_CHARACTERS_MESSAGE,
  noNulCharacters,
} from "../shared/no-nul-characters.ts";

/** The most custom fields an Organization can define. */
export const MAX_CONTACT_FIELDS = 100;

export const MAX_CONTACT_FIELD_KEY_LENGTH = 64;

const MAX_CONTACT_FIELD_NAME_LENGTH = 100;

/**
 * Maximum length of a `text` custom field value. Capped at 500 characters so
 * `lower(value_text)` always fits in Postgres's B-tree index row limit even
 * for 4-byte UTF-8 characters.
 */
export const MAX_CONTACT_FIELD_TEXT_LENGTH = 500;

export const MAX_CONTACT_SEARCH_LENGTH = 254;

// WARNING: Either ASCII case passes the pattern so a typed client can send a key as typed; decoding trims and lowercases it.
const CONTACT_FIELD_KEY_PATTERN = /^[a-zA-Z][a-zA-Z0-9_]*$/u;

const LEGACY_RESERVED_CONTACT_FIELD_KEYS = new Set([
  "email",
  "created_at",
  "opted_out_at",
]);

const RESERVED_CONTACT_FIELD_KEYS = new Set([
  ...LEGACY_RESERVED_CONTACT_FIELD_KEYS,
  "snoozed_until",
  "email_frequency",
]);

const ISO_DATE_PATTERN = /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/u;

const isString = Schema.is(Schema.String);

const isFiniteNumber = Schema.is(Schema.Finite);

const isBoolean = Schema.is(Schema.Boolean);

/** The supported types for Contact custom fields. */
export const ContactFieldTypeSchema = Schema.Literals([
  "text",
  "number",
  "date",
  "boolean",
]);

export type ContactFieldType = typeof ContactFieldTypeSchema.Type;

/**
 * A custom field's stable key, such as `company` or `plan_tier`. Spaces around
 * it are trimmed, and it's lowercased. Keys start with an ASCII letter and
 * contain only lowercase letters, digits and underscores.
 *
 * Allows legacy stored keys (`snoozed_until`, `email_frequency`) created before
 * v0.14.0 so upgraded Organizations can keep reading, exporting, and deleting
 * them; use {@link NewContactFieldKey} when creating new custom fields.
 */
export const ContactFieldKey = Schema.Trim.pipe(
  Schema.decodeTo(
    Schema.String.check(
      Schema.isNonEmpty({ message: "Enter a field key." }),
      Schema.isMaxLength(MAX_CONTACT_FIELD_KEY_LENGTH, {
        message: `Use at most ${MAX_CONTACT_FIELD_KEY_LENGTH} characters.`,
      }),
      Schema.isPattern(CONTACT_FIELD_KEY_PATTERN, {
        message:
          "Start with a letter and use only lowercase letters, numbers and underscores.",
      }),
      Schema.makeFilter((key) => !LEGACY_RESERVED_CONTACT_FIELD_KEYS.has(key), {
        message:
          "That key is reserved for a built-in Contact column (email, created_at, opted_out_at).",
      })
    ),
    SchemaTransformation.toLowerCase()
  )
);

/**
 * Write-time validation for creating a new custom field key. Rejects all
 * built-in Contact columns, including `snoozed_until` and `email_frequency`.
 */
export const NewContactFieldKey = ContactFieldKey.check(
  Schema.makeFilter((key) => !RESERVED_CONTACT_FIELD_KEYS.has(key), {
    message:
      "That key is reserved for a built-in Contact column (email, created_at, opted_out_at, snoozed_until, email_frequency).",
  })
);

/** What a custom field is called in the UI. Spaces around it are trimmed. */
export const ContactFieldName = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a name for the field." }),
  Schema.isMaxLength(MAX_CONTACT_FIELD_NAME_LENGTH, {
    message: `Use at most ${MAX_CONTACT_FIELD_NAME_LENGTH} characters.`,
  }),
  noNulCharacters
);

/** A custom field definition belonging to an Organization. */
export class ContactField extends Schema.Class<ContactField>("ContactField")({
  id: ContactFieldIdSchema,
  key: ContactFieldKey,
  name: ContactFieldName,
  type: ContactFieldTypeSchema,
  createdAt: Schema.DateTimeUtc,
}) {}

/**
 * Checks that `value` is a real Gregorian calendar date in `YYYY-MM-DD`
 * format (rejecting impossible dates like `2026-02-29` or `2026-13-01`).
 */
export const isValidIsoDate = (value: string) => {
  const match = ISO_DATE_PATTERN.exec(value);

  if (match?.groups === undefined) {
    return false;
  }

  const year = Number(match.groups.year);
  const month = Number(match.groups.month);
  const day = Number(match.groups.day);

  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }

  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);

  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
};

const ContactFieldValueSchema = Schema.Union([
  Schema.String.check(
    Schema.isMaxLength(MAX_CONTACT_FIELD_TEXT_LENGTH, {
      message: `Use at most ${MAX_CONTACT_FIELD_TEXT_LENGTH} characters.`,
    }),
    noNulCharacters
  ),
  Schema.Finite,
  Schema.Boolean,
]);

export type ContactFieldValue = typeof ContactFieldValueSchema.Type;

/** A validated custom field value paired with its field type. */
export type TypedContactFieldValue =
  | { readonly type: "text"; readonly value: string }
  | { readonly type: "number"; readonly value: number }
  | { readonly type: "date"; readonly value: string }
  | { readonly type: "boolean"; readonly value: boolean };

const isContactFieldKey = Schema.is(ContactFieldKey);

const normalizeContactFieldRecordKeys = <V>(
  record: Readonly<Record<string, V>>
) =>
  Object.fromEntries(
    Object.entries(record).map(([key, value]) => [
      key.trim().toLowerCase(),
      value,
    ])
  );

/**
 * Builds a strict `Schema.Record` keyed by `ContactFieldKey` that trims and
 * lowercases keys on decode while rejecting invalid, reserved, or NUL keys on
 * decode, `Schema.is`, and encode (never silently stripping them).
 */
export const contactFieldRecordSchema = <A>(
  valueSchema: Schema.Codec<A, A, never, never>
) =>
  Schema.Record(Schema.String, valueSchema).pipe(
    Schema.decodeTo(
      Schema.Record(Schema.String, valueSchema).check(
        Schema.makeFilter(
          (record) =>
            Object.keys(record).every((key) => isContactFieldKey(key)),
          {
            message:
              "Start with a letter and use only lowercase letters, numbers and underscores.",
          }
        )
      ),
      SchemaTransformation.transform({
        decode: normalizeContactFieldRecordKeys,
        encode: (record) => record,
      })
    )
  );

/** A Contact's set custom field values, keyed by each field's `key`. */
export const ContactFieldsSchema = contactFieldRecordSchema(
  ContactFieldValueSchema
);

export type ContactFields = typeof ContactFieldsSchema.Type;

/**
 * Custom field values supplied when creating or updating a Contact. Passing
 * `null` clears that field; omitting a key on update leaves it unchanged.
 */
export const ContactFieldsInput = contactFieldRecordSchema(
  Schema.NullOr(ContactFieldValueSchema)
);

export type ContactFieldsPatch = typeof ContactFieldsInput.Type;

/** Operators supported when filtering Contacts by a custom field. */
export const ContactFieldFilterOperatorSchema = Schema.Literals([
  "eq",
  "contains",
  "gt",
  "gte",
  "lt",
  "lte",
  "exists",
]);

export type ContactFieldFilterOperator =
  typeof ContactFieldFilterOperatorSchema.Type;

/** Case-insensitive email search query for listing Contacts. */
export const ContactSearch = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter text to search for." }),
  Schema.isMaxLength(MAX_CONTACT_SEARCH_LENGTH, {
    message: `Use at most ${MAX_CONTACT_SEARCH_LENGTH} characters.`,
  }),
  noNulCharacters
);

/** Raw query-parameter value for filtering Contacts by a custom field. */
export const ContactFieldFilterValue = Schema.String.check(
  Schema.isMaxLength(MAX_CONTACT_FIELD_TEXT_LENGTH, {
    message: `Use at most ${MAX_CONTACT_FIELD_TEXT_LENGTH} characters.`,
  }),
  noNulCharacters
);

export type FieldValidationResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly detail: string };

const failValidation = (detail: string) =>
  ({ detail, ok: false }) satisfies FieldValidationResult<never>;

/** Validates a JSON value against a custom field's defined type. */
export const validateContactFieldValue = (
  type: ContactFieldType,
  value: ContactFieldValue
) => {
  if (type === "text") {
    if (!isString(value)) {
      return failValidation("Expected a text value.");
    }

    if (!hasNoNulCharacters(value)) {
      return failValidation(NO_NUL_CHARACTERS_MESSAGE);
    }

    if (value.length > MAX_CONTACT_FIELD_TEXT_LENGTH) {
      return failValidation(
        `Text value must be at most ${MAX_CONTACT_FIELD_TEXT_LENGTH} characters.`
      );
    }

    return {
      ok: true,
      value: { type: "text", value },
    } satisfies FieldValidationResult<TypedContactFieldValue>;
  }

  if (type === "number") {
    if (!isFiniteNumber(value)) {
      return failValidation("Expected a finite number.");
    }

    return {
      ok: true,
      value: { type: "number", value },
    } satisfies FieldValidationResult<TypedContactFieldValue>;
  }

  if (type === "date") {
    if (!isString(value) || !isValidIsoDate(value)) {
      return failValidation("Expected a valid date in YYYY-MM-DD format.");
    }

    return {
      ok: true,
      value: { type: "date", value },
    } satisfies FieldValidationResult<TypedContactFieldValue>;
  }

  if (!isBoolean(value)) {
    return failValidation("Expected a boolean value.");
  }

  return {
    ok: true,
    value: { type: "boolean", value },
  } satisfies FieldValidationResult<TypedContactFieldValue>;
};

const RANGE_OPERATORS = new Set<ContactFieldFilterOperator>([
  "gt",
  "gte",
  "lt",
  "lte",
]);

const parseTextFilterValue = (
  operator: ContactFieldFilterOperator,
  rawValue: string
) => {
  if (!hasNoNulCharacters(rawValue)) {
    return failValidation(NO_NUL_CHARACTERS_MESSAGE);
  }

  if (operator === "contains" && rawValue.trim().length === 0) {
    return failValidation("Enter text to match for the contains filter.");
  }

  if (rawValue.length > MAX_CONTACT_FIELD_TEXT_LENGTH) {
    return failValidation(
      `Text value must be at most ${MAX_CONTACT_FIELD_TEXT_LENGTH} characters.`
    );
  }

  return {
    ok: true,
    value: { type: "text", value: rawValue },
  } satisfies FieldValidationResult<TypedContactFieldValue | null>;
};

/**
 * Validates a custom field filter operator and parses its query-string value
 * according to the field's defined type.
 */
export const parseContactFieldFilterValue = (
  type: ContactFieldType,
  operator: ContactFieldFilterOperator,
  rawValue: string | undefined
) => {
  if (operator === "exists") {
    if (rawValue !== undefined) {
      return failValidation("The exists filter does not take a value.");
    }

    return {
      ok: true,
      value: null,
    } satisfies FieldValidationResult<TypedContactFieldValue | null>;
  }

  if (rawValue === undefined) {
    return failValidation("Enter a value for this field filter.");
  }

  if (operator === "contains" && type !== "text") {
    return failValidation(
      "The contains filter is only supported for text fields."
    );
  }

  if (RANGE_OPERATORS.has(operator) && type !== "number" && type !== "date") {
    return failValidation(
      `The ${operator} filter is only supported for number and date fields.`
    );
  }

  if (type === "text") {
    return parseTextFilterValue(operator, rawValue);
  }

  if (type === "number") {
    const trimmed = rawValue.trim();

    if (trimmed.length === 0) {
      return failValidation("Expected a finite number.");
    }

    const parsed = Number(trimmed);

    if (!Number.isFinite(parsed)) {
      return failValidation("Expected a finite number.");
    }

    return {
      ok: true,
      value: { type: "number", value: parsed },
    } satisfies FieldValidationResult<TypedContactFieldValue | null>;
  }

  if (type === "date") {
    const trimmed = rawValue.trim();

    if (!isValidIsoDate(trimmed)) {
      return failValidation("Expected a valid date in YYYY-MM-DD format.");
    }

    return {
      ok: true,
      value: { type: "date", value: trimmed },
    } satisfies FieldValidationResult<TypedContactFieldValue | null>;
  }

  const trimmed = rawValue.trim();

  if (trimmed === "true") {
    return {
      ok: true,
      value: { type: "boolean", value: true },
    } satisfies FieldValidationResult<TypedContactFieldValue | null>;
  }

  if (trimmed === "false") {
    return {
      ok: true,
      value: { type: "boolean", value: false },
    } satisfies FieldValidationResult<TypedContactFieldValue | null>;
  }

  return failValidation("Expected 'true' or 'false'.");
};
