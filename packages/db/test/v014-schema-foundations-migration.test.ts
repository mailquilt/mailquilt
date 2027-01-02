import { cpSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import { recordVerifiedClick, recordVerifiedOpen } from "@repo/core";
import {
  CampaignIdSchema,
  ContactIdSchema,
  OrganizationIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Redacted } from "effect";
import { SqlClient } from "effect/sql";

import { DatabaseLive } from "../src/database.ts";
import { migrateDatabase, migrateFrom } from "../src/migrate.ts";
import { TrackingEventsLive } from "../src/repositories/tracking.ts";
import { emptyDatabase, PostgresLive } from "./postgres.ts";

const MIGRATIONS_DIR = fileURLToPath(new URL("../migrations", import.meta.url));

const TARGET_MIGRATION = "20270102072752_v014_schema_foundations";

const MIGRATION_NAMES = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .toSorted();

const VALID_SHA256 = "a".repeat(64);
const VALID_SHA256_B = "b".repeat(64);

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
  "v0.14 schema foundations migration",
  (test) => {
    test.effect(
      "backfills contact_engagement human timestamps idempotently, enforces v0.14 constraints and narrowed FK, and wires verified-human tracking + sunset warning cancellation",
      () =>
        Effect.gen(function* verifyV014Migration() {
          const url = yield* emptyDatabase;
          const pgLayer = PgClient.layer({ url: Redacted.make(url) });

          yield* migrateBefore(url, TARGET_MIGRATION);

          const orgA = OrganizationIdSchema.make(
            "org_01h455vb4pex5vsknk084sn001"
          );

          const orgB = OrganizationIdSchema.make(
            "org_01h455vb4pex5vsknk084sn002"
          );

          const cntA = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn001");
          const cntB = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn002");
          const cmpA = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn001");

          yield* Effect.gen(function* seedPreUpgradeRows() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              insert into organizations (id, name, tracking_domain)
              values
                (${orgA}, 'Org A', 'track.example.com'),
                (${orgB}, 'Org B', null)
            `;
            yield* sql`
              insert into users (id, name, email)
              values ('usr_1', 'Ada', 'ada@example.com')
            `;
            yield* sql`
              insert into contacts (id, organization_id, email)
              values
                (${cntA}, ${orgA}, 'ada@example.com'),
                (${cntB}, ${orgB}, 'grace@example.com')
            `;
            yield* sql`
              insert into contact_engagement (
                organization_id,
                contact_id,
                opened_count,
                clicked_count,
                last_opened_at,
                last_clicked_at
              )
              values (
                ${orgA},
                ${cntA},
                3,
                1,
                '2026-10-01T12:00:00Z',
                '2026-10-02T12:00:00Z'
              )
            `;
          }).pipe(Effect.provide(pgLayer));

          yield* migrateFromOneReplica(url);
          yield* migrateFromOneReplica(url);

          yield* Effect.gen(function* verifyConstraintsAndBackfill() {
            const sql = yield* SqlClient.SqlClient;

            const [engagement] = yield* sql<{
              readonly human_clicked_count: number;
              readonly human_opened_count: number;
              readonly last_human_clicked_at: Date | null;
              readonly last_human_opened_at: Date | null;
            }>`
              select
                human_opened_count,
                human_clicked_count,
                last_human_opened_at,
                last_human_clicked_at
              from contact_engagement
              where contact_id = ${cntA}
            `;

            assert.strictEqual(engagement?.human_opened_count, 0);
            assert.strictEqual(engagement?.human_clicked_count, 0);
            assert.strictEqual(
              engagement?.last_human_opened_at?.toISOString(),
              "2026-10-01T12:00:00.000Z"
            );
            assert.strictEqual(
              engagement?.last_human_clicked_at?.toISOString(),
              "2026-10-02T12:00:00.000Z"
            );

            yield* sql`update users set ui_locale = 'de' where id = 'usr_1'`;
            yield* sql`update users set ui_locale = 'fr-CA' where id = 'usr_1'`;
            yield* assertConstraintFails(
              sql`update users set ui_locale = 'en_US' where id = 'usr_1'`
            );
            yield* assertConstraintFails(
              sql`update users set ui_locale = 'INVALID' where id = 'usr_1'`
            );

            yield* sql`
              update organizations
              set snooze_presets_days = array[7, 14, 30, 60, 90]::integer[],
                  public_pages_domain = 'pages.example.com',
                  public_pages_domain_verified_at = now(),
                  public_pages_domain_last_check = '{"ok":true}'::jsonb
              where id = ${orgA}
            `;
            yield* assertConstraintFails(
              sql`update organizations set snooze_presets_days = array[]::integer[] where id = ${orgA}`
            );
            yield* assertConstraintFails(
              sql`update organizations set snooze_presets_days = array[5]::integer[] where id = ${orgA}`
            );
            yield* assertConstraintFails(
              sql`update organizations set public_pages_domain = 'track.example.com' where id = ${orgA}`
            );
            yield* assertConstraintFails(
              sql`update organizations set public_pages_domain = 'PAGES.EXAMPLE.COM' where id = ${orgB}`
            );
            yield* assertConstraintFails(
              sql`update organizations set public_pages_domain = 'pages.example.com' where id = ${orgB}`
            );
            yield* assertConstraintFails(
              sql`update organizations set public_pages_domain_verified_at = now() where id = ${orgB}`
            );
            yield* assertConstraintFails(
              sql`update organizations set public_pages_domain = 'other.example.com', public_pages_domain_last_check = '["not-obj"]'::jsonb where id = ${orgB}`
            );

            yield* sql`
              update contacts
              set email_frequency = 'weekly',
                  snoozed_until = now() + interval '7 days'
              where id = ${cntA}
            `;
            yield* assertConstraintFails(
              sql`update contacts set email_frequency = 'daily' where id = ${cntA}`
            );

            yield* sql`
              insert into lists (
                id,
                organization_id,
                name,
                public_topic_enabled,
                public_topic_description,
                lead_magnet_kind,
                lead_magnet_url,
                lead_magnet_delivery_mode,
                lead_magnet_email_subject,
                lead_magnet_email_body,
                lead_magnet_button_label
              )
              values (
                'lst_url',
                ${orgA},
                'Guides',
                true,
                'Weekly guides',
                'url',
                'https://example.com/guide.pdf',
                'both',
                'Your guide',
                'Download below.',
                'Download PDF'
              )
            `;
            yield* sql`
              insert into lists (
                id,
                organization_id,
                name,
                lead_magnet_kind,
                lead_magnet_storage_key,
                lead_magnet_filename,
                lead_magnet_content_type,
                lead_magnet_size_bytes
              )
              values (
                'lst_file',
                ${orgA},
                'Checklist',
                'file',
                'lead-magnets/org/checklist.pdf',
                'checklist.pdf',
                'application/pdf',
                1024
              )
            `;
            yield* assertConstraintFails(
              sql`insert into lists (id, organization_id, name, public_topic_description) values ('lst_bad_desc', ${orgA}, 'Bad', E' \t\n ')`
            );
            yield* assertConstraintFails(
              sql`insert into lists (id, organization_id, name, lead_magnet_kind, lead_magnet_url) values ('lst_bad_none', ${orgA}, 'Bad', 'none', 'https://example.com/a')`
            );
            yield* assertConstraintFails(
              sql`insert into lists (id, organization_id, name, lead_magnet_kind, lead_magnet_url) values ('lst_bad_url', ${orgA}, 'Bad', 'url', 'http://example.com/a')`
            );
            yield* assertConstraintFails(
              sql`insert into lists (id, organization_id, name, lead_magnet_kind, lead_magnet_storage_key, lead_magnet_filename, lead_magnet_content_type, lead_magnet_size_bytes) values ('lst_bad_file', ${orgA}, 'Bad', 'file', 'k', 'f.pdf', 'application/pdf', 10485761)`
            );
            yield* assertConstraintFails(
              sql`insert into lists (id, organization_id, name, lead_magnet_button_label) values ('lst_bad_btn', ${orgA}, 'Bad', '   ')`
            );

            yield* sql`
              insert into contact_consent_events (organization_id, contact_id, action, source)
              values
                (${orgA}, ${cntA}, 'snoozed', 'preferences'),
                (${orgA}, ${cntA}, 'snooze_resumed', 'link-trigger'),
                (${orgA}, ${cntA}, 'frequency_updated', 'preferences'),
                (${orgA}, ${cntA}, 'sunset_warned', 'sunset'),
                (${orgA}, ${cntA}, 'sunset_tagged', 'sunset')
            `;
            yield* assertConstraintFails(
              sql`insert into contact_consent_events (organization_id, contact_id, action, source) values (${orgA}, ${cntA}, 'unknown_action', 'sunset')`
            );

            yield* assertConstraintFails(
              sql`update contact_engagement set human_clicked_count = -1 where contact_id = ${cntA}`
            );

            yield* sql`
              insert into link_triggers (id, organization_id, name, destination_url, canonical_url_hash, actions)
              values ('ltr_1', ${orgA}, 'VIP Click', 'https://example.com/vip', ${VALID_SHA256}, '[{"type":"add_tag","tagId":"tag_1"}]'::jsonb)
            `;
            yield* assertConstraintFails(
              sql`insert into link_triggers (id, organization_id, name, destination_url, canonical_url_hash, actions) values ('ltr_dup', ${orgA}, 'Dup', 'https://example.com/vip', ${VALID_SHA256}, '[{"type":"add_tag"}]'::jsonb)`
            );
            yield* assertConstraintFails(
              sql`insert into link_triggers (id, organization_id, name, destination_url, canonical_url_hash, actions) values ('ltr_empty', ${orgA}, 'Empty', 'https://example.com/x', ${VALID_SHA256_B}, '[]'::jsonb)`
            );
            yield* sql`
              insert into link_trigger_executions (organization_id, link_trigger_id, contact_id, source_key)
              values (${orgA}, 'ltr_1', ${cntA}, 'cmp_1')
            `;
            yield* assertConstraintFails(
              sql`insert into link_trigger_executions (organization_id, link_trigger_id, contact_id, source_key) values (${orgA}, 'ltr_1', ${cntA}, 'cmp_1')`
            );
            yield* assertConstraintFails(
              sql`insert into link_trigger_executions (organization_id, link_trigger_id, contact_id, source_key) values (${orgA}, 'ltr_1', ${cntB}, 'cmp_2')`
            );

            yield* sql`insert into tags (id, organization_id, name) values ('tag_sunset', ${orgA}, 'Dormant')`;
            yield* sql`
              insert into sunset_policies (id, organization_id, enabled, action, tag_id)
              values ('sun_1', ${orgA}, false, 'tag_only', 'tag_sunset')
            `;
            yield* sql`delete from tags where id = 'tag_sunset'`;

            const [policyAfterTagDelete] = yield* sql<{
              readonly organization_id: string;
              readonly tag_id: string | null;
            }>`
              select organization_id, tag_id
              from sunset_policies
              where id = 'sun_1'
            `;

            assert.deepStrictEqual(policyAfterTagDelete, {
              organization_id: orgA,
              tag_id: null,
            });

            yield* assertConstraintFails(
              sql`update sunset_policies set enabled = true where id = 'sun_1'`
            );
            yield* assertConstraintFails(
              sql`update sunset_policies set inactivity_days = 10 where id = 'sun_1'`
            );

            yield* sql`
              insert into sunset_policy_runs (id, organization_id, status, evaluated_count, warned_count, sunsetted_count, skipped_snoozed_count)
              values ('snr_1', ${orgA}, 'completed', 10, 2, 1, 3)
            `;
            yield* assertConstraintFails(
              sql`insert into sunset_policy_runs (id, organization_id, evaluated_count) values ('snr_bad', ${orgA}, -1)`
            );
            yield* sql`
              insert into contact_sunset_warnings (organization_id, contact_id, warned_at, sunset_eligible_at)
              values (${orgA}, ${cntA}, now(), now() + interval '7 days')
            `;
            yield* assertConstraintFails(
              sql`
                insert into contact_sunset_warnings (organization_id, contact_id, warned_at, sunset_eligible_at)
                values (${orgB}, ${cntB}, '2026-10-05T00:00:00Z', '2026-10-04T00:00:00Z')
              `
            );

            yield* sql`
              insert into campaigns (id, organization_id, subject, from_email, html, status, recipients_total)
              values (${cmpA}, ${orgA}, 'Check-in', 'news@example.com', '<p>Hi</p>', 'sent', 1)
            `;
            yield* sql`
              insert into campaign_recipients (
                organization_id,
                campaign_id,
                contact_id,
                email,
                batch,
                status,
                processed_at
              )
              values (
                ${orgA},
                ${cmpA},
                ${cntA},
                'ada@example.com',
                0,
                'sent',
                '2026-10-10T10:00:00Z'
              )
            `;
          }).pipe(Effect.provide(pgLayer));

          const trackingLayer = TrackingEventsLive.pipe(
            Layer.provide(DatabaseLive),
            Layer.provide(pgLayer)
          );

          yield* Effect.gen(function* verifyTrackingWriter() {
            yield* recordVerifiedOpen(
              {
                campaignId: cmpA,
                contactId: cntA,
                organizationId: orgA,
              },
              {
                receivedAt: DateTime.makeUnsafe("2026-10-10T10:05:00.000Z"),
                userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
              }
            );

            yield* recordVerifiedClick(
              {
                campaignId: cmpA,
                contactId: cntA,
                organizationId: orgA,
                url: "https://example.com/article",
              },
              {
                receivedAt: DateTime.makeUnsafe("2026-10-10T10:06:00.000Z"),
                signals: {
                  userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
                },
              }
            );
          }).pipe(Effect.provide(trackingLayer));

          yield* Effect.gen(function* verifyEngagementAndWarningCleared() {
            const sql = yield* SqlClient.SqlClient;

            const [engagement] = yield* sql<{
              readonly human_clicked_count: number;
              readonly human_opened_count: number;
              readonly last_human_clicked_at: Date | null;
              readonly last_human_opened_at: Date | null;
            }>`
              select
                human_opened_count,
                human_clicked_count,
                last_human_opened_at,
                last_human_clicked_at
              from contact_engagement
              where contact_id = ${cntA}
            `;

            assert.strictEqual(engagement?.human_opened_count, 1);
            assert.strictEqual(engagement?.human_clicked_count, 1);
            assert.isNotNull(engagement?.last_human_opened_at);
            assert.isNotNull(engagement?.last_human_clicked_at);

            const warnings = yield* sql<{ readonly contact_id: string }>`
              select contact_id
              from contact_sunset_warnings
              where organization_id = ${orgA}
                and contact_id = ${cntA}
            `;

            assert.deepStrictEqual(warnings, []);
          }).pipe(Effect.provide(pgLayer));
        })
    );
  }
);
