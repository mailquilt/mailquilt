import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import {
  asMemberOf,
  asSignedIn,
  Campaigns,
  ContactEvents,
  Contacts,
  EventRetention,
  Lists,
  OPERATIONAL_RETENTION_BATCH_SIZE,
  OPERATIONAL_RETENTION_FIXED_DAYS,
  OPERATIONAL_RETENTION_MAX_CHUNKS,
  pruneOperationalRetention,
  RateLimiter,
  Sessions,
} from "@repo/core";
import type {
  OperationalRetentionPruneInput,
  OperationalRetentionPruneResult,
} from "@repo/core";
import {
  ContactIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  TagIdSchema,
  UserIdSchema,
} from "@repo/domain";
import { sql } from "drizzle-orm";
import { EffectLogger } from "drizzle-orm/effect-core";
import * as PgDrizzle from "drizzle-orm/effect-postgres";
import {
  DateTime,
  Deferred,
  Duration,
  Effect,
  Fiber,
  Layer,
  Option,
  Redacted,
} from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { Database, DatabaseLive } from "../src/database.ts";
import { newestFirstPage } from "../src/helpers/newest-first-page.ts";
import {
  campaignRecipientsSql,
  compileSegmentDefinition,
} from "../src/helpers/segment-compiler.ts";
import { OperationalRetentionLive } from "../src/index.ts";
import { migrateDatabase } from "../src/migrate.ts";
import { CampaignsLive } from "../src/repositories/campaigns.ts";
import { ContactEventsLive } from "../src/repositories/contact-events.ts";
import { ContactsLive } from "../src/repositories/contacts.ts";
import { ListsLive } from "../src/repositories/lists.ts";
import { OrganizationsLive } from "../src/repositories/organizations.ts";
import { RateLimiterLive } from "../src/repositories/rate-limiter.ts";
import { contacts } from "../src/schema.ts";
import { emptyDatabase, PostgresLive } from "./postgres.ts";

const ORG_A = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn64a");
const ORG_B = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn64b");
const OWNER_ID = UserIdSchema.make("usr_01h455vb4pex5vsknk084sn64a");

const NOW = DateTime.makeUnsafe("2026-12-24T12:00:00Z");

const makeFreshDb = Effect.gen(function* createFreshDb() {
  const url = yield* emptyDatabase;
  const pgLayer = PgClient.layer({ url: Redacted.make(url) });

  yield* migrateDatabase.pipe(
    Effect.provide(DatabaseLive),
    Effect.provide(pgLayer)
  );

  const dbLayer = DatabaseLive.pipe(Layer.provideMerge(pgLayer));

  const sessionsLayer = Layer.succeed(Sessions, {
    currentUser: Effect.succeed(
      Option.some({
        email: "owner@w64.example",
        id: OWNER_ID,
        ipAddress: Option.none(),
        signedInAt: NOW,
      })
    ),
  });

  const appLayer = Layer.mergeAll(
    CampaignsLive,
    ContactEventsLive,
    ContactsLive,
    ListsLive,
    OperationalRetentionLive,
    OrganizationsLive,
    RateLimiterLive,
    sessionsLayer
  ).pipe(
    Layer.provideMerge(dbLayer),
    Layer.provide(SecureRandom.layerWebCrypto)
  );

  return { appLayer, pgLayer, url };
});

const seedOrg = (organizationId: string, name: string) =>
  Effect.gen(function* seedOrganization() {
    const pg = yield* SqlClient.SqlClient;

    yield* pg`
      insert into users (id, name, email)
      values (${OWNER_ID}, 'W64 Owner', 'owner@w64.example')
      on conflict (id) do nothing
    `;
    yield* pg`
      insert into organizations (id, name)
      values (${organizationId}, ${name})
      on conflict (id) do nothing
    `;
    yield* pg`
      insert into members (id, organization_id, user_id, role)
      values (${`mem_${organizationId}`}, ${organizationId}, ${OWNER_ID}, 'owner')
      on conflict (organization_id, user_id) do nothing
    `;
  });

interface ExplainNode {
  readonly "Index Name"?: string;
  readonly "Node Type": string;
  readonly Plans?: readonly ExplainNode[];
  readonly "Relation Name"?: string;
}

const collectPlanNodes = (root: ExplainNode) => {
  const nodes: ExplainNode[] = [];
  const stack: ExplainNode[] = [root];

  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    nodes.push(node);

    for (const child of node.Plans ?? []) {
      stack.push(child);
    }
  }

  return nodes;
};

