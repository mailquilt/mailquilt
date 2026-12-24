import { Schema } from "effect";

import {
  IncomingWebhookIdSchema,
  IncomingWebhookSampleIdSchema,
} from "../ids.ts";
import { MAX_INCOMING_WEBHOOK_BODY_BYTES } from "./incoming-webhook.ts";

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
