import { setTimeout as delay } from "node:timers/promises";

import { PgClient } from "@effect/sql-pg";
import { assert, describe, it as vitestIt, layer } from "@effect/vitest";
import {
  AddressVerifier,
  AdvanceAutomationRun,
  AdvanceCampaignWarmup,
  Automations,
  BillingAccounts,
  CampaignDispatchLaneResolver,
  Campaigns,
  Confirmations,
  ContactEventPartitions,
  ContactEvents,
  ContactImports,
  DeliveryEventPartitions,
  DeliveryFeedback,
  deploymentModeLayer,
  EvaluateCampaignAbTest,
  EvaluateCampaignSample,
  EventRetention,
  ImapClient,
  IncomingWebhooks,
  Integrations,
  MailgunProvider,
  OnboardingEmails,
  OperationalRetention,
  OperatorPostalAddress,
  Organizations,
  PollSmtpBounceMailbox,
  LettermintProvider,
  PostmarkProvider,
  PrepareCampaignSnapshot,
  ProcessContactImport,
  ProviderConnections,
  ProviderSetupSessions,
  PublicPagesUrl,
  PublicUrl,
  Queue,
  QUEUE_RETRIES,
  QUEUE_RETRY_DELAY_SECONDS,
  queueRetryDelaySeconds,
  Scheduler,
  SecurityEvents,
  SecurityLogRetention,
  SEND_BATCH_SIZE,
  SendCampaignBatch,
  SendGridProvider,
  SendingDomains,
  SendConfirmationEmail,
  SendTransactionalMessage,
  SesProvider,
  SignedTokens,
  SmtpBounceMailboxes,
  SmtpProvider,
  StartScheduledCampaign,
  Storage,
  SystemMailer,
  TransactionalMessages,
  VerifySignupAddress,
} from "@repo/core";
import {
  emptyDatabase,
  migratedDatabase,
  PostgresLive,
} from "@repo/db/testing";
import {
  AutomationRunIdSchema,
  CampaignIdSchema,
  ContactIdSchema,
  ContactImportIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  StepIdSchema,
  TransactionalMessageIdSchema,
} from "@repo/domain";
import { SEND_TIMEOUT_SECONDS } from "@repo/providers/smtp";
import {
  ConfigProvider,
  DateTime,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Option,
  Redacted,
  Ref,
  Schema,
  Scope,
} from "effect";
import { Dns } from "effect/net";
import { SqlClient } from "effect/sql";
import { PgBoss, TestClock } from "pg-boss";
import type {
  BamEvent,
  BamStatusSummary,
  Job,
  ScheduleOptions,
  StopOptions,
  UpdateQueueOptions,
  WorkHandler,
  WorkOptions,
} from "pg-boss";

import { migrateOnBoot } from "../src/migrate.ts";
import {
  acquireBoss,
  AUTOMATION_QUEUE,
  AUTOMATION_QUEUE_CONCURRENCY,
  AUTOMATION_QUEUE_GROUP_CONCURRENCY,
  AUTOMATION_QUEUE_OPTIONS,
  Boss,
  BACKGROUND_QUEUE_POLLING_INTERVAL_SECONDS,
  BOSS_STOP_TIMEOUT_MS,
  BULK_CONFIRMATION_PRIORITY,
  CAMPAIGN_QUEUE,
  CAMPAIGN_QUEUE_CONCURRENCY,
  CAMPAIGN_QUEUE_GROUP_CONCURRENCY,
  CAMPAIGN_QUEUE_OPTIONS,
  CAMPAIGN_SCALE_QUEUE,
  CAMPAIGN_SCALE_QUEUE_CONCURRENCY,
  CAMPAIGN_SCALE_QUEUE_GROUP_CONCURRENCY,
  CAMPAIGN_SCALE_QUEUE_OPTIONS,
  consumeQueueJobs,
  DEFAULT_QUEUE_LISTEN_NOTIFY,
  DEFAULT_QUEUE_POOL_MAX,
  ENQUEUE_ONLY_BOSS_STOP_TIMEOUT_MS,
  LEGACY_MESSAGES_QUEUE,
  LEGACY_MESSAGES_QUEUE_CONCURRENCY,
  logBossError,
  logBossWarning,
  MAINTENANCE_QUEUE_CONCURRENCY,
  MAINTENANCE_QUEUE_OPTIONS,
  maintainPgBossIndexes,
  makePgBossLive,
  makeQueueWorkersLive,
  MAX_QUEUE_CONCURRENCY,
  MAX_QUEUE_POOL_MAX,
  migratePgBoss,
  MIN_QUEUE_CONCURRENCY,
  MIN_QUEUE_POOL_MAX,
  OUTBOUND_WEBHOOKS_QUEUE,
  OUTBOUND_WEBHOOKS_QUEUE_CONCURRENCY,
  OUTBOUND_WEBHOOKS_QUEUE_GROUP_CONCURRENCY,
  PG_BOSS_MIGRATION_SESSION_STATEMENTS,
  PgBossLive,
  PgBossQueueLive,
  POLL_SES_HEALTH_QUEUE,
  POLL_SES_HEALTH_QUEUE_CONCURRENCY,
  POLL_SES_HEALTH_QUEUE_GROUP_CONCURRENCY,
  POLL_SES_HEALTH_QUEUE_OPTIONS,
  POLL_SMTP_BOUNCES_QUEUE,
  POLL_SMTP_BOUNCES_QUEUE_CONCURRENCY,
  POLL_SMTP_BOUNCES_QUEUE_GROUP_CONCURRENCY,
  POLL_SMTP_BOUNCES_QUEUE_OPTIONS,
  PROVIDER_SUPPRESSION_SYNC_QUEUE,
  PROVIDER_SUPPRESSION_SYNC_QUEUE_CONCURRENCY,
  PROVIDER_SUPPRESSION_SYNC_QUEUE_GROUP_CONCURRENCY,
  PRUNE_SNS_MESSAGES_QUEUE,
  PRUNE_SNS_MESSAGES_QUEUE_CONCURRENCY,
  PRUNE_SNS_MESSAGES_QUEUE_OPTIONS,
  PURGE_ORGANIZATION_QUEUE,
  PURGE_ORGANIZATION_QUEUE_CONCURRENCY,
  PURGE_ORGANIZATION_QUEUE_GROUP_CONCURRENCY,
  PURGE_ORGANIZATION_QUEUE_OPTIONS,
  RUN_SUNSET_POLICIES_QUEUE,
  RUN_SUNSET_POLICIES_QUEUE_CONCURRENCY,
  RUN_SUNSET_POLICIES_QUEUE_OPTIONS,
  RUN_SUNSET_POLICY_ORG_QUEUE,
  RUN_SUNSET_POLICY_ORG_QUEUE_CONCURRENCY,
  RUN_SUNSET_POLICY_ORG_QUEUE_GROUP_CONCURRENCY,
  RUN_SUNSET_POLICY_ORG_QUEUE_OPTIONS,
  QUEUE_INSERT_CHUNK_SIZE,
  QueueWorkersLive,
  readQueueConfig,
  reindexPgBossIndexes,
  runMaintenanceJob,
  runPgBossMigration,
  SES_HEALTH_SCHEDULER_QUEUE,
  SES_HEALTH_SCHEDULER_QUEUE_CONCURRENCY,
  SES_HEALTH_SCHEDULER_QUEUE_OPTIONS,
  SMTP_BOUNCE_SCHEDULER_QUEUE,
  SMTP_BOUNCE_SCHEDULER_QUEUE_CONCURRENCY,
  SMTP_BOUNCE_SCHEDULER_QUEUE_OPTIONS,
  TRANSACTIONAL_QUEUE,
  TRANSACTIONAL_QUEUE_CONCURRENCY,
  TRANSACTIONAL_QUEUE_GROUP_CONCURRENCY,
  TRANSACTIONAL_QUEUE_OPTIONS,
  WEBHOOK_FEEDBACK_QUEUE,
  WEBHOOK_FEEDBACK_QUEUE_CONCURRENCY,
  WEBHOOK_FEEDBACK_QUEUE_GROUP_CONCURRENCY,
} from "../src/queue.ts";
import type { BossErrorEvent, BossWarningEvent } from "../src/queue.ts";

const readQueueConfigWith = (env: Record<string, string>) =>
  readQueueConfig.pipe(
    Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })))
  );

const hasPgbossSchema = (connectionUrl: string) =>
  Effect.gen(function* checkSchema() {
    const sql = yield* SqlClient.SqlClient;

    const [row] = yield* sql<{ readonly exists: boolean }>`
      select to_regclass('pgboss.job') is not null as exists
    `;

    return row?.exists ?? false;
  }).pipe(
    Effect.provide(PgClient.layer({ url: Redacted.make(connectionUrl) }))
  );

const countQueueConnections = (connectionUrl: string) =>
  Effect.gen(function* countConnections() {
    const sql = yield* SqlClient.SqlClient;

    const [row] = yield* sql<{ readonly count: number }>`
      select count(*)::int as count
      from pg_stat_activity
      where datname = current_database()
        and application_name = 'mailquilt-queue'
    `;

    return row?.count ?? -1;
  }).pipe(
    Effect.provide(PgClient.layer({ url: Redacted.make(connectionUrl) }))
  );

const MAINTENANCE_QUEUE = "maintenance";

const HEARTBEAT_LAPSED_MS = 31 * 1000;

const RECLAIM_WITHIN_MS = 3 * 60 * 1000;

// WARNING: the batch is claimed with fetch() and never finished, which pg-boss treats as a worker that died holding it: no heartbeat after the claim, no failed job.
const reclaimedWithin = (url: string, windowMs: number) =>
  Effect.acquireUseRelease(
    Effect.promise(async () => {
      const clock = new TestClock();
      const boss = new PgBoss({ clock, connectionString: url });
      await boss.start();

      return { boss, clock };
    }),
    ({ boss, clock }) =>
      Effect.promise(async () => {
        const [claimed] = await boss.fetch(CAMPAIGN_QUEUE);

        if (claimed === undefined) {
          return false;
        }

        const claimedAt = clock.now();

        await clock.setTime(claimedAt + HEARTBEAT_LAPSED_MS);
        await boss.supervise(CAMPAIGN_QUEUE);
        await clock.setTime(claimedAt + windowMs);

        const [again] = await boss.fetch(CAMPAIGN_QUEUE);

        return again?.id === claimed.id;
      }),
    ({ boss }) => Effect.promise(() => boss.stop({ graceful: false }))
  );

const batch = (number: number) =>
  new SendCampaignBatch({
    batch: number,
    campaignId: CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q"),
    organizationId: OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q"),
  });

const runtimeQueueIn = (url: string) =>
  PgBossLive.pipe(
    Layer.provideMerge(PgClient.layer({ url: Redacted.make(url) })),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromEnv({ env: { DATABASE_URL: url } })
      )
    )
  );

const queueIn = (url: string, extraEnv?: Record<string, string>) =>
  PgBossLive.pipe(
    Layer.provideMerge(PgClient.layer({ url: Redacted.make(url) })),
    Layer.provide(Layer.effectDiscard(migratePgBoss)),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromEnv({ env: { DATABASE_URL: url, ...extraEnv } })
      )
    )
  );

const enqueueIn = (outcome: "commits" | "rolls back", message: number) =>
  Effect.gen(function* enqueueInTransaction() {
    const sql = yield* SqlClient.SqlClient;
    const queue = yield* Queue;

    yield* sql
      .withTransaction(
        Effect.gen(function* enqueueThenFinish() {
          yield* queue.enqueue([batch(message)]);

          if (outcome === "rolls back") {
            return yield* Effect.fail("rolled back");
          }
        })
      )
      .pipe(Effect.ignore);
  });

const DUE = DateTime.makeUnsafe("2099-12-01T14:00:00Z");

const scheduleIn = (outcome: "commits" | "rolls back", campaign: string) =>
  Effect.gen(function* scheduleInTransaction() {
    const sql = yield* SqlClient.SqlClient;
    const scheduler = yield* Scheduler;

    const message = new StartScheduledCampaign({
      at: DUE,
      campaignId: CampaignIdSchema.make(campaign),
      organizationId: OrganizationIdSchema.make(
        "org_01h455vb4pex5vsknk084sn02q"
      ),
    });

    yield* sql
      .withTransaction(
        Effect.gen(function* scheduleThenFinish() {
          yield* scheduler.schedule(message, DUE);

          if (outcome === "rolls back") {
            return yield* Effect.fail("rolled back");
          }
        })
      )
      .pipe(Effect.ignore);
  });

const campaignsTaken = async (boss: PgBoss) => {
  const jobs = await boss.fetch<{ readonly campaignId: string }>(
    CAMPAIGN_QUEUE,
    { batchSize: 10 }
  );

  return jobs.map((job) => job.data.campaignId);
};

const takenBeforeAndAt = (url: string, due: number) =>
  Effect.acquireUseRelease(
    Effect.promise(async () => {
      const clock = new TestClock(due - 1000);
      const boss = new PgBoss({ clock, connectionString: url });
      await boss.start();

      return { boss, clock };
    }),
    ({ boss, clock }) =>
      Effect.promise(async () => {
        const before = await campaignsTaken(boss);
        await clock.setTime(due);

        return [before, await campaignsTaken(boss)];
      }),
    ({ boss }) => Effect.promise(() => boss.stop({ graceful: false }))
  );

interface QueuedJob {
  readonly data: { readonly batch: number };
  readonly retryLimit: number;
  readonly retryDelay: number;
  readonly retryBackoff: boolean;
  readonly retryDelayMax: number | null;
  readonly expireSeconds: number;
}

const queuedJobs = Effect.gen(function* queuedJobs() {
  const sql = yield* SqlClient.SqlClient;

  return yield* sql<QueuedJob>`
    select
      data,
      retry_limit as "retryLimit",
      retry_delay as "retryDelay",
      retry_backoff as "retryBackoff",
      retry_delay_max as "retryDelayMax",
      expire_seconds as "expireSeconds"
    from pgboss.job
    where name = ${CAMPAIGN_QUEUE}
  `.withoutTransform;
});

