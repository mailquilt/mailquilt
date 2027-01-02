import { PgClient } from "@effect/sql-pg";
import { assert, describe, it } from "@effect/vitest";
import {
  asMemberOf,
  asSignedIn,
  Organizations,
  RateLimiterMemoryLive,
  Sessions,
} from "@repo/core";
import {
  BillingAccountIdSchema,
  OrganizationIdSchema,
  UserIdSchema,
} from "@repo/domain";
import * as PgDrizzle from "drizzle-orm/effect-postgres";
import {
  Clock,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Option,
  Scope,
  Stream,
} from "effect";
import { SecureRandom } from "effect/crypto";
import { Reactivity } from "effect/reactivity";
import { SqlClient, Statement } from "effect/sql";
import type { SqlConnection, SqlError } from "effect/sql";
import { TestClock } from "effect/testing";

import { makeBillingAccountMethods } from "./account-methods.ts";
import { AGENCY_COMBINED_ALERT_ORG_ID } from "./shared.ts";
import type { BillingSharedQueries, RawBillingAccountRow } from "./shared.ts";
import { makeBillingUsageAlerts } from "./usage-alerts.ts";
import type { BillingUsageAlerts } from "./usage-alerts.ts";
import { logDroppedRequeue, makeBillingUsageFlusher } from "./usage-flusher.ts";
import type { CachedBillingGuard } from "./usage-flusher.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn05a");

const ACCOUNT_ID = BillingAccountIdSchema.make(
  "bac_01h455vb4pex5vsknk084sn05a"
);

const OWNER_USER_ID = UserIdSchema.make("usr_owner_1");
const PERIOD_START = new Date("2026-04-01T00:00:00.000Z");
const PERIOD_END = new Date("2026-05-01T00:00:00.000Z");
const NOW = DateTime.makeUnsafe("2026-04-10T12:00:00.000Z");

const toRowValues = (rows: readonly unknown[]) =>
  rows.map((row) => (Array.isArray(row) ? row : [row]));

const makeOrgPeriodRow = (
  sentCount: number,
  orgSoftQuotaAlertSentAt: Date | null = null
) => ({
  alert100SentAt: null,
  alert80SentAt: null,
  orgSoftQuotaAlertSentAt,
  sentCount,
});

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

const makeDirectRow = (sentCount: number) => ({
  alert80SentAt: null,
  alert100SentAt: null,
  orgSoftQuotaAlertSentAt: null,
  otherSentCount: 0,
  sentCount,
});

const makeBatchItem = (delta: number) => ({
  billing_account_id: ACCOUNT_ID,
  delta,
  organization_id: ORG_ID,
  period_end: PERIOD_END.toISOString(),
  period_start: PERIOD_START.toISOString(),
});

const makeAccountSelectArrayRow = (
  a: RawBillingAccountRow,
  q?: { readonly hard?: number | null; readonly soft?: number | null }
) => [
  a.id,
  a.ownerUserId,
  a.provider,
  a.providerCustomerId,
  a.providerSubscriptionId,
  a.plan,
  a.billingInterval,
  a.status,
  a.extraBurstBlocks,
  a.extraOrganizations,
  a.extraVolumeBlocks,
  a.betaMonthlyLimit,
  a.trialEndsAt,
  a.trialExtendedAt,
  a.firstSendAt,
  a.graceEndsAt,
  a.readOnlySince,
  a.deleteAfter,
  a.readOnlyLastReminderDay,
  a.highVolumeVerificationRequestedAt,
  a.highVolumeVerifiedAt,
  a.lastWebhookOccurredAt,
  a.createdAt,
  a.updatedAt,
  q?.hard ?? null,
  q?.soft ?? null,
  "Acme Org",
];

