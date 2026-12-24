import type { MailgunAccountInspection, SendFailed } from "@repo/domain";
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

import type { ProviderFeedback } from "../../delivery/delivery-feedback.ts";
import { encodeUtf8 } from "../../shared/utf8.ts";
import type { OutgoingEmail } from "../provider-port.ts";
import type { SendDeferred } from "../send-deferred.ts";
import { InvalidMailgunWebhook } from "./invalid-mailgun-webhook.ts";
import { MailgunProvider } from "./mailgun-provider.ts";
import type {
  MailgunConfiguredWebhooks,
  MailgunConfigureWebhooksInput,
  MailgunInspectInput,
  MailgunSettings,
  MailgunVerifyWebhookInput,
  VerifiedMailgunWebhook,
} from "./mailgun-provider.ts";

/** One email the recording Mailgun Provider was asked to send, with the settings it was given, and when by the `Clock`. */
export interface RecordedMailgunSend {
  readonly settings: MailgunSettings;
  readonly email: OutgoingEmail;
  readonly at: DateTime.Utc;
}

/** One webhook setup call the recording Mailgun Provider received. */
export interface RecordedMailgunWebhookSetup {
  readonly domain: string;
  readonly region: "us" | "eu";
  readonly webhookUrl: string;
}

/** Default HTTP webhook signing key returned by the recording Mailgun Provider during auto-setup. */
export const RECORDING_MAILGUN_SIGNING_KEY = "test-sign-aaaa";

const DEFAULT_MAILGUN_INSPECTION: typeof MailgunAccountInspection.Type = {
  canConfigureWebhooks: true,
  canListDomains: true,
  domains: [],
  provider: "mailgun",
  region: "us",
};

const DEFAULT_WEBHOOK_SETUP: MailgunConfiguredWebhooks = {
  eventsConfigured: ["permanent_fail", "temporary_fail", "complained"],
  httpSigningKey: Redacted.make(RECORDING_MAILGUN_SIGNING_KEY),
  reason: null,
  webhookConfigured: true,
};

const TIMESTAMP_PATTERN = /^\d+$/u;

const HEX_64_PATTERN = /^[0-9a-f]{64}$/iu;

const MAX_WEBHOOK_SKEW_SECONDS = 900;

const MS_PER_SECOND = 1000;

const MailgunWebhookBodySchema = Schema.fromJsonString(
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
      severity: Schema.optionalKey(Schema.String),
    }),
    signature: Schema.Struct({
      signature: Schema.String,
      timestamp: Schema.Union([Schema.String, Schema.Number]),
      token: Schema.String,
    }),
  })
);

const decodeMailgunWebhookBody = Schema.decodeUnknownOption(
  MailgunWebhookBodySchema
);

const stripAngleBrackets = (value: string) =>
  value.trim().replaceAll(/^<|>$/gu, "");

const mapFeedbackEvent = (
  event: string,
  severity: string | undefined,
  rawMessageId: string | undefined
) => {
  const providerMessageId =
    rawMessageId === undefined ? "" : stripAngleBrackets(rawMessageId);

  if (providerMessageId === "") {
    return Option.none<ProviderFeedback>();
  }

  if (event === "failed" && severity === "permanent") {
    return Option.some<ProviderFeedback>({
      kind: "hard-bounce",
      providerMessageId,
    });
  }

  if (event === "failed" && severity === "temporary") {
    return Option.some<ProviderFeedback>({
      kind: "soft-bounce",
      providerMessageId,
    });
  }

  if (event === "complained") {
    return Option.some<ProviderFeedback>({
      kind: "complaint",
      providerMessageId,
    });
  }

  return Option.none<ProviderFeedback>();
};