layer(PostgresLive, { timeout: "2 minutes" })("pg-boss Queue", (it) => {
  it.effect(
    "queues a message only if the transaction that queued it commits",
    () =>
      Effect.gen(function* committedOnly() {
        const url = yield* emptyDatabase;

        const jobs = yield* Effect.gen(function* queueTwice() {
          yield* enqueueIn("commits", 1);
          yield* enqueueIn("rolls back", 2);

          return yield* queuedJobs;
        }).pipe(Effect.provide(queueIn(url)));

        assert.deepStrictEqual(
          jobs.map((job) => job.data.batch),
          [1]
        );
      })
  );

  it.effect(
    "routes messages across priority queues and poll-smtp-bounces transactionally, including Scale lane resolution, double opt-in confirmations, and singletonKey",
    () =>
      Effect.gen(function* routesPriorityQueues() {
        const url = yield* emptyDatabase;

        const messageId = TransactionalMessageIdSchema.make(
          "trx_01h455vb4pex5vsknk084sn02q"
        );

        const standardOrgId = OrganizationIdSchema.make(
          "org_01h455vb4pex5vsknk084sn02q"
        );

        const scaleOrgId = OrganizationIdSchema.make(
          "org_01h455vb4pex5vsknk084sn02r"
        );

        const campaignId = CampaignIdSchema.make(
          "cmp_01h455vb4pex5vsknk084sn02q"
        );

        const runId = AutomationRunIdSchema.make(
          "aur_01h455vb4pex5vsknk084sn02q"
        );

        const providerConnectionId = ProviderConnectionIdSchema.make(
          "pcn_01h455vb4pex5vsknk084sn02q"
        );

        const laneResolver = Layer.succeed(CampaignDispatchLaneResolver, {
          laneFor: (organizationId) =>
            Effect.succeed(
              organizationId === scaleOrgId
                ? ("scale" as const)
                : ("standard" as const)
            ),
        });

        const warmupSliceAt = DateTime.makeUnsafe("2026-12-26T12:00:00.000Z");
        const abEvaluateAt = DateTime.makeUnsafe("2026-12-25T13:00:00.000Z");

        const sampleEvaluateAt = DateTime.makeUnsafe(
          "2026-12-25T12:00:00.000Z"
        );

        const abSingletonKey = `ab-eval:${campaignId}:${DateTime.formatIso(abEvaluateAt)}`;
        const sampleSingletonKey = `sample-eval:${campaignId}:${DateTime.formatIso(sampleEvaluateAt)}`;
        const warmupSingletonKey = `${campaignId}:1:${DateTime.formatIso(warmupSliceAt)}`;

        const abMessage = new EvaluateCampaignAbTest({
          campaignId,
          evaluateAt: abEvaluateAt,
          organizationId: scaleOrgId,
        });

        const sampleMessage = new EvaluateCampaignSample({
          campaignId,
          evaluateAt: sampleEvaluateAt,
          organizationId: scaleOrgId,
        });

        const warmupMessage = new AdvanceCampaignWarmup({
          campaignId,
          expectedDay: 1,
          organizationId: standardOrgId,
          sliceAt: warmupSliceAt,
        });

        const { afterComplete, rows } = yield* Effect.gen(
          function* enqueueAcrossQueues() {
            const sql = yield* SqlClient.SqlClient;
            const queue = yield* Queue;

            yield* sql.withTransaction(
              queue.enqueue([
                new SendTransactionalMessage({
                  messageId,
                  organizationId: standardOrgId,
                }),
                new SendConfirmationEmail({
                  contactId: ContactIdSchema.make(
                    "cnt_01h455vb4pex5vsknk084sn02q"
                  ),
                  listId: ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q"),
                  organizationId: standardOrgId,
                }),
                new AdvanceAutomationRun({
                  expectedStepId: StepIdSchema.make("send_welcome"),
                  expectedWakeAt: null,
                  organizationId: standardOrgId,
                  runId,
                }),
                new SendCampaignBatch({
                  batch: 0,
                  campaignId,
                  lane: "scale",
                  organizationId: standardOrgId,
                }),
                new SendCampaignBatch({
                  batch: 1,
                  campaignId,
                  organizationId: scaleOrgId,
                }),
                new SendCampaignBatch({
                  batch: 2,
                  campaignId,
                  organizationId: standardOrgId,
                }),
                new PrepareCampaignSnapshot({
                  campaignId,
                  lane: "scale",
                  organizationId: scaleOrgId,
                }),
                new PrepareCampaignSnapshot({
                  campaignId,
                  organizationId: standardOrgId,
                }),
                abMessage,
                sampleMessage,
                warmupMessage,
                new VerifySignupAddress({
                  contactId: ContactIdSchema.make(
                    "cnt_01h455vb4pex5vsknk084sn02q"
                  ),
                  organizationId: standardOrgId,
                }),
                new PollSmtpBounceMailbox({
                  organizationId: standardOrgId,
                  providerConnectionId,
                }),
              ])
            );

            yield* sql.withTransaction(
              queue.enqueue([abMessage, sampleMessage, warmupMessage])
            );

            const initialRows = yield* sql<{
              readonly name: string;
              readonly groupId: string | null;
              readonly singletonKey: string | null;
              readonly data: { readonly _tag: string; readonly batch?: number };
            }>`
            select name, group_id as "groupId", singleton_key as "singletonKey", data
            from pgboss.job
            where singleton_on is null
            order by name asc, data->>'_tag' asc, coalesce((data->>'batch')::int, -1) asc
          `.withoutTransform;

            yield* sql`update pgboss.job set state = 'completed', completed_on = now() where singleton_key in (${abSingletonKey}, ${sampleSingletonKey}, ${warmupSingletonKey})`;
            yield* sql.withTransaction(
              queue.enqueue([abMessage, sampleMessage, warmupMessage])
            );

            const reQueuedRows = yield* sql<{
              readonly singletonKey: string | null;
              readonly state: string;
            }>`
            select singleton_key as "singletonKey", state::text as state
            from pgboss.job
            where singleton_key in (${abSingletonKey}, ${sampleSingletonKey}, ${warmupSingletonKey})
            order by singleton_key asc, state asc
          `.withoutTransform;

            return { afterComplete: reQueuedRows, rows: initialRows };
          }
        ).pipe(Effect.provide(queueIn(url)), Effect.provide(laneResolver));

        assert.deepStrictEqual(
          rows.map(
            (row) =>
              `${row.name} ${row.data._tag} ${row.groupId} ${row.singletonKey ?? "null"} ${row.data.batch ?? "undefined"}`
          ),
          [
            `${POLL_SMTP_BOUNCES_QUEUE} PollSmtpBounceMailbox ${standardOrgId} ${providerConnectionId} undefined`,
            `${AUTOMATION_QUEUE} AdvanceAutomationRun ${standardOrgId} null undefined`,
            `${CAMPAIGN_QUEUE} AdvanceCampaignWarmup ${standardOrgId} ${warmupSingletonKey} undefined`,
            `${CAMPAIGN_QUEUE} PrepareCampaignSnapshot ${standardOrgId} null undefined`,
            `${CAMPAIGN_QUEUE} SendCampaignBatch ${standardOrgId} null 2`,
            `${CAMPAIGN_QUEUE} VerifySignupAddress ${standardOrgId} null undefined`,
            `${CAMPAIGN_SCALE_QUEUE} EvaluateCampaignAbTest ${scaleOrgId} ${abSingletonKey} undefined`,
            `${CAMPAIGN_SCALE_QUEUE} EvaluateCampaignSample ${scaleOrgId} ${sampleSingletonKey} undefined`,
            `${CAMPAIGN_SCALE_QUEUE} PrepareCampaignSnapshot ${scaleOrgId} null undefined`,
            `${CAMPAIGN_SCALE_QUEUE} SendCampaignBatch ${standardOrgId} null 0`,
            `${CAMPAIGN_SCALE_QUEUE} SendCampaignBatch ${scaleOrgId} null 1`,
            `${TRANSACTIONAL_QUEUE} SendConfirmationEmail ${standardOrgId} null undefined`,
            `${TRANSACTIONAL_QUEUE} SendTransactionalMessage ${standardOrgId} null undefined`,
          ]
        );
        assert.deepStrictEqual(afterComplete, [
          { singletonKey: abSingletonKey, state: "completed" },
          { singletonKey: abSingletonKey, state: "created" },
          { singletonKey: warmupSingletonKey, state: "completed" },
          { singletonKey: warmupSingletonKey, state: "created" },
          { singletonKey: sampleSingletonKey, state: "completed" },
          { singletonKey: sampleSingletonKey, state: "created" },
        ]);
      })
  );

  it.effect(
    "isolates send-transactional, send-automation, and send-campaign-scale from a saturated send-campaign queue and prevents one slow Organization from starving another on send-campaign",
    () =>
      Effect.gen(function* priorityAndFairnessIsolation() {
        const url = yield* emptyDatabase;

        const largeProOrg = OrganizationIdSchema.make(
          "org_01h455vb4pex5vsknk084sn02a"
        );

        const smallProOrg = OrganizationIdSchema.make(
          "org_01h455vb4pex5vsknk084sn02b"
        );

        const scaleOrg = OrganizationIdSchema.make(
          "org_01h455vb4pex5vsknk084sn02c"
        );

        const largeCampaignId = CampaignIdSchema.make(
          "cmp_01h455vb4pex5vsknk084sn02a"
        );

        const smallCampaignId = CampaignIdSchema.make(
          "cmp_01h455vb4pex5vsknk084sn02b"
        );

        const scaleCampaignId = CampaignIdSchema.make(
          "cmp_01h455vb4pex5vsknk084sn02c"
        );

        const largeOrgAtGroupCap = yield* Deferred.make<undefined>();
        const releaseProBatches = yield* Deferred.make<undefined>();
        const transactionalDone = yield* Deferred.make<undefined>();
        const confirmationDone = yield* Deferred.make<undefined>();
        const automationDone = yield* Deferred.make<undefined>();
        const scaleCampaignDone = yield* Deferred.make<undefined>();
        const smallProDone = yield* Deferred.make<undefined>();
        const allLargeDone = yield* Deferred.make<undefined>();

        const activeLargeCount = yield* Ref.make(0);
        const peakLargeConcurrency = yield* Ref.make(0);
        const completedLargeBatches = yield* Ref.make<readonly number[]>([]);
        const completionOrder = yield* Ref.make<readonly string[]>([]);

        const laneResolver = Layer.succeed(CampaignDispatchLaneResolver, {
          laneFor: (organizationId) =>
            Effect.succeed(
              organizationId === scaleOrg
                ? ("scale" as const)
                : ("standard" as const)
            ),
        });

        const totalLargeBatches = 6;
        const nextLargeBatch = yield* Ref.make(4);

        const recordCompletion = (label: string) =>
          Ref.update(completionOrder, (items) => [...items, label]);

        const fairnessCampaigns = Layer.mock(Campaigns, {
          queuedBatch: (id) =>
            Effect.gen(function* handleBatch() {
              if (id === largeCampaignId) {
                const count = yield* Ref.updateAndGet(
                  activeLargeCount,
                  (n) => n + 1
                );

                yield* Ref.update(peakLargeConcurrency, (peak) =>
                  Math.max(peak, count)
                );

                if (count >= CAMPAIGN_QUEUE_GROUP_CONCURRENCY) {
                  yield* Deferred.succeed(largeOrgAtGroupCap, undefined);
                }

                yield* Deferred.await(releaseProBatches);
              }

              // SAFETY: empty recipients with status "sending" triggers settleBatch directly without external providers.
              return Option.some({
                recipients: [],
                status: "sending",
              } as never);
            }),
          settleBatch: (
            id,
            batchNumber,
            _claimedBefore,
            _cutOff,
            _sampleEvaluateAt,
            _scheduleSampleEvaluation,
            enqueueNextBatch
          ) =>
            Effect.gen(function* settleAndRefill() {
              if (id === scaleCampaignId) {
                yield* recordCompletion("scale-campaign");
                yield* Deferred.succeed(scaleCampaignDone, undefined);
              } else if (id === smallCampaignId) {
                yield* recordCompletion("small-pro-campaign");
                yield* Deferred.succeed(smallProDone, undefined);
              } else if (id === largeCampaignId) {
                yield* Ref.update(activeLargeCount, (n) => Math.max(0, n - 1));

                const next = yield* Ref.modify(nextLargeBatch, (cursor) =>
                  cursor < totalLargeBatches
                    ? [cursor, cursor + 1]
                    : [undefined, cursor]
                );

                if (next !== undefined && enqueueNextBatch !== undefined) {
                  yield* enqueueNextBatch(next);
                }

                const doneList = yield* Ref.updateAndGet(
                  completedLargeBatches,
                  (list) => [...list, batchNumber]
                );

                yield* recordCompletion(`large-pro-${batchNumber}`);

                if (doneList.length === totalLargeBatches) {
                  yield* Deferred.succeed(allLargeDone, undefined);
                }
              }

              return { unsettled: false };
            }),
        });

        const fairnessConfirmations = Layer.mock(Confirmations, {
          pendingFor: () =>
            recordCompletion("confirmation").pipe(
              Effect.andThen(Deferred.succeed(confirmationDone, undefined)),
              Effect.as(Option.none())
            ),
        });

        const fairnessTransactional = Layer.mock(TransactionalMessages, {
          loadForDelivery: () =>
            recordCompletion("transactional").pipe(
              Effect.andThen(Deferred.succeed(transactionalDone, undefined)),
              Effect.as(Option.none())
            ),
          pruneExpiredIdempotencyKeys: () => Effect.succeed(0),
          redactExpiredBodies: () => Effect.succeed(0),
        });

        const fairnessAutomations = Layer.mock(Automations, {
          loadRun: () =>
            recordCompletion("automation").pipe(
              Effect.andThen(Deferred.succeed(automationDone, undefined)),
              Effect.as(Option.none())
            ),
        });

        const basePorts = Layer.mergeAll(
          workerPorts({ campaigns: fairnessCampaigns }),
          queueIn(url),
          laneResolver,
          fairnessConfirmations,
          fairnessTransactional,
          fairnessAutomations
        );

        yield* Effect.scoped(
          Effect.gen(function* runFairnessScenario() {
            const queue = yield* Queue;

            yield* Layer.build(
              makeQueueWorkersLive({ pollingIntervalSeconds: 0.5 })
            );

            yield* queue.enqueue([
              new SendCampaignBatch({
                batch: 0,
                campaignId: largeCampaignId,
                organizationId: largeProOrg,
              }),
              new SendCampaignBatch({
                batch: 1,
                campaignId: largeCampaignId,
                organizationId: largeProOrg,
              }),
              new SendCampaignBatch({
                batch: 2,
                campaignId: largeCampaignId,
                organizationId: largeProOrg,
              }),
              new SendCampaignBatch({
                batch: 3,
                campaignId: largeCampaignId,
                organizationId: largeProOrg,
              }),
            ]);

            yield* Deferred.await(largeOrgAtGroupCap);

            yield* queue.enqueue([
              new SendTransactionalMessage({
                messageId: TransactionalMessageIdSchema.make(
                  "trx_01h455vb4pex5vsknk084sn02z"
                ),
                organizationId: smallProOrg,
              }),
              new SendConfirmationEmail({
                contactId: ContactIdSchema.make(
                  "cnt_01h455vb4pex5vsknk084sn02z"
                ),
                listId: ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02z"),
                organizationId: smallProOrg,
              }),
              new AdvanceAutomationRun({
                expectedStepId: StepIdSchema.make("send_welcome"),
                expectedWakeAt: null,
                organizationId: smallProOrg,
                runId: AutomationRunIdSchema.make(
                  "aur_01h455vb4pex5vsknk084sn02z"
                ),
              }),
              new SendCampaignBatch({
                batch: 0,
                campaignId: scaleCampaignId,
                organizationId: scaleOrg,
              }),
              new SendCampaignBatch({
                batch: 0,
                campaignId: smallCampaignId,
                organizationId: smallProOrg,
              }),
            ]);

            yield* Effect.all(
              [
                Deferred.await(transactionalDone),
                Deferred.await(confirmationDone),
                Deferred.await(automationDone),
                Deferred.await(scaleCampaignDone),
                Deferred.await(smallProDone),
              ],
              { concurrency: "unbounded" }
            );

            assert.isEmpty(yield* Ref.get(completedLargeBatches));
            assert.isAtMost(
              yield* Ref.get(peakLargeConcurrency),
              CAMPAIGN_QUEUE_GROUP_CONCURRENCY
            );

            yield* Deferred.succeed(releaseProBatches, undefined);
            yield* Deferred.await(allLargeDone);

            assert.isAtMost(
              yield* Ref.get(peakLargeConcurrency),
              CAMPAIGN_QUEUE_GROUP_CONCURRENCY
            );

            const order = yield* Ref.get(completionOrder);
            const smallIndex = order.indexOf("small-pro-campaign");

            const lastLargeIndex = order.indexOf(
              `large-pro-${totalLargeBatches - 1}`
            );

            assert.isAtLeast(smallIndex, 0);
            assert.isBelow(smallIndex, lastLargeIndex);
          }).pipe(
            Effect.ensuring(Deferred.succeed(releaseProBatches, undefined))
          )
        ).pipe(Effect.provide(basePorts));
      })
  );

  it.effect(
    "persists notify=true on all pg-boss queues by default and turns it off when QUEUE_LISTEN_NOTIFY=false",
    () =>
      Effect.gen(function* togglesQueueNotifyFlag() {
        const url = yield* emptyDatabase;

        const readNotifyFlags = Effect.gen(function* queryQueueNotify() {
          const sql = yield* SqlClient.SqlClient;

          const rows = yield* sql<{
            readonly name: string;
            readonly notify: boolean;
          }>`
            select name, notify
            from pgboss.queue
            where name not like '__pgboss__%'
            order by name asc
          `.withoutTransform;

          return Object.fromEntries(rows.map((row) => [row.name, row.notify]));
        });

        const enabledFlags = yield* readNotifyFlags.pipe(
          Effect.provide(queueIn(url))
        );

        assert.deepStrictEqual(enabledFlags, {
          [AUTOMATION_QUEUE]: true,
          [CAMPAIGN_QUEUE]: true,
          [CAMPAIGN_SCALE_QUEUE]: true,
          [LEGACY_MESSAGES_QUEUE]: true,
          [MAINTENANCE_QUEUE]: true,
          [OUTBOUND_WEBHOOKS_QUEUE]: true,
          [POLL_SES_HEALTH_QUEUE]: true,
          [POLL_SMTP_BOUNCES_QUEUE]: true,
          [PROVIDER_SUPPRESSION_SYNC_QUEUE]: true,
          [PRUNE_SNS_MESSAGES_QUEUE]: true,
          [PURGE_ORGANIZATION_QUEUE]: true,
          [RUN_SUNSET_POLICIES_QUEUE]: true,
          [RUN_SUNSET_POLICY_ORG_QUEUE]: true,
          [SES_HEALTH_SCHEDULER_QUEUE]: true,
          [SMTP_BOUNCE_SCHEDULER_QUEUE]: true,
          [TRANSACTIONAL_QUEUE]: true,
          [WEBHOOK_FEEDBACK_QUEUE]: true,
        });

        const disabledFlags = yield* readNotifyFlags.pipe(
          Effect.provide(queueIn(url, { QUEUE_LISTEN_NOTIFY: "false" }))
        );

        assert.deepStrictEqual(disabledFlags, {
          [AUTOMATION_QUEUE]: false,
          [CAMPAIGN_QUEUE]: false,
          [CAMPAIGN_SCALE_QUEUE]: false,
          [LEGACY_MESSAGES_QUEUE]: false,
          [MAINTENANCE_QUEUE]: false,
          [OUTBOUND_WEBHOOKS_QUEUE]: false,
          [POLL_SES_HEALTH_QUEUE]: false,
          [POLL_SMTP_BOUNCES_QUEUE]: false,
          [PROVIDER_SUPPRESSION_SYNC_QUEUE]: false,
          [PRUNE_SNS_MESSAGES_QUEUE]: false,
          [PURGE_ORGANIZATION_QUEUE]: false,
          [RUN_SUNSET_POLICIES_QUEUE]: false,
          [RUN_SUNSET_POLICY_ORG_QUEUE]: false,
          [SES_HEALTH_SCHEDULER_QUEUE]: false,
          [SMTP_BOUNCE_SCHEDULER_QUEUE]: false,
          [TRANSACTIONAL_QUEUE]: false,
          [WEBHOOK_FEEDBACK_QUEUE]: false,
        });
      })
  );

  it.effect(
    "retries a message with backoff, and expires a batch only after every email in it could have timed out, on an install whose queue had other options",
    () =>
      Effect.gen(function* retryOptions() {
        const url = yield* emptyDatabase;

        yield* Effect.acquireUseRelease(
          Effect.promise(async () => {
            const boss = new PgBoss({ connectionString: url });
            await boss.start();

            return boss;
          }),
          (boss) =>
            Effect.promise(() =>
              boss.createQueue(CAMPAIGN_QUEUE, {
                expireInSeconds: 60,
                retryLimit: 1,
              })
            ),
          (boss) => Effect.promise(() => boss.stop({ graceful: false }))
        );

        const [job] = yield* Effect.gen(function* queueOne() {
          yield* enqueueIn("commits", 1);

          return yield* queuedJobs;
        }).pipe(Effect.provide(queueIn(url)));

        assert.deepStrictEqual(
          {
            retryBackoff: job?.retryBackoff,
            retryDelay: job?.retryDelay,
            retryDelayMax: job?.retryDelayMax,
            retryLimit: job?.retryLimit,
          },
          {
            retryBackoff: true,
            retryDelay: QUEUE_RETRY_DELAY_SECONDS,
            retryDelayMax: queueRetryDelaySeconds(QUEUE_RETRIES),
            retryLimit: QUEUE_RETRIES,
          }
        );
        assert.isAtLeast(
          job?.expireSeconds ?? 0,
          SEND_BATCH_SIZE * SEND_TIMEOUT_SECONDS
        );
      })
  );

  it.effect(
    "hands a batch whose worker died holding it to another worker within 3 minutes",
    () =>
      Effect.gen(function* workerDiedHoldingBatch() {
        const url = yield* emptyDatabase;

        yield* Effect.gen(function* queueOneBatch() {
          yield* enqueueIn("commits", 1);
        }).pipe(Effect.provide(queueIn(url)));

        assert.isTrue(yield* reclaimedWithin(url, RECLAIM_WITHIN_MS));
      })
  );

  it.effect(
    "delivers a scheduled message once its time comes and not before, only if the transaction that scheduled it commits",
    () =>
      Effect.gen(function* scheduledMessage() {
        const url = yield* emptyDatabase;

        yield* Effect.gen(function* scheduleTwice() {
          yield* scheduleIn("commits", "cmp_01h455vb4pex5vsknk084sn02q");
          yield* scheduleIn("rolls back", "cmp_01h455vb4pex5vsknk084sn02r");
        }).pipe(Effect.provide(queueIn(url)));

        const due = DateTime.toEpochMillis(DUE);

        assert.deepStrictEqual(yield* takenBeforeAndAt(url, due), [
          [],
          ["cmp_01h455vb4pex5vsknk084sn02q"],
        ]);
      })
  );

  it.effect(
    "installs the pg-boss schema during boot migration without hitting the role statement_timeout",
    () =>
      Effect.gen(function* slowMigrationUnderRoleTimeout() {
        const url = yield* migratedDatabase;

        const env = ConfigProvider.layer(
          ConfigProvider.fromEnv({ env: { DATABASE_URL: url } })
        );

        yield* Effect.gen(function* lowerRoleTimeout() {
          const sql = yield* SqlClient.SqlClient;

          yield* sql.unsafe(
            "do $$ begin execute format('alter role %I in database %I set statement_timeout = %L', current_user, current_database(), '150ms'); end $$"
          );
        }).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(url) })));

        const lockAcquired = yield* Deferred.make<undefined>();

        const lockHolder = yield* Effect.scoped(
          Effect.gen(function* holdPgBossLock() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql.withTransaction(
              Effect.gen(function* lockAndWait() {
                yield* sql.unsafe("set local statement_timeout = 0");
                yield* sql.unsafe(
                  "select pg_advisory_xact_lock(('x' || encode(sha224((current_database() || '.pgboss.pgboss')::bytea), 'hex'))::bit(64)::bigint)"
                );
                yield* Deferred.succeed(lockAcquired, undefined);
                yield* sql.unsafe("select pg_sleep(0.35)");
              })
            );
          }).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(url) })))
        ).pipe(Effect.forkChild);

        yield* Deferred.await(lockAcquired);

        yield* migrateOnBoot.pipe(Effect.provide(env));

        yield* Effect.gen(function* verifyQueueUsable() {
          yield* enqueueIn("commits", 1);
          const jobs = yield* queuedJobs;

          assert.strictEqual(jobs.length, 1);
        }).pipe(Effect.provide(runtimeQueueIn(url)));

        yield* Fiber.join(lockHolder);
      })
  );

  it.effect(
    "drains slow pg-boss background async migrations during boot migration without hitting the role statement_timeout",
    () =>
      Effect.gen(function* slowBamUnderRoleTimeout() {
        const url = yield* migratedDatabase;

        const env = ConfigProvider.layer(
          ConfigProvider.fromEnv({ env: { DATABASE_URL: url } })
        );

        yield* migrateOnBoot.pipe(Effect.provide(env));

        yield* Effect.gen(function* seedSlowBamAndLowerTimeout() {
          const sql = yield* SqlClient.SqlClient;

          yield* sql.unsafe(
            "do $$ begin execute format('alter role %I in database %I set statement_timeout = %L', current_user, current_database(), '150ms'); end $$"
          );
          yield* sql.unsafe("drop index if exists pgboss.job_common_i18");
          yield* sql.unsafe("update pgboss.version set bam_on = null");
          yield* sql.unsafe(
            "delete from pgboss.bam where name = 'group_fetch_index_build'"
          );
          yield* sql.unsafe(
            "select pgboss.job_table_run_async('group_fetch_index_build', 49, $$CREATE INDEX CONCURRENTLY IF NOT EXISTS job_i18 ON pgboss.job (name, group_id, priority DESC, created_on, start_after) WHERE state < 'active' AND NOT blocked AND group_id IS NOT NULL$$)"
          );
        }).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(url) })));

        const lockAcquired = yield* Deferred.make<undefined>();

        const lockHolder = yield* Effect.scoped(
          Effect.gen(function* holdJobCommonLock() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql.withTransaction(
              Effect.gen(function* lockAndWait() {
                yield* sql.unsafe("set local statement_timeout = 0");
                yield* sql.unsafe(
                  "lock table pgboss.job_common in share update exclusive mode"
                );
                yield* Deferred.succeed(lockAcquired, undefined);
                yield* sql.unsafe("select pg_sleep(0.35)");
              })
            );
          }).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(url) })))
        ).pipe(Effect.forkChild);

        yield* Deferred.await(lockAcquired);

        yield* migratePgBoss.pipe(Effect.provide(env));
        yield* Fiber.join(lockHolder);

        const rows = yield* Effect.gen(function* readBamStatus() {
          const sql = yield* SqlClient.SqlClient;

          return yield* sql<{
            readonly error: string | null;
            readonly status: string;
          }>`select status, error from pgboss.bam where name = 'group_fetch_index_build'`
            .withoutTransform;
        }).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(url) })));

        assert.isAtLeast(rows.length, 1);

        for (const row of rows) {
          assert.deepStrictEqual(row, { error: null, status: "completed" });
        }
      })
  );

  it.effect(
    "refuses to run schema installation from the runtime queue pool when migrations have not run",
    () =>
      Effect.gen(function* runtimeDoesNotMigrate() {
        const url = yield* emptyDatabase;

        const exit = yield* Layer.build(runtimeQueueIn(url)).pipe(
          Effect.scoped,
          Effect.exit
        );

        assert.isTrue(Exit.isFailure(exit));
      })
  );

  it.effect(
    "reindexes pgboss indexes out-of-band outside a transaction and skips contended locks gracefully",
    () =>
      Effect.gen(function* reindexOutOfBandOnRealPostgres() {
        const url = yield* migratedDatabase;

        yield* migratePgBoss.pipe(
          Effect.provide(
            ConfigProvider.layer(
              ConfigProvider.fromEnv({ env: { DATABASE_URL: url } })
            )
          )
        );

        const result = yield* Effect.gen(function* runForcedReindex() {
          const boss = yield* Boss;

          assert.isDefined(boss.getReindexCommands);

          return yield* reindexPgBossIndexes({
            force: true,
            getReindexCommands: boss.getReindexCommands,
            url,
          });
        }).pipe(Effect.provide(runtimeQueueIn(url)));

        assert.isAbove(result.executed, 0);
        assert.strictEqual(result.failed, 0);

        const lockHeld = yield* Deferred.make<undefined>();
        const releaseLock = yield* Deferred.make<undefined>();

        const locker = yield* Effect.gen(function* lockJobCommon() {
          const sql = yield* SqlClient.SqlClient;

          yield* sql.withTransaction(
            Effect.gen(function* holdExclusive() {
              yield* sql`lock table pgboss.job_common in share update exclusive mode`;
              yield* Deferred.succeed(lockHeld, undefined);
              yield* Deferred.await(releaseLock);
            })
          );
        }).pipe(
          Effect.provide(PgClient.layer({ url: Redacted.make(url) })),
          Effect.orDie,
          Effect.forkChild
        );

        yield* Deferred.await(lockHeld);

        const contendedResult = yield* Effect.gen(
          function* runContendedReindex() {
            const boss = yield* Boss;

            assert.isDefined(boss.getReindexCommands);

            return yield* reindexPgBossIndexes({
              force: true,
              getReindexCommands: boss.getReindexCommands,
              lockTimeout: "100ms",
              url,
            });
          }
        ).pipe(
          Effect.provide(runtimeQueueIn(url)),
          Effect.ensuring(
            Deferred.succeed(releaseLock, undefined).pipe(
              Effect.andThen(Fiber.join(locker))
            )
          )
        );

        assert.isAbove(contendedResult.failed, 0);
      })
  );

  it.effect(
    "routes migratePgBoss, BossLive, and maintainPgBossIndexes through DATABASE_DIRECT_URL and supports DATABASE_PREPARE=false fallback",
    () =>
      Effect.gen(function* verifyQueueDirectRouting() {
        const pooledUrl = yield* emptyDatabase;
        const directUrl = yield* emptyDatabase;

        yield* migratePgBoss.pipe(
          Effect.provide(
            ConfigProvider.layer(
              ConfigProvider.fromEnv({
                env: {
                  DATABASE_DIRECT_URL: directUrl,
                  DATABASE_URL: pooledUrl,
                },
              })
            )
          )
        );

        assert.isTrue(yield* hasPgbossSchema(directUrl));
        assert.isFalse(yield* hasPgbossSchema(pooledUrl));

        yield* migratePgBoss.pipe(
          Effect.provide(
            ConfigProvider.layer(
              ConfigProvider.fromEnv({
                env: { DATABASE_URL: pooledUrl },
              })
            )
          )
        );

        assert.isTrue(yield* hasPgbossSchema(pooledUrl));

        const connectionCounts = yield* Effect.gen(
          function* inspectBossConnections() {
            return {
              directConnections: yield* countQueueConnections(directUrl),
              pooledConnections: yield* countQueueConnections(pooledUrl),
            };
          }
        ).pipe(
          Effect.provide(
            PgBossLive.pipe(
              Layer.provideMerge(
                PgClient.layer({
                  prepare: false,
                  url: Redacted.make(pooledUrl),
                })
              ),
              Layer.provide(
                ConfigProvider.layer(
                  ConfigProvider.fromEnv({
                    env: {
                      DATABASE_DIRECT_URL: directUrl,
                      DATABASE_PREPARE: "false",
                      DATABASE_URL: pooledUrl,
                    },
                  })
                )
              )
            )
          )
        );

        assert.isAtLeast(connectionCounts.directConnections, 1);
        assert.strictEqual(connectionCounts.pooledConnections, 0);

        const fallbackJobs = yield* Effect.gen(
          function* enqueueWithUnprepared() {
            yield* enqueueIn("commits", 7);

            return yield* queuedJobs;
          }
        ).pipe(
          Effect.provide(
            queueIn(pooledUrl, {
              DATABASE_PREPARE: "false",
            })
          )
        );

        assert.deepStrictEqual(
          fallbackJobs.map((job) => job.data.batch),
          [7]
        );

        const initialRelfilenode = yield* Effect.gen(function* createIndex() {
          const sql = yield* SqlClient.SqlClient;

          yield* sql.unsafe(
            "create table public.direct_reindex_probe (id int primary key)"
          );
          yield* sql.unsafe(
            "create index direct_reindex_probe_idx on public.direct_reindex_probe (id)"
          );

          const [row] = yield* sql<{ readonly relfilenode: string }>`
            select relfilenode::text as relfilenode
            from pg_class
            where oid = 'public.direct_reindex_probe_idx'::regclass
          `;

          return row?.relfilenode ?? "";
        }).pipe(
          Effect.provide(PgClient.layer({ url: Redacted.make(directUrl) }))
        );

        assert.isNotEmpty(initialRelfilenode);

        const lines: string[] = [];

        const loggerLayer = Logger.layer([
          Logger.formatJson.pipe(Logger.map((line) => lines.push(line))),
        ]);

        const reindexBoss = Layer.succeed(Boss, {
          getReindexCommands: () =>
            Promise.resolve([
              "REINDEX INDEX CONCURRENTLY public.direct_reindex_probe_idx",
            ]),
          insert: () => Promise.resolve([]),
          offWork: () => Promise.resolve(),
          schedule: () => Promise.resolve(),
          upsert: () => Promise.resolve({ inserted: 0, jobs: [], updated: 0 }),
          work: () => Promise.resolve("worker-1"),
        });

        yield* maintainPgBossIndexes("maint-direct-reindex").pipe(
          Effect.provide(reindexBoss),
          Effect.provide(
            ConfigProvider.layer(
              ConfigProvider.fromEnv({
                env: {
                  DATABASE_DIRECT_URL: directUrl,
                  DATABASE_URL:
                    "postgres://invalid:invalid@127.0.0.1:1/unreachable",
                },
              })
            )
          ),
          Effect.provide(loggerLayer)
        );

        assert.deepStrictEqual(lines, []);

        const rebuiltRelfilenode = yield* Effect.gen(function* readNewNode() {
          const sql = yield* SqlClient.SqlClient;

          const [row] = yield* sql<{ readonly relfilenode: string }>`
            select relfilenode::text as relfilenode
            from pg_class
            where oid = 'public.direct_reindex_probe_idx'::regclass
          `;

          return row?.relfilenode ?? "";
        }).pipe(
          Effect.provide(PgClient.layer({ url: Redacted.make(directUrl) }))
        );

        assert.isNotEmpty(rebuiltRelfilenode);
        assert.notStrictEqual(rebuiltRelfilenode, initialRelfilenode);
      }),
    // oxlint-disable-next-line landmines-testing/no-flake-masking -- creates two fresh databases and tests pg-boss direct URL routing and concurrent reindexing against real Postgres.
    60_000
  );

  it.effect(
    "opens zero dedicated mailquilt-queue connections in enqueueOnly mode, routes per-org groups and bulk confirmation priority, and bulk-schedules via Scheduler.scheduleMany",
    () =>
      Effect.gen(function* enqueueOnlyAndScheduleMany() {
        const url = yield* emptyDatabase;

        yield* migratePgBoss.pipe(
          Effect.provide(
            ConfigProvider.layer(
              ConfigProvider.fromEnv({ env: { DATABASE_URL: url } })
            )
          )
        );

        const orgA = OrganizationIdSchema.make(
          "org_01h455vb4pex5vsknk084sn02a"
        );

        const orgB = OrganizationIdSchema.make(
          "org_01h455vb4pex5vsknk084sn02b"
        );

        const result = yield* Effect.gen(function* runEnqueueOnly() {
          const queue = yield* Queue;
          const scheduler = yield* Scheduler;
          const sql = yield* SqlClient.SqlClient;

          const directQueueConnections = yield* countQueueConnections(url);

          yield* queue.enqueue([
            new SendTransactionalMessage({
              messageId: TransactionalMessageIdSchema.make(
                "trx_01h455vb4pex5vsknk084sn02a"
              ),
              organizationId: orgA,
            }),
            new SendConfirmationEmail({
              bulk: true,
              contactId: ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02a"),
              listId: ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02a"),
              organizationId: orgB,
            }),
          ]);

          const { scheduleMany } = scheduler;
          assert.isDefined(scheduleMany);

          const futureAt = DateTime.makeUnsafe(Date.now() + 60_000);

          yield* scheduleMany([
            {
              at: futureAt,
              message: new AdvanceAutomationRun({
                expectedStepId: StepIdSchema.make("step_a"),
                expectedWakeAt: null,
                organizationId: orgA,
                runId: AutomationRunIdSchema.make(
                  "aur_01h455vb4pex5vsknk084sn02a"
                ),
              }),
            },
            {
              at: futureAt,
              message: new AdvanceAutomationRun({
                expectedStepId: StepIdSchema.make("step_b"),
                expectedWakeAt: null,
                organizationId: orgB,
                runId: AutomationRunIdSchema.make(
                  "aur_01h455vb4pex5vsknk084sn02b"
                ),
              }),
            },
          ]);

          const rows = yield* sql<{
            readonly groupId: string | null;
            readonly name: string;
            readonly priority: number;
          }>`
            select name, group_id as "groupId", priority
            from pgboss.job
            order by name, priority desc, group_id
          `;

          return { directQueueConnections, rows };
        }).pipe(
          Effect.provide(
            makePgBossLive({ enqueueOnly: true }).pipe(
              Layer.provideMerge(
                PgClient.layer({
                  prepare: false,
                  url: Redacted.make(url),
                })
              ),
              Layer.provide(
                ConfigProvider.layer(
                  ConfigProvider.fromEnv({
                    env: {
                      DATABASE_PREPARE: "false",
                      DATABASE_URL: url,
                    },
                  })
                )
              )
            )
          )
        );

        assert.strictEqual(result.directQueueConnections, 0);
        assert.deepStrictEqual(result.rows, [
          {
            groupId: orgA,
            name: AUTOMATION_QUEUE,
            priority: 0,
          },
          {
            groupId: orgB,
            name: AUTOMATION_QUEUE,
            priority: 0,
          },
          {
            groupId: orgA,
            name: TRANSACTIONAL_QUEUE,
            priority: 0,
          },
          {
            groupId: orgB,
            name: TRANSACTIONAL_QUEUE,
            priority: BULK_CONFIRMATION_PRIORITY,
          },
        ]);
      }),
    // oxlint-disable-next-line landmines-testing/no-flake-masking -- boots an isolated Postgres database and verifies enqueue-only zero-direct-pool and bulk insert behavior.
    60_000
  );
});

