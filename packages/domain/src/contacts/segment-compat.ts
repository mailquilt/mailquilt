import { Option, Predicate, Schema } from "effect";

import { ContactIdSchema, ListIdSchema } from "../ids.ts";
import {
  ConsentLegalBasisSchema,
  legalBasisSupportsExpiry,
} from "../lists/subscription.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";
import { ConsentExternalRef, ConsentManagerId } from "./consent-event.ts";
import {
  EventIdempotencyKey,
  EventName,
  eventPropertiesBytes,
  EventPropertyKey,
  MAX_EVENT_NAME_LENGTH,
  MAX_EVENT_PROPERTIES_BYTES,
  MAX_EVENT_PROPERTY_KEYS,
} from "./contact-event.ts";
import type { EventPropertiesRecord } from "./contact-event.ts";
import { ContactEmail } from "./contact.ts";

const MAX_SEGMENT_USER_ID_LENGTH = 255;

const MAX_SEGMENT_EVENT_INPUT_LENGTH = 128;

const MAX_SEGMENT_LIST_IDS = 100;

const MAX_SEGMENT_RECORD_KEYS = 200;

const DISALLOWED_EVENT_CHARS = /[^a-z0-9._-]+/gu;

const CONSECUTIVE_UNDERSCORES = /_+/gu;

const isValidEmail = Schema.is(ContactEmail);

const isValidContactId = Schema.is(ContactIdSchema);

const decodeEventNameOption = Schema.decodeUnknownOption(EventName);

const isValidEventName = (value: string) =>
  Option.isSome(decodeEventNameOption(value));

const isValidEventPropertyKey = Schema.is(EventPropertyKey);

const SegmentUserId = Schema.Trim.check(
  Schema.isNonEmpty({ message: "userId cannot be empty." }),
  Schema.isMaxLength(MAX_SEGMENT_USER_ID_LENGTH, {
    message: `Use at most ${MAX_SEGMENT_USER_ID_LENGTH} characters for userId.`,
  }),
  noNulCharacters
);

const SegmentEventInput = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter an event name." }),
  Schema.isMaxLength(MAX_SEGMENT_EVENT_INPUT_LENGTH, {
    message: `Use at most ${MAX_SEGMENT_EVENT_INPUT_LENGTH} characters.`,
  }),
  noNulCharacters
);

const SegmentRecord = Schema.Record(Schema.String, Schema.Json).check(
  Schema.makeFilter(
    (record) => Object.keys(record).every((key) => !key.includes("\0")),
    {
      message: "Object keys cannot contain NUL characters.",
    }
  ),
  Schema.makeFilter(
    (record) => Object.keys(record).length <= MAX_SEGMENT_RECORD_KEYS,
    {
      message: `Include at most ${MAX_SEGMENT_RECORD_KEYS} top-level keys.`,
    }
  )
);

/**
 * Normalizes a Segment-style event name (e.g. `"Order Completed"`, `"User Signed Up"`)
 * into Mailquilt's machine-readable `EventName` (`[a-z0-9._-]{1,64}`).
 * Already valid `EventName` values are preserved unchanged.
 * Returns `null` if no valid alphanumeric/separator characters remain.
 */
export const normalizeSegmentEventName = (raw: string) => {
  const trimmed = raw.trim();

  if (isValidEventName(trimmed)) {
    return trimmed;
  }

  let normalized = trimmed
    .toLowerCase()
    .replaceAll(DISALLOWED_EVENT_CHARS, "_")
    .replaceAll(CONSECUTIVE_UNDERSCORES, "_");

  while (normalized.startsWith("_")) {
    normalized = normalized.slice(1);
  }

  while (normalized.endsWith("_")) {
    normalized = normalized.slice(0, -1);
  }

  if (normalized.length > MAX_EVENT_NAME_LENGTH) {
    normalized = normalized.slice(0, MAX_EVENT_NAME_LENGTH);

    while (normalized.endsWith("_")) {
      normalized = normalized.slice(0, -1);
    }
  }

  return isValidEventName(normalized) ? normalized : null;
};

