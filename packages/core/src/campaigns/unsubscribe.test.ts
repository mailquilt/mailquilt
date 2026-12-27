import { assert, describe, it } from "@effect/vitest";
import {
  AutomationRunIdSchema,
  CampaignIdSchema,
  ContactIdSchema,
  OrganizationIdSchema,
  OutboundWebhookDeliveryIdSchema,
  OutboundWebhookIdSchema,
  StepIdSchema,
} from "@repo/domain";
import type { OutboundWebhookEvent } from "@repo/domain";
import { Effect, Layer, Redacted } from "effect";

import { OutboundWebhooks } from "../outbound-webhooks/outbound-webhooks.ts";
import { Queue } from "../queue/queue.ts";
import { SignedTokens, signedTokensLayer } from "../security/signed-tokens.ts";
import { stopAllEmail, unsubscribe, Unsubscribes } from "./unsubscribe.ts";
import type { UnsubscribeResult } from "./unsubscribe.ts";

const SIGNING_KEYS = Redacted.make(
  `1:${Buffer.alloc(32, 9).toString("base64")}`
);

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");

const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");

const RUN_ID = AutomationRunIdSchema.make("aur_01h455vb4pex5vsknk084sn02q");

const STEP_ID = StepIdSchema.make("stp_01h455vb4pex5vsknk084sn02q");

const WEBHOOK_ID = OutboundWebhookIdSchema.make(
  "owh_01h455vb4pex5vsknk084sn02q"
);

const DELIVERY_ID = OutboundWebhookDeliveryIdSchema.make(
  "owd_01h455vb4pex5vsknk084sn02q"
);

const tokensLayer = signedTokensLayer(SIGNING_KEYS);

const signPayload = (payload: string) =>
  Effect.gen(function* sign() {
    const tokens = yield* SignedTokens;

    return yield* tokens.sign("unsubscribe", payload);
  }).pipe(Effect.provide(tokensLayer));

const runUnsubscribe = (
  result: UnsubscribeResult,
  target: "campaign" | "automation",
  mode: "unsubscribe" | "stopAll"
) =>
  Effect.gen(function* execute() {
    const emitted: OutboundWebhookEvent[] = [];

    const token = yield* signPayload(
      target === "campaign"
        ? `${ORG_ID}.${CAMPAIGN_ID}.${CONTACT_ID}`
        : `${ORG_ID}.${RUN_ID}.${STEP_ID}.${CONTACT_ID}`
    );

    const webhooksLayer = Layer.mock(OutboundWebhooks, {
      createDeliveriesForEvent: (eventType, _payload, onCreated) =>
        Effect.gen(function* captureEvent() {
          emitted.push(eventType);
          yield* onCreated([
            { deliveryId: DELIVERY_ID, webhookId: WEBHOOK_ID },
          ]);

          return 1;
        }),
    });

    const queueLayer = Layer.succeed(Queue, {
      enqueue: () => Effect.void,
    });

    const unsubscribesLayer = Layer.mock(Unsubscribes, {
      optOut: () => Effect.succeed(result),
      optOutFromAutomation: () => Effect.succeed(result),
      unsubscribe: () => Effect.succeed(result),
      unsubscribeFromAutomation: () => Effect.succeed(result),
    });

    const action =
      mode === "stopAll"
        ? stopAllEmail(token, { oneClick: true })
        : unsubscribe(token, { oneClick: true });

    const outcome = yield* action.pipe(
      Effect.provide(
        Layer.mergeAll(
          tokensLayer,
          webhooksLayer,
          queueLayer,
          unsubscribesLayer
        )
      ),
      Effect.result
    );

    return { emitted, outcome };
  });

describe("unsubscribe outbound webhook emission", () => {
  it.effect(
    "emits contact.opted_out for segment/hybrid campaigns and non-list automations, and contact.unsubscribed for list unsubscribes",
    () =>
      Effect.gen(function* verifyEventTypes() {
        const listCampaign = yield* runUnsubscribe(
          { action: "list-unsubscribe", changed: true, found: true },
          "campaign",
          "unsubscribe"
        );

        const optOutCampaign = yield* runUnsubscribe(
          { action: "opt-out", changed: true, found: true },
          "campaign",
          "unsubscribe"
        );

        const listAutomation = yield* runUnsubscribe(
          { action: "list-unsubscribe", changed: true, found: true },
          "automation",
          "unsubscribe"
        );

        const optOutAutomation = yield* runUnsubscribe(
          { action: "opt-out", changed: true, found: true },
          "automation",
          "unsubscribe"
        );

        assert.deepStrictEqual(listCampaign.emitted, ["contact.unsubscribed"]);
        assert.deepStrictEqual(optOutCampaign.emitted, ["contact.opted_out"]);
        assert.deepStrictEqual(listAutomation.emitted, [
          "contact.unsubscribed",
        ]);
        assert.deepStrictEqual(optOutAutomation.emitted, ["contact.opted_out"]);
      })
  );

  it.effect(
    "suppresses outbound webhooks when an already-unsubscribed or already-opted-out link is replayed",
    () =>
      Effect.gen(function* verifyNoOpReplays() {
        const replayListCampaign = yield* runUnsubscribe(
          { action: "list-unsubscribe", changed: false, found: true },
          "campaign",
          "unsubscribe"
        );

        const replayOptOutCampaign = yield* runUnsubscribe(
          { action: "opt-out", changed: false, found: true },
          "campaign",
          "unsubscribe"
        );

        const replayStopAll = yield* runUnsubscribe(
          { action: "opt-out", changed: false, found: true },
          "campaign",
          "stopAll"
        );

        const replayAutomationOptOut = yield* runUnsubscribe(
          { action: "opt-out", changed: false, found: true },
          "automation",
          "unsubscribe"
        );

        assert.strictEqual(replayListCampaign.outcome._tag, "Success");
        assert.strictEqual(replayOptOutCampaign.outcome._tag, "Success");
        assert.strictEqual(replayStopAll.outcome._tag, "Success");
        assert.strictEqual(replayAutomationOptOut.outcome._tag, "Success");
        assert.deepStrictEqual(replayListCampaign.emitted, []);
        assert.deepStrictEqual(replayOptOutCampaign.emitted, []);
        assert.deepStrictEqual(replayStopAll.emitted, []);
        assert.deepStrictEqual(replayAutomationOptOut.emitted, []);
      })
  );

  it.effect(
    "fails with InvalidToken and emits zero webhooks when the unsubscribe target is missing",
    () =>
      Effect.gen(function* verifyMissingTarget() {
        const missing = yield* runUnsubscribe(
          { found: false },
          "campaign",
          "unsubscribe"
        );

        assert.strictEqual(missing.outcome._tag, "Failure");

        if (missing.outcome._tag === "Failure") {
          assert.strictEqual(missing.outcome.failure._tag, "InvalidToken");
        }

        assert.deepStrictEqual(missing.emitted, []);
      })
  );
});
