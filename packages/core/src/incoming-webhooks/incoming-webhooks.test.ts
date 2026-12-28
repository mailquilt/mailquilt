import { assert, describe, it } from "@effect/vitest";
import {
  ContactIdSchema,
  EMPTY_INCOMING_WEBHOOK_MAPPING,
  EventIdSchema,
  IncomingWebhookIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  TagIdSchema,
} from "@repo/domain";
import type { IncomingWebhookMapping, JsonValue } from "@repo/domain";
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
import type {
  AppliedIncomingWebhookOutcome,
  ApplyIncomingWebhookResult,
} from "./incoming-webhooks.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const WEBHOOK_ID = IncomingWebhookIdSchema.make(
  "whk_01h455vb4pex5vsknk084sn02q"
);

const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const TAG_NEW = TagIdSchema.make("tag_01h455vb4pex5vsknk084sn001");
const EVENT_ID = EventIdSchema.make("evt_01h455vb4pex5vsknk084sn02q");
const SHARED_SECRET = "test-token";

interface RecordedApplyCall {
  readonly deduplicationId: string | null;
  readonly email: string;
  readonly eventName: string | null;
}

const runReceive = (options: {
  readonly applyResult: ApplyIncomingWebhookResult;
  readonly authHeader?: string | null;
  readonly body?: JsonValue;
  readonly extraHeaders?: Record<string, string>;
  readonly mapping?: IncomingWebhookMapping;
}) =>
  Effect.gen(function* executeReceive() {
    const emitted = yield* Ref.make<readonly AutomationTriggerSignal[]>([]);
    const enqueuedCount = yield* Ref.make(0);
    const deliveries = yield* Ref.make<readonly string[]>([]);
    const applyCalls = yield* Ref.make<readonly RecordedApplyCall[]>([]);

    const mapping: IncomingWebhookMapping = options.mapping ?? {
      ...EMPTY_INCOMING_WEBHOOK_MAPPING,
      emailPath: "email",
      event: {
        name: "form_submitted",
        properties: {},
      },
      listId: LIST_ID,
      tagIds: [TAG_NEW],
    };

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
        applyMapping: (input) =>
          Ref.update(applyCalls, (calls) => [
            ...calls,
            {
              deduplicationId: input.deduplicationId ?? null,
              email: input.email,
              eventName: input.event?.name ?? null,
            },
          ]).pipe(Effect.as(options.applyResult)),
        loadForIngestion: () =>
          Effect.succeed(
            Option.some({
              authHeader: options.authHeader ?? null,
              authMode: "shared-secret" as const,
              captureMode: false,
              enabled: true,
              id: WEBHOOK_ID,
              mapping,
              secret: Redacted.make(SHARED_SECRET),
            })
          ),
        recordDelivery: (entry) =>
          Ref.update(deliveries, (list) => [...list, entry.outcome]),
      })
    );

    const result = yield* receiveIncomingWebhook(
      { organizationId: ORG_ID, webhookId: WEBHOOK_ID },
      JSON.stringify(options.body ?? { email: "ada@example.com" }),
      {
        ...(options.authHeader
          ? { [options.authHeader]: SHARED_SECRET }
          : { "X-Mailquilt-Secret": SHARED_SECRET }),
        ...options.extraHeaders,
      }
    ).pipe(Effect.provide(layers));

    return {
      applyCalls: yield* Ref.get(applyCalls),
      deliveries: yield* Ref.get(deliveries),
      emitted: yield* Ref.get(emitted),
      enqueuedCount: yield* Ref.get(enqueuedCount),
      result,
    };
  });

