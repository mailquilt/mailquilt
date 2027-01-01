import { cpSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import { Effect, Redacted } from "effect";
import { SqlClient } from "effect/sql";

import { DatabaseLive } from "../src/database.ts";
import { migrateDatabase, migrateFrom } from "../src/migrate.ts";
import { emptyDatabase, PostgresLive } from "./postgres.ts";

const MIGRATIONS_DIR = fileURLToPath(new URL("../migrations", import.meta.url));

const TARGET_MIGRATION = "20270101133312_v013_schema_foundations";

const MIGRATION_NAMES = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .toSorted();

const migrateFromOneReplica = (url: string, folder?: string) =>
  (folder === undefined ? migrateDatabase : migrateFrom(folder)).pipe(
    Effect.provide(DatabaseLive),
    Effect.provide(PgClient.layer({ url: Redacted.make(url) }))
  );

const migrateBefore = (url: string, targetMigrationName: string) =>
  Effect.gen(function* runPriorMigrations() {
    const migrationIndex = MIGRATION_NAMES.indexOf(targetMigrationName);

    assert.isAbove(migrationIndex, 0);

    const priorDir = mkdtempSync(
      path.join(tmpdir(), `mailquilt-before-${targetMigrationName}-`)
    );

    try {
      for (const name of MIGRATION_NAMES.slice(0, migrationIndex)) {
        cpSync(path.join(MIGRATIONS_DIR, name), path.join(priorDir, name), {
          recursive: true,
        });
      }

      yield* migrateFromOneReplica(url, priorDir);
    } finally {
      rmSync(priorDir, { force: true, recursive: true });
    }
  });

const assertConstraintFails = (statement: Effect.Effect<unknown, unknown>) =>
  Effect.gen(function* expectFailure() {
    const failure = yield* Effect.flip(statement);

    assert.isDefined(failure);
  });

layer(PostgresLive, { timeout: "2 minutes" })(
  "v0.13 schema foundations migration",
  (test) => {
    test.effect(
      "backfills legacy JSON consent manager secrets, enforces narrow ON DELETE SET NULL on consent_manager_withdrawals, replaces provider_webhook_deliveries_org_conn_idx non-partially, and enforces CHECK constraints",
      () =>
        Effect.gen(function* verifyUpgradeMigration() {
          const url = yield* emptyDatabase;
          const client = PgClient.layer({ url: Redacted.make(url) });

          yield* migrateBefore(url, TARGET_MIGRATION);

          yield* Effect.gen(function* seedPreUpgradeData() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              insert into organizations (
                id,
                name,
                consent_manager_secret_ciphertext,
                consent_manager_secret_prefix
              )
              values
                ('org_json', 'Json Secret Org', '{"keyVersion":2,"value":"rawCiphertextBase64Url"}', 'cmsec_json'),
                ('org_malformed', 'Malformed Secret Org', '{not-json', 'cmsec_bad'),
                ('org_overflow', 'Overflow Version Org', '{"keyVersion":999999999999,"value":"rawOverflowCiphertext"}', 'cmsec_ovf'),
                ('org_raw', 'Raw Secret Org', 'alreadyRawCiphertext', 'cmsec_raw'),
                ('org_none', 'No Secret Org', null, null)
            `;
          }).pipe(Effect.provide(client));

          yield* migrateFromOneReplica(url);
          yield* migrateFromOneReplica(url);

          yield* Effect.gen(function* verifyMigratedState() {
            const sql = yield* SqlClient.SqlClient;

            const orgRows = yield* sql<{
              readonly ciphertext: string | null;
              readonly id: string;
              readonly key_version: number | null;
            }>`
              select
                id,
                consent_manager_secret_ciphertext as ciphertext,
                consent_manager_secret_key_version as key_version
              from organizations
              where id in ('org_json', 'org_malformed', 'org_overflow', 'org_raw', 'org_none')
              order by id asc
            `;

            assert.deepStrictEqual(orgRows, [
              {
                ciphertext: "rawCiphertextBase64Url",
                id: "org_json",
                key_version: 2,
              },
              {
                ciphertext: "{not-json",
                id: "org_malformed",
                key_version: 1,
              },
              {
                ciphertext: null,
                id: "org_none",
                key_version: null,
              },
              {
                ciphertext: "rawOverflowCiphertext",
                id: "org_overflow",
                key_version: 1,
              },
              {
                ciphertext: "alreadyRawCiphertext",
                id: "org_raw",
                key_version: 1,
              },
            ]);

            yield* sql`
              insert into contacts (id, organization_id, email)
              values ('cnt_1', 'org_json', 'ada@acme.example')
            `;
            yield* sql`
              insert into consent_manager_withdrawals (organization_id, withdrawal_id, contact_id, occurred_at)
              values ('org_json', 'wd_1', 'cnt_1', now())
            `;
            yield* sql`
              delete from contacts where id = 'cnt_1'
            `;

            const [ledgerRow] = yield* sql<{
              readonly contact_id: string | null;
              readonly organization_id: string;
              readonly withdrawal_id: string;
            }>`
              select organization_id, withdrawal_id, contact_id
              from consent_manager_withdrawals
              where organization_id = 'org_json' and withdrawal_id = 'wd_1'
            `;

            assert.deepStrictEqual(ledgerRow, {
              contact_id: null,
              organization_id: "org_json",
              withdrawal_id: "wd_1",
            });

            const [idxRow] = yield* sql<{
              readonly indisvalid: boolean;
              readonly indpred: string | null;
            }>`
              select i.indisvalid, pg_get_expr(i.indpred, i.indrelid) as indpred
              from pg_index as i
              join pg_class as c on c.oid = i.indexrelid
              join pg_namespace as n on n.oid = c.relnamespace
              where n.nspname = 'public'
                and c.relname = 'provider_webhook_deliveries_org_conn_idx'
            `;

            assert.deepStrictEqual(idxRow, {
              indisvalid: true,
              indpred: null,
            });

            yield* assertConstraintFails(sql`
              update organizations
              set consent_manager_secret_key_version = 0
              where id = 'org_json'
            `);

            yield* assertConstraintFails(sql`
              update organizations
              set consent_manager_secret_key_version = null
              where id = 'org_json'
            `);

            yield* sql`
              insert into campaigns (id, organization_id, subject, from_email, html, status, recipients_total)
              values ('cmp_1', 'org_json', 'Hi', 'a@b.com', '<p>Hi</p>', 'draft', 0)
            `;
            yield* assertConstraintFails(sql`
              insert into campaign_recipients (organization_id, campaign_id, contact_id, email, email_hash, batch)
              values ('org_json', 'cmp_1', 'cnt_bad', 'a@b.com', 'not-a-sha256-hash', 0)
            `);
            yield* assertConstraintFails(sql`
              insert into campaign_totals (organization_id, campaign_id, tracked_delivered, untracked_delivered)
              values ('org_json', 'cmp_1', -1, 0)
            `);

            yield* sql`
              insert into lists (id, organization_id, name)
              values ('lst_1', 'org_json', 'News')
            `;
            yield* sql`
              insert into contacts (id, organization_id, email)
              values ('cnt_2', 'org_json', 'grace@acme.example')
            `;
            yield* assertConstraintFails(sql`
              insert into subscriptions (id, organization_id, list_id, contact_id, status, pending_signup_state)
              values ('sub_1', 'org_json', 'lst_1', 'cnt_2', 'pending', '["not-an-object"]'::jsonb)
            `);
          }).pipe(Effect.provide(client));
        })
    );
  }
);
