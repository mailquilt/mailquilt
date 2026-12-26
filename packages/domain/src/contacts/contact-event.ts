import { Schema } from "effect";

import { ContactIdSchema, EventIdSchema } from "../ids.ts";
import { Count } from "../shared/count.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";

/** Maximum length of an Event's machine-readable name (`[a-z0-9._-]{1,64}`). */
export const MAX_EVENT_NAME_LENGTH = 64;

/** Maximum number of top-level keys allowed in an Event's `properties` object. */
export const MAX_EVENT_PROPERTY_KEYS = 32;

/** Maximum serialized UTF-8 byte length of an Event's `properties` object (4 KiB). */
export const MAX_EVENT_PROPERTIES_BYTES = 4 * 1024;

const MAX_EVENT_PROPERTY_KEY_LENGTH = 128;

const MAX_EVENT_IDEMPOTENCY_KEY_LENGTH = 255;

/** How long an Event idempotency key deduplicates replays per Organization. */
export const EVENT_IDEMPOTENCY_TTL_HOURS = 24;

const EVENT_NAME_PATTERN = /^[a-z0-9._-]{1,64}$/u;

const FORBIDDEN_PROPERTY_KEYS = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

const ONE_BYTE = 0x80;

const TWO_BYTES = 0x8_00;

const THREE_BYTES = 0x1_00_00;

const utf8Bytes = (codePoint: number) => {
  if (codePoint < ONE_BYTE) {
    return 1;
  }

  if (codePoint < TWO_BYTES) {
    return 2;
  }

  return codePoint < THREE_BYTES ? 3 : 4;
};

/** Returns the UTF-8 byte length of `properties` serialized as JSON. */
export const eventPropertiesBytes = (
  properties: Readonly<Record<string, EventPropertyValue>>
) => {
  let bytes = 0;

  for (const character of JSON.stringify(properties)) {
    bytes += utf8Bytes(character.codePointAt(0) ?? 0);
  }

  return bytes;
};

/**
 * A named Contact Event identifier (lowercase ASCII letters, digits, dots,
 * underscores, and hyphens, 1–64 characters), such as `signed_up` or
 * `order.placed`.
 */
export const EventName = Schema.String.check(
  Schema.isNonEmpty({ message: "Enter an event name." }),
  Schema.isMaxLength(MAX_EVENT_NAME_LENGTH, {
    message: `Use at most ${MAX_EVENT_NAME_LENGTH} characters.`,
  }),
  Schema.isPattern(EVENT_NAME_PATTERN, {
    message:
      "Use only lowercase letters, numbers, dots, underscores, and hyphens.",
  })
);

/** One property key in an Event's shallow `properties` object. */
export const EventPropertyKey = Schema.String.check(
  Schema.isNonEmpty({ message: "Event property keys cannot be empty." }),
  Schema.isMaxLength(MAX_EVENT_PROPERTY_KEY_LENGTH, {
    message: `Event property keys must be at most ${MAX_EVENT_PROPERTY_KEY_LENGTH} characters.`,
  }),
  noNulCharacters,
  Schema.makeFilter((key) => !FORBIDDEN_PROPERTY_KEYS.has(key), {
    message: "That event property key is reserved.",
  })
);

const isEventPropertyKey = Schema.is(EventPropertyKey);

/** One primitive value allowed inside an Event's shallow `properties` object. */
export const EventPropertyValueSchema = Schema.Union([
  Schema.String.check(noNulCharacters),
  Schema.Finite,
  Schema.Boolean,
  Schema.Null,
]);

export type EventPropertyValue = typeof EventPropertyValueSchema.Type;

/**
 * Shallow structured properties attached to a Contact Event: at most 32 keys,
 * primitive values only (`string | number | boolean | null`), and at most 4 KiB
 * serialized as UTF-8 JSON.
 */
export const EventProperties = Schema.Record(
  Schema.String,
  EventPropertyValueSchema
).check(
  Schema.makeFilter(
    (properties) =>
      Object.keys(properties).every((key) => isEventPropertyKey(key)),
    {
      message:
        "Event property keys must be non-empty, at most 128 characters, and contain no NUL characters.",
    }
  ),
  Schema.makeFilter(
    (properties) => Object.keys(properties).length <= MAX_EVENT_PROPERTY_KEYS,
    {
      message: `Include at most ${MAX_EVENT_PROPERTY_KEYS} event properties.`,
    }
  ),
  Schema.makeFilter(
    (properties) =>
      eventPropertiesBytes(properties) <= MAX_EVENT_PROPERTIES_BYTES,
    {
      message: "Event properties must be at most 4 KiB when serialized.",
    }
  )
);

export type EventPropertiesRecord = typeof EventProperties.Type;

/** Optional caller-supplied key for 24-hour per-Organization replay deduplication. */
export const EventIdempotencyKey = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter an idempotency key." }),
  Schema.isMaxLength(MAX_EVENT_IDEMPOTENCY_KEY_LENGTH, {
    message: `Use at most ${MAX_EVENT_IDEMPOTENCY_KEY_LENGTH} characters.`,
  }),
  noNulCharacters
);

/** Contact Event ingestion source literal schema. */
export const ContactEventSourceSchema = Schema.Literals([
  "api",
  "incoming-webhook",
]);

export type ContactEventSource = typeof ContactEventSourceSchema.Type;

/**
 * A named fact reported about a Contact (`evt_…`) through the Events API or an
 * Incoming Webhook, distinct from internal Campaign delivery events.
 */
export class ContactEvent extends Schema.Class<ContactEvent>("ContactEvent")({
  contactId: ContactIdSchema,
  id: EventIdSchema,
  name: EventName,
  occurredAt: Schema.DateTimeUtc,
  properties: EventProperties,
  source: ContactEventSourceSchema,
}) {}

/**
 * One page of a Contact's retained Events, newest first (ADR 0008). `total`
 * counts every retained Event for the Contact, and `start` is how many come
 * before this page. `previous` and `next` are the cursors for the pages either
 * side, or `null` at either end.
 */
export class ContactEventPage extends Schema.Class<ContactEventPage>(
  "ContactEventPage"
)({
  events: Schema.Array(ContactEvent),
  next: Schema.NullOr(EventIdSchema),
  previous: Schema.NullOr(EventIdSchema),
  start: Count,
  total: Count,
  totalCapped: Schema.optionalKey(Schema.Boolean),
}) {}

/** Summary of a distinct Event name seen in `contact_events` or mapped on an Incoming Webhook. */
export class EventNameSummary extends Schema.Class<EventNameSummary>(
  "EventNameSummary"
)({
  lastOccurredAt: Schema.NullOr(Schema.DateTimeUtc),
  name: EventName,
  propertyKeys: Schema.Array(Schema.String),
}) {}
