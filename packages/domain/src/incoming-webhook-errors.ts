import { Schema } from "effect";

/** An Incoming Webhook cannot be enabled until its email JSON path is configured. */
export class IncomingWebhookMappingRequired extends Schema.TaggedError<IncomingWebhookMappingRequired>()(
  "IncomingWebhookMappingRequired",
  {}
) {}

/** No Incoming Webhook with this ID exists in the Organization. */
export class IncomingWebhookNotFound extends Schema.TaggedError<IncomingWebhookNotFound>()(
  "IncomingWebhookNotFound",
  {}
) {}
