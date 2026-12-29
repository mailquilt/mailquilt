import { assert, layer } from "@effect/vitest";
import { AdvanceCampaignWarmup, SEND_BATCH_SIZE } from "@repo/core";
import { QueueInbox, SesOutbox, SystemMailerOutbox } from "@repo/core/testing";
import {
  CampaignWarmupRamp,
  SAMPLE_FIRST_WAIT_MINUTES,
  WARMUP_RAMP_PRESETS,
  warmupDayMaxBatch,
} from "@repo/domain";
import type {
  CampaignDraft,
  CampaignId,
  CampaignWarmupRampInput,
  ListId,
} from "@repo/domain";
import { sesBounce } from "@repo/providers/testing";
import { DateTime, Effect } from "effect";
import type { Types } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { clockedApiClient } from "./accounts.ts";
import { newList } from "./campaign-emails.ts";
import { seedSubscribedContacts } from "./delivery-helpers.ts";
import { makeTestApp, QueueWorker, TestApp } from "./harness.ts";
import {
  nextSnsMessageId,
  notification,
  postSignedSns,
  sesSetup,
} from "./sns-helpers.ts";
import type { SesOrganization } from "./sns-helpers.ts";

const NO_EXCLUDED_LISTS: readonly ListId[] = [];
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

const sentEntriesFor = (subject: string) =>
  Effect.gen(function* collectEntries() {
    const sent = yield* (yield* SesOutbox).sent;
    const result: { readonly email: string; readonly messageId: string }[] = [];

    for (const [index, entry] of sent.entries()) {
      if (entry.email.subject === subject) {
        result.push({ email: entry.email.to, messageId: `ses-${index + 1}` });
      }
    }

    return result;
  });

const createWarmupCampaign = (
  owner: SesOrganization,
  options: {
    readonly listId: ListId;
    readonly sampleFirst?: boolean;
    readonly subject: string;
    readonly warmupRamp: typeof CampaignWarmupRampInput.Type;
  }
) => {
  const payload: Types.Mutable<typeof CampaignDraft.Type> = {
    excludedListIds: NO_EXCLUDED_LISTS,
    from: { email: "news@acme.example" },
    html: "<p>Warm-up ramp hello!</p>",
    listIds: [options.listId],
    providerConnectionId: owner.connectionId,
    subject: options.subject,
    warmupRamp: options.warmupRamp,
  };

  if (options.sampleFirst !== undefined) {
    payload.sampleFirst = options.sampleFirst;
  }

  return owner.client.campaigns.create({
    params: owner.params,
    payload,
  });
};

const fetchCampaign = (owner: SesOrganization, campaignId: CampaignId) =>
  owner.client.campaigns.get({
    params: { ...owner.params, campaignId },
  });

