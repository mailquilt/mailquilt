import { Schema } from "effect";

import {
  MAX_CREDENTIAL_LENGTH,
  SmtpServer,
  providerConnectionFields,
} from "./provider-connection.ts";
import { SmtpBounceMailbox } from "./smtp-bounce-mailbox.ts";

/**
 * One Organization's configured SMTP server, as the API shows it: without
 * its credentials, only whether it has saved ones (`signsIn`).
 * `emailsPerMinute` is its sending rate, `null` when it has none.
 */
export class SmtpConnection extends Schema.Class<SmtpConnection>(
  "SmtpConnection"
)({
  ...providerConnectionFields,
  provider: Schema.Literal("smtp"),
  smtp: SmtpServer,
  signsIn: Schema.Boolean,
  bounceMailbox: Schema.NullOr(SmtpBounceMailbox),
  webhookConfigured: Schema.Boolean,
}) {}

/**
 * Where an SMTP Provider Connection's webhook posts bounces and complaints.
 * The URL carries a signed token naming the connection.
 */
export class SmtpNotificationsUrl extends Schema.Class<SmtpNotificationsUrl>(
  "SmtpNotificationsUrl"
)({
  url: Schema.String,
}) {}

const MIN_SMTP_WEBHOOK_SECRET_LENGTH = 16;

const HEADER_SAFE_SECRET = /^[\u0020-\u007E]+$/u;

const SmtpWebhookSigningSecret = Schema.RedactedFromValue(
  Schema.Trim.check(
    Schema.isMinLength(MIN_SMTP_WEBHOOK_SECRET_LENGTH, {
      message: `Use at least ${MIN_SMTP_WEBHOOK_SECRET_LENGTH} characters.`,
    }),
    Schema.isMaxLength(MAX_CREDENTIAL_LENGTH, {
      message: `Use at most ${MAX_CREDENTIAL_LENGTH} characters.`,
    }),
    Schema.isPattern(HEADER_SAFE_SECRET, {
      message: "Use only printable ASCII characters without line breaks.",
    })
  )
);

/** Input for saving an SMTP feedback webhook signing secret. */
export const SmtpWebhookSigningSecretInput = Schema.Struct({
  signingSecret: SmtpWebhookSigningSecret,
});
