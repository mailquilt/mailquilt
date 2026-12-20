import { Schema } from "effect";

/**
 * Where a Mailtrap Provider Connection's webhooks post bounces and complaints.
 * The URL carries a signed token naming the connection (ADR 0019).
 */
export class MailtrapNotificationsUrl extends Schema.Class<MailtrapNotificationsUrl>(
  "MailtrapNotificationsUrl"
)({
  url: Schema.String,
}) {}
