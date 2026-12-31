import {
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  ProviderConnectionNotFound,
} from "@repo/domain";
import type {
  OrganizationId,
  ProviderConnectionId,
  SesTenantName,
  SesTenantStatus,
  SesTenantStatusOrigin,
} from "@repo/domain";
import { Context, DateTime, Duration, Effect, Option, Schema } from "effect";

import { DeliveryFeedback } from "../../delivery/delivery-feedback.ts";
import type { SesFeedback } from "../../delivery/delivery-feedback.ts";
import {
  ProcessProviderFeedback,
  ProcessProviderFeedbackJson,
} from "../../delivery/provider-feedback-job.ts";
import { PublicUrl } from "../../instance/instance-config.ts";
import { CurrentOrganization } from "../../organizations/current-organization.ts";
import {
  recordIncomingProviderWebhook,
  recordRejectedIncomingProviderWebhook,
} from "../../outbound-webhooks/outbound-webhooks.ts";
import { Queue } from "../../queue/queue.ts";
import { InvalidToken, SignedTokens } from "../../security/signed-tokens.ts";
import { ProviderConnections } from "../provider-connections.ts";
import { InvalidSnsMessage } from "./ses-errors.ts";
import type { SnsUnreachable } from "./ses-errors.ts";
import { ProviderSetupSessions } from "./ses-setup-sessions.ts";

/**
 * An EventBridge `aws.ses` tenant sending-status notification delivered over
 * SNS (`Sending Status Disabled`, `Sending Status Enabled`, or a payload
 * carrying `SendingStatusAggregate`).
 */
export interface SesTenantStatusEvent {
  readonly cause: string | null;
  readonly origin: SesTenantStatusOrigin | null;
  readonly region: string | null;
  readonly status: SesTenantStatus;
  readonly tenantName: typeof SesTenantName.Type;
  readonly updatedAt: DateTime.Utc;
}

/**
 * An SNS message whose signature has been checked. `id` is SNS's
 * `MessageId` and `timestamp` when SNS first sent it, which every retry
 * repeats. A `Notification` carries SES's bounce or complaint, an EventBridge
 * SES tenant status event, or `None` for anything else, such as a delivery.
 */
export type SnsMessage =
  | {
      readonly type: "SubscriptionConfirmation";
      readonly id: string;
      readonly timestamp: DateTime.Utc;
      readonly subscribeUrl: string;
    }
  | {
      readonly type: "UnsubscribeConfirmation";
      readonly id: string;
      readonly timestamp: DateTime.Utc;
    }
  | {
      readonly type: "Notification";
      readonly id: string;
      readonly timestamp: DateTime.Utc;
      readonly feedback: Option.Option<SesFeedback>;
      readonly feedbackItems?: readonly SesFeedback[];
      readonly tenantStatusEvent?: Option.Option<SesTenantStatusEvent>;
    };

/**
 * Port: reads the SNS messages Amazon SES's bounces and complaints arrive
 * in. `read` checks the signature against SNS's signing certificate, fetched
 * only from SNS's own host through the outbound guard, before trusting a
 * word of it. `confirmSubscription` confirms a subscription by fetching its
 * `SubscribeURL`, under the same rule.
 */
export class SesNotifications extends Context.Service<
  SesNotifications,
  {
    readonly read: (
      body: string
    ) => Effect.Effect<SnsMessage, InvalidSnsMessage | SnsUnreachable>;
    readonly confirmSubscription: (
      subscribeUrl: string
    ) => Effect.Effect<void, InvalidSnsMessage | SnsUnreachable>;
  }
>()("@repo/core/SesNotifications") {}

// WARNING: only an SES connection has a notifications URL; an SMTP one is answered as if it didn't exist.
const requireSesConnection = (id: ProviderConnectionId) =>
  Effect.gen(function* sesConnection() {
    const connections = yield* ProviderConnections;
    const exists = yield* connections.existsSesConnection(id);

    if (!exists) {
      return yield* new ProviderConnectionNotFound();
    }
  });

