import {
  OrganizationIdSchema,
  OutboundWebhookDeliveryIdSchema,
  OutboundWebhookIdSchema,
} from "@repo/domain";
import { Data, Schema } from "effect";

/**
 * Queue message delivering one signed Outbound Webhook event (`owd_…`) to an
 * Organization's configured HTTPS endpoint (`owh_…`).
 */
export class DeliverOutboundWebhook extends Schema.TaggedClass<DeliverOutboundWebhook>()(
  "DeliverOutboundWebhook",
  {
    deliveryId: OutboundWebhookDeliveryIdSchema,
    organizationId: OrganizationIdSchema,
    webhookId: OutboundWebhookIdSchema,
  }
) {}

/**
 * Raised when an Outbound Webhook delivery attempt fails transiently and has
 * retry budget remaining so `pg-boss` redelivers it with exponential backoff.
 */
export class OutboundWebhookDeliveryDeferred extends Data.TaggedError(
  "OutboundWebhookDeliveryDeferred"
)<{
  readonly deliveryId: string;
  readonly detail: string;
}> {}
