import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import { migrate } from "drizzle-orm/effect-postgres/migrator";
import { getTableConfig } from "drizzle-orm/pg-core";
import { Deferred, Duration, Effect, Fiber, Redacted } from "effect";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { Database, DatabaseLive } from "../src/database.ts";
import { migrateDatabase, migrateFrom } from "../src/migrate.ts";
import * as schema from "../src/schema.ts";
import { emptyDatabase, PostgresLive } from "./postgres.ts";

const MIGRATIONS_DIR = fileURLToPath(new URL("../migrations", import.meta.url));

const REPORT_MIGRATION = "20261203160641_campaign_reports_and_retention";

const SENDER_NAME_MIGRATION = "20261204175132_normalize_blank_sender_names";

const TRACKING_DOMAIN_UNIQUE_MIGRATION =
  "20261206130109_organizations_tracking_domain_unique";

const NEXT_DISPATCH_BATCH_MIGRATION =
  "20261220044427_campaign_next_dispatch_batch";

const REMOVE_CLOUDFLARE_EMAIL_MIGRATION =
  "20261220161910_remove_cloudflare_email_provider";

const REMOVE_MAILTRAP_MIGRATION = "20261221042233_remove_mailtrap_provider";

const MIGRATION_NAMES = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .toSorted();

const migrateFromOneReplica = (
  url: string,
  folder?: string,
  options?: { readonly lockTimeout?: string }
) =>
  (folder === undefined ? migrateDatabase : migrateFrom(folder, options)).pipe(
    Effect.provide(DatabaseLive),
    Effect.provide(PgClient.layer({ url: Redacted.make(url) }))
  );

const assertConstraintFails = (statement: Effect.Effect<unknown, unknown>) =>
  Effect.gen(function* failCheck() {
    const failure = yield* Effect.flip(statement);

    assert.isDefined(failure);
  });

const showRoleTimeouts = (url: string) =>
  Effect.gen(function* showTimeouts() {
    const sql = yield* SqlClient.SqlClient;

    const [statement] = yield* sql<{
      readonly statement_timeout: string;
    }>`show statement_timeout`;

    const [idleInTx] = yield* sql<{
      readonly idle_in_transaction_session_timeout: string;
    }>`show idle_in_transaction_session_timeout`;

    return {
      idleInTransaction: idleInTx?.idle_in_transaction_session_timeout,
      statement: statement?.statement_timeout,
    };
  }).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(url) })));

const withTempMigrationFolder = (
  prefix: string,
  name: string,
  statement: string
) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const root = mkdtempSync(path.join(tmpdir(), prefix));
      const migration = path.join(root, name);
      mkdirSync(migration);
      writeFileSync(path.join(migration, "migration.sql"), statement);

      return root;
    }),
    (root) =>
      Effect.sync(() => {
        rmSync(root, { force: true, recursive: true });
      })
  );

const withSlowMigrationFolder = withTempMigrationFolder(
  "mailquilt-slow-migration-",
  "20990101000000_slow_migration",
  "SELECT pg_sleep(0.3);--> statement-breakpoint\nCREATE TABLE slow_migration_check (id integer);\n"
);

