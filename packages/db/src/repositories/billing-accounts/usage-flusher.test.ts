import { PgClient } from "@effect/sql-pg";
import { assert, describe, it } from "@effect/vitest";
import { OrganizationIdSchema } from "@repo/domain";
import * as PgDrizzle from "drizzle-orm/effect-postgres";
import {
  Clock,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Logger,
  Option,
  Scope,
  Stream,
} from "effect";
import { Reactivity } from "effect/reactivity";
import { SqlClient, Statement } from "effect/sql";
import type { SqlConnection, SqlError } from "effect/sql";
import { TestClock } from "effect/testing";

import { AGENCY_COMBINED_ALERT_ORG_ID } from "./shared.ts";
import type { BillingSharedQueries, RawBillingAccountRow } from "./shared.ts";
import { makeBillingUsageAlerts } from "./usage-alerts.ts";
import type { BillingUsageAlerts } from "./usage-alerts.ts";
import { logDroppedRequeue, makeBillingUsageFlusher } from "./usage-flusher.ts";
import type { CachedBillingGuard } from "./usage-flusher.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn05a");
const ACCOUNT_ID = "bac_01h455vb4pex5vsknk084sn05a";
const PERIOD_START = new Date("2026-04-01T00:00:00.000Z");
const PERIOD_END = new Date("2026-05-01T00:00:00.000Z");
const NOW = DateTime.makeUnsafe("2026-04-10T12:00:00.000Z");

const makeAccountRow = (overrides?: Partial<RawBillingAccountRow>) =>
  ({
    betaMonthlyLimit: 1000,
    billingInterval: "month",
    createdAt: PERIOD_START,
    deleteAfter: null,
    extraBurstBlocks: 0,
    extraOrganizations: 0,
    extraVolumeBlocks: 0,
    firstSendAt: PERIOD_START,
    graceEndsAt: null,
    highVolumeVerificationRequestedAt: null,
    highVolumeVerifiedAt: null,
    id: ACCOUNT_ID,
    lastWebhookOccurredAt: null,
    ownerUserId: "usr_owner_1",
    plan: "pro",
    provider: "creem",
    providerCustomerId: "cus_1",
    providerSubscriptionId: "sub_1",
    readOnlyLastReminderDay: null,
    readOnlySince: null,
    status: "beta",
    trialEndsAt: null,
    trialExtendedAt: null,
    updatedAt: PERIOD_START,
    ...overrides,
  }) satisfies RawBillingAccountRow;

const makeAccountSelectArrayRow = (
  account: RawBillingAccountRow,
  quotas?: {
    readonly hard?: number | null;
    readonly soft?: number | null;
  }
) => [
  account.id,
  account.ownerUserId,
  account.provider,
  account.providerCustomerId,
  account.providerSubscriptionId,
  account.plan,
  account.billingInterval,
  account.status,
  account.extraBurstBlocks,
  account.extraOrganizations,
  account.extraVolumeBlocks,
  account.betaMonthlyLimit,
  account.trialEndsAt,
  account.trialExtendedAt,
  account.firstSendAt,
  account.graceEndsAt,
  account.readOnlySince,
  account.deleteAfter,
  account.readOnlyLastReminderDay,
  account.highVolumeVerificationRequestedAt,
  account.highVolumeVerifiedAt,
  account.lastWebhookOccurredAt,
  null,
  account.createdAt,
  account.updatedAt,
  quotas?.hard ?? null,
  quotas?.soft ?? null,
  "Acme Org",
];

const captureLogs = () => {
  const logs: string[] = [];

  const logger = Logger.make((options) => {
    logs.push(Logger.formatJson.log(options));
  });

  return {
    layer: Logger.layer([logger]),
    logs,
  };
};

