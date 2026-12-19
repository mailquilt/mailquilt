import { Schema } from "effect";

/** Refused because the webhook does not exist, is disabled, or its Organization is suspended. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class IncomingWebhookDisabled extends Schema.TaggedError<IncomingWebhookDisabled>()(
  "IncomingWebhookDisabled",
  {}
) {}
