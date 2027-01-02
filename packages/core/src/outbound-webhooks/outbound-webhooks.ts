import type {
  CreatedOutboundWebhook,
  FailedJobNotRetryable,
  FailedJobSummary,
  JsonValue,
  OutboundWebhook,
  OutboundWebhookDelivery,
  OutboundWebhookDeliveryEvent,
  OutboundWebhookDeliveryId,
  OutboundWebhookDeliveryNotFound,
  OutboundWebhookDeliveryNotRetryable,
  OutboundWebhookDeliveryPage,
  OutboundWebhookDeliveryStatus,
  OutboundWebhookEvent,
  OutboundWebhookId,
  OutboundWebhookLimitReached,
  OutboundWebhookNotFound,
  ProviderConnectionId,
  ProviderWebhookDelivery,
  ProviderWebhookDeliveryId,
  ProviderWebhookDeliveryNotFound,
  ProviderWebhookDeliveryPage,
  ProviderWebhookDeliveryStatus,
  ProviderWebhookProvider,
} from "@repo/domain";
import {
  MAX_OUTBOUND_WEBHOOK_ATTEMPTS,
  OUTBOUND_WEBHOOK_RESPONSE_SNIPPET_MAX_BYTES,
  OutboundWebhookUrlBlocked,
  parseOutboundWebhookUrl,
  TEST_EMAIL_LIMIT,
} from "@repo/domain";
import { Cause, Context, DateTime, Duration, Effect, Option } from "effect";
import type { Redacted } from "effect";

import { scrubLogText } from "../observability/log-scrub.ts";
import { currentOrganizationId } from "../organizations/current-organization.ts";
import type { CurrentOrganization } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import { asQueuedFor, Queue, queueRetryDelaySeconds } from "../queue/queue.ts";
import { signHmacSha256Hex } from "../security/hmac-sha256.ts";
import { consumeRateLimit, RateLimiter } from "../security/rate-limiter.ts";
import { catchNonInterruptCause } from "../shared/catch-non-interrupt.ts";
import {
  DeliverOutboundWebhook,
  OutboundWebhookDeliveryDeferred,
} from "./deliver-outbound-webhook.ts";

/** Request passed to `OutboundWebhookSender.send`. */
export interface OutboundWebhookSendRequest {
  readonly body: string;
  readonly deliveryId: OutboundWebhookDeliveryId;
  readonly eventType: OutboundWebhookDeliveryEvent;
  readonly signatureHeader: string;
  readonly url: string;
}

/** Result of one pinned HTTPS delivery attempt. */
export type OutboundWebhookSendOutcome =
  | {
      readonly httpStatus: number;
      readonly ok: true;
      readonly responseSnippet: string | null;
    }
  | {
      readonly errorMessage: string;
      readonly httpStatus: number | null;
      readonly ok: false;
      readonly responseSnippet: string | null;
    };

/**
 * Port: validates customer-supplied Outbound Webhook URLs against
 * `OutboundGuard` and delivers signed HTTPS POST payloads pinned directly to
 * the guard-checked IP (ADR 0010).
 */
export class OutboundWebhookSender extends Context.Service<
  OutboundWebhookSender,
  {
    readonly send: (
      request: OutboundWebhookSendRequest
    ) => Effect.Effect<OutboundWebhookSendOutcome>;
    readonly validateUrl: (
      url: string
    ) => Effect.Effect<void, OutboundWebhookUrlBlocked>;
  }
>()("@repo/core/OutboundWebhookSender") {}

/** Filter for listing Outbound Webhook deliveries (ADR 0008). */
export interface OutboundWebhookDeliveryFilter {
  readonly after?: OutboundWebhookDeliveryId | undefined;
  readonly before?: OutboundWebhookDeliveryId | undefined;
  readonly status?: OutboundWebhookDeliveryStatus | undefined;
  readonly webhookId?: OutboundWebhookId | undefined;
}

/** Filter for listing Incoming Provider Webhook deliveries (ADR 0008). */
export interface ProviderWebhookDeliveryFilter {
  readonly after?: ProviderWebhookDeliveryId | undefined;
  readonly before?: ProviderWebhookDeliveryId | undefined;
  readonly provider?: ProviderWebhookProvider | undefined;
  readonly status?: ProviderWebhookDeliveryStatus | undefined;
}

/** JSON object payload stored on and delivered by an Outbound Webhook. */
export type OutboundWebhookPayload = Readonly<Record<string, JsonValue>>;

