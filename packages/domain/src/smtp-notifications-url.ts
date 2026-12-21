import { Schema } from "effect";

/**
 * Where an SMTP Provider Connection's webhook posts bounces and complaints.
 * The URL carries a signed token naming the connection.
 */
export class SmtpNotificationsUrl extends Schema.Class<SmtpNotificationsUrl>(
  "SmtpNotificationsUrl"
)({
  url: Schema.String,
}) {}
