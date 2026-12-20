import { createHmac } from "node:crypto";

import { assert, layer } from "@effect/vitest";
import { SignedTokens, signedTokensLayer } from "@repo/core";
import {
  MailtrapOutbox,
  RECORDING_MAILTRAP_SIGNING_SECRET,
} from "@repo/core/testing";
import { SendFailed } from "@repo/domain";
import { Duration, Effect, Redacted } from "effect";
import { TestClock } from "effect/testing";

import { API_CSP, DEFAULT_REFERRER_POLICY } from "../src/security-headers.ts";
import { ownOrganization } from "./accounts.ts";
import {
  APP_URL,
  AppFetch,
  QueueWorker,
  TEST_ENCRYPTION_KEYS,
  TestApp,
} from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

interface MailtrapWebhookEventPayload {
  readonly event: string;
  readonly event_id: string;
  readonly message_id?: string;
}

const signMailtrapWebhook = (
  signingSecret: string,
  events: readonly MailtrapWebhookEventPayload[]
) => {
  const body = JSON.stringify({ events });

  const signature = createHmac("sha256", signingSecret)
    .update(body, "utf-8")
    .digest("hex");

  return { body, signature };
};

const assertWebhookSecurityHeaders = (headers: Headers) => {
  assert.strictEqual(headers.get("content-security-policy"), API_CSP);
  assert.strictEqual(headers.get("x-content-type-options"), "nosniff");
  assert.strictEqual(headers.get("x-frame-options"), "DENY");
  assert.strictEqual(headers.get("referrer-policy"), DEFAULT_REFERRER_POLICY);
  assert.deepStrictEqual(headers.getSetCookie(), []);
};

const postMailtrapWebhook = (url: string, body: string, signature?: string) =>
  Effect.gen(function* postWebhook() {
    const fetch = yield* AppFetch;

    const headers =
      signature === undefined
        ? { "content-type": "application/json" }
        : {
            "Mailtrap-Signature": signature,
            "content-type": "application/json",
          };

    const response = yield* Effect.promise(() =>
      fetch(url, {
        body,
        headers,
        method: "POST",
      })
    );

    assertWebhookSecurityHeaders(response.headers);

    return response.status;
  });