/** Delivery + endpoint + unsealed signing secret loaded by the dispatch worker. */
export interface OutboundWebhookDeliveryDispatchRecord {
  readonly attemptCount: number;
  readonly deliveryId: OutboundWebhookDeliveryId;
  readonly enabled: boolean;
  readonly eventType: OutboundWebhookDeliveryEvent;
  readonly maxAttempts: number;
  readonly payload: OutboundWebhookPayload;
  readonly secret: Option.Option<Redacted.Redacted<string>>;
  readonly status: OutboundWebhookDeliveryStatus;
  readonly updatedAt?: DateTime.Utc | undefined;
  readonly url: string;
  readonly webhookId: OutboundWebhookId;
}

/** Outcome written after one Outbound Webhook delivery attempt. */
export interface OutboundWebhookAttemptUpdate {
  readonly attemptCount: number;
  readonly deliveredAt: DateTime.Utc | null;
  readonly deliveryId: OutboundWebhookDeliveryId;
  readonly errorMessage: string | null;
  readonly expectedUpdatedAt?: DateTime.Utc | undefined;
  readonly failedAt: DateTime.Utc | null;
  readonly httpStatus: number | null;
  readonly nextRetryAt: DateTime.Utc | null;
  readonly responseSnippet: string | null;
  readonly status: OutboundWebhookDeliveryStatus;
  readonly webhookId: OutboundWebhookId;
}

/** Record stored when an incoming Provider feedback webhook arrives. */
export interface NewProviderWebhookDeliveryRecord {
  readonly detail: string;
  readonly eventCount: number;
  readonly httpStatus: number;
  readonly provider: ProviderWebhookProvider;
  readonly providerConnectionId: ProviderConnectionId | null;
  readonly retryPayload: JsonValue | null;
  readonly status: ProviderWebhookDeliveryStatus;
}

/** Port: Organization Outbound Webhooks, deliveries, incoming provider webhook logs, and failed jobs. */
export class OutboundWebhooks extends Context.Service<
  OutboundWebhooks,
  {
    readonly list: () => Effect.Effect<
      readonly OutboundWebhook[],
      never,
      CurrentOrganization
    >;
    readonly get: (
      id: OutboundWebhookId
    ) => Effect.Effect<
      OutboundWebhook,
      OutboundWebhookNotFound,
      CurrentOrganization
    >;
    readonly create: (input: {
      readonly description: string | null;
      readonly enabled: boolean;
      readonly events: readonly OutboundWebhookEvent[];
      readonly url: string;
    }) => Effect.Effect<
      CreatedOutboundWebhook,
      OutboundWebhookLimitReached,
      CurrentOrganization
    >;
    readonly update: (
      id: OutboundWebhookId,
      patch: {
        readonly description?: string | null | undefined;
        readonly enabled?: boolean | undefined;
        readonly events?: readonly OutboundWebhookEvent[] | undefined;
        readonly url?: string | undefined;
      }
    ) => Effect.Effect<
      OutboundWebhook,
      OutboundWebhookNotFound,
      CurrentOrganization
    >;
    readonly remove: (
      id: OutboundWebhookId
    ) => Effect.Effect<void, OutboundWebhookNotFound, CurrentOrganization>;
    readonly rotateSecret: (
      id: OutboundWebhookId
    ) => Effect.Effect<
      CreatedOutboundWebhook,
      OutboundWebhookNotFound,
      CurrentOrganization
    >;
    readonly createDeliveryForWebhook: (
      webhookId: OutboundWebhookId,
      eventType: OutboundWebhookDeliveryEvent,
      payload: OutboundWebhookPayload,
      onCreated: (deliveryId: OutboundWebhookDeliveryId) => Effect.Effect<void>
    ) => Effect.Effect<
      OutboundWebhookDelivery,
      OutboundWebhookNotFound,
      CurrentOrganization
    >;
    readonly createDeliveriesForEvent: (
      eventType: OutboundWebhookEvent,
      payload: OutboundWebhookPayload,
      onCreated: (
        entries: readonly {
          readonly deliveryId: OutboundWebhookDeliveryId;
          readonly webhookId: OutboundWebhookId;
        }[]
      ) => Effect.Effect<void>
    ) => Effect.Effect<number, never, CurrentOrganization>;
    readonly createDeliveriesForEvents?: (
      eventType: OutboundWebhookEvent,
      payloads: readonly OutboundWebhookPayload[],
      onCreated: (
        entries: readonly {
          readonly deliveryId: OutboundWebhookDeliveryId;
          readonly webhookId: OutboundWebhookId;
        }[]
      ) => Effect.Effect<void>
    ) => Effect.Effect<number, never, CurrentOrganization>;
    readonly getDeliveryForDispatch: (
      deliveryId: OutboundWebhookDeliveryId
    ) => Effect.Effect<
      Option.Option<OutboundWebhookDeliveryDispatchRecord>,
      never,
      CurrentOrganization
    >;
    readonly recordDeliveryAttempt: (
      input: OutboundWebhookAttemptUpdate
    ) => Effect.Effect<void, never, CurrentOrganization>;
    readonly pageDeliveries: (
      filter: OutboundWebhookDeliveryFilter
    ) => Effect.Effect<OutboundWebhookDeliveryPage, never, CurrentOrganization>;
    readonly retryDelivery: (
      deliveryId: OutboundWebhookDeliveryId,
      onRequeued: (entry: {
        readonly deliveryId: OutboundWebhookDeliveryId;
        readonly webhookId: OutboundWebhookId;
      }) => Effect.Effect<void>
    ) => Effect.Effect<
      OutboundWebhookDelivery,
      OutboundWebhookDeliveryNotFound | OutboundWebhookDeliveryNotRetryable,
      CurrentOrganization
    >;
    readonly recordProviderWebhookDelivery: (
      input: NewProviderWebhookDeliveryRecord
    ) => Effect.Effect<ProviderWebhookDeliveryId, never, CurrentOrganization>;
    readonly markProviderWebhookDeliveryProcessed: (
      id: ProviderWebhookDeliveryId,
      detail: string
    ) => Effect.Effect<void, never, CurrentOrganization>;
    readonly markProviderWebhookDeliveryFailed: (
      id: ProviderWebhookDeliveryId,
      detail: string
    ) => Effect.Effect<void, never, CurrentOrganization>;
    readonly pageProviderWebhookDeliveries: (
      filter: ProviderWebhookDeliveryFilter
    ) => Effect.Effect<ProviderWebhookDeliveryPage, never, CurrentOrganization>;
    readonly retryProviderWebhookDelivery: (
      id: ProviderWebhookDeliveryId,
      onRequeued: (
        payload: JsonValue
      ) => Effect.Effect<void, FailedJobNotRetryable>
    ) => Effect.Effect<
      ProviderWebhookDelivery,
      ProviderWebhookDeliveryNotFound | FailedJobNotRetryable,
      CurrentOrganization
    >;
    readonly listFailedJobs: () => Effect.Effect<
      readonly FailedJobSummary[],
      never,
      CurrentOrganization
    >;
    readonly activeSubscribedEvents?: (
      events: readonly OutboundWebhookEvent[]
    ) => Effect.Effect<
      ReadonlySet<OutboundWebhookEvent>,
      never,
      CurrentOrganization
    >;
  }
