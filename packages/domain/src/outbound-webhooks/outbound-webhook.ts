import { Option, Schema } from "effect";
import { HttpClientRequest } from "effect/http";

import {
  OutboundWebhookDeliveryIdSchema,
  OutboundWebhookIdSchema,
  ProviderConnectionIdSchema,
  ProviderWebhookDeliveryIdSchema,
} from "../ids.ts";
import { noNulCharacters } from "../shared/no-nul-characters.ts";

/** Prefix on every generated Outbound Webhook signing secret so scanners can detect leaks. */
export const OUTBOUND_WEBHOOK_SECRET_PREFIX = "whsec_";

/** Maximum number of Outbound Webhook endpoints per Organization. */
export const MAX_OUTBOUND_WEBHOOKS_PER_ORG = 10;

const MAX_OUTBOUND_WEBHOOK_URL_LENGTH = 2048;

/** Maximum optional description length for an Outbound Webhook endpoint. */
export const MAX_OUTBOUND_WEBHOOK_DESCRIPTION_LENGTH = 200;

/** Default maximum delivery attempts for an Outbound Webhook event (1 initial + 4 retries). */
export const MAX_OUTBOUND_WEBHOOK_ATTEMPTS = 5;

/** Maximum response snippet size captured per Outbound Webhook delivery attempt (4 KiB). */
export const OUTBOUND_WEBHOOK_RESPONSE_SNIPPET_MAX_BYTES = 4096;

/** Per-attempt HTTP request timeout for Outbound Webhook delivery (10 seconds). */
export const OUTBOUND_WEBHOOK_REQUEST_TIMEOUT_MS = 10_000;

/** Bounded set of Organization events an Outbound Webhook endpoint may subscribe to. */
export const OUTBOUND_WEBHOOK_EVENTS = [
  "contact.created",
  "contact.unsubscribed",
  "contact.opted_out",
  "contact.snoozed",
  "contact.sunsetted",
  "campaign.completed",
  "campaign.paused",
  "transactional.sent",
  "transactional.failed",
  "transactional.bounced",
  "transactional.complained",
  "email.bounced",
  "email.complained",
  "email.opened",
  "email.clicked",
  "link_trigger.triggered",
] as const;

const OutboundWebhookEventSchema = Schema.Literals(OUTBOUND_WEBHOOK_EVENTS);

export type OutboundWebhookEvent = typeof OutboundWebhookEventSchema.Type;

const OUTBOUND_WEBHOOK_DELIVERY_EVENTS = [
  ...OUTBOUND_WEBHOOK_EVENTS,
  "webhook.test",
] as const;

export const OutboundWebhookDeliveryEventSchema = Schema.Literals(
  OUTBOUND_WEBHOOK_DELIVERY_EVENTS
);

export type OutboundWebhookDeliveryEvent =
  typeof OutboundWebhookDeliveryEventSchema.Type;

/** Lifecycle statuses of an Outbound Webhook delivery. */
export const OUTBOUND_WEBHOOK_DELIVERY_STATUSES = [
  "pending",
  "delivered",
  "retrying",
  "failed",
] as const;

export const OutboundWebhookDeliveryStatusSchema = Schema.Literals(
  OUTBOUND_WEBHOOK_DELIVERY_STATUSES
);

export type OutboundWebhookDeliveryStatus =
  typeof OutboundWebhookDeliveryStatusSchema.Type;

/** Providers that post incoming delivery-feedback webhooks to Mailquilt. */
export const PROVIDER_WEBHOOK_PROVIDERS = [
  "ses",
  "postmark",
  "mailgun",
  "sendgrid",
  "smtp",
  "lettermint",
] as const;

export const ProviderWebhookProviderSchema = Schema.Literals(
  PROVIDER_WEBHOOK_PROVIDERS
);

export type ProviderWebhookProvider = typeof ProviderWebhookProviderSchema.Type;

/** Processing statuses of an Incoming Provider Webhook delivery log entry. */
export const PROVIDER_WEBHOOK_DELIVERY_STATUSES = [
  "accepted",
  "processed",
  "rejected",
  "failed",
] as const;

export const ProviderWebhookDeliveryStatusSchema = Schema.Literals(
  PROVIDER_WEBHOOK_DELIVERY_STATUSES
);

export type ProviderWebhookDeliveryStatus =
  typeof ProviderWebhookDeliveryStatusSchema.Type;

const FAILED_JOB_KINDS = [
  "transactional_message",
  "campaign",
  "contact_import",
  "outbound_webhook_delivery",
  "provider_webhook_delivery",
] as const;

const FailedJobKindSchema = Schema.Literals(FAILED_JOB_KINDS);

export type FailedJobKind = typeof FailedJobKindSchema.Type;

const URL_FORBIDDEN_CHARS = /[\s\\]/u;

const hasAsciiControlChar = (value: string) => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.codePointAt(index);

    if (code !== undefined && (code <= 0x1f || code === 0x7f)) {
      return true;
    }
  }

  return false;
};

