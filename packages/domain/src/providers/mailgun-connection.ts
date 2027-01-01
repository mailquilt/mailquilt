import { Schema } from "effect";

import { DomainName } from "../sending-domains/sending-domain.ts";
import {
  AccessKeyPart,
  providerConnectionFields,
  providerSuppressionSyncResponseField,
} from "./provider-connection.ts";

/** How many Mailgun webhook setup requests a user may run in one window across Organizations. */
export const MAILGUN_WEBHOOK_SETUP_LIMIT = { max: 10, minutes: 10 } as const;

/** Fixed Mailgun API region: `us` (`api.mailgun.net`) or `eu` (`api.eu.mailgun.net`). */
export const MailgunRegionSchema = Schema.Literals(["us", "eu"]);

export type MailgunRegion = typeof MailgunRegionSchema.Type;

/** Minimal send target for a Mailgun domain and region. Holds no credentials or webhook metadata. */
export const MailgunTarget = Schema.Struct({
  domain: DomainName,
  region: MailgunRegionSchema,
});

/** Which Mailgun domain and region a Mailgun Provider Connection sends through. Holds no credentials. */
export const MailgunAccount = Schema.Struct({
  ...MailgunTarget.fields,
  webhookConfigured: Schema.Boolean,
});

/**
 * The Mailgun API key entered when creating or updating a Mailgun Provider Connection.
 * Write-only and held as `Redacted` so it never reaches logs or API responses.
 */
export const MailgunCredentials = Schema.Struct({
  apiKey: AccessKeyPart("Enter the Mailgun API key."),
});

/**
 * Credentials sealed in Postgres for a Mailgun Provider Connection: the API key
 * plus the optional HTTP webhook signing key used to verify Mailgun webhook HMAC-SHA256 signatures.
 */
export const StoredMailgunCredentials = Schema.Struct({
  apiKey: AccessKeyPart("Enter the Mailgun API key."),
  httpSigningKey: Schema.optionalKey(
    AccessKeyPart("Enter the Mailgun HTTP webhook signing key.")
  ),
});

/** Input for saving a Mailgun HTTP webhook signing key manually for a send-only API key. */
export const MailgunWebhookSigningKeyInput = Schema.Struct({
  httpSigningKey: AccessKeyPart("Enter the Mailgun HTTP webhook signing key."),
});

/** Result of attempting to automatically configure Mailgun bounce and complaint webhooks. */
export const MailgunWebhookSetupResult = Schema.Struct({
  eventsConfigured: Schema.Array(Schema.String),
  reason: Schema.NullOr(Schema.String),
  webhookConfigured: Schema.Boolean,
});

/**
 * One Organization's Mailgun account, as the API shows it: its region, sending
 * domain, and whether bounce/complaint webhooks are configured, never its API
 * key or HTTP webhook signing key.
 */
export class MailgunConnection extends Schema.Class<MailgunConnection>(
  "MailgunConnection"
)({
  ...providerConnectionFields,
  provider: Schema.Literal("mailgun"),
  mailgun: MailgunAccount,
  suppressionSync: providerSuppressionSyncResponseField,
}) {}

/**
 * Where a Mailgun Provider Connection's webhooks post bounces and complaints.
 * The URL carries a signed token naming the connection (ADR 0019).
 */
export class MailgunNotificationsUrl extends Schema.Class<MailgunNotificationsUrl>(
  "MailgunNotificationsUrl"
)({
  url: Schema.String,
}) {}
