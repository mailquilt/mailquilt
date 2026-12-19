import { assert, layer } from "@effect/vitest";
import {
  ContactIdSchema,
  createCsvStreamParser,
  MAX_TAGS_PER_CONTACT,
  MAX_TAGS_PER_ORGANIZATION,
  TagIdSchema,
} from "@repo/domain";
import { Effect, Stream } from "effect";
import { SqlClient } from "effect/sql";

import {
  clientWithApiKey,
  ownOrganization,
  signUpAndSignIn,
  uniqueEmail,
} from "./accounts.ts";
import { TestApp } from "./harness.ts";

const NO_SUCH_TAG = TagIdSchema.make("tag_00000000000000000000000000");
const NO_SUCH_CONTACT = ContactIdSchema.make("cnt_00000000000000000000000000");

const readCsvRows = (stream: Stream.Stream<Uint8Array, unknown>) =>
  Effect.gen(function* parseExportedCsv() {
    const text = yield* stream.pipe(Stream.decodeText(), Stream.mkString);
    const parser = createCsvStreamParser();
    const pushed = parser.push(text);
    assert.isTrue(pushed.ok);

    if (!pushed.ok) {
      return [];
    }

    const finished = parser.finish();
    assert.isTrue(finished.ok);

    if (!finished.ok) {
      return [];
    }

    return [...pushed.rows, ...finished.rows];
  });

