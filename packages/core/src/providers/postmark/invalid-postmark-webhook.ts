import { Data } from "effect";

/**
 * A request that isn't a valid Postmark webhook authenticated with this
 * connection's webhook secret header: missing or mismatched
 * `X-Mailquilt-Webhook-Secret`, or malformed JSON payload. `detail` says
 * which, for the log.
 */
export class InvalidPostmarkWebhook extends Data.TaggedError(
  "InvalidPostmarkWebhook"
)<{
  readonly detail: string;
}> {}
