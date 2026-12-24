import { assert, layer } from "@effect/vitest";
import {
  CAMPAIGN_DISPATCH_WINDOW_SIZE,
  CAMPAIGN_SCALE_DISPATCH_WINDOW_SIZE,
  CampaignDispatchLaneResolver,
  PrepareCampaignSnapshot,
  QUEUE_RETRIES,
  SEND_BATCH_SIZE,
  SendDeferred,
} from "@repo/core";
import type { QueueMessage, SendCampaignBatch } from "@repo/core";
import { QueueInbox, SesOutbox, SmtpOutbox } from "@repo/core/testing";
import { newContactId, newSubscriptionId, SendFailed } from "@repo/domain";
import type { CampaignId, ListId, OrganizationId } from "@repo/domain";
import {
  Array as Arr,
  Context,
  DateTime,
  Effect,
  Exit,
  Layer,
  pipe,
  Ref,
} from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { adminClient } from "./accounts.ts";
import { newList, sentWith } from "./campaign-emails.ts";
import { makeTestApp, QueueWorker, TestApp } from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";
import { nextSnsMessageId, SES_ACCOUNT } from "./sns-helpers.ts";

const CONNECTION_REFUSED = new SendDeferred({
  everyEmail: true,
  failed: new SendFailed({
    detail: "SMTP refused connection (ECONNREFUSED).",
    reason: "unreachable",
  }),
});

