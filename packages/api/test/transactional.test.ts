import { assert, layer } from "@effect/vitest";
import { MailquiltApi } from "@repo/contract";
import {
  pruneExpiredTransactionalIdempotencyKeys,
  QUEUE_RETRIES,
  SendDeferred,
  SMTP_FEEDBACK_HEADER,
} from "@repo/core";
import type { SendTransactionalMessage } from "@repo/core";
import { DnsZone, QueueInbox, SesOutbox, SmtpOutbox } from "@repo/core/testing";
import { PAGE_SIZE, SendFailed } from "@repo/domain";
import { sesBounce, sesComplaint } from "@repo/providers/testing";
import { Effect, Fiber } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { clientWithApiKey, ownOrganization, uniqueEmail } from "./accounts.ts";
import { APP_URL, AppFetchWithClock, QueueWorker, TestApp } from "./harness.ts";
import {
  addReadySendingDomain,
  READY_SELECTOR,
  readyDomainRecords,
} from "./ready-sending-domain.ts";
import { notification, postSignedSns, sesSetup } from "./sns-helpers.ts";

const makeOrderedTrxId = (index: number) =>
  `trx_01h455vb4pex5vsknk084s${String(index).padStart(4, "0")}`;

const SMTP_CONNECTION = {
  from: { email: "noreply@acme.example", name: "Acme Support" },
  name: "Transactional SMTP",
  smtp: { host: "smtp.acme.example", port: 587, security: "starttls" },
} as const;

const SECONDARY_SMTP = {
  from: { email: "alerts@acme.example", name: "Acme Alerts" },
  name: "Secondary SMTP",
  smtp: { host: "smtp2.acme.example", port: 587, security: "starttls" },
} as const;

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

const setUpTransactionalOrg = (domain = "acme.example") =>
  Effect.gen(function* setupOrg() {
    const owner = yield* ownOrganization;
    const { client, params } = owner;

    const connection = yield* client.providerConnections.create({
      params,
      payload: {
        ...SMTP_CONNECTION,
        from: { email: `noreply@${domain}`, name: "Acme Support" },
      },
    });

    const sendingDomain = yield* addReadySendingDomain(owner, domain);

    const apiKey = yield* client.apiKeys.create({
      params,
      payload: {
        name: "Transactional Key",
        scopes: ["transactional:send", "transactional:read"],
      },
    });

    return {
      ...owner,
      apiKey: apiKey.token,
      connection,
      sendingDomain,
    };
  });

