import { assert, layer } from "@effect/vitest";
import {
  ContactFieldIdSchema,
  ContactIdSchema,
  MAX_CONTACT_FIELDS,
} from "@repo/domain";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";

import {
  clientWithCookie,
  ownOrganization,
  send,
  signedInPerson,
} from "./accounts.ts";
import { TestApp } from "./harness.ts";

const FIELD_ID = /^fld_[0-7][0-9a-hjkmnp-tv-z]{25}$/u;

const NO_SUCH_FIELD = ContactFieldIdSchema.make(
  "fld_00000000000000000000000000"
);

const NO_SUCH_CONTACT = ContactIdSchema.make("cnt_00000000000000000000000000");

layer(TestApp, { timeout: "2 minutes" })(
  "Contact custom fields and search",
  (test) => {
    test.effect(
      "creates, lists, reads, renames and removes custom fields of every type",
      () =>
        Effect.gen(function* fieldCrud() {
          const { client, params } = yield* ownOrganization;

          const company = yield* client.contactFields.create({
            params,
            payload: { key: "Company", name: "Company name", type: "text" },
          });

          const seats = yield* client.contactFields.create({
            params,
            payload: { key: "seats", name: "Seats", type: "number" },
          });

          const renewal = yield* client.contactFields.create({
            params,
            payload: { key: "renewal_date", name: "Renewal", type: "date" },
          });

          const vip = yield* client.contactFields.create({
            params,
            payload: { key: "vip", name: "VIP", type: "boolean" },
          });

          assert.match(company.id, FIELD_ID);
          assert.strictEqual(company.key, "company");
          assert.strictEqual(company.name, "Company name");
          assert.strictEqual(company.type, "text");

          const listed = yield* client.contactFields.list({ params });
          assert.deepStrictEqual(listed, [company, seats, renewal, vip]);

          const fetched = yield* client.contactFields.get({
            params: { ...params, contactFieldId: seats.id },
          });

          assert.deepStrictEqual(fetched, seats);

          const renamed = yield* client.contactFields.update({
            params: { ...params, contactFieldId: company.id },
            payload: { name: "Organization" },
          });

          assert.strictEqual(renamed.name, "Organization");
          assert.strictEqual(renamed.key, "company");
          assert.strictEqual(renamed.type, "text");

          yield* client.contactFields.remove({
            params: { ...params, contactFieldId: vip.id },
          });

          const afterRemove = yield* client.contactFields.list({ params });
          assert.deepStrictEqual(
            afterRemove.map((field) => field.key),
            ["company", "seats", "renewal_date"]
          );

          const missingGet = yield* client.contactFields
            .get({ params: { ...params, contactFieldId: NO_SUCH_FIELD } })
            .pipe(Effect.flip);

          const missingUpdate = yield* client.contactFields
            .update({
              params: { ...params, contactFieldId: NO_SUCH_FIELD },
              payload: { name: "Nope" },
            })
            .pipe(Effect.flip);

          const missingRemove = yield* client.contactFields
            .remove({ params: { ...params, contactFieldId: NO_SUCH_FIELD } })
            .pipe(Effect.flip);

          assert.strictEqual(missingGet._tag, "ContactFieldNotFound");
          assert.strictEqual(missingUpdate._tag, "ContactFieldNotFound");
          assert.strictEqual(missingRemove._tag, "ContactFieldNotFound");
        })
    );

    test.effect(
      "refuses duplicate field keys in one Organization, allows the same key in another, and enforces the per-Organization limit",
      () =>
        Effect.gen(function* uniquenessAndLimit() {
          const first = yield* ownOrganization;
          const second = yield* ownOrganization;

          yield* first.client.contactFields.create({
            params: first.params,
            payload: { key: "tier", name: "Tier", type: "text" },
          });

          const duplicate = yield* first.client.contactFields
            .create({
              params: first.params,
              payload: { key: "TIER", name: "Another Tier", type: "number" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(duplicate._tag, "ContactFieldAlreadyExists");

          const otherOrg = yield* second.client.contactFields.create({
            params: second.params,
            payload: { key: "tier", name: "Tier", type: "number" },
          });

          assert.strictEqual(otherOrg.key, "tier");
          assert.strictEqual(otherOrg.type, "number");

          const sql = yield* SqlClient.SqlClient;

          yield* sql`
            insert into contact_fields (id, organization_id, key, name, type)
            select
              'fld_0000000000000000000000' || lpad(i::text, 4, '0'),
              ${first.params.organizationId},
              'field_' || i::text,
              'Field ' || i::text,
              'text'
            from generate_series(1, ${MAX_CONTACT_FIELDS - 2}) as s(i)
          `;

          yield* first.client.contactFields.create({
            params: first.params,
            payload: { key: "final_allowed", name: "Final", type: "text" },
          });

          const overLimit = yield* first.client.contactFields
            .create({
              params: first.params,
              payload: { key: "one_too_many", name: "Extra", type: "text" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(overLimit._tag, "ContactFieldLimitReached");
        })
    );

    test.effect(
      "stores, updates, clears and validates typed custom fields on Contacts, and cascades when a field is deleted",
      () =>
        Effect.gen(function* contactFieldValues() {
          const { client, params } = yield* ownOrganization;

          const company = yield* client.contactFields.create({
            params,
            payload: { key: "company", name: "Company", type: "text" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "seats", name: "Seats", type: "number" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "renewal", name: "Renewal", type: "date" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "vip", name: "VIP", type: "boolean" },
          });

          const created = yield* client.contacts.create({
            params,
            payload: {
              email: "ada@example.com",
              fields: {
                company: "Analytical Engines",
                renewal: "2026-12-31",
                seats: 12,
                vip: true,
              },
            },
          });

          assert.deepStrictEqual(created.fields, {
            company: "Analytical Engines",
            renewal: "2026-12-31",
            seats: 12,
            vip: true,
          });

          const fetched = yield* client.contacts.get({
            params: { ...params, contactId: created.id },
          });

          assert.deepStrictEqual(fetched, created);

          const updated = yield* client.contacts.update({
            params: { ...params, contactId: created.id },
            payload: {
              fields: {
                seats: 25,
                vip: null,
              },
            },
          });

          assert.deepStrictEqual(updated.fields, {
            company: "Analytical Engines",
            renewal: "2026-12-31",
            seats: 25,
          });

          const unknownKey = yield* client.contacts
            .create({
              params,
              payload: {
                email: "grace@example.com",
                fields: { nonexistent: "x" },
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(unknownKey._tag, "InvalidContactFieldValue");
          assert.strictEqual(
            (yield* client.contacts.list({ params, query: {} })).total,
            1
          );

          const wrongType = yield* client.contacts
            .update({
              params: { ...params, contactId: created.id },
              payload: { fields: { seats: "not-a-number" } },
            })
            .pipe(Effect.flip);

          assert.strictEqual(wrongType._tag, "InvalidContactFieldValue");

          const badDate = yield* client.contacts
            .update({
              params: { ...params, contactId: created.id },
              payload: { fields: { renewal: "2026-02-29" } },
            })
            .pipe(Effect.flip);

          assert.strictEqual(badDate._tag, "InvalidContactFieldValue");

          const missingContact = yield* client.contacts
            .get({ params: { ...params, contactId: NO_SUCH_CONTACT } })
            .pipe(Effect.flip);

          const missingUpdate = yield* client.contacts
            .update({
              params: { ...params, contactId: NO_SUCH_CONTACT },
              payload: { fields: { seats: 1 } },
            })
            .pipe(Effect.flip);

          assert.strictEqual(missingContact._tag, "ContactNotFound");
          assert.strictEqual(missingUpdate._tag, "ContactNotFound");

          yield* client.contactFields.remove({
            params: { ...params, contactFieldId: company.id },
          });

          const afterDelete = yield* client.contacts.get({
            params: { ...params, contactId: created.id },
          });

          assert.deepStrictEqual(afterDelete.fields, {
            renewal: "2026-12-31",
            seats: 25,
          });
        })
    );

    test.effect(
      "searches Contacts by email case-insensitively and escapes LIKE wildcards",
      () =>
        Effect.gen(function* emailSearch() {
          const { client, params } = yield* ownOrganization;

          yield* client.contacts.create({
            params,
            payload: { email: "Ada.Lovelace@acme.example" },
          });

          yield* client.contacts.create({
            params,
            payload: { email: "grace_hopper@beta.example" },
          });

          yield* client.contacts.create({
            params,
            payload: { email: "graceXhopper@beta.example" },
          });

          const byDomain = yield* client.contacts.list({
            params,
            query: { search: "ACME.EXAMPLE" },
          });

          assert.deepStrictEqual(
            byDomain.contacts.map((contact) => contact.email),
            ["Ada.Lovelace@acme.example"]
          );
          assert.strictEqual(byDomain.total, 1);

          const underscoreLiteral = yield* client.contacts.list({
            params,
            query: { search: "grace_hopper" },
          });

          assert.deepStrictEqual(
            underscoreLiteral.contacts.map((contact) => contact.email),
            ["grace_hopper@beta.example"]
          );
          assert.strictEqual(underscoreLiteral.total, 1);

          const percentLiteral = yield* client.contacts.list({
            params,
            query: { search: "%" },
          });

          assert.strictEqual(percentLiteral.total, 0);
        })
    );

    test.effect(
      "filters Contacts by typed custom fields, combined with List and email search",
      () =>
        Effect.gen(function* fieldFilters() {
          const { client, params } = yield* ownOrganization;

          const news = yield* client.lists.create({
            params,
            payload: { name: "News" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "company", name: "Company", type: "text" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "seats", name: "Seats", type: "number" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "renewal", name: "Renewal", type: "date" },
          });

          yield* client.contactFields.create({
            params,
            payload: { key: "vip", name: "VIP", type: "boolean" },
          });

          yield* client.contacts.create({
            params,
            payload: {
              email: "ada@acme.example",
              fields: {
                company: "Acme Corp",
                renewal: "2026-06-01",
                seats: 10,
                vip: true,
              },
              listIds: [news.id],
            },
          });

          yield* client.contacts.create({
            params,
            payload: {
              email: "grace@acme.example",
              fields: {
                company: "Acme Labs",
                renewal: "2026-12-01",
                seats: 50,
                vip: false,
              },
              listIds: [news.id],
            },
          });

          yield* client.contacts.create({
            params,
            payload: {
              email: "alan@other.example",
              fields: {
                company: "Acme Corp",
                renewal: "2027-01-15",
                seats: 100,
                vip: true,
              },
            },
          });

          yield* client.contacts.create({
            params,
            payload: {
              email: "vip-other@other.example",
              fields: {
                company: "Other Corp",
                vip: true,
              },
              listIds: [news.id],
            },
          });

          yield* client.contacts.create({
            params,
            payload: {
              email: "vip-nolist@acme.example",
              fields: {
                company: "No List Corp",
                vip: true,
              },
            },
          });

          const unsubVip = yield* client.contacts.create({
            params,
            payload: {
              email: "vip-unsub@acme.example",
              fields: {
                company: "Unsub Corp",
                vip: true,
              },
              listIds: [news.id],
            },
          });

          const sql = yield* SqlClient.SqlClient;

          yield* sql`
            update subscriptions
            set status = 'unsubscribed'
            where contact_id = ${unsubVip.id}
              and list_id = ${news.id}
          `;

          yield* client.contacts.create({
            params,
            payload: {
              email: "no-company@other.example",
              fields: { vip: false },
            },
          });

          const textEq = yield* client.contacts.list({
            params,
            query: { fieldKey: "company", fieldValue: "acme corp" },
          });

          assert.deepStrictEqual(
            textEq.contacts.map((contact) => contact.email).toSorted(),
            ["ada@acme.example", "alan@other.example"]
          );

          const textContains = yield* client.contacts.list({
            params,
            query: {
              fieldKey: "company",
              fieldOp: "contains",
              fieldValue: "labs",
            },
          });

          assert.deepStrictEqual(
            textContains.contacts.map((contact) => contact.email),
            ["grace@acme.example"]
          );

          const numberGte = yield* client.contacts.list({
            params,
            query: { fieldKey: "seats", fieldOp: "gte", fieldValue: "50" },
          });

          assert.deepStrictEqual(
            numberGte.contacts.map((contact) => contact.email).toSorted(),
            ["alan@other.example", "grace@acme.example"]
          );

          const dateBefore = yield* client.contacts.list({
            params,
            query: {
              fieldKey: "renewal",
              fieldOp: "lt",
              fieldValue: "2026-12-01",
            },
          });

          assert.deepStrictEqual(
            dateBefore.contacts.map((contact) => contact.email),
            ["ada@acme.example"]
          );

          const boolEq = yield* client.contacts.list({
            params,
            query: { fieldKey: "vip", fieldValue: "true" },
          });

          assert.deepStrictEqual(
            boolEq.contacts.map((contact) => contact.email).toSorted(),
            [
              "ada@acme.example",
              "alan@other.example",
              "vip-nolist@acme.example",
              "vip-other@other.example",
              "vip-unsub@acme.example",
            ]
          );

          const combined = yield* client.contacts.list({
            params,
            query: {
              fieldKey: "vip",
              fieldValue: "true",
              listId: news.id,
              search: "acme.example",
              status: "subscribed",
            },
          });

          assert.deepStrictEqual(
            combined.contacts.map((contact) => contact.email),
            ["ada@acme.example"]
          );
          assert.strictEqual(combined.total, 1);

          const existsFilter = yield* client.contacts.list({
            params,
            query: { fieldKey: "company", fieldOp: "exists" },
          });

          assert.strictEqual(existsFilter.total, 6);
          assert.notInclude(
            existsFilter.contacts.map((contact) => contact.email),
            "no-company@other.example"
          );

          const unknownField = yield* client.contacts
            .list({
              params,
              query: { fieldKey: "no_such_field", fieldValue: "x" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(unknownField._tag, "ContactFieldNotFound");

          const badFilterValue = yield* client.contacts
            .list({
              params,
              query: { fieldKey: "seats", fieldValue: "not-a-number" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(badFilterValue._tag, "InvalidContactFieldValue");

          const badOperator = yield* client.contacts
            .list({
              params,
              query: { fieldKey: "vip", fieldOp: "gt", fieldValue: "true" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(badOperator._tag, "InvalidContactFieldValue");
        })
    );

    test.effect(
      "refuses malformed field filter query parameter combinations",
      () =>
        Effect.gen(function* badQueryParams() {
          const cookie = yield* signedInPerson;
          const client = yield* clientWithCookie(cookie);

          const organization = yield* client.organizations.create({
            payload: { name: "Acme" },
          });

          const base = `/api/organizations/${organization.id}/contacts`;

          const valueWithoutKey = yield* send("GET", `${base}?fieldValue=foo`, {
            headers: { cookie },
          });

          const keyWithoutValue = yield* send("GET", `${base}?fieldKey=plan`, {
            headers: { cookie },
          });

          const existsWithValue = yield* send(
            "GET",
            `${base}?fieldKey=plan&fieldOp=exists&fieldValue=pro`,
            { headers: { cookie } }
          );

          assert.strictEqual(valueWithoutKey.status, 400);
          assert.strictEqual(keyWithoutValue.status, 400);
          assert.strictEqual(existsWithValue.status, 400);
        })
    );
  }
);
