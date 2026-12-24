import type {
  SendFailed,
  SendGridAccountInspection,
  SendGridCredentials,
} from "@repo/domain";
import { Context, Data } from "effect";
import type { DateTime, Effect, Redacted } from "effect";

import type { ProviderFeedback } from "../../delivery/delivery-feedback.ts";
import type { Provider } from "../provider-port.ts";

/**
 * A request that isn't a valid SendGrid Event Webhook signed with this
 * connection's ECDSA P-256 verification key: malformed JSON, missing or
 * expired timestamp, or mismatched ECDSA-SHA256 signature. `detail` says
 * which, for the log.
 */
export class InvalidSendGridWebhook extends Data.TaggedError(
  "InvalidSendGridWebhook"
)<{
  readonly detail: string;
}> {}

/** Credentials for sending through SendGrid Email API v3. */
export interface SendGridSettings {
  readonly credentials: typeof SendGridCredentials.Type;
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