const ENCODED_BATCH = Schema.encodeSync(SendCampaignBatch)(batch(0));

const LogEntrySchema = Schema.fromJsonString(
  Schema.Struct({
    annotations: Schema.Struct({
      attempt: Schema.optional(Schema.Number),
      detail: Schema.optional(Schema.String),
      jobId: Schema.optional(Schema.String),
      messageType: Schema.optional(Schema.String),
      organizationId: Schema.optional(Schema.String),
      queue: Schema.optional(Schema.String),
      reason: Schema.optional(Schema.String),
      task: Schema.optional(Schema.String),
      warningType: Schema.optional(Schema.String),
    }),
    level: Schema.String,
    message: Schema.String,
  })
);

const decodeLogEntry = Schema.decodeUnknownSync(LogEntrySchema);

const recordingLogger = () => {
  const lines: string[] = [];

  const logger = Logger.formatJson.pipe(Logger.map((line) => lines.push(line)));

  return { layer: Logger.layer([logger]), lines };
};

const consumerPorts = (
  campaigns: Layer.Layer<Campaigns>,
  contactImports?: Layer.Layer<ContactImports>,
  deliveryFeedback?: Layer.Layer<DeliveryFeedback>
) =>
  Layer.mergeAll(
    campaigns,
    Layer.mock(AddressVerifier, {}),
    Layer.mock(BillingAccounts, {}),
    Layer.mock(Confirmations, {}),
    deliveryFeedback ??
      Layer.mock(DeliveryFeedback, {
        pruneExpiredMessages: () => Effect.succeed(0),
      }),
    Layer.mock(ImapClient, {}),
    Layer.mock(SmtpBounceMailboxes, {
      listDueForPolling: () => Effect.succeed([]),
    }),
    contactImports ??
      Layer.mock(ContactImports, {
        pruneAbandonedPendingMapping: () => Effect.succeed(0),
      }),
    Layer.mock(Integrations, {
      withAddressVerificationCredentials: Effect.succeed(Option.none()),
    }),
    Layer.mock(Organizations, { isSuspended: Effect.succeed(false) }),
    Layer.mock(ProviderConnections, {}),
    Layer.succeed(PublicPagesUrl, {
      origin: "https://mail.example.com",
      separateDomain: false,
    }),
    Layer.succeed(PublicUrl, { origin: "https://mail.example.com" }),
    Layer.mock(Queue, {}),
    Layer.mock(Scheduler, {}),
    Layer.mock(Dns.Dns, {}),
    Layer.mock(SendingDomains, {}),
    Layer.mock(SesProvider, {}),
    Layer.mock(MailgunProvider, {}),
    Layer.mock(LettermintProvider, {}),
    Layer.mock(PostmarkProvider, {}),
    Layer.mock(SendGridProvider, {}),
    Layer.mock(SignedTokens, {}),
    Layer.mock(SmtpProvider, {}),
    Layer.mock(Storage, { configured: false }),
    Layer.mock(SystemMailer, {}),
    Layer.mock(Automations, {}),
    Layer.mock(TransactionalMessages, {
      pruneExpiredIdempotencyKeys: () => Effect.succeed(0),
      redactExpiredBodies: () => Effect.succeed(0),
    }),
    deploymentModeLayer(false)
  );

