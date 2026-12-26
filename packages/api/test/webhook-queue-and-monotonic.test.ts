import { createHmac } from "node:crypto";

import { assert, layer } from "@effect/vitest";
import {
  SMTP_FEEDBACK_HEADER,
  SMTP_WEBHOOK_SIGNATURE_HEADER,
  SMTP_WEBHOOK_TIMESTAMP_HEADER,
} from "@repo/core";
import {
  MailgunOutbox,
  PostmarkOutbox,
  QueueInbox,
  RECORDING_MAILGUN_SIGNING_KEY,
  SendGridOutbox,
  SesOutbox,
  SmtpOutbox,
} from "@repo/core/testing";
import { sesBounce, sesComplaint } from "@repo/providers/testing";
import { Duration, Effect, Redacted, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { ownOrganization } from "./accounts.ts";
import { newList } from "./campaign-emails.ts";
import {
  assertWebhookSecurityHeaders,
  suppressionReasonFor,
} from "./delivery-helpers.ts";
import { AppFetch, QueueWorker, TestApp } from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";
import { notification, postSignedSns, sesSetup } from "./sns-helpers.ts";

const SMTP_SECRET = "test-fast-ack-secret-1234";

const decodeWebhookError = Schema.decodeUnknownSync(
  Schema.Struct({
    error: Schema.String,
    message: Schema.String,
  })
);

layer(TestApp, { timeout: Duration.minutes(2) })(
  "Fast-ack provider webhooks, Postmark Content-Encoding rejection, and monotonic feedback",
  (it) => {
    it.effect(
      "returns 200 OK immediately after signature verification across SES, Postmark, Mailgun, SendGrid, and SMTP webhooks before persisting feedback asynchronously",
      () =>
        Effect.gen(function* fastAckAllProviders() {
          const fetchApp = yield* AppFetch;
          const worker = yield* QueueWorker;

          const sesOwner = yield* sesSetup;

          yield* sesOwner.client.contacts.create({
            params: sesOwner.params,
            payload: {
              email: "fastack-ses@example.com",
              listIds: [sesOwner.listId],
            },
          });

          const sesCampaign = yield* sesOwner.client.campaigns.create({
            params: sesOwner.params,
            payload: {
              excludedListIds: [],
              from: { email: "news@acme.example" },
              html: "<p>Fast ack SES</p>",
              listIds: [sesOwner.listId],
              providerConnectionId: sesOwner.connectionId,
              subject: "Fast ack SES",
            },
          });

          yield* sesOwner.client.campaigns.send({
            params: { ...sesOwner.params, campaignId: sesCampaign.id },
          });
          yield* TestClock.withLive(worker.deliverAll);

          const sesSent = yield* (yield* SesOutbox).sent;

          const sesIdx = sesSent.findIndex(
            (entry) => entry.email.to === "fastack-ses@example.com"
          );

          assert.isAtLeast(sesIdx, 0);
          const sesMsgId = `ses-${sesIdx + 1}`;

          const sesStatus = yield* postSignedSns(
            sesOwner.url,
            notification(sesBounce(sesMsgId, "Permanent")),
            { deliver: false }
          );

          assert.strictEqual(sesStatus, 200);
          assert.isNull(
            yield* suppressionReasonFor(
              sesOwner.params.organizationId,
              "fastack-ses@example.com"
            )
          );

          const handledSes = yield* worker.deliverFeedback;

          assert.strictEqual(handledSes.length, 1);

          assert.strictEqual(
            yield* suppressionReasonFor(
              sesOwner.params.organizationId,
              "fastack-ses@example.com"
            ),
            "hard-bounce"
          );

          const owner = yield* ownOrganization;
          const { client, params } = owner;

          yield* client.organizations.updatePostalAddress({
            params,
            payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
          });
          yield* addReadySendingDomain(owner, "fastack.acme.example");
          const list = yield* newList(owner, "Fast Ack");

          const sendOne = (
            providerConnectionId: typeof sesOwner.connectionId,
            email: string,
            subject: string
          ) =>
            Effect.gen(function* sendSingle() {
              yield* client.contacts.create({
                params,
                payload: { email, listIds: [list.id] },
              });

              const campaign = yield* client.campaigns.create({
                params,
                payload: {
                  excludedListIds: [],
                  from: { email: "news@fastack.acme.example" },
                  html: "<p>Fast ack</p>",
                  listIds: [list.id],
                  providerConnectionId,
                  subject,
                },
              });

              yield* client.campaigns.send({
                params: { ...params, campaignId: campaign.id },
              });
              yield* TestClock.withLive(worker.deliverAll);
            });

          const pmConn = yield* client.providerConnections.create({
            params,
            payload: {
              credentials: { serverToken: Redacted.make("test-pm-fastack") },
              from: { email: "news@fastack.acme.example" },
              name: "Postmark FastAck",
              postmark: {
                messageStream: "broadcast",
                streamType: "broadcast",
              },
              provider: "postmark",
            },
          });

          const { url: pmUrl } =
            yield* client.providerConnections.postmarkNotificationsUrl({
              params: { ...params, providerConnectionId: pmConn.id },
            });

          const pmSetup = (yield* (yield* PostmarkOutbox).webhookSetups).find(
            (entry) => entry.webhookUrl === pmUrl
          );

          const pmSecret = Redacted.value(
            pmSetup?.webhookSecret ?? Redacted.make("")
          );

          yield* sendOne(pmConn.id, "fastack-pm@example.com", "PM FastAck");
          const pmSent = yield* (yield* PostmarkOutbox).sent;

          const pmIdx = pmSent.findIndex(
            (entry) => entry.email.to === "fastack-pm@example.com"
          );

          const pmMsgId = `postmark-msg-${pmIdx + 1}`;

          const pmResp = yield* Effect.promise(() =>
            fetchApp(pmUrl, {
              body: JSON.stringify({
                ID: 777_001,
                MessageID: pmMsgId,
                RecordType: "Bounce",
                Type: "HardBounce",
                TypeCode: 1,
              }),
              headers: {
                "X-Mailquilt-Webhook-Secret": pmSecret,
                "content-type": "application/json",
              },
              method: "POST",
            })
          );

          assert.strictEqual(pmResp.status, 200);
          assertWebhookSecurityHeaders(pmResp.headers);
          assert.isNull(
            yield* suppressionReasonFor(
              params.organizationId,
              "fastack-pm@example.com"
            )
          );
          assert.strictEqual((yield* worker.deliverFeedback).length, 1);
          assert.strictEqual(
            yield* suppressionReasonFor(
              params.organizationId,
              "fastack-pm@example.com"
            ),
            "hard-bounce"
          );

          const mgConn = yield* client.providerConnections.create({
            params,
            payload: {
              credentials: { apiKey: Redacted.make("test-mg-fastack") },
              from: { email: "news@fastack.acme.example" },
              mailgun: { domain: "fastack.acme.example", region: "eu" },
              name: "Mailgun FastAck",
              provider: "mailgun",
            },
          });

          const { url: mgUrl } =
            yield* client.providerConnections.mailgunNotificationsUrl({
              params: { ...params, providerConnectionId: mgConn.id },
            });

          yield* sendOne(mgConn.id, "fastack-mg@example.com", "MG FastAck");
          const mgSent = yield* (yield* MailgunOutbox).sent;

          const mgIdx = mgSent.findIndex(
            (entry) => entry.email.to === "fastack-mg@example.com"
          );

          const mgMsgId = `mailgun-${mgIdx + 1}@fastack.acme.example`;
          const mgTs = String(Math.floor(Date.now() / 1000));
          const mgToken = "tok-fastack-mg";

          const mgSig = createHmac("sha256", RECORDING_MAILGUN_SIGNING_KEY)
            .update(`${mgTs}${mgToken}`)
            .digest("hex");

          const mgResp = yield* Effect.promise(() =>
            fetchApp(mgUrl, {
              body: JSON.stringify({
                "event-data": {
                  event: "failed",
                  id: "mg-fastack-1",
                  message: { headers: { "message-id": `<${mgMsgId}>` } },
                  severity: "permanent",
                },
                signature: {
                  signature: mgSig,
                  timestamp: mgTs,
                  token: mgToken,
                },
              }),
              headers: { "content-type": "application/json" },
              method: "POST",
            })
          );

          assert.strictEqual(mgResp.status, 200);
          assert.isNull(
            yield* suppressionReasonFor(
              params.organizationId,
              "fastack-mg@example.com"
            )
          );
          assert.strictEqual((yield* worker.deliverFeedback).length, 1);
          assert.strictEqual(
            yield* suppressionReasonFor(
              params.organizationId,
              "fastack-mg@example.com"
            ),
            "hard-bounce"
          );

          const sgConn = yield* client.providerConnections.create({
            params,
            payload: {
              credentials: { apiKey: Redacted.make("test-sg-fastack") },
              from: { email: "news@fastack.acme.example" },
              name: "SendGrid FastAck",
              provider: "sendgrid",
            },
          });

          const { url: sgUrl } =
            yield* client.providerConnections.sendGridNotificationsUrl({
              params: { ...params, providerConnectionId: sgConn.id },
            });

          yield* sendOne(sgConn.id, "fastack-sg@example.com", "SG FastAck");
          const sgOutbox = yield* SendGridOutbox;
          const sgSent = yield* sgOutbox.sent;

          const sgIdx = sgSent.findIndex(
            (entry) => entry.email.to === "fastack-sg@example.com"
          );

          const sgMsgId = `sg_msg_${sgIdx + 1}`;
          const sgTs = String(Math.floor(Date.now() / 1000));

          const sgPayload = new TextEncoder().encode(
            JSON.stringify([
              {
                event: "bounce",
                sg_event_id: "sg-fastack-1",
                sg_message_id: `${sgMsgId}.filterdrecv.0`,
                status: "5.1.1",
                type: "bounce",
              },
            ])
          );

          const sgSig = yield* sgOutbox.signWebhook(sgTs, sgPayload);

          const sgResp = yield* Effect.promise(() =>
            fetchApp(sgUrl, {
              body: Uint8Array.from(sgPayload),
              headers: {
                "content-type": "application/json",
                "x-twilio-email-event-webhook-signature": sgSig,
                "x-twilio-email-event-webhook-timestamp": sgTs,
              },
              method: "POST",
            })
          );

          assert.strictEqual(sgResp.status, 200);
          assert.isNull(
            yield* suppressionReasonFor(
              params.organizationId,
              "fastack-sg@example.com"
            )
          );
          assert.strictEqual((yield* worker.deliverFeedback).length, 1);
          assert.strictEqual(
            yield* suppressionReasonFor(
              params.organizationId,
              "fastack-sg@example.com"
            ),
            "hard-bounce"
          );

          const smtpConn = yield* client.providerConnections.create({
            params,
            payload: {
              from: { email: "news@fastack.acme.example" },
              name: "SMTP FastAck",
              provider: "smtp",
              smtp: {
                host: "smtp.fastack.acme.example",
                port: 587,
                security: "starttls",
              },
            },
          });

          yield* client.providerConnections.saveSmtpWebhookSecret({
            params: { ...params, providerConnectionId: smtpConn.id },
            payload: { signingSecret: Redacted.make(SMTP_SECRET) },
          });

          const { url: smtpUrl } =
            yield* client.providerConnections.smtpNotificationsUrl({
              params: { ...params, providerConnectionId: smtpConn.id },
            });

          yield* sendOne(
            smtpConn.id,
            "fastack-smtp@example.com",
            "SMTP FastAck"
          );
          const smtpSent = yield* (yield* SmtpOutbox).sent;

          const smtpEntry = smtpSent.find(
            (entry) => entry.email.to === "fastack-smtp@example.com"
          );

          const smtpToken = smtpEntry?.email.headers?.[SMTP_FEEDBACK_HEADER];

          assert.isDefined(smtpToken);

          const smtpBody = JSON.stringify({
            eventId: "smtp-fastack-1",
            feedbackToken: smtpToken,
            kind: "hard-bounce",
            recipient: "fastack-smtp@example.com",
          });

          const smtpTs = String(Math.floor(Date.now() / 1000));

          const smtpSig = createHmac("sha256", SMTP_SECRET)
            .update(`${smtpTs}.${smtpBody}`)
            .digest("hex");

          const smtpResp = yield* Effect.promise(() =>
            fetchApp(smtpUrl, {
              body: smtpBody,
              headers: {
                "content-type": "application/json",
                [SMTP_WEBHOOK_SIGNATURE_HEADER]: `v1=${smtpSig}`,
                [SMTP_WEBHOOK_TIMESTAMP_HEADER]: smtpTs,
              },
              method: "POST",
            })
          );

          assert.strictEqual(smtpResp.status, 200);
          assert.isNull(
            yield* suppressionReasonFor(
              params.organizationId,
              "fastack-smtp@example.com"
            )
          );
          assert.strictEqual((yield* worker.deliverFeedback).length, 1);
          assert.strictEqual(
            yield* suppressionReasonFor(
              params.organizationId,
              "fastack-smtp@example.com"
            ),
            "hard-bounce"
          );
        })
    );

    it.effect(
      "rejects Postmark webhooks with non-identity Content-Encoding using 415 Unsupported Media Type before parsing body, while accepting identity",
      () =>
        Effect.gen(function* rejectsCompressedPostmark() {
          const owner = yield* ownOrganization;
          const { client, params } = owner;
          const fetchApp = yield* AppFetch;
          const inbox = yield* QueueInbox;

          const created = yield* client.providerConnections.create({
            params,
            payload: {
              credentials: { serverToken: Redacted.make("test-pm-ce-token") },
              from: { email: "news@ce.acme.example" },
              name: "Postmark CE",
              postmark: {
                messageStream: "broadcast",
                streamType: "broadcast",
              },
              provider: "postmark",
            },
          });

          const { url: webhookUrl } =
            yield* client.providerConnections.postmarkNotificationsUrl({
              params: { ...params, providerConnectionId: created.id },
            });

          const setup = (yield* (yield* PostmarkOutbox).webhookSetups).find(
            (entry) => entry.webhookUrl === webhookUrl
          );

          const secret = Redacted.value(
            setup?.webhookSecret ?? Redacted.make("")
          );

          yield* inbox.takeAll;

          for (const encoding of [
            "gzip",
            "deflate",
            "br",
            "zstd",
            "gzip, br",
          ]) {
            const response = yield* Effect.promise(() =>
              fetchApp(webhookUrl, {
                body: new Uint8Array([0x1f, 0x8b, 0x08, 0x00]),
                headers: {
                  "X-Mailquilt-Webhook-Secret": secret,
                  "content-encoding": encoding,
                  "content-type": "application/json",
                },
                method: "POST",
              })
            );

            assert.strictEqual(
              response.status,
              415,
              `Expected 415 for Content-Encoding: ${encoding}`
            );
            assertWebhookSecurityHeaders(response.headers);

            const payload = decodeWebhookError(
              yield* Effect.promise(() => response.json())
            );

            assert.strictEqual(payload.error, "UnsupportedMediaType");
            assert.isAbove(payload.message.length, 0);
          }

          assert.strictEqual((yield* inbox.takeAll).length, 0);

          const identityResp = yield* Effect.promise(() =>
            fetchApp(webhookUrl, {
              body: JSON.stringify({
                ID: 888_001,
                MessageID: "pm-identity-ok",
                RecordType: "Delivery",
              }),
              headers: {
                "X-Mailquilt-Webhook-Secret": secret,
                "content-encoding": "identity",
                "content-type": "application/json",
              },
              method: "POST",
            })
          );

          assert.strictEqual(identityResp.status, 200);
          assertWebhookSecurityHeaders(identityResp.headers);
        })
    );

    it.effect(
      "enforces monotonic delivery-state transitions on out-of-order and duplicate webhook replays without regressing state or double-counting metrics",
      () =>
        Effect.gen(function* enforcesMonotonicTransitions() {
          const owner = yield* sesSetup;
          const { client, params } = owner;
          const worker = yield* QueueWorker;
          const sql = yield* SqlClient.SqlClient;

          const recipients = [
            "mono-hard-then-soft@example.com",
            "mono-complaint-then-bounces@example.com",
            "mono-upgrade@example.com",
          ];

          for (const email of recipients) {
            yield* client.contacts.create({
              params,
              payload: { email, listIds: [owner.listId] },
            });
          }

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "news@acme.example" },
              html: "<p>Monotonic test</p>",
              listIds: [owner.listId],
              providerConnectionId: owner.connectionId,
              subject: "Monotonic Delivery Test",
            },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });
          yield* TestClock.withLive(worker.deliverAll);

          const sent = yield* (yield* SesOutbox).sent;

          const msgIdOf = (email: string) => {
            const idx = sent.findIndex(
              (entry) =>
                entry.email.subject === "Monotonic Delivery Test" &&
                entry.email.to === email
            );

            assert.isAtLeast(idx, 0);

            return `ses-${idx + 1}`;
          };

          const hardThenSoftMsg = msgIdOf("mono-hard-then-soft@example.com");

          const complaintMsg = msgIdOf(
            "mono-complaint-then-bounces@example.com"
          );

          const upgradeMsg = msgIdOf("mono-upgrade@example.com");

          const hardNotif = notification(
            sesBounce(hardThenSoftMsg, "Permanent")
          );

          assert.strictEqual(yield* postSignedSns(owner.url, hardNotif), 200);
          assert.strictEqual(yield* postSignedSns(owner.url, hardNotif), 200);
          assert.strictEqual(
            yield* postSignedSns(
              owner.url,
              notification(sesBounce(hardThenSoftMsg, "Transient"))
            ),
            200
          );

          assert.strictEqual(
            yield* postSignedSns(
              owner.url,
              notification(sesComplaint(complaintMsg))
            ),
            200
          );
          assert.strictEqual(
            yield* postSignedSns(
              owner.url,
              notification(sesBounce(complaintMsg, "Permanent"))
            ),
            200
          );
          assert.strictEqual(
            yield* postSignedSns(
              owner.url,
              notification(sesBounce(complaintMsg, "Transient"))
            ),
            200
          );

          assert.strictEqual(
            yield* postSignedSns(
              owner.url,
              notification(sesBounce(upgradeMsg, "Transient"))
            ),
            200
          );
          assert.strictEqual(
            yield* postSignedSns(
              owner.url,
              notification(sesBounce(upgradeMsg, "Permanent"))
            ),
            200
          );
          assert.strictEqual(
            yield* postSignedSns(
              owner.url,
              notification(sesComplaint(upgradeMsg))
            ),
            200
          );

          assert.strictEqual(
            yield* suppressionReasonFor(
              params.organizationId,
              "mono-hard-then-soft@example.com"
            ),
            "hard-bounce"
          );
          assert.strictEqual(
            yield* suppressionReasonFor(
              params.organizationId,
              "mono-complaint-then-bounces@example.com"
            ),
            "complaint"
          );
          assert.strictEqual(
            yield* suppressionReasonFor(
              params.organizationId,
              "mono-upgrade@example.com"
            ),
            "complaint"
          );

          const report = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(report.hardBounced, 2);
          assert.strictEqual(report.softBounced, 1);
          assert.strictEqual(report.bounced, 2);
          assert.strictEqual(report.complained, 2);

          const rows = yield* sql<{
            readonly kind: string;
            readonly count: number;
          }>`
            SELECT kind, count(*)::int AS count
            FROM delivery_events
            WHERE organization_id = ${params.organizationId}
              AND campaign_id = ${campaign.id}
            GROUP BY kind
            ORDER BY kind
          `;

          const countsByKind = new Map(
            rows.map((row) => [row.kind, row.count])
          );

          assert.strictEqual(countsByKind.get("bounced"), 2);
          assert.strictEqual(countsByKind.get("soft-bounced"), 1);
          assert.strictEqual(countsByKind.get("complained"), 2);
        })
    );
  }
);
