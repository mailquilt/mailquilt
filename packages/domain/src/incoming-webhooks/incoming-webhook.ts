import { Schema } from "effect";

import {
  EventName,
  EventPropertyKey,
  MAX_EVENT_PROPERTY_KEYS,
} from "../contacts/contact-event.ts";
import { ContactFieldKey } from "../contacts/contact-field.ts";
import {
  IncomingWebhookDeliveryIdSchema,
  IncomingWebhookIdSchema,
  IncomingWebhookSampleIdSchema,
  ListIdSchema,
  TagIdSchema,
} from "../ids.ts";
import { JsonPath } from "../shared/json-path.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";

/** Supported signature and secret verification modes for Incoming Webhooks. */
export const INCOMING_WEBHOOK_AUTH_MODES = [
  "hmac-typeform",
  "hmac-tally",
  "hmac-calcom",
  "hmac-calendly",
  "hmac-custom",
  "shared-secret",
] as const;

export const IncomingWebhookAuthModeSchema = Schema.Literals(
  INCOMING_WEBHOOK_AUTH_MODES
);

export type IncomingWebhookAuthMode = typeof IncomingWebhookAuthModeSchema.Type;

const MAX_INCOMING_WEBHOOK_NAME_LENGTH = 120;

const MAX_INCOMING_WEBHOOK_HEADER_LENGTH = 64;

/** Maximum length of a webhook signing secret or shared secret. */
export const MAX_INCOMING_WEBHOOK_SECRET_LENGTH = 512;

/** Maximum accepted request body size for Incoming Webhooks (64 KiB). */
export const MAX_INCOMING_WEBHOOK_BODY_BYTES = 64 * 1024;

/** Rolling maximum number of captured sample payloads stored per Incoming Webhook. */
export const MAX_INCOMING_WEBHOOK_SAMPLES = 5;

/** Rolling maximum number of delivery diagnostic entries stored per Incoming Webhook. */
export const MAX_INCOMING_WEBHOOK_DELIVERIES = 20;

const INCOMING_WEBHOOK_DELIVERY_OUTCOMES = [
  "processed",
  "captured",
  "skipped",
  "auth_failed",
  "invalid_json",
] as const;

const IncomingWebhookDeliveryOutcomeSchema = Schema.Literals(
  INCOMING_WEBHOOK_DELIVERY_OUTCOMES
);

export type IncomingWebhookDeliveryOutcome =
  typeof IncomingWebhookDeliveryOutcomeSchema.Type;

/** Retention window in hours for captured sample payloads before daily pruning. */
export const INCOMING_WEBHOOK_SAMPLE_TTL_HOURS = 24;

/** Per-webhook ingestion rate limit (requests per minute). */
export const INCOMING_WEBHOOK_RATE_LIMIT = { max: 120, minutes: 1 } as const;

/** Maximum clock skew / replay window in seconds for Calendly HMAC timestamps (5 minutes). */
export const INCOMING_WEBHOOK_CALENDLY_REPLAY_WINDOW_SECONDS = 300;

/** Maximum number of Contact custom field mappings per Incoming Webhook. */
export const MAX_INCOMING_WEBHOOK_CUSTOM_FIELDS = 50;

/** Maximum number of fixed Tags attached by an Incoming Webhook. */
export const MAX_INCOMING_WEBHOOK_TAGS = 20;

const HEADER_NAME_PATTERN = /^[A-Za-z0-9-]+$/u;

const isEventPropertyKey = Schema.is(EventPropertyKey);

const isContactFieldKey = Schema.is(ContactFieldKey);

/** Display name for an Incoming Webhook. */
export const IncomingWebhookName = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a name for the webhook." }),
  Schema.isMaxLength(MAX_INCOMING_WEBHOOK_NAME_LENGTH, {
    message: `Use at most ${MAX_INCOMING_WEBHOOK_NAME_LENGTH} characters.`,
  }),
  noNulCharacters
);

/** Optional custom HTTP header name used by `hmac-custom` or `shared-secret` modes. */
export const IncomingWebhookAuthHeader = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter a header name." }),
  Schema.isMaxLength(MAX_INCOMING_WEBHOOK_HEADER_LENGTH, {
    message: `Use at most ${MAX_INCOMING_WEBHOOK_HEADER_LENGTH} characters.`,
  }),
  Schema.isPattern(HEADER_NAME_PATTERN, {
    message: "Header names can contain only letters, numbers, and hyphens.",
  })
);

const IncomingWebhookSecret = Schema.Redacted(
  Schema.Trim.check(
    Schema.isNonEmpty({ message: "Enter a signing secret." }),
    Schema.isMaxLength(MAX_INCOMING_WEBHOOK_SECRET_LENGTH, {
      message: `Use at most ${MAX_INCOMING_WEBHOOK_SECRET_LENGTH} characters.`,
    }),
    noNulCharacters
  )
);

const IncomingWebhookEventMappingSchema = Schema.Struct({
  name: EventName,
  properties: Schema.Record(Schema.String, JsonPath).check(
    Schema.makeFilter(
      (record) => Object.keys(record).every((key) => isEventPropertyKey(key)),
      {
        message:
          "Event property keys must be non-empty, at most 128 characters, and not reserved.",
      }
    ),
    Schema.makeFilter(
      (record) => Object.keys(record).length <= MAX_EVENT_PROPERTY_KEYS,
      {
        message: `Map at most ${MAX_EVENT_PROPERTY_KEYS} event properties.`,
      }
    )
  ),
});

/**
 * Saved JSON-path mapping rules for an Incoming Webhook: required email path
 * (when configured), optional Contact custom field paths, optional target List,
 * optional fixed Tag IDs, optional dynamic Tag name path, and optional Event
 * name + property paths.
 */