layer(TestApp, { timeout: Duration.minutes(2) })(
  "Mailtrap sending provider",
  (it) => {
    it.effect(
      "connects with 1-click auto-webhook setup, preserves sealed signing secret on token rotation, enforces CredentialsRequired on stream change, and processes HMAC-signed bounce/complaint webhooks",
      () =>
        Effect.gen(function* fullMailtrapLifecycle() {
          const owner = yield* ownOrganization;
          const { client, params } = owner;

          const outbox = yield* MailtrapOutbox;

          yield* client.organizations.updatePostalAddress({
            params,
            payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
          });

          yield* addReadySendingDomain(owner, "mt.acme.example");

          const inspected = yield* client.providerConnections.inspect({
            params,
            payload: {
              credentials: { apiToken: Redacted.make("test-tok-aaaa") },
              mailtrap: { stream: "bulk" },
              provider: "mailtrap",
            },
          });

          assert.strictEqual(inspected.provider, "mailtrap");

          if (inspected.provider === "mailtrap") {
            assert.strictEqual(inspected.stream, "bulk");
            assert.isTrue(inspected.canConfigureWebhooks);
          }

          const created = yield* client.providerConnections.create({
            params,
            payload: {
              credentials: { apiToken: Redacted.make("test-tok-bbbb") },
              from: { email: "news@mt.acme.example", name: "Acme News" },
              mailtrap: { domainId: 42, stream: "bulk" },
              name: "Mailtrap Bulk",
              provider: "mailtrap",
            },
          });

          assert.strictEqual(created.provider, "mailtrap");

          if (created.provider !== "mailtrap") {
            return;
          }

          assert.strictEqual(created.mailtrap.stream, "bulk");
          assert.strictEqual(created.mailtrap.domainId, 42);
          assert.isTrue(created.mailtrap.webhookConfigured);

          const { url: webhookUrl } =
            yield* client.providerConnections.mailtrapNotificationsUrl({
              params: { ...params, providerConnectionId: created.id },
            });

          const setups = yield* outbox.webhookSetups;

          assert.isTrue(
            setups.some(
              (setup) =>
                setup.domainId === 42 &&
                setup.stream === "bulk" &&
                setup.webhookUrl === webhookUrl
            )
          );

          const keptUpdate = yield* client.providerConnections.update({
            params: { ...params, providerConnectionId: created.id },
            payload: {
              from: { email: "news@mt.acme.example", name: "Acme Renamed" },
              mailtrap: { domainId: 42, stream: "bulk" },
              name: "Mailtrap Bulk Primary",
              provider: "mailtrap",
            },
          });

          assert.strictEqual(keptUpdate.provider, "mailtrap");

          if (keptUpdate.provider === "mailtrap") {
            assert.isTrue(keptUpdate.mailtrap.webhookConfigured);
          }

          const streamChangeWithoutToken = yield* client.providerConnections
            .update({
              params: { ...params, providerConnectionId: created.id },
              payload: {
                from: { email: "news@mt.acme.example" },
                mailtrap: { domainId: 42, stream: "transactional" },
                name: "Mailtrap Bulk Primary",
                provider: "mailtrap",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            streamChangeWithoutToken._tag,
            "CredentialsRequired"
          );

          const rotated = yield* client.providerConnections.update({
            params: { ...params, providerConnectionId: created.id },
            payload: {
              credentials: { apiToken: Redacted.make("test-tok-cccc") },
              from: { email: "news@mt.acme.example", name: "Acme Renamed" },
              mailtrap: { stream: "bulk" },
              name: "Mailtrap Bulk Primary",
              provider: "mailtrap",
            },
          });

          assert.strictEqual(rotated.provider, "mailtrap");

          if (rotated.provider === "mailtrap") {
            assert.isTrue(rotated.mailtrap.webhookConfigured);
            assert.strictEqual(rotated.mailtrap.domainId, 42);
          }

          const testSent = yield* client.providerConnections.sendTestEmail({
            params: { ...params, providerConnectionId: created.id },
            payload: { to: "check@example.com" },
          });

          assert.include(testSent.messageId, "mailtrap-bulk-");

          const list = yield* client.lists.create({
            params,
            payload: { name: "Mailtrap Audience" },
          });

          yield* client.contacts.create({
            params,
            payload: { email: "bounce-me@example.com", listIds: [list.id] },
          });

          yield* client.contacts.create({
            params,
            payload: { email: "complain-me@example.com", listIds: [list.id] },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "news@mt.acme.example" },
              html: "<p>Mailtrap campaign</p>",
              listIds: [list.id],
              providerConnectionId: created.id,
              sampleFirst: true,
              subject: "Mailtrap Launch",
            },
          });

          assert.isTrue(campaign.sampleFirst);

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });
          yield* TestClock.withLive((yield* QueueWorker).deliverAll);

          const sentEmails = yield* outbox.sent;

          const bounceSendIdx = sentEmails.findIndex(
            (entry) =>
              entry.email.subject === "Mailtrap Launch" &&
              entry.email.to === "bounce-me@example.com"
          );

          const complainSendIdx = sentEmails.findIndex(
            (entry) =>
              entry.email.subject === "Mailtrap Launch" &&
              entry.email.to === "complain-me@example.com"
          );

          assert.isAtLeast(bounceSendIdx, 0);
          assert.isAtLeast(complainSendIdx, 0);

          const bounceMsgId = `mailtrap-bulk-${bounceSendIdx + 1}`;
          const complainMsgId = `mailtrap-bulk-${complainSendIdx + 1}`;

          const wrongTokenStatus = yield* postMailtrapWebhook(
            `${APP_URL}/api/webhooks/mailtrap?token=bad.token.here`,
            "{}"
          );

          assert.strictEqual(wrongTokenStatus, 404);

          const sesToken = yield* SignedTokens.pipe(
            Effect.flatMap((tokens) =>
              tokens.sign(
                "ses-notifications",
                `${params.organizationId}.${created.id}`
              )
            ),
            Effect.provide(signedTokensLayer(TEST_ENCRYPTION_KEYS))
          );

          const crossPurposeStatus = yield* postMailtrapWebhook(
            `${APP_URL}/api/webhooks/mailtrap?token=${sesToken}`,
            "{}"
          );

          assert.strictEqual(crossPurposeStatus, 404);

          const missingSigStatus = yield* postMailtrapWebhook(
            webhookUrl,
            JSON.stringify({ events: [] })
          );

          assert.strictEqual(missingSigStatus, 403);

          const badSigned = signMailtrapWebhook("test-sign-bbbb", [
            {
              event: "bounce",
              event_id: "mt-evt-bad",
              message_id: bounceMsgId,
            },
          ]);

          const badSigStatus = yield* postMailtrapWebhook(
            webhookUrl,
            badSigned.body,
            badSigned.signature
          );

          assert.strictEqual(badSigStatus, 403);

          const batchSigned = signMailtrapWebhook(
            RECORDING_MAILTRAP_SIGNING_SECRET,
            [
              {
                event: "bounce",
                event_id: "mt-evt-hard-1",
                message_id: bounceMsgId,
              },
              {
                event: "spam_complaint",
                event_id: "mt-evt-comp-1",
                message_id: complainMsgId,
              },
              {
                event: "delivery",
                event_id: "mt-evt-deliv-1",
                message_id: bounceMsgId,
              },
            ]
          );

          const batchStatus = yield* postMailtrapWebhook(
            webhookUrl,
            batchSigned.body,
            batchSigned.signature
          );

          assert.strictEqual(batchStatus, 200);

          const replayStatus = yield* postMailtrapWebhook(
            webhookUrl,
            batchSigned.body,
            batchSigned.signature
          );

          assert.strictEqual(replayStatus, 200);

          const suppressions = yield* client.suppressions.list({
            params,
            query: {},
          });

          const byEmail = new Map(
            suppressions.suppressions.map((entry) => [
              entry.email,
              entry.reason,
            ])
          );

          assert.strictEqual(
            byEmail.get("bounce-me@example.com"),
            "hard-bounce"
          );
          assert.strictEqual(
            byEmail.get("complain-me@example.com"),
            "complaint"
          );

          const report = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(report.hardBounced, 1);
          assert.strictEqual(report.complained, 1);
        })
    );

    it.effect(
      "degrades gracefully on send-only tokens during connect, and supports manual signing secret save and automatic webhook setup",
      () =>
        Effect.gen(function* sendOnlyAndManualSecretFlow() {
          const { client, params } = yield* ownOrganization;
          const outbox = yield* MailtrapOutbox;

          yield* outbox.failNextConfigureWebhooks(
            new SendFailed({ detail: "Forbidden", reason: "auth" })
          );

          const created = yield* client.providerConnections.create({
            params,
            payload: {
              credentials: { apiToken: Redacted.make("test-tok-dddd") },
              from: { email: "receipts@sendonly.example" },
              mailtrap: { stream: "transactional" },
              name: "Mailtrap SendOnly",
              provider: "mailtrap",
            },
          });

          assert.strictEqual(created.provider, "mailtrap");

          if (created.provider !== "mailtrap") {
            return;
          }

          assert.isFalse(created.mailtrap.webhookConfigured);

          const manualSecret = "test-sign-bbbb";

          const saved =
            yield* client.providerConnections.saveMailtrapSigningSecret({
              params: { ...params, providerConnectionId: created.id },
              payload: { webhookSigningSecret: Redacted.make(manualSecret) },
            });

          assert.isTrue(saved.mailtrap.webhookConfigured);

          const { url: webhookUrl } =
            yield* client.providerConnections.mailtrapNotificationsUrl({
              params: { ...params, providerConnectionId: created.id },
            });

          const signedManual = signMailtrapWebhook(manualSecret, [
            {
              event: "delivery",
              event_id: "mt-evt-manual-ok",
            },
          ]);

          const verifiedManualStatus = yield* postMailtrapWebhook(
            webhookUrl,
            signedManual.body,
            `sha256=${signedManual.signature}`
          );

          assert.strictEqual(verifiedManualStatus, 200);

          const repaired =
            yield* client.providerConnections.configureMailtrapWebhooks({
              params: { ...params, providerConnectionId: created.id },
            });

          assert.isTrue(repaired.webhookConfigured);
          assert.isNull(repaired.reason);
        })
    );
  }
);
