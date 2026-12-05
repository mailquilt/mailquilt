import { PgClient } from "@effect/sql-pg";
import { assert, describe, it as vitestIt, layer } from "@effect/vitest";
import {
  Campaigns,
  CloudflareEmailProvider,
  Confirmations,
  ContactImports,
  deploymentModeLayer,
  Organizations,
  ProviderConnections,
  PublicPagesUrl,
  PublicUrl,
  Queue,
  QUEUE_RETRIES,
  QUEUE_RETRY_DELAY_SECONDS,
  queueRetryDelaySeconds,
  Scheduler,
  SEND_BATCH_SIZE,
  SendCampaignBatch,
  SendingDomains,
  SesProvider,
  SignedTokens,
  SmtpProvider,
  StartScheduledCampaign,
} from "@repo/core";
import { emptyDatabase, PostgresLive } from "@repo/db/testing";
import { CampaignIdSchema, OrganizationIdSchema } from "@repo/domain";
import { SEND_TIMEOUT_SECONDS } from "@repo/providers/smtp";
import {
  ConfigProvider,
  DateTime,
  Effect,
  Exit,
  Layer,
  Logger,
  Option,
  Redacted,
  Schema,
} from "effect";
import { Dns } from "effect/net";
import { SqlClient } from "effect/sql";
import { PgBoss, TestClock } from "pg-boss";

import { consumeQueueJobs, logBossError, PgBossLive } from "../src/queue.ts";

const MESSAGES_QUEUE = "mailquilt";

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

const queueIn = (url: string) =>
  PgBossLive.pipe(
    Layer.provideMerge(PgClient.layer({ url: Redacted.make(url) })),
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

const consumerPorts = (campaigns: Layer.Layer<Campaigns>) =>
  Layer.mergeAll(
    campaigns,
    Layer.mock(CloudflareEmailProvider, {}),
    Layer.mock(Confirmations, {}),
    Layer.mock(ContactImports, {}),
    Layer.mock(Organizations, { isSuspended: Effect.succeed(false) }),
    Layer.mock(ProviderConnections, {}),
    Layer.succeed(PublicPagesUrl, {
      origin: "https://mail.example.com",
      separateDomain: false,
    }),
    Layer.succeed(PublicUrl, { origin: "https://mail.example.com" }),
    Layer.mock(Queue, {}),
    Layer.mock(Dns.Dns, {}),
    Layer.mock(SendingDomains, {}),
    Layer.mock(SesProvider, {}),
    Layer.mock(SignedTokens, {}),
    Layer.mock(SmtpProvider, {}),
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
});
