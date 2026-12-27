import {
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  ProviderConnectionNotFound,
} from "@repo/domain";
import type { OrganizationId, ProviderConnectionId } from "@repo/domain";
import { DateTime, Duration, Effect, Option, Schema } from "effect";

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
import { ProviderConnections } from "../provider-connections.ts";
import { buildSendGridNotificationsUrl } from "./sendgrid-notifications-url.ts";
import {
  InvalidSendGridWebhook,
  SendGridProvider,
} from "./sendgrid-provider.ts";

// WARNING: replay IDs are namespaced with `sendgrid:` inside `sns_messages` so they can never collide with SES or other providers.
const SENDGRID_REPLAY_LIFETIME = Duration.hours(24);

interface SendGridNotificationsTarget {
  readonly organizationId: OrganizationId;
  readonly providerConnectionId: ProviderConnectionId;
}

const Target = Schema.Tuple([OrganizationIdSchema, ProviderConnectionIdSchema]);

const decodeTarget = Schema.decodeUnknownEffect(Target);

/**
 * Verifies a SendGrid notifications webhook token and decodes the Organization
 * and Provider Connection IDs it names. Fails with `InvalidToken` if invalid.
 */
export const verifySendGridNotificationsToken = (token: string) =>
  Effect.gen(function* verifyTarget() {
    const tokens = yield* SignedTokens;
    const payload = yield* tokens.verify("sendgrid-notifications", token);

    const [organizationId, providerConnectionId] = yield* decodeTarget(
      payload.split(".")
    ).pipe(Effect.mapError(() => new InvalidToken()));

    return {
      organizationId,
      providerConnectionId,
    } satisfies SendGridNotificationsTarget;
  });

/**
 * The URL a SendGrid Provider Connection's Event Webhook posts bounces and
 * complaints to. Only exists for SendGrid connections; other providers fail
 * with `ProviderConnectionNotFound`.
 */
export const sendGridNotificationsUrl = (
  providerConnectionId: ProviderConnectionId
) =>
  Effect.gen(function* notificationsUrl() {
    const { id: organizationId } = yield* CurrentOrganization;
    const connections = yield* ProviderConnections;
    const connection = yield* connections.get(providerConnectionId);

    if (connection.provider !== "sendgrid") {
      return yield* new ProviderConnectionNotFound();
    }

    return yield* buildSendGridNotificationsUrl(
      organizationId,
      providerConnectionId
    );
  });

const inOrganizationOf =
  (target: SendGridNotificationsTarget) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(CurrentOrganization, { id: target.organizationId })
    );

/**
 * Handles one SendGrid Event Webhook batch posted to a SendGrid Provider
 * Connection's signed notifications URL: verifies the connection still exists
 * and has a sealed ECDSA public key, verifies SendGrid's ECDSA-SHA256
 * signature and ±15 minute timestamp window over the exact raw request bytes,
 * deduplicates each event on `sendgrid:<sg_event_id>`, records bounces and
 * complaints through `DeliveryFeedback`, and alerts owners if a Campaign is
 * automatically paused.
 */
export const receiveSendGridNotification = (
  target: SendGridNotificationsTarget,
  input: {
    readonly rawBodyBytes: Uint8Array;
    readonly signatureHeader: string;
    readonly timestampHeader: string;
  }
) =>
  Effect.gen(function* receiveNotification() {
    const connections = yield* ProviderConnections;
    const sendgrid = yield* SendGridProvider;
    const queue = yield* Queue;
    const now = yield* DateTime.now;

    const loadWebhookKey =
      connections.withWebhookAuth === undefined
        ? connections
            .withCredentials(target.providerConnectionId)
            .pipe(
              Effect.map((opened) =>
                opened.provider === "sendgrid"
                  ? Option.some(opened.credentials.webhookPublicKey)
                  : Option.none()
              )
            )
        : connections
            .withWebhookAuth(target.providerConnectionId)
            .pipe(
              Effect.map((auth) =>
                auth.provider === "sendgrid"
                  ? Option.some(auth.webhookPublicKey)
                  : Option.none()
              )
            );

    const recordRejection = (detail: string) =>
      recordRejectedIncomingProviderWebhook({
        detail,
        httpStatus: 403,
        provider: "sendgrid",
        providerConnectionId: target.providerConnectionId,
      }).pipe(inOrganizationOf(target));

    const keyOption = yield* loadWebhookKey.pipe(
      inOrganizationOf(target),
      Effect.catchTags({
        CredentialsUnreadable: () => {
          const error = new InvalidSendGridWebhook({
            detail:
              "SendGrid connection credentials could not be opened to verify webhook.",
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

    const webhookPublicKey = keyOption.value;

    if (webhookPublicKey === undefined) {
      const error = new InvalidSendGridWebhook({
        detail:
          "SendGrid connection has no Event Webhook verification key configured.",
      });

      yield* recordRejection(error.detail);

      return yield* error;
    }

    const verified = yield* sendgrid
      .verifyWebhook({
        now,
        publicKeyBase64: webhookPublicKey,
        rawBodyBytes: input.rawBodyBytes,
        signatureHeader: input.signatureHeader,
        timestampHeader: input.timestampHeader,
      })
      .pipe(
        Effect.catchTag("InvalidSendGridWebhook", (error) =>
          recordRejection(error.detail).pipe(Effect.andThen(Effect.fail(error)))
        )
      );

    if (verified.items.length === 0) {
      return;
    }

    const expiresAt = DateTime.addDuration(now, SENDGRID_REPLAY_LIFETIME);

    const items = verified.items.map((item) => ({
      feedback: item.feedback,
      message: { expiresAt, id: `sendgrid:${item.eventId}` },
    }));

    const jobPayload = new ProcessProviderFeedback({
      items,
      organizationId: target.organizationId,
    });

    const deliveryIdOpt = yield* recordIncomingProviderWebhook({
      detail: `Accepted ${items.length} SendGrid feedback ${items.length === 1 ? "event" : "events"}.`,
      eventCount: items.length,
      httpStatus: 200,
      provider: "sendgrid",
      providerConnectionId: target.providerConnectionId,
      retryPayload: Schema.encodeSync(ProcessProviderFeedbackJson)(jobPayload),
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
  });
