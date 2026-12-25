import { PgClient } from "@effect/sql-pg";
import { assert, describe, it } from "@effect/vitest";
import {
  AutomationIdSchema,
  OrganizationIdSchema,
  StepIdSchema,
} from "@repo/domain";
import * as PgDrizzle from "drizzle-orm/effect-postgres";
import { Cause, Duration, Effect, Exit, Fiber, Scope, Stream } from "effect";
import { Reactivity } from "effect/reactivity";
import { SqlClient, Statement } from "effect/sql";
import type { SqlConnection } from "effect/sql";
import { TestClock } from "effect/testing";

import { makeStepCountManager, stepCountKeyOf } from "./step-counts.ts";

const makeHangingDb = (onTransaction: () => void) => {
  const connection: SqlConnection.Connection = {
    execute: () => Effect.succeed([]),
    executeRaw: () => Effect.succeed([]),
    executeStream: () => Stream.empty,
    executeUnprepared: () => Effect.succeed([]),
    executeValues: () => Effect.succeed([]),
    executeValuesUnprepared: () => Effect.succeed([]),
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
        withTransaction: () =>
          Effect.sync(onTransaction).pipe(Effect.andThen(Effect.never)),
      }
    );

    return yield* PgDrizzle.makeWithDefaults().pipe(
      Effect.provideService(PgClient.PgClient, pgClient)
    );
  });
};

const makeScriptedDb = (
  onTransaction: (callIndex: number) => Effect.Effect<void>
) => {
  let callIndex = 0;

  const connection: SqlConnection.Connection = {
    execute: () => Effect.succeed([]),
    executeRaw: () => Effect.succeed([]),
    executeStream: () => Stream.empty,
    executeUnprepared: () => Effect.succeed([]),
    executeValues: () => Effect.succeed([]),
    executeValuesUnprepared: () => Effect.succeed([]),
  };

  const compiler = Statement.makeCompiler({
    dialect: "pg",
    onCustom: () => ["", []],
    onIdentifier: (value) => value,
    onRecordUpdate: () => ["", []],
    placeholder: (index) => `$${index}`,
  });

  return Effect.gen(function* buildScriptedDb() {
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
        withTransaction: () => {
          const current = callIndex;
          callIndex += 1;

          return onTransaction(current);
        },
      }
    );

    return yield* PgDrizzle.makeWithDefaults().pipe(
      Effect.provideService(PgClient.PgClient, pgClient)
    );
  });
};

const enqueueStepBatch = (
  manager: Effect.Success<ReturnType<typeof makeStepCountManager>>,
  count: number
) =>
  manager.withCommittedStepCounts((deltas) =>
    Effect.forEach(
      Array.from({ length: count }, (_, index) => index),
      (index) =>
        manager.applyStepCountDelta(
          {
            automationId: AutomationIdSchema.make(
              "aut_01h455vb4pex5vsknk084sn02q"
            ),
            enteredDelta: 1,
            organizationId: OrganizationIdSchema.make(
              "org_01h455vb4pex5vsknk084sn02q"
            ),
            stepId: StepIdSchema.make(`stp_${String(index).padStart(26, "0")}`),
            versionId: "ver_01h455vb4pex5vsknk084sn02q",
          },
          deltas
        ),
      { discard: true }
    )
  );

