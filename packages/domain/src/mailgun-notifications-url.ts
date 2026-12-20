import { Schema } from "effect";

/**
 * Where a Mailgun Provider Connection's webhooks post bounces and complaints.
 * The URL carries a signed token naming the connection (ADR 0019).
 */
export class MailgunNotificationsUrl extends Schema.Class<MailgunNotificationsUrl>(
  "MailgunNotificationsUrl"
)({
  url: Schema.String,
}) {}
