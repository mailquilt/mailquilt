import { assert, describe, it } from "@effect/vitest";
import {
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  ProviderSetupSessionIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option } from "effect";

import { DeliveryFeedback } from "../../delivery/delivery-feedback.ts";
import type { ProcessProviderFeedback } from "../../delivery/provider-feedback-message.ts";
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

const SIBLING_CONNECTION_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02r"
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

  it.effect(
    "enqueues ProcessProviderFeedback carrying sesTenantStatus when an EventBridge tenant status SNS notification arrives",
    () =>
      Effect.gen(function* enqueueTenantStatus() {
        const now = DateTime.makeUnsafe("2026-12-30T10:00:00.000Z");
        const enqueued: (typeof ProcessProviderFeedback.Type)[] = [];

        const layer = Layer.mergeAll(
          Layer.succeed(PublicUrl, { origin: "https://app.acme.example" }),
          Layer.mock(Queue, {
            enqueue: (messages) =>
              Effect.sync(() => {
                for (const msg of messages) {
                  if (msg._tag === "ProcessProviderFeedback") {
                    enqueued.push(msg);
                  }
                }
              }),
          }),
          Layer.mock(DeliveryFeedback, {}),
          Layer.mock(SesNotifications, {
            read: () =>
              Effect.succeed({
                feedback: Option.none(),
                id: "sns-eb-1",
                tenantStatusEvent: Option.some({
                  cause: "Bounce rate exceeded limit",
                  origin: "AWS_SES" as const,
                  region: "us-east-1",
                  status: "DISABLED" as const,
                  tenantName: "client-acme",
                  updatedAt: now,
                }),
                timestamp: now,
                type: "Notification" as const,
              }),
          }),
          Layer.mock(ProviderConnections, {
            existsSesConnection: () => Effect.succeed(true),
          }),
          Layer.mock(ProviderSetupSessions, {})
        );

        yield* receiveSesNotification(
          { organizationId: ORG_ID, providerConnectionId: CONNECTION_ID },
          JSON.stringify({ Type: "Notification" })
        ).pipe(Effect.provide(layer));

        assert.lengthOf(enqueued, 1);

        const [job] = enqueued;

        assert.strictEqual(job?._tag, "ProcessProviderFeedback");
        assert.strictEqual(job?.providerConnectionId, CONNECTION_ID);
        assert.strictEqual(job?.sesTenantStatus?.tenantName, "client-acme");
        assert.strictEqual(job?.sesTenantStatus?.region, "us-east-1");
        assert.strictEqual(job?.sesTenantStatus?.status, "DISABLED");
        assert.strictEqual(job?.sesTenantStatus?.origin, "AWS_SES");
        assert.strictEqual(
          job?.sesTenantStatus?.cause,
          "Bounce rate exceeded limit"
        );
        assert.strictEqual(
          job?.sesTenantStatus?.message.id,
          `ses-tenant-status:${CONNECTION_ID}:sns-eb-1`
        );
      })
  );

  it.effect(
    "scopes EventBridge tenant status replay IDs per providerConnectionId so sibling SES connections on a shared SNS topic never collide",
    () =>
      Effect.gen(function* scopeTenantStatusReplayIdsPerConnection() {
        const now = DateTime.makeUnsafe("2026-12-30T10:00:00.000Z");
        const enqueued: (typeof ProcessProviderFeedback.Type)[] = [];

        const layer = Layer.mergeAll(
          Layer.succeed(PublicUrl, { origin: "https://app.acme.example" }),
          Layer.mock(Queue, {
            enqueue: (messages) =>
              Effect.sync(() => {
                for (const msg of messages) {
                  if (msg._tag === "ProcessProviderFeedback") {
                    enqueued.push(msg);
                  }
                }
              }),
          }),
          Layer.mock(DeliveryFeedback, {}),
          Layer.mock(SesNotifications, {
            read: () =>
              Effect.succeed({
                feedback: Option.none(),
                id: "sns-eb-shared-1",
                tenantStatusEvent: Option.some({
                  cause: "Bounce spike",
                  origin: "AWS_SES" as const,
                  region: "us-east-1",
                  status: "DISABLED" as const,
                  tenantName: "tenant-b",
                  updatedAt: now,
                }),
                timestamp: now,
                type: "Notification" as const,
              }),
          }),
          Layer.mock(ProviderConnections, {
            existsSesConnection: () => Effect.succeed(true),
          }),
          Layer.mock(ProviderSetupSessions, {})
        );

        yield* receiveSesNotification(
          { organizationId: ORG_ID, providerConnectionId: CONNECTION_ID },
          JSON.stringify({ Type: "Notification" })
        ).pipe(Effect.provide(layer));

        yield* receiveSesNotification(
          {
            organizationId: ORG_ID,
            providerConnectionId: SIBLING_CONNECTION_ID,
          },
          JSON.stringify({ Type: "Notification" })
        ).pipe(Effect.provide(layer));

        assert.lengthOf(enqueued, 2);
        assert.strictEqual(
          enqueued[0]?.sesTenantStatus?.message.id,
          `ses-tenant-status:${CONNECTION_ID}:sns-eb-shared-1`
        );
        assert.strictEqual(
          enqueued[1]?.sesTenantStatus?.message.id,
          `ses-tenant-status:${SIBLING_CONNECTION_ID}:sns-eb-shared-1`
        );
      })
  );
});