>()("@repo/core/OutboundWebhooks") {}

const MAX_ERROR_MESSAGE_LENGTH = 500;
const MIN_HTTP_STATUS = 100;
const MAX_HTTP_STATUS = 599;

const SENSITIVE_HEADER_NAMES = [
  "authorization",
  "set-cookie",
  "cookie",
  "x-api-key",
  "x-lettermint-signature",
  "x-mailquilt-signature",
  "x-mailquilt-webhook-secret",
  "x-twilio-email-event-webhook-signature",
] as const;

const REJECTED_PROVIDER_WEBHOOK_LOG_LIMIT = {
  max: 20,
  window: Duration.minutes(1),
} as const;

const isHeaderBoundaryChar = (code: number | undefined) => {
  if (code === undefined) {
    return true;
  }

  const isDigit = code >= 48 && code <= 57;
  const isUpper = code >= 65 && code <= 90;
  const isLower = code >= 97 && code <= 122;

  return !isDigit && !isUpper && !isLower && code !== 45 && code !== 95;
};

const redactSensitiveHeadersInLine = (line: string) => {
  const lower = line.toLowerCase();
  let earliestIndex = -1;
  let matchedNameLength = 0;

  for (const name of SENSITIVE_HEADER_NAMES) {
    let searchFrom = 0;

    while (searchFrom < lower.length) {
      const idx = lower.indexOf(name, searchFrom);

      if (idx === -1) {
        break;
      }

      const afterName = idx + name.length;
      const beforeCode = idx > 0 ? lower.codePointAt(idx - 1) : undefined;
      let colonPos = afterName;

      if (lower[colonPos] === '"' || lower[colonPos] === "'") {
        colonPos += 1;
      }

      while (colonPos < lower.length && lower[colonPos] === " ") {
        colonPos += 1;
      }

      const delimiter = lower[colonPos];

      if (
        isHeaderBoundaryChar(beforeCode) &&
        (delimiter === ":" || delimiter === "=")
      ) {
        if (earliestIndex === -1 || idx < earliestIndex) {
          earliestIndex = idx;
          matchedNameLength = colonPos - idx + 1;
        }

        break;
      }

      searchFrom = afterName;
    }
  }

  if (earliestIndex === -1) {
    return line;
  }

  const prefix = line.slice(0, earliestIndex + matchedNameLength);

  return `${prefix} [redacted]`;
};

const stripControlChars = (value: string) => {
  let result = "";

  for (let index = 0; index < value.length; index += 1) {
    const code = value.codePointAt(index);

    if (code === undefined) {
      continue;
    }

    if (code === 0x09 || code === 0x0a || code === 0x0d) {
      result += " ";
    } else if (code <= 0x1f || code === 0x7f) {
      continue;
    } else {
      result += value[index];
    }
  }

  return result;
};

