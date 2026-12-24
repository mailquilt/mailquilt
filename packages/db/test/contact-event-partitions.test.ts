import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import {
  ContactEventPartitions,
  ContactEvents,
  PARTITION_MONTHS_AHEAD,
} from "@repo/core";
import {
  Cause,
  DateTime,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Redacted,
} from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";

import { DatabaseLive } from "../src/database.ts";
import { migrateDatabase } from "../src/migrate.ts";
import {
  contactEventPartitionsLayer,
  ContactEventPartitionsLive,
} from "../src/partitions/contact-event-partitions.ts";
import { ContactEventsLive } from "../src/repositories/contact-events.ts";
import { emptyDatabase, PostgresLive } from "./postgres.ts";

const databaseWithContact = Effect.gen(function* databaseWithContact() {
  const url = yield* emptyDatabase;
  const client = PgClient.layer({ url: Redacted.make(url) });
  const database = DatabaseLive.pipe(Layer.provideMerge(client));

  yield* migrateDatabase.pipe(Effect.provide(database));

  yield* Effect.gen(function* insertContact() {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`insert into organizations (id, name) values ('org_1', 'Acme')`;
    yield* sql`
      insert into contacts (id, organization_id, email)
      values ('cnt_1', 'org_1', 'alice@acme.example')`;
  }).pipe(Effect.provide(client));

  return {
    layer: Layer.mergeAll(
      client,
      ContactEventPartitionsLive.pipe(Layer.provide(database)),
      ContactEventsLive.pipe(
        Layer.provide(database),
        Layer.provide(SecureRandom.layerWebCrypto)
      )
    ),
    url,
  };
});

const recordEventIn = (suffix: string, monthsFromNow: number) =>
  Effect.gen(function* recordEvent() {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`
      insert into contact_events (id, organization_id, contact_id, name, properties, source, occurred_at)
      values (
        ${`evt_test_${suffix}`},
        'org_1',
        'cnt_1',
        'order_placed',
        '{"plan":"pro"}'::jsonb,
        'api',
        date_trunc('month', now() at time zone 'UTC') at time zone 'UTC' + make_interval(months => ${monthsFromNow}) + interval '12 hours'
      )`;
  });

const createPastPartition = (monthsAgo: number) =>
  Effect.gen(function* createPartition() {
    const sql = yield* SqlClient.SqlClient;

    yield* sql.unsafe(`
      do $$
      declare
        m timestamp := date_trunc('month', now() at time zone 'UTC') - make_interval(months => ${monthsAgo});
      begin
        execute format(
          'create table if not exists %I partition of contact_events for values from (%L) to (%L)',
          'contact_events_' || to_char(m, 'YYYY_MM'),
          m at time zone 'UTC',
          (m + interval '1 month') at time zone 'UTC'
        );
      end
      $$`);
  });

const existingPartitions = Effect.gen(function* listPartitions() {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{ readonly relname: string }>`
    select c.relname
    from pg_inherits as i
    join pg_class as c on c.oid = i.inhrelid
    where i.inhparent = 'contact_events'::regclass
    order by c.relname
  `;

  return rows.map((row) => row.relname);
});

const currentSessionLockTimeout = Effect.gen(function* showLockTimeout() {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<{ readonly lock_timeout: string }>`
    show lock_timeout
  `;

  return row?.lock_timeout;
});

