import { Schema } from "effect";

/** An Incoming Webhook cannot be enabled until its email JSON path is configured. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class IncomingWebhookMappingRequired extends Schema.TaggedError<IncomingWebhookMappingRequired>()(
  "IncomingWebhookMappingRequired",
  {}
) {}
