import {
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  ProviderConnectionNotFound,
} from "@repo/domain";
import type { OrganizationId, ProviderConnectionId } from "@repo/domain";
import { DateTime, Duration, Effect, Option, Schema } from "effect";
import { Digest } from "effect/crypto";

import { DeliveryFeedback } from "../../delivery/delivery-feedback.ts";
import {
  ProcessProviderFeedback,
  ProcessProviderFeedbackJson,
} from "../../delivery/provider-feedback-job.ts";
import { CurrentOrganization } from "../../organizations/current-organization.ts";
import {
  recordIncomingProviderWebhook,
  recordRejectedIncomingProviderWebhook,
} from "../../outbound-webhooks/outbound-webhooks.ts";
import { Queue } from "../../queue/queue.ts";
import { InvalidToken, SignedTokens } from "../../security/signed-tokens.ts";
import { encodeUtf8 } from "../../shared/utf8.ts";
import { ProviderConnections } from "../provider-connections.ts";
import { buildMailgunNotificationsUrl } from "./mailgun-notifications-url.ts";
import { InvalidMailgunWebhook, MailgunProvider } from "./mailgun-provider.ts";

// WARNING: replay IDs are namespaced with `mailgun:` inside `sns_messages` so they can never collide with SES or other providers.
const MAILGUN_REPLAY_LIFETIME = Duration.hours(24);

interface MailgunNotificationsTarget {
  readonly organizationId: OrganizationId;
  readonly providerConnectionId: ProviderConnectionId;
}

const Target = Schema.Tuple([OrganizationIdSchema, ProviderConnectionIdSchema]);

const decodeTarget = Schema.decodeUnknownEffect(Target);

/**
 * Verifies a Mailgun notifications webhook token and decodes the Organization
 * and Provider Connection IDs it names. Fails with `InvalidToken` if invalid.
 */
export const verifyMailgunNotificationsToken = (token: string) =>
  Effect.gen(function* verifyTarget() {
    const tokens = yield* SignedTokens;
    const payload = yield* tokens.verify("mailgun-notifications", token);

    const [organizationId, providerConnectionId] = yield* decodeTarget(
      payload.split(".")
    ).pipe(Effect.mapError(() => new InvalidToken()));

    return {
      organizationId,
      providerConnectionId,
    } satisfies MailgunNotificationsTarget;
  });

/**
 * The URL a Mailgun Provider Connection's webhooks post bounces and complaints
 * to. Only exists for Mailgun connections; other providers fail with
 * `ProviderConnectionNotFound`.
 */
export const mailgunNotificationsUrl = (
  providerConnectionId: ProviderConnectionId
) =>
  Effect.gen(function* notificationsUrl() {
    const { id: organizationId } = yield* CurrentOrganization;
    const connections = yield* ProviderConnections;
    const connection = yield* connections.get(providerConnectionId);

    if (connection.provider !== "mailgun") {
      return yield* new ProviderConnectionNotFound();
    }

    return yield* buildMailgunNotificationsUrl(
      organizationId,
      providerConnectionId
    );
  });

const inOrganizationOf =
  (target: MailgunNotificationsTarget) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(CurrentOrganization, { id: target.organizationId })
    );

const MS_PER_SECOND = 1000;

const sha256Hex = (value: string) =>
  Effect.gen(function* computeSha256Hex() {
    const digest = yield* Digest.Digest;

    return yield* digest.digestHex(Digest.sha256, encodeUtf8(value));
  }).pipe(Effect.provide(Digest.layerWebCrypto), Effect.orDie);

const buildSignatureClaim = (
  timestamp: DateTime.Utc,
  token: string | undefined,
  expiresAt: DateTime.Utc
) => {
  if (token === undefined || token.length === 0) {
    return Effect.succeed(undefined);
  }

  const timestampSeconds = Math.floor(
    DateTime.toEpochMillis(timestamp) / MS_PER_SECOND
  );

  return sha256Hex(`${timestampSeconds}:${token}`).pipe(
    Effect.map((hash) => ({ expiresAt, id: `mailgun-sig:${hash}` }))
  );
};

/**
 * Handles one Mailgun webhook posted to a Mailgun Provider Connection's signed
 * notifications URL: verifies the connection still exists and has a sealed
 * HTTP webhook signing key, verifies Mailgun's HMAC-SHA256 signature and
 * timestamp window, claims the signature token to block swapped-payload
 * replays, deduplicates on `mailgun:<eventId>`, records bounces and
 * complaints through `DeliveryFeedback`, and alerts owners if a Campaign is
 * automatically paused.
 */
