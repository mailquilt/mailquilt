import { Data } from "effect";

/**
 * A request that isn't a valid SMTP feedback webhook signed with this
 * connection's signing secret: malformed JSON, missing or expired timestamp,
 * mismatched HMAC-SHA-256 signature, or missing webhook configuration.
 * `detail` says which, for the log.
 */
export class InvalidSmtpWebhook extends Data.TaggedError("InvalidSmtpWebhook")<{
  readonly detail: string;
}> {}
