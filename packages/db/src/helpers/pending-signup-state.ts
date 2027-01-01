import { isValidIsoDate, normalizeRecipientLocale } from "@repo/domain";
import type { ContactFieldType, TypedContactFieldValue } from "@repo/domain";
import { Schema } from "effect";

const ScalarFieldSchema = Schema.Union([
  Schema.String,
  Schema.Number,
  Schema.Boolean,
  Schema.Null,
]);

/** Schema for persisted `subscriptions.pending_signup_state` JSONB objects. */
export const PendingSignupStateSchema = Schema.Struct({
  contactCreated: Schema.optional(Schema.Boolean),
  customFields: Schema.optional(
    Schema.Record(Schema.String, ScalarFieldSchema)
  ),
  locale: Schema.optional(Schema.NullOr(Schema.String)),
  trackingOptIn: Schema.optional(Schema.Boolean),
  upgradeToExpress: Schema.optional(Schema.Boolean),
});

export type StoredPendingSignupState = Schema.Schema.Type<
  typeof PendingSignupStateSchema
>;

interface MutablePendingSignupState {
  contactCreated?: boolean;
  customFields?: Readonly<Record<string, string | number | boolean | null>>;
  locale?: string | null;
  trackingOptIn?: boolean;
  upgradeToExpress?: boolean;
}

const isString = Schema.is(Schema.String);
const isFiniteNumber = Schema.is(Schema.Finite);
const isBoolean = Schema.is(Schema.Boolean);

/** Builds a compact `subscriptions.pending_signup_state` payload for deferred double opt-in mutations, or `null` when nothing is deferred. */
export const buildPendingSignupState = (input: {
  readonly contactCreated?: boolean | undefined;
  readonly customFields?:
    | Readonly<Record<string, TypedContactFieldValue>>
    | undefined;
  readonly locale?: string | null | undefined;
  readonly trackingOptIn?: boolean | undefined;
  readonly upgradeToExpress?: boolean | undefined;
}) => {
  const scalars: Record<string, string | number | boolean | null> = {};

  for (const [key, typed] of Object.entries(input.customFields ?? {})) {
    scalars[key] = typed.value;
  }

  const state: MutablePendingSignupState = {};

  if (input.contactCreated === true) {
    state.contactCreated = true;
  }

  if (Object.keys(scalars).length > 0) {
    state.customFields = scalars;
  }

  if (input.locale !== undefined && input.locale !== null) {
    state.locale = input.locale;
  }

  if (input.trackingOptIn === true) {
    state.trackingOptIn = true;
  }

  if (input.upgradeToExpress === true) {
    state.upgradeToExpress = true;
  }

  return Object.keys(state).length > 0
    ? (state satisfies StoredPendingSignupState)
    : null;
};

/** Reconstructs a `TypedContactFieldValue` from a deferred JSON scalar using the Contact Field's live type. */
export const decodeDeferredContactFieldValue = (
  type: ContactFieldType,
  raw: string | number | boolean | null
) => {
  if (raw === null) {
    return null;
  }

  if (type === "text") {
    return isString(raw)
      ? ({ type: "text", value: raw } satisfies TypedContactFieldValue)
      : null;
  }

  if (type === "number") {
    return isFiniteNumber(raw)
      ? ({ type: "number", value: raw } satisfies TypedContactFieldValue)
      : null;
  }

  if (type === "date") {
    return isString(raw) && isValidIsoDate(raw)
      ? ({ type: "date", value: raw } satisfies TypedContactFieldValue)
      : null;
  }

  return isBoolean(raw)
    ? ({ type: "boolean", value: raw } satisfies TypedContactFieldValue)
    : null;
};

/** Validates and normalizes a deferred recipient locale string from `pending_signup_state`. */
export const normalizeDeferredLocale = (raw: string | null | undefined) =>
  raw === undefined || raw === null ? null : normalizeRecipientLocale(raw);