describe(makeStepCountManager, () => {
  it.effect(
    "interrupts hung flush transactions after STEP_COUNT_SHUTDOWN_FLUSH_TIMEOUT and requeues pending deltas",
    () =>
      Effect.gen(function* testShutdownInterrupt() {
        let transactionStarted = false;

        const hangingDb = yield* makeHangingDb(() => {
          transactionStarted = true;
        });

        const scope = yield* Scope.make();

        const manager = yield* makeStepCountManager(hangingDb, {
          coalesceStepCounts: true,
          flushInterval: Duration.hours(1),
        }).pipe(Effect.provideService(Scope.Scope, scope));

        yield* manager.withCommittedStepCounts((deltas) =>
          manager.applyStepCountDelta(
            {
              automationId: AutomationIdSchema.make(
                "aut_01h455vb4pex5vsknk084sn02q"
              ),
              enteredDelta: 1,
              organizationId: OrganizationIdSchema.make(
                "org_01h455vb4pex5vsknk084sn02q"
              ),
              stepId: StepIdSchema.make("stp_01h455vb4pex5vsknk084sn02q"),
              versionId: "ver_01h455vb4pex5vsknk084sn02q",
            },
            deltas
          )
        );

        assert.strictEqual(manager.pendingStepCounts.size, 1);

        const closeFiber = yield* Scope.close(scope, Exit.void).pipe(
          Effect.forkChild
        );

        yield* Effect.yieldNow;
        assert.isTrue(transactionStarted);

        yield* TestClock.adjust(Duration.seconds(6));
        yield* Fiber.join(closeFiber);

        assert.strictEqual(manager.pendingStepCounts.size, 1);
      })
  );

  it.effect(
    "requeues chunk 0 once and remaining chunks once on non-interrupt failure followed by interrupt between chunks",
    () =>
      Effect.gen(function* testFailThenInterruptBetweenChunks() {
        let allowDrain = false;

        const db = yield* makeScriptedDb((callIndex) => {
          if (allowDrain) {
            return Effect.void;
          }

          return callIndex === 0
            ? Effect.die(new Error("chunk 0 failure"))
            : Effect.interrupt;
        });

        const scope = yield* Scope.make();

        const manager = yield* makeStepCountManager(db, {
          coalesceStepCounts: true,
          flushInterval: Duration.hours(1),
        }).pipe(Effect.provideService(Scope.Scope, scope));

        yield* enqueueStepBatch(manager, 501);

        const exit = yield* manager.flushPendingStepCounts.pipe(Effect.exit);
        assert.isTrue(Exit.isFailure(exit));

        if (Exit.isFailure(exit)) {
          assert.isTrue(Cause.hasInterrupts(exit.cause));
        }

        assert.strictEqual(manager.pendingStepCounts.size, 501);

        for (const entry of manager.pendingStepCounts.values()) {
          assert.strictEqual(entry.entered, 1);
        }

        allowDrain = true;
        yield* Scope.close(scope, Exit.void);
      })
  );

  it.effect(
    "requeues once and preserves interrupt on mixed Die and Interrupt cause",
    () =>
      Effect.gen(function* testMixedDieAndInterrupt() {
        let allowDrain = false;

        const db = yield* makeScriptedDb(() =>
          allowDrain
            ? Effect.void
            : Effect.failCause(
                Cause.combine(
                  Cause.die(new Error("db failure during shutdown")),
                  Cause.interrupt(1)
                )
              )
        );

        const scope = yield* Scope.make();

        const manager = yield* makeStepCountManager(db, {
          coalesceStepCounts: true,
          flushInterval: Duration.hours(1),
        }).pipe(Effect.provideService(Scope.Scope, scope));

        yield* enqueueStepBatch(manager, 2);

        const exit = yield* manager.flushPendingStepCounts.pipe(Effect.exit);
        assert.isTrue(Exit.isFailure(exit));

        if (Exit.isFailure(exit)) {
          assert.isTrue(Cause.hasInterrupts(exit.cause));
        }

        const firstKey = stepCountKeyOf(
          "org_01h455vb4pex5vsknk084sn02q",
          "ver_01h455vb4pex5vsknk084sn02q",
          `stp_${String(0).padStart(26, "0")}`
        );

        assert.strictEqual(manager.pendingStepCounts.size, 2);
        assert.strictEqual(manager.pendingStepCounts.get(firstKey)?.entered, 1);

        allowDrain = true;
        yield* Scope.close(scope, Exit.void);
      })
  );
});
