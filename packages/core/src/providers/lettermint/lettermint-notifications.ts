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
import { buildLettermintNotificationsUrl } from "./lettermint-notifications-url.ts";
import {
  InvalidLettermintWebhook,
  LettermintProvider,
} from "./lettermint-provider.ts";

// WARNING: replay IDs are namespaced with `lettermint:` inside `sns_messages` so they can never collide with SES, Postmark, or other providers.
const LETTERMINT_REPLAY_LIFETIME = Duration.hours(24);

interface LettermintNotificationsTarget {
  readonly organizationId: OrganizationId;
  readonly providerConnectionId: ProviderConnectionId;
}

const Target = Schema.Tuple([OrganizationIdSchema, ProviderConnectionIdSchema]);

const decodeTarget = Schema.decodeUnknownEffect(Target);

/**
 * Verifies a Lettermint notifications webhook token and decodes the
 * Organization and Provider Connection IDs it names. Fails with `InvalidToken`
 * if invalid.
 */
export const verifyLettermintNotificationsToken = (token: string) =>
  Effect.gen(function* verifyTarget() {
    const tokens = yield* SignedTokens;
    const payload = yield* tokens.verify("lettermint-notifications", token);

    const [organizationId, providerConnectionId] = yield* decodeTarget(
      payload.split(".")
    ).pipe(Effect.mapError(() => new InvalidToken()));

    return {
      organizationId,
      providerConnectionId,
    } satisfies LettermintNotificationsTarget;
  });

/**
 * The URL a Lettermint Provider Connection's webhooks post bounces and spam
 * complaints to. Only exists for Lettermint connections; other providers fail
 * with `ProviderConnectionNotFound`.
 */
export const lettermintNotificationsUrl = (
  providerConnectionId: ProviderConnectionId
) =>
  Effect.gen(function* notificationsUrl() {
    const { id: organizationId } = yield* CurrentOrganization;
    const connections = yield* ProviderConnections;
    const connection = yield* connections.get(providerConnectionId);

    if (connection.provider !== "lettermint") {
      return yield* new ProviderConnectionNotFound();
    }

    return yield* buildLettermintNotificationsUrl(
      organizationId,
      providerConnectionId
    );
  });

const inOrganizationOf =
  (target: LettermintNotificationsTarget) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(CurrentOrganization, { id: target.organizationId })
    );

/**
 * Handles one Lettermint webhook posted to a Lettermint Provider Connection's
 * signed notifications URL: verifies the connection still exists and has a
 * sealed signing secret, verifies `X-Lettermint-Signature` (HMAC-SHA256 over
 * `${timestamp}.${rawBody}` within ±5 minutes), and enqueues mapped bounce and
 * complaint feedback onto Mailquilt's durable `webhook-feedback` queue
 * (ADR 0032).
 */
export const receiveLettermintNotification = (
  target: LettermintNotificationsTarget,
  rawBody: string,
  signatureHeader: string | undefined
) =>
  Effect.gen(function* receiveNotification() {
    const connections = yield* ProviderConnections;
    const lettermint = yield* LettermintProvider;
    const queue = yield* Queue;
    const now = yield* DateTime.now;

    const loadWebhookKey =
      connections.withWebhookAuth === undefined
        ? connections
            .withCredentials(target.providerConnectionId)
            .pipe(
              Effect.map((opened) =>
                opened.provider === "lettermint"
                  ? Option.some(opened.credentials.webhookSecret)
                  : Option.none()
              )
            )
        : connections
            .withWebhookAuth(target.providerConnectionId)
            .pipe(
              Effect.map((auth) =>
                auth.provider === "lettermint"
                  ? Option.some(auth.webhookSecret)
                  : Option.none()
              )
            );

    const recordRejection = (detail: string) =>
      recordRejectedIncomingProviderWebhook({
        detail,
        httpStatus: 401,
        provider: "lettermint",
        providerConnectionId: target.providerConnectionId,
      }).pipe(inOrganizationOf(target));

    const keyOption = yield* loadWebhookKey.pipe(
      inOrganizationOf(target),
      Effect.catchTags({
        CredentialsUnreadable: () => {
          const error = new InvalidLettermintWebhook({
            detail:
              "Lettermint connection credentials could not be opened to verify webhook.",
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

    const webhookSecret = keyOption.value;

    if (webhookSecret === undefined) {
      const error = new InvalidLettermintWebhook({
        detail: "Lettermint connection has no webhook signing secret saved.",
      });

      yield* recordRejection(error.detail);

      return yield* error;
    }

    const verified = yield* lettermint
      .verifyWebhook({
        expectedSecret: webhookSecret,
        rawBody,
        signatureHeader,
      })
      .pipe(
        Effect.catchTag("InvalidLettermintWebhook", (error) =>
          recordRejection(error.detail).pipe(Effect.andThen(Effect.fail(error)))
        )
      );

    if (Option.isSome(verified.feedback)) {
      const expiresAt = DateTime.addDuration(now, LETTERMINT_REPLAY_LIFETIME);

      const jobPayload = new ProcessProviderFeedback({
        items: [
          {
            feedback: verified.feedback.value,
            message: { expiresAt, id: verified.eventId },
          },
        ],
        organizationId: target.organizationId,
      });

      const deliveryIdOpt = yield* recordIncomingProviderWebhook({
        detail: "Accepted 1 Lettermint feedback event.",
        eventCount: 1,
        httpStatus: 200,
        provider: "lettermint",
        providerConnectionId: target.providerConnectionId,
        retryPayload: Schema.encodeSync(ProcessProviderFeedbackJson)(
          jobPayload
        ),
        status: "accepted",
      }).pipe(inOrganizationOf(target));

      yield* queue.enqueue([
        Option.isSome(deliveryIdOpt)
          ? new ProcessProviderFeedback({
              items: jobPayload.items,
              organizationId: target.organizationId,
              providerWebhookDeliveryId: deliveryIdOpt.value,
            })
          : jobPayload,
      ]);
    }
  });
