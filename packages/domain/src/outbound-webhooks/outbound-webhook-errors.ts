import { Schema } from "effect";

/** No Outbound Webhook with this ID exists in the Organization. */
export class OutboundWebhookNotFound extends Schema.TaggedError<OutboundWebhookNotFound>()(
  "OutboundWebhookNotFound",
  {}
) {}

/** No Outbound Webhook delivery with this ID exists in the Organization. */
export class OutboundWebhookDeliveryNotFound extends Schema.TaggedError<OutboundWebhookDeliveryNotFound>()(
  "OutboundWebhookDeliveryNotFound",
  {}
) {}

/** No Incoming Provider Webhook delivery with this ID exists in the Organization. */
export class ProviderWebhookDeliveryNotFound extends Schema.TaggedError<ProviderWebhookDeliveryNotFound>()(
  "ProviderWebhookDeliveryNotFound",
  {}
) {}

/** The Organization already has the maximum number of Outbound Webhooks. */
export class OutboundWebhookLimitReached extends Schema.TaggedError<OutboundWebhookLimitReached>()(
  "OutboundWebhookLimitReached",
  {
    limit: Schema.Int,
  }
) {}

/** The Outbound Webhook URL resolved to a blocked address or failed host validation. */
export class OutboundWebhookUrlBlocked extends Schema.TaggedError<OutboundWebhookUrlBlocked>()(
  "OutboundWebhookUrlBlocked",
  {
    detail: Schema.String,
  }
) {}

/** The Outbound Webhook delivery cannot be retried in its current state. */
export class OutboundWebhookDeliveryNotRetryable extends Schema.TaggedError<OutboundWebhookDeliveryNotRetryable>()(
  "OutboundWebhookDeliveryNotRetryable",
  {
    detail: Schema.String,
  }
) {}

/** The selected failed job cannot be retried safely in its current state. */
export class FailedJobNotRetryable extends Schema.TaggedError<FailedJobNotRetryable>()(
  "FailedJobNotRetryable",
  {
    detail: Schema.String,
  }
) {}
