import type {
  MailtrapAccountInspection,
  MailtrapStream,
  SendFailed,
} from "@repo/domain";
import {
  Context,
  DateTime,
  Effect,
  Layer,
  Option,
  Redacted,
  Ref,
  Result,
  Schema,
} from "effect";
import { Mac, SecureRandom } from "effect/crypto";
import { Hex } from "effect/encoding";

import type { ProviderFeedback } from "./delivery-feedback.ts";
import { InvalidMailtrapWebhook } from "./invalid-mailtrap-webhook.ts";
import { MailtrapProvider } from "./mailtrap-provider.ts";
import type {
  MailtrapConfiguredWebhooks,
  MailtrapConfigureWebhooksInput,
  MailtrapInspectInput,
  MailtrapSettings,
  MailtrapVerifyWebhookInput,
  VerifiedMailtrapWebhook,
  VerifiedMailtrapWebhookEvent,
} from "./mailtrap-provider.ts";
import type { OutgoingEmail } from "./provider-port.ts";
import type { SendDeferred } from "./send-deferred.ts";
import { encodeUtf8 } from "./utf8.ts";

/** One email the recording Mailtrap Provider was asked to send, with the settings it was given, and when by the `Clock`. */
export interface RecordedMailtrapSend {
  readonly settings: MailtrapSettings;
  readonly email: OutgoingEmail;
  readonly at: DateTime.Utc;
}

/** One webhook setup call the recording Mailtrap Provider received. */
export interface RecordedMailtrapWebhookSetup {
  readonly domainId: number | null;
  readonly stream: MailtrapStream;
  readonly webhookUrl: string;
}

/** Default webhook signing secret returned by the recording Mailtrap Provider during auto-setup. */
export const RECORDING_MAILTRAP_SIGNING_SECRET = "test-sign-aaaa";

const DEFAULT_MAILTRAP_INSPECTION: typeof MailtrapAccountInspection.Type = {
  accountId: 1001,
  canConfigureWebhooks: true,
  canListDomains: true,
  domains: [],
  provider: "mailtrap",
  stream: "bulk",
};

const DEFAULT_WEBHOOK_SETUP: MailtrapConfiguredWebhooks = {
  eventsConfigured: ["bounce", "soft_bounce", "spam_complaint"],
  reason: null,
  webhookConfigured: true,
  webhookSigningSecret: Redacted.make(RECORDING_MAILTRAP_SIGNING_SECRET),
};

const SHA256_PREFIX = /^sha256=/iu;

const HEX_64_PATTERN = /^[0-9a-f]{64}$/iu;

const MailtrapWebhookEventSchema = Schema.Struct({
  event: Schema.optionalKey(Schema.String),
  event_id: Schema.optionalKey(Schema.String),
  message_id: Schema.optionalKey(Schema.String),
});

const MailtrapWebhookBodySchema = Schema.fromJsonString(
  Schema.Struct({
    events: Schema.Array(MailtrapWebhookEventSchema),
  })
);

const decodeMailtrapWebhookBody = Schema.decodeUnknownOption(
  MailtrapWebhookBodySchema
);

const mapFeedbackEvent = (
  event: string | undefined,
  rawMessageId: string | undefined
) => {
  const providerMessageId = rawMessageId?.trim() ?? "";

  if (providerMessageId === "" || event === undefined) {
    return Option.none<ProviderFeedback>();
  }

  const normalized = event.trim().toLowerCase();

  if (normalized === "bounce") {
    return Option.some<ProviderFeedback>({
      kind: "hard-bounce",
      providerMessageId,
    });
  }

  if (normalized === "soft_bounce") {
    return Option.some<ProviderFeedback>({
      kind: "soft-bounce",
      providerMessageId,
    });
  }

  if (normalized === "spam" || normalized === "spam_complaint") {
    return Option.some<ProviderFeedback>({
      kind: "complaint",
      providerMessageId,
    });
  }

  return Option.none<ProviderFeedback>();
};

const verifyWebhookWithWebCrypto = (
  mac: Mac.Mac["Service"],
  input: MailtrapVerifyWebhookInput
) =>
  Effect.gen(function* verifyMailtrapBody() {
    const providedHex = input.signatureHeader
      .trim()
      .replace(SHA256_PREFIX, "")
      .trim();

    if (!HEX_64_PATTERN.test(providedHex)) {
      return yield* new InvalidMailtrapWebhook({
        detail: "Mailtrap webhook signature header is missing or malformed.",
      });
    }

    const tagBytes = Hex.decode(providedHex.toLowerCase());

    if (Result.isFailure(tagBytes)) {
      return yield* new InvalidMailtrapWebhook({
        detail: "Mailtrap webhook signature hex could not be decoded.",
      });
    }

    const key = yield* Mac.key(
      Mac.hmacSha256,
      encodeUtf8(Redacted.value(input.signingSecret))
    ).pipe(Effect.orDie);

    const valid = yield* mac
      .verify(key, tagBytes.success, encodeUtf8(input.rawBody))
      .pipe(Effect.orDie);

    if (!valid) {
      return yield* new InvalidMailtrapWebhook({
        detail: "Mailtrap webhook signature did not match.",
      });
    }

    const decoded = decodeMailtrapWebhookBody(input.rawBody);

    if (Option.isNone(decoded)) {
      return yield* new InvalidMailtrapWebhook({
        detail: "Mailtrap webhook payload could not be decoded.",
      });
    }

    const events: VerifiedMailtrapWebhookEvent[] = [];

    for (const item of decoded.value.events) {
      const eventId = item.event_id?.trim() ?? "";

      if (eventId.length === 0) {
        continue;
      }

      events.push({
        eventId,
        feedback: mapFeedbackEvent(item.event, item.message_id),
      });
    }

    return { events } satisfies VerifiedMailtrapWebhook;
  });