layer(TestApp, { timeout: "2 minutes" })("Tags and Contact tagging", (test) => {
  test.effect(
    "creates, lists alphabetically with Contact counts, renames (including case-only), and deletes Tags cascading detachment without affecting Subscriptions",
    () =>
      Effect.gen(function* tagCrudLifecycle() {
        const { client, params } = yield* ownOrganization;

        const list = yield* client.lists.create({
          params,
          payload: { name: "Weekly roast" },
        });

        const contact = yield* client.contacts.create({
          params,
          payload: { email: "maya@example.com", listIds: [list.id] },
        });

        const wholesale = yield* client.tags.create({
          params,
          payload: { name: "Wholesale" },
        });

        const alpha = yield* client.tags.create({
          params,
          payload: { name: "alpha" },
        });

        assert.isTrue(wholesale.id.startsWith("tag_"));
        assert.strictEqual(wholesale.name, "Wholesale");
        assert.strictEqual(wholesale.contactCount, 0);

        const taggedContact = yield* client.contacts.addTag({
          params: { ...params, contactId: contact.id, tagId: wholesale.id },
        });

        assert.deepStrictEqual(
          taggedContact.tags.map((tag) => [tag.id, tag.name]),
          [[wholesale.id, "Wholesale"]]
        );

        const listed = yield* client.tags.list({ params });
        assert.deepStrictEqual(
          listed.map((tag) => [tag.name, tag.contactCount]),
          [
            ["alpha", 0],
            ["Wholesale", 1],
          ]
        );

        const fetched = yield* client.tags.get({
          params: { ...params, tagId: wholesale.id },
        });

        assert.strictEqual(fetched.name, "Wholesale");
        assert.strictEqual(fetched.contactCount, 1);

        const caseRenamed = yield* client.tags.update({
          params: { ...params, tagId: wholesale.id },
          payload: { name: "WHOLESALE" },
        });

        assert.strictEqual(caseRenamed.name, "WHOLESALE");
        assert.strictEqual(caseRenamed.contactCount, 1);

        const renamed = yield* client.tags.update({
          params: { ...params, tagId: wholesale.id },
          payload: { name: "VIP buyers" },
        });

        assert.strictEqual(renamed.name, "VIP buyers");

        yield* client.tags.remove({
          params: { ...params, tagId: wholesale.id },
        });

        const afterRemove = yield* client.tags.list({ params });
        assert.deepStrictEqual(
          afterRemove.map((tag) => tag.id),
          [alpha.id]
        );

        const contactAfterDelete = yield* client.contacts.get({
          params: { ...params, contactId: contact.id },
        });

        assert.deepStrictEqual(contactAfterDelete.tags, []);
        assert.strictEqual(contactAfterDelete.subscriptions.length, 1);
        assert.strictEqual(
          contactAfterDelete.subscriptions[0]?.status,
          "subscribed"
        );

        const missingGet = yield* client.tags
          .get({ params: { ...params, tagId: NO_SUCH_TAG } })
          .pipe(Effect.flip);

        const missingUpdate = yield* client.tags
          .update({
            params: { ...params, tagId: NO_SUCH_TAG },
            payload: { name: "Ghost" },
          })
          .pipe(Effect.flip);

        const missingRemove = yield* client.tags
          .remove({ params: { ...params, tagId: NO_SUCH_TAG } })
          .pipe(Effect.flip);

        assert.strictEqual(missingGet._tag, "TagNotFound");
        assert.strictEqual(missingUpdate._tag, "TagNotFound");
        assert.strictEqual(missingRemove._tag, "TagNotFound");
      })
  );

  test.effect(
    "enforces case-insensitive Tag uniqueness per Organization and allows the same name in another Organization",
    () =>
      Effect.gen(function* caseInsensitiveUniqueness() {
        const first = yield* ownOrganization;
        const second = yield* ownOrganization;

        const vip = yield* first.client.tags.create({
          params: first.params,
          payload: { name: "VIP customer" },
        });

        const retail = yield* first.client.tags.create({
          params: first.params,
          payload: { name: "Retail" },
        });

        const duplicateCreate = yield* first.client.tags
          .create({
            params: first.params,
            payload: { name: "vip CUSTOMER" },
          })
          .pipe(Effect.flip);

        const duplicateRename = yield* first.client.tags
          .update({
            params: { ...first.params, tagId: retail.id },
            payload: { name: "vip customer" },
          })
          .pipe(Effect.flip);

        const otherOrgTag = yield* second.client.tags.create({
          params: second.params,
          payload: { name: "vip customer" },
        });

        assert.strictEqual(duplicateCreate._tag, "TagAlreadyExists");
        assert.strictEqual(duplicateRename._tag, "TagAlreadyExists");
        assert.strictEqual(otherOrgTag.name, "vip customer");
        assert.notStrictEqual(otherOrgTag.id, vip.id);
      })
  );

  test.effect(
    "enforces the 500 Tags per Organization limit with TagLimitReached",
    () =>
      Effect.gen(function* orgTagLimit() {
        const { client, params } = yield* ownOrganization;
        const sql = yield* SqlClient.SqlClient;

        yield* sql`
          insert into tags (id, organization_id, name)
          select
            'tag_01h455vb4pex5vsknk084s' || lpad(n::text, 4, '0'),
            ${params.organizationId},
            'Tag ' || n::text
          from generate_series(1, ${MAX_TAGS_PER_ORGANIZATION - 1}) as n
        `;

        const lastAllowed = yield* client.tags.create({
          params,
          payload: { name: "Tag 500" },
        });

        assert.strictEqual(lastAllowed.name, "Tag 500");

        const overLimit = yield* client.tags
          .create({
            params,
            payload: { name: "Tag 501" },
          })
          .pipe(Effect.flip);

        assert.strictEqual(overLimit._tag, "TagLimitReached");

        yield* client.tags.remove({
          params: { ...params, tagId: lastAllowed.id },
        });

        const afterDelete = yield* client.tags.create({
          params,
          payload: { name: "Tag 501" },
        });

        assert.strictEqual(afterDelete.name, "Tag 501");
      })
  );

  test.effect(
    "enforces the 50 Tags per Contact limit atomically on single and bulk attach while keeping idempotent re-attach allowed",
    () =>
      Effect.gen(function* contactTagLimit() {
        const { client, params } = yield* ownOrganization;
        const sql = yield* SqlClient.SqlClient;

        const fullContact = yield* client.contacts.create({
          params,
          payload: { email: uniqueEmail() },
        });

        const emptyContact = yield* client.contacts.create({
          params,
          payload: { email: uniqueEmail() },
        });

        const tagIds = Array.from(
          { length: MAX_TAGS_PER_CONTACT + 1 },
          (_, index) =>
            TagIdSchema.make(
              `tag_01h455vb4pex5vsknk085s${String(index + 1).padStart(4, "0")}`
            )
        );

        yield* sql`
          insert into tags (id, organization_id, name)
          select
            'tag_01h455vb4pex5vsknk085s' || lpad(n::text, 4, '0'),
            ${params.organizationId},
            'Limit Tag ' || n::text
          from generate_series(1, ${MAX_TAGS_PER_CONTACT + 1}) as n
        `;

        const firstFifty = tagIds.slice(0, MAX_TAGS_PER_CONTACT);
        const fiftyFirst = tagIds[MAX_TAGS_PER_CONTACT] ?? assert.fail();
        const firstTag = firstFifty[0] ?? assert.fail();

        const [first, ...rest] = firstFifty;
        assert.isDefined(first);

        const initialBulk = yield* client.contacts.attachTags({
          params,
          payload: {
            contactIds: [fullContact.id],
            tagIds: [first, ...rest],
          },
        });

        assert.strictEqual(initialBulk.attached, MAX_TAGS_PER_CONTACT);
        assert.strictEqual(initialBulk.alreadyAttached, 0);

        const idempotentSingle = yield* client.contacts.addTag({
          params: { ...params, contactId: fullContact.id, tagId: firstTag },
        });

        assert.strictEqual(idempotentSingle.tags.length, MAX_TAGS_PER_CONTACT);

        const singleOverLimit = yield* client.contacts
          .addTag({
            params: { ...params, contactId: fullContact.id, tagId: fiftyFirst },
          })
          .pipe(Effect.flip);

        assert.strictEqual(singleOverLimit._tag, "ContactTagLimitReached");

        const bulkOverLimit = yield* client.contacts
          .attachTags({
            params,
            payload: {
              contactIds: [emptyContact.id, fullContact.id],
              tagIds: [fiftyFirst],
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(bulkOverLimit._tag, "ContactTagLimitReached");

        const untouched = yield* client.contacts.get({
          params: { ...params, contactId: emptyContact.id },
        });

        assert.deepStrictEqual(untouched.tags, []);
      })
  );

  test.effect(
    "performs set-based bulk attach and detach and filters GET /contacts and CSV export by tagId combined with listId, status, search, and custom field",
    () =>
      Effect.gen(function* bulkAndCombinedFiltering() {
        const { client, params } = yield* ownOrganization;

        const news = yield* client.lists.create({
          params,
          payload: { name: "Weekly news" },
        });

        const beta = yield* client.lists.create({
          params,
          payload: { doubleOptIn: true, name: "Beta" },
        });

        yield* client.contactFields.create({
          params,
          payload: { key: "city", name: "City", type: "text" },
        });

        const vip = yield* client.tags.create({
          params,
          payload: { name: "VIP" },
        });

        const portland = yield* client.tags.create({
          params,
          payload: { name: "Portland" },
        });

        const maya = yield* client.contacts.create({
          params,
          payload: {
            email: "maya@fernhill.example",
            fields: { city: "Portland" },
            listIds: [news.id],
          },
        });

        const tomasz = yield* client.contacts.create({
          params,
          payload: {
            email: "tomasz@fernhill.example",
            fields: { city: "Seattle" },
            listIds: [news.id],
          },
        });

        const priya = yield* client.contacts.create({
          params,
          payload: {
            email: "priya@fernhill.example",
            fields: { city: "Portland" },
            listIds: [beta.id],
          },
        });

        const attached = yield* client.contacts.attachTags({
          params,
          payload: {
            contactIds: [maya.id, tomasz.id, priya.id],
            tagIds: [vip.id],
          },
        });

        assert.strictEqual(attached.attached, 3);
        assert.strictEqual(attached.alreadyAttached, 0);

        const repeatAttach = yield* client.contacts.attachTags({
          params,
          payload: {
            contactIds: [maya.id, priya.id],
            tagIds: [vip.id, portland.id],
          },
        });

        assert.strictEqual(repeatAttach.attached, 2);
        assert.strictEqual(repeatAttach.alreadyAttached, 2);

        const missingContactAttach = yield* client.contacts
          .attachTags({
            params,
            payload: {
              contactIds: [maya.id, NO_SUCH_CONTACT],
              tagIds: [portland.id],
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(missingContactAttach._tag, "ContactNotFound");

        const missingTagAttach = yield* client.contacts
          .attachTags({
            params,
            payload: {
              contactIds: [maya.id],
              tagIds: [NO_SUCH_TAG],
            },
          })
          .pipe(Effect.flip);

        assert.strictEqual(missingTagAttach._tag, "TagNotFound");

        const byTagOnly = yield* client.contacts.list({
          params,
          query: { tagId: portland.id },
        });

        assert.deepStrictEqual(
          byTagOnly.contacts.map((contact) => contact.email).toSorted(),
          ["maya@fernhill.example", "priya@fernhill.example"]
        );

        const combined = yield* client.contacts.list({
          params,
          query: {
            fieldKey: "city",
            fieldOp: "eq",
            fieldValue: "Portland",
            listId: news.id,
            search: "fernhill",
            status: "subscribed",
            tagId: vip.id,
          },
        });

        assert.deepStrictEqual(
          combined.contacts.map((contact) => contact.email),
          ["maya@fernhill.example"]
        );

        const exportedStream = yield* client.contacts.export({
          params,
          query: {
            fieldKey: "city",
            fieldOp: "eq",
            fieldValue: "Portland",
            listId: news.id,
            search: "fernhill",
            status: "subscribed",
            tagId: vip.id,
          },
        });

        const csvRows = yield* readCsvRows(exportedStream.body);
        assert.strictEqual(csvRows.length, 2);
        assert.strictEqual(csvRows[1]?.[0], "maya@fernhill.example");

        const unknownTagFilter = yield* client.contacts
          .list({ params, query: { tagId: NO_SUCH_TAG } })
          .pipe(Effect.flip);

        assert.strictEqual(unknownTagFilter._tag, "TagNotFound");

        const detached = yield* client.contacts.detachTags({
          params,
          payload: {
            contactIds: [tomasz.id, priya.id],
            tagIds: [vip.id, portland.id],
          },
        });

        assert.strictEqual(detached.detached, 3);
        assert.strictEqual(detached.notAttached, 1);

        const afterDetach = yield* client.contacts.list({
          params,
          query: { tagId: vip.id },
        });

        assert.deepStrictEqual(
          afterDetach.contacts.map((contact) => contact.email),
          ["maya@fernhill.example"]
        );

        const removedSingle = yield* client.contacts.removeTag({
          params: { ...params, contactId: maya.id, tagId: vip.id },
        });

        assert.deepStrictEqual(
          removedSingle.tags.map((tag) => tag.id),
          [portland.id]
        );
      })
  );

  test.effect(
    "allows contacts:write API keys to attach/detach existing Tags while restricting Tag CRUD to tags:write",
    () =>
      Effect.gen(function* apiKeyTagPermissions() {
        const owner = yield* signUpAndSignIn(uniqueEmail());

        const organization = yield* owner.client.organizations.create({
          payload: { name: "Scoped Tags Org" },
        });

        const params = { organizationId: organization.id };

        const contact = yield* owner.client.contacts.create({
          params,
          payload: { email: uniqueEmail() },
        });

        const tag = yield* owner.client.tags.create({
          params,
          payload: { name: "Existing Tag" },
        });

        const contactsWriteKey = yield* owner.client.apiKeys.create({
          params,
          payload: { name: "CRM Sync", scopes: ["contacts:write"] },
        });

        const crmClient = yield* clientWithApiKey(contactsWriteKey.token);

        const attached = yield* crmClient.contacts.addTag({
          params: { ...params, contactId: contact.id, tagId: tag.id },
        });

        assert.deepStrictEqual(
          attached.tags.map((item) => item.id),
          [tag.id]
        );

        const detached = yield* crmClient.contacts.removeTag({
          params: { ...params, contactId: contact.id, tagId: tag.id },
        });

        assert.deepStrictEqual(detached.tags, []);

        const bulkAttached = yield* crmClient.contacts.attachTags({
          params,
          payload: { contactIds: [contact.id], tagIds: [tag.id] },
        });

        assert.strictEqual(bulkAttached.attached, 1);

        const createDenied = yield* crmClient.tags
          .create({ params, payload: { name: "Unauthorized" } })
          .pipe(Effect.flip);

        assert.strictEqual(createDenied._tag, "InsufficientScope");
      })
  );

  test.effect(
    "preserves attached Tags on Contact email edit and cascades contact_tags when deleting a Contact",
    () =>
      Effect.gen(function* contactLifecycleAndTagCascade() {
        const { client } = yield* signUpAndSignIn(uniqueEmail());

        const organization = yield* client.organizations.create({
          payload: { name: "Lifecycle Tags Org" },
        });

        const params = { organizationId: organization.id };

        const contact = yield* client.contacts.create({
          params,
          payload: { email: uniqueEmail() },
        });

        const tag = yield* client.tags.create({
          params,
          payload: { name: "VIP" },
        });

        yield* client.contacts.addTag({
          params: { ...params, contactId: contact.id, tagId: tag.id },
        });

        const renamedEmail = uniqueEmail();

        const updated = yield* client.contacts.update({
          params: { ...params, contactId: contact.id },
          payload: { email: renamedEmail },
        });

        assert.strictEqual(updated.email, renamedEmail);
        assert.deepStrictEqual(
          updated.tags.map((item) => item.id),
          [tag.id]
        );

        yield* client.contacts.remove({
          params: { ...params, contactId: contact.id },
        });

        const tagsAfterDelete = yield* client.tags.list({ params });
        const remainingTag = tagsAfterDelete.find((item) => item.id === tag.id);

        assert.strictEqual(remainingTag?.contactCount, 0);
      })
  );
});