describe("Node queue consumer", () => {
  vitestIt.effect(
    "logs a structured error without leaking secrets or email addresses and fails the job so pg-boss retries it",
    () =>
      Effect.gen(function* failedJob() {
        const { layer: loggerLayer, lines } = recordingLogger();

        const databaseDown = Layer.mock(Campaigns, {
          queuedBatch: () =>
            Effect.die(
              new Error(
                "connection refused for alice@example.com on postgres://admin:s3cr3t@db.internal:5432/mailquilt with Bearer tok_secret and mq_live_123"
              )
            ),
        });

        const exit = yield* consumeQueueJobs([
          { data: ENCODED_BATCH, id: "job-failed-1", retryCount: 2 },
        ]).pipe(
          Effect.provide(consumerPorts(databaseDown)),
          Effect.provide(loggerLayer),
          Effect.exit
        );

        assert.isTrue(Exit.isFailure(exit));
        assert.strictEqual(lines.length, 1);

        const [line = ""] = lines;
        const entry = decodeLogEntry(line);

        assert.strictEqual(entry.level, "ERROR");
        assert.strictEqual(entry.annotations.jobId, "job-failed-1");
        assert.strictEqual(entry.annotations.attempt, 3);
        assert.strictEqual(entry.annotations.messageType, "SendCampaignBatch");
        assert.strictEqual(
          entry.annotations.organizationId,
          "org_01h455vb4pex5vsknk084sn02q"
        );
        assert.strictEqual(entry.annotations.queue, CAMPAIGN_QUEUE);
        assert.include(entry.annotations.reason ?? "", "connection refused");

        assert.notInclude(line, "alice@example.com");
        assert.notInclude(line, "s3cr3t");
        assert.notInclude(line, "tok_secret");
        assert.notInclude(line, "mq_live_123");
      })
  );

  vitestIt.effect(
    "logs a structured warning for an intentional deferral and fails the job so pg-boss retries it",
    () =>
      Effect.gen(function* deferredJob() {
        const { layer: loggerLayer, lines } = recordingLogger();

        const stillSending = Layer.mock(Campaigns, {
          queuedBatch: () =>
            Effect.succeed(
              // SAFETY: sendCampaignBatch returns early when recipients is empty and only calls settleBatch.
              Option.some({ recipients: [], status: "sending" } as never)
            ),
          settleBatch: () => Effect.succeed({ unsettled: true }),
        });

        const exit = yield* consumeQueueJobs([
          { data: ENCODED_BATCH, id: "job-deferred-1", retryCount: 0 },
        ]).pipe(
          Effect.provide(consumerPorts(stillSending)),
          Effect.provide(loggerLayer),
          Effect.exit
        );

        assert.isTrue(Exit.isFailure(exit));
        assert.strictEqual(lines.length, 1);

        const [line = ""] = lines;
        const entry = decodeLogEntry(line);

        assert.strictEqual(entry.level, "WARN");
        assert.strictEqual(entry.annotations.jobId, "job-deferred-1");
        assert.strictEqual(entry.annotations.attempt, 1);
        assert.strictEqual(entry.annotations.messageType, "SendCampaignBatch");
        assert.strictEqual(entry.annotations.reason, "BatchStillSending");
      })
  );

  vitestIt.effect(
    "logs a structured error without leaking payload values and drops an undecodable message without retrying",
    () =>
      Effect.gen(function* undecodableJob() {
        const { layer: loggerLayer, lines } = recordingLogger();

        const neverCalled = Layer.mock(Campaigns, {
          queuedBatch: () => Effect.die(new Error("should not run")),
        });

        const exit = yield* consumeQueueJobs([
          {
            data: {
              _tag: "NoSuchWork",
              email: "alice@example.com",
              secret: "sk_live_secret",
            },
            id: "job-bad-1",
            retryCount: 0,
          },
        ]).pipe(
          Effect.provide(consumerPorts(neverCalled)),
          Effect.provide(loggerLayer),
          Effect.exit
        );

        assert.isTrue(Exit.isSuccess(exit));
        assert.strictEqual(lines.length, 1);

        const [line = ""] = lines;
        const entry = decodeLogEntry(line);

        assert.strictEqual(entry.level, "ERROR");
        assert.strictEqual(entry.annotations.jobId, "job-bad-1");
        assert.strictEqual(entry.annotations.attempt, 1);
        assert.strictEqual(entry.annotations.queue, CAMPAIGN_QUEUE);
        assert.isString(entry.annotations.reason);

        assert.notInclude(line, "alice@example.com");
        assert.notInclude(line, "sk_live_secret");
      })
  );

  vitestIt.effect(
    "scrubs secrets and email addresses across pg-boss Error, plain-object, and warning log events",
    () =>
      Effect.gen(function* scrubbedBossEvents() {
        const { layer: loggerLayer, lines } = recordingLogger();

        yield* logBossError(
          new Error(
            "connection lost for bob@example.com on postgres://admin:topsecret@db.internal:5432/mailquilt with Bearer tok_999 and mq_live_abc"
          )
        ).pipe(Effect.provide(loggerLayer));

        yield* logBossError({
          code: "ECONNRESET",
          message:
            "connection reset for o'brien@example.com with Bearer tok_secret",
        }).pipe(Effect.provide(loggerLayer));

        yield* logBossError({ detail: "worker heartbeat missed" }).pipe(
          Effect.provide(loggerLayer)
        );

        yield* logBossWarning({
          data: {
            index: "job_common_i1",
            type: "index_bloat",
            values: [
              "bob@example.com",
              "postgres://admin:topsecret@db.internal:5432/mailquilt",
              "Bearer tok_999",
              "mq_live_abc",
            ],
          },
          message:
            "index_bloat warning for alice@example.com on postgres://admin:s3cr3t@db.internal:5432/mailquilt",
        }).pipe(Effect.provide(loggerLayer));

        assert.strictEqual(lines.length, 4);

        const [errorLine = "", objLine = "", detailLine = "", warnLine = ""] =
          lines;

        const errorEntry = decodeLogEntry(errorLine);
        const objEntry = decodeLogEntry(objLine);
        const detailEntry = decodeLogEntry(detailLine);
        const warnEntry = decodeLogEntry(warnLine);

        assert.strictEqual(errorEntry.level, "ERROR");
        assert.strictEqual(errorEntry.message, "The queue hit an error");
        assert.include(errorEntry.annotations.reason ?? "", "connection lost");

        assert.notInclude(objEntry.annotations.reason ?? "", "[object Object]");
        assert.include(
          objEntry.annotations.reason ?? "",
          "ECONNRESET: connection reset"
        );
        assert.notInclude(
          detailEntry.annotations.reason ?? "",
          "[object Object]"
        );
        assert.include(
          detailEntry.annotations.reason ?? "",
          "worker heartbeat missed"
        );

        assert.strictEqual(warnEntry.level, "WARN");
        assert.strictEqual(warnEntry.message, "The queue emitted a warning");
        assert.strictEqual(warnEntry.annotations.warningType, "index_bloat");
        assert.include(
          warnEntry.annotations.reason ?? "",
          "index_bloat warning"
        );
        assert.include(warnEntry.annotations.detail ?? "", "job_common_i1");

        const combined = lines.join("\n");

        for (const secret of [
          "alice@example.com",
          "bob@example.com",
          "o'brien@example.com",
          "topsecret",
          "s3cr3t",
          "tok_999",
          "tok_secret",
          "mq_live_abc",
        ]) {
          assert.notInclude(combined, secret);
        }
      })
  );

  vitestIt.effect(
    "marks a Contact CSV import failed when its final queue retry exhausts",
    () =>
      Effect.gen(function* exhaustedContactImport() {
        const { layer: loggerLayer } = recordingLogger();
        const markedFailed = yield* Ref.make<readonly string[]>([]);

        const failingImports = Layer.mock(ContactImports, {
          markFailed: (id) => Ref.update(markedFailed, (ids) => [...ids, id]),
          processNextBatch: () => Effect.die(new Error("batch failure")),
          pruneAbandonedPendingMapping: () => Effect.succeed(0),
        });

        const encodedImport = Schema.encodeSync(ProcessContactImport)(
          new ProcessContactImport({
            importId: ContactImportIdSchema.make(
              "imp_01h455vb4pex5vsknk084sn02q"
            ),
            organizationId: OrganizationIdSchema.make(
              "org_01h455vb4pex5vsknk084sn02q"
            ),
          })
        );

        const exit = yield* consumeQueueJobs([
          {
            data: encodedImport,
            id: "job-import-exhausted",
            retryCount: QUEUE_RETRIES,
          },
        ]).pipe(
          Effect.provide(
            consumerPorts(Layer.mock(Campaigns, {}), failingImports)
          ),
          Effect.provide(loggerLayer),
          Effect.exit
        );

        assert.isTrue(Exit.isFailure(exit));
        assert.deepStrictEqual(yield* Ref.get(markedFailed), [
          "imp_01h455vb4pex5vsknk084sn02q",
        ]);
      })
  );
});