layer(TestApp, { timeout: "2 minutes" })(
  "Transactional Messages API",
  (test) => {
    test.effect(
      "validates synchronously, returns 202 Accepted without creating a Contact, renders merge tags cleanly without marketing footers or List-Unsubscribe, and reports delivery status",
      () =>
        Effect.gen(function* inlineSendAndDelivery() {
          const { client, connection, params } =
            yield* setUpTransactionalOrg("inline.example");

          const outbox = yield* SmtpOutbox;
          const worker = yield* QueueWorker;
          const recipient = uniqueEmail();
          const sentBefore = (yield* outbox.sent).length;

          const accepted = yield* client.transactional.send({
            headers: {},
            params,
            payload: {
              html: "<p>Hello {{ first_name | default: 'there' }}, reset code for {{ email }}: <strong>{{ code }}</strong></p>",
              replyTo: "help@inline.example",
              subject: "Reset for {{ first_name }}\r\nBcc: evil@example.com",
              to: recipient,
              variables: {
                code: 4829,
                first_name: "<b>Ada</b>",
              },
            },
          });

          assert.isTrue(accepted.id.startsWith("trx_"));
          assert.strictEqual(accepted.status, "queued");

          const contacts = yield* client.contacts.list({ params, query: {} });
          assert.strictEqual(contacts.total, 0);

          const queued = yield* client.transactional.get({
            params: { ...params, messageId: accepted.id },
          });

          assert.strictEqual(queued.status, "queued");
          assert.strictEqual(queued.to, recipient);
          assert.deepStrictEqual(queued.from, {
            email: "noreply@inline.example",
            name: "Acme Support",
          });
          assert.strictEqual(queued.replyTo, "help@inline.example");
          assert.strictEqual(queued.providerConnectionId, connection.id);
          assert.isNull(queued.templateId);
          assert.isNull(queued.sentAt);
          assert.isNull(queued.failedAt);
          assert.isNull(queued.failureReason);
          assert.isNull(queued.failureDetail);

          const deliveredMessages = yield* worker.deliverAll;
          assert.isTrue(
            deliveredMessages.some(
              (message) =>
                message._tag === "SendTransactionalMessage" &&
                message.messageId === accepted.id
            )
          );

          const sentEmails = (yield* outbox.sent).slice(sentBefore);
          assert.lengthOf(sentEmails, 1);

          const [delivered] = sentEmails;
          assert.isDefined(delivered);
          assert.strictEqual(delivered.email.to, recipient);
          assert.strictEqual(
            delivered.email.subject,
            "Reset for <b>Ada</b>Bcc: evil@example.com"
          );
          assert.strictEqual(delivered.email.replyTo, "help@inline.example");
          assert.deepStrictEqual(Object.keys(delivered.email.headers ?? {}), [
            SMTP_FEEDBACK_HEADER,
          ]);
          assert.include(delivered.email.html ?? "", "&lt;b&gt;Ada&lt;/b&gt;");
          assert.include(delivered.email.html ?? "", recipient);
          assert.include(delivered.email.html ?? "", "4829");
          assert.notInclude(delivered.email.html ?? "", "Unsubscribe");
          assert.include(delivered.email.text ?? "", "4829");
          assert.notInclude(delivered.email.text ?? "", "Unsubscribe");

          const sent = yield* client.transactional.get({
            params: { ...params, messageId: accepted.id },
          });

          assert.strictEqual(sent.status, "sent");
          assert.isNotNull(sent.sentAt);
          assert.isNotNull(sent.providerMessageId);
          assert.isNull(sent.failedAt);
        })
    );

    test.effect(
      "renders from a Template with variables and optional subject override, rejects a Template without a subject, and survives Template deletion via ON DELETE SET NULL",
      () =>
        Effect.gen(function* templateSend() {
          const { client, params } = yield* setUpTransactionalOrg(
            "template-trx.example"
          );

          const outbox = yield* SmtpOutbox;
          const worker = yield* QueueWorker;
          const sentBefore = (yield* outbox.sent).length;

          const templateWithSubject = yield* client.templates.create({
            params,
            payload: {
              format: "html",
              html: "<p>Welcome {{ name }}, order #{{ orderId }} confirmed.</p>",
              name: "Order Receipt",
              subject: "Receipt #{{ orderId }}",
            },
          });

          const templateNoSubject = yield* client.templates.create({
            params,
            payload: {
              format: "html",
              html: "<p>Body only</p>",
              name: "Body Only",
            },
          });

          const missingSubject = yield* client.transactional
            .send({
              headers: {},
              params,
              payload: {
                templateId: templateNoSubject.id,
                to: uniqueEmail(),
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(missingSubject._tag, "InvalidTemplateContent");

          const accepted = yield* client.transactional.send({
            headers: {},
            params,
            payload: {
              fromEmail: "billing@template-trx.example",
              fromName: "Billing Desk",
              templateId: templateWithSubject.id,
              to: uniqueEmail(),
              variables: { name: "Grace", orderId: 9012 },
            },
          });

          yield* client.templates.remove({
            params: { ...params, templateId: templateWithSubject.id },
          });

          yield* worker.deliverAll;

          const sentEmails = (yield* outbox.sent).slice(sentBefore);
          assert.lengthOf(sentEmails, 1);
          assert.strictEqual(sentEmails[0]?.email.subject, "Receipt #9012");
          assert.deepStrictEqual(sentEmails[0]?.email.from, {
            email: "billing@template-trx.example",
            name: "Billing Desk",
          });
          assert.include(
            sentEmails[0]?.email.html ?? "",
            "Welcome Grace, order #9012 confirmed."
          );

          const status = yield* client.transactional.get({
            params: { ...params, messageId: accepted.id },
          });

          assert.strictEqual(status.status, "sent");
          assert.isNull(status.templateId);
        })
    );

    test.effect(
      "routes through defaultForTransactional or per-request providerConnectionId override and fails when no transactional default exists",
      () =>
        Effect.gen(function* routingAndDefaults() {
          const { client, connection, params } = yield* setUpTransactionalOrg(
            "routing-trx.example"
          );

          const secondary = yield* client.providerConnections.create({
            params,
            payload: {
              ...SECONDARY_SMTP,
              from: {
                email: "alerts@routing-trx.example",
                name: "Acme Alerts",
              },
            },
          });

          yield* client.providerConnections.makeTransactionalDefault({
            params: { ...params, providerConnectionId: secondary.id },
          });

          const viaDefault = yield* client.transactional.send({
            headers: {},
            params,
            payload: {
              html: "<p>Default transactional</p>",
              subject: "Default",
              to: uniqueEmail(),
            },
          });

          const viaOverride = yield* client.transactional.send({
            headers: {},
            params,
            payload: {
              html: "<p>Override transactional</p>",
              providerConnectionId: connection.id,
              subject: "Override",
              to: uniqueEmail(),
            },
          });

          const defaultRecord = yield* client.transactional.get({
            params: { ...params, messageId: viaDefault.id },
          });

          const overrideRecord = yield* client.transactional.get({
            params: { ...params, messageId: viaOverride.id },
          });

          assert.strictEqual(defaultRecord.providerConnectionId, secondary.id);
          assert.strictEqual(
            defaultRecord.from.email,
            "alerts@routing-trx.example"
          );
          assert.strictEqual(
            overrideRecord.providerConnectionId,
            connection.id
          );
          assert.strictEqual(
            overrideRecord.from.email,
            "noreply@routing-trx.example"
          );

          yield* client.providerConnections.delete({
            params: { ...params, providerConnectionId: secondary.id },
          });

          const noDefaultError = yield* client.transactional
            .send({
              headers: {},
              params,
              payload: {
                html: "<p>Missing default</p>",
                subject: "Missing",
                to: uniqueEmail(),
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(noDefaultError._tag, "ProviderConnectionNotFound");

          const inbox = yield* QueueInbox;
          yield* inbox.takeAll;
        })
    );

    test.effect(
      "deduplicates Idempotency-Key per Organization for 24 hours, allows reuse after expiry, and prunes expired keys without deleting messages",
      () =>
        Effect.gen(function* idempotencyLifecycle() {
          const orgA = yield* setUpTransactionalOrg("idem-a.example");
          const orgB = yield* setUpTransactionalOrg("idem-b.example");

          const clockedClientA = yield* clientWithApiKeyAndClock(orgA.apiKey);
          const clockedClientB = yield* clientWithApiKeyAndClock(orgB.apiKey);
          const worker = yield* QueueWorker;
          const outbox = yield* SmtpOutbox;
          const sql = yield* SqlClient.SqlClient;
          const sentBefore = (yield* outbox.sent).length;

          const key = "order-receipt-1001";

          const first = yield* clockedClientA.transactional.send({
            headers: { "idempotency-key": key },
            params: orgA.params,
            payload: {
              html: "<p>First</p>",
              subject: "Order 1001",
              to: uniqueEmail(),
            },
          });

          const replayWhileQueued = yield* clockedClientA.transactional.send({
            headers: { "idempotency-key": key },
            params: orgA.params,
            payload: {
              html: "<p>Retry</p>",
              subject: "Order 1001",
              to: uniqueEmail(),
            },
          });

          assert.strictEqual(replayWhileQueued.id, first.id);
          assert.strictEqual(replayWhileQueued.status, "queued");

          const otherOrg = yield* clockedClientB.transactional.send({
            headers: { "idempotency-key": key },
            params: orgB.params,
            payload: {
              html: "<p>Org B same key</p>",
              subject: "Order 1001",
              to: uniqueEmail(),
            },
          });

          assert.notStrictEqual(otherOrg.id, first.id);

          yield* worker.deliverAll;
          assert.strictEqual((yield* outbox.sent).length - sentBefore, 2);

          const replayAfterSent = yield* clockedClientA.transactional.send({
            headers: { "idempotency-key": key },
            params: orgA.params,
            payload: {
              html: "<p>After sent</p>",
              subject: "Order 1001",
              to: uniqueEmail(),
            },
          });

          assert.strictEqual(replayAfterSent.id, first.id);
          assert.strictEqual(replayAfterSent.status, "sent");

          yield* TestClock.adjust("25 hours");

          const afterExpiry = yield* clockedClientA.transactional.send({
            headers: { "idempotency-key": key },
            params: orgA.params,
            payload: {
              html: "<p>Reused after 24h</p>",
              subject: "Order 1001 retry",
              to: uniqueEmail(),
            },
          });

          assert.notStrictEqual(afterExpiry.id, first.id);

          const pruned = yield* pruneExpiredTransactionalIdempotencyKeys;
          assert.isAtLeast(pruned, 1);

          const stillReadable = yield* clockedClientB.transactional.get({
            params: { ...orgB.params, messageId: otherOrg.id },
          });

          assert.strictEqual(stillReadable.id, otherOrg.id);
          assert.strictEqual(stillReadable.status, "sent");

          const remainingKey = yield* sql<{
            readonly idempotency_key: string | null;
          }>`
          select idempotency_key
          from transactional_messages
          where id = ${otherOrg.id}
        `;

          assert.isNull(remainingKey[0]?.idempotency_key);
          yield* (yield* QueueInbox).takeAll;
        })
    );

    test.effect(
      "ignores Subscriptions, Opt-outs, and manual/unsubscribed Suppressions while blocking hard-bounce, soft-bounce, and complaint Suppressions",
      () =>
        Effect.gen(function* consentBoundary() {
          const { client, params } = yield* setUpTransactionalOrg(
            "consent-trx.example"
          );

          const sql = yield* SqlClient.SqlClient;
          const worker = yield* QueueWorker;
          const outbox = yield* SmtpOutbox;
          const sentBefore = (yield* outbox.sent).length;

          const list = yield* client.lists.create({
            params,
            payload: { name: "Marketing" },
          });

          const optedOutEmail = uniqueEmail();

          const optedOutContact = yield* client.contacts.create({
            params,
            payload: { email: optedOutEmail, listIds: [list.id] },
          });

          yield* client.contacts.unsubscribe({
            params: {
              ...params,
              contactId: optedOutContact.id,
              listId: list.id,
            },
          });

          yield* sql`
          update contacts
          set opted_out_at = now()
          where id = ${optedOutContact.id}
        `;

          const deletedUnsubEmail = uniqueEmail();

          const deletedContact = yield* client.contacts.create({
            params,
            payload: { email: deletedUnsubEmail, listIds: [list.id] },
          });

          yield* client.contacts.unsubscribe({
            params: {
              ...params,
              contactId: deletedContact.id,
              listId: list.id,
            },
          });

          yield* client.contacts.remove({
            params: { ...params, contactId: deletedContact.id },
          });

          const manualSuppressedEmail = uniqueEmail();

          yield* client.suppressions.add({
            params,
            payload: { emails: [manualSuppressedEmail] },
          });

          const allowedAddresses = [
            optedOutEmail,
            deletedUnsubEmail,
            manualSuppressedEmail,
          ];

          for (const address of allowedAddresses) {
            const accepted = yield* client.transactional.send({
              headers: {},
              params,
              payload: {
                html: "<p>Allowed transactional</p>",
                subject: "Password reset",
                to: address,
              },
            });

            assert.strictEqual(accepted.status, "queued");
          }

          yield* worker.deliverAll;
          assert.strictEqual(
            (yield* outbox.sent).length - sentBefore,
            allowedAddresses.length
          );

          const blockedReasons = [
            "hard-bounce",
            "soft-bounce",
            "complaint",
          ] as const;

          for (const [index, reason] of blockedReasons.entries()) {
            const blockedEmail = uniqueEmail();

            yield* sql`
            insert into suppressions (id, organization_id, email, reason)
            values (
              ${`sup_01h455vb4pex5vsknk084sn02${index}`},
              ${params.organizationId},
              ${blockedEmail},
              ${reason}
            )
          `;

            const err = yield* client.transactional
              .send({
                headers: {},
                params,
                payload: {
                  html: "<p>Blocked</p>",
                  subject: "Blocked",
                  to: blockedEmail.toUpperCase(),
                },
              })
              .pipe(Effect.flip);

            assert.strictEqual(err._tag, "RecipientSuppressed");

            if (err._tag === "RecipientSuppressed") {
              assert.strictEqual(err.reason, reason);
            }
          }
        })
    );

    test.effect(
      "uses cached Sending Domain DNS checks for 15 minutes and falls back to live DNS on cache miss or expiry",
      () =>
        Effect.gen(function* dnsCaching() {
          const domain = "cached-dns.example";
          const owner = yield* ownOrganization;
          const { client, params } = owner;

          yield* client.providerConnections.create({
            params,
            payload: {
              ...SMTP_CONNECTION,
              from: { email: `noreply@${domain}`, name: "Acme" },
            },
          });

          const apiKey = yield* client.apiKeys.create({
            params,
            payload: {
              name: "DNS Key",
              scopes: ["transactional:send", "transactional:read"],
            },
          });

          const clockedClient = yield* clientWithApiKeyAndClock(apiKey.token);
          const zone = yield* DnsZone;

          const missingDomain = yield* clockedClient.transactional
            .send({
              headers: {},
              params,
              payload: {
                html: "<p>No domain yet</p>",
                subject: "Test",
                to: uniqueEmail(),
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(missingDomain._tag, "SendingDomainRequired");

          yield* readyDomainRecords(domain);

          const sendingDomain = yield* client.sendingDomains.create({
            params,
            payload: { dkimSelectors: [READY_SELECTOR], domain },
          });

          assert.isNull(sendingDomain.check);

          const first = yield* clockedClient.transactional.send({
            headers: {},
            params,
            payload: {
              html: "<p>Populates cache</p>",
              subject: "First",
              to: uniqueEmail(),
            },
          });

          assert.strictEqual(first.status, "queued");

          const afterFirst = yield* client.sendingDomains.get({
            params: { ...params, sendingDomainId: sendingDomain.id },
          });

          assert.isNotNull(afterFirst.check);
          assert.strictEqual(afterFirst.check?.status, "ready");

          yield* zone.set(`${READY_SELECTOR}._domainkey.${domain}`, []);
          yield* TestClock.adjust("14 minutes");

          const fromCache = yield* clockedClient.transactional.send({
            headers: {},
            params,
            payload: {
              html: "<p>Uses cached DNS</p>",
              subject: "Cached",
              to: uniqueEmail(),
            },
          });

          assert.strictEqual(fromCache.status, "queued");

          yield* TestClock.adjust("2 minutes");

          const expired = yield* clockedClient.transactional
            .send({
              headers: {},
              params,
              payload: {
                html: "<p>Cache expired</p>",
                subject: "Expired",
                to: uniqueEmail(),
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(expired._tag, "SendingDomainNotReady");

          const afterExpiry = yield* client.sendingDomains.get({
            params: { ...params, sendingDomainId: sendingDomain.id },
          });

          assert.strictEqual(afterExpiry.check?.status, "blocked");
          yield* (yield* QueueInbox).takeAll;
        })
    );

    test.effect(
      "honors send_slots throttling, retries transient SendDeferred errors, and records permanent failures",
      () =>
        Effect.gen(function* workerReliabilityAndThrottling() {
          const { client, params } = yield* setUpTransactionalOrg(
            "throttle-trx.example"
          );

          const pacedConnection = yield* client.providerConnections.create({
            params,
            payload: {
              ...SECONDARY_SMTP,
              emailsPerMinute: 60,
              from: { email: "paced@throttle-trx.example", name: "Paced" },
            },
          });

          const outbox = yield* SmtpOutbox;
          const inbox = yield* QueueInbox;
          const worker = yield* QueueWorker;
          const sentBefore = (yield* outbox.sent).length;

          const retryMsg = yield* client.transactional.send({
            headers: {},
            params,
            payload: {
              html: "<p>Retry me</p>",
              providerConnectionId: pacedConnection.id,
              subject: "Retry",
              to: uniqueEmail(),
            },
          });

          yield* outbox.failNextSend(
            new SendDeferred({
              everyEmail: false,
              failed: new SendFailed({
                detail: "451 temporary throttling",
                reason: "unavailable",
              }),
            })
          );

          const queuedMessages = yield* inbox.takeAll;

          const retryQueueMsg = queuedMessages.find(
            (item): item is SendTransactionalMessage =>
              item._tag === "SendTransactionalMessage" &&
              item.messageId === retryMsg.id
          );

          assert.isDefined(retryQueueMsg);

          const deferredErr = yield* worker
            .deliver(retryQueueMsg, 1)
            .pipe(Effect.flip);

          assert.strictEqual(deferredErr._tag, "BatchDeferred");

          const stillQueued = yield* client.transactional.get({
            params: { ...params, messageId: retryMsg.id },
          });

          assert.strictEqual(stillQueued.status, "queued");

          const secondFiber = yield* worker
            .deliver(retryQueueMsg, 2)
            .pipe(Effect.forkChild);

          yield* TestClock.adjust("2 seconds");
          yield* Fiber.join(secondFiber);

          const retriedSent = yield* client.transactional.get({
            params: { ...params, messageId: retryMsg.id },
          });

          assert.strictEqual(retriedSent.status, "sent");
          assert.strictEqual((yield* outbox.sent).length - sentBefore, 1);

          const failMsg = yield* client.transactional.send({
            headers: {},
            params,
            payload: {
              html: "<p>Exhaust retries</p>",
              subject: "Fail",
              to: uniqueEmail(),
            },
          });

          yield* outbox.failNextSend(
            new SendDeferred({
              everyEmail: false,
              failed: new SendFailed({
                detail: "421 still busy",
                reason: "unavailable",
              }),
            })
          );

          const nextMessages = yield* inbox.takeAll;

          const failQueueMsg = nextMessages.find(
            (item): item is SendTransactionalMessage =>
              item._tag === "SendTransactionalMessage" &&
              item.messageId === failMsg.id
          );

          assert.isDefined(failQueueMsg);
          yield* worker.deliver(failQueueMsg, QUEUE_RETRIES + 1);

          const failedRecord = yield* client.transactional.get({
            params: { ...params, messageId: failMsg.id },
          });

          assert.strictEqual(failedRecord.status, "failed");
          assert.strictEqual(failedRecord.failureReason, "unavailable");
          assert.strictEqual(failedRecord.failureDetail, "421 still busy");
          assert.isNotNull(failedRecord.failedAt);
        })
    );

    test.effect(
      "matches SES SNS hard-bounce, complaint, and 3-in-7-day soft-bounce webhooks against transactional_messages idempotently without affecting Campaign totals",
      () =>
        Effect.gen(function* sesWebhookMatching() {
          const { client, connectionId, listId, params, url } = yield* sesSetup;
          const sesOutbox = yield* SesOutbox;
          const worker = yield* QueueWorker;

          const subscriber = uniqueEmail();

          yield* client.contacts.create({
            params,
            payload: { email: subscriber, listIds: [listId] },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: "hello@acme.example" },
              html: "<p>Campaign</p>",
              listIds: [listId],
              providerConnectionId: connectionId,
              subject: "Campaign",
            },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const bouncedEmail = uniqueEmail();

          yield* client.suppressions.add({
            params,
            payload: { emails: [bouncedEmail] },
          });

          const bouncedAccepted = yield* client.transactional.send({
            headers: {},
            params,
            payload: {
              html: "<p>Hard bounce test</p>",
              subject: "Bounce test",
              to: bouncedEmail,
            },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const bouncedMsg = yield* client.transactional.get({
            params: { ...params, messageId: bouncedAccepted.id },
          });

          assert.strictEqual(bouncedMsg.status, "sent");
          assert.isNotNull(bouncedMsg.providerMessageId);

          const firstBounceStatus = yield* postSignedSns(
            url,
            notification(
              sesBounce(bouncedMsg.providerMessageId ?? "", "Permanent")
            )
          );

          assert.strictEqual(firstBounceStatus, 200);

          const duplicateBounceStatus = yield* postSignedSns(
            url,
            notification(
              sesBounce(bouncedMsg.providerMessageId ?? "", "Permanent")
            )
          );

          assert.strictEqual(duplicateBounceStatus, 200);

          const afterBounce = yield* client.transactional.get({
            params: { ...params, messageId: bouncedAccepted.id },
          });

          assert.isNotNull(afterBounce.hardBouncedAt);

          const suppressionsAfterBounce = yield* client.suppressions.list({
            params,
            query: {},
          });

          const bouncedSuppression = suppressionsAfterBounce.suppressions.find(
            (item) => item.email.toLowerCase() === bouncedEmail.toLowerCase()
          );

          assert.strictEqual(bouncedSuppression?.reason, "hard-bounce");

          const unsubscribedEmail = uniqueEmail();

          const deletedContact = yield* client.contacts.create({
            params,
            payload: { email: unsubscribedEmail, listIds: [listId] },
          });

          yield* client.contacts.unsubscribe({
            params: {
              ...params,
              contactId: deletedContact.id,
              listId,
            },
          });

          yield* client.contacts.remove({
            params: { ...params, contactId: deletedContact.id },
          });

          const beforeUnsubBounce = (yield* client.suppressions.list({
            params,
            query: {},
          })).suppressions.find(
            (item) =>
              item.email.toLowerCase() === unsubscribedEmail.toLowerCase()
          );

          assert.strictEqual(beforeUnsubBounce?.reason, "unsubscribed");

          const unsubBounceAccepted = yield* client.transactional.send({
            headers: {},
            params,
            payload: {
              html: "<p>Allowed despite unsubscribed suppression</p>",
              subject: "Receipt",
              to: unsubscribedEmail,
            },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const unsubBounceMsg = yield* client.transactional.get({
            params: { ...params, messageId: unsubBounceAccepted.id },
          });

          assert.strictEqual(unsubBounceMsg.status, "sent");

          assert.strictEqual(
            yield* postSignedSns(
              url,
              notification(
                sesBounce(unsubBounceMsg.providerMessageId ?? "", "Permanent")
              )
            ),
            200
          );

          const blockedAfterUnsubUpgrade = yield* client.transactional
            .send({
              headers: {},
              params,
              payload: {
                html: "<p>Must be blocked after bounce upgrade</p>",
                subject: "Blocked",
                to: unsubscribedEmail,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            blockedAfterUnsubUpgrade._tag,
            "RecipientSuppressed"
          );

          if (blockedAfterUnsubUpgrade._tag === "RecipientSuppressed") {
            assert.strictEqual(blockedAfterUnsubUpgrade.reason, "hard-bounce");
          }

          const complainedEmail = uniqueEmail();

          const complainedAccepted = yield* client.transactional.send({
            headers: {},
            params,
            payload: {
              html: "<p>Complaint test</p>",
              subject: "Complaint",
              to: complainedEmail,
            },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const complainedMsg = yield* client.transactional.get({
            params: { ...params, messageId: complainedAccepted.id },
          });

          assert.strictEqual(
            yield* postSignedSns(
              url,
              notification(sesComplaint(complainedMsg.providerMessageId ?? ""))
            ),
            200
          );

          const afterComplaint = yield* client.transactional.get({
            params: { ...params, messageId: complainedAccepted.id },
          });

          assert.isNotNull(afterComplaint.complainedAt);

          const softBounceEmail = uniqueEmail();

          for (let count = 1; count <= 3; count += 1) {
            const accepted = yield* client.transactional.send({
              headers: {},
              params,
              payload: {
                html: `<p>Soft bounce ${count}</p>`,
                subject: `Soft bounce ${count}`,
                to: softBounceEmail,
              },
            });

            yield* TestClock.withLive(worker.deliverAll);

            const sent = yield* client.transactional.get({
              params: { ...params, messageId: accepted.id },
            });

            assert.strictEqual(
              yield* postSignedSns(
                url,
                notification(
                  sesBounce(sent.providerMessageId ?? "", "Transient")
                )
              ),
              200
            );

            const updated = yield* client.transactional.get({
              params: { ...params, messageId: accepted.id },
            });

            assert.isNotNull(updated.softBouncedAt);
          }

          const blockedAfterThirdSoftBounce = yield* client.transactional
            .send({
              headers: {},
              params,
              payload: {
                html: "<p>Should be blocked now</p>",
                subject: "Blocked",
                to: softBounceEmail,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            blockedAfterThirdSoftBounce._tag,
            "RecipientSuppressed"
          );

          if (blockedAfterThirdSoftBounce._tag === "RecipientSuppressed") {
            assert.strictEqual(
              blockedAfterThirdSoftBounce.reason,
              "soft-bounce"
            );
          }

          const report = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(report.sent, 1);
          assert.strictEqual(report.bounced, 0);
          assert.strictEqual(report.hardBounced, 0);
          assert.strictEqual(report.softBounced, 0);
          assert.strictEqual(report.complained, 0);
          assert.isAtLeast((yield* sesOutbox.sent).length, 6);
        })
    );

    test.effect(
      "enforces transactional:send and transactional:read API key scopes",
      () =>
        Effect.gen(function* scopeEnforcement() {
          const { client, params } =
            yield* setUpTransactionalOrg("scopes-trx.example");

          const sendOnlyKey = yield* client.apiKeys.create({
            params,
            payload: { name: "Send Only", scopes: ["transactional:send"] },
          });

          const readOnlyKey = yield* client.apiKeys.create({
            params,
            payload: { name: "Read Only", scopes: ["transactional:read"] },
          });

          const sendClient = yield* clientWithApiKey(sendOnlyKey.token);
          const readClient = yield* clientWithApiKey(readOnlyKey.token);

          const accepted = yield* sendClient.transactional.send({
            headers: {},
            params,
            payload: {
              html: "<p>Scoped send</p>",
              subject: "Scoped",
              to: uniqueEmail(),
            },
          });

          const sendCannotRead = yield* sendClient.transactional
            .get({ params: { ...params, messageId: accepted.id } })
            .pipe(Effect.flip);

          assert.strictEqual(sendCannotRead._tag, "InsufficientScope");

          if (sendCannotRead._tag === "InsufficientScope") {
            assert.strictEqual(sendCannotRead.required, "transactional:read");
          }

          const readMessage = yield* readClient.transactional.get({
            params: { ...params, messageId: accepted.id },
          });

          assert.strictEqual(readMessage.id, accepted.id);

          const readCannotSend = yield* readClient.transactional
            .send({
              headers: {},
              params,
              payload: {
                html: "<p>Denied</p>",
                subject: "Denied",
                to: uniqueEmail(),
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(readCannotSend._tag, "InsufficientScope");

          if (readCannotSend._tag === "InsufficientScope") {
            assert.strictEqual(readCannotSend.required, "transactional:send");
          }

          const sendCannotList = yield* sendClient.transactional
            .list({ params, query: {} })
            .pipe(Effect.flip);

          assert.strictEqual(sendCannotList._tag, "InsufficientScope");

          if (sendCannotList._tag === "InsufficientScope") {
            assert.strictEqual(sendCannotList.required, "transactional:read");
          }

          const listed = yield* readClient.transactional.list({
            params,
            query: {},
          });

          assert.strictEqual(listed.total, 1);
          assert.strictEqual(listed.messages[0]?.id, accepted.id);

          yield* (yield* QueueInbox).takeAll;
        })
    );

    test.effect(
      "lists Transactional Messages newest first with cursor paging and filters by status, templateId, and escaped search",
      () =>
        Effect.gen(function* listAndFilterTransactional() {
          const { client, connection, params } =
            yield* setUpTransactionalOrg("list-trx.example");

          const sql = yield* SqlClient.SqlClient;
          const totalRows = PAGE_SIZE + 5;

          for (let index = 0; index < totalRows; index += 1) {
            const id = makeOrderedTrxId(index);

            yield* sql`
              insert into transactional_messages (
                id,
                organization_id,
                to_email,
                from_name,
                from_email,
                subject,
                html,
                text,
                provider_connection_id,
                status
              )
              values (
                ${id},
                ${params.organizationId},
                ${`user${index}@list-trx.example`},
                ${"Acme Support"},
                ${"noreply@list-trx.example"},
                ${`Paged message ${index}`},
                ${"<p>Paged</p>"},
                ${"Paged"},
                ${connection.id},
                ${"queued"}
              )
            `;
          }

          const firstPage = yield* client.transactional.list({
            params,
            query: {},
          });

          assert.strictEqual(firstPage.total, totalRows);
          assert.strictEqual(firstPage.start, 0);
          assert.isNull(firstPage.previous);
          assert.isNotNull(firstPage.next);
          assert.lengthOf(firstPage.messages, PAGE_SIZE);
          assert.strictEqual(
            firstPage.messages[0]?.id,
            makeOrderedTrxId(totalRows - 1)
          );
          assert.strictEqual(
            firstPage.messages.at(-1)?.id,
            makeOrderedTrxId(5)
          );

          const secondPage = yield* client.transactional.list({
            params,
            query: { after: firstPage.next ?? undefined },
          });

          assert.strictEqual(secondPage.total, totalRows);
          assert.strictEqual(secondPage.start, PAGE_SIZE);
          assert.isNull(secondPage.next);
          assert.isNotNull(secondPage.previous);
          assert.lengthOf(secondPage.messages, 5);
          assert.strictEqual(secondPage.messages[0]?.id, makeOrderedTrxId(4));
          assert.strictEqual(
            secondPage.messages.at(-1)?.id,
            makeOrderedTrxId(0)
          );

          const backToFirst = yield* client.transactional.list({
            params,
            query: { before: secondPage.previous ?? undefined },
          });

          assert.strictEqual(backToFirst.total, totalRows);
          assert.strictEqual(backToFirst.start, 0);
          assert.isNull(backToFirst.previous);
          assert.lengthOf(backToFirst.messages, PAGE_SIZE);
          assert.strictEqual(
            backToFirst.messages[0]?.id,
            makeOrderedTrxId(totalRows - 1)
          );

          const templateA = yield* client.templates.create({
            params,
            payload: {
              format: "html",
              html: "<p>Template A</p>",
              name: "Template A",
              subject: "Receipt A",
            },
          });

          const templateB = yield* client.templates.create({
            params,
            payload: {
              format: "html",
              html: "<p>Template B</p>",
              name: "Template B",
              subject: "Alert B",
            },
          });

          const msgA = yield* client.transactional.send({
            headers: {},
            params,
            payload: {
              subject: "Special 100%_deal receipt",
              templateId: templateA.id,
              to: "vip_buyer@list-trx.example",
            },
          });

          const msgB = yield* client.transactional.send({
            headers: {},
            params,
            payload: {
              subject: "Security alert 1000Xdeal",
              templateId: templateB.id,
              to: "ops@list-trx.example",
            },
          });

          yield* (yield* QueueWorker).deliverAll;

          const sentOnly = yield* client.transactional.list({
            params,
            query: { status: "sent" },
          });

          assert.strictEqual(sentOnly.total, 2);
          assert.deepStrictEqual(
            sentOnly.messages.map((message) => message.id),
            [msgB.id, msgA.id]
          );

          const queuedOnly = yield* client.transactional.list({
            params,
            query: { status: "queued" },
          });

          assert.strictEqual(queuedOnly.total, totalRows);

          const byTemplateA = yield* client.transactional.list({
            params,
            query: { templateId: templateA.id },
          });

          assert.strictEqual(byTemplateA.total, 1);
          assert.strictEqual(byTemplateA.messages[0]?.id, msgA.id);

          const byEmail = yield* client.transactional.list({
            params,
            query: { search: "VIP_BUYER@LIST-TRX.EXAMPLE" },
          });

          assert.strictEqual(byEmail.total, 1);
          assert.strictEqual(byEmail.messages[0]?.id, msgA.id);

          const byEscapedSubject = yield* client.transactional.list({
            params,
            query: { search: "100%_deal" },
          });

          assert.strictEqual(byEscapedSubject.total, 1);
          assert.strictEqual(byEscapedSubject.messages[0]?.id, msgA.id);

          const byId = yield* client.transactional.list({
            params,
            query: { search: msgB.id },
          });

          assert.strictEqual(byId.total, 1);
          assert.strictEqual(byId.messages[0]?.id, msgB.id);
        })
    );
  }
);