/**
 * Converts a camelCase or kebab-case Segment trait key (e.g. `firstName`,
 * `plan-tier`) into Mailquilt's snake_case custom field key (`first_name`,
 * `plan_tier`). Returns `null` if empty or invalid.
 */
export const normalizeSegmentTraitKey = (rawKey: string) => {
  const trimmed = rawKey.trim();

  if (trimmed.length === 0) {
    return null;
  }

  let result = "";
  let previousWasLowerOrDigit = false;

  for (const ch of trimmed) {
    const code = ch.codePointAt(0) ?? 0;
    const isUpper = code >= 65 && code <= 90;
    const isLower = code >= 97 && code <= 122;
    const isDigit = code >= 48 && code <= 57;

    if (isUpper) {
      if (previousWasLowerOrDigit && !result.endsWith("_")) {
        result += "_";
      }

      result += ch.toLowerCase();
      previousWasLowerOrDigit = false;
    } else if (isLower || isDigit) {
      result += ch;
      previousWasLowerOrDigit = true;
    } else if (
      (ch === "_" || ch === "-" || ch === " " || ch === ".") &&
      result.length > 0 &&
      !result.endsWith("_")
    ) {
      result += "_";
      previousWasLowerOrDigit = false;
    } else {
      return null;
    }
  }

  while (result.endsWith("_")) {
    result = result.slice(0, -1);
  }

  return result.length > 0 ? result : null;
};

const extractEmailFromRecord = (
  record: Readonly<Record<string, Schema.Json>> | undefined
) => {
  if (record === undefined) {
    return;
  }

  const rawEmail = record.email;

  if (!Predicate.isString(rawEmail)) {
    return;
  }

  const trimmed = rawEmail.trim();

  return isValidEmail(trimmed) ? trimmed : undefined;
};

/**
 * Resolves the target Contact email or Contact ID / external `userId` from a
 * Segment `/identify` payload.
 */
export const resolveSegmentIdentifyTarget = (input: {
  readonly email?: string | undefined;
  readonly traits?: Readonly<Record<string, Schema.Json>> | undefined;
  readonly userId?: string | undefined;
}) => {
  const email = input.email ?? extractEmailFromRecord(input.traits);

  if (email !== undefined) {
    return { email, kind: "email" as const };
  }

  if (input.userId !== undefined) {
    if (isValidContactId(input.userId)) {
      return { contactId: input.userId, kind: "contactId" as const };
    }

    if (isValidEmail(input.userId)) {
      return { email: input.userId, kind: "email" as const };
    }

    return { kind: "userId" as const, userId: input.userId };
  }

  return null;
};

/**
 * Resolves the target Contact from a Segment `/track` payload: explicit
 * `contactId`, explicit `email`, `properties.email`, or `userId` (matched as
 * Contact ID, email address, or `user_id` custom field).
 */
export const resolveSegmentTrackTarget = (input: {
  readonly contactId?: typeof ContactIdSchema.Type | undefined;
  readonly email?: string | undefined;
  readonly properties?: Readonly<Record<string, Schema.Json>> | undefined;
  readonly userId?: string | undefined;
}) => {
  if (input.contactId !== undefined) {
    return { contactId: input.contactId, kind: "contactId" as const };
  }

  const email = input.email ?? extractEmailFromRecord(input.properties);

  if (email !== undefined) {
    return { email, kind: "email" as const };
  }

  if (input.userId !== undefined) {
    if (isValidContactId(input.userId)) {
      return { contactId: input.userId, kind: "contactId" as const };
    }

    if (isValidEmail(input.userId)) {
      return { email: input.userId, kind: "email" as const };
    }

    return { kind: "userId" as const, userId: input.userId };
  }

  return null;
};

const isPrimitiveProperty = (
  value: Schema.Json
): value is string | number | boolean | null =>
  value === null ||
  Predicate.isBoolean(value) ||
  (Predicate.isNumber(value) && Number.isFinite(value)) ||
  (Predicate.isString(value) && !value.includes("\0"));

