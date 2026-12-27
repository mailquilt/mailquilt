import { assert, describe, it } from "@effect/vitest";
import {
  CampaignIdSchema,
  ContactIdSchema,
  OrganizationIdSchema,
  OutboundWebhookDeliveryIdSchema,
  OutboundWebhookIdSchema,
} from "@repo/domain";
import type { OutboundWebhookEvent } from "@repo/domain";
import { DateTime, Duration, Effect, Fiber, Latch, Layer, Scope } from "effect";

import { OutboundWebhooks } from "../outbound-webhooks/outbound-webhooks.ts";
import type { OutboundWebhookPayload } from "../outbound-webhooks/outbound-webhooks.ts";
import { Queue } from "../queue/queue.ts";
import {
  makeTrackingRecorderBatchedLayer,
  TrackingRecorder,
} from "./tracking-recorder.ts";
import { TrackingEvents } from "./tracking.ts";

const ORG_A = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const ORG_B = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02r");
const CAMP_A = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const CAMP_B = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02r");
const CONTACT_A = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");
const CONTACT_B = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02r");
const NOW = DateTime.makeUnsafe("2026-12-25T06:00:00.000Z");

describe("makeTrackingRecorderBatchedLayer tenant isolation", () => {
  it.effect(
    "prevents one Organization flooding the buffer from evicting another Organization's events",
    () =>
      Effect.gen(function* verifyPerOrgBufferQuota() {
        const persisted: {
          readonly organizationId: string;
          readonly contactId: string;
        }[] = [];

        const trackingLayer = Layer.succeed(TrackingEvents, {
          recordBatch: (events) =>
            Effect.sync(() => {
              for (const event of events) {
                persisted.push({
                  contactId: event.target.contactId,
                  organizationId: event.target.organizationId,
                });
              }

              return [];
            }),
          recordClick: () =>
            Effect.succeed({
              botReasons: [],
              botScore: 0,
              classification: "human" as const,
              recorded: true,
            }),
          recordOpen: () =>
            Effect.succeed({ likelyMachineOpen: false, recorded: true }),
        });

        const recorderLayer = makeTrackingRecorderBatchedLayer({
          batchSize: 100,
          flushInterval: Duration.minutes(5),
          maxBufferSize: 8,
          maxOrgBufferSize: 2,
        }).pipe(Layer.provide(trackingLayer));

        yield* Effect.gen(function* runFlood() {
          const recorder = yield* TrackingRecorder;

          yield* recorder.recordOpen(
            {
              campaignId: CAMP_B,
              contactId: CONTACT_B,
              organizationId: ORG_B,
            },
            { receivedAt: NOW }
          );

          for (let index = 0; index < 10; index += 1) {
            yield* recorder.recordOpen(
              {
                campaignId: CAMP_A,
                contactId: CONTACT_A,
                organizationId: ORG_A,
              },
              { receivedAt: NOW }
            );
          }

          yield* recorder.flush;
        }).pipe(Effect.provide(recorderLayer), Effect.scoped);

        const orgBEvents = persisted.filter(
          (entry) => entry.organizationId === ORG_B
        );

        const orgAEvents = persisted.filter(
          (entry) => entry.organizationId === ORG_A
        );

        assert.strictEqual(orgBEvents.length, 1);
        assert.strictEqual(orgAEvents.length, 2);
      })
  );

  it.effect(
    "emits email.opened and human email.clicked outbound webhooks via cached activeSubscribedEvents while skipping bot clicks and unsubscribed orgs",
    () =>
      Effect.gen(function* verifyBatchedOutboundWebhooks() {
        const emittedEvents: {
          readonly eventType: OutboundWebhookEvent;
          readonly payload: OutboundWebhookPayload;
        }[] = [];

        const enqueuedCount: number[] = [];
        let activeCheckCalls = 0;

        const trackingLayer = Layer.succeed(TrackingEvents, {
          recordBatch: (events) =>
            Effect.succeed(
              events.map((event) =>
                event.kind === "open"
                  ? {
                      campaignId:
                        "campaignId" in event.target
                          ? event.target.campaignId
                          : undefined,
                      contactId: event.target.contactId,
                      kind: "open" as const,
                      likelyMachineOpen: false,
                    }
                  : {
                      botReasons: [],
                      botScore: event.target.canary === true ? 100 : 0,
                      campaignId:
                        "campaignId" in event.target
                          ? event.target.campaignId
                          : undefined,
                      classification:
                        event.target.canary === true
                          ? ("bot" as const)
                          : ("human" as const),
                      contactId: event.target.contactId,
                      kind: "click" as const,
                      url: event.target.url,
                    }
              )
            ),
          recordClick: () =>
            Effect.succeed({
              botReasons: [],
              botScore: 0,
              classification: "human" as const,
              recorded: true,
            }),
          recordOpen: () =>
            Effect.succeed({ likelyMachineOpen: false, recorded: true }),
        });

        const webhooksLayer = Layer.mock(OutboundWebhooks, {
          activeSubscribedEvents: (events) =>
            Effect.sync(() => {
              activeCheckCalls += 1;

              return new Set(events);
            }),
          createDeliveriesForEvent: (eventType, payload, onCreated) =>
            Effect.gen(function* captureDelivery() {
              emittedEvents.push({ eventType, payload });

              const entries = [
                {
                  deliveryId: OutboundWebhookDeliveryIdSchema.make(
                    "owd_01h455vb4pex5vsknk084sn02q"
                  ),
                  webhookId: OutboundWebhookIdSchema.make(
                    "owh_01h455vb4pex5vsknk084sn02q"
                  ),
                },
              ];

              yield* onCreated(entries);

              return entries.length;
            }),
        });

        const queueLayer = Layer.mock(Queue, {
          enqueue: (messages) =>
            Effect.sync(() => {
              enqueuedCount.push(messages.length);
            }),
        });

        const recorderLayer = makeTrackingRecorderBatchedLayer({
          batchSize: 10,
          clickSettleWindowMs: 0,
          flushInterval: Duration.minutes(5),
        }).pipe(
          Layer.provide(
            Layer.mergeAll(trackingLayer, webhooksLayer, queueLayer)
          )
        );

        yield* Effect.gen(function* runOpenAndClicks() {
          const recorder = yield* TrackingRecorder;

          yield* recorder.recordOpen(
            {
              campaignId: CAMP_A,
              contactId: CONTACT_A,
              organizationId: ORG_A,
            },
            { receivedAt: NOW }
          );

          yield* recorder.recordClick(
            {
              campaignId: CAMP_A,
              contactId: CONTACT_A,
              organizationId: ORG_A,
              url: "https://example.com/pricing",
            },
            { receivedAt: NOW }
          );

          yield* recorder.recordClick(
            {
              campaignId: CAMP_A,
              canary: true,
              contactId: CONTACT_A,
              organizationId: ORG_A,
              url: "https://example.com/canary",
            },
            { receivedAt: NOW }
          );

          yield* recorder.flush;

          yield* recorder.recordOpen(
            {
              campaignId: CAMP_A,
              contactId: CONTACT_A,
              organizationId: ORG_A,
            },
            { receivedAt: NOW }
          );

          yield* recorder.flush;
        }).pipe(Effect.provide(recorderLayer), Effect.scoped);

        assert.strictEqual(activeCheckCalls, 1);
        assert.deepStrictEqual(
          emittedEvents.map((entry) => entry.eventType),
          ["email.opened", "email.clicked", "email.opened"]
        );
        assert.deepStrictEqual(emittedEvents[0]?.payload.data, {
          campaignId: CAMP_A,
          contactId: CONTACT_A,
          likelyMachineOpen: false,
        });
        assert.deepStrictEqual(emittedEvents[1]?.payload.data, {
          campaignId: CAMP_A,
          contactId: CONTACT_A,
          url: "https://example.com/pricing",
        });
        assert.strictEqual(enqueuedCount.length, 3);
      })
  );

  it.effect(
    "drains clicks arriving in pendingClicks while flush is persisting an earlier batch",
    () =>
      Effect.gen(function* verifyFlushDrainsConcurrentPendingClicks() {
        const persistedUrls: string[] = [];
        const firstWriteEntered = Latch.makeUnsafe(false);
        const allowFirstWrite = Latch.makeUnsafe(false);
        let calls = 0;

        const trackingLayer = Layer.succeed(TrackingEvents, {
          recordBatch: (events) =>
            Effect.gen(function* recordChunk() {
              calls += 1;

              if (calls === 1) {
                yield* firstWriteEntered.open;
                yield* allowFirstWrite.await;
              }

              for (const event of events) {
                if (event.kind === "click") {
                  persistedUrls.push(event.target.url);
                }
              }

              return [];
            }),
          recordClick: () =>
            Effect.succeed({
              botReasons: [],
              botScore: 0,
              classification: "human" as const,
              recorded: true,
            }),
          recordOpen: () =>
            Effect.succeed({ likelyMachineOpen: false, recorded: true }),
        });

        const recorderLayer = makeTrackingRecorderBatchedLayer({
          batchSize: 10,
          clickSettleWindowMs: 5000,
          flushInterval: Duration.minutes(5),
        }).pipe(Layer.provide(trackingLayer));

        yield* Effect.gen(function* runConcurrentFlush() {
          const recorder = yield* TrackingRecorder;

          yield* recorder.recordClick(
            {
              campaignId: CAMP_A,
              contactId: CONTACT_A,
              organizationId: ORG_A,
              url: "https://example.com/first",
            },
            { receivedAt: NOW }
          );

          const flushFiber = yield* Effect.forkChild(recorder.flush);

          yield* firstWriteEntered.await;

          yield* recorder.recordClick(
            {
              campaignId: CAMP_A,
              contactId: CONTACT_B,
              organizationId: ORG_A,
              url: "https://example.com/during-flush",
            },
            { receivedAt: NOW }
          );

          yield* allowFirstWrite.open;
          yield* Fiber.join(flushFiber);
        }).pipe(Effect.provide(recorderLayer), Effect.scoped);

        assert.deepStrictEqual(persistedUrls, [
          "https://example.com/first",
          "https://example.com/during-flush",
        ]);
      })
  );

  it.effect("ignores enqueue calls after the recorder scope closes", () =>
    Effect.gen(function* verifyEnqueueIgnoredAfterClose() {
      const persisted: string[] = [];

      const trackingLayer = Layer.succeed(TrackingEvents, {
        recordBatch: (events) =>
          Effect.sync(() => {
            for (const event of events) {
              persisted.push(event.target.contactId);
            }

            return [];
          }),
        recordClick: () =>
          Effect.succeed({
            botReasons: [],
            botScore: 0,
            classification: "human" as const,
            recorded: true,
          }),
        recordOpen: () =>
          Effect.succeed({ likelyMachineOpen: false, recorded: true }),
      });

      const recorderLayer = makeTrackingRecorderBatchedLayer({
        batchSize: 10,
        clickSettleWindowMs: 0,
        flushInterval: Duration.minutes(5),
      }).pipe(Layer.provide(trackingLayer));

      const scope = yield* Scope.make();

      const recorder = yield* TrackingRecorder.pipe(
        Effect.provide(recorderLayer),
        Scope.provide(scope)
      );

      yield* Scope.close(scope, Effect.exit(Effect.void).pipe(Effect.runSync));

      yield* recorder.recordClick(
        {
          campaignId: CAMP_A,
          contactId: CONTACT_A,
          organizationId: ORG_A,
          url: "https://example.com/after-close",
        },
        { receivedAt: NOW }
      );

      yield* recorder.flush;
      assert.strictEqual(persisted.length, 0);
    })
  );

  it.effect(
    "does not commit burst tracker state when recordBatch fails so retry is not poisoned",
    () =>
      Effect.gen(function* verifyBurstTrackerNotPoisonedOnFailure() {
        const seenCounts: number[] = [];
        let attempts = 0;

        const trackingLayer = Layer.succeed(TrackingEvents, {
          recordBatch: (events) =>
            Effect.gen(function* failFirstBatch() {
              attempts += 1;

              for (const event of events) {
                if (event.kind === "click") {
                  seenCounts.push(event.recentDistinctLinkCount ?? 1);
                }
              }

              if (attempts === 1) {
                return yield* Effect.die(new Error("transient db failure"));
              }

              return [];
            }),
          recordClick: () =>
            Effect.succeed({
              botReasons: [],
              botScore: 0,
              classification: "human" as const,
              recorded: true,
            }),
          recordOpen: () =>
            Effect.succeed({ likelyMachineOpen: false, recorded: true }),
        });

        const recorderLayer = makeTrackingRecorderBatchedLayer({
          batchSize: 10,
          clickSettleWindowMs: 0,
          flushInterval: Duration.minutes(5),
        }).pipe(Layer.provide(trackingLayer));

        yield* Effect.gen(function* runFailedThenRetry() {
          const recorder = yield* TrackingRecorder;

          yield* recorder.recordClick(
            {
              campaignId: CAMP_A,
              contactId: CONTACT_A,
              organizationId: ORG_A,
              url: "https://example.com/link-1",
            },
            { receivedAt: NOW }
          );

          yield* recorder.flush;

          yield* recorder.recordClick(
            {
              campaignId: CAMP_A,
              contactId: CONTACT_A,
              organizationId: ORG_A,
              url: "https://example.com/link-2",
            },
            { receivedAt: NOW }
          );

          yield* recorder.flush;
        }).pipe(Effect.provide(recorderLayer), Effect.scoped);

        assert.deepStrictEqual(seenCounts, [1, 1]);
      })
  );
});
