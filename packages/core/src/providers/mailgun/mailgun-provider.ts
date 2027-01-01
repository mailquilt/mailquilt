import type {
  DomainName,
  MailgunAccountInspection,
  MailgunCredentials,
  MailgunRegion,
  MailgunTarget,
  SendFailed,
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

const MailgunWebhookPayloadSchema = Schema.fromJsonString(
  Schema.Struct({
    "event-data": Schema.Struct({
      event: Schema.String,
      id: Schema.String,
      message: Schema.optionalKey(
        Schema.Struct({
          headers: Schema.optionalKey(
            Schema.Struct({
              "message-id": Schema.optionalKey(Schema.String),
            })
          ),
        })
      ),
      recipient: Schema.optionalKey(Schema.String),
      severity: Schema.optionalKey(Schema.String),
    }),
    signature: Schema.Struct({
      signature: Schema.String,
      timestamp: Schema.Union([Schema.String, Schema.Number]),
      token: Schema.String,
    }),
  })
);

const decodeMailgunWebhookPayload = Schema.decodeUnknownOption(
  MailgunWebhookPayloadSchema
);

const stripAngleBrackets = (value: string) =>
  value.trim().replaceAll(/^<|>$/gu, "");

const mapMailgunFeedback = (
  event: string,
  severity: string | undefined,
  rawMessageId: string | undefined,
  rawRecipient: string | undefined
) => {
  const providerMessageId =
    rawMessageId === undefined ? "" : stripAngleBrackets(rawMessageId);

  if (providerMessageId === "") {
    return Option.none<ProviderFeedback>();
  }

  const trimmedRecipient = rawRecipient?.trim() ?? "";

  const withRecipient = (kind: ProviderFeedback["kind"]) =>
    Option.some<ProviderFeedback>(
      trimmedRecipient === ""
        ? { kind, providerMessageId }
        : { expectedRecipient: trimmedRecipient, kind, providerMessageId }
    );

  if (event === "failed" && severity === "permanent") {
    return withRecipient("hard-bounce");
  }

  if (event === "failed" && severity === "temporary") {
    return withRecipient("soft-bounce");
  }

  if (event === "complained") {
    return withRecipient("complaint");
  }

  return Option.none<ProviderFeedback>();
};

/**
 * Decodes a Mailgun webhook JSON payload into its signature fields and mapped
 * delivery feedback event (including `expectedRecipient` when present).
 */
export const parseMailgunWebhookPayload = (rawBody: string) =>
  Effect.gen(function* parseMailgunPayload() {
    const decoded = decodeMailgunWebhookPayload(rawBody);

    if (Option.isNone(decoded)) {
      return yield* new InvalidMailgunWebhook({
        detail: "Mailgun webhook payload could not be decoded.",
      });
    }

    const { "event-data": eventData, signature } = decoded.value;

    return {
      eventId: eventData.id.trim(),
      feedback: mapMailgunFeedback(
        eventData.event,
        eventData.severity,
        eventData.message?.headers?.["message-id"],
        eventData.recipient
      ),
      signature,
    };
  });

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
    readonly pushSuppression?: (
      settings: MailgunSettings,
      input: PushProviderSuppressionInput
    ) => Effect.Effect<void, ProviderSuppressionSyncError>;
    readonly verifyWebhook: (
      input: MailgunVerifyWebhookInput
    ) => Effect.Effect<VerifiedMailgunWebhook, InvalidMailgunWebhook>;
  }
>()("@repo/core/MailgunProvider") {}
