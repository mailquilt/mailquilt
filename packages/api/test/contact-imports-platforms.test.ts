import { assert, layer } from "@effect/vitest";
import { QueueInbox } from "@repo/core/testing";
import { Effect, Stream } from "effect";

import { signedInClient } from "./accounts.ts";
import { QueueWorker, TestApp } from "./harness.ts";

const encodeCsv = (csv: string) => Stream.make(new TextEncoder().encode(csv));

const organizationFor = Effect.gen(function* createOrganization() {
  const client = yield* signedInClient;

  const organization = yield* client.organizations.create({
    payload: { name: "Acme Platform Imports" },
  });

  return {
    client,
    organizationId: organization.id,
    params: { organizationId: organization.id },
  };
});

layer(TestApp, { timeout: "120 seconds" })(
  "Klaviyo, Beehiiv, and Brevo CSV imports",
  (it) => {
    it.effect(
      "imports Klaviyo, Beehiiv, and Brevo CSV exports end-to-end with global opt-outs, list-scoped unsubscribes, tags, and suppression preservation",
      () =>
        Effect.gen(function* importKlaviyoBeehiivBrevo() {
          const { client, params } = yield* organizationFor;
          const inbox = yield* QueueInbox;
          const worker = yield* QueueWorker;

          const list = yield* client.lists.create({
            params,
            payload: { doubleOptIn: false, name: "Migrated Subscribers" },
          });

          const runCsv = (
            sourcePlatform: "beehiiv" | "brevo" | "klaviyo",
            csv: string,
            options: {
              readonly filename?: string;
              readonly optOutUnsubscribed?: boolean;
              readonly tagsColumn?: number;
            } = {}
          ) =>
            Effect.gen(function* runOne() {
              const uploaded = yield* client.contactImports.upload({
                params,
                payload: encodeCsv(csv),
                query: {
                  filename: options.filename ?? `${sourcePlatform}.csv`,
                  sourcePlatform,
                },
              });

              const mapping =
                options.tagsColumn === undefined
                  ? { emailColumn: 0, fields: {} }
                  : {
                      emailColumn: 0,
                      fields: {},
                      tagsColumn: options.tagsColumn,
                    };

              yield* client.contactImports.start({
                params: { ...params, importId: uploaded.id },
                payload: {
                  listIds: [list.id],
                  mapping,
                  optOutUnsubscribed: options.optOutUnsubscribed ?? false,
                },
              });

              for (const message of yield* inbox.takeAll) {
                if (message._tag === "ProcessContactImport") {
                  yield* worker.deliver(message);
                }
              }

              const done = yield* client.contactImports.get({
                params: { ...params, importId: uploaded.id },
              });

              return { done, preview: uploaded.previewSummary };
            });

          const klaviyo = yield* runCsv(
            "klaviyo",
            [
              "Email,Email Marketing Consent,Email Marketing Never Subscribed,Email Marketing Suppressions,Email Marketing List Suppressions,Reason,Tags",
              "k-ok@example.com,SUBSCRIBED,false,[],[],Demo signup,\"['vip', 'launch']\"",
              "k-unsub@example.com,UNSUBSCRIBED,false,[],[],,",
              'k-list-unsub@example.com,SUBSCRIBED,false,[],"[{""list_id"":""l1"",""reason"":""UNSUBSCRIBE""}]",,',
              'k-global-unsub@example.com,SUBSCRIBED,false,"[{""reason"":""UNSUBSCRIBE""}]",[],,',
              "k-never@example.com,NEVER_SUBSCRIBED,true,[],[],,",
              'k-bounce@example.com,SUBSCRIBED,false,"[{""reason"":""HARD_BOUNCE""}]",[],,',
              'k-spam@example.com,SUBSCRIBED,false,"[{""reason"":""SPAM_REPORT""}]",[],,',
              'k-manual@example.com,SUBSCRIBED,false,"[""USER_SUPPRESSED""]",[],,',
            ].join("\n"),
            { optOutUnsubscribed: false, tagsColumn: 6 }
          );

          assert.deepStrictEqual(klaviyo.preview, {
            complaint: 1,
            detectedTagCount: 2,
            hardBounce: 1,
            nonSubscribed: 1,
            optedOut: 2,
            sampleTags: ["vip", "launch"],
            subscribed: 1,
            unsubscribed: 2,
          });

          const klaviyoSuppressed = yield* runCsv(
            "klaviyo",
            [
              "Email,Reason,Timestamp",
              "ks-unsub@example.com,UNSUBSCRIBE,2026-04-01T10:00:00Z",
              "ks-bounce@example.com,HARD_BOUNCE,2026-04-01T10:00:00Z",
            ].join("\n"),
            { filename: "suppressed_profiles.csv" }
          );

          assert.deepStrictEqual(klaviyoSuppressed.preview, {
            complaint: 0,
            detectedTagCount: 0,
            hardBounce: 1,
            nonSubscribed: 0,
            optedOut: 1,
            sampleTags: [],
            subscribed: 0,
            unsubscribed: 0,
          });

          const beehiiv = yield* runCsv(
            "beehiiv",
            [
              "email,subscription_status,status,unsubscribe_reason,tags",
              'b-active@example.com,active,active,,"newsletter, founder"',
              "b-inactive@example.com,active,unsubscribed,,",
              "b-invalid@example.com,invalid,invalid,,",
              "b-pending@example.com,validating,validating,,",
              "b-spam@example.com,active,active,Marked as spam,",
            ].join("\n"),
            { optOutUnsubscribed: true, tagsColumn: 4 }
          );

          const brevo = yield* runCsv(
            "brevo",
            [
              "EMAIL,BLACKLISTED,EMAIL_BLACKLISTED,OPT_IN,HARD_BOUNCE,SPAM_COMPLAINT,UNSUBSCRIBED,REASON,LISTS",
              'br-ok@example.com,false,false,true,0,0,0,Referral,"[""Customers""]"',
              "br-noopt@example.com,false,false,false,0,0,0,,",
              "br-bl@example.com,false,true,true,0,0,0,,",
              "br-hb@example.com,true,true,true,1,0,0,,",
              "br-sp@example.com,true,true,true,1,true,1,,",
            ].join("\n"),
            { tagsColumn: 8 }
          );

          const brevoBlocklist = yield* runCsv(
            "brevo",
            [
              "EMAIL,REASON",
              "br-block-unsub@example.com,unsubscribed",
              "br-block-hb@example.com,hardBounce",
            ].join("\n"),
            { filename: "blocklisted_contacts.csv" }
          );

          const pick = (d: typeof klaviyo.done) => [
            d.status,
            d.createdCount,
            d.taggedCount,
            d.unsubscribedCount,
            d.optedOutCount,
            d.suppressedCount,
          ];

          assert.deepStrictEqual(pick(klaviyo.done), [
            "completed",
            6,
            1,
            2,
            2,
            2,
          ]);
          assert.deepStrictEqual(pick(klaviyoSuppressed.done), [
            "completed",
            1,
            0,
            0,
            1,
            1,
          ]);
          assert.deepStrictEqual(pick(beehiiv.done), [
            "completed",
            3,
            1,
            1,
            1,
            2,
          ]);
          assert.deepStrictEqual(pick(brevo.done), [
            "completed",
            3,
            1,
            0,
            1,
            2,
          ]);
          assert.deepStrictEqual(pick(brevoBlocklist.done), [
            "completed",
            1,
            0,
            0,
            1,
            1,
          ]);

          const suppressions = yield* client.suppressions.list({
            params,
            query: {},
          });

          assert.deepStrictEqual(
            Object.fromEntries(
              suppressions.suppressions.map((e) => [e.email, e.reason])
            ),
            {
              "b-invalid@example.com": "hard-bounce",
              "b-spam@example.com": "complaint",
              "br-block-hb@example.com": "hard-bounce",
              "br-hb@example.com": "hard-bounce",
              "br-sp@example.com": "complaint",
              "k-bounce@example.com": "hard-bounce",
              "k-spam@example.com": "complaint",
              "ks-bounce@example.com": "hard-bounce",
            }
          );
        })
    );
  }
);
