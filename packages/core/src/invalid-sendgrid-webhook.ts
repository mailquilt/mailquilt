import { Data } from "effect";

/**
 * A request that isn't a valid SendGrid Event Webhook signed with this
 * connection's ECDSA P-256 verification key: malformed JSON, missing or
 * expired timestamp, or mismatched ECDSA-SHA256 signature. `detail` says
 * which, for the log.
 */
export class InvalidSendGridWebhook extends Data.TaggedError(
  "InvalidSendGridWebhook"
)<{
  readonly detail: string;
}> {}
