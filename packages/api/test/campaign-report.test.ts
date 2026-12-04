import { assert, layer } from "@effect/vitest";
import { EventRetention, maintainDeliveryEventPartitions } from "@repo/core";
import { SesOutbox } from "@repo/core/testing";
import { CampaignIdSchema } from "@repo/domain";
import { sesBounce, sesComplaint } from "@repo/providers/testing";
import type { UnsignedSnsMessage } from "@repo/providers/testing";
import { deliveryStatusReport } from "@repo/providers/testing/bounces";
import { DateTime, Effect, Layer, pipe, Redacted } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { ownOrganization } from "./accounts.ts";
import { newList, post, sentWith, unsubscribePath } from "./campaign-emails.ts";
import {
  AppFetch,
  BounceInbox,
  QueueWorker,
  SnsSigner,
  TestApp,
} from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

const NO_SUCH_CAMPAIGN = CampaignIdSchema.make(
  "cmp_00000000000000000000000000"
);

const SES_ACCOUNT = {
  credentials: {
    accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
    secretAccessKey: Redacted.make("wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"),
  },
  emailsPerMinute: 60_000,
  from: { email: "hello@acme.example" },
  name: "Amazon SES",
  provider: "ses",
  ses: { region: "eu-west-1" },
} as const;

const SMTP_SERVER = {
  from: { email: "hello@acme.example" },
  name: "Fernhill relay",
  smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
  usesBounceAddress: true,
} as const;

const ONE_CLICK = "List-Unsubscribe=One-Click";

let messages = 0;

const nextSnsMessageId = () => {
  messages += 1;

  return `00000000-0000-4000-9000-${String(messages).padStart(12, "0")}`;
};

const notification = (message: string) =>
  ({
    Message: message,
    MessageId: nextSnsMessageId(),
    Timestamp: new Date().toISOString(),
    Type: "Notification",
  }) satisfies UnsignedSnsMessage;

const postSignedSns = (url: string, message: UnsignedSnsMessage) =>
  Effect.gen(function* postSns() {
    const signer = yield* SnsSigner;
    const fetch = yield* AppFetch;

    const response = yield* Effect.promise(() =>
      fetch(url, {
        body: JSON.stringify(signer.sign(message)),
        headers: {
          "content-type": "text/plain; charset=UTF-8",
          "x-amz-sns-message-type": "Notification",
        },
        method: "POST",
      })
    );

    return response.status;
  });

const moveCampaignEventsToPastMonth = (campaignId: string, monthsAgo: number) =>
  Effect.gen(function* moveEvents() {
    const sql = yield* SqlClient.SqlClient;

    yield* sql.unsafe(`
      do $$
      declare
        m timestamp := date_trunc('month', now() at time zone 'UTC') - make_interval(months => ${monthsAgo});
      begin
        execute format(
          'create table if not exists %I partition of delivery_events for values from (%L) to (%L)',
          'delivery_events_' || to_char(m, 'YYYY_MM'),
          m at time zone 'UTC',
          (m + interval '1 month') at time zone 'UTC'
        );
      end
      $$`);

    yield* sql`
      update delivery_events
      set occurred_at = date_trunc('month', now() at time zone 'UTC') at time zone 'UTC'
        - make_interval(months => ${monthsAgo}) + interval '12 hours'
      where campaign_id = ${campaignId}
    `;
  });

const sesSetup = Effect.gen(function* setUpSes() {
  const owner = yield* ownOrganization;
  const { client, params } = owner;

  const connection = yield* client.providerConnections.create({
    params,
    payload: SES_ACCOUNT,
  });

  const list = yield* newList(owner, "Newsletter");

  yield* client.organizations.updatePostalAddress({
    params,
    payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
  });
  yield* addReadySendingDomain(owner);

  const { url } = yield* client.providerConnections.sesNotificationsUrl({
    params: { ...params, providerConnectionId: connection.id },
  });

  return { ...owner, connectionId: connection.id, listId: list.id, url };
});

