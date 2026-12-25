import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import {
  asMemberOf,
  asSignedIn,
  CredentialCipher,
  ProviderSetupSessions,
  RateLimiter,
  Sessions,
} from "@repo/core";
import { OrganizationIdSchema, UserIdSchema } from "@repo/domain";
import { DateTime, Duration, Effect, Layer, Option, Redacted } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";

import { DatabaseLive } from "../src/database.ts";
import { migrateDatabase } from "../src/migrate.ts";
import { OrganizationsLive } from "../src/repositories/organizations.ts";
import { ProviderSetupSessionsLive } from "../src/repositories/provider-setup-sessions.ts";
import { emptyDatabase, PostgresLive } from "./postgres.ts";

const ORG_A = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const ORG_B = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02r");

const setupProviderSetupSessionsDatabase = Effect.gen(function* setupDb() {
  const url = yield* emptyDatabase;
  const pg = PgClient.layer({ url: Redacted.make(url) });
  const database = DatabaseLive.pipe(Layer.provideMerge(pg));

  yield* migrateDatabase.pipe(Effect.provide(database));

  const cipher = Layer.succeed(CredentialCipher, {
    open: (sealed) => Effect.succeed(Redacted.make(sealed.value)),
    seal: (plain) =>
      Effect.succeed({ keyVersion: 1, value: Redacted.value(plain) }),
  });

  const repos = Layer.mergeAll(
    pg,
    OrganizationsLive.pipe(
      Layer.provide(database),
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

    test.effect(
      "enforces admin role transactionally in create and refuses non-admin members",
      () =>
        Effect.gen(function* verifyTransactionalRoleCheck() {
          const { repos } = yield* setupProviderSetupSessionsDatabase;
          const memberId = UserIdSchema.make("usr_01h455vb4pex5vsknk084sn02m");

          yield* Effect.gen(function* seedAndAttemptCreate() {
            const sql = yield* SqlClient.SqlClient;
            const sessions = yield* ProviderSetupSessions;
            const now = yield* DateTime.now;

            yield* sql`
              insert into organizations (id, name)
              values (${ORG_A}, 'Acme')
            `;
            yield* sql`
              insert into users (id, name, email, email_verified)
              values (${memberId}, 'Member', 'member@acme.example', true)
            `;
            yield* sql`
              insert into members (id, organization_id, user_id, role)
              values ('mbr_01h455vb4pex5vsknk084sn02m', ${ORG_A}, ${memberId}, 'member')
            `;

            const error = yield* sessions
              .create({
                authMode: "access-key",
                configurationSetName: "mailquilt-default",
                expiresAt: DateTime.addDuration(now, Duration.hours(1)),
                region: "us-east-1",
              })
              .pipe(
                asMemberOf(ORG_A, "member"),
                asSignedIn(),
                Effect.provide(
                  Layer.mergeAll(
                    Layer.succeed(Sessions, {
                      currentUser: Effect.succeed(
                        Option.some({
                          email: "member@acme.example",
                          id: memberId,
                          ipAddress: Option.none(),
                          signedInAt: now,
                        })
                      ),
                    }),
                    Layer.succeed(RateLimiter, {
                      consume: () =>
                        Effect.succeed({
                          allowed: true as const,
                          limit: 100,
                          remaining: 99,
                          resetSeconds: 60,
                        }),
                    })
                  )
                ),
                Effect.flip
              );

            assert.strictEqual(error._tag, "InsufficientRole");

            const [row] = yield* sql<{ readonly count: number }>`
              select count(*)::int as count
              from provider_setup_sessions
              where organization_id = ${ORG_A}
            `;

            assert.strictEqual(row?.count, 0);
          }).pipe(Effect.provide(repos));
        })
    );
  }
);
