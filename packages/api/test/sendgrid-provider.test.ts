import { generateKeyPairSync, sign } from "node:crypto";

import { assert, layer } from "@effect/vitest";
import { SignedTokens, signedTokensLayer } from "@repo/core";
import {
  QueueInbox,
  RECORDING_SENDGRID_WEBHOOK_ID,
  SendGridOutbox,
  SystemMailerOutbox,
} from "@repo/core/testing";
import {
  campaignAutoPausedEmailSubject,
  newContactId,
  newSubscriptionId,
  SendFailed,
  SendGridWebhookPublicKey,
} from "@repo/domain";
import { Duration, Effect, Redacted, Schema } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { API_CSP, DEFAULT_REFERRER_POLICY } from "../src/security-headers.ts";
import { ownOrganization, signUpAndSignIn, uniqueEmail } from "./accounts.ts";
import {
  APP_URL,
  AppFetch,
  QueueWorker,
  TEST_ENCRYPTION_KEYS,
  TestApp,
} from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

const assertWebhookSecurityHeaders = (headers: Headers) => {
  assert.strictEqual(headers.get("content-security-policy"), API_CSP);
  assert.strictEqual(headers.get("x-content-type-options"), "nosniff");
  assert.strictEqual(headers.get("x-frame-options"), "DENY");
  assert.strictEqual(headers.get("referrer-policy"), DEFAULT_REFERRER_POLICY);
  assert.deepStrictEqual(headers.getSetCookie(), []);
};

const postSendGridWebhook = (
  url: string,
  rawBody: Uint8Array,
  headers: {
    readonly signature?: string;
    readonly timestamp?: string;
  }
) =>
  Effect.gen(function* postWebhook() {
    const fetch = yield* AppFetch;

    const reqHeaders = new Headers({
      "content-type": "application/json",
    });

    if (headers.signature !== undefined) {
      reqHeaders.set(
        "x-twilio-email-event-webhook-signature",
        headers.signature
      );
    }

    if (headers.timestamp !== undefined) {
      reqHeaders.set(
        "x-twilio-email-event-webhook-timestamp",
        headers.timestamp
      );
    }

    const response = yield* Effect.promise(() =>
      fetch(url, {
        body: Uint8Array.from(rawBody),
        headers: reqHeaders,
        method: "POST",
      })
    );

    assertWebhookSecurityHeaders(response.headers);

    return response.status;
  });

