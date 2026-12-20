import type {
  SendFailed,
  SendGridAccount,
  SendGridAccountInspection,
  StoredSendGridCredentials,
} from "@repo/domain";
import { Context } from "effect";
import type { DateTime, Effect, Redacted } from "effect";

import type { ProviderFeedback } from "./delivery-feedback.ts";
import type { InvalidSendGridWebhook } from "./invalid-sendgrid-webhook.ts";
import type { Provider } from "./provider-port.ts";

/** Which SendGrid account a SendGrid Provider Connection sends through, and its credentials. */
export interface SendGridSettings {
  readonly account: typeof SendGridAccount.Type;
  readonly credentials: typeof StoredSendGridCredentials.Type;
}

/** Input for pre-save SendGrid API key scope inspection and authenticated domain discovery. */
export interface SendGridInspectInput {
  readonly apiKey: Redacted.Redacted<string>;
}

/** Input for configuring a dedicated ECDSA-signed SendGrid Event Webhook via REST API. */
export interface SendGridConfigureWebhooksInput {
  readonly apiKey: Redacted.Redacted<string>;
  readonly existingWebhookId: string | null;
  readonly webhookUrl: string;
}

/** Output of SendGrid automatic Event Webhook setup, including the ECDSA public key when enabled. */
export interface SendGridConfiguredWebhooks {
  readonly reason: string | null;
  readonly webhookConfigured: boolean;
  readonly webhookId: string | null;
  readonly webhookPublicKey: Redacted.Redacted<string> | null;
}

/** Input for verifying an inbound SendGrid Event Webhook raw byte payload with ECDSA P-256. */
export interface SendGridVerifyWebhookInput {
  readonly now: DateTime.Utc;
  readonly publicKeyBase64: Redacted.Redacted<string>;
  readonly rawBodyBytes: Uint8Array;
  readonly signatureHeader: string;
  readonly timestampHeader: string;
}

/** One mapped bounce or complaint event inside a verified SendGrid Event Webhook batch. */
export interface VerifiedSendGridWebhookItem {
  readonly eventId: string;
  readonly feedback: ProviderFeedback;
}

/** A verified SendGrid Event Webhook batch with its header timestamp and mapped delivery feedback items. */
export interface VerifiedSendGridWebhook {
  readonly items: readonly VerifiedSendGridWebhookItem[];
  readonly timestamp: DateTime.Utc;
}

/**
 * Port: sends through SendGrid's fixed Email API v3 (`api.sendgrid.com`),
 * inspects API key scopes and authenticated domains, configures a dedicated
 * ECDSA-signed Event Webhook, and verifies inbound Event Webhook signatures.
 */
export class SendGridProvider extends Context.Service<
  SendGridProvider,
  Provider<SendGridSettings> & {
    readonly inspect: (
      input: SendGridInspectInput
    ) => Effect.Effect<typeof SendGridAccountInspection.Type, SendFailed>;
    readonly configureWebhooks: (
      input: SendGridConfigureWebhooksInput
    ) => Effect.Effect<SendGridConfiguredWebhooks, SendFailed>;
    readonly verifyWebhook: (
      input: SendGridVerifyWebhookInput
    ) => Effect.Effect<VerifiedSendGridWebhook, InvalidSendGridWebhook>;
  }
>()("@repo/core/SendGridProvider") {}
