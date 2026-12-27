import { assert, describe, it } from "@effect/vitest";
import {
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  ProviderSetupSessionIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option } from "effect";

import { DeliveryFeedback } from "../../delivery/delivery-feedback.ts";
import { PublicUrl } from "../../instance/instance-config.ts";
import { Queue } from "../../queue/queue.ts";
import { ProviderConnections } from "../provider-connections.ts";
import {
  receiveSesNotification,
  SesNotifications,
} from "./ses-notifications.ts";
import { ProviderSetupSessions } from "./ses-setup-sessions.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const CONNECTION_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const SETUP_SESSION_ID = ProviderSetupSessionIdSchema.make(
  "pss_01h455vb4pex5vsknk084sn02q"
);

describe(receiveSesNotification, () => {
  it.effect(
    "calls connections.markSesSnsConfirmed after setupSessions.markSnsConfirmed when an active setup session confirms SNS",
    () =>
      Effect.gen(function* verifyDualConfirm() {
        const now = DateTime.makeUnsafe("2026-12-27T10:00:00.000Z");
        const calls: string[] = [];

        const layer = Layer.mergeAll(
          Layer.succeed(PublicUrl, { origin: "https://app.acme.example" }),
          Layer.mock(Queue, {
            enqueue: () => Effect.void,
          }),
          Layer.mock(DeliveryFeedback, {
            claimMessage: () => Effect.succeed(true),
            releaseMessage: () => Effect.void,
          }),
          Layer.mock(SesNotifications, {
            confirmSubscription: () => Effect.void,
            read: () =>
              Effect.succeed({
                id: "sns-msg-confirm-1",
                subscribeUrl:
                  "https://sns.us-east-1.amazonaws.com/?Action=ConfirmSubscription",
                timestamp: now,
                type: "SubscriptionConfirmation" as const,
              }),
          }),
          Layer.mock(ProviderConnections, {
            existsSesConnection: () => Effect.succeed(false),
            markSesSnsConfirmed: (id) =>
              Effect.sync(() => {
                calls.push(`connection:${id}`);
              }),
          }),
          Layer.mock(ProviderSetupSessions, {
            findActiveForWebhook: () =>
              Effect.succeed(
                Option.some({
                  authMode: "access-key" as const,
                  configurationSetName: "mailquilt",
                  createdAt: now,
                  expiresAt: DateTime.add(now, { hours: 1 }),
                  externalId: Option.none(),
                  id: SETUP_SESSION_ID,
                  providerConnectionId: CONNECTION_ID,
                  region: "us-east-1",
                  snsConfirmedAt: null,
                })
              ),
            markSnsConfirmed: (id) =>
              Effect.sync(() => {
                calls.push(`setup-session:${id}`);
              }),
          })
        );

        yield* receiveSesNotification(
          { organizationId: ORG_ID, providerConnectionId: CONNECTION_ID },
          JSON.stringify({ Type: "SubscriptionConfirmation" })
        ).pipe(Effect.provide(layer));

        assert.deepStrictEqual(calls, [
          `setup-session:${SETUP_SESSION_ID}`,
          `connection:${CONNECTION_ID}`,
        ]);
      })
  );
});