const verifyWebhookWithWebCrypto = (
  mac: Mac.Mac["Service"],
  input: MailgunVerifyWebhookInput
) =>
  Effect.gen(function* verifyMailgunBody() {
    const decoded = decodeMailgunWebhookBody(input.body);

    if (Option.isNone(decoded)) {
      return yield* new InvalidMailgunWebhook({
        detail: "Mailgun webhook payload could not be decoded.",
      });
    }

    const { "event-data": eventData, signature } = decoded.value;
    const timestampText = String(signature.timestamp).trim();

    if (!TIMESTAMP_PATTERN.test(timestampText)) {
      return yield* new InvalidMailgunWebhook({
        detail: "Mailgun webhook timestamp is not an integer.",
      });
    }

    const timestampSeconds = Number(timestampText);

    if (!Number.isSafeInteger(timestampSeconds)) {
      return yield* new InvalidMailgunWebhook({
        detail: "Mailgun webhook timestamp is out of range.",
      });
    }

    const nowSeconds = Math.floor(
      DateTime.toEpochMillis(input.now) / MS_PER_SECOND
    );

    if (Math.abs(nowSeconds - timestampSeconds) > MAX_WEBHOOK_SKEW_SECONDS) {
      return yield* new InvalidMailgunWebhook({
        detail:
          "Mailgun webhook timestamp is outside the allowed 15-minute window.",
      });
    }

    const providedHex = signature.signature.trim();

    if (signature.token.length === 0 || !HEX_64_PATTERN.test(providedHex)) {
      return yield* new InvalidMailgunWebhook({
        detail: "Mailgun webhook signature format is invalid.",
      });
    }

    const tagBytes = Hex.decode(providedHex.toLowerCase());

    if (Result.isFailure(tagBytes)) {
      return yield* new InvalidMailgunWebhook({
        detail: "Mailgun webhook signature hex could not be decoded.",
      });
    }

    const key = yield* Mac.key(
      Mac.hmacSha256,
      encodeUtf8(Redacted.value(input.httpSigningKey))
    ).pipe(Effect.orDie);

    const valid = yield* mac
      .verify(
        key,
        tagBytes.success,
        encodeUtf8(`${timestampText}${signature.token}`)
      )
      .pipe(Effect.orDie);

    if (!valid) {
      return yield* new InvalidMailgunWebhook({
        detail: "Mailgun webhook signature did not match.",
      });
    }

    const eventId = eventData.id.trim();

    if (eventId.length === 0) {
      return yield* new InvalidMailgunWebhook({
        detail: "Mailgun webhook event-data.id is missing.",
      });
    }

    return {
      eventId,
      feedback: mapFeedbackEvent(
        eventData.event,
        eventData.severity,
        eventData.message?.headers?.["message-id"]
      ),
      timestamp: DateTime.makeUnsafe(timestampSeconds * MS_PER_SECOND),
    } satisfies VerifiedMailgunWebhook;
  });

/**
 * What the recording Mailgun Provider was asked to send, how to control its
 * next send/inspect/webhook-setup result, and recorded webhook setup calls.
 */
export class MailgunOutbox extends Context.Service<
  MailgunOutbox,
  {
    readonly sent: Effect.Effect<readonly RecordedMailgunSend[]>;
    readonly webhookSetups: Effect.Effect<
      readonly RecordedMailgunWebhookSetup[]
    >;
    readonly failNextSend: (
      error: SendFailed | SendDeferred
    ) => Effect.Effect<void>;
    readonly failNextInspect: (error: SendFailed) => Effect.Effect<void>;
    readonly failNextConfigureWebhooks: (
      error: SendFailed
    ) => Effect.Effect<void>;
    readonly setInspection: (
      inspection: typeof MailgunAccountInspection.Type
    ) => Effect.Effect<void>;
    readonly setWebhookSetupResult: (
      result: MailgunConfiguredWebhooks
    ) => Effect.Effect<void>;
  }
>()("@repo/core/testing/MailgunOutbox") {}

/**
 * A Mailgun Provider that sends nothing: it records each email and webhook
 * setup call in an outbox tests can read, and verifies inbound Mailgun
 * webhook payloads with real HMAC-SHA256 signatures.
 */
export const RecordingMailgunProviderLive = Layer.effectContext(
  Effect.gen(function* recordingMailgunProvider() {
    const mac = yield* Mac.Mac;
    const sent: RecordedMailgunSend[] = [];
    const webhookSetups: RecordedMailgunWebhookSetup[] = [];

    const nextFailure = yield* Ref.make(
      Option.none<SendFailed | SendDeferred>()
    );

    const nextInspectFailure = yield* Ref.make(Option.none<SendFailed>());

    const nextConfigureFailure = yield* Ref.make(Option.none<SendFailed>());

    const inspection = yield* Ref.make<typeof MailgunAccountInspection.Type>(
      DEFAULT_MAILGUN_INSPECTION
    );

    const webhookSetupResult = yield* Ref.make<MailgunConfiguredWebhooks>(
      DEFAULT_WEBHOOK_SETUP
    );

    return Context.make(MailgunProvider, {
      configureWebhooks: (input: MailgunConfigureWebhooksInput) =>
        Effect.gen(function* configureMailgunWebhooks() {
          webhookSetups.push({
            domain: input.domain,
            region: input.region,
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
      inspect: (input: MailgunInspectInput) =>
        Effect.gen(function* inspectMailgun() {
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
            region: input.region,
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

          return { messageId: `mailgun-${count}@${settings.account.domain}` };
        }),
      verifyWebhook: (input) => verifyWebhookWithWebCrypto(mac, input),
    }).pipe(
      Context.add(MailgunOutbox, {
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