// WARNING: SNS stops retrying an HTTP delivery within an hour, so no genuine message is older; one that is is a replay, and a copy within the hour is caught by its recorded ID.
const SNS_MESSAGE_LIFETIME = Duration.hours(1);

interface NotificationsTarget {
  readonly organizationId: OrganizationId;
  readonly providerConnectionId: ProviderConnectionId;
}

const Target = Schema.Tuple([OrganizationIdSchema, ProviderConnectionIdSchema]);

const decodeTarget = Schema.decodeUnknownEffect(Target);

/**
 * Verifies an SES notifications webhook token and decodes the Organization
 * and Provider Connection IDs it names. Fails with `InvalidToken` if the
 * signature is invalid or the payload does not decode to a valid target pair.
 */
export const verifySesNotificationsToken = (token: string) =>
  Effect.gen(function* target() {
    const tokens = yield* SignedTokens;
    const payload = yield* tokens.verify("ses-notifications", token);

    const [organizationId, providerConnectionId] = yield* decodeTarget(
      payload.split(".")
    ).pipe(Effect.mapError(() => new InvalidToken()));

    return {
      organizationId,
      providerConnectionId,
    } satisfies NotificationsTarget;
  });

/**
 * The URL an SES Provider Connection's SNS topic posts its bounces and
 * complaints to. Its token names the Organization and the connection, and
 * is the only credential (ADR 0019).
 */
export const sesNotificationsUrl = (
  providerConnectionId: ProviderConnectionId
) =>
  Effect.gen(function* notificationsUrl() {
    const { id: organizationId } = yield* CurrentOrganization;
    const tokens = yield* SignedTokens;
    const { origin } = yield* PublicUrl;

    yield* requireSesConnection(providerConnectionId);

    const token = yield* tokens.sign(
      "ses-notifications",
      [organizationId, providerConnectionId].join(".")
    );

    return `${origin}/api/webhooks/ses?token=${token}`;
  });

// WARNING: the URL's token is the only check of whose message this is, as an unsubscribe link's is (ADR 0016, 0019): only this install can sign one, for one connection.
const inOrganizationOf =
  (target: NotificationsTarget) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(CurrentOrganization, { id: target.organizationId })
    );

/**
 * Handles one SNS message posted to an SES Provider Connection's
 * notifications URL: confirms a subscription, and records a bounce or
 * complaint once. A token that doesn't name an SES connection this install
 * still has fails with `InvalidToken`, and a message SNS didn't sign, or
 * older than an hour, with `InvalidSnsMessage`.
 */
