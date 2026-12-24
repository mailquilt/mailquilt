import { Data } from "effect";

/** A billing webhook's HMAC signature was missing or did not match the configured secret. */
export class InvalidBillingWebhookSignature extends Data.TaggedError(
  "InvalidBillingWebhookSignature"
)<{ readonly detail: string }> {}