/**
 * Strips NUL bytes and ASCII control characters (normalizing CR/LF to spaces)
 * and redacts `whsec_…` signing secrets, `Cookie:`, `Set-Cookie:`, and
 * `x-api-key` headers plus standard `scrubLogText` secrets before storing
 * outbound webhook diagnostics in Postgres.
 */
export const sanitizeOutboundWebhookText = (raw: string) => {
  const withoutNul = raw.replaceAll("\u0000", "");

  const lines = withoutNul
    .replaceAll("\r\n", "\n")
    .replaceAll("\r", "\n")
    .split("\n");

  const scrubbedLines = lines.map((line) =>
    stripControlChars(redactSensitiveHeadersInLine(scrubLogText(line)))
  );

  return scrubbedLines.join(" ").trim();
};

const normalizeHttpStatus = (status: number | null) =>
  status !== null &&
  Number.isInteger(status) &&
  status >= MIN_HTTP_STATUS &&
  status <= MAX_HTTP_STATUS
    ? status
    : null;

const scrubSnippet = (raw: string | null) => {
  if (raw === null) {
    return null;
  }

  const cleaned = sanitizeOutboundWebhookText(raw);

  if (cleaned.length === 0) {
    return null;
  }

  return cleaned.slice(0, OUTBOUND_WEBHOOK_RESPONSE_SNIPPET_MAX_BYTES);
};

const scrubError = (raw: string) => {
  const cleaned = sanitizeOutboundWebhookText(raw);

  return cleaned.length > 0
    ? cleaned.slice(0, MAX_ERROR_MESSAGE_LENGTH)
    : "Webhook delivery failed.";
};

const signOutboundWebhookPayload = (
  secret: Redacted.Redacted<string>,
  rawBody: string,
  timestampSeconds: number
) =>
  signHmacSha256Hex(secret, `${timestampSeconds}.${rawBody}`).pipe(
    Effect.map((hex) => `t=${timestampSeconds},v1=${hex}`)
  );

/** Lists all Outbound Webhook endpoints for the current Organization. */
export const listOutboundWebhooks = Effect.gen(function* listWebhooks() {
  const webhooks = yield* OutboundWebhooks;

  return yield* webhooks.list();
});

/** Gets one Outbound Webhook endpoint by ID. */
export const getOutboundWebhook = (id: OutboundWebhookId) =>
  Effect.gen(function* getWebhook() {
    const webhooks = yield* OutboundWebhooks;

    return yield* webhooks.get(id);
  });

/** Creates one Outbound Webhook endpoint after validating its URL through `OutboundGuard`. */
export const createOutboundWebhook = (input: {
  readonly description?: string | null | undefined;
  readonly enabled?: boolean | undefined;
  readonly events: readonly OutboundWebhookEvent[];
  readonly url: string;
}) =>
  Effect.gen(function* createWebhook() {
    const sender = yield* OutboundWebhookSender;
    const webhooks = yield* OutboundWebhooks;
    const parsed = parseOutboundWebhookUrl(input.url);

    if (parsed === null) {
      return yield* new OutboundWebhookUrlBlocked({
        detail: "Enter a valid https:// URL without embedded credentials.",
      });
    }

    yield* sender.validateUrl(parsed.normalizedUrl);

    const trimmedDescription = input.description?.trim() ?? "";

    const normalizedDescription =
      trimmedDescription === "" ? null : trimmedDescription;

    return yield* webhooks.create({
      description: normalizedDescription,
      enabled: input.enabled ?? true,
      events: input.events,
      url: parsed.normalizedUrl,
    });
  });

/** Updates an existing Outbound Webhook endpoint, re-validating its URL if changed. */
export const updateOutboundWebhook = (
  id: OutboundWebhookId,
  patch: {
    readonly description?: string | null | undefined;
    readonly enabled?: boolean | undefined;
    readonly events?: readonly OutboundWebhookEvent[] | undefined;
    readonly url?: string | undefined;
  }
) =>
  Effect.gen(function* updateWebhook() {
    const sender = yield* OutboundWebhookSender;
    const webhooks = yield* OutboundWebhooks;

    let normalizedUrl: string | undefined;

    if (patch.url !== undefined) {
      const parsed = parseOutboundWebhookUrl(patch.url);

      if (parsed === null) {
        return yield* new OutboundWebhookUrlBlocked({
          detail: "Enter a valid https:// URL without embedded credentials.",
        });
      }

      const { normalizedUrl: validUrl } = parsed;
      yield* sender.validateUrl(validUrl);
      normalizedUrl = validUrl;
    }

    let normalizedDescription: string | null | undefined;

    if (patch.description !== undefined) {
      const trimmed = patch.description?.trim() ?? "";
      normalizedDescription = trimmed === "" ? null : trimmed;
    }

    return yield* webhooks.update(id, {
      description: normalizedDescription,
      enabled: patch.enabled,
      events: patch.events,
      url: normalizedUrl,
    });
  });

