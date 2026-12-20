import { Schema } from "effect";

/**
 * Where a Postmark Provider Connection's webhooks post bounces and spam
 * complaints. The URL carries a signed token naming the connection (ADR 0019).
 */
export class PostmarkNotificationsUrl extends Schema.Class<PostmarkNotificationsUrl>(
  "PostmarkNotificationsUrl"
)({
  url: Schema.String,
}) {}
