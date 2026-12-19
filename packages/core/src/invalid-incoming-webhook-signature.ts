import { Schema } from "effect";

/** Refused because the webhook's HMAC signature or shared secret did not verify. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class InvalidIncomingWebhookSignature extends Schema.TaggedError<InvalidIncomingWebhookSignature>()(
  "InvalidIncomingWebhookSignature",
  {}
) {}
