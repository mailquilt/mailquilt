import { Data } from "effect";

/**
 * A request that isn't a valid Mailtrap webhook signed with this connection's
 * webhook signing secret: missing or mismatched `Mailtrap-Signature` header,
 * or unreadable JSON payload. `detail` says which, for the log.
 */
export class InvalidMailtrapWebhook extends Data.TaggedError(
  "InvalidMailtrapWebhook"
)<{
  readonly detail: string;
}> {}
