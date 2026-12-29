import { assert, describe, it } from "@effect/vitest";
import {
  ContactIdSchema,
  EMPTY_INCOMING_WEBHOOK_MAPPING,
  EventIdSchema,
  IncomingWebhookIdSchema,
  ListIdSchema,
  MAX_INCOMING_WEBHOOK_DELIVERY_DETAIL_LENGTH,
  OrganizationIdSchema,
  TagIdSchema,
} from "@repo/domain";
import type {
  IncomingWebhookAuthMode,
  IncomingWebhookMapping,
  JsonValue,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option, Redacted, Ref } from "effect";
import { Mac, SecureRandom } from "effect/crypto";
import { Base64 } from "effect/encoding";

import { Automations } from "../automations/automations-port.ts";
import type { AutomationTriggerSignal } from "../automations/automations-port.ts";
import { BillingAccounts } from "../billing/billing.ts";
import { Queue } from "../queue/queue.ts";
import { RateLimiter } from "../security/rate-limiter.ts";
import { encodeUtf8 } from "../shared/utf8.ts";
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

interface RecordedDeliveryCall {
  readonly detail: string;
  readonly outcome: string;
}

const signStandardWebhook = (
  keyBytes: Uint8Array,
  webhookId: string,
  timestampSeconds: number,
  rawBody: string
) =>
  Effect.gen(function* computeStdSig() {
    const mac = yield* Mac.Mac;
    const key = yield* Mac.key(Mac.hmacSha256, keyBytes);

    const digest = yield* mac.sign(
      key,
      encodeUtf8(`${webhookId}.${timestampSeconds}.${rawBody}`)
    );

    return `v1,${Base64.encode(digest)}`;
  }).pipe(
    Effect.provide(Mac.layerWebCrypto),
    Effect.provide(SecureRandom.layerWebCrypto),
    Effect.orDie
  );