layer(PostgresLive, { timeout: "2 minutes" })(
  "Operational retention and high-scale query optimizations",
  (test) => {
    test.effect(
      "prunes expired operational tables in bounded SKIP LOCKED chunks, respects EventRetention=forever, and preserves active/recent rows",
      () =>
        Effect.gen(function* verifyOperationalRetention() {
          assert.strictEqual(OPERATIONAL_RETENTION_BATCH_SIZE, 5000);
          assert.strictEqual(OPERATIONAL_RETENTION_MAX_CHUNKS, 200);
          assert.strictEqual(OPERATIONAL_RETENTION_FIXED_DAYS, 90);

          const { appLayer, pgLayer } = yield* makeFreshDb;

          yield* TestClock.setTime(DateTime.toEpochMillis(NOW));

          yield* Effect.gen(function* seedAndPrune() {
            const pg = yield* SqlClient.SqlClient;

            yield* seedOrg(ORG_A, "Retention Org");

            const oldEventTs = "2025-09-15T00:00:00Z";
            const recentEventTs = "2026-11-15T00:00:00Z";
            const oldFixedTs = "2026-08-01T00:00:00Z";
            const recentFixedTs = "2026-11-20T00:00:00Z";
            const expiredAuthTs = "2026-12-23T00:00:00Z";
            const activeAuthTs = "2026-12-25T00:00:00Z";
            const urlHash = "a".repeat(64);

            yield* pg`
              insert into contacts (id, organization_id, email)
              values ('cnt_ret_1', ${ORG_A}, 'ret@w64.example')
            `;

            yield* pg`
              insert into transactional_messages (
                id, organization_id, to_email, from_email, subject, html, text,
                status, sent_at, failed_at, failure_reason, failure_detail, created_at, updated_at
              )
              values
                ('trx_old_sent', ${ORG_A}, 'a@w64.example', 'from@w64.example', 'Old Sent', '<p>hi</p>', 'hi', 'sent', ${oldEventTs}::timestamptz, null, null, null, ${oldEventTs}::timestamptz, ${oldEventTs}::timestamptz),
                ('trx_old_failed', ${ORG_A}, 'b@w64.example', 'from@w64.example', 'Old Failed', '<p>hi</p>', 'hi', 'failed', null, ${oldEventTs}::timestamptz, 'failed', 'bounce', ${oldEventTs}::timestamptz, ${oldEventTs}::timestamptz),
                ('trx_old_queued', ${ORG_A}, 'c@w64.example', 'from@w64.example', 'Old Queued', '<p>hi</p>', 'hi', 'queued', null, null, null, null, ${oldEventTs}::timestamptz, ${oldEventTs}::timestamptz),
                ('trx_recent_sent', ${ORG_A}, 'd@w64.example', 'from@w64.example', 'Recent Sent', '<p>hi</p>', 'hi', 'sent', ${recentEventTs}::timestamptz, null, null, null, ${recentEventTs}::timestamptz, ${recentEventTs}::timestamptz)
            `;

            yield* pg`
              insert into campaigns (
                id, organization_id, subject, from_email, html, status, sent_at, created_at, updated_at
              )
              values
                ('cmp_old_sent', ${ORG_A}, 'Old Sent', 'from@w64.example', '<p>hi</p>', 'sent', ${oldEventTs}::timestamptz, ${oldEventTs}::timestamptz, ${oldEventTs}::timestamptz),
                ('cmp_recent_sent', ${ORG_A}, 'Recent Sent', 'from@w64.example', '<p>hi</p>', 'sent', ${recentEventTs}::timestamptz, ${recentEventTs}::timestamptz, ${recentEventTs}::timestamptz),
                ('cmp_old_draft', ${ORG_A}, 'Old Draft', 'from@w64.example', '<p>hi</p>', 'draft', null, ${oldEventTs}::timestamptz, ${oldEventTs}::timestamptz)
            `;

            yield* pg`
              insert into campaign_recipient_link_clicks (
                organization_id, campaign_id, contact_id, url_hash, first_clicked_at
              )
              values
                (${ORG_A}, 'cmp_old_sent', 'cnt_ret_1', ${urlHash}, ${oldEventTs}::timestamptz),
                (${ORG_A}, 'cmp_recent_sent', 'cnt_ret_1', ${urlHash}, ${recentEventTs}::timestamptz),
                (${ORG_A}, 'cmp_old_draft', 'cnt_ret_1', ${urlHash}, ${oldEventTs}::timestamptz)
            `;

            yield* pg`
              insert into automations (id, organization_id, name, status, draft_definition)
              values ('aut_ret_1', ${ORG_A}, 'Ret Auto', 'draft', '{}'::jsonb)
            `;
            yield* pg`
              insert into automation_versions (
                id, organization_id, automation_id, version_number, trigger, entry_step_id, steps
              )
              values ('auv_ret_1', ${ORG_A}, 'aut_ret_1', 1, '{}'::jsonb, 'stp_1', '[]'::jsonb)
            `;
            yield* pg`
              update automations
              set status = 'active', published_version_id = 'auv_ret_1'
              where id = 'aut_ret_1'
            `;
            yield* pg`
              insert into automation_runs (
                id, organization_id, automation_id, version_id, contact_id,
                status, started_at, completed_at, updated_at
              )
              values
                ('aur_old_done', ${ORG_A}, 'aut_ret_1', 'auv_ret_1', 'cnt_ret_1', 'completed', ${oldEventTs}::timestamptz, ${oldEventTs}::timestamptz, ${oldEventTs}::timestamptz),
                ('aur_old_exited', ${ORG_A}, 'aut_ret_1', 'auv_ret_1', 'cnt_ret_1', 'exited', ${oldEventTs}::timestamptz, ${oldEventTs}::timestamptz, ${oldEventTs}::timestamptz),
                ('aur_old_failed', ${ORG_A}, 'aut_ret_1', 'auv_ret_1', 'cnt_ret_1', 'failed', ${oldEventTs}::timestamptz, ${oldEventTs}::timestamptz, ${oldEventTs}::timestamptz),
                ('aur_old_running', ${ORG_A}, 'aut_ret_1', 'auv_ret_1', 'cnt_ret_1', 'running', ${oldEventTs}::timestamptz, null, ${oldEventTs}::timestamptz),
                ('aur_recent_done', ${ORG_A}, 'aut_ret_1', 'auv_ret_1', 'cnt_ret_1', 'completed', ${recentEventTs}::timestamptz, ${recentEventTs}::timestamptz, ${recentEventTs}::timestamptz)
            `;
            yield* pg`
              insert into automation_deliveries (
                organization_id, run_id, step_id, contact_id, email, sent_at
              )
              values
                (${ORG_A}, 'aur_old_done', 'stp_1', 'cnt_ret_1', 'ret@w64.example', ${oldEventTs}::timestamptz),
                (${ORG_A}, 'aur_old_exited', 'stp_1', 'cnt_ret_1', 'ret@w64.example', ${oldEventTs}::timestamptz),
                (${ORG_A}, 'aur_old_failed', 'stp_1', 'cnt_ret_1', 'ret@w64.example', ${oldEventTs}::timestamptz),
                (${ORG_A}, 'aur_old_running', 'stp_1', 'cnt_ret_1', 'ret@w64.example', ${oldEventTs}::timestamptz),
                (${ORG_A}, 'aur_recent_done', 'stp_1', 'cnt_ret_1', 'ret@w64.example', ${recentEventTs}::timestamptz)
            `;
            yield* pg`
              insert into automation_run_steps (
                organization_id, run_id, step_id, status, executed_at
              )
              values
                (${ORG_A}, 'aur_old_done', 'stp_1', 'completed', ${oldEventTs}::timestamptz),
                (${ORG_A}, 'aur_old_exited', 'stp_1', 'skipped', ${oldEventTs}::timestamptz),
                (${ORG_A}, 'aur_old_failed', 'stp_1', 'failed', ${oldEventTs}::timestamptz),
                (${ORG_A}, 'aur_old_running', 'stp_1', 'waiting', ${oldEventTs}::timestamptz),
                (${ORG_A}, 'aur_recent_done', 'stp_1', 'completed', ${recentEventTs}::timestamptz)
            `;

            yield* pg`
              insert into confirmation_deliveries (
                organization_id, provider_message_id, contact_id, email, created_at
              )
              values
                (${ORG_A}, 'msg_old_conf', 'cnt_ret_1', 'ret@w64.example', ${oldFixedTs}::timestamptz),
                (${ORG_A}, 'msg_recent_conf', 'cnt_ret_1', 'ret@w64.example', ${recentFixedTs}::timestamptz)
            `;

            yield* pg`
              insert into contact_imports (
                id, organization_id, status, headers, sample_rows,
                created_at, completed_at, updated_at
              )
              values
                ('imp_old_done', ${ORG_A}, 'completed', '[]'::jsonb, '[]'::jsonb, ${oldFixedTs}::timestamptz, ${oldFixedTs}::timestamptz, ${oldFixedTs}::timestamptz),
                ('imp_recent_done', ${ORG_A}, 'completed', '[]'::jsonb, '[]'::jsonb, ${recentFixedTs}::timestamptz, ${recentFixedTs}::timestamptz, ${recentFixedTs}::timestamptz),
                ('imp_old_running', ${ORG_A}, 'processing', '[]'::jsonb, '[]'::jsonb, ${oldFixedTs}::timestamptz, null, ${oldFixedTs}::timestamptz)
            `;
            yield* pg`
              insert into contact_import_skipped_rows (
                organization_id, import_id, row_number, email, reason
              )
              values
                (${ORG_A}, 'imp_old_done', 1, 'bad1@w64.example', 'Invalid email'),
                (${ORG_A}, 'imp_old_done', 2, 'bad2@w64.example', 'Invalid email'),
                (${ORG_A}, 'imp_recent_done', 1, 'bad3@w64.example', 'Invalid email'),
                (${ORG_A}, 'imp_old_running', 1, 'bad4@w64.example', 'Invalid email')
            `;

            yield* pg`
              insert into billing_webhook_events (provider, event_id, processed_at)
              values
                ('creem', 'evt_old_bill', ${oldFixedTs}::timestamptz),
                ('creem', 'evt_recent_bill', ${recentFixedTs}::timestamptz)
            `;

            yield* pg`
              insert into sessions (id, token, user_id, expires_at)
              values
                ('ses_old_1', 'tok_old_1', ${OWNER_ID}, ${expiredAuthTs}::timestamptz),
                ('ses_active_1', 'tok_active_1', ${OWNER_ID}, ${activeAuthTs}::timestamptz)
            `;
            yield* pg`
              insert into verifications (id, identifier, value, expires_at)
              values
                ('ver_old_1', 'id_old', 'val_old', ${expiredAuthTs}::timestamptz),
                ('ver_active_1', 'id_active', 'val_active', ${activeAuthTs}::timestamptz)
            `;

            const foreverResult: OperationalRetentionPruneResult =
              yield* pruneOperationalRetention().pipe(
                Effect.provide(
                  Layer.succeed(EventRetention, { window: "forever" })
                )
              );

            assert.deepStrictEqual(foreverResult, {
              automationDeliveries: 0,
              automationRunSteps: 0,
              billingWebhookEvents: 1,
              campaignRecipientLinkClicks: 0,
              confirmationDeliveries: 1,
              contactImportSkippedRows: 2,
              reachedLimit: false,
              sessions: 1,
              transactionalMessages: 0,
              verifications: 1,
            });

            const lockHeld = yield* Deferred.make<undefined>();
            const releaseLock = yield* Deferred.make<undefined>();

            const locker = yield* Effect.gen(function* lockOneMessage() {
              const lockSql = yield* SqlClient.SqlClient;

              yield* lockSql.withTransaction(
                Effect.gen(function* holdRowLock() {
                  yield* lockSql`
                    select id from transactional_messages
                    where id = 'trx_old_failed'
                    for update
                  `;
                  yield* Deferred.succeed(lockHeld, undefined);
                  yield* Deferred.await(releaseLock);
                })
              );
            }).pipe(Effect.provide(pgLayer), Effect.orDie, Effect.forkChild);

            yield* Deferred.await(lockHeld);

            const cappedResult = yield* pruneOperationalRetention({
              chunkSize: 2,
              maxChunksPerTable: 1,
            }).pipe(
              Effect.provide(Layer.succeed(EventRetention, { window: 13 })),
              Effect.ensuring(
                Deferred.succeed(releaseLock, undefined).pipe(
                  Effect.andThen(Fiber.join(locker))
                )
              )
            );

            assert.strictEqual(cappedResult.transactionalMessages, 1);
            assert.strictEqual(cappedResult.campaignRecipientLinkClicks, 1);
            assert.strictEqual(cappedResult.automationDeliveries, 2);
            assert.strictEqual(cappedResult.automationRunSteps, 2);
            assert.strictEqual(cappedResult.reachedLimit, true);

            const drainResult = yield* pruneOperationalRetention({
              chunkSize: 2,
              maxChunksPerTable: 10,
            }).pipe(
              Effect.provide(Layer.succeed(EventRetention, { window: 13 }))
            );

            assert.strictEqual(drainResult.transactionalMessages, 1);
            assert.strictEqual(drainResult.campaignRecipientLinkClicks, 0);
            assert.strictEqual(drainResult.automationDeliveries, 1);
            assert.strictEqual(drainResult.automationRunSteps, 1);
            assert.strictEqual(drainResult.reachedLimit, false);

            const [remaining] = yield* pg<{
              readonly automation_deliveries: number;
              readonly automation_run_steps: number;
              readonly automation_runs: number;
              readonly billing_webhook_events: number;
              readonly campaign_recipient_link_clicks: number;
              readonly confirmation_deliveries: number;
              readonly contact_import_skipped_rows: number;
              readonly sessions: number;
              readonly transactional_messages: number;
              readonly verifications: number;
            }>`
              select
                (select count(*)::int from transactional_messages) as transactional_messages,
                (select count(*)::int from campaign_recipient_link_clicks) as campaign_recipient_link_clicks,
                (select count(*)::int from automation_runs) as automation_runs,
                (select count(*)::int from automation_deliveries) as automation_deliveries,
                (select count(*)::int from automation_run_steps) as automation_run_steps,
                (select count(*)::int from confirmation_deliveries) as confirmation_deliveries,
                (select count(*)::int from contact_import_skipped_rows) as contact_import_skipped_rows,
                (select count(*)::int from billing_webhook_events) as billing_webhook_events,
                (select count(*)::int from sessions) as sessions,
                (select count(*)::int from verifications) as verifications
            `;

            assert.deepStrictEqual(remaining, {
              automation_deliveries: 2,
              automation_run_steps: 2,
              automation_runs: 5,
              billing_webhook_events: 1,
              campaign_recipient_link_clicks: 2,
              confirmation_deliveries: 1,
              contact_import_skipped_rows: 2,
              sessions: 1,
              transactional_messages: 2,
              verifications: 1,
            });

            const sampleInput: OperationalRetentionPruneInput = {
              eventRetentionCutoff: null,
              fixedRetentionCutoff: NOW,
              now: NOW,
            };

            assert.isNull(sampleInput.eventRetentionCutoff);
          }).pipe(Effect.provide(appLayer));
        })
    );

    test.effect(
      "stamps campaigns.recipients_pruned_at only after all recipient rows of an expired terminal Campaign are deleted",
      () =>
        Effect.gen(function* verifyRecipientsPrunedAtStamp() {
          const { appLayer } = yield* makeFreshDb;

          yield* Effect.gen(function* runStampScenario() {
            const pg = yield* SqlClient.SqlClient;
            const campaignsRepo = yield* Campaigns;

            yield* seedOrg(ORG_A, "Prune Stamp Org");

            yield* pg`
              insert into campaigns (
                id, organization_id, subject, from_email, html, status, sent_at, created_at, updated_at
              )
              values
                ('cmp_stamp_1', ${ORG_A}, 'Stamp 1', 'from@w64.example', '<p>hi</p>', 'sent', '2025-05-01T00:00:00Z'::timestamptz, '2025-05-01T00:00:00Z'::timestamptz, '2025-05-01T00:00:00Z'::timestamptz),
                ('cmp_stamp_empty', ${ORG_A}, 'Stamp Empty', 'from@w64.example', '<p>hi</p>', 'cancelled', null, '2025-05-02T00:00:00Z'::timestamptz, '2025-05-02T00:00:00Z'::timestamptz)
            `;
            yield* pg`
              insert into campaign_recipients (
                organization_id, campaign_id, contact_id, email, batch, status
              )
              values
                (${ORG_A}, 'cmp_stamp_1', 'cnt_s1', 's1@w64.example', 0, 'sent'),
                (${ORG_A}, 'cmp_stamp_1', 'cnt_s2', 's2@w64.example', 0, 'sent'),
                (${ORG_A}, 'cmp_stamp_1', 'cnt_s3', 's3@w64.example', 0, 'sent')
            `;

            const cutoff = DateTime.makeUnsafe("2025-11-01T00:00:00Z");

            const firstPass = yield* campaignsRepo.pruneExpiredRecipients(
              cutoff,
              { chunkSize: 2, maxChunks: 1 }
            );

            assert.deepStrictEqual(firstPass, {
              deleted: 2,
              reachedLimit: true,
            });

            const afterFirst = yield* pg<{
              readonly id: string;
              readonly pruned: boolean;
            }>`
              select id, recipients_pruned_at is not null as pruned
              from campaigns
              where id in ('cmp_stamp_1', 'cmp_stamp_empty')
              order by id
            `;

            assert.deepStrictEqual(afterFirst, [
              { id: "cmp_stamp_1", pruned: false },
              { id: "cmp_stamp_empty", pruned: true },
            ]);

            const secondPass = yield* campaignsRepo.pruneExpiredRecipients(
              cutoff,
              { chunkSize: 2, maxChunks: 5 }
            );

            assert.deepStrictEqual(secondPass, {
              deleted: 1,
              reachedLimit: false,
            });

            const afterSecond = yield* pg<{
              readonly id: string;
              readonly pruned: boolean;
            }>`
              select id, recipients_pruned_at is not null as pruned
              from campaigns
              where id in ('cmp_stamp_1', 'cmp_stamp_empty')
              order by id
            `;

            assert.deepStrictEqual(afterSecond, [
              { id: "cmp_stamp_1", pruned: true },
              { id: "cmp_stamp_empty", pruned: true },
            ]);
          }).pipe(Effect.provide(appLayer));
        })
    );

    test.effect(
      "lists distinct Contact Event names via recursive loose index scan in exact order across partitions and orgs",
      () =>
        Effect.gen(function* verifyLooseIndexScanEventNames() {
          const { appLayer } = yield* makeFreshDb;

          yield* Effect.gen(function* seedAndListNames() {
            const pg = yield* SqlClient.SqlClient;
            const contactEventsRepo = yield* ContactEvents;

            yield* seedOrg(ORG_A, "Events Org A");
            yield* seedOrg(ORG_B, "Events Org B");

            yield* pg`
              insert into contacts (id, organization_id, email)
              values
                ('cnt_ev_a', ${ORG_A}, 'a@w64.example'),
                ('cnt_ev_b', ${ORG_B}, 'b@w64.example')
            `;

            yield* pg`
              insert into contact_events (
                id, organization_id, contact_id, name, properties, source, occurred_at
              )
              values
                ('evt_1', ${ORG_A}, 'cnt_ev_a', 'signup', '{"plan":"pro"}'::jsonb, 'api', '2026-12-20T10:00:00Z'::timestamptz),
                ('evt_2', ${ORG_A}, 'cnt_ev_a', 'signup', '{"plan":"scale","referrer":"blog"}'::jsonb, 'api', '2026-12-24T09:00:00Z'::timestamptz),
                ('evt_3', ${ORG_A}, 'cnt_ev_a', 'purchase', '{"amount":99}'::jsonb, 'api', '2026-12-24T09:00:00Z'::timestamptz),
                ('evt_4', ${ORG_A}, 'cnt_ev_a', 'checkout', '{"cart":"abc"}'::jsonb, 'api', '2026-12-22T09:00:00Z'::timestamptz),
                ('evt_5', ${ORG_B}, 'cnt_ev_b', 'other_org_event', '{"secret":true}'::jsonb, 'api', '2026-12-24T11:00:00Z'::timestamptz)
            `;

            const namesA = yield* contactEventsRepo
              .listNames()
              .pipe(asMemberOf(ORG_A, "owner"), asSignedIn());

            assert.deepStrictEqual(
              namesA.map((item) => ({
                lastOccurredAt:
                  item.lastOccurredAt === null
                    ? null
                    : DateTime.formatIso(item.lastOccurredAt),
                name: item.name,
                propertyKeys: item.propertyKeys,
              })),
              [
                {
                  lastOccurredAt: "2026-12-24T09:00:00.000Z",
                  name: "purchase",
                  propertyKeys: ["amount"],
                },
                {
                  lastOccurredAt: "2026-12-24T09:00:00.000Z",
                  name: "signup",
                  propertyKeys: ["plan", "referrer"],
                },
                {
                  lastOccurredAt: "2026-12-22T09:00:00.000Z",
                  name: "checkout",
                  propertyKeys: ["cart"],
                },
              ]
            );
          }).pipe(Effect.provide(appLayer));
        })
    );

    test.effect(
      "prunes more than 5,000 expired rate_limits rows in one bounded loop while keeping active windows",
      () =>
        Effect.gen(function* verifyRateLimiterPruneLoop() {
          const { appLayer } = yield* makeFreshDb;

          yield* TestClock.setTime(DateTime.toEpochMillis(NOW));

          yield* Effect.gen(function* seedAndPruneRateLimits() {
            const pg = yield* SqlClient.SqlClient;
            const rateLimiter = yield* RateLimiter;

            yield* pg`
              insert into rate_limits (key, count, reset_at)
              select
                'expired:' || g::text,
                1,
                ${DateTime.formatIso(DateTime.subtract(NOW, { minutes: 5 }))}::timestamptz
              from generate_series(1, 5200) as g
            `;
            yield* pg`
              insert into rate_limits (key, count, reset_at)
              select
                'active:' || g::text,
                1,
                ${DateTime.formatIso(DateTime.addDuration(NOW, Duration.minutes(5)))}::timestamptz
              from generate_series(1, 5) as g
            `;

            assert.isDefined(rateLimiter.pruneExpired);

            const deleted = yield* rateLimiter.pruneExpired;

            assert.strictEqual(deleted, 5200);

            const [remaining] = yield* pg<{ readonly count: number }>`
              select count(*)::int as count from rate_limits
            `;

            assert.strictEqual(remaining?.count, 5);
          }).pipe(Effect.provide(appLayer));
        })
    );

    test.effect(
      "short-circuits newestFirstPage COUNT on un-overflowed first page, supports Lists.names, and plans partial address_flags GIN + multi-target UNION campaign queries",
      () =>
        Effect.gen(function* verifyPagingListsAndSegments() {
          const { appLayer } = yield* makeFreshDb;

          yield* Effect.gen(function* runChecks() {
            const pg = yield* SqlClient.SqlClient;
            const listsRepo = yield* Lists;
            const contactsRepo = yield* Contacts;

            yield* seedOrg(ORG_A, "Query Opt Org");

            const list1 = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn641");
            const list2 = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn642");
            const tag1 = TagIdSchema.make("tag_01h455vb4pex5vsknk084sn641");
            const tag2 = TagIdSchema.make("tag_01h455vb4pex5vsknk084sn642");

            yield* pg`
              insert into lists (id, organization_id, name, created_at)
              values
                (${list1}, ${ORG_A}, 'First List', '2026-12-01T00:00:00Z'::timestamptz),
                (${list2}, ${ORG_A}, 'Second List', '2026-12-02T00:00:00Z'::timestamptz)
            `;
            yield* pg`
              insert into tags (id, organization_id, name)
              values
                (${tag1}, ${ORG_A}, 'vip'),
                (${tag2}, ${ORG_A}, 'blocked')
            `;

            const contact1 = ContactIdSchema.make(
              "cnt_01h455vb4pex5vsknk084sn641"
            );

            const contact2 = ContactIdSchema.make(
              "cnt_01h455vb4pex5vsknk084sn642"
            );

            const contact3 = ContactIdSchema.make(
              "cnt_01h455vb4pex5vsknk084sn643"
            );

            yield* pg`
              insert into contacts (id, organization_id, email, address_flags)
              values
                (${contact1}, ${ORG_A}, 'q1@w64.example', array['role']::text[]),
                (${contact2}, ${ORG_A}, 'q2@w64.example', '{}'::text[]),
                (${contact3}, ${ORG_A}, 'q3@w64.example', '{}'::text[])
            `;
            yield* pg`
              insert into subscriptions (id, organization_id, list_id, contact_id, status)
              values
                ('sub_01h455vb4pex5vsknk084sn641', ${ORG_A}, ${list1}, ${contact1}, 'subscribed'),
                ('sub_01h455vb4pex5vsknk084sn642', ${ORG_A}, ${list2}, ${contact2}, 'subscribed'),
                ('sub_01h455vb4pex5vsknk084sn643', ${ORG_A}, ${list1}, ${contact3}, 'subscribed')
            `;
            yield* pg`
              insert into contact_tags (organization_id, contact_id, tag_id)
              values
                (${ORG_A}, ${contact2}, ${tag1}),
                (${ORG_A}, ${contact3}, ${tag2})
            `;

            const names = yield* listsRepo.names.pipe(
              asMemberOf(ORG_A, "owner"),
              asSignedIn()
            );

            assert.deepStrictEqual(names, [
              { id: list1, name: "First List" },
              { id: list2, name: "Second List" },
            ]);

            const loaded = yield* contactsRepo
              .get(contact1)
              .pipe(asMemberOf(ORG_A, "owner"), asSignedIn());

            assert.strictEqual(loaded.email, "q1@w64.example");

            const loggedQueries: string[] = [];

            const countingDb = yield* PgDrizzle.make().pipe(
              Effect.provide(
                EffectLogger.layerFromDrizzle({
                  logQuery: (query) => {
                    loggedQueries.push(query);
                  },
                })
              )
            );

            const page = yield* newestFirstPage(countingDb, {
              cursor: {},
              id: contacts.id,
              rows: (where, order, limit) =>
                countingDb
                  .select({ id: contacts.id })
                  .from(contacts)
                  .where(where)
                  .orderBy(order)
                  .limit(limit),
              scope: sql`${contacts.organizationId} = ${ORG_A}`,
              table: contacts,
            });

            assert.strictEqual(page.total, 3);
            assert.strictEqual(page.totalCapped, false);
            assert.strictEqual(loggedQueries.length, 1);

            const multiTargetQuery = campaignRecipientsSql({
              applyExclusions: true,
              excludedListIds: [],
              excludedSegments: [
                {
                  match: "all",
                  rules: [{ kind: "tag", operator: "has", tagId: tag2 }],
                },
              ],
              fieldsByKey: new Map(),
              listIds: [list1],
              organizationId: ORG_A,
              targetSegments: [
                {
                  match: "all",
                  rules: [{ kind: "tag", operator: "has", tagId: tag1 }],
                },
              ],
            });

            const db = yield* Database;

            const { rows: matchedRecipients } = yield* db.execute<{
              readonly id: string;
            }>(sql`select id from (${multiTargetQuery}) as r order by id asc`);

            assert.deepStrictEqual(
              matchedRecipients.map((row) => row.id),
              [contact1, contact2]
            );

            yield* pg`
              insert into contacts (id, organization_id, email, address_flags)
              select
                'cnt_flag_' || lpad(g::text, 5, '0'),
                ${ORG_A},
                'flagged' || g::text || '@w64.example',
                array['disposable']::text[]
              from generate_series(1, 2000) as g
            `;
            yield* pg`select gin_clean_pending_list('contacts_org_address_flags_gin_idx')`;
            yield* pg`analyze contacts`;

            const addressFlagPred = compileSegmentDefinition(
              {
                match: "all",
                rules: [
                  {
                    flag: "role",
                    kind: "address_flag",
                    operator: "has",
                  },
                ],
              },
              {
                contactAlias: sql.raw("c"),
                fieldsByKey: new Map(),
                organizationId: ORG_A,
              }
            );

            const { rows: explainRows } = yield* db.transaction(() =>
              Effect.gen(function* explainAddressFlag() {
                yield* db.execute(sql`set local enable_seqscan = off`);

                return yield* db.execute<{
                  readonly "QUERY PLAN": readonly {
                    readonly Plan: ExplainNode;
                  }[];
                }>(sql`
                  explain (format json)
                  select c.id
                  from contacts c
                  where c.organization_id = ${ORG_A}
                    and ${addressFlagPred}
                `);
              })
            );

            const root = explainRows[0]?.["QUERY PLAN"][0]?.Plan;

            assert.isDefined(root);

            if (root !== undefined) {
              const planNodes = collectPlanNodes(root);

              assert.isTrue(
                planNodes.some(
                  (node) =>
                    node["Index Name"] === "contacts_org_address_flags_gin_idx"
                ),
                `Expected contacts_org_address_flags_gin_idx in plan: ${JSON.stringify(root)}`
              );
            }
          }).pipe(Effect.provide(appLayer));
        })
    );

    test.effect(
      "stamps link_clicks_pruned_at, history_pruned_at, and skipped_rows_pruned_at only when fully drained (including 0-child parents) and never when maxChunks stops mid-parent",
      () =>
        Effect.gen(function* verifyRetentionWatermarks() {
          const { appLayer } = yield* makeFreshDb;

          yield* TestClock.setTime(DateTime.toEpochMillis(NOW));

          yield* Effect.gen(function* runWatermarkChecks() {
            const pg = yield* SqlClient.SqlClient;

            yield* seedOrg(ORG_A, "Watermark Org");

            const oldEventTs = "2025-09-15T00:00:00Z";
            const oldFixedTs = "2026-08-01T00:00:00Z";

            yield* pg`
              insert into contacts (id, organization_id, email)
              values
                ('cnt_wm_1', ${ORG_A}, 'wm1@w64.example'),
                ('cnt_wm_2', ${ORG_A}, 'wm2@w64.example'),
                ('cnt_wm_3', ${ORG_A}, 'wm3@w64.example')
            `;

            yield* pg`
              insert into campaigns (
                id, organization_id, subject, from_email, html, status, sent_at, created_at, updated_at
              )
              values
                ('cmp_wm_multi', ${ORG_A}, 'Multi', 'from@w64.example', '<p>hi</p>', 'sent', ${oldEventTs}::timestamptz, ${oldEventTs}::timestamptz, ${oldEventTs}::timestamptz),
                ('cmp_wm_empty', ${ORG_A}, 'Empty', 'from@w64.example', '<p>hi</p>', 'cancelled', null, ${oldEventTs}::timestamptz, ${oldEventTs}::timestamptz)
            `;
            yield* pg`
              insert into campaign_recipient_link_clicks (
                organization_id, campaign_id, contact_id, url_hash, first_clicked_at
              )
              values
                (${ORG_A}, 'cmp_wm_multi', 'cnt_wm_1', ${"1".repeat(64)}, ${oldEventTs}::timestamptz),
                (${ORG_A}, 'cmp_wm_multi', 'cnt_wm_2', ${"2".repeat(64)}, ${oldEventTs}::timestamptz),
                (${ORG_A}, 'cmp_wm_multi', 'cnt_wm_3', ${"3".repeat(64)}, ${oldEventTs}::timestamptz)
            `;

            yield* pg`
              insert into automations (id, organization_id, name, status, draft_definition)
              values ('aut_wm', ${ORG_A}, 'WM Auto', 'draft', '{}'::jsonb)
            `;
            yield* pg`
              insert into automation_versions (
                id, organization_id, automation_id, version_number, trigger, entry_step_id, steps
              )
              values ('auv_wm', ${ORG_A}, 'aut_wm', 1, '{}'::jsonb, 'stp_1', '[]'::jsonb)
            `;
            yield* pg`
              insert into automation_runs (
                id, organization_id, automation_id, version_id, contact_id,
                status, started_at, completed_at, updated_at
              )
              values
                ('aur_wm_multi', ${ORG_A}, 'aut_wm', 'auv_wm', 'cnt_wm_1', 'completed', ${oldEventTs}::timestamptz, ${oldEventTs}::timestamptz, ${oldEventTs}::timestamptz),
                ('aur_wm_empty', ${ORG_A}, 'aut_wm', 'auv_wm', 'cnt_wm_2', 'exited', ${oldEventTs}::timestamptz, ${oldEventTs}::timestamptz, ${oldEventTs}::timestamptz)
            `;
            yield* pg`
              insert into automation_deliveries (
                organization_id, run_id, step_id, contact_id, email, sent_at
              )
              values
                (${ORG_A}, 'aur_wm_multi', 'stp_1', 'cnt_wm_1', 'wm1@w64.example', ${oldEventTs}::timestamptz),
                (${ORG_A}, 'aur_wm_multi', 'stp_2', 'cnt_wm_1', 'wm1@w64.example', ${oldEventTs}::timestamptz),
                (${ORG_A}, 'aur_wm_multi', 'stp_3', 'cnt_wm_1', 'wm1@w64.example', ${oldEventTs}::timestamptz)
            `;
            yield* pg`
              insert into automation_run_steps (
                organization_id, run_id, step_id, status, executed_at
              )
              values
                (${ORG_A}, 'aur_wm_multi', 'stp_1', 'completed', ${oldEventTs}::timestamptz)
            `;

            yield* pg`
              insert into contact_imports (
                id, organization_id, status, error_message, headers, sample_rows,
                created_at, completed_at, updated_at
              )
              values
                ('imp_wm_multi', ${ORG_A}, 'completed', null, '[]'::jsonb, '[]'::jsonb, ${oldFixedTs}::timestamptz, ${oldFixedTs}::timestamptz, ${oldFixedTs}::timestamptz),
                ('imp_wm_empty', ${ORG_A}, 'failed', 'boom', '[]'::jsonb, '[]'::jsonb, ${oldFixedTs}::timestamptz, ${oldFixedTs}::timestamptz, ${oldFixedTs}::timestamptz)
            `;
            yield* pg`
              insert into contact_import_skipped_rows (
                organization_id, import_id, row_number, email, reason
              )
              values
                (${ORG_A}, 'imp_wm_multi', 1, 's1@w64.example', 'Bad'),
                (${ORG_A}, 'imp_wm_multi', 2, 's2@w64.example', 'Bad'),
                (${ORG_A}, 'imp_wm_multi', 3, 's3@w64.example', 'Bad')
            `;

            const firstPass = yield* pruneOperationalRetention({
              chunkSize: 2,
              maxChunksPerTable: 1,
            }).pipe(
              Effect.provide(Layer.succeed(EventRetention, { window: 13 }))
            );

            assert.strictEqual(firstPass.campaignRecipientLinkClicks, 2);
            assert.strictEqual(firstPass.automationDeliveries, 2);
            assert.strictEqual(firstPass.automationRunSteps, 1);
            assert.strictEqual(firstPass.contactImportSkippedRows, 2);
            assert.strictEqual(firstPass.reachedLimit, true);

            const afterFirst = yield* Effect.all({
              campaigns: pg<{ readonly id: string; readonly pruned: boolean }>`
                select id, link_clicks_pruned_at is not null as pruned
                from campaigns
                where id in ('cmp_wm_multi', 'cmp_wm_empty')
                order by id
              `,
              imports: pg<{ readonly id: string; readonly pruned: boolean }>`
                select id, skipped_rows_pruned_at is not null as pruned
                from contact_imports
                where id in ('imp_wm_multi', 'imp_wm_empty')
                order by id
              `,
              runs: pg<{ readonly id: string; readonly pruned: boolean }>`
                select id, history_pruned_at is not null as pruned
                from automation_runs
                where id in ('aur_wm_multi', 'aur_wm_empty')
                order by id
              `,
            });

            assert.deepStrictEqual(afterFirst.campaigns, [
              { id: "cmp_wm_empty", pruned: true },
              { id: "cmp_wm_multi", pruned: false },
            ]);
            assert.deepStrictEqual(afterFirst.runs, [
              { id: "aur_wm_empty", pruned: true },
              { id: "aur_wm_multi", pruned: false },
            ]);
            assert.deepStrictEqual(afterFirst.imports, [
              { id: "imp_wm_empty", pruned: true },
              { id: "imp_wm_multi", pruned: false },
            ]);

            const secondPass = yield* pruneOperationalRetention({
              chunkSize: 2,
              maxChunksPerTable: 5,
            }).pipe(
              Effect.provide(Layer.succeed(EventRetention, { window: 13 }))
            );

            assert.strictEqual(secondPass.campaignRecipientLinkClicks, 1);
            assert.strictEqual(secondPass.automationDeliveries, 1);
            assert.strictEqual(secondPass.automationRunSteps, 0);
            assert.strictEqual(secondPass.contactImportSkippedRows, 1);
            assert.strictEqual(secondPass.reachedLimit, false);

            const afterSecond = yield* Effect.all({
              campaigns: pg<{ readonly id: string; readonly pruned: boolean }>`
                select id, link_clicks_pruned_at is not null as pruned
                from campaigns
                where id in ('cmp_wm_multi', 'cmp_wm_empty')
                order by id
              `,
              imports: pg<{ readonly id: string; readonly pruned: boolean }>`
                select id, skipped_rows_pruned_at is not null as pruned
                from contact_imports
                where id in ('imp_wm_multi', 'imp_wm_empty')
                order by id
              `,
              runs: pg<{ readonly id: string; readonly pruned: boolean }>`
                select id, history_pruned_at is not null as pruned
                from automation_runs
                where id in ('aur_wm_multi', 'aur_wm_empty')
                order by id
              `,
            });

            assert.deepStrictEqual(afterSecond.campaigns, [
              { id: "cmp_wm_empty", pruned: true },
              { id: "cmp_wm_multi", pruned: true },
            ]);
            assert.deepStrictEqual(afterSecond.runs, [
              { id: "aur_wm_empty", pruned: true },
              { id: "aur_wm_multi", pruned: true },
            ]);
            assert.deepStrictEqual(afterSecond.imports, [
              { id: "imp_wm_empty", pruned: true },
              { id: "imp_wm_multi", pruned: true },
            ]);
          }).pipe(Effect.provide(appLayer));
        })
    );

    test.effect(
      "uses index scans with zero Seq Scans across all 9 operational retention queries",
      () =>
        Effect.gen(function* verifyAllNineRetentionExplainPlans() {
          const { appLayer } = yield* makeFreshDb;

          yield* Effect.gen(function* explainRetentionQueries() {
            const db = yield* Database;

            const cutoff = "2026-09-01T00:00:00Z";

            const checks: readonly {
              readonly expectedIndex: string;
              readonly label: string;
              readonly query: ReturnType<typeof sql>;
            }[] = [
              {
                expectedIndex: "transactional_messages_terminal_retention_idx",
                label: "1. transactional_messages",
                query: sql`
                  select id
                  from transactional_messages
                  where status in ('sent', 'failed')
                    and created_at < ${cutoff}::timestamptz
                  order by created_at asc, id asc
                  limit 5000
                  for update skip locked
                `,
              },
              {
                expectedIndex: "campaigns_link_clicks_retention_idx",
                label: "2a. campaigns (link_clicks parent candidates)",
                query: sql`
                  select c.id, c.organization_id, coalesce(c.sent_at, c.updated_at)::text as terminal_at
                  from campaigns as c
                  where c.status in ('sent', 'cancelled')
                    and c.link_clicks_pruned_at is null
                    and coalesce(c.sent_at, c.updated_at) < ${cutoff}::timestamptz
                  order by coalesce(c.sent_at, c.updated_at) asc, c.id asc
                  limit 500
                `,
              },
              {
                expectedIndex: "campaign_recipient_link_clicks_pkey",
                label: "2b. campaign_recipient_link_clicks (child chunk)",
                query: sql`
                  select organization_id, campaign_id, contact_id, url_hash
                  from campaign_recipient_link_clicks
                  where organization_id = any(array['org_1']::text[])
                    and campaign_id = any(array['cmp_1']::text[])
                  order by organization_id asc, campaign_id asc, contact_id asc, url_hash asc
                  limit 5000
                  for update skip locked
                `,
              },
              {
                expectedIndex: "automation_runs_terminal_completed_at_idx",
                label: "3a/4a. automation_runs (history parent candidates)",
                query: sql`
                  select ar.id, ar.organization_id, ar.completed_at::text as completed_at
                  from automation_runs as ar
                  where ar.status in ('completed', 'exited', 'failed')
                    and ar.history_pruned_at is null
                    and ar.completed_at < ${cutoff}::timestamptz
                  order by ar.completed_at asc, ar.organization_id asc, ar.id asc
                  limit 500
                `,
              },
              {
                expectedIndex: "automation_deliveries_pkey",
                label: "3b. automation_deliveries (child chunk)",
                query: sql`
                  select run_id, step_id
                  from automation_deliveries
                  where run_id = any(array['aur_1']::text[])
                  order by run_id asc, step_id asc
                  limit 5000
                  for update skip locked
                `,
              },
              {
                expectedIndex: "automation_run_steps_pkey",
                label: "4b. automation_run_steps (child chunk)",
                query: sql`
                  select run_id, step_id
                  from automation_run_steps
                  where run_id = any(array['aur_1']::text[])
                  order by run_id asc, step_id asc
                  limit 5000
                  for update skip locked
                `,
              },
              {
                expectedIndex: "confirmation_deliveries_created_at_idx",
                label: "5. confirmation_deliveries",
                query: sql`
                  select organization_id, provider_message_id
                  from confirmation_deliveries
                  where created_at < ${cutoff}::timestamptz
                  order by created_at asc, organization_id asc, provider_message_id asc
                  limit 5000
                  for update skip locked
                `,
              },
              {
                expectedIndex: "contact_imports_skipped_rows_retention_idx",
                label: "6a. contact_imports (skipped_rows parent candidates)",
                query: sql`
                  select ci.id, ci.organization_id, ci.completed_at::text as completed_at
                  from contact_imports as ci
                  where ci.status in ('completed', 'failed')
                    and ci.skipped_rows_pruned_at is null
                    and ci.completed_at < ${cutoff}::timestamptz
                  order by ci.completed_at asc, ci.organization_id asc, ci.id asc
                  limit 500
                `,
              },
              {
                expectedIndex: "contact_import_skipped_rows_pkey",
                label: "6b. contact_import_skipped_rows (child chunk)",
                query: sql`
                  select import_id, row_number
                  from contact_import_skipped_rows
                  where import_id = any(array['imp_1']::text[])
                  order by import_id asc, row_number asc
                  limit 5000
                  for update skip locked
                `,
              },
              {
                expectedIndex: "billing_webhook_events_processed_at_idx",
                label: "7. billing_webhook_events",
                query: sql`
                  select provider, event_id
                  from billing_webhook_events
                  where processed_at < ${cutoff}::timestamptz
                  order by processed_at asc, provider asc, event_id asc
                  limit 5000
                  for update skip locked
                `,
              },
              {
                expectedIndex: "sessions_expires_at_idx",
                label: "8. sessions",
                query: sql`
                  select id
                  from sessions
                  where expires_at < ${cutoff}::timestamptz
                  order by expires_at asc, id asc
                  limit 5000
                  for update skip locked
                `,
              },
              {
                expectedIndex: "verifications_expires_at_idx",
                label: "9. verifications",
                query: sql`
                  select id
                  from verifications
                  where expires_at < ${cutoff}::timestamptz
                  order by expires_at asc, id asc
                  limit 5000
                  for update skip locked
                `,
              },
            ];

            yield* db.transaction(() =>
              Effect.gen(function* runAllExplains() {
                yield* db.execute(sql`set local enable_seqscan = off`);

                for (const check of checks) {
                  const { rows } = yield* db.execute<{
                    readonly "QUERY PLAN": readonly {
                      readonly Plan: ExplainNode;
                    }[];
                  }>(sql`explain (format json) ${check.query}`);

                  const root = rows[0]?.["QUERY PLAN"][0]?.Plan;

                  assert.isDefined(root, check.label);

                  if (root !== undefined) {
                    const nodes = collectPlanNodes(root);

                    assert.isFalse(
                      nodes.some((node) => node["Node Type"] === "Seq Scan"),
                      `Unexpected Seq Scan in ${check.label}: ${JSON.stringify(root)}`
                    );
                    assert.isTrue(
                      nodes.some(
                        (node) => node["Index Name"] === check.expectedIndex
                      ),
                      `Expected ${check.expectedIndex} in ${check.label}: ${JSON.stringify(root)}`
                    );
                  }
                }
              })
            );
          }).pipe(Effect.provide(appLayer));
        })
    );
  }
);
