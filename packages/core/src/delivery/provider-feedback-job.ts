import {
  AutomationRunIdSchema,
  CampaignIdSchema,
  ContactIdSchema,
  OrganizationIdSchema,
  StepIdSchema,
  TransactionalMessageIdSchema,
} from "@repo/domain";
import { Effect, Option, Schema } from "effect";

import {
  DeliveryFeedback,
  notifyOwnersCampaignAutoPaused,
} from "./delivery-feedback.ts";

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
  }),
  Schema.Struct({
    expectedRecipient: Schema.String,
    kind: ProviderFeedbackKindSchema,
    target: DeliveryFeedbackTargetSchema,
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

/**
 * Durable queue job carrying one or more cryptographically verified provider
 * delivery-feedback events (bounces, complaints, unsubscribes, or replay
 * claims) from fast-ack webhook ingestion to `DeliveryFeedback` workers
 * (ADR 0032).
 */
export class ProcessProviderFeedback extends Schema.TaggedClass<ProcessProviderFeedback>()(
  "ProcessProviderFeedback",
  {
    additionalClaims: Schema.optionalKey(
      Schema.Array(ReceivedWebhookEventSchema)
    ),
    items: Schema.Array(DeliveryFeedbackBatchItemSchema),
    organizationId: OrganizationIdSchema,
    unsubscribe: Schema.optionalKey(
      Schema.Struct({
        message: ReceivedWebhookEventSchema,
        unsubscribe: ProviderUnsubscribePayloadSchema,
      })
    ),
  }
) {}

/**
 * Processes one queued `ProcessProviderFeedback` job inside
 * `CurrentOrganization`: applies replay claims, records delivery feedback
 * idempotently with monotonic state transitions, handles provider-reported
 * unsubscribes, and alerts Organization owners once if a Campaign auto-pauses.
 */
export const processProviderFeedback = (message: ProcessProviderFeedback) =>
  Effect.gen(function* handleProviderFeedback() {
    const feedback = yield* DeliveryFeedback;

    if (message.unsubscribe !== undefined) {
      yield* feedback.recordUnsubscribe(
        message.unsubscribe.message,
        message.unsubscribe.unsubscribe
      );
    }

    const additionalClaims = message.additionalClaims ?? [];

    if (message.items.length === 0) {
      for (const claim of additionalClaims) {
        const fresh = yield* feedback.claimMessage(claim);

        if (!fresh) {
          yield* Effect.logWarning(
            "Provider webhook signature replay claim was already used; ignoring replay"
          );
        }
      }

      return;
    }

    const [singleItem] = message.items;

    if (
      message.items.length === 1 &&
      singleItem !== undefined &&
      additionalClaims.length > 0
    ) {
      const autoPaused = yield* feedback.record(
        singleItem.message,
        singleItem.feedback,
        additionalClaims
      );

      if (Option.isSome(autoPaused)) {
        yield* notifyOwnersCampaignAutoPaused(autoPaused.value);
      }

      return;
    }

    const autoPausedCampaigns = yield* feedback.recordBatch(message.items);

    for (const paused of autoPausedCampaigns) {
      yield* notifyOwnersCampaignAutoPaused(paused);
    }
  });
