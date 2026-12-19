import { Schema } from "effect";

/** No Incoming Webhook with this ID exists in the Organization. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class IncomingWebhookNotFound extends Schema.TaggedError<IncomingWebhookNotFound>()(
  "IncomingWebhookNotFound",
  {}
) {}
