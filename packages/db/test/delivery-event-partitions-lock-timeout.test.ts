import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import { DeliveryEventPartitions, PARTITION_MONTHS_AHEAD } from "@repo/core";
import {
  Cause,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Redacted,
} from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { DatabaseLive } from "../src/database.ts";
import { migrateDatabase } from "../src/migrate.ts";
import { deliveryEventPartitionsLayer } from "../src/partitions/delivery-event-partitions.ts";
import { emptyDatabase, PostgresLive } from "./postgres.ts";

const migratedDatabaseWithSingleConnPool = Effect.gen(
  function* setupDatabase() {
    const url = yield* emptyDatabase;

    const setupClient = PgClient.layer({ url: Redacted.make(url) });

    yield* migrateDatabase.pipe(
      Effect.provide(DatabaseLive),
      Effect.provide(setupClient)
    );

    yield* Effect.gen(function* seedPastPartition() {
      const sql = yield* SqlClient.SqlClient;

      yield* sql.unsafe(`
        do $$
        declare
          m timestamp := date_trunc('month', now() at time zone 'UTC') - interval '15 months';
        begin
          execute format(
            'create table if not exists %I partition of delivery_events for values from (%L) to (%L)',
            'delivery_events_' || to_char(m, 'YYYY_MM'),
            m at time zone 'UTC',
            (m + interval '1 month') at time zone 'UTC'
          );
        end
        $$`);
    }).pipe(Effect.provide(setupClient));

    const singleConnClient = PgClient.layer({
      maxConnections: 1,
      url: Redacted.make(url),
    });

    const partitions = deliveryEventPartitionsLayer({
      lockTimeout: "100ms",
    }).pipe(Layer.provide(DatabaseLive), Layer.provide(singleConnClient));

    return {
      lockerClient: setupClient,
      singleConnLayer: Layer.mergeAll(singleConnClient, partitions),
    };
  }
);

const holdAccessShareOnDeliveryEvents = (
  lockerClient: Layer.Layer<SqlClient.SqlClient | PgClient.PgClient, unknown>
) =>
  Effect.gen(function* startLocker() {
    const lockHeld = yield* Deferred.make<undefined>();
    const releaseLock = yield* Deferred.make<undefined>();

    const fiber = yield* Effect.gen(function* holdLock() {
      const sql = yield* SqlClient.SqlClient;

      yield* sql.withTransaction(
        Effect.gen(function* lockTable() {
          yield* sql`lock table delivery_events in access share mode`;
          yield* Deferred.succeed(lockHeld, undefined);
          yield* Deferred.await(releaseLock);
        })
      );
    }).pipe(Effect.provide(lockerClient), Effect.orDie, Effect.forkChild);

    yield* Deferred.await(lockHeld);

    const release = Deferred.succeed(releaseLock, undefined).pipe(
      Effect.andThen(Fiber.join(fiber))
    );

    return { release };
  });

const currentSessionLockTimeout = Effect.gen(function* showLockTimeout() {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<{ readonly lock_timeout: string }>`
    show lock_timeout
  `;

  return row?.lock_timeout;
});