layer(TestApp, { timeout: Duration.minutes(2) })(
  "SendGrid sending provider",
  (it) => {
    it.effect(
      "connects with 1-click ECDSA webhook setup, preserves sealed public key on API key rotation, enforces CredentialsRequired on provider switch, and processes ECDSA-signed Event Webhook batches",
      () =>
        Effect.gen(function* fullSendGridLifecycle() {
          const owner = yield* ownOrganization;
          const { client, params } = owner;
          const outbox = yield* SendGridOutbox;
          const worker = yield* QueueWorker;

          yield* client.organizations.updatePostalAddress({
            params,
            payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
          });

          yield* addReadySendingDomain(owner, "sg.acme.example");

          const inspected = yield* client.providerConnections.inspect({
            params,
            payload: {
              credentials: { apiKey: Redacted.make("test-sg-aaaa") },
              provider: "sendgrid",
            },
          });

          assert.strictEqual(inspected.provider, "sendgrid");

          if (inspected.provider === "sendgrid") {
            assert.isTrue(inspected.canSend);
            assert.isTrue(inspected.canConfigureWebhooks);
          }

          const created = yield* client.providerConnections.create({
            params,
            payload: {
              credentials: { apiKey: Redacted.make("test-sg-aaaa") },
              from: { email: "news@sg.acme.example", name: "Acme News" },
              name: "SendGrid Primary",
              provider: "sendgrid",
            },
          });

          assert.strictEqual(created.provider, "sendgrid");

          if (created.provider === "sendgrid") {
            assert.isTrue(created.sendgrid.webhookConfigured);
            assert.strictEqual(
              created.sendgrid.webhookId,
              RECORDING_SENDGRID_WEBHOOK_ID
            );
          }

          const setups = yield* outbox.webhookSetups;
          assert.isAtLeast(setups.length, 1);

          const rotated = yield* client.providerConnections.update({
            params: { ...params, providerConnectionId: created.id },
            payload: {
              credentials: { apiKey: Redacted.make("test-sg-bbbb") },
              from: { email: "news@sg.acme.example", name: "Acme News" },
              name: "SendGrid Rotated",
              provider: "sendgrid",
            },
          });

          assert.strictEqual(rotated.provider, "sendgrid");

          if (rotated.provider === "sendgrid") {
            assert.isTrue(rotated.sendgrid.webhookConfigured);
            assert.strictEqual(
              rotated.sendgrid.webhookId,
              RECORDING_SENDGRID_WEBHOOK_ID
            );
          }

          const smtpConnection = yield* client.providerConnections.create({
            params,
            payload: {
              from: { email: "relay@sg.acme.example" },
              name: "SMTP Relay",
              provider: "smtp",
              smtp: {
                host: "smtp.acme.example",
                port: 587,
                security: "starttls",
              },
            },
          });

          const switchWithoutCreds = yield* client.providerConnections
            .update({
              params: { ...params, providerConnectionId: smtpConnection.id },
              payload: {
                from: { email: "relay@sg.acme.example" },
                name: "Switched",
                provider: "sendgrid",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(switchWithoutCreds._tag, "CredentialsRequired");

          const testSent = yield* client.providerConnections.sendTestEmail({
            params: { ...params, providerConnectionId: created.id },
            payload: { to: "tester@example.com" },
          });

          assert.isTrue(testSent.messageId.startsWith("sg_msg_"));

          const list = yield* client.lists.create({
            params,
            payload: { name: "SendGrid List" },
          });

          const contactBounce = yield* client.contacts.create({
            params,
            payload: { email: "bouncer@example.com", listIds: [list.id] },
          });

          const contactSpam = yield* client.contacts.create({
            params,
            payload: { email: "complainer@example.com", listIds: [list.id] },
          });

          const contactGood = yield* client.contacts.create({
            params,
            payload: { email: "reader@example.com", listIds: [list.id] },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              from: { email: "news@sg.acme.example", name: "Acme News" },
              html: "<p>Hello SendGrid</p>",
              listIds: [list.id],
              providerConnectionId: created.id,
              sampleFirst: true,
              subject: "SendGrid Newsletter",
            },
          });

          assert.isTrue(campaign.sampleFirst);

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });

          yield* worker.deliverAll;

          const sentEmails = yield* outbox.sent;

          const byTo = new Map(
            sentEmails.map((entry, idx) => [
              entry.email.to,
              `sg_msg_${idx + 1}`,
            ])
          );

          const bounceMsgId = byTo.get(contactBounce.email) ?? "";
          const spamMsgId = byTo.get(contactSpam.email) ?? "";
          const goodMsgId = byTo.get(contactGood.email) ?? "";

          assert.isNotEmpty(bounceMsgId);
          assert.isNotEmpty(spamMsgId);
          assert.isNotEmpty(goodMsgId);

          const { url: webhookUrl } =
            yield* client.providerConnections.sendGridNotificationsUrl({
              params: { ...params, providerConnectionId: created.id },
            });

          const nowSeconds = Math.floor(Date.now() / 1000);
          const timestampHeader = String(nowSeconds);

          const batchBytes = new TextEncoder().encode(
            JSON.stringify([
              {
                event: "bounce",
                sg_event_id: "sg_ev_bounce_1",
                sg_message_id: `${bounceMsgId}.filterdrecv-100.0`,
                status: "5.1.1",
                type: "bounce",
              },
              {
                event: "spamreport",
                sg_event_id: "sg_ev_spam_1",
                sg_message_id: `${spamMsgId}.filterdrecv-100.1`,
              },
              {
                event: "delivered",
                sg_event_id: "sg_ev_delivered_1",
                sg_message_id: `${goodMsgId}.filterdrecv-100.2`,
              },
            ])
          );

          const validSig = yield* outbox.signWebhook(
            timestampHeader,
            batchBytes
          );

          const statusOk = yield* postSendGridWebhook(webhookUrl, batchBytes, {
            signature: validSig,
            timestamp: timestampHeader,
          });

          assert.strictEqual(statusOk, 200);

          const statusReplay = yield* postSendGridWebhook(
            webhookUrl,
            batchBytes,
            {
              signature: validSig,
              timestamp: timestampHeader,
            }
          );

          assert.strictEqual(statusReplay, 200);

          const suppressions = yield* client.suppressions.list({
            params,
            query: {},
          });

          const byEmail = new Map(
            suppressions.suppressions.map((item) => [item.email, item.reason])
          );

          assert.strictEqual(byEmail.get("bouncer@example.com"), "hard-bounce");
          assert.strictEqual(
            byEmail.get("complainer@example.com"),
            "complaint"
          );
          assert.isUndefined(byEmail.get("reader@example.com"));

          const badSigStatus = yield* postSendGridWebhook(
            webhookUrl,
            batchBytes,
            {
              signature: "AAAAAAAAAAAAAAAA",
              timestamp: timestampHeader,
            }
          );

          assert.strictEqual(badSigStatus, 403);

          const staleTimestamp = String(nowSeconds - 960);

          const staleSig = yield* outbox.signWebhook(
            staleTimestamp,
            batchBytes
          );

          const staleStatus = yield* postSendGridWebhook(
            webhookUrl,
            batchBytes,
            {
              signature: staleSig,
              timestamp: staleTimestamp,
            }
          );

          assert.strictEqual(staleStatus, 403);

          const oversizedBody = new Uint8Array(260 * 1024).fill(0x20);

          const tooLargeStatus = yield* postSendGridWebhook(
            webhookUrl,
            oversizedBody,
            {
              signature: validSig,
              timestamp: timestampHeader,
            }
          );

          assert.strictEqual(tooLargeStatus, 413);

          const wrongPurposeToken = yield* Effect.gen(function* signWrong() {
            const tokens = yield* SignedTokens;

            return yield* tokens.sign(
              "mailgun-notifications",
              `${params.organizationId}.${created.id}`
            );
          }).pipe(Effect.provide(signedTokensLayer(TEST_ENCRYPTION_KEYS)));

          const wrongPurposeStatus = yield* postSendGridWebhook(
            `${APP_URL}/api/webhooks/sendgrid?token=${wrongPurposeToken}`,
            batchBytes,
            { signature: validSig, timestamp: timestampHeader }
          );

          assert.strictEqual(wrongPurposeStatus, 404);

          const missingTokenStatus = yield* postSendGridWebhook(
            `${APP_URL}/api/webhooks/sendgrid`,
            batchBytes,
            { signature: validSig, timestamp: timestampHeader }
          );

          assert.strictEqual(missingTokenStatus, 404);
        })
    );

    it.effect(
      "supports narrow send-only fallback, manual PEM ECDSA public key saving, and webhook repair",
      () =>
        Effect.gen(function* manualAndRepairFlow() {
          const person = yield* signUpAndSignIn(uniqueEmail());

          const organization = yield* person.client.organizations.create({
            payload: { name: "SendGrid Manual Org" },
          });

          const { client, cookie } = person;
          const params = { organizationId: organization.id };
          const outbox = yield* SendGridOutbox;

          yield* outbox.setWebhookSetupResult({
            reason: "Single-webhook SendGrid tier limit reached.",
            webhookConfigured: false,
            webhookId: null,
            webhookPublicKey: null,
          });

          const created = yield* client.providerConnections.create({
            params,
            payload: {
              credentials: { apiKey: Redacted.make("test-sg-cccc") },
              from: { email: "news@manual.example" },
              name: "SendGrid Manual",
              provider: "sendgrid",
            },
          });

          assert.strictEqual(created.provider, "sendgrid");

          if (created.provider === "sendgrid") {
            assert.isFalse(created.sendgrid.webhookConfigured);
            assert.isNull(created.sendgrid.webhookId);
          }

          const { url: webhookUrl } =
            yield* client.providerConnections.sendGridNotificationsUrl({
              params: { ...params, providerConnectionId: created.id },
            });

          const nowSeconds = Math.floor(Date.now() / 1000);
          const timestampHeader = String(nowSeconds);
          const payloadBytes = new TextEncoder().encode("[]");

          const unconfiguredStatus = yield* postSendGridWebhook(
            webhookUrl,
            payloadBytes,
            { signature: "AAAAAAAAAAAAAAAA", timestamp: timestampHeader }
          );

          assert.strictEqual(unconfiguredStatus, 403);

          const { privateKey, publicKey } = generateKeyPairSync("ec", {
            namedCurve: "prime256v1",
          });

          const publicKeyPem = publicKey
            .export({ format: "pem", type: "spki" })
            .toString();

          const updated =
            yield* client.providerConnections.saveSendGridPublicKey({
              params: { ...params, providerConnectionId: created.id },
              payload: {
                webhookPublicKey: Schema.decodeSync(SendGridWebhookPublicKey)(
                  publicKeyPem
                ),
              },
            });

          assert.isTrue(updated.sendgrid.webhookConfigured);

          const rawPemResponse = yield* Effect.gen(function* sendRawPemKey() {
            const fetch = yield* AppFetch;

            return yield* Effect.promise(() =>
              fetch(
                `${APP_URL}/api/organizations/${params.organizationId}/provider-connections/${created.id}/sendgrid-webhooks/public-key`,
                {
                  body: JSON.stringify({ webhookPublicKey: publicKeyPem }),
                  headers: {
                    "content-type": "application/json",
                    cookie,
                    origin: APP_URL,
                  },
                  method: "PUT",
                }
              )
            );
          });

          assert.strictEqual(rawPemResponse.status, 200);

          const derSig = sign(
            "sha256",
            Buffer.concat([
              Buffer.from(timestampHeader, "utf-8"),
              payloadBytes,
            ]),
            privateKey
          ).toString("base64");

          const verifiedStatus = yield* postSendGridWebhook(
            webhookUrl,
            payloadBytes,
            { signature: derSig, timestamp: timestampHeader }
          );

          assert.strictEqual(verifiedStatus, 200);

          yield* outbox.setWebhookSetupResult({
            reason: null,
            webhookConfigured: true,
            webhookId: "sg_wh_repaired_2",
            webhookPublicKey: Redacted.make(outbox.defaultPublicKeyBase64),
          });

          const repaired =
            yield* client.providerConnections.configureSendGridWebhooks({
              params: { ...params, providerConnectionId: created.id },
            });

          assert.isTrue(repaired.webhookConfigured);
          assert.strictEqual(repaired.webhookId, "sg_wh_repaired_2");

          yield* outbox.failNextInspect(
            new SendFailed({
              detail: "SendGrid rejected that API key.",
              reason: "auth",
            })
          );

          const failedInspect = yield* client.providerConnections
            .inspect({
              params,
              payload: {
                credentials: { apiKey: Redacted.make("test-sg-bad1") },
                provider: "sendgrid",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(failedInspect._tag, "SendFailed");

          yield* TestClock.adjust(Duration.seconds(1));
        })
    );

    it.effect(
      "processes a 100-event SendGrid webhook batch atomically with exact totals, engagement, suppressions, and at-most-once auto-pause",
      () =>
        Effect.gen(function* hundredEventSendGridBatch() {
          const owner = yield* ownOrganization;
          const { client, params } = owner;
          const org = yield* client.organizations.get({ params });

          const outbox = yield* SendGridOutbox;
          const inbox = yield* QueueInbox;
          const worker = yield* QueueWorker;
          const mailerOutbox = yield* SystemMailerOutbox;
          const sql = yield* SqlClient.SqlClient;

          yield* outbox.setWebhookSetupResult({
            reason: null,
            webhookConfigured: true,
            webhookId: RECORDING_SENDGRID_WEBHOOK_ID,
            webhookPublicKey: Redacted.make(outbox.defaultPublicKeyBase64),
          });

          const domain = "sgbatch.example";

          yield* client.organizations.updatePostalAddress({
            params,
            payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
          });

          yield* addReadySendingDomain(owner, domain);

          const connection = yield* client.providerConnections.create({
            params,
            payload: {
              credentials: { apiKey: Redacted.make("test-sg-batch100") },
              from: { email: `news@${domain}` },
              name: "SendGrid Batch 100",
              provider: "sendgrid",
            },
          });

          const list = yield* client.lists.create({
            params,
            payload: { name: "SendGrid 100 Batch List" },
          });

          const seededIds = yield* Effect.forEach(
            Array.from({ length: 150 }, (_, idx) => idx),
            (idx) =>
              Effect.gen(function* makeIds() {
                const contactId = yield* newContactId;
                const subscriptionId = yield* newSubscriptionId;

                return {
                  contactId,
                  email: `sgbatch-${idx}@example.test`,
                  subscriptionId,
                };
              })
          ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

          for (const row of seededIds) {
            yield* sql`
              insert into contacts (id, organization_id, email)
              values (${row.contactId}, ${params.organizationId}, ${row.email})
            `;
            yield* sql`
              insert into subscriptions (id, organization_id, list_id, contact_id, status, consent_source, consented_at)
              values (${row.subscriptionId}, ${params.organizationId}, ${list.id}, ${row.contactId}, 'subscribed', 'api', now())
            `;
          }

          const subject = "SendGrid 100-Event Batch Campaign";

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: `news@${domain}` },
              html: "<p>Hello batch</p>",
              listIds: [list.id],
              providerConnectionId: connection.id,
              sampleFirst: false,
              subject,
            },
          });

          const sentBefore = (yield* outbox.sent).length;

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });

          const queuedJobs = yield* inbox.takeAll;

          assert.isAtLeast(queuedJobs.length, 2);

          if (queuedJobs[0] !== undefined) {
            yield* TestClock.withLive(worker.deliver(queuedJobs[0]));
          }

          const sentEmails = (yield* outbox.sent).slice(sentBefore);

          assert.strictEqual(sentEmails.length, 100);

          const sentRows = yield* sql<{
            readonly contact_id: string;
            readonly email: string;
            readonly provider_message_id: string;
          }>`
            select contact_id, email, provider_message_id
            from campaign_recipients
            where organization_id = ${params.organizationId}
              and campaign_id = ${campaign.id}
              and provider_message_id is not null
            order by email asc
          `;

          assert.strictEqual(sentRows.length, 100);

          const { url: webhookUrl } =
            yield* client.providerConnections.sendGridNotificationsUrl({
              params: { ...params, providerConnectionId: connection.id },
            });

          const events = sentRows.map((row, idx) => {
            if (idx < 6) {
              return {
                event: "bounce",
                sg_event_id: `sg_batch100_hard_${idx}`,
                sg_message_id: `${row.provider_message_id}.filter.0`,
                status: "5.1.1",
                type: "bounce",
              };
            }

            if (idx < 10) {
              return {
                event: "spamreport",
                sg_event_id: `sg_batch100_spam_${idx}`,
                sg_message_id: `${row.provider_message_id}.filter.0`,
              };
            }

            if (idx < 20) {
              return {
                event: "bounce",
                sg_event_id: `sg_batch100_soft_${idx}`,
                sg_message_id: `${row.provider_message_id}.filter.0`,
                status: "4.2.2",
                type: "blocked",
              };
            }

            return {
              event: "delivered",
              sg_event_id: `sg_batch100_del_${idx}`,
              sg_message_id: `${row.provider_message_id}.filter.0`,
            };
          });

          assert.strictEqual(events.length, 100);

          const alertsBefore = (yield* mailerOutbox.sent).length;
          const timestampHeader = String(Math.floor(Date.now() / 1000));
          const payloadBytes = new TextEncoder().encode(JSON.stringify(events));

          const signature = yield* outbox.signWebhook(
            timestampHeader,
            payloadBytes
          );

          const status = yield* postSendGridWebhook(webhookUrl, payloadBytes, {
            signature,
            timestamp: timestampHeader,
          });

          assert.strictEqual(status, 200);

          const replayStatus = yield* postSendGridWebhook(
            webhookUrl,
            payloadBytes,
            {
              signature,
              timestamp: timestampHeader,
            }
          );

          assert.strictEqual(replayStatus, 200);

          const report = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(report.hardBounced, 6);
          assert.strictEqual(report.softBounced, 10);
          assert.strictEqual(report.bounced, 16);
          assert.strictEqual(report.complained, 4);

          const paused = yield* client.campaigns.get({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(paused.status, "paused");
          assert.strictEqual(paused.pauseReason, "complaint-rate");

          const alerts = (yield* mailerOutbox.sent)
            .slice(alertsBefore)
            .filter(
              (email) =>
                email.subject === campaignAutoPausedEmailSubject(org.name) &&
                email.text.includes(subject)
            );

          assert.strictEqual(alerts.length, 1);

          const [eventCounts] = yield* sql<{ readonly count: number }>`
            select count(*)::int as count
            from delivery_events
            where organization_id = ${params.organizationId}
              and campaign_id = ${campaign.id}
              and kind in ('bounced', 'soft-bounced', 'complained')
          `;

          assert.strictEqual(eventCounts?.count, 20);

          const [engagementCounts] = yield* sql<{
            readonly bounced: number;
            readonly complained: number;
          }>`
            select
              coalesce(sum(bounced_count), 0)::int as bounced,
              coalesce(sum(complained_count), 0)::int as complained
            from contact_engagement
            where organization_id = ${params.organizationId}
          `;

          assert.strictEqual(engagementCounts?.bounced, 16);
          assert.strictEqual(engagementCounts?.complained, 4);

          const [suppressionCounts] = yield* sql<{ readonly count: number }>`
            select count(*)::int as count
            from suppressions
            where organization_id = ${params.organizationId}
          `;

          assert.strictEqual(suppressionCounts?.count, 10);
        })
    );
  }
);
