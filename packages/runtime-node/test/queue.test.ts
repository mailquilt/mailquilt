import { PgClient } from "@effect/sql-pg";
import { assert, describe, it as vitestIt, layer } from "@effect/vitest";
import {
  AddressVerifier,
  AdvanceAutomationRun,
  Automations,
  Campaigns,
  CloudflareEmailProvider,
  Confirmations,
  ContactEventPartitions,
  ContactEvents,
  ContactImports,
  DeliveryEventPartitions,
  deploymentModeLayer,
  EventRetention,
  IncomingWebhooks,
  Integrations,
  Organizations,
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
  SEND_BATCH_SIZE,
  SendCampaignBatch,
  SendingDomains,
  SendTransactionalMessage,
  SesProvider,
  SignedTokens,
  SmtpProvider,
  StartScheduledCampaign,
  SystemMailer,
  TransactionalMessages,
} from "@repo/core";
import { DatabaseLive } from "@repo/db";
import { migrateDatabase } from "@repo/db/migrate";
import { emptyDatabase, PostgresLive } from "@repo/db/testing";
import {
  AutomationRunIdSchema,
  CampaignIdSchema,
  ContactImportIdSchema,
  OrganizationIdSchema,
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
} from "effect";
import { Dns } from "effect/net";
import { SqlClient } from "effect/sql";
import { PgBoss, TestClock } from "pg-boss";
import type {
  BamEvent,
  BamStatusSummary,
  Job,
  QueueOptions,
  ScheduleOptions,
  StopOptions,
  WorkHandler,
} from "pg-boss";

import { migrateOnBoot } from "../src/migrate.ts";
import {
  acquireBoss,
  AUTOMATION_QUEUE,
  AUTOMATION_QUEUE_OPTIONS,
  Boss,
  BOSS_STOP_TIMEOUT_MS,
  consumeQueueJobs,
  createMigrationBossOptions,
  createRuntimeBossOptions,
  logBossError,
  MAINTENANCE_QUEUE_OPTIONS,
  migratePgBoss,
  PG_BOSS_MIGRATION_SESSION_STATEMENTS,
  PgBossLive,
  QueueWorkersLive,
  runMaintenanceJob,
  runPgBossMigration,
  TRANSACTIONAL_QUEUE,
  TRANSACTIONAL_QUEUE_OPTIONS,
} from "../src/queue.ts";
import type { BossErrorEvent } from "../src/queue.ts";

const MESSAGES_QUEUE = "mailquilt";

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
        const [claimed] = await boss.fetch(MESSAGES_QUEUE);

        if (claimed === undefined) {
          return false;
        }

        const claimedAt = clock.now();

        await clock.setTime(claimedAt + HEARTBEAT_LAPSED_MS);
        await boss.supervise(MESSAGES_QUEUE);
        await clock.setTime(claimedAt + windowMs);

        const [again] = await boss.fetch(MESSAGES_QUEUE);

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

