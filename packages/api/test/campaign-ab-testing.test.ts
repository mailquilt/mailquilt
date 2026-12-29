import { assert, layer } from "@effect/vitest";
import { Campaigns, EvaluateCampaignAbTest } from "@repo/core";
import { QueueInbox, SesOutbox } from "@repo/core/testing";
import type { CampaignId, ListId } from "@repo/domain";
import { sesBounce } from "@repo/providers/testing";
import { DateTime, Duration, Effect } from "effect";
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

const fetchCampaign = (owner: SesOrganization, campaignId: CampaignId) =>
  owner.client.campaigns.get({
    params: { ...owner.params, campaignId },
  });

const seedVariantClicks = (
  sql: SqlClient.SqlClient,
  campaignId: CampaignId,
  variantId: "A" | "B",
  limitCount: number,
  verifiedHuman: boolean
) =>
  verifiedHuman
    ? sql`
        update campaign_recipients
        set clicked_at = now(), human_clicked_at = now()
        where campaign_id = ${campaignId}
          and ab_phase = 'test'
          and ab_variant_id = ${variantId}
          and contact_id in (
            select contact_id from campaign_recipients
            where campaign_id = ${campaignId} and ab_variant_id = ${variantId}
            order by contact_id asc limit ${limitCount}
          )
      `
    : sql`
        update campaign_recipients
        set clicked_at = now()
        where campaign_id = ${campaignId}
          and ab_phase = 'test'
          and ab_variant_id = ${variantId}
          and contact_id in (
            select contact_id from campaign_recipients
            where campaign_id = ${campaignId} and ab_variant_id = ${variantId}
            order by contact_id asc limit ${limitCount}
          )
      `;

const assertAutoWinnerReportBreakdown = (report: {
  readonly abTest: {
    readonly holdout: { readonly delivered: number; readonly total: number };
    readonly phase: string;
    readonly variants: readonly {
      readonly delivered: number;
      readonly humanClicked: number;
      readonly rawClicked: number;
      readonly variantId: string;
      readonly verifiedHumanCtr: number;
    }[];
    readonly winnerSelectedBy: string | null;
    readonly winnerVariantId: string | null;
  } | null;
}) => {
  assert.isNotNull(report.abTest);
  assert.strictEqual(report.abTest?.winnerVariantId, "B");
  assert.strictEqual(report.abTest?.winnerSelectedBy, "auto");
  assert.strictEqual(report.abTest?.phase, "completed");

  const variantAReport = report.abTest?.variants.find(
    (v) => v.variantId === "A"
  );

  const variantBReport = report.abTest?.variants.find(
    (v) => v.variantId === "B"
  );

  assert.strictEqual(variantAReport?.delivered, 10);
  assert.strictEqual(variantAReport?.rawClicked, 5);
  assert.strictEqual(variantAReport?.humanClicked, 0);
  assert.strictEqual(variantAReport?.verifiedHumanCtr, 0);

  assert.strictEqual(variantBReport?.delivered, 10);
  assert.strictEqual(variantBReport?.rawClicked, 3);
  assert.strictEqual(variantBReport?.humanClicked, 3);
  assert.strictEqual(variantBReport?.verifiedHumanCtr, 0.3);

  assert.strictEqual(report.abTest?.holdout.total, 80);
  assert.strictEqual(report.abTest?.holdout.delivered, 80);
};

const verifyRetainedReportAfterPrune = (
  owner: SesOrganization,
  campaignId: CampaignId
) =>
  Effect.gen(function* checkRetainedAbReport() {
    const sql = yield* SqlClient.SqlClient;
    const campaignsRepo = yield* Campaigns;

    yield* sql`
      update campaign_recipients
      set clicked_at = now(), human_clicked_at = now()
      where campaign_id = ${campaignId}
        and ab_phase = 'holdout'
        and contact_id in (
          select contact_id from campaign_recipients
          where campaign_id = ${campaignId} and ab_phase = 'holdout'
          order by contact_id asc limit 12
        )
    `;

    yield* campaignsRepo.pruneExpiredRecipients(
      DateTime.addDuration(yield* DateTime.now, Duration.hours(1))
    );

    const remaining = yield* sql<{ readonly count: number }>`
      select count(*)::int as count
      from campaign_recipients
      where campaign_id = ${campaignId}
    `;

    assert.strictEqual(remaining[0]?.count, 0);

    const reportAfterPrune = yield* owner.client.campaigns.report({
      params: { ...owner.params, campaignId },
    });

    assertAutoWinnerReportBreakdown(reportAfterPrune);
    assert.strictEqual(reportAfterPrune.abTest?.holdout.humanClicked, 12);
    assert.strictEqual(reportAfterPrune.abTest?.holdout.rawClicked, 12);
    assert.strictEqual(reportAfterPrune.abTest?.holdout.verifiedHumanCtr, 0.15);
  });