const makeFakeDb = (
  handler: (
    query: string,
    params: readonly unknown[]
  ) => Effect.Effect<readonly unknown[], SqlError.SqlError>,
  options?: {
    readonly onTransaction?: <A, E, R>(
      effect: Effect.Effect<A, E, R>
    ) => Effect.Effect<A, E, R>;
  }
) => {
  const connection: SqlConnection.Connection = {
    execute: (query, params) => handler(query, params),
    executeRaw: (query, params) =>
      handler(query, params).pipe(Effect.map((rows) => ({ rows }))),
    executeStream: () => Stream.empty,
    executeUnprepared: (query, params) => handler(query, params),
    executeValues: (query, params) =>
      handler(query, params).pipe(
        Effect.map((rows) =>
          rows.map((row) => (Array.isArray(row) ? row : [row]))
        )
      ),
    executeValuesUnprepared: (query, params) =>
      handler(query, params).pipe(
        Effect.map((rows) =>
          rows.map((row) => (Array.isArray(row) ? row : [row]))
        )
      ),
  };

  const compiler = Statement.makeCompiler({
    dialect: "pg",
    onCustom: () => ["", []],
    onIdentifier: (value) => value,
    onRecordUpdate: () => ["", []],
    placeholder: (index) => `$${index}`,
  });

  return Effect.gen(function* buildFakeDb() {
    const baseClient = yield* SqlClient.make({
      acquirer: Effect.succeed(connection),
      compiler,
      driver: "pg",
      spanAttributes: [],
    }).pipe(Effect.provide(Reactivity.layer));

    const pgClient: PgClient.PgClient & SqlClient.SqlClient = Object.assign(
      baseClient,
      {
        config: {},
        json: () => baseClient.literal("null"),
        listen: () => Effect.die(new Error("unused")),
        notify: () => Effect.die(new Error("unused")),
        poolStats: Effect.succeed({
          acquiring: 0,
          idle: 0,
          max: 1,
          min: 1,
          pending: 0,
          used: 1,
        }),
        queryTextValues: () => Effect.die(new Error("unused")),
        [PgClient.TypeId]: PgClient.TypeId,
        withTransaction: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          options?.onTransaction === undefined
            ? effect
            : options.onTransaction(effect),
      }
    );

    return yield* PgDrizzle.makeWithDefaults().pipe(
      Effect.provideService(PgClient.PgClient, pgClient)
    );
  });
};

const makeUnusedShared = (overrides?: Partial<BillingSharedQueries>) =>
  ({
    clearAlertsBelowNewThresholds: () => Effect.void,
    countOrganizations: () => Effect.succeed(1),
    orgPeriodUsageRow: () => Effect.succeed(undefined),
    ownerEmailsForBillingAccount: () => Effect.succeed(["owner@example.com"]),
    ownerEmailsForOrganizationAndBillingAccount: () =>
      Effect.succeed(["org-owner@example.com", "owner@example.com"]),
    pauseActiveSendsForBillingAccounts: () => Effect.void,
    pauseActiveSendsForOrganizations: () => Effect.void,
    sumSentCountForAccountPeriod: () => Effect.succeed(0),
    ...overrides,
  }) satisfies BillingSharedQueries;

const makeUnusedAlerts = (overrides?: Partial<BillingUsageAlerts>) =>
  ({
    claimAccountScopeAlert: () => Effect.succeed(Option.none()),
    claimAgencyUsageAlert: () => Effect.succeed(Option.none()),
    claimOrganizationSoftQuotaAlert: () => Effect.succeed(Option.none()),
    dispatchClaimedAlertBestEffort: () => Effect.void,
    hasSystemMailer: true,
    ...overrides,
  }) satisfies BillingUsageAlerts;

const makeTestFlusher = (
  db: Effect.Success<ReturnType<typeof makeFakeDb>>,
  shared?: Partial<BillingSharedQueries>,
  usageAlerts?: Partial<BillingUsageAlerts>
) =>
  makeBillingUsageFlusher({
    coalesceUsage: true,
    db,
    flushInterval: Duration.minutes(10),
    guardCacheTtlMs: 60_000,
    shared: makeUnusedShared(shared),
    usageAlerts: makeUnusedAlerts(usageAlerts),
  });

const seedUnder75Guard = (
  flusher: Effect.Success<ReturnType<typeof makeBillingUsageFlusher>>,
  account: RawBillingAccountRow,
  sentCount: number,
  overrides?: Partial<CachedBillingGuard>
) => {
  flusher.setCachedGuard(ORG_ID, {
    accountRow: account,
    billingAccountId: ACCOUNT_ID,
    combinedAllowance: 1000,
    combinedSentCount: sentCount,
    expiresAtMs: Date.now() + 60_000,
    firstSendRecorded: true,
    hasOrgSentCount: true,
    hasUsageSnapshot: true,
    limits: {
      betaMonthlyLimit: 1000,
      extraBurstBlocks: 0,
      extraVolumeBlocks: 0,
      plan: "pro",
      status: "beta",
    },
    monthlyHardSendQuota: null,
    monthlySoftSendQuota: null,
    organizationName: "Acme Org",
    orgSentCount: sentCount,
    orgSoftQuotaAlertSent: false,
    periodEnd: PERIOD_END,
    periodStart: PERIOD_START,
    perOrgAllowance: null,
    plan: "pro",
    readOnly: false,
    ...overrides,
  });
};

