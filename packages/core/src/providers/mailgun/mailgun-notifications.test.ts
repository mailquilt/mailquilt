import { assert, describe, it } from "@effect/vitest";
import { OrganizationIdSchema, ProviderConnectionIdSchema } from "@repo/domain";
import { DateTime, Effect, Layer, Option, Redacted } from "effect";

import { DeliveryFeedback } from "../../delivery/delivery-feedback.ts";
import { SystemMailer } from "../../instance/system-mailer.ts";
import { Organizations } from "../../organizations/organizations.ts";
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

describe("Mailgun notification webhook handler", () => {
  it.effect(
    "claims signature token via claimMessage only for ignored events",
    () =>
      Effect.gen(function* testIgnoredEvent() {
        const claimedIds: string[] = [];
        let recordCalls = 0;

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
              feedbackMock,
              unusedAlertPorts
            )
          )
        );

        assert.strictEqual(claimedIds.length, 1);
        assert.isTrue(claimedIds[0]?.startsWith("mailgun-sig:"));
        assert.strictEqual(recordCalls, 0);
      })
  );

  it.effect(
    "passes signature token inside additionalClaims to feedback.record instead of pre-committing via claimMessage",
    () =>
      Effect.gen(function* testFeedbackEventAtomicClaim() {
        let claimMessageCalls = 0;
        const recordedClaims: string[] = [];
        const recordedEventIds: string[] = [];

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
              feedbackMock,
              unusedAlertPorts
            )
          )
        );

        assert.strictEqual(claimMessageCalls, 0);
        assert.deepStrictEqual(recordedEventIds, ["mailgun:mg-evt-1"]);
        assert.strictEqual(recordedClaims.length, 1);
        assert.isTrue(recordedClaims[0]?.startsWith("mailgun-sig:"));
      })
  );

  it.effect(
    "does not commit the signature token before record fails transiently",
    () =>
      Effect.gen(function* testTransientFailurePreservesSignature() {
        const committedClaims = new Set<string>();
        let attempts = 0;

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

        const layer = Layer.mergeAll(
          makeConnectionsMock(),
          makeMailgunMock(
            Option.some({
              kind: "hard-bounce",
              providerMessageId: "<msg-retry@mg.example>",
            })
          ),
          feedbackMock,
          unusedAlertPorts
        );

        const firstExit = yield* Effect.exit(
          receiveMailgunNotification(TARGET, "{}").pipe(Effect.provide(layer))
        );

        assert.strictEqual(firstExit._tag, "Failure");
        assert.strictEqual(committedClaims.size, 0);

        yield* receiveMailgunNotification(TARGET, "{}").pipe(
          Effect.provide(layer)
        );

        assert.strictEqual(attempts, 2);
        assert.strictEqual(committedClaims.size, 1);
      })
  );
});
