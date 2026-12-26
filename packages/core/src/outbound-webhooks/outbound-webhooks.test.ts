import { assert, describe, it } from "@effect/vitest";
import {
  OrganizationIdSchema,
  OutboundWebhookDeliveryIdSchema,
  OutboundWebhookIdSchema,
} from "@repo/domain";
import { Effect, Layer, Option, Redacted } from "effect";

import { DeliverOutboundWebhook } from "./deliver-outbound-webhook.ts";
import {
  deliverOutboundWebhook,
  OutboundWebhooks,
  OutboundWebhookSender,
  sanitizeOutboundWebhookText,
} from "./outbound-webhooks.ts";
import type {
  OutboundWebhookAttemptUpdate,
  OutboundWebhookSendOutcome,
} from "./outbound-webhooks.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const WEBHOOK_ID = OutboundWebhookIdSchema.make(
  "owh_01h455vb4pex5vsknk084sn02q"
);

const DELIVERY_ID = OutboundWebhookDeliveryIdSchema.make(
  "owd_01h455vb4pex5vsknk084sn02q"
);

const runDelivery = (outcome: OutboundWebhookSendOutcome, attempt = 5) =>
  Effect.gen(function* runOneAttempt() {
    const recorded: OutboundWebhookAttemptUpdate[] = [];

    const webhooksLayer = Layer.mock(OutboundWebhooks, {
      getDeliveryForDispatch: () =>
        Effect.succeed(
          Option.some({
            attemptCount: attempt - 1,
            deliveryId: DELIVERY_ID,
            enabled: true,
            eventType: "webhook.test" as const,
            maxAttempts: 5,
            payload: { event: "webhook.test" },
            secret: Option.some(Redacted.make("whsec_aaaa_aaaa_aaaa_0000")),
            status: "pending" as const,
            url: "https://hooks.example.com/events",
            webhookId: WEBHOOK_ID,
          })
        ),
      recordDeliveryAttempt: (update) =>
        Effect.sync(() => {
          recorded.push(update);
        }),
    });

    const senderLayer = Layer.mock(OutboundWebhookSender, {
      send: () => Effect.succeed(outcome),
    });

    yield* deliverOutboundWebhook(
      new DeliverOutboundWebhook({
        deliveryId: DELIVERY_ID,
        organizationId: ORG_ID,
        webhookId: WEBHOOK_ID,
      }),
      attempt
    ).pipe(Effect.provide(Layer.mergeAll(webhooksLayer, senderLayer)));

    return recorded;
  });

describe("outbound webhook diagnostics scrubbing and status clamping", () => {
  it("strips NUL bytes and control characters, normalizes CR/LF, and redacts whsec_ and sensitive headers", () => {
    const raw =
      "HTTP/1.1 500\r\n" +
      "Set-Cookie: session=abc123; HttpOnly\r\n" +
      "Cookie: sid=xyz789\n" +
      "X-API-Key: super-secret-key\n" +
      "body=ok\u0000\u0007\u001B whsec_aaaa_aaaa_aaaa_1111";

    const scrubbed = sanitizeOutboundWebhookText(raw);

    assert.isFalse(scrubbed.includes("\u0000"));
    assert.isFalse(scrubbed.includes("\u0007"));
    assert.isFalse(scrubbed.includes("\u001B"));
    assert.isFalse(scrubbed.includes("\r"));
    assert.isFalse(scrubbed.includes("\n"));
    assert.isFalse(scrubbed.includes("abc123"));
    assert.isFalse(scrubbed.includes("xyz789"));
    assert.isFalse(scrubbed.includes("super-secret-key"));
    assert.isFalse(scrubbed.includes("whsec_aaaa_aaaa_aaaa_1111"));
    assert.isTrue(scrubbed.includes("Set-Cookie: [redacted]"));
    assert.isTrue(scrubbed.includes("Cookie: [redacted]"));
    assert.isTrue(scrubbed.includes("X-API-Key: [redacted]"));
    assert.isTrue(scrubbed.includes("body=ok [redacted]"));
  });

  it.effect(
    "clamps out-of-range HTTP status 0 and 600 to null and strips NUL bytes before saving attempt",
    () =>
      Effect.gen(function* verifyClampingAndNulScrubbing() {
        const zeroStatus = yield* runDelivery({
          errorMessage: "Bad status\u0000 with whsec_aaaa_aaaa_aaaa_2222",
          httpStatus: 0,
          ok: false,
          responseSnippet:
            "prefix\u0000suffix\r\nSet-Cookie: auth=secret\r\nwhsec_aaaa_aaaa_aaaa_3333",
        });

        const sixHundredStatus = yield* runDelivery({
          errorMessage: "Out of range status",
          httpStatus: 600,
          ok: false,
          responseSnippet: "x-api-key: hidden-token",
        });

        assert.strictEqual(zeroStatus.length, 1);
        assert.strictEqual(zeroStatus[0]?.httpStatus, null);
        assert.strictEqual(zeroStatus[0]?.status, "failed");
        assert.isFalse(zeroStatus[0]?.errorMessage?.includes("\u0000"));
        assert.isFalse(zeroStatus[0]?.errorMessage?.includes("whsec_"));
        assert.isFalse(zeroStatus[0]?.responseSnippet?.includes("\u0000"));
        assert.isFalse(zeroStatus[0]?.responseSnippet?.includes("auth=secret"));
        assert.isFalse(zeroStatus[0]?.responseSnippet?.includes("whsec_"));

        assert.strictEqual(sixHundredStatus.length, 1);
        assert.strictEqual(sixHundredStatus[0]?.httpStatus, null);
        assert.isFalse(
          sixHundredStatus[0]?.responseSnippet?.includes("hidden-token")
        );
      })
  );
});
