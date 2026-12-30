import {
  AutomationRunIdSchema,
  CampaignIdSchema,
  ContactIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  ProviderWebhookDeliveryIdSchema,
  SesTenantName,
  SesTenantStatusOriginSchema,
  SesTenantStatusSchema,
  StepIdSchema,
  TransactionalMessageIdSchema,
} from "@repo/domain";
import { Schema } from "effect";

const ReceivedWebhookEventSchema = Schema.Struct({
  expiresAt: Schema.DateTimeUtc,
  id: Schema.String,
});

const DeliveryFeedbackTargetSchema = Schema.Union([
  Schema.Struct({
    campaignId: CampaignIdSchema,
    contactId: ContactIdSchema,
    kind: Schema.Literal("campaign"),
  }),
  Schema.Struct({
    automationRunId: AutomationRunIdSchema,
    automationStepId: StepIdSchema,
    contactId: ContactIdSchema,
    kind: Schema.Literal("automation"),
  }),
  Schema.Struct({
    kind: Schema.Literal("transactional"),
    messageId: TransactionalMessageIdSchema,
  }),
  Schema.Struct({
    contactId: ContactIdSchema,
    kind: Schema.Literal("confirmation"),
  }),
]);

const ProviderFeedbackKindSchema = Schema.Literals([
  "hard-bounce",
  "soft-bounce",
  "complaint",
]);

const ProviderFeedbackPayloadSchema = Schema.Union([
  Schema.Struct({
    expectedRecipient: Schema.optionalKey(Schema.String),
    kind: ProviderFeedbackKindSchema,
    providerMessageId: Schema.String,
    unauthenticated: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({
    expectedRecipient: Schema.String,
    kind: ProviderFeedbackKindSchema,
    target: DeliveryFeedbackTargetSchema,
    unauthenticated: Schema.optionalKey(Schema.Boolean),
  }),
]);

const DeliveryFeedbackBatchItemSchema = Schema.Struct({
  feedback: ProviderFeedbackPayloadSchema,
  message: ReceivedWebhookEventSchema,
});

const ProviderUnsubscribePayloadSchema = Schema.Struct({
  providerMessageId: Schema.NullOr(Schema.String),
  recipient: Schema.String,
});

const SesTenantStatusPayloadSchema = Schema.Struct({
  cause: Schema.NullOr(Schema.String),
  message: ReceivedWebhookEventSchema,
  origin: Schema.NullOr(SesTenantStatusOriginSchema),
  providerConnectionId: ProviderConnectionIdSchema,
  region: Schema.optionalKey(Schema.NullOr(Schema.String)),
  status: SesTenantStatusSchema,
  tenantName: SesTenantName,
  updatedAt: Schema.DateTimeUtc,
});

/**
 * Durable queue job carrying one or more cryptographically verified provider
 * delivery-feedback events (bounces, complaints, unsubscribes, SES tenant
 * status updates, or replay claims) from fast-ack webhook ingestion to
 * `DeliveryFeedback` workers (ADR 0032).
 */
export class ProcessProviderFeedback extends Schema.TaggedClass<ProcessProviderFeedback>()(
  "ProcessProviderFeedback",
  {
    additionalClaims: Schema.optionalKey(
      Schema.Array(ReceivedWebhookEventSchema)
    ),
    items: Schema.Array(DeliveryFeedbackBatchItemSchema),
    organizationId: OrganizationIdSchema,
    providerConnectionId: Schema.optionalKey(ProviderConnectionIdSchema),
    providerWebhookDeliveryId: Schema.optionalKey(
      ProviderWebhookDeliveryIdSchema
    ),
    sesTenantStatus: Schema.optionalKey(SesTenantStatusPayloadSchema),
    unsubscribe: Schema.optionalKey(
      Schema.Struct({
        message: ReceivedWebhookEventSchema,
        unsubscribe: ProviderUnsubscribePayloadSchema,
      })
    ),
  }
) {}

/** JSON-safe codec for storing and replaying `ProcessProviderFeedback` rows in JSONB. */
export const ProcessProviderFeedbackJson = Schema.toCodecJson(
  ProcessProviderFeedback
);
