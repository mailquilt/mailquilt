import { Schema } from "effect";

/** Refused because the request body is not a valid JSON object or array. */
export class InvalidIncomingWebhookPayload extends Schema.TaggedError<InvalidIncomingWebhookPayload>()(
  "InvalidIncomingWebhookPayload",
  { detail: Schema.String }
) {}
