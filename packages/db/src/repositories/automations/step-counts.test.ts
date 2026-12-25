import { PgClient } from "@effect/sql-pg";
import { assert, describe, it } from "@effect/vitest";
import {
  AutomationIdSchema,
  OrganizationIdSchema,
  StepIdSchema,
} from "@repo/domain";
import * as PgDrizzle from "drizzle-orm/effect-postgres";
import { Duration, Effect, Exit, Fiber, Scope, Stream } from "effect";
import { Reactivity } from "effect/reactivity";
import { SqlClient, Statement } from "effect/sql";
import type { SqlConnection } from "effect/sql";
import { TestClock } from "effect/testing";

import { makeStepCountManager } from "./step-counts.ts";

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
});