describe("billing usage flusher & alerts unit guards", () => {
  it.effect(
    "requeues pending delta on direct upsert failure but never requeues when post-upsert alert claim fails",
    () =>
      Effect.gen(function* testDirectWriteRequeueContract() {
        const account = makeAccountRow();
        let upsertCalls = 0;
        let flushCalls = 0;
        let failNextUpsert = false;
        let failNextAlert = false;

        const db = yield* makeFakeDb((query) => {
          if (query.includes("jsonb_to_recordset")) {
            flushCalls += 1;

            return Effect.succeed([]);
          }

          if (query.includes("with upserted as")) {
            upsertCalls += 1;

            if (failNextUpsert) {
              return Effect.die(new Error("transient upsert error"));
            }

            return Effect.succeed([
              {
                alert80SentAt: null,
                alert100SentAt: null,
                orgSoftQuotaAlertSentAt: null,
                otherSentCount: 0,
                sentCount: 800,
              },
            ]);
          }

          return Effect.succeed([makeAccountSelectArrayRow(account)]);
        });

        const scope = yield* Scope.make();

        const flusher = yield* makeBillingUsageFlusher({
          coalesceUsage: true,
          db,
          flushInterval: Duration.minutes(10),
          guardCacheTtlMs: 60_000,
          shared: makeUnusedShared(),
          usageAlerts: makeUnusedAlerts({
            claimAccountScopeAlert: () =>
              failNextAlert
                ? Effect.die(new Error("alert claim tx failed"))
                : Effect.succeed(Option.none()),
          }),
        }).pipe(Scope.provide(scope));

        seedUnder75Guard(flusher, account, 600);

        yield* flusher.recordAcceptedSendsForOrg(ORG_ID, 100, NOW);
        assert.strictEqual(upsertCalls, 0);

        failNextUpsert = true;

        const failedUpsertExit = yield* flusher
          .recordAcceptedSendsForOrg(ORG_ID, 100, NOW)
          .pipe(Effect.exit);

        assert.isTrue(Exit.isFailure(failedUpsertExit));
        assert.strictEqual(upsertCalls, 1);

        if (Exit.isFailure(failedUpsertExit)) {
          assert.include(
            String(failedUpsertExit.cause),
            "transient upsert error"
          );
        }

        const cachedAfterFail = flusher.getCachedGuard(ORG_ID, Date.now());
        assert.isDefined(cachedAfterFail);

        if (cachedAfterFail !== undefined) {
          assert.isFalse(
            flusher.isCachedEntryUnder75(
              cachedAfterFail,
              ORG_ID,
              DateTime.toDateUtc(NOW),
              50
            )
          );
        }

        failNextUpsert = false;
        failNextAlert = true;
        flushCalls = 0;

        const failedAlertExit = yield* flusher
          .recordAcceptedSendsForOrg(ORG_ID, 100, NOW)
          .pipe(Effect.exit);

        assert.isTrue(Exit.isFailure(failedAlertExit));
        assert.strictEqual(upsertCalls, 2);

        if (Exit.isFailure(failedAlertExit)) {
          assert.include(
            String(failedAlertExit.cause),
            "alert claim tx failed"
          );
        }

        yield* flusher.flushPendingUsage;
        assert.strictEqual(flushCalls, 0);

        yield* Scope.close(scope, Exit.void);
      })
  );

  it.effect(
    "keeps pending delta visible in inFlightUsage during direct upsert and does not clobber overlapping flush delta",
    () =>
      Effect.gen(function* testInFlightVisibilityAndOverlap() {
        const account = makeAccountRow();
        const upsertEntered = yield* Deferred.make<undefined>();
        const releaseUpsert = yield* Deferred.make<undefined>();

        const db = yield* makeFakeDb((query) => {
          if (query.includes("with upserted as")) {
            return Effect.gen(function* gatedDirectUpsert() {
              yield* Deferred.succeed(upsertEntered, undefined);
              yield* Deferred.await(releaseUpsert);

              return [
                {
                  alert80SentAt: null,
                  alert100SentAt: null,
                  otherSentCount: 0,
                  sentCount: 800,
                },
              ];
            });
          }

          return Effect.succeed([makeAccountSelectArrayRow(account)]);
        });

        const scope = yield* Scope.make();
        let enteredAlert = false;

        const flusher = yield* makeBillingUsageFlusher({
          coalesceUsage: true,
          db,
          flushInterval: Duration.minutes(10),
          guardCacheTtlMs: 60_000,
          shared: makeUnusedShared(),
          usageAlerts: makeUnusedAlerts({
            claimAccountScopeAlert: () => {
              enteredAlert = true;

              return Effect.succeed(Option.none());
            },
          }),
        }).pipe(Scope.provide(scope));

        seedUnder75Guard(flusher, account, 500);
        yield* flusher.recordAcceptedSendsForOrg(ORG_ID, 200, NOW);

        const directFiber = yield* Effect.forkChild(
          flusher.recordAcceptedSendsForOrg(ORG_ID, 100, NOW)
        );

        yield* Deferred.await(upsertEntered);

        const cachedDuringUpsert = flusher.getCachedGuard(ORG_ID, Date.now());
        assert.isDefined(cachedDuringUpsert);

        if (cachedDuringUpsert !== undefined) {
          assert.isFalse(
            flusher.isCachedEntryUnder75(
              cachedDuringUpsert,
              ORG_ID,
              DateTime.toDateUtc(NOW),
              50
            )
          );
        }

        yield* Deferred.succeed(releaseUpsert, undefined);
        yield* Fiber.join(directFiber);
        assert.isTrue(enteredAlert);

        const flushEntered = yield* Deferred.make<undefined>();
        const releaseFlush = yield* Deferred.make<undefined>();

        const overlapDb = yield* makeFakeDb((query) => {
          if (query.includes("jsonb_to_recordset")) {
            return Effect.gen(function* gatedFlush() {
              yield* Deferred.succeed(flushEntered, undefined);
              yield* Deferred.await(releaseFlush);

              return [
                {
                  alert80SentAt: null,
                  alert100SentAt: null,
                  billingAccountId: ACCOUNT_ID,
                  organizationId: ORG_ID,
                  otherSentCount: 0,
                  periodStart: PERIOD_START,
                  sentCount: 600,
                },
              ];
            });
          }

          if (query.includes("with upserted as")) {
            return Effect.succeed([
              {
                alert80SentAt: null,
                alert100SentAt: null,
                orgSoftQuotaAlertSentAt: null,
                otherSentCount: 0,
                sentCount: 700,
              },
            ]);
          }

          return Effect.succeed([makeAccountSelectArrayRow(account)]);
        });

        const overlapFlusher = yield* makeBillingUsageFlusher({
          coalesceUsage: true,
          db: overlapDb,
          flushInterval: Duration.minutes(10),
          guardCacheTtlMs: 60_000,
          shared: makeUnusedShared(),
          usageAlerts: makeUnusedAlerts(),
        }).pipe(Scope.provide(scope));

        seedUnder75Guard(overlapFlusher, account, 500);
        yield* overlapFlusher.recordAcceptedSendsForOrg(ORG_ID, 100, NOW);

        const flushFiber = yield* Effect.forkChild(
          overlapFlusher.flushPendingUsage
        );

        yield* Deferred.await(flushEntered);

        yield* overlapFlusher.recordAcceptedSendsForOrg(ORG_ID, 120, NOW);

        const directOverlapFiber = yield* Effect.forkChild(
          overlapFlusher.recordAcceptedSendsForOrg(ORG_ID, 80, NOW)
        );

        yield* Fiber.join(directOverlapFiber);

        const cachedBeforeFlushDone = overlapFlusher.getCachedGuard(
          ORG_ID,
          Date.now()
        );

        assert.isDefined(cachedBeforeFlushDone);
        assert.strictEqual(cachedBeforeFlushDone?.combinedSentCount, 700);

        if (cachedBeforeFlushDone !== undefined) {
          assert.isFalse(
            overlapFlusher.isCachedEntryUnder75(
              cachedBeforeFlushDone,
              ORG_ID,
              DateTime.toDateUtc(NOW),
              0
            )
          );
        }

        yield* Deferred.succeed(releaseFlush, undefined);
        yield* Fiber.join(flushFiber);

        const cachedAfterFlushDone = overlapFlusher.getCachedGuard(
          ORG_ID,
          Date.now()
        );

        assert.isDefined(cachedAfterFlushDone);

        if (cachedAfterFlushDone !== undefined) {
          assert.isTrue(
            overlapFlusher.isCachedEntryUnder75(
              cachedAfterFlushDone,
              ORG_ID,
              DateTime.toDateUtc(NOW),
              0
            )
          );
        }

        yield* Scope.close(scope, Exit.void);
      })
  );

  it.effect(
    "clears chunk inFlightUsage only once on flush failure so overlapping direct-write delta remains intact",
    () =>
      Effect.gen(function* testFlushFailureSingleInFlightClear() {
        const account = makeAccountRow();
        const flushEntered = yield* Deferred.make<undefined>();
        const releaseFlush = yield* Deferred.make<undefined>();
        const directEntered = yield* Deferred.make<undefined>();
        const releaseDirect = yield* Deferred.make<undefined>();
        const captured = captureLogs();

        const db = yield* makeFakeDb((query) => {
          if (query.includes("jsonb_to_recordset")) {
            return Effect.gen(function* gatedFailingFlush() {
              yield* Deferred.succeed(flushEntered, undefined);
              yield* Deferred.await(releaseFlush);

              return yield* Effect.die(new Error("transient flush failure"));
            });
          }

          if (query.includes("with upserted as")) {
            return Effect.gen(function* gatedDirectUpsert() {
              yield* Deferred.succeed(directEntered, undefined);
              yield* Deferred.await(releaseDirect);

              return [
                {
                  alert80SentAt: null,
                  alert100SentAt: null,
                  otherSentCount: 0,
                  sentCount: 700,
                },
              ];
            });
          }

          return Effect.succeed([makeAccountSelectArrayRow(account)]);
        });

        const scope = yield* Scope.make();

        const flusher = yield* makeTestFlusher(db).pipe(Scope.provide(scope));

        seedUnder75Guard(flusher, account, 500);
        yield* flusher.recordAcceptedSendsForOrg(ORG_ID, 100, NOW);

        const flushFiber = yield* Effect.forkChild(
          flusher.flushPendingUsage.pipe(Effect.provide(captured.layer))
        );

        yield* Deferred.await(flushEntered);

        yield* flusher.recordAcceptedSendsForOrg(ORG_ID, 120, NOW);

        const directFiber = yield* Effect.forkChild(
          flusher.recordAcceptedSendsForOrg(ORG_ID, 80, NOW)
        );

        yield* Deferred.await(directEntered);

        yield* Deferred.succeed(releaseFlush, undefined);
        yield* Fiber.join(flushFiber);

        assert.isTrue(
          captured.logs.some((line) =>
            line.includes("Failed to flush coalesced billing_usage_periods")
          )
        );

        const cachedAfterFlushFail = flusher.getCachedGuard(ORG_ID, Date.now());
        assert.isDefined(cachedAfterFlushFail);

        if (cachedAfterFlushFail !== undefined) {
          assert.isFalse(
            flusher.isCachedEntryUnder75(
              cachedAfterFlushFail,
              ORG_ID,
              DateTime.toDateUtc(NOW),
              40
            )
          );
        }

        yield* Deferred.succeed(releaseDirect, undefined);
        yield* Fiber.join(directFiber);

        const cachedAfterDirectDone = flusher.getCachedGuard(
          ORG_ID,
          Date.now()
        );

        assert.isDefined(cachedAfterDirectDone);
        assert.strictEqual(cachedAfterDirectDone?.combinedSentCount, 700);

        if (cachedAfterDirectDone !== undefined) {
          assert.isFalse(
            flusher.isCachedEntryUnder75(
              cachedAfterDirectDone,
              ORG_ID,
              DateTime.toDateUtc(NOW),
              0
            )
          );
        }

        yield* Scope.close(scope, Exit.void);
      })
  );

  it.effect(
    "logs a structured warning when requeue drops buffered billing usage entries",
    () =>
      Effect.gen(function* testDroppedRequeueWarning() {
        const captured = captureLogs();

        yield* logDroppedRequeue({ droppedDelta: 0, droppedEntries: 0 }).pipe(
          Effect.provide(captured.layer)
        );
        assert.strictEqual(captured.logs.length, 0);

        yield* logDroppedRequeue({ droppedDelta: 420, droppedEntries: 3 }).pipe(
          Effect.provide(captured.layer)
        );
        assert.strictEqual(captured.logs.length, 1);
        assert.include(
          captured.logs[0] ?? "",
          "Dropped buffered billing_usage_periods updates"
        );
        assert.include(captured.logs[0] ?? "", "420");
        assert.include(captured.logs[0] ?? "", "3");
      })
  );

  it.effect(
    "claims Agency combined-pool alerts on the sentinel row independently of per-org alert timestamps",
    () =>
      Effect.gen(function* testAgencyCombinedSentinelIndependence() {
        const account = makeAccountRow({ plan: "agency" });
        const recordedParams: (readonly unknown[])[] = [];

        const db = yield* makeFakeDb((_query, params) => {
          recordedParams.push(params);

          return Effect.succeed([{ billing_account_id: ACCOUNT_ID }]);
        });

        const alerts = yield* makeBillingUsageAlerts({
          db,
          shared: makeUnusedShared(),
        });

        const claimed = yield* alerts.claimAgencyUsageAlert({
          account,
          alert80SentAt: new Date("2026-04-05T00:00:00.000Z"),
          alert100SentAt: new Date("2026-04-06T00:00:00.000Z"),
          combinedAllowance: 1000,
          combinedSentCount: 1000,
          nowDate: DateTime.toDateUtc(NOW),
          organizationId: ORG_ID,
          organizationName: "Acme Org",
          orgSentCount: 500,
          periodEnd: PERIOD_END,
          periodStart: PERIOD_START,
          perOrgAllowance: 500,
          plan: "agency",
        });

        assert.isTrue(Option.isSome(claimed));

        if (Option.isSome(claimed)) {
          assert.strictEqual(claimed.value.scope, "account");
          assert.strictEqual(claimed.value.threshold, 100);
          assert.isNull(claimed.value.organizationName);
        }

        const flattened = new Set(recordedParams.flat());
        assert.isTrue(flattened.has(AGENCY_COMBINED_ALERT_ORG_ID));
        assert.isFalse(flattened.has(ORG_ID));
      })
  );

  it.effect(
    "interrupts hung shutdown flush after USAGE_SHUTDOWN_FLUSH_TIMEOUT and requeues deltas without leaking inFlightUsage",
    () =>
      Effect.gen(function* testShutdownFlushTimeoutInterrupt() {
        const account = makeAccountRow();
        const captured = captureLogs();
        let flushStarted = false;
        let flushInterrupted = false;

        const db = yield* makeFakeDb((query) => {
          if (query.includes("jsonb_to_recordset")) {
            flushStarted = true;

            return Effect.never.pipe(
              Effect.onInterrupt(() =>
                Effect.sync(() => {
                  flushInterrupted = true;
                })
              )
            );
          }

          return Effect.succeed([makeAccountSelectArrayRow(account)]);
        });

        const scope = yield* Scope.make();

        const flusher = yield* makeBillingUsageFlusher({
          coalesceUsage: true,
          db,
          flushInterval: Duration.hours(1),
          guardCacheTtlMs: 60_000,
          shared: makeUnusedShared(),
          usageAlerts: makeUnusedAlerts(),
        }).pipe(Scope.provide(scope));

        seedUnder75Guard(flusher, account, 500);
        yield* flusher.recordAcceptedSendsForOrg(ORG_ID, 100, NOW);

        const closeFiber = yield* Scope.close(scope, Exit.void).pipe(
          Effect.provide(captured.layer),
          Effect.forkChild
        );

        yield* Effect.yieldNow;
        assert.isTrue(flushStarted);

        yield* TestClock.adjust(Duration.seconds(6));
        yield* Fiber.join(closeFiber);

        assert.isTrue(flushInterrupted);
        assert.isTrue(
          captured.logs.some((line) =>
            line.includes(
              "Timed out flushing coalesced billing_usage_periods updates during shutdown"
            )
          )
        );

        const cached = flusher.getCachedGuard(
          ORG_ID,
          yield* Clock.currentTimeMillis
        );

        assert.isDefined(cached);

        if (cached !== undefined) {
          assert.isTrue(
            flusher.isCachedEntryUnder75(
              cached,
              ORG_ID,
              DateTime.toDateUtc(NOW),
              149
            )
          );
          assert.isFalse(
            flusher.isCachedEntryUnder75(
              cached,
              ORG_ID,
              DateTime.toDateUtc(NOW),
              150
            )
          );
        }
      })
  );

  it.effect(
    "does not fold prior-period buffered deltas into the new period on billing-period rollover",
    () =>
      Effect.gen(function* testPeriodRolloverIsolation() {
        const scope = yield* Scope.make();
        const account = makeAccountRow({ firstSendAt: PERIOD_START });

        const recordedQueries: { params: readonly unknown[]; sql: string }[] =
          [];

        const db = yield* makeFakeDb((query, params) => {
          recordedQueries.push({ params, sql: query });

          if (query.includes("insert into billing_usage_periods")) {
            return Effect.succeed([
              {
                alert100SentAt: null,
                alert80SentAt: null,
                billingAccountId: ACCOUNT_ID,
                organizationId: ORG_ID,
                otherSentCount: "0",
                periodStart: PERIOD_END,
                sentCount: "1",
              },
            ]);
          }

          return Effect.succeed([makeAccountSelectArrayRow(account)]);
        });

        const flusher = yield* makeBillingUsageFlusher({
          coalesceUsage: true,
          db,
          flushInterval: Duration.seconds(60),
          guardCacheTtlMs: 20_000,
          shared: makeUnusedShared(),
          usageAlerts: makeUnusedAlerts(),
        }).pipe(Scope.provide(scope));

        seedUnder75Guard(flusher, account, 10, { hasOrgSentCount: false });

        yield* flusher.recordAcceptedSendsForOrg(ORG_ID, 7, NOW);

        const nextPeriodNow = DateTime.makeUnsafe("2026-05-01T00:00:05.000Z");
        yield* flusher.recordAcceptedSendsForOrg(ORG_ID, 1, nextPeriodNow);

        const directUpsert = recordedQueries.find(
          (entry) =>
            entry.sql.includes("insert into billing_usage_periods") &&
            entry.params.some(
              (param) =>
                param instanceof Date &&
                param.toISOString() === PERIOD_END.toISOString()
            )
        );

        assert.isDefined(directUpsert);
        assert.isTrue(directUpsert?.params.includes(1));
        assert.isFalse(directUpsert?.params.includes(8));
        assert.isUndefined(flusher.getCachedGuard(ORG_ID, Date.now()));

        recordedQueries.length = 0;
        yield* flusher.flushPendingUsage;

        const batchFlush = recordedQueries.find((entry) =>
          entry.sql.includes("with batch as (")
        );

        assert.isDefined(batchFlush);
        assert.include(batchFlush?.sql ?? "", "from upserted u2");
        assert.include(batchFlush?.sql ?? "", "not exists");

        const batchPayload: unknown = JSON.parse(String(batchFlush?.params[0]));
        assert.isTrue(Array.isArray(batchPayload));
        assert.deepStrictEqual(batchPayload, [
          {
            billing_account_id: ACCOUNT_ID,
            delta: 7,
            organization_id: ORG_ID,
            period_end: PERIOD_END.toISOString(),
            period_start: PERIOD_START.toISOString(),
          },
        ]);

        yield* Scope.close(scope, Exit.void);
      })
  );

  it.effect(
    "preserves monotonic guardCache counts and firstSendRecorded when a stale loadUsageGuardSnapshot resolves after a newer send",
    () =>
      Effect.gen(function* testMonotonicGuardSnapshotMerge() {
        const account = makeAccountRow({ firstSendAt: null });
        const sumEntered = yield* Deferred.make<undefined>();
        const releaseSum = yield* Deferred.make<undefined>();

        const db = yield* makeFakeDb(() =>
          Effect.succeed([makeAccountSelectArrayRow(account, { hard: 1000 })])
        );

        const scope = yield* Scope.make();

        const flusher = yield* makeTestFlusher(db, {
          sumSentCountForAccountPeriod: () =>
            Deferred.succeed(sumEntered, undefined).pipe(
              Effect.andThen(Deferred.await(releaseSum)),
              Effect.as(500)
            ),
        }).pipe(Scope.provide(scope));

        const snapshotFiber = yield* Effect.forkChild(
          flusher.loadUsageGuardSnapshot(ORG_ID, NOW)
        );

        yield* Deferred.await(sumEntered);
        seedUnder75Guard(flusher, account, 800);

        yield* Deferred.succeed(releaseSum, undefined);
        const snapshot = yield* Fiber.join(snapshotFiber);

        assert.strictEqual(snapshot.combinedSentCount, 800);
        assert.strictEqual(snapshot.orgSentCount, 800);
        assert.isTrue(snapshot.firstSendRecorded);

        const cached = flusher.getCachedGuard(
          ORG_ID,
          yield* Clock.currentTimeMillis
        );

        assert.strictEqual(cached?.combinedSentCount, 800);
        assert.strictEqual(cached?.orgSentCount, 800);
        assert.isTrue(cached?.firstSendRecorded);

        yield* Scope.close(scope, Exit.void);
      })
  );

  it.effect(
    "wraps direct first_send_at update and upsert in one transaction and requeues full totalDelta on failure",
    () =>
      Effect.gen(function* testDirectAtomicFirstSendAndFullRequeue() {
        const account = makeAccountRow({ firstSendAt: null });
        let txDepth = 0;
        let txCalls = 0;
        let firstSendTxDepth = -1;
        let upsertTxDepth = -1;
        let failUpsert = true;
        const flushedPayloads: unknown[] = [];

        const db = yield* makeFakeDb(
          (query, params) => {
            if (query.includes("jsonb_to_recordset")) {
              flushedPayloads.push(JSON.parse(String(params[0])));

              return Effect.succeed([]);
            }

            if (query.includes("update billing_accounts")) {
              firstSendTxDepth = txDepth;

              return Effect.succeed([]);
            }

            if (query.includes("with upserted as")) {
              upsertTxDepth = txDepth;

              if (failUpsert) {
                return Effect.die(new Error("direct upsert failed"));
              }

              return Effect.succeed([
                {
                  alert80SentAt: null,
                  alert100SentAt: null,
                  otherSentCount: 0,
                  sentCount: 200,
                },
              ]);
            }

            return Effect.succeed([makeAccountSelectArrayRow(account)]);
          },
          {
            onTransaction: (effect) =>
              Effect.acquireUseRelease(
                Effect.sync(() => {
                  txCalls += 1;
                  txDepth += 1;
                }),
                () => effect,
                () =>
                  Effect.sync(() => {
                    txDepth -= 1;
                  })
              ),
          }
        );

        const scope = yield* Scope.make();

        const flusher = yield* makeTestFlusher(db).pipe(Scope.provide(scope));

        seedUnder75Guard(flusher, account, 600);
        yield* flusher.recordAcceptedSendsForOrg(ORG_ID, 100, NOW);

        const pendingFailExit = yield* flusher
          .recordAcceptedSendsForOrg(ORG_ID, 100, NOW)
          .pipe(Effect.exit);

        assert.isTrue(Exit.isFailure(pendingFailExit));
        assert.strictEqual(txCalls, 1);
        assert.strictEqual(firstSendTxDepth, 1);
        assert.strictEqual(upsertTxDepth, 1);

        yield* flusher.flushPendingUsage;
        assert.deepStrictEqual(flushedPayloads, [
          [
            {
              billing_account_id: ACCOUNT_ID,
              delta: 200,
              organization_id: ORG_ID,
              period_end: PERIOD_END.toISOString(),
              period_start: PERIOD_START.toISOString(),
            },
          ],
        ]);

        flushedPayloads.length = 0;

        seedUnder75Guard(flusher, account, 0, {
          firstSendRecorded: false,
          hasOrgSentCount: false,
        });

        const noPendingFailExit = yield* flusher
          .recordAcceptedSendsForOrg(ORG_ID, 50, NOW)
          .pipe(Effect.exit);

        assert.isTrue(Exit.isFailure(noPendingFailExit));
        assert.strictEqual(txCalls, 2);

        failUpsert = false;
        yield* flusher.flushPendingUsage;
        assert.deepStrictEqual(flushedPayloads, [
          [
            {
              billing_account_id: ACCOUNT_ID,
              delta: 50,
              organization_id: ORG_ID,
              period_end: PERIOD_END.toISOString(),
              period_start: PERIOD_START.toISOString(),
            },
          ],
        ]);

        yield* Scope.close(scope, Exit.void);
      })
  );

  it.effect(
    "does not contaminate orgSentCount with sibling combined usage when a quota is later added to an org",
    () =>
      Effect.scoped(
        Effect.gen(function* testNoCrossOrgSentCountContamination() {
          const account = makeAccountRow({ betaMonthlyLimit: 10_000_000 });
          let hardQuota: number | null = null;

          const db = yield* makeFakeDb(() =>
            Effect.succeed([
              makeAccountSelectArrayRow(account, {
                hard: hardQuota,
                soft: null,
              }),
            ])
          );

          const flusher = yield* makeTestFlusher(db, {
            orgPeriodUsageRow: () =>
              Effect.succeed({
                alert100SentAt: null,
                alert80SentAt: null,
                orgSoftQuotaAlertSentAt: null,
                sentCount: 0,
              }),
            sumSentCountForAccountPeriod: () => Effect.succeed(4_000_000),
          });

          const before = yield* flusher.loadUsageGuardSnapshot(ORG_ID, NOW);
          assert.deepStrictEqual(
            [
              before.hasOrgSentCount,
              before.orgSentCount,
              before.combinedSentCount,
            ],
            [false, 0, 4_000_000]
          );

          hardQuota = 500_000;
          const after = yield* flusher.loadUsageGuardSnapshot(ORG_ID, NOW);
          assert.deepStrictEqual(
            [
              after.hasOrgSentCount,
              after.orgSentCount,
              after.combinedSentCount,
            ],
            [true, 0, 4_000_000]
          );
          assert.isTrue(
            flusher.isCachedEntryUnder75(
              after,
              ORG_ID,
              DateTime.toDateUtc(NOW),
              0
            )
          );
        })
      )
  );

  it.effect(
    "does not resurrect orgSoftQuotaAlertSent from an unexpired cache entry after raising monthlySoftSendQuota",
    () =>
      Effect.scoped(
        Effect.gen(function* testRaisedSoftQuotaDoesNotResurrectAlert() {
          const account = makeAccountRow({ betaMonthlyLimit: 1_000_000 });
          let softQuota = 40_000;
          let alertSentAt: Date | null = DateTime.toDateUtc(NOW);

          const db = yield* makeFakeDb(() =>
            Effect.succeed([
              makeAccountSelectArrayRow(account, {
                hard: null,
                soft: softQuota,
              }),
            ])
          );

          const flusher = yield* makeTestFlusher(db, {
            orgPeriodUsageRow: () =>
              Effect.succeed({
                alert100SentAt: null,
                alert80SentAt: null,
                orgSoftQuotaAlertSentAt: alertSentAt,
                sentCount: 40_000,
              }),
            sumSentCountForAccountPeriod: () => Effect.succeed(40_000),
          });

          assert.isTrue(
            (yield* flusher.loadUsageGuardSnapshot(ORG_ID, NOW))
              .orgSoftQuotaAlertSent
          );

          alertSentAt = null;
          assert.isTrue(
            (yield* flusher.loadUsageGuardSnapshot(ORG_ID, NOW))
              .orgSoftQuotaAlertSent
          );

          softQuota = 60_000;
          const raised = yield* flusher.loadUsageGuardSnapshot(ORG_ID, NOW);
          assert.strictEqual(raised.monthlySoftSendQuota, 60_000);
          assert.isFalse(raised.orgSoftQuotaAlertSent);
        })
      )
  );
});
