import { normalizeSendGridWebhookPublicKey } from "@repo/domain";
import type { SendFailed, SendGridAccountInspection } from "@repo/domain";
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
import { KeyFormat, SecureRandom, Signature } from "effect/crypto";
import { Base64 } from "effect/encoding";

import type { ProviderFeedback } from "../../delivery/delivery-feedback.ts";
import { decodeUtf8, encodeUtf8 } from "../../shared/utf8.ts";
import type { OutgoingEmail } from "../provider-port.ts";
import type { SendDeferred } from "../send-deferred.ts";
import { InvalidSendGridWebhook } from "./invalid-sendgrid-webhook.ts";
import { SendGridProvider } from "./sendgrid-provider.ts";
import type {
  SendGridConfiguredWebhooks,
  SendGridConfigureWebhooksInput,
  SendGridInspectInput,
  SendGridSettings,
  SendGridVerifyWebhookInput,
  VerifiedSendGridWebhook,
  VerifiedSendGridWebhookItem,
} from "./sendgrid-provider.ts";

/** One email the recording SendGrid Provider was asked to send, with the settings it was given, and when by the `Clock`. */
export interface RecordedSendGridSend {
  readonly at: DateTime.Utc;
  readonly email: OutgoingEmail;
  readonly settings: SendGridSettings;
}

/** One webhook setup call the recording SendGrid Provider received. */
export interface RecordedSendGridWebhookSetup {
  readonly existingWebhookId: string | null;
  readonly webhookUrl: string;
}

/** Default webhook ID returned by the recording SendGrid Provider during auto-setup. */
export const RECORDING_SENDGRID_WEBHOOK_ID = "sg_wh_recording_1";

const DEFAULT_SENDGRID_INSPECTION: typeof SendGridAccountInspection.Type = {
  canConfigureWebhooks: true,
  canListDomains: true,
  canSend: true,
  domains: [],
  provider: "sendgrid",
};

const TIMESTAMP_PATTERN = /^\d+$/u;

const MAX_WEBHOOK_SKEW_SECONDS = 900;

const MS_PER_SECOND = 1000;

const P256_COMPONENT_BYTES = 32;

const ASN1_SEQUENCE_TAG = 0x30;

const ASN1_INTEGER_TAG = 0x02;

const HIGH_BIT_MASK = 0x80;

const SendGridEventItemSchema = Schema.Struct({
  event: Schema.optionalKey(Schema.String),
  sg_event_id: Schema.optionalKey(Schema.String),
  sg_message_id: Schema.optionalKey(Schema.String),
  status: Schema.optionalKey(Schema.String),
  type: Schema.optionalKey(Schema.String),
});

const SendGridEventBatchSchema = Schema.fromJsonString(
  Schema.Array(SendGridEventItemSchema)
);

const decodeSendGridEventBatch = Schema.decodeUnknownOption(
  SendGridEventBatchSchema
);

const concatBytes = (first: Uint8Array, second: Uint8Array) => {
  const combined = new Uint8Array(first.length + second.length);
  combined.set(first, 0);
  combined.set(second, first.length);

  return combined;
};

const copyIntegerToP256Component = (
  source: Uint8Array,
  target: Uint8Array,
  offset: number
) => {
  if (source.length === 0) {
    return false;
  }

  let start = 0;

  while (
    start < source.length - 1 &&
    source[start] === 0 &&
    source.length - start > P256_COMPONENT_BYTES
  ) {
    start += 1;
  }

  const trimmedLength = source.length - start;

  if (trimmedLength > P256_COMPONENT_BYTES) {
    return false;
  }

  target.set(
    source.subarray(start),
    offset + P256_COMPONENT_BYTES - trimmedLength
  );

  return true;
};

