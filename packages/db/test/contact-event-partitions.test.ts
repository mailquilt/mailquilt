import { assert, layer } from "@effect/vitest";
import {
  ContactEventPartitions,
  ContactEvents,
  PARTITION_MONTHS_AHEAD,
} from "@repo/core";
import { DateTime, Effect, Layer } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";

import { DatabaseLive } from "../src/database.ts";
import { ContactEventPartitionsLive } from "../src/partitions/contact-event-partitions.ts";
import { ContactEventsLive } from "../src/repositories/contact-events.ts";
import {
  openMigratedDatabase,
  PostgresLive,
  testCipherLayer,
} from "./postgres.ts";

const databaseWithContact = Effect.gen(function* databaseWithContact() {
  const { pg } = yield* openMigratedDatabase();
  const database = DatabaseLive.pipe(Layer.provideMerge(pg));

  yield* Effect.gen(function* insertContact() {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`insert into organizations (id, name) values ('org_1', 'Acme')`;
    yield* sql`
      insert into contacts (id, organization_id, email)
      values ('cnt_1', 'org_1', 'alice@acme.example')`;
  }).pipe(Effect.provide(pg));

  return Layer.mergeAll(
    pg,
    ContactEventPartitionsLive.pipe(Layer.provide(database)),
    ContactEventsLive.pipe(
      Layer.provide(database),
      Layer.provide(testCipherLayer),
      Layer.provide(SecureRandom.layerWebCrypto)
    )
  );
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

layer(PostgresLive, { timeout: "2 minutes" })(
  "Contact event partitions and idempotency pruning",
  (test) => {
    test.effect(
      "wires createAhead and dropOlderThan to contact_events monthly partitions",
      () =>
        Effect.gen(function* smokeContactEventPartitions() {
          const database = yield* databaseWithContact;

          yield* Effect.gen(function* verifyWiring() {
            const sql = yield* SqlClient.SqlClient;
            const partitions = yield* ContactEventPartitions;

            yield* partitions.createAhead(PARTITION_MONTHS_AHEAD + 1);

            yield* sql`
              insert into contact_events (id, organization_id, contact_id, name, properties, source, occurred_at)
              values (
                'evt_test_beyond',
                'org_1',
                'cnt_1',
                'order_placed',
                '{"plan":"pro"}'::jsonb,
                'api',
                date_trunc('month', now() at time zone 'UTC') at time zone 'UTC' + make_interval(months => ${PARTITION_MONTHS_AHEAD + 1}) + interval '12 hours'
              )
            `;

            yield* createPastPartition(15);

            const dropped = yield* partitions.dropOlderThan(13);

            assert.strictEqual(dropped, 1);
          }).pipe(Effect.provide(database));
        })
    );

    test.effect(
      "prunes only expired contact_event_idempotency rows and leaves active keys intact",
      () =>
        Effect.gen(function* pruneIdempotency() {
          const database = yield* databaseWithContact;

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