const runReceive = (options: {
  readonly applyResult: ApplyIncomingWebhookResult;
  readonly authHeader?: string | null;
  readonly authMode?: IncomingWebhookAuthMode;
  readonly body?: JsonValue;
  readonly captureMode?: boolean;
  readonly extraHeaders?: Record<string, string>;
  readonly headers?: Record<string, string>;
  readonly mapping?: IncomingWebhookMapping;
  readonly rawBody?: string;
  readonly secret?: string;
}) =>
  Effect.gen(function* executeReceive() {
    const emitted = yield* Ref.make<readonly AutomationTriggerSignal[]>([]);
    const enqueuedCount = yield* Ref.make(0);
    const deliveries = yield* Ref.make<readonly RecordedDeliveryCall[]>([]);
    const applyCalls = yield* Ref.make<readonly RecordedApplyCall[]>([]);
    const samplesRecorded = yield* Ref.make(0);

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
              authMode: options.authMode ?? ("shared-secret" as const),
              captureMode: options.captureMode ?? false,
              enabled: true,
              id: WEBHOOK_ID,
              mapping,
              secret: Redacted.make(options.secret ?? SHARED_SECRET),
            })
          ),
        recordDelivery: (entry) =>
          Ref.update(deliveries, (list) => [
            ...list,
            { detail: entry.detail, outcome: entry.outcome },
          ]),
        recordSample: () => Ref.update(samplesRecorded, (count) => count + 1),
      })
    );

    const requestHeaders =
      options.headers ??
      ({
        ...(options.authHeader
          ? { [options.authHeader]: options.secret ?? SHARED_SECRET }
          : { "X-Mailquilt-Secret": options.secret ?? SHARED_SECRET }),
        ...options.extraHeaders,
      } satisfies Record<string, string>);

    const result = yield* receiveIncomingWebhook(
      { organizationId: ORG_ID, webhookId: WEBHOOK_ID },
      options.rawBody ??
        JSON.stringify(options.body ?? { email: "ada@example.com" }),
      requestHeaders
    ).pipe(Effect.provide(layers));

    const recordedDeliveries = yield* Ref.get(deliveries);

    return {
      applyCalls: yield* Ref.get(applyCalls),
      deliveries: recordedDeliveries.map((entry) => entry.outcome),
      deliveryEntries: recordedDeliveries,
      emitted: yield* Ref.get(emitted),
      enqueuedCount: yield* Ref.get(enqueuedCount),
      result,
      samplesRecorded: yield* Ref.get(samplesRecorded),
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

  it.effect(
    "binds standard-webhooks deduplication ID to the verified header family across webhook-* and svix-* headers",
    () =>
      Effect.gen(function* bindVerifiedStandardWebhookId() {
        const rawKey = new Uint8Array(24).fill(3);
        const secret = `whsec_${Base64.encode(rawKey)}`;
        const now = yield* DateTime.now;
        const nowSeconds = Math.floor(DateTime.toEpochMillis(now) / 1000);
        const rawBody = JSON.stringify({ email: "ada@example.com" });
        const webhookId = "msg_verified_family_1";

        const sig = yield* signStandardWebhook(
          rawKey,
          webhookId,
          nowSeconds,
          rawBody
        );

        const presetMapping: IncomingWebhookMapping = {
          ...EMPTY_INCOMING_WEBHOOK_MAPPING,
          deduplication: { header: "webhook-id", source: "header" },
          emailPath: "email",
        };

        const webhookRes = yield* runReceive({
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
          authMode: "standard-webhooks",
          headers: {
            "webhook-id": webhookId,
            "webhook-signature": sig,
            "webhook-timestamp": String(nowSeconds),
          },
          mapping: presetMapping,
          rawBody,
          secret,
        });

        const svixRes = yield* runReceive({
          applyResult: { duplicate: true, outcome: null },
          authMode: "standard-webhooks",
          headers: {
            "svix-id": webhookId,
            "svix-signature": sig,
            "svix-timestamp": String(nowSeconds),
          },
          mapping: presetMapping,
          rawBody,
          secret,
        });

        assert.strictEqual(
          webhookRes.applyCalls[0]?.deduplicationId,
          webhookId
        );
        assert.strictEqual(svixRes.applyCalls[0]?.deduplicationId, webhookId);

        const mixedFailure = yield* runReceive({
          applyResult: { duplicate: false, outcome: null },
          authMode: "standard-webhooks",
          headers: {
            "svix-id": webhookId,
            "svix-signature": sig,
            "svix-timestamp": String(nowSeconds),
            "webhook-id": "msg_unverified_swap",
          },
          mapping: presetMapping,
          rawBody,
          secret,
        }).pipe(Effect.flip);

        assert.strictEqual(
          mixedFailure._tag,
          "InvalidIncomingWebhookSignature"
        );
      })
  );

  it.effect(
    "truncates long event routing paths in ignored delivery details within the 240-char limit",
    () =>
      Effect.gen(function* boundRoutingPathDetail() {
        const longPath = `data.${"a".repeat(220)}.type`;

        assert.isBelow(longPath.length, 257);
        assert.isAbove(longPath.length, 200);

        const res = yield* runReceive({
          applyResult: { duplicate: false, outcome: null },
          body: { email: "ada@example.com" },
          mapping: {
            ...EMPTY_INCOMING_WEBHOOK_MAPPING,
            emailPath: "email",
            eventRouting: {
              path: longPath,
              properties: {},
              rules: [],
              source: "body",
            },
          },
        });

        assert.strictEqual(res.result.status, "ignored");
        assert.strictEqual(res.deliveryEntries.length, 1);
        assert.isAtMost(
          res.deliveryEntries[0]?.detail.length ?? 0,
          MAX_INCOMING_WEBHOOK_DELIVERY_DETAIL_LENGTH
        );
      })
  );

  it.effect(
    "rejects JSON bodies containing embedded NUL characters in values or keys before sample storage",
    () =>
      Effect.gen(function* rejectEmbeddedNul() {
        for (const rawBody of [
          '{"email":"ada@example.com","note":"hi\\u0000there"}',
          '{"email":"ada@example.com","bad\\u0000key":"value"}',
        ]) {
          const failure = yield* runReceive({
            applyResult: { duplicate: false, outcome: null },
            captureMode: true,
            rawBody,
          }).pipe(Effect.flip);

          assert.strictEqual(failure._tag, "InvalidIncomingWebhookPayload");
        }
      })
  );
});
