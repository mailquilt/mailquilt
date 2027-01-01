import type {
  SendFailed,
  SendGridAccountInspection,
  SendGridCredentials,
} from "@repo/domain";
import { Context, Data, Effect, Option, Schema } from "effect";
import type { DateTime, Redacted } from "effect";

import type { ProviderFeedback } from "../../delivery/delivery-feedback.ts";
import type { Provider } from "../provider-port.ts";
import type {
  ProviderSuppressionSyncError,
  PushProviderSuppressionInput,
} from "../suppression-sync.ts";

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

const SendGridWebhookItemSchema = Schema.Struct({
  email: Schema.optionalKey(Schema.String),
  event: Schema.optionalKey(Schema.String),
  reason: Schema.optionalKey(Schema.String),
  sg_event_id: Schema.optionalKey(Schema.String),
  sg_message_id: Schema.optionalKey(Schema.String),
  status: Schema.optionalKey(Schema.String),
  type: Schema.optionalKey(Schema.String),
});

const SendGridWebhookPayloadSchema = Schema.fromJsonString(
  Schema.Array(SendGridWebhookItemSchema)
);

const decodeSendGridWebhookPayload = Schema.decodeUnknownOption(
  SendGridWebhookPayloadSchema
);

const normalizeSendGridMessageId = (value: string) =>
  value.trim().split(".")[0]?.trim() ?? "";

const classifySendGridDroppedKind = (reason: string | undefined) => {
  const normalized = reason?.trim().toLowerCase() ?? "";

  if (normalized.includes("spam report")) {
    return "complaint" as const satisfies ProviderFeedback["kind"];
  }

  if (
    normalized.includes("unsubscrib") ||
    normalized.includes("maximum credits") ||
    normalized.includes("credits exceeded")
  ) {
    return;
  }

  return "hard-bounce" as const satisfies ProviderFeedback["kind"];
};

const mapSendGridEventItem = (item: typeof SendGridWebhookItemSchema.Type) => {
  const eventId = item.sg_event_id?.trim() ?? "";
  const rawMessageId = item.sg_message_id ?? "";
  const providerMessageId = normalizeSendGridMessageId(rawMessageId);

  if (eventId.length === 0 || providerMessageId.length === 0) {
    return Option.none<VerifiedSendGridWebhookItem>();
  }

  const event = item.event?.trim().toLowerCase();

  let kind: ProviderFeedback["kind"] | undefined;

  if (event === "spamreport") {
    kind = "complaint";
  } else if (event === "dropped") {
    kind = classifySendGridDroppedKind(item.reason);
  } else if (event === "bounce") {
    const bounceType = item.type?.trim().toLowerCase();
    const status = item.status?.trim() ?? "";

    kind =
      bounceType === "blocked" || status.startsWith("4")
        ? "soft-bounce"
        : "hard-bounce";
  }

  if (kind === undefined) {
    return Option.none<VerifiedSendGridWebhookItem>();
  }

  const trimmedEmail = item.email?.trim() ?? "";

  return Option.some<VerifiedSendGridWebhookItem>({
    eventId,
    feedback:
      trimmedEmail === ""
        ? { kind, providerMessageId }
        : { expectedRecipient: trimmedEmail, kind, providerMessageId },
  });
};

/**
 * Decodes an authenticated SendGrid Event Webhook JSON array into mapped
 * delivery feedback items (including `expectedRecipient` and drop reason
 * classification).
 */
export const parseSendGridWebhookPayload = (rawBody: string) =>
  Effect.gen(function* parseSendGridPayload() {
    const decoded = decodeSendGridWebhookPayload(rawBody);

    if (Option.isNone(decoded)) {
      return yield* new InvalidSendGridWebhook({
        detail: "SendGrid webhook payload is not a valid JSON event array.",
      });
    }

    const items: VerifiedSendGridWebhookItem[] = [];

    for (const entry of decoded.value) {
      const mapped = mapSendGridEventItem(entry);

      if (Option.isSome(mapped)) {
        items.push(mapped.value);
      }
    }

    return items;
  });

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
    readonly pushSuppression?: (
      settings: SendGridSettings,
      input: PushProviderSuppressionInput
    ) => Effect.Effect<void, ProviderSuppressionSyncError>;
    readonly verifyWebhook: (
      input: SendGridVerifyWebhookInput
    ) => Effect.Effect<VerifiedSendGridWebhook, InvalidSendGridWebhook>;
  }
>()("@repo/core/SendGridProvider") {}
