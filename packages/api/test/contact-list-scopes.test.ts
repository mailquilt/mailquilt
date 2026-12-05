import { assert, layer } from "@effect/vitest";
import { MailquiltApi } from "@repo/contract";
import { QueueInbox } from "@repo/core/testing";
import { ListIdSchema } from "@repo/domain";
import { Effect, Stream } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { HttpApiClient } from "effect/http-api";

import { ownOrganization } from "./accounts.ts";
import { APP_URL, AppFetch, TestApp } from "./harness.ts";

const MISSING_LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02z");

const encodeCsv = (csv: string) => Stream.make(new TextEncoder().encode(csv));

const clientWithApiKey = (token: string) =>
  Effect.gen(function* apiKeyClient() {
    const fetch = yield* AppFetch;

    return yield* HttpApiClient.make(MailquiltApi, {
      baseUrl: APP_URL,
      transformClient: HttpClient.mapRequest(
        HttpClientRequest.setHeader("authorization", `Bearer ${token}`)
      ),
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, fetch)
    );
  });

layer(TestApp, { timeout: "2 minutes" })(
  "Contact endpoint conditional List API-key scopes",
  (test) => {
    test.effect(
      "requires lists:read alongside contacts:read when listing Contacts filtered by listId",
      () =>
        Effect.gen(function* listContactsListScope() {
          const { client: owner, params } = yield* ownOrganization;

          const list = yield* owner.lists.create({
            params,
            payload: { name: "Newsletter" },
          });

          const contact = yield* owner.contacts.create({
            params,
            payload: {
              email: "subscriber@example.com",
              listIds: [list.id],
            },
          });

          const contactsReadOnlyKey = yield* owner.apiKeys.create({
            params,
            payload: {
              name: "Contacts read only",
              scopes: ["contacts:read"],
            },
          });

          const contactsAndListsReadKey = yield* owner.apiKeys.create({
            params,
            payload: {
              name: "Contacts and Lists read",
              scopes: ["contacts:read", "lists:read"],
            },
          });

          const contactsOnlyClient = yield* clientWithApiKey(
            contactsReadOnlyKey.token
          );

          const contactsAndListsClient = yield* clientWithApiKey(
            contactsAndListsReadKey.token
          );

          const unfiltered = yield* contactsOnlyClient.contacts.list({
            params,
            query: {},
          });

          assert.strictEqual(unfiltered.contacts.length, 1);
          assert.strictEqual(unfiltered.contacts[0]?.id, contact.id);

          const existingListDenied = yield* Effect.flip(
            contactsOnlyClient.contacts.list({
              params,
              query: { listId: list.id },
            })
          );

          assert.strictEqual(existingListDenied._tag, "InsufficientScope");

          if (existingListDenied._tag === "InsufficientScope") {
            assert.strictEqual(existingListDenied.required, "lists:read");
          }

          const missingListDenied = yield* Effect.flip(
            contactsOnlyClient.contacts.list({
              params,
              query: { listId: MISSING_LIST_ID },
            })
          );

          assert.strictEqual(missingListDenied._tag, "InsufficientScope");

          if (missingListDenied._tag === "InsufficientScope") {
            assert.strictEqual(missingListDenied.required, "lists:read");
          }

          const filtered = yield* contactsAndListsClient.contacts.list({
            params,
            query: { listId: list.id },
          });

          assert.strictEqual(filtered.contacts.length, 1);
          assert.strictEqual(filtered.contacts[0]?.id, contact.id);
        })
    );

    test.effect(
      "requires lists:write alongside contacts:write when creating Contacts with non-empty listIds",
      () =>
        Effect.gen(function* createContactListScope() {
          const { client: owner, params } = yield* ownOrganization;
          const inbox = yield* QueueInbox;

          const doubleOptInList = yield* owner.lists.create({
            params,
            payload: { doubleOptIn: true, name: "Double opt-in digest" },
          });

          const contactsWriteOnlyKey = yield* owner.apiKeys.create({
            params,
            payload: {
              name: "Contacts write only",
              scopes: ["contacts:write"],
            },
          });

          const contactsAndListsWriteKey = yield* owner.apiKeys.create({
            params,
            payload: {
              name: "Contacts and Lists write",
              scopes: ["contacts:write", "lists:write"],
            },
          });

          const contactsOnlyClient = yield* clientWithApiKey(
            contactsWriteOnlyKey.token
          );

          const contactsAndListsClient = yield* clientWithApiKey(
            contactsAndListsWriteKey.token
          );

          const withoutLists = yield* contactsOnlyClient.contacts.create({
            params,
            payload: { email: "nolists@example.com" },
          });

          assert.strictEqual(withoutLists.email, "nolists@example.com");

          const withEmptyLists = yield* contactsOnlyClient.contacts.create({
            params,
            payload: { email: "emptylists@example.com", listIds: [] },
          });

          assert.strictEqual(withEmptyLists.email, "emptylists@example.com");

          yield* inbox.takeAll;

          const existingListDenied = yield* Effect.flip(
            contactsOnlyClient.contacts.create({
              params,
              payload: {
                email: "blocked@example.com",
                listIds: [doubleOptInList.id],
              },
            })
          );

          assert.strictEqual(existingListDenied._tag, "InsufficientScope");

          if (existingListDenied._tag === "InsufficientScope") {
            assert.strictEqual(existingListDenied.required, "lists:write");
          }

          const missingListDenied = yield* Effect.flip(
            contactsOnlyClient.contacts.create({
              params,
              payload: {
                email: "probe@example.com",
                listIds: [MISSING_LIST_ID],
              },
            })
          );

          assert.strictEqual(missingListDenied._tag, "InsufficientScope");

          if (missingListDenied._tag === "InsufficientScope") {
            assert.strictEqual(missingListDenied.required, "lists:write");
          }

          assert.strictEqual((yield* inbox.takeAll).length, 0);

          const remainingContacts = yield* owner.contacts.list({
            params,
            query: { search: "blocked@example.com" },
          });

          assert.strictEqual(remainingContacts.contacts.length, 0);

          const subscribed = yield* contactsAndListsClient.contacts.create({
            params,
            payload: {
              email: "allowed@example.com",
              listIds: [doubleOptInList.id],
            },
          });

          assert.strictEqual(subscribed.email, "allowed@example.com");
          assert.strictEqual(subscribed.subscriptions.length, 1);
          assert.strictEqual(
            subscribed.subscriptions[0]?.listId,
            doubleOptInList.id
          );
        })
    );

    test.effect(
      "requires lists:write alongside contacts:write when starting a Contact import with non-empty listIds",
      () =>
        Effect.gen(function* contactImportListScope() {
          const { client: owner, params } = yield* ownOrganization;

          const list = yield* owner.lists.create({
            params,
            payload: { name: "Imported audience" },
          });

          const contactsWriteOnlyKey = yield* owner.apiKeys.create({
            params,
            payload: {
              name: "Import contacts write only",
              scopes: ["contacts:write"],
            },
          });

          const contactsAndListsWriteKey = yield* owner.apiKeys.create({
            params,
            payload: {
              name: "Import contacts and lists write",
              scopes: ["contacts:write", "lists:write"],
            },
          });

          const contactsOnlyClient = yield* clientWithApiKey(
            contactsWriteOnlyKey.token
          );

          const contactsAndListsClient = yield* clientWithApiKey(
            contactsAndListsWriteKey.token
          );

          const csv = "email\r\nalice@example.com\r\nbob@example.com\r\n";

          const noListUpload = yield* contactsOnlyClient.contactImports.upload({
            params,
            payload: encodeCsv(csv),
            query: { filename: "no-lists.csv" },
          });

          const startedNoLists = yield* contactsOnlyClient.contactImports.start(
            {
              params: { ...params, importId: noListUpload.id },
              payload: {
                listIds: [],
                mapping: { emailColumn: 0, fields: {} },
              },
            }
          );

          assert.strictEqual(startedNoLists.status, "queued");

          const listUpload = yield* contactsOnlyClient.contactImports.upload({
            params,
            payload: encodeCsv(csv),
            query: { filename: "with-lists.csv" },
          });

          const existingListDenied = yield* Effect.flip(
            contactsOnlyClient.contactImports.start({
              params: { ...params, importId: listUpload.id },
              payload: {
                listIds: [list.id],
                mapping: { emailColumn: 0, fields: {} },
              },
            })
          );

          assert.strictEqual(existingListDenied._tag, "InsufficientScope");

          if (existingListDenied._tag === "InsufficientScope") {
            assert.strictEqual(existingListDenied.required, "lists:write");
          }

          const missingListDenied = yield* Effect.flip(
            contactsOnlyClient.contactImports.start({
              params: { ...params, importId: listUpload.id },
              payload: {
                listIds: [MISSING_LIST_ID],
                mapping: { emailColumn: 0, fields: {} },
              },
            })
          );

          assert.strictEqual(missingListDenied._tag, "InsufficientScope");

          if (missingListDenied._tag === "InsufficientScope") {
            assert.strictEqual(missingListDenied.required, "lists:write");
          }

          const unchanged = yield* owner.contactImports.get({
            params: { ...params, importId: listUpload.id },
          });

          assert.strictEqual(unchanged.status, "pending_mapping");

          const startedWithLists =
            yield* contactsAndListsClient.contactImports.start({
              params: { ...params, importId: listUpload.id },
              payload: {
                listIds: [list.id],
                mapping: { emailColumn: 0, fields: {} },
              },
            });

          assert.strictEqual(startedWithLists.status, "queued");
          assert.deepStrictEqual(startedWithLists.listIds, [list.id]);
        })
    );
  }
);
