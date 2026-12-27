import { assert, describe, it } from "@effect/vitest";
import { OrganizationIdSchema, ProviderConnectionIdSchema } from "@repo/domain";
import { DateTime, Effect, Layer, Option, Redacted } from "effect";

import { DeliveryFeedback } from "../../delivery/delivery-feedback.ts";
import { processProviderFeedback } from "../../delivery/provider-feedback-job.ts";
import { SystemMailer } from "../../instance/system-mailer.ts";
import { Organizations } from "../../organizations/organizations.ts";
import { asQueuedFor, Queue } from "../../queue/queue.ts";
import type { QueueMessage } from "../../queue/queue.ts";
import { ProviderConnections } from "../provider-connections.ts";
import { receiveMailgunNotification } from "./mailgun-notifications.ts";
import {
  MailgunProvider,
  parseMailgunWebhookPayload,
} from "./mailgun-provider.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const CONN_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const TARGET = {
  organizationId: ORG_ID,
  providerConnectionId: CONN_ID,
};

const unusedAlertPorts = Layer.mergeAll(
  Layer.mock(Organizations, {}),
  Layer.mock(SystemMailer, {})
);

const makeConnectionsMock = () =>
  Layer.mock(ProviderConnections, {
    withWebhookAuth: () =>
      Effect.succeed({
        httpSigningKey: Redacted.make("signing-key-test"),
        provider: "mailgun" as const,
      }),
  });

const makeMailgunMock = (
  feedback: Option.Option<{
    readonly kind: "hard-bounce";
    readonly providerMessageId: string;
  }>
) =>
  Layer.mock(MailgunProvider, {
    verifyWebhook: () =>
      Effect.succeed({
        eventId: "mg-evt-1",
        feedback,
        timestamp: DateTime.makeUnsafe("2026-12-25T00:00:00.000Z"),
        token: "tok-abc-123",
      }),
  });

const makeCapturingQueue = () => {
  const queued: QueueMessage[] = [];

  const layer = Layer.succeed(Queue, {
    enqueue: (messages) =>
      Effect.sync(() => {
        queued.push(...messages);
      }),
  });

  return { layer, queued };
};

