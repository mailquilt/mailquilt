import { assert, layer } from "@effect/vitest";
import { MailquiltApi } from "@repo/contract";
import { redactExpiredTransactionalBodies } from "@repo/core";
import { QueueInbox, SmtpOutbox } from "@repo/core/testing";
import { SendFailed } from "@repo/domain";
import { sesBounce, sesComplaint } from "@repo/providers/testing";
import { DateTime, Effect } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { ownOrganization, uniqueEmail } from "./accounts.ts";
import { APP_URL, AppFetchWithClock, QueueWorker, TestApp } from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";
import { notification, postSignedSns, sesSetup } from "./sns-helpers.ts";

const SMTP_CONNECTION = {
  from: { email: "noreply@parity.example", name: "Parity Support" },
  name: "Parity SMTP",
  smtp: { host: "smtp.parity.example", port: 587, security: "starttls" },
} as const;

const PDF_BASE64 = Buffer.from("%PDF-1.4\nreceipt-content", "utf-8").toString(
  "base64"
);

const PNG_BASE64 = Buffer.from([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0,
]).toString("base64");

const clientWithApiKeyAndClock = (token: string) =>
  Effect.gen(function* clockedApiKeyClient() {
    const fetchWithClock = yield* AppFetchWithClock;
    const context = yield* Effect.context<never>();
    const run = Effect.runPromiseWith(context);

    const clockedFetch: typeof globalThis.fetch = (input, init) =>
      run(fetchWithClock(input, init));

    return yield* HttpApiClient.make(MailquiltApi, {
      baseUrl: APP_URL,
      transformClient: HttpClient.mapRequest(
        HttpClientRequest.setHeader("authorization", `Bearer ${token}`)
      ),
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, clockedFetch)
    );
  });

const setUpParityOrg = (domain = "parity.example") =>
  Effect.gen(function* setupOrg() {
    const owner = yield* ownOrganization;
    const { client, params } = owner;

    const connection = yield* client.providerConnections.create({
      params,
      payload: {
        ...SMTP_CONNECTION,
        from: { email: `noreply@${domain}`, name: "Parity Support" },
      },
    });

    const sendingDomain = yield* addReadySendingDomain(owner, domain);

    const apiKey = yield* client.apiKeys.create({
      params,
      payload: {
        name: "Transactional Parity Key",
        scopes: ["transactional:send", "transactional:read"],
      },
    });

    const apiClient = yield* clientWithApiKeyAndClock(apiKey.token);

    return {
      ...owner,
      apiClient,
      apiKey: apiKey.token,
      connection,
      sendingDomain,
    };
  });