const derSignatureToP1363 = (der: Uint8Array) => {
  if (der.length < 8 || der[0] !== ASN1_SEQUENCE_TAG) {
    return null;
  }

  const [, seqLen] = der;

  if (seqLen === undefined || seqLen >= HIGH_BIT_MASK) {
    return null;
  }

  if (der.length !== 2 + seqLen) {
    return null;
  }

  let offset = 2;

  if (der[offset] !== ASN1_INTEGER_TAG) {
    return null;
  }

  const rLen = der[offset + 1];

  if (rLen === undefined || offset + 2 + rLen > der.length) {
    return null;
  }

  const rBytes = der.subarray(offset + 2, offset + 2 + rLen);
  offset += 2 + rLen;

  if (der[offset] !== ASN1_INTEGER_TAG) {
    return null;
  }

  const sLen = der[offset + 1];

  if (sLen === undefined || offset + 2 + sLen !== der.length) {
    return null;
  }

  const sBytes = der.subarray(offset + 2, offset + 2 + sLen);
  const raw = new Uint8Array(P256_COMPONENT_BYTES * 2);

  if (
    !copyIntegerToP256Component(rBytes, raw, 0) ||
    !copyIntegerToP256Component(sBytes, raw, P256_COMPONENT_BYTES)
  ) {
    return null;
  }

  return raw;
};

const encodeDerInteger = (component: Uint8Array) => {
  let start = 0;

  while (start < component.length - 1 && component[start] === 0) {
    start += 1;
  }

  const trimmed = component.subarray(start);
  const needsLeadingZero = (trimmed[0] ?? 0) >= HIGH_BIT_MASK;
  const payloadLength = trimmed.length + (needsLeadingZero ? 1 : 0);
  const encoded = new Uint8Array(2 + payloadLength);
  encoded[0] = ASN1_INTEGER_TAG;
  encoded[1] = payloadLength;
  encoded.set(trimmed, needsLeadingZero ? 3 : 2);

  return encoded;
};

const p1363SignatureToDer = (raw: Uint8Array) => {
  const r = encodeDerInteger(raw.subarray(0, P256_COMPONENT_BYTES));
  const s = encodeDerInteger(raw.subarray(P256_COMPONENT_BYTES));
  const body = concatBytes(r, s);
  const der = new Uint8Array(2 + body.length);
  der[0] = ASN1_SEQUENCE_TAG;
  der[1] = body.length;
  der.set(body, 2);

  return der;
};

const mapSendGridEvent = (item: typeof SendGridEventItemSchema.Type) => {
  const eventId = item.sg_event_id?.trim() ?? "";
  const rawMessageId = item.sg_message_id?.trim() ?? "";
  const providerMessageId = rawMessageId.split(".")[0]?.trim() ?? "";

  if (eventId.length === 0 || providerMessageId.length === 0) {
    return Option.none<VerifiedSendGridWebhookItem>();
  }

  const event = item.event?.trim().toLowerCase();

  let kind: ProviderFeedback["kind"] | undefined;

  if (event === "spamreport") {
    kind = "complaint";
  } else if (event === "dropped") {
    kind = "hard-bounce";
  } else if (event === "bounce") {
    const bounceType = item.type?.trim().toLowerCase();
    const status = item.status?.trim() ?? "";

    kind =
      bounceType === "blocked" || status.startsWith("4")
        ? "soft-bounce"
        : "hard-bounce";
  } else if (event === "deferred") {
    kind = "soft-bounce";
  }

  if (kind === undefined) {
    return Option.none<VerifiedSendGridWebhookItem>();
  }

  return Option.some<VerifiedSendGridWebhookItem>({
    eventId,
    feedback: { kind, providerMessageId },
  });
};

