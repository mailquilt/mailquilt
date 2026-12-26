import { assert, layer } from "@effect/vitest";
import { canaryTrackingUrl, TrackingRecorder } from "@repo/core";
import { SmtpOutbox } from "@repo/core/testing";
import { ContactEmail } from "@repo/domain";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { ownOrganization, startOwnClock, uniqueEmail } from "./accounts.ts";
import { newList, sentWith } from "./campaign-emails.ts";
import {
  AppFetchWithClock,
  makeTestApp,
  QueueWorker,
  TestApp,
} from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

const SMTP_SERVER = {
  from: { email: "hello@acme.example" },
  name: "NHI Tracking Relay",
  smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
} as const;

const TRACK_CLICK_HREFS = /href="(?<href>[^"]*\/t\/c\?token=[^"]+)"/gu;

const CHROME_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const decodeEntities = (value: string) => value.replaceAll("&amp;", "&");

const extractTrackedClickUrls = (html: string) =>
  [...html.matchAll(TRACK_CLICK_HREFS)].map((match) =>
    decodeEntities(match.groups?.href ?? "")
  );

const setupOrg = Effect.gen(function* setUpOrg() {
  const owner = yield* ownOrganization;
  const { client, params } = owner;

  const connection = yield* client.providerConnections.create({
    params,
    payload: SMTP_SERVER,
  });

  const list = yield* newList(owner, "NHI Audience");

  yield* client.organizations.updatePostalAddress({
    params,
    payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
  });
  yield* addReadySendingDomain(owner);

  return { ...owner, connectionId: connection.id, listId: list.id };
});

interface DeliveryClickRow {
  readonly bot_reasons: readonly string[] | null;
  readonly bot_score: number | null;
  readonly click_classification: string | null;
  readonly url: string | null;
}

const assertBotThenHumanDeliveryRows = (rows: readonly DeliveryClickRow[]) => {
  assert.strictEqual(rows.length, 5);
  assert.strictEqual(rows[0]?.click_classification, "bot");
  assert.include(rows[0]?.bot_reasons ?? [], "prefetch_header");
  assert.strictEqual(rows[1]?.click_classification, "bot");
  assert.include(rows[1]?.bot_reasons ?? [], "scanner_user_agent");
  assert.strictEqual(rows[2]?.click_classification, "bot");
  assert.include(rows[2]?.bot_reasons ?? [], "rapid_link_burst");
  assert.include(rows[2]?.bot_reasons ?? [], "sequential_dom_burst");
  assert.strictEqual(rows[3]?.click_classification, "human");
  assert.strictEqual(rows[3]?.bot_score, 0);
  assert.deepStrictEqual(rows[3]?.bot_reasons, []);
  assert.strictEqual(rows[4]?.click_classification, "human");
};

layer(TestApp, { timeout: "2 minutes" })(
  "Per-event NHI bot-click classification, Verified Human CTR, and Automation gating",
  (test) => {
    test.effect(
      "returns 302 to scanners (Rule Zero), classifies prefetch/scanner/rapid burst clicks as bot without firing link_clicked Automations, and counts a subsequent human click by the SAME Contact on the SAME message",
      () =>
        Effect.gen(function* verifyBotThenHumanCampaignClick() {
          yield* startOwnClock;

          const owner = yield* setupOrg;
          const { client, params } = owner;
          const worker = yield* QueueWorker;
          const fetchWithClock = yield* AppFetchWithClock;
          const sql = yield* SqlClient.SqlClient;

          const clickTag = yield* client.tags.create({
            params,
            payload: { name: "Human Clicked Pricing" },
          });

          const clickAutomation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "add_click_tag",
                steps: [
                  {
                    id: "add_click_tag",
                    kind: "add_tag",
                    nextStepId: null,
                    tagId: clickTag.id,
                  },
                ],
                trigger: {
                  kind: "link_clicked",
                  reEntry: "once",
                  url: "https://acme.example/pricing",
                },
              },
              name: "Pricing Click Follow-Up",
            },
          });

          yield* client.automations.publish({
            params: { ...params, automationId: clickAutomation.id },
          });

          const contact = yield* client.contacts.create({
            params,
            payload: {
              email: ContactEmail.make(uniqueEmail()),
              listIds: [owner.listId],
            },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "news@acme.example" },
              html: [
                '<p><a href="https://acme.example/pricing">Pricing</a></p>',
                '<p><a href="https://acme.example/docs">Docs</a></p>',
                '<p><a href="https://acme.example/changelog">Changelog</a></p>',
              ].join(""),
              listIds: [owner.listId],
              providerConnectionId: owner.connectionId,
              subject: "NHI Bot-Then-Human Campaign",
              trackClicks: true,
              trackOpens: true,
            },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });
          yield* worker.deliverAll;

          const [email] = yield* sentWith("NHI Bot-Then-Human Campaign");
          const clickUrls = extractTrackedClickUrls(email?.html ?? "");

          assert.strictEqual(clickUrls.length, 3);
          const [pricingUrl, docsUrl, changelogUrl] = clickUrls;

          yield* TestClock.adjust("10 seconds");

          const prefetchRes = yield* fetchWithClock(
            pricingUrl ?? assert.fail(),
            {
              headers: {
                "sec-purpose": "prefetch;prerender",
                "user-agent": CHROME_UA,
              },
              redirect: "manual",
            }
          );

          assert.strictEqual(prefetchRes.status, 302);
          assert.strictEqual(
            prefetchRes.headers.get("location"),
            "https://acme.example/pricing"
          );

          const scannerRes = yield* fetchWithClock(docsUrl ?? assert.fail(), {
            headers: {
              "user-agent": "Proofpoint URL Defense",
            },
            redirect: "manual",
          });

          assert.strictEqual(scannerRes.status, 302);
          assert.strictEqual(
            scannerRes.headers.get("location"),
            "https://acme.example/docs"
          );

          const burstThirdRes = yield* fetchWithClock(
            changelogUrl ?? assert.fail(),
            {
              headers: {
                "user-agent": CHROME_UA,
              },
              redirect: "manual",
            }
          );

          assert.strictEqual(burstThirdRes.status, 302);
          assert.strictEqual(
            burstThirdRes.headers.get("location"),
            "https://acme.example/changelog"
          );

          yield* worker.deliverAll;

          const contactAfterBots = yield* client.contacts.get({
            params: { ...params, contactId: contact.id },
          });

          assert.deepStrictEqual(contactAfterBots.tags, []);

          const reportAfterBots = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(reportAfterBots.clicked, 1);
          assert.strictEqual(reportAfterBots.humanClicked, 0);
          assert.strictEqual(reportAfterBots.botClicks, 3);
          assert.strictEqual(reportAfterBots.reviewClicks, 0);
          assert.strictEqual(reportAfterBots.links.length, 3);
          assert.isTrue(
            reportAfterBots.links.every(
              (link) =>
                link.uniqueClicks === 1 &&
                link.uniqueHumanClicks === 0 &&
                link.humanClicks === 0 &&
                link.botClicks === 1
            )
          );

          yield* TestClock.adjust("60 seconds");

          const humanClick1 = yield* fetchWithClock(
            pricingUrl ?? assert.fail(),
            {
              headers: { "user-agent": CHROME_UA },
              redirect: "manual",
            }
          );

          assert.strictEqual(humanClick1.status, 302);
          yield* worker.deliverAll;

          const contactAfterHuman = yield* client.contacts.get({
            params: { ...params, contactId: contact.id },
          });

          assert.deepStrictEqual(
            contactAfterHuman.tags.map((tag) => tag.id),
            [clickTag.id]
          );

          const humanClick2 = yield* fetchWithClock(
            pricingUrl ?? assert.fail(),
            {
              headers: { "user-agent": CHROME_UA },
              redirect: "manual",
            }
          );

          assert.strictEqual(humanClick2.status, 302);
          yield* worker.deliverAll;

          const reportAfterHuman = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(reportAfterHuman.clicked, 1);
          assert.strictEqual(reportAfterHuman.humanClicked, 1);
          assert.strictEqual(reportAfterHuman.botClicks, 3);
          assert.strictEqual(reportAfterHuman.reviewClicks, 0);

          const [pricingLink] = reportAfterHuman.links;

          assert.deepStrictEqual(
            pricingLink === undefined ? undefined : { ...pricingLink },
            {
              botClicks: 1,
              humanClicks: 2,
              reviewClicks: 0,
              totalClicks: 3,
              uniqueClicks: 1,
              uniqueHumanClicks: 1,
              url: "https://acme.example/pricing",
            }
          );

          const rows = yield* sql<DeliveryClickRow>`
            select url, click_classification, bot_score, bot_reasons
            from delivery_events
            where organization_id = ${params.organizationId}
              and campaign_id = ${campaign.id}
              and contact_id = ${contact.id}
              and kind = 'clicked'
            order by id asc
          `;

          assertBotThenHumanDeliveryRows(rows);

          const canaryUrl = yield* canaryTrackingUrl(
            {
              campaignId: campaign.id,
              contactId: contact.id,
              organizationId: params.organizationId,
            },
            null
          );

          const canaryRes = yield* fetchWithClock(canaryUrl, {
            headers: { "user-agent": CHROME_UA },
            redirect: "manual",
          });

          assert.strictEqual(canaryRes.status, 200);
          assert.include(
            canaryRes.headers.get("content-type") ?? "",
            "text/html"
          );
          assert.strictEqual(
            canaryRes.headers.get("cache-control"),
            "no-store"
          );
          assert.strictEqual(canaryRes.headers.get("location"), null);
          assert.include(
            yield* Effect.promise(() => canaryRes.text()),
            '<meta name="robots" content="noindex">'
          );

          const reportAfterCanary = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(reportAfterCanary.botClicks, 4);
          assert.strictEqual(reportAfterCanary.links.length, 3);
        }).pipe(Effect.provide(TestClock.layer()))
    );
  }
);