layer(TestApp, { timeout: "2 minutes" })(
  "Transactional Messages Parity API",
  (it) => {
    it.effect(
      "delivers cc/bcc, file attachments, inline CID images, and safe custom headers, strips raw base64 from read responses, and blocks suppressed cc/bcc addresses",
      () =>
        Effect.gen(function* testRichFieldsAndSuppressions() {
          const { apiClient, client, params } = yield* setUpParityOrg();
          const outbox = yield* SmtpOutbox;
          const worker = yield* QueueWorker;
          const sql = yield* SqlClient.SqlClient;

          const to = uniqueEmail();
          const cc1 = uniqueEmail();
          const bcc1 = uniqueEmail();

          const accepted = yield* apiClient.transactional.send({
            headers: {},
            params,
            payload: {
              attachments: [
                {
                  contentBase64: PDF_BASE64,
                  contentType: "application/pdf",
                  filename: "invoice.pdf",
                },
                {
                  contentBase64: PNG_BASE64,
                  contentId: "logo@parity.example",
                  contentType: "image/png",
                  disposition: "inline",
                  filename: "logo.png",
                },
              ],
              bcc: [cc1, bcc1],
              cc: [to, cc1, cc1.toUpperCase()],
              headers: {
                "In-Reply-To": "<thread-1@parity.example>",
                References: "<thread-0@parity.example>",
                "X-Entity-Ref-ID": "order-77",
              },
              html: '<p>See <img src="cid:logo@parity.example" /></p>',
              subject: "Receipt #77",
              to,
            },
          });

          assert.strictEqual(accepted.status, "queued");
          assert.isFalse(accepted.sandbox);
          assert.isNull(accepted.scheduledFor);

          yield* worker.deliverAll;

          const delivered = (yield* outbox.sent).find((m) => m.email.to === to);

          assert.isDefined(delivered);
          assert.deepStrictEqual(delivered?.email.cc, [cc1]);
          assert.deepStrictEqual(delivered?.email.bcc, [bcc1]);
          assert.strictEqual(
            delivered?.email.headers?.["In-Reply-To"],
            "<thread-1@parity.example>"
          );
          assert.strictEqual(
            delivered?.email.headers?.["X-Entity-Ref-ID"],
            "order-77"
          );
          assert.lengthOf(delivered?.email.attachments ?? [], 2);
          assert.strictEqual(
            delivered?.email.attachments?.[0]?.filename,
            "invoice.pdf"
          );
          assert.strictEqual(
            delivered?.email.attachments?.[1]?.contentId,
            "logo@parity.example"
          );

          const detail = yield* apiClient.transactional.get({
            params: { messageId: accepted.id, ...params },
          });

          assert.strictEqual(detail.status, "sent");
          assert.deepStrictEqual(detail.cc, [cc1]);
          assert.deepStrictEqual(detail.bcc, [bcc1]);
          assert.deepStrictEqual(detail.headers, {
            "In-Reply-To": "<thread-1@parity.example>",
            References: "<thread-0@parity.example>",
            "X-Entity-Ref-ID": "order-77",
          });
          assert.lengthOf(detail.attachments, 2);
          assert.isFalse("contentBase64" in (detail.attachments[0] ?? {}));
          assert.strictEqual(detail.attachments[0]?.filename, "invoice.pdf");
          assert.strictEqual(
            detail.attachments[1]?.contentId,
            "logo@parity.example"
          );

          const suppressedBcc = uniqueEmail();

          yield* sql`
            insert into suppressions (id, organization_id, email, reason)
            values ('sup_01h455vb4pex5vsknk084sn99z', ${params.organizationId}, ${suppressedBcc}, 'hard-bounce')
          `;

          const blocked = yield* client.transactional
            .send({
              headers: {},
              params,
              payload: {
                bcc: [suppressedBcc],
                html: "<p>Should block</p>",
                subject: "Blocked BCC",
                to: uniqueEmail(),
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(blocked._tag, "RecipientSuppressed");
        })
    );

    it.effect(
      "schedules transactional messages via sendAt, supports reschedule and idempotent cancel without duplicate delivery, and rejects invalid schedule times",
      () =>
        Effect.gen(function* testSchedulingLifecycle() {
          const { apiClient, params } = yield* setUpParityOrg();
          const outbox = yield* SmtpOutbox;
          const inbox = yield* QueueInbox;
          const worker = yield* QueueWorker;

          const now = yield* DateTime.now;
          const past = DateTime.subtract(now, { minutes: 5 });
          const tooFar = DateTime.add(now, { days: 31 });

          const pastErr = yield* apiClient.transactional
            .send({
              headers: {},
              params,
              payload: {
                html: "<p>Past</p>",
                sendAt: past,
                subject: "Past",
                to: uniqueEmail(),
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(pastErr._tag, "ScheduleInPast");

          const farErr = yield* apiClient.transactional
            .send({
              headers: {},
              params,
              payload: {
                html: "<p>Far</p>",
                sendAt: tooFar,
                subject: "Too far",
                to: uniqueEmail(),
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(farErr._tag, "TransactionalScheduleTooFar");

          const toReschedule = uniqueEmail();
          const firstAt = DateTime.add(now, { hours: 2 });
          const secondAt = DateTime.add(now, { hours: 5 });

          const scheduled = yield* apiClient.transactional.send({
            headers: {},
            params,
            payload: {
              html: "<p>Scheduled body</p>",
              sendAt: firstAt,
              subject: "Scheduled email",
              to: toReschedule,
            },
          });

          assert.strictEqual(scheduled.status, "scheduled");
          assert.isNotNull(scheduled.scheduledFor);

          const moved = yield* apiClient.transactional.reschedule({
            params: { messageId: scheduled.id, ...params },
            payload: { sendAt: secondAt },
          });

          assert.strictEqual(moved.status, "scheduled");
          assert.strictEqual(
            moved.scheduledFor ? DateTime.toEpochMillis(moved.scheduledFor) : 0,
            DateTime.toEpochMillis(secondAt)
          );

          yield* TestClock.adjust("3 hours");
          yield* worker.deliverAll;

          assert.isUndefined(
            (yield* outbox.sent).find((m) => m.email.to === toReschedule)
          );

          const stillScheduled = yield* apiClient.transactional.get({
            params: { messageId: scheduled.id, ...params },
          });

          assert.strictEqual(stillScheduled.status, "scheduled");

          yield* TestClock.adjust("3 hours");
          yield* worker.deliverAll;

          const sentRescheduled = (yield* outbox.sent).filter(
            (m) => m.email.to === toReschedule
          );

          assert.lengthOf(sentRescheduled, 1);

          const toCancel = uniqueEmail();
          const nowAfter = yield* DateTime.now;
          const cancelAt = DateTime.add(nowAfter, { hours: 2 });

          const scheduledCancel = yield* apiClient.transactional.send({
            headers: {},
            params,
            payload: {
              html: "<p>Will cancel</p>",
              sendAt: cancelAt,
              subject: "Cancel target",
              to: toCancel,
            },
          });

          const cancelled = yield* apiClient.transactional.cancel({
            params: { messageId: scheduledCancel.id, ...params },
          });

          assert.strictEqual(cancelled.status, "cancelled");
          assert.isNotNull(cancelled.cancelledAt);

          const cancelledAgain = yield* apiClient.transactional.cancel({
            params: { messageId: scheduledCancel.id, ...params },
          });

          assert.strictEqual(cancelledAgain.status, "cancelled");

          yield* TestClock.adjust("3 hours");
          yield* worker.deliverAll;

          assert.isUndefined(
            (yield* outbox.sent).find((m) => m.email.to === toCancel)
          );
          assert.strictEqual((yield* inbox.takeAll).length, 0);

          const cancelSentErr = yield* apiClient.transactional
            .cancel({
              params: { messageId: scheduled.id, ...params },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            cancelSentErr._tag,
            "TransactionalMessageNotScheduled"
          );
        })
    );

    it.effect(
      "sends transactional batches atomically with per-item idempotency, mixed immediate/scheduled/sandbox items, and full rollback on suppression failure",
      () =>
        Effect.gen(function* testBatchSend() {
          const { apiClient, params } = yield* setUpParityOrg();
          const outbox = yield* SmtpOutbox;
          const worker = yield* QueueWorker;
          const sql = yield* SqlClient.SqlClient;

          const now = yield* DateTime.now;
          const later = DateTime.add(now, { hours: 1 });
          const toA = uniqueEmail();
          const toB = uniqueEmail();
          const toSandbox = uniqueEmail();

          const batch = yield* apiClient.transactional.sendBatch({
            params,
            payload: {
              messages: [
                {
                  html: "<p>Immediate A</p>",
                  idempotencyKey: "batch-key-a",
                  subject: "Batch A",
                  to: toA,
                },
                {
                  html: "<p>Duplicate key A</p>",
                  idempotencyKey: "batch-key-a",
                  subject: "Batch A dup",
                  to: toA,
                },
                {
                  html: "<p>Scheduled B</p>",
                  sendAt: later,
                  subject: "Batch B",
                  to: toB,
                },
                {
                  html: "<p>Sandbox C</p>",
                  sandbox: true,
                  subject: "Batch Sandbox",
                  to: toSandbox,
                },
              ],
            },
          });

          assert.lengthOf(batch.messages, 4);
          assert.strictEqual(batch.messages[0]?.status, "queued");
          assert.strictEqual(batch.messages[1]?.id, batch.messages[0]?.id);
          assert.strictEqual(batch.messages[2]?.status, "scheduled");
          assert.strictEqual(batch.messages[3]?.status, "sandbox");
          assert.isTrue(batch.messages[3]?.sandbox);

          yield* worker.deliverAll;

          assert.lengthOf(
            (yield* outbox.sent).filter((m) => m.email.to === toA),
            1
          );
          assert.lengthOf(
            (yield* outbox.sent).filter((m) => m.email.to === toSandbox),
            0
          );

          const badTo = uniqueEmail();
          const cleanTo = uniqueEmail();

          yield* sql`
            insert into suppressions (id, organization_id, email, reason)
            values ('sup_01h455vb4pex5vsknk084sn99y', ${params.organizationId}, ${badTo}, 'complaint')
          `;

          const batchErr = yield* apiClient.transactional
            .sendBatch({
              params,
              payload: {
                messages: [
                  {
                    html: "<p>Clean</p>",
                    subject: "Clean",
                    to: cleanTo,
                  },
                  {
                    html: "<p>Suppressed</p>",
                    subject: "Suppressed",
                    to: badTo,
                  },
                ],
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(batchErr._tag, "RecipientSuppressed");

          const cleanRows = yield* sql<{ readonly id: string }>`
            select id from transactional_messages
            where organization_id = ${params.organizationId}
              and to_email = ${cleanTo}
          `;

          assert.lengthOf(cleanRows, 0);

          const retryTo = uniqueEmail();
          const retryAt = DateTime.add(yield* DateTime.now, { hours: 1 });
          const retryKey = "batch-retry-past-and-suppressed";

          const firstScheduledBatch = yield* apiClient.transactional.sendBatch({
            params,
            payload: {
              messages: [
                {
                  html: "<p>Retryable scheduled</p>",
                  idempotencyKey: retryKey,
                  sendAt: retryAt,
                  subject: "Retryable scheduled",
                  to: retryTo,
                },
              ],
            },
          });

          assert.lengthOf(firstScheduledBatch.messages, 1);
          assert.strictEqual(
            firstScheduledBatch.messages[0]?.status,
            "scheduled"
          );

          yield* TestClock.adjust("2 hours");
          yield* sql`
            insert into suppressions (id, organization_id, email, reason)
            values ('sup_01h455vb4pex5vsknk084sn99x', ${params.organizationId}, ${retryTo}, 'hard-bounce')
          `;

          const retriedBatch = yield* apiClient.transactional.sendBatch({
            params,
            payload: {
              messages: [
                {
                  html: "<p>Retryable scheduled</p>",
                  idempotencyKey: retryKey,
                  sendAt: retryAt,
                  subject: "Retryable scheduled",
                  to: retryTo,
                },
              ],
            },
          });

          assert.lengthOf(retriedBatch.messages, 1);
          assert.strictEqual(
            retriedBatch.messages[0]?.id,
            firstScheduledBatch.messages[0]?.id
          );
        })
    );

    it.effect(
      "suppresses only the provider-reported bounced or complained recipient on multi-recipient transactional messages without suppressing innocent to_email",
      () =>
        Effect.gen(function* testMultiRecipientFeedbackTargeting() {
          const owner = yield* sesSetup;
          const { client, params, url } = owner;
          const worker = yield* QueueWorker;

          const to1 = uniqueEmail();
          const cc1 = uniqueEmail();
          const bcc1 = uniqueEmail();

          const msg1Accepted = yield* client.transactional.send({
            headers: {},
            params,
            payload: {
              bcc: [bcc1],
              cc: [cc1],
              html: "<p>Multi recipient 1</p>",
              subject: "Multi recipient feedback 1",
              to: to1,
            },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const msg1 = yield* client.transactional.get({
            params: { ...params, messageId: msg1Accepted.id },
          });

          assert.strictEqual(msg1.status, "sent");
          assert.isNotNull(msg1.providerMessageId);

          const providerMsgId1 = msg1.providerMessageId ?? "";

          assert.strictEqual(
            yield* postSignedSns(
              url,
              notification(sesBounce(providerMsgId1, "Permanent", [cc1]))
            ),
            200
          );

          assert.strictEqual(
            yield* postSignedSns(
              url,
              notification(sesComplaint(providerMsgId1, [bcc1]))
            ),
            200
          );

          const unrelated = uniqueEmail();

          assert.strictEqual(
            yield* postSignedSns(
              url,
              notification(sesBounce(providerMsgId1, "Permanent", [unrelated]))
            ),
            200
          );

          const afterMsg1 = new Map(
            (yield* client.suppressions.list({
              params,
              query: {},
            })).suppressions.map((entry) => [
              entry.email?.toLowerCase() ?? "",
              entry.reason,
            ])
          );

          assert.strictEqual(afterMsg1.get(cc1.toLowerCase()), "hard-bounce");
          assert.strictEqual(afterMsg1.get(bcc1.toLowerCase()), "complaint");
          assert.isUndefined(afterMsg1.get(to1.toLowerCase()));
          assert.isUndefined(afterMsg1.get(unrelated.toLowerCase()));

          const to2 = uniqueEmail();
          const cc2 = uniqueEmail();
          const bcc2 = uniqueEmail();

          const msg2Accepted = yield* client.transactional.send({
            headers: {},
            params,
            payload: {
              bcc: [bcc2],
              cc: [cc2],
              html: "<p>Multi recipient 2</p>",
              subject: "Multi recipient feedback 2",
              to: to2,
            },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const msg2 = yield* client.transactional.get({
            params: { ...params, messageId: msg2Accepted.id },
          });

          const providerMsgId2 = msg2.providerMessageId ?? "";

          assert.strictEqual(
            yield* postSignedSns(
              url,
              notification(sesBounce(providerMsgId2, "Permanent"))
            ),
            200
          );

          const afterUnnamed = new Map(
            (yield* client.suppressions.list({
              params,
              query: {},
            })).suppressions.map((entry) => [
              entry.email?.toLowerCase() ?? "",
              entry.reason,
            ])
          );

          assert.isUndefined(afterUnnamed.get(to2.toLowerCase()));
          assert.isUndefined(afterUnnamed.get(cc2.toLowerCase()));
          assert.isUndefined(afterUnnamed.get(bcc2.toLowerCase()));

          assert.strictEqual(
            yield* postSignedSns(
              url,
              notification(sesBounce(providerMsgId2, "Permanent", [to2]))
            ),
            200
          );

          const afterToBounce = new Map(
            (yield* client.suppressions.list({
              params,
              query: {},
            })).suppressions.map((entry) => [
              entry.email?.toLowerCase() ?? "",
              entry.reason,
            ])
          );

          assert.strictEqual(
            afterToBounce.get(to2.toLowerCase()),
            "hard-bounce"
          );
          assert.isUndefined(afterToBounce.get(cc2.toLowerCase()));
          assert.isUndefined(afterToBounce.get(bcc2.toLowerCase()));
        })
    );

    it.effect(
      "enforces 0-day immediate redact-on-delivery, scheduled 1-365 day body redaction pruner, sandbox dry-run, and 1-click replay with redacted refusal",
      () =>
        Effect.gen(function* testRetentionSandboxAndReplay() {
          const { apiClient, client, params } = yield* setUpParityOrg();
          const outbox = yield* SmtpOutbox;
          const worker = yield* QueueWorker;
          const sql = yield* SqlClient.SqlClient;

          const updatedOrg =
            yield* client.organizations.updateTransactionalSettings({
              params,
              payload: { bodyRetentionDays: 0 },
            });

          assert.strictEqual(updatedOrg.transactionalBodyRetentionDays, 0);

          const otpTo = uniqueEmail();

          const otpAccepted = yield* apiClient.transactional.send({
            headers: {},
            params,
            payload: {
              attachments: [
                {
                  contentBase64: PDF_BASE64,
                  contentType: "application/pdf",
                  filename: "secret.pdf",
                },
              ],
              html: "<p>Your OTP is 849201</p>",
              subject: "Sign-in code",
              to: otpTo,
            },
          });

          yield* worker.deliverAll;

          const [otpRow] = yield* sql<{
            readonly attachments: unknown;
            readonly body_redacted_at: Date | null;
            readonly body_retention_days: number;
            readonly html: string | null;
            readonly provider_message_id: string | null;
            readonly text: string | null;
          }>`
            select html, text, attachments, body_retention_days, body_redacted_at, provider_message_id
            from transactional_messages
            where id = ${otpAccepted.id}
          `;

          assert.isNotNull(otpRow?.body_redacted_at);
          assert.strictEqual(otpRow?.body_retention_days, 0);
          assert.isNull(otpRow?.html);
          assert.isNull(otpRow?.text);
          assert.isNull(otpRow?.attachments);
          assert.isNotNull(otpRow?.provider_message_id);

          const otpDetail = yield* apiClient.transactional.get({
            params: { messageId: otpAccepted.id, ...params },
          });

          assert.isNotNull(otpDetail.bodyRedactedAt);
          assert.lengthOf(otpDetail.attachments, 1);
          assert.strictEqual(otpDetail.attachments[0]?.filename, "secret.pdf");

          const retainedTo = uniqueEmail();

          const retainedAccepted = yield* apiClient.transactional.send({
            headers: {},
            params,
            payload: {
              bodyRetentionDays: 7,
              html: "<p>Retained for 7 days</p>",
              subject: "7-day invoice",
              to: retainedTo,
            },
          });

          yield* worker.deliverAll;

          const [beforeExpiry] = yield* sql<{
            readonly body_redacted_at: Date | null;
            readonly html: string | null;
          }>`
            select html, body_redacted_at
            from transactional_messages
            where id = ${retainedAccepted.id}
          `;

          assert.isNull(beforeExpiry?.body_redacted_at);
          assert.include(beforeExpiry?.html ?? "", "Retained for 7 days");

          yield* TestClock.adjust("6 days");
          assert.strictEqual(yield* redactExpiredTransactionalBodies, 0);

          yield* TestClock.adjust("2 days");
          assert.isAtLeast(yield* redactExpiredTransactionalBodies, 1);

          const [afterExpiry] = yield* sql<{
            readonly body_redacted_at: Date | null;
            readonly html: string | null;
            readonly status: string;
            readonly text: string | null;
          }>`
            select html, text, body_redacted_at, status
            from transactional_messages
            where id = ${retainedAccepted.id}
          `;

          assert.strictEqual(afterExpiry?.status, "sent");
          assert.isNotNull(afterExpiry?.body_redacted_at);
          assert.isNull(afterExpiry?.html);
          assert.isNull(afterExpiry?.text);

          const sandboxTo = uniqueEmail();

          const sandboxAccepted = yield* apiClient.transactional.send({
            headers: {},
            params,
            payload: {
              html: "<p>Sandbox</p>",
              sandbox: true,
              subject: "Sandbox dry-run",
              to: sandboxTo,
            },
          });

          assert.strictEqual(sandboxAccepted.status, "sandbox");
          assert.isTrue(sandboxAccepted.sandbox);
          yield* worker.deliverAll;
          assert.isUndefined(
            (yield* outbox.sent).find((m) => m.email.to === sandboxTo)
          );

          const replayTo = uniqueEmail();

          yield* outbox.failNextSend(
            new SendFailed({
              detail: "Temporary upstream failure",
              reason: "failed",
            })
          );

          const failedRetained = yield* apiClient.transactional.send({
            headers: {},
            params,
            payload: {
              attachments: [
                {
                  contentBase64: PDF_BASE64,
                  contentType: "application/pdf",
                  filename: "replay.pdf",
                },
              ],
              bodyRetentionDays: 30,
              cc: [uniqueEmail()],
              headers: { "X-Entity-Ref-ID": "replay-1" },
              html: "<p>Please replay me</p>",
              subject: "Replayable failure",
              to: replayTo,
            },
          });

          yield* worker.deliverAll;

          const failedDetail = yield* apiClient.transactional.get({
            params: { messageId: failedRetained.id, ...params },
          });

          assert.strictEqual(failedDetail.status, "failed");
          assert.isNull(failedDetail.bodyRedactedAt);

          const replayed = yield* apiClient.transactional.replay({
            params: { messageId: failedRetained.id, ...params },
          });

          assert.notStrictEqual(replayed.id, failedRetained.id);
          assert.strictEqual(replayed.status, "queued");

          yield* worker.deliverAll;

          const replayedDetail = yield* apiClient.transactional.get({
            params: { messageId: replayed.id, ...params },
          });

          assert.strictEqual(replayedDetail.status, "sent");
          assert.strictEqual(
            replayedDetail.replayedFromMessageId,
            failedRetained.id
          );
          assert.strictEqual(
            replayedDetail.headers["X-Entity-Ref-ID"],
            "replay-1"
          );
          assert.lengthOf(replayedDetail.attachments, 1);

          const sentReplayErr = yield* apiClient.transactional
            .replay({
              params: { messageId: replayed.id, ...params },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            sentReplayErr._tag,
            "TransactionalMessageNotFailed"
          );

          const zeroDayFailTo = uniqueEmail();

          yield* outbox.failNextSend(
            new SendFailed({
              detail: "Rejected",
              reason: "rejected",
            })
          );

          const failedZeroDay = yield* apiClient.transactional.send({
            headers: {},
            params,
            payload: {
              bodyRetentionDays: 0,
              html: "<p>Secret OTP 111222</p>",
              subject: "Failed zero-day OTP",
              to: zeroDayFailTo,
            },
          });

          yield* worker.deliverAll;

          const redactedReplayErr = yield* apiClient.transactional
            .replay({
              params: { messageId: failedZeroDay.id, ...params },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            redactedReplayErr._tag,
            "TransactionalBodyRedacted"
          );
        })
    );
  }
);
