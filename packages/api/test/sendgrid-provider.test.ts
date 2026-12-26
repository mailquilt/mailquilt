import { generateKeyPairSync, sign } from "node:crypto";

import { assert, layer } from "@effect/vitest";
import { SignedTokens, signedTokensLayer } from "@repo/core";
import {
  RECORDING_SENDGRID_WEBHOOK_ID,
  SendGridOutbox,
} from "@repo/core/testing";
import { SendFailed, SendGridWebhookPublicKey } from "@repo/domain";
import { Duration, Effect, Redacted, Schema } from "effect";
import { TestClock } from "effect/testing";

import { ownOrganization, signUpAndSignIn, uniqueEmail } from "./accounts.ts";
import { assertWebhookSecurityHeaders } from "./delivery-helpers.ts";
import {
  APP_URL,
  AppFetch,
  QueueWorker,
  TEST_ENCRYPTION_KEYS,
  TestApp,
} from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

const postSendGridWebhook = (
  url: string,
  rawBody: Uint8Array,
  headers: {
    readonly deliver?: boolean;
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

    if (response.status === 200 && headers.deliver !== false) {
      yield* (yield* QueueWorker).deliverFeedback;
    }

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

          const contactDropped = yield* client.contacts.create({
            params,
            payload: { email: "dropped@example.com", listIds: [list.id] },
          });

          const contactDeferred = yield* client.contacts.create({
            params,
            payload: { email: "deferred@example.com", listIds: [list.id] },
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
          const droppedMsgId = byTo.get(contactDropped.email) ?? "";
          const deferredMsgId = byTo.get(contactDeferred.email) ?? "";

          assert.isNotEmpty(bounceMsgId);
          assert.isNotEmpty(spamMsgId);
          assert.isNotEmpty(goodMsgId);
          assert.isNotEmpty(droppedMsgId);
          assert.isNotEmpty(deferredMsgId);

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
              {
                event: "dropped",
                reason: "Invalid",
                sg_event_id: "sg_ev_dropped_1",
                sg_message_id: `${droppedMsgId}.filterdrecv-100.3`,
              },
              {
                event: "deferred",
                sg_event_id: "sg_ev_deferred_1",
                sg_message_id: `${deferredMsgId}.filterdrecv-100.4`,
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
          assert.strictEqual(byEmail.get("dropped@example.com"), "hard-bounce");
          assert.strictEqual(
            byEmail.get("complainer@example.com"),
            "complaint"
          );
          assert.isUndefined(byEmail.get("reader@example.com"));
          assert.isUndefined(byEmail.get("deferred@example.com"));

          const report = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(report.hardBounced, 2);
          assert.strictEqual(report.softBounced, 0);
          assert.strictEqual(report.complained, 1);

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
  }
);
