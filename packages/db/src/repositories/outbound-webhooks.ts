import {
  CredentialCipher,
  currentOrganizationId,
  OutboundWebhooks,
} from "@repo/core";
import type { OutboundWebhookDeliveryDispatchRecord } from "@repo/core";
import {
  CreatedOutboundWebhook,
  FailedJobNotRetryable,
  FailedJobSummary,
  MAX_OUTBOUND_WEBHOOK_ATTEMPTS,
  MAX_OUTBOUND_WEBHOOKS_PER_ORG,
  newOutboundWebhookDeliveryId,
  newOutboundWebhookId,
  newProviderWebhookDeliveryId,
  OUTBOUND_WEBHOOK_SECRET_PREFIX,
  OutboundWebhook,
  OutboundWebhookDelivery,
  OutboundWebhookDeliveryEventSchema,
  OutboundWebhookDeliveryIdSchema,
  OutboundWebhookDeliveryNotFound,
  OutboundWebhookDeliveryNotRetryable,
  OutboundWebhookDeliveryPage,
  OutboundWebhookDeliveryStatusSchema,
  OutboundWebhookIdSchema,
  OutboundWebhookLimitReached,
  OutboundWebhookNotFound,
  PAGE_SIZE,
  PAGE_TOTAL_CAP,
  ProviderWebhookDelivery,
  ProviderWebhookDeliveryIdSchema,
  ProviderWebhookDeliveryNotFound,
  ProviderWebhookDeliveryPage,
} from "@repo/domain";
import type {
  AutoPauseReason,
  OrganizationId,
  OutboundWebhookEvent,
} from "@repo/domain";
import { and, asc, desc, eq, gt, inArray, lt, ne, or, sql } from "drizzle-orm";
import { DateTime, Effect, Layer, Option, Redacted, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { Base64Url } from "effect/encoding";

import { Database } from "../database.ts";
import {
  campaigns,
  contactImports,
  organizations,
  outboundWebhookDeliveries,
  outboundWebhooks,
  providerConnections,
  providerWebhookDeliveries,
  transactionalMessages,
} from "../schema.ts";

const SECRET_RANDOM_BYTES = 32;
const FAILED_JOBS_LIMIT = 50;
const FAILED_JOBS_PER_SOURCE_LIMIT = 15;
const OUTBOUND_DELIVERY_INSERT_CHUNK_SIZE = 500;

interface OutboundWebhookUpdateSet {
  description?: string | null;
  enabled?: boolean;
  events?: string[];
  updatedAt: ReturnType<typeof sql>;
  url?: string;
}

interface RawFailedJobRow {
  readonly detail: string;
  readonly id: string;
  readonly kind:
    | "campaign"
    | "contact_import"
    | "outbound_webhook_delivery"
    | "provider_webhook_delivery"
    | "transactional_message";
  readonly nonRetryableReason: string | null;
  readonly occurredAt: Date;
  readonly pauseReason: AutoPauseReason | null;
  readonly retryable: boolean;
  readonly status: string;
  readonly title: string;
}

const computePageCursors = <Id>(
  first: { readonly id: Id } | undefined,
  last: { readonly id: Id } | undefined,
  goingBack: boolean,
  hasMore: boolean,
  filter: { readonly after?: Id | undefined; readonly before?: Id | undefined }
) => {
  let nextCursor: Id | null = null;

  if (last !== undefined) {
    if (goingBack) {
      nextCursor = filter.before === undefined ? null : last.id;
    } else if (hasMore) {
      nextCursor = last.id;
    }
  }

  let prevCursor: Id | null = null;

  if (first !== undefined) {
    if (goingBack) {
      prevCursor = hasMore ? first.id : null;
    } else if (filter.after !== undefined) {
      prevCursor = first.id;
    }
  }

  return { nextCursor, prevCursor };
};

const summarizeTransactionalFailure = (row: {
  readonly bodyRedactedAt: Date | null;
  readonly createdAt: Date;
  readonly failedAt: Date | null;
  readonly failureDetail: string | null;
  readonly htmlLength: number;
  readonly id: string;
  readonly subject: string;
  readonly textLength: number;
  readonly toEmail: string;
}) => {
  const hasBody =
    row.bodyRedactedAt === null && (row.htmlLength > 0 || row.textLength > 0);

  return {
    detail:
      row.failureDetail ??
      `Delivery to ${row.toEmail} failed before acceptance.`,
    id: row.id,
    kind: "transactional_message",
    nonRetryableReason: hasBody
      ? null
      : "Message body was redacted per your body retention policy and cannot be replayed.",
    occurredAt: row.failedAt ?? row.createdAt,
    pauseReason: null,
    retryable: hasBody,
    status: "failed",
    title: `${row.subject} (${row.toEmail})`,
  } satisfies RawFailedJobRow;
};

const toAutoPauseReason = (reason: string | null) => {
  if (
    reason === "complaint-rate" ||
    reason === "hard-bounce-rate" ||
    reason === "sample-failed" ||
    reason === "ses-tenant-disabled"
  ) {
    return reason;
  }

  return null;
};

const summarizePausedCampaign = (row: {
  readonly id: string;
  readonly pauseDetail: string | null;
  readonly pauseReason: string | null;
  readonly subject: string;
  readonly updatedAt: Date;
}) =>
  ({
    detail:
      row.pauseDetail ??
      (row.pauseReason === null
        ? "Campaign is paused and waiting to be resumed."
        : `Paused automatically (${row.pauseReason}).`),
    id: row.id,
    kind: "campaign",
    nonRetryableReason: null,
    occurredAt: row.updatedAt,
    pauseReason: toAutoPauseReason(row.pauseReason),
    retryable: true,
    status: "paused",
    title: row.subject,
  }) satisfies RawFailedJobRow;

const summarizeFailedImport = (row: {
  readonly completedAt: Date | null;
  readonly createdAt: Date;
  readonly errorMessage: string | null;
  readonly filename: string | null;
  readonly id: string;
}) =>
  ({
    detail: row.errorMessage ?? "Import failed during background processing.",
    id: row.id,
    kind: "contact_import",
    nonRetryableReason:
      "Staged CSV rows were cleared after failure. Upload the CSV again to retry.",
    occurredAt: row.completedAt ?? row.createdAt,
    pauseReason: null,
    retryable: false,
    status: "failed",
    title: row.filename ?? "Contact CSV import",
  }) satisfies RawFailedJobRow;

const summarizeFailedOutboundDelivery = (row: {
  readonly createdAt: Date;
  readonly errorMessage: string | null;
  readonly eventType: string;
  readonly failedAt: Date | null;
  readonly httpStatus: number | null;
  readonly id: string;
  readonly webhookEnabled: boolean;
  readonly webhookUrl: string;
}) => {
  const statusPart = row.httpStatus === null ? "" : `HTTP ${row.httpStatus} — `;

  return {
    detail:
      row.errorMessage ??
      `${statusPart}Delivery to ${row.webhookUrl} exhausted all retry attempts.`,
    id: row.id,
    kind: "outbound_webhook_delivery",
    nonRetryableReason: row.webhookEnabled
      ? null
      : "Re-enable the webhook endpoint before retrying this delivery.",
    occurredAt: row.failedAt ?? row.createdAt,
    pauseReason: null,
    retryable: row.webhookEnabled,
    status: "failed",
    title: `${row.eventType} to ${row.webhookUrl}`,
  } satisfies RawFailedJobRow;
};

const summarizeFailedProviderDelivery = (row: {
  readonly detail: string;
  readonly id: string;
  readonly provider: string;
  readonly receivedAt: Date;
  readonly retryPayload: unknown;
}) => {
  const hasPayload = row.retryPayload !== null;

  return {
    detail: row.detail,
    id: row.id,
    kind: "provider_webhook_delivery",
    nonRetryableReason: hasPayload
      ? null
      : "Webhook payload is no longer available for replay.",
    occurredAt: row.receivedAt,
    pauseReason: null,
    retryable: hasPayload,
    status: "failed",
    title: `${row.provider.toUpperCase()} feedback webhook`,
  } satisfies RawFailedJobRow;
};

const sealedFor = (organizationId: OrganizationId, id: string) =>
  `outbound_webhooks:${organizationId}:${id}`;

const decodeOutboundWebhook = Schema.decodeUnknownEffect(OutboundWebhook);

const decodeOutboundDelivery = Schema.decodeUnknownEffect(
  OutboundWebhookDelivery
);

const decodeOutboundDeliveryPage = Schema.decodeUnknownEffect(
  OutboundWebhookDeliveryPage
);

const decodeProviderDelivery = Schema.decodeUnknownEffect(
  ProviderWebhookDelivery
);

const decodeProviderDeliveryPage = Schema.decodeUnknownEffect(
  ProviderWebhookDeliveryPage
);

const decodeDeliveryEvent = Schema.decodeUnknownEffect(
  OutboundWebhookDeliveryEventSchema
);

const decodeDeliveryStatus = Schema.decodeUnknownEffect(
  OutboundWebhookDeliveryStatusSchema
);

const decodeFailedJobSummary = Schema.decodeUnknownEffect(FailedJobSummary);

const optionalUtc = (date: Date | null) =>
  date === null ? null : DateTime.fromDateUnsafe(date);

const webhookPublicColumns = {
  createdAt: outboundWebhooks.createdAt,
  description: outboundWebhooks.description,
  enabled: outboundWebhooks.enabled,
  events: outboundWebhooks.events,
  id: outboundWebhooks.id,
  lastDeliveredAt: outboundWebhooks.lastDeliveredAt,
  lastDeliveryStatus: outboundWebhooks.lastDeliveryStatus,
  updatedAt: outboundWebhooks.updatedAt,
  url: outboundWebhooks.url,
};

interface WebhookPublicRow {
  readonly createdAt: Date;
  readonly description: string | null;
  readonly enabled: boolean;
  readonly events: readonly string[];
  readonly id: string;
  readonly lastDeliveredAt: Date | null;
  readonly lastDeliveryStatus: string | null;
  readonly updatedAt: Date;
  readonly url: string;
}

const toOutboundWebhook = (row: WebhookPublicRow) =>
  decodeOutboundWebhook({
    createdAt: DateTime.fromDateUnsafe(row.createdAt),
    description: row.description,
    enabled: row.enabled,
    events: row.events,
    id: row.id,
    lastDeliveredAt: optionalUtc(row.lastDeliveredAt),
    lastDeliveryStatus: row.lastDeliveryStatus,
    updatedAt: DateTime.fromDateUnsafe(row.updatedAt),
    url: row.url,
  }).pipe(Effect.orDie);

interface OutboundDeliveryRow {
  readonly attemptCount: number;
  readonly createdAt: Date;
  readonly deliveredAt: Date | null;
  readonly errorMessage: string | null;
  readonly eventType: string;
  readonly failedAt: Date | null;
  readonly httpStatus: number | null;
  readonly id: string;
  readonly maxAttempts: number;
  readonly nextRetryAt: Date | null;
  readonly responseSnippet: string | null;
  readonly status: string;
  readonly updatedAt: Date;
  readonly webhookId: string;
  readonly webhookUrl: string;
}

const toOutboundDelivery = (row: OutboundDeliveryRow) =>
  decodeOutboundDelivery({
    attemptCount: row.attemptCount,
    createdAt: DateTime.fromDateUnsafe(row.createdAt),
    deliveredAt: optionalUtc(row.deliveredAt),
    errorMessage: row.errorMessage,
    eventType: row.eventType,
    failedAt: optionalUtc(row.failedAt),
    httpStatus: row.httpStatus,
    id: row.id,
    maxAttempts: row.maxAttempts,
    nextRetryAt: optionalUtc(row.nextRetryAt),
    responseSnippet: row.responseSnippet,
    status: row.status,
    updatedAt: DateTime.fromDateUnsafe(row.updatedAt),
    webhookId: row.webhookId,
    webhookUrl: row.webhookUrl,
  }).pipe(Effect.orDie);

interface ProviderDeliveryRow {
  readonly detail: string;
  readonly eventCount: number;
  readonly httpStatus: number;
  readonly id: string;
  readonly processedAt: Date | null;
  readonly provider: string;
  readonly providerConnectionId: string | null;
  readonly providerConnectionName: string | null;
  readonly receivedAt: Date;
  readonly retryPayload: unknown;
  readonly status: string;
}

const toProviderDelivery = (row: ProviderDeliveryRow) =>
  decodeProviderDelivery({
    detail: row.detail,
    eventCount: row.eventCount,
    httpStatus: row.httpStatus,
    id: row.id,
    processedAt: optionalUtc(row.processedAt),
    provider: row.provider,
    providerConnectionId: row.providerConnectionId,
    providerConnectionName: row.providerConnectionName,
    receivedAt: DateTime.fromDateUnsafe(row.receivedAt),
    retryable: row.status === "failed" && row.retryPayload !== null,
    status: row.status,
  }).pipe(Effect.orDie);

/**
 * Organization-scoped Outbound Webhooks, delivery attempts, incoming Provider
 * Webhook logs, and Failed Jobs queries in Postgres. Signing secrets are
 * sealed at rest with row-bound AAD (`outbound_webhooks:<org>:<id>`, ADR 0009).
 */
export const OutboundWebhooksLive = Layer.effect(
  OutboundWebhooks,
  Effect.gen(function* outboundWebhooksRepository() {
    const db = yield* Database;
    const cipher = yield* CredentialCipher;
    const random = yield* SecureRandom.SecureRandom;
    const withRandom = Effect.provideService(SecureRandom.SecureRandom, random);

    const generateSigningSecret = random
      .randomBytes(SECRET_RANDOM_BYTES)
      .pipe(
        Effect.map(
          (bytes) =>
            `${OUTBOUND_WEBHOOK_SECRET_PREFIX}${Base64Url.encode(bytes)}`
        )
      );

    return {
      activeSubscribedEvents: (events) =>
        Effect.gen(function* loadActiveSubscribedEvents() {
          if (events.length === 0) {
            return new Set<OutboundWebhookEvent>();
          }

          const organizationId = yield* currentOrganizationId;

          const requestedByKey = new Map<string, OutboundWebhookEvent>(
            events.map((event) => [event, event])
          );

          const rows = yield* db
            .select({ events: outboundWebhooks.events })
            .from(outboundWebhooks)
            .where(
              and(
                eq(outboundWebhooks.organizationId, organizationId),
                eq(outboundWebhooks.enabled, true)
              )
            )
            .pipe(Effect.orDie);

          const active = new Set<OutboundWebhookEvent>();

          for (const row of rows) {
            for (const event of row.events) {
              const matched = requestedByKey.get(event);

              if (matched !== undefined) {
                active.add(matched);
              }
            }
          }

          return active;
        }),

      create: (input) =>
        Effect.gen(function* createEndpoint() {
          const organizationId = yield* currentOrganizationId;
          const id = yield* withRandom(newOutboundWebhookId);
          const rawSecret = yield* generateSigningSecret;

          const sealed = yield* cipher.seal(
            Redacted.make(rawSecret),
            sealedFor(organizationId, id)
          );

          const row = yield* db
            .transaction(() =>
              Effect.gen(function* createInsideTx() {
                yield* db
                  .select({ id: organizations.id })
                  .from(organizations)
                  .where(eq(organizations.id, organizationId))
                  .for("no key update")
                  .pipe(Effect.orDie);

                const [countRow] = yield* db
                  .select({ count: sql<number>`count(*)::int` })
                  .from(outboundWebhooks)
                  .where(eq(outboundWebhooks.organizationId, organizationId))
                  .pipe(Effect.orDie);

                if ((countRow?.count ?? 0) >= MAX_OUTBOUND_WEBHOOKS_PER_ORG) {
                  return yield* new OutboundWebhookLimitReached({
                    limit: MAX_OUTBOUND_WEBHOOKS_PER_ORG,
                  });
                }

                const [inserted] = yield* db
                  .insert(outboundWebhooks)
                  .values({
                    description: input.description,
                    enabled: input.enabled,
                    events: [...input.events],
                    id,
                    organizationId,
                    secretKeyVersion: sealed.keyVersion,
                    secretSealed: sealed.value,
                    url: input.url,
                  })
                  .returning(webhookPublicColumns)
                  .pipe(Effect.orDie);

                if (inserted === undefined) {
                  return yield* Effect.die(
                    new Error("Outbound webhook insert returned no row")
                  );
                }

                return inserted;
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));

          const webhook = yield* toOutboundWebhook(row);

          return new CreatedOutboundWebhook({
            secret: rawSecret,
            webhook,
          });
        }),

      createDeliveriesForEvent: (eventType, payload, onCreated) =>
        Effect.gen(function* createEventDeliveries() {
          const organizationId = yield* currentOrganizationId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* insertDeliveriesAndEnqueue() {
                const endpoints = yield* db
                  .select({ id: outboundWebhooks.id })
                  .from(outboundWebhooks)
                  .where(
                    and(
                      eq(outboundWebhooks.organizationId, organizationId),
                      eq(outboundWebhooks.enabled, true),
                      sql`${eventType} = any(${outboundWebhooks.events})`
                    )
                  )
                  .orderBy(asc(outboundWebhooks.id))
                  .for("key share")
                  .pipe(Effect.orDie);

                if (endpoints.length === 0) {
                  return 0;
                }

                const entries: {
                  readonly deliveryId: ReturnType<
                    typeof OutboundWebhookDeliveryIdSchema.make
                  >;
                  readonly webhookId: ReturnType<
                    typeof OutboundWebhookIdSchema.make
                  >;
                }[] = [];

                for (const endpoint of endpoints) {
                  const deliveryId = yield* withRandom(
                    newOutboundWebhookDeliveryId
                  );

                  entries.push({
                    deliveryId,
                    webhookId: OutboundWebhookIdSchema.make(endpoint.id),
                  });
                }

                yield* db
                  .insert(outboundWebhookDeliveries)
                  .values(
                    entries.map(({ deliveryId, webhookId }) => ({
                      attemptCount: 0,
                      eventType,
                      id: deliveryId,
                      maxAttempts: MAX_OUTBOUND_WEBHOOK_ATTEMPTS,
                      organizationId,
                      payload,
                      status: "pending",
                      webhookId,
                    }))
                  )
                  .pipe(Effect.orDie);

                yield* onCreated(entries);

                return entries.length;
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      createDeliveriesForEvents: (eventType, payloads, onCreated) =>
        Effect.gen(function* createBatchEventDeliveries() {
          if (payloads.length === 0) {
            return 0;
          }

          const organizationId = yield* currentOrganizationId;

          return yield* db
            .transaction(() =>
              Effect.gen(function* insertBatchDeliveriesAndEnqueue() {
                const endpoints = yield* db
                  .select({ id: outboundWebhooks.id })
                  .from(outboundWebhooks)
                  .where(
                    and(
                      eq(outboundWebhooks.organizationId, organizationId),
                      eq(outboundWebhooks.enabled, true),
                      sql`${eventType} = any(${outboundWebhooks.events})`
                    )
                  )
                  .orderBy(asc(outboundWebhooks.id))
                  .for("key share")
                  .pipe(Effect.orDie);

                if (endpoints.length === 0) {
                  return 0;
                }

                const entries: {
                  readonly deliveryId: ReturnType<
                    typeof OutboundWebhookDeliveryIdSchema.make
                  >;
                  readonly webhookId: ReturnType<
                    typeof OutboundWebhookIdSchema.make
                  >;
                }[] = [];

                const rowsToInsert: {
                  readonly attemptCount: number;
                  readonly eventType: OutboundWebhookEvent;
                  readonly id: ReturnType<
                    typeof OutboundWebhookDeliveryIdSchema.make
                  >;
                  readonly maxAttempts: number;
                  readonly organizationId: OrganizationId;
                  readonly payload: (typeof payloads)[number];
                  readonly status: "pending";
                  readonly webhookId: ReturnType<
                    typeof OutboundWebhookIdSchema.make
                  >;
                }[] = [];

                for (const payload of payloads) {
                  for (const endpoint of endpoints) {
                    const deliveryId = yield* withRandom(
                      newOutboundWebhookDeliveryId
                    );

                    const webhookId = OutboundWebhookIdSchema.make(endpoint.id);

                    entries.push({ deliveryId, webhookId });
                    rowsToInsert.push({
                      attemptCount: 0,
                      eventType,
                      id: deliveryId,
                      maxAttempts: MAX_OUTBOUND_WEBHOOK_ATTEMPTS,
                      organizationId,
                      payload,
                      status: "pending",
                      webhookId,
                    });
                  }
                }

                for (
                  let offset = 0;
                  offset < rowsToInsert.length;
                  offset += OUTBOUND_DELIVERY_INSERT_CHUNK_SIZE
                ) {
                  yield* db
                    .insert(outboundWebhookDeliveries)
                    .values(
                      rowsToInsert.slice(
                        offset,
                        offset + OUTBOUND_DELIVERY_INSERT_CHUNK_SIZE
                      )
                    )
                    .pipe(Effect.orDie);
                }

                yield* onCreated(entries);

                return entries.length;
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      createDeliveryForWebhook: (webhookId, eventType, payload, onCreated) =>
        Effect.gen(function* createSingleDelivery() {
          const organizationId = yield* currentOrganizationId;
          const deliveryId = yield* withRandom(newOutboundWebhookDeliveryId);

          const inserted = yield* db
            .transaction(() =>
              Effect.gen(function* insertSingleInTx() {
                const [endpoint] = yield* db
                  .select({
                    id: outboundWebhooks.id,
                    url: outboundWebhooks.url,
                  })
                  .from(outboundWebhooks)
                  .where(
                    and(
                      eq(outboundWebhooks.organizationId, organizationId),
                      eq(outboundWebhooks.id, webhookId)
                    )
                  )
                  .for("key share")
                  .pipe(Effect.orDie);

                if (endpoint === undefined) {
                  return yield* new OutboundWebhookNotFound();
                }

                const [row] = yield* db
                  .insert(outboundWebhookDeliveries)
                  .values({
                    attemptCount: 0,
                    eventType,
                    id: deliveryId,
                    maxAttempts: MAX_OUTBOUND_WEBHOOK_ATTEMPTS,
                    organizationId,
                    payload,
                    status: "pending",
                    webhookId,
                  })
                  .returning()
                  .pipe(Effect.orDie);

                if (row === undefined) {
                  return yield* Effect.die(
                    new Error("Outbound delivery insert returned no row")
                  );
                }

                yield* onCreated(deliveryId);

                return { ...row, webhookUrl: endpoint.url };
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));

          return yield* toOutboundDelivery(inserted);
        }),

      get: (id) =>
        Effect.gen(function* getEndpoint() {
          const organizationId = yield* currentOrganizationId;

          const [row] = yield* db
            .select(webhookPublicColumns)
            .from(outboundWebhooks)
            .where(
              and(
                eq(outboundWebhooks.organizationId, organizationId),
                eq(outboundWebhooks.id, id)
              )
            )
            .limit(1)
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new OutboundWebhookNotFound();
          }

          return yield* toOutboundWebhook(row);
        }),

      getDeliveryForDispatch: (deliveryId) =>
        Effect.gen(function* loadDeliveryForDispatch() {
          const organizationId = yield* currentOrganizationId;

          const [row] = yield* db
            .select({
              attemptCount: outboundWebhookDeliveries.attemptCount,
              deliveryId: outboundWebhookDeliveries.id,
              enabled: outboundWebhooks.enabled,
              eventType: outboundWebhookDeliveries.eventType,
              maxAttempts: outboundWebhookDeliveries.maxAttempts,
              payload: outboundWebhookDeliveries.payload,
              secretKeyVersion: outboundWebhooks.secretKeyVersion,
              secretSealed: outboundWebhooks.secretSealed,
              status: outboundWebhookDeliveries.status,
              updatedAt: outboundWebhookDeliveries.updatedAt,
              url: outboundWebhooks.url,
              webhookId: outboundWebhooks.id,
            })
            .from(outboundWebhookDeliveries)
            .innerJoin(
              outboundWebhooks,
              and(
                eq(
                  outboundWebhooks.organizationId,
                  outboundWebhookDeliveries.organizationId
                ),
                eq(outboundWebhooks.id, outboundWebhookDeliveries.webhookId)
              )
            )
            .where(
              and(
                eq(outboundWebhookDeliveries.organizationId, organizationId),
                eq(outboundWebhookDeliveries.id, deliveryId)
              )
            )
            .limit(1)
            .pipe(Effect.orDie);

          if (row === undefined) {
            return Option.none<OutboundWebhookDeliveryDispatchRecord>();
          }

          const secret = yield* cipher
            .open(
              {
                keyVersion: row.secretKeyVersion,
                value: row.secretSealed,
              },
              sealedFor(organizationId, row.webhookId)
            )
            .pipe(
              Effect.map(Option.some),
              Effect.catchTag("CredentialsUnreadable", () =>
                Effect.succeed(Option.none<Redacted.Redacted<string>>())
              )
            );

          const eventType = yield* decodeDeliveryEvent(row.eventType).pipe(
            Effect.orDie
          );

          const status = yield* decodeDeliveryStatus(row.status).pipe(
            Effect.orDie
          );

          return Option.some({
            attemptCount: row.attemptCount,
            deliveryId: OutboundWebhookDeliveryIdSchema.make(row.deliveryId),
            enabled: row.enabled,
            eventType,
            maxAttempts: row.maxAttempts,
            payload: row.payload,
            secret,
            status,
            updatedAt: DateTime.fromDateUnsafe(row.updatedAt),
            url: row.url,
            webhookId: OutboundWebhookIdSchema.make(row.webhookId),
          } satisfies OutboundWebhookDeliveryDispatchRecord);
        }),

      list: () =>
        Effect.gen(function* listEndpoints() {
          const organizationId = yield* currentOrganizationId;

          const rows = yield* db
            .select(webhookPublicColumns)
            .from(outboundWebhooks)
            .where(eq(outboundWebhooks.organizationId, organizationId))
            .orderBy(desc(outboundWebhooks.id))
            .pipe(Effect.orDie);

          return yield* Effect.all(rows.map((row) => toOutboundWebhook(row)));
        }),

      listFailedJobs: () =>
        Effect.gen(function* collectFailedJobs() {
          const organizationId = yield* currentOrganizationId;

          const [
            failedTransactional,
            pausedCampaigns,
            failedImports,
            failedOutboundDeliveries,
            failedProviderDeliveries,
          ] = yield* Effect.all([
            db
              .select({
                bodyRedactedAt: transactionalMessages.bodyRedactedAt,
                createdAt: transactionalMessages.createdAt,
                failedAt: transactionalMessages.failedAt,
                failureDetail: transactionalMessages.failureDetail,
                htmlLength: sql<number>`length(${transactionalMessages.html})::int`,
                id: transactionalMessages.id,
                subject: transactionalMessages.subject,
                textLength: sql<number>`length(${transactionalMessages.text})::int`,
                toEmail: transactionalMessages.toEmail,
              })
              .from(transactionalMessages)
              .where(
                and(
                  eq(transactionalMessages.organizationId, organizationId),
                  eq(transactionalMessages.status, "failed"),
                  sql`not exists (
                    select 1
                    from transactional_messages as r
                    where r.organization_id = ${transactionalMessages.organizationId}
                      and r.replayed_from_message_id = ${transactionalMessages.id}
                  )`
                )
              )
              .orderBy(desc(transactionalMessages.id))
              .limit(FAILED_JOBS_PER_SOURCE_LIMIT)
              .pipe(Effect.orDie),
            db
              .select({
                id: campaigns.id,
                pauseDetail: campaigns.pauseDetail,
                pauseReason: campaigns.pauseReason,
                subject: campaigns.subject,
                updatedAt: campaigns.updatedAt,
              })
              .from(campaigns)
              .where(
                and(
                  eq(campaigns.organizationId, organizationId),
                  eq(campaigns.status, "paused")
                )
              )
              .orderBy(desc(campaigns.updatedAt), desc(campaigns.id))
              .limit(FAILED_JOBS_PER_SOURCE_LIMIT)
              .pipe(Effect.orDie),
            db
              .select({
                completedAt: contactImports.completedAt,
                createdAt: contactImports.createdAt,
                errorMessage: contactImports.errorMessage,
                filename: contactImports.filename,
                id: contactImports.id,
              })
              .from(contactImports)
              .where(
                and(
                  eq(contactImports.organizationId, organizationId),
                  eq(contactImports.status, "failed")
                )
              )
              .orderBy(desc(contactImports.id))
              .limit(FAILED_JOBS_PER_SOURCE_LIMIT)
              .pipe(Effect.orDie),
            db
              .select({
                createdAt: outboundWebhookDeliveries.createdAt,
                errorMessage: outboundWebhookDeliveries.errorMessage,
                eventType: outboundWebhookDeliveries.eventType,
                failedAt: outboundWebhookDeliveries.failedAt,
                httpStatus: outboundWebhookDeliveries.httpStatus,
                id: outboundWebhookDeliveries.id,
                webhookEnabled: outboundWebhooks.enabled,
                webhookUrl: outboundWebhooks.url,
              })
              .from(outboundWebhookDeliveries)
              .innerJoin(
                outboundWebhooks,
                and(
                  eq(
                    outboundWebhooks.organizationId,
                    outboundWebhookDeliveries.organizationId
                  ),
                  eq(outboundWebhooks.id, outboundWebhookDeliveries.webhookId)
                )
              )
              .where(
                and(
                  eq(outboundWebhookDeliveries.organizationId, organizationId),
                  eq(outboundWebhookDeliveries.status, "failed")
                )
              )
              .orderBy(desc(outboundWebhookDeliveries.id))
              .limit(FAILED_JOBS_PER_SOURCE_LIMIT)
              .pipe(Effect.orDie),
            db
              .select({
                detail: providerWebhookDeliveries.detail,
                id: providerWebhookDeliveries.id,
                provider: providerWebhookDeliveries.provider,
                receivedAt: providerWebhookDeliveries.receivedAt,
                retryPayload: providerWebhookDeliveries.retryPayload,
              })
              .from(providerWebhookDeliveries)
              .where(
                and(
                  eq(providerWebhookDeliveries.organizationId, organizationId),
                  eq(providerWebhookDeliveries.status, "failed")
                )
              )
              .orderBy(desc(providerWebhookDeliveries.id))
              .limit(FAILED_JOBS_PER_SOURCE_LIMIT)
              .pipe(Effect.orDie),
          ]);

          const rawJobs: RawFailedJobRow[] = [
            ...failedTransactional.map(summarizeTransactionalFailure),
            ...pausedCampaigns.map(summarizePausedCampaign),
            ...failedImports.map(summarizeFailedImport),
            ...failedOutboundDeliveries.map(summarizeFailedOutboundDelivery),
            ...failedProviderDeliveries.map(summarizeFailedProviderDelivery),
          ];

          rawJobs.sort(
            (a, b) => b.occurredAt.getTime() - a.occurredAt.getTime()
          );

          return yield* Effect.forEach(
            rawJobs.slice(0, FAILED_JOBS_LIMIT),
            (job) =>
              decodeFailedJobSummary({
                detail: job.detail,
                id: job.id,
                kind: job.kind,
                nonRetryableReason: job.nonRetryableReason,
                occurredAt: DateTime.fromDateUnsafe(job.occurredAt),
                pauseReason: job.pauseReason,
                retryable: job.retryable,
                status: job.status,
                title: job.title,
              }).pipe(Effect.orDie)
          );
        }),

      markProviderWebhookDeliveryFailed: (id, detail) =>
        Effect.gen(function* markProviderFailed() {
          const organizationId = yield* currentOrganizationId;

          yield* db
            .update(providerWebhookDeliveries)
            .set({
              detail,
              status: "failed",
            })
            .where(
              and(
                eq(providerWebhookDeliveries.organizationId, organizationId),
                eq(providerWebhookDeliveries.id, id),
                eq(providerWebhookDeliveries.status, "accepted")
              )
            )
            .pipe(Effect.orDie);
        }),

      markProviderWebhookDeliveryProcessed: (id, detail) =>
        Effect.gen(function* markProviderProcessed() {
          const organizationId = yield* currentOrganizationId;

          yield* db
            .update(providerWebhookDeliveries)
            .set({
              detail,
              processedAt: sql`now()`,
              retryPayload: null,
              status: "processed",
            })
            .where(
              and(
                eq(providerWebhookDeliveries.organizationId, organizationId),
                eq(providerWebhookDeliveries.id, id),
                eq(providerWebhookDeliveries.status, "accepted")
              )
            )
            .pipe(Effect.orDie);
        }),

      pageDeliveries: (filter) =>
        Effect.gen(function* pageOutboundDeliveries() {
          const organizationId = yield* currentOrganizationId;

          const baseConditions = [
            eq(outboundWebhookDeliveries.organizationId, organizationId),
          ];

          if (filter.webhookId !== undefined) {
            baseConditions.push(
              eq(outboundWebhookDeliveries.webhookId, filter.webhookId)
            );
          }

          if (filter.status !== undefined) {
            baseConditions.push(
              eq(outboundWebhookDeliveries.status, filter.status)
            );
          }

          const pageConditions = [...baseConditions];

          const goingBack = filter.before !== undefined;

          if (filter.after !== undefined) {
            pageConditions.push(lt(outboundWebhookDeliveries.id, filter.after));
          } else if (filter.before !== undefined) {
            pageConditions.push(
              gt(outboundWebhookDeliveries.id, filter.before)
            );
          }

          const probeCap = PAGE_TOTAL_CAP + 1;

          const [rows, totalRows] = yield* Effect.all([
            db
              .select({
                attemptCount: outboundWebhookDeliveries.attemptCount,
                createdAt: outboundWebhookDeliveries.createdAt,
                deliveredAt: outboundWebhookDeliveries.deliveredAt,
                errorMessage: outboundWebhookDeliveries.errorMessage,
                eventType: outboundWebhookDeliveries.eventType,
                failedAt: outboundWebhookDeliveries.failedAt,
                httpStatus: outboundWebhookDeliveries.httpStatus,
                id: outboundWebhookDeliveries.id,
                maxAttempts: outboundWebhookDeliveries.maxAttempts,
                nextRetryAt: outboundWebhookDeliveries.nextRetryAt,
                responseSnippet: outboundWebhookDeliveries.responseSnippet,
                status: outboundWebhookDeliveries.status,
                updatedAt: outboundWebhookDeliveries.updatedAt,
                webhookId: outboundWebhookDeliveries.webhookId,
                webhookUrl: outboundWebhooks.url,
              })
              .from(outboundWebhookDeliveries)
              .innerJoin(
                outboundWebhooks,
                and(
                  eq(
                    outboundWebhooks.organizationId,
                    outboundWebhookDeliveries.organizationId
                  ),
                  eq(outboundWebhooks.id, outboundWebhookDeliveries.webhookId)
                )
              )
              .where(and(...pageConditions))
              .orderBy(
                goingBack
                  ? asc(outboundWebhookDeliveries.id)
                  : desc(outboundWebhookDeliveries.id)
              )
              .limit(PAGE_SIZE + 1)
              .pipe(Effect.orDie),
            db
              .select({ count: sql<number>`count(*)::int` })
              .from(
                db
                  .select({ id: outboundWebhookDeliveries.id })
                  .from(outboundWebhookDeliveries)
                  .where(and(...baseConditions))
                  .limit(probeCap)
                  .as("bounded_outbound_deliveries")
              )
              .pipe(Effect.orDie),
          ]);

          const hasMore = rows.length > PAGE_SIZE;
          const sliced = hasMore ? rows.slice(0, PAGE_SIZE) : rows;
          const ordered = goingBack ? sliced.toReversed() : sliced;

          const deliveries = yield* Effect.all(
            ordered.map((row) => toOutboundDelivery(row))
          );

          const [first] = deliveries;
          const last = deliveries.at(-1);
          const rawTotal = totalRows[0]?.count ?? 0;

          const { nextCursor, prevCursor } = computePageCursors(
            first,
            last,
            goingBack,
            hasMore,
            filter
          );

          return yield* decodeOutboundDeliveryPage({
            deliveries,
            nextCursor,
            prevCursor,
            total: Math.min(rawTotal, PAGE_TOTAL_CAP),
            totalCapped: rawTotal > PAGE_TOTAL_CAP,
          }).pipe(Effect.orDie);
        }),

      pageProviderWebhookDeliveries: (filter) =>
        Effect.gen(function* pageProviderDeliveries() {
          const organizationId = yield* currentOrganizationId;

          const baseConditions = [
            eq(providerWebhookDeliveries.organizationId, organizationId),
          ];

          if (filter.provider !== undefined) {
            baseConditions.push(
              eq(providerWebhookDeliveries.provider, filter.provider)
            );
          }

          if (filter.status !== undefined) {
            baseConditions.push(
              eq(providerWebhookDeliveries.status, filter.status)
            );
          }

          const pageConditions = [...baseConditions];
          const goingBack = filter.before !== undefined;

          if (filter.after !== undefined) {
            pageConditions.push(lt(providerWebhookDeliveries.id, filter.after));
          } else if (filter.before !== undefined) {
            pageConditions.push(
              gt(providerWebhookDeliveries.id, filter.before)
            );
          }

          const probeCap = PAGE_TOTAL_CAP + 1;

          const [rows, totalRows] = yield* Effect.all([
            db
              .select({
                detail: providerWebhookDeliveries.detail,
                eventCount: providerWebhookDeliveries.eventCount,
                httpStatus: providerWebhookDeliveries.httpStatus,
                id: providerWebhookDeliveries.id,
                processedAt: providerWebhookDeliveries.processedAt,
                provider: providerWebhookDeliveries.provider,
                providerConnectionId:
                  providerWebhookDeliveries.providerConnectionId,
                providerConnectionName: providerConnections.name,
                receivedAt: providerWebhookDeliveries.receivedAt,
                retryPayload: providerWebhookDeliveries.retryPayload,
                status: providerWebhookDeliveries.status,
              })
              .from(providerWebhookDeliveries)
              .leftJoin(
                providerConnections,
                and(
                  eq(
                    providerConnections.organizationId,
                    providerWebhookDeliveries.organizationId
                  ),
                  eq(
                    providerConnections.id,
                    providerWebhookDeliveries.providerConnectionId
                  )
                )
              )
              .where(and(...pageConditions))
              .orderBy(
                goingBack
                  ? asc(providerWebhookDeliveries.id)
                  : desc(providerWebhookDeliveries.id)
              )
              .limit(PAGE_SIZE + 1)
              .pipe(Effect.orDie),
            db
              .select({ count: sql<number>`count(*)::int` })
              .from(
                db
                  .select({ id: providerWebhookDeliveries.id })
                  .from(providerWebhookDeliveries)
                  .where(and(...baseConditions))
                  .limit(probeCap)
                  .as("bounded_provider_deliveries")
              )
              .pipe(Effect.orDie),
          ]);

          const hasMore = rows.length > PAGE_SIZE;
          const sliced = hasMore ? rows.slice(0, PAGE_SIZE) : rows;
          const ordered = goingBack ? sliced.toReversed() : sliced;

          const deliveries = yield* Effect.all(
            ordered.map((row) => toProviderDelivery(row))
          );

          const [first] = deliveries;
          const last = deliveries.at(-1);
          const rawTotal = totalRows[0]?.count ?? 0;

          const { nextCursor, prevCursor } = computePageCursors(
            first,
            last,
            goingBack,
            hasMore,
            filter
          );

          return yield* decodeProviderDeliveryPage({
            deliveries,
            nextCursor,
            prevCursor,
            total: Math.min(rawTotal, PAGE_TOTAL_CAP),
            totalCapped: rawTotal > PAGE_TOTAL_CAP,
          }).pipe(Effect.orDie);
        }),

      recordDeliveryAttempt: (input) =>
        Effect.gen(function* recordAttempt() {
          const organizationId = yield* currentOrganizationId;

          yield* db
            .transaction(() =>
              Effect.gen(function* updateDeliveryAndEndpoint() {
                const guardConditions = [
                  eq(outboundWebhookDeliveries.organizationId, organizationId),
                  eq(outboundWebhookDeliveries.id, input.deliveryId),
                ];

                if (input.status === "delivered") {
                  guardConditions.push(
                    ne(outboundWebhookDeliveries.status, "delivered")
                  );
                } else {
                  guardConditions.push(
                    inArray(outboundWebhookDeliveries.status, [
                      "pending",
                      "retrying",
                    ]),
                    lt(
                      outboundWebhookDeliveries.attemptCount,
                      input.attemptCount
                    )
                  );

                  if (input.expectedUpdatedAt !== undefined) {
                    const expectedUpdatedIso = DateTime.formatIso(
                      input.expectedUpdatedAt
                    );

                    const pendingGuard = or(
                      ne(outboundWebhookDeliveries.status, "pending"),
                      sql`date_trunc('milliseconds', ${outboundWebhookDeliveries.updatedAt}) = date_trunc('milliseconds', ${expectedUpdatedIso}::timestamptz)`
                    );

                    if (pendingGuard !== undefined) {
                      guardConditions.push(pendingGuard);
                    }
                  }
                }

                const updated = yield* db
                  .update(outboundWebhookDeliveries)
                  .set({
                    attemptCount: input.attemptCount,
                    deliveredAt:
                      input.deliveredAt === null
                        ? null
                        : DateTime.toDateUtc(input.deliveredAt),
                    errorMessage: input.errorMessage,
                    failedAt:
                      input.failedAt === null
                        ? null
                        : DateTime.toDateUtc(input.failedAt),
                    httpStatus: input.httpStatus,
                    nextRetryAt:
                      input.nextRetryAt === null
                        ? null
                        : DateTime.toDateUtc(input.nextRetryAt),
                    responseSnippet: input.responseSnippet,
                    status: input.status,
                    updatedAt: sql`now()`,
                  })
                  .where(and(...guardConditions))
                  .returning({ id: outboundWebhookDeliveries.id })
                  .pipe(Effect.orDie);

                if (updated.length === 0) {
                  return;
                }

                yield* db
                  .update(outboundWebhooks)
                  .set(
                    input.deliveredAt === null
                      ? {
                          lastDeliveryStatus: input.status,
                          updatedAt: sql`now()`,
                        }
                      : {
                          lastDeliveredAt: DateTime.toDateUtc(
                            input.deliveredAt
                          ),
                          lastDeliveryStatus: input.status,
                          updatedAt: sql`now()`,
                        }
                  )
                  .where(
                    and(
                      eq(outboundWebhooks.organizationId, organizationId),
                      eq(outboundWebhooks.id, input.webhookId)
                    )
                  )
                  .pipe(Effect.orDie);
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));
        }),

      recordProviderWebhookDelivery: (input) =>
        Effect.gen(function* insertProviderWebhookLog() {
          const organizationId = yield* currentOrganizationId;
          const id = yield* withRandom(newProviderWebhookDeliveryId);

          yield* db
            .insert(providerWebhookDeliveries)
            .values({
              detail: input.detail,
              eventCount: input.eventCount,
              httpStatus: input.httpStatus,
              id,
              organizationId,
              provider: input.provider,
              providerConnectionId: input.providerConnectionId,
              retryPayload: input.retryPayload,
              status: input.status,
            })
            .pipe(Effect.orDie);

          return ProviderWebhookDeliveryIdSchema.make(id);
        }),

      remove: (id) =>
        Effect.gen(function* removeEndpoint() {
          const organizationId = yield* currentOrganizationId;

          const deleted = yield* db
            .delete(outboundWebhooks)
            .where(
              and(
                eq(outboundWebhooks.organizationId, organizationId),
                eq(outboundWebhooks.id, id)
              )
            )
            .returning({ id: outboundWebhooks.id })
            .pipe(Effect.orDie);

          if (deleted.length === 0) {
            return yield* new OutboundWebhookNotFound();
          }
        }),

      retryDelivery: (deliveryId, onRequeued) =>
        Effect.gen(function* retryOneDelivery() {
          const organizationId = yield* currentOrganizationId;

          const updated = yield* db
            .transaction(() =>
              Effect.gen(function* retryInTx() {
                const [existing] = yield* db
                  .select({
                    enabled: outboundWebhooks.enabled,
                    id: outboundWebhookDeliveries.id,
                    status: outboundWebhookDeliveries.status,
                    webhookId: outboundWebhookDeliveries.webhookId,
                    webhookUrl: outboundWebhooks.url,
                  })
                  .from(outboundWebhookDeliveries)
                  .innerJoin(
                    outboundWebhooks,
                    and(
                      eq(
                        outboundWebhooks.organizationId,
                        outboundWebhookDeliveries.organizationId
                      ),
                      eq(
                        outboundWebhooks.id,
                        outboundWebhookDeliveries.webhookId
                      )
                    )
                  )
                  .where(
                    and(
                      eq(
                        outboundWebhookDeliveries.organizationId,
                        organizationId
                      ),
                      eq(outboundWebhookDeliveries.id, deliveryId)
                    )
                  )
                  .for("update", { of: outboundWebhookDeliveries })
                  .pipe(Effect.orDie);

                if (existing === undefined) {
                  return yield* new OutboundWebhookDeliveryNotFound();
                }

                if (existing.status !== "failed") {
                  return yield* new OutboundWebhookDeliveryNotRetryable({
                    detail:
                      existing.status === "delivered"
                        ? "This delivery has already succeeded."
                        : "This delivery is already queued or retrying.",
                  });
                }

                if (!existing.enabled) {
                  return yield* new OutboundWebhookDeliveryNotRetryable({
                    detail:
                      "Re-enable the webhook endpoint before retrying this delivery.",
                  });
                }

                const [row] = yield* db
                  .update(outboundWebhookDeliveries)
                  .set({
                    attemptCount: 0,
                    errorMessage: null,
                    failedAt: null,
                    httpStatus: null,
                    nextRetryAt: null,
                    responseSnippet: null,
                    status: "pending",
                    updatedAt: sql`greatest(now(), ${outboundWebhookDeliveries.updatedAt} + interval '1 millisecond')`,
                  })
                  .where(
                    and(
                      eq(
                        outboundWebhookDeliveries.organizationId,
                        organizationId
                      ),
                      eq(outboundWebhookDeliveries.id, deliveryId)
                    )
                  )
                  .returning()
                  .pipe(Effect.orDie);

                if (row === undefined) {
                  return yield* new OutboundWebhookDeliveryNotFound();
                }

                yield* onRequeued({
                  deliveryId: OutboundWebhookDeliveryIdSchema.make(row.id),
                  webhookId: OutboundWebhookIdSchema.make(row.webhookId),
                });

                return { ...row, webhookUrl: existing.webhookUrl };
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));

          return yield* toOutboundDelivery(updated);
        }),

      retryProviderWebhookDelivery: (id, onRequeued) =>
        Effect.gen(function* retryProviderDeliveryInDb() {
          const organizationId = yield* currentOrganizationId;

          const updated = yield* db
            .transaction(() =>
              Effect.gen(function* retryProviderTx() {
                const [existing] = yield* db
                  .select({
                    detail: providerWebhookDeliveries.detail,
                    eventCount: providerWebhookDeliveries.eventCount,
                    httpStatus: providerWebhookDeliveries.httpStatus,
                    id: providerWebhookDeliveries.id,
                    processedAt: providerWebhookDeliveries.processedAt,
                    provider: providerWebhookDeliveries.provider,
                    providerConnectionId:
                      providerWebhookDeliveries.providerConnectionId,
                    receivedAt: providerWebhookDeliveries.receivedAt,
                    retryPayload: providerWebhookDeliveries.retryPayload,
                    status: providerWebhookDeliveries.status,
                  })
                  .from(providerWebhookDeliveries)
                  .where(
                    and(
                      eq(
                        providerWebhookDeliveries.organizationId,
                        organizationId
                      ),
                      eq(providerWebhookDeliveries.id, id)
                    )
                  )
                  .for("update")
                  .pipe(Effect.orDie);

                if (existing === undefined) {
                  return yield* new ProviderWebhookDeliveryNotFound();
                }

                if (
                  existing.status !== "failed" ||
                  existing.retryPayload === null
                ) {
                  return yield* new FailedJobNotRetryable({
                    detail:
                      "Only failed incoming provider webhooks with a stored verified payload can be retried.",
                  });
                }

                const [row] = yield* db
                  .update(providerWebhookDeliveries)
                  .set({
                    detail: "Re-queued for delivery feedback processing.",
                    status: "accepted",
                  })
                  .where(
                    and(
                      eq(
                        providerWebhookDeliveries.organizationId,
                        organizationId
                      ),
                      eq(providerWebhookDeliveries.id, id)
                    )
                  )
                  .returning()
                  .pipe(Effect.orDie);

                if (row === undefined) {
                  return yield* new ProviderWebhookDeliveryNotFound();
                }

                yield* onRequeued(existing.retryPayload);

                let connectionName: string | null = null;

                if (row.providerConnectionId !== null) {
                  const [conn] = yield* db
                    .select({ name: providerConnections.name })
                    .from(providerConnections)
                    .where(
                      and(
                        eq(providerConnections.organizationId, organizationId),
                        eq(providerConnections.id, row.providerConnectionId)
                      )
                    )
                    .limit(1)
                    .pipe(Effect.orDie);

                  connectionName = conn?.name ?? null;
                }

                return { ...row, providerConnectionName: connectionName };
              })
            )
            .pipe(Effect.catchTag("SqlError", Effect.die));

          return yield* toProviderDelivery(updated);
        }),

      rotateSecret: (id) =>
        Effect.gen(function* rotateEndpointSecret() {
          const organizationId = yield* currentOrganizationId;
          const rawSecret = yield* generateSigningSecret;

          const sealed = yield* cipher.seal(
            Redacted.make(rawSecret),
            sealedFor(organizationId, id)
          );

          const [row] = yield* db
            .update(outboundWebhooks)
            .set({
              secretKeyVersion: sealed.keyVersion,
              secretSealed: sealed.value,
              updatedAt: sql`now()`,
            })
            .where(
              and(
                eq(outboundWebhooks.organizationId, organizationId),
                eq(outboundWebhooks.id, id)
              )
            )
            .returning(webhookPublicColumns)
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new OutboundWebhookNotFound();
          }

          const webhook = yield* toOutboundWebhook(row);

          return new CreatedOutboundWebhook({
            secret: rawSecret,
            webhook,
          });
        }),

      update: (id, patch) =>
        Effect.gen(function* updateEndpoint() {
          const organizationId = yield* currentOrganizationId;

          const setValues: OutboundWebhookUpdateSet = { updatedAt: sql`now()` };

          if (patch.description !== undefined) {
            setValues.description = patch.description;
          }

          if (patch.enabled !== undefined) {
            setValues.enabled = patch.enabled;
          }

          if (patch.events !== undefined) {
            setValues.events = [...patch.events];
          }

          if (patch.url !== undefined) {
            setValues.url = patch.url;
          }

          const [row] = yield* db
            .update(outboundWebhooks)
            .set(setValues)
            .where(
              and(
                eq(outboundWebhooks.organizationId, organizationId),
                eq(outboundWebhooks.id, id)
              )
            )
            .returning(webhookPublicColumns)
            .pipe(Effect.orDie);

          if (row === undefined) {
            return yield* new OutboundWebhookNotFound();
          }

          return yield* toOutboundWebhook(row);
        }),
    };
  })
);
