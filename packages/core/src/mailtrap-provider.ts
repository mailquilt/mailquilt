import type {
  MailtrapAccount,
  MailtrapAccountInspection,
  MailtrapStream,
  SendFailed,
  StoredMailtrapCredentials,
} from "@repo/domain";
import { Context } from "effect";
import type { Effect, Option, Redacted } from "effect";

import type { ProviderFeedback } from "./delivery-feedback.ts";
import type { InvalidMailtrapWebhook } from "./invalid-mailtrap-webhook.ts";
import type { Provider } from "./provider-port.ts";

/** Which Mailtrap stream and domain a Mailtrap Provider Connection sends through, and its credentials. */
export interface MailtrapSettings {
  readonly account: typeof MailtrapAccount.Type;
  readonly credentials: typeof StoredMailtrapCredentials.Type;
}

/** Input for pre-save Mailtrap API token inspection and domain discovery. */
export interface MailtrapInspectInput {
  readonly apiToken: Redacted.Redacted<string>;
  readonly stream: MailtrapStream;
}

/** Input for configuring Mailtrap bounce and complaint webhooks via REST API. */
export interface MailtrapConfigureWebhooksInput {
  readonly apiToken: Redacted.Redacted<string>;
  readonly domainId: number | null;
  readonly stream: MailtrapStream;
  readonly webhookUrl: string;
}

/** Output of Mailtrap automatic webhook configuration, including the returned signing secret if available. */
export interface MailtrapConfiguredWebhooks {
  readonly eventsConfigured: readonly string[];
  readonly reason: string | null;
  readonly webhookConfigured: boolean;
  readonly webhookSigningSecret: Redacted.Redacted<string> | null;
}

/** Input for verifying an inbound Mailtrap webhook request body against a connection's signing secret. */
export interface MailtrapVerifyWebhookInput {
  readonly rawBody: string;
  readonly signatureHeader: string;
  readonly signingSecret: Redacted.Redacted<string>;
}

/** One verified event inside a Mailtrap webhook batch with its replay ID and mapped delivery feedback (if any). */
export interface VerifiedMailtrapWebhookEvent {
  readonly eventId: string;
  readonly feedback: Option.Option<ProviderFeedback>;
}

/** Verified Mailtrap webhook payload containing zero or more mapped events. */
export interface VerifiedMailtrapWebhook {
  readonly events: readonly VerifiedMailtrapWebhookEvent[];
}

/**
 * Port: sends through Mailtrap's fixed Bulk or Transactional REST API,
 * inspects account sending domains and DKIM selectors, configures HMAC-signed
 * bounce and complaint webhooks, and verifies inbound Mailtrap webhook signatures.
 */
export class MailtrapProvider extends Context.Service<
  MailtrapProvider,
  Provider<MailtrapSettings> & {
    readonly inspect: (
      input: MailtrapInspectInput
    ) => Effect.Effect<typeof MailtrapAccountInspection.Type, SendFailed>;
    readonly configureWebhooks: (
      input: MailtrapConfigureWebhooksInput
    ) => Effect.Effect<MailtrapConfiguredWebhooks, SendFailed>;
    readonly verifyWebhook: (
      input: MailtrapVerifyWebhookInput
    ) => Effect.Effect<VerifiedMailtrapWebhook, InvalidMailtrapWebhook>;
  }
>()("@repo/core/MailtrapProvider") {}
