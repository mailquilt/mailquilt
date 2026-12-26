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
import { MailgunProvider } from "./mailgun-provider.ts";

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
    "enqueues signature replay claim for ignored events without touching DeliveryFeedback on the HTTP request",
    () =>
      Effect.gen(function* testIgnoredEvent() {
        const claimedIds: string[] = [];
        let recordCalls = 0;
        const { layer: queueLayer, queued } = makeCapturingQueue();

        const feedbackMock = Layer.mock(DeliveryFeedback, {
          claimMessage: (message) =>
            Effect.sync(() => {
              claimedIds.push(message.id);

              return true;
            }),
          record: () =>
            Effect.sync(() => {
              recordCalls += 1;

              return Option.none();
            }),
        });

        yield* receiveMailgunNotification(TARGET, "{}").pipe(
          Effect.provide(
            Layer.mergeAll(
              makeConnectionsMock(),
              makeMailgunMock(Option.none()),
              queueLayer
            )
          )
        );

        assert.strictEqual(claimedIds.length, 0);
        assert.strictEqual(queued.length, 1);

        const [job] = queued;
        assert.strictEqual(job?._tag, "ProcessProviderFeedback");

        if (job?._tag !== "ProcessProviderFeedback") {
          return;
        }

        const feedbackJob = job;
        assert.strictEqual(feedbackJob.items.length, 0);
        assert.strictEqual(feedbackJob.additionalClaims?.length, 1);
        assert.isTrue(
          feedbackJob.additionalClaims?.[0]?.id.startsWith("mailgun-sig:")
        );

        yield* processProviderFeedback(feedbackJob).pipe(
          asQueuedFor(feedbackJob),
          Effect.provide(Layer.mergeAll(feedbackMock, unusedAlertPorts))
        );

        assert.strictEqual(claimedIds.length, 1);
        assert.isTrue(claimedIds[0]?.startsWith("mailgun-sig:"));
        assert.strictEqual(recordCalls, 0);
      })
  );

  it.effect(
    "enqueues feedback + signature claim and passes additionalClaims to feedback.record in the worker",
    () =>
      Effect.gen(function* testFeedbackEventAtomicClaim() {
        let claimMessageCalls = 0;
        const recordedClaims: string[] = [];
        const recordedEventIds: string[] = [];
        const { layer: queueLayer, queued } = makeCapturingQueue();

        const feedbackMock = Layer.mock(DeliveryFeedback, {
          claimMessage: () =>
            Effect.sync(() => {
              claimMessageCalls += 1;

              return true;
            }),
          record: (message, _feedback, additionalClaims) =>
            Effect.sync(() => {
              recordedEventIds.push(message.id);

              for (const claim of additionalClaims ?? []) {
                recordedClaims.push(claim.id);
              }

              return Option.none();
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
              queueLayer
            )
          )
        );

        assert.strictEqual(recordedEventIds.length, 0);
        assert.strictEqual(queued.length, 1);

        const [feedbackJob] = queued;

        if (feedbackJob?._tag !== "ProcessProviderFeedback") {
          return;
        }

        yield* processProviderFeedback(feedbackJob).pipe(
          asQueuedFor(feedbackJob),
          Effect.provide(Layer.mergeAll(feedbackMock, unusedAlertPorts))
        );

        assert.strictEqual(claimMessageCalls, 0);
        assert.deepStrictEqual(recordedEventIds, ["mailgun:mg-evt-1"]);
        assert.strictEqual(recordedClaims.length, 1);
        assert.isTrue(recordedClaims[0]?.startsWith("mailgun-sig:"));
      })
  );

  it.effect(
    "does not commit the signature token before worker record fails transiently",
    () =>
      Effect.gen(function* testTransientFailurePreservesSignature() {
        const committedClaims = new Set<string>();
        let attempts = 0;
        const { layer: queueLayer, queued } = makeCapturingQueue();

        const feedbackMock = Layer.mock(DeliveryFeedback, {
          claimMessage: (message) =>
            Effect.sync(() => {
              if (committedClaims.has(message.id)) {
                return false;
              }

              committedClaims.add(message.id);

              return true;
            }),
          record: (_message, _feedback, additionalClaims) =>
            Effect.suspend(() => {
              attempts += 1;

              if (attempts === 1) {
                return Effect.die(new Error("transient db error"));
              }

              for (const claim of additionalClaims ?? []) {
                committedClaims.add(claim.id);
              }

              return Effect.succeed(Option.none());
            }),
        });

        yield* receiveMailgunNotification(TARGET, "{}").pipe(
          Effect.provide(
            Layer.mergeAll(
              makeConnectionsMock(),
              makeMailgunMock(
                Option.some({
                  kind: "hard-bounce",
                  providerMessageId: "<msg-retry@mg.example>",
                })
              ),
              queueLayer
            )
          )
        );

        const [feedbackJob] = queued;

        if (feedbackJob?._tag !== "ProcessProviderFeedback") {
          return;
        }

        const workerLayer = Layer.mergeAll(feedbackMock, unusedAlertPorts);

        const firstExit = yield* Effect.exit(
          processProviderFeedback(feedbackJob).pipe(
            asQueuedFor(feedbackJob),
            Effect.provide(workerLayer)
          )
        );

        assert.strictEqual(firstExit._tag, "Failure");
        assert.strictEqual(committedClaims.size, 0);

        yield* processProviderFeedback(feedbackJob).pipe(
          asQueuedFor(feedbackJob),
          Effect.provide(workerLayer)
        );

        assert.strictEqual(attempts, 2);
        assert.strictEqual(committedClaims.size, 1);
      })
  );
});
