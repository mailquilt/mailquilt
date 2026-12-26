import { assert, layer } from "@effect/vitest";
import { SesOutbox, SmtpOutbox } from "@repo/core/testing";
import { CampaignIspBreakdown, formatMarketingListId } from "@repo/domain";
import { sesBounce, sesComplaint } from "@repo/providers/testing";
import { Effect, pipe } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { AppFetch, QueueWorker, TestApp } from "./harness.ts";
import { notification, postSignedSns, sesSetup } from "./sns-helpers.ts";

const TRACK_CLICK_HREFS = /href="(?<href>[^"]*\/t\/c\?token=[^"]+)"/gu;

const CHROME_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const firstTrackedClickUrl = (html: string | undefined) => {
  const [match] = [...(html ?? "").matchAll(TRACK_CLICK_HREFS)];

  return match?.groups?.href;
};

const fetchRedirectPath = (
  url: string,
  headers?: Readonly<Record<string, string>>
) =>
  Effect.gen(function* fetchClick() {
    const fetch = yield* AppFetch;

    return yield* Effect.promise(() =>
      fetch(
        url,
        headers === undefined
          ? { redirect: "manual" }
          : { headers, redirect: "manual" }
      )
    );
  });

layer(TestApp, { timeout: "3 minutes" })(
  "Deliverability guardrails: per-ISP breakdown & List-Id headers",
  (test) => {
    test.effect(
      "persists per-mailbox-provider sent, bounce, monotonic upgrade, complaint, and click totals on CampaignReport and emits deterministic List-Id on Campaigns and Automations while omitting List-Id on Transactional Messages",
      () =>
        Effect.gen(function* ispBreakdownAndListId() {
          const owner = yield* sesSetup;
          const { client, params } = owner;
          const worker = yield* QueueWorker;
          const sesOutbox = yield* SesOutbox;
          const smtpOutbox = yield* SmtpOutbox;
          const sql = yield* SqlClient.SqlClient;

          const ispList = yield* client.lists.create({
            params,
            payload: { name: "ISP Breakdown List" },
          });

          const recipients = [
            "a@gmail.com",
            "b@googlemail.com",
            "c@outlook.com",
            "d@hotmail.co.uk",
            "e@yahoo.co.jp",
            "f@icloud.com",
            "g@corp.example",
          ] as const;

          yield* pipe(
            recipients,
            Effect.forEach((email) =>
              client.contacts.create({
                params,
                payload: { email, listIds: [ispList.id] },
              })
            )
          );

          const subject = "ISP Breakdown Campaign";

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "news@acme.example" },
              html: '<p>Check <a href="https://example.com/offer">our offer</a>.</p>',
              listIds: [ispList.id],
              providerConnectionId: owner.connectionId,
              subject,
              trackClicks: true,
              trackOpens: false,
            },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });
          yield* TestClock.withLive(worker.deliverAll);

          const sentRecords = (yield* sesOutbox.sent).flatMap(
            ({ email }, index) =>
              email.subject === subject
                ? [{ email, messageId: `ses-${index + 1}` }]
                : []
          );

          assert.lengthOf(sentRecords, recipients.length);

          const expectedCampaignListId = formatMarketingListId({
            displayName: "ISP Breakdown List",
            fromEmail: "news@acme.example",
            organizationId: params.organizationId,
            scopeId: ispList.id,
          });

          for (const { email } of sentRecords) {
            assert.strictEqual(
              email.headers?.["List-Id"],
              expectedCampaignListId
            );
          }

          const messageIdOf = (address: string) =>
            sentRecords.find((record) => record.email.to === address)
              ?.messageId ?? "missing";

          const emailOf = (address: string) =>
            sentRecords.find((record) => record.email.to === address)?.email;

          const feedbackStatuses = [
            yield* postSignedSns(
              owner.url,
              notification(sesBounce(messageIdOf("c@outlook.com"), "Transient"))
            ),
            yield* postSignedSns(
              owner.url,
              notification(sesBounce(messageIdOf("c@outlook.com"), "Permanent"))
            ),
            yield* postSignedSns(
              owner.url,
              notification(sesBounce(messageIdOf("c@outlook.com"), "Transient"))
            ),
            yield* postSignedSns(
              owner.url,
              notification(sesComplaint(messageIdOf("e@yahoo.co.jp")))
            ),
          ];

          assert.strictEqual(feedbackStatuses.length, 4);
          assert.isTrue(feedbackStatuses.every((status) => status === 200));

          const clickUrl = firstTrackedClickUrl(emailOf("a@gmail.com")?.html);

          const outlookClickUrl = firstTrackedClickUrl(
            emailOf("d@hotmail.co.uk")?.html
          );

          assert.isDefined(clickUrl);
          assert.isDefined(outlookClickUrl);

          yield* sql`
            update campaign_recipients
            set processed_at = now() - interval '10 seconds'
            where organization_id = ${params.organizationId}
              and campaign_id = ${campaign.id}
          `;

          const prefetchRes = yield* fetchRedirectPath(outlookClickUrl ?? "", {
            purpose: "prefetch",
            "user-agent": CHROME_UA,
          });

          assert.strictEqual(prefetchRes.status, 302);

          const firstHuman = yield* fetchRedirectPath(clickUrl ?? "", {
            "user-agent": CHROME_UA,
          });

          const repeatHuman = yield* fetchRedirectPath(clickUrl ?? "", {
            "user-agent": CHROME_UA,
          });

          assert.strictEqual(firstHuman.status, 302);
          assert.strictEqual(repeatHuman.status, 302);

          const report = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.deepStrictEqual(report.ispBreakdown, [
            new CampaignIspBreakdown({
              bounced: 0,
              clicked: 1,
              complained: 0,
              delivered: 2,
              hardBounced: 0,
              provider: "gmail",
              sent: 2,
              softBounced: 0,
            }),
            new CampaignIspBreakdown({
              bounced: 1,
              clicked: 0,
              complained: 0,
              delivered: 1,
              hardBounced: 1,
              provider: "outlook",
              sent: 2,
              softBounced: 1,
            }),
            new CampaignIspBreakdown({
              bounced: 0,
              clicked: 0,
              complained: 0,
              delivered: 1,
              hardBounced: 0,
              provider: "apple",
              sent: 1,
              softBounced: 0,
            }),
            new CampaignIspBreakdown({
              bounced: 0,
              clicked: 0,
              complained: 0,
              delivered: 1,
              hardBounced: 0,
              provider: "other",
              sent: 1,
              softBounced: 0,
            }),
            new CampaignIspBreakdown({
              bounced: 0,
              clicked: 0,
              complained: 1,
              delivered: 1,
              hardBounced: 0,
              provider: "yahoo",
              sent: 1,
              softBounced: 0,
            }),
          ]);

          const automation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "step_welcome",
                steps: [
                  {
                    document: null,
                    fromEmail: "news@acme.example",
                    fromName: "Acme",
                    html: "<p>Welcome</p>",
                    id: "step_welcome",
                    kind: "send",
                    nextStepId: "step_exit",
                    preheader: null,
                    providerConnectionId: owner.connectionId,
                    replyTo: null,
                    subject: "Automation List-Id Check",
                    text: null,
                    trackClicks: false,
                    trackOpens: false,
                  },
                  { id: "step_exit", kind: "exit" },
                ],
                trigger: {
                  kind: "list_joined",
                  listId: ispList.id,
                  reEntry: "once",
                },
              },
              name: "Welcome List-Id",
              providerConnectionId: owner.connectionId,
            },
          });

          yield* client.automations.publish({
            params: { ...params, automationId: automation.id },
          });

          yield* client.contacts.create({
            params,
            payload: { email: "auto@gmail.com", listIds: [ispList.id] },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const automationSent = (yield* sesOutbox.sent).find(
            ({ email }) => email.subject === "Automation List-Id Check"
          );

          assert.isDefined(automationSent);
          assert.include(
            automationSent?.email.headers?.["List-Id"] ?? "",
            `<${ispList.id.replace("_", "-")}.${params.organizationId.replace("_", "-")}.acme.example>`
          );

          yield* client.providerConnections.makeTransactionalDefault({
            params: { ...params, providerConnectionId: owner.connectionId },
          });

          const sesTrx = yield* client.transactional.send({
            headers: {},
            params,
            payload: {
              fromEmail: "receipts@acme.example",
              html: "<p>Receipt #1</p>",
              subject: "Transactional No List-Id SES",
              to: "buyer@gmail.com",
            },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const sesTrxEmail = (yield* sesOutbox.sent).find(
            ({ email }) => email.subject === "Transactional No List-Id SES"
          );

          assert.isDefined(sesTrx.id);
          assert.isDefined(sesTrxEmail);
          assert.isUndefined(sesTrxEmail?.email.headers?.["List-Id"]);
          assert.isUndefined(sesTrxEmail?.email.headers?.["List-Unsubscribe"]);

          const smtpConn = yield* client.providerConnections.create({
            params,
            payload: {
              from: { email: "receipts@acme.example" },
              name: "Transactional SMTP",
              provider: "smtp",
              smtp: { host: "mail.acme.example", port: 25, security: "none" },
            },
          });

          yield* client.providerConnections.makeTransactionalDefault({
            params: { ...params, providerConnectionId: smtpConn.id },
          });

          yield* client.transactional.send({
            headers: {},
            params,
            payload: {
              fromEmail: "receipts@acme.example",
              html: "<p>Receipt #2</p>",
              subject: "Transactional No List-Id SMTP",
              to: "buyer2@gmail.com",
            },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const smtpTrxEmail = (yield* smtpOutbox.sent).find(
            ({ email }) => email.subject === "Transactional No List-Id SMTP"
          );

          assert.isDefined(smtpTrxEmail);
          assert.isUndefined(smtpTrxEmail?.email.headers?.["List-Id"]);
          assert.isUndefined(smtpTrxEmail?.email.headers?.["List-Unsubscribe"]);
        })
    );
  }
);
