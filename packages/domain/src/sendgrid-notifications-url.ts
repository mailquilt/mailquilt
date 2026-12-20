import { Schema } from "effect";

/**
 * Where a SendGrid Provider Connection's Event Webhook posts bounces and
 * complaints. The URL carries a signed token naming the connection (ADR 0019).
 */
export class SendGridNotificationsUrl extends Schema.Class<SendGridNotificationsUrl>(
  "SendGridNotificationsUrl"
)({
  url: Schema.String,
}) {}