/**
 * What the recording Mailtrap Provider was asked to send, how to control its
 * next send/inspect/webhook-setup result, and recorded webhook setup calls.
 */
export class MailtrapOutbox extends Context.Service<
  MailtrapOutbox,
  {
    readonly sent: Effect.Effect<readonly RecordedMailtrapSend[]>;
    readonly webhookSetups: Effect.Effect<
      readonly RecordedMailtrapWebhookSetup[]
    >;
    readonly failNextSend: (
      error: SendFailed | SendDeferred
    ) => Effect.Effect<void>;
    readonly failNextInspect: (error: SendFailed) => Effect.Effect<void>;
    readonly failNextConfigureWebhooks: (
      error: SendFailed
    ) => Effect.Effect<void>;
    readonly setInspection: (
      inspection: typeof MailtrapAccountInspection.Type
    ) => Effect.Effect<void>;
    readonly setWebhookSetupResult: (
      result: MailtrapConfiguredWebhooks
    ) => Effect.Effect<void>;
  }
>()("@repo/core/testing/MailtrapOutbox") {}

/**
 * A Mailtrap Provider that sends nothing: it records each email and webhook
 * setup call in an outbox tests can read, and verifies inbound Mailtrap
 * webhook payloads with real HMAC-SHA256 signatures.
 */
export const RecordingMailtrapProviderLive = Layer.effectContext(
  Effect.gen(function* recordingMailtrapProvider() {
    const mac = yield* Mac.Mac;
    const sent: RecordedMailtrapSend[] = [];
    const webhookSetups: RecordedMailtrapWebhookSetup[] = [];

    const nextFailure = yield* Ref.make(
      Option.none<SendFailed | SendDeferred>()
    );

    const nextInspectFailure = yield* Ref.make(Option.none<SendFailed>());

    const nextConfigureFailure = yield* Ref.make(Option.none<SendFailed>());

    const inspection = yield* Ref.make<typeof MailtrapAccountInspection.Type>(
      DEFAULT_MAILTRAP_INSPECTION
    );

    const webhookSetupResult = yield* Ref.make<MailtrapConfiguredWebhooks>(
      DEFAULT_WEBHOOK_SETUP
    );

    return Context.make(MailtrapProvider, {
      configureWebhooks: (input: MailtrapConfigureWebhooksInput) =>
        Effect.gen(function* configureMailtrapWebhooks() {
          webhookSetups.push({
            domainId: input.domainId,
            stream: input.stream,
            webhookUrl: input.webhookUrl,
          });

          const failure = yield* Ref.getAndSet(
            nextConfigureFailure,
            Option.none()
          );

          if (Option.isSome(failure)) {
            return yield* failure.value;
          }

          return yield* Ref.get(webhookSetupResult);
        }),
      inspect: (input: MailtrapInspectInput) =>
        Effect.gen(function* inspectMailtrap() {
          const failure = yield* Ref.getAndSet(
            nextInspectFailure,
            Option.none()
          );

          if (Option.isSome(failure)) {
            return yield* failure.value;
          }

          const current = yield* Ref.get(inspection);

          return {
            ...current,
            stream: input.stream,
          };
        }),
      send: (settings, email) =>
        Effect.gen(function* send() {
          const failure = yield* Ref.getAndSet(nextFailure, Option.none());

          if (Option.isSome(failure)) {
            return yield* failure.value;
          }

          const at = yield* DateTime.now;
          const count = sent.push({ at, email, settings });

          return { messageId: `mailtrap-${settings.account.stream}-${count}` };
        }),
      verifyWebhook: (input) => verifyWebhookWithWebCrypto(mac, input),
    }).pipe(
      Context.add(MailtrapOutbox, {
        failNextConfigureWebhooks: (error) =>
          Ref.set(nextConfigureFailure, Option.some(error)),
        failNextInspect: (error) =>
          Ref.set(nextInspectFailure, Option.some(error)),
        failNextSend: (error) => Ref.set(nextFailure, Option.some(error)),
        sent: Effect.sync(() => [...sent]),
        setInspection: (value) => Ref.set(inspection, value),
        setWebhookSetupResult: (value) => Ref.set(webhookSetupResult, value),
        webhookSetups: Effect.sync(() => [...webhookSetups]),
      })
    );
  })
).pipe(
  Layer.provide(Mac.layerWebCrypto),
  Layer.provide(SecureRandom.layerWebCrypto)
);