describe("Mailgun notification webhook handler", () => {
  it.effect(
    "claims signature synchronously for ignored events without enqueueing a worker job",
    () =>
      Effect.gen(function* testIgnoredEvent() {
        const claimedIds: string[] = [];
        const { layer: queueLayer, queued } = makeCapturingQueue();

        const feedbackMock = Layer.mock(DeliveryFeedback, {
          claimMessage: (message) =>
            Effect.sync(() => {
              claimedIds.push(message.id);

              return true;
            }),
        });

        yield* receiveMailgunNotification(TARGET, "{}").pipe(
          Effect.provide(
            Layer.mergeAll(
              makeConnectionsMock(),
              makeMailgunMock(Option.none()),
              feedbackMock,
              queueLayer
            )
          )
        );

        assert.strictEqual(claimedIds.length, 1);
        assert.isTrue(claimedIds[0]?.startsWith("mailgun-sig:"));
        assert.strictEqual(queued.length, 0);
      })
  );

  it.effect(
    "claims signature synchronously before enqueueing feedback without additionalClaims",
    () =>
      Effect.gen(function* testFeedbackEventSyncClaim() {
        const claimedIds: string[] = [];
        const recordedEventIds: string[] = [];
        const { layer: queueLayer, queued } = makeCapturingQueue();

        const feedbackMock = Layer.mock(DeliveryFeedback, {
          claimMessage: (message) =>
            Effect.sync(() => {
              claimedIds.push(message.id);

              return true;
            }),
          recordBatch: (items) =>
            Effect.sync(() => {
              for (const item of items) {
                recordedEventIds.push(item.message.id);
              }

              return [];
            }),
        });

        yield* receiveMailgunNotification(TARGET, "{}").pipe(
          Effect.provide(
            Layer.mergeAll(
              makeConnectionsMock(),
              makeMailgunMock(
                Option.some({
                  kind: "hard-bounce",
                  providerMessageId: "<msg-1@mg.example>",
                })
              ),
              feedbackMock,
              queueLayer
            )
          )
        );

        assert.strictEqual(claimedIds.length, 1);
        assert.isTrue(claimedIds[0]?.startsWith("mailgun-sig:"));
        assert.strictEqual(recordedEventIds.length, 0);
        assert.strictEqual(queued.length, 1);

        const [feedbackJob] = queued;

        if (feedbackJob?._tag !== "ProcessProviderFeedback") {
          return assert.fail("Expected ProcessProviderFeedback job");
        }

        assert.isUndefined(feedbackJob.additionalClaims);

        yield* processProviderFeedback(feedbackJob).pipe(
          asQueuedFor(feedbackJob),
          Effect.provide(Layer.mergeAll(feedbackMock, unusedAlertPorts))
        );

        assert.deepStrictEqual(recordedEventIds, ["mailgun:mg-evt-1"]);
      })
  );

  it.effect(
    "drops duplicate signature replays before enqueueing and releases the claim when enqueue fails",
    () =>
      Effect.gen(function* testReplayAndRelease() {
        const claimed = new Set<string>();
        const released: string[] = [];
        let failEnqueue = true;

        const queueLayer = Layer.succeed(Queue, {
          enqueue: () =>
            failEnqueue
              ? Effect.die(new Error("transient queue failure"))
              : Effect.void,
        });

        const feedbackMock = Layer.mock(DeliveryFeedback, {
          claimMessage: (message) =>
            Effect.sync(() => {
              if (claimed.has(message.id)) {
                return false;
              }

              claimed.add(message.id);

              return true;
            }),
          releaseMessage: (id) =>
            Effect.sync(() => {
              released.push(id);
              claimed.delete(id);
            }),
        });

        const layer = Layer.mergeAll(
          makeConnectionsMock(),
          makeMailgunMock(
            Option.some({
              kind: "hard-bounce",
              providerMessageId: "<msg-retry@mg.example>",
            })
          ),
          feedbackMock,
          queueLayer
        );

        const firstExit = yield* Effect.exit(
          receiveMailgunNotification(TARGET, "{}").pipe(Effect.provide(layer))
        );

        assert.strictEqual(firstExit._tag, "Failure");
        assert.strictEqual(released.length, 1);
        assert.strictEqual(claimed.size, 0);

        failEnqueue = false;

        yield* receiveMailgunNotification(TARGET, "{}").pipe(
          Effect.provide(layer)
        );

        assert.strictEqual(claimed.size, 1);

        let replayEnqueues = 0;

        yield* receiveMailgunNotification(TARGET, "{}").pipe(
          Effect.provide(
            Layer.mergeAll(
              makeConnectionsMock(),
              makeMailgunMock(
                Option.some({
                  kind: "hard-bounce",
                  providerMessageId: "<msg-forged@mg.example>",
                })
              ),
              feedbackMock,
              Layer.succeed(Queue, {
                enqueue: () =>
                  Effect.sync(() => {
                    replayEnqueues += 1;
                  }),
              })
            )
          )
        );

        assert.strictEqual(replayEnqueues, 0);
      })
  );

  it.effect(
    "parseMailgunWebhookPayload populates expectedRecipient when present",
    () =>
      Effect.gen(function* parsesExpectedRecipient() {
        const parsed = yield* parseMailgunWebhookPayload(
          JSON.stringify({
            "event-data": {
              event: "failed",
              id: "evt-recipient",
              message: { headers: { "message-id": "<msg-r@mg.example>" } },
              recipient: "  alice@example.com  ",
              severity: "permanent",
            },
            signature: {
              signature: "a".repeat(64),
              timestamp: 1_760_000_000,
              token: "tok-r",
            },
          })
        );

        assert.deepStrictEqual(
          parsed.feedback,
          Option.some({
            expectedRecipient: "alice@example.com",
            kind: "hard-bounce",
            providerMessageId: "msg-r@mg.example",
          })
        );
      })
  );
});