export const IncomingWebhookMappingSchema = Schema.Struct({
  customFields: Schema.Record(Schema.String, JsonPath).check(
    Schema.makeFilter(
      (record) =>
        Object.keys(record).every(
          (key) => key === key.toLowerCase() && isContactFieldKey(key)
        ),
      {
        message:
          "Custom field keys must start with a letter and use lowercase letters, numbers, and underscores.",
      }
    ),
    Schema.makeFilter(
      (record) =>
        Object.keys(record).length <= MAX_INCOMING_WEBHOOK_CUSTOM_FIELDS,
      {
        message: `Map at most ${MAX_INCOMING_WEBHOOK_CUSTOM_FIELDS} custom fields.`,
      }
    )
  ),
  dynamicTagPath: Schema.NullOr(JsonPath),
  emailPath: Schema.NullOr(JsonPath),
  event: Schema.NullOr(IncomingWebhookEventMappingSchema),
  listId: Schema.NullOr(ListIdSchema),
  tagIds: Schema.Array(TagIdSchema).check(
    Schema.isMaxLength(MAX_INCOMING_WEBHOOK_TAGS, {
      message: `Attach at most ${MAX_INCOMING_WEBHOOK_TAGS} fixed tags.`,
    }),
    Schema.makeFilter((ids) => new Set(ids).size === ids.length, {
      message: "Each tag can only be added once.",
    })
  ),
});

export type IncomingWebhookMapping = typeof IncomingWebhookMappingSchema.Type;

/** Default unconfigured mapping when a new Incoming Webhook is created. */
export const EMPTY_INCOMING_WEBHOOK_MAPPING: IncomingWebhookMapping = {
  customFields: {},
  dynamicTagPath: null,
  emailPath: null,
  event: null,
  listId: null,
  tagIds: [],
};

/**
 * One Incoming Webhook configured for an Organization (`whk_…`). Signing
 * secrets are write-only and never returned.
 */
export class IncomingWebhook extends Schema.Class<IncomingWebhook>(
  "IncomingWebhook"
)({
  authHeader: Schema.NullOr(IncomingWebhookAuthHeader),
  authMode: IncomingWebhookAuthModeSchema,
  captureMode: Schema.Boolean,
  createdAt: Schema.DateTimeUtc,
  enabled: Schema.Boolean,
  endpointUrl: Schema.String,
  id: IncomingWebhookIdSchema,
  lastReceivedAt: Schema.NullOr(Schema.DateTimeUtc),
  mapping: IncomingWebhookMappingSchema,
  name: IncomingWebhookName,
  sampleCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  updatedAt: Schema.DateTimeUtc,
}) {}

/** Payload for creating an Incoming Webhook. */
export const CreateIncomingWebhookInput = Schema.Struct({
  authHeader: Schema.optionalKey(Schema.NullOr(IncomingWebhookAuthHeader)),
  authMode: IncomingWebhookAuthModeSchema,
  captureMode: Schema.optionalKey(Schema.Boolean),
  enabled: Schema.optionalKey(Schema.Boolean),
  mapping: Schema.optionalKey(IncomingWebhookMappingSchema),
  name: IncomingWebhookName,
  secret: IncomingWebhookSecret,
});

/** Payload for updating an Incoming Webhook's settings, mapping, or capture mode. */
export const UpdateIncomingWebhookInput = Schema.Struct({
  authHeader: Schema.optionalKey(Schema.NullOr(IncomingWebhookAuthHeader)),
  authMode: Schema.optionalKey(IncomingWebhookAuthModeSchema),
  captureMode: Schema.optionalKey(Schema.Boolean),
  enabled: Schema.optionalKey(Schema.Boolean),
  mapping: Schema.optionalKey(IncomingWebhookMappingSchema),
  name: Schema.optionalKey(IncomingWebhookName),
});

/** Payload for rotating an Incoming Webhook's write-only signing secret. */
export const RotateIncomingWebhookSecretInput = Schema.Struct({
  secret: IncomingWebhookSecret,
});

const MAX_INCOMING_WEBHOOK_DELIVERY_DETAIL_LENGTH = 240;

/**
 * One ring-buffered diagnostic entry (`whd_…`) recording the outcome of an
 * Incoming Webhook request without storing secrets, signatures, or raw PII
 * payloads.
 */
export class IncomingWebhookDelivery extends Schema.Class<IncomingWebhookDelivery>(
  "IncomingWebhookDelivery"
)({
  detail: Schema.String.check(
    Schema.isMaxLength(MAX_INCOMING_WEBHOOK_DELIVERY_DETAIL_LENGTH)
  ),
  httpStatus: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(100),
    Schema.isLessThanOrEqualTo(599)
  ),
  id: IncomingWebhookDeliveryIdSchema,
  outcome: IncomingWebhookDeliveryOutcomeSchema,
  receivedAt: Schema.DateTimeUtc,
  webhookId: IncomingWebhookIdSchema,
}) {}

/**
 * One captured sample payload (`whs_…`) kept for up to 24 hours (rolling max 5
 * per webhook) so admins can visually inspect keys and preview JSON-path
 * mappings. Auth headers are scrubbed before storage.
 */
export class IncomingWebhookSample extends Schema.Class<IncomingWebhookSample>(
  "IncomingWebhookSample"
)({
  expiresAt: Schema.DateTimeUtc,
  id: IncomingWebhookSampleIdSchema,
  payload: Schema.Json,
  receivedAt: Schema.DateTimeUtc,
  sizeBytes: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(0),
    Schema.isLessThanOrEqualTo(MAX_INCOMING_WEBHOOK_BODY_BYTES)
  ),
  webhookId: IncomingWebhookIdSchema,
}) {}
