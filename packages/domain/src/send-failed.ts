import { Schema } from "effect";

export const SendFailureReasonSchema = Schema.Literals([
  "blocked",
  "host-not-found",
  "unreachable",
  "tls",
  "auth",
  "rejected",
  "unavailable",
  "failed",
]);

export type SendFailureReason = typeof SendFailureReasonSchema.Type;

/**
 * The Provider didn't accept the email. `detail` is what went wrong in the
 * Provider's or the network's words, such as the SMTP server's reply, so the
 * person who configured the connection can fix it. It never holds
 * credentials.
 */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class SendFailed extends Schema.TaggedError<SendFailed>()("SendFailed", {
  reason: SendFailureReasonSchema,
  detail: Schema.String,
}) {}
