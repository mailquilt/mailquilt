import {
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  ProviderConnectionNotFound,
} from "@repo/domain";
import type { OrganizationId, ProviderConnectionId } from "@repo/domain";
import { DateTime, Duration, Effect, Option, Schema } from "effect";

import {
  DeliveryFeedback,
  notifyOwnersCampaignAutoPaused,
} from "../../delivery/delivery-feedback.ts";
import { CurrentOrganization } from "../../organizations/current-organization.ts";
import { InvalidToken } from "../../security/invalid-token.ts";
import { SignedTokens } from "../../security/signed-tokens.ts";
import { ProviderConnections } from "../provider-connections.ts";
import { InvalidMailgunWebhook } from "./invalid-mailgun-webhook.ts";
import { buildMailgunNotificationsUrl } from "./mailgun-notifications-url.ts";
import { MailgunProvider } from "./mailgun-provider.ts";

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

/**
 * Handles one Mailgun webhook posted to a Mailgun Provider Connection's signed
 * notifications URL: verifies the connection still exists and has a sealed
 * HTTP webhook signing key, verifies Mailgun's HMAC-SHA256 signature and
 * timestamp window, deduplicates on `mailgun:<eventId>`, records bounces and
 * complaints through `DeliveryFeedback`, and alerts owners if a Campaign is
 * automatically paused.
 */
export const receiveMailgunNotification = (
  target: MailgunNotificationsTarget,
  body: string
) =>
  Effect.gen(function* receiveNotification() {
    const connections = yield* ProviderConnections;
    const mailgun = yield* MailgunProvider;
    const feedback = yield* DeliveryFeedback;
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

    const keyOption = yield* loadWebhookKey.pipe(
      inOrganizationOf(target),
      Effect.catchTags({
        CredentialsUnreadable: () =>
          Effect.fail(
            new InvalidMailgunWebhook({
              detail:
                "Mailgun connection credentials could not be opened to verify webhook.",
            })
          ),
        ProviderConnectionNotFound: () => Effect.fail(new InvalidToken()),
      })
    );

    if (Option.isNone(keyOption)) {
      return yield* new InvalidToken();
    }

    const httpSigningKey = keyOption.value;

    if (httpSigningKey === undefined) {
      return yield* new InvalidMailgunWebhook({
        detail:
          "Mailgun connection has no HTTP webhook signing key configured.",
      });
    }

    const verified = yield* mailgun.verifyWebhook({
      body,
      httpSigningKey,
      now,
    });

    if (Option.isNone(verified.feedback)) {
      return;
    }

    const expiresAt = DateTime.addDuration(now, MAILGUN_REPLAY_LIFETIME);

    const autoPaused = yield* feedback
      .record(
        { expiresAt, id: `mailgun:${verified.eventId}` },
        verified.feedback.value
      )
      .pipe(inOrganizationOf(target));

    if (Option.isSome(autoPaused)) {
      yield* notifyOwnersCampaignAutoPaused(autoPaused.value).pipe(
        inOrganizationOf(target)
      );
    }
  });
