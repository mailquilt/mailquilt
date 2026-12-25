import { assert, describe, it } from "@effect/vitest";
import {
  ContactIdSchema,
  EventIdSchema,
  IncomingWebhookIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  TagIdSchema,
} from "@repo/domain";
import { Effect, Layer, Option, Redacted, Ref } from "effect";

import { Automations } from "../automations/automations-port.ts";
import type { AutomationTriggerSignal } from "../automations/automations-port.ts";
import { BillingAccounts } from "../billing/billing.ts";
import { Queue } from "../queue/queue.ts";
import { RateLimiter } from "../security/rate-limiter.ts";
import {
  IncomingWebhooks,
  receiveIncomingWebhook,
} from "./incoming-webhooks.ts";
import type { AppliedIncomingWebhookOutcome } from "./incoming-webhooks.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const WEBHOOK_ID = IncomingWebhookIdSchema.make(
  "whk_01h455vb4pex5vsknk084sn02q"
);

const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const TAG_NEW = TagIdSchema.make("tag_01h455vb4pex5vsknk084sn001");
const EVENT_ID = EventIdSchema.make("evt_01h455vb4pex5vsknk084sn02q");
const SHARED_SECRET = "test-token";

const runReceive = (applied: AppliedIncomingWebhookOutcome | null) =>
  Effect.gen(function* executeReceive() {
    const emitted = yield* Ref.make<readonly AutomationTriggerSignal[]>([]);
    const enqueuedCount = yield* Ref.make(0);

    const layers = Layer.mergeAll(
      Layer.mock(RateLimiter, {
        consume: () =>
          Effect.succeed({
            allowed: true,
            limit: 60,
            remaining: 10,
            resetSeconds: 60,
          }),
      }),
      Layer.mock(BillingAccounts, {
        isOrganizationReadOnly: () => Effect.succeed(false),
      }),
      Layer.mock(Queue, {
        enqueue: (jobs) =>
          Ref.update(enqueuedCount, (count) => count + jobs.length),
      }),
      Layer.mock(Automations, {
        enrollMatching: (signal, _options, onEnrolled) =>
          Ref.update(emitted, (existing) => [...existing, signal]).pipe(
            Effect.andThen(onEnrolled([])),
            Effect.as([])
          ),
      }),
      Layer.mock(IncomingWebhooks, {
        applyMapping: () => Effect.succeed(applied),
        loadForIngestion: () =>
          Effect.succeed(
            Option.some({
              authHeader: null,
              authMode: "shared-secret" as const,
              captureMode: false,
              enabled: true,
              id: WEBHOOK_ID,
              mapping: {
                customFields: {},
                dynamicTagPath: null,
                emailPath: "email",
                event: {
                  name: "form_submitted",
                  properties: {},
                },
                listId: LIST_ID,
                tagIds: [TAG_NEW],
              },
              secret: Redacted.make(SHARED_SECRET),
            })
          ),
      })
    );

    const result = yield* receiveIncomingWebhook(
      { organizationId: ORG_ID, webhookId: WEBHOOK_ID },
      JSON.stringify({ email: "ada@example.com" }),
      { "X-Mailquilt-Secret": SHARED_SECRET }
    ).pipe(Effect.provide(layers));

    return {
      emitted: yield* Ref.get(emitted),
      enqueuedCount: yield* Ref.get(enqueuedCount),
      result,
    };
  });

describe("receiveIncomingWebhook automation triggers", () => {
  it.effect(
    "emits field_changed, list_joined, tag_added, and event_recorded when newly applied",
    () =>
      Effect.gen(function* emitAll() {
        const { emitted, result } = yield* runReceive({
          addedTagIds: [TAG_NEW],
          changedFields: [{ key: "plan", value: "pro" }],
          contactId: CONTACT_ID,
          event: {
            id: EVENT_ID,
            name: "form_submitted",
            properties: {},
          },
          joinedListId: LIST_ID,
        });

        assert.strictEqual(result.status, "processed");
        assert.deepStrictEqual(emitted, [
          {
            contactId: CONTACT_ID,
            fieldKey: "plan",
            kind: "field_changed",
            value: "pro",
          },
          { contactId: CONTACT_ID, kind: "list_joined", listId: LIST_ID },
          { contactId: CONTACT_ID, kind: "tag_added", tagId: TAG_NEW },
          {
            contactId: CONTACT_ID,
            eventId: EVENT_ID,
            eventName: "form_submitted",
            eventProperties: {},
            kind: "event_recorded",
          },
        ]);
      })
  );

  it.effect(
    "skips list_joined and tag_added when pending double opt-in, already subscribed, or tags already attached",
    () =>
      Effect.gen(function* skipDuplicates() {
        const { emitted, result } = yield* runReceive({
          addedTagIds: [],
          changedFields: [],
          contactId: CONTACT_ID,
          event: null,
          joinedListId: null,
        });

        assert.strictEqual(result.status, "processed");
        assert.deepStrictEqual(emitted, []);
      })
  );
});
