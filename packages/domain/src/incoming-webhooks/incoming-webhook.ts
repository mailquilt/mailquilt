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
  "standard-webhooks",
  "hmac-stripe",
  "hmac-paddle",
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
  "duplicate",
  "ignored",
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

/** Retention window in days for processed Incoming Webhook deduplication IDs. */
export const INCOMING_WEBHOOK_DEDUP_TTL_DAYS = 7;

/** Maximum character length of a deduplication ID extracted from a webhook request. */
export const MAX_INCOMING_WEBHOOK_DEDUP_ID_LENGTH = 255;

/** Per-webhook ingestion rate limit (requests per minute). */
export const INCOMING_WEBHOOK_RATE_LIMIT = { max: 120, minutes: 1 } as const;

/** Maximum clock skew / replay window in seconds for timestamped webhook signatures (5 minutes). */
export const INCOMING_WEBHOOK_REPLAY_WINDOW_SECONDS = 300;

/** Maximum number of Contact custom field mappings per Incoming Webhook. */
export const MAX_INCOMING_WEBHOOK_CUSTOM_FIELDS = 50;

/** Maximum number of fixed Tags attached by an Incoming Webhook. */
export const MAX_INCOMING_WEBHOOK_TAGS = 20;

/** Maximum number of fallback email JSON paths checked after `emailPath`. */
export const MAX_INCOMING_WEBHOOK_FALLBACK_EMAIL_PATHS = 4;

/** Maximum number of explicit event routing alias rules per Incoming Webhook. */
export const MAX_INCOMING_WEBHOOK_EVENT_RULES = 50;

const MAX_INCOMING_WEBHOOK_SOURCE_EVENT_LENGTH = 128;

const HEADER_NAME_PATTERN = /^[A-Za-z0-9-]+$/u;

const SENSITIVE_HEADER_NAMES: ReadonlySet<string> = new Set([
  "cf-connecting-ip",
  "forwarded",
  "true-client-ip",
  "x-real-ip",
]);

const SENSITIVE_HEADER_PATTERN =
  /(?:secret|token|signature|auth|cookie|api-?key|hmac|^x-forwarded-)/iu;

/**
 * Returns `true` when an HTTP header carries credentials, signatures, cookies,
 * API keys, or matches the webhook's own configured verification header.
 */
export const isSensitiveIncomingWebhookHeader = (
  headerName: string,
  configuredAuthHeader?: string | null
) => {
  const normalized = headerName.trim().toLowerCase();

  if (normalized.length === 0) {
    return false;
  }

  const configuredLower = configuredAuthHeader?.trim().toLowerCase() ?? "";

  if (configuredLower.length > 0 && normalized === configuredLower) {
    return true;
  }

  return (
    SENSITIVE_HEADER_NAMES.has(normalized) ||
    SENSITIVE_HEADER_PATTERN.test(normalized)
  );
};

const hasAsciiControlCharacter = (value: string) => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.codePointAt(index) ?? 0;

    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }

  return false;
};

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

/** Non-sensitive HTTP header name allowed for reading event types or deduplication IDs. */
export const IncomingWebhookSafeHeader = IncomingWebhookAuthHeader.check(
  Schema.makeFilter((value) => !isSensitiveIncomingWebhookHeader(value), {
    message:
      "Auth, cookie, API key, and signature headers cannot be used for event routing or deduplication.",
  })
);

const IncomingWebhookValueSourceSchema = Schema.Literals(["body", "header"]);

export type IncomingWebhookValueSource =
  typeof IncomingWebhookValueSourceSchema.Type;

