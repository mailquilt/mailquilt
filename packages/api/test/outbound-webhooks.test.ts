import { createHmac } from "node:crypto";

import { assert, layer } from "@effect/vitest";
import { ProcessProviderFeedback } from "@repo/core";
import { OutboundWebhookSenderOutbox, QueueInbox } from "@repo/core/testing";
import {
  MAX_OUTBOUND_WEBHOOKS_PER_ORG,
  ProviderWebhookDeliveryIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Result } from "effect";
import { SqlClient } from "effect/sql";

import { clientWithApiKey, signedInClient, uniqueEmail } from "./accounts.ts";
import { QueueWorker, TestApp } from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

const verifyMailquiltSignature = (
  secret: string,
  header: string,
  rawBody: string
) => {
  const parts = Object.fromEntries(
    header.split(",").map((segment) => {
      const idx = segment.indexOf("=");

      return [segment.slice(0, idx), segment.slice(idx + 1)];
    })
  );

  const timestamp = parts.t ?? "";
  const v1 = parts.v1 ?? "";

  const expected = createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`, "utf-8")
    .digest("hex");

  return timestamp.length > 0 && v1 === expected;
};

layer(TestApp, { timeout: "2 minutes" })(
  "Signed Outbound Webhooks & Operational Retry API",
  (test) => {
    test.effect(
      "creates endpoints with one-time whsec_ secrets, never leaks secrets on read/list, signs events, retries failed deliveries, and isolates Organizations",
      () =>
        Effect.gen(function* testOutboundWebhooksEndToEnd() {
          const outbox = yield* OutboundWebhookSenderOutbox;
          const inbox = yield* QueueInbox;
          const workers = yield* QueueWorker;
          const sql = yield* SqlClient.SqlClient;

          yield* outbox.clear;

          const ownerA = yield* signedInClient;
          const ownerB = yield* signedInClient;

          const orgA = yield* ownerA.organizations.create({
            payload: { name: "Org Alpha" },
          });

          const orgB = yield* ownerB.organizations.create({
            payload: { name: "Org Beta" },
          });

          const blocked = yield* ownerA.outboundWebhooks
            .create({
              params: { organizationId: orgA.id },
              payload: {
                description: "Blocked metadata URL",
                events: ["contact.created"],
                url: "https://169.254.169.254/latest/meta-data",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(blocked._tag, "OutboundWebhookUrlBlocked");

          const created = yield* ownerA.outboundWebhooks.create({
            params: { organizationId: orgA.id },
            payload: {
              description: "CRM sync",
              events: ["contact.created", "transactional.sent"],
              url: "https://hooks.example.com/mailquilt",
            },
          });

          assert.isTrue(created.secret.startsWith("whsec_"));
          assert.isTrue(created.webhook.id.startsWith("owh_"));
          assert.strictEqual(created.webhook.enabled, true);

          const listed = yield* ownerA.outboundWebhooks.list({
            params: { organizationId: orgA.id },
          });

          assert.strictEqual(listed.length, 1);
          assert.strictEqual("secret" in (listed[0] ?? {}), false);

          const fetched = yield* ownerA.outboundWebhooks.get({
            params: {
              organizationId: orgA.id,
              outboundWebhookId: created.webhook.id,
            },
          });

          assert.strictEqual("secret" in fetched, false);

          const pingDelivery = yield* ownerA.outboundWebhooks.test({
            params: {
              organizationId: orgA.id,
              outboundWebhookId: created.webhook.id,
            },
          });

          assert.isTrue(pingDelivery.id.startsWith("owd_"));
          assert.strictEqual(pingDelivery.eventType, "webhook.test");

          yield* workers.deliverAll;

          const sentAfterPing = yield* outbox.requests;

          const pingReq = sentAfterPing.find(
            (req) => req.deliveryId === pingDelivery.id
          );

          assert.isDefined(pingReq);
          assert.strictEqual(pingReq.eventType, "webhook.test");
          assert.isTrue(
            verifyMailquiltSignature(
              created.secret,
              pingReq.signatureHeader,
              pingReq.body
            )
          );

          const rotated = yield* ownerA.outboundWebhooks.rotateSecret({
            params: {
              organizationId: orgA.id,
              outboundWebhookId: created.webhook.id,
            },
          });

          assert.isTrue(rotated.secret.startsWith("whsec_"));
          assert.notStrictEqual(rotated.secret, created.secret);

          yield* ownerA.contacts.create({
            params: { organizationId: orgA.id },
            payload: { email: uniqueEmail(), listIds: [] },
          });

          yield* workers.deliverAll;

          const sentAfterContact = yield* outbox.requests;

          const contactReq = sentAfterContact.find(
            (req) => req.eventType === "contact.created"
          );

          assert.isDefined(contactReq);
          assert.isTrue(
            verifyMailquiltSignature(
              rotated.secret,
              contactReq.signatureHeader,
              contactReq.body
            )
          );

          yield* outbox.setNextOutcomes([
            {
              errorMessage: "Endpoint answered with HTTP 500.",
              httpStatus: 500,
              ok: false,
              responseSnippet: "Internal error",
            },
            {
              errorMessage: "Endpoint answered with HTTP 500.",
              httpStatus: 500,
              ok: false,
              responseSnippet: "Internal error",
            },
            {
              errorMessage: "Endpoint answered with HTTP 500.",
              httpStatus: 500,
              ok: false,
              responseSnippet: "Internal error",
            },
            {
              errorMessage: "Endpoint answered with HTTP 500.",
              httpStatus: 500,
              ok: false,
              responseSnippet: "Internal error",
            },
            {
              errorMessage: "Endpoint answered with HTTP 500.",
              httpStatus: 500,
              ok: false,
              responseSnippet: "Internal error",
            },
          ]);

          const failingDelivery = yield* ownerA.outboundWebhooks.test({
            params: {
              organizationId: orgA.id,
              outboundWebhookId: created.webhook.id,
            },
          });

          const queued = yield* inbox.takeAll;

          const deliverJob = queued.find(
            (msg) =>
              msg._tag === "DeliverOutboundWebhook" &&
              msg.deliveryId === failingDelivery.id
          );

          assert.isDefined(deliverJob);

          for (let attempt = 1; attempt <= 5; attempt += 1) {
            const res = yield* workers
              .deliver(deliverJob, attempt)
              .pipe(Effect.result);

            if (attempt < 5) {
              assert.isTrue(Result.isFailure(res));
            } else {
              assert.isTrue(Result.isSuccess(res));
            }
          }

          const failedPage = yield* ownerA.outboundWebhooks.listDeliveries({
            params: { organizationId: orgA.id },
            query: { status: "failed" },
          });

          assert.isTrue(
            failedPage.deliveries.some((d) => d.id === failingDelivery.id)
          );

          const failedJobsA = yield* ownerA.operations.listFailedJobs({
            params: { organizationId: orgA.id },
          });

          const failedJobEntry = failedJobsA.jobs.find(
            (job) =>
              job.kind === "outbound_webhook_delivery" &&
              job.id === failingDelivery.id
          );

          assert.isDefined(failedJobEntry);
          assert.strictEqual(failedJobEntry.retryable, true);

          const orgBGet = yield* ownerB.outboundWebhooks
            .get({
              params: {
                organizationId: orgB.id,
                outboundWebhookId: created.webhook.id,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(orgBGet._tag, "OutboundWebhookNotFound");

          const orgBRetry = yield* ownerB.outboundWebhooks
            .retryDelivery({
              params: {
                organizationId: orgB.id,
                outboundDeliveryId: failingDelivery.id,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(orgBRetry._tag, "OutboundWebhookDeliveryNotFound");

          const orgBFailedJobs = yield* ownerB.operations.listFailedJobs({
            params: { organizationId: orgB.id },
          });

          assert.strictEqual(orgBFailedJobs.jobs.length, 0);

          const orgBRetryJob = yield* ownerB.operations
            .retryFailedJob({
              params: { organizationId: orgB.id },
              payload: {
                id: failingDelivery.id,
                kind: "outbound_webhook_delivery",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            orgBRetryJob._tag,
            "OutboundWebhookDeliveryNotFound"
          );

          yield* sql`
            insert into provider_webhook_deliveries (
              id, organization_id, provider, status, http_status, event_count, detail
            ) values (
              'pwd_01h455vb4pex5vsknk084sn02a',
              ${orgA.id},
              'ses',
              'processed',
              200,
              1,
              'Processed 1 feedback event.'
            )
          `;

          const orgAIncoming = yield* ownerA.operations.listIncomingWebhooks({
            params: { organizationId: orgA.id },
            query: {},
          });

          assert.strictEqual(orgAIncoming.deliveries.length, 1);

          const orgBIncoming = yield* ownerB.operations.listIncomingWebhooks({
            params: { organizationId: orgB.id },
            query: {},
          });

          assert.strictEqual(orgBIncoming.deliveries.length, 0);

          const retriedJob = yield* ownerA.operations.retryFailedJob({
            params: { organizationId: orgA.id },
            payload: {
              id: failingDelivery.id,
              kind: "outbound_webhook_delivery",
            },
          });

          assert.strictEqual(retriedJob.status, "pending");

          yield* workers.deliverAll;

          const deliveriesAfterRetry =
            yield* ownerA.outboundWebhooks.listDeliveries({
              params: { organizationId: orgA.id },
              query: { outboundWebhookId: created.webhook.id },
            });

          const recovered = deliveriesAfterRetry.deliveries.find(
            (d) => d.id === failingDelivery.id
          );

          assert.strictEqual(recovered?.status, "delivered");

          const readOnlyKey = yield* ownerA.apiKeys.create({
            params: { organizationId: orgA.id },
            payload: { name: "Webhooks Reader", scopes: ["webhooks:read"] },
          });

          const apiReader = yield* clientWithApiKey(readOnlyKey.token);

          const readViaKey = yield* apiReader.outboundWebhooks.list({
            params: { organizationId: orgA.id },
          });

          assert.strictEqual(readViaKey.length, 1);

          const deniedWrite = yield* apiReader.outboundWebhooks
            .create({
              params: { organizationId: orgA.id },
              payload: {
                events: ["contact.created"],
                url: "https://hooks.example.com/denied",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(deniedWrite._tag, "InsufficientScope");

          for (let idx = 1; idx < MAX_OUTBOUND_WEBHOOKS_PER_ORG; idx += 1) {
            yield* ownerA.outboundWebhooks.create({
              params: { organizationId: orgA.id },
              payload: {
                events: ["contact.created"],
                url: `https://hooks.example.com/ep-${idx}`,
              },
            });
          }

          const limitHit = yield* ownerA.outboundWebhooks
            .create({
              params: { organizationId: orgA.id },
              payload: {
                events: ["contact.created"],
                url: "https://hooks.example.com/ep-overflow",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(limitHit._tag, "OutboundWebhookLimitReached");
        })
    );

    test.effect(
      "emits transactional.bounced for API-provider messageId bounces, suppresses duplicate/unmatched replays, prevents duplicate failed-job transactional replay, and rejects mismatched provider retry org IDs",
      () =>
        Effect.gen(function* testFeedbackAndRetryHardening() {
          const outbox = yield* OutboundWebhookSenderOutbox;
          const workers = yield* QueueWorker;
          const sql = yield* SqlClient.SqlClient;

          yield* outbox.clear;

          const owner = yield* signedInClient;
          const otherOwner = yield* signedInClient;

          const org = yield* owner.organizations.create({
            payload: { name: "Webhook Feedback Hardening" },
          });

          const otherOrg = yield* otherOwner.organizations.create({
            payload: { name: "Other Org Isolation" },
          });

          const created = yield* owner.outboundWebhooks.create({
            params: { organizationId: org.id },
            payload: {
              description: "Bounce monitor",
              events: ["transactional.bounced", "email.bounced"],
              url: "https://hooks.example.com/bounces",
            },
          });

          const conn = yield* owner.providerConnections.create({
            params: { organizationId: org.id },
            payload: {
              from: { email: "no-reply@verified.example", name: "Acme" },
              name: "Primary SMTP",
              provider: "smtp",
              smtp: {
                host: "smtp.example.com",
                port: 2525,
                security: "none",
              },
            },
          });

          yield* addReadySendingDomain(
            { client: owner, params: { organizationId: org.id } },
            "verified.example"
          );

          const sentTrxId = "trx_01h455vb4pex5vsknk084sn021";
          const providerMsgId = "pm-trx-msg-0001";

          yield* sql`
            insert into transactional_messages (
              id, organization_id, provider_connection_id, from_email, to_email,
              subject, html, text, status, provider_message_id, sent_at
            ) values (
              ${sentTrxId},
              ${org.id},
              ${conn.id},
              'no-reply@verified.example',
              'bounced@example.com',
              'Receipt #1',
              '<p>Hello</p>',
              'Hello',
              'sent',
              ${providerMsgId},
              now()
            )
          `;

          const expiresAt = DateTime.makeUnsafe("2027-01-01T00:00:00.000Z");

          const feedbackJob = new ProcessProviderFeedback({
            items: [
              {
                feedback: {
                  expectedRecipient: "bounced@example.com",
                  kind: "hard-bounce",
                  providerMessageId: providerMsgId,
                },
                message: {
                  expiresAt,
                  id: "postmark:bounce-1",
                },
              },
            ],
            organizationId: org.id,
          });

          yield* workers.deliver(feedbackJob);
          yield* workers.deliverAll;

          const requestsAfterFirst = yield* outbox.requests;

          const firstEvents = new Set(
            requestsAfterFirst.map((req) => req.eventType)
          );

          assert.isTrue(firstEvents.has("transactional.bounced"));
          assert.isTrue(firstEvents.has("email.bounced"));

          const trxReq = requestsAfterFirst.find(
            (req) => req.eventType === "transactional.bounced"
          );

          assert.isDefined(trxReq);
          assert.isTrue(
            verifyMailquiltSignature(
              created.secret,
              trxReq.signatureHeader,
              trxReq.body
            )
          );
          assert.isTrue(trxReq.body.includes(sentTrxId));

          yield* outbox.clear;

          yield* workers.deliver(feedbackJob);
          yield* workers.deliverAll;
          assert.strictEqual((yield* outbox.requests).length, 0);

          yield* workers.deliver(
            new ProcessProviderFeedback({
              items: [
                {
                  feedback: {
                    expectedRecipient: "nobody@example.com",
                    kind: "hard-bounce",
                    providerMessageId: "unknown-provider-message-999",
                  },
                  message: {
                    expiresAt,
                    id: "postmark:unmatched-1",
                  },
                },
              ],
              organizationId: org.id,
            })
          );
          yield* workers.deliverAll;
          assert.strictEqual((yield* outbox.requests).length, 0);

          const failedTrxId = "trx_01h455vb4pex5vsknk084sn022";

          yield* sql`
            insert into transactional_messages (
              id, organization_id, provider_connection_id, from_email, to_email,
              subject, html, text, status, failed_at, failure_reason, failure_detail
            ) values (
              ${failedTrxId},
              ${org.id},
              ${conn.id},
              'no-reply@verified.example',
              'retry@example.com',
              'Welcome email',
              '<p>Welcome</p>',
              'Welcome',
              'failed',
              now(),
              'provider_error',
              'Temporary SMTP 451 failure'
            )
          `;

          const beforeReplay = yield* owner.operations.listFailedJobs({
            params: { organizationId: org.id },
          });

          assert.isTrue(
            beforeReplay.jobs.some(
              (job) =>
                job.kind === "transactional_message" && job.id === failedTrxId
            )
          );

          const replayed = yield* owner.operations.retryFailedJob({
            params: { organizationId: org.id },
            payload: { id: failedTrxId, kind: "transactional_message" },
          });

          assert.isNotNull(replayed.replayedId);

          const afterReplay = yield* owner.operations.listFailedJobs({
            params: { organizationId: org.id },
          });

          assert.isFalse(
            afterReplay.jobs.some(
              (job) =>
                job.kind === "transactional_message" && job.id === failedTrxId
            )
          );

          const duplicateReplayError = yield* owner.operations
            .retryFailedJob({
              params: { organizationId: org.id },
              payload: { id: failedTrxId, kind: "transactional_message" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            duplicateReplayError._tag,
            "FailedJobNotRetryable"
          );

          const foreignPayload = {
            _tag: "ProcessProviderFeedback",
            items: [],
            organizationId: otherOrg.id,
          };

          const tamperedDeliveryId = ProviderWebhookDeliveryIdSchema.make(
            "pwd_01h455vb4pex5vsknk084sn029"
          );

          yield* sql`
            insert into provider_webhook_deliveries (
              id, organization_id, provider, status, http_status, event_count, detail, retry_payload
            ) values (
              ${tamperedDeliveryId},
              ${org.id},
              'lettermint',
              'failed',
              200,
              1,
              'Worker failed',
              ${JSON.stringify(foreignPayload)}::jsonb
            )
          `;

          const mismatchErr = yield* owner.operations
            .retryIncomingWebhook({
              params: {
                organizationId: org.id,
                providerDeliveryId: tamperedDeliveryId,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(mismatchErr._tag, "FailedJobNotRetryable");
        })
    );
  }
);
