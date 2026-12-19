import { assert, layer } from "@effect/vitest";
import { SesOutbox, SmtpOutbox } from "@repo/core/testing";
import {
  Contact,
  ContactIdSchema,
  ListIdSchema,
  PAGE_SIZE,
} from "@repo/domain";
import { sesBounce } from "@repo/providers/testing";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import {
  clientWithCookie,
  ownOrganization,
  send,
  signedInPerson,
} from "./accounts.ts";
import { QueueWorker, TestApp } from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";
import { notification, postSignedSns, sesSetup } from "./sns-helpers.ts";

const CONTACT_ID = /^cnt_[0-7][0-9a-hjkmnp-tv-z]{25}$/u;

const NO_SUCH_LIST = ListIdSchema.make("lst_00000000000000000000000000");

const OLDEST_ID = ContactIdSchema.make("cnt_00000000000000000000000000");

const NEWEST_ID = ContactIdSchema.make("cnt_7zzzzzzzzzzzzzzzzzzzzzzzzz");

const newestFirst = <Item extends { readonly id: string }>(
  items: readonly Item[]
) => items.toSorted((a, b) => (a.id < b.id ? 1 : -1));

layer(TestApp, { timeout: "2 minutes" })("Contacts", (test) => {
  test.effect("creates a Contact and lists it in its Organization", () =>
    Effect.gen(function* createAndList() {
      const { client, params } = yield* ownOrganization;

      const created = yield* client.contacts.create({
        params,
        payload: { email: "ada@example.com" },
      });

      assert.match(created.id, CONTACT_ID);
      assert.strictEqual(created.email, "ada@example.com");
      assert.deepStrictEqual(created.subscriptions, []);

      const page = yield* client.contacts.list({ params, query: {} });

      assert.deepStrictEqual(page.contacts, [created]);
      assert.strictEqual(page.total, 1);
      assert.strictEqual(page.start, 0);
      assert.isNull(page.previous);
      assert.isNull(page.next);
    })
  );

  test.effect(
    "refuses a second Contact whose address differs only in case",
    () =>
      Effect.gen(function* duplicateEmail() {
        const { client, params } = yield* ownOrganization;

        yield* client.contacts.create({
          params,
          payload: { email: "ada@example.com" },
        });

        const error = yield* client.contacts
          .create({ params, payload: { email: "Ada@Example.COM" } })
          .pipe(Effect.flip);

        assert.strictEqual(error._tag, "ContactAlreadyExists");
      })
  );

  test.effect(
    "lets two Organizations each have a Contact with one address",
    () =>
      Effect.gen(function* sameEmailElsewhere() {
        const first = yield* ownOrganization;
        const second = yield* ownOrganization;

        yield* first.client.contacts.create({
          params: first.params,
          payload: { email: "ada@example.com" },
        });

        const created = yield* second.client.contacts.create({
          params: second.params,
          payload: { email: "ada@example.com" },
        });

        assert.strictEqual(created.email, "ada@example.com");
      })
  );

  test.effect(
    "trims spaces around an address and refuses a malformed one",
    () =>
      Effect.gen(function* checkedEmail() {
        const cookie = yield* signedInPerson;
        const client = yield* clientWithCookie(cookie);

        const organization = yield* client.organizations.create({
          payload: { name: "Acme" },
        });

        const path = `/api/organizations/${organization.id}/contacts`;

        const trimmed = yield* send("POST", path, {
          body: { email: "  ada@example.com  " },
          headers: { cookie },
        });

        const contact = yield* Effect.promise(() => trimmed.json()).pipe(
          Effect.flatMap(
            Schema.decodeUnknownEffect(Schema.toCodecJson(Contact))
          )
        );

        assert.strictEqual(trimmed.status, 201);
        assert.strictEqual(contact.email, "ada@example.com");

        const malformed = yield* send("POST", path, {
          body: { email: "ada at example.com" },
          headers: { cookie },
        });

        assert.strictEqual(malformed.status, 400);
      })
  );

  test.effect("subscribes a new Contact to the Lists chosen with it", () =>
    Effect.gen(function* createSubscribed() {
      const { client, params } = yield* ownOrganization;

      const news = yield* client.lists.create({
        params,
        payload: { name: "Weekly news" },
      });

      const created = yield* client.contacts.create({
        params,
        payload: { email: "ada@example.com", listIds: [news.id] },
      });

      assert.deepStrictEqual(
        created.subscriptions.map(({ listId, status }) => ({ listId, status })),
        [{ listId: news.id, status: "subscribed" }]
      );
      assert.deepStrictEqual(
        (yield* client.contacts.list({ params, query: {} })).contacts,
        [created]
      );
    })
  );

  test.effect("creates no Contact when a chosen List doesn't exist", () =>
    Effect.gen(function* unknownList() {
      const { client, params } = yield* ownOrganization;

      const error = yield* client.contacts
        .create({
          params,
          payload: { email: "ada@example.com", listIds: [NO_SUCH_LIST] },
        })
        .pipe(Effect.flip);

      assert.strictEqual(error._tag, "ListNotFound");
      assert.strictEqual(
        (yield* client.contacts.list({ params, query: {} })).total,
        0
      );
    })
  );

  test.effect("pages through Contacts newest first, forward and back", () =>
    Effect.gen(function* pages() {
      const { client, params } = yield* ownOrganization;

      const created = newestFirst(
        yield* Effect.forEach(
          Array.from({ length: PAGE_SIZE + 1 }, (_, index) => index),
          (index) =>
            client.contacts.create({
              params,
              payload: { email: `person-${index}@example.com` },
            }),
          { concurrency: 10 }
        )
      );

      const first = yield* client.contacts.list({ params, query: {} });

      assert.deepStrictEqual(first.contacts, created.slice(0, PAGE_SIZE));
      assert.strictEqual(first.total, PAGE_SIZE + 1);
      assert.strictEqual(first.start, 0);
      assert.isNull(first.previous);
      assert.isNotNull(first.next);

      const second = yield* client.contacts.list({
        params,
        query: { after: first.next ?? undefined },
      });

      assert.deepStrictEqual(second.contacts, created.slice(PAGE_SIZE));
      assert.strictEqual(second.start, PAGE_SIZE);
      assert.isNull(second.next);
      assert.isNotNull(second.previous);

      const back = yield* client.contacts.list({
        params,
        query: { before: second.previous ?? undefined },
      });

      assert.deepStrictEqual(back, first);
    })
  );

  test.effect("offers a cursor only toward Contacts that exist", () =>
    Effect.gen(function* cursorsWithNeighbours() {
      const { client, params } = yield* ownOrganization;

      const ada = yield* client.contacts.create({
        params,
        payload: { email: "ada@example.com" },
      });

      for (const query of [{ after: NEWEST_ID }, { before: OLDEST_ID }]) {
        const page = yield* client.contacts.list({ params, query });

        assert.deepStrictEqual(page.contacts, [ada]);
        assert.strictEqual(page.start, 0);
        assert.isNull(page.previous);
        assert.isNull(page.next);
      }
    })
  );

  test.effect(
    "shows the first page when a cursor passes every matching Contact",
    () =>
      Effect.gen(function* staleCursor() {
        const { client, params } = yield* ownOrganization;

        const ada = yield* client.contacts.create({
          params,
          payload: { email: "ada@example.com" },
        });

        for (const query of [{ after: OLDEST_ID }, { before: NEWEST_ID }]) {
          const page = yield* client.contacts.list({ params, query });

          assert.deepStrictEqual(page.contacts, [ada]);
          assert.strictEqual(page.start, 0);
          assert.strictEqual(page.total, 1);
          assert.isNull(page.previous);
          assert.isNull(page.next);
        }
      })
  );

  test.effect("filters Contacts by List, and by their status on it", () =>
    Effect.gen(function* filtered() {
      const { client, params } = yield* ownOrganization;

      const news = yield* client.lists.create({
        params,
        payload: { name: "Weekly news" },
      });

      const onNews = yield* Effect.forEach(
        ["ada@example.com", "grace@example.com"],
        (email) =>
          client.contacts.create({
            params,
            payload: { email, listIds: [news.id] },
          })
      );

      yield* client.contacts.create({
        params,
        payload: { email: "alan@example.com" },
      });
      const sql = yield* SqlClient.SqlClient;

      yield* sql`update subscriptions set status = 'unsubscribed' where contact_id = ${onNews[1]?.id ?? ""}`;

      const onList = yield* client.contacts.list({
        params,
        query: { listId: news.id },
      });

      const unsubscribed = yield* client.contacts.list({
        params,
        query: { listId: news.id, status: "unsubscribed" },
      });

      assert.deepStrictEqual(
        onList.contacts.map((contact) => contact.id),
        newestFirst(onNews).map((contact) => contact.id)
      );
      assert.strictEqual(onList.total, 2);
      assert.deepStrictEqual(
        unsubscribed.contacts.map((contact) => contact.email),
        ["grace@example.com"]
      );
      assert.strictEqual(unsubscribed.total, 1);
    })
  );

  test.effect(
    "answers a filter by a List it doesn't have with ListNotFound",
    () =>
      Effect.gen(function* missingList() {
        const { client, params } = yield* ownOrganization;

        const error = yield* client.contacts
          .list({ params, query: { listId: NO_SUCH_LIST } })
          .pipe(Effect.flip);

        assert.strictEqual(error._tag, "ListNotFound");
      })
  );

  test.effect("refuses a status filter without a List", () =>
    Effect.gen(function* statusWithoutList() {
      const cookie = yield* signedInPerson;
      const client = yield* clientWithCookie(cookie);

      const organization = yield* client.organizations.create({
        payload: { name: "Acme" },
      });

      const response = yield* send(
        "GET",
        `/api/organizations/${organization.id}/contacts?status=pending`,
        { headers: { cookie } }
      );

      assert.strictEqual(response.status, 400);

      const legacyListWithStatus = yield* send(
        "GET",
        `/api/organizations/${organization.id}/contacts?list=${NO_SUCH_LIST}&status=pending`,
        { headers: { cookie } }
      );

      assert.strictEqual(legacyListWithStatus.status, 400);
    })
  );

  test.effect(
    "exposes listId (and not list) in the OpenAPI query parameters for listing Contacts",
    () =>
      Effect.gen(function* openApiListIdParam() {
        const decodeOpenApi = Schema.decodeUnknownSync(
          Schema.Struct({
            paths: Schema.Record(
              Schema.String,
              Schema.Struct({
                get: Schema.optionalKey(
                  Schema.Struct({
                    parameters: Schema.optionalKey(
                      Schema.Array(
                        Schema.Struct({
                          in: Schema.String,
                          name: Schema.String,
                        })
                      )
                    ),
                  })
                ),
              })
            ),
          })
        );

        const response = yield* send("GET", "/api/openapi.json");
        const raw = yield* Effect.promise(() => response.json());
        const spec = decodeOpenApi(raw);

        const queryParams = (
          spec.paths["/api/organizations/{organizationId}/contacts"]?.get
            ?.parameters ?? []
        )
          .filter((parameter) => parameter.in === "query")
          .map((parameter) => parameter.name);

        assert.include(queryParams, "listId");
        assert.notInclude(queryParams, "list");
      })
  );

  test.effect(
    "returns Contact detail with List names, Opt-out state, Suppression state, custom fields, and engagement summary",
    () =>
      Effect.gen(function* contactDetail() {
        const { client, params } = yield* ownOrganization;
        const sql = yield* SqlClient.SqlClient;

        const news = yield* client.lists.create({
          params,
          payload: { name: "Weekly roast notes" },
        });

        yield* client.contactFields.create({
          params,
          payload: { key: "city", name: "City", type: "text" },
        });

        const created = yield* client.contacts.create({
          params,
          payload: {
            email: "maya@example.com",
            fields: { city: "Portland" },
            listIds: [news.id],
          },
        });

        assert.isNull(created.optedOutAt);
        assert.isNull(created.suppression);
        assert.strictEqual(
          created.subscriptions[0]?.listName,
          "Weekly roast notes"
        );

        yield* client.suppressions.add({
          params,
          payload: { emails: ["MAYA@example.com"] },
        });

        yield* sql`
          update contacts
          set opted_out_at = now()
          where id = ${created.id}
        `;

        const detail = yield* client.contacts.get({
          params: { ...params, contactId: created.id },
        });

        assert.strictEqual(detail.id, created.id);
        assert.strictEqual(detail.email, "maya@example.com");
        assert.isNotNull(detail.optedOutAt);
        assert.isNotNull(detail.suppression);
        assert.strictEqual(detail.suppression?.reason, "manual");
        assert.deepStrictEqual(detail.fields, { city: "Portland" });
        assert.strictEqual(detail.subscriptions.length, 1);
        assert.strictEqual(
          detail.subscriptions[0]?.listName,
          "Weekly roast notes"
        );
        assert.strictEqual(detail.subscriptions[0]?.status, "subscribed");
        assert.strictEqual(detail.engagement.sent, 0);
      })
  );

  test.effect(
    "edits a Contact's email while rejecting case-insensitive collisions and preserving Subscriptions, fields, Opt-out, and historical records",
    () =>
      Effect.gen(function* editContactEmail() {
        const { client, params } = yield* ownOrganization;
        const outbox = yield* SmtpOutbox;
        const sql = yield* SqlClient.SqlClient;

        yield* client.organizations.updatePostalAddress({
          params,
          payload: { postalAddress: "14 Mill Lane, Bristol" },
        });

        yield* addReadySendingDomain({ client, params }, "acme.example");

        const connection = yield* client.providerConnections.create({
          params,
          payload: {
            from: { email: "news@acme.example", name: "Acme" },
            name: "SMTP",
            smtp: { host: "smtp.example.com", port: 587, security: "none" },
          },
        });

        const news = yield* client.lists.create({
          params,
          payload: { name: "Weekly news" },
        });

        yield* client.contactFields.create({
          params,
          payload: { key: "company", name: "Company", type: "text" },
        });

        const ada = yield* client.contacts.create({
          params,
          payload: {
            email: "ada@example.com",
            fields: { company: "Analytical Engines" },
            listIds: [news.id],
          },
        });

        const grace = yield* client.contacts.create({
          params,
          payload: { email: "grace@example.com" },
        });

        const campaign = yield* client.campaigns.create({
          params,
          payload: {
            excludedListIds: [],
            from: { email: "news@acme.example" },
            html: "<p>Hello</p>",
            listIds: [news.id],
            providerConnectionId: connection.id,
            subject: "Edition 1",
          },
        });

        yield* client.campaigns.send({
          params: { ...params, campaignId: campaign.id },
        });

        yield* TestClock.withLive((yield* QueueWorker).deliverAll);

        assert.strictEqual(
          (yield* outbox.sent).filter(
            (record) => record.email.subject === "Edition 1"
          ).length,
          1
        );

        yield* client.suppressions.add({
          params,
          payload: { emails: ["ada@example.com"] },
        });

        yield* sql`
          update contacts
          set opted_out_at = now()
          where id = ${ada.id}
        `;

        const collision = yield* client.contacts
          .update({
            params: { ...params, contactId: ada.id },
            payload: { email: "GRACE@Example.COM" },
          })
          .pipe(Effect.flip);

        assert.strictEqual(collision._tag, "ContactAlreadyExists");

        const recased = yield* client.contacts.update({
          params: { ...params, contactId: ada.id },
          payload: { email: "Ada@Example.COM" },
        });

        assert.strictEqual(recased.email, "Ada@Example.COM");

        const renamed = yield* client.contacts.update({
          params: { ...params, contactId: ada.id },
          payload: { email: "ada.lovelace@example.com" },
        });

        assert.strictEqual(renamed.email, "ada.lovelace@example.com");
        assert.deepStrictEqual(renamed.fields, {
          company: "Analytical Engines",
        });
        assert.isNotNull(renamed.optedOutAt);
        assert.strictEqual(renamed.subscriptions.length, 1);
        assert.strictEqual(renamed.subscriptions[0]?.status, "subscribed");
        assert.isNull(renamed.suppression);

        const stillGrace = yield* client.contacts.get({
          params: { ...params, contactId: grace.id },
        });

        assert.strictEqual(stillGrace.email, "grace@example.com");

        const recipientRows = yield* sql<{ readonly email: string | null }>`
          select email
          from campaign_recipients
          where campaign_id = ${campaign.id}
            and contact_id = ${ada.id}
        `;

        assert.strictEqual(recipientRows[0]?.email, "ada@example.com");

        const suppressionsPage = yield* client.suppressions.list({
          params,
          query: {},
        });

        assert.strictEqual(suppressionsPage.suppressions.length, 1);
        assert.strictEqual(
          suppressionsPage.suppressions[0]?.email,
          "ada@example.com"
        );
      })
  );

  test.effect(
    "manually unsubscribes subscribed and pending Subscriptions without re-subscribing or lifting an Opt-out",
    () =>
      Effect.gen(function* manualUnsubscribe() {
        const { client, params } = yield* ownOrganization;
        const sql = yield* SqlClient.SqlClient;

        const singleOptIn = yield* client.lists.create({
          params,
          payload: { doubleOptIn: false, name: "Weekly news" },
        });

        const doubleOptIn = yield* client.lists.create({
          params,
          payload: { doubleOptIn: true, name: "Wholesale buyers" },
        });

        const contact = yield* client.contacts.create({
          params,
          payload: {
            email: "maya@example.com",
            listIds: [singleOptIn.id, doubleOptIn.id],
          },
        });

        yield* sql`
          update contacts
          set opted_out_at = now()
          where id = ${contact.id}
        `;

        const afterSingleUnsub = yield* client.contacts.unsubscribe({
          params: {
            ...params,
            contactId: contact.id,
            listId: singleOptIn.id,
          },
        });

        assert.strictEqual(
          afterSingleUnsub.subscriptions.find(
            (sub) => sub.listId === singleOptIn.id
          )?.status,
          "unsubscribed"
        );
        assert.strictEqual(
          afterSingleUnsub.subscriptions.find(
            (sub) => sub.listId === doubleOptIn.id
          )?.status,
          "pending"
        );
        assert.isNotNull(afterSingleUnsub.optedOutAt);

        const afterPendingUnsub = yield* client.contacts.unsubscribe({
          params: {
            ...params,
            contactId: contact.id,
            listId: doubleOptIn.id,
          },
        });

        assert.strictEqual(
          afterPendingUnsub.subscriptions.find(
            (sub) => sub.listId === doubleOptIn.id
          )?.status,
          "unsubscribed"
        );
        assert.isNotNull(afterPendingUnsub.optedOutAt);

        const repeatUnsub = yield* client.contacts.unsubscribe({
          params: {
            ...params,
            contactId: contact.id,
            listId: singleOptIn.id,
          },
        });

        assert.strictEqual(
          repeatUnsub.subscriptions.find((sub) => sub.listId === singleOptIn.id)
            ?.status,
          "unsubscribed"
        );

        const addAgain = yield* client.lists.addContacts({
          params: { ...params, listId: singleOptIn.id },
          payload: { contactIds: [contact.id] },
        });

        assert.strictEqual(addAgain.added, 0);
        assert.strictEqual(addAgain.leftUnsubscribed, 1);

        const missingContact = yield* client.contacts
          .unsubscribe({
            params: {
              ...params,
              contactId: OLDEST_ID,
              listId: singleOptIn.id,
            },
          })
          .pipe(Effect.flip);

        const missingList = yield* client.contacts
          .unsubscribe({
            params: {
              ...params,
              contactId: contact.id,
              listId: NO_SUCH_LIST,
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(missingContact._tag, "ContactNotFound");
        assert.strictEqual(missingList._tag, "ListNotFound");
      })
  );

  test.effect(
    "deletes a Contact without recent sign-in, anonymizes campaign_recipients.email, preserves campaign_totals and delivery_events, and cascades Contact tables",
    () =>
      Effect.gen(function* deleteActiveContact() {
        const { client, params } = yield* ownOrganization;
        const sql = yield* SqlClient.SqlClient;

        yield* client.organizations.updatePostalAddress({
          params,
          payload: { postalAddress: "14 Mill Lane, Bristol" },
        });

        yield* addReadySendingDomain({ client, params }, "acme.example");

        const connection = yield* client.providerConnections.create({
          params,
          payload: {
            from: { email: "news@acme.example", name: "Acme" },
            name: "SMTP",
            smtp: { host: "smtp.example.com", port: 587, security: "none" },
          },
        });

        const news = yield* client.lists.create({
          params,
          payload: { name: "Weekly news" },
        });

        yield* client.contactFields.create({
          params,
          payload: { key: "city", name: "City", type: "text" },
        });

        const contact = yield* client.contacts.create({
          params,
          payload: {
            email: "active@example.com",
            fields: { city: "Bristol" },
            listIds: [news.id],
          },
        });

        yield* sql`
          insert into confirmation_deliveries (organization_id, provider_message_id, contact_id, email)
          values (${params.organizationId}, 'confirm-msg-1', ${contact.id}, ${contact.email})
        `;

        const campaign = yield* client.campaigns.create({
          params,
          payload: {
            excludedListIds: [],
            from: { email: "news@acme.example" },
            html: "<p>Hello</p>",
            listIds: [news.id],
            providerConnectionId: connection.id,
            subject: "Active send",
          },
        });

        yield* client.campaigns.send({
          params: { ...params, campaignId: campaign.id },
        });

        yield* TestClock.withLive((yield* QueueWorker).deliverAll);

        const members = yield* client.members.list({ params });
        const ownerEmail = members[0]?.email ?? "";

        yield* sql`
          update sessions
          set created_at = now() - interval '15 minutes'
          where user_id = (select id from users where lower(email) = lower(${ownerEmail}))
        `;

        yield* client.contacts.remove({
          params: { ...params, contactId: contact.id },
        });

        const gone = yield* client.contacts
          .get({ params: { ...params, contactId: contact.id } })
          .pipe(Effect.flip);

        assert.strictEqual(gone._tag, "ContactNotFound");

        const deleteAgain = yield* client.contacts
          .remove({ params: { ...params, contactId: contact.id } })
          .pipe(Effect.flip);

        assert.strictEqual(deleteAgain._tag, "ContactNotFound");

        const [counts] = yield* sql<{
          readonly confirmations: number;
          readonly engagement: number;
          readonly fields: number;
          readonly subs: number;
        }>`
          select
            (select count(*)::int from subscriptions where contact_id = ${contact.id}) as subs,
            (select count(*)::int from contact_field_values where contact_id = ${contact.id}) as fields,
            (select count(*)::int from contact_engagement where contact_id = ${contact.id}) as engagement,
            (select count(*)::int from confirmation_deliveries where contact_id = ${contact.id}) as confirmations
        `;

        assert.deepStrictEqual(counts, {
          confirmations: 0,
          engagement: 0,
          fields: 0,
          subs: 0,
        });

        const recipientRows = yield* sql<{ readonly email: string | null }>`
          select email
          from campaign_recipients
          where campaign_id = ${campaign.id}
            and contact_id = ${contact.id}
        `;

        assert.strictEqual(recipientRows.length, 1);
        assert.isNull(recipientRows[0]?.email);

        const report = yield* client.campaigns.report({
          params: { ...params, campaignId: campaign.id },
        });

        assert.strictEqual(report.sent, 1);

        const eventRows = yield* sql<{ readonly kind: string }>`
          select kind
          from delivery_events
          where campaign_id = ${campaign.id}
            and contact_id = ${contact.id}
        `;

        assert.deepStrictEqual(
          eventRows.map((row) => row.kind),
          ["sent"]
        );

        const suppressionsPage = yield* client.suppressions.list({
          params,
          query: {},
        });

        assert.strictEqual(suppressionsPage.suppressions.length, 0);
      })
  );

  test.effect(
    "writes a non-removable unsubscribed Suppression when deleting an unsubscribed or opted-out Contact, preserving existing bounce Suppressions",
    () =>
      Effect.gen(function* deleteUnsubscribedOrOptedOutContacts() {
        const { client, params } = yield* ownOrganization;
        const sql = yield* SqlClient.SqlClient;

        const list = yield* client.lists.create({
          params,
          payload: { name: "Newsletter" },
        });

        const unsubContact = yield* client.contacts.create({
          params,
          payload: { email: "unsub@example.com", listIds: [list.id] },
        });

        yield* client.contacts.unsubscribe({
          params: { ...params, contactId: unsubContact.id, listId: list.id },
        });

        yield* client.contacts.remove({
          params: { ...params, contactId: unsubContact.id },
        });

        const optedOutContact = yield* client.contacts.create({
          params,
          payload: { email: "optout@example.com", listIds: [list.id] },
        });

        yield* sql`
          update contacts
          set opted_out_at = now()
          where id = ${optedOutContact.id}
        `;

        yield* client.contacts.remove({
          params: { ...params, contactId: optedOutContact.id },
        });

        const bouncedContact = yield* client.contacts.create({
          params,
          payload: { email: "bounced@example.com", listIds: [list.id] },
        });

        yield* sql`
          insert into suppressions (id, organization_id, email, reason)
          values ('sup_01h455vb4pex5vsknk084sn02q', ${params.organizationId}, 'bounced@example.com', 'hard-bounce')
        `;

        yield* client.contacts.unsubscribe({
          params: { ...params, contactId: bouncedContact.id, listId: list.id },
        });

        yield* client.contacts.remove({
          params: { ...params, contactId: bouncedContact.id },
        });

        const manuallySuppressedOptOut = yield* client.contacts.create({
          params,
          payload: { email: "manual-optout@example.com", listIds: [list.id] },
        });

        yield* client.suppressions.add({
          params,
          payload: { emails: ["manual-optout@example.com"] },
        });

        yield* sql`
          update contacts
          set opted_out_at = now()
          where id = ${manuallySuppressedOptOut.id}
        `;

        yield* client.contacts.remove({
          params: { ...params, contactId: manuallySuppressedOptOut.id },
        });

        const suppressionsPage = yield* client.suppressions.list({
          params,
          query: {},
        });

        const byEmail = new Map(
          suppressionsPage.suppressions.map((item) => [item.email, item])
        );

        const unsubSuppression = byEmail.get("unsub@example.com");
        const optOutSuppression = byEmail.get("optout@example.com");
        const bouncedSuppression = byEmail.get("bounced@example.com");
        const upgradedSuppression = byEmail.get("manual-optout@example.com");

        assert.strictEqual(unsubSuppression?.reason, "unsubscribed");
        assert.strictEqual(optOutSuppression?.reason, "unsubscribed");
        assert.strictEqual(bouncedSuppression?.reason, "hard-bounce");
        assert.strictEqual(upgradedSuppression?.reason, "unsubscribed");

        const removeAttempt = yield* client.suppressions
          .remove({
            params: {
              ...params,
              suppressionId: unsubSuppression?.id ?? assert.fail(),
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(removeAttempt._tag, "SuppressionNotRemovable");
      })
  );

  test.effect(
    "completes an in-flight Campaign batch cleanly if a queued Contact is deleted before delivery",
    () =>
      Effect.gen(function* deleteContactMidSend() {
        const { client, params } = yield* ownOrganization;
        const outbox = yield* SmtpOutbox;

        yield* client.organizations.updatePostalAddress({
          params,
          payload: { postalAddress: "14 Mill Lane, Bristol" },
        });

        yield* addReadySendingDomain({ client, params }, "acme.example");

        const connection = yield* client.providerConnections.create({
          params,
          payload: {
            from: { email: "news@acme.example", name: "Acme" },
            name: "SMTP",
            smtp: { host: "smtp.example.com", port: 587, security: "none" },
          },
        });

        const list = yield* client.lists.create({
          params,
          payload: { name: "Newsletter" },
        });

        const deletedBeforeSend = yield* client.contacts.create({
          params,
          payload: { email: "leaving@example.com", listIds: [list.id] },
        });

        yield* client.contacts.create({
          params,
          payload: { email: "staying@example.com", listIds: [list.id] },
        });

        const campaign = yield* client.campaigns.create({
          params,
          payload: {
            excludedListIds: [],
            from: { email: "news@acme.example" },
            html: "<p>Hello {{ email }}</p>",
            listIds: [list.id],
            providerConnectionId: connection.id,
            subject: "Mid-send delete",
          },
        });

        yield* client.campaigns.send({
          params: { ...params, campaignId: campaign.id },
        });

        yield* client.contacts.remove({
          params: { ...params, contactId: deletedBeforeSend.id },
        });

        yield* TestClock.withLive((yield* QueueWorker).deliverAll);

        const finished = yield* client.campaigns.get({
          params: { ...params, campaignId: campaign.id },
        });

        assert.strictEqual(finished.status, "sent");
        assert.strictEqual(finished.recipients.sent, 1);
        assert.strictEqual(finished.recipients.failed, 1);
        assert.deepStrictEqual(
          (yield* outbox.sent)
            .filter((record) => record.email.subject === "Mid-send delete")
            .map((record) => record.email.to),
          ["staying@example.com"]
        );
      })
  );

  test.effect(
    "records late bounce feedback cleanly after the recipient Contact has been deleted and anonymized",
    () =>
      Effect.gen(function* lateBounceAfterDelete() {
        const owner = yield* sesSetup;
        const { client, params } = owner;

        const contact = yield* client.contacts.create({
          params,
          payload: {
            email: "late-bounce@example.com",
            listIds: [owner.listId],
          },
        });

        const subject = "Late bounce after delete";

        const campaign = yield* client.campaigns.create({
          params,
          payload: {
            excludedListIds: [],
            from: { email: "news@acme.example" },
            html: "<p>Hello</p>",
            listIds: [owner.listId],
            providerConnectionId: owner.connectionId,
            subject,
          },
        });

        yield* client.campaigns.send({
          params: { ...params, campaignId: campaign.id },
        });

        yield* TestClock.withLive((yield* QueueWorker).deliverAll);

        const sentRecords = (yield* (yield* SesOutbox).sent).flatMap(
          ({ email }, index) =>
            email.subject === subject
              ? [{ email, messageId: `ses-${index + 1}` }]
              : []
        );

        const messageId =
          sentRecords.find(
            (record) => record.email.to === "late-bounce@example.com"
          )?.messageId ?? assert.fail();

        yield* client.contacts.remove({
          params: { ...params, contactId: contact.id },
        });

        const status = yield* postSignedSns(
          owner.url,
          notification(sesBounce(messageId, "Permanent"))
        );

        assert.strictEqual(status, 200);

        const report = yield* client.campaigns.report({
          params: { ...params, campaignId: campaign.id },
        });

        assert.strictEqual(report.hardBounced, 1);
      })
  );
});