/**
 * Extracts bounded shallow primitive event properties from a Segment `/track`
 * `properties` object, preserving at most 32 keys and 4 KiB serialized UTF-8
 * JSON while ignoring nested objects/arrays and reserved keys.
 */
export const sanitizeSegmentTrackProperties = (
  raw: Readonly<Record<string, Schema.Json>> | undefined
) => {
  const properties: Record<string, string | number | boolean | null> = {};

  if (raw === undefined) {
    return properties satisfies EventPropertiesRecord;
  }

  let count = 0;

  for (const [key, value] of Object.entries(raw)) {
    if (count >= MAX_EVENT_PROPERTY_KEYS) {
      break;
    }

    if (!isValidEventPropertyKey(key) || !isPrimitiveProperty(value)) {
      continue;
    }

    const candidate = { ...properties, [key]: value };

    if (eventPropertiesBytes(candidate) > MAX_EVENT_PROPERTIES_BYTES) {
      break;
    }

    properties[key] = value;
    count += 1;
  }

  return properties satisfies EventPropertiesRecord;
};

/** Segment-compatible `/identify` HTTP API payload. */
export const SegmentIdentifyPayload = Schema.Struct({
  consentExpiresAt: Schema.optionalKey(Schema.NullOr(Schema.DateTimeUtc)),
  consentManagerId: Schema.optionalKey(ConsentManagerId),
  email: Schema.optionalKey(ContactEmail),
  externalRef: Schema.optionalKey(ConsentExternalRef),
  legalBasis: Schema.optionalKey(ConsentLegalBasisSchema),
  listIds: Schema.optionalKey(
    Schema.Array(ListIdSchema).check(Schema.isMaxLength(MAX_SEGMENT_LIST_IDS))
  ),
  messageId: Schema.optionalKey(EventIdempotencyKey),
  timestamp: Schema.optionalKey(Schema.DateTimeUtc),
  traits: Schema.optionalKey(SegmentRecord),
  userId: Schema.optionalKey(SegmentUserId),
})
  .check(
    Schema.makeFilter((input) => resolveSegmentIdentifyTarget(input) !== null, {
      message: "Provide email, traits.email, or userId to identify a contact.",
    }),
    Schema.makeFilter(
      (input) =>
        (input.consentManagerId === undefined) ===
        (input.externalRef === undefined),
      {
        message: "Provide both consentManagerId and externalRef together.",
      }
    ),
    Schema.makeFilter(
      (input) => {
        if (
          input.consentExpiresAt === undefined ||
          input.consentExpiresAt === null
        ) {
          return true;
        }

        const basis = input.legalBasis ?? "express";

        return legalBasisSupportsExpiry(basis);
      },
      {
        message:
          "Consent expiry can only be set for implied_purchase or implied_inquiry legal bases.",
      }
    )
  )
  .annotate({ identifier: "SegmentIdentifyPayload" });

/** Segment-compatible `/track` HTTP API payload. */
export const SegmentTrackPayload = Schema.Struct({
  contactId: Schema.optionalKey(ContactIdSchema),
  email: Schema.optionalKey(ContactEmail),
  event: SegmentEventInput.check(
    Schema.makeFilter((raw) => normalizeSegmentEventName(raw) !== null, {
      message:
        "Event name must contain at least one letter, number, dot, underscore, or hyphen.",
    })
  ),
  messageId: Schema.optionalKey(EventIdempotencyKey),
  properties: Schema.optionalKey(SegmentRecord),
  timestamp: Schema.optionalKey(Schema.DateTimeUtc),
  userId: Schema.optionalKey(SegmentUserId),
})
  .check(
    Schema.makeFilter((input) => resolveSegmentTrackTarget(input) !== null, {
      message:
        "Provide email, properties.email, contactId, or userId to track an event.",
    })
  )
  .annotate({ identifier: "SegmentTrackPayload" });