layer(TestApp, { timeout: "2 minutes" })(
  "Campaign report and event retention",
  (test) => {
    test.effect(
      "returns zero counts for a draft Campaign and fails with CampaignNotFound for a missing one",
      () =>
        Effect.gen(function* draftAndMissing() {
          const owner = yield* sesSetup;
          const { client, params } = owner;

          const draft = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "news@acme.example" },
              html: "<p>Hello!</p>",
              listIds: [owner.listId],
              providerConnectionId: owner.connectionId,
              subject: "Draft report",
            },
          });

          const report = yield* client.campaigns.report({
            params: { ...params, campaignId: draft.id },
          });

          const missing = yield* client.campaigns
            .report({ params: { ...params, campaignId: NO_SUCH_CAMPAIGN } })
            .pipe(Effect.flip);

          assert.deepStrictEqual(
            { ...report },
            {
              bounced: 0,
              clicked: 0,
              complained: 0,
              delivered: 0,
              hardBounced: 0,
              opened: 0,
              opensInflatedByPrivacyProtection: true,
              sent: 0,
              softBounced: 0,
              unsubscribed: 0,
            }
          );
          assert.strictEqual(missing._tag, "CampaignNotFound");
        })
    );

    test.effect(
      "tracks Campaign totals and Contact engagement across sends, bounces, complaints and unsubscribes, and keeps them after raw event partitions drop",
      () =>
        Effect.gen(function* reportAndRetention() {
          const owner = yield* sesSetup;
          const { client, params } = owner;
          const sql = yield* SqlClient.SqlClient;

          const emails = [
            "delivered@example.com",
            "hard@example.com",
            "soft@example.com",
            "both@example.com",
            "complained@example.com",
            "unsub@example.com",
          ] as const;

          yield* pipe(
            emails,
            Effect.forEach((email) =>
              client.contacts.create({
                params,
                payload: { email, listIds: [owner.listId] },
              })
            )
          );

          const subject = "Report & retention";

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "news@acme.example" },
              html: "<p>Hello!</p>",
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

          const messageIdOf = (address: string) =>
            sentRecords.find((record) => record.email.to === address)
              ?.messageId ?? "missing";

          const emailOf = (address: string) =>
            sentRecords.find((record) => record.email.to === address)?.email ??
            {};

          yield* postSignedSns(
            owner.url,
            notification(
              sesBounce(messageIdOf("hard@example.com"), "Permanent")
            )
          );
          yield* postSignedSns(
            owner.url,
            notification(
              sesBounce(messageIdOf("hard@example.com"), "Permanent")
            )
          );
          yield* postSignedSns(
            owner.url,
            notification(
              sesBounce(messageIdOf("soft@example.com"), "Transient")
            )
          );
          yield* postSignedSns(
            owner.url,
            notification(
              sesBounce(messageIdOf("both@example.com"), "Transient")
            )
          );
          yield* postSignedSns(
            owner.url,
            notification(
              sesBounce(messageIdOf("both@example.com"), "Permanent")
            )
          );
          yield* postSignedSns(
            owner.url,
            notification(sesComplaint(messageIdOf("complained@example.com")))
          );

          const unsubPath = unsubscribePath(emailOf("unsub@example.com"));

          const optOutPath = unsubPath.replace(
            "/unsubscribe?",
            "/unsubscribe/all?"
          );

          yield* post(unsubPath, ONE_CLICK);
          yield* post(unsubPath, ONE_CLICK);
          yield* post(optOutPath, ONE_CLICK);

          const expectedReport = {
            bounced: 3,
            clicked: 0,
            complained: 1,
            delivered: 3,
            hardBounced: 2,
            opened: 0,
            opensInflatedByPrivacyProtection: true,
            sent: 6,
            softBounced: 2,
            unsubscribed: 1,
          };

          const beforeDrop = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.deepStrictEqual({ ...beforeDrop }, expectedReport);

          const contactsBeforeDrop = (yield* client.contacts.list({
            params,
            query: {},
          })).contacts;

          const engagementByEmail = (contacts: typeof contactsBeforeDrop) =>
            Object.fromEntries(
              contacts.map((contact) => [
                contact.email,
                {
                  bounced: contact.engagement.bounced,
                  clicked: contact.engagement.clicked,
                  complained: contact.engagement.complained,
                  hasLastSentAt: contact.engagement.lastSentAt !== null,
                  lastClickedAt: contact.engagement.lastClickedAt,
                  lastOpenedAt: contact.engagement.lastOpenedAt,
                  opened: contact.engagement.opened,
                  sent: contact.engagement.sent,
                  unsubscribed: contact.engagement.unsubscribed,
                },
              ])
            );

          const expectedEngagement = {
            "both@example.com": {
              bounced: 1,
              clicked: 0,
              complained: 0,
              hasLastSentAt: true,
              lastClickedAt: null,
              lastOpenedAt: null,
              opened: 0,
              sent: 1,
              unsubscribed: 0,
            },
            "complained@example.com": {
              bounced: 0,
              clicked: 0,
              complained: 1,
              hasLastSentAt: true,
              lastClickedAt: null,
              lastOpenedAt: null,
              opened: 0,
              sent: 1,
              unsubscribed: 0,
            },
            "delivered@example.com": {
              bounced: 0,
              clicked: 0,
              complained: 0,
              hasLastSentAt: true,
              lastClickedAt: null,
              lastOpenedAt: null,
              opened: 0,
              sent: 1,
              unsubscribed: 0,
            },
            "hard@example.com": {
              bounced: 1,
              clicked: 0,
              complained: 0,
              hasLastSentAt: true,
              lastClickedAt: null,
              lastOpenedAt: null,
              opened: 0,
              sent: 1,
              unsubscribed: 0,
            },
            "soft@example.com": {
              bounced: 1,
              clicked: 0,
              complained: 0,
              hasLastSentAt: true,
              lastClickedAt: null,
              lastOpenedAt: null,
              opened: 0,
              sent: 1,
              unsubscribed: 0,
            },
            "unsub@example.com": {
              bounced: 0,
              clicked: 0,
              complained: 0,
              hasLastSentAt: true,
              lastClickedAt: null,
              lastOpenedAt: null,
              opened: 0,
              sent: 1,
              unsubscribed: 1,
            },
          };

          assert.deepStrictEqual(
            engagementByEmail(contactsBeforeDrop),
            expectedEngagement
          );

          yield* moveCampaignEventsToPastMonth(campaign.id, 15);

          const droppedForever = yield* maintainDeliveryEventPartitions.pipe(
            Effect.provide(Layer.succeed(EventRetention, { window: "forever" }))
          );

          const rawAfterForever = yield* sql<{ readonly count: number }>`
            select count(*)::int as count from delivery_events where campaign_id = ${campaign.id}
          `;

          assert.strictEqual(droppedForever, 0);
          assert.isAbove(rawAfterForever[0]?.count ?? 0, 0);

          const droppedDefault = yield* maintainDeliveryEventPartitions.pipe(
            Effect.provide(Layer.succeed(EventRetention, { window: 13 }))
          );

          const rawAfterDrop = yield* sql<{ readonly count: number }>`
            select count(*)::int as count from delivery_events where campaign_id = ${campaign.id}
          `;

          assert.isAtLeast(droppedDefault, 1);
          assert.strictEqual(rawAfterDrop[0]?.count, 0);

          const afterDrop = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          const contactsAfterDrop = (yield* client.contacts.list({
            params,
            query: {},
          })).contacts;

          assert.deepStrictEqual({ ...afterDrop }, expectedReport);
          assert.deepStrictEqual(
            engagementByEmail(contactsAfterDrop),
            expectedEngagement
          );

          yield* post(unsubPath, ONE_CLICK);
          yield* postSignedSns(
            owner.url,
            notification(
              sesBounce(messageIdOf("hard@example.com"), "Permanent")
            )
          );

          const afterRepeatFeedback = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.deepStrictEqual({ ...afterRepeatFeedback }, expectedReport);

          yield* post(
            unsubscribePath(emailOf("delivered@example.com")),
            ONE_CLICK
          );

          const afterLateUnsub = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(afterLateUnsub.unsubscribed, 2);
        })
    );

    test.effect(
      "counts SMTP bounce-address bounces, direct opt-outs, and accumulates Contact engagement across Campaigns",
      () =>
        Effect.gen(function* smtpAndMultiCampaign() {
          const owner = yield* ownOrganization;
          const { client, params } = owner;

          const connection = yield* client.providerConnections.create({
            params,
            payload: SMTP_SERVER,
          });

          const list = yield* newList(owner, "Weekly");

          yield* client.organizations.updatePostalAddress({
            params,
            payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
          });
          yield* addReadySendingDomain(owner);

          yield* pipe(
            ["ada@example.com", "grace@example.com"],
            Effect.forEach((email) =>
              client.contacts.create({
                params,
                payload: { email, listIds: [list.id] },
              })
            )
          );

          const sendOne = (subject: string) =>
            Effect.gen(function* send() {
              const campaign = yield* client.campaigns.create({
                params,
                payload: {
                  excludedListIds: [],
                  from: { email: "news@acme.example" },
                  html: "<p>Hello!</p>",
                  listIds: [list.id],
                  providerConnectionId: connection.id,
                  subject,
                },
              });

              yield* client.campaigns.send({
                params: { ...params, campaignId: campaign.id },
              });
              yield* (yield* QueueWorker).deliverAll;

              return { campaign, sent: yield* sentWith(subject) };
            });

          const first = yield* sendOne("Issue 1");

          const firstAda = (yield* client.contacts.list({
            params,
            query: {},
          })).contacts.find((c) => c.email === "ada@example.com");

          const second = yield* sendOne("Issue 2");

          const adaEmail = second.sent.find(
            (each) => each.to === "ada@example.com"
          );

          yield* (yield* BounceInbox).receive(
            adaEmail?.bounceAddress ?? "none",
            deliveryStatusReport({
              action: "failed",
              recipient: "ada@example.com",
              status: "5.1.1",
            })
          );

          const graceEmail = second.sent.find(
            (each) => each.to === "grace@example.com"
          );

          const graceOptOutPath = unsubscribePath(graceEmail ?? {}).replace(
            "/unsubscribe?",
            "/unsubscribe/all?"
          );

          yield* post(graceOptOutPath, ONE_CLICK);

          const report = yield* client.campaigns.report({
            params: { ...params, campaignId: second.campaign.id },
          });

          const { contacts } = yield* client.contacts.list({
            params,
            query: {},
          });

          const ada = contacts.find((c) => c.email === "ada@example.com");
          const grace = contacts.find((c) => c.email === "grace@example.com");

          assert.deepStrictEqual(
            { ...report },
            {
              bounced: 1,
              clicked: 0,
              complained: 0,
              delivered: 1,
              hardBounced: 1,
              opened: 0,
              opensInflatedByPrivacyProtection: true,
              sent: 2,
              softBounced: 0,
              unsubscribed: 1,
            }
          );
          assert.strictEqual(ada?.engagement.sent, 2);
          assert.strictEqual(ada?.engagement.bounced, 1);
          const firstSentAt = firstAda?.engagement.lastSentAt ?? null;
          const secondSentAt = ada?.engagement.lastSentAt ?? null;

          assert.isNotNull(firstSentAt);
          assert.isNotNull(secondSentAt);
          assert.isTrue(
            firstSentAt !== null &&
              secondSentAt !== null &&
              DateTime.isGreaterThanOrEqualTo(secondSentAt, firstSentAt)
          );
          assert.strictEqual(grace?.engagement.sent, 2);
          assert.strictEqual(grace?.engagement.unsubscribed, 1);
          assert.strictEqual(
            (yield* client.campaigns.report({
              params: { ...params, campaignId: first.campaign.id },
            })).delivered,
            2
          );
        })
    );
  }
);