layer(PostgresLive, { timeout: "2 minutes" })(
  "Contact event partitions and idempotency pruning",
  (test) => {
    test.effect(
      `holds events from this month to ${PARTITION_MONTHS_AHEAD} months ahead once migrated, and later months once made`,
      () =>
        Effect.gen(function* partitionsAhead() {
          const { layer: database } = yield* databaseWithContact;

          yield* Effect.gen(function* recordAcrossMonths() {
            yield* Effect.forEach([0, 1, 2, PARTITION_MONTHS_AHEAD], (months) =>
              recordEventIn(`m${months}`, months)
            );

            const beyond = yield* recordEventIn(
              "beyond",
              PARTITION_MONTHS_AHEAD + 1
            ).pipe(Effect.flip);

            const partitions = yield* ContactEventPartitions;

            yield* Effect.all(
              [
                partitions.createAhead(PARTITION_MONTHS_AHEAD + 1),
                partitions.createAhead(PARTITION_MONTHS_AHEAD + 1),
              ],
              { concurrency: "unbounded" }
            );

            yield* recordEventIn("beyond_ok", PARTITION_MONTHS_AHEAD + 1);

            assert.strictEqual(beyond._tag, "SqlError");
          }).pipe(Effect.provide(database));
        })
    );

    test.effect(
      "drops only monthly partitions older than the retention window, keeping the boundary month and newer ones",
      () =>
        Effect.gen(function* dropExpiredPartitions() {
          const { layer: database } = yield* databaseWithContact;

          yield* Effect.gen(function* dropOlder() {
            const sql = yield* SqlClient.SqlClient;
            const partitions = yield* ContactEventPartitions;

            for (const monthsAgo of [15, 14, 13, 1]) {
              yield* createPastPartition(monthsAgo);
              yield* recordEventIn(`past_${monthsAgo}`, -monthsAgo);
            }

            yield* recordEventIn("current", 0);

            const before = yield* existingPartitions;

            const [first, second] = yield* Effect.all(
              [partitions.dropOlderThan(13), partitions.dropOlderThan(13)],
              { concurrency: "unbounded" }
            );

            const afterThirteen = yield* existingPartitions;

            const remainingAfterThirteen = yield* sql<{
              readonly count: number;
            }>`
              select count(*)::int as count from contact_events
            `;

            const droppedAtOne = yield* partitions.dropOlderThan(1);

            const remainingAfterOne = yield* sql<{ readonly count: number }>`
              select count(*)::int as count from contact_events
            `;

            const refusedZero = yield* sql`
              select drop_contact_event_partitions(0)
            `.pipe(Effect.flip);

            assert.strictEqual(first + second, 2);
            assert.strictEqual(afterThirteen.length, before.length - 2);
            assert.strictEqual(remainingAfterThirteen[0]?.count, 3);
            assert.strictEqual(droppedAtOne, 1);
            assert.strictEqual(remainingAfterOne[0]?.count, 2);
            assert.strictEqual(refusedZero._tag, "SqlError");
          }).pipe(Effect.provide(database));
        })
    );

    test.effect(
      "fails fast with lock_timeout on createAhead and dropOlderThan under ACCESS SHARE contention without leaking lock_timeout onto the session",
      () =>
        Effect.gen(function* testLockContention() {
          const { url } = yield* databaseWithContact;
          const lockerClient = PgClient.layer({ url: Redacted.make(url) });

          yield* createPastPartition(15).pipe(Effect.provide(lockerClient));

          const singleConnClient = PgClient.layer({
            maxConnections: 1,
            url: Redacted.make(url),
          });

          const singleConnLayer = Layer.mergeAll(
            singleConnClient,
            contactEventPartitionsLayer({ lockTimeout: "100ms" }).pipe(
              Layer.provide(DatabaseLive),
              Layer.provide(singleConnClient)
            )
          );

          const lockHeld = yield* Deferred.make<undefined>();
          const releaseLock = yield* Deferred.make<undefined>();

          const lockerFiber = yield* Effect.gen(function* holdLock() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql.withTransaction(
              Effect.gen(function* lockTable() {
                yield* sql`lock table contact_events in access share mode`;
                yield* Deferred.succeed(lockHeld, undefined);
                yield* Deferred.await(releaseLock);
              })
            );
          }).pipe(Effect.provide(lockerClient), Effect.orDie, Effect.forkChild);

          yield* Deferred.await(lockHeld);

          yield* Effect.gen(function* runChecks() {
            const partitions = yield* ContactEventPartitions;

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
            ).pipe(
              Effect.ensuring(
                Deferred.succeed(releaseLock, undefined).pipe(
                  Effect.andThen(Fiber.join(lockerFiber))
                )
              )
            );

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
          }).pipe(Effect.provide(singleConnLayer));
        })
    );

    test.effect(
      "prunes only expired contact_event_idempotency rows and leaves active keys intact",
      () =>
        Effect.gen(function* pruneIdempotency() {
          const { layer: database } = yield* databaseWithContact;

          yield* Effect.gen(function* seedAndPrune() {
            const sql = yield* SqlClient.SqlClient;
            const events = yield* ContactEvents;

            const cutoff = DateTime.makeUnsafe("2026-12-20T03:00:00Z");

            yield* sql`
              insert into contact_event_idempotency (organization_id, idempotency_key, event_id, event_occurred_at, expires_at)
              values
                ('org_1', 'expired-1', 'evt_1', '2026-12-18T00:00:00Z'::timestamptz, '2026-12-19T00:00:00Z'::timestamptz),
                ('org_1', 'expired-at-cutoff', 'evt_2', '2026-12-19T03:00:00Z'::timestamptz, '2026-12-20T03:00:00Z'::timestamptz),
                ('org_1', 'active-1', 'evt_3', '2026-12-19T12:00:00Z'::timestamptz, '2026-12-20T12:00:00Z'::timestamptz)
            `;

            const pruned = yield* events.pruneExpiredIdempotencyKeys(cutoff);

            const remaining = yield* sql<{ readonly idempotency_key: string }>`
              select idempotency_key
              from contact_event_idempotency
              order by idempotency_key
            `;

            assert.strictEqual(pruned, 2);
            assert.deepStrictEqual(remaining, [
              { idempotency_key: "active-1" },
            ]);
          }).pipe(Effect.provide(database));
        })
    );
  }
);
