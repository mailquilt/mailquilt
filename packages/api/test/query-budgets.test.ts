import { createHmac } from "node:crypto";

import { assert, layer } from "@effect/vitest";
import {
  SMTP_FEEDBACK_HEADER,
  SMTP_WEBHOOK_SIGNATURE_HEADER,
  SMTP_WEBHOOK_TIMESTAMP_HEADER,
  TrackingRecorder,
} from "@repo/core";
import { SmtpOutbox } from "@repo/core/testing";
import { Effect, Redacted } from "effect";
import { SqlClient } from "effect/sql";

import { clientWithApiKey, ownOrganization } from "./accounts.ts";
import { newList, sentWith } from "./campaign-emails.ts";
import { AppFetch, makeTestApp, QueueWorker } from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

const SIGNING_SECRET = "budget-smtp-webhook-signing-secret-32";

const SMTP_SERVER = {
  from: { email: "hello@acme.example", name: "Mailquilt Budget" },
  name: "Budget Relay",
  smtp: { host: "smtp.acme.example", port: 587, security: "starttls" },
} as const;

const TRACK_CLICK_HREF = /href="(?<href>[^"]*\/t\/c\?token=[^"]+)"/u;

const BatchedBudgetApp = makeTestApp({ trackingRecorder: "batched" });

const ensurePgStatStatements = Effect.gen(function* enableStats() {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.unsafe("CREATE EXTENSION IF NOT EXISTS pg_stat_statements");
});

const measureDatabaseStatements = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* measureStatements() {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`
      SELECT pg_stat_statements_reset(
        0,
        (SELECT oid FROM pg_database WHERE datname = current_database()),
        0
      )
    `;

    const result = yield* effect;

    const rows = yield* sql<{ readonly total_calls: number }>`
      SELECT COALESCE(SUM(calls), 0)::int AS total_calls
      FROM pg_stat_statements
      WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
        AND query NOT ILIKE '%pg_stat_statements%'
    `;

    return {
      result,
      statements: rows[0]?.total_calls ?? 0,
    };
  });

const signSmtpWebhook = (
  secret: string,
  timestampSeconds: number,
  rawBody: string
) =>
  `v1=${createHmac("sha256", secret)
    .update(`${timestampSeconds}.${rawBody}`)
    .digest("hex")}`;

