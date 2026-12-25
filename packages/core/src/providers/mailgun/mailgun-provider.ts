import type {
  DomainName,
  MailgunAccountInspection,
  MailgunCredentials,
  MailgunRegion,
  MailgunTarget,
  SendFailed,
} from "@repo/domain";
import { Context, Data } from "effect";
import type { DateTime, Effect, Option, Redacted } from "effect";

import type { ProviderFeedback } from "../../delivery/delivery-feedback.ts";
import type { Provider } from "../provider-port.ts";

/**
 * A request that isn't a valid Mailgun webhook signed with this connection's
 * HTTP webhook signing key: malformed JSON, missing or expired timestamp, or
 * mismatched HMAC-SHA256 signature. `detail` says which, for the log.
 */
export class InvalidMailgunWebhook extends Data.TaggedError(
  "InvalidMailgunWebhook"
)<{
  readonly detail: string;
}> {}

/** Which Mailgun target a send uses, and its API key. */
export interface MailgunSettings {
  readonly account: typeof MailgunTarget.Type;
  readonly credentials: typeof MailgunCredentials.Type;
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

/** A verified Mailgun webhook event with its replay ID, timestamp, signature token, and mapped delivery feedback (if any). */
export interface VerifiedMailgunWebhook {
  readonly eventId: string;
  readonly feedback: Option.Option<ProviderFeedback>;
  readonly timestamp: DateTime.Utc;
  readonly token?: string;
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