const queueIn = (url: string) =>
  PgBossLive.pipe(
    Layer.provideMerge(PgClient.layer({ url: Redacted.make(url) })),
    Layer.provide(Layer.effectDiscard(migratePgBoss)),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromEnv({ env: { DATABASE_URL: url } })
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
    MESSAGES_QUEUE,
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
    where name = ${MESSAGES_QUEUE}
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
    "routes SendTransactionalMessage onto the dedicated send-transactional queue transactionally",
    () =>
      Effect.gen(function* routesTransactionalQueue() {
        const url = yield* emptyDatabase;

        const messageId = TransactionalMessageIdSchema.make(
          "trx_01h455vb4pex5vsknk084sn02q"
        );

        const organizationId = OrganizationIdSchema.make(
          "org_01h455vb4pex5vsknk084sn02q"
        );

        const runId = AutomationRunIdSchema.make(
          "aur_01h455vb4pex5vsknk084sn02q"
        );

        const rows = yield* Effect.gen(function* enqueueTransactional() {
          const sql = yield* SqlClient.SqlClient;
          const queue = yield* Queue;

          yield* sql.withTransaction(
            queue.enqueue([
              new SendTransactionalMessage({ messageId, organizationId }),
              new AdvanceAutomationRun({
                expectedStepId: StepIdSchema.make("send_welcome"),
                expectedWakeAt: null,
                organizationId,
                runId,
              }),
              batch(7),
            ])
          );

          return yield* sql<{
            readonly name: string;
            readonly data: { readonly _tag: string };
          }>`
            select name, data
            from pgboss.job
            order by name asc
          `.withoutTransform;
        }).pipe(Effect.provide(queueIn(url)));

        assert.deepStrictEqual(
          rows.map((row) => ({ name: row.name, tag: row.data._tag })),
          [
            { name: MESSAGES_QUEUE, tag: "SendCampaignBatch" },
            { name: AUTOMATION_QUEUE, tag: "AdvanceAutomationRun" },
            { name: TRANSACTIONAL_QUEUE, tag: "SendTransactionalMessage" },
          ]
        );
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
              boss.createQueue(MESSAGES_QUEUE, {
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
        const url = yield* emptyDatabase;

        const env = ConfigProvider.layer(
          ConfigProvider.fromEnv({ env: { DATABASE_URL: url } })
        );

        yield* migrateDatabase.pipe(
          Effect.provide(DatabaseLive),
          Effect.provide(PgClient.layer({ url: Redacted.make(url) }))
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
        const url = yield* emptyDatabase;

        const env = ConfigProvider.layer(
          ConfigProvider.fromEnv({ env: { DATABASE_URL: url } })
        );

        yield* migrateOnBoot.pipe(Effect.provide(env));

        yield* Effect.gen(function* seedSlowBamAndLowerTimeout() {
          const sql = yield* SqlClient.SqlClient;

          yield* sql.unsafe(
            "do $$ begin execute format('alter role %I in database %I set statement_timeout = %L', current_user, current_database(), '150ms'); end $$"
          );
          yield* sql.unsafe("update pgboss.version set bam_on = null");
          yield* sql.unsafe(
            "insert into pgboss.bam (name, version, status, table_name, command) values ('test_slow_bam', 46, 'pending', 'job_common', 'select pg_sleep(0.35)')"
          );
        }).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(url) })));

        yield* migratePgBoss.pipe(Effect.provide(env));

        const rows = yield* Effect.gen(function* readBamStatus() {
          const sql = yield* SqlClient.SqlClient;

          return yield* sql<{
            readonly error: string | null;
            readonly status: string;
          }>`select status, error from pgboss.bam where name = 'test_slow_bam'`
            .withoutTransform;
        }).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(url) })));

        assert.deepStrictEqual(rows, [{ error: null, status: "completed" }]);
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
});

const ENCODED_BATCH = Schema.encodeSync(SendCampaignBatch)(batch(0));