const makeJob = <T>(id: string, data: T, signal: AbortSignal, retryCount = 0) =>
  ({
    data,
    expireInSeconds: 60,
    heartbeatSeconds: 30,
    id,
    name: CAMPAIGN_QUEUE,
    retryCount,
    signal,
  }) satisfies Job<T>;

const workerPorts = (overrides?: {
  readonly campaigns?: Layer.Layer<Campaigns>;
  readonly contactEventPartitions?: Layer.Layer<ContactEventPartitions>;
  readonly contactEvents?: Layer.Layer<ContactEvents>;
  readonly contactImports?: Layer.Layer<ContactImports>;
  readonly deliveryFeedback?: Layer.Layer<DeliveryFeedback>;
  readonly incomingWebhooks?: Layer.Layer<IncomingWebhooks>;
  readonly onboardingEmails?: Layer.Layer<OnboardingEmails>;
  readonly operationalRetention?: Layer.Layer<OperationalRetention>;
  readonly partitions?: Layer.Layer<DeliveryEventPartitions>;
  readonly securityEvents?: Layer.Layer<SecurityEvents>;
}) =>
  Layer.mergeAll(
    consumerPorts(
      overrides?.campaigns ??
        Layer.mock(Campaigns, {
          pruneExpiredRecipients: () =>
            Effect.succeed({ deleted: 0, reachedLimit: false }),
        }),
      overrides?.contactImports,
      overrides?.deliveryFeedback
    ),
    overrides?.partitions ??
      Layer.mock(DeliveryEventPartitions, {
        createAhead: () => Effect.void,
        dropOlderThan: () => Effect.succeed(0),
      }),
    overrides?.contactEventPartitions ??
      Layer.mock(ContactEventPartitions, {
        createAhead: () => Effect.void,
        dropOlderThan: () => Effect.succeed(0),
      }),
    overrides?.contactEvents ??
      Layer.mock(ContactEvents, {
        pruneExpiredIdempotencyKeys: () => Effect.succeed(0),
      }),
    overrides?.incomingWebhooks ??
      Layer.mock(IncomingWebhooks, {
        pruneExpiredSamples: () => Effect.succeed(0),
        pruneOverflowDeliveries: Effect.succeed(0),
      }),
    overrides?.onboardingEmails ?? Layer.mock(OnboardingEmails, {}),
    overrides?.operationalRetention ??
      Layer.mock(OperationalRetention, {
        prune: () =>
          Effect.succeed({
            automationDeliveries: 0,
            automationRunSteps: 0,
            billingWebhookEvents: 0,
            campaignRecipientLinkClicks: 0,
            confirmationDeliveries: 0,
            contactImportSkippedRows: 0,
            reachedLimit: false,
            sessions: 0,
            transactionalMessages: 0,
            verifications: 0,
          }),
      }),
    Layer.succeed(OperatorPostalAddress, { address: Option.none() }),
    Layer.succeed(EventRetention, { window: 13 }),
    Layer.succeed(SecurityLogRetention, { days: 365 }),
    overrides?.securityEvents ??
      Layer.mock(SecurityEvents, {
        pruneOlderThan: () => Effect.succeed(0),
      }),
    Layer.mock(ProviderSetupSessions, {
      pruneExpired: () => Effect.succeed(0),
    })
  );

type RecordedHandler = WorkHandler<object, void>;

const recordingBoss = (handlers: Map<string, RecordedHandler>) =>
  Layer.mock(Boss, {
    insert: () => Promise.resolve(null),
    offWork: () => Promise.resolve(),
    schedule: () => Promise.resolve(),
    upsert: () => Promise.resolve({ inserted: 0, jobs: [], updated: 0 }),
    // SAFETY: QueueWorkersLive always registers three-argument work(name, options, handler) callbacks.
    work: ((name: string, _options: WorkOptions, handler: RecordedHandler) => {
      handlers.set(name, handler);

      return Promise.resolve(`worker-${name}`);
    }) as PgBoss["work"],
  });

const settlePromise = (promise: Promise<void>) =>
  Effect.promise(() =>
    promise.then(() => "resolved" as const).catch(() => "rejected" as const)
  );