layer(PostgresLive, { timeout: "2 minutes" })(
  "Delivery event partition lock timeouts",
  (test) => {
    test.effect(
      "fails fast with lock_timeout on both createAhead and dropOlderThan under ACCESS SHARE contention without leaking lock_timeout onto the session",
      () =>
        Effect.gen(function* testLockContention() {
          const { lockerClient, singleConnLayer } =
            yield* migratedDatabaseWithSingleConnPool;

          yield* Effect.gen(function* runChecks() {
            const partitions = yield* DeliveryEventPartitions;

            const locker = yield* holdAccessShareOnDeliveryEvents(lockerClient);

            const [noopCreateExit, createExit, dropExit] = yield* Effect.gen(
              function* attemptContendedDdl() {
                const noopCreate = yield* partitions
                  .createAhead(PARTITION_MONTHS_AHEAD)
                  .pipe(Effect.exit);

                const create = yield* partitions
                  .createAhead(PARTITION_MONTHS_AHEAD + 1)
                  .pipe(Effect.exit);

                const drop = yield* partitions
                  .dropOlderThan(13)
                  .pipe(Effect.exit);

                return [noopCreate, create, drop] as const;
              }
            ).pipe(Effect.ensuring(locker.release));

            assert.isTrue(Exit.isSuccess(noopCreateExit));
            assert.isTrue(Exit.isFailure(createExit));
            assert.isTrue(Exit.isFailure(dropExit));

            if (Exit.isFailure(createExit)) {
              assert.match(Cause.pretty(createExit.cause), /lock timeout/iu);
            }

            if (Exit.isFailure(dropExit)) {
              assert.match(Cause.pretty(dropExit.cause), /lock timeout/iu);
            }

            assert.strictEqual(yield* currentSessionLockTimeout, "0");

            yield* partitions.createAhead(PARTITION_MONTHS_AHEAD + 1);
            assert.strictEqual(yield* currentSessionLockTimeout, "0");

            const dropped = yield* partitions.dropOlderThan(13);
            assert.strictEqual(dropped, 1);
            assert.strictEqual(yield* currentSessionLockTimeout, "0");

            yield* Effect.gen(function* createOrphanedDetachedPartition() {
              const sql = yield* SqlClient.SqlClient;

              yield* sql.unsafe(`
                do $$
                declare
                  m timestamp := date_trunc('month', now() at time zone 'UTC') - interval '16 months';
                begin
                  execute format(
                    'create table if not exists %I (like delivery_events including defaults)',
                    'delivery_events_' || to_char(m, 'YYYY_MM')
                  );
                end
                $$`);
            });

            const droppedOrphan = yield* partitions.dropOlderThan(13);
            assert.strictEqual(droppedOrphan, 1);
            assert.strictEqual(yield* currentSessionLockTimeout, "0");
          }).pipe(Effect.provide(singleConnLayer));
        })
    );

    test.effect(
      "waits for an active partition advisory lock past lock_timeout without aborting createAhead and interrupts cleanly",
      () =>
        Effect.gen(function* waitsPastLockTimeoutOnPartitionLock() {
          const { lockerClient, singleConnLayer } =
            yield* migratedDatabaseWithSingleConnPool;

          const advisoryHeld = yield* Deferred.make<undefined>();
          const releaseAdvisory = yield* Deferred.make<undefined>();

          const holder = yield* Effect.gen(function* holdPartitionLock() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql.withTransaction(
              Effect.gen(function* holdFor250ms() {
                yield* sql`select pg_advisory_xact_lock(hashtext('create_delivery_event_partitions'))`;
                yield* Deferred.succeed(advisoryHeld, undefined);
                yield* Deferred.await(releaseAdvisory);
              })
            );
          }).pipe(Effect.provide(lockerClient), Effect.orDie, Effect.forkChild);

          yield* Deferred.await(advisoryHeld);

          yield* Effect.gen(function* verifyWaitAndInterrupt() {
            const partitions = yield* DeliveryEventPartitions;

            const interruptedDrop = yield* partitions
              .dropOlderThan(13)
              .pipe(Effect.exit, Effect.forkChild);

            yield* TestClock.withLive(Effect.sleep(Duration.millis(120)));
            yield* Fiber.interrupt(interruptedDrop);

            const dropExit = yield* Fiber.await(interruptedDrop);

            assert.isTrue(Exit.isFailure(dropExit));

            if (Exit.isFailure(dropExit)) {
              assert.isTrue(Cause.hasInterrupts(dropExit.cause));
            }

            const waitingCreate = yield* partitions
              .createAhead(PARTITION_MONTHS_AHEAD + 1)
              .pipe(Effect.forkChild);

            yield* TestClock.withLive(Effect.sleep(Duration.millis(250)));
            yield* Deferred.succeed(releaseAdvisory, undefined);

            yield* Fiber.join(holder);
            yield* Fiber.join(waitingCreate);

            assert.strictEqual(yield* currentSessionLockTimeout, "0");
          }).pipe(Effect.provide(singleConnLayer));
        })
    );
  }
);
