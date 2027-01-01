import { assert, layer } from "@effect/vitest";
import { EventRetention, maintainDeliveryEventPartitions } from "@repo/core";
import { SesOutbox } from "@repo/core/testing";
import { CampaignIdSchema, CampaignIspBreakdown } from "@repo/domain";
import { sesBounce, sesComplaint } from "@repo/providers/testing";
import { DateTime, Effect, Layer, pipe } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { post, unsubscribePath } from "./campaign-emails.ts";
import { APP_URL, AppFetch, QueueWorker, TestApp } from "./harness.ts";
import { notification, postSignedSns, sesSetup } from "./sns-helpers.ts";

const TRACK_CLICK_HREFS = /href="(?<href>[^"]*\/t\/c\?token=[^"]+)"/gu;

const fetchRedirectPath = (url: string) =>
  Effect.gen(function* fetchClick() {
    const fetch = yield* AppFetch;

    return yield* Effect.promise(() => fetch(url, { redirect: "manual" }));
  });

const NO_SUCH_CAMPAIGN = CampaignIdSchema.make(
  "cmp_00000000000000000000000000"
);

const ONE_CLICK = "List-Unsubscribe=One-Click";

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
              abTest: null,
              botClicks: 0,
              bounced: 0,
              clicked: 0,
              complained: 0,
              delivered: 0,
              failed: 0,
              feedbackTracked: true,
              hardBounced: 0,
              humanClicked: 0,
              ispBreakdown: [],
              links: [],
              opened: 0,
              opensInflatedByPrivacyProtection: true,
              trackedDeliveredCount: 0,
              untrackedDeliveredCount: 0,
              reviewClicks: 0,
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

          const initialFeedbackStatuses = [
            yield* postSignedSns(
              owner.url,
              notification(
                sesBounce(messageIdOf("hard@example.com"), "Permanent")
              )
            ),
            yield* postSignedSns(
              owner.url,
              notification(
                sesBounce(messageIdOf("hard@example.com"), "Permanent")
              )
            ),
            yield* postSignedSns(
              owner.url,
              notification(
                sesBounce(messageIdOf("soft@example.com"), "Transient")
              )
            ),
            yield* postSignedSns(
              owner.url,
              notification(
                sesBounce(messageIdOf("both@example.com"), "Transient")
              )
            ),
            yield* postSignedSns(
              owner.url,
              notification(
                sesBounce(messageIdOf("both@example.com"), "Permanent")
              )
            ),
            yield* postSignedSns(
              owner.url,
              notification(sesComplaint(messageIdOf("complained@example.com")))
            ),
          ];

          assert.strictEqual(initialFeedbackStatuses.length, 6);
          assert.isTrue(
            initialFeedbackStatuses.every((status) => status === 200)
          );

          const unsubPath = unsubscribePath(emailOf("unsub@example.com"));

          const optOutPath = unsubPath.replace(
            "/unsubscribe?",
            "/unsubscribe/all?"
          );

          assert.strictEqual((yield* post(unsubPath, ONE_CLICK)).status, 200);
          assert.strictEqual((yield* post(unsubPath, ONE_CLICK)).status, 200);
          assert.strictEqual((yield* post(optOutPath, ONE_CLICK)).status, 200);

          const expectedReport = {
            botClicks: 0,
            bounced: 3,
            clicked: 0,
            complained: 1,
            delivered: 3,
            failed: 0,
            feedbackTracked: true,
            hardBounced: 2,
            humanClicked: 0,
            ispBreakdown: [
              new CampaignIspBreakdown({
                bounced: 3,
                clicked: 0,
                complained: 1,
                delivered: 3,
                hardBounced: 2,
                provider: "other",
                sent: 6,
                softBounced: 2,
              }),
            ],
            abTest: null,
            links: [],
            opened: 0,
            opensInflatedByPrivacyProtection: true,
            trackedDeliveredCount: 3,
            untrackedDeliveredCount: 0,
            reviewClicks: 0,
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

          assert.strictEqual((yield* post(unsubPath, ONE_CLICK)).status, 200);
          assert.strictEqual(
            yield* postSignedSns(
              owner.url,
              notification(
                sesBounce(messageIdOf("hard@example.com"), "Permanent")
              )
            ),
            200
          );

          const afterRepeatFeedback = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.deepStrictEqual({ ...afterRepeatFeedback }, expectedReport);

          const lateUnsub = yield* post(
            unsubscribePath(emailOf("delivered@example.com")),
            ONE_CLICK
          );

          assert.strictEqual(lateUnsub.status, 200);

          const afterLateUnsub = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(afterLateUnsub.unsubscribed, 2);
        })
    );

    test.effect(
      "counts SES bounces and complaints, direct opt-outs, and accumulates Contact engagement across Campaigns",
      () =>
        Effect.gen(function* sesMultiCampaign() {
          const owner = yield* sesSetup;
          const { client, params } = owner;

          yield* pipe(
            ["ada@example.com", "lin@example.com", "grace@example.com"],
            Effect.forEach((email) =>
              client.contacts.create({
                params,
                payload: { email, listIds: [owner.listId] },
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
                  listIds: [owner.listId],
                  providerConnectionId: owner.connectionId,
                  subject,
                },
              });

              yield* client.campaigns.send({
                params: { ...params, campaignId: campaign.id },
              });
              yield* TestClock.withLive((yield* QueueWorker).deliverAll);

              const sent = (yield* (yield* SesOutbox).sent).flatMap(
                ({ email }, index) =>
                  email.subject === subject
                    ? [{ email, messageId: `ses-${index + 1}` }]
                    : []
              );

              return { campaign, sent };
            });

          const first = yield* sendOne("Issue 1");

          const firstAda = (yield* client.contacts.list({
            params,
            query: {},
          })).contacts.find((c) => c.email === "ada@example.com");

          const second = yield* sendOne("Issue 2");

          const adaRecord = second.sent.find(
            (each) => each.email.to === "ada@example.com"
          );

          const linRecord = second.sent.find(
            (each) => each.email.to === "lin@example.com"
          );

          assert.strictEqual(
            yield* postSignedSns(
              owner.url,
              notification(
                sesBounce(adaRecord?.messageId ?? "missing", "Permanent")
              )
            ),
            200
          );
          assert.strictEqual(
            yield* postSignedSns(
              owner.url,
              notification(sesComplaint(linRecord?.messageId ?? "missing"))
            ),
            200
          );

          const graceRecord = second.sent.find(
            (each) => each.email.to === "grace@example.com"
          );

          const graceOptOutPath = unsubscribePath(
            graceRecord?.email ?? {}
          ).replace("/unsubscribe?", "/unsubscribe/all?");

          assert.strictEqual(
            (yield* post(graceOptOutPath, ONE_CLICK)).status,
            200
          );

          const report = yield* client.campaigns.report({
            params: { ...params, campaignId: second.campaign.id },
          });

          const { contacts } = yield* client.contacts.list({
            params,
            query: {},
          });

          const ada = contacts.find((c) => c.email === "ada@example.com");
          const lin = contacts.find((c) => c.email === "lin@example.com");
          const grace = contacts.find((c) => c.email === "grace@example.com");

          assert.deepStrictEqual(
            { ...report },
            {
              abTest: null,
              botClicks: 0,
              bounced: 1,
              clicked: 0,
              complained: 1,
              delivered: 2,
              failed: 0,
              feedbackTracked: true,
              hardBounced: 1,
              humanClicked: 0,
              ispBreakdown: [
                new CampaignIspBreakdown({
                  bounced: 1,
                  clicked: 0,
                  complained: 1,
                  delivered: 2,
                  hardBounced: 1,
                  provider: "other",
                  sent: 3,
                  softBounced: 0,
                }),
              ],
              links: [],
              opened: 0,
              opensInflatedByPrivacyProtection: true,
              trackedDeliveredCount: 2,
              untrackedDeliveredCount: 0,
              reviewClicks: 0,
              sent: 3,
              softBounced: 0,
              unsubscribed: 1,
            }
          );
          assert.strictEqual(ada?.engagement.sent, 2);
          assert.strictEqual(ada?.engagement.bounced, 1);
          assert.strictEqual(lin?.engagement.sent, 2);
          assert.strictEqual(lin?.engagement.complained, 1);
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
            3
          );
        })
    );

    test.effect(
      "reports per-link total and unique clicks in deterministic order, keeps counts across partition drops, and isolates links per Organization",
      () =>
        Effect.gen(function* perLinkReportFlow() {
          const owner = yield* sesSetup;
          const otherOrg = yield* sesSetup;
          const { client, params } = owner;
          const sql = yield* SqlClient.SqlClient;

          const recipients = [
            "one@example.com",
            "two@example.com",
            "three@example.com",
          ] as const;

          yield* pipe(
            recipients,
            Effect.forEach((email) =>
              client.contacts.create({
                params,
                payload: { email, listIds: [owner.listId] },
              })
            )
          );

          const urlZeta = "https://example.com/zeta";
          const urlAlpha = "https://example.com/alpha";
          const urlBeta = "https://example.com/beta";
          const urlAaa = "https://example.com/aaa";
          const subject = "Per-link clicks report";

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "news@acme.example" },
              html: [
                "<html><body>",
                `<p><a href="${urlZeta}">Zeta</a></p>`,
                `<p><a href="${urlAlpha}">Alpha</a></p>`,
                `<p><a href="${urlBeta}">Beta</a></p>`,
                `<p><a href="${urlAaa}">Aaa</a></p>`,
                "</body></html>",
              ].join(""),
              listIds: [owner.listId],
              providerConnectionId: owner.connectionId,
              subject,
              trackClicks: true,
              trackOpens: true,
            },
          });

          const otherCampaign = yield* otherOrg.client.campaigns.create({
            params: otherOrg.params,
            payload: {
              excludedListIds: [],
              from: { email: "news@acme.example" },
              html: "<p>Other org</p>",
              listIds: [otherOrg.listId],
              providerConnectionId: otherOrg.connectionId,
              subject: "Other org campaign",
            },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });
          yield* TestClock.withLive((yield* QueueWorker).deliverAll);

          const sentEmails = (yield* (yield* SesOutbox).sent)
            .map(({ email }) => email)
            .filter((email) => email.subject === subject);

          const trackedUrlsFor = (address: string) => {
            const html =
              sentEmails.find((email) => email.to === address)?.html ?? "";

            const matches = [...html.matchAll(TRACK_CLICK_HREFS)].map(
              (match) => match.groups?.href ?? ""
            );

            assert.strictEqual(matches.length, 4);

            const [zeta, alpha, beta, aaa] = matches;

            assert.isDefined(zeta);
            assert.isDefined(alpha);
            assert.isDefined(beta);
            assert.isDefined(aaa);
            assert.isTrue(zeta.startsWith(`${APP_URL}/t/c?token=`));

            return { aaa, alpha, beta, zeta };
          };

          const linksOne = trackedUrlsFor("one@example.com");
          const linksTwo = trackedUrlsFor("two@example.com");
          const linksThree = trackedUrlsFor("three@example.com");

          const responses = yield* Effect.all(
            [
              fetchRedirectPath(linksOne.beta),
              fetchRedirectPath(linksOne.beta),
              fetchRedirectPath(linksOne.beta),
              fetchRedirectPath(linksOne.alpha),
              fetchRedirectPath(linksTwo.alpha),
              fetchRedirectPath(linksTwo.alpha),
              fetchRedirectPath(linksTwo.beta),
              fetchRedirectPath(linksThree.zeta),
              fetchRedirectPath(linksThree.zeta),
              fetchRedirectPath(linksThree.aaa),
              fetchRedirectPath(linksThree.aaa),
            ],
            { concurrency: "unbounded" }
          );

          assert.strictEqual(responses.length, 11);
          assert.isTrue(responses.every((res) => res.status === 302));

          const expectedLinks = [
            { totalClicks: 4, uniqueClicks: 2, url: urlBeta },
            { totalClicks: 3, uniqueClicks: 2, url: urlAlpha },
            { totalClicks: 2, uniqueClicks: 1, url: urlAaa },
            { totalClicks: 2, uniqueClicks: 1, url: urlZeta },
          ];

          const beforeDrop = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(beforeDrop.clicked, 3);
          assert.deepStrictEqual(
            beforeDrop.links.map((link) => ({
              totalClicks: link.totalClicks,
              uniqueClicks: link.uniqueClicks,
              url: link.url,
            })),
            expectedLinks
          );

          const rawClickUrls = yield* sql<{
            readonly url: string | null;
            readonly count: number;
          }>`
            select url, count(*)::int as count
            from delivery_events
            where campaign_id = ${campaign.id}
              and kind = 'clicked'
            group by url
            order by url asc
          `;

          assert.deepStrictEqual(rawClickUrls, [
            { count: 2, url: urlAaa },
            { count: 3, url: urlAlpha },
            { count: 4, url: urlBeta },
            { count: 2, url: urlZeta },
          ]);

          yield* moveCampaignEventsToPastMonth(campaign.id, 15);

          const dropped = yield* maintainDeliveryEventPartitions.pipe(
            Effect.provide(Layer.succeed(EventRetention, { window: 13 }))
          );

          assert.isAtLeast(dropped, 1);

          const [remainingRaw] = yield* sql<{ readonly count: number }>`
            select count(*)::int as count
            from delivery_events
            where campaign_id = ${campaign.id}
          `;

          assert.strictEqual(remainingRaw?.count, 0);

          const afterDrop = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.deepStrictEqual(
            afterDrop.links.map((link) => ({
              totalClicks: link.totalClicks,
              uniqueClicks: link.uniqueClicks,
              url: link.url,
            })),
            expectedLinks
          );

          const repeatRes = yield* fetchRedirectPath(linksOne.beta);

          assert.strictEqual(repeatRes.status, 302);

          const afterRepeatClick = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.deepStrictEqual(
            afterRepeatClick.links.map((link) => ({
              totalClicks: link.totalClicks,
              uniqueClicks: link.uniqueClicks,
              url: link.url,
            })),
            [
              { totalClicks: 5, uniqueClicks: 2, url: urlBeta },
              { totalClicks: 3, uniqueClicks: 2, url: urlAlpha },
              { totalClicks: 2, uniqueClicks: 1, url: urlAaa },
              { totalClicks: 2, uniqueClicks: 1, url: urlZeta },
            ]
          );

          const crossOrgDenied = yield* otherOrg.client.campaigns
            .report({
              params: { ...params, campaignId: campaign.id },
            })
            .pipe(Effect.flip);

          assert.strictEqual(crossOrgDenied._tag, "OrganizationNotFound");

          const foreignCampaignDenied = yield* otherOrg.client.campaigns
            .report({
              params: { ...otherOrg.params, campaignId: campaign.id },
            })
            .pipe(Effect.flip);

          assert.strictEqual(foreignCampaignDenied._tag, "CampaignNotFound");

          const otherOrgReport = yield* otherOrg.client.campaigns.report({
            params: { ...otherOrg.params, campaignId: otherCampaign.id },
          });

          assert.deepStrictEqual(otherOrgReport.links, []);
        })
    );

    test.effect(
      "lists per-campaign delivery issues by type with email fallback, suppression state, cursor paging, and CampaignNotFound",
      () =>
        Effect.gen(function* deliveryIssuesDrillDown() {
          const owner = yield* sesSetup;
          const { client, params } = owner;
          const sql = yield* SqlClient.SqlClient;

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "news@acme.example" },
              html: "<p>Issue drill-down</p>",
              listIds: [owner.listId],
              providerConnectionId: owner.connectionId,
              subject: "Issues campaign",
            },
          });

          const missing = yield* client.campaigns
            .issues({
              params: { ...params, campaignId: NO_SUCH_CAMPAIGN },
              query: { type: "hard-bounce" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(missing._tag, "CampaignNotFound");

          const hardContact = yield* client.contacts.create({
            params,
            payload: { email: "hard@example.com" },
          });

          const softContact = yield* client.contacts.create({
            params,
            payload: { email: "soft@example.com" },
          });

          const complaintContact = yield* client.contacts.create({
            params,
            payload: { email: "complaint@example.com" },
          });

          const failedContact = yield* client.contacts.create({
            params,
            payload: { email: "failed@example.com" },
          });

          yield* client.suppressions.add({
            params,
            payload: { emails: ["hard@example.com"] },
          });

          const hardAt = new Date("2026-12-01T10:00:00.000Z");
          const softAt = new Date("2026-12-01T11:00:00.000Z");
          const complainedAt = new Date("2026-12-01T12:00:00.000Z");
          const failedAt = new Date("2026-12-01T13:00:00.000Z");

          yield* sql`
            insert into campaign_recipients (
              organization_id,
              campaign_id,
              contact_id,
              email,
              batch,
              status,
              hard_bounced_at,
              soft_bounced_at,
              complained_at,
              failure_reason,
              failure_detail,
              processed_at
            ) values
              (${params.organizationId}, ${campaign.id}, ${hardContact.id}, null, 0, 'sent', ${hardAt}, null, null, null, null, null),
              (${params.organizationId}, ${campaign.id}, ${softContact.id}, 'soft@example.com', 0, 'sent', null, ${softAt}, null, 'rejected', 'Mailbox full', null),
              (${params.organizationId}, ${campaign.id}, ${complaintContact.id}, 'complaint@example.com', 0, 'sent', null, null, ${complainedAt}, null, null, null),
              (${params.organizationId}, ${campaign.id}, ${failedContact.id}, 'failed@example.com', 0, 'failed', null, null, null, 'rejected', '550 Recipient rejected', ${failedAt})
          `;

          const hardPage = yield* client.campaigns.issues({
            params: { ...params, campaignId: campaign.id },
            query: { type: "hard-bounce" },
          });

          assert.strictEqual(hardPage.total, 1);
          assert.strictEqual(hardPage.start, 0);
          assert.isNull(hardPage.previous);
          assert.isNull(hardPage.next);
          assert.strictEqual(hardPage.issues[0]?.contactId, hardContact.id);
          assert.strictEqual(hardPage.issues[0]?.email, "hard@example.com");
          assert.strictEqual(hardPage.issues[0]?.type, "hard-bounce");
          assert.isNull(hardPage.issues[0]?.reason);
          assert.isTrue(hardPage.issues[0]?.suppressed);
          assert.strictEqual(
            hardPage.issues[0]?.recordedAt === null ||
              hardPage.issues[0]?.recordedAt === undefined
              ? null
              : DateTime.toEpochMillis(hardPage.issues[0].recordedAt),
            hardAt.getTime()
          );

          const softPage = yield* client.campaigns.issues({
            params: { ...params, campaignId: campaign.id },
            query: { type: "soft-bounce" },
          });

          assert.strictEqual(softPage.total, 1);
          assert.strictEqual(softPage.issues[0]?.contactId, softContact.id);
          assert.strictEqual(softPage.issues[0]?.reason, "Mailbox full");
          assert.isFalse(softPage.issues[0]?.suppressed);

          const complaintPage = yield* client.campaigns.issues({
            params: { ...params, campaignId: campaign.id },
            query: { type: "complaint" },
          });

          assert.strictEqual(complaintPage.total, 1);
          assert.strictEqual(
            complaintPage.issues[0]?.contactId,
            complaintContact.id
          );
          assert.isNull(complaintPage.issues[0]?.reason);

          const failedPage = yield* client.campaigns.issues({
            params: { ...params, campaignId: campaign.id },
            query: { type: "failed" },
          });

          assert.strictEqual(failedPage.total, 1);
          assert.strictEqual(failedPage.issues[0]?.contactId, failedContact.id);
          assert.strictEqual(
            failedPage.issues[0]?.reason,
            "550 Recipient rejected"
          );

          for (let index = 0; index < 51; index += 1) {
            const suffix = String(index).padStart(4, "0");
            const contactId = `cnt_7zzzzzzzzzzzzzzzzzzzzz${suffix}`;

            yield* sql`
              insert into campaign_recipients (
                organization_id,
                campaign_id,
                contact_id,
                email,
                batch,
                status,
                failure_reason,
                failure_detail,
                processed_at
              ) values (
                ${params.organizationId},
                ${campaign.id},
                ${contactId},
                ${`paged-${suffix}@example.com`},
                0,
                'failed',
                'rejected',
                'Temporary limit',
                ${failedAt}
              )
            `;
          }

          const firstFailedPage = yield* client.campaigns.issues({
            params: { ...params, campaignId: campaign.id },
            query: { type: "failed" },
          });

          assert.strictEqual(firstFailedPage.total, 52);
          assert.strictEqual(firstFailedPage.start, 0);
          assert.lengthOf(firstFailedPage.issues, 50);
          assert.isNotNull(firstFailedPage.next);

          const secondFailedPage = yield* client.campaigns.issues({
            params: { ...params, campaignId: campaign.id },
            query: {
              after: firstFailedPage.next ?? undefined,
              type: "failed",
            },
          });

          assert.strictEqual(secondFailedPage.total, 52);
          assert.strictEqual(secondFailedPage.start, 50);
          assert.lengthOf(secondFailedPage.issues, 2);
          assert.isNotNull(secondFailedPage.previous);
          assert.isNull(secondFailedPage.next);
        })
    );
  }
);