/** Deletes an Outbound Webhook endpoint and cascades its delivery history. */
export const deleteOutboundWebhook = (id: OutboundWebhookId) =>
  Effect.gen(function* removeWebhook() {
    const webhooks = yield* OutboundWebhooks;

    return yield* webhooks.remove(id);
  });

/** Generates and seals a new `whsec_…` signing secret, returning it once. */
export const rotateOutboundWebhookSecret = (id: OutboundWebhookId) =>
  Effect.gen(function* rotateSecret() {
    const webhooks = yield* OutboundWebhooks;

    return yield* webhooks.rotateSecret(id);
  });

const OUTBOUND_WEBHOOK_TEST_LIMIT_RULE = {
  max: TEST_EMAIL_LIMIT.max,
  window: Duration.minutes(TEST_EMAIL_LIMIT.minutes),
};

/** Enqueues a signed `webhook.test` ping delivery for one endpoint. */
export const sendTestOutboundWebhook = (id: OutboundWebhookId) =>
  Effect.gen(function* sendTestPing() {
    const webhooks = yield* OutboundWebhooks;
    const queue = yield* Queue;
    const organizationId = yield* currentOrganizationId;

    const limiterOpt = yield* Effect.serviceOption(RateLimiter);

    if (Option.isSome(limiterOpt)) {
      yield* consumeRateLimit(
        `outbound-webhook-test:${organizationId}:${id}`,
        OUTBOUND_WEBHOOK_TEST_LIMIT_RULE
      ).pipe(Effect.provideService(RateLimiter, limiterOpt.value));
    }

    const now = yield* DateTime.now;

    return yield* webhooks.createDeliveryForWebhook(
      id,
      "webhook.test",
      {
        data: { message: "Test webhook delivery from Mailquilt." },
        event: "webhook.test",
        occurredAt: DateTime.formatIso(now),
        organizationId,
      },
      (deliveryId) =>
        queue.enqueue([
          new DeliverOutboundWebhook({
            deliveryId,
            organizationId,
            webhookId: id,
          }),
        ])
    );
  });

/** Lists paginated Outbound Webhook deliveries for the current Organization. */
export const listOutboundWebhookDeliveries = (
  filter: OutboundWebhookDeliveryFilter
) =>
  Effect.gen(function* listDeliveries() {
    const webhooks = yield* OutboundWebhooks;

    return yield* webhooks.pageDeliveries(filter);
  });

/** Safely re-enqueues a failed Outbound Webhook delivery with a fresh retry budget. */
export const retryOutboundWebhookDelivery = (
  deliveryId: OutboundWebhookDeliveryId
) =>
  Effect.gen(function* retryDelivery() {
    const webhooks = yield* OutboundWebhooks;
    const queue = yield* Queue;
    const organizationId = yield* currentOrganizationId;

    return yield* webhooks.retryDelivery(deliveryId, ({ webhookId }) =>
      queue.enqueue([
        new DeliverOutboundWebhook({
          deliveryId,
          organizationId,
          webhookId,
        }),
      ])
    );
  });

/**
 * Best-effort, strictly non-blocking helper called by core domain event
 * producers. Creates `outbound_webhook_deliveries` rows for every enabled
 * Organization endpoint subscribed to `eventType` and enqueues
 * `DeliverOutboundWebhook` jobs. Failures are logged (scrubbed) and swallowed
 * so outbound webhooks NEVER block or roll back primary email delivery or
 * feedback recording.
 */
export const enqueueOutboundWebhookEvent = (
  eventType: OutboundWebhookEvent,
  data: OutboundWebhookPayload
) =>
  Effect.gen(function* emitEvent() {
    const webhooksOpt = yield* Effect.serviceOption(OutboundWebhooks);
    const queueOpt = yield* Effect.serviceOption(Queue);

    if (Option.isNone(webhooksOpt) || Option.isNone(queueOpt)) {
      return 0;
    }

    const organizationId = yield* currentOrganizationId;
    const now = yield* DateTime.now;

    const payload = {
      data,
      event: eventType,
      occurredAt: DateTime.formatIso(now),
      organizationId,
    } satisfies OutboundWebhookPayload;

    return yield* webhooksOpt.value.createDeliveriesForEvent(
      eventType,
      payload,
      (entries) =>
        entries.length === 0
          ? Effect.void
          : queueOpt.value.enqueue(
              entries.map(
                ({ deliveryId, webhookId }) =>
                  new DeliverOutboundWebhook({
                    deliveryId,
                    organizationId,
                    webhookId,
                  })
              )
            )
    );
  }).pipe(
    catchNonInterruptCause((cause) =>
      Effect.logWarning(
        "Best-effort outbound webhook enqueue failed; primary operation unaffected"
      ).pipe(
        Effect.annotateLogs({
          eventType,
          reason: scrubLogText(String(cause)),
        }),
        Effect.as(0)
      )
    )
  );