const verifyWebhookWithEffectCrypto = (
  signature: Signature.Signature["Service"],
  input: SendGridVerifyWebhookInput
) =>
  Effect.gen(function* verifySendGridBatch() {
    const timestampText = input.timestampHeader.trim();

    if (!TIMESTAMP_PATTERN.test(timestampText)) {
      return yield* new InvalidSendGridWebhook({
        detail: "SendGrid webhook timestamp header is missing or invalid.",
      });
    }

    const timestampSeconds = Number(timestampText);

    if (!Number.isSafeInteger(timestampSeconds)) {
      return yield* new InvalidSendGridWebhook({
        detail: "SendGrid webhook timestamp is out of range.",
      });
    }

    const nowSeconds = Math.floor(
      DateTime.toEpochMillis(input.now) / MS_PER_SECOND
    );

    if (Math.abs(nowSeconds - timestampSeconds) > MAX_WEBHOOK_SKEW_SECONDS) {
      return yield* new InvalidSendGridWebhook({
        detail:
          "SendGrid webhook timestamp is outside the allowed 15-minute window.",
      });
    }

    const signatureBase64 = input.signatureHeader.trim();

    if (signatureBase64.length === 0) {
      return yield* new InvalidSendGridWebhook({
        detail: "SendGrid webhook signature header is missing.",
      });
    }

    const normalizedPublicKey = normalizeSendGridWebhookPublicKey(
      Redacted.value(input.publicKeyBase64)
    );

    const decodedKey = Base64.decode(normalizedPublicKey);
    const decodedSignature = Base64.decode(signatureBase64);

    if (Result.isFailure(decodedKey) || Result.isFailure(decodedSignature)) {
      return yield* new InvalidSendGridWebhook({
        detail: "SendGrid webhook key or signature is not valid base64.",
      });
    }

    const rawSignature = derSignatureToP1363(decodedSignature.success);

    if (rawSignature === null) {
      return yield* new InvalidSendGridWebhook({
        detail: "SendGrid webhook signature is not a valid DER ECDSA value.",
      });
    }

    const payloadBytes = concatBytes(
      encodeUtf8(timestampText),
      input.rawBodyBytes
    );

    const publicKey = yield* KeyFormat.decodePublic(
      KeyFormat.spki,
      Signature.ecdsaP256,
      decodedKey.success
    ).pipe(
      Effect.mapError(
        () =>
          new InvalidSendGridWebhook({
            detail: "SendGrid webhook ECDSA public key could not be decoded.",
          })
      )
    );

    const valid = yield* signature
      .verify(publicKey, rawSignature, payloadBytes)
      .pipe(
        Effect.mapError(
          () =>
            new InvalidSendGridWebhook({
              detail: "SendGrid webhook ECDSA verification failed.",
            })
        )
      );

    if (!valid) {
      return yield* new InvalidSendGridWebhook({
        detail: "SendGrid webhook ECDSA signature did not match.",
      });
    }

    const decoded = decodeSendGridEventBatch(decodeUtf8(input.rawBodyBytes));

    if (Option.isNone(decoded)) {
      return yield* new InvalidSendGridWebhook({
        detail: "SendGrid webhook payload is not a valid JSON event array.",
      });
    }

    const items: VerifiedSendGridWebhookItem[] = [];

    for (const entry of decoded.value) {
      const mapped = mapSendGridEvent(entry);

      if (Option.isSome(mapped)) {
        items.push(mapped.value);
      }
    }

    return {
      items,
      timestamp: DateTime.makeUnsafe(timestampSeconds * MS_PER_SECOND),
    } satisfies VerifiedSendGridWebhook;
  });

/**
 * What the recording SendGrid Provider was asked to send, how to control its
 * next send/inspect/webhook-setup result, recorded webhook setup calls, and
 * helpers to sign test webhooks with its runtime-generated ECDSA P-256 keypair.
 */
export class SendGridOutbox extends Context.Service<
  SendGridOutbox,
  {
    readonly sent: Effect.Effect<readonly RecordedSendGridSend[]>;
    readonly webhookSetups: Effect.Effect<
      readonly RecordedSendGridWebhookSetup[]
    >;
    readonly defaultPublicKeyBase64: string;
    readonly signWebhook: (
      timestampHeader: string,
      rawBodyBytes: Uint8Array
    ) => Effect.Effect<string>;
    readonly failNextSend: (
      error: SendFailed | SendDeferred
    ) => Effect.Effect<void>;
    readonly failNextInspect: (error: SendFailed) => Effect.Effect<void>;
    readonly failNextConfigureWebhooks: (
      error: SendFailed
    ) => Effect.Effect<void>;
    readonly setInspection: (
      inspection: typeof SendGridAccountInspection.Type
    ) => Effect.Effect<void>;
    readonly setWebhookSetupResult: (
      result: SendGridConfiguredWebhooks
    ) => Effect.Effect<void>;
  }
>()("@repo/core/testing/SendGridOutbox") {}