describe("receiveIncomingWebhook automation triggers, routing, fallbacks, and deduplication", () => {
  it.effect(
    "emits field_changed, list_joined, tag_added, and event_recorded when newly applied",
    () =>
      Effect.gen(function* emitAll() {
        const applied: AppliedIncomingWebhookOutcome = {
          addedTagIds: [TAG_NEW],
          changedFields: [{ key: "plan", value: "pro" }],
          contactId: CONTACT_ID,
          event: {
            id: EVENT_ID,
            name: "form_submitted",
            properties: {},
          },
          joinedListId: LIST_ID,
        };

        const { emitted, result } = yield* runReceive({
          applyResult: { duplicate: false, outcome: applied },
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
          applyResult: {
            duplicate: false,
            outcome: {
              addedTagIds: [],
              changedFields: [],
              contactId: CONTACT_ID,
              event: null,
              joinedListId: null,
            },
          },
        });

        assert.strictEqual(result.status, "processed");
        assert.deepStrictEqual(emitted, []);
      })
  );

  it.effect(
    "routes mapped events from body or header, ignores unmapped events, uses fallback email paths, and suppresses triggers on duplicates",
    () =>
      Effect.gen(function* verifyRoutingFallbackAndDedup() {
        const routingMapping: IncomingWebhookMapping = {
          ...EMPTY_INCOMING_WEBHOOK_MAPPING,
          deduplication: { header: "webhook-id", source: "header" },
          emailPath: "data.customer.email",
          eventRouting: {
            path: "event_type",
            properties: {},
            rules: [
              {
                incomingEvent: "transaction.payment_failed",
                mailquiltEvent: "payment_failed",
              },
            ],
            source: "body",
          },
          fallbackEmailPaths: ["data.billing_details.email"],
        };

        const matched = yield* runReceive({
          applyResult: {
            duplicate: false,
            outcome: {
              addedTagIds: [],
              changedFields: [],
              contactId: CONTACT_ID,
              event: {
                id: EVENT_ID,
                name: "payment_failed",
                properties: {},
              },
              joinedListId: null,
            },
          },
          body: {
            data: {
              billing_details: { email: "fallback@example.com" },
              customer: { email: null },
            },
            event_type: "transaction.payment_failed",
          },
          extraHeaders: { "Webhook-Id": "msg_dedup_1" },
          mapping: routingMapping,
        });

        assert.strictEqual(matched.result.status, "processed");
        assert.deepStrictEqual(matched.applyCalls, [
          {
            deduplicationId: "msg_dedup_1",
            email: "fallback@example.com",
            eventName: "payment_failed",
          },
        ]);
        assert.strictEqual(matched.emitted.length, 1);

        const ignored = yield* runReceive({
          applyResult: { duplicate: false, outcome: null },
          body: {
            data: { billing_details: { email: "fallback@example.com" } },
            event_type: "customer.updated",
          },
          extraHeaders: { "Webhook-Id": "msg_dedup_2" },
          mapping: routingMapping,
        });

        assert.strictEqual(ignored.result.status, "ignored");
        assert.deepStrictEqual(ignored.applyCalls, []);
        assert.deepStrictEqual(ignored.deliveries, ["ignored"]);

        const duplicate = yield* runReceive({
          applyResult: { duplicate: true, outcome: null },
          body: {
            data: { billing_details: { email: "fallback@example.com" } },
            event_type: "transaction.payment_failed",
          },
          extraHeaders: { "Webhook-Id": "msg_dedup_1" },
          mapping: routingMapping,
        });

        assert.strictEqual(duplicate.result.status, "duplicate");
        assert.deepStrictEqual(duplicate.emitted, []);
      })
  );

  it.effect(
    "blocks reading sensitive or auth-colliding headers at runtime for event routing and deduplication",
    () =>
      Effect.gen(function* blockSensitiveRuntimeHeaders() {
        const collidingMapping: IncomingWebhookMapping = {
          ...EMPTY_INCOMING_WEBHOOK_MAPPING,
          deduplication: { header: "X-Auth-Header", source: "header" },
          emailPath: "email",
          eventRouting: {
            header: "X-Auth-Header",
            properties: {},
            rules: [],
            source: "header",
          },
        };

        const blocked = yield* runReceive({
          applyResult: { duplicate: false, outcome: null },
          authHeader: "X-Auth-Header",
          body: { email: "ada@example.com" },
          mapping: collidingMapping,
        });

        assert.strictEqual(blocked.result.status, "ignored");
        assert.deepStrictEqual(blocked.applyCalls, []);
      })
  );

  it.effect(
    "hashes overlong deduplication IDs (>255 chars) into a bounded sha256 key instead of bypassing deduplication",
    () =>
      Effect.gen(function* hashLongDedupId() {
        const longId = "evt_".concat("x".repeat(400));

        const res = yield* runReceive({
          applyResult: {
            duplicate: false,
            outcome: {
              addedTagIds: [],
              changedFields: [],
              contactId: CONTACT_ID,
              event: null,
              joinedListId: null,
            },
          },
          body: { email: "ada@example.com", id: longId },
          mapping: {
            ...EMPTY_INCOMING_WEBHOOK_MAPPING,
            deduplication: { path: "id", source: "body" },
            emailPath: "email",
          },
        });

        assert.strictEqual(res.result.status, "processed");
        assert.strictEqual(res.applyCalls.length, 1);

        const dedupId = res.applyCalls[0]?.deduplicationId ?? "";

        assert.isTrue(dedupId.startsWith("sha256:"));
        assert.strictEqual(dedupId.length, 71);
      })
  );
});
