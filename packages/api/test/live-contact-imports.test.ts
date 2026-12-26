import { assert, layer } from "@effect/vitest";
import { LiveContactImporterOutbox } from "@repo/core/testing";
import {
  API_KEY_SCOPES,
  LiveImportFailed,
  LiveImportSource,
} from "@repo/domain";
import { Effect, Redacted } from "effect";

import { clientWithApiKey, signedInClient } from "./accounts.ts";
import { QueueWorker, TestApp } from "./harness.ts";

layer(TestApp, { timeout: "120 seconds" })("Live-API contact imports", (it) => {
  it.effect(
    "discovers remote lists and pulls Mailchimp contacts into the staged pipeline with monotonic consent & suppression preservation",
    () =>
      Effect.gen(function* testMailchimpLivePull() {
        const client = yield* signedInClient;
        const outbox = yield* LiveContactImporterOutbox;
        const worker = yield* QueueWorker;

        const org = yield* client.organizations.create({
          payload: { name: "Live Import Org" },
        });

        const params = { organizationId: org.id };

        const list = yield* client.lists.create({
          params,
          payload: { name: "Imported Newsletter" },
        });

        yield* client.contactFields.create({
          params,
          payload: { key: "first_name", name: "First name", type: "text" },
        });

        yield* outbox.setSources([
          new LiveImportSource({
            id: "aud_news",
            kind: "audience",
            memberCount: 4,
            name: "Weekly Newsletter",
          }),
        ]);

        const discovered = yield* client.contactImports.liveLists({
          params,
          payload: {
            apiKey: Redacted.make("mc-00000000-us14"),
            platform: "mailchimp",
          },
        });

        assert.strictEqual(discovered.lists.length, 1);
        assert.strictEqual(discovered.lists[0]?.id, "aud_news");
        assert.strictEqual(discovered.lists[0]?.name, "Weekly Newsletter");

        yield* outbox.setPullPayload({
          csvBytes: new TextEncoder().encode(
            [
              "Email Address,status,FNAME,TAGS",
              'ada@example.com,subscribed,Ada,"VIP,Founders"',
              'bye@example.com,unsubscribed,Bye,""',
              'cleaned@example.com,cleaned,Clean,""',
              'tx@example.com,non-subscribed,Tx,""',
            ].join("\n")
          ),
          filename: "mailchimp-weekly-newsletter.csv",
        });

        const staged = yield* client.contactImports.livePull({
          params,
          payload: {
            apiKey: Redacted.make("mc-00000000-us14"),
            platform: "mailchimp",
            sourceId: "aud_news",
            sourceName: "Weekly Newsletter",
          },
        });

        assert.strictEqual(staged.status, "pending_mapping");
        assert.strictEqual(staged.sourcePlatform, "mailchimp");
        assert.strictEqual(staged.filename, "mailchimp-weekly-newsletter.csv");
        assert.strictEqual(staged.totalRows, 4);
        assert.strictEqual(staged.previewSummary.subscribed, 1);
        assert.strictEqual(staged.previewSummary.unsubscribed, 1);
        assert.strictEqual(staged.previewSummary.hardBounce, 1);
        assert.strictEqual(staged.previewSummary.nonSubscribed, 1);
        assert.strictEqual(staged.previewSummary.detectedTagCount, 2);

        yield* client.contactImports.start({
          params: { importId: staged.id, organizationId: org.id },
          payload: {
            listIds: [list.id],
            mapping: {
              emailColumn: 0,
              fields: { first_name: 2 },
              tagsColumn: 3,
            },
            optOutUnsubscribed: true,
          },
        });

        yield* worker.deliverAll;

        const finished = yield* client.contactImports.get({
          params: { importId: staged.id, organizationId: org.id },
        });

        assert.strictEqual(finished.status, "completed");
        assert.strictEqual(finished.createdCount, 3);
        assert.strictEqual(finished.suppressedCount, 1);
        assert.strictEqual(finished.optedOutCount, 1);
        assert.strictEqual(finished.taggedCount, 1);

        const suppressions = yield* client.suppressions.list({
          params,
          query: {},
        });

        assert.isTrue(
          suppressions.suppressions.some(
            (item) =>
              item.email === "cleaned@example.com" &&
              item.reason === "hard-bounce"
          )
        );

        const contacts = yield* client.contacts.list({ params, query: {} });

        const byeContact = contacts.contacts.find(
          (contact) => contact.email === "bye@example.com"
        );

        assert.isDefined(byeContact);
        assert.isNotNull(byeContact?.optedOutAt);
      })
  );

  it.effect(
    "pulls listmonk JSON attributes and blocklisted opt-outs into custom fields and enforces session-only access",
    () =>
      Effect.gen(function* testListmonkAndSessionOnly() {
        const client = yield* signedInClient;
        const outbox = yield* LiveContactImporterOutbox;
        const worker = yield* QueueWorker;

        const org = yield* client.organizations.create({
          payload: { name: "Listmonk Org" },
        });

        const params = { organizationId: org.id };

        yield* client.contactFields.create({
          params,
          payload: { key: "plan", name: "Plan", type: "text" },
        });

        const apiKey = yield* client.apiKeys.create({
          params,
          payload: { name: "Full Scope Key", scopes: [...API_KEY_SCOPES] },
        });

        const apiKeyClient = yield* clientWithApiKey(apiKey.token);

        const listsApiKeyErr = yield* Effect.flip(
          apiKeyClient.contactImports.liveLists({
            params,
            payload: {
              apiKey: Redacted.make("kit-00000000"),
              platform: "kit",
            },
          })
        );

        assert.strictEqual(listsApiKeyErr._tag, "SignInRequired");

        const pullApiKeyErr = yield* Effect.flip(
          apiKeyClient.contactImports.livePull({
            params,
            payload: {
              apiKey: Redacted.make("kit-00000000"),
              platform: "kit",
              sourceId: "all",
            },
          })
        );

        assert.strictEqual(pullApiKeyErr._tag, "SignInRequired");

        yield* outbox.setPullPayload({
          csvBytes: new TextEncoder().encode(
            [
              "email,name,status,attributes",
              'lm@example.com,Lina,enabled,"{""plan"":""pro""}"',
              'blocked@example.com,Block,blocklisted,"{}"',
            ].join("\n")
          ),
          filename: "listmonk-customers.csv",
        });

        const staged = yield* client.contactImports.livePull({
          params,
          payload: {
            apiToken: Redacted.make("lm-00000000"),
            baseUrl: "https://lists.example.com",
            platform: "listmonk",
            sourceId: "7",
            sourceName: "Customers",
            username: "api-user",
          },
        });

        assert.strictEqual(staged.sourcePlatform, "listmonk");
        assert.strictEqual(staged.previewSummary.subscribed, 1);
        assert.strictEqual(staged.previewSummary.optedOut, 1);

        yield* client.contactImports.start({
          params: { importId: staged.id, organizationId: org.id },
          payload: {
            listIds: [],
            mapping: {
              attributesColumn: 3,
              emailColumn: 0,
              fields: {},
            },
          },
        });

        yield* worker.deliverAll;

        const contacts = yield* client.contacts.list({ params, query: {} });

        const lmContact = contacts.contacts.find(
          (item) => item.email === "lm@example.com"
        );

        const blockedContact = contacts.contacts.find(
          (item) => item.email === "blocked@example.com"
        );

        assert.strictEqual(lmContact?.fields.plan, "pro");
        assert.isNotNull(blockedContact?.optedOutAt);
      })
  );

  it.effect(
    "surfaces upstream LiveImportFailed errors cleanly without leaking secrets",
    () =>
      Effect.gen(function* testUpstreamError() {
        const client = yield* signedInClient;
        const outbox = yield* LiveContactImporterOutbox;

        const org = yield* client.organizations.create({
          payload: { name: "Error Org" },
        });

        yield* outbox.failNextList(
          new LiveImportFailed({
            detail: "Kit rejected those credentials.",
            reason: "auth",
          })
        );

        const failure = yield* Effect.flip(
          client.contactImports.liveLists({
            params: { organizationId: org.id },
            payload: {
              apiKey: Redacted.make("kit-11111111"),
              platform: "kit",
            },
          })
        );

        assert.strictEqual(failure._tag, "LiveImportFailed");

        if (failure._tag === "LiveImportFailed") {
          assert.strictEqual(failure.reason, "auth");
          assert.notInclude(failure.detail, "kit-11111111");
        }
      })
  );
});
