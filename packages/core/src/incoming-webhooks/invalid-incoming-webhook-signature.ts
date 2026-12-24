import { Schema } from "effect";

/** Refused because the webhook's HMAC signature or shared secret did not verify. */
export class InvalidIncomingWebhookSignature extends Schema.TaggedError<InvalidIncomingWebhookSignature>()(
  "InvalidIncomingWebhookSignature",
  {}
) {}
