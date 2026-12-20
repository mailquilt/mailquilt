import { Schema } from "effect";

import {
  AccessKeyPart,
  providerConnectionFields,
} from "./provider-connection.ts";

/** How many Mailtrap webhook setup requests a user may run in one window across Organizations. */
export const MAILTRAP_WEBHOOK_SETUP_LIMIT = { max: 10, minutes: 10 } as const;

/** Fixed Mailtrap sending stream: `bulk` (`bulk.api.mailtrap.io`) or `transactional` (`send.api.mailtrap.io`). */
export const MailtrapStreamSchema = Schema.Literals(["bulk", "transactional"]);

export type MailtrapStream = typeof MailtrapStreamSchema.Type;

/** Which Mailtrap stream and optional sending domain a Mailtrap Provider Connection uses. Holds no credentials. */
export const MailtrapAccount = Schema.Struct({
  domainId: Schema.NullOr(Schema.Int),
  stream: MailtrapStreamSchema,
  webhookConfigured: Schema.Boolean,
});

/**
 * The Mailtrap API token entered when creating or updating a Mailtrap Provider Connection.
 * Write-only and held as `Redacted` so it never reaches logs or API responses.
 */
export const MailtrapCredentials = Schema.Struct({
  apiToken: AccessKeyPart("Enter the Mailtrap API token."),
});

/**
 * Credentials sealed in Postgres for a Mailtrap Provider Connection: the API token
 * plus the optional webhook signing secret used to verify Mailtrap HMAC-SHA256 signatures.
 */
export const StoredMailtrapCredentials = Schema.Struct({
  apiToken: AccessKeyPart("Enter the Mailtrap API token."),
  webhookSigningSecret: Schema.optionalKey(
    AccessKeyPart("Enter the Mailtrap webhook signing secret.")
  ),
});

/** Input for saving a Mailtrap webhook signing secret manually for a send-only API token. */
export const MailtrapWebhookSigningSecretInput = Schema.Struct({
  webhookSigningSecret: AccessKeyPart(
    "Enter the Mailtrap webhook signing secret."
  ),
});

/** Result of attempting to automatically configure Mailtrap bounce and complaint webhooks. */
export const MailtrapWebhookSetupResult = Schema.Struct({
  eventsConfigured: Schema.Array(Schema.String),
  reason: Schema.NullOr(Schema.String),
  webhookConfigured: Schema.Boolean,
});

/**
 * One Organization's Mailtrap account, as the API shows it: its sending stream,
 * optional sending domain ID, and whether bounce/complaint webhooks are
 * configured, never its API token or webhook signing secret.
 */
export class MailtrapConnection extends Schema.Class<MailtrapConnection>(
  "MailtrapConnection"
)({
  ...providerConnectionFields,
  mailtrap: MailtrapAccount,
  provider: Schema.Literal("mailtrap"),
}) {}
