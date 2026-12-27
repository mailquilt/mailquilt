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
import { buildPostmarkNotificationsUrl } from "./postmark-notifications-url.ts";
import {
  InvalidPostmarkWebhook,
  PostmarkProvider,
} from "./postmark-provider.ts";

// WARNING: replay IDs are namespaced with `postmark:` inside `sns_messages` so they can never collide with SES or other providers.
const POSTMARK_REPLAY_LIFETIME = Duration.hours(24);

interface PostmarkNotificationsTarget {
  readonly organizationId: OrganizationId;
  readonly providerConnectionId: ProviderConnectionId;
}

const Target = Schema.Tuple([OrganizationIdSchema, ProviderConnectionIdSchema]);

const decodeTarget = Schema.decodeUnknownEffect(Target);

/**
 * Verifies a Postmark notifications webhook token and decodes the Organization
 * and Provider Connection IDs it names. Fails with `InvalidToken` if invalid.
 */
export const verifyPostmarkNotificationsToken = (token: string) =>
  Effect.gen(function* verifyTarget() {
    const tokens = yield* SignedTokens;
    const payload = yield* tokens.verify("postmark-notifications", token);

    const [organizationId, providerConnectionId] = yield* decodeTarget(
      payload.split(".")
    ).pipe(Effect.mapError(() => new InvalidToken()));

    return {
      organizationId,
      providerConnectionId,
    } satisfies PostmarkNotificationsTarget;
  });

/**
 * The URL a Postmark Provider Connection's webhooks post bounces and spam
 * complaints to. Only exists for Postmark connections; other providers fail
 * with `ProviderConnectionNotFound`.
 */
export const postmarkNotificationsUrl = (
  providerConnectionId: ProviderConnectionId
) =>
  Effect.gen(function* notificationsUrl() {
    const { id: organizationId } = yield* CurrentOrganization;
    const connections = yield* ProviderConnections;
    const connection = yield* connections.get(providerConnectionId);

    if (connection.provider !== "postmark") {
      return yield* new ProviderConnectionNotFound();
    }

    return yield* buildPostmarkNotificationsUrl(
      organizationId,
      providerConnectionId
    );
  });

const inOrganizationOf =
  (target: PostmarkNotificationsTarget) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(CurrentOrganization, { id: target.organizationId })
    );

/**
 * Handles one Postmark webhook posted to a Postmark Provider Connection's
 * signed notifications URL: verifies the connection still exists and has a
 * sealed webhook secret, verifies `X-Mailquilt-Webhook-Secret` in constant
 * time, deduplicates on `postmark:<ID>`, records bounces and spam complaints
 * through `DeliveryFeedback`, and alerts owners if a Campaign is automatically
 * paused.
 */
export const receivePostmarkNotification = (
  target: PostmarkNotificationsTarget,
  rawBody: string,
  secretHeader: string | undefined
) =>
  Effect.gen(function* receiveNotification() {
    const connections = yield* ProviderConnections;
    const postmark = yield* PostmarkProvider;
    const queue = yield* Queue;
    const now = yield* DateTime.now;

    const loadWebhookKey =
      connections.withWebhookAuth === undefined
        ? connections
            .withCredentials(target.providerConnectionId)
            .pipe(
              Effect.map((opened) =>
                opened.provider === "postmark"
                  ? Option.some(opened.credentials.webhookSecret)
                  : Option.none()
              )
            )
        : connections
            .withWebhookAuth(target.providerConnectionId)
            .pipe(
              Effect.map((auth) =>
                auth.provider === "postmark"
                  ? Option.some(auth.webhookSecret)
                  : Option.none()
              )
            );

    const recordRejection = (detail: string) =>
      recordRejectedIncomingProviderWebhook({
        detail,
        httpStatus: 403,
        provider: "postmark",
        providerConnectionId: target.providerConnectionId,
      }).pipe(inOrganizationOf(target));

    const keyOption = yield* loadWebhookKey.pipe(
      inOrganizationOf(target),
      Effect.catchTags({
        CredentialsUnreadable: () => {
          const error = new InvalidPostmarkWebhook({
            detail:
              "Postmark connection credentials could not be opened to verify webhook.",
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
      const error = new InvalidPostmarkWebhook({
        detail: "Postmark connection has no webhook secret configured.",
      });

      yield* recordRejection(error.detail);

      return yield* error;
    }

    const verified = yield* postmark
      .verifyWebhook({
        expectedSecret: webhookSecret,
        rawBody,
        secretHeader,
      })
      .pipe(
        Effect.catchTag("InvalidPostmarkWebhook", (error) =>
          recordRejection(error.detail).pipe(Effect.andThen(Effect.fail(error)))
        )
      );

    const expiresAt = DateTime.addDuration(now, POSTMARK_REPLAY_LIFETIME);

    if (Option.isSome(verified.feedback)) {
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
        detail: "Accepted 1 Postmark feedback event.",
        eventCount: 1,
        httpStatus: 200,
        provider: "postmark",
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

      return;
    }

    if (Option.isSome(verified.unsubscribe)) {
      const unsubscribeEntry = {
        message: { expiresAt, id: verified.eventId },
        unsubscribe: verified.unsubscribe.value,
      };

      const jobPayload = new ProcessProviderFeedback({
        items: [],
        organizationId: target.organizationId,
        unsubscribe: unsubscribeEntry,
      });

      const deliveryIdOpt = yield* recordIncomingProviderWebhook({
        detail: "Accepted Postmark unsubscribe feedback.",
        eventCount: 1,
        httpStatus: 200,
        provider: "postmark",
        providerConnectionId: target.providerConnectionId,
        retryPayload: Schema.encodeSync(ProcessProviderFeedbackJson)(
          jobPayload
        ),
        status: "accepted",
      }).pipe(inOrganizationOf(target));

      yield* queue.enqueue([
        Option.isSome(deliveryIdOpt)
          ? new ProcessProviderFeedback({
              items: [],
              organizationId: target.organizationId,
              providerWebhookDeliveryId: deliveryIdOpt.value,
              unsubscribe: unsubscribeEntry,
            })
          : jobPayload,
      ]);
    }
  });