const HTTPS_DEFAULT_PORT = 443;

interface ParsedOutboundWebhookUrl {
  readonly hostname: string;
  readonly normalizedUrl: string;
  readonly path: string;
  readonly port: number;
}

/**
 * Validates and parses an Outbound Webhook endpoint URL: must be `https://`,
 * carry no embedded credentials, contain no whitespace/control/backslash
 * characters, and specify a valid hostname and port.
 */
export const parseOutboundWebhookUrl = (raw: string) => {
  const trimmed = raw.trim();

  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_OUTBOUND_WEBHOOK_URL_LENGTH ||
    URL_FORBIDDEN_CHARS.test(trimmed) ||
    hasAsciiControlChar(trimmed)
  ) {
    return null;
  }

  const parsedOption = HttpClientRequest.toUrl(HttpClientRequest.get(trimmed));

  if (Option.isNone(parsedOption)) {
    return null;
  }

  const parsed = parsedOption.value;

  if (parsed.protocol !== "https:") {
    return null;
  }

  if (parsed.username !== "" || parsed.password !== "") {
    return null;
  }

  if (parsed.hostname.length === 0) {
    return null;
  }

  const rawPort = parsed.port === "" ? HTTPS_DEFAULT_PORT : Number(parsed.port);

  if (!Number.isInteger(rawPort) || rawPort < 1 || rawPort > 65_535) {
    return null;
  }

  const hostname =
    parsed.hostname.startsWith("[") && parsed.hostname.endsWith("]")
      ? parsed.hostname.slice(1, -1)
      : parsed.hostname;

  return {
    hostname,
    normalizedUrl: parsed.toString(),
    path: `${parsed.pathname}${parsed.search}`,
    port: rawPort,
  } satisfies ParsedOutboundWebhookUrl;
};

/** Validated HTTPS-only Outbound Webhook endpoint URL without embedded credentials. */
export const OutboundWebhookUrl = Schema.Trim.check(
  Schema.isNonEmpty({ message: "Enter an HTTPS webhook URL." }),
  Schema.isMaxLength(MAX_OUTBOUND_WEBHOOK_URL_LENGTH, {
    message: `Use at most ${MAX_OUTBOUND_WEBHOOK_URL_LENGTH} characters.`,
  }),
  noNulCharacters,
  Schema.makeFilter((value) => parseOutboundWebhookUrl(value) !== null, {
    message: "Enter a valid https:// URL without embedded credentials.",
  })
);

const OutboundWebhookDescription = Schema.Trim.check(
  Schema.isMaxLength(MAX_OUTBOUND_WEBHOOK_DESCRIPTION_LENGTH, {
    message: `Use at most ${MAX_OUTBOUND_WEBHOOK_DESCRIPTION_LENGTH} characters.`,
  }),
  noNulCharacters
);

/** Non-empty, deduplicated list of subscribed Outbound Webhook event types. */
export const OutboundWebhookEvents = Schema.NonEmptyArray(
  OutboundWebhookEventSchema
).check(
  Schema.makeFilter((events) => new Set(events).size === events.length, {
    message: "Each event may only be selected once.",
  })
);

/**
 * One configured Outbound Webhook endpoint (`owh_…`) without its signing
 * secret. Signing secrets are returned only once at creation and rotation.
 */
export class OutboundWebhook extends Schema.Class<OutboundWebhook>(
  "OutboundWebhook"
)({
  createdAt: Schema.DateTimeUtc,
  description: Schema.NullOr(Schema.String),
  enabled: Schema.Boolean,
  events: OutboundWebhookEvents,
  id: OutboundWebhookIdSchema,
  lastDeliveredAt: Schema.NullOr(Schema.DateTimeUtc),
  lastDeliveryStatus: Schema.NullOr(OutboundWebhookDeliveryStatusSchema),
  updatedAt: Schema.DateTimeUtc,
  url: OutboundWebhookUrl,
}) {}

/**
 * Returned once when an Outbound Webhook endpoint is created or its signing
 * secret is rotated. `secret` is the full `whsec_…` signing secret and is
 * never returned again in GET or LIST responses.
 */
export class CreatedOutboundWebhook extends Schema.Class<CreatedOutboundWebhook>(
  "CreatedOutboundWebhook"
)({
  secret: Schema.NonEmptyString,
  webhook: OutboundWebhook,
}) {}

/** Request body to create a new Outbound Webhook endpoint. */
export const CreateOutboundWebhookInput = Schema.Struct({
  description: Schema.optionalKey(Schema.NullOr(OutboundWebhookDescription)),
  enabled: Schema.optionalKey(Schema.Boolean),
  events: OutboundWebhookEvents,
  url: OutboundWebhookUrl,
});

