import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import { asMemberOf, asSignedIn, Organizations, Sessions } from "@repo/core";
import { OrganizationIdSchema, UserIdSchema } from "@repo/domain";
import {
  DateTime,
  Deferred,
  Effect,
  Fiber,
  Layer,
  Option,
  Redacted,
} from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { DatabaseLive } from "../src/database.ts";
import { OrganizationsLive } from "../src/repositories/organizations.ts";
import { RateLimiterLive } from "../src/repositories/rate-limiter.ts";
import { migratedDatabase, PostgresLive, testCipherLayer } from "./postgres.ts";

const OWNER_ID = UserIdSchema.make("usr_remove_owner");
const CO_OWNER_ID = UserIdSchema.make("usr_remove_co_owner");
const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const OTHER_ORG_ID = OrganizationIdSchema.make(
  "org_01h455vb4pex5vsknk084sn02r"
);

const HIGH_VOLUME_ROW_COUNT = 5200;

const setupDatabase = Effect.gen(function* setupOrgRemoveDatabase() {
  const url = yield* migratedDatabase;
  const pg = PgClient.layer({ url: Redacted.make(url) });
  const database = DatabaseLive.pipe(Layer.provideMerge(pg));

  yield* Effect.gen(function* seedUsersAndOrgs() {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`
      insert into users (id, name, email)
      values
        (${OWNER_ID}, 'Primary Owner', 'owner@example.com'),
        (${CO_OWNER_ID}, 'Co Owner', 'co-owner@example.com')
    `;
    yield* sql`
      insert into organizations (id, name)
      values
        (${ORG_ID}, 'Acme Corp'),
        (${OTHER_ORG_ID}, 'Beta Corp')
    `;
    yield* sql`
      insert into members (id, organization_id, user_id, role, created_at)
      values
        ('mem_01', ${ORG_ID}, ${OWNER_ID}, 'owner', now() - interval '2 minutes'),
        ('mem_02', ${ORG_ID}, ${CO_OWNER_ID}, 'owner', now() - interval '1 minute'),
        ('mem_03', ${OTHER_ORG_ID}, ${OWNER_ID}, 'owner', now())
    `;
  }).pipe(Effect.provide(pg));

  const sessions = Layer.succeed(Sessions, {
    currentUser: Effect.succeed(
      Option.some({
        email: "owner@example.com",
        id: OWNER_ID,
        ipAddress: Option.none(),
        signedInAt: DateTime.makeUnsafe("2026-12-09T10:00:00Z"),
      })
    ),
  });

  const repos = Layer.mergeAll(
    pg,
    sessions,
    OrganizationsLive.pipe(
      Layer.provide(Layer.mergeAll(database, testCipherLayer)),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    RateLimiterLive.pipe(Layer.provide(database))
  );

  return { pg, repos, sessions, url };
});

const seedTenantTables = (
  organizationId: string,
  prefix: string,
  highVolumeCount: number
) =>
  Effect.gen(function* seedOrgData() {
    const sql = yield* SqlClient.SqlClient;

    const listId = `lst_${prefix}_1`;
    const fieldId = `fld_${prefix}_1`;
    const connectionId = `pcn_${prefix}_1`;
    const campaignId = `cmp_${prefix}_1`;
    const importId = `imp_${prefix}_1`;

    yield* sql`
      insert into provider_connections (id, organization_id, name, provider, from_email, settings)
      values (${connectionId}, ${organizationId}, 'SMTP', 'smtp', 'news@example.com', '{"host":"smtp.example.com","port":587,"security":"starttls"}'::jsonb)
    `;
    yield* sql`
      insert into send_slots (organization_id, provider_connection_id, next_at)
      values (${organizationId}, ${connectionId}, now())
    `;
    yield* sql`
      insert into sending_domains (id, organization_id, domain, dkim_selectors)
      values (${`sdm_${prefix}_1`}, ${organizationId}, ${`${prefix}.example.com`}, array['default'])
    `;
    yield* sql`
      insert into lists (id, organization_id, name, confirmation_provider_connection_id)
      values (${listId}, ${organizationId}, 'Newsletter', ${connectionId})
    `;
    yield* sql`
      insert into contact_fields (id, organization_id, key, name, type)
      values (${fieldId}, ${organizationId}, 'plan', 'Plan', 'text')
    `;
    yield* sql`
      insert into contacts (id, organization_id, email)
      select
        ${`cnt_${prefix}_`} || lpad(g::text, 5, '0'),
        ${organizationId},
        ${`${prefix}_`} || g || '@example.com'
      from generate_series(1, ${highVolumeCount}) as g
    `;
    yield* sql`
      insert into contact_engagement (organization_id, contact_id, sent_count)
      select
        ${organizationId},
        ${`cnt_${prefix}_`} || lpad(g::text, 5, '0'),
        1
      from generate_series(1, ${highVolumeCount}) as g
    `;
    yield* sql`
      insert into contact_field_values (organization_id, contact_id, field_id, value_text)
      select
        ${organizationId},
        ${`cnt_${prefix}_`} || lpad(g::text, 5, '0'),
        ${fieldId},
        'pro'
      from generate_series(1, ${highVolumeCount}) as g
    `;
    yield* sql`
      insert into subscriptions (id, organization_id, list_id, contact_id, status)
      select
        ${`sub_${prefix}_`} || lpad(g::text, 5, '0'),
        ${organizationId},
        ${listId},
        ${`cnt_${prefix}_`} || lpad(g::text, 5, '0'),
        'subscribed'
      from generate_series(1, ${highVolumeCount}) as g
    `;
    yield* sql`
      insert into confirmation_deliveries (organization_id, provider_message_id, contact_id, email)
      values (${organizationId}, ${`msg_${prefix}_1`}, ${`cnt_${prefix}_00001`}, ${`${prefix}_1@example.com`})
    `;
    yield* sql`
      insert into campaigns (id, organization_id, subject, from_email, provider_connection_id, html, status)
      values (${campaignId}, ${organizationId}, 'Hello', 'news@example.com', ${connectionId}, '<p>Hi</p>', 'sent')
    `;
    yield* sql`
      insert into campaign_lists (organization_id, campaign_id, list_id, excluded)
      values (${organizationId}, ${campaignId}, ${listId}, false)
    `;
    yield* sql`
      insert into campaign_totals (organization_id, campaign_id, sent)
      values (${organizationId}, ${campaignId}, ${highVolumeCount})
    `;
    yield* sql`
      insert into campaign_isp_totals (organization_id, campaign_id, mailbox_provider, sent)
      values (${organizationId}, ${campaignId}, 'gmail', ${highVolumeCount})
    `;
    yield* sql`
      insert into campaign_link_clicks (organization_id, campaign_id, url_hash, url, total_clicks, unique_clicks)
      select
        ${organizationId},
        ${campaignId},
        lpad(g::text, 64, 'a'),
        'https://example.com/offer/' || g,
        1,
        1
      from generate_series(1, ${highVolumeCount}) as g
    `;
    yield* sql`
      insert into campaign_recipient_link_clicks (organization_id, campaign_id, contact_id, url_hash)
      select
        ${organizationId},
        ${campaignId},
        ${`cnt_${prefix}_`} || lpad(g::text, 5, '0'),
        lpad(g::text, 64, 'a')
      from generate_series(1, ${highVolumeCount}) as g
    `;
    yield* sql`
      insert into campaign_recipients (organization_id, campaign_id, contact_id, email, batch, status)
      select
        ${organizationId},
        ${campaignId},
        ${`cnt_${prefix}_`} || lpad(g::text, 5, '0'),
        ${`${prefix}_`} || g || '@example.com',
        0,
        'sent'
      from generate_series(1, ${highVolumeCount}) as g
    `;
    yield* sql`
      insert into delivery_events (organization_id, campaign_id, contact_id, kind, occurred_at)
      select
        ${organizationId},
        ${campaignId},
        ${`cnt_${prefix}_`} || lpad(g::text, 5, '0'),
        'sent',
        now()
      from generate_series(1, ${highVolumeCount}) as g
    `;
    yield* sql`
      insert into contact_events (id, organization_id, contact_id, name, properties, source, occurred_at)
      select
        ${`evt_${prefix}_`} || lpad(g::text, 5, '0'),
        ${organizationId},
        ${`cnt_${prefix}_`} || lpad(g::text, 5, '0'),
        'order_placed',
        '{"plan":"pro"}'::jsonb,
        'api',
        now()
      from generate_series(1, ${highVolumeCount}) as g
    `;
    yield* sql`
      insert into contact_event_idempotency (organization_id, idempotency_key, event_id, event_occurred_at, expires_at)
      values (${organizationId}, ${`idem_${prefix}_1`}, ${`evt_${prefix}_00001`}, now(), now() + interval '24 hours')
    `;
    yield* sql`
      insert into suppressions (id, organization_id, email, reason)
      select
        ${`sup_${prefix}_`} || lpad(g::text, 5, '0'),
        ${organizationId},
        ${`sup_${prefix}_`} || g || '@example.com',
        'manual'
      from generate_series(1, ${highVolumeCount}) as g
    `;
    yield* sql`
      insert into security_events (id, organization_id, kind, summary)
      select
        ${`sec_${prefix}_`} || lpad(g::text, 5, '0'),
        ${organizationId},
        'sign_in',
        'Signed in'
      from generate_series(1, ${highVolumeCount}) as g
    `;
    yield* sql`
      insert into sns_messages (organization_id, message_id, expires_at)
      values (${organizationId}, ${`sns_${prefix}_1`}, now() + interval '1 hour')
    `;
    yield* sql`
      insert into contact_imports (id, organization_id, status, headers, sample_rows, total_rows, staged_at)
      values (${importId}, ${organizationId}, 'pending_mapping', '["email"]'::jsonb, '[]'::jsonb, ${highVolumeCount}, now())
    `;
    yield* sql`
      insert into contact_import_rows (organization_id, import_id, row_number, values)
      select
        ${organizationId},
        ${importId},
        g,
        jsonb_build_array(${`imp_${prefix}_`} || g || '@example.com')
      from generate_series(1, ${highVolumeCount}) as g
    `;
    yield* sql`
      insert into contact_import_skipped_rows (organization_id, import_id, row_number, email, reason)
      values (${organizationId}, ${importId}, 1, 'bad', 'Invalid email address.')
    `;
    yield* sql`
      insert into invitations (id, organization_id, email, role, expires_at)
      values (${`inv_${prefix}_1`}, ${organizationId}, ${`invite_${prefix}@example.com`}, 'member', now() + interval '7 days')
    `;
    yield* sql`
      insert into provider_setup_sessions (id, organization_id, provider_connection_id, provider, region, auth_mode, configuration_set_name, expires_at)
      values (${`pss_${prefix}_1`}, ${organizationId}, ${`pcn_setup_${prefix}_1`}, 'ses', 'us-east-1', 'access-key', 'mailquilt-events', now() + interval '1 day')
    `;
    yield* sql`
      insert into api_keys (id, organization_id, name, prefix, token_hash, scopes)
      values (${`key_${prefix}_1`}, ${organizationId}, 'Key', ${`mq_${prefix}0001`}, ${`hash_${prefix}_`.padEnd(64, "a")}, array['contacts:read'])
    `;
    yield* sql`
      insert into organization_ai_integrations (organization_id, provider, model, encrypted_api_key, credentials_key_version, key_hint, enabled)
      values (${organizationId}, 'openrouter', 'anthropic/claude-sonnet-4', 'sealed-ai-key', 1, 'sk-or-••••4k9a', true)
    `;
    yield* sql`
      insert into mcp_oauth_codes (id, organization_id, user_id, code_hash, client_id, client_name, client_host, redirect_uri, code_challenge, scopes, expires_at)
      values (${`mpc_${prefix}_1`}, ${organizationId}, ${OWNER_ID}, ${`mcode_${prefix}_`.padEnd(64, "a")}, 'https://client.example/oauth.json', 'Test Client', 'client.example', 'https://client.example/cb', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', array['mcp:read'], now() + interval '5 minutes')
    `;
    yield* sql`
      insert into mcp_oauth_tokens (id, organization_id, user_id, client_id, client_name, client_host, scopes, access_token_hash, refresh_token_hash, access_token_expires_at, refresh_token_expires_at)
      values (${`mpg_${prefix}_1`}, ${organizationId}, ${OWNER_ID}, 'https://client.example/oauth.json', 'Test Client', 'client.example', array['mcp:read'], ${`macc_${prefix}_`.padEnd(64, "a")}, ${`mref_${prefix}_`.padEnd(64, "a")}, now() + interval '1 hour', now() + interval '30 days')
    `;
    yield* sql`
      insert into mcp_approval_requests (id, organization_id, requested_by_client_id, requested_by_client_name, requested_by_user_id, action_type, target_id, payload_json, status, expires_at)
      values (${`mpa_${prefix}_1`}, ${organizationId}, 'https://client.example/oauth.json', 'Test Client', ${OWNER_ID}, 'campaign_start', ${campaignId}, '{"kind":"campaign_start","campaignName":"Launch","subject":"Hello","fromEmail":"news@example.com","recipientCount":5,"preflightSummary":"Ready"}'::jsonb, 'pending', now() + interval '24 hours')
    `;
    yield* sql`
      insert into images (id, organization_id, storage_key, content_type, byte_size, filename)
      values
        (${`img_${prefix}_1`}, ${organizationId}, ${`organizations/${organizationId}/images/img_${prefix}_1`}, 'image/png', 128, 'a.png'),
        (${`img_${prefix}_2`}, ${organizationId}, ${`organizations/${organizationId}/images/img_${prefix}_2`}, 'image/png', 256, 'b.png')
    `;
    yield* sql`
      insert into content_blocks (id, organization_id, name, category, format, content)
      values (${`blk_${prefix}_1`}, ${organizationId}, 'Primary CTA', 'cta', 'markdown', '[[Click]](https://example.com)')
    `;
    yield* sql`
      insert into templates (id, organization_id, name, format, html, text)
      values (${`tpl_${prefix}_1`}, ${organizationId}, 'Welcome', 'html', '<p>Hi</p>', 'Hi')
    `;
    yield* sql`
      insert into transactional_messages (id, organization_id, to_email, from_email, subject, html, text, template_id, provider_connection_id, status, provider_message_id, sent_at)
      select
        ${`trx_${prefix}_`} || lpad(g::text, 5, '0'),
        ${organizationId},
        ${`trx_${prefix}_`} || g || '@example.com',
        'news@example.com',
        'Receipt',
        '<p>Receipt</p>',
        'Receipt',
        ${`tpl_${prefix}_1`},
        ${connectionId},
        'sent',
        ${`trx_msg_${prefix}_`} || g,
        now()
      from generate_series(1, ${highVolumeCount}) as g
    `;
    yield* sql`
      insert into incoming_webhooks (id, organization_id, name, enabled, auth_mode, secret_sealed, secret_key_version, mapping)
      values (${`whk_${prefix}_1`}, ${organizationId}, 'Signup hook', true, 'hmac-typeform', 'sealed-secret', 1, '{"emailPath":"email","customFields":{},"listId":null,"tagIds":[],"dynamicTagPath":null,"event":null}'::jsonb)
    `;
    yield* sql`
      insert into incoming_webhook_samples (id, organization_id, webhook_id, payload, size_bytes, expires_at)
      values (${`whs_${prefix}_1`}, ${organizationId}, ${`whk_${prefix}_1`}, '{"email":"a@example.com"}'::jsonb, 25, now() + interval '24 hours')
    `;
    yield* sql`
      insert into incoming_webhook_deduplications (organization_id, webhook_id, deduplication_id, expires_at)
      values (${organizationId}, ${`whk_${prefix}_1`}, ${`dedup_${prefix}_1`}, now() + interval '7 days')
    `;
    yield* sql`
      insert into outbound_webhooks (id, organization_id, url, description, events, enabled, secret_sealed, secret_key_version)
      values (${`owh_${prefix}_1`}, ${organizationId}, 'https://hooks.example.com/events', 'CRM sync', array['contact.created'], true, 'sealed-secret', 1)
    `;
    yield* sql`
      insert into outbound_webhook_deliveries (id, organization_id, webhook_id, event_type, payload, status, attempt_count, max_attempts)
      select
        ${`owd_${prefix}_`} || lpad(g::text, 5, '0'),
        ${organizationId},
        ${`owh_${prefix}_1`},
        'contact.created',
        '{"event":"contact.created"}'::jsonb,
        'delivered',
        1,
        5
      from generate_series(1, ${highVolumeCount}) as g
    `;
    yield* sql`
      insert into provider_webhook_deliveries (id, organization_id, provider_connection_id, provider, status, http_status, event_count, detail)
      values (${`pwd_${prefix}_1`}, ${organizationId}, ${connectionId}, 'ses', 'processed', 200, 1, 'Processed 1 feedback event.')
    `;
    const automationId = `aut_${prefix}_1`;
    const versionId = `auv_${prefix}_1`;

    yield* sql`
      insert into automations (id, organization_id, name, status, draft_definition, provider_connection_id)
      values (${automationId}, ${organizationId}, 'Welcome', 'draft', '{"entryStepId":"step_1","steps":[],"trigger":{"kind":"list_joined","listId":"lst_1","reEntry":"once"}}'::jsonb, ${connectionId})
    `;
    yield* sql`
      insert into automation_versions (id, organization_id, automation_id, version_number, trigger, entry_step_id, steps)
      values (${versionId}, ${organizationId}, ${automationId}, 1, '{"kind":"list_joined","listId":"lst_1","reEntry":"once"}'::jsonb, 'step_1', '[]'::jsonb)
    `;
    yield* sql`
      update automations
      set status = 'active', published_version_id = ${versionId}
      where organization_id = ${organizationId} and id = ${automationId}
    `;
    yield* sql`
      insert into automation_step_counts (organization_id, automation_id, version_id, step_id, entered, sent)
      values (${organizationId}, ${automationId}, ${versionId}, 'step_1', ${highVolumeCount}, ${highVolumeCount})
    `;
    yield* sql`
      insert into automation_runs (id, organization_id, automation_id, version_id, contact_id, status, current_step_id, completed_at)
      select
        ${`aur_${prefix}_`} || lpad(g::text, 5, '0'),
        ${organizationId},
        ${automationId},
        ${versionId},
        ${`cnt_${prefix}_`} || lpad(g::text, 5, '0'),
        'completed',
        null,
        now()
      from generate_series(1, ${highVolumeCount}) as g
    `;
    yield* sql`
      insert into automation_run_steps (organization_id, run_id, step_id, status)
      select
        ${organizationId},
        ${`aur_${prefix}_`} || lpad(g::text, 5, '0'),
        'step_1',
        'completed'
      from generate_series(1, ${highVolumeCount}) as g
    `;
    yield* sql`
      insert into automation_deliveries (organization_id, run_id, step_id, contact_id, email, provider_message_id)
      select
        ${organizationId},
        ${`aur_${prefix}_`} || lpad(g::text, 5, '0'),
        'step_1',
        ${`cnt_${prefix}_`} || lpad(g::text, 5, '0'),
        ${`${prefix}_`} || g || '@example.com',
        ${`aut_msg_${prefix}_`} || g
      from generate_series(1, ${highVolumeCount}) as g
    `;
  });

const installBatchRecorder = (tables: readonly string[]) =>
  Effect.gen(function* createDeleteTriggers() {
    const sql = yield* SqlClient.SqlClient;

    yield* sql.unsafe(`
      create table test_org_delete_batches (
        seq serial primary key,
        table_name text not null,
        deleted_count int not null
      )
    `);
    yield* sql.unsafe(`
      create function test_record_org_delete_batch()
      returns trigger
      language plpgsql
      as $$
      declare
        batch_count int;
      begin
        select count(*)::int into batch_count from old_rows;
        if batch_count > 0 then
          insert into test_org_delete_batches (table_name, deleted_count)
          values (TG_TABLE_NAME, batch_count);
        end if;
        return null;
      end;
      $$
    `);

    for (const table of tables) {
      yield* sql.unsafe(`
        create trigger test_${table}_delete_batches
        after delete on ${table}
        referencing old table as old_rows
        for each statement
        execute function test_record_org_delete_batch()
      `);
    }

    yield* sql.unsafe(`
      create function test_count_delivery_event_row()
      returns trigger
      language plpgsql
      as $$
      declare
        current_count int;
      begin
        current_count := coalesce(nullif(current_setting('test.de_deleted', true), ''), '0')::int + 1;
        perform set_config('test.de_deleted', current_count::text, true);
        return null;
      end;
      $$
    `);
    yield* sql.unsafe(`
      create function test_flush_delivery_event_batch()
      returns trigger
      language plpgsql
      as $$
      declare
        batch_count int;
      begin
        batch_count := coalesce(nullif(current_setting('test.de_deleted', true), ''), '0')::int;
        perform set_config('test.de_deleted', '0', true);
        if batch_count > 0 then
          insert into test_org_delete_batches (table_name, deleted_count)
          values ('delivery_events', batch_count);
        end if;
        return null;
      end;
      $$
    `);
    yield* sql.unsafe(`
      create trigger test_delivery_events_count_row
      after delete on delivery_events
      for each row
      execute function test_count_delivery_event_row()
    `);
    yield* sql.unsafe(`
      create trigger test_delivery_events_flush_batch
      after delete on delivery_events
      for each statement
      execute function test_flush_delivery_event_batch()
    `);
  });

layer(PostgresLive, { timeout: "2 minutes" })(
  "OrganizationsLive.remove bounded deletion and atomic authorization",
  (test) => {
    test.effect(
      "deletes high-volume tenant tables in bounded batches, removes every row for the Organization, returns owners and image keys, and leaves other Organizations untouched",
      () =>
        Effect.gen(function* verifyBoundedOrganizationRemove() {
          const { pg, repos } = yield* setupDatabase;

          const trackedTables = [
            "automation_deliveries",
            "automation_run_steps",
            "automation_runs",
            "contacts",
            "contact_field_values",
            "subscriptions",
            "campaign_recipients",
            "campaign_recipient_link_clicks",
            "campaign_link_clicks",
            "suppressions",
            "security_events",
            "contact_import_rows",
            "transactional_messages",
            "outbound_webhook_deliveries",
          ] as const;

          yield* Effect.gen(function* seedBothOrgs() {
            yield* seedTenantTables(ORG_ID, "acme", HIGH_VOLUME_ROW_COUNT);
            yield* seedTenantTables(OTHER_ORG_ID, "beta", 3);
            yield* installBatchRecorder(trackedTables);
          }).pipe(Effect.provide(pg));

          let enqueuedInsideTx = false;

          const removed = yield* Effect.gen(function* runRemove() {
            const organizations = yield* Organizations;
            const { removeAndEnqueue } = organizations;

            assert.isDefined(removeAndEnqueue);

            return yield* removeAndEnqueue(
              Effect.sync(() => {
                enqueuedInsideTx = true;
              })
            );
          }).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(repos)
          );

          assert.isTrue(enqueuedInsideTx);
          assert.strictEqual(removed.organizationName, "Acme Corp");
          assert.deepStrictEqual(removed.ownerEmails, [
            "owner@example.com",
            "co-owner@example.com",
          ]);
          assert.deepStrictEqual(removed.imageKeys, []);

          const visibilityAfterTombstone = yield* Effect.gen(
            function* checkTombstoneVisibility() {
              const organizations = yield* Organizations;

              const [listed, role, access, tombstonedIds] = yield* Effect.all([
                organizations.listFor(OWNER_ID),
                organizations.roleOf(OWNER_ID, ORG_ID),
                organizations.accessOf === undefined
                  ? Effect.succeed(Option.none())
                  : organizations.accessOf(OWNER_ID, ORG_ID, {
                      checkBillingReadOnly: true,
                    }),
                organizations.listTombstonedOrganizationIds === undefined
                  ? Effect.succeed([])
                  : organizations.listTombstonedOrganizationIds({ limit: 10 }),
              ]);

              return { access, listed, role, tombstonedIds };
            }
          ).pipe(Effect.provide(repos));

          assert.deepStrictEqual(
            visibilityAfterTombstone.listed.map((org) => org.id),
            [OTHER_ORG_ID]
          );
          assert.isTrue(Option.isNone(visibilityAfterTombstone.role));
          assert.isTrue(Option.isNone(visibilityAfterTombstone.access));
          assert.deepStrictEqual(visibilityAfterTombstone.tombstonedIds, [
            ORG_ID,
          ]);

          const purged = yield* Effect.gen(function* drainTombstonedOrg() {
            const organizations = yield* Organizations;
            const purgeBatch = organizations.purgeTombstonedBatch;

            assert.isDefined(purgeBatch);

            const collectedKeys: string[] = [];
            let passes = 0;

            for (;;) {
              passes += 1;
              const slice = yield* purgeBatch(ORG_ID, { maxChunks: 4 });
              collectedKeys.push(...slice.imageKeys);

              if (slice.done) {
                return { imageKeys: collectedKeys, passes };
              }
            }
          }).pipe(Effect.provide(repos));

          assert.isAbove(purged.passes, 1);
          assert.deepStrictEqual(purged.imageKeys.toSorted(), [
            `organizations/${ORG_ID}/images/img_acme_1`,
            `organizations/${ORG_ID}/images/img_acme_2`,
          ]);

          const verification = yield* Effect.gen(
            function* inspectAfterRemove() {
              const sql = yield* SqlClient.SqlClient;

              const batches = yield* sql<{
                readonly table_name: string;
                readonly deleted_count: number;
              }>`
              select table_name, deleted_count
              from test_org_delete_batches
              order by seq asc
            `;

              const [orgACounts] = yield* sql<{
                readonly organizations: number;
                readonly members: number;
                readonly contacts: number;
                readonly contact_engagement: number;
                readonly contact_event_idempotency: number;
                readonly contact_events: number;
                readonly contact_field_values: number;
                readonly subscriptions: number;
                readonly confirmation_deliveries: number;
                readonly campaigns: number;
                readonly campaign_isp_totals: number;
                readonly campaign_link_clicks: number;
                readonly campaign_lists: number;
                readonly campaign_recipient_link_clicks: number;
                readonly campaign_recipients: number;
                readonly campaign_totals: number;
                readonly delivery_events: number;
                readonly suppressions: number;
                readonly security_events: number;
                readonly sns_messages: number;
                readonly contact_imports: number;
                readonly contact_import_rows: number;
                readonly contact_import_skipped_rows: number;
                readonly invitations: number;
                readonly provider_setup_sessions: number;
                readonly provider_connections: number;
                readonly send_slots: number;
                readonly sending_domains: number;
                readonly lists: number;
                readonly contact_fields: number;
                readonly api_keys: number;
                readonly organization_ai_integrations: number;
                readonly automation_deliveries: number;
                readonly automation_run_steps: number;
                readonly automation_runs: number;
                readonly automation_step_counts: number;
                readonly automation_versions: number;
                readonly automations: number;
                readonly images: number;
                readonly content_blocks: number;
                readonly templates: number;
                readonly transactional_messages: number;
                readonly incoming_webhooks: number;
                readonly incoming_webhook_deduplications: number;
                readonly incoming_webhook_samples: number;
                readonly outbound_webhooks: number;
                readonly outbound_webhook_deliveries: number;
                readonly provider_webhook_deliveries: number;
              }>`
              select
                (select count(*)::int from organizations where id = ${ORG_ID}) as organizations,
                (select count(*)::int from members where organization_id = ${ORG_ID}) as members,
                (select count(*)::int from contacts where organization_id = ${ORG_ID}) as contacts,
                (select count(*)::int from contact_engagement where organization_id = ${ORG_ID}) as contact_engagement,
                (select count(*)::int from contact_event_idempotency where organization_id = ${ORG_ID}) as contact_event_idempotency,
                (select count(*)::int from contact_events where organization_id = ${ORG_ID}) as contact_events,
                (select count(*)::int from contact_field_values where organization_id = ${ORG_ID}) as contact_field_values,
                (select count(*)::int from subscriptions where organization_id = ${ORG_ID}) as subscriptions,
                (select count(*)::int from confirmation_deliveries where organization_id = ${ORG_ID}) as confirmation_deliveries,
                (select count(*)::int from campaigns where organization_id = ${ORG_ID}) as campaigns,
                (select count(*)::int from campaign_isp_totals where organization_id = ${ORG_ID}) as campaign_isp_totals,
                (select count(*)::int from campaign_link_clicks where organization_id = ${ORG_ID}) as campaign_link_clicks,
                (select count(*)::int from campaign_lists where organization_id = ${ORG_ID}) as campaign_lists,
                (select count(*)::int from campaign_recipient_link_clicks where organization_id = ${ORG_ID}) as campaign_recipient_link_clicks,
                (select count(*)::int from campaign_recipients where organization_id = ${ORG_ID}) as campaign_recipients,
                (select count(*)::int from campaign_totals where organization_id = ${ORG_ID}) as campaign_totals,
                (select count(*)::int from delivery_events where organization_id = ${ORG_ID}) as delivery_events,
                (select count(*)::int from suppressions where organization_id = ${ORG_ID}) as suppressions,
                (select count(*)::int from security_events where organization_id = ${ORG_ID}) as security_events,
                (select count(*)::int from sns_messages where organization_id = ${ORG_ID}) as sns_messages,
                (select count(*)::int from contact_imports where organization_id = ${ORG_ID}) as contact_imports,
                (select count(*)::int from contact_import_rows where organization_id = ${ORG_ID}) as contact_import_rows,
                (select count(*)::int from contact_import_skipped_rows where organization_id = ${ORG_ID}) as contact_import_skipped_rows,
                (select count(*)::int from invitations where organization_id = ${ORG_ID}) as invitations,
                (select count(*)::int from provider_setup_sessions where organization_id = ${ORG_ID}) as provider_setup_sessions,
                (select count(*)::int from provider_connections where organization_id = ${ORG_ID}) as provider_connections,
                (select count(*)::int from send_slots where organization_id = ${ORG_ID}) as send_slots,
                (select count(*)::int from sending_domains where organization_id = ${ORG_ID}) as sending_domains,
                (select count(*)::int from lists where organization_id = ${ORG_ID}) as lists,
                (select count(*)::int from contact_fields where organization_id = ${ORG_ID}) as contact_fields,
                (select count(*)::int from api_keys where organization_id = ${ORG_ID}) as api_keys,
                (select count(*)::int from organization_ai_integrations where organization_id = ${ORG_ID}) as organization_ai_integrations,
                (select count(*)::int from automation_deliveries where organization_id = ${ORG_ID}) as automation_deliveries,
                (select count(*)::int from automation_run_steps where organization_id = ${ORG_ID}) as automation_run_steps,
                (select count(*)::int from automation_runs where organization_id = ${ORG_ID}) as automation_runs,
                (select count(*)::int from automation_step_counts where organization_id = ${ORG_ID}) as automation_step_counts,
                (select count(*)::int from automation_versions where organization_id = ${ORG_ID}) as automation_versions,
                (select count(*)::int from automations where organization_id = ${ORG_ID}) as automations,
                (select count(*)::int from images where organization_id = ${ORG_ID}) as images,
                (select count(*)::int from content_blocks where organization_id = ${ORG_ID}) as content_blocks,
                (select count(*)::int from templates where organization_id = ${ORG_ID}) as templates,
                (select count(*)::int from transactional_messages where organization_id = ${ORG_ID}) as transactional_messages,
                (select count(*)::int from incoming_webhooks where organization_id = ${ORG_ID}) as incoming_webhooks,
                (select count(*)::int from incoming_webhook_deduplications where organization_id = ${ORG_ID}) as incoming_webhook_deduplications,
                (select count(*)::int from incoming_webhook_samples where organization_id = ${ORG_ID}) as incoming_webhook_samples,
                (select count(*)::int from outbound_webhooks where organization_id = ${ORG_ID}) as outbound_webhooks,
                (select count(*)::int from outbound_webhook_deliveries where organization_id = ${ORG_ID}) as outbound_webhook_deliveries,
                (select count(*)::int from provider_webhook_deliveries where organization_id = ${ORG_ID}) as provider_webhook_deliveries
            `;

              const [orgBCounts] = yield* sql<{
                readonly organizations: number;
                readonly organization_ai_integrations: number;
                readonly automations: number;
                readonly automation_runs: number;
                readonly contacts: number;
                readonly campaign_isp_totals: number;
                readonly campaign_link_clicks: number;
                readonly campaign_recipient_link_clicks: number;
                readonly contact_events: number;
                readonly contact_event_idempotency: number;
                readonly campaign_recipients: number;
                readonly delivery_events: number;
                readonly images: number;
                readonly content_blocks: number;
                readonly contact_import_rows: number;
                readonly transactional_messages: number;
                readonly incoming_webhooks: number;
                readonly incoming_webhook_deduplications: number;
                readonly incoming_webhook_samples: number;
                readonly outbound_webhooks: number;
                readonly outbound_webhook_deliveries: number;
                readonly provider_webhook_deliveries: number;
              }>`
              select
                (select count(*)::int from organizations where id = ${OTHER_ORG_ID}) as organizations,
                (select count(*)::int from organization_ai_integrations where organization_id = ${OTHER_ORG_ID}) as organization_ai_integrations,
                (select count(*)::int from automations where organization_id = ${OTHER_ORG_ID}) as automations,
                (select count(*)::int from automation_runs where organization_id = ${OTHER_ORG_ID}) as automation_runs,
                (select count(*)::int from contacts where organization_id = ${OTHER_ORG_ID}) as contacts,
                (select count(*)::int from campaign_isp_totals where organization_id = ${OTHER_ORG_ID}) as campaign_isp_totals,
                (select count(*)::int from campaign_link_clicks where organization_id = ${OTHER_ORG_ID}) as campaign_link_clicks,
                (select count(*)::int from campaign_recipient_link_clicks where organization_id = ${OTHER_ORG_ID}) as campaign_recipient_link_clicks,
                (select count(*)::int from contact_events where organization_id = ${OTHER_ORG_ID}) as contact_events,
                (select count(*)::int from contact_event_idempotency where organization_id = ${OTHER_ORG_ID}) as contact_event_idempotency,
                (select count(*)::int from campaign_recipients where organization_id = ${OTHER_ORG_ID}) as campaign_recipients,
                (select count(*)::int from delivery_events where organization_id = ${OTHER_ORG_ID}) as delivery_events,
                (select count(*)::int from images where organization_id = ${OTHER_ORG_ID}) as images,
                (select count(*)::int from content_blocks where organization_id = ${OTHER_ORG_ID}) as content_blocks,
                (select count(*)::int from contact_import_rows where organization_id = ${OTHER_ORG_ID}) as contact_import_rows,
                (select count(*)::int from transactional_messages where organization_id = ${OTHER_ORG_ID}) as transactional_messages,
                (select count(*)::int from incoming_webhooks where organization_id = ${OTHER_ORG_ID}) as incoming_webhooks,
                (select count(*)::int from incoming_webhook_deduplications where organization_id = ${OTHER_ORG_ID}) as incoming_webhook_deduplications,
                (select count(*)::int from incoming_webhook_samples where organization_id = ${OTHER_ORG_ID}) as incoming_webhook_samples,
                (select count(*)::int from outbound_webhooks where organization_id = ${OTHER_ORG_ID}) as outbound_webhooks,
                (select count(*)::int from outbound_webhook_deliveries where organization_id = ${OTHER_ORG_ID}) as outbound_webhook_deliveries,
                (select count(*)::int from provider_webhook_deliveries where organization_id = ${OTHER_ORG_ID}) as provider_webhook_deliveries
            `;

              return { batches, orgACounts, orgBCounts };
            }
          ).pipe(Effect.provide(pg));

          const batchesByTable = new Map<string, number[]>();

          for (const row of verification.batches) {
            const existing = batchesByTable.get(row.table_name);

            if (existing === undefined) {
              batchesByTable.set(row.table_name, [row.deleted_count]);
            } else {
              existing.push(row.deleted_count);
            }
          }

          for (const table of [...trackedTables, "delivery_events"]) {
            assert.deepStrictEqual(
              batchesByTable.get(table),
              [5000, 200],
              `expected bounded multi-batch deletes for ${table}`
            );
          }

          assert.deepStrictEqual(verification.orgACounts, {
            api_keys: 0,
            automation_deliveries: 0,
            automation_run_steps: 0,
            automation_runs: 0,
            automation_step_counts: 0,
            automation_versions: 0,
            automations: 0,
            campaign_isp_totals: 0,
            campaign_link_clicks: 0,
            campaign_lists: 0,
            campaign_recipient_link_clicks: 0,
            campaign_recipients: 0,
            campaign_totals: 0,
            campaigns: 0,
            confirmation_deliveries: 0,
            contact_engagement: 0,
            contact_event_idempotency: 0,
            contact_events: 0,
            contact_field_values: 0,
            contact_fields: 0,
            contact_import_rows: 0,
            contact_import_skipped_rows: 0,
            contact_imports: 0,
            contacts: 0,
            content_blocks: 0,
            delivery_events: 0,
            images: 0,
            incoming_webhook_deduplications: 0,
            incoming_webhook_samples: 0,
            incoming_webhooks: 0,
            invitations: 0,
            lists: 0,
            members: 0,
            organization_ai_integrations: 0,
            organizations: 0,
            outbound_webhook_deliveries: 0,
            outbound_webhooks: 0,
            provider_connections: 0,
            provider_setup_sessions: 0,
            provider_webhook_deliveries: 0,
            security_events: 0,
            send_slots: 0,
            sending_domains: 0,
            sns_messages: 0,
            subscriptions: 0,
            suppressions: 0,
            templates: 0,
            transactional_messages: 0,
          });

          assert.deepStrictEqual(verification.orgBCounts, {
            automation_runs: 3,
            automations: 1,
            campaign_isp_totals: 1,
            campaign_link_clicks: 3,
            campaign_recipient_link_clicks: 3,
            campaign_recipients: 3,
            contact_event_idempotency: 1,
            contact_events: 3,
            contact_import_rows: 3,
            contacts: 3,
            content_blocks: 1,
            delivery_events: 3,
            images: 2,
            incoming_webhook_deduplications: 1,
            incoming_webhook_samples: 1,
            incoming_webhooks: 1,
            organization_ai_integrations: 1,
            organizations: 1,
            outbound_webhook_deliveries: 3,
            outbound_webhooks: 1,
            provider_webhook_deliveries: 1,
            transactional_messages: 3,
          });
        }),
      // oxlint-disable-next-line landmines-testing/no-flake-masking -- creates a fresh migrated Postgres database, seeds 5,200 rows per high-volume table, and verifies bounded multi-batch Organization deletion.
      30_000
    );

    test.effect(
      "blocks on concurrent owner demotion or removal and fails atomically without deleting any tenant data",
      () =>
        Effect.gen(function* verifyAtomicAuthorizationUnderRace() {
          const { pg, sessions, url } = yield* setupDatabase;

          yield* seedTenantTables(ORG_ID, "race", 5).pipe(Effect.provide(pg));

          const connA = PgClient.layer({ url: Redacted.make(url) });
          const connB = PgClient.layer({ url: Redacted.make(url) });
          const observerConn = PgClient.layer({ url: Redacted.make(url) });
          const databaseB = DatabaseLive.pipe(Layer.provideMerge(connB));

          const reposB = Layer.mergeAll(
            connB,
            sessions,
            OrganizationsLive.pipe(
              Layer.provide(Layer.mergeAll(databaseB, testCipherLayer)),
              Layer.provide(SecureRandom.layerWebCrypto)
            ),
            RateLimiterLive.pipe(Layer.provide(databaseB))
          );

          const waitForBlockedLock = Effect.gen(function* pollBlockedLock() {
            const sql = yield* SqlClient.SqlClient;

            for (let attempt = 0; attempt < 200; attempt += 1) {
              const [row] = yield* sql<{ readonly waiting: number }>`
                select count(*)::int as waiting
                from pg_stat_activity
                where datname = current_database()
                  and wait_event_type = 'Lock'
                  and state = 'active'
              `;

              if ((row?.waiting ?? 0) > 0) {
                return true;
              }

              yield* TestClock.withLive(Effect.sleep("10 millis"));
            }

            return false;
          }).pipe(Effect.provide(observerConn));

          const demotionLocked = yield* Deferred.make<undefined>();
          const releaseDemotion = yield* Deferred.make<undefined>();

          const demoteFiber = yield* Effect.gen(function* holdDemotion() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql.withTransaction(
              Effect.gen(function* tx() {
                yield* sql`
                  select id from organizations where id = ${ORG_ID} for no key update
                `;
                yield* sql`
                  update members
                  set role = 'admin'
                  where organization_id = ${ORG_ID} and user_id = ${OWNER_ID}
                `;
                yield* Deferred.succeed(demotionLocked, undefined);
                yield* Deferred.await(releaseDemotion);
              })
            );
          }).pipe(Effect.provide(connA), Effect.orDie, Effect.forkChild);

          yield* Deferred.await(demotionLocked);

          const removeAfterDemotionFiber = yield* Effect.gen(
            function* attemptRemoveAfterDemotion() {
              const organizations = yield* Organizations;

              return yield* organizations.remove.pipe(Effect.result);
            }
          ).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(reposB),
            Effect.forkChild
          );

          const blockedOnDemotion = yield* waitForBlockedLock.pipe(
            Effect.ensuring(
              Deferred.succeed(releaseDemotion, undefined).pipe(
                Effect.andThen(Fiber.join(demoteFiber))
              )
            )
          );

          const demotionOutcome = yield* Fiber.join(removeAfterDemotionFiber);

          assert.isTrue(blockedOnDemotion);
          assert.strictEqual(demotionOutcome._tag, "Failure");

          if (demotionOutcome._tag === "Failure") {
            assert.strictEqual(
              demotionOutcome.failure._tag,
              "InsufficientRole"
            );
          }

          yield* Effect.gen(function* restoreOwner() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              update members
              set role = 'owner'
              where organization_id = ${ORG_ID} and user_id = ${OWNER_ID}
            `;
          }).pipe(Effect.provide(connA));

          const removalLocked = yield* Deferred.make<undefined>();
          const releaseRemoval = yield* Deferred.make<undefined>();

          const removeMemberFiber = yield* Effect.gen(function* holdRemoval() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql.withTransaction(
              Effect.gen(function* tx() {
                yield* sql`
                  select id from organizations where id = ${ORG_ID} for no key update
                `;
                yield* sql`
                  delete from members
                  where organization_id = ${ORG_ID} and user_id = ${OWNER_ID}
                `;
                yield* Deferred.succeed(removalLocked, undefined);
                yield* Deferred.await(releaseRemoval);
              })
            );
          }).pipe(Effect.provide(connA), Effect.orDie, Effect.forkChild);

          yield* Deferred.await(removalLocked);

          const removeAfterRemovalFiber = yield* Effect.gen(
            function* attemptRemoveAfterRemoval() {
              const organizations = yield* Organizations;

              return yield* organizations.remove.pipe(Effect.result);
            }
          ).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(reposB),
            Effect.forkChild
          );

          const blockedOnRemoval = yield* waitForBlockedLock.pipe(
            Effect.ensuring(
              Deferred.succeed(releaseRemoval, undefined).pipe(
                Effect.andThen(Fiber.join(removeMemberFiber))
              )
            )
          );

          const removalOutcome = yield* Fiber.join(removeAfterRemovalFiber);

          assert.isTrue(blockedOnRemoval);
          assert.strictEqual(removalOutcome._tag, "Failure");

          if (removalOutcome._tag === "Failure") {
            assert.strictEqual(
              removalOutcome.failure._tag,
              "OrganizationNotFound"
            );
          }

          const [intactCounts] = yield* Effect.gen(function* checkIntact() {
            const sql = yield* SqlClient.SqlClient;

            return yield* sql<{
              readonly organizations: number;
              readonly active_organizations: number;
              readonly contacts: number;
              readonly campaign_recipients: number;
              readonly delivery_events: number;
              readonly images: number;
              readonly contact_import_rows: number;
            }>`
              select
                (select count(*)::int from organizations where id = ${ORG_ID}) as organizations,
                (select count(*)::int from organizations where id = ${ORG_ID} and deleting_at is null) as active_organizations,
                (select count(*)::int from contacts where organization_id = ${ORG_ID}) as contacts,
                (select count(*)::int from campaign_recipients where organization_id = ${ORG_ID}) as campaign_recipients,
                (select count(*)::int from delivery_events where organization_id = ${ORG_ID}) as delivery_events,
                (select count(*)::int from images where organization_id = ${ORG_ID}) as images,
                (select count(*)::int from contact_import_rows where organization_id = ${ORG_ID}) as contact_import_rows
            `;
          }).pipe(Effect.provide(observerConn));

          assert.deepStrictEqual(intactCounts, {
            active_organizations: 1,
            campaign_recipients: 5,
            contact_import_rows: 5,
            contacts: 5,
            delivery_events: 5,
            images: 2,
            organizations: 1,
          });
        }),
      // oxlint-disable-next-line landmines-testing/no-flake-masking -- creates a fresh migrated Postgres database and coordinates concurrent lock contention across multiple connections.
      30_000
    );
  }
);
