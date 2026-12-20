import type {
  DomainName,
  MailgunAccount,
  MailgunAccountInspection,
  MailgunRegion,
  SendFailed,
  StoredMailgunCredentials,
} from "@repo/domain";
import { Context } from "effect";
import type { DateTime, Effect, Option, Redacted } from "effect";

import type { ProviderFeedback } from "./delivery-feedback.ts";
import type { InvalidMailgunWebhook } from "./invalid-mailgun-webhook.ts";
import type { Provider } from "./provider-port.ts";

/** Which Mailgun account a Mailgun Provider Connection sends through, and its credentials. */
export interface MailgunSettings {
  readonly account: typeof MailgunAccount.Type;
  readonly credentials: typeof StoredMailgunCredentials.Type;
}

/** Input for pre-save Mailgun API key inspection and domain discovery. */
export interface MailgunInspectInput {
  readonly apiKey: Redacted.Redacted<string>;
  readonly domain?: typeof DomainName.Type | undefined;
  readonly region: MailgunRegion;
}

/** Input for configuring Mailgun bounce and complaint webhooks via REST API. */
export interface MailgunConfigureWebhooksInput {
  readonly apiKey: Redacted.Redacted<string>;
  readonly domain: typeof DomainName.Type;
  readonly region: MailgunRegion;
  readonly webhookUrl: string;
}

/** Output of Mailgun automatic webhook configuration, including the fetched signing key if available. */
export interface MailgunConfiguredWebhooks {
  readonly eventsConfigured: readonly string[];
  readonly httpSigningKey: Redacted.Redacted<string> | null;
  readonly reason: string | null;
  readonly webhookConfigured: boolean;
}

/** Input for verifying an inbound Mailgun webhook request body against a connection's signing key. */
export interface MailgunVerifyWebhookInput {
  readonly body: string;
  readonly httpSigningKey: Redacted.Redacted<string>;
  readonly now: DateTime.Utc;
}

/** A verified Mailgun webhook event with its replay ID, timestamp, and mapped delivery feedback (if any). */
export interface VerifiedMailgunWebhook {
  readonly eventId: string;
  readonly feedback: Option.Option<ProviderFeedback>;
  readonly timestamp: DateTime.Utc;
}

/**
 * Port: sends through Mailgun's fixed regional REST API, inspects account
 * domains and DKIM selectors, configures HMAC-signed bounce and complaint
 * webhooks, and verifies inbound Mailgun webhook signatures.
 */
export class MailgunProvider extends Context.Service<
  MailgunProvider,
  Provider<MailgunSettings> & {
    readonly inspect: (
      input: MailgunInspectInput
    ) => Effect.Effect<typeof MailgunAccountInspection.Type, SendFailed>;
    readonly configureWebhooks: (
      input: MailgunConfigureWebhooksInput
    ) => Effect.Effect<MailgunConfiguredWebhooks, SendFailed>;
    readonly verifyWebhook: (
      input: MailgunVerifyWebhookInput
    ) => Effect.Effect<VerifiedMailgunWebhook, InvalidMailgunWebhook>;
  }
>()("@repo/core/MailgunProvider") {}
