import { Data } from "effect";

/**
 * A request that isn't a valid Mailgun webhook signed with this connection's
 * HTTP webhook signing key: malformed JSON, missing or expired timestamp, or
 * mismatched HMAC-SHA256 signature. `detail` says which, for the log.
 */
export class InvalidMailgunWebhook extends Data.TaggedError(
  "InvalidMailgunWebhook"
)<{
  readonly detail: string;
}> {}