/**
 * Set-based batch counterpart to `enqueueOutboundWebhookEvent`: creates all
 * `outbound_webhook_deliveries` rows for a batch of same-type domain events in
 * one repository transaction and enqueues their `DeliverOutboundWebhook` jobs
 * in one queue call.
 */
export const enqueueOutboundWebhookEvents = (
  eventType: OutboundWebhookEvent,
  dataItems: readonly OutboundWebhookPayload[]
) =>
  Effect.gen(function* emitEventsBatch() {
    if (dataItems.length === 0) {
      return 0;
    }

    const webhooksOpt = yield* Effect.serviceOption(OutboundWebhooks);
    const queueOpt = yield* Effect.serviceOption(Queue);

    if (Option.isNone(webhooksOpt) || Option.isNone(queueOpt)) {
      return 0;
    }

    const organizationId = yield* currentOrganizationId;
    const now = yield* DateTime.now;
    const occurredAt = DateTime.formatIso(now);

    const payloads = dataItems.map(
      (data) =>
        ({
          data,
          event: eventType,
          occurredAt,
          organizationId,
        }) satisfies OutboundWebhookPayload
    );

    const enqueueEntries = (
      entries: readonly {
        readonly deliveryId: OutboundWebhookDeliveryId;
        readonly webhookId: OutboundWebhookId;
      }[]
    ) =>
      entries.length === 0
        ? Effect.void
        : queueOpt.value.enqueue(
            entries.map(
              ({ deliveryId, webhookId }) =>
                new DeliverOutboundWebhook({
                  deliveryId,
                  organizationId,
                  webhookId,
                })
            )
          );

    if (
      Object.hasOwn(webhooksOpt.value, "createDeliveriesForEvents") &&
      webhooksOpt.value.createDeliveriesForEvents !== undefined
    ) {
      return yield* webhooksOpt.value.createDeliveriesForEvents(
        eventType,
        payloads,
        enqueueEntries
      );
    }

    let total = 0;

    for (const payload of payloads) {
      total += yield* webhooksOpt.value.createDeliveriesForEvent(
        eventType,
        payload,
        enqueueEntries
      );
    }

    return total;
  }).pipe(
    catchNonInterruptCause((cause) =>
      Effect.logWarning(
        "Best-effort batch outbound webhook enqueue failed; primary operation unaffected"
      ).pipe(
        Effect.annotateLogs({
          count: dataItems.length,
          eventType,
          reason: scrubLogText(String(cause)),
        }),
        Effect.as(0)
      )
    )
  );

/**
 * Queue worker handler for `DeliverOutboundWebhook`. Verifies endpoint state,
 * signs `${timestamp}.${rawBody}` with HMAC-SHA-256, delivers via pinned HTTPS
 * (`OutboundGuard`, ADR 0010), records scrubbed attempt diagnostics, and raises
 * `OutboundWebhookDeliveryDeferred` when retries remain so `pg-boss` backs off.
 */
