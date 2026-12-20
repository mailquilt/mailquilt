import {
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  ProviderConnectionNotFound,
} from "@repo/domain";
import type { OrganizationId, ProviderConnectionId } from "@repo/domain";
import { DateTime, Duration, Effect, Option, Schema } from "effect";

import { CurrentOrganization } from "./current-organization.ts";
import {
  DeliveryFeedback,
  notifyOwnersCampaignAutoPaused,
} from "./delivery-feedback.ts";
import { InvalidMailtrapWebhook } from "./invalid-mailtrap-webhook.ts";
import { InvalidToken } from "./invalid-token.ts";
import { buildMailtrapNotificationsUrl } from "./mailtrap-notifications-url.ts";
import { MailtrapProvider } from "./mailtrap-provider.ts";
import { ProviderConnections } from "./provider-connections.ts";
import { SignedTokens } from "./signed-tokens.ts";

// WARNING: replay IDs are namespaced with `mailtrap:` inside `sns_messages` so they can never collide with SES or other providers.
const MAILTRAP_REPLAY_LIFETIME = Duration.hours(24);

interface MailtrapNotificationsTarget {
  readonly organizationId: OrganizationId;
  readonly providerConnectionId: ProviderConnectionId;
}

const Target = Schema.Tuple([OrganizationIdSchema, ProviderConnectionIdSchema]);

const decodeTarget = Schema.decodeUnknownEffect(Target);

/**
 * Verifies a Mailtrap notifications webhook token and decodes the Organization
 * and Provider Connection IDs it names. Fails with `InvalidToken` if invalid.
 */
export const verifyMailtrapNotificationsToken = (token: string) =>
  Effect.gen(function* verifyTarget() {
    const tokens = yield* SignedTokens;
    const payload = yield* tokens.verify("mailtrap-notifications", token);

    const [organizationId, providerConnectionId] = yield* decodeTarget(
      payload.split(".")
    ).pipe(Effect.mapError(() => new InvalidToken()));

    return {
      organizationId,
      providerConnectionId,
    } satisfies MailtrapNotificationsTarget;
  });

/**
 * The URL a Mailtrap Provider Connection's webhooks post bounces and complaints
 * to. Only exists for Mailtrap connections; other providers fail with
 * `ProviderConnectionNotFound`.
 */
export const mailtrapNotificationsUrl = (
  providerConnectionId: ProviderConnectionId
) =>
  Effect.gen(function* notificationsUrl() {
    const { id: organizationId } = yield* CurrentOrganization;
    const connections = yield* ProviderConnections;
    const connection = yield* connections.get(providerConnectionId);

    if (connection.provider !== "mailtrap") {
      return yield* new ProviderConnectionNotFound();
    }

    return yield* buildMailtrapNotificationsUrl(
      organizationId,
      providerConnectionId
    );
  });

const inOrganizationOf =
  (target: MailtrapNotificationsTarget) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(CurrentOrganization, { id: target.organizationId })
    );

/**
 * Handles one Mailtrap webhook posted to a Mailtrap Provider Connection's
 * signed notifications URL: verifies the connection still exists and has a
 * sealed webhook signing secret, verifies Mailtrap's `Mailtrap-Signature`
 * HMAC-SHA256 header over the raw request body, deduplicates each event on
 * `mailtrap:<eventId>`, records bounces and complaints through
 * `DeliveryFeedback`, and alerts owners if a Campaign is automatically paused.
 */
export const receiveMailtrapNotification = (
  target: MailtrapNotificationsTarget,
  rawBody: string,
  signatureHeader: string
) =>
  Effect.gen(function* receiveNotification() {
    const connections = yield* ProviderConnections;
    const mailtrap = yield* MailtrapProvider;
    const feedback = yield* DeliveryFeedback;
    const now = yield* DateTime.now;

    const opened = yield* connections
      .withCredentials(target.providerConnectionId)
      .pipe(
        inOrganizationOf(target),
        Effect.catchTags({
          CredentialsUnreadable: () =>
            Effect.fail(
              new InvalidMailtrapWebhook({
                detail:
                  "Mailtrap connection credentials could not be opened to verify webhook.",
              })
            ),
          ProviderConnectionNotFound: () => Effect.fail(new InvalidToken()),
        })
      );

    if (opened.provider !== "mailtrap") {
      return yield* new InvalidToken();
    }

    const { webhookSigningSecret } = opened.credentials;

    if (webhookSigningSecret === undefined) {
      return yield* new InvalidMailtrapWebhook({
        detail: "Mailtrap connection has no webhook signing secret configured.",
      });
    }

    const verified = yield* mailtrap.verifyWebhook({
      rawBody,
      signatureHeader,
      signingSecret: webhookSigningSecret,
    });

    const expiresAt = DateTime.addDuration(now, MAILTRAP_REPLAY_LIFETIME);

    for (const event of verified.events) {
      if (Option.isNone(event.feedback)) {
        continue;
      }

      const autoPaused = yield* feedback
        .record(
          { expiresAt, id: `mailtrap:${event.eventId}` },
          event.feedback.value
        )
        .pipe(inOrganizationOf(target));

      if (Option.isSome(autoPaused)) {
        yield* notifyOwnersCampaignAutoPaused(autoPaused.value).pipe(
          inOrganizationOf(target)
        );
      }
    }
  });