layer(TestApp, { timeout: "2 minutes" })(
  "Campaign A/B testing with Verified-Human-Click auto-winner",
  (test) => {
    test.effect(
      "splits subject/preheader test evenly, ignores bot clicks, auto-picks winner by Verified Human CTR, dispatches holdout with zero double-sends, reports per-variant metrics, and duplicates cleanly",
      () =>
        Effect.gen(function* abAutoWinnerLifecycle() {
          const owner = yield* sesSetup;
          const worker = yield* QueueWorker;
          const inbox = yield* QueueInbox;
          const outbox = yield* SesOutbox;
          const sql = yield* SqlClient.SqlClient;
          const list = yield* newList(owner, "AB Auto Winner");

          yield* seedSubscribedContacts(
            owner.params.organizationId,
            list.id,
            "ab-auto",
            100
          );

          const tag = nextSnsMessageId();
          const subjectA = `AB Subject A ${tag}`;
          const subjectB = `AB Subject B ${tag}`;

          const draft = yield* owner.client.campaigns.create({
            params: owner.params,
            payload: {
              abTest: {
                axis: "subject_preheader",
                evaluationWindowHours: 4,
                samplePercent: 20,
                variants: [
                  { id: "A", preheader: "Preview A", subject: subjectA },
                  { id: "B", preheader: "Preview B", subject: subjectB },
                ],
                winningMetric: "verified_human_ctr",
              },
              excludedListIds: NO_EXCLUDED_LISTS,
              from: { email: "news@acme.example" },
              html: '<p>Check out <a href="https://example.com/offer">our offer</a>.</p>',
              listIds: [list.id],
              preheader: "Preview A",
              providerConnectionId: owner.connectionId,
              subject: subjectA,
              trackClicks: true,
            },
          });

          assert.isNotNull(draft.abTest);
          assert.strictEqual(draft.abTest?.axis, "subject_preheader");
          assert.strictEqual(draft.abTest?.variants.length, 2);
          assert.isNull(draft.abState);

          const beforeOutboxCount = (yield* outbox.sent).length;

          const started = yield* owner.client.campaigns.send({
            params: { ...owner.params, campaignId: draft.id },
          });

          assert.strictEqual(started.status, "sending");
          assert.strictEqual(started.recipients.total, 100);
          assert.strictEqual(started.abState?.testCount, 20);
          assert.strictEqual(started.abState?.holdoutCount, 80);
          assert.isNull(started.abState?.winnerVariantId);

          yield* TestClock.withLive(worker.deliverAll);

          const afterTestSent = (yield* outbox.sent).slice(beforeOutboxCount);

          const sentA = afterTestSent.filter(
            (item) => item.email.subject === subjectA
          );

          const sentB = afterTestSent.filter(
            (item) => item.email.subject === subjectB
          );

          assert.strictEqual(afterTestSent.length, 20);
          assert.strictEqual(sentA.length, 10);
          assert.strictEqual(sentB.length, 10);
          assert.strictEqual(
            new Set(afterTestSent.map((item) => item.email.to)).size,
            20
          );

          const awaiting = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(awaiting.status, "sending");
          assert.strictEqual(awaiting.abState?.phase, "awaiting_winner");
          const evalAt = awaiting.abState?.evaluationAt;

          assert.isNotNull(evalAt);
          assert.isDefined(evalAt);
          assert.isNull(awaiting.abState?.winnerVariantId);

          yield* TestClock.setTime(DateTime.toEpochMillis(evalAt) - MINUTE_MS);
          assert.lengthOf(yield* inbox.takeAll, 0);

          yield* seedVariantClicks(sql, draft.id, "A", 5, false);
          yield* seedVariantClicks(sql, draft.id, "B", 3, true);

          yield* TestClock.adjust("1 minute");
          const dueJobs = yield* inbox.takeAll;

          const evalJobs = dueJobs.filter(
            (msg) =>
              msg._tag === "EvaluateCampaignAbTest" &&
              msg.campaignId === draft.id
          );

          assert.strictEqual(evalJobs.length, 1);
          const [evalMsg] = evalJobs;

          assert.isDefined(evalMsg);
          yield* worker.deliver(evalMsg);
          yield* worker.deliver(evalMsg);
          yield* TestClock.withLive(worker.deliverAll);

          const finished = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(finished.status, "sent");
          assert.strictEqual(finished.recipients.sent, 100);
          assert.strictEqual(finished.abState?.winnerVariantId, "B");
          assert.strictEqual(finished.abState?.winnerSelectedBy, "auto");
          assert.strictEqual(finished.abState?.phase, "completed");

          const allSent = (yield* outbox.sent).slice(beforeOutboxCount);

          assert.strictEqual(allSent.length, 100);
          assert.strictEqual(
            new Set(allSent.map((item) => item.email.to)).size,
            100
          );
          assert.strictEqual(
            allSent.filter((item) => item.email.subject === subjectA).length,
            10
          );
          assert.strictEqual(
            allSent.filter((item) => item.email.subject === subjectB).length,
            90
          );

          const report = yield* owner.client.campaigns.report({
            params: { ...owner.params, campaignId: draft.id },
          });

          assertAutoWinnerReportBreakdown(report);
          yield* verifyRetainedReportAfterPrune(owner, draft.id);

          const duplicated = yield* owner.client.campaigns.duplicate({
            params: { ...owner.params, campaignId: draft.id },
          });

          assert.strictEqual(duplicated.status, "draft");
          assert.isNull(duplicated.abState);
          assert.strictEqual(duplicated.abTest?.axis, "subject_preheader");
          assert.strictEqual(
            duplicated.abTest?.variants[0]?.subject,
            duplicated.subject
          );
          assert.strictEqual(duplicated.abTest?.variants[1]?.subject, subjectB);
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "renders distinct content-axis variants, supports manual winner pick without click tracking, rejects second pick, and supports variant preview",
      () =>
        Effect.gen(function* abContentManualLifecycle() {
          const owner = yield* sesSetup;
          const worker = yield* QueueWorker;
          const inbox = yield* QueueInbox;
          const outbox = yield* SesOutbox;
          const list = yield* newList(owner, "AB Content Manual");

          yield* seedSubscribedContacts(
            owner.params.organizationId,
            list.id,
            "ab-content",
            40
          );

          const tag = nextSnsMessageId();
          const subjectA = `Content A ${tag}`;
          const subjectB = `Content B ${tag}`;
          const markerA = `BODY_MARKER_A_${tag}`;
          const markerB = `BODY_MARKER_B_${tag}`;

          const draft = yield* owner.client.campaigns.create({
            params: owner.params,
            payload: {
              abTest: {
                axis: "content",
                evaluationWindowHours: 2,
                samplePercent: 20,
                variants: [
                  {
                    format: "html",
                    html: `<p>${markerA}</p>`,
                    id: "A",
                    subject: subjectA,
                  },
                  {
                    format: "html",
                    html: `<p>${markerB}</p>`,
                    id: "B",
                    subject: subjectB,
                  },
                ],
                winningMetric: "manual",
              },
              excludedListIds: NO_EXCLUDED_LISTS,
              from: { email: "news@acme.example" },
              html: `<p>${markerA}</p>`,
              listIds: [list.id],
              providerConnectionId: owner.connectionId,
              subject: subjectA,
              trackClicks: false,
            },
          });

          const previewB = yield* owner.client.campaigns.preview({
            params: { ...owner.params, campaignId: draft.id },
            payload: { variantId: "B" },
          });

          assert.strictEqual(previewB.subject, subjectB);
          assert.isTrue(previewB.html.includes(markerB));

          const beforeOutboxCount = (yield* outbox.sent).length;

          yield* owner.client.campaigns.send({
            params: { ...owner.params, campaignId: draft.id },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const afterTest = (yield* outbox.sent).slice(beforeOutboxCount);

          assert.strictEqual(afterTest.length, 8);
          assert.strictEqual(
            afterTest.filter((m) => m.email.html?.includes(markerA) === true)
              .length,
            4
          );
          assert.strictEqual(
            afterTest.filter((m) => m.email.html?.includes(markerB) === true)
              .length,
            4
          );

          yield* TestClock.adjust("5 hours");

          const evalJobs = (yield* inbox.takeAll).filter(
            (msg) =>
              msg._tag === "EvaluateCampaignAbTest" &&
              msg.campaignId === draft.id
          );

          assert.strictEqual(evalJobs.length, 0);

          const badVariantError = yield* owner.client.campaigns
            .pickAbWinner({
              params: { ...owner.params, campaignId: draft.id },
              payload: { variantId: "C" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(badVariantError._tag, "CampaignAbVariantNotFound");

          const picked = yield* owner.client.campaigns.pickAbWinner({
            params: { ...owner.params, campaignId: draft.id },
            payload: { variantId: "A" },
          });

          assert.strictEqual(picked.abState?.winnerVariantId, "A");
          assert.strictEqual(picked.abState?.winnerSelectedBy, "manual");

          const duplicatePickError = yield* owner.client.campaigns
            .pickAbWinner({
              params: { ...owner.params, campaignId: draft.id },
              payload: { variantId: "B" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            duplicatePickError._tag,
            "CampaignAbWinnerAlreadySelected"
          );

          yield* TestClock.withLive(worker.deliverAll);

          const allSent = (yield* outbox.sent).slice(beforeOutboxCount);

          assert.strictEqual(allSent.length, 40);
          assert.strictEqual(new Set(allSent.map((m) => m.email.to)).size, 40);
          assert.strictEqual(
            allSent.filter((m) => m.email.html?.includes(markerA) === true)
              .length,
            36
          );
          assert.strictEqual(
            allSent.filter((m) => m.email.html?.includes(markerB) === true)
              .length,
            4
          );
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "halts holdout when paused or auto-paused, ignores stale eval job while halted, and resumes cleanly without double-sends",
      () =>
        Effect.gen(function* abPauseAutoPauseResume() {
          const owner = yield* sesSetup;
          const worker = yield* QueueWorker;
          const inbox = yield* QueueInbox;
          const outbox = yield* SesOutbox;
          const list = yield* newList(owner, "AB Guardrail Halt");

          yield* seedSubscribedContacts(
            owner.params.organizationId,
            list.id,
            "ab-halt",
            500
          );

          const tag = nextSnsMessageId();
          const subjectA = `Halt A ${tag}`;
          const subjectB = `Halt B ${tag}`;

          const draft = yield* owner.client.campaigns.create({
            params: owner.params,
            payload: {
              abTest: {
                axis: "subject_preheader",
                evaluationWindowHours: 2,
                samplePercent: 20,
                variants: [
                  { id: "A", subject: subjectA },
                  { id: "B", subject: subjectB },
                ],
                winningMetric: "verified_human_ctr",
              },
              excludedListIds: NO_EXCLUDED_LISTS,
              from: { email: "news@acme.example" },
              html: '<p><a href="https://example.com">Link</a></p>',
              listIds: [list.id],
              providerConnectionId: owner.connectionId,
              subject: subjectA,
              trackClicks: true,
            },
          });

          const beforeOutboxCount = (yield* outbox.sent).length;

          yield* owner.client.campaigns.send({
            params: { ...owner.params, campaignId: draft.id },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const sentTest = (yield* outbox.sent).slice(beforeOutboxCount);

          assert.strictEqual(sentTest.length, 100);

          const awaiting = yield* fetchCampaign(owner, draft.id);
          const evalAt = awaiting.abState?.evaluationAt;

          assert.isNotNull(evalAt);
          assert.isDefined(evalAt);

          const sql = yield* SqlClient.SqlClient;

          const sentRows = yield* sql<{
            readonly email: string;
            readonly provider_message_id: string;
          }>`
            select email, provider_message_id
            from campaign_recipients
            where campaign_id = ${draft.id}
              and status = 'sent'
              and provider_message_id is not null
            order by contact_id asc
            limit 3
          `;

          assert.strictEqual(sentRows.length, 3);

          for (const row of sentRows) {
            const status = yield* postSignedSns(
              owner.url,
              notification(sesBounce(row.provider_message_id, "Permanent"))
            );

            assert.strictEqual(status, 200);
          }

          yield* TestClock.withLive(worker.deliverAll);

          const autoPaused = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(autoPaused.status, "paused");
          assert.strictEqual(autoPaused.pauseReason, "hard-bounce-rate");
          assert.strictEqual(autoPaused.abState?.phase, "halted");

          yield* TestClock.setTime(DateTime.toEpochMillis(evalAt) + MINUTE_MS);
          const dueJobs = yield* inbox.takeAll;

          const staleEval = dueJobs.find(
            (msg) =>
              msg._tag === "EvaluateCampaignAbTest" &&
              msg.campaignId === draft.id
          );

          assert.isDefined(staleEval);
          yield* worker.deliver(staleEval);
          yield* TestClock.withLive(worker.deliverAll);

          const stillPaused = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(stillPaused.status, "paused");
          assert.isNull(stillPaused.abState?.winnerVariantId);
          assert.strictEqual(
            (yield* outbox.sent).slice(beforeOutboxCount).length,
            100
          );

          const pickWhilePaused = yield* owner.client.campaigns
            .pickAbWinner({
              params: { ...owner.params, campaignId: draft.id },
              payload: { variantId: "A" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(pickWhilePaused._tag, "CampaignNotSending");

          const resumeKey = yield* owner.client.apiKeys.create({
            params: owner.params,
            payload: { name: "AB Resume", scopes: ["campaigns:write"] },
          });

          const clockedClient = yield* clockedApiClient(resumeKey.token);

          const resumed = yield* clockedClient.campaigns.resume({
            params: { ...owner.params, campaignId: draft.id },
          });

          assert.strictEqual(resumed.status, "sending");
          assert.isNotNull(resumed.abState?.winnerVariantId);
          assert.strictEqual(resumed.abState?.winnerSelectedBy, "auto");
          assert.strictEqual(resumed.abState?.phase, "sending_holdout");

          yield* TestClock.withLive(worker.deliverAll);

          const completed = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(completed.status, "sent");
          assert.isNotNull(completed.abState?.winnerVariantId);
          const allSent = (yield* outbox.sent).slice(beforeOutboxCount);

          assert.strictEqual(allSent.length, 500);
          assert.strictEqual(new Set(allSent.map((m) => m.email.to)).size, 500);
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "enforces minimum audience threshold and rejects pickAbWinner on non-A/B campaigns and cancelled A/B campaigns",
      () =>
        Effect.gen(function* abValidationAndCancel() {
          const owner = yield* sesSetup;
          const worker = yield* QueueWorker;
          const outbox = yield* SesOutbox;
          const smallList = yield* newList(owner, "AB Too Small");

          yield* seedSubscribedContacts(
            owner.params.organizationId,
            smallList.id,
            "ab-small",
            10
          );

          const draft = yield* owner.client.campaigns.create({
            params: owner.params,
            payload: {
              abTest: {
                axis: "subject_preheader",
                evaluationWindowHours: 4,
                samplePercent: 20,
                variants: [
                  { id: "A", subject: "Small A" },
                  { id: "B", subject: "Small B" },
                ],
                winningMetric: "verified_human_ctr",
              },
              excludedListIds: NO_EXCLUDED_LISTS,
              from: { email: "news@acme.example" },
              html: "<p>Hi</p>",
              listIds: [smallList.id],
              providerConnectionId: owner.connectionId,
              subject: "Small A",
              trackClicks: true,
            },
          });

          const tooSmall = yield* owner.client.campaigns
            .send({ params: { ...owner.params, campaignId: draft.id } })
            .pipe(Effect.flip);

          assert.strictEqual(tooSmall._tag, "AbTestAudienceTooSmall");

          const stillDraft = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(stillDraft.status, "draft");

          const plain = yield* owner.client.campaigns.create({
            params: owner.params,
            payload: {
              excludedListIds: NO_EXCLUDED_LISTS,
              from: { email: "news@acme.example" },
              html: "<p>Plain</p>",
              listIds: [smallList.id],
              providerConnectionId: owner.connectionId,
              subject: "Plain",
            },
          });

          const notAb = yield* owner.client.campaigns
            .pickAbWinner({
              params: { ...owner.params, campaignId: plain.id },
              payload: { variantId: "A" },
            })
            .pipe(Effect.flip);

          assert.strictEqual(notAb._tag, "CampaignNotAbTest");

          const cancelList = yield* newList(owner, "AB Cancel");

          yield* seedSubscribedContacts(
            owner.params.organizationId,
            cancelList.id,
            "ab-cancel",
            20
          );

          const cancelDraft = yield* owner.client.campaigns.create({
            params: owner.params,
            payload: {
              abTest: {
                axis: "subject_preheader",
                evaluationWindowHours: 1,
                samplePercent: 20,
                variants: [
                  { id: "A", subject: "Cancel A" },
                  { id: "B", subject: "Cancel B" },
                ],
                winningMetric: "verified_human_ctr",
              },
              excludedListIds: NO_EXCLUDED_LISTS,
              from: { email: "news@acme.example" },
              html: "<p>Cancel test</p>",
              listIds: [cancelList.id],
              providerConnectionId: owner.connectionId,
              subject: "Cancel A",
              trackClicks: true,
            },
          });

          const beforeCancel = (yield* outbox.sent).length;

          yield* owner.client.campaigns.send({
            params: { ...owner.params, campaignId: cancelDraft.id },
          });
          yield* TestClock.withLive(worker.deliverAll);

          assert.strictEqual(
            (yield* outbox.sent).slice(beforeCancel).length,
            4
          );

          const cancelled = yield* owner.client.campaigns.cancel({
            params: { ...owner.params, campaignId: cancelDraft.id },
          });

          assert.strictEqual(cancelled.status, "cancelled");
          assert.strictEqual(cancelled.abState?.phase, "halted");

          yield* worker.deliver(
            new EvaluateCampaignAbTest({
              campaignId: cancelDraft.id,
              evaluateAt: DateTime.makeUnsafe(new Date()),
              organizationId: owner.params.organizationId,
            })
          );
          yield* TestClock.withLive(worker.deliverAll);

          assert.strictEqual(
            (yield* outbox.sent).slice(beforeCancel).length,
            4
          );
        })
    );

    test.effect(
      "records ab-test-audience-too-small when a scheduled A/B campaign shrinks below threshold and sends cleanly when eligible",
      () =>
        Effect.gen(function* abScheduledLifecycle() {
          const owner = yield* sesSetup;
          const worker = yield* QueueWorker;
          const inbox = yield* QueueInbox;
          const outbox = yield* SesOutbox;
          const sql = yield* SqlClient.SqlClient;
          const list = yield* newList(owner, "AB Scheduled");

          yield* seedSubscribedContacts(
            owner.params.organizationId,
            list.id,
            "ab-sched",
            25
          );

          const draft = yield* owner.client.campaigns.create({
            params: owner.params,
            payload: {
              abTest: {
                axis: "subject_preheader",
                evaluationWindowHours: 2,
                samplePercent: 20,
                variants: [
                  { id: "A", subject: "Scheduled A" },
                  { id: "B", subject: "Scheduled B" },
                ],
                winningMetric: "manual",
              },
              excludedListIds: NO_EXCLUDED_LISTS,
              from: { email: "news@acme.example" },
              html: "<p>Scheduled body</p>",
              listIds: [list.id],
              providerConnectionId: owner.connectionId,
              subject: "Scheduled A",
              trackClicks: false,
            },
          });

          const scheduled = yield* owner.client.campaigns.schedule({
            params: { ...owner.params, campaignId: draft.id },
            payload: {
              localDateTime: "2030-06-15T14:00",
              timeZone: "UTC",
            },
          });

          assert.strictEqual(scheduled.status, "scheduled");

          yield* sql`
            update subscriptions
            set status = 'unsubscribed'
            where list_id = ${list.id}
              and contact_id in (
                select contact_id from subscriptions
                where list_id = ${list.id}
                order by contact_id asc limit 10
              )
          `;

          const scheduledAt = scheduled.schedule?.at;

          assert.isDefined(scheduledAt);
          yield* TestClock.setTime(DateTime.toEpochMillis(scheduledAt));

          const missedJobs = (yield* inbox.takeAll).filter(
            (msg) =>
              msg._tag === "StartScheduledCampaign" &&
              msg.campaignId === draft.id
          );

          assert.strictEqual(missedJobs.length, 1);

          if (missedJobs[0] !== undefined) {
            yield* worker.deliver(missedJobs[0]);
          }

          const missedCampaign = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(missedCampaign.status, "draft");
          assert.strictEqual(
            missedCampaign.schedule?.missed,
            "ab-test-audience-too-small"
          );

          yield* sql`
            update subscriptions
            set status = 'subscribed'
            where list_id = ${list.id}
          `;

          const rescheduled = yield* owner.client.campaigns.schedule({
            params: { ...owner.params, campaignId: draft.id },
            payload: {
              localDateTime: "2030-06-16T14:00",
              timeZone: "UTC",
            },
          });

          const rescheduledAt = rescheduled.schedule?.at;

          assert.isDefined(rescheduledAt);
          yield* TestClock.setTime(DateTime.toEpochMillis(rescheduledAt));

          const beforeScheduledSend = (yield* outbox.sent).length;

          const startJobs = (yield* inbox.takeAll).filter(
            (msg) =>
              msg._tag === "StartScheduledCampaign" &&
              msg.campaignId === draft.id
          );

          assert.strictEqual(startJobs.length, 1);

          if (startJobs[0] !== undefined) {
            yield* worker.deliver(startJobs[0]);
          }

          yield* TestClock.withLive(worker.deliverAll);

          const afterTest = (yield* outbox.sent).slice(beforeScheduledSend);

          assert.strictEqual(afterTest.length, 4);

          yield* owner.client.campaigns.pickAbWinner({
            params: { ...owner.params, campaignId: draft.id },
            payload: { variantId: "B" },
          });
          yield* TestClock.withLive(worker.deliverAll);

          const done = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(done.status, "sent");
          assert.strictEqual(
            (yield* outbox.sent).slice(beforeScheduledSend).length,
            25
          );
        }).pipe(Effect.provide(TestClock.layer()))
    );
  }
);

layer(makeTestApp({ campaignSnapshotChunkSize: 15 }), { timeout: "2 minutes" })(
  "Campaign A/B testing async chunked snapshot (preparing)",
  (test) => {
    test.effect(
      "partitions large audiences asynchronously across chunks with exact split and zero double-sends",
      () =>
        Effect.gen(function* abAsyncPreparingLifecycle() {
          const owner = yield* sesSetup;
          const worker = yield* QueueWorker;
          const outbox = yield* SesOutbox;
          const list = yield* newList(owner, "AB Async Preparing");

          yield* seedSubscribedContacts(
            owner.params.organizationId,
            list.id,
            "ab-async",
            40
          );

          const tag = nextSnsMessageId();
          const subjectA = `Async A ${tag}`;
          const subjectB = `Async B ${tag}`;

          const draft = yield* owner.client.campaigns.create({
            params: owner.params,
            payload: {
              abTest: {
                axis: "subject_preheader",
                evaluationWindowHours: 2,
                samplePercent: 20,
                variants: [
                  { id: "A", subject: subjectA },
                  { id: "B", subject: subjectB },
                ],
                winningMetric: "manual",
              },
              excludedListIds: NO_EXCLUDED_LISTS,
              from: { email: "news@acme.example" },
              html: "<p>Async A/B body</p>",
              listIds: [list.id],
              providerConnectionId: owner.connectionId,
              subject: subjectA,
              trackClicks: false,
            },
          });

          const beforeOutbox = (yield* outbox.sent).length;

          const preparing = yield* owner.client.campaigns.send({
            params: { ...owner.params, campaignId: draft.id },
          });

          assert.strictEqual(preparing.status, "preparing");

          yield* TestClock.withLive(worker.deliverAll);

          const afterTest = (yield* outbox.sent).slice(beforeOutbox);

          assert.strictEqual(afterTest.length, 8);
          assert.strictEqual(
            afterTest.filter((m) => m.email.subject === subjectA).length,
            4
          );
          assert.strictEqual(
            afterTest.filter((m) => m.email.subject === subjectB).length,
            4
          );

          const awaiting = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(awaiting.status, "sending");
          assert.strictEqual(awaiting.abState?.testCount, 8);
          assert.strictEqual(awaiting.abState?.holdoutCount, 32);
          assert.strictEqual(awaiting.abState?.phase, "awaiting_winner");

          yield* owner.client.campaigns.pickAbWinner({
            params: { ...owner.params, campaignId: draft.id },
            payload: { variantId: "B" },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const finished = yield* fetchCampaign(owner, draft.id);

          assert.strictEqual(finished.status, "sent");
          const allSent = (yield* outbox.sent).slice(beforeOutbox);

          assert.strictEqual(allSent.length, 40);
          assert.strictEqual(new Set(allSent.map((m) => m.email.to)).size, 40);
          assert.strictEqual(
            allSent.filter((m) => m.email.subject === subjectA).length,
            4
          );
          assert.strictEqual(
            allSent.filter((m) => m.email.subject === subjectB).length,
            36
          );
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
)("Campaign A/B testing hosted send-volume limit gate", (test) => {
  test.effect(
    "blocks pickAbWinner and deferred holdout resume with PlanVolumeLimitReached when monthly allowance is exhausted",
    () =>
      Effect.gen(function* abVolumeLimitGate() {
        const owner = yield* sesSetup;
        const worker = yield* QueueWorker;
        const inbox = yield* QueueInbox;
        const sql = yield* SqlClient.SqlClient;
        const list = yield* newList(owner, "AB Volume Gate");

        yield* sql`
          update organizations
          set tracking_domain = 'track.acme.example', tracking_domain_verified_at = now()
          where id = ${owner.params.organizationId}
        `;

        yield* seedSubscribedContacts(
          owner.params.organizationId,
          list.id,
          "ab-quota",
          40
        );

        const draft = yield* owner.client.campaigns.create({
          params: owner.params,
          payload: {
            abTest: {
              axis: "subject_preheader",
              evaluationWindowHours: 4,
              samplePercent: 20,
              variants: [
                { id: "A", subject: "Quota Subject A" },
                { id: "B", subject: "Quota Subject B" },
              ],
              winningMetric: "verified_human_ctr",
            },
            excludedListIds: NO_EXCLUDED_LISTS,
            from: { email: "news@acme.example", name: "Acme" },
            html: '<p><a href="https://example.com">Quota body</a></p>',
            listIds: [list.id],
            providerConnectionId: owner.connectionId,
            subject: "Quota Subject A",
            trackClicks: true,
          },
        });

        yield* owner.client.campaigns.send({
          params: { ...owner.params, campaignId: draft.id },
        });
        yield* TestClock.withLive(worker.deliverAll);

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

        const pickError = yield* owner.client.campaigns
          .pickAbWinner({
            params: { ...owner.params, campaignId: draft.id },
            payload: { variantId: "A" },
          })
          .pipe(Effect.flip);

        assert.strictEqual(pickError._tag, "PlanVolumeLimitReached");

        const awaiting = yield* fetchCampaign(owner, draft.id);
        const evalAt = awaiting.abState?.evaluationAt;

        assert.isNotNull(evalAt);
        assert.isDefined(evalAt);
        yield* TestClock.setTime(DateTime.toEpochMillis(evalAt) + MINUTE_MS);

        const dueEval = (yield* inbox.takeAll).find(
          (msg) =>
            msg._tag === "EvaluateCampaignAbTest" && msg.campaignId === draft.id
        );

        assert.isDefined(dueEval);
        yield* worker.deliver(dueEval);

        const paused = yield* fetchCampaign(owner, draft.id);

        assert.strictEqual(paused.status, "paused");
        assert.isNull(paused.abState?.winnerVariantId);

        const resumeKey = yield* owner.client.apiKeys.create({
          params: owner.params,
          payload: { name: "AB Quota Resume", scopes: ["campaigns:write"] },
        });

        const clockedClient = yield* clockedApiClient(resumeKey.token);

        const resumeError = yield* clockedClient.campaigns
          .resume({ params: { ...owner.params, campaignId: draft.id } })
          .pipe(Effect.flip);

        assert.strictEqual(resumeError._tag, "PlanVolumeLimitReached");
      }).pipe(Effect.provide(TestClock.layer()))
  );
});