export const deliverOutboundWebhook = (
  message: DeliverOutboundWebhook,
  attempt = 1
) =>
  Effect.suspend(() => {
    let activeWebhooks: OutboundWebhooks["Service"] | undefined;
    let activeRecord: OutboundWebhookDeliveryDispatchRecord | undefined;
    let resolvedMaxAttempts = MAX_OUTBOUND_WEBHOOK_ATTEMPTS;
    let httpDelivered = false;
    let recordedTerminal = false;

    return Effect.gen(function* runOutboundWebhookDelivery() {
      const webhooksOpt = yield* Effect.serviceOption(OutboundWebhooks);
      const senderOpt = yield* Effect.serviceOption(OutboundWebhookSender);

      if (Option.isNone(webhooksOpt) || Option.isNone(senderOpt)) {
        return;
      }

      const webhooks = webhooksOpt.value;
      const sender = senderOpt.value;

      activeWebhooks = webhooks;

      const recordOpt = yield* webhooks.getDeliveryForDispatch(
        message.deliveryId
      );

      if (Option.isNone(recordOpt)) {
        return;
      }

      const record = recordOpt.value;

      if (record.status === "delivered" || record.status === "failed") {
        return;
      }

      const now = yield* DateTime.now;

      const maxAttempts = Math.max(
        1,
        Math.min(record.maxAttempts, MAX_OUTBOUND_WEBHOOK_ATTEMPTS)
      );

      activeRecord = record;
      resolvedMaxAttempts = maxAttempts;

      const organizationsOpt = yield* Effect.serviceOption(Organizations);

      if (
        Option.isSome(organizationsOpt) &&
        (yield* organizationsOpt.value.isSuspended)
      ) {
        yield* webhooks.recordDeliveryAttempt({
          attemptCount: attempt,
          deliveredAt: null,
          deliveryId: record.deliveryId,
          errorMessage: "Organization is suspended.",
          expectedUpdatedAt: record.updatedAt,
          failedAt: now,
          httpStatus: null,
          nextRetryAt: null,
          responseSnippet: null,
          status: "failed",
          webhookId: record.webhookId,
        });
        recordedTerminal = true;

        return;
      }

      if (!record.enabled) {
        yield* webhooks.recordDeliveryAttempt({
          attemptCount: attempt,
          deliveredAt: null,
          deliveryId: record.deliveryId,
          errorMessage: "Endpoint was disabled before delivery.",
          expectedUpdatedAt: record.updatedAt,
          failedAt: now,
          httpStatus: null,
          nextRetryAt: null,
          responseSnippet: null,
          status: "failed",
          webhookId: record.webhookId,
        });
        recordedTerminal = true;

        return;
      }

      if (Option.isNone(record.secret)) {
        yield* webhooks.recordDeliveryAttempt({
          attemptCount: attempt,
          deliveredAt: null,
          deliveryId: record.deliveryId,
          errorMessage: "Signing secret could not be unsealed.",
          expectedUpdatedAt: record.updatedAt,
          failedAt: now,
          httpStatus: null,
          nextRetryAt: null,
          responseSnippet: null,
          status: "failed",
          webhookId: record.webhookId,
        });
        recordedTerminal = true;

        return;
      }

      const bodyObject = {
        ...record.payload,
        id: record.deliveryId,
      };

      const rawBody = JSON.stringify(bodyObject);
      const timestampSeconds = Math.floor(DateTime.toEpochMillis(now) / 1000);

      const signatureHeader = yield* signOutboundWebhookPayload(
        record.secret.value,
        rawBody,
        timestampSeconds
      );

      const outcome = yield* sender.send({
        body: rawBody,
        deliveryId: record.deliveryId,
        eventType: record.eventType,
        signatureHeader,
        url: record.url,
      });

      const normalizedHttpStatus = normalizeHttpStatus(outcome.httpStatus);

      if (outcome.ok) {
        httpDelivered = true;

        yield* webhooks.recordDeliveryAttempt({
          attemptCount: attempt,
          deliveredAt: now,
          deliveryId: record.deliveryId,
          errorMessage: null,
          expectedUpdatedAt: record.updatedAt,
          failedAt: null,
          httpStatus: normalizedHttpStatus,
          nextRetryAt: null,
          responseSnippet: scrubSnippet(outcome.responseSnippet),
          status: "delivered",
          webhookId: record.webhookId,
        });
        recordedTerminal = true;

        return;
      }

      const scrubbedError = scrubError(outcome.errorMessage);
      const scrubbedSnippet = scrubSnippet(outcome.responseSnippet);
      const hasRetriesLeft = attempt < maxAttempts;

      if (hasRetriesLeft) {
        const delaySeconds = queueRetryDelaySeconds(attempt);
        const nextRetryAt = DateTime.add(now, { seconds: delaySeconds });

        yield* webhooks.recordDeliveryAttempt({
          attemptCount: attempt,
          deliveredAt: null,
          deliveryId: record.deliveryId,
          errorMessage: scrubbedError,
          expectedUpdatedAt: record.updatedAt,
          failedAt: null,
          httpStatus: normalizedHttpStatus,
          nextRetryAt,
          responseSnippet: scrubbedSnippet,
          status: "retrying",
          webhookId: record.webhookId,
        });

        return yield* new OutboundWebhookDeliveryDeferred({
          deliveryId: record.deliveryId,
          detail: scrubbedError,
        });
      }

      yield* webhooks.recordDeliveryAttempt({
        attemptCount: attempt,
        deliveredAt: null,
        deliveryId: record.deliveryId,
        errorMessage: scrubbedError,
        expectedUpdatedAt: record.updatedAt,
        failedAt: now,
        httpStatus: normalizedHttpStatus,
        nextRetryAt: null,
        responseSnippet: scrubbedSnippet,
        status: "failed",
        webhookId: record.webhookId,
      });
      recordedTerminal = true;
    }).pipe(
      Effect.tapCause((cause) => {
        if (
          httpDelivered ||
          recordedTerminal ||
          activeWebhooks === undefined ||
          activeRecord === undefined ||
          attempt < resolvedMaxAttempts ||
          Cause.hasInterruptsOnly(cause)
        ) {
          return Effect.void;
        }

        const webhooks = activeWebhooks;
        const record = activeRecord;

        return DateTime.now.pipe(
          Effect.flatMap((failedAt) =>
            webhooks.recordDeliveryAttempt({
              attemptCount: attempt,
              deliveredAt: null,
              deliveryId: record.deliveryId,
              errorMessage: scrubError(Cause.pretty(cause)),
              expectedUpdatedAt: record.updatedAt,
              failedAt,
              httpStatus: null,
              nextRetryAt: null,
              responseSnippet: null,
              status: "failed",
              webhookId: record.webhookId,
            })
          ),
          catchNonInterruptCause(() => Effect.void)
        );
      })
    );
  }).pipe(asQueuedFor(message));

