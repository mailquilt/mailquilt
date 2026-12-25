import { assert, layer } from "@effect/vitest";
import { MailquiltApi } from "@repo/contract";
import { QueueInbox, SesOutbox, SystemMailerOutbox } from "@repo/core/testing";
import {
  campaignAutoPausedEmailSubject,
  newContactId,
  newSubscriptionId,
  SAMPLE_FIRST_WAIT_MINUTES,
} from "@repo/domain";
import type { CampaignId, ListId, OrganizationId } from "@repo/domain";
import { sesBounce, sesComplaint } from "@repo/providers/testing";
import { DateTime, Effect, Stream } from "effect";
import { SecureRandom } from "effect/crypto";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { newList } from "./campaign-emails.ts";
import { APP_URL, AppFetchWithClock, QueueWorker, TestApp } from "./harness.ts";
import {
  nextSnsMessageId,
  notification,
  postSignedSns,
  sesSetup,
} from "./sns-helpers.ts";
import type { SesOrganization } from "./sns-helpers.ts";

const SMTP_ACCOUNT = {
  from: { email: "hello@acme.example" },
  name: "Postmark SMTP",
  provider: "smtp",
  smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
} as const;

const seedSubscribedContacts = (
  organizationId: OrganizationId,
  listId: ListId,
  prefix: string,
  count: number
) =>
  Effect.gen(function* seedContacts() {
    const sql = yield* SqlClient.SqlClient;
    const emails: string[] = [];

    const contactIds = yield* Effect.all(
      Array.from({ length: count }, () => newContactId)
    ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

    const subscriptionIds = yield* Effect.all(
      Array.from({ length: count }, () => newSubscriptionId)
    ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

    for (let index = 0; index < count; index += 1) {
      emails.push(`${prefix}-${index}@example.com`);
    }

    yield* sql`
      insert into contacts (id, organization_id, email)
      select id, ${organizationId}, email
      from unnest(${contactIds}::text[], ${emails}::text[]) as t(id, email)
    `;

    yield* sql`
      insert into subscriptions (id, organization_id, list_id, contact_id, status, consent_source, consented_at)
      select sub_id, ${organizationId}, ${listId}, contact_id, 'subscribed', 'member', now()
      from unnest(${subscriptionIds}::text[], ${contactIds}::text[]) as t(sub_id, contact_id)
    `;

    return emails;
  });

const sentMessageIdsFor = (subject: string) =>
  Effect.gen(function* messageIds() {
    const sent = yield* (yield* SesOutbox).sent;
    const result: { readonly email: string; readonly messageId: string }[] = [];

    for (const [index, entry] of sent.entries()) {
      if (entry.email.subject === subject) {
        result.push({ email: entry.email.to, messageId: `ses-${index + 1}` });
      }
    }

    return result;
  });

const NO_EXCLUDED_LISTS: readonly ListId[] = [];

const createSesCampaign = (
  owner: SesOrganization,
  options: {
    readonly listId?: ListId;
    readonly sampleFirst?: boolean;
    readonly subject: string;
  }
) => {
  const basePayload = {
    excludedListIds: NO_EXCLUDED_LISTS,
    from: { email: "news@acme.example" },
    html: "<p>Hello!</p>",
    listIds: [options.listId ?? owner.listId],
    providerConnectionId: owner.connectionId,
    subject: options.subject,
  };

  return owner.client.campaigns.create({
    params: owner.params,
    payload:
      options.sampleFirst === undefined
        ? basePayload
        : { ...basePayload, sampleFirst: options.sampleFirst },
  });
};

const waitForSentCount = (owner: SesOrganization, campaignId: CampaignId) =>
  owner.client.campaigns.get({
    params: { ...owner.params, campaignId },
  });

const clockedApiClient = (token: string) =>
  Effect.gen(function* makeClockedApiClient() {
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

const MINUTE_MS = 60_000;

layer(TestApp, { timeout: "2 minutes" })(
  "Campaign auto-pause and Sample-first guardrails",
  (test) => {
    test.effect(
      "never auto-pauses below 100 sends even on high bounce and complaint rates",
      () =>
        Effect.gen(function* belowHundredNeverPauses() {
          const owner = yield* sesSetup;
          const outbox = yield* SystemMailerOutbox;
          const inbox = yield* QueueInbox;
          const worker = yield* QueueWorker;
          const list = yield* newList(owner, "Below 100");

          const emails = yield* seedSubscribedContacts(
            owner.params.organizationId,
            list.id,
            "below100",
            150
          );

          const subject = `Below 100 ${nextSnsMessageId()}`;

          const campaign = yield* createSesCampaign(owner, {
            listId: list.id,
            subject,
          });

          yield* owner.client.campaigns.send({
            params: { ...owner.params, campaignId: campaign.id },
          });

          // WARNING: unsubscribe 1 contact in batch 0 so batch 0 records 99 sent + 1 failed while batch 1 stays queued (`status = 'sending'`).
          const [firstEmail = ""] = emails;

          const contactPage = yield* owner.client.contacts.list({
            params: owner.params,
            query: { search: firstEmail },
          });

          const [firstContact] = contactPage.contacts;

          assert.isDefined(firstContact);

          yield* owner.client.contacts.unsubscribe({
            params: {
              ...owner.params,
              contactId: firstContact.id,
              listId: list.id,
            },
          });

          const due = yield* inbox.takeAll;

          const campaignBatches = due.filter(
            (msg) =>
              msg._tag === "SendCampaignBatch" && msg.campaignId === campaign.id
          );

          assert.lengthOf(campaignBatches, 2);

          const [batch0] = campaignBatches;

          assert.isDefined(batch0);

          yield* TestClock.withLive(worker.deliver(batch0));

          const mid = yield* waitForSentCount(owner, campaign.id);

          assert.strictEqual(mid.status, "sending");
          assert.strictEqual(mid.recipients.sent, 99);
          assert.strictEqual(mid.recipients.failed, 1);

          const alertsBefore = (yield* outbox.sent).length;
          const messageIds = yield* sentMessageIdsFor(subject);

          assert.lengthOf(messageIds, 99);

          for (const target of messageIds.slice(0, 10)) {
            const status = yield* postSignedSns(
              owner.url,
              notification(sesBounce(target.messageId, "Permanent"))
            );

            assert.strictEqual(status, 200);
          }

          for (const target of messageIds.slice(10, 12)) {
            const status = yield* postSignedSns(
              owner.url,
              notification(sesComplaint(target.messageId))
            );

            assert.strictEqual(status, 200);
          }

          const after = yield* waitForSentCount(owner, campaign.id);

          const report = yield* owner.client.campaigns.report({
            params: { ...owner.params, campaignId: campaign.id },
          });

          assert.strictEqual(after.status, "sending");
          assert.isNull(after.pauseReason);
          assert.isNull(after.pauseDetail);
          assert.strictEqual(report.hardBounced, 10);
          assert.strictEqual(report.complained, 2);
          assert.strictEqual((yield* outbox.sent).length, alertsBefore);
        })
    );

    test.effect(
      "auto-pauses at >= 0.2% complaints once sent >= 100, stops in-flight batches, alerts owners once, and manual Resume overrides auto-pause",
      () =>
        Effect.gen(function* complaintSpikeAutoPauses() {
          const owner = yield* sesSetup;
          const outbox = yield* SystemMailerOutbox;
          const inbox = yield* QueueInbox;
          const worker = yield* QueueWorker;
          const list = yield* newList(owner, "Complaint Spike");

          yield* seedSubscribedContacts(
            owner.params.organizationId,
            list.id,
            "comp",
            250
          );

          const subject = `Complaint Spike ${nextSnsMessageId()}`;

          const campaign = yield* createSesCampaign(owner, {
            listId: list.id,
            subject,
          });

          yield* owner.client.campaigns.send({
            params: { ...owner.params, campaignId: campaign.id },
          });

          const batches = (yield* inbox.takeAll).filter(
            (msg) =>
              msg._tag === "SendCampaignBatch" && msg.campaignId === campaign.id
          );

          assert.lengthOf(batches, 3);

          const [batch0, batch1, batch2] = batches;

          assert.isDefined(batch0);
          assert.isDefined(batch1);
          assert.isDefined(batch2);

          yield* TestClock.withLive(worker.deliver(batch0));
          yield* TestClock.withLive(worker.deliver(batch1));

          const mid = yield* waitForSentCount(owner, campaign.id);

          assert.strictEqual(mid.status, "sending");
          assert.strictEqual(mid.recipients.sent, 200);

          const alertsBefore = (yield* outbox.sent).length;
          const messageIds = yield* sentMessageIdsFor(subject);

          assert.lengthOf(messageIds, 200);

          const [first, second, third] = messageIds;

          assert.isDefined(first);
          assert.isDefined(second);
          assert.isDefined(third);

          const [status1, status2] = yield* Effect.all(
            [
              postSignedSns(
                owner.url,
                notification(sesComplaint(first.messageId))
              ),
              postSignedSns(
                owner.url,
                notification(sesComplaint(second.messageId))
              ),
            ],
            { concurrency: "unbounded" }
          );

          assert.strictEqual(status1, 200);
          assert.strictEqual(status2, 200);

          const paused = yield* waitForSentCount(owner, campaign.id);

          assert.strictEqual(paused.status, "paused");
          assert.strictEqual(paused.pauseReason, "complaint-rate");
          assert.isNotNull(paused.pauseDetail);
          assert.include(paused.pauseDetail ?? "", "0.2%");

          const newAlerts = (yield* outbox.sent).slice(alertsBefore);

          assert.lengthOf(newAlerts, 1);

          const [alert] = newAlerts;

          const [ownerMember] = yield* owner.client.members.list({
            params: owner.params,
          });

          const org = yield* owner.client.organizations.get({
            params: owner.params,
          });

          assert.strictEqual(alert?.to, ownerMember?.email);
          assert.strictEqual(
            alert?.subject,
            campaignAutoPausedEmailSubject(org.name)
          );
          assert.include(alert?.text ?? "", subject);
          assert.include(alert?.text ?? "", "50 unsent");
          assert.notInclude(alert?.text ?? "", first.email);

          // WARNING: in-flight batch 2 must stop immediately when claimed on a paused Campaign.
          yield* TestClock.withLive(worker.deliver(batch2));
          assert.lengthOf(yield* sentMessageIdsFor(subject), 200);

          const duplicate = yield* owner.client.campaigns.duplicate({
            params: { ...owner.params, campaignId: campaign.id },
          });

          assert.strictEqual(duplicate.status, "draft");
          assert.isNull(duplicate.pauseReason);
          assert.isNull(duplicate.pauseDetail);

          const resumed = yield* owner.client.campaigns.resume({
            params: { ...owner.params, campaignId: campaign.id },
          });

          assert.strictEqual(resumed.status, "sending");
          assert.isNull(resumed.pauseReason);
          assert.isNull(resumed.pauseDetail);

          // WARNING: after explicit manual Resume, another single complaint must not immediately re-pause the overridden Campaign.
          const afterOverrideStatus = yield* postSignedSns(
            owner.url,
            notification(sesComplaint(third.messageId))
          );

          assert.strictEqual(afterOverrideStatus, 200);

          const stillSending = yield* waitForSentCount(owner, campaign.id);

          assert.strictEqual(stillSending.status, "sending");

          yield* TestClock.withLive(worker.deliverAll);

          const completed = yield* waitForSentCount(owner, campaign.id);

          assert.strictEqual(completed.status, "sent");
          assert.strictEqual(completed.recipients.sent, 250);

          const updatedList = yield* owner.client.lists.get({
            params: { ...owner.params, listId: list.id },
          });

          assert.isNotNull(updatedList.lastSentAt);
        })
    );

    test.effect(
      "auto-pauses at >= 5% hard bounces once sent >= 100 and stays sending at 4%",
      () =>
        Effect.gen(function* hardBounceSpikeAutoPauses() {
          const owner = yield* sesSetup;
          const outbox = yield* SystemMailerOutbox;
          const inbox = yield* QueueInbox;
          const worker = yield* QueueWorker;
          const list = yield* newList(owner, "Bounce Spike");

          yield* seedSubscribedContacts(
            owner.params.organizationId,
            list.id,
            "bounce",
            200
          );

          const subject = `Bounce Spike ${nextSnsMessageId()}`;

          const campaign = yield* createSesCampaign(owner, {
            listId: list.id,
            subject,
          });

          yield* owner.client.campaigns.send({
            params: { ...owner.params, campaignId: campaign.id },
          });

          const [batch0, batch1] = (yield* inbox.takeAll).filter(
            (msg) =>
              msg._tag === "SendCampaignBatch" && msg.campaignId === campaign.id
          );

          assert.isDefined(batch0);
          assert.isDefined(batch1);

          yield* TestClock.withLive(worker.deliver(batch0));

          const alertsBefore = (yield* outbox.sent).length;
          const messageIds = yield* sentMessageIdsFor(subject);

          assert.lengthOf(messageIds, 100);

          for (const target of messageIds.slice(0, 4)) {
            yield* postSignedSns(
              owner.url,
              notification(sesBounce(target.messageId, "Permanent"))
            );
          }

          const atFourPercent = yield* waitForSentCount(owner, campaign.id);

          assert.strictEqual(atFourPercent.status, "sending");
          assert.isNull(atFourPercent.pauseReason);
          assert.strictEqual((yield* outbox.sent).length, alertsBefore);

          const fifth = messageIds.at(4);

          assert.isDefined(fifth);

          yield* postSignedSns(
            owner.url,
            notification(sesBounce(fifth.messageId, "Permanent"))
          );

          const paused = yield* waitForSentCount(owner, campaign.id);

          assert.strictEqual(paused.status, "paused");
          assert.strictEqual(paused.pauseReason, "hard-bounce-rate");
          assert.include(paused.pauseDetail ?? "", "5.0%");
          assert.strictEqual((yield* outbox.sent).length, alertsBefore + 1);

          yield* TestClock.withLive(worker.deliver(batch1));
          assert.lengthOf(yield* sentMessageIdsFor(subject), 100);
        })
    );

    test.effect(
      "gates Sample-first strictly to SES (SMTP coerces to false) and skips automatically below 200 recipients",
      () =>
        Effect.gen(function* sampleFirstGatingAndThreshold() {
          const owner = yield* sesSetup;
          const worker = yield* QueueWorker;

          const smtp = yield* owner.client.providerConnections.create({
            params: owner.params,
            payload: SMTP_ACCOUNT,
          });

          const smtpDraft = yield* owner.client.campaigns.create({
            params: owner.params,
            payload: {
              excludedListIds: [],
              from: { email: "news@acme.example" },
              html: "<p>SMTP</p>",
              listIds: [owner.listId],
              providerConnectionId: smtp.id,
              sampleFirst: true,
              subject: "SMTP sample attempt",
            },
          });

          assert.isFalse(smtpDraft.sampleFirst);

          const smallList = yield* newList(owner, "Small 199");

          yield* seedSubscribedContacts(
            owner.params.organizationId,
            smallList.id,
            "small",
            199
          );

          const subject = `Small Sample ${nextSnsMessageId()}`;

          const smallCampaign = yield* createSesCampaign(owner, {
            listId: smallList.id,
            sampleFirst: true,
            subject,
          });

          assert.isTrue(smallCampaign.sampleFirst);

          const started = yield* owner.client.campaigns.send({
            params: { ...owner.params, campaignId: smallCampaign.id },
          });

          assert.isFalse(started.sampleFirst);
          assert.isNull(started.sampleSize);
          assert.isNull(started.sampleEvaluateAt);

          yield* TestClock.withLive(worker.deliverAll);

          const finished = yield* waitForSentCount(owner, smallCampaign.id);

          assert.strictEqual(finished.status, "sent");
          assert.strictEqual(finished.recipients.sent, 199);
          assert.isFalse(finished.sampleFirst);
          assert.isNull(finished.sampleSize);
          assert.isNull(finished.sampleEvaluatedAt);
        })
    );

    test.effect(
      "sends clamped 5% sample first on SES (>= 200), waits 30 minutes via startAfter, auto-dispatches remainder when healthy, and duplicates cleanly",
      () =>
        Effect.gen(function* sampleFirstHealthyPath() {
          const owner = yield* sesSetup;
          const worker = yield* QueueWorker;
          const inbox = yield* QueueInbox;
          const list = yield* newList(owner, "Sample Healthy");

          yield* seedSubscribedContacts(
            owner.params.organizationId,
            list.id,
            "healthy",
            220
          );

          const subject = `Sample Healthy ${nextSnsMessageId()}`;

          const draft = yield* createSesCampaign(owner, {
            listId: list.id,
            sampleFirst: true,
            subject,
          });

          assert.isTrue(draft.sampleFirst);

          const started = yield* owner.client.campaigns.send({
            params: { ...owner.params, campaignId: draft.id },
          });

          assert.strictEqual(started.status, "sending");
          assert.strictEqual(started.recipients.total, 220);
          assert.strictEqual(started.sampleSize, 100);
          assert.isNull(started.sampleEvaluateAt);
          assert.isNull(started.sampleEvaluatedAt);

          const beforeSampleFinish = Date.now();

          yield* TestClock.withLive(worker.deliverAll);

          const waiting = yield* waitForSentCount(owner, draft.id);

          assert.strictEqual(waiting.status, "sending");
          assert.strictEqual(waiting.recipients.sent, 100);
          assert.strictEqual(waiting.sampleSize, 100);
          assert.isNotNull(waiting.sampleEvaluateAt);
          assert.isNull(waiting.sampleEvaluatedAt);

          const evaluateAt = waiting.sampleEvaluateAt;

          assert.isNotNull(evaluateAt);

          const delayMs =
            DateTime.toEpochMillis(evaluateAt) - beforeSampleFinish;

          assert.isAtLeast(
            delayMs,
            (SAMPLE_FIRST_WAIT_MINUTES - 1) * MINUTE_MS
          );
          assert.isAtMost(delayMs, (SAMPLE_FIRST_WAIT_MINUTES + 1) * MINUTE_MS);

          const sampleSent = yield* sentMessageIdsFor(subject);

          assert.lengthOf(sampleSent, 100);

          // WARNING: 4 hard bounces (4% < 5%) during the 30-minute hold must keep the Campaign healthy and waiting.
          for (const target of sampleSent.slice(0, 4)) {
            yield* postSignedSns(
              owner.url,
              notification(sesBounce(target.messageId, "Permanent"))
            );
          }

          yield* TestClock.setTime(
            DateTime.toEpochMillis(evaluateAt) - MINUTE_MS
          );

          const beforeDue = yield* inbox.takeAll;

          assert.lengthOf(beforeDue, 0);

          yield* TestClock.adjust("1 minute");

          const evalMessages = yield* inbox.takeAll;

          assert.lengthOf(evalMessages, 1);
          assert.strictEqual(evalMessages[0]?._tag, "EvaluateCampaignSample");

          const [evalMessage] = evalMessages;

          assert.isDefined(evalMessage);

          yield* worker.deliver(evalMessage);

          const afterEval = yield* waitForSentCount(owner, draft.id);

          assert.strictEqual(afterEval.status, "sending");
          assert.isNotNull(afterEval.sampleEvaluatedAt);

          yield* TestClock.withLive(worker.deliverAll);

          const completed = yield* waitForSentCount(owner, draft.id);

          assert.strictEqual(completed.status, "sent");
          assert.strictEqual(completed.recipients.sent, 220);

          const updatedList = yield* owner.client.lists.get({
            params: { ...owner.params, listId: list.id },
          });

          assert.isNotNull(updatedList.lastSentAt);

          const copied = yield* owner.client.campaigns.duplicate({
            params: { ...owner.params, campaignId: draft.id },
          });

          assert.isTrue(copied.sampleFirst);
          assert.isNull(copied.sampleSize);
          assert.isNull(copied.sampleEvaluateAt);
          assert.isNull(copied.sampleEvaluatedAt);
          assert.isNull(copied.pauseReason);
          assert.isNull(copied.pauseDetail);
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "auto-pauses with sample-failed and alerts owners when 30-minute sample check exceeds limits, and manual Resume dispatches the remainder",
      () =>
        Effect.gen(function* sampleFirstUnhealthyPath() {
          const owner = yield* sesSetup;
          const outbox = yield* SystemMailerOutbox;
          const worker = yield* QueueWorker;
          const inbox = yield* QueueInbox;
          const list = yield* newList(owner, "Sample Failed");

          yield* seedSubscribedContacts(
            owner.params.organizationId,
            list.id,
            "unhealthy",
            220
          );

          const subject = `Sample Failed ${nextSnsMessageId()}`;

          const draft = yield* createSesCampaign(owner, {
            listId: list.id,
            sampleFirst: true,
            subject,
          });

          yield* owner.client.campaigns.send({
            params: { ...owner.params, campaignId: draft.id },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const waiting = yield* waitForSentCount(owner, draft.id);
          const evaluateAt = waiting.sampleEvaluateAt;

          assert.strictEqual(waiting.status, "sending");
          assert.strictEqual(waiting.recipients.sent, 100);
          assert.isNotNull(evaluateAt);

          const alertsBefore = (yield* outbox.sent).length;
          const sampleSent = yield* sentMessageIdsFor(subject);

          assert.lengthOf(sampleSent, 100);

          // WARNING: 5 hard bounces (5.0% >= 5%) during the 30-minute hold must trigger `sample-failed` at evaluation.
          for (const target of sampleSent.slice(0, 5)) {
            const status = yield* postSignedSns(
              owner.url,
              notification(sesBounce(target.messageId, "Permanent"))
            );

            assert.strictEqual(status, 200);
          }

          const midReport = yield* owner.client.campaigns.report({
            params: { ...owner.params, campaignId: draft.id },
          });

          assert.strictEqual(midReport.sent, 100);
          assert.strictEqual(midReport.hardBounced, 5);

          // WARNING: still in the 30-minute hold until `EvaluateCampaignSample` runs (zero in-flight sends).
          const stillWaiting = yield* waitForSentCount(owner, draft.id);

          assert.strictEqual(stillWaiting.status, "sending");

          yield* TestClock.setTime(DateTime.toEpochMillis(evaluateAt));

          const [evalMessage] = yield* inbox.takeAll;

          assert.isDefined(evalMessage);
          assert.strictEqual(evalMessage._tag, "EvaluateCampaignSample");

          yield* worker.deliver(evalMessage);

          const paused = yield* waitForSentCount(owner, draft.id);

          assert.strictEqual(paused.status, "paused");
          assert.strictEqual(paused.pauseReason, "sample-failed");
          assert.include(paused.pauseDetail ?? "", "5.0%");
          assert.isNotNull(paused.sampleEvaluatedAt);
          assert.strictEqual(paused.recipients.sent, 100);

          const newAlerts = (yield* outbox.sent).slice(alertsBefore);

          const [ownerMember] = yield* owner.client.members.list({
            params: owner.params,
          });

          assert.lengthOf(newAlerts, 1);
          assert.strictEqual(newAlerts[0]?.to, ownerMember?.email);
          assert.include(newAlerts[0]?.text ?? "", "120 unsent");

          // WARNING: manual Resume overrides the failed sample check and dispatches the remaining 120 contacts.
          const resumed = yield* owner.client.campaigns.resume({
            params: { ...owner.params, campaignId: draft.id },
          });

          assert.strictEqual(resumed.status, "sending");
          assert.isNull(resumed.pauseReason);
          assert.isNull(resumed.pauseDetail);

          yield* TestClock.withLive(worker.deliverAll);

          const completed = yield* waitForSentCount(owner, draft.id);

          assert.strictEqual(completed.status, "sent");
          assert.strictEqual(completed.recipients.sent, 220);
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "stamps lists.lastImportedAt after CSV import and lists.lastSentAt after a Campaign finishes sending",
      () =>
        Effect.gen(function* listImportAndSentTimestamps() {
          const owner = yield* sesSetup;
          const worker = yield* QueueWorker;
          const list = yield* newList(owner, "Imported List");

          assert.isNull(list.lastImportedAt);
          assert.isNull(list.lastSentAt);

          const csv = "email\nalice@example.com\nbob@example.com\n";

          const uploaded = yield* owner.client.contactImports.upload({
            params: owner.params,
            payload: Stream.make(new TextEncoder().encode(csv)),
            query: { filename: "subscribers.csv" },
          });

          yield* owner.client.contactImports.start({
            params: { ...owner.params, importId: uploaded.id },
            payload: {
              listIds: [list.id],
              mapping: {
                emailColumn: 0,
                fields: {},
              },
            },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const afterImport = yield* owner.client.lists.get({
            params: { ...owner.params, listId: list.id },
          });

          assert.isNotNull(afterImport.lastImportedAt);
          assert.isNull(afterImport.lastSentAt);

          const campaign = yield* createSesCampaign(owner, {
            listId: list.id,
            subject: `Post Import ${nextSnsMessageId()}`,
          });

          yield* owner.client.campaigns.send({
            params: { ...owner.params, campaignId: campaign.id },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const afterSend = yield* owner.client.lists.get({
            params: { ...owner.params, listId: list.id },
          });

          assert.isNotNull(afterSend.lastImportedAt);
          assert.isNotNull(afterSend.lastSentAt);
        })
    );

    test.effect(
      "schedules sample evaluation instead of stranding when a Sample-first Campaign is paused as the last sample batch finishes",
      () =>
        Effect.gen(function* resumeAfterFinalSampleBatchPaused() {
          const owner = yield* sesSetup;
          const worker = yield* QueueWorker;
          const inbox = yield* QueueInbox;
          const list = yield* newList(owner, "Sample Pause Last");
          const sql = yield* SqlClient.SqlClient;

          yield* seedSubscribedContacts(
            owner.params.organizationId,
            list.id,
            "last-sample",
            220
          );

          const draft = yield* createSesCampaign(owner, {
            listId: list.id,
            sampleFirst: true,
            subject: `Sample Last Pause ${nextSnsMessageId()}`,
          });

          yield* owner.client.campaigns.send({
            params: { ...owner.params, campaignId: draft.id },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const beforeReset = yield* waitForSentCount(owner, draft.id);

          assert.isNotNull(beforeReset.sampleEvaluateAt);

          yield* TestClock.setTime(
            DateTime.toEpochMillis(beforeReset.sampleEvaluateAt)
          );
          yield* inbox.takeAll;
          yield* TestClock.setTime(0);

          yield* sql`
            update campaigns
            set status = 'paused',
              pause_reason = 'manual',
              sample_evaluate_at = null,
              sample_evaluated_at = null
            where id = ${draft.id}
          `;

          const resumed = yield* owner.client.campaigns.resume({
            params: { ...owner.params, campaignId: draft.id },
          });

          assert.strictEqual(resumed.status, "sending");
          assert.isNotNull(resumed.sampleEvaluateAt);
          assert.isNull(resumed.sampleEvaluatedAt);

          const evaluateAt = resumed.sampleEvaluateAt;

          yield* TestClock.setTime(DateTime.toEpochMillis(evaluateAt));

          const evalMessages = yield* inbox.takeAll;

          assert.lengthOf(evalMessages, 1);

          const [evalMessage] = evalMessages;

          assert.isDefined(evalMessage);
          assert.strictEqual(evalMessage._tag, "EvaluateCampaignSample");

          yield* worker.deliver(evalMessage);
          yield* TestClock.withLive(worker.deliverAll);

          const completed = yield* waitForSentCount(owner, draft.id);

          assert.strictEqual(completed.status, "sent");
          assert.strictEqual(completed.recipients.sent, 220);
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "runs sample evaluation instead of dispatching the full audience when manually paused during hold and resumed after sampleEvaluateAt",
      () =>
        Effect.gen(function* resumeAfterHoldElapsed() {
          const owner = yield* sesSetup;
          const worker = yield* QueueWorker;
          const inbox = yield* QueueInbox;
          const list = yield* newList(owner, "Sample Hold Elapsed");
          const subject = `Sample Hold Elapsed ${nextSnsMessageId()}`;

          yield* seedSubscribedContacts(
            owner.params.organizationId,
            list.id,
            "hold-elapsed",
            220
          );

          const draft = yield* createSesCampaign(owner, {
            listId: list.id,
            sampleFirst: true,
            subject,
          });

          yield* owner.client.campaigns.send({
            params: { ...owner.params, campaignId: draft.id },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const waiting = yield* waitForSentCount(owner, draft.id);
          const evaluateAt = waiting.sampleEvaluateAt;

          assert.isNotNull(evaluateAt);

          const sampleSent = yield* sentMessageIdsFor(subject);

          assert.lengthOf(sampleSent, 100);

          for (const target of sampleSent.slice(0, 5)) {
            const status = yield* postSignedSns(
              owner.url,
              notification(sesBounce(target.messageId, "Permanent"))
            );

            assert.strictEqual(status, 200);
          }

          yield* owner.client.campaigns.pause({
            params: { ...owner.params, campaignId: draft.id },
          });

          yield* TestClock.setTime(
            DateTime.toEpochMillis(evaluateAt) + MINUTE_MS
          );
          yield* inbox.takeAll;

          const apiKey = yield* owner.client.apiKeys.create({
            params: owner.params,
            payload: {
              name: "Clocked Resume Key",
              scopes: ["campaigns:write"],
            },
          });

          const clockedClient = yield* clockedApiClient(apiKey.token);

          const resumed = yield* clockedClient.campaigns.resume({
            params: { ...owner.params, campaignId: draft.id },
          });

          assert.strictEqual(resumed.status, "sending");
          assert.isNull(resumed.sampleEvaluatedAt);

          yield* TestClock.setTime(0);

          const messages = yield* inbox.takeAll;
          const [evalMessage] = messages;

          assert.lengthOf(messages, 1);
          assert.isDefined(evalMessage);
          assert.strictEqual(evalMessage._tag, "EvaluateCampaignSample");

          yield* worker.deliver(evalMessage);

          const evaluated = yield* waitForSentCount(owner, draft.id);

          assert.strictEqual(evaluated.status, "paused");
          assert.strictEqual(evaluated.pauseReason, "sample-failed");
          assert.strictEqual(evaluated.recipients.sent, 100);
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "coerces sampleFirst to false when duplicating a Campaign whose connection is deleted or non-feedback-capable",
      () =>
        Effect.gen(function* duplicateNormalizesSampleFirst() {
          const owner = yield* sesSetup;
          const sql = yield* SqlClient.SqlClient;

          const smtp = yield* owner.client.providerConnections.create({
            params: owner.params,
            payload: SMTP_ACCOUNT,
          });

          const source = yield* createSesCampaign(owner, {
            sampleFirst: true,
            subject: `Sample Duplicate Source ${nextSnsMessageId()}`,
          });

          assert.isTrue(source.sampleFirst);

          yield* sql`
            update campaigns
            set provider_connection_id = ${smtp.id}
            where id = ${source.id}
          `;

          const smtpCopy = yield* owner.client.campaigns.duplicate({
            params: { ...owner.params, campaignId: source.id },
          });

          assert.isFalse(smtpCopy.sampleFirst);

          yield* sql`
            update campaigns
            set provider_connection_id = null
            where id = ${source.id}
          `;

          const nullCopy = yield* owner.client.campaigns.duplicate({
            params: { ...owner.params, campaignId: source.id },
          });

          assert.isFalse(nullCopy.sampleFirst);
        })
    );
  }
);