const BatchedNhiTestApp = makeTestApp({
  trackingRecorder: "batched",
});

layer(BatchedNhiTestApp, { timeout: "2 minutes" })(
  "Batched TrackingRecorder NHI burst lookahead and Automation clicked_step branch gating",
  (test) => {
    test.effect(
      "classifies an entire rapid 3-link scanner burst in one batch as bot, keeps clicked_step branch on No for bot-only clicks, and advances clicked_step to Yes after a subsequent human click",
      () =>
        Effect.gen(function* verifyBatchedBurstAndClickedStep() {
          yield* startOwnClock;

          const owner = yield* setupOrg;
          const { client, params } = owner;
          const worker = yield* QueueWorker;
          const outbox = yield* SmtpOutbox;
          const fetchWithClock = yield* AppFetchWithClock;
          const recorder = yield* TrackingRecorder;

          const yesTag = yield* client.tags.create({
            params,
            payload: { name: "Human Clicked Branch Yes" },
          });

          const noTag = yield* client.tags.create({
            params,
            payload: { name: "Bot Only Branch No" },
          });

          const automation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "send_1",
                steps: [
                  {
                    fromEmail: "hello@acme.example",
                    fromName: "Acme",
                    html: [
                      '<p><a href="https://acme.example/a">A</a></p>',
                      '<p><a href="https://acme.example/b">B</a></p>',
                      '<p><a href="https://acme.example/c">C</a></p>',
                    ].join(""),
                    id: "send_1",
                    kind: "send",
                    nextStepId: "wait_1",
                    providerConnectionId: owner.connectionId,
                    replyTo: null,
                    subject: "Automation NHI Branch Test",
                    text: null,
                    trackClicks: true,
                    trackOpens: false,
                  },
                  {
                    id: "wait_1",
                    kind: "wait",
                    nextStepId: "branch_1",
                    schedule: { amount: 1, kind: "duration", unit: "hours" },
                  },
                  {
                    condition: {
                      kind: "clicked_step",
                      stepId: "send_1",
                      url: "https://acme.example/a",
                    },
                    id: "branch_1",
                    kind: "branch",
                    noStepId: "tag_no",
                    yesStepId: "tag_yes",
                  },
                  {
                    id: "tag_yes",
                    kind: "add_tag",
                    nextStepId: null,
                    tagId: yesTag.id,
                  },
                  {
                    id: "tag_no",
                    kind: "add_tag",
                    nextStepId: null,
                    tagId: noTag.id,
                  },
                ],
                trigger: {
                  kind: "list_joined",
                  listId: owner.listId,
                  reEntry: "once",
                },
              },
              name: "NHI Clicked Step Branch",
            },
          });

          yield* client.automations.publish({
            params: { ...params, automationId: automation.id },
          });

          const botOnlyEmail = ContactEmail.make(uniqueEmail());
          const botThenHumanEmail = ContactEmail.make(uniqueEmail());

          const botOnlyContact = yield* client.contacts.create({
            params,
            payload: { email: botOnlyEmail, listIds: [owner.listId] },
          });

          const botThenHumanContact = yield* client.contacts.create({
            params,
            payload: { email: botThenHumanEmail, listIds: [owner.listId] },
          });

          yield* worker.deliverAll;

          const sentEmails = yield* outbox.sent;

          const botOnlySent = sentEmails.find(
            (entry) => entry.email.to === botOnlyEmail
          );

          const botThenHumanSent = sentEmails.find(
            (entry) => entry.email.to === botThenHumanEmail
          );

          const botOnlyLinks = extractTrackedClickUrls(
            botOnlySent?.email.html ?? ""
          );

          const botThenHumanLinks = extractTrackedClickUrls(
            botThenHumanSent?.email.html ?? ""
          );

          assert.strictEqual(botOnlyLinks.length, 3);
          assert.strictEqual(botThenHumanLinks.length, 3);

          yield* TestClock.adjust("10 seconds");

          for (const url of [...botOnlyLinks, ...botThenHumanLinks]) {
            const res = yield* fetchWithClock(url, {
              headers: { "user-agent": CHROME_UA },
              redirect: "manual",
            });

            assert.strictEqual(res.status, 302);
          }

          yield* recorder.flush;

          yield* TestClock.adjust("60 seconds");

          const humanRes = yield* fetchWithClock(
            botThenHumanLinks[0] ?? assert.fail(),
            {
              headers: { "user-agent": CHROME_UA },
              redirect: "manual",
            }
          );

          assert.strictEqual(humanRes.status, 302);
          yield* recorder.flush;

          yield* TestClock.adjust("1 hour");
          yield* worker.deliverAll;

          const finalBotOnly = yield* client.contacts.get({
            params: { ...params, contactId: botOnlyContact.id },
          });

          const finalBotThenHuman = yield* client.contacts.get({
            params: { ...params, contactId: botThenHumanContact.id },
          });

          assert.deepStrictEqual(
            finalBotOnly.tags.map((tag) => tag.id),
            [noTag.id]
          );
          assert.deepStrictEqual(
            finalBotThenHuman.tags.map((tag) => tag.id),
            [yesTag.id]
          );
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "updates campaign_totals and campaign_link_clicks cleanly across separate batches when a bot clicks in batch 1 and the same Contact clicks as a human in batch 2",
      () =>
        Effect.gen(function* verifyBatchedCampaignBotThenHuman() {
          yield* startOwnClock;

          const owner = yield* setupOrg;
          const { client, params } = owner;
          const worker = yield* QueueWorker;
          const fetchWithClock = yield* AppFetchWithClock;
          const recorder = yield* TrackingRecorder;

          yield* client.contacts.create({
            params,
            payload: {
              email: ContactEmail.make(uniqueEmail()),
              listIds: [owner.listId],
            },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "news@acme.example" },
              html: '<p><a href="https://acme.example/batched-offer">Offer</a></p>',
              listIds: [owner.listId],
              providerConnectionId: owner.connectionId,
              subject: "Batched Bot-Then-Human Campaign",
              trackClicks: true,
              trackOpens: false,
            },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });
          yield* worker.deliverAll;

          const [email] = yield* sentWith("Batched Bot-Then-Human Campaign");
          const [offerUrl] = extractTrackedClickUrls(email?.html ?? "");

          yield* TestClock.adjust("10 seconds");

          const botRes = yield* fetchWithClock(offerUrl ?? assert.fail(), {
            headers: {
              "sec-purpose": "prefetch",
              "user-agent": CHROME_UA,
            },
            redirect: "manual",
          });

          assert.strictEqual(botRes.status, 302);
          yield* recorder.flush;

          const reportAfterBot = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(reportAfterBot.clicked, 1);
          assert.strictEqual(reportAfterBot.humanClicked, 0);
          assert.strictEqual(reportAfterBot.botClicks, 1);

          yield* TestClock.adjust("60 seconds");

          const humanRes = yield* fetchWithClock(offerUrl ?? assert.fail(), {
            headers: { "user-agent": CHROME_UA },
            redirect: "manual",
          });

          assert.strictEqual(humanRes.status, 302);
          yield* recorder.flush;

          const reportAfterHuman = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(reportAfterHuman.clicked, 1);
          assert.strictEqual(reportAfterHuman.humanClicked, 1);
          assert.strictEqual(reportAfterHuman.botClicks, 1);
          assert.deepStrictEqual(
            reportAfterHuman.links[0] === undefined
              ? undefined
              : { ...reportAfterHuman.links[0] },
            {
              botClicks: 1,
              humanClicks: 1,
              reviewClicks: 0,
              totalClicks: 2,
              uniqueClicks: 1,
              uniqueHumanClicks: 1,
              url: "https://acme.example/batched-offer",
            }
          );
        }).pipe(Effect.provide(TestClock.layer()))
    );
  }
);
