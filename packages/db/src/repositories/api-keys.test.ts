import { PgClient } from "@effect/sql-pg";
import { assert, describe, it } from "@effect/vitest";
import { ApiKeys } from "@repo/core";
import { ApiKeyIdSchema } from "@repo/domain";
import * as PgDrizzle from "drizzle-orm/effect-postgres";
import {
  Context,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Scope,
  Stream,
} from "effect";
import { SecureRandom } from "effect/crypto";
import { Reactivity } from "effect/reactivity";
import { SqlClient, Statement } from "effect/sql";
import type { SqlConnection } from "effect/sql";
import { TestClock } from "effect/testing";

import { Database } from "../database.ts";
import { ApiKeysBatchedLive } from "./api-keys.ts";

const KEY_1 = ApiKeyIdSchema.make("key_01h455vb4pex5vsknk084sn01a");
const KEY_2 = ApiKeyIdSchema.make("key_01h455vb4pex5vsknk084sn02b");

const makeFakeDatabaseLayer = (
  onExecute: (
    query: string,
    params: readonly unknown[],
    callIndex: number
  ) => Effect.Effect<readonly unknown[]>
) => {
  let callIndex = 0;

  const connection: SqlConnection.Connection = {
    execute: (query, params) => {
      const current = callIndex;
      callIndex += 1;

      return onExecute(query, params, current);
    },
    executeRaw: (query, params) => {
      const current = callIndex;
      callIndex += 1;

      return onExecute(query, params, current).pipe(
        Effect.map((rows) => ({ rows }))
      );
    },
    executeStream: () => Stream.empty,
    executeUnprepared: (query, params) => {
      const current = callIndex;
      callIndex += 1;

      return onExecute(query, params, current);
    },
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

  return Layer.effect(
    Database,
    Effect.gen(function* buildDatabase() {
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
          withTransaction: <A, E, R>(effect: Effect.Effect<A, E, R>) => effect,
        }
      );

      return yield* PgDrizzle.makeWithDefaults().pipe(
        Effect.provideService(PgClient.PgClient, pgClient)
      );
    })
  );
};

const makeSecureRandomLayer = () => SecureRandom.layerWebCrypto;

describe("ApiKeysBatchedLive coalesced last_used_at flushing", () => {
  it.effect(
    "interrupts an in-flight periodic flush before draining so semaphore never overlaps and requeued keys flush on shutdown",
    () =>
      Effect.gen(function* testFinalizerOrderingAndInterruptRequeue() {
        const firstFlushStarted = yield* Deferred.make<undefined>();
        let firstFlushInterrupted = false;
        let activeExecutes = 0;
        let maxConcurrentExecutes = 0;
        const executedParams: (readonly unknown[])[] = [];

        const dbLayer = makeFakeDatabaseLayer((_query, params, callIndex) =>
          Effect.gen(function* trackExecute() {
            activeExecutes += 1;
            maxConcurrentExecutes = Math.max(
              maxConcurrentExecutes,
              activeExecutes
            );
            executedParams.push(params);

            if (callIndex === 0) {
              yield* Deferred.succeed(firstFlushStarted, undefined);

              return yield* Effect.never.pipe(
                Effect.onInterrupt(() =>
                  Effect.sync(() => {
                    firstFlushInterrupted = true;
                  })
                )
              );
            }

            return [];
          }).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                activeExecutes -= 1;
              })
            )
          )
        );

        const scope = yield* Scope.make();

        const services = yield* Layer.buildWithScope(
          ApiKeysBatchedLive.pipe(
            Layer.provide(Layer.mergeAll(dbLayer, makeSecureRandomLayer()))
          ),
          scope
        );

        const apiKeys = Context.get(services, ApiKeys);

        yield* apiKeys.touchLastUsed(
          KEY_1,
          DateTime.makeUnsafe("2026-04-10T10:00:00.000Z")
        );

        yield* Effect.yieldNow;
        yield* TestClock.adjust(Duration.seconds(60));
        yield* Deferred.await(firstFlushStarted);

        yield* apiKeys.touchLastUsed(
          KEY_2,
          DateTime.makeUnsafe("2026-04-10T10:01:00.000Z")
        );

        yield* Scope.close(scope, Exit.void);

        assert.isTrue(firstFlushInterrupted);
        assert.strictEqual(maxConcurrentExecutes, 1);
        assert.strictEqual(executedParams.length, 2);

        const secondCallParams = executedParams[1] ?? [];
        assert.include(secondCallParams, KEY_1);
        assert.include(secondCallParams, KEY_2);
      })
  );

  it.effect(
    "bounds a hung shutdown drain by LAST_USED_SHUTDOWN_FLUSH_TIMEOUT and logs a warning",
    () =>
      Effect.gen(function* testShutdownTimeout() {
        const logs: string[] = [];

        const logger = Logger.make((options) => {
          logs.push(Logger.formatJson.log(options));
        });

        const flushStarted = yield* Deferred.make<undefined>();
        let flushInterrupted = false;

        const dbLayer = makeFakeDatabaseLayer(() =>
          Deferred.succeed(flushStarted, undefined).pipe(
            Effect.andThen(
              Effect.never.pipe(
                Effect.onInterrupt(() =>
                  Effect.sync(() => {
                    flushInterrupted = true;
                  })
                )
              )
            )
          )
        );

        const scope = yield* Scope.make();

        const services = yield* Layer.buildWithScope(
          ApiKeysBatchedLive.pipe(
            Layer.provide(Layer.mergeAll(dbLayer, makeSecureRandomLayer()))
          ),
          scope
        );

        const apiKeys = Context.get(services, ApiKeys);

        yield* apiKeys.touchLastUsed(
          KEY_1,
          DateTime.makeUnsafe("2026-04-10T10:00:00.000Z")
        );

        const closeFiber = yield* Scope.close(scope, Exit.void).pipe(
          Effect.provide(Logger.layer([logger])),
          Effect.forkChild
        );

        yield* Deferred.await(flushStarted);

        yield* TestClock.adjust(Duration.seconds(4));
        yield* Fiber.join(closeFiber);

        assert.isTrue(flushInterrupted);
        assert.isTrue(
          logs.some((line) =>
            line.includes(
              "Timed out flushing coalesced API key last_used_at updates during shutdown"
            )
          )
        );
      })
  );
});