export const receiveSesNotification = (
  target: NotificationsTarget,
  body: string
) =>
  Effect.gen(function* receiveNotification() {
    const notifications = yield* SesNotifications;
    const feedback = yield* DeliveryFeedback;
    const connections = yield* ProviderConnections;
    const setupSessions = yield* ProviderSetupSessions;
    const queue = yield* Queue;
    const now = yield* DateTime.now;

    const hasActiveConnection = yield* connections
      .existsSesConnection(target.providerConnectionId)
      .pipe(inOrganizationOf(target));

    const activeSetupSession = hasActiveConnection
      ? Option.none()
      : yield* setupSessions
          .findActiveForWebhook(target.providerConnectionId, now)
          .pipe(inOrganizationOf(target));

    if (!hasActiveConnection && Option.isNone(activeSetupSession)) {
      return yield* new InvalidToken();
    }

    const recordRejection = (detail: string) =>
      hasActiveConnection
        ? recordRejectedIncomingProviderWebhook({
            detail,
            httpStatus: 403,
            provider: "ses",
            providerConnectionId: target.providerConnectionId,
          }).pipe(inOrganizationOf(target))
        : Effect.void;

    const message = yield* notifications
      .read(body)
      .pipe(
        Effect.catchTag("InvalidSnsMessage", (error) =>
          recordRejection(error.detail).pipe(Effect.andThen(Effect.fail(error)))
        )
      );

    const expiresAt = DateTime.addDuration(
      message.timestamp,
      SNS_MESSAGE_LIFETIME
    );

    if (DateTime.isLessThan(expiresAt, now)) {
      const detail = `SNS sent this message at ${DateTime.formatIso(message.timestamp)}, more than an hour ago.`;

      yield* recordRejection(detail);

      return yield* new InvalidSnsMessage({ detail });
    }

    if (message.type === "SubscriptionConfirmation") {
      const fresh = yield* feedback
        .claimMessage({ expiresAt, id: message.id })
        .pipe(inOrganizationOf(target));

      if (!fresh) {
        return;
      }

      yield* notifications.confirmSubscription(message.subscribeUrl).pipe(
        Effect.onError(() =>
          feedback
            .releaseMessage(message.id)
            .pipe(inOrganizationOf(target), Effect.ignore)
        ),
        Effect.catchTag("InvalidSnsMessage", (error) =>
          recordRejection(error.detail).pipe(Effect.andThen(Effect.fail(error)))
        )
      );

      if (Option.isSome(activeSetupSession)) {
        yield* setupSessions
          .markSnsConfirmed(activeSetupSession.value.id, now)
          .pipe(inOrganizationOf(target));
      }

      yield* connections
        .markSesSnsConfirmed(target.providerConnectionId, now)
        .pipe(inOrganizationOf(target));

      return;
    }

    if (hasActiveConnection && message.type === "Notification") {
      const tenantEvent =
        message.tenantStatusEvent !== undefined &&
        Option.isSome(message.tenantStatusEvent)
          ? message.tenantStatusEvent.value
          : undefined;

      if (tenantEvent !== undefined) {
        const sesTenantStatus = {
          cause: tenantEvent.cause,
          message: {
            expiresAt,
            id: `ses-tenant-status:${target.providerConnectionId}:${message.id}`,
          },
          origin: tenantEvent.origin,
          providerConnectionId: target.providerConnectionId,
          region: tenantEvent.region,
          status: tenantEvent.status,
          tenantName: tenantEvent.tenantName,
          updatedAt: tenantEvent.updatedAt,
        };

        const jobPayload = new ProcessProviderFeedback({
          items: [],
          organizationId: target.organizationId,
          providerConnectionId: target.providerConnectionId,
          sesTenantStatus,
        });

        const deliveryIdOpt = yield* recordIncomingProviderWebhook({
          detail: `Accepted SES tenant status event (${tenantEvent.status}).`,
          eventCount: 1,
          httpStatus: 200,
          provider: "ses",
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
                providerConnectionId: target.providerConnectionId,
                providerWebhookDeliveryId: deliveryIdOpt.value,
                sesTenantStatus,
              })
            : jobPayload,
        ]);

        return;
      }

      const entries =
        message.feedbackItems !== undefined && message.feedbackItems.length > 0
          ? message.feedbackItems
          : Option.match(message.feedback, {
              onNone: () => [],
              onSome: (single) => [single],
            });

      if (entries.length > 0) {
        const items = entries.map((entry, index) => ({
          feedback: entry,
          message: {
            expiresAt,
            id: index === 0 ? message.id : `${message.id}:${index}`,
          },
        }));

        const jobPayload = new ProcessProviderFeedback({
          items,
          organizationId: target.organizationId,
          providerConnectionId: target.providerConnectionId,
        });

        const deliveryIdOpt = yield* recordIncomingProviderWebhook({
          detail: `Accepted ${items.length} SES feedback ${items.length === 1 ? "event" : "events"}.`,
          eventCount: items.length,
          httpStatus: 200,
          provider: "ses",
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
                providerConnectionId: target.providerConnectionId,
                providerWebhookDeliveryId: deliveryIdOpt.value,
              })
            : jobPayload,
        ]);
      }
    }
  });
