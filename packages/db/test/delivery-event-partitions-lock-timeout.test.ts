import { PgClient } from "@effect/sql-pg";
import { assert, describe, it } from "@effect/vitest";
import { DeliveryEventPartitions } from "@repo/core";
import { Effect, Layer, Stream } from "effect";
import { Reactivity } from "effect/reactivity";
import { SqlClient, Statement } from "effect/sql";
import type { Connection } from "effect/sql/SqlConnection";

import { DatabaseLive } from "../src/database.ts";
import { DeliveryEventPartitionsLive } from "../src/delivery-event-partitions.ts";

describe("Delivery event partition retention", () => {
  it.effect(
    "sets a transaction-local lock_timeout before dropping expired delivery_events partitions",
    () =>
      Effect.gen(function* verifyDropOlderThanLockTimeout() {
        const executed: {
          readonly params: readonly unknown[];
          readonly sql: string;
        }[] = [];

        const record = (sql: string, params: readonly unknown[]) =>
          Effect.sync(() => {
            executed.push({ params, sql });

            return sql.includes("drop_delivery_event_partitions")
              ? [{ dropped: 2 }]
              : [];
          });

        const connection: Connection = {
          execute: (sql, params) => record(sql, params),
          executeRaw: (sql, params) =>
            record(sql, params).pipe(Effect.map((rows) => ({ rows }))),
          executeStream: () => Stream.empty,
          executeUnprepared: (sql, params) => record(sql, params),
          executeValues: (sql, params) =>
            record(sql, params).pipe(Effect.as([])),
          executeValuesUnprepared: (sql, params) =>
            record(sql, params).pipe(Effect.as([])),
        };

        const fakePgClient = Layer.effect(
          PgClient.PgClient,
          Effect.gen(function* makeFakePgClient() {
            const client = yield* SqlClient.make({
              acquirer: Effect.succeed(connection),
              compiler: PgClient.makeCompiler(),
              driver: "pg-fake",
              spanAttributes: [],
            });

            return Object.assign(client, {
              [PgClient.TypeId]: PgClient.TypeId,
              config: {},
              json: () => Statement.fragment([]),
              listen: () => Effect.die("unused in test"),
              notify: () => Effect.void,
              poolStats: Effect.succeed({
                idle: 0,
                max: 1,
                min: 1,
                pending: 0,
                used: 1,
              }),
            });
          })
        ).pipe(Layer.provide(Reactivity.layer));

        const partitionsLayer = DeliveryEventPartitionsLive.pipe(
          Layer.provide(DatabaseLive),
          Layer.provide(fakePgClient)
        );

        const dropped = yield* Effect.gen(function* runDrop() {
          const partitions = yield* DeliveryEventPartitions;

          return yield* partitions.dropOlderThan(13);
        }).pipe(Effect.provide(partitionsLayer));

        assert.strictEqual(dropped, 2);

        const statements = executed.map((entry) => entry.sql.trim());

        const beginIndex = statements.findIndex((s) =>
          s.toUpperCase().startsWith("BEGIN")
        );

        const lockTimeoutIndex = statements.findIndex((s) =>
          s.includes("set_config('lock_timeout'")
        );

        const dropIndex = statements.findIndex((s) =>
          s.includes("drop_delivery_event_partitions(")
        );

        const commitIndex = statements.findIndex((s) =>
          s.toUpperCase().startsWith("COMMIT")
        );

        assert.isAtLeast(beginIndex, 0);
        assert.isAbove(lockTimeoutIndex, beginIndex);
        assert.isAbove(dropIndex, lockTimeoutIndex);
        assert.isAbove(commitIndex, dropIndex);
        assert.deepStrictEqual(executed[lockTimeoutIndex]?.params, ["5s"]);
        assert.deepStrictEqual(executed[dropIndex]?.params, [13]);
      })
  );
});