const SMTP_CONNECTION = {
  from: { email: "hello@acme.example" },
  name: "Postmark",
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

const nextDispatchBatchOf = (campaignId: CampaignId) =>
  Effect.gen(function* readCursor() {
    const sql = yield* SqlClient.SqlClient;

    const [row] = yield* sql<{ readonly next_dispatch_batch: number }>`
      select next_dispatch_batch
      from campaigns
      where id = ${campaignId}
    `;

    return row?.next_dispatch_batch;
  });

const setupSmtpOrganization = (name: string) =>
  Effect.gen(function* setupOrg() {
    const client = yield* adminClient;

    const organization = yield* client.organizations.create({
      payload: { name },
    });

    const params = { organizationId: organization.id };
    const owner = { client, params };

    yield* client.organizations.updatePostalAddress({
      params,
      payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
    });

    const [, connection, list] = yield* Effect.all(
      [
        addReadySendingDomain(owner),
        client.providerConnections.create({
          params,
          payload: SMTP_CONNECTION,
        }),
        newList(owner, `${name} Subscribers`),
      ],
      { concurrency: 3 }
    );

    return { ...owner, connection, list };
  });

const setupSesOrganization = (name: string) =>
  Effect.gen(function* setupSesOrg() {
    const client = yield* adminClient;

    const organization = yield* client.organizations.create({
      payload: { name },
    });

    const params = { organizationId: organization.id };
    const owner = { client, params };

    yield* client.organizations.updatePostalAddress({
      params,
      payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
    });

    const [, connection, list] = yield* Effect.all(
      [
        addReadySendingDomain(owner),
        client.providerConnections.create({
          params,
          payload: SES_ACCOUNT,
        }),
        newList(owner, `${name} Subscribers`),
      ],
      { concurrency: 3 }
    );

    return { ...owner, connectionId: connection.id, list };
  });

const seedSmtpOrganization = (name: string, prefix: string, count: number) =>
  Effect.gen(function* seedOrg() {
    const owner = yield* setupSmtpOrganization(name);

    yield* seedSubscribedContacts(
      owner.params.organizationId,
      owner.list.id,
      prefix,
      count
    );

    return owner;
  });

type SeededSmtpOrganization = Effect.Success<
  ReturnType<typeof setupSmtpOrganization>
>;

type SeededSesOrganization = Effect.Success<
  ReturnType<typeof setupSesOrganization>
>;

const SlidingWindowFixtures = Context.Service<{
  readonly cancelOrg: SeededSmtpOrganization;
  readonly concurrentOrg: SeededSmtpOrganization;
  readonly largeOrg: SeededSmtpOrganization;
  readonly pauseResumeOrg: SeededSmtpOrganization;
  readonly retryOrg: SeededSmtpOrganization;
  readonly sampleOrg: SeededSesOrganization;
  readonly smallOrg: SeededSmtpOrganization;
  readonly twentyBatchOrg: SeededSmtpOrganization;
}>("test/SlidingWindowFixtures");

const SlidingWindowApp = Layer.effect(
  SlidingWindowFixtures,
  Effect.gen(function* buildSlidingWindowFixtures() {
    const [
      twentyBatchOrg,
      concurrentOrg,
      largeOrg,
      smallOrg,
      pauseResumeOrg,
      cancelOrg,
      retryOrg,
      sampleOrg,
    ] = yield* Effect.all(
      [
        seedSmtpOrganization("Twenty Batch Org", "twenty", 2000),
        seedSmtpOrganization("Concurrent Refill Org", "conc", 1000),
        seedSmtpOrganization("Large Pro Org", "largeorg", 2000),
        seedSmtpOrganization("Small Pro Org", "smallorg", 50),
        seedSmtpOrganization("Pause Resume Org", "pr", 1000),
        seedSmtpOrganization("Cancel Window Org", "cancel", 800),
        seedSmtpOrganization("Retry Window Org", "retry", 600),
        Effect.gen(function* seedSampleOrg() {
          const owner = yield* setupSesOrganization("Sample Window 600");

          yield* seedSubscribedContacts(
            owner.params.organizationId,
            owner.list.id,
            "sw",
            600
          );

          return owner;
        }),
      ],
      { concurrency: 4 }
    );

    return {
      cancelOrg,
      concurrentOrg,
      largeOrg,
      pauseResumeOrg,
      retryOrg,
      sampleOrg,
      smallOrg,
      twentyBatchOrg,
    };
  })
).pipe(Layer.provideMerge(TestApp));

const drainCampaignBatches = (
  initialWave: readonly SendCampaignBatch[],
  campaignId?: CampaignId,
  options?: { readonly liveClock?: boolean }
) =>
  Effect.gen(function* drainWaves() {
    const inbox = yield* QueueInbox;
    const worker = yield* QueueWorker;
    let wave = initialWave;

    while (wave.length > 0) {
      yield* Effect.all(
        wave.map((msg) =>
          options?.liveClock === true
            ? TestClock.withLive(worker.deliver(msg))
            : worker.deliver(msg)
        ),
        { concurrency: CAMPAIGN_DISPATCH_WINDOW_SIZE, discard: true }
      );
      wave = batchesFor(yield* inbox.takeAll, campaignId);
    }
  });

const isSendCampaignBatch = (
  message: QueueMessage
): message is SendCampaignBatch => message._tag === "SendCampaignBatch";

const batchesFor = (
  messages: readonly QueueMessage[],
  campaignId?: CampaignId
) =>
  messages
    .filter(isSendCampaignBatch)
    .filter((msg) => campaignId === undefined || msg.campaignId === campaignId);

const createSmtpCampaign = (
  owner: Effect.Success<ReturnType<typeof setupSmtpOrganization>>,
  subject: string
) =>
  owner.client.campaigns.create({
    params: owner.params,
    payload: {
      excludedListIds: [],
      from: { email: "news@acme.example", name: "Acme News" },
      html: "<html><body><p>Hello!</p></body></html>",
      listIds: [owner.list.id],
      providerConnectionId: owner.connection.id,
      subject,
    },
  });

layer(SlidingWindowApp, { timeout: "2 minutes" })(
  "Sliding-window Campaign dispatch",
  (test) => {
    test.effect(
      "enqueues only 4 initial batches for a 2,000-recipient Campaign (20 batches) and completes all 20 via sliding-window refill",
      () =>
        Effect.gen(function* twentyBatchSlidingWindow() {
          const { twentyBatchOrg: owner } = yield* SlidingWindowFixtures;
          const recipientCount = 2000;
          const totalBatches = recipientCount / SEND_BATCH_SIZE;

          const subject = "Sliding Window 2000";
          const campaign = yield* createSmtpCampaign(owner, subject);

          const campaignParams = {
            ...owner.params,
            campaignId: campaign.id,
          };

          yield* owner.client.campaigns.send({ params: campaignParams });

          const inbox = yield* QueueInbox;
          const worker = yield* QueueWorker;

          const initial = batchesFor(yield* inbox.takeAll, campaign.id);

          assert.deepStrictEqual(
            initial.map((msg) => msg.batch),
            [0, 1, 2, 3]
          );
          assert.strictEqual(
            yield* nextDispatchBatchOf(campaign.id),
            CAMPAIGN_DISPATCH_WINDOW_SIZE
          );

          let wave = initial;
          const dispatchedBatches = initial.map((msg) => msg.batch);
          let peakInFlight = wave.length;

          while (wave.length > 0) {
            yield* Effect.all(
              wave.map((msg) => worker.deliver(msg)),
              { concurrency: CAMPAIGN_DISPATCH_WINDOW_SIZE, discard: true }
            );

            const refilled = batchesFor(yield* inbox.takeAll, campaign.id);

            assert.isAtMost(refilled.length, CAMPAIGN_DISPATCH_WINDOW_SIZE);
            peakInFlight = Math.max(peakInFlight, refilled.length);

            for (const msg of refilled) {
              dispatchedBatches.push(msg.batch);
            }

            wave = refilled;
          }

          assert.strictEqual(peakInFlight, CAMPAIGN_DISPATCH_WINDOW_SIZE);
          assert.deepStrictEqual(
            dispatchedBatches.toSorted((a, b) => a - b),
            Arr.makeBy(totalBatches, (index) => index)
          );
          assert.strictEqual(
            yield* nextDispatchBatchOf(campaign.id),
            totalBatches
          );

          const done = yield* owner.client.campaigns.get({
            params: campaignParams,
          });

          assert.strictEqual(done.status, "sent");
          assert.deepStrictEqual(
            { ...done.recipients },
            { failed: 0, sent: recipientCount, total: recipientCount }
          );

          const sent = yield* sentWith(subject);
          const uniqueAddresses = new Set(sent.map((email) => email.to));

          assert.lengthOf(sent, recipientCount);
          assert.strictEqual(uniqueAddresses.size, recipientCount);
        })
    );

    test.effect(
      "refills sequential distinct batches atomically when two batches settle concurrently",
      () =>
        Effect.gen(function* concurrentRefill() {
          const { concurrentOrg: owner } = yield* SlidingWindowFixtures;

          const subject = "Concurrent Refill 1000";
          const campaign = yield* createSmtpCampaign(owner, subject);

          const campaignParams = {
            ...owner.params,
            campaignId: campaign.id,
          };

          yield* owner.client.campaigns.send({ params: campaignParams });

          const inbox = yield* QueueInbox;
          const worker = yield* QueueWorker;

          const initial = batchesFor(yield* inbox.takeAll, campaign.id);

          assert.lengthOf(initial, CAMPAIGN_DISPATCH_WINDOW_SIZE);

          const [batch0, batch1, batch2, batch3] = initial;

          assert.isDefined(batch0);
          assert.isDefined(batch1);
          assert.isDefined(batch2);
          assert.isDefined(batch3);

          yield* Effect.all([worker.deliver(batch0), worker.deliver(batch1)], {
            concurrency: "unbounded",
          });

          const refilled = batchesFor(yield* inbox.takeAll, campaign.id);

          assert.deepStrictEqual(
            refilled.map((msg) => msg.batch).toSorted((a, b) => a - b),
            [4, 5]
          );
          assert.strictEqual(yield* nextDispatchBatchOf(campaign.id), 6);

          yield* drainCampaignBatches(
            [batch2, batch3, ...refilled],
            campaign.id
          );

          const done = yield* owner.client.campaigns.get({
            params: campaignParams,
          });

          assert.strictEqual(done.status, "sent");
          assert.deepStrictEqual(
            { ...done.recipients },
            { failed: 0, sent: 1000, total: 1000 }
          );
        })
    );

    test.effect(
      "prevents a large 2,000-recipient Pro Campaign from starving a concurrent smaller Organization's Campaign",
      () =>
        Effect.gen(function* multiOrgFairness() {
          const { largeOrg, smallOrg } = yield* SlidingWindowFixtures;

          const largeCampaign = yield* createSmtpCampaign(
            largeOrg,
            "Large Org Blast"
          );

          const smallCampaign = yield* createSmtpCampaign(
            smallOrg,
            "Small Org Newsletter"
          );

          yield* largeOrg.client.campaigns.send({
            params: { ...largeOrg.params, campaignId: largeCampaign.id },
          });
          yield* smallOrg.client.campaigns.send({
            params: { ...smallOrg.params, campaignId: smallCampaign.id },
          });

          const inbox = yield* QueueInbox;
          const worker = yield* QueueWorker;

          const fifoQueue = batchesFor(yield* inbox.takeAll);

          assert.lengthOf(fifoQueue, CAMPAIGN_DISPATCH_WINDOW_SIZE + 1);

          const firstWave = fifoQueue.slice(0, CAMPAIGN_DISPATCH_WINDOW_SIZE);
          const smallBatch = fifoQueue[CAMPAIGN_DISPATCH_WINDOW_SIZE];

          assert.isDefined(smallBatch);
          assert.strictEqual(smallBatch.campaignId, smallCampaign.id);

          yield* Effect.all(
            firstWave.map((msg) => worker.deliver(msg)),
            { concurrency: CAMPAIGN_DISPATCH_WINDOW_SIZE, discard: true }
          );

          yield* worker.deliver(smallBatch);

          const smallDone = yield* smallOrg.client.campaigns.get({
            params: { ...smallOrg.params, campaignId: smallCampaign.id },
          });

          const largeMid = yield* largeOrg.client.campaigns.get({
            params: { ...largeOrg.params, campaignId: largeCampaign.id },
          });

          assert.strictEqual(smallDone.status, "sent");
          assert.strictEqual(smallDone.recipients.sent, 50);
          assert.strictEqual(largeMid.status, "sending");
          assert.strictEqual(largeMid.recipients.sent, 400);

          let remainingWave = batchesFor(yield* inbox.takeAll);

          while (remainingWave.length > 0) {
            yield* Effect.all(
              remainingWave.map((msg) => worker.deliver(msg)),
              { concurrency: CAMPAIGN_DISPATCH_WINDOW_SIZE, discard: true }
            );
            remainingWave = batchesFor(yield* inbox.takeAll);
          }

          const largeDone = yield* largeOrg.client.campaigns.get({
            params: { ...largeOrg.params, campaignId: largeCampaign.id },
          });

          assert.strictEqual(largeDone.status, "sent");
          assert.strictEqual(largeDone.recipients.sent, 2000);
        })
    );

    test.effect(
      "halts refill on pause, refills at most 4 unfinished batches on resume including stale claims, and preserves at-most-once delivery",
      () =>
        Effect.gen(function* pauseResumeSlidingWindow() {
          const { pauseResumeOrg: owner } = yield* SlidingWindowFixtures;

          const subject = "Pause Resume Window 1000";
          const campaign = yield* createSmtpCampaign(owner, subject);

          const campaignParams = {
            ...owner.params,
            campaignId: campaign.id,
          };

          yield* owner.client.campaigns.send({ params: campaignParams });

          const inbox = yield* QueueInbox;
          const worker = yield* QueueWorker;
          const outbox = yield* SmtpOutbox;
          const sql = yield* SqlClient.SqlClient;

          const initial = batchesFor(yield* inbox.takeAll, campaign.id);

          const [batch0, batch1, batch2] = initial;

          assert.isDefined(batch0);
          assert.isDefined(batch1);
          assert.isDefined(batch2);

          yield* worker.deliver(batch1);

          const afterBatch1 = batchesFor(yield* inbox.takeAll, campaign.id);

          assert.deepStrictEqual(
            afterBatch1.map((msg) => msg.batch),
            [4]
          );
          assert.strictEqual(yield* nextDispatchBatchOf(campaign.id), 5);

          yield* outbox.afterNextSend(
            Effect.orDie(
              owner.client.campaigns.pause({ params: campaignParams })
            )
          );
          yield* worker.deliver(batch0);

          const refilledOnPause = batchesFor(yield* inbox.takeAll, campaign.id);

          assert.isEmpty(refilledOnPause);

          yield* worker.deliver(batch2);

          const refilledWhilePaused = batchesFor(
            yield* inbox.takeAll,
            campaign.id
          );

          assert.isEmpty(refilledWhilePaused);

          const paused = yield* owner.client.campaigns.get({
            params: campaignParams,
          });

          assert.strictEqual(paused.status, "paused");
          assert.strictEqual(paused.recipients.sent, 101);

          const staleClaimedAt = DateTime.formatIso(
            DateTime.subtract(yield* DateTime.now, { minutes: 3 })
          );

          yield* sql`
            update campaign_recipients
            set status = 'sending', claimed_at = ${staleClaimedAt}::timestamptz
            where campaign_id = ${campaign.id}
              and batch = 3
              and contact_id = (
                select contact_id
                from campaign_recipients
                where campaign_id = ${campaign.id} and batch = 3
                order by contact_id asc
                limit 1
              )
          `;

          yield* owner.client.campaigns.resume({ params: campaignParams });

          const resumedBatches = batchesFor(yield* inbox.takeAll, campaign.id);

          assert.deepStrictEqual(
            resumedBatches.map((msg) => msg.batch),
            [0, 2, 3, 4]
          );
          assert.strictEqual(yield* nextDispatchBatchOf(campaign.id), 5);

          yield* drainCampaignBatches(resumedBatches, campaign.id);

          const done = yield* owner.client.campaigns.get({
            params: campaignParams,
          });

          assert.strictEqual(done.status, "sent");
          assert.deepStrictEqual(
            { ...done.recipients },
            { failed: 1, sent: 999, total: 1000 }
          );

          const sent = yield* sentWith(subject);
          const uniqueAddresses = new Set(sent.map((email) => email.to));

          assert.lengthOf(sent, 999);
          assert.strictEqual(uniqueAddresses.size, 999);
        })
    );

    test.effect(
      "stops dispatch on cancel and leaves remaining recipients unsent without refilling",
      () =>
        Effect.gen(function* cancelHaltsWindow() {
          const { cancelOrg: owner } = yield* SlidingWindowFixtures;

          const subject = "Cancel Window 800";
          const campaign = yield* createSmtpCampaign(owner, subject);

          const campaignParams = {
            ...owner.params,
            campaignId: campaign.id,
          };

          yield* owner.client.campaigns.send({ params: campaignParams });

          const inbox = yield* QueueInbox;
          const worker = yield* QueueWorker;

          const initial = batchesFor(yield* inbox.takeAll, campaign.id);

          const [batch0, ...rest] = initial;

          assert.isDefined(batch0);

          yield* worker.deliver(batch0);

          const refilled = batchesFor(yield* inbox.takeAll, campaign.id);

          assert.deepStrictEqual(
            refilled.map((msg) => msg.batch),
            [4]
          );

          yield* owner.client.campaigns.cancel({ params: campaignParams });

          yield* Effect.all(
            [...rest, ...refilled].map((msg) => worker.deliver(msg)),
            { concurrency: CAMPAIGN_DISPATCH_WINDOW_SIZE, discard: true }
          );

          const afterCancel = batchesFor(yield* inbox.takeAll, campaign.id);

          assert.isEmpty(afterCancel);

          const cancelled = yield* owner.client.campaigns.get({
            params: campaignParams,
          });

          assert.strictEqual(cancelled.status, "cancelled");
          assert.deepStrictEqual(
            { ...cancelled.recipients },
            { failed: 0, sent: 100, total: 800 }
          );
          assert.lengthOf(yield* sentWith(subject), 100);
        })
    );

    test.effect(
      "does not refill while a batch is deferred and refills cleanly on retry exhaustion while preserving at-most-once delivery",
      () =>
        Effect.gen(function* retryExhaustionWindow() {
          const { retryOrg: owner } = yield* SlidingWindowFixtures;

          const subject = "Retry Exhaustion Window 600";
          const campaign = yield* createSmtpCampaign(owner, subject);

          const campaignParams = {
            ...owner.params,
            campaignId: campaign.id,
          };

          yield* owner.client.campaigns.send({ params: campaignParams });

          const inbox = yield* QueueInbox;
          const worker = yield* QueueWorker;
          const outbox = yield* SmtpOutbox;

          const initial = batchesFor(yield* inbox.takeAll, campaign.id);

          const [batch0, ...otherInitial] = initial;

          assert.isDefined(batch0);

          const deferredExits = yield* pipe(
            Arr.makeBy(QUEUE_RETRIES, (index) => index + 1),
            Effect.forEach((attempt) =>
              outbox
                .failNextSend(CONNECTION_REFUSED)
                .pipe(
                  Effect.andThen(Effect.exit(worker.deliver(batch0, attempt)))
                )
            )
          );

          assert.isTrue(deferredExits.every(Exit.isFailure));
          assert.strictEqual(
            yield* nextDispatchBatchOf(campaign.id),
            CAMPAIGN_DISPATCH_WINDOW_SIZE
          );
          assert.isEmpty(batchesFor(yield* inbox.takeAll, campaign.id));

          const finalExit = yield* outbox
            .failNextSend(CONNECTION_REFUSED)
            .pipe(
              Effect.andThen(
                Effect.exit(worker.deliver(batch0, QUEUE_RETRIES + 1))
              )
            );

          assert.isTrue(Exit.isSuccess(finalExit));

          const refilledAfterFinal = batchesFor(
            yield* inbox.takeAll,
            campaign.id
          );

          assert.deepStrictEqual(
            refilledAfterFinal.map((msg) => msg.batch),
            [4]
          );
          assert.strictEqual(yield* nextDispatchBatchOf(campaign.id), 5);

          yield* drainCampaignBatches(
            [...otherInitial, ...refilledAfterFinal],
            campaign.id
          );

          const done = yield* owner.client.campaigns.get({
            params: campaignParams,
          });

          assert.strictEqual(done.status, "sent");
          assert.deepStrictEqual(
            { ...done.recipients },
            { failed: 100, sent: 500, total: 600 }
          );

          const sent = yield* sentWith(subject);
          const uniqueAddresses = new Set(sent.map((email) => email.to));

          assert.lengthOf(sent, 500);
          assert.strictEqual(uniqueAddresses.size, 500);
        })
    );

    test.effect(
      "bounds Sample-first remainder dispatch to 4 initial batches after evaluation and completes via sliding window",
      () =>
        Effect.gen(function* sampleFirstSlidingWindow() {
          const { sampleOrg: owner } = yield* SlidingWindowFixtures;
          const worker = yield* QueueWorker;
          const inbox = yield* QueueInbox;
          const { list } = owner;

          const subject = `Sample Window ${nextSnsMessageId()}`;

          const draft = yield* owner.client.campaigns.create({
            params: owner.params,
            payload: {
              excludedListIds: [],
              from: { email: "news@acme.example", name: "Acme News" },
              html: "<html><body><p>Sample window</p></body></html>",
              listIds: [list.id],
              providerConnectionId: owner.connectionId,
              sampleFirst: true,
              subject,
            },
          });

          const campaignParams = { ...owner.params, campaignId: draft.id };

          yield* owner.client.campaigns.send({ params: campaignParams });

          const sampleBatches = batchesFor(yield* inbox.takeAll, draft.id);

          assert.deepStrictEqual(
            sampleBatches.map((msg) => msg.batch),
            [0]
          );
          assert.strictEqual(yield* nextDispatchBatchOf(draft.id), 1);

          yield* TestClock.withLive(
            worker.deliver(sampleBatches[0] ?? assert.fail())
          );

          const waiting = yield* owner.client.campaigns.get({
            params: campaignParams,
          });

          assert.strictEqual(waiting.status, "sending");
          assert.strictEqual(waiting.recipients.sent, 100);
          assert.isNotNull(waiting.sampleEvaluateAt);

          const leakedBeforeEval = batchesFor(yield* inbox.takeAll, draft.id);

          assert.isEmpty(leakedBeforeEval);

          yield* TestClock.setTime(
            DateTime.toEpochMillis(waiting.sampleEvaluateAt ?? assert.fail())
          );

          const evalMessages = yield* inbox.takeAll;

          const evalMsg = evalMessages.find(
            (msg) =>
              msg._tag === "EvaluateCampaignSample" &&
              msg.campaignId === draft.id
          );

          assert.isDefined(evalMsg);

          yield* worker.deliver(evalMsg);

          const remainderInitial = batchesFor(yield* inbox.takeAll, draft.id);

          assert.deepStrictEqual(
            remainderInitial.map((msg) => msg.batch),
            [1, 2, 3, 4]
          );
          assert.strictEqual(yield* nextDispatchBatchOf(draft.id), 5);

          yield* drainCampaignBatches(remainderInitial, draft.id, {
            liveClock: true,
          });

          const completed = yield* owner.client.campaigns.get({
            params: campaignParams,
          });

          assert.strictEqual(completed.status, "sent");
          assert.deepStrictEqual(
            { ...completed.recipients },
            { failed: 0, sent: 600, total: 600 }
          );

          const sent = (yield* (yield* SesOutbox).sent).filter(
            (entry) => entry.email.subject === subject
          );

          assert.lengthOf(sent, 600);
          assert.strictEqual(new Set(sent.map((e) => e.email.to)).size, 600);
        }).pipe(Effect.provide(TestClock.layer()))
    );
  }
);

class ScaleOrgRegistry extends Context.Service<
  ScaleOrgRegistry,
  {
    readonly markScale: (organizationId: OrganizationId) => Effect.Effect<void>;
  }
>()("test/ScaleOrgRegistry") {}

const ScaleLaneFixtures = Context.Service<{
  readonly proOrg: SeededSmtpOrganization;
  readonly scaleOrg: SeededSmtpOrganization;
}>("test/ScaleLaneFixtures");

const ScaleLaneApp = Layer.unwrap(
  Effect.gen(function* buildScaleLaneApp() {
    const scaleOrgIds = yield* Ref.make(new Set<OrganizationId>());

    const resolver = Layer.succeed(CampaignDispatchLaneResolver, {
      laneFor: (organizationId) =>
        Ref.get(scaleOrgIds).pipe(
          Effect.map((ids) =>
            ids.has(organizationId) ? ("scale" as const) : ("standard" as const)
          )
        ),
    });

    const app = makeTestApp({ campaignDispatchLane: resolver });

    const registryLayer = Layer.succeed(ScaleOrgRegistry, {
      markScale: (organizationId) =>
        Ref.update(scaleOrgIds, (ids) => new Set([...ids, organizationId])),
    });

    const baseLayer = Layer.mergeAll(app, registryLayer);

    return Layer.effect(
      ScaleLaneFixtures,
      Effect.gen(function* buildScaleLaneFixtures() {
        const [scaleOrg, proOrg] = yield* Effect.all(
          [
            seedSmtpOrganization("Hosted Scale Org", "scale", 1400),
            seedSmtpOrganization("Hosted Pro Org", "pro", 100),
          ],
          { concurrency: 2 }
        );

        const registry = yield* ScaleOrgRegistry;
        yield* registry.markScale(scaleOrg.params.organizationId);

        return { proOrg, scaleOrg };
      })
    ).pipe(Layer.provideMerge(baseLayer));
  })
);

layer(ScaleLaneApp, { timeout: "2 minutes" })(
  "Campaign dispatch lane resolution",
  (test) => {
    test.effect(
      "tags Scale Organization batches with lane: 'scale' across start, sliding-window refill, and resume while standard Organizations use 'standard'",
      () =>
        Effect.gen(function* scaleLanePropagation() {
          const { proOrg, scaleOrg } = yield* ScaleLaneFixtures;

          const scaleCampaign = yield* createSmtpCampaign(
            scaleOrg,
            "Scale Priority Blast"
          );

          const proCampaign = yield* createSmtpCampaign(
            proOrg,
            "Pro Standard Blast"
          );

          yield* scaleOrg.client.campaigns.send({
            params: { ...scaleOrg.params, campaignId: scaleCampaign.id },
          });
          yield* proOrg.client.campaigns.send({
            params: { ...proOrg.params, campaignId: proCampaign.id },
          });

          const inbox = yield* QueueInbox;
          const worker = yield* QueueWorker;

          const initial = batchesFor(yield* inbox.takeAll);

          const scaleInitial = initial.filter(
            (msg) => msg.campaignId === scaleCampaign.id
          );

          const proInitial = initial.filter(
            (msg) => msg.campaignId === proCampaign.id
          );

          assert.lengthOf(scaleInitial, CAMPAIGN_SCALE_DISPATCH_WINDOW_SIZE);
          assert.isTrue(scaleInitial.every((msg) => msg.lane === "scale"));
          assert.lengthOf(proInitial, 1);
          assert.strictEqual(proInitial[0]?.lane, "standard");

          yield* worker.deliver(scaleInitial[0] ?? assert.fail());

          const scaleRefilled = batchesFor(
            yield* inbox.takeAll,
            scaleCampaign.id
          );

          assert.lengthOf(scaleRefilled, 1);
          assert.strictEqual(
            scaleRefilled[0]?.batch,
            CAMPAIGN_SCALE_DISPATCH_WINDOW_SIZE
          );
          assert.strictEqual(scaleRefilled[0]?.lane, "scale");

          yield* scaleOrg.client.campaigns.pause({
            params: { ...scaleOrg.params, campaignId: scaleCampaign.id },
          });
          yield* scaleOrg.client.campaigns.resume({
            params: { ...scaleOrg.params, campaignId: scaleCampaign.id },
          });

          const scaleResumed = batchesFor(
            yield* inbox.takeAll,
            scaleCampaign.id
          );

          assert.lengthOf(scaleResumed, CAMPAIGN_SCALE_DISPATCH_WINDOW_SIZE);
          assert.isTrue(scaleResumed.every((msg) => msg.lane === "scale"));
        })
    );
  }
);

const AsyncPreparingApp = makeTestApp({ campaignSnapshotChunkSize: 10 });

layer(AsyncPreparingApp, { timeout: "2 minutes" })(
  "Async preparing Campaign snapshotting",
  (test) => {
    test.effect(
      "returns preparing for >chunkSize Campaigns, snapshots in chunks via PrepareCampaignSnapshot, protects lists/segments, and delivers every recipient",
      () =>
        Effect.gen(function* asyncPreparingFlow() {
          const setup = yield* setupSmtpOrganization("Async Prep Org");

          const segment = yield* setup.client.segments.create({
            params: setup.params,
            payload: {
              definition: {
                match: "all",
                rules: [
                  {
                    kind: "list_subscription",
                    listId: setup.list.id,
                    operator: "subscribed",
                  },
                ],
              },
              name: "Subscribed Segment",
            },
          });

          yield* seedSubscribedContacts(
            setup.params.organizationId,
            setup.list.id,
            "prep",
            25
          );

          const draft = yield* setup.client.campaigns.create({
            params: setup.params,
            payload: {
              from: { email: "hello@acme.example", name: "Acme" },
              html: "<p>Hello async world</p>",
              listIds: [setup.list.id],
              providerConnectionId: setup.connection.id,
              segmentIds: [segment.id],
              subject: "Async Launch",
            },
          });

          const sent = yield* setup.client.campaigns.send({
            params: { ...setup.params, campaignId: draft.id },
          });

          assert.strictEqual(sent.status, "preparing");
          assert.strictEqual(sent.recipients.total, 0);

          const listDeleteErr = yield* Effect.flip(
            setup.client.lists.remove({
              params: { ...setup.params, listId: setup.list.id },
            })
          );

          assert.strictEqual(listDeleteErr._tag, "ListInUse");

          if (listDeleteErr._tag === "ListInUse") {
            assert.strictEqual(listDeleteErr.campaigns[0]?.status, "preparing");
          }

          const segmentDeleteErr = yield* Effect.flip(
            setup.client.segments.remove({
              params: { ...setup.params, segmentId: segment.id },
            })
          );

          assert.strictEqual(segmentDeleteErr._tag, "SegmentInUse");

          if (segmentDeleteErr._tag === "SegmentInUse") {
            assert.strictEqual(
              segmentDeleteErr.campaigns[0]?.status,
              "preparing"
            );
          }

          const pauseErr = yield* Effect.flip(
            setup.client.campaigns.pause({
              params: { ...setup.params, campaignId: draft.id },
            })
          );

          assert.strictEqual(pauseErr._tag, "CampaignNotSending");

          const resumeErr = yield* Effect.flip(
            setup.client.campaigns.resume({
              params: { ...setup.params, campaignId: draft.id },
            })
          );

          assert.strictEqual(resumeErr._tag, "CampaignNotSending");

          const deleteErr = yield* Effect.flip(
            setup.client.campaigns.delete({
              params: { ...setup.params, campaignId: draft.id },
            })
          );

          assert.strictEqual(deleteErr._tag, "CampaignNotDraft");

          const copy = yield* setup.client.campaigns.duplicate({
            params: { ...setup.params, campaignId: draft.id },
          });

          assert.strictEqual(copy.status, "draft");

          const inbox = yield* QueueInbox;
          const worker = yield* QueueWorker;

          const firstQueued = yield* inbox.takeAll;

          assert.lengthOf(firstQueued, 1);
          assert.isTrue(firstQueued[0] instanceof PrepareCampaignSnapshot);

          yield* worker.deliver(firstQueued[0] ?? assert.fail());

          const afterChunk1 = yield* setup.client.campaigns.get({
            params: { ...setup.params, campaignId: draft.id },
          });

          assert.strictEqual(afterChunk1.status, "preparing");
          assert.strictEqual(afterChunk1.recipients.total, 10);

          yield* worker.deliverAll;

          const finished = yield* setup.client.campaigns.get({
            params: { ...setup.params, campaignId: draft.id },
          });

          assert.strictEqual(finished.status, "sent");
          assert.strictEqual(finished.recipients.total, 25);
          assert.strictEqual(finished.recipients.sent, 25);

          const outbox = yield* SmtpOutbox;
          const delivered = yield* outbox.sent;

          assert.lengthOf(delivered, 25);
        })
    );

    test.effect(
      "cancels a preparing Campaign via API before any emails are sent",
      () =>
        Effect.gen(function* cancelPreparingViaApi() {
          const setup = yield* setupSmtpOrganization("Cancel Prep Org");

          yield* seedSubscribedContacts(
            setup.params.organizationId,
            setup.list.id,
            "cancelprep",
            15
          );

          const draft = yield* setup.client.campaigns.create({
            params: setup.params,
            payload: {
              from: { email: "hello@acme.example", name: "Acme" },
              html: "<p>Should not send</p>",
              listIds: [setup.list.id],
              providerConnectionId: setup.connection.id,
              subject: "Cancel Before Send",
            },
          });

          const preparing = yield* setup.client.campaigns.send({
            params: { ...setup.params, campaignId: draft.id },
          });

          assert.strictEqual(preparing.status, "preparing");

          const cancelled = yield* setup.client.campaigns.cancel({
            params: { ...setup.params, campaignId: draft.id },
          });

          assert.strictEqual(cancelled.status, "cancelled");

          const worker = yield* QueueWorker;

          yield* worker.deliverAll;

          const outbox = yield* SmtpOutbox;

          const delivered = (yield* outbox.sent).filter((entry) =>
            entry.email.to.startsWith("cancelprep-")
          );

          assert.lengthOf(delivered, 0);
        })
    );
  }
);
