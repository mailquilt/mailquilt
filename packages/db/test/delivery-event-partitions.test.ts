import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import { DeliveryEventPartitions, PARTITION_MONTHS_AHEAD } from "@repo/core";
import { Effect, Layer, Redacted } from "effect";
import { SqlClient } from "effect/sql";

import { DatabaseLive } from "../src/database.ts";
import { DeliveryEventPartitionsLive } from "../src/delivery-event-partitions.ts";
import { migrateDatabase } from "../src/migrate.ts";
import { emptyDatabase, PostgresLive } from "./postgres.ts";

const databaseWithCampaign = Effect.gen(function* databaseWithCampaign() {
  const url = yield* emptyDatabase;
  const client = PgClient.layer({ url: Redacted.make(url) });

  yield* migrateDatabase.pipe(
    Effect.provide(DatabaseLive),
    Effect.provide(client)
  );

  yield* Effect.gen(function* insertCampaign() {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`insert into organizations (id, name) values ('org_1', 'Acme')`;
    yield* sql`
      insert into campaigns (id, organization_id, subject, from_email, html)
      values ('cmp_1', 'org_1', 'Hello', 'news@acme.example', '<p>Hello</p>')`;
  }).pipe(Effect.provide(client));

  return Layer.mergeAll(
    client,
    DeliveryEventPartitionsLive.pipe(
      Layer.provide(DatabaseLive),
      Layer.provide(client)
    )
  );
});

const recordEventIn = (monthsFromNow: number) =>
  Effect.gen(function* recordEvent() {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`
      insert into delivery_events (organization_id, campaign_id, contact_id, kind, occurred_at)
      values ('org_1', 'cmp_1', 'cnt_1', 'sent', date_trunc('month', now() at time zone 'UTC') at time zone 'UTC' + make_interval(months => ${monthsFromNow}) + interval '12 hours')`;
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
          'create table if not exists %I partition of delivery_events for values from (%L) to (%L)',
          'delivery_events_' || to_char(m, 'YYYY_MM'),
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
    where i.inhparent = 'delivery_events'::regclass
    order by c.relname
  `;

  return rows.map((row) => row.relname);
});

layer(PostgresLive, { timeout: "2 minutes" })(
  "Delivery event partitions",
  (test) => {
    test.effect(
      `holds events from this month to ${PARTITION_MONTHS_AHEAD} months ahead once migrated, and later months once made`,
      () =>
        Effect.gen(function* partitionsAhead() {
          const database = yield* databaseWithCampaign;

          yield* Effect.gen(function* recordAcrossMonths() {
            yield* Effect.forEach(
              [0, 1, 2, PARTITION_MONTHS_AHEAD],
              recordEventIn
            );

            const beyond = yield* recordEventIn(
              PARTITION_MONTHS_AHEAD + 1
            ).pipe(Effect.flip);

            const partitions = yield* DeliveryEventPartitions;

            yield* Effect.all(
              [
                partitions.createAhead(PARTITION_MONTHS_AHEAD + 1),
                partitions.createAhead(PARTITION_MONTHS_AHEAD + 1),
              ],
              { concurrency: "unbounded" }
            );

            yield* recordEventIn(PARTITION_MONTHS_AHEAD + 1);

            assert.strictEqual(beyond._tag, "SqlError");
          }).pipe(Effect.provide(database));
        })
    );

    test.effect(
      "drops only monthly partitions older than the retention window, keeping the boundary month and newer ones",
      () =>
        Effect.gen(function* dropExpiredPartitions() {
          const database = yield* databaseWithCampaign;

          yield* Effect.gen(function* dropOlder() {
            const sql = yield* SqlClient.SqlClient;
            const partitions = yield* DeliveryEventPartitions;

            for (const monthsAgo of [15, 14, 13, 1]) {
              yield* createPastPartition(monthsAgo);
              yield* recordEventIn(-monthsAgo);
            }

            yield* recordEventIn(0);

            const before = yield* existingPartitions;

            const [first, second] = yield* Effect.all(
              [partitions.dropOlderThan(13), partitions.dropOlderThan(13)],
              { concurrency: "unbounded" }
            );

            const afterThirteen = yield* existingPartitions;

            const remainingAfterThirteen = yield* sql<{
              readonly count: number;
            }>`
              select count(*)::int as count from delivery_events
            `;

            const droppedAtOne = yield* partitions.dropOlderThan(1);

            const remainingAfterOne = yield* sql<{ readonly count: number }>`
              select count(*)::int as count from delivery_events
            `;

            const refusedZero = yield* sql`
              select drop_delivery_event_partitions(0)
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
  }
);