const LogEntrySchema = Schema.fromJsonString(
  Schema.Struct({
    annotations: Schema.Struct({
      attempt: Schema.optional(Schema.Number),
      jobId: Schema.optional(Schema.String),
      messageType: Schema.optional(Schema.String),
      organizationId: Schema.optional(Schema.String),
      queue: Schema.optional(Schema.String),
      reason: Schema.optional(Schema.String),
      task: Schema.optional(Schema.String),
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
  contactImports?: Layer.Layer<ContactImports>
) =>
  Layer.mergeAll(
    campaigns,
    Layer.mock(AddressVerifier, {}),
    Layer.mock(CloudflareEmailProvider, {}),
    Layer.mock(Confirmations, {}),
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
    Layer.mock(SignedTokens, {}),
    Layer.mock(SmtpProvider, {}),
    Layer.mock(SystemMailer, {}),
    Layer.mock(Automations, {}),
    Layer.mock(TransactionalMessages, {
      pruneExpiredIdempotencyKeys: () => Effect.succeed(0),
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
          // SAFETY: sendCampaignBatch only checks campaign.status before loading queuedBatch.
          get: () => Effect.succeed({ status: "sending" } as never),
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
        assert.strictEqual(entry.annotations.queue, MESSAGES_QUEUE);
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
          // SAFETY: sendCampaignBatch only checks campaign.status before loading queuedBatch.
          get: () => Effect.succeed({ status: "sending" } as never),
          queuedBatch: () =>
            Effect.succeed(
              // SAFETY: sendCampaignBatch returns early when recipients is empty and only calls settleBatch.
              Option.some({ recipients: [] } as never)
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
        assert.strictEqual(entry.annotations.queue, MESSAGES_QUEUE);
        assert.isString(entry.annotations.reason);

        assert.notInclude(line, "alice@example.com");
        assert.notInclude(line, "sk_live_secret");
      })
  );

  vitestIt.effect(
    "scrubs secrets and email addresses when logging pg-boss errors",
    () =>
      Effect.gen(function* scrubbedBossError() {
        const { layer: loggerLayer, lines } = recordingLogger();

        yield* logBossError(
          new Error(
            "connection lost for bob@example.com on postgres://admin:topsecret@db.internal:5432/mailquilt with Bearer tok_999 and mq_live_abc"
          )
        ).pipe(Effect.provide(loggerLayer));

        assert.strictEqual(lines.length, 1);

        const [line = ""] = lines;
        const entry = decodeLogEntry(line);

        assert.strictEqual(entry.level, "ERROR");
        assert.strictEqual(entry.message, "The queue hit an error");
        assert.include(entry.annotations.reason ?? "", "connection lost");
        assert.notInclude(line, "bob@example.com");
        assert.notInclude(line, "topsecret");
        assert.notInclude(line, "tok_999");
        assert.notInclude(line, "mq_live_abc");
      })
  );

  vitestIt.effect(
    "formats plain-object pg-boss error events cleanly without [object Object] and scrubs secrets",
    () =>
      Effect.gen(function* plainObjectBossError() {
        const { layer: loggerLayer, lines } = recordingLogger();

        yield* logBossError({
          code: "ECONNRESET",
          message:
            "connection reset for o'brien@example.com with Bearer tok_secret",
        }).pipe(Effect.provide(loggerLayer));

        yield* logBossError({ detail: "worker heartbeat missed" }).pipe(
          Effect.provide(loggerLayer)
        );

        assert.strictEqual(lines.length, 2);

        const first = decodeLogEntry(lines[0] ?? "");
        const second = decodeLogEntry(lines[1] ?? "");

        assert.notInclude(first.annotations.reason ?? "", "[object Object]");
        assert.include(
          first.annotations.reason ?? "",
          "ECONNRESET: connection reset"
        );
        assert.notInclude(lines[0] ?? "", "o'brien@example.com");
        assert.notInclude(lines[0] ?? "", "tok_secret");

        assert.notInclude(second.annotations.reason ?? "", "[object Object]");
        assert.include(
          second.annotations.reason ?? "",
          "worker heartbeat missed"
        );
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
    name: MESSAGES_QUEUE,
    retryCount,
    signal,
  }) satisfies Job<T>;

const workerPorts = (overrides?: {
  readonly campaigns?: Layer.Layer<Campaigns>;
  readonly contactEventPartitions?: Layer.Layer<ContactEventPartitions>;
  readonly contactEvents?: Layer.Layer<ContactEvents>;
  readonly contactImports?: Layer.Layer<ContactImports>;
  readonly incomingWebhooks?: Layer.Layer<IncomingWebhooks>;
  readonly partitions?: Layer.Layer<DeliveryEventPartitions>;
  readonly securityEvents?: Layer.Layer<SecurityEvents>;
}) =>
  Layer.mergeAll(
    consumerPorts(
      overrides?.campaigns ?? Layer.mock(Campaigns, {}),
      overrides?.contactImports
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
      }),
    Layer.succeed(EventRetention, { window: 13 }),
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
    // SAFETY: QueueWorkersLive always registers two-argument work(name, handler) callbacks.
    work: ((name: string, handler: RecordedHandler) => {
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

        const work: PgBoss["work"] = (name: string) => {
          events.push(`work:${name}`);

          return Promise.resolve(`worker-${name}`);
        };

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
          `work:${MESSAGES_QUEUE}`,
          `work:${MAINTENANCE_QUEUE}`,
          `schedule:${MAINTENANCE_QUEUE}`,
          `offWork:${MAINTENANCE_QUEUE}:worker-${MAINTENANCE_QUEUE}:false`,
          `offWork:${MESSAGES_QUEUE}:worker-${MESSAGES_QUEUE}:false`,
          `offWork:${AUTOMATION_QUEUE}:worker-${AUTOMATION_QUEUE}:false`,
          `offWork:${TRANSACTIONAL_QUEUE}:worker-${TRANSACTIONAL_QUEUE}:false`,
        ]);
        assert.deepStrictEqual(schedules, [
          {
            cron: "0 3 * * *",
            name: MAINTENANCE_QUEUE,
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
          // SAFETY: sendCampaignBatch only checks campaign.status before loading queuedBatch.
          get: () => Effect.succeed({ status: "sending" } as never),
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

        const messageHandler = handlers.get(MESSAGES_QUEUE);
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
        assert.strictEqual(entry.annotations.queue, MESSAGES_QUEUE);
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
        const prunedIdempotency = yield* Ref.make(false);
        const prunedWebhookSamples = yield* Ref.make(false);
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
        });

        const exit = yield* runMaintenanceJob("maint-1").pipe(
          Effect.provide(
            workerPorts({
              contactEventPartitions: workingContactEventPartitions,
              contactEvents: workingContactEvents,
              contactImports: workingImports,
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
        assert.isTrue(yield* Ref.get(prunedIdempotency));
        assert.isTrue(yield* Ref.get(prunedSecurity));
        assert.isTrue(yield* Ref.get(prunedImports));
        assert.isTrue(yield* Ref.get(prunedWebhookSamples));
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
    "stops pg-boss if queue setup fails after start, and configures retry backoff on the maintenance queue",
    () =>
      Effect.gen(function* bossAcquireCleanup() {
        const created: {
          readonly name: string;
          readonly options: QueueOptions | undefined;
        }[] = [];

        const updated: {
          readonly name: string;
          readonly options: QueueOptions | undefined;
        }[] = [];

        const listeners: ((error: BossErrorEvent) => void)[] = [];

        let stoppedWith: StopOptions | undefined;

        const failingExit = yield* acquireBoss(() => ({
          createQueue: (name: string, options?: QueueOptions) => {
            created.push({ name, options });

            if (name === MAINTENANCE_QUEUE) {
              return Promise.reject(new Error("permission denied"));
            }

            return Promise.resolve();
          },
          on: (_event, listener) => {
            listeners.push(listener);
          },
          start: () => Promise.resolve(),
          stop: (options?: StopOptions) => {
            stoppedWith = options;

            return Promise.resolve();
          },
          updateQueue: (name: string, options?: QueueOptions) => {
            updated.push({ name, options });

            return Promise.resolve();
          },
        })).pipe(Effect.scoped, Effect.exit);

        assert.isTrue(Exit.isFailure(failingExit));
        assert.strictEqual(listeners.length, 1);
        assert.deepStrictEqual(stoppedWith, {
          graceful: true,
          timeout: BOSS_STOP_TIMEOUT_MS,
        });
        assert.deepStrictEqual(
          created.find((entry) => entry.name === TRANSACTIONAL_QUEUE)?.options,
          TRANSACTIONAL_QUEUE_OPTIONS
        );
        assert.deepStrictEqual(
          created.find((entry) => entry.name === AUTOMATION_QUEUE)?.options,
          AUTOMATION_QUEUE_OPTIONS
        );
        assert.deepStrictEqual(
          created.find((entry) => entry.name === MAINTENANCE_QUEUE)?.options,
          MAINTENANCE_QUEUE_OPTIONS
        );
      })
  );

  vitestIt.effect(
    "configures the runtime queue pool without automatic migrations or reindexing and configures the migration pool for schema and BAM only",
    () =>
      Effect.sync(() => {
        const url = "postgres://mailquilt:secret@localhost:5432/mailquilt";

        assert.deepStrictEqual(createRuntimeBossOptions(url), {
          application_name: "mailquilt-queue",
          connectionString: url,
          migrate: false,
          reindex: false,
        });

        assert.deepStrictEqual(createMigrationBossOptions(url), {
          application_name: "mailquilt-queue-migrate",
          bamIntervalSeconds: 10,
          connectionString: url,
          max: 2,
          migrate: true,
          registerInstance: false,
          reindex: false,
          schedule: false,
          supervise: false,
        });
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
      })
  );
});
