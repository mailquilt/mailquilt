import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";

import { parseSendGridWebhookPayload } from "./sendgrid-provider.ts";

describe(parseSendGridWebhookPayload, () => {
  it.effect(
    "populates expectedRecipient and classifies SendGrid dropped reasons",
    () =>
      Effect.gen(function* parsesDroppedAndRecipient() {
        const items = yield* parseSendGridWebhookPayload(
          JSON.stringify([
            {
              email: "  spam@example.com  ",
              event: "dropped",
              reason: "Spam Reporting Address",
              sg_event_id: "ev_spam_drop",
              sg_message_id: "sg_1.filterdrecv-1",
            },
            {
              email: "unsub@example.com",
              event: "dropped",
              reason: "Unsubscribed Address",
              sg_event_id: "ev_unsub_drop",
              sg_message_id: "sg_2.filterdrecv-1",
            },
            {
              email: "bounced@example.com",
              event: "dropped",
              reason: "Bounced Address",
              sg_event_id: "ev_bounce_drop",
              sg_message_id: "sg_3.filterdrecv-1",
            },
          ])
        );

        assert.deepStrictEqual(items, [
          {
            eventId: "ev_spam_drop",
            feedback: {
              expectedRecipient: "spam@example.com",
              kind: "complaint",
              providerMessageId: "sg_1",
            },
          },
          {
            eventId: "ev_bounce_drop",
            feedback: {
              expectedRecipient: "bounced@example.com",
              kind: "hard-bounce",
              providerMessageId: "sg_3",
            },
          },
        ]);
      })
  );
});