const withBlockedMigrationFolder = withTempMigrationFolder(
  "mailquilt-blocked-migration-",
  "20990102000000_blocked_migration",
  "ALTER TABLE organizations ADD COLUMN lock_timeout_check text;\n"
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
    "creates every index and check constraint declared in schema.ts",
    () =>
      Effect.gen(function* verifySchemaIndexesAndChecks() {
        const url = yield* emptyDatabase;

        yield* migrateFromOneReplica(url);

        const { checks, indexes } = yield* Effect.gen(
          function* inspectCatalog() {
            const sql = yield* SqlClient.SqlClient;

            const indexRows = yield* sql<{ readonly indexname: string }>`
              select indexname
              from pg_indexes
              where schemaname = 'public'
            `;

            const checkRows = yield* sql<{ readonly conname: string }>`
              select c.conname
              from pg_constraint as c
              join pg_namespace as n on n.oid = c.connamespace
              where n.nspname = 'public' and c.contype = 'c'
            `;

            return {
              checks: new Set(checkRows.map((row) => row.conname)),
              indexes: new Set(indexRows.map((row) => row.indexname)),
            };
          }
        ).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(url) })));

        const tables = Object.values(schema);

        const missingIndexes: string[] = [];
        const missingChecks: string[] = [];

        for (const table of tables) {
          const config = getTableConfig(table);

          for (const idx of config.indexes) {
            if (
              idx.config.name !== undefined &&
              !indexes.has(idx.config.name)
            ) {
              missingIndexes.push(`${config.name}.${idx.config.name}`);
            }
          }

          for (const checkConstraint of config.checks) {
            if (!checks.has(checkConstraint.name)) {
              missingChecks.push(`${config.name}.${checkConstraint.name}`);
            }
          }
        }

        assert.deepStrictEqual(missingIndexes, []);
        assert.deepStrictEqual(missingChecks, []);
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

  test.effect(
    "validates every public constraint, drops redundant indexes, sets deferrable cascade on campaign_lists_list_fkey, adds nullable lists.last_imported_at, and pins search_path on DB functions",
    () =>
      Effect.gen(function* verifyConstraintValidationAndFunctionConfig() {
        const url = yield* emptyDatabase;

        yield* migrateFromOneReplica(url);

        const inspection = yield* Effect.gen(function* inspectPgCatalog() {
          const sql = yield* SqlClient.SqlClient;

          const unvalidated = yield* sql<{ readonly conname: string }>`
            select c.conname
            from pg_constraint as c
            join pg_namespace as n on n.oid = c.connamespace
            where n.nspname = 'public' and not c.convalidated
            order by c.conname
          `;

          const redundantIndexes = yield* sql<{ readonly indexname: string }>`
            select indexname
            from pg_indexes
            where schemaname = 'public'
              and indexname in (
                'delivery_events_campaign_id_idx',
                'subscriptions_list_id_id_idx'
              )
            order by indexname
          `;

          const [campaignListsFk] = yield* sql<{
            readonly confdeltype: string;
            readonly condeferrable: boolean;
            readonly condeferred: boolean;
            readonly convalidated: boolean;
          }>`
            select
              c.confdeltype::text as confdeltype,
              c.condeferrable,
              c.condeferred,
              c.convalidated
            from pg_constraint as c
            join pg_namespace as n on n.oid = c.connamespace
            where n.nspname = 'public'
              and c.conname = 'campaign_lists_list_fkey'
          `;

          const functions = yield* sql<{
            readonly proname: string;
            readonly proconfig: readonly string[] | null;
          }>`
            select p.proname, p.proconfig
            from pg_proc as p
            join pg_namespace as n on n.oid = p.pronamespace
            where n.nspname = 'public'
              and p.proname in (
                'ensure_organization_has_owner',
                'create_contact_event_partitions',
                'drop_contact_event_partitions',
                'create_delivery_event_partitions',
                'drop_delivery_event_partitions'
              )
            order by p.proname
          `;

          const [lastImportedAtColumn] = yield* sql<{
            readonly data_type: string;
            readonly is_nullable: string;
          }>`
            select data_type, is_nullable
            from information_schema.columns
            where table_schema = 'public'
              and table_name = 'lists'
              and column_name = 'last_imported_at'
          `;

          return {
            campaignListsFk,
            functions,
            lastImportedAtColumn,
            redundantIndexes: redundantIndexes.map((row) => row.indexname),
            unvalidated: unvalidated.map((row) => row.conname),
          };
        }).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(url) })));

        assert.deepStrictEqual(inspection.unvalidated, []);
        assert.deepStrictEqual(inspection.redundantIndexes, []);
        assert.deepStrictEqual(inspection.campaignListsFk, {
          condeferrable: true,
          condeferred: true,
          confdeltype: "c",
          convalidated: true,
        });
        assert.deepStrictEqual(inspection.lastImportedAtColumn, {
          data_type: "timestamp with time zone",
          is_nullable: "YES",
        });
        assert.strictEqual(inspection.functions.length, 5);

        for (const fn of inspection.functions) {
          assert.isNotNull(fn.proconfig);
          assert.include(
            fn.proconfig ?? [],
            "search_path=public, pg_catalog",
            `Expected ${fn.proname} to pin search_path`
          );
        }
      })
  );

  test.effect(
    "cascades campaign_lists when deleting a List while preserving Organization delete cascades",
    () =>
      Effect.gen(function* verifyCampaignListsForeignKeyBehavior() {
        const url = yield* emptyDatabase;
        const client = PgClient.layer({ url: Redacted.make(url) });

        yield* migrateFromOneReplica(url);

        yield* Effect.gen(function* exerciseDeletes() {
          const sql = yield* SqlClient.SqlClient;

          yield* sql`insert into organizations (id, name) values ('org_1', 'Acme')`;
          yield* sql`
            insert into lists (id, organization_id, name)
            values
              ('lst_targeted', 'org_1', 'Targeted'),
              ('lst_remaining', 'org_1', 'Remaining')
          `;
          yield* sql`
            insert into campaigns (id, organization_id, subject, from_email, html, status)
            values ('cmp_1', 'org_1', 'Hello', 'news@acme.example', '<p>Hi</p>', 'draft')
          `;
          yield* sql`
            insert into campaign_lists (organization_id, campaign_id, list_id, excluded)
            values
              ('org_1', 'cmp_1', 'lst_targeted', false),
              ('org_1', 'cmp_1', 'lst_remaining', false)
          `;

          yield* sql`delete from lists where id = 'lst_targeted'`;

          const remainingLists = yield* sql<{
            readonly id: string;
          }>`select id from lists order by id`;

          const remainingCampaignLists = yield* sql<{
            readonly campaign_id: string;
            readonly list_id: string;
          }>`select campaign_id, list_id from campaign_lists order by list_id`;

          assert.deepStrictEqual(remainingLists, [{ id: "lst_remaining" }]);
          assert.deepStrictEqual(remainingCampaignLists, [
            { campaign_id: "cmp_1", list_id: "lst_remaining" },
          ]);

          yield* sql`delete from organizations where id = 'org_1'`;

          const [counts] = yield* sql<{
            readonly campaign_lists: number;
            readonly campaigns: number;
            readonly lists: number;
            readonly organizations: number;
          }>`
            select
              (select count(*)::int from organizations) as organizations,
              (select count(*)::int from lists) as lists,
              (select count(*)::int from campaigns) as campaigns,
              (select count(*)::int from campaign_lists) as campaign_lists
          `;

          assert.deepStrictEqual(counts, {
            campaign_lists: 0,
            campaigns: 0,
            lists: 0,
            organizations: 0,
          });
        }).pipe(Effect.provide(client));
      })
  );

  test.effect(
    "sets 30s statement_timeout and idle_in_transaction_session_timeout for the role in that database only",
    () =>
      Effect.gen(function* setsDatabaseRoleTimeout() {
        const migrated = yield* emptyDatabase;
        const other = yield* emptyDatabase;

        yield* migrateFromOneReplica(migrated);

        assert.deepStrictEqual(yield* showRoleTimeouts(migrated), {
          idleInTransaction: "30s",
          statement: "30s",
        });
        assert.deepStrictEqual(yield* showRoleTimeouts(other), {
          idleInTransaction: "0",
          statement: "0",
        });
      })
  );

  test.effect(
    "runs a migration statement that takes longer than the role's statement_timeout, and restores the timeout afterwards",
    () =>
      Effect.gen(function* slowMigrationSucceeds() {
        const url = yield* emptyDatabase;

        yield* migrateFromOneReplica(url);

        yield* Effect.gen(function* setShortTimeout() {
          const sql = yield* SqlClient.SqlClient;

          yield* sql.unsafe(
            "do $$ begin execute format('alter role %I in database %I set statement_timeout = %L', current_user, current_database(), '100ms'); end $$"
          );
        }).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(url) })));

        const slowFolder = yield* withSlowMigrationFolder;

        const [after] = yield* Effect.all(
          [
            Effect.gen(function* migrateAndVerify() {
              yield* migrateFrom(slowFolder);

              const sql = yield* SqlClient.SqlClient;

              const [setting] = yield* sql<{
                readonly statement_timeout: string;
              }>`show statement_timeout`;

              const tables = yield* sql<{
                readonly exists: boolean;
              }>`select to_regclass('public.slow_migration_check') is not null as exists`;

              const timedOut = yield* sql`select pg_sleep(0.3)`.pipe(
                Effect.flip
              );

              return {
                exists: tables[0]?.exists,
                reason: timedOut.reason._tag,
                timeout: setting?.statement_timeout,
              };
            }).pipe(
              Effect.provide(DatabaseLive),
              Effect.provide(PgClient.layer({ url: Redacted.make(url) }))
            ),
            migrateFromOneReplica(url, slowFolder),
          ],
          { concurrency: "unbounded" }
        );

        assert.strictEqual(after.exists, true);
        assert.strictEqual(after.timeout, "100ms");
        assert.strictEqual(after.reason, "StatementTimeoutError");
      })
  );

  test.effect(
    "fails with a lock-timeout error when a migration is blocked by an incompatible table lock",
    () =>
      Effect.gen(function* blockedMigrationTimesOut() {
        const url = yield* emptyDatabase;

        yield* migrateFromOneReplica(url);

        const blockedFolder = yield* withBlockedMigrationFolder;
        const lockHeld = yield* Deferred.make<undefined>();
        const releaseLock = yield* Deferred.make<undefined>();

        const locker = yield* Effect.gen(function* holdTableLock() {
          const sql = yield* SqlClient.SqlClient;

          yield* sql.withTransaction(
            Effect.gen(function* lockOrganizations() {
              yield* sql`lock table organizations in access share mode`;
              yield* Deferred.succeed(lockHeld, undefined);
              yield* Deferred.await(releaseLock);
            })
          );
        }).pipe(
          Effect.provide(PgClient.layer({ url: Redacted.make(url) })),
          Effect.orDie,
          Effect.forkChild
        );

        yield* Deferred.await(lockHeld);

        const error = yield* migrateFromOneReplica(url, blockedFolder, {
          lockTimeout: "100ms",
        }).pipe(
          Effect.flip,
          Effect.ensuring(
            Deferred.succeed(releaseLock, undefined).pipe(
              Effect.andThen(Fiber.join(locker))
            )
          )
        );

        assert.strictEqual(error._tag, "EffectDrizzleQueryError");
        assert.match(String(error.cause), /lock timeout/iu);
      })
  );

  test.effect(
    "sets lock_timeout after acquiring the migration advisory lock so a replica waiting on another migration does not time out",
    () =>
      Effect.gen(function* waitsOnAdvisoryLockPastLockTimeout() {
        const url = yield* emptyDatabase;

        yield* migrateFromOneReplica(url);

        const advisoryHeld = yield* Deferred.make<undefined>();

        const holder = yield* Effect.gen(function* holdAdvisoryLock() {
          const sql = yield* SqlClient.SqlClient;

          yield* sql.withTransaction(
            Effect.gen(function* lockFor250ms() {
              yield* sql`select pg_advisory_xact_lock(4242001)`;
              yield* Deferred.succeed(advisoryHeld, undefined);
              yield* TestClock.withLive(Effect.sleep(Duration.millis(250)));
            })
          );
        }).pipe(
          Effect.provide(PgClient.layer({ url: Redacted.make(url) })),
          Effect.orDie,
          Effect.forkChild
        );

        yield* Deferred.await(advisoryHeld);

        const emptyFolder = yield* withTempMigrationFolder(
          "mailquilt-noop-migration-",
          "20990103000000_noop_migration",
          "SELECT 1;\n"
        );

        yield* migrateFromOneReplica(url, emptyFolder, {
          lockTimeout: "100ms",
        });

        yield* Fiber.join(holder);
      })
  );

  test.effect(
    "normalizes stored empty and whitespace-only sender names to NULL",
    () =>
      Effect.gen(function* normalizeBlankSenderNames() {
        const url = yield* emptyDatabase;
        const client = PgClient.layer({ url: Redacted.make(url) });

        const priorDir = mkdtempSync(
          path.join(tmpdir(), "mailquilt-sender-name-migrations-")
        );

        try {
          for (const name of MIGRATION_NAMES) {
            if (name < SENDER_NAME_MIGRATION) {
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

          yield* Effect.gen(function* seedBlankSenderNames() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`insert into organizations (id, name) values ('org_1', 'Acme')`;
            yield* sql`
              insert into provider_connections (id, organization_id, name, provider, from_email, from_name, settings)
              values
                ('pcn_empty', 'org_1', 'Empty', 'smtp', 'a@example.com', '', '{"host":"smtp.example.com","port":587,"security":"starttls"}'::jsonb),
                ('pcn_spaces', 'org_1', 'Spaces', 'smtp', 'b@example.com', '   ', '{"host":"smtp.example.com","port":587,"security":"starttls"}'::jsonb),
                ('pcn_named', 'org_1', 'Named', 'smtp', 'c@example.com', 'Acme', '{"host":"smtp.example.com","port":587,"security":"starttls"}'::jsonb)
            `;
            yield* sql`
              insert into campaigns (id, organization_id, subject, from_email, from_name, html, status)
              values
                ('cmp_empty', 'org_1', 'Empty', 'a@example.com', '', '<p>Hi</p>', 'draft'),
                ('cmp_spaces', 'org_1', 'Spaces', 'b@example.com', E' \t\n ', '<p>Hi</p>', 'draft'),
                ('cmp_named', 'org_1', 'Named', 'c@example.com', 'Acme', '<p>Hi</p>', 'draft')
            `;
            yield* sql`
              insert into instance (id, sign_up, system_mailer_from_email, system_mailer_from_name, system_mailer_smtp)
              values (true, 'invite-only', 'accounts@example.com', '  ', '{"host":"smtp.example.com","port":587,"security":"starttls"}'::jsonb)
            `;
          }).pipe(Effect.provide(client));

          yield* migrateFromOneReplica(url);

          const result = yield* Effect.gen(function* readNormalized() {
            const sql = yield* SqlClient.SqlClient;

            const connections = yield* sql<{
              readonly id: string;
              readonly from_name: string | null;
            }>`select id, from_name from provider_connections order by id`;

            const campaignRows = yield* sql<{
              readonly id: string;
              readonly from_name: string | null;
            }>`select id, from_name from campaigns order by id`;

            const instanceRows = yield* sql<{
              readonly system_mailer_from_name: string | null;
            }>`select system_mailer_from_name from instance`;

            return { campaignRows, connections, instanceRows };
          }).pipe(Effect.provide(client));

          assert.deepStrictEqual(result.connections, [
            { from_name: null, id: "pcn_empty" },
            { from_name: "Acme", id: "pcn_named" },
            { from_name: null, id: "pcn_spaces" },
          ]);
          assert.deepStrictEqual(result.campaignRows, [
            { from_name: null, id: "cmp_empty" },
            { from_name: "Acme", id: "cmp_named" },
            { from_name: null, id: "cmp_spaces" },
          ]);
          assert.deepStrictEqual(result.instanceRows, [
            { system_mailer_from_name: null },
          ]);
        } finally {
          rmSync(priorDir, { force: true, recursive: true });
        }
      })
  );

  test.effect(
    "indexes 7-day soft-bounce counts by (organization_id, lower(email), soft_bounced_at) on campaign_recipients and confirmation_deliveries",
    () =>
      Effect.gen(function* verifySoftBounceIndexPlans() {
        const url = yield* emptyDatabase;

        yield* migrateFromOneReplica(url);

        interface PlanNode {
          readonly "Node Type": string;
          readonly "Index Name"?: string;
          readonly "Index Cond"?: string;
          readonly Filter?: string;
          readonly Plans?: readonly PlanNode[];
        }

        const findIndexNode = (root: PlanNode, indexName: string) => {
          const stack: PlanNode[] = [root];

          for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
            if (node["Index Name"] === indexName) {
              return node;
            }

            for (const child of node.Plans ?? []) {
              stack.push(child);
            }
          }
        };

        const plans = yield* Effect.gen(function* explainSoftBounceCounts() {
          const sql = yield* SqlClient.SqlClient;

          return yield* sql.withTransaction(
            Effect.gen(function* explainWithSeqScanDisabled() {
              yield* sql`set local enable_seqscan = off`;

              const [campaignExplain] = yield* sql<{
                readonly "QUERY PLAN": readonly { readonly Plan: PlanNode }[];
              }>`
                explain (format json)
                select count(*)
                from campaign_recipients r
                where r.organization_id = 'org_1'
                  and r.soft_bounced_at is not null
                  and r.soft_bounced_at > now() - make_interval(days => 7)
                  and lower(r.email) = lower('Alice@Example.com')
              `;

              const [confirmationExplain] = yield* sql<{
                readonly "QUERY PLAN": readonly { readonly Plan: PlanNode }[];
              }>`
                explain (format json)
                select count(*)
                from confirmation_deliveries d
                where d.organization_id = 'org_1'
                  and d.soft_bounced_at is not null
                  and d.soft_bounced_at > now() - make_interval(days => 7)
                  and lower(d.email) = lower('Alice@Example.com')
              `;

              return {
                campaignPlan: campaignExplain?.["QUERY PLAN"][0]?.Plan,
                confirmationPlan: confirmationExplain?.["QUERY PLAN"][0]?.Plan,
              };
            })
          );
        }).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(url) })));

        assert.isDefined(plans.campaignPlan);
        assert.isDefined(plans.confirmationPlan);

        const campaignIndexNode = findIndexNode(
          plans.campaignPlan,
          "campaign_recipients_soft_bounces_idx"
        );

        const confirmationIndexNode = findIndexNode(
          plans.confirmationPlan,
          "confirmation_deliveries_soft_bounces_idx"
        );

        assert.isDefined(campaignIndexNode);
        assert.include(campaignIndexNode["Index Cond"] ?? "", "lower(email)");
        assert.isUndefined(campaignIndexNode.Filter);

        assert.isDefined(confirmationIndexNode);
        assert.include(
          confirmationIndexNode["Index Cond"] ?? "",
          "lower(email)"
        );
        assert.isUndefined(confirmationIndexNode.Filter);
      })
  );

  test.effect(
    "deduplicates duplicate Organization tracking domains before creating the unique index",
    () =>
      Effect.gen(function* deduplicateTrackingDomains() {
        const url = yield* emptyDatabase;
        const client = PgClient.layer({ url: Redacted.make(url) });

        const priorDir = mkdtempSync(
          path.join(tmpdir(), "mailquilt-tracking-domain-migrations-")
        );

        try {
          for (const name of MIGRATION_NAMES) {
            if (name < TRACKING_DOMAIN_UNIQUE_MIGRATION) {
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

          yield* Effect.gen(function* seedDuplicateTrackingDomains() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              insert into organizations (id, name, tracking_domain, created_at)
              values
                ('org_early', 'Early', 'track.example.com', '2026-01-01T00:00:00Z'),
                ('org_later', 'Later', 'track.example.com', '2026-01-02T00:00:00Z'),
                ('org_tie_b', 'Tie B', 'tie.example.com', '2026-01-03T00:00:00Z'),
                ('org_tie_a', 'Tie A', 'tie.example.com', '2026-01-03T00:00:00Z'),
                ('org_unique', 'Unique', 'other.example.com', '2026-01-04T00:00:00Z'),
                ('org_null', 'Unset', null, '2026-01-05T00:00:00Z')
            `;
          }).pipe(Effect.provide(client));

          yield* migrateFromOneReplica(url);

          const result = yield* Effect.gen(function* readDeduplicated() {
            const sql = yield* SqlClient.SqlClient;

            const organizations = yield* sql<{
              readonly id: string;
              readonly tracking_domain: string | null;
            }>`select id, tracking_domain from organizations order by id`;

            const uniqueIndexes = yield* sql<{
              readonly indexname: string;
              readonly indisunique: boolean;
            }>`
              select c.relname as indexname, i.indisunique
              from pg_index as i
              join pg_class as c on c.oid = i.indexrelid
              join pg_namespace as n on n.oid = c.relnamespace
              where n.nspname = 'public'
                and c.relname = 'organizations_tracking_domain_unique'
            `;

            return { organizations, uniqueIndexes };
          }).pipe(Effect.provide(client));

          assert.deepStrictEqual(result.organizations, [
            { id: "org_early", tracking_domain: "track.example.com" },
            { id: "org_later", tracking_domain: null },
            { id: "org_null", tracking_domain: null },
            { id: "org_tie_a", tracking_domain: "tie.example.com" },
            { id: "org_tie_b", tracking_domain: null },
            { id: "org_unique", tracking_domain: "other.example.com" },
          ]);
          assert.deepStrictEqual(result.uniqueIndexes, [
            {
              indexname: "organizations_tracking_domain_unique",
              indisunique: true,
            },
          ]);
        } finally {
          rmSync(priorDir, { force: true, recursive: true });
        }
      })
  );

  test.effect(
    "enforces Campaign pause_reason/pause_detail and sample-first CHECK constraints",
    () =>
      Effect.gen(function* guardrailCheckConstraints() {
        const url = yield* emptyDatabase;

        yield* migrateFromOneReplica(url);

        const client = PgClient.layer({ url: Redacted.make(url) });

        yield* Effect.gen(function* runChecks() {
          const sql = yield* SqlClient.SqlClient;

          yield* sql`
            insert into organizations (id, name)
            values ('org_guard', 'Guard Org')
          `;

          yield* assertConstraintFails(sql`
            insert into campaigns (id, organization_id, subject, from_email, html, status, pause_reason)
            values ('cmp_bad_reason', 'org_guard', 'S', 'a@b.com', '<p>Hi</p>', 'paused', 'unknown')
          `);

          yield* assertConstraintFails(sql`
            insert into campaigns (id, organization_id, subject, from_email, html, status, pause_reason, pause_detail)
            values ('cmp_missing_detail', 'org_guard', 'S', 'a@b.com', '<p>Hi</p>', 'paused', 'complaint-rate', null)
          `);

          yield* assertConstraintFails(sql`
            insert into campaigns (id, organization_id, subject, from_email, html, status, pause_reason, pause_detail)
            values ('cmp_orphan_detail', 'org_guard', 'S', 'a@b.com', '<p>Hi</p>', 'paused', null, 'stray detail')
          `);

          yield* assertConstraintFails(sql`
            insert into campaigns (id, organization_id, subject, from_email, html, status, pause_reason, pause_detail)
            values ('cmp_manual_detail', 'org_guard', 'S', 'a@b.com', '<p>Hi</p>', 'paused', 'manual', 'should be null')
          `);

          yield* assertConstraintFails(sql`
            insert into campaigns (id, organization_id, subject, from_email, html, status, sample_first, sample_size)
            values ('cmp_zero_sample', 'org_guard', 'S', 'a@b.com', '<p>Hi</p>', 'sending', true, 0)
          `);

          yield* assertConstraintFails(sql`
            insert into campaigns (id, organization_id, subject, from_email, html, status, sample_first, sample_size)
            values ('cmp_sample_without_flag', 'org_guard', 'S', 'a@b.com', '<p>Hi</p>', 'sending', false, 100)
          `);

          yield* sql`
            insert into campaigns (id, organization_id, subject, from_email, html, status, pause_reason, pause_detail, sample_first, sample_size, sample_evaluate_at, sample_evaluated_at)
            values (
              'cmp_valid_guard',
              'org_guard',
              'S',
              'a@b.com',
              '<p>Hi</p>',
              'paused',
              'sample-failed',
              'Sample hard-bounce rate reached 5.8% (14 of 240 sample recipients, limit: 5%).',
              true,
              240,
              now(),
              now()
            )
          `;
        }).pipe(Effect.provide(client));
      })
  );

  test.effect(
    "enforces per-link click constraints, leading non-partial FK indexes, and Campaign delete cascades",
    () =>
      Effect.gen(function* perLinkClickConstraintsAndIndexes() {
        const url = yield* emptyDatabase;

        yield* migrateFromOneReplica(url);

        const client = PgClient.layer({ url: Redacted.make(url) });

        yield* Effect.gen(function* runChecks() {
          const sql = yield* SqlClient.SqlClient;
          const validHash = "a".repeat(64);

          yield* sql`
            insert into organizations (id, name)
            values ('org_links', 'Links Org')
          `;
          yield* sql`
            insert into campaigns (id, organization_id, subject, from_email, html, status)
            values ('cmp_links', 'org_links', 'S', 'a@b.com', '<p>Hi</p>', 'sent')
          `;

          yield* assertConstraintFails(sql`
            insert into campaign_link_clicks (organization_id, campaign_id, url_hash, url, total_clicks, unique_clicks)
            values ('org_links', 'cmp_links', ${validHash}, 'https://example.com', 1, 2)
          `);

          yield* assertConstraintFails(sql`
            insert into campaign_link_clicks (organization_id, campaign_id, url_hash, url, total_clicks, unique_clicks)
            values ('org_links', 'cmp_links', ${validHash}, '', 1, 1)
          `);

          yield* assertConstraintFails(sql`
            insert into campaign_link_clicks (organization_id, campaign_id, url_hash, url, total_clicks, unique_clicks)
            values ('org_links', 'cmp_links', 'short', 'https://example.com', 1, 1)
          `);

          yield* assertConstraintFails(sql`
            insert into campaign_recipient_link_clicks (organization_id, campaign_id, contact_id, url_hash)
            values ('org_links', 'cmp_links', 'cnt_1', 'short')
          `);

          yield* sql`
            insert into campaign_link_clicks (organization_id, campaign_id, url_hash, url, total_clicks, unique_clicks)
            values ('org_links', 'cmp_links', ${validHash}, 'https://example.com', 2, 1)
          `;
          yield* sql`
            insert into campaign_recipient_link_clicks (organization_id, campaign_id, contact_id, url_hash)
            values ('org_links', 'cmp_links', 'cnt_1', ${validHash})
          `;

          const fkIndexes = yield* sql<{
            readonly table_name: string;
            readonly conname: string;
            readonly has_leading_index: boolean;
          }>`
            select
              t.relname as table_name,
              c.conname,
              exists (
                select 1
                from pg_index as i
                where i.indrelid = c.conrelid
                  and i.indisvalid
                  and i.indpred is null
                  and (string_to_array(i.indkey::text, ' ')::int2[])[1:array_length(c.conkey, 1)] = c.conkey::int2[]
              ) as has_leading_index
            from pg_constraint as c
            join pg_class as t on t.oid = c.conrelid
            join pg_namespace as n on n.oid = t.relnamespace
            where n.nspname = 'public'
              and c.contype = 'f'
              and t.relname in ('campaign_link_clicks', 'campaign_recipient_link_clicks')
            order by t.relname, c.conname
          `;

          assert.deepStrictEqual(fkIndexes, [
            {
              conname: "campaign_link_clicks_campaign_fkey",
              has_leading_index: true,
              table_name: "campaign_link_clicks",
            },
            {
              conname: "campaign_recipient_link_clicks_campaign_fkey",
              has_leading_index: true,
              table_name: "campaign_recipient_link_clicks",
            },
          ]);

          yield* sql`
            delete from campaigns
            where organization_id = 'org_links' and id = 'cmp_links'
          `;

          const [afterCascade] = yield* sql<{
            readonly link_clicks: number;
            readonly recipient_link_clicks: number;
          }>`
            select
              (select count(*)::int from campaign_link_clicks where organization_id = 'org_links') as link_clicks,
              (select count(*)::int from campaign_recipient_link_clicks where organization_id = 'org_links') as recipient_link_clicks
          `;

          assert.deepStrictEqual(afterCascade, {
            link_clicks: 0,
            recipient_link_clicks: 0,
          });
        }).pipe(Effect.provide(client));
      })
  );

  test.effect(
    "adds campaigns.next_dispatch_batch with non-negative check and backfills in-flight sending Campaigns on upgrade",
    () =>
      Effect.gen(function* nextDispatchBatchUpgrade() {
        const url = yield* emptyDatabase;

        const migrationIndex = MIGRATION_NAMES.indexOf(
          NEXT_DISPATCH_BATCH_MIGRATION
        );

        assert.isAbove(migrationIndex, 0);

        const beforeDir = mkdtempSync(
          path.join(tmpdir(), "mailquilt-before-next-dispatch-")
        );

        try {
          for (const name of MIGRATION_NAMES.slice(0, migrationIndex)) {
            cpSync(
              path.join(MIGRATIONS_DIR, name),
              path.join(beforeDir, name),
              { recursive: true }
            );
          }

          yield* migrateFromOneReplica(url, beforeDir);

          const client = PgClient.layer({ url: Redacted.make(url) });

          yield* Effect.gen(function* seedPreUpgradeCampaigns() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              insert into organizations (id, name)
              values ('org_upgrade', 'Upgrade Org')
            `;
            yield* sql`
              insert into campaigns (id, organization_id, subject, from_email, html, status, recipients_total)
              values
                ('cmp_draft', 'org_upgrade', 'Draft', 'a@b.com', '<p>D</p>', 'draft', 0),
                ('cmp_sending', 'org_upgrade', 'Sending', 'a@b.com', '<p>S</p>', 'sending', 600)
            `;
            yield* sql`
              insert into campaigns (id, organization_id, subject, from_email, html, status, recipients_total, sample_first, sample_size)
              values
                ('cmp_sample_sending', 'org_upgrade', 'Sample', 'a@b.com', '<p>M</p>', 'sending', 600, true, 200)
            `;
            yield* sql`
              insert into campaign_recipients (organization_id, campaign_id, contact_id, email, batch, is_sample)
              values
                ('org_upgrade', 'cmp_sending', 'cnt_0', '0@b.com', 0, false),
                ('org_upgrade', 'cmp_sending', 'cnt_5', '5@b.com', 5, false),
                ('org_upgrade', 'cmp_sample_sending', 'cnt_s0', 's0@b.com', 0, true),
                ('org_upgrade', 'cmp_sample_sending', 'cnt_s1', 's1@b.com', 1, true),
                ('org_upgrade', 'cmp_sample_sending', 'cnt_r2', 'r2@b.com', 2, false),
                ('org_upgrade', 'cmp_sample_sending', 'cnt_r5', 'r5@b.com', 5, false)
            `;
          }).pipe(Effect.provide(client));

          yield* migrateFromOneReplica(url);

          yield* Effect.gen(function* verifyBackfillAndConstraint() {
            const sql = yield* SqlClient.SqlClient;

            const rows = yield* sql<{
              readonly id: string;
              readonly next_dispatch_batch: number;
            }>`
              select id, next_dispatch_batch
              from campaigns
              where organization_id = 'org_upgrade'
              order by id asc
            `;

            assert.deepStrictEqual(rows, [
              { id: "cmp_draft", next_dispatch_batch: 0 },
              { id: "cmp_sample_sending", next_dispatch_batch: 2 },
              { id: "cmp_sending", next_dispatch_batch: 6 },
            ]);

            yield* assertConstraintFails(sql`
              update campaigns
              set next_dispatch_batch = -1
              where id = 'cmp_draft'
            `);
          }).pipe(Effect.provide(client));
        } finally {
          rmSync(beforeDir, { force: true, recursive: true });
        }
      })
  );

  test.effect(
    "cleans up legacy Cloudflare Email connections and System Mailer rows before tightening provider check constraints",
    () =>
      Effect.gen(function* removeCloudflareEmailUpgrade() {
        const url = yield* emptyDatabase;

        const migrationIndex = MIGRATION_NAMES.indexOf(
          REMOVE_CLOUDFLARE_EMAIL_MIGRATION
        );

        assert.isAbove(migrationIndex, 0);

        const beforeDir = mkdtempSync(
          path.join(tmpdir(), "mailquilt-before-remove-cf-email-")
        );

        try {
          for (const name of MIGRATION_NAMES.slice(0, migrationIndex)) {
            cpSync(
              path.join(MIGRATIONS_DIR, name),
              path.join(beforeDir, name),
              { recursive: true }
            );
          }

          yield* migrateFromOneReplica(url, beforeDir);

          const client = PgClient.layer({ url: Redacted.make(url) });

          yield* Effect.gen(function* seedLegacyCloudflareEmail() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              insert into organizations (id, name)
              values ('org_cf', 'Cloudflare Legacy Org')
            `;
            yield* sql`
              insert into provider_connections (id, organization_id, name, provider, from_email, settings, credentials, credentials_key_version)
              values
                ('pcn_cf', 'org_cf', 'Legacy Cloudflare', 'cloudflare', 'news@acme.example', '{"accountId":"023e105f4ecef8ad9ca31a8372d0c353"}'::jsonb, 'sealed', 1),
                ('pcn_smtp', 'org_cf', 'Keep SMTP', 'smtp', 'news@acme.example', '{"host":"smtp.mx.cloudflare.net","port":465,"security":"tls"}'::jsonb, 'sealed', 1)
            `;
            yield* sql`
              insert into instance (id, sign_up, system_mailer_from_name, system_mailer_from_email, system_mailer_provider, system_mailer_settings, system_mailer_credentials, system_mailer_credentials_key_version)
              values (true, 'invite-only', 'Mailquilt', 'accounts@acme.example', 'cloudflare', '{"accountId":"023e105f4ecef8ad9ca31a8372d0c353"}'::jsonb, 'sealed', 1)
            `;
          }).pipe(Effect.provide(client));

          yield* migrateFromOneReplica(url);

          yield* Effect.gen(function* verifyCleanupAndConstraints() {
            const sql = yield* SqlClient.SqlClient;

            const connections = yield* sql<{
              readonly id: string;
              readonly provider: string;
            }>`
              select id, provider
              from provider_connections
              where organization_id = 'org_cf'
              order by id asc
            `;

            assert.deepStrictEqual(connections, [
              { id: "pcn_smtp", provider: "smtp" },
            ]);

            const [inst] = yield* sql<{
              readonly system_mailer_credentials: string | null;
              readonly system_mailer_credentials_key_version: number | null;
              readonly system_mailer_from_email: string | null;
              readonly system_mailer_from_name: string | null;
              readonly system_mailer_provider: string | null;
              readonly system_mailer_settings: unknown;
            }>`
              select
                system_mailer_from_name,
                system_mailer_from_email,
                system_mailer_provider,
                system_mailer_settings,
                system_mailer_credentials,
                system_mailer_credentials_key_version
              from instance
            `;

            assert.deepStrictEqual(inst, {
              system_mailer_credentials: null,
              system_mailer_credentials_key_version: null,
              system_mailer_from_email: null,
              system_mailer_from_name: null,
              system_mailer_provider: null,
              system_mailer_settings: null,
            });

            yield* assertConstraintFails(sql`
              insert into provider_connections (id, organization_id, name, provider, from_email, settings, credentials, credentials_key_version)
              values ('pcn_bad', 'org_cf', 'Bad', 'cloudflare', 'news@acme.example', '{}'::jsonb, 'sealed', 1)
            `);

            yield* assertConstraintFails(sql`
              update instance
              set
                system_mailer_from_email = 'accounts@acme.example',
                system_mailer_provider = 'cloudflare',
                system_mailer_settings = '{}'::jsonb,
                system_mailer_credentials = 'sealed',
                system_mailer_credentials_key_version = 1
            `);
          }).pipe(Effect.provide(client));
        } finally {
          rmSync(beforeDir, { force: true, recursive: true });
        }
      })
  );

  test.effect(
    "cleans up legacy Mailtrap connections and dependent references before tightening provider check constraint",
    () =>
      Effect.gen(function* removeMailtrapUpgrade() {
        const url = yield* emptyDatabase;

        const migrationIndex = MIGRATION_NAMES.indexOf(
          REMOVE_MAILTRAP_MIGRATION
        );

        assert.isAbove(migrationIndex, 0);

        const beforeDir = mkdtempSync(
          path.join(tmpdir(), "mailquilt-before-remove-mailtrap-")
        );

        try {
          for (const name of MIGRATION_NAMES.slice(0, migrationIndex)) {
            cpSync(
              path.join(MIGRATIONS_DIR, name),
              path.join(beforeDir, name),
              { recursive: true }
            );
          }

          yield* migrateFromOneReplica(url, beforeDir);

          const client = PgClient.layer({ url: Redacted.make(url) });

          yield* Effect.gen(function* seedLegacyMailtrap() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              insert into organizations (id, name)
              values ('org_mt', 'Mailtrap Legacy Org')
            `;
            yield* sql`
              insert into provider_connections (id, organization_id, name, provider, from_email, settings, credentials, credentials_key_version)
              values
                ('pcn_mt', 'org_mt', 'Legacy Mailtrap', 'mailtrap', 'news@acme.example', '{"domainId":42,"stream":"bulk","webhookConfigured":true}'::jsonb, 'sealed', 1),
                ('pcn_smtp_mt', 'org_mt', 'Keep SMTP', 'smtp', 'news@acme.example', '{"host":"smtp.example.com","port":587,"security":"starttls"}'::jsonb, 'sealed', 1)
            `;
            yield* sql`
              insert into campaigns (id, organization_id, subject, from_email, provider_connection_id, html)
              values ('cmp_mt', 'org_mt', 'Legacy campaign', 'news@acme.example', 'pcn_mt', '<p>hi</p>')
            `;
            yield* sql`
              insert into lists (id, organization_id, name, confirmation_provider_connection_id)
              values ('lst_mt', 'org_mt', 'Legacy list', 'pcn_mt')
            `;
            yield* sql`
              insert into transactional_messages (id, organization_id, to_email, from_email, subject, html, text, provider_connection_id)
              values ('trx_mt', 'org_mt', 'alice@example.com', 'news@acme.example', 'Hi', '<p>hi</p>', 'hi', 'pcn_mt')
            `;
            yield* sql`
              insert into automations (id, organization_id, name, draft_definition, provider_connection_id)
              values ('aut_mt', 'org_mt', 'Legacy automation', '{"steps":[],"trigger":{"kind":"list_joined","listId":"lst_mt"}}'::jsonb, 'pcn_mt')
            `;
            yield* sql`
              insert into send_slots (organization_id, provider_connection_id, next_at)
              values ('org_mt', 'pcn_mt', now())
            `;
          }).pipe(Effect.provide(client));

          yield* migrateFromOneReplica(url);

          yield* Effect.gen(function* verifyCleanupAndConstraints() {
            const sql = yield* SqlClient.SqlClient;

            const connections = yield* sql<{
              readonly id: string;
              readonly provider: string;
            }>`
              select id, provider
              from provider_connections
              where organization_id = 'org_mt'
              order by id asc
            `;

            assert.deepStrictEqual(connections, [
              { id: "pcn_smtp_mt", provider: "smtp" },
            ]);

            const [campaign] = yield* sql<{
              readonly organization_id: string;
              readonly provider_connection_id: string | null;
            }>`
              select organization_id, provider_connection_id
              from campaigns
              where id = 'cmp_mt'
            `;

            assert.deepStrictEqual(campaign, {
              organization_id: "org_mt",
              provider_connection_id: null,
            });

            const [list] = yield* sql<{
              readonly confirmation_provider_connection_id: string | null;
              readonly organization_id: string;
            }>`
              select organization_id, confirmation_provider_connection_id
              from lists
              where id = 'lst_mt'
            `;

            assert.deepStrictEqual(list, {
              confirmation_provider_connection_id: null,
              organization_id: "org_mt",
            });

            const [trx] = yield* sql<{
              readonly organization_id: string;
              readonly provider_connection_id: string | null;
            }>`
              select organization_id, provider_connection_id
              from transactional_messages
              where id = 'trx_mt'
            `;

            assert.deepStrictEqual(trx, {
              organization_id: "org_mt",
              provider_connection_id: null,
            });

            const [automation] = yield* sql<{
              readonly organization_id: string;
              readonly provider_connection_id: string | null;
            }>`
              select organization_id, provider_connection_id
              from automations
              where id = 'aut_mt'
            `;

            assert.deepStrictEqual(automation, {
              organization_id: "org_mt",
              provider_connection_id: null,
            });

            const slots = yield* sql<{
              readonly provider_connection_id: string;
            }>`
              select provider_connection_id
              from send_slots
              where organization_id = 'org_mt'
            `;

            assert.deepStrictEqual(slots, []);

            yield* assertConstraintFails(sql`
              insert into provider_connections (id, organization_id, name, provider, from_email, settings, credentials, credentials_key_version)
              values ('pcn_bad_mt', 'org_mt', 'Bad', 'mailtrap', 'news@acme.example', '{}'::jsonb, 'sealed', 1)
            `);
          }).pipe(Effect.provide(client));
        } finally {
          rmSync(beforeDir, { force: true, recursive: true });
        }
      })
  );

  test.effect(
    "widens instance_system_mailer_provider_check to accept mailgun, postmark, and sendgrid with required credentials",
    () =>
      Effect.gen(function* systemMailerAllProvidersMigration() {
        const url = yield* emptyDatabase;

        yield* migrateFromOneReplica(url);

        const client = PgClient.layer({
          maxConnections: 1,
          url: Redacted.make(url),
        });

        yield* Effect.gen(function* verifyProviderConstraint() {
          const sql = yield* SqlClient.SqlClient;

          yield* sql`
            insert into instance (id, sign_up)
            values (true, 'invite-only')
          `;

          for (const provider of ["mailgun", "postmark", "sendgrid"] as const) {
            yield* sql`
              update instance
              set
                system_mailer_from_email = 'accounts@acme.example',
                system_mailer_provider = ${provider},
                system_mailer_settings = '{}'::jsonb,
                system_mailer_credentials = 'sealed',
                system_mailer_credentials_key_version = 1
              where id = true
            `;

            yield* assertConstraintFails(sql`
              update instance
              set
                system_mailer_from_email = 'accounts@acme.example',
                system_mailer_provider = ${provider},
                system_mailer_settings = '{}'::jsonb,
                system_mailer_credentials = null,
                system_mailer_credentials_key_version = null
              where id = true
            `);
          }

          yield* assertConstraintFails(sql`
            update instance
            set
              system_mailer_from_email = 'accounts@acme.example',
              system_mailer_provider = 'cloudflare',
              system_mailer_settings = '{}'::jsonb,
              system_mailer_credentials = 'sealed',
              system_mailer_credentials_key_version = 1
            where id = true
          `);
        }).pipe(Effect.provide(client));
      })
  );

  test.effect(
    "enables btree_gin, creates expand-only performance indexes across partitioned child tables, and sets fillfactor/autovacuum reloptions on hot tables",
    () =>
      Effect.gen(function* verifyPerformanceMigration() {
        const url = yield* emptyDatabase;

        yield* migrateFromOneReplica(url);

        const inspection = yield* Effect.gen(function* inspectPerfObjects() {
          const sql = yield* SqlClient.SqlClient;

          const extensions = yield* sql<{ readonly extname: string }>`
            select extname
            from pg_extension
            where extname in ('btree_gin', 'pg_trgm')
            order by extname
          `;

          const tableOptions = yield* sql<{
            readonly relname: string;
            readonly reloptions: readonly string[] | null;
          }>`
            select c.relname, c.reloptions
            from pg_class as c
            join pg_namespace as n on n.oid = c.relnamespace
            where n.nspname = 'public'
              and c.relname in (
                'billing_usage_periods',
                'campaign_totals',
                'campaigns',
                'send_slots'
              )
            order by c.relname
          `;

          const childEventIndexes = yield* sql<{
            readonly tablename: string;
            readonly indexdef: string;
          }>`
            select tablename, indexdef
            from pg_indexes
            where schemaname = 'public'
              and tablename ~ '^contact_events_[0-9]{4}_[0-9]{2}$'
              and indexdef like '%(organization_id, name, occurred_at, contact_id)%'
            order by tablename
          `;

          const existingContactsIndexes = yield* sql<{
            readonly indexname: string;
          }>`
            select indexname
            from pg_indexes
            where schemaname = 'public'
              and tablename = 'contacts'
              and indexname in (
                'contacts_address_flags_gin_idx',
                'contacts_email_trgm_idx',
                'contacts_org_address_flags_gin_idx',
                'contacts_org_email_trgm_idx',
                'contacts_org_id_flagged_idx'
              )
            order by indexname
          `;

          return {
            childEventIndexes,
            existingContactsIndexes: existingContactsIndexes.map(
              (row) => row.indexname
            ),
            extensions: extensions.map((row) => row.extname),
            tableOptions,
          };
        }).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(url) })));

        assert.deepStrictEqual(inspection.extensions, ["btree_gin", "pg_trgm"]);
        assert.isAtLeast(inspection.childEventIndexes.length, 4);
        assert.deepStrictEqual(inspection.existingContactsIndexes, [
          "contacts_address_flags_gin_idx",
          "contacts_email_trgm_idx",
          "contacts_org_address_flags_gin_idx",
          "contacts_org_email_trgm_idx",
          "contacts_org_id_flagged_idx",
        ]);
        assert.strictEqual(inspection.tableOptions.length, 4);

        for (const table of inspection.tableOptions) {
          const options = table.reloptions ?? [];

          assert.include(options, "fillfactor=50", table.relname);
          assert.include(
            options,
            "autovacuum_vacuum_scale_factor=0.01",
            table.relname
          );
          assert.include(
            options,
            "autovacuum_analyze_scale_factor=0.01",
            table.relname
          );
        }

        const [rateLimitsPersistence] = yield* Effect.gen(
          function* checkRateLimitsUnlogged() {
            const sql = yield* SqlClient.SqlClient;

            return yield* sql<{ readonly relpersistence: string }>`
              select relpersistence
              from pg_class
              where relnamespace = 'public'::regnamespace
                and relname = 'rate_limits'
            `;
          }
        ).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(url) })));

        assert.strictEqual(rateLimitsPersistence?.relpersistence, "u");

        interface ExplainNode {
          readonly "Index Name"?: string;
          readonly "Node Type": string;
          readonly Plans?: readonly ExplainNode[];
        }

        const hasIndex = (root: ExplainNode, name: string) => {
          const stack: ExplainNode[] = [root];

          for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
            if (node["Index Name"] === name) {
              return true;
            }

            for (const child of node.Plans ?? []) {
              stack.push(child);
            }
          }

          return false;
        };

        const snsPruneUsesIndex = yield* Effect.gen(
          function* explainSnsPrune() {
            const sql = yield* SqlClient.SqlClient;

            return yield* sql.withTransaction(
              Effect.gen(function* runExplain() {
                yield* sql`set local enable_seqscan = off`;

                const [explained] = yield* sql<{
                  readonly "QUERY PLAN": readonly {
                    readonly Plan: ExplainNode;
                  }[];
                }>`
                  explain (format json)
                  select organization_id, message_id
                  from sns_messages
                  where expires_at <= now()
                  order by expires_at asc, organization_id asc, message_id asc
                  limit 5000
                  for update skip locked
                `;

                const root = explained?.["QUERY PLAN"][0]?.Plan;

                return (
                  root !== undefined &&
                  hasIndex(root, "sns_messages_expires_at_org_message_idx")
                );
              })
            );
          }
        ).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(url) })));

        assert.isTrue(snsPruneUsesIndex);
      })
  );
});
