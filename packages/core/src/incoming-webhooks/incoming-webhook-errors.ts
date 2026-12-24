import { Schema } from "effect";

/** Refused because the webhook does not exist, is disabled, or its Organization is suspended. */
export class IncomingWebhookDisabled extends Schema.TaggedError<IncomingWebhookDisabled>()(
  "IncomingWebhookDisabled",
  {}
) {}

/** Refused because the request body is not a valid JSON object or array. */
export class InvalidIncomingWebhookPayload extends Schema.TaggedError<InvalidIncomingWebhookPayload>()(
  "InvalidIncomingWebhookPayload",
  { detail: Schema.String }
) {}

/** Refused because the webhook's HMAC signature or shared secret did not verify. */
export class InvalidIncomingWebhookSignature extends Schema.TaggedError<InvalidIncomingWebhookSignature>()(
  "InvalidIncomingWebhookSignature",
  {}
) {}
