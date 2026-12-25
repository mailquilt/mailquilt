import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect, Redacted } from "effect";

import { encodeUtf8 } from "../../shared/utf8.ts";
import {
  RecordingSendGridProviderLive,
  SendGridOutbox,
} from "./sendgrid-outbox.ts";
import { SendGridProvider } from "./sendgrid-provider.ts";

describe("RecordingSendGridProviderLive.verifyWebhook", () => {
  it.effect(
    "ignores SendGrid deferred retry events while mapping dropped to hard-bounce",
    () =>
      Effect.gen(function* verifyDeferredSkipped() {
        const provider = yield* SendGridProvider;
        const outbox = yield* SendGridOutbox;
        const now = DateTime.makeUnsafe("2026-12-20T10:00:00Z");

        const timestampHeader = String(
          Math.floor(DateTime.toEpochMillis(now) / 1000)
        );

        const rawBodyBytes = encodeUtf8(
          JSON.stringify([
            {
              event: "deferred",
              sg_event_id: "ev_def_1",
              sg_message_id: "sg_msg_1.recvd-1",
            },
            {
              event: "dropped",
              sg_event_id: "ev_drop_1",
              sg_message_id: "sg_msg_2.recvd-2",
            },
            {
              event: "bounce",
              sg_event_id: "ev_soft_1",
              sg_message_id: "sg_msg_3.recvd-3",
              status: "4.2.2",
              type: "bounce",
            },
          ])
        );

        const signatureHeader = yield* outbox.signWebhook(
          timestampHeader,
          rawBodyBytes
        );

        const verified = yield* provider.verifyWebhook({
          now,
          publicKeyBase64: Redacted.make(outbox.defaultPublicKeyBase64),
          rawBodyBytes,
          signatureHeader,
          timestampHeader,
        });

        assert.deepStrictEqual(verified.items, [
          {
            eventId: "ev_drop_1",
            feedback: { kind: "hard-bounce", providerMessageId: "sg_msg_2" },
          },
          {
            eventId: "ev_soft_1",
            feedback: { kind: "soft-bounce", providerMessageId: "sg_msg_3" },
          },
        ]);
      }).pipe(Effect.provide(RecordingSendGridProviderLive))
  );
});
