import {
  CampaignIdSchema,
  FailedJobNotRetryable,
  OutboundWebhookDeliveryIdSchema,
  ProviderWebhookDeliveryIdSchema,
  RetryFailedJobResult,
  TransactionalMessageIdSchema,
} from "@repo/domain";
import type { FailedJobKind, ProviderWebhookDeliveryId } from "@repo/domain";
import { Effect, Schema } from "effect";

import { resumeCampaign } from "../campaigns/campaigns.ts";
import {
  ProcessProviderFeedback,
  ProcessProviderFeedbackJson,
} from "../delivery/provider-feedback-job.ts";
import { currentOrganizationId } from "../organizations/current-organization.ts";
import { Queue } from "../queue/queue.ts";
import { replayTransactionalMessageOnce } from "../transactional/send-transactional-request.ts";
import {
  OutboundWebhooks,
  retryOutboundWebhookDelivery,
} from "./outbound-webhooks.ts";

const decodeProviderFeedback = Schema.decodeUnknownEffect(
  ProcessProviderFeedbackJson
);

const decodeTransactionalId = Schema.decodeUnknownEffect(
  TransactionalMessageIdSchema
);

const decodeCampaignId = Schema.decodeUnknownEffect(CampaignIdSchema);

const decodeOutboundDeliveryId = Schema.decodeUnknownEffect(
  OutboundWebhookDeliveryIdSchema
);

const decodeProviderDeliveryId = Schema.decodeUnknownEffect(
  ProviderWebhookDeliveryIdSchema
);

interface RetryProviderFeedbackInput {
  additionalClaims?: NonNullable<ProcessProviderFeedback["additionalClaims"]>;
  readonly items: ProcessProviderFeedback["items"];
  readonly organizationId: ProcessProviderFeedback["organizationId"];
  providerConnectionId?: NonNullable<
    ProcessProviderFeedback["providerConnectionId"]
  >;
  readonly providerWebhookDeliveryId: ProviderWebhookDeliveryId;
  sesTenantStatus?: NonNullable<ProcessProviderFeedback["sesTenantStatus"]>;
  unsubscribe?: NonNullable<ProcessProviderFeedback["unsubscribe"]>;
}

const makeRetryProviderFeedback = (
  job: ProcessProviderFeedback,
  organizationId: ProcessProviderFeedback["organizationId"],
  id: ProviderWebhookDeliveryId
) => {
  const payload: RetryProviderFeedbackInput = {
    items: job.items,
    organizationId,
    providerWebhookDeliveryId: id,
  };

  if (job.additionalClaims !== undefined) {
    payload.additionalClaims = job.additionalClaims;
  }

  if (job.providerConnectionId !== undefined) {
    payload.providerConnectionId = job.providerConnectionId;
  }

  if (job.sesTenantStatus !== undefined) {
    payload.sesTenantStatus = job.sesTenantStatus;
  }

  if (job.unsubscribe !== undefined) {
    payload.unsubscribe = job.unsubscribe;
  }

  return new ProcessProviderFeedback(payload);
};

/**
 * Safely re-enqueues a failed incoming Provider Webhook delivery (`pwd_…`) by
 * decoding its previously verified `ProcessProviderFeedback` payload and
 * placing it back on the `webhook-feedback` queue inside one transaction.
 */
export const retryProviderWebhookDelivery = (id: ProviderWebhookDeliveryId) =>
  Effect.gen(function* retryProviderDelivery() {
    const webhooks = yield* OutboundWebhooks;
    const queue = yield* Queue;
    const organizationId = yield* currentOrganizationId;

    return yield* webhooks.retryProviderWebhookDelivery(id, (rawPayload) =>
      decodeProviderFeedback(rawPayload).pipe(
        Effect.mapError(
          () =>
            new FailedJobNotRetryable({
              detail:
                "This incoming provider webhook no longer has a replayable payload.",
            })
        ),
        Effect.flatMap((job) => {
          if (job.organizationId !== organizationId) {
            return Effect.fail(
              new FailedJobNotRetryable({
                detail:
                  "This incoming provider webhook payload does not belong to the current organization.",
              })
            );
          }

          return queue.enqueue([
            makeRetryProviderFeedback(job, organizationId, id),
          ]);
        })
      )
    );
  });

/**
 * 1-click safe retry dispatcher for the Organization Failed Jobs queue.
 * Routes each job kind through Mailquilt's existing safe retry/replay/resume
 * guards so suppressions, billing read-only mode, DNS checks, and 0-day
 * transactional body redaction are never bypassed.
 */
export const retryFailedJob = (input: {
  readonly id: string;
  readonly kind: FailedJobKind;
}) =>
  Effect.gen(function* dispatchFailedJobRetry() {
    if (input.kind === "transactional_message") {
      const messageId = yield* decodeTransactionalId(input.id).pipe(
        Effect.mapError(
          () =>
            new FailedJobNotRetryable({
              detail: "Invalid transactional message ID.",
            })
        )
      );

      const replayed = yield* replayTransactionalMessageOnce(messageId);

      return new RetryFailedJobResult({
        id: input.id,
        kind: input.kind,
        replayedId: replayed.id,
        status: replayed.status,
      });
    }

    if (input.kind === "campaign") {
      const campaignId = yield* decodeCampaignId(input.id).pipe(
        Effect.mapError(
          () => new FailedJobNotRetryable({ detail: "Invalid campaign ID." })
        )
      );

      const resumed = yield* resumeCampaign(campaignId);

      return new RetryFailedJobResult({
        id: input.id,
        kind: input.kind,
        replayedId: null,
        status: resumed.status,
      });
    }

    if (input.kind === "outbound_webhook_delivery") {
      const deliveryId = yield* decodeOutboundDeliveryId(input.id).pipe(
        Effect.mapError(
          () =>
            new FailedJobNotRetryable({
              detail: "Invalid outbound webhook delivery ID.",
            })
        )
      );

      const retried = yield* retryOutboundWebhookDelivery(deliveryId);

      return new RetryFailedJobResult({
        id: input.id,
        kind: input.kind,
        replayedId: null,
        status: retried.status,
      });
    }

    if (input.kind === "provider_webhook_delivery") {
      const deliveryId = yield* decodeProviderDeliveryId(input.id).pipe(
        Effect.mapError(
          () =>
            new FailedJobNotRetryable({
              detail: "Invalid provider webhook delivery ID.",
            })
        )
      );

      const retried = yield* retryProviderWebhookDelivery(deliveryId);

      return new RetryFailedJobResult({
        id: input.id,
        kind: input.kind,
        replayedId: null,
        status: retried.status,
      });
    }

    return yield* new FailedJobNotRetryable({
      detail:
        "Failed contact imports discard their staged CSV rows automatically. Upload the CSV again to retry.",
    });
  });