describe("QueueWorkersLive and maintenance", () => {
  vitestIt.effect(
    "creates delivery event partitions before registering workers and schedules daily maintenance with missed: once",
    () =>
      Effect.gen(function* startupOrdering() {
        const events: string[] = [];

        const schedules: {
          readonly cron: string;
          readonly name: string;
          readonly options: ScheduleOptions | undefined;
        }[] = [];

        const schedule: PgBoss["schedule"] = (name, cron, _data, options) => {
          events.push(`schedule:${name}`);
          schedules.push({ cron, name, options });

          return Promise.resolve();
        };

        const workOptions: Record<string, WorkOptions | undefined> = {};

        // SAFETY: QueueWorkersLive always registers three-argument work(name, options, handler) callbacks.
        const work = ((name: string, options: WorkOptions) => {
          events.push(`work:${name}`);
          workOptions[name] = options;

          return Promise.resolve(`worker-${name}`);
        }) as PgBoss["work"];

        const offWork: PgBoss["offWork"] = (name, options) => {
          events.push(
            `offWork:${name}:${options?.id ?? ""}:${String(options?.wait)}`
          );

          return Promise.resolve();
        };

        const fakeBoss = Layer.mock(Boss, {
          insert: () => Promise.resolve(null),
          offWork,
          schedule,
          upsert: () => Promise.resolve({ inserted: 0, jobs: [], updated: 0 }),
          work,
        });

        const partitions = Layer.mock(DeliveryEventPartitions, {
          createAhead: () =>
            Effect.sync(() => {
              events.push("partitions:createAhead");
            }),
          dropOlderThan: () => Effect.succeed(0),
        });

        const contactEventPartitions = Layer.mock(ContactEventPartitions, {
          createAhead: () =>
            Effect.sync(() => {
              events.push("contactEventPartitions:createAhead");
            }),
          dropOlderThan: () => Effect.succeed(0),
        });

        yield* Layer.build(QueueWorkersLive).pipe(
          Effect.scoped,
          Effect.provide(
            Layer.mergeAll(
              fakeBoss,
              workerPorts({ contactEventPartitions, partitions })
            )
          )
        );

        assert.deepStrictEqual(events, [
          "partitions:createAhead",
          "contactEventPartitions:createAhead",
          `work:${TRANSACTIONAL_QUEUE}`,
          `work:${AUTOMATION_QUEUE}`,
          `work:${CAMPAIGN_SCALE_QUEUE}`,
          `work:${CAMPAIGN_QUEUE}`,
          `work:${WEBHOOK_FEEDBACK_QUEUE}`,
          `work:${OUTBOUND_WEBHOOKS_QUEUE}`,
          `work:${PROVIDER_SUPPRESSION_SYNC_QUEUE}`,
          `work:${POLL_SES_HEALTH_QUEUE}`,
          `work:${POLL_SMTP_BOUNCES_QUEUE}`,
          `work:${RUN_SUNSET_POLICY_ORG_QUEUE}`,
          `work:${PURGE_ORGANIZATION_QUEUE}`,
          `work:${LEGACY_MESSAGES_QUEUE}`,
          `work:${SES_HEALTH_SCHEDULER_QUEUE}`,
          `work:${SMTP_BOUNCE_SCHEDULER_QUEUE}`,
          `work:${PRUNE_SNS_MESSAGES_QUEUE}`,
          `work:${MAINTENANCE_QUEUE}`,
          `work:${RUN_SUNSET_POLICIES_QUEUE}`,
          `schedule:${SES_HEALTH_SCHEDULER_QUEUE}`,
          `schedule:${SMTP_BOUNCE_SCHEDULER_QUEUE}`,
          `schedule:${PRUNE_SNS_MESSAGES_QUEUE}`,
          `schedule:${MAINTENANCE_QUEUE}`,
          `schedule:${RUN_SUNSET_POLICIES_QUEUE}`,
          `offWork:${RUN_SUNSET_POLICIES_QUEUE}:worker-${RUN_SUNSET_POLICIES_QUEUE}:true`,
          `offWork:${MAINTENANCE_QUEUE}:worker-${MAINTENANCE_QUEUE}:true`,
          `offWork:${PRUNE_SNS_MESSAGES_QUEUE}:worker-${PRUNE_SNS_MESSAGES_QUEUE}:true`,
          `offWork:${SMTP_BOUNCE_SCHEDULER_QUEUE}:worker-${SMTP_BOUNCE_SCHEDULER_QUEUE}:true`,
          `offWork:${SES_HEALTH_SCHEDULER_QUEUE}:worker-${SES_HEALTH_SCHEDULER_QUEUE}:true`,
          `offWork:${LEGACY_MESSAGES_QUEUE}:worker-${LEGACY_MESSAGES_QUEUE}:true`,
          `offWork:${PURGE_ORGANIZATION_QUEUE}:worker-${PURGE_ORGANIZATION_QUEUE}:true`,
          `offWork:${RUN_SUNSET_POLICY_ORG_QUEUE}:worker-${RUN_SUNSET_POLICY_ORG_QUEUE}:true`,
          `offWork:${POLL_SMTP_BOUNCES_QUEUE}:worker-${POLL_SMTP_BOUNCES_QUEUE}:true`,
          `offWork:${POLL_SES_HEALTH_QUEUE}:worker-${POLL_SES_HEALTH_QUEUE}:true`,
          `offWork:${PROVIDER_SUPPRESSION_SYNC_QUEUE}:worker-${PROVIDER_SUPPRESSION_SYNC_QUEUE}:true`,
          `offWork:${OUTBOUND_WEBHOOKS_QUEUE}:worker-${OUTBOUND_WEBHOOKS_QUEUE}:true`,
          `offWork:${WEBHOOK_FEEDBACK_QUEUE}:worker-${WEBHOOK_FEEDBACK_QUEUE}:true`,
          `offWork:${CAMPAIGN_QUEUE}:worker-${CAMPAIGN_QUEUE}:true`,
          `offWork:${CAMPAIGN_SCALE_QUEUE}:worker-${CAMPAIGN_SCALE_QUEUE}:true`,
          `offWork:${AUTOMATION_QUEUE}:worker-${AUTOMATION_QUEUE}:true`,
          `offWork:${TRANSACTIONAL_QUEUE}:worker-${TRANSACTIONAL_QUEUE}:true`,
        ]);
        assert.deepStrictEqual(workOptions, {
          [AUTOMATION_QUEUE]: {
            burstWhenBatchFull: true,
            localConcurrency: AUTOMATION_QUEUE_CONCURRENCY,
            localGroupConcurrency: AUTOMATION_QUEUE_GROUP_CONCURRENCY,
          },
          [CAMPAIGN_QUEUE]: {
            burstWhenBatchFull: true,
            localConcurrency: CAMPAIGN_QUEUE_CONCURRENCY,
            localGroupConcurrency: CAMPAIGN_QUEUE_GROUP_CONCURRENCY,
          },
          [CAMPAIGN_SCALE_QUEUE]: {
            burstWhenBatchFull: true,
            localConcurrency: CAMPAIGN_SCALE_QUEUE_CONCURRENCY,
            localGroupConcurrency: CAMPAIGN_SCALE_QUEUE_GROUP_CONCURRENCY,
          },
          [LEGACY_MESSAGES_QUEUE]: {
            localConcurrency: LEGACY_MESSAGES_QUEUE_CONCURRENCY,
            pollingIntervalSeconds: BACKGROUND_QUEUE_POLLING_INTERVAL_SECONDS,
          },
          [MAINTENANCE_QUEUE]: {
            burstWhenBatchFull: true,
            localConcurrency: MAINTENANCE_QUEUE_CONCURRENCY,
            pollingIntervalSeconds: BACKGROUND_QUEUE_POLLING_INTERVAL_SECONDS,
          },
          [OUTBOUND_WEBHOOKS_QUEUE]: {
            burstWhenBatchFull: true,
            localConcurrency: OUTBOUND_WEBHOOKS_QUEUE_CONCURRENCY,
            localGroupConcurrency: OUTBOUND_WEBHOOKS_QUEUE_GROUP_CONCURRENCY,
          },
          [POLL_SES_HEALTH_QUEUE]: {
            burstWhenBatchFull: true,
            localConcurrency: POLL_SES_HEALTH_QUEUE_CONCURRENCY,
            localGroupConcurrency: POLL_SES_HEALTH_QUEUE_GROUP_CONCURRENCY,
            pollingIntervalSeconds: BACKGROUND_QUEUE_POLLING_INTERVAL_SECONDS,
          },
          [POLL_SMTP_BOUNCES_QUEUE]: {
            burstWhenBatchFull: true,
            localConcurrency: POLL_SMTP_BOUNCES_QUEUE_CONCURRENCY,
            localGroupConcurrency: POLL_SMTP_BOUNCES_QUEUE_GROUP_CONCURRENCY,
            pollingIntervalSeconds: BACKGROUND_QUEUE_POLLING_INTERVAL_SECONDS,
          },
          [PROVIDER_SUPPRESSION_SYNC_QUEUE]: {
            burstWhenBatchFull: true,
            localConcurrency: PROVIDER_SUPPRESSION_SYNC_QUEUE_CONCURRENCY,
            localGroupConcurrency:
              PROVIDER_SUPPRESSION_SYNC_QUEUE_GROUP_CONCURRENCY,
          },
          [PRUNE_SNS_MESSAGES_QUEUE]: {
            burstWhenBatchFull: true,
            localConcurrency: PRUNE_SNS_MESSAGES_QUEUE_CONCURRENCY,
            pollingIntervalSeconds: BACKGROUND_QUEUE_POLLING_INTERVAL_SECONDS,
          },
          [PURGE_ORGANIZATION_QUEUE]: {
            burstWhenBatchFull: true,
            localConcurrency: PURGE_ORGANIZATION_QUEUE_CONCURRENCY,
            localGroupConcurrency: PURGE_ORGANIZATION_QUEUE_GROUP_CONCURRENCY,
            pollingIntervalSeconds: BACKGROUND_QUEUE_POLLING_INTERVAL_SECONDS,
          },
          [RUN_SUNSET_POLICIES_QUEUE]: {
            burstWhenBatchFull: true,
            localConcurrency: RUN_SUNSET_POLICIES_QUEUE_CONCURRENCY,
            pollingIntervalSeconds: BACKGROUND_QUEUE_POLLING_INTERVAL_SECONDS,
          },
          [RUN_SUNSET_POLICY_ORG_QUEUE]: {
            burstWhenBatchFull: true,
            localConcurrency: RUN_SUNSET_POLICY_ORG_QUEUE_CONCURRENCY,
            localGroupConcurrency:
              RUN_SUNSET_POLICY_ORG_QUEUE_GROUP_CONCURRENCY,
            pollingIntervalSeconds: BACKGROUND_QUEUE_POLLING_INTERVAL_SECONDS,
          },
          [SES_HEALTH_SCHEDULER_QUEUE]: {
            burstWhenBatchFull: true,
            localConcurrency: SES_HEALTH_SCHEDULER_QUEUE_CONCURRENCY,
            pollingIntervalSeconds: BACKGROUND_QUEUE_POLLING_INTERVAL_SECONDS,
          },
          [SMTP_BOUNCE_SCHEDULER_QUEUE]: {
            burstWhenBatchFull: true,
            localConcurrency: SMTP_BOUNCE_SCHEDULER_QUEUE_CONCURRENCY,
            pollingIntervalSeconds: BACKGROUND_QUEUE_POLLING_INTERVAL_SECONDS,
          },
          [TRANSACTIONAL_QUEUE]: {
            burstWhenBatchFull: true,
            localConcurrency: TRANSACTIONAL_QUEUE_CONCURRENCY,
            localGroupConcurrency: TRANSACTIONAL_QUEUE_GROUP_CONCURRENCY,
          },
          [WEBHOOK_FEEDBACK_QUEUE]: {
            burstWhenBatchFull: true,
            localConcurrency: WEBHOOK_FEEDBACK_QUEUE_CONCURRENCY,
            localGroupConcurrency: WEBHOOK_FEEDBACK_QUEUE_GROUP_CONCURRENCY,
          },
        });
        assert.deepStrictEqual(schedules, [
          {
            cron: "0 * * * *",
            name: SES_HEALTH_SCHEDULER_QUEUE,
            options: { missed: "once" },
          },
          {
            cron: "*/2 * * * *",
            name: SMTP_BOUNCE_SCHEDULER_QUEUE,
            options: { missed: "once" },
          },
          {
            cron: "*/15 * * * *",
            name: PRUNE_SNS_MESSAGES_QUEUE,
            options: { missed: "once" },
          },
          {
            cron: "0 3 * * *",
            name: MAINTENANCE_QUEUE,
            options: { missed: "once" },
          },
          {
            cron: "0 4 * * *",
            name: RUN_SUNSET_POLICIES_QUEUE,
            options: { missed: "once" },
          },
        ]);
      })
  );

  vitestIt.effect(
    "interrupts an in-flight message worker fiber when pg-boss aborts job.signal",
    () =>
      Effect.gen(function* abortMessageWorker() {
        const { layer: loggerLayer, lines } = recordingLogger();
        const started = yield* Deferred.make<undefined>();
        const interrupted = yield* Ref.make(false);

        const handlers = new Map<string, RecordedHandler>();
        const fakeBoss = recordingBoss(handlers);

        const slowCampaigns = Layer.mock(Campaigns, {
          queuedBatch: () =>
            Deferred.succeed(started, undefined).pipe(
              Effect.andThen(Effect.never),
              Effect.onInterrupt(() => Ref.set(interrupted, true))
            ),
        });

        yield* Layer.build(QueueWorkersLive).pipe(
          Effect.scoped,
          Effect.provide(
            Layer.mergeAll(
              fakeBoss,
              workerPorts({ campaigns: slowCampaigns }),
              loggerLayer
            )
          )
        );

        const messageHandler = handlers.get(CAMPAIGN_QUEUE);
        assert.isDefined(messageHandler);

        const controller = new AbortController();

        const jobPromise = messageHandler([
          makeJob("job-abort-1", ENCODED_BATCH, controller.signal),
        ]);

        yield* Deferred.await(started);
        controller.abort();

        const settled = yield* settlePromise(jobPromise);

        assert.strictEqual(settled, "rejected");
        assert.isTrue(yield* Ref.get(interrupted));
        assert.strictEqual(lines.length, 1);

        const entry = decodeLogEntry(lines[0] ?? "");
        assert.strictEqual(entry.level, "WARN");
        assert.strictEqual(entry.annotations.jobId, "job-abort-1");
        assert.strictEqual(entry.annotations.queue, CAMPAIGN_QUEUE);
      })
  );

  vitestIt.effect(
    "interrupts an in-flight maintenance worker fiber when pg-boss aborts job.signal without starting the next task",
    () =>
      Effect.gen(function* abortMaintenanceWorker() {
        const { layer: loggerLayer, lines } = recordingLogger();
        const started = yield* Deferred.make<undefined>();
        const interrupted = yield* Ref.make(false);
        const pruneCalled = yield* Ref.make(false);

        const handlers = new Map<string, RecordedHandler>();
        const fakeBoss = recordingBoss(handlers);

        const callCount = yield* Ref.make(0);

        const slowPartitions = Layer.mock(DeliveryEventPartitions, {
          createAhead: () =>
            Ref.getAndUpdate(callCount, (n) => n + 1).pipe(
              Effect.flatMap((n) =>
                n === 0
                  ? Effect.void
                  : Deferred.succeed(started, undefined).pipe(
                      Effect.andThen(Effect.never),
                      Effect.onInterrupt(() => Ref.set(interrupted, true))
                    )
              )
            ),
          dropOlderThan: () => Effect.succeed(0),
        });

        const trackedSecurity = Layer.mock(SecurityEvents, {
          pruneOlderThan: () => Ref.set(pruneCalled, true).pipe(Effect.as(0)),
        });

        yield* Layer.build(QueueWorkersLive).pipe(
          Effect.scoped,
          Effect.provide(
            Layer.mergeAll(
              fakeBoss,
              workerPorts({
                partitions: slowPartitions,
                securityEvents: trackedSecurity,
              }),
              loggerLayer
            )
          )
        );

        const maintenanceHandler = handlers.get(MAINTENANCE_QUEUE);
        assert.isDefined(maintenanceHandler);

        const controller = new AbortController();

        const jobPromise = maintenanceHandler([
          makeJob("maint-abort-1", {}, controller.signal),
        ]);

        yield* Deferred.await(started);
        controller.abort();

        const settled = yield* settlePromise(jobPromise);

        assert.strictEqual(settled, "rejected");
        assert.isTrue(yield* Ref.get(interrupted));
        assert.isFalse(yield* Ref.get(pruneCalled));
        assert.strictEqual(lines.length, 1);

        const entry = decodeLogEntry(lines[0] ?? "");
        assert.strictEqual(entry.level, "WARN");
        assert.strictEqual(entry.annotations.jobId, "maint-abort-1");
        assert.strictEqual(entry.annotations.queue, MAINTENANCE_QUEUE);
      })
  );

  vitestIt.effect(
    "runs security event and abandoned import pruning even when partition maintenance fails, scrubs logs, and fails the job for retry",
    () =>
      Effect.gen(function* independentMaintenance() {
        const { layer: loggerLayer, lines } = recordingLogger();
        const maintainedContactEvents = yield* Ref.make(false);
        const prunedCampaignRecipients = yield* Ref.make(false);
        const prunedIdempotency = yield* Ref.make(false);
        const prunedWebhookSamples = yield* Ref.make(false);
        const prunedWebhookDeliveries = yield* Ref.make(false);
        const prunedSnsMessages = yield* Ref.make(false);
        const prunedSecurity = yield* Ref.make(false);
        const prunedImports = yield* Ref.make(false);

        const failingPartitions = Layer.mock(DeliveryEventPartitions, {
          createAhead: () =>
            Effect.die(
              new Error(
                "lock timeout on postgres://admin:s3cr3t@db.internal:5432/mailquilt"
              )
            ),
          dropOlderThan: () => Effect.succeed(0),
        });

        const workingContactEventPartitions = Layer.mock(
          ContactEventPartitions,
          {
            createAhead: () =>
              Ref.set(maintainedContactEvents, true).pipe(Effect.asVoid),
            dropOlderThan: () => Effect.succeed(0),
          }
        );

        const workingContactEvents = Layer.mock(ContactEvents, {
          pruneExpiredIdempotencyKeys: () =>
            Ref.set(prunedIdempotency, true).pipe(Effect.as(0)),
        });

        const workingCampaigns = Layer.mock(Campaigns, {
          pruneExpiredRecipients: () =>
            Ref.set(prunedCampaignRecipients, true).pipe(
              Effect.as({ deleted: 0, reachedLimit: false })
            ),
        });

        const workingSecurity = Layer.mock(SecurityEvents, {
          pruneOlderThan: () =>
            Ref.set(prunedSecurity, true).pipe(Effect.as(0)),
        });

        const workingImports = Layer.mock(ContactImports, {
          pruneAbandonedPendingMapping: () =>
            Ref.set(prunedImports, true).pipe(Effect.as(0)),
        });

        const workingIncomingWebhooks = Layer.mock(IncomingWebhooks, {
          pruneExpiredSamples: () =>
            Ref.set(prunedWebhookSamples, true).pipe(Effect.as(0)),
          pruneOverflowDeliveries: Ref.set(prunedWebhookDeliveries, true).pipe(
            Effect.as(0)
          ),
        });

        const workingDeliveryFeedback = Layer.mock(DeliveryFeedback, {
          pruneExpiredMessages: () =>
            Ref.set(prunedSnsMessages, true).pipe(Effect.as(0)),
        });

        const exit = yield* runMaintenanceJob("maint-1").pipe(
          Effect.provide(
            workerPorts({
              campaigns: workingCampaigns,
              contactEventPartitions: workingContactEventPartitions,
              contactEvents: workingContactEvents,
              contactImports: workingImports,
              deliveryFeedback: workingDeliveryFeedback,
              incomingWebhooks: workingIncomingWebhooks,
              partitions: failingPartitions,
              securityEvents: workingSecurity,
            })
          ),
          Effect.provide(loggerLayer),
          Effect.exit
        );

        assert.isTrue(Exit.isFailure(exit));
        assert.isTrue(yield* Ref.get(maintainedContactEvents));
        assert.isTrue(yield* Ref.get(prunedCampaignRecipients));
        assert.isTrue(yield* Ref.get(prunedIdempotency));
        assert.isTrue(yield* Ref.get(prunedSecurity));
        assert.isTrue(yield* Ref.get(prunedImports));
        assert.isTrue(yield* Ref.get(prunedWebhookSamples));
        assert.isTrue(yield* Ref.get(prunedWebhookDeliveries));
        assert.isTrue(yield* Ref.get(prunedSnsMessages));
        assert.strictEqual(lines.length, 1);

        const [line = ""] = lines;
        const entry = decodeLogEntry(line);
        assert.strictEqual(entry.level, "ERROR");
        assert.strictEqual(entry.annotations.jobId, "maint-1");
        assert.strictEqual(entry.annotations.queue, MAINTENANCE_QUEUE);
        assert.strictEqual(
          entry.annotations.task,
          "maintainDeliveryEventPartitions"
        );
        assert.include(entry.annotations.reason ?? "", "lock timeout");
        assert.notInclude(line, "s3cr3t");
      })
  );

  vitestIt.effect(
    "stops pg-boss if queue setup fails after start, registers error and warning listeners, and configures retry backoff and notify options",
    () =>
      Effect.gen(function* bossAcquireCleanup() {
        const { layer: loggerLayer, lines } = recordingLogger();

        const created: {
          readonly name: string;
          readonly options: Parameters<PgBoss["createQueue"]>[1];
        }[] = [];

        const updated: {
          readonly name: string;
          readonly options: UpdateQueueOptions | undefined;
        }[] = [];

        const errorListeners: ((error: BossErrorEvent) => void)[] = [];
        const warningListeners: ((warning: BossWarningEvent) => void)[] = [];

        let stoppedWith: StopOptions | undefined;

        const failingExit = yield* acquireBoss(() => ({
          createQueue: (
            name: string,
            options?: Parameters<PgBoss["createQueue"]>[1]
          ) => {
            created.push({ name, options });

            if (name === MAINTENANCE_QUEUE) {
              return Promise.reject(new Error("permission denied"));
            }

            return Promise.resolve();
          },
          on: (
            ...args:
              | ["error", (error: BossErrorEvent) => void]
              | ["warning", (warning: BossWarningEvent) => void]
          ) => {
            if (args[0] === "error") {
              errorListeners.push(args[1]);
            } else {
              warningListeners.push(args[1]);
            }
          },
          start: () => {
            for (const listener of warningListeners) {
              listener({
                data: { index: "job_common_i2", type: "index_bloat" },
                message: "index bloat detected",
              });
            }

            return Promise.resolve();
          },
          stop: (options?: StopOptions) => {
            stoppedWith = options;

            return Promise.resolve();
          },
          updateQueue: (name: string, options?: UpdateQueueOptions) => {
            updated.push({ name, options });

            return Promise.resolve();
          },
        })).pipe(Effect.scoped, Effect.provide(loggerLayer), Effect.exit);

        assert.isTrue(Exit.isFailure(failingExit));
        assert.strictEqual(errorListeners.length, 1);
        assert.strictEqual(warningListeners.length, 1);
        assert.strictEqual(lines.length, 1);
        const warningEntry = decodeLogEntry(lines[0] ?? "");
        assert.strictEqual(warningEntry.level, "WARN");
        assert.strictEqual(warningEntry.annotations.warningType, "index_bloat");
        assert.deepStrictEqual(stoppedWith, {
          graceful: true,
          timeout: BOSS_STOP_TIMEOUT_MS,
        });

        for (const [name, expectedOptions] of [
          [TRANSACTIONAL_QUEUE, TRANSACTIONAL_QUEUE_OPTIONS],
          [AUTOMATION_QUEUE, AUTOMATION_QUEUE_OPTIONS],
          [CAMPAIGN_SCALE_QUEUE, CAMPAIGN_SCALE_QUEUE_OPTIONS],
          [CAMPAIGN_QUEUE, CAMPAIGN_QUEUE_OPTIONS],
          [POLL_SES_HEALTH_QUEUE, POLL_SES_HEALTH_QUEUE_OPTIONS],
          [SES_HEALTH_SCHEDULER_QUEUE, SES_HEALTH_SCHEDULER_QUEUE_OPTIONS],
          [POLL_SMTP_BOUNCES_QUEUE, POLL_SMTP_BOUNCES_QUEUE_OPTIONS],
          [SMTP_BOUNCE_SCHEDULER_QUEUE, SMTP_BOUNCE_SCHEDULER_QUEUE_OPTIONS],
          [PRUNE_SNS_MESSAGES_QUEUE, PRUNE_SNS_MESSAGES_QUEUE_OPTIONS],
          [LEGACY_MESSAGES_QUEUE, CAMPAIGN_QUEUE_OPTIONS],
          [MAINTENANCE_QUEUE, MAINTENANCE_QUEUE_OPTIONS],
          [RUN_SUNSET_POLICIES_QUEUE, RUN_SUNSET_POLICIES_QUEUE_OPTIONS],
          [RUN_SUNSET_POLICY_ORG_QUEUE, RUN_SUNSET_POLICY_ORG_QUEUE_OPTIONS],
          [PURGE_ORGANIZATION_QUEUE, PURGE_ORGANIZATION_QUEUE_OPTIONS],
        ] as const) {
          assert.deepStrictEqual(
            created.find((entry) => entry.name === name)?.options,
            { ...expectedOptions, notify: true }
          );
        }

        const enqueueOnlyCreated: {
          readonly name: string;
          readonly options: Parameters<PgBoss["createQueue"]>[1];
        }[] = [];

        const enqueueOnlyUpdated: string[] = [];
        let enqueueOnlyStoppedWith: StopOptions | undefined;

        yield* acquireBoss(
          () => ({
            createQueue: (
              name: string,
              options?: Parameters<PgBoss["createQueue"]>[1]
            ) => {
              enqueueOnlyCreated.push({ name, options });

              return Promise.resolve();
            },
            on: () => {},
            start: () => Promise.resolve(),
            stop: (options?: StopOptions) => {
              enqueueOnlyStoppedWith = options;

              return Promise.resolve();
            },
            updateQueue: (name: string) => {
              enqueueOnlyUpdated.push(name);

              return Promise.resolve();
            },
          }),
          { enqueueOnly: true, listenNotify: false }
        ).pipe(Effect.scoped);

        assert.strictEqual(enqueueOnlyCreated.length, 17);
        assert.deepStrictEqual(
          enqueueOnlyCreated.find((entry) => entry.name === TRANSACTIONAL_QUEUE)
            ?.options,
          { ...TRANSACTIONAL_QUEUE_OPTIONS, notify: false }
        );
        assert.deepStrictEqual(enqueueOnlyUpdated, []);
        assert.deepStrictEqual(enqueueOnlyStoppedWith, {
          graceful: true,
          timeout: ENQUEUE_ONLY_BOSS_STOP_TIMEOUT_MS,
        });
      })
  );

  vitestIt.effect(
    "validates QUEUE_POOL_MAX, QUEUE_LISTEN_NOTIFY, and QUEUE_CONCURRENCY_* at startup with fail-fast errors",
    () =>
      Effect.gen(function* validatesQueueEnvConfig() {
        const defaultConcurrency = {
          automation: AUTOMATION_QUEUE_CONCURRENCY,
          campaign: CAMPAIGN_QUEUE_CONCURRENCY,
          campaignScale: CAMPAIGN_SCALE_QUEUE_CONCURRENCY,
          transactional: TRANSACTIONAL_QUEUE_CONCURRENCY,
        };

        assert.deepStrictEqual(yield* readQueueConfigWith({}), {
          concurrency: defaultConcurrency,
          listenNotify: DEFAULT_QUEUE_LISTEN_NOTIFY,
          poolMax: DEFAULT_QUEUE_POOL_MAX,
        });

        assert.deepStrictEqual(
          yield* readQueueConfigWith({
            QUEUE_CONCURRENCY_AUTOMATION: " ",
            QUEUE_CONCURRENCY_CAMPAIGN: "",
            QUEUE_CONCURRENCY_CAMPAIGN_SCALE: "\t",
            QUEUE_CONCURRENCY_TRANSACTIONAL: "  ",
            QUEUE_LISTEN_NOTIFY: "  ",
            QUEUE_POOL_MAX: "",
          }),
          {
            concurrency: defaultConcurrency,
            listenNotify: DEFAULT_QUEUE_LISTEN_NOTIFY,
            poolMax: DEFAULT_QUEUE_POOL_MAX,
          }
        );

        assert.deepStrictEqual(
          yield* readQueueConfigWith({
            QUEUE_CONCURRENCY_AUTOMATION: String(MIN_QUEUE_CONCURRENCY),
            QUEUE_CONCURRENCY_CAMPAIGN: String(MAX_QUEUE_CONCURRENCY),
            QUEUE_CONCURRENCY_CAMPAIGN_SCALE: "12",
            QUEUE_CONCURRENCY_TRANSACTIONAL: "16",
            QUEUE_LISTEN_NOTIFY: "false",
            QUEUE_POOL_MAX: String(MIN_QUEUE_POOL_MAX),
          }),
          {
            concurrency: {
              automation: MIN_QUEUE_CONCURRENCY,
              campaign: MAX_QUEUE_CONCURRENCY,
              campaignScale: 12,
              transactional: 16,
            },
            listenNotify: false,
            poolMax: MIN_QUEUE_POOL_MAX,
          }
        );

        assert.deepStrictEqual(
          yield* readQueueConfigWith({
            QUEUE_LISTEN_NOTIFY: "0",
            QUEUE_POOL_MAX: String(MAX_QUEUE_POOL_MAX),
          }),
          {
            concurrency: defaultConcurrency,
            listenNotify: false,
            poolMax: MAX_QUEUE_POOL_MAX,
          }
        );

        assert.deepStrictEqual(
          yield* readQueueConfigWith({
            QUEUE_LISTEN_NOTIFY: "TRUE",
            QUEUE_POOL_MAX: "12",
          }),
          {
            concurrency: defaultConcurrency,
            listenNotify: true,
            poolMax: 12,
          }
        );

        for (const badPoolMax of ["0", "1", "51", "-1", "3.5", "05", "abc"]) {
          const exit = yield* readQueueConfigWith({
            QUEUE_POOL_MAX: badPoolMax,
          }).pipe(Effect.exit);

          assert.isTrue(
            Exit.isFailure(exit),
            `Expected QUEUE_POOL_MAX=${badPoolMax} to fail`
          );
        }

        for (const badValue of ["0", "65", "-1", "2.5", "04", "abc"]) {
          const exit = yield* readQueueConfigWith({
            QUEUE_CONCURRENCY_TRANSACTIONAL: badValue,
          }).pipe(Effect.exit);

          assert.isTrue(
            Exit.isFailure(exit),
            `Expected QUEUE_CONCURRENCY_TRANSACTIONAL=${badValue} to fail`
          );
        }

        for (const envVar of [
          "QUEUE_CONCURRENCY_AUTOMATION",
          "QUEUE_CONCURRENCY_CAMPAIGN_SCALE",
          "QUEUE_CONCURRENCY_CAMPAIGN",
        ]) {
          const exit = yield* readQueueConfigWith({
            [envVar]: "0",
          }).pipe(Effect.exit);

          assert.isTrue(Exit.isFailure(exit), `Expected ${envVar}=0 to fail`);
        }

        for (const badNotify of ["yes", "no", "off", "2"]) {
          const exit = yield* readQueueConfigWith({
            QUEUE_LISTEN_NOTIFY: badNotify,
          }).pipe(Effect.exit);

          assert.isTrue(
            Exit.isFailure(exit),
            `Expected QUEUE_LISTEN_NOTIFY=${badNotify} to fail`
          );
        }

        const layerExit = yield* Layer.build(
          PgBossLive.pipe(
            Layer.provide(
              PgClient.layer({
                url: Redacted.make("postgres://invalid:invalid@127.0.0.1:1/db"),
              })
            ),
            Layer.provide(
              ConfigProvider.layer(
                ConfigProvider.fromEnv({
                  env: {
                    DATABASE_URL: "postgres://invalid:invalid@127.0.0.1:1/db",
                    QUEUE_POOL_MAX: "999",
                  },
                })
              )
            )
          )
        ).pipe(Effect.scoped, Effect.exit);

        assert.isTrue(Exit.isFailure(layerExit));
      })
  );

  vitestIt.effect(
    "clears session statement_timeout before starting pg-boss migrations, surfaces failed BAM commands, and closes the migration pool",
    () =>
      Effect.gen(function* migrationLifecycle() {
        const events: string[] = [];
        let appliedStatements: readonly string[] = [];
        let bamListener: ((event: BamEvent) => void) | undefined;
        let stoppedWith: StopOptions | undefined;

        const missingHookExit = yield* runPgBossMigration(() => ({
          getBamStatus: () => Promise.resolve([]),
          getDb: () => ({
            executeSql: () => Promise.resolve({ rows: [] }),
          }),
          isBamWorking: () => false,
          onBam: () => {},
          onError: () => {},
          start: () => Promise.resolve(),
          stop: () => Promise.resolve(),
        })).pipe(Effect.exit);

        assert.isTrue(Exit.isFailure(missingHookExit));

        const bamFailureExit = yield* runPgBossMigration(() => ({
          getBamStatus: () =>
            Promise.resolve([
              {
                count: 1,
                lastCreatedOn: new Date(),
                status: "pending",
              } satisfies BamStatusSummary,
            ]),
          getDb: () => ({
            executeSql: () => Promise.resolve({ rows: [] }),
            setSessionStatements: (statements: string[]) => {
              events.push("setSessionStatements");
              appliedStatements = statements;

              return Promise.resolve();
            },
          }),
          isBamWorking: () => true,
          onBam: (listener) => {
            bamListener = listener;
          },
          onError: () => {},
          start: () => {
            events.push("start");
            bamListener?.({
              error: "index build failed",
              id: "bam-1",
              name: "job_i14",
              status: "failed",
              table: "job_common",
            });

            return Promise.resolve();
          },
          stop: (options?: StopOptions) => {
            events.push("stop");
            stoppedWith = options;

            return Promise.resolve();
          },
        })).pipe(Effect.exit);

        assert.isTrue(Exit.isFailure(bamFailureExit));
        assert.deepStrictEqual(events, [
          "setSessionStatements",
          "start",
          "stop",
        ]);
        assert.deepStrictEqual(appliedStatements, [
          ...PG_BOSS_MIGRATION_SESSION_STATEMENTS,
        ]);
        assert.deepStrictEqual(stoppedWith, {
          close: true,
          graceful: false,
        });

        let rejectedListener: ((event: BamEvent) => void) | undefined;

        const bamRejectedExit = yield* runPgBossMigration(() => ({
          getBamStatus: () =>
            Promise.resolve([
              {
                count: 1,
                lastCreatedOn: new Date(),
                status: "pending",
              } satisfies BamStatusSummary,
            ]),
          getDb: () => ({
            executeSql: () => Promise.resolve({ rows: [] }),
            setSessionStatements: () => Promise.resolve(),
          }),
          isBamWorking: () => true,
          onBam: (listener) => {
            rejectedListener = listener;
          },
          onError: () => {},
          start: () => {
            rejectedListener?.({
              error: "command rejected",
              id: "bam-2",
              name: "custom_sql",
              status: "rejected",
              table: "job_common",
            });

            return Promise.resolve();
          },
          stop: () => Promise.resolve(),
        })).pipe(Effect.exit);

        assert.isTrue(Exit.isFailure(bamRejectedExit));
      })
  );

  vitestIt.effect(
    "skips opening a connection when pg-boss reports no bloated indexes and leaves daily maintenance succeeding when reindexing fails",
    () =>
      Effect.gen(function* reindexMaintenanceUnitCases() {
        const { layer: loggerLayer, lines } = recordingLogger();

        const noBloatResult = yield* reindexPgBossIndexes({
          getReindexCommands: () => Promise.resolve([]),
          url: "postgres://invalid:invalid@127.0.0.1:1/unreachable",
        });

        assert.deepStrictEqual(noBloatResult, { executed: 0, failed: 0 });

        const failingBoss = Layer.succeed(Boss, {
          getReindexCommands: () =>
            Promise.reject(
              new Error(
                "lock timeout on postgres://admin:s3cr3t@db.internal:5432/mailquilt"
              )
            ),
          insert: () => Promise.resolve([]),
          offWork: () => Promise.resolve(),
          schedule: () => Promise.resolve(),
          upsert: () => Promise.resolve({ inserted: 0, jobs: [], updated: 0 }),
          work: () => Promise.resolve("worker-1"),
        });

        const exit = yield* runMaintenanceJob("maint-reindex-warn").pipe(
          Effect.provide(workerPorts()),
          Effect.provide(failingBoss),
          Effect.provide(
            ConfigProvider.layer(
              ConfigProvider.fromEnv({
                env: {
                  DATABASE_URL:
                    "postgres://invalid:invalid@127.0.0.1:1/unreachable",
                },
              })
            )
          ),
          Effect.provide(loggerLayer),
          Effect.exit
        );

        assert.isTrue(Exit.isSuccess(exit));
        assert.strictEqual(lines.length, 1);

        const [line = ""] = lines;
        const entry = decodeLogEntry(line);

        assert.strictEqual(entry.level, "WARN");
        assert.strictEqual(entry.annotations.jobId, "maint-reindex-warn");
        assert.strictEqual(entry.annotations.task, "reindexPgBossIndexes");
        assert.include(entry.annotations.reason ?? "", "lock timeout");
        assert.notInclude(line, "s3cr3t");
      })
  );

  vitestIt.effect(
    "chunks large Scheduler.scheduleMany batches into <=500-row boss.insert calls",
    () =>
      Effect.gen(function* chunkedScheduleMany() {
        const insertedChunkSizes: number[] = [];

        const fakeBoss = Layer.mock(Boss, {
          insert: (_name, jobs) => {
            insertedChunkSizes.push(jobs.length);

            return Promise.resolve(null);
          },
          offWork: () => Promise.resolve(),
          schedule: () => Promise.resolve(),
          upsert: () => Promise.resolve({ inserted: 0, jobs: [], updated: 0 }),
          work: () => Promise.resolve("worker-1"),
        });

        const orgId = OrganizationIdSchema.make(
          "org_01h455vb4pex5vsknk084sn02q"
        );

        const stepId = StepIdSchema.make("stp_01h455vb4pex5vsknk084sn02q");
        const deliverAt = DateTime.makeUnsafe(Date.now() + 60_000);
        const total = QUEUE_INSERT_CHUNK_SIZE + 25;

        const entries = Array.from({ length: total }, (_, index) => ({
          at: deliverAt,
          message: new AdvanceAutomationRun({
            expectedStepId: stepId,
            expectedWakeAt: null,
            organizationId: orgId,
            runId: AutomationRunIdSchema.make(
              `aur_01h455vb4pex5vsknk084s${String(index).padStart(4, "0")}`
            ),
          }),
        }));

        // SAFETY: fakeBoss intercepts boss.insert without invoking the underlying SqlClient.
        const mockSql = Layer.succeed(
          SqlClient.SqlClient,
          {} as SqlClient.SqlClient
        );

        yield* Effect.gen(function* runScheduleMany() {
          const scheduler = yield* Scheduler;
          assert.isDefined(scheduler.scheduleMany);
          yield* scheduler.scheduleMany(entries);
        }).pipe(
          Effect.provide(
            PgBossQueueLive.pipe(
              Layer.provide(Layer.mergeAll(fakeBoss, mockSql))
            )
          )
        );

        assert.deepStrictEqual(insertedChunkSizes, [
          QUEUE_INSERT_CHUNK_SIZE,
          25,
        ]);
      })
  );

  vitestIt.effect(
    "makeQueueWorkersLive awaits offWork({ wait: true }) before downstream finalizers close and bounds stalled workers by stopTimeoutMs",
    () =>
      Effect.gen(function* verifiesShutdownOrdering() {
        const events: string[] = [];
        const releaseWorker = yield* Deferred.make<undefined>();
        const workerPending = Effect.runPromise(Deferred.await(releaseWorker));

        const fakeBoss = Layer.mock(Boss, {
          insert: () => Promise.resolve(null),
          offWork: async (name, options) => {
            events.push(`offWork-start:${name}:${String(options?.wait)}`);

            if (name === CAMPAIGN_QUEUE) {
              await workerPending;
              events.push(`offWork-done:${name}`);
            }
          },
          schedule: () => Promise.resolve(),
          upsert: () => Promise.resolve({ inserted: 0, jobs: [], updated: 0 }),
          // SAFETY: QueueWorkersLive always registers three-argument work(name, options, handler) callbacks.
          work: ((name: string) =>
            Promise.resolve(`worker-${name}`)) as PgBoss["work"],
        });

        const flusherLayer = Layer.effectDiscard(
          Effect.addFinalizer(() =>
            Effect.sync(() => {
              events.push("flusher-closed");
            })
          )
        );

        const scope = yield* Scope.make();

        yield* Layer.buildWithScope(
          QueueWorkersLive.pipe(
            Layer.provide(Layer.mergeAll(fakeBoss, flusherLayer, workerPorts()))
          ),
          scope
        );

        const closeFiber = yield* Scope.close(scope, Exit.void).pipe(
          Effect.forkChild
        );

        yield* Effect.promise(() => delay(15));
        assert.notInclude(events, "flusher-closed");
        yield* Deferred.succeed(releaseWorker, undefined);
        yield* Fiber.join(closeFiber);

        assert.isBelow(
          events.indexOf(`offWork-done:${CAMPAIGN_QUEUE}`),
          events.indexOf("flusher-closed")
        );

        const boundedScope = yield* Scope.make();
        let boundedClosed = false;
        let workersDrainedMarked = false;
        const hangForever = yield* Deferred.make<undefined>();

        const hangingBoss = Layer.mock(Boss, {
          insert: () => Promise.resolve(null),
          markWorkersDrained: () => {
            workersDrainedMarked = true;
          },
          offWork: () => Effect.runPromise(Deferred.await(hangForever)),
          schedule: () => Promise.resolve(),
          upsert: () => Promise.resolve({ inserted: 0, jobs: [], updated: 0 }),
          // SAFETY: QueueWorkersLive always registers three-argument work(name, options, handler) callbacks.
          work: ((name: string) =>
            Promise.resolve(`worker-${name}`)) as PgBoss["work"],
        });

        yield* Layer.buildWithScope(
          makeQueueWorkersLive({ stopTimeoutMs: 25 }).pipe(
            Layer.provide(Layer.mergeAll(hangingBoss, workerPorts()))
          ),
          boundedScope
        );

        yield* Scope.close(boundedScope, Exit.void).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              boundedClosed = true;
            })
          )
        );

        assert.isTrue(boundedClosed);
        assert.isTrue(workersDrainedMarked);

        const drainedFlag = { value: true };
        let drainedStopOptions: StopOptions | undefined;

        yield* acquireBoss(
          () => ({
            createQueue: () => Promise.resolve(),
            on: () => {},
            start: () => Promise.resolve(),
            stop: (options?: StopOptions) => {
              drainedStopOptions = options;

              return Promise.resolve();
            },
            updateQueue: () => Promise.resolve(),
          }),
          { workersDrained: drainedFlag }
        ).pipe(Effect.scoped);

        assert.deepStrictEqual(drainedStopOptions, { graceful: false });
      })
  );

  vitestIt.effect(
    "makeQueueWorkersLive aborts a hung in-flight maintenance worker fiber when stopTimeoutMs expires",
    () =>
      Effect.gen(function* verifiesScheduledWorkerAbort() {
        const handlers = new Map<string, WorkHandler<unknown>>();
        const jobStarted = yield* Deferred.make<undefined>();
        const releaseOffWork = yield* Deferred.make<undefined>();
        let jobInterrupted = false;

        const fakeBoss = Layer.mock(Boss, {
          insert: () => Promise.resolve(null),
          markWorkersDrained: () => {},
          offWork: async (name) => {
            if (name === MAINTENANCE_QUEUE) {
              await Effect.runPromise(Deferred.await(releaseOffWork));
            }
          },
          schedule: () => Promise.resolve(),
          upsert: () => Promise.resolve({ inserted: 0, jobs: [], updated: 0 }),
          // SAFETY: QueueWorkersLive always registers three-argument work(name, options, handler) callbacks.
          work: ((
            name: string,
            _opts: WorkOptions,
            handler: WorkHandler<unknown>
          ) => {
            handlers.set(name, handler);

            return Promise.resolve(`worker-${name}`);
          }) as PgBoss["work"],
        });

        const scope = yield* Scope.make();

        yield* Layer.buildWithScope(
          makeQueueWorkersLive({ stopTimeoutMs: 25 }).pipe(
            Layer.provide(
              Layer.mergeAll(
                fakeBoss,
                workerPorts({
                  partitions: Layer.mock(DeliveryEventPartitions, {
                    createAhead: () => Effect.void,
                    dropOlderThan: () =>
                      Effect.gen(function* hangDropPartitions() {
                        yield* Deferred.succeed(jobStarted, undefined);

                        return yield* Effect.never.pipe(
                          Effect.onInterrupt(() =>
                            Effect.sync(() => {
                              jobInterrupted = true;
                            })
                          )
                        );
                      }),
                  }),
                })
              )
            )
          ),
          scope
        );

        const maintenanceHandler = handlers.get(MAINTENANCE_QUEUE);
        assert.isDefined(maintenanceHandler);

        if (maintenanceHandler !== undefined) {
          const job: Job<unknown> = {
            data: null,
            expireInSeconds: 3600,
            heartbeatSeconds: 30,
            id: "job-maintenance-hang",
            name: MAINTENANCE_QUEUE,
            retryCount: 0,
            signal: new AbortController().signal,
          };

          const workFiber = yield* Effect.tryPromise(() =>
            maintenanceHandler([job])
          ).pipe(Effect.exit, Effect.forkChild);

          yield* Deferred.await(jobStarted);
          yield* Scope.close(scope, Exit.void);
          yield* Deferred.succeed(releaseOffWork, undefined);

          const workExit = yield* Fiber.join(workFiber);
          assert.isTrue(Exit.isFailure(workExit));
        }

        assert.isTrue(jobInterrupted);
      })
  );
});
