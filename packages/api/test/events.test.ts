import { assert, layer } from "@effect/vitest";
import {
  EventRetention,
  maintainContactEventPartitions,
  pruneExpiredContactEventIdempotencyKeys,
} from "@repo/core";
import {
  ContactIdSchema,
  MAX_EVENT_PROPERTIES_BYTES,
  MAX_EVENT_PROPERTY_KEYS,
  PAGE_SIZE,
} from "@repo/domain";
import { DateTime, Effect, Layer, Redacted } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { clientWithApiKey, ownOrganization, uniqueEmail } from "./accounts.ts";
import { APP_URL, AppFetch, TestApp } from "./harness.ts";

const rawPostEvent = (
  organizationId: string,
  token: string,
  bodyJson: string
) =>
  Effect.gen(function* sendRawEvent() {
    const appFetch = yield* AppFetch;

    const response = yield* Effect.promise(() =>
      appFetch(`${APP_URL}/api/organizations/${organizationId}/events`, {
        body: bodyJson,
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        method: "POST",
      })
    );

    return response.status;
  });

layer(TestApp, { timeout: "2 minutes" })("Events API", (test) => {
  test.effect(
    "records Events by contactId or email, auto-creates unknown emails with zero List Subscriptions, enforces 24h idempotencyKey dedupe, and rejects invalid payloads",
    () =>
      Effect.gen(function* ingestAndDedupe() {
        const { client, params } = yield* ownOrganization;
        const other = yield* ownOrganization;

        const existingEmail = uniqueEmail();

        const existingContact = yield* client.contacts.create({
          params,
          payload: { email: existingEmail },
        });

        const byId = yield* client.events.create({
          params,
          payload: {
            contactId: existingContact.id,
            name: "signed_up",
            properties: {
              active: true,
              amount: 49.5,
              coupon: null,
              plan: "pro",
            },
          },
        });

        assert.isTrue(byId.id.startsWith("evt_"));
        assert.strictEqual(byId.contactId, existingContact.id);
        assert.strictEqual(byId.name, "signed_up");
        assert.strictEqual(byId.source, "api");
        assert.deepStrictEqual(byId.properties, {
          active: true,
          amount: 49.5,
          coupon: null,
          plan: "pro",
        });

        const byExistingEmail = yield* client.events.create({
          params,
          payload: {
            email: existingEmail.toUpperCase(),
            name: "order.placed-v2",
          },
        });

        assert.strictEqual(byExistingEmail.contactId, existingContact.id);
        assert.deepStrictEqual(byExistingEmail.properties, {});

        const autoEmail = uniqueEmail();

        const [autoFirst, autoSecond] = yield* Effect.all(
          [
            client.events.create({
              params,
              payload: {
                email: autoEmail,
                name: "trial_started",
                properties: { source: "checkout" },
              },
            }),
            client.events.create({
              params,
              payload: {
                email: autoEmail.toUpperCase(),
                name: "onboarding_viewed",
              },
            }),
          ],
          { concurrency: "unbounded" }
        );

        assert.strictEqual(autoFirst.contactId, autoSecond.contactId);

        const autoCreatedContact = yield* client.contacts.get({
          params: { ...params, contactId: autoFirst.contactId },
        });

        assert.strictEqual(
          autoCreatedContact.email.toLowerCase(),
          autoEmail.toLowerCase()
        );
        assert.deepStrictEqual(autoCreatedContact.subscriptions, []);
        assert.strictEqual(autoCreatedContact.optedOutAt, null);

        const autoConsentEvents = yield* client.contacts.consentEvents({
          params: { ...params, contactId: autoFirst.contactId },
        });

        assert.deepStrictEqual(autoConsentEvents, []);

        const idemEmail = uniqueEmail();

        const [idemA, idemB] = yield* Effect.all(
          [
            client.events.create({
              params,
              payload: {
                email: idemEmail,
                idempotencyKey: "order-9001",
                name: "order_placed",
                properties: { total: 120 },
              },
            }),
            client.events.create({
              params,
              payload: {
                email: idemEmail,
                idempotencyKey: "order-9001",
                name: "order_placed",
                properties: { total: 999 },
              },
            }),
          ],
          { concurrency: "unbounded" }
        );

        assert.strictEqual(idemA.id, idemB.id);
        assert.strictEqual(idemA.contactId, idemB.contactId);
        assert.strictEqual(
          DateTime.toEpochMillis(idemA.occurredAt),
          DateTime.toEpochMillis(idemB.occurredAt)
        );

        const replayed = yield* client.events.create({
          params,
          payload: {
            contactId: existingContact.id,
            idempotencyKey: "order-9001",
            name: "different_event",
          },
        });

        assert.strictEqual(replayed.id, idemA.id);
        assert.strictEqual(replayed.name, "order_placed");
        assert.strictEqual(replayed.contactId, idemA.contactId);

        const otherOrgSameKey = yield* other.client.events.create({
          params: other.params,
          payload: {
            email: uniqueEmail(),
            idempotencyKey: "order-9001",
            name: "order_placed",
          },
        });

        assert.notStrictEqual(otherOrgSameKey.id, idemA.id);

        const sql = yield* SqlClient.SqlClient;

        yield* sql`
          update contact_event_idempotency
          set expires_at = now() - interval '1 minute'
          where organization_id = ${params.organizationId}
            and idempotency_key = 'order-9001'
        `;

        const afterExpiry = yield* client.events.create({
          params,
          payload: {
            contactId: idemA.contactId,
            idempotencyKey: "order-9001",
            name: "order_placed",
            properties: { total: 250 },
          },
        });

        assert.notStrictEqual(afterExpiry.id, idemA.id);
        assert.deepStrictEqual(afterExpiry.properties, { total: 250 });

        yield* sql`
          update contact_event_idempotency
          set expires_at = now() - interval '2 hours'
          where organization_id = ${params.organizationId}
            and idempotency_key = 'order-9001'
        `;

        const pruned = yield* TestClock.withLive(
          pruneExpiredContactEventIdempotencyKeys
        );

        assert.isAtLeast(pruned, 1);

        const missingContact = yield* client.events
          .create({
            params,
            payload: {
              contactId: ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q"),
              name: "ghost_event",
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(missingContact._tag, "ContactNotFound");

        const writeKey = yield* client.apiKeys.create({
          params,
          payload: { name: "Events Write", scopes: ["events:write"] },
        });

        const readKey = yield* client.apiKeys.create({
          params,
          payload: { name: "Events Read", scopes: ["events:read"] },
        });

        const writeClient = yield* clientWithApiKey(writeKey.token);
        const readClient = yield* clientWithApiKey(readKey.token);

        const readOnWriteDenied = yield* writeClient.events
          .listForContact({
            params: { ...params, contactId: existingContact.id },
            query: {},
          })
          .pipe(Effect.flip);

        assert.strictEqual(readOnWriteDenied._tag, "InsufficientScope");

        const writeOnReadDenied = yield* readClient.events
          .create({
            params,
            payload: { contactId: existingContact.id, name: "blocked_write" },
          })
          .pipe(Effect.flip);

        assert.strictEqual(writeOnReadDenied._tag, "InsufficientScope");

        const okViaReadKey = yield* readClient.events.listForContact({
          params: { ...params, contactId: existingContact.id },
          query: {},
        });

        assert.strictEqual(okViaReadKey.total, 2);

        const tooManyKeys = Object.fromEntries(
          Array.from({ length: MAX_EVENT_PROPERTY_KEYS + 1 }, (_, index) => [
            `k${index}`,
            index,
          ])
        );

        const oversizedProperties = {
          payload: "x".repeat(MAX_EVENT_PROPERTIES_BYTES),
        };

        const invalidPayloads: readonly unknown[] = [
          { name: "missing_target" },
          {
            contactId: existingContact.id,
            email: existingEmail,
            name: "both_targets",
          },
          { contactId: existingContact.id, name: "Uppercase_Invalid" },
          { contactId: existingContact.id, name: "has space" },
          { contactId: existingContact.id, name: "a".repeat(65) },
          {
            contactId: existingContact.id,
            name: "deep_object",
            properties: { nested: { depth: 2 } },
          },
          {
            contactId: existingContact.id,
            name: "array_value",
            properties: { items: [1, 2, 3] },
          },
          {
            contactId: existingContact.id,
            name: "too_many_keys",
            properties: tooManyKeys,
          },
          {
            contactId: existingContact.id,
            name: "oversized_props",
            properties: oversizedProperties,
          },
        ];

        for (const badBody of invalidPayloads) {
          const status = yield* rawPostEvent(
            params.organizationId,
            writeKey.token,
            JSON.stringify(badBody)
          );

          assert.strictEqual(status, 400);
        }
      })
  );

  test.effect(
    "cursor-pages Contact Events newest first, includes retained Events in GDPR export, and cascades on Contact deletion",
    () =>
      Effect.gen(function* pagingGdprAndCascade() {
        const { client, params } = yield* ownOrganization;

        const contact = yield* client.contacts.create({
          params,
          payload: { email: uniqueEmail() },
        });

        const bystander = yield* client.contacts.create({
          params,
          payload: { email: uniqueEmail() },
        });

        yield* client.events.create({
          params,
          payload: {
            contactId: bystander.id,
            name: "bystander_event",
          },
        });

        const totalCreated = PAGE_SIZE + 5;
        const createdIds: string[] = [];

        for (let index = 0; index < totalCreated; index += 1) {
          const recorded = yield* client.events.create({
            params,
            payload: {
              contactId: contact.id,
              name: "page_viewed",
              properties: { seq: index },
            },
          });

          createdIds.push(recorded.id);
        }

        const expectedNewestFirst = createdIds.toReversed();

        const firstPage = yield* client.events.listForContact({
          params: { ...params, contactId: contact.id },
          query: {},
        });

        assert.strictEqual(firstPage.total, totalCreated);
        assert.strictEqual(firstPage.start, 0);
        assert.strictEqual(firstPage.previous, null);
        assert.isNotNull(firstPage.next);
        assert.deepStrictEqual(
          firstPage.events.map((event) => event.id),
          expectedNewestFirst.slice(0, PAGE_SIZE)
        );

        const secondPage = yield* client.events.listForContact({
          params: { ...params, contactId: contact.id },
          query: { after: firstPage.next ?? undefined },
        });

        assert.strictEqual(secondPage.total, totalCreated);
        assert.strictEqual(secondPage.start, PAGE_SIZE);
        assert.strictEqual(secondPage.next, null);
        assert.isNotNull(secondPage.previous);
        assert.deepStrictEqual(
          secondPage.events.map((event) => event.id),
          expectedNewestFirst.slice(PAGE_SIZE)
        );

        const backToFirst = yield* client.events.listForContact({
          params: { ...params, contactId: contact.id },
          query: { before: secondPage.previous ?? undefined },
        });

        assert.strictEqual(backToFirst.start, 0);
        assert.deepStrictEqual(
          backToFirst.events.map((event) => event.id),
          expectedNewestFirst.slice(0, PAGE_SIZE)
        );

        const gdprExport = yield* client.contacts.exportContact({
          params: { ...params, contactId: contact.id },
        });

        assert.strictEqual(gdprExport.body.events.length, totalCreated);
        assert.deepStrictEqual(
          gdprExport.body.events.map((event) => event.id),
          expectedNewestFirst
        );

        const sql = yield* SqlClient.SqlClient;

        yield* sql.unsafe(`
          do $$
          declare
            m timestamp := date_trunc('month', now() at time zone 'UTC') - interval '15 months';
          begin
            execute format(
              'create table if not exists %I partition of contact_events for values from (%L) to (%L)',
              'contact_events_' || to_char(m, 'YYYY_MM'),
              m at time zone 'UTC',
              (m + interval '1 month') at time zone 'UTC'
            );
          end
          $$`);

        yield* sql`
          insert into contact_events (id, organization_id, contact_id, name, properties, source, occurred_at)
          values (
            'evt_00000000000000000000000001',
            ${params.organizationId},
            ${contact.id},
            'legacy_event',
            '{}'::jsonb,
            'api',
            date_trunc('month', now() at time zone 'UTC') at time zone 'UTC' - interval '15 months' + interval '1 day'
          )
        `;

        const beforeDrop = yield* client.contacts.exportContact({
          params: { ...params, contactId: contact.id },
        });

        assert.strictEqual(beforeDrop.body.events.length, totalCreated + 1);

        const dropped = yield* maintainContactEventPartitions.pipe(
          Effect.provide(Layer.succeed(EventRetention, { window: 13 }))
        );

        assert.isAtLeast(dropped, 1);

        const afterDrop = yield* client.contacts.exportContact({
          params: { ...params, contactId: contact.id },
        });

        assert.strictEqual(afterDrop.body.events.length, totalCreated);

        yield* client.contacts.remove({
          params: { ...params, contactId: contact.id },
        });

        const bystanderEvents = yield* client.events.listForContact({
          params: { ...params, contactId: bystander.id },
          query: {},
        });

        assert.strictEqual(bystanderEvents.total, 1);
      })
  );

  test.effect(
    "evaluates Segment event predicates across name, recency window, typed JSONB property equality, and tenant boundaries",
    () =>
      Effect.gen(function* segmentEventPredicates() {
        const { client, params } = yield* ownOrganization;
        const other = yield* ownOrganization;

        const proRecent = yield* client.contacts.create({
          params,
          payload: { email: uniqueEmail() },
        });

        const proOld = yield* client.contacts.create({
          params,
          payload: { email: uniqueEmail() },
        });

        const freeRecent = yield* client.contacts.create({
          params,
          payload: { email: uniqueEmail() },
        });

        const neverOrdered = yield* client.contacts.create({
          params,
          payload: { email: uniqueEmail() },
        });

        yield* client.events.create({
          params,
          payload: {
            contactId: proRecent.id,
            name: "order_placed",
            properties: {
              amount: 42,
              coupon: null,
              plan: "pro",
              vip: true,
            },
          },
        });

        yield* client.events.create({
          params,
          payload: {
            contactId: freeRecent.id,
            name: "order_placed",
            properties: {
              amount: "42",
              plan: "free",
              vip: false,
            },
          },
        });

        const sql = yield* SqlClient.SqlClient;

        yield* sql.unsafe(`
          do $$
          declare
            m timestamp := date_trunc('month', now() at time zone 'UTC') - interval '2 months';
          begin
            execute format(
              'create table if not exists %I partition of contact_events for values from (%L) to (%L)',
              'contact_events_' || to_char(m, 'YYYY_MM'),
              m at time zone 'UTC',
              (m + interval '1 month') at time zone 'UTC'
            );
          end
          $$`);

        yield* sql`
          insert into contact_events (id, organization_id, contact_id, name, properties, source, occurred_at)
          values (
            'evt_00000000000000000000000002',
            ${params.organizationId},
            ${proOld.id},
            'order_placed',
            '{"plan":"pro","amount":42,"vip":true}'::jsonb,
            'api',
            date_trunc('month', now() at time zone 'UTC') at time zone 'UTC' - interval '45 days'
          )
        `;

        yield* other.client.events.create({
          params: other.params,
          payload: {
            email: uniqueEmail(),
            name: "order_placed",
            properties: { plan: "pro" },
          },
        });

        const allOrderers = yield* client.segments.preview({
          params,
          payload: {
            definition: {
              match: "all",
              rules: [
                {
                  eventName: "order_placed",
                  kind: "event",
                  operator: "occurred",
                },
              ],
            },
          },
          query: {},
        });

        assert.deepStrictEqual(
          allOrderers.contacts.map((contact) => contact.id).toSorted(),
          [freeRecent.id, proOld.id, proRecent.id].toSorted()
        );

        const recentProOrderers = yield* client.segments.preview({
          params,
          payload: {
            definition: {
              match: "all",
              rules: [
                {
                  eventName: "order_placed",
                  kind: "event",
                  operator: "occurred",
                  property: { key: "plan", value: "pro" },
                  withinDays: 30,
                },
              ],
            },
          },
          query: {},
        });

        assert.deepStrictEqual(
          recentProOrderers.contacts.map((contact) => contact.id),
          [proRecent.id]
        );

        const noRecentOrder = yield* client.segments.preview({
          params,
          payload: {
            definition: {
              match: "all",
              rules: [
                {
                  eventName: "order_placed",
                  kind: "event",
                  operator: "not_occurred",
                  withinDays: 30,
                },
              ],
            },
          },
          query: {},
        });

        assert.deepStrictEqual(
          noRecentOrder.contacts.map((contact) => contact.id).toSorted(),
          [neverOrdered.id, proOld.id].toSorted()
        );

        const typedNumberMatch = yield* client.segments.preview({
          params,
          payload: {
            definition: {
              match: "all",
              rules: [
                {
                  eventName: "order_placed",
                  kind: "event",
                  operator: "occurred",
                  property: { key: "amount", value: 42 },
                },
              ],
            },
          },
          query: {},
        });

        assert.deepStrictEqual(
          typedNumberMatch.contacts.map((contact) => contact.id).toSorted(),
          [proOld.id, proRecent.id].toSorted()
        );

        const typedNullMatch = yield* client.segments.preview({
          params,
          payload: {
            definition: {
              match: "all",
              rules: [
                {
                  eventName: "order_placed",
                  kind: "event",
                  operator: "occurred",
                  property: { key: "coupon", value: null },
                },
              ],
            },
          },
          query: {},
        });

        assert.deepStrictEqual(
          typedNullMatch.contacts.map((contact) => contact.id),
          [proRecent.id]
        );

        const savedSegment = yield* client.segments.create({
          params,
          payload: {
            definition: {
              match: "all",
              rules: [
                {
                  eventName: "order_placed",
                  kind: "event",
                  operator: "occurred",
                  property: { key: "vip", value: true },
                  withinDays: 30,
                },
              ],
            },
            name: "Recent VIP Buyers",
          },
        });

        const savedMatches = yield* client.segments.contacts({
          params: { ...params, segmentId: savedSegment.id },
          query: {},
        });

        assert.deepStrictEqual(
          savedMatches.contacts.map((contact) => contact.id),
          [proRecent.id]
        );
      })
  );

  test.effect(
    "deduplicates concurrent replays cleanly when an unexpired idempotency entry was orphaned by Contact deletion",
    () =>
      Effect.gen(function* concurrentOrphanedIdempotencyReplay() {
        const { client, params } = yield* ownOrganization;
        const email = uniqueEmail();
        const idempotencyKey = `orphan-race-${uniqueEmail()}`;

        const originalContact = yield* client.contacts.create({
          params,
          payload: { email },
        });

        const first = yield* client.events.create({
          params,
          payload: {
            contactId: originalContact.id,
            idempotencyKey,
            name: "order_placed",
          },
        });

        yield* client.contacts.remove({
          params: { ...params, contactId: originalContact.id },
        });

        const replacementContact = yield* client.contacts.create({
          params,
          payload: { email },
        });

        const concurrentReplays = yield* Effect.all(
          Array.from({ length: 8 }, () =>
            client.events.create({
              params,
              payload: {
                contactId: replacementContact.id,
                idempotencyKey,
                name: "order_placed",
              },
            })
          ),
          { concurrency: "unbounded" }
        );

        const uniqueIds = new Set(concurrentReplays.map((event) => event.id));

        assert.strictEqual(uniqueIds.size, 1);
        assert.notStrictEqual(concurrentReplays[0]?.id, first.id);

        const followUp = yield* client.events.create({
          params,
          payload: {
            contactId: replacementContact.id,
            idempotencyKey,
            name: "order_placed",
          },
        });

        assert.strictEqual(followUp.id, concurrentReplays[0]?.id);

        const listed = yield* client.events.listForContact({
          params: { ...params, contactId: replacementContact.id },
          query: {},
        });

        assert.strictEqual(listed.total, 1);
        assert.strictEqual(listed.events[0]?.id, concurrentReplays[0]?.id);
      })
  );

  test.effect(
    "lists distinct event names and property keys from recorded events and configured incoming webhooks, scoped per organization",
    () =>
      Effect.gen(function* listEventNamesTest() {
        const { client, params } = yield* ownOrganization;
        const other = yield* ownOrganization;

        const contact = yield* client.contacts.create({
          params,
          payload: { email: uniqueEmail() },
        });

        yield* client.events.create({
          params,
          payload: {
            contactId: contact.id,
            name: "checkout_started",
            properties: { cart_total: 99, currency: "USD" },
          },
        });

        yield* client.events.create({
          params,
          payload: {
            contactId: contact.id,
            name: "checkout_started",
            properties: { coupon: "SAVE10", currency: "USD" },
          },
        });

        yield* client.incomingWebhooks.create({
          params,
          payload: {
            authHeader: "X-Hook-Secret",
            authMode: "shared-secret",
            captureMode: false,
            enabled: true,
            mapping: {
              customFields: {},
              dynamicTagPath: null,
              emailPath: "$.email",
              event: {
                name: "webhook_booking_created",
                properties: {
                  meeting_type: "$.meeting.type",
                  timezone: "$.tz",
                },
              },
              listId: null,
              tagIds: [],
            },
            name: "Booking hook",
            secret: Redacted.make("whsec_event_names_test_secret_123456"),
          },
        });

        const otherContact = yield* other.client.contacts.create({
          params: other.params,
          payload: { email: uniqueEmail() },
        });

        yield* other.client.events.create({
          params: other.params,
          payload: {
            contactId: otherContact.id,
            name: "other_org_secret_event",
            properties: { secret_key: "hidden" },
          },
        });

        const names = yield* client.events.listNames({ params });

        assert.deepStrictEqual(
          names.map((entry) => entry.name),
          ["checkout_started", "webhook_booking_created"]
        );

        const [checkout, webhookEvent] = names;
        assert.isNotNull(checkout?.lastOccurredAt ?? null);
        assert.deepStrictEqual(checkout?.propertyKeys, [
          "cart_total",
          "coupon",
          "currency",
        ]);

        assert.strictEqual(webhookEvent?.lastOccurredAt, null);
        assert.deepStrictEqual(webhookEvent?.propertyKeys, [
          "meeting_type",
          "timezone",
        ]);
      })
  );
});
