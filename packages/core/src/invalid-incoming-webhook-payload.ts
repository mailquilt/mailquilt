import { Schema } from "effect";

/** Refused because the request body is not a valid JSON object or array. */
// oxlint-disable-next-line unicorn/throw-new-error -- Schema.TaggedError is a class factory, not an Error constructor.
export class InvalidIncomingWebhookPayload extends Schema.TaggedError<InvalidIncomingWebhookPayload>()(
  "InvalidIncomingWebhookPayload",
  { detail: Schema.String }
) {}
