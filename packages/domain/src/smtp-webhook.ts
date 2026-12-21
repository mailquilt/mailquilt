import { Schema } from "effect";

import { MAX_CREDENTIAL_LENGTH } from "./provider-connection.ts";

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