const captureLogs = () => {
  const logs: string[] = [];

  const logger = Logger.make((options) => {
    logs.push(Logger.formatJson.log(options));
  });

  return { layer: Logger.layer([logger]), logs };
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
    execute: handler,
    executeRaw: (q, p) => handler(q, p).pipe(Effect.map((rows) => ({ rows }))),
    executeStream: () => Stream.empty,
    executeUnprepared: handler,
    executeValues: (q, p) => handler(q, p).pipe(Effect.map(toRowValues)),
    executeValuesUnprepared: (q, p) =>
      handler(q, p).pipe(Effect.map(toRowValues)),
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

    const unused = Effect.die(new Error("unused"));

    const pgClient: PgClient.PgClient & SqlClient.SqlClient = Object.assign(
      baseClient,
      {
        config: {},
        json: () => baseClient.literal("null"),
        listen: () => unused,
        notify: () => unused,
        poolStats: Effect.succeed({
          acquiring: 0,
          idle: 0,
          max: 1,
          min: 1,
          pending: 0,
          used: 1,
        }),
        queryTextValues: () => unused,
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
  usageAlerts?: Partial<BillingUsageAlerts>,
  options?: {
    readonly flushInterval?: Duration.Duration;
    readonly guardCacheTtlMs?: number;
    readonly onInvalidateAccount?: (billingAccountId: string) => void;
  }
) =>
  makeBillingUsageFlusher({
    coalesceUsage: true,
    db,
    flushInterval: options?.flushInterval ?? Duration.minutes(10),
    guardCacheTtlMs: options?.guardCacheTtlMs ?? 60_000,
    onInvalidateAccount: options?.onInvalidateAccount,
    shared: makeUnusedShared(shared),
    usageAlerts: makeUnusedAlerts(usageAlerts),
  });

const assertCachedUnder75 = (
  flusher: Effect.Success<ReturnType<typeof makeBillingUsageFlusher>>,
  delta: number,
  expected: boolean,
  nowMs = Date.now()
) => {
  const cached = flusher.getCachedGuard(ORG_ID, nowMs);
  assert.isDefined(cached);

  if (cached !== undefined) {
    assert.strictEqual(
      flusher.isCachedEntryUnder75(
        cached,
        ORG_ID,
        DateTime.toDateUtc(NOW),
        delta
      ),
      expected
    );
  }

  return cached;
};

const assertFailIncludes = (
  exit: Exit.Exit<unknown, unknown>,
  substring: string
) => {
  assert.isTrue(Exit.isFailure(exit));

  if (Exit.isFailure(exit)) {
    assert.include(String(exit.cause), substring);
  }
};

const OWNER_AUTH = Layer.mergeAll(
  RateLimiterMemoryLive,
  Layer.mock(Organizations, {}),
  Layer.mock(Sessions, {
    currentUser: Effect.succeed(
      Option.some({
        email: "owner@example.com",
        id: OWNER_USER_ID,
        ipAddress: Option.none(),
        organizationAccess: {
          billingReadOnly: false,
          organizationId: ORG_ID,
          role: "owner" as const,
          suspended: false,
        },
        signedInAt: NOW,
      })
    ),
  })
);

const runInOrg = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    asMemberOf(ORG_ID, "owner"),
    asSignedIn(),
    Effect.provide(OWNER_AUTH)
  );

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

            return Effect.succeed([makeDirectRow(800)]);
          }

          return Effect.succeed([makeAccountSelectArrayRow(account)]);
        });

        const flusher = yield* makeTestFlusher(db, undefined, {
          claimAccountScopeAlert: () =>
            failNextAlert
              ? Effect.die(new Error("alert claim tx failed"))
              : Effect.succeed(Option.none()),
        });

        seedUnder75Guard(flusher, account, 600);
        yield* flusher.recordAcceptedSendsForOrg(ORG_ID, 100, NOW);
        assert.strictEqual(upsertCalls, 0);

        failNextUpsert = true;

        const failedUpsertExit = yield* flusher
          .recordAcceptedSendsForOrg(ORG_ID, 100, NOW)
          .pipe(Effect.exit);

        assertFailIncludes(failedUpsertExit, "transient upsert error");
        assert.strictEqual(upsertCalls, 1);
        assertCachedUnder75(flusher, 50, false);

        failNextUpsert = false;
        failNextAlert = true;
        flushCalls = 0;

        const failedAlertExit = yield* flusher
          .recordAcceptedSendsForOrg(ORG_ID, 100, NOW)
          .pipe(Effect.exit);

        assertFailIncludes(failedAlertExit, "alert claim tx failed");
        assert.strictEqual(upsertCalls, 2);

        yield* flusher.flushPendingUsage;
        assert.strictEqual(flushCalls, 0);
      }).pipe(Effect.scoped)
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

              return [makeDirectRow(800)];
            });
          }

          return Effect.succeed([makeAccountSelectArrayRow(account)]);
        });

        let enteredAlert = false;

        const flusher = yield* makeTestFlusher(db, undefined, {
          claimAccountScopeAlert: () => {
            enteredAlert = true;

            return Effect.succeed(Option.none());
          },
        });

        seedUnder75Guard(flusher, account, 500);
        yield* flusher.recordAcceptedSendsForOrg(ORG_ID, 200, NOW);

        const directFiber = yield* Effect.forkChild(
          flusher.recordAcceptedSendsForOrg(ORG_ID, 100, NOW)
        );

        yield* Deferred.await(upsertEntered);
        assertCachedUnder75(flusher, 50, false);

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
                  ...makeDirectRow(600),
                  billingAccountId: ACCOUNT_ID,
                  organizationId: ORG_ID,
                  periodStart: PERIOD_START,
                },
              ];
            });
          }

          if (query.includes("with upserted as")) {
            return Effect.succeed([makeDirectRow(700)]);
          }

          return Effect.succeed([makeAccountSelectArrayRow(account)]);
        });

        const overlapFlusher = yield* makeTestFlusher(overlapDb);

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

        const cachedBeforeFlushDone = assertCachedUnder75(
          overlapFlusher,
          0,
          false
        );

        assert.strictEqual(cachedBeforeFlushDone?.combinedSentCount, 700);

        yield* Deferred.succeed(releaseFlush, undefined);
        yield* Fiber.join(flushFiber);
        assertCachedUnder75(overlapFlusher, 0, true);
      }).pipe(Effect.scoped)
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

              return [makeDirectRow(700)];
            });
          }

          return Effect.succeed([makeAccountSelectArrayRow(account)]);
        });

        const flusher = yield* makeTestFlusher(db);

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

        assertCachedUnder75(flusher, 40, false);

        yield* Deferred.succeed(releaseDirect, undefined);
        yield* Fiber.join(directFiber);

        const cachedAfterDirectDone = assertCachedUnder75(flusher, 0, false);
        assert.strictEqual(cachedAfterDirectDone?.combinedSentCount, 700);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "logs a structured warning when requeue drops buffered billing usage entries",
    () =>
      Effect.gen(function* testDroppedRequeueWarning() {
        const { layer, logs } = captureLogs();

        yield* logDroppedRequeue({ droppedDelta: 0, droppedEntries: 0 }).pipe(
          Effect.provide(layer)
        );
        assert.strictEqual(logs.length, 0);

        yield* logDroppedRequeue({ droppedDelta: 420, droppedEntries: 3 }).pipe(
          Effect.provide(layer)
        );
        assert.strictEqual(logs.length, 1);
        assert.include(logs[0] ?? "", "Dropped buffered billing_usage_periods");
        assert.include(logs[0] ?? "", "420");
        assert.include(logs[0] ?? "", "3");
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

        const flusher = yield* makeTestFlusher(db, undefined, undefined, {
          flushInterval: Duration.hours(1),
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

        const nowMs = yield* Clock.currentTimeMillis;
        assertCachedUnder75(flusher, 149, true, nowMs);
        assertCachedUnder75(flusher, 150, false, nowMs);
      })
  );

  it.effect(
    "does not fold prior-period buffered deltas into the new period on billing-period rollover",
    () =>
      Effect.gen(function* testPeriodRolloverIsolation() {
        const account = makeAccountRow({ firstSendAt: PERIOD_START });

        const recordedQueries: { params: readonly unknown[]; sql: string }[] =
          [];

        const db = yield* makeFakeDb((query, params) => {
          recordedQueries.push({ params, sql: query });

          if (query.includes("insert into billing_usage_periods")) {
            return Effect.succeed([
              {
                ...makeDirectRow(1),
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

        const flusher = yield* makeTestFlusher(db, undefined, undefined, {
          flushInterval: Duration.seconds(60),
          guardCacheTtlMs: 20_000,
        });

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
        assert.deepStrictEqual(batchPayload, [makeBatchItem(7)]);
      }).pipe(Effect.scoped)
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

        const flusher = yield* makeTestFlusher(db, {
          sumSentCountForAccountPeriod: () =>
            Deferred.succeed(sumEntered, undefined).pipe(
              Effect.andThen(Deferred.await(releaseSum)),
              Effect.as(500)
            ),
        });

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
      }).pipe(Effect.scoped)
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

              return Effect.succeed([makeDirectRow(200)]);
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

        const flusher = yield* makeTestFlusher(db);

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
        assert.deepStrictEqual(flushedPayloads, [[makeBatchItem(200)]]);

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
        assert.deepStrictEqual(flushedPayloads, [[makeBatchItem(50)]]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "does not contaminate orgSentCount with sibling combined usage when a quota is later added to an org",
    () =>
      Effect.gen(function* testNoCrossOrgSentCountContamination() {
        const account = makeAccountRow({ betaMonthlyLimit: 10_000_000 });
        let hardQuota: number | null = null;

        const db = yield* makeFakeDb(() =>
          Effect.succeed([
            makeAccountSelectArrayRow(account, { hard: hardQuota, soft: null }),
          ])
        );

        const flusher = yield* makeTestFlusher(db, {
          orgPeriodUsageRow: () => Effect.succeed(makeOrgPeriodRow(0)),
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
          [after.hasOrgSentCount, after.orgSentCount, after.combinedSentCount],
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
      }).pipe(Effect.scoped)
  );

  it.effect(
    "does not resurrect orgSoftQuotaAlertSent from an unexpired cache entry after raising monthlySoftSendQuota",
    () =>
      Effect.gen(function* testRaisedSoftQuotaDoesNotResurrectAlert() {
        const account = makeAccountRow({ betaMonthlyLimit: 1_000_000 });
        let softQuota = 40_000;
        let alertSentAt: Date | null = DateTime.toDateUtc(NOW);

        const db = yield* makeFakeDb(() =>
          Effect.succeed([
            makeAccountSelectArrayRow(account, { hard: null, soft: softQuota }),
          ])
        );

        const flusher = yield* makeTestFlusher(db, {
          orgPeriodUsageRow: () =>
            Effect.succeed(makeOrgPeriodRow(40_000, alertSentAt)),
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
      }).pipe(Effect.scoped)
  );

  it.effect(
    "bypasses coalescing and broadcasts invalidateAccountCache for hard-capped orgs, 75%/100% crossings, and live flush limits/quotas (F2-3, S22-1, F2-6)",
    () =>
      Effect.gen(function* testInvalidationAndLiveFlushLimits() {
        const account = makeAccountRow({ betaMonthlyLimit: 1000 });
        const invalidated: string[] = [];
        const claimedPlanAlerts: number[] = [];
        const claimedSoftAlerts: [number | null, number][] = [];
        let hardQuota: number | null = 500;
        let returnedSent = 100;

        const db = yield* makeFakeDb((query) => {
          if (query.includes("with upserted as")) {
            return Effect.succeed([makeDirectRow(returnedSent)]);
          }

          if (query.includes("jsonb_to_recordset")) {
            return Effect.succeed([
              {
                ...makeDirectRow(850),
                billingAccountId: ACCOUNT_ID,
                liveBetaMonthlyLimit: 5000,
                liveExtraBurstBlocks: 0,
                liveExtraVolumeBlocks: 0,
                liveMonthlyHardSendQuota: "900",
                liveMonthlySoftSendQuota: "700",
                liveOrganizationId: ORG_ID,
                liveOrganizationName: "Renamed Acme",
                liveOwnerUserId: OWNER_USER_ID,
                livePlan: "pro",
                liveStatus: "beta",
                organizationId: ORG_ID,
                periodStart: PERIOD_START,
              },
            ]);
          }

          return Effect.succeed([
            makeAccountSelectArrayRow(account, { hard: hardQuota }),
          ]);
        });

        const flusher = yield* makeTestFlusher(
          db,
          undefined,
          {
            claimAccountScopeAlert: (input) => {
              claimedPlanAlerts.push(input.threshold);

              return Effect.succeed(Option.none());
            },
            claimOrganizationSoftQuotaAlert: (input) => {
              claimedSoftAlerts.push([
                input.hardSendQuota,
                input.softSendQuota,
              ]);

              return Effect.succeed(Option.none());
            },
          },
          {
            onInvalidateAccount: (id) => {
              invalidated.push(id);
            },
          }
        );

        seedUnder75Guard(flusher, account, 50, { monthlyHardSendQuota: 500 });
        yield* flusher.recordAcceptedSendsForOrg(ORG_ID, 50, NOW);
        assert.deepStrictEqual(invalidated, [ACCOUNT_ID]);

        invalidated.length = 0;
        hardQuota = null;
        returnedSent = 760;
        seedUnder75Guard(flusher, account, 700, { monthlyHardSendQuota: null });
        yield* flusher.recordAcceptedSendsForOrg(ORG_ID, 60, NOW);
        assert.deepStrictEqual(invalidated, [ACCOUNT_ID]);

        invalidated.length = 0;
        seedUnder75Guard(flusher, account, 500, {
          monthlyHardSendQuota: null,
          monthlySoftSendQuota: null,
        });
        yield* flusher.recordAcceptedSendsForOrg(ORG_ID, 200, NOW);
        yield* flusher.flushPendingUsage;

        assert.deepStrictEqual(claimedPlanAlerts, []);
        assert.deepStrictEqual(claimedSoftAlerts, [[900, 700]]);
        assert.deepStrictEqual(invalidated, [ACCOUNT_ID]);
      }).pipe(Effect.scoped)
  );

  it.effect(
    "bypasses local guardCache in checkSendVolume for active monthlyHardSendQuota or threshold-crossing intendedCount and constrains extendTrial/requestHighVolumeVerification to verified owner (F2-3, F2-5)",
    () =>
      Effect.gen(function* testCheckSendVolumeAndOwnershipGuards() {
        const account = makeAccountRow({ betaMonthlyLimit: 1000 });
        let liveSent = 500;
        let hardQuota: number | null = 500;
        let hvUpdateSql = "";

        const db = yield* makeFakeDb((query) => {
          if (query.includes("update billing_accounts")) {
            hvUpdateSql = query;

            return Effect.succeed([]);
          }

          if (
            query.includes("for update") ||
            query.includes("for no key update")
          ) {
            return Effect.succeed([]);
          }

          return Effect.succeed([
            makeAccountSelectArrayRow(account, { hard: hardQuota }),
          ]);
        });

        const shared = makeUnusedShared({
          orgPeriodUsageRow: () => Effect.succeed(makeOrgPeriodRow(liveSent)),
          sumSentCountForAccountPeriod: () => Effect.succeed(liveSent),
        });

        const flusher = yield* makeTestFlusher(db, shared);

        const methods = yield* makeBillingAccountMethods({
          coalesceUsage: true,
          db,
          guardCacheTtlMs: 60_000,
          shared,
          usageFlusher: flusher,
        }).pipe(Effect.provide(SecureRandom.layerWebCrypto));

        seedUnder75Guard(flusher, account, 100, { monthlyHardSendQuota: 500 });

        assert.isTrue(
          Exit.isFailure(
            yield* runInOrg(
              methods.checkSendVolume("soft_buffer", NOW, OWNER_USER_ID)
            ).pipe(Effect.exit)
          )
        );

        hardQuota = null;
        liveSent = 960;
        seedUnder75Guard(flusher, account, 500, { monthlyHardSendQuota: null });

        assert.isTrue(
          Exit.isFailure(
            yield* runInOrg(
              methods.checkSendVolume("campaign", NOW, OWNER_USER_ID, 300)
            ).pipe(Effect.exit)
          )
        );

        const verifyInput = {
          billingAccountId: ACCOUNT_ID,
          now: NOW,
          ownerUserId: OWNER_USER_ID,
        };

        assert.isFalse(
          yield* runInOrg(methods.requestHighVolumeVerification(verifyInput))
        );
        assert.include(hvUpdateSql, "owner_user_id");
        assert.include(hvUpdateSql, "billing_account_id");
        assert.isTrue(
          Option.isNone(yield* runInOrg(methods.extendTrial(verifyInput)))
        );
      }).pipe(Effect.scoped)
  );
});