layer(BatchedBudgetApp, { timeout: "2 minutes" })(
  "API SQL query-count budgets",
  (test) => {
    test.effect(
      "keeps core read, tracking, transactional, and webhook endpoints within deterministic SQL statement budgets",
      () =>
        Effect.gen(function* verifyQueryBudgets() {
          yield* ensurePgStatStatements;

          const owner = yield* ownOrganization;
          const { client, params } = owner;
          const fetchApp = yield* AppFetch;
          const outbox = yield* SmtpOutbox;
          const worker = yield* QueueWorker;
          const recorder = yield* TrackingRecorder;

          const connection = yield* client.providerConnections.create({
            params,
            payload: SMTP_SERVER,
          });

          yield* client.providerConnections.saveSmtpWebhookSecret({
            params: { ...params, providerConnectionId: connection.id },
            payload: { signingSecret: Redacted.make(SIGNING_SECRET) },
          });

          const webhookUrlResponse =
            yield* client.providerConnections.smtpNotificationsUrl({
              params: { ...params, providerConnectionId: connection.id },
            });

          yield* client.organizations.updatePostalAddress({
            params,
            payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
          });
          yield* addReadySendingDomain(owner);

          const listA = yield* newList(owner, "Newsletter");
          const listB = yield* newList(owner, "Product Updates");

          for (let index = 0; index < 15; index += 1) {
            yield* client.contacts.create({
              params,
              payload: {
                email: `subscriber-${index}@example.com`,
                listIds: index % 2 === 0 ? [listA.id] : [listA.id, listB.id],
              },
            });
          }

          const createdKey = yield* client.apiKeys.create({
            params,
            payload: {
              name: "Budget API Key",
              scopes: [
                "contacts:read",
                "lists:read",
                "transactional:send",
                "transactional:read",
              ],
            },
          });

          const apiKeyClient = yield* clientWithApiKey(createdKey.token);

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "hello@acme.example", name: "Mailquilt Budget" },
              html: '<p>Read <a href="https://acme.example/budget">the update</a>.</p>',
              listIds: [listA.id],
              providerConnectionId: connection.id,
              subject: "Query budget campaign",
              trackClicks: true,
              trackOpens: true,
            },
          });

          const campaignSend = yield* measureDatabaseStatements(
            Effect.gen(function* sendAndDeliverCampaign() {
              yield* client.campaigns.send({
                params: { ...params, campaignId: campaign.id },
              });
              yield* worker.deliverAll;
            })
          );

          assert.isAbove(campaignSend.statements, 0);
          assert.isAtMost(
            campaignSend.statements,
            46,
            `POST /campaigns/:id/send + 15-recipient SMTP delivery used ${campaignSend.statements} SQL statements (budget <= 46)`
          );

          const sentCampaignEmails = yield* sentWith("Query budget campaign");

          assert.isAtLeast(sentCampaignEmails.length, 15);

          const [firstCampaignEmail] = sentCampaignEmails;
          assert.isDefined(firstCampaignEmail);
          assert.isDefined(firstCampaignEmail.html);

          const clickMatch = TRACK_CLICK_HREF.exec(firstCampaignEmail.html);
          assert.isDefined(clickMatch?.groups?.href);
          const clickUrl = clickMatch?.groups?.href ?? "";

          const webhookTargets = sentCampaignEmails
            .slice(0, 10)
            .map((entry) => ({
              feedbackToken: entry.headers?.[SMTP_FEEDBACK_HEADER] ?? "",
              recipient: entry.to,
            }));

          assert.isTrue(
            webhookTargets.every((target) => target.feedbackToken.length > 0)
          );

          const warmClick = yield* Effect.promise(() =>
            fetchApp(clickUrl, { redirect: "manual" })
          );

          assert.strictEqual(warmClick.status, 302);
          yield* recorder.flush;

          yield* apiKeyClient.transactional.send({
            headers: {},
            params,
            payload: {
              html: "<p>Warmup code</p>",
              providerConnectionId: connection.id,
              subject: "Warmup",
              to: "warmup@example.com",
            },
          });
          yield* worker.deliverAll;

          const warmTimestamp = Math.floor(Date.now() / 1000);

          const warmWebhookBody = JSON.stringify({
            events: [
              {
                eventId: "budget-warm-0",
                feedbackToken: webhookTargets[0]?.feedbackToken,
                kind: "soft-bounce",
                recipient: webhookTargets[0]?.recipient,
              },
            ],
          });

          const warmWebhookResponse = yield* Effect.promise(() =>
            fetchApp(webhookUrlResponse.url, {
              body: warmWebhookBody,
              headers: {
                "content-type": "application/json",
                [SMTP_WEBHOOK_SIGNATURE_HEADER]: signSmtpWebhook(
                  SIGNING_SECRET,
                  warmTimestamp,
                  warmWebhookBody
                ),
                [SMTP_WEBHOOK_TIMESTAMP_HEADER]: String(warmTimestamp),
              },
              method: "POST",
            })
          );

          assert.strictEqual(warmWebhookResponse.status, 200);

          const sessionContacts = yield* measureDatabaseStatements(
            client.contacts.list({ params, query: {} })
          );

          assert.strictEqual(sessionContacts.result.contacts.length, 15);
          assert.isAbove(sessionContacts.statements, 0);
          assert.isAtMost(
            sessionContacts.statements,
            4,
            `GET /contacts (session) used ${sessionContacts.statements} SQL statements (budget <= 4)`
          );

          const apiKeyContacts = yield* measureDatabaseStatements(
            apiKeyClient.contacts.list({ params, query: {} })
          );

          assert.strictEqual(apiKeyContacts.result.contacts.length, 15);
          assert.isAbove(apiKeyContacts.statements, 0);
          assert.isAtMost(
            apiKeyContacts.statements,
            4,
            `GET /contacts (API key) used ${apiKeyContacts.statements} SQL statements (budget <= 4)`
          );

          const listsRead = yield* measureDatabaseStatements(
            client.lists.list({ params })
          );

          assert.strictEqual(listsRead.result.length, 2);
          assert.isAbove(listsRead.statements, 0);
          assert.isAtMost(
            listsRead.statements,
            5,
            `GET /lists used ${listsRead.statements} SQL statements (budget <= 5)`
          );

          const sidebarCounts = yield* measureDatabaseStatements(
            client.organizations.sidebarCounts({ params })
          );

          assert.strictEqual(sidebarCounts.result.contacts, 15);
          assert.isAbove(sidebarCounts.statements, 0);
          assert.isAtMost(
            sidebarCounts.statements,
            5,
            `GET /sidebar-counts used ${sidebarCounts.statements} SQL statements (budget <= 5)`
          );

          const clickRedirect = yield* measureDatabaseStatements(
            Effect.promise(() => fetchApp(clickUrl, { redirect: "manual" }))
          );

          assert.strictEqual(clickRedirect.result.status, 302);
          assert.strictEqual(
            clickRedirect.statements,
            0,
            `GET /t/c executed ${clickRedirect.statements} synchronous SQL statements (budget === 0)`
          );

          const clickFlush = yield* measureDatabaseStatements(recorder.flush);

          assert.isAbove(clickFlush.statements, 0);
          assert.isAtMost(
            clickFlush.statements,
            5,
            `GET /t/c batched flush used ${clickFlush.statements} SQL statements (budget <= 5)`
          );

          const sentBefore = (yield* outbox.sent).length;

          const transactionalDelivery = yield* measureDatabaseStatements(
            Effect.gen(function* sendAndDeliver() {
              const accepted = yield* apiKeyClient.transactional.send({
                headers: {},
                params,
                payload: {
                  html: "<p>Hello {{first_name}}, code {{code}}</p>",
                  providerConnectionId: connection.id,
                  subject: "Your code {{code}}",
                  to: "budget-tx@example.com",
                  variables: { code: 4829, first_name: "Ada" },
                },
              });

              yield* worker.deliverAll;

              return accepted;
            })
          );

          assert.strictEqual((yield* outbox.sent).length, sentBefore + 1);
          assert.isAbove(transactionalDelivery.statements, 0);
          assert.isAtMost(
            transactionalDelivery.statements,
            24,
            `POST /transactional/send + delivery used ${transactionalDelivery.statements} SQL statements (budget <= 24)`
          );

          const batchTimestamp = Math.floor(Date.now() / 1000);

          const batchBody = JSON.stringify({
            events: Array.from({ length: 100 }, (_, index) => {
              const target = webhookTargets[index % webhookTargets.length];

              return {
                eventId: `budget-batch-evt-${index}`,
                feedbackToken: target?.feedbackToken,
                kind: "soft-bounce",
                recipient: target?.recipient,
              };
            }),
          });

          const webhookBatch = yield* measureDatabaseStatements(
            Effect.promise(() =>
              fetchApp(webhookUrlResponse.url, {
                body: batchBody,
                headers: {
                  "content-type": "application/json",
                  [SMTP_WEBHOOK_SIGNATURE_HEADER]: signSmtpWebhook(
                    SIGNING_SECRET,
                    batchTimestamp,
                    batchBody
                  ),
                  [SMTP_WEBHOOK_TIMESTAMP_HEADER]: String(batchTimestamp),
                },
                method: "POST",
              })
            )
          );

          assert.strictEqual(webhookBatch.result.status, 200);
          assert.isAbove(webhookBatch.statements, 0);
          assert.isAtMost(
            webhookBatch.statements,
            4,
            `POST /api/webhooks/smtp fast-ack (100 events) used ${webhookBatch.statements} SQL statements (budget <= 4)`
          );

          const webhookWorkerBatch = yield* measureDatabaseStatements(
            worker.deliverFeedback
          );

          assert.isAbove(webhookWorkerBatch.statements, 0);
          assert.isAtMost(
            webhookWorkerBatch.statements,
            16,
            `ProcessProviderFeedback worker (100 events) used ${webhookWorkerBatch.statements} SQL statements (budget <= 16)`
          );

          const sql = yield* SqlClient.SqlClient;

          const persistedWebhooks = yield* sql<{ readonly count: number }>`
            SELECT count(*)::int AS count
            FROM delivery_events
            WHERE organization_id = ${params.organizationId}
              AND campaign_id = ${campaign.id}
              AND kind = 'soft-bounced'
          `;

          assert.strictEqual(persistedWebhooks[0]?.count, 10);

          const persistedReplayKeys = yield* sql<{ readonly count: number }>`
            SELECT count(*)::int AS count
            FROM sns_messages
            WHERE organization_id = ${params.organizationId}
          `;

          assert.isAtLeast(persistedReplayKeys[0]?.count ?? 0, 100);
        })
    );
  }
);