/** Incoming provider event name matched by an event routing rule. */
export const IncomingWebhookSourceEvent = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter an incoming event name." }),
  Schema.isMaxLength(MAX_INCOMING_WEBHOOK_SOURCE_EVENT_LENGTH, {
    message: `Use at most ${MAX_INCOMING_WEBHOOK_SOURCE_EVENT_LENGTH} characters.`,
  }),
  noNulCharacters,
  Schema.makeFilter((value) => !hasAsciiControlCharacter(value), {
    message: "Incoming event names cannot contain control characters.",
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

const IncomingWebhookEventPropertiesSchema = Schema.Record(
  Schema.String,
  JsonPath
).check(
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
);

const IncomingWebhookEventMappingSchema = Schema.Struct({
  name: EventName,
  properties: IncomingWebhookEventPropertiesSchema,
});

const IncomingWebhookEventRuleSchema = Schema.Struct({
  incomingEvent: IncomingWebhookSourceEvent,
  mailquiltEvent: EventName,
});

export type IncomingWebhookEventRule =
  typeof IncomingWebhookEventRuleSchema.Type;

const IncomingWebhookEventRulesSchema = Schema.Array(
  IncomingWebhookEventRuleSchema
).check(
  Schema.isMaxLength(MAX_INCOMING_WEBHOOK_EVENT_RULES, {
    message: `Add at most ${MAX_INCOMING_WEBHOOK_EVENT_RULES} event routing rules.`,
  }),
  Schema.makeFilter(
    (rules) =>
      new Set(rules.map((rule) => rule.incomingEvent)).size === rules.length,
    {
      message: "Each incoming event can only appear once in routing rules.",
    }
  )
);

const IncomingWebhookEventRoutingSchema = Schema.Union([
  Schema.Struct({
    path: JsonPath,
    properties: IncomingWebhookEventPropertiesSchema,
    rules: IncomingWebhookEventRulesSchema,
    source: Schema.Literal("body"),
  }),
  Schema.Struct({
    header: IncomingWebhookSafeHeader,
    properties: IncomingWebhookEventPropertiesSchema,
    rules: IncomingWebhookEventRulesSchema,
    source: Schema.Literal("header"),
  }),
]);

export type IncomingWebhookEventRouting =
  typeof IncomingWebhookEventRoutingSchema.Type;

const IncomingWebhookEventRoutingInputSchema = Schema.Union([
  Schema.Struct({
    path: JsonPath,
    properties: Schema.optionalKey(IncomingWebhookEventPropertiesSchema),
    rules: IncomingWebhookEventRulesSchema,
    source: Schema.Literal("body"),
  }),
  Schema.Struct({
    header: IncomingWebhookSafeHeader,
    properties: Schema.optionalKey(IncomingWebhookEventPropertiesSchema),
    rules: IncomingWebhookEventRulesSchema,
    source: Schema.Literal("header"),
  }),
]);

const IncomingWebhookDeduplicationSchema = Schema.Union([
  Schema.Struct({
    path: JsonPath,
    source: Schema.Literal("body"),
  }),
  Schema.Struct({
    header: IncomingWebhookSafeHeader,
    source: Schema.Literal("header"),
  }),
]);

export type IncomingWebhookDeduplication =
  typeof IncomingWebhookDeduplicationSchema.Type;

const IncomingWebhookCustomFieldsSchema = Schema.Record(
  Schema.String,
  JsonPath
).check(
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
);

const IncomingWebhookFallbackEmailPathsSchema = Schema.Array(JsonPath).check(
  Schema.isMaxLength(MAX_INCOMING_WEBHOOK_FALLBACK_EMAIL_PATHS, {
    message: `Add at most ${MAX_INCOMING_WEBHOOK_FALLBACK_EMAIL_PATHS} fallback email paths.`,
  }),
  Schema.makeFilter((paths) => new Set(paths).size === paths.length, {
    message: "Each fallback email path can only be added once.",
  })
);

const IncomingWebhookTagIdsSchema = Schema.Array(TagIdSchema).check(
  Schema.isMaxLength(MAX_INCOMING_WEBHOOK_TAGS, {
    message: `Attach at most ${MAX_INCOMING_WEBHOOK_TAGS} fixed tags.`,
  }),
  Schema.makeFilter((ids) => new Set(ids).size === ids.length, {
    message: "Each tag can only be added once.",
  })
);

/**
 * Saved JSON-path mapping rules for an Incoming Webhook: primary and fallback
 * email paths, optional Contact custom field paths, optional target List,
 * optional fixed Tag IDs, optional dynamic Tag name path, optional single-event
 * mapping or multi-event routing rules, and optional deduplication key source.
 */
export const IncomingWebhookMappingSchema = Schema.Struct({
  customFields: IncomingWebhookCustomFieldsSchema,
  deduplication: Schema.NullOr(IncomingWebhookDeduplicationSchema),
  dynamicTagPath: Schema.NullOr(JsonPath),
  emailPath: Schema.NullOr(JsonPath),
  event: Schema.NullOr(IncomingWebhookEventMappingSchema),
  eventRouting: Schema.NullOr(IncomingWebhookEventRoutingSchema),
  fallbackEmailPaths: IncomingWebhookFallbackEmailPathsSchema,
  listId: Schema.NullOr(ListIdSchema),
  tagIds: IncomingWebhookTagIdsSchema,
});

export type IncomingWebhookMapping = typeof IncomingWebhookMappingSchema.Type;

/** Backward-compatible mapping input accepted on webhook create and update endpoints. */
export const IncomingWebhookMappingInputSchema = Schema.Struct({
  customFields: IncomingWebhookCustomFieldsSchema,
  deduplication: Schema.optionalKey(
    Schema.NullOr(IncomingWebhookDeduplicationSchema)
  ),
  dynamicTagPath: Schema.NullOr(JsonPath),
  emailPath: Schema.NullOr(JsonPath),
  event: Schema.NullOr(IncomingWebhookEventMappingSchema),
  eventRouting: Schema.optionalKey(
    Schema.NullOr(IncomingWebhookEventRoutingInputSchema)
  ),
  fallbackEmailPaths: Schema.optionalKey(
    IncomingWebhookFallbackEmailPathsSchema
  ),
  listId: Schema.NullOr(ListIdSchema),
  tagIds: IncomingWebhookTagIdsSchema,
});

export type IncomingWebhookMappingInput =
  typeof IncomingWebhookMappingInputSchema.Type;

/** Normalizes a partial/legacy webhook mapping input into the canonical stored shape. */
export const normalizeIncomingWebhookMapping = (
  input: IncomingWebhookMappingInput
) => {
  let eventRouting: IncomingWebhookEventRouting | null = null;

  if (input.eventRouting !== undefined && input.eventRouting !== null) {
    eventRouting =
      input.eventRouting.source === "body"
        ? {
            path: input.eventRouting.path,
            properties: input.eventRouting.properties ?? {},
            rules: input.eventRouting.rules,
            source: "body",
          }
        : {
            header: input.eventRouting.header,
            properties: input.eventRouting.properties ?? {},
            rules: input.eventRouting.rules,
            source: "header",
          };
  }

  return {
    customFields: input.customFields,
    deduplication: input.deduplication ?? null,
    dynamicTagPath: input.dynamicTagPath,
    emailPath: input.emailPath,
    event: eventRouting === null ? input.event : null,
    eventRouting,
    fallbackEmailPaths: input.fallbackEmailPaths ?? [],
    listId: input.listId,
    tagIds: input.tagIds,
  } satisfies IncomingWebhookMapping;
};

/** Default unconfigured mapping when a new Incoming Webhook is created. */
export const EMPTY_INCOMING_WEBHOOK_MAPPING: IncomingWebhookMapping = {
  customFields: {},
  deduplication: null,
  dynamicTagPath: null,
  emailPath: null,
  event: null,
  eventRouting: null,
  fallbackEmailPaths: [],
  listId: null,
  tagIds: [],
};

/**
 * Returns `true` when neither `eventRouting.header` nor `deduplication.header`
 * collides with the webhook's configured verification `authHeader`.
 */
export const hasNoAuthHeaderConflict = (input: {
  readonly authHeader?: string | null;
  readonly mapping?: IncomingWebhookMappingInput;
}) => {
  const configured = input.authHeader;

  if (configured === undefined || configured === null || !input.mapping) {
    return true;
  }

  if (
    input.mapping.eventRouting?.source === "header" &&
    isSensitiveIncomingWebhookHeader(
      input.mapping.eventRouting.header,
      configured
    )
  ) {
    return false;
  }

  if (
    input.mapping.deduplication?.source === "header" &&
    isSensitiveIncomingWebhookHeader(
      input.mapping.deduplication.header,
      configured
    )
  ) {
    return false;
  }

  return true;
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
  mapping: Schema.optionalKey(IncomingWebhookMappingInputSchema),
  name: IncomingWebhookName,
  secret: IncomingWebhookSecret,
}).check(
  Schema.makeFilter(hasNoAuthHeaderConflict, {
    message:
      "Event routing and deduplication headers cannot match the webhook’s signature header.",
  })
);

/** Payload for updating an Incoming Webhook's settings, mapping, or capture mode. */
export const UpdateIncomingWebhookInput = Schema.Struct({
  authHeader: Schema.optionalKey(Schema.NullOr(IncomingWebhookAuthHeader)),
  authMode: Schema.optionalKey(IncomingWebhookAuthModeSchema),
  captureMode: Schema.optionalKey(Schema.Boolean),
  enabled: Schema.optionalKey(Schema.Boolean),
  mapping: Schema.optionalKey(IncomingWebhookMappingInputSchema),
  name: Schema.optionalKey(IncomingWebhookName),
}).check(
  Schema.makeFilter(hasNoAuthHeaderConflict, {
    message:
      "Event routing and deduplication headers cannot match the webhook’s signature header.",
  })
);

/** Payload for rotating an Incoming Webhook's write-only signing secret. */
export const RotateIncomingWebhookSecretInput = Schema.Struct({
  secret: IncomingWebhookSecret,
});

/** Maximum character length of a persisted delivery diagnostic detail message. */
export const MAX_INCOMING_WEBHOOK_DELIVERY_DETAIL_LENGTH = 240;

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