/** Request body to update an existing Outbound Webhook endpoint. */
export const UpdateOutboundWebhookInput = Schema.Struct({
  description: Schema.optionalKey(Schema.NullOr(OutboundWebhookDescription)),
  enabled: Schema.optionalKey(Schema.Boolean),
  events: Schema.optionalKey(OutboundWebhookEvents),
  url: Schema.optionalKey(OutboundWebhookUrl),
});

/** One Outbound Webhook delivery record (`owd_…`) with bounded, scrubbed diagnostics. */
export class OutboundWebhookDelivery extends Schema.Class<OutboundWebhookDelivery>(
  "OutboundWebhookDelivery"
)({
  attemptCount: Schema.Int,
  createdAt: Schema.DateTimeUtc,
  deliveredAt: Schema.NullOr(Schema.DateTimeUtc),
  errorMessage: Schema.NullOr(Schema.String),
  eventType: OutboundWebhookDeliveryEventSchema,
  failedAt: Schema.NullOr(Schema.DateTimeUtc),
  httpStatus: Schema.NullOr(Schema.Int),
  id: OutboundWebhookDeliveryIdSchema,
  maxAttempts: Schema.Int,
  nextRetryAt: Schema.NullOr(Schema.DateTimeUtc),
  responseSnippet: Schema.NullOr(Schema.String),
  status: OutboundWebhookDeliveryStatusSchema,
  updatedAt: Schema.DateTimeUtc,
  webhookId: OutboundWebhookIdSchema,
  webhookUrl: Schema.String,
}) {}

/** One cursor-paged page of Outbound Webhook deliveries, newest first. */
export class OutboundWebhookDeliveryPage extends Schema.Class<OutboundWebhookDeliveryPage>(
  "OutboundWebhookDeliveryPage"
)({
  deliveries: Schema.Array(OutboundWebhookDelivery),
  nextCursor: Schema.NullOr(OutboundWebhookDeliveryIdSchema),
  prevCursor: Schema.NullOr(OutboundWebhookDeliveryIdSchema),
  total: Schema.Int,
  totalCapped: Schema.Boolean,
}) {}

/** One Incoming Provider Webhook delivery record (`pwd_…`), scoped to one Organization. */
export class ProviderWebhookDelivery extends Schema.Class<ProviderWebhookDelivery>(
  "ProviderWebhookDelivery"
)({
  detail: Schema.String,
  eventCount: Schema.Int,
  httpStatus: Schema.Int,
  id: ProviderWebhookDeliveryIdSchema,
  processedAt: Schema.NullOr(Schema.DateTimeUtc),
  provider: ProviderWebhookProviderSchema,
  providerConnectionId: Schema.NullOr(ProviderConnectionIdSchema),
  providerConnectionName: Schema.NullOr(Schema.String),
  receivedAt: Schema.DateTimeUtc,
  retryable: Schema.Boolean,
  status: ProviderWebhookDeliveryStatusSchema,
}) {}

/** One cursor-paged page of Incoming Provider Webhook deliveries, newest first. */
export class ProviderWebhookDeliveryPage extends Schema.Class<ProviderWebhookDeliveryPage>(
  "ProviderWebhookDeliveryPage"
)({
  deliveries: Schema.Array(ProviderWebhookDelivery),
  nextCursor: Schema.NullOr(ProviderWebhookDeliveryIdSchema),
  prevCursor: Schema.NullOr(ProviderWebhookDeliveryIdSchema),
  total: Schema.Int,
  totalCapped: Schema.Boolean,
}) {}

/** One failed or stalled Organization job surfaced for 1-click safe retry inspection. */
export class FailedJobSummary extends Schema.Class<FailedJobSummary>(
  "FailedJobSummary"
)({
  detail: Schema.String,
  id: Schema.NonEmptyString,
  kind: FailedJobKindSchema,
  nonRetryableReason: Schema.NullOr(Schema.String),
  occurredAt: Schema.DateTimeUtc,
  pauseReason: Schema.optionalKey(
    Schema.NullOr(
      Schema.Literals([
        "complaint-rate",
        "hard-bounce-rate",
        "sample-failed",
        "ses-tenant-disabled",
      ])
    )
  ),
  retryable: Schema.Boolean,
  status: Schema.NonEmptyString,
  title: Schema.NonEmptyString,
}) {}

/** Bounded list of recent failed or stalled jobs in the Organization. */
export class FailedJobsResponse extends Schema.Class<FailedJobsResponse>(
  "FailedJobsResponse"
)({
  jobs: Schema.Array(FailedJobSummary),
}) {}

/** Request body to safely retry one failed or stalled job in the Organization. */
export const RetryFailedJobInput = Schema.Struct({
  id: Schema.NonEmptyString,
  kind: FailedJobKindSchema,
});

/** Outcome of a 1-click safe retry request. */
export class RetryFailedJobResult extends Schema.Class<RetryFailedJobResult>(
  "RetryFailedJobResult"
)({
  id: Schema.NonEmptyString,
  kind: FailedJobKindSchema,
  replayedId: Schema.NullOr(Schema.String),
  status: Schema.NonEmptyString,
}) {}