/** Best-effort helper to record an incoming Provider webhook delivery log entry. */
export const recordIncomingProviderWebhook = (
  input: NewProviderWebhookDeliveryRecord
) =>
  Effect.gen(function* recordProviderWebhook() {
    const webhooksOpt = yield* Effect.serviceOption(OutboundWebhooks);

    if (Option.isNone(webhooksOpt)) {
      return Option.none<ProviderWebhookDeliveryId>();
    }

    const id = yield* webhooksOpt.value.recordProviderWebhookDelivery(input);

    return Option.some(id);
  }).pipe(
    catchNonInterruptCause(() =>
      Effect.succeed(Option.none<ProviderWebhookDeliveryId>())
    )
  );

/**
 * Best-effort helper to record a rejected incoming Provider webhook delivery
 * (`status: "rejected"`) with scrubbed non-secret error details and a
 * per-connection `RateLimiter` cap to prevent DB flooding if a webhook URL
 * token is leaked. Never masks the caller's rejection error.
 */
export const recordRejectedIncomingProviderWebhook = (input: {
  readonly detail: string;
  readonly httpStatus: 401 | 403;
  readonly provider: ProviderWebhookProvider;
  readonly providerConnectionId: ProviderConnectionId;
}) =>
  Effect.gen(function* recordRejectedWebhook() {
    const webhooksOpt = yield* Effect.serviceOption(OutboundWebhooks);

    if (Option.isNone(webhooksOpt)) {
      return;
    }

    const organizationId = yield* currentOrganizationId;
    const limiterOpt = yield* Effect.serviceOption(RateLimiter);

    if (Option.isSome(limiterOpt)) {
      const decision = yield* limiterOpt.value.consume(
        `provider-webhook-rejected:${organizationId}:${input.providerConnectionId}`,
        REJECTED_PROVIDER_WEBHOOK_LOG_LIMIT
      );

      if (!decision.allowed) {
        return;
      }
    }

    yield* webhooksOpt.value.recordProviderWebhookDelivery({
      detail: scrubError(input.detail),
      eventCount: 0,
      httpStatus: input.httpStatus,
      provider: input.provider,
      providerConnectionId: input.providerConnectionId,
      retryPayload: null,
      status: "rejected",
    });
  }).pipe(catchNonInterruptCause(() => Effect.void));

/** Best-effort helper marking an incoming Provider webhook delivery processed. */
export const markIncomingProviderWebhookProcessed = (
  id: ProviderWebhookDeliveryId,
  detail: string
) =>
  Effect.gen(function* markProcessed() {
    const webhooksOpt = yield* Effect.serviceOption(OutboundWebhooks);

    if (Option.isNone(webhooksOpt)) {
      return;
    }

    yield* webhooksOpt.value.markProviderWebhookDeliveryProcessed(
      id,
      scrubError(detail)
    );
  }).pipe(catchNonInterruptCause(() => Effect.void));

/** Best-effort helper marking an incoming Provider webhook delivery failed. */
export const markIncomingProviderWebhookFailed = (
  id: ProviderWebhookDeliveryId,
  detail: string
) =>
  Effect.gen(function* markFailed() {
    const webhooksOpt = yield* Effect.serviceOption(OutboundWebhooks);

    if (Option.isNone(webhooksOpt)) {
      return;
    }

    yield* webhooksOpt.value.markProviderWebhookDeliveryFailed(
      id,
      scrubError(detail)
    );
  }).pipe(catchNonInterruptCause(() => Effect.void));

/** Lists paginated Incoming Provider Webhook deliveries for the current Organization. */
export const listProviderWebhookDeliveries = (
  filter: ProviderWebhookDeliveryFilter
) =>
  Effect.gen(function* listProviderDeliveries() {
    const webhooks = yield* OutboundWebhooks;

    return yield* webhooks.pageProviderWebhookDeliveries(filter);
  });

/** Lists recent failed or stalled jobs in the current Organization. */
export const listFailedJobs = Effect.gen(function* listOrgFailedJobs() {
  const webhooks = yield* OutboundWebhooks;

  return yield* webhooks.listFailedJobs();
});
