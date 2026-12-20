import { createHmac } from "node:crypto";

import { assert, layer } from "@effect/vitest";
import { SignedTokens, signedTokensLayer } from "@repo/core";
import {
  MailgunOutbox,
  RECORDING_MAILGUN_SIGNING_KEY,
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

interface MailgunWebhookEventData {
  readonly event: string;
  readonly id: string;
  readonly message?: {
    readonly headers?: {
      readonly "message-id"?: string;
    };
  };
  readonly severity?: string;
}

const signMailgunWebhookBody = (
  signingKey: string,
  timestampSeconds: number,
  token: string,
  eventData: MailgunWebhookEventData
) => {
  const sig = createHmac("sha256", signingKey)
    .update(`${timestampSeconds}${token}`)
    .digest("hex");

  return JSON.stringify({
    "event-data": eventData,
    signature: {
      signature: sig,
      timestamp: String(timestampSeconds),
      token,
    },
  });
};

const assertWebhookSecurityHeaders = (headers: Headers) => {
  assert.strictEqual(headers.get("content-security-policy"), API_CSP);
  assert.strictEqual(headers.get("x-content-type-options"), "nosniff");
  assert.strictEqual(headers.get("x-frame-options"), "DENY");
  assert.strictEqual(headers.get("referrer-policy"), DEFAULT_REFERRER_POLICY);
  assert.deepStrictEqual(headers.getSetCookie(), []);
};

const postMailgunWebhook = (url: string, body: string) =>
  Effect.gen(function* postWebhook() {
    const fetch = yield* AppFetch;

    const response = yield* Effect.promise(() =>
      fetch(url, {
        body,
        headers: { "content-type": "application/json" },
        method: "POST",
      })
    );

    assertWebhookSecurityHeaders(response.headers);

    return response.status;
  });

layer(TestApp, { timeout: Duration.minutes(2) })(
  "Mailgun sending provider",
  (it) => {
    it.effect(
      "connects with 1-click auto-webhook setup, preserves sealed signing key on API key rotation, enforces CredentialsRequired on domain/region change, and processes HMAC-signed bounce/complaint webhooks",
      () =>
        Effect.gen(function* fullMailgunLifecycle() {
          const owner = yield* ownOrganization;
          const { client, params } = owner;

          const outbox = yield* MailgunOutbox;

          yield* client.organizations.updatePostalAddress({
            params,
            payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
          });

          yield* addReadySendingDomain(owner, "mg.acme.example");

          const inspected = yield* client.providerConnections.inspect({
            params,
            payload: {
              credentials: { apiKey: Redacted.make("test-key-aaaa") },
              mailgun: { domain: "mg.acme.example", region: "eu" },
              provider: "mailgun",
            },
          });

          assert.strictEqual(inspected.provider, "mailgun");

          if (inspected.provider === "mailgun") {
            assert.strictEqual(inspected.region, "eu");
            assert.isTrue(inspected.canConfigureWebhooks);
          }

          const created = yield* client.providerConnections.create({
            params,
            payload: {
              credentials: { apiKey: Redacted.make("test-key-bbbb") },
              from: { email: "news@mg.acme.example", name: "Acme News" },
              mailgun: { domain: "mg.acme.example", region: "eu" },
              name: "Mailgun EU",
              provider: "mailgun",
            },
          });

          assert.strictEqual(created.provider, "mailgun");

          if (created.provider !== "mailgun") {
            return;
          }

          assert.strictEqual(created.mailgun.region, "eu");
          assert.strictEqual(created.mailgun.domain, "mg.acme.example");
          assert.isTrue(created.mailgun.webhookConfigured);

          const { url: webhookUrl } =
            yield* client.providerConnections.mailgunNotificationsUrl({
              params: { ...params, providerConnectionId: created.id },
            });

          const setups = yield* outbox.webhookSetups;

          assert.isTrue(
            setups.some(
              (setup) =>
                setup.domain === "mg.acme.example" &&
                setup.region === "eu" &&
                setup.webhookUrl === webhookUrl
            )
          );

          const keptUpdate = yield* client.providerConnections.update({
            params: { ...params, providerConnectionId: created.id },
            payload: {
              from: { email: "news@mg.acme.example", name: "Acme Renamed" },
              mailgun: { domain: "mg.acme.example", region: "eu" },
              name: "Mailgun EU Primary",
              provider: "mailgun",
            },
          });

          assert.strictEqual(keptUpdate.provider, "mailgun");

          if (keptUpdate.provider === "mailgun") {
            assert.isTrue(keptUpdate.mailgun.webhookConfigured);
          }

          const domainChangeWithoutKey = yield* client.providerConnections
            .update({
              params: { ...params, providerConnectionId: created.id },
              payload: {
                from: { email: "news@other.acme.example" },
                mailgun: { domain: "other.acme.example", region: "eu" },
                name: "Mailgun EU Primary",
                provider: "mailgun",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            domainChangeWithoutKey._tag,
            "CredentialsRequired"
          );

          const regionChangeWithoutKey = yield* client.providerConnections
            .update({
              params: { ...params, providerConnectionId: created.id },
              payload: {
                from: { email: "news@mg.acme.example" },
                mailgun: { domain: "mg.acme.example", region: "us" },
                name: "Mailgun EU Primary",
                provider: "mailgun",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            regionChangeWithoutKey._tag,
            "CredentialsRequired"
          );

          const rotated = yield* client.providerConnections.update({
            params: { ...params, providerConnectionId: created.id },
            payload: {
              credentials: { apiKey: Redacted.make("test-key-cccc") },
              from: { email: "news@mg.acme.example", name: "Acme Renamed" },
              mailgun: { domain: "mg.acme.example", region: "eu" },
              name: "Mailgun EU Primary",
              provider: "mailgun",
            },
          });

          assert.strictEqual(rotated.provider, "mailgun");

          if (rotated.provider === "mailgun") {
            assert.isTrue(rotated.mailgun.webhookConfigured);
          }

          const testSent = yield* client.providerConnections.sendTestEmail({
            params: { ...params, providerConnectionId: created.id },
            payload: { to: "check@example.com" },
          });

          assert.include(testSent.messageId, "@mg.acme.example");

          const list = yield* client.lists.create({
            params,
            payload: { name: "Mailgun Audience" },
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
              from: { email: "news@mg.acme.example" },
              html: "<p>Mailgun campaign</p>",
              listIds: [list.id],
              providerConnectionId: created.id,
              sampleFirst: true,
              subject: "Mailgun Launch",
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
              entry.email.subject === "Mailgun Launch" &&
              entry.email.to === "bounce-me@example.com"
          );

          const complainSendIdx = sentEmails.findIndex(
            (entry) =>
              entry.email.subject === "Mailgun Launch" &&
              entry.email.to === "complain-me@example.com"
          );

          assert.isAtLeast(bounceSendIdx, 0);
          assert.isAtLeast(complainSendIdx, 0);

          const bounceMsgId = `mailgun-${bounceSendIdx + 1}@mg.acme.example`;
          const complainMsgId = `mailgun-${complainSendIdx + 1}@mg.acme.example`;

          const nowSec = Math.floor(Date.now() / 1000);

          const staleTimestampStatus = yield* postMailgunWebhook(
            webhookUrl,
            signMailgunWebhookBody(
              RECORDING_MAILGUN_SIGNING_KEY,
              nowSec - 1000,
              "tok-stale",
              {
                event: "failed",
                id: "mg-evt-stale",
                message: { headers: { "message-id": `<${bounceMsgId}>` } },
                severity: "permanent",
              }
            )
          );

          assert.strictEqual(staleTimestampStatus, 403);

          const wrongTokenStatus = yield* postMailgunWebhook(
            `${APP_URL}/api/webhooks/mailgun?token=bad.token.here`,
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

          const crossPurposeStatus = yield* postMailgunWebhook(
            `${APP_URL}/api/webhooks/mailgun?token=${sesToken}`,
            "{}"
          );

          assert.strictEqual(crossPurposeStatus, 404);

          const badSigStatus = yield* postMailgunWebhook(
            webhookUrl,
            signMailgunWebhookBody("wrong-key", nowSec, "tok-bad", {
              event: "failed",
              id: "mg-evt-bad",
              message: { headers: { "message-id": `<${bounceMsgId}>` } },
              severity: "permanent",
            })
          );

          assert.strictEqual(badSigStatus, 403);

          const hardBounceBody = signMailgunWebhookBody(
            RECORDING_MAILGUN_SIGNING_KEY,
            nowSec,
            "tok-hard-1",
            {
              event: "failed",
              id: "mg-evt-hard-1",
              message: { headers: { "message-id": `<${bounceMsgId}>` } },
              severity: "permanent",
            }
          );

          const hardBounceStatus = yield* postMailgunWebhook(
            webhookUrl,
            hardBounceBody
          );

          assert.strictEqual(hardBounceStatus, 200);

          const duplicateStatus = yield* postMailgunWebhook(
            webhookUrl,
            hardBounceBody
          );

          assert.strictEqual(duplicateStatus, 200);

          const complaintStatus = yield* postMailgunWebhook(
            webhookUrl,
            signMailgunWebhookBody(
              RECORDING_MAILGUN_SIGNING_KEY,
              nowSec,
              "tok-comp-1",
              {
                event: "complained",
                id: "mg-evt-comp-1",
                message: { headers: { "message-id": `<${complainMsgId}>` } },
              }
            )
          );

          assert.strictEqual(complaintStatus, 200);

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
      "degrades gracefully on send-only keys during connect, and supports manual signing key save and automatic repair",
      () =>
        Effect.gen(function* sendOnlyAndManualKeyFlow() {
          const { client, params } = yield* ownOrganization;
          const outbox = yield* MailgunOutbox;

          yield* outbox.failNextConfigureWebhooks(
            new SendFailed({ detail: "Forbidden", reason: "auth" })
          );

          const created = yield* client.providerConnections.create({
            params,
            payload: {
              credentials: { apiKey: Redacted.make("test-key-dddd") },
              from: { email: "news@sendonly.example" },
              mailgun: { domain: "sendonly.example", region: "us" },
              name: "Mailgun SendOnly",
              provider: "mailgun",
            },
          });

          assert.strictEqual(created.provider, "mailgun");

          if (created.provider !== "mailgun") {
            return;
          }

          assert.isFalse(created.mailgun.webhookConfigured);

          const manualKey = "test-sign-bbbb";

          const saved = yield* client.providerConnections.saveMailgunSigningKey(
            {
              params: { ...params, providerConnectionId: created.id },
              payload: { httpSigningKey: Redacted.make(manualKey) },
            }
          );

          assert.isTrue(saved.mailgun.webhookConfigured);

          const { url: webhookUrl } =
            yield* client.providerConnections.mailgunNotificationsUrl({
              params: { ...params, providerConnectionId: created.id },
            });

          const nowSec = Math.floor(Date.now() / 1000);

          const verifiedManualStatus = yield* postMailgunWebhook(
            webhookUrl,
            signMailgunWebhookBody(manualKey, nowSec, "tok-manual", {
              event: "delivered",
              id: "evt-manual-ok",
            })
          );

          assert.strictEqual(verifiedManualStatus, 200);

          const repaired =
            yield* client.providerConnections.configureMailgunWebhooks({
              params: { ...params, providerConnectionId: created.id },
            });

          assert.isTrue(repaired.webhookConfigured);
          assert.isNull(repaired.reason);
        })
    );
  }
);
