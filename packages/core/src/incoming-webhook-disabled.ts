import { Schema } from "effect";

/** Refused because the webhook does not exist, is disabled, or its Organization is suspended. */
export class IncomingWebhookDisabled extends Schema.TaggedError<IncomingWebhookDisabled>()(
  "IncomingWebhookDisabled",
  {}
) {}
