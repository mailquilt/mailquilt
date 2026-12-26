import type { LettermintAccountInspection } from "@repo/domain";
import { SendFailed } from "@repo/domain";
import {
  Clock,
  Context,
  DateTime,
  Effect,
  Layer,
  Option,
  Redacted,
  Ref,
  Result,
} from "effect";
import { Mac, SecureRandom } from "effect/crypto";
import { Hex } from "effect/encoding";

import { encodeUtf8 } from "../../shared/utf8.ts";
import type { OutgoingEmail } from "../provider-port.ts";
import type { SendDeferred } from "../send-errors.ts";
import {
  InvalidLettermintWebhook,
  LETTERMINT_WEBHOOK_TOLERANCE_SECONDS,
  LettermintProvider,
  parseLettermintSignatureHeader,
  parseLettermintWebhookPayload,
  resolveLettermintRoute,
} from "./lettermint-provider.ts";
import type {
  LettermintSettings,
  LettermintVerifyWebhookInput,
} from "./lettermint-provider.ts";

/** One email the recording Lettermint Provider was asked to send, with settings, resolved route, and timestamp. */
export interface RecordedLettermintSend {
  readonly at: DateTime.Utc;
  readonly email: OutgoingEmail;
  readonly route: string;
  readonly settings: LettermintSettings;
}

const DEFAULT_LETTERMINT_INSPECTION: typeof LettermintAccountInspection.Type = {
  canListDomains: true,
  canListRoutes: true,
  domains: [
    {
      dkimSelectors: ["lm1", "lm2"],
      dns: { dkim: true, dmarc: true, spf: true },
      domain: "eu.example.com",
      returnPath: "lm.eu.example.com",
      state: "verified",
      verified: true,
    },
  ],
  hasBroadcastRoute: true,
  hasSandboxRoute: false,
  provider: "lettermint",
  routes: [
    {
      id: "default",
      isDefault: true,
      name: "Transactional",
      routeType: "transactional",
    },
    {
      id: "broadcast",
      isDefault: false,
      name: "Broadcasts",
      routeType: "broadcast",
    },
  ],
};

const MS_PER_SECOND = 1000;

const verifyWebhookWithWebCrypto = (
  mac: Mac.Mac["Service"],
  input: LettermintVerifyWebhookInput
) =>
  Effect.gen(function* verifyLettermintBody() {
    const secret = Redacted.value(input.expectedSecret);

    if (secret.length === 0) {
      return yield* new InvalidLettermintWebhook({
        detail: "Lettermint webhook signing secret is missing.",
      });
    }

    const parsed = parseLettermintSignatureHeader(input.signatureHeader);

    if (Option.isNone(parsed)) {
      return yield* new InvalidLettermintWebhook({
        detail: "Lettermint webhook signature header is missing or malformed.",
      });
    }

    const nowSeconds = Math.floor(
      (yield* Clock.currentTimeMillis) / MS_PER_SECOND
    );

    const ageSeconds = Math.abs(nowSeconds - parsed.value.timestamp);

    if (ageSeconds > LETTERMINT_WEBHOOK_TOLERANCE_SECONDS) {
      return yield* new InvalidLettermintWebhook({
        detail: "Lettermint webhook timestamp is outside the 5-minute window.",
      });
    }

    const signedPayload = encodeUtf8(
      `${parsed.value.timestampRaw}.${input.rawBody}`
    );

    const key = yield* Mac.key(Mac.hmacSha256, encodeUtf8(secret)).pipe(
      Effect.orDie
    );

    let matched = false;

    for (const candidateHex of parsed.value.signatures) {
      const candidateBytes = Hex.decode(candidateHex);

      if (Result.isFailure(candidateBytes)) {
        continue;
      }

      const valid = yield* mac
        .verify(key, candidateBytes.success, signedPayload)
        .pipe(Effect.orDie);

      if (valid) {
        matched = true;
        break;
      }
    }

    if (!matched) {
      return yield* new InvalidLettermintWebhook({
        detail: "Lettermint webhook signature did not match.",
      });
    }

    return yield* parseLettermintWebhookPayload(input.rawBody);
  });

/**
 * What the recording Lettermint Provider was asked to send, and how to control
 * its next send or inspection result in tests.
 */
export class LettermintOutbox extends Context.Service<
  LettermintOutbox,
  {
    readonly sent: Effect.Effect<readonly RecordedLettermintSend[]>;
    readonly failNextSend: (
      error: SendFailed | SendDeferred
    ) => Effect.Effect<void>;
    readonly failNextInspect: (error: SendFailed) => Effect.Effect<void>;
    readonly setInspection: (
      inspection: typeof LettermintAccountInspection.Type
    ) => Effect.Effect<void>;
  }
>()("@repo/core/testing/LettermintOutbox") {}

/**
 * A Lettermint Provider that sends nothing: it enforces Broadcast vs.
 * Transactional route selection, records every email in an outbox tests can
 * read, and verifies inbound `X-Lettermint-Signature` webhooks using
 * HMAC-SHA256 and `Clock.currentTimeMillis`.
 */
export const RecordingLettermintProviderLive = Layer.effectContext(
  Effect.gen(function* recordingLettermintProvider() {
    const mac = yield* Mac.Mac;
    const sent: RecordedLettermintSend[] = [];

    const nextFailure = yield* Ref.make(
      Option.none<SendFailed | SendDeferred>()
    );

    const nextInspectFailure = yield* Ref.make(Option.none<SendFailed>());

    const inspection = yield* Ref.make<typeof LettermintAccountInspection.Type>(
      DEFAULT_LETTERMINT_INSPECTION
    );

    return Context.make(LettermintProvider, {
      inspect: () =>
        Effect.gen(function* inspectLettermint() {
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

          const route = resolveLettermintRoute(settings.account, email.stream);

          if (route === null) {
            return yield* new SendFailed({
              detail:
                "This Lettermint connection has no Broadcast route configured for marketing Campaigns and Automations. Add a Broadcast route in Provider Connection settings.",
              reason: "rejected",
            });
          }

          const at = yield* DateTime.now;
          const count = sent.push({ at, email, route, settings });

          return { messageId: `lettermint-msg-${count}` };
        }),
      verifyWebhook: (input) => verifyWebhookWithWebCrypto(mac, input),
    }).pipe(
      Context.add(LettermintOutbox, {
        failNextInspect: (error) =>
          Ref.set(nextInspectFailure, Option.some(error)),
        failNextSend: (error) => Ref.set(nextFailure, Option.some(error)),
        sent: Effect.sync(() => [...sent]),
        setInspection: (value) => Ref.set(inspection, value),
      })
    );
  })
).pipe(
  Layer.provide(Mac.layerWebCrypto),
  Layer.provide(SecureRandom.layerWebCrypto)
);
