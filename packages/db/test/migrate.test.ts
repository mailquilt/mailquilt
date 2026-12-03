import { cpSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import { migrate } from "drizzle-orm/effect-postgres/migrator";
import { Effect, Redacted } from "effect";
import { SqlClient } from "effect/sql";

import { Database, DatabaseLive } from "../src/database.ts";
import { migrateDatabase } from "../src/migrate.ts";
import { emptyDatabase, PostgresLive } from "./postgres.ts";

const MIGRATIONS_DIR = fileURLToPath(new URL("../migrations", import.meta.url));

const REPORT_MIGRATION = "20261203160641_campaign_reports_and_retention";

const MIGRATION_NAMES = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .toSorted();

const migrateFromOneReplica = (url: string) =>
  migrateDatabase.pipe(
    Effect.provide(DatabaseLive),
    Effect.provide(PgClient.layer({ url: Redacted.make(url) }))
  );

layer(PostgresLive, { timeout: "2 minutes" })("Migrations", (test) => {
  test.effect(
    "two replicas booting at once both migrate, and each migration is applied once",
    () =>
      Effect.gen(function* migrateTogether() {
        const url = yield* emptyDatabase;

        yield* Effect.all(
          [migrateFromOneReplica(url), migrateFromOneReplica(url)],
          { concurrency: "unbounded" }
        );

        const applied = yield* Effect.gen(function* countApplied() {
          const sql = yield* SqlClient.SqlClient;

          return yield* sql<{
            readonly count: number;
          }>`select count(*)::int as count from drizzle.__drizzle_migrations`;
        }).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(url) })));

        assert.strictEqual(applied[0]?.count, MIGRATION_NAMES.length);
      })
  );

  test.effect(
    "backfills Campaign totals and Contact engagement from pre-upgrade rows",
    () =>
      Effect.gen(function* upgradeBackfill() {
        const url = yield* emptyDatabase;
        const client = PgClient.layer({ url: Redacted.make(url) });

        const priorDir = mkdtempSync(
          path.join(tmpdir(), "mailquilt-migrations-")
        );

        try {
          for (const name of MIGRATION_NAMES) {
            if (name < REPORT_MIGRATION) {
              cpSync(
                path.join(MIGRATIONS_DIR, name),
                path.join(priorDir, name),
                {
                  recursive: true,
                }
              );
            }
          }

          yield* Effect.gen(function* applyPrior() {
            const db = yield* Database;

            yield* migrate(db, { migrationsFolder: priorDir });
          }).pipe(Effect.provide(DatabaseLive), Effect.provide(client));

          yield* Effect.gen(function* seedExistingData() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`insert into organizations (id, name) values ('org_1', 'Acme')`;
            yield* sql`
              insert into contacts (id, organization_id, email)
              values
                ('cnt_1', 'org_1', 'both@example.com'),
                ('cnt_2', 'org_1', 'complained@example.com')
            `;
            yield* sql`
              insert into campaigns (id, organization_id, subject, from_email, html, status, recipients_total, recipients_sent)
              values ('cmp_1', 'org_1', 'Legacy', 'news@acme.example', '<p>Hi</p>', 'sent', 2, 2)
            `;
            yield* sql`
              insert into campaign_recipients (organization_id, campaign_id, contact_id, email, batch, status, processed_at)
              values
                ('org_1', 'cmp_1', 'cnt_1', 'both@example.com', 0, 'sent', now()),
                ('org_1', 'cmp_1', 'cnt_2', 'complained@example.com', 0, 'sent', now())
            `;
            yield* sql`
              insert into delivery_events (organization_id, campaign_id, contact_id, kind)
              values
                ('org_1', 'cmp_1', 'cnt_1', 'sent'),
                ('org_1', 'cmp_1', 'cnt_1', 'soft-bounced'),
                ('org_1', 'cmp_1', 'cnt_1', 'bounced'),
                ('org_1', 'cmp_1', 'cnt_2', 'sent'),
                ('org_1', 'cmp_1', 'cnt_2', 'complained')
            `;
          }).pipe(Effect.provide(client));

          yield* migrateFromOneReplica(url);

          const result = yield* Effect.gen(function* readBackfilled() {
            const sql = yield* SqlClient.SqlClient;

            const totals = yield* sql<{
              readonly sent: number;
              readonly bounced: number;
              readonly hard_bounced: number;
              readonly soft_bounced: number;
              readonly complained: number;
              readonly unsubscribed: number;
            }>`
              select sent, bounced, hard_bounced, soft_bounced, complained, unsubscribed
              from campaign_totals
              where campaign_id = 'cmp_1'
            `;

            const engagement = yield* sql<{
              readonly contact_id: string;
              readonly sent_count: number;
              readonly bounced_count: number;
              readonly complained_count: number;
              readonly has_last_sent: boolean;
            }>`
              select
                contact_id,
                sent_count,
                bounced_count,
                complained_count,
                last_sent_at is not null as has_last_sent
              from contact_engagement
              order by contact_id
            `;

            return { engagement, totals: totals[0] };
          }).pipe(Effect.provide(client));

          assert.deepStrictEqual(result.totals, {
            bounced: 1,
            complained: 1,
            hard_bounced: 1,
            sent: 2,
            soft_bounced: 1,
            unsubscribed: 0,
          });
          assert.deepStrictEqual(result.engagement, [
            {
              bounced_count: 1,
              complained_count: 0,
              contact_id: "cnt_1",
              has_last_sent: true,
              sent_count: 1,
            },
            {
              bounced_count: 0,
              complained_count: 1,
              contact_id: "cnt_2",
              has_last_sent: true,
              sent_count: 1,
            },
          ]);
        } finally {
          rmSync(priorDir, { force: true, recursive: true });
        }
      })
  );
});
