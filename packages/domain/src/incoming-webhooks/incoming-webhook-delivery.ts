import { Schema } from "effect";

import {
  IncomingWebhookDeliveryIdSchema,
  IncomingWebhookIdSchema,
} from "../ids.ts";
import { IncomingWebhookDeliveryOutcomeSchema } from "./incoming-webhook.ts";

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