export const receiveMailgunNotification = (
  target: MailgunNotificationsTarget,
  body: string
) =>
  Effect.gen(function* receiveNotification() {
    // WARNING: Mailgun signs only `${timestamp}${token}` (not `event-data`), so every verified signature token is claimed synchronously before recording or enqueueing to block swapped-payload races and 15-minute replays.
    const connections = yield* ProviderConnections;
    const feedback = yield* DeliveryFeedback;
    const mailgun = yield* MailgunProvider;
    const queue = yield* Queue;
    const now = yield* DateTime.now;

    const loadWebhookKey =
      connections.withWebhookAuth === undefined
        ? connections
            .withCredentials(target.providerConnectionId)
            .pipe(
              Effect.map((opened) =>
                opened.provider === "mailgun"
                  ? Option.some(opened.credentials.httpSigningKey)
                  : Option.none()
              )
            )
        : connections
            .withWebhookAuth(target.providerConnectionId)
            .pipe(
              Effect.map((auth) =>
                auth.provider === "mailgun"
                  ? Option.some(auth.httpSigningKey)
                  : Option.none()
              )
            );

    const recordRejection = (detail: string) =>
      recordRejectedIncomingProviderWebhook({
        detail,
        httpStatus: 403,
        provider: "mailgun",
        providerConnectionId: target.providerConnectionId,
      }).pipe(inOrganizationOf(target));

    const keyOption = yield* loadWebhookKey.pipe(
      inOrganizationOf(target),
      Effect.catchTags({
        CredentialsUnreadable: () => {
          const error = new InvalidMailgunWebhook({
            detail:
              "Mailgun connection credentials could not be opened to verify webhook.",
          });

          return recordRejection(error.detail).pipe(
            Effect.andThen(Effect.fail(error))
          );
        },
        ProviderConnectionNotFound: () => Effect.fail(new InvalidToken()),
      })
    );

    if (Option.isNone(keyOption)) {
      return yield* new InvalidToken();
    }

    const httpSigningKey = keyOption.value;

    if (httpSigningKey === undefined) {
      const error = new InvalidMailgunWebhook({
        detail:
          "Mailgun connection has no HTTP webhook signing key configured.",
      });

      yield* recordRejection(error.detail);

      return yield* error;
    }

    const verified = yield* mailgun
      .verifyWebhook({
        body,
        httpSigningKey,
        now,
      })
      .pipe(
        Effect.catchTag("InvalidMailgunWebhook", (error) =>
          recordRejection(error.detail).pipe(Effect.andThen(Effect.fail(error)))
        )
      );

    const expiresAt = DateTime.addDuration(now, MAILGUN_REPLAY_LIFETIME);

    const signatureClaim = yield* buildSignatureClaim(
      verified.timestamp,
      verified.token,
      expiresAt
    );

    if (signatureClaim !== undefined) {
      const fresh = yield* feedback
        .claimMessage(signatureClaim)
        .pipe(inOrganizationOf(target));

      if (!fresh) {
        yield* Effect.logWarning(
          "Mailgun webhook signature token was already used; ignoring replay"
        );

        return;
      }
    }

    if (Option.isNone(verified.feedback)) {
      return;
    }

    const items = [
      {
        feedback: verified.feedback.value,
        message: { expiresAt, id: `mailgun:${verified.eventId}` },
      },
    ];

    const jobPayload = new ProcessProviderFeedback({
      items,
      organizationId: target.organizationId,
    });

    const releaseSignatureClaim =
      signatureClaim === undefined
        ? Effect.void
        : feedback
            .releaseMessage(signatureClaim.id)
            .pipe(inOrganizationOf(target), Effect.ignore);

    yield* Effect.gen(function* recordAndEnqueue() {
      const deliveryIdOpt = yield* recordIncomingProviderWebhook({
        detail: "Accepted 1 Mailgun feedback event.",
        eventCount: 1,
        httpStatus: 200,
        provider: "mailgun",
        providerConnectionId: target.providerConnectionId,
        retryPayload: Schema.encodeSync(ProcessProviderFeedbackJson)(
          jobPayload
        ),
        status: "accepted",
      }).pipe(inOrganizationOf(target));

      yield* queue.enqueue([
        Option.isSome(deliveryIdOpt)
          ? new ProcessProviderFeedback({
              items,
              organizationId: target.organizationId,
              providerWebhookDeliveryId: deliveryIdOpt.value,
            })
          : jobPayload,
      ]);
    }).pipe(Effect.onError(() => releaseSignatureClaim));
  });