layer(TestApp, { timeout: "2 minutes" })(
  "Campaign progressive multi-day warm-up send ramps",
  (test) => {
    test.effect(
      "caps Day 1 and Day 2 strictly at non-100-multiple limits, schedules startAfter between days, completes remaining audience uncapped, and duplicates cleanly",
      () =>
        Effect.gen(function* multiDayRampLifecycle() {
          const owner = yield* sesSetup;
          const worker = yield* QueueWorker;
          const inbox = yield* QueueInbox;
          const list = yield* newList(owner, "Warmup Multi-Day");

          yield* seedSubscribedContacts(
            owner.params.organizationId,
            list.id,
            "ramp",
            220
          );

          const subject = `Warmup Multi-Day ${nextSnsMessageId()}`;

          const standardDraft = yield* createWarmupCampaign(owner, {
            listId: list.id,
            subject,
            warmupRamp: { preset: "standard" },
          });

          assert.deepStrictEqual(
            standardDraft.warmupRamp,
            new CampaignWarmupRamp({
              dailyLimits: [...WARMUP_RAMP_PRESETS.standard],
              intervalHours: 24,
              preset: "standard",
            })
          );
          assert.isNull(standardDraft.warmupDay);
          assert.strictEqual(standardDraft.warmupDaySentCount, 0);
          assert.isNull(standardDraft.warmupNextSliceAt);
          assert.isNull(standardDraft.warmupCurrentDayLimit);

          const draft = yield* owner.client.campaigns.update({
            params: { ...owner.params, campaignId: standardDraft.id },
            payload: {
              excludedListIds: NO_EXCLUDED_LISTS,
              from: { email: "news@acme.example" },
              html: "<p>Warm-up ramp hello!</p>",
              listIds: [list.id],
              providerConnectionId: owner.connectionId,
              subject,
              warmupRamp: {
                dailyLimits: [50, 120],
                intervalHours: 24,
                preset: "custom",
              },
            },
          });

          assert.deepStrictEqual(
            draft.warmupRamp,
            new CampaignWarmupRamp({
              dailyLimits: [50, 120],
              intervalHours: 24,
              preset: "custom",
            })
          );

          const started = yield* owner.client.campaigns.send({
            params: { ...owner.params, campaignId: draft.id },
          });

          assert.strictEqual(started.status, "sending");
          assert.strictEqual(started.recipients.total, 220);
          assert.strictEqual(started.warmupDay, 1);
          assert.strictEqual(started.warmupDaySentCount, 0);
          assert.strictEqual(started.warmupCurrentDayLimit, 50);
          assert.isNull(started.warmupNextSliceAt);

          const beforeDay1Finish = Date.now();

          yield* TestClock.withLive(worker.deliverAll);

          const afterDay1 = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(afterDay1.status, "sending");
          assert.strictEqual(afterDay1.recipients.sent, 50);
          assert.strictEqual(afterDay1.warmupDay, 1);
          assert.strictEqual(afterDay1.warmupDaySentCount, 50);
          assert.strictEqual(afterDay1.warmupCurrentDayLimit, 50);
          assert.isNotNull(afterDay1.warmupNextSliceAt);

          const day2SliceAt = afterDay1.warmupNextSliceAt;

          assert.isNotNull(day2SliceAt);

          const delay1Ms =
            DateTime.toEpochMillis(day2SliceAt) - beforeDay1Finish;

          assert.isAtLeast(delay1Ms, 24 * HOUR_MS - MINUTE_MS);
          assert.isAtMost(delay1Ms, 24 * HOUR_MS + MINUTE_MS);

          // WARNING: delayed startAfter job must not fire before sliceAt.
          yield* TestClock.setTime(
            DateTime.toEpochMillis(day2SliceAt) - MINUTE_MS
          );

          const premature = yield* inbox.takeAll;

          assert.lengthOf(premature, 0);

          yield* TestClock.adjust("1 minute");

          const day2Triggers = yield* inbox.takeAll;

          assert.lengthOf(day2Triggers, 1);
          assert.strictEqual(day2Triggers[0]?._tag, "AdvanceCampaignWarmup");

          const [day2Trigger] = day2Triggers;

          assert.isDefined(day2Trigger);

          yield* worker.deliver(day2Trigger);

          yield* worker.deliver(
            new AdvanceCampaignWarmup({
              campaignId: draft.id,
              expectedDay: 1,
              organizationId: owner.params.organizationId,
              sliceAt: day2SliceAt,
            })
          );

          const day2Started = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(day2Started.status, "sending");
          assert.strictEqual(day2Started.warmupDay, 2);
          assert.strictEqual(day2Started.warmupDaySentCount, 0);
          assert.strictEqual(day2Started.warmupCurrentDayLimit, 120);
          assert.isNull(day2Started.warmupNextSliceAt);

          yield* TestClock.withLive(worker.deliverAll);

          const afterDay2 = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(afterDay2.status, "sending");
          assert.strictEqual(afterDay2.recipients.sent, 170);
          assert.strictEqual(afterDay2.warmupDay, 2);
          assert.strictEqual(afterDay2.warmupDaySentCount, 120);
          assert.strictEqual(afterDay2.warmupCurrentDayLimit, 120);
          assert.isNotNull(afterDay2.warmupNextSliceAt);

          const day3SliceAt = afterDay2.warmupNextSliceAt;

          assert.isNotNull(day3SliceAt);

          yield* TestClock.setTime(DateTime.toEpochMillis(day3SliceAt));

          const day3Triggers = yield* inbox.takeAll;

          assert.lengthOf(day3Triggers, 1);
          assert.strictEqual(day3Triggers[0]?._tag, "AdvanceCampaignWarmup");

          const [day3Trigger] = day3Triggers;

          assert.isDefined(day3Trigger);

          yield* worker.deliver(day3Trigger);

          const day3Started = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(day3Started.warmupDay, 3);
          assert.isNull(day3Started.warmupCurrentDayLimit);

          yield* TestClock.withLive(worker.deliverAll);

          const completed = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(completed.status, "sent");
          assert.strictEqual(completed.recipients.sent, 220);
          assert.strictEqual(completed.recipients.failed, 0);
          assert.strictEqual(completed.warmupDay, 3);
          assert.strictEqual(completed.warmupDaySentCount, 50);
          assert.isNull(completed.warmupNextSliceAt);
          assert.isNull(completed.warmupCurrentDayLimit);

          const sent = yield* sentEntriesFor(subject);
          const uniqueEmails = new Set(sent.map((entry) => entry.email));

          assert.lengthOf(sent, 220);
          assert.strictEqual(uniqueEmails.size, 220);

          const copied = yield* owner.client.campaigns.duplicate({
            params: { ...owner.params, campaignId: draft.id },
          });

          assert.deepStrictEqual(
            copied.warmupRamp,
            new CampaignWarmupRamp({
              dailyLimits: [50, 120],
              intervalHours: 24,
              preset: "custom",
            })
          );
          assert.isNull(copied.warmupDay);
          assert.strictEqual(copied.warmupDaySentCount, 0);
          assert.isNull(copied.warmupNextSliceAt);
          assert.isNull(copied.warmupCurrentDayLimit);
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "enforces auto-pause guardrails mid-ramp, makes delayed Day 2 job a no-op while paused, and manual Resume finishes cleanly without duplicates",
      () =>
        Effect.gen(function* autoPauseMidRampAndResume() {
          const owner = yield* sesSetup;
          const worker = yield* QueueWorker;
          const inbox = yield* QueueInbox;
          const outbox = yield* SystemMailerOutbox;
          const list = yield* newList(owner, "Warmup Auto-Pause");

          yield* seedSubscribedContacts(
            owner.params.organizationId,
            list.id,
            "ap",
            300
          );

          const subject = `Warmup AutoPause ${nextSnsMessageId()}`;

          const draft = yield* createWarmupCampaign(owner, {
            listId: list.id,
            subject,
            warmupRamp: {
              dailyLimits: [100, 150],
              intervalHours: 24,
              preset: "custom",
            },
          });

          yield* owner.client.campaigns.send({
            params: { ...owner.params, campaignId: draft.id },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const afterDay1 = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(afterDay1.status, "sending");
          assert.strictEqual(afterDay1.recipients.sent, 100);
          assert.strictEqual(afterDay1.warmupDay, 1);
          assert.isNotNull(afterDay1.warmupNextSliceAt);

          const day2SliceAt = afterDay1.warmupNextSliceAt;

          assert.isNotNull(day2SliceAt);

          const alertsBefore = (yield* outbox.sent).length;
          const day1Sent = yield* sentEntriesFor(subject);

          assert.lengthOf(day1Sent, 100);

          for (const target of day1Sent.slice(0, 3)) {
            const status = yield* postSignedSns(
              owner.url,
              notification(sesBounce(target.messageId, "Permanent"))
            );

            assert.strictEqual(status, 200);
          }

          const autoPaused = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(autoPaused.status, "paused");
          assert.strictEqual(autoPaused.pauseReason, "hard-bounce-rate");
          assert.isNotNull(autoPaused.pauseDetail);
          assert.strictEqual((yield* outbox.sent).length, alertsBefore + 1);

          yield* TestClock.setTime(
            DateTime.toEpochMillis(day2SliceAt) + MINUTE_MS
          );

          const dueWhilePaused = yield* inbox.takeAll;

          assert.lengthOf(dueWhilePaused, 1);
          assert.strictEqual(dueWhilePaused[0]?._tag, "AdvanceCampaignWarmup");

          const [day2WhilePaused] = dueWhilePaused;

          assert.isDefined(day2WhilePaused);

          yield* worker.deliver(day2WhilePaused);

          const stillPaused = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(stillPaused.status, "paused");
          assert.strictEqual(stillPaused.recipients.sent, 100);
          assert.strictEqual(stillPaused.warmupDay, 1);
          assert.lengthOf(yield* sentEntriesFor(subject), 100);

          const resumeKey = yield* owner.client.apiKeys.create({
            params: owner.params,
            payload: {
              name: "Warmup Clocked Resume Key",
              scopes: ["campaigns:write"],
            },
          });

          const clockedClient = yield* clockedApiClient(resumeKey.token);

          const resumed = yield* clockedClient.campaigns.resume({
            params: { ...owner.params, campaignId: draft.id },
          });

          assert.strictEqual(resumed.status, "sending");
          assert.isNull(resumed.pauseReason);
          assert.strictEqual(resumed.warmupDay, 2);
          assert.strictEqual(resumed.warmupDaySentCount, 0);
          assert.isNull(resumed.warmupNextSliceAt);

          yield* TestClock.withLive(worker.deliverAll);

          const afterDay2 = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(afterDay2.status, "sending");
          assert.strictEqual(afterDay2.recipients.sent, 250);
          assert.strictEqual(afterDay2.warmupDay, 2);
          assert.strictEqual(afterDay2.warmupDaySentCount, 150);
          assert.isNotNull(afterDay2.warmupNextSliceAt);

          const day3SliceAt = afterDay2.warmupNextSliceAt;

          assert.isNotNull(day3SliceAt);

          yield* TestClock.setTime(DateTime.toEpochMillis(day3SliceAt));

          const day3Triggers = yield* inbox.takeAll;

          assert.lengthOf(day3Triggers, 1);

          const [day3Trigger] = day3Triggers;

          assert.isDefined(day3Trigger);

          yield* worker.deliver(day3Trigger);
          yield* TestClock.withLive(worker.deliverAll);

          const finished = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(finished.status, "sent");
          assert.strictEqual(finished.recipients.sent, 300);

          const allSent = yield* sentEntriesFor(subject);
          const uniqueEmails = new Set(allSent.map((entry) => entry.email));

          assert.lengthOf(allSent, 300);
          assert.strictEqual(uniqueEmails.size, 300);
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "cancelling mid-ramp clears warmupNextSliceAt and causes delayed continuation jobs to exit as no-ops",
      () =>
        Effect.gen(function* cancelMidRamp() {
          const owner = yield* sesSetup;
          const worker = yield* QueueWorker;
          const inbox = yield* QueueInbox;
          const list = yield* newList(owner, "Warmup Cancel");

          yield* seedSubscribedContacts(
            owner.params.organizationId,
            list.id,
            "cancel",
            150
          );

          const subject = `Warmup Cancel ${nextSnsMessageId()}`;

          const draft = yield* createWarmupCampaign(owner, {
            listId: list.id,
            subject,
            warmupRamp: {
              dailyLimits: [50, 100],
              intervalHours: 12,
              preset: "custom",
            },
          });

          yield* owner.client.campaigns.send({
            params: { ...owner.params, campaignId: draft.id },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const waiting = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(waiting.status, "sending");
          assert.strictEqual(waiting.recipients.sent, 50);
          assert.isNotNull(waiting.warmupNextSliceAt);

          const sliceAt = waiting.warmupNextSliceAt;

          assert.isNotNull(sliceAt);

          const cancelled = yield* owner.client.campaigns.cancel({
            params: { ...owner.params, campaignId: draft.id },
          });

          assert.strictEqual(cancelled.status, "cancelled");
          assert.isNull(cancelled.warmupNextSliceAt);

          yield* TestClock.setTime(DateTime.toEpochMillis(sliceAt));

          const due = yield* inbox.takeAll;

          assert.lengthOf(due, 1);
          assert.strictEqual(due[0]?._tag, "AdvanceCampaignWarmup");

          const [job] = due;

          assert.isDefined(job);

          yield* worker.deliver(job);

          const afterJob = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(afterJob.status, "cancelled");
          assert.strictEqual(afterJob.recipients.sent, 50);
          assert.lengthOf(yield* sentEntriesFor(subject), 50);
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "completes small audiences <= Day 1 limit immediately on Day 1 with zero delayed warm-up jobs",
      () =>
        Effect.gen(function* smallAudienceCompletesDay1() {
          const owner = yield* sesSetup;
          const worker = yield* QueueWorker;
          const inbox = yield* QueueInbox;
          const list = yield* newList(owner, "Warmup Small");

          yield* seedSubscribedContacts(
            owner.params.organizationId,
            list.id,
            "small",
            80
          );

          const subject = `Warmup Small ${nextSnsMessageId()}`;

          const draft = yield* createWarmupCampaign(owner, {
            listId: list.id,
            subject,
            warmupRamp: { preset: "standard" },
          });

          yield* owner.client.campaigns.send({
            params: { ...owner.params, campaignId: draft.id },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const finished = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(finished.status, "sent");
          assert.strictEqual(finished.recipients.sent, 80);
          assert.strictEqual(finished.warmupDay, 1);
          assert.strictEqual(finished.warmupDaySentCount, 80);
          assert.strictEqual(finished.warmupCurrentDayLimit, 500);
          assert.isNull(finished.warmupNextSliceAt);

          yield* TestClock.adjust("48 hours");

          const delayed = yield* inbox.takeAll;

          assert.lengthOf(delayed, 0);
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "composes cleanly with sampleFirst: Day 1 starts with the sample slice, finishes up to Day 1 cap after sample passes, then ramps Day 2",
      () =>
        Effect.gen(function* composesWithSampleFirst() {
          const owner = yield* sesSetup;
          const worker = yield* QueueWorker;
          const inbox = yield* QueueInbox;
          const list = yield* newList(owner, "Warmup Sample Composition");

          yield* seedSubscribedContacts(
            owner.params.organizationId,
            list.id,
            "combo",
            300
          );

          const subject = `Warmup Sample Combo ${nextSnsMessageId()}`;

          const draft = yield* createWarmupCampaign(owner, {
            listId: list.id,
            sampleFirst: true,
            subject,
            warmupRamp: {
              dailyLimits: [150, 200],
              intervalHours: 24,
              preset: "custom",
            },
          });

          const started = yield* owner.client.campaigns.send({
            params: { ...owner.params, campaignId: draft.id },
          });

          assert.strictEqual(started.status, "sending");
          assert.strictEqual(started.sampleSize, 100);
          assert.strictEqual(started.warmupDay, 1);
          assert.strictEqual(started.warmupCurrentDayLimit, 150);

          yield* TestClock.withLive(worker.deliverAll);

          const waitingSample = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(waitingSample.status, "sending");
          assert.strictEqual(waitingSample.recipients.sent, 100);
          assert.strictEqual(waitingSample.warmupDaySentCount, 100);
          assert.isNotNull(waitingSample.sampleEvaluateAt);
          assert.isNull(waitingSample.warmupNextSliceAt);

          const evaluateAt = waitingSample.sampleEvaluateAt;

          assert.isNotNull(evaluateAt);

          yield* TestClock.setTime(
            DateTime.toEpochMillis(evaluateAt) +
              SAMPLE_FIRST_WAIT_MINUTES * MINUTE_MS
          );

          const evalJobs = yield* inbox.takeAll;

          assert.lengthOf(evalJobs, 1);
          assert.strictEqual(evalJobs[0]?._tag, "EvaluateCampaignSample");

          const [evalJob] = evalJobs;

          assert.isDefined(evalJob);

          yield* worker.deliver(evalJob);
          yield* TestClock.withLive(worker.deliverAll);

          const afterDay1 = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(afterDay1.status, "sending");
          assert.strictEqual(afterDay1.recipients.sent, 150);
          assert.strictEqual(afterDay1.warmupDay, 1);
          assert.strictEqual(afterDay1.warmupDaySentCount, 150);
          assert.isNotNull(afterDay1.sampleEvaluatedAt);
          assert.isNotNull(afterDay1.warmupNextSliceAt);

          const day2SliceAt = afterDay1.warmupNextSliceAt;

          assert.isNotNull(day2SliceAt);

          yield* TestClock.setTime(DateTime.toEpochMillis(day2SliceAt));

          const day2Jobs = (yield* inbox.takeAll).filter(
            (msg) =>
              msg._tag === "AdvanceCampaignWarmup" &&
              msg.campaignId === draft.id
          );

          assert.lengthOf(day2Jobs, 1);
          assert.strictEqual(day2Jobs[0]?._tag, "AdvanceCampaignWarmup");

          const [day2Job] = day2Jobs;

          assert.isDefined(day2Job);

          yield* worker.deliver(day2Job);
          yield* TestClock.withLive(worker.deliverAll);

          const finished = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(finished.status, "sent");
          assert.strictEqual(finished.recipients.sent, 300);
          assert.strictEqual(finished.warmupDay, 2);
          assert.strictEqual(finished.warmupDaySentCount, 150);
          assert.isNull(finished.warmupNextSliceAt);

          const sent = yield* sentEntriesFor(subject);
          const uniqueEmails = new Set(sent.map((entry) => entry.email));

          assert.lengthOf(sent, 300);
          assert.strictEqual(uniqueEmails.size, 300);
        }).pipe(Effect.provide(TestClock.layer()))
    );
  }
);

const AsyncWarmupApp = makeTestApp({ campaignSnapshotChunkSize: 600 });

layer(AsyncWarmupApp, { timeout: "2 minutes" })(
  "Async preparing progressive warm-up snapshot alignment",
  (test) => {
    test.effect(
      "re-buckets non-sample rows on finalizePreparedSnapshot when targetSampleSize < sampleCap and excess sample rows are trimmed so Day 1 never overshoots and later days stay aligned",
      () =>
        Effect.gen(function* asyncSampleWarmupRebucket() {
          const owner = yield* sesSetup;
          const worker = yield* QueueWorker;
          const inbox = yield* QueueInbox;
          const sql = yield* SqlClient.SqlClient;
          const list = yield* newList(owner, "Async Warmup Rebucket");

          yield* seedSubscribedContacts(
            owner.params.organizationId,
            list.id,
            "async-wu",
            2400
          );

          const subject = `Async Warmup Rebucket ${nextSnsMessageId()}`;

          const draft = yield* createWarmupCampaign(owner, {
            listId: list.id,
            sampleFirst: true,
            subject,
            warmupRamp: {
              dailyLimits: [150, 150],
              intervalHours: 24,
              preset: "custom",
            },
          });

          const preparing = yield* owner.client.campaigns.send({
            params: { ...owner.params, campaignId: draft.id },
          });

          assert.strictEqual(preparing.status, "preparing");

          for (let chunk = 0; chunk < 3; chunk += 1) {
            const jobs = (yield* inbox.takeAll).filter(
              (msg) =>
                msg._tag === "PrepareCampaignSnapshot" &&
                msg.campaignId === draft.id
            );

            assert.lengthOf(jobs, 1);

            const [prepareJob] = jobs;

            assert.isDefined(prepareJob);

            yield* worker.deliver(prepareJob);
          }

          yield* sql`
            with extra as (
              select contact_id
              from campaign_recipients
              where organization_id = ${owner.params.organizationId}
                and campaign_id = ${draft.id}
                and not is_sample
              order by contact_id asc
              limit 45
            )
            update campaign_recipients as cr
            set
              is_sample = true,
              batch = 1
            from extra as e
            where cr.organization_id = ${owner.params.organizationId}
              and cr.campaign_id = ${draft.id}
              and cr.contact_id = e.contact_id
          `;

          const finalPrepareJobs = (yield* inbox.takeAll).filter(
            (msg) =>
              msg._tag === "PrepareCampaignSnapshot" &&
              msg.campaignId === draft.id
          );

          assert.lengthOf(finalPrepareJobs, 1);

          const [finalPrepareJob] = finalPrepareJobs;

          assert.isDefined(finalPrepareJob);

          yield* worker.deliver(finalPrepareJob);

          const started = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(started.status, "sending");
          assert.strictEqual(started.recipients.total, 2400);
          assert.strictEqual(started.sampleSize, 120);
          assert.strictEqual(started.warmupDay, 1);
          assert.strictEqual(started.warmupCurrentDayLimit, 150);

          const day1MaxBatch = warmupDayMaxBatch(
            { dailyLimits: [150, 150] },
            1,
            SEND_BATCH_SIZE,
            120
          );

          const day2MaxBatch = warmupDayMaxBatch(
            { dailyLimits: [150, 150] },
            2,
            SEND_BATCH_SIZE,
            120
          );

          assert.strictEqual(day1MaxBatch, 2);
          assert.strictEqual(day2MaxBatch, 4);

          const bucketCounts = yield* sql<{
            readonly day1NonSample: number;
            readonly day1Total: number;
            readonly day2Total: number;
            readonly day3Total: number;
            readonly sampleTotal: number;
          }>`
            select
              count(*) filter (where is_sample)::int as "sampleTotal",
              count(*) filter (where not is_sample and batch <= ${day1MaxBatch})::int as "day1NonSample",
              count(*) filter (where batch <= ${day1MaxBatch})::int as "day1Total",
              count(*) filter (where batch > ${day1MaxBatch} and batch <= ${day2MaxBatch})::int as "day2Total",
              count(*) filter (where batch > ${day2MaxBatch})::int as "day3Total"
            from campaign_recipients
            where organization_id = ${owner.params.organizationId}
              and campaign_id = ${draft.id}
          `.withoutTransform;

          assert.deepStrictEqual(bucketCounts[0], {
            day1NonSample: 30,
            day1Total: 150,
            day2Total: 150,
            day3Total: 2100,
            sampleTotal: 120,
          });

          yield* TestClock.withLive(worker.deliverAll);

          const waitingSample = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(waitingSample.recipients.sent, 120);
          assert.strictEqual(waitingSample.warmupDaySentCount, 120);
          assert.isNotNull(waitingSample.sampleEvaluateAt);

          const evaluateAt = waitingSample.sampleEvaluateAt;

          assert.isNotNull(evaluateAt);

          yield* TestClock.setTime(
            DateTime.toEpochMillis(evaluateAt) +
              SAMPLE_FIRST_WAIT_MINUTES * MINUTE_MS
          );

          const evalJobs = (yield* inbox.takeAll).filter(
            (msg) =>
              msg._tag === "EvaluateCampaignSample" &&
              msg.campaignId === draft.id
          );

          assert.lengthOf(evalJobs, 1);

          const [evalJob] = evalJobs;

          assert.isDefined(evalJob);

          yield* worker.deliver(evalJob);
          yield* TestClock.withLive(worker.deliverAll);

          const afterDay1 = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(afterDay1.status, "sending");
          assert.strictEqual(afterDay1.recipients.sent, 150);
          assert.strictEqual(afterDay1.warmupDay, 1);
          assert.strictEqual(afterDay1.warmupDaySentCount, 150);
          assert.isNotNull(afterDay1.warmupNextSliceAt);

          const day2SliceAt = afterDay1.warmupNextSliceAt;

          assert.isNotNull(day2SliceAt);

          yield* TestClock.setTime(DateTime.toEpochMillis(day2SliceAt));

          const day2Jobs = (yield* inbox.takeAll).filter(
            (msg) =>
              msg._tag === "AdvanceCampaignWarmup" &&
              msg.campaignId === draft.id
          );

          assert.lengthOf(day2Jobs, 1);

          const [day2Job] = day2Jobs;

          assert.isDefined(day2Job);

          yield* worker.deliver(day2Job);
          yield* TestClock.withLive(worker.deliverAll);

          const afterDay2 = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(afterDay2.status, "sending");
          assert.strictEqual(afterDay2.recipients.sent, 300);
          assert.strictEqual(afterDay2.warmupDay, 2);
          assert.strictEqual(afterDay2.warmupDaySentCount, 150);
          assert.isNotNull(afterDay2.warmupNextSliceAt);
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "pauses cleanly when AdvanceCampaignWarmup runs while Organization is suspended and resumes into Day 2 after unsuspension",
      () =>
        Effect.gen(function* warmupPausesOnSuspendedOrg() {
          const owner = yield* sesSetup;
          const worker = yield* QueueWorker;
          const inbox = yield* QueueInbox;
          const sql = yield* SqlClient.SqlClient;
          const list = yield* newList(owner, "Warmup Suspended");

          yield* seedSubscribedContacts(
            owner.params.organizationId,
            list.id,
            "susp",
            120
          );

          const draft = yield* createWarmupCampaign(owner, {
            listId: list.id,
            subject: `Warmup Suspended ${nextSnsMessageId()}`,
            warmupRamp: {
              dailyLimits: [50],
              intervalHours: 24,
              preset: "custom",
            },
          });

          yield* owner.client.campaigns.send({
            params: { ...owner.params, campaignId: draft.id },
          });
          yield* TestClock.withLive(worker.deliverAll);

          const afterDay1 = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(afterDay1.status, "sending");
          assert.isNotNull(afterDay1.warmupNextSliceAt);

          const day2SliceAt = afterDay1.warmupNextSliceAt;

          assert.isNotNull(day2SliceAt);

          yield* sql`
            update organizations
            set suspended_at = now(), suspended_reason = 'Test suspension'
            where id = ${owner.params.organizationId}
          `;

          yield* TestClock.setTime(DateTime.toEpochMillis(day2SliceAt));

          const day2Job = (yield* inbox.takeAll).find(
            (msg) =>
              msg._tag === "AdvanceCampaignWarmup" &&
              msg.campaignId === draft.id
          );

          assert.isDefined(day2Job);

          yield* worker.deliver(day2Job);

          const pausedWhileSuspended = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(pausedWhileSuspended.status, "paused");
          assert.strictEqual(pausedWhileSuspended.warmupDay, 1);
          assert.isNotNull(pausedWhileSuspended.warmupNextSliceAt);

          yield* sql`
            update organizations
            set suspended_at = null, suspended_reason = null
            where id = ${owner.params.organizationId}
          `;

          const resumeKey = yield* owner.client.apiKeys.create({
            params: owner.params,
            payload: { name: "Warmup resume", scopes: ["campaigns:write"] },
          });

          const clockedClient = yield* clockedApiClient(resumeKey.token);

          yield* clockedClient.campaigns.resume({
            params: { ...owner.params, campaignId: draft.id },
          });
          yield* TestClock.withLive(worker.deliverAll);

          const completed = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(completed.status, "sent");
          assert.strictEqual(completed.recipients.sent, 120);
          assert.strictEqual(completed.warmupDay, 2);
        }).pipe(Effect.provide(TestClock.layer()))
    );
  }
);

layer(
  makeTestApp({
    hosted: true,
    publicPagesUrl: "https://pages.mailquilt.test",
  }),
  { timeout: "2 minutes" }
)("Campaign warm-up ramp hosted send-volume limit gate", (test) => {
  test.effect(
    "blocks elapsed warm-up day resume with PlanVolumeLimitReached when monthly allowance is exhausted",
    () =>
      Effect.gen(function* warmupVolumeLimitGate() {
        const owner = yield* sesSetup;
        const worker = yield* QueueWorker;
        const inbox = yield* QueueInbox;
        const sql = yield* SqlClient.SqlClient;
        const list = yield* newList(owner, "Warmup Volume Gate");

        yield* seedSubscribedContacts(
          owner.params.organizationId,
          list.id,
          "warmup-quota",
          100
        );

        const draft = yield* owner.client.campaigns.create({
          params: owner.params,
          payload: {
            excludedListIds: NO_EXCLUDED_LISTS,
            from: { email: "news@acme.example", name: "Acme" },
            html: "<p>Warmup quota</p>",
            listIds: [list.id],
            providerConnectionId: owner.connectionId,
            subject: "Warmup Quota Campaign",
            warmupRamp: {
              dailyLimits: [50, 50],
              intervalHours: 24,
              preset: "custom",
            },
          },
        });

        yield* owner.client.campaigns.send({
          params: { ...owner.params, campaignId: draft.id },
        });
        yield* TestClock.withLive(worker.deliverAll);

        const afterDay1 = yield* fetchCampaign(owner, draft.id);
        const day2SliceAt = afterDay1.warmupNextSliceAt;

        assert.strictEqual(afterDay1.status, "sending");
        assert.isNotNull(day2SliceAt);

        const billing = yield* owner.client.billing.get({
          params: owner.params,
        });

        if (billing.billingAccount === null || billing.usage === null) {
          return yield* Effect.die(new Error("Expected hosted billing usage"));
        }

        yield* sql`
          insert into billing_usage_periods (
            billing_account_id,
            organization_id,
            period_start,
            period_end,
            sent_count
          )
          values (
            ${billing.billingAccount.id},
            ${owner.params.organizationId},
            ${DateTime.toDateUtc(billing.usage.periodStart)},
            ${DateTime.toDateUtc(billing.usage.periodEnd)},
            ${10_000}
          )
          on conflict (billing_account_id, organization_id, period_start)
          do update set sent_count = excluded.sent_count
        `;

        yield* TestClock.setTime(
          DateTime.toEpochMillis(day2SliceAt) + MINUTE_MS
        );

        const day2Job = (yield* inbox.takeAll).find(
          (msg) =>
            msg._tag === "AdvanceCampaignWarmup" && msg.campaignId === draft.id
        );

        assert.isDefined(day2Job);
        yield* worker.deliver(day2Job);

        const paused = yield* fetchCampaign(owner, draft.id);

        assert.strictEqual(paused.status, "paused");
        assert.strictEqual(paused.warmupDay, 1);

        const resumeKey = yield* owner.client.apiKeys.create({
          params: owner.params,
          payload: { name: "Warmup Quota Resume", scopes: ["campaigns:write"] },
        });

        const clockedClient = yield* clockedApiClient(resumeKey.token);

        const resumeError = yield* clockedClient.campaigns
          .resume({ params: { ...owner.params, campaignId: draft.id } })
          .pipe(Effect.flip);

        assert.strictEqual(resumeError._tag, "PlanVolumeLimitReached");
      }).pipe(Effect.provide(TestClock.layer()))
  );
});
