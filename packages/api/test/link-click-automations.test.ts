import { assert, layer } from "@effect/vitest";
import { ContactEmail } from "@repo/domain";
import { Effect } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { ownOrganization, startOwnClock, uniqueEmail } from "./accounts.ts";
import { newList, sentWith } from "./campaign-emails.ts";
import { AppFetchWithClock, QueueWorker, TestApp } from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

const SMTP_SERVER = {
  from: { email: "hello@acme.example" },
  name: "Link Click Automation Relay",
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

layer(TestApp, { timeout: "2 minutes" })(
  "UTM-safe link_clicked Automations",
  (test) => {
    test.effect(
      "matches UTM-tagged campaign clicks against canonical link_clicked triggers, ignores scanner clicks, exposes triggerUrl on AutomationSummary, and deduplicates repeat human clicks under reEntry once",
      () =>
        Effect.gen(function* verifyUtmSafeLinkClickAutomation() {
          yield* startOwnClock;

          const owner = yield* ownOrganization;
          const { client, params } = owner;
          const worker = yield* QueueWorker;
          const fetchWithClock = yield* AppFetchWithClock;
          const sql = yield* SqlClient.SqlClient;

          const connection = yield* client.providerConnections.create({
            params,
            payload: SMTP_SERVER,
          });

          const list = yield* newList(owner, "Pricing Launch Audience");

          yield* client.organizations.updatePostalAddress({
            params,
            payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
          });
          yield* addReadySendingDomain(owner);

          const pricingTag = yield* client.tags.create({
            params,
            payload: { name: "Pricing Pro Interest" },
          });

          const clickAutomation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "add_pricing_tag",
                steps: [
                  {
                    id: "add_pricing_tag",
                    kind: "add_tag",
                    nextStepId: null,
                    tagId: pricingTag.id,
                  },
                ],
                trigger: {
                  kind: "link_clicked",
                  reEntry: "once",
                  url: "https://example.com/pricing?plan=pro",
                },
              },
              name: "Pricing Pro Link Trigger",
            },
          });

          yield* client.automations.publish({
            params: { ...params, automationId: clickAutomation.id },
          });

          const summaries = yield* client.automations.list({ params });

          const listed = summaries.find(
            (item) => item.id === clickAutomation.id
          );

          assert.strictEqual(
            listed?.triggerUrl,
            "https://example.com/pricing?plan=pro"
          );

          const contact = yield* client.contacts.create({
            params,
            payload: {
              email: ContactEmail.make(uniqueEmail()),
              listIds: [list.id],
            },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "news@acme.example" },
              html: '<p><a href="https://example.com/pricing?plan=pro">Upgrade to Pro</a></p>',
              listIds: [list.id],
              providerConnectionId: connection.id,
              subject: "Q1 Pro Launch",
              trackClicks: true,
              trackOpens: true,
              utmConfig: {
                campaign: "q1_launch",
                content: null,
                enabled: true,
                medium: "email",
                overwriteExisting: false,
                source: "newsletter",
                term: null,
              },
            },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });
          yield* worker.deliverAll;

          const [email] = yield* sentWith("Q1 Pro Launch");
          const [trackedClickUrl] = extractTrackedClickUrls(email?.html ?? "");

          assert.isDefined(trackedClickUrl);

          yield* TestClock.adjust("10 seconds");

          const scannerRes = yield* fetchWithClock(
            trackedClickUrl ?? assert.fail(),
            {
              headers: {
                "user-agent": "Proofpoint-URLDefense/1.0",
              },
              redirect: "manual",
            }
          );

          assert.strictEqual(scannerRes.status, 302);
          const location = scannerRes.headers.get("location") ?? "";
          const redirectUrl = new URL(location);

          assert.strictEqual(redirectUrl.origin, "https://example.com");
          assert.strictEqual(redirectUrl.pathname, "/pricing");
          assert.strictEqual(redirectUrl.searchParams.get("plan"), "pro");
          assert.strictEqual(
            redirectUrl.searchParams.get("utm_source"),
            "newsletter"
          );
          assert.strictEqual(
            redirectUrl.searchParams.get("utm_medium"),
            "email"
          );
          assert.strictEqual(
            redirectUrl.searchParams.get("utm_campaign"),
            "q1_launch"
          );

          yield* worker.deliverAll;

          const contactAfterScanner = yield* client.contacts.get({
            params: { ...params, contactId: contact.id },
          });

          assert.deepStrictEqual(contactAfterScanner.tags, []);

          yield* TestClock.adjust("60 seconds");

          const humanClickRes = yield* fetchWithClock(
            trackedClickUrl ?? assert.fail(),
            {
              headers: {
                "user-agent": CHROME_UA,
              },
              redirect: "manual",
            }
          );

          assert.strictEqual(humanClickRes.status, 302);
          yield* worker.deliverAll;

          const contactAfterHuman = yield* client.contacts.get({
            params: { ...params, contactId: contact.id },
          });

          assert.deepStrictEqual(
            contactAfterHuman.tags.map((tag) => tag.id),
            [pricingTag.id]
          );

          yield* TestClock.adjust("30 seconds");

          const repeatHumanClickRes = yield* fetchWithClock(
            trackedClickUrl ?? assert.fail(),
            {
              headers: {
                "user-agent": CHROME_UA,
              },
              redirect: "manual",
            }
          );

          assert.strictEqual(repeatHumanClickRes.status, 302);
          yield* worker.deliverAll;

          const runs = yield* sql<{ readonly id: string }>`
            select id
            from automation_runs
            where organization_id = ${params.organizationId}
              and automation_id = ${clickAutomation.id}
              and contact_id = ${contact.id}
          `;

          assert.strictEqual(runs.length, 1);
        }).pipe(Effect.provide(TestClock.layer()))
    );
  }
);
