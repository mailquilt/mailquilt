import { assert, layer } from "@effect/vitest";
import { CredentialCipher, ProviderSetupSessions } from "@repo/core";
import { OrganizationIdSchema } from "@repo/domain";
import { DateTime, Effect, Layer, Redacted } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";

import { DatabaseLive } from "../src/database.ts";
import { OrganizationsLive } from "../src/repositories/organizations.ts";
import { ProviderSetupSessionsLive } from "../src/repositories/provider-setup-sessions.ts";
import { openMigratedDatabase, PostgresLive } from "./postgres.ts";

const ORG_A = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const ORG_B = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02r");

const setupProviderSetupSessionsDatabase = Effect.gen(function* setupDb() {
  const { pg } = yield* openMigratedDatabase();
  const database = DatabaseLive.pipe(Layer.provideMerge(pg));

  const cipher = Layer.succeed(CredentialCipher, {
    newestKeyVersion: 1,
    open: (sealed) => Effect.succeed(Redacted.make(sealed.value)),
    seal: (plain) =>
      Effect.succeed({ keyVersion: 1, value: Redacted.value(plain) }),
  });

  const repos = Layer.mergeAll(
    pg,
    OrganizationsLive.pipe(
      Layer.provide(Layer.mergeAll(database, cipher)),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    ProviderSetupSessionsLive.pipe(
      Layer.provide(database),
      Layer.provide(cipher),
      Layer.provide(SecureRandom.layerWebCrypto)
    )
  );

  return { repos };
});

layer(PostgresLive, { timeout: "2 minutes" })(
  "ProviderSetupSessionsLive bounded pruning",
  (test) => {
    test.effect(
      "prunes expired setup sessions across Organizations in bounded batches and returns the exact total deleted count",
      () =>
        Effect.gen(function* verifyMultiBatchPruneExpired() {
          const { repos } = yield* setupProviderSetupSessionsDatabase;
          const cutoff = DateTime.makeUnsafe("2026-12-09T12:00:00Z");
          const cutoffDate = DateTime.toDateUtc(cutoff);

          yield* Effect.gen(function* seedAndPrune() {
            const sql = yield* SqlClient.SqlClient;
            const sessions = yield* ProviderSetupSessions;

            yield* sql`
              insert into organizations (id, name)
              values
                (${ORG_A}, 'Acme'),
                (${ORG_B}, 'Beta')
            `;

            yield* sql.unsafe(`
              create table test_session_delete_batches (
                seq serial primary key,
                deleted_count int not null
              )
            `);
            yield* sql.unsafe(`
              create function test_record_session_delete_batch()
              returns trigger
              language plpgsql
              as $$
              declare
                batch_count int;
              begin
                select count(*)::int into batch_count from old_rows;
                if batch_count > 0 then
                  insert into test_session_delete_batches (deleted_count)
                  values (batch_count);
                end if;
                return null;
              end;
              $$
            `);
            yield* sql.unsafe(`
              create trigger test_provider_setup_sessions_delete_batches
              after delete on provider_setup_sessions
              referencing old table as old_rows
              for each statement
              execute function test_record_session_delete_batch()
            `);

            yield* sql`
              insert into provider_setup_sessions (
                id,
                organization_id,
                provider_connection_id,
                provider,
                region,
                auth_mode,
                configuration_set_name,
                expires_at
              )
              select
                'pss_expired_' || lpad(g::text, 5, '0'),
                case when g % 2 = 0 then ${ORG_A} else ${ORG_B} end,
                'pcn_expired_' || lpad(g::text, 5, '0'),
                'ses',
                'us-east-1',
                'access-key',
                'mailquilt-events',
                ${cutoffDate}::timestamptz - make_interval(secs => g)
              from generate_series(1, 5500) as g
            `;

            yield* sql`
              insert into provider_setup_sessions (
                id,
                organization_id,
                provider_connection_id,
                provider,
                region,
                auth_mode,
                configuration_set_name,
                expires_at
              )
              values
                (
                  'pss_boundary_exact',
                  ${ORG_A},
                  'pcn_boundary_exact',
                  'ses',
                  'us-east-1',
                  'access-key',
                  'mailquilt-events',
                  ${cutoffDate}::timestamptz
                ),
                (
                  'pss_active_future',
                  ${ORG_B},
                  'pcn_active_future',
                  'ses',
                  'us-east-1',
                  'access-key',
                  'mailquilt-events',
                  ${cutoffDate}::timestamptz + interval '1 hour'
                )
            `;

            const prunedCount = yield* sessions.pruneExpired(cutoff);

            assert.strictEqual(prunedCount, 5500);

            const batches = yield* sql<{ readonly deleted_count: number }>`
              select deleted_count
              from test_session_delete_batches
              order by seq asc
            `;

            assert.deepStrictEqual(
              batches.map((row) => row.deleted_count),
              [5000, 500]
            );

            const remaining = yield* sql<{ readonly id: string }>`
              select id
              from provider_setup_sessions
              order by id asc
            `;

            assert.deepStrictEqual(
              remaining.map((row) => row.id),
              ["pss_active_future", "pss_boundary_exact"]
            );
          }).pipe(Effect.provide(repos));
        }),
      // oxlint-disable-next-line landmines-testing/no-flake-masking -- creates a fresh migrated Postgres database, inserts 5,502 setup sessions, and verifies bounded multi-batch pruning.
      30_000
    );
  }
);