/**
 * A SendGrid Provider that sends nothing: it records each email and webhook
 * setup call in an outbox tests can read, generates an ephemeral ECDSA P-256
 * keypair at runtime for automatic webhook setup, and verifies inbound
 * SendGrid Event Webhooks with real ECDSA-SHA256 P-256 signatures.
 */
export const RecordingSendGridProviderLive = Layer.effectContext(
  Effect.gen(function* recordingSendGridProvider() {
    const signature = yield* Signature.Signature;

    const keyPair = yield* signature
      .generateKeyPair(Signature.ecdsaP256)
      .pipe(Effect.orDie);

    const spkiBytes = yield* KeyFormat.encode(
      KeyFormat.spki,
      keyPair.publicKey
    ).pipe(Effect.orDie);

    const defaultPublicKeyBase64 = Base64.encode(spkiBytes);

    const defaultWebhookSetup: SendGridConfiguredWebhooks = {
      reason: null,
      webhookConfigured: true,
      webhookId: RECORDING_SENDGRID_WEBHOOK_ID,
      webhookPublicKey: Redacted.make(defaultPublicKeyBase64),
    };

    const sent: RecordedSendGridSend[] = [];
    const webhookSetups: RecordedSendGridWebhookSetup[] = [];

    const nextFailure = yield* Ref.make(
      Option.none<SendFailed | SendDeferred>()
    );

    const nextInspectFailure = yield* Ref.make(Option.none<SendFailed>());

    const nextConfigureFailure = yield* Ref.make(Option.none<SendFailed>());

    const inspection = yield* Ref.make<typeof SendGridAccountInspection.Type>(
      DEFAULT_SENDGRID_INSPECTION
    );

    const webhookSetupResult =
      yield* Ref.make<SendGridConfiguredWebhooks>(defaultWebhookSetup);

    const signWebhook = (timestampHeader: string, rawBodyBytes: Uint8Array) =>
      Effect.gen(function* signTestBatch() {
        const data = concatBytes(encodeUtf8(timestampHeader), rawBodyBytes);

        const rawSig = yield* signature
          .sign(keyPair.privateKey, data)
          .pipe(Effect.orDie);

        return Base64.encode(p1363SignatureToDer(rawSig));
      });

    return Context.make(SendGridProvider, {
      configureWebhooks: (input: SendGridConfigureWebhooksInput) =>
        Effect.gen(function* configureSendGridWebhooks() {
          webhookSetups.push({
            existingWebhookId: input.existingWebhookId,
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
      inspect: (_input: SendGridInspectInput) =>
        Effect.gen(function* inspectSendGrid() {
          const failure = yield* Ref.getAndSet(
            nextInspectFailure,
            Option.none()
          );

          if (Option.isSome(failure)) {
            return yield* failure.value;
          }

          return yield* Ref.get(inspection);
        }),
      send: (settings, email) =>
        Effect.gen(function* send() {
          const failure = yield* Ref.getAndSet(nextFailure, Option.none());

          if (Option.isSome(failure)) {
            return yield* failure.value;
          }

          const at = yield* DateTime.now;
          const count = sent.push({ at, email, settings });

          return { messageId: `sg_msg_${count}` };
        }),
      verifyWebhook: (input) => verifyWebhookWithEffectCrypto(signature, input),
    }).pipe(
      Context.add(SendGridOutbox, {
        defaultPublicKeyBase64,
        failNextConfigureWebhooks: (error) =>
          Ref.set(nextConfigureFailure, Option.some(error)),
        failNextInspect: (error) =>
          Ref.set(nextInspectFailure, Option.some(error)),
        failNextSend: (error) => Ref.set(nextFailure, Option.some(error)),
        sent: Effect.sync(() => [...sent]),
        setInspection: (value) => Ref.set(inspection, value),
        setWebhookSetupResult: (value) => Ref.set(webhookSetupResult, value),
        signWebhook,
        webhookSetups: Effect.sync(() => [...webhookSetups]),
      })
    );
  })
).pipe(
  Layer.provide(Signature.layerWebCrypto),
  Layer.provide(SecureRandom.layerWebCrypto)
);
