import { Data } from "effect";

/** A billing webhook payload was not valid JSON or did not match the expected schema. */
export class InvalidBillingWebhookPayload extends Data.TaggedError(
  "InvalidBillingWebhookPayload"
)<{ readonly detail: string }> {}

/** A billing webhook's HMAC signature was missing or did not match the configured secret. */
export class InvalidBillingWebhookSignature extends Data.TaggedError(
  "InvalidBillingWebhookSignature"
)<{ readonly detail: string }> {}
