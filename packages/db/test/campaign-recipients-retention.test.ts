import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import {
  asMemberOf,
  asSignedIn,
  Campaigns,
  EventRetention,
  eventRetentionCutoff,
  pruneExpiredCampaignRecipients,
  Sessions,
} from "@repo/core";
import {
  CampaignIdSchema,
  OrganizationIdSchema,
  UserIdSchema,
} from "@repo/domain";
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
import { migrateDatabase } from "../src/migrate.ts";
import { CampaignsLive } from "../src/repositories/campaigns.ts";
import { OrganizationsLive } from "../src/repositories/organizations.ts";
import { RateLimiterLive } from "../src/repositories/rate-limiter.ts";
import { emptyDatabase, PostgresLive } from "./postgres.ts";

const USER_ID = UserIdSchema.make("usr_01h455vb4pex5vsknk084sn02q");
const ORG_A = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const ORG_B = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02r");

const FakeSessions = Layer.succeed(Sessions, {
  currentUser: Effect.succeed(
    Option.some({
      email: "owner@retention.example",
      id: USER_ID,
      ipAddress: Option.none(),
      signedInAt: DateTime.makeUnsafe("2026-12-24T00:00:00Z"),
    })
  ),
});

const makeFreshDatabase = Effect.gen(function* freshDatabase() {
  const url = yield* emptyDatabase;
  const pgLayer = PgClient.layer({ url: Redacted.make(url) });

  yield* migrateDatabase.pipe(
    Effect.provide(DatabaseLive),
    Effect.provide(pgLayer)
  );

  const appLayer = Layer.mergeAll(
    pgLayer,
    CampaignsLive.pipe(
      Layer.provide(DatabaseLive),
      Layer.provide(SecureRandom.layerWebCrypto),
      Layer.provide(pgLayer)
    ),
    OrganizationsLive.pipe(
      Layer.provide(DatabaseLive),
      Layer.provide(SecureRandom.layerWebCrypto),
      Layer.provide(pgLayer)
    ),
    RateLimiterLive.pipe(Layer.provide(DatabaseLive), Layer.provide(pgLayer)),
    FakeSessions
  );

  return { appLayer, url };
});

interface ExplainNode {
  readonly "Index Name"?: string;
  readonly "Node Type": string;
  readonly Plans?: readonly ExplainNode[];
  readonly "Relation Name"?: string;
}

const collectNodes = (root: ExplainNode) => {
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

const NOW = DateTime.makeUnsafe("2026-12-24T03:00:00Z");
const CUTOFF_13M = eventRetentionCutoff(NOW, 13);

const seedOrgAndOwner = (orgId: string, name: string) =>
  Effect.gen(function* seedOrg() {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`
      insert into users (id, name, email, email_verified)
      values (${USER_ID}, 'Owner', 'owner@retention.example', true)
      on conflict (id) do nothing
    `;
    yield* sql`
      insert into organizations (id, name, postal_address)
      values (${orgId}, ${name}, '123 Main St')
    `;
    yield* sql`
      insert into members (id, organization_id, user_id, role)
      values (${`mem_${orgId}`}, ${orgId}, ${USER_ID}, 'owner')
    `;
  });

const seedCampaignWithRecipients = (options: {
  readonly id: string;
  readonly organizationId: string;
  readonly recipientCount: number;
  readonly scheduledAt?: string;
  readonly sentAt?: string | null;
  readonly status:
    | "draft"
    | "scheduled"
    | "sending"
    | "paused"
    | "sent"
    | "cancelled";
  readonly updatedAt: string;
}) =>
  Effect.gen(function* seedCampaign() {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`
      insert into campaigns (
        id,
        organization_id,
        subject,
        from_email,
        html,
        status,
        recipients_total,
        recipients_sent,
        scheduled_at,
        schedule_time_zone,
        sent_at,
        created_at,
        updated_at
      )
      values (
        ${options.id},
        ${options.organizationId},
        ${`Campaign ${options.id}`},
        'news@retention.example',
        '<p>Hello</p>',
        ${options.status},
        ${options.recipientCount},
        ${options.status === "sent" ? options.recipientCount : 0},
        ${options.scheduledAt ?? null}::timestamptz,
        ${options.scheduledAt === undefined ? null : "UTC"},
        ${options.sentAt ?? null}::timestamptz,
        ${options.updatedAt}::timestamptz,
        ${options.updatedAt}::timestamptz
      )
    `;

    if (options.recipientCount === 0) {
      return;
    }

    const recipientStatus = options.status === "sent" ? "sent" : "queued";

    yield* sql`
      insert into contacts (id, organization_id, email)
      select
        ${`cnt_${options.id}_`} || lpad(g::text, 4, '0'),
        ${options.organizationId},
        ${`user-${options.id}-`} || g::text || '@retention.example'
      from generate_series(0, ${options.recipientCount - 1}) as g
      on conflict (id) do nothing
    `;

    yield* sql`
      insert into campaign_recipients (
        organization_id,
        campaign_id,
        contact_id,
        email,
        batch,
        status
      )
      select
        ${options.organizationId},
        ${options.id},
        ${`cnt_${options.id}_`} || lpad(g::text, 4, '0'),
        ${`user-${options.id}-`} || g::text || '@retention.example',
        g / 5,
        ${recipientStatus}
      from generate_series(0, ${options.recipientCount - 1}) as g
    `;
  });

const recipientCountFor = (campaignId: string) =>
  Effect.gen(function* countRecipients() {
    const sql = yield* SqlClient.SqlClient;

    const [row] = yield* sql<{ readonly count: number }>`
      select count(*)::int as count
      from campaign_recipients
      where campaign_id = ${campaignId}
    `;

    return row?.count ?? 0;
  });

layer(PostgresLive, { timeout: "2 minutes" })(
  "Campaign recipients retention",
  (test) => {
    test.effect(
      "skips pruning when EVENT_RETENTION_MONTHS is forever and prunes only expired terminal campaigns while preserving permanent aggregates",
      () =>
        Effect.gen(function* verifyRetentionAndAggregates() {
          yield* TestClock.setTime(DateTime.toEpochMillis(NOW));
          const { appLayer } = yield* makeFreshDatabase;

          yield* Effect.gen(function* runScenario() {
            const sql = yield* SqlClient.SqlClient;
            const campaigns = yield* Campaigns;

            yield* seedOrgAndOwner(ORG_A, "Org A");
            yield* seedOrgAndOwner(ORG_B, "Org B");

            const oldSentId = CampaignIdSchema.make(
              "cmp_01h455vb4pex5vsknk084sn001"
            );

            const oldCancelledId = CampaignIdSchema.make(
              "cmp_01h455vb4pex5vsknk084sn002"
            );

            const oldSentNullSentAtId = CampaignIdSchema.make(
              "cmp_01h455vb4pex5vsknk084sn003"
            );

            const boundarySentId = CampaignIdSchema.make(
              "cmp_01h455vb4pex5vsknk084sn004"
            );

            const recentCancelledId = CampaignIdSchema.make(
              "cmp_01h455vb4pex5vsknk084sn005"
            );

            const oldDraftId = CampaignIdSchema.make(
              "cmp_01h455vb4pex5vsknk084sn006"
            );

            const oldScheduledId = CampaignIdSchema.make(
              "cmp_01h455vb4pex5vsknk084sn007"
            );

            const oldSendingId = CampaignIdSchema.make(
              "cmp_01h455vb4pex5vsknk084sn008"
            );

            const oldPausedId = CampaignIdSchema.make(
              "cmp_01h455vb4pex5vsknk084sn009"
            );

            yield* seedCampaignWithRecipients({
              id: oldSentId,
              organizationId: ORG_A,
              recipientCount: 11,
              sentAt: "2025-10-31T23:59:59Z",
              status: "sent",
              updatedAt: "2026-12-01T00:00:00Z",
            });

            yield* seedCampaignWithRecipients({
              id: oldCancelledId,
              organizationId: ORG_B,
              recipientCount: 7,
              sentAt: null,
              status: "cancelled",
              updatedAt: "2025-10-15T12:00:00Z",
            });

            yield* seedCampaignWithRecipients({
              id: oldSentNullSentAtId,
              organizationId: ORG_A,
              recipientCount: 5,
              sentAt: null,
              status: "sent",
              updatedAt: "2025-09-01T00:00:00Z",
            });

            yield* seedCampaignWithRecipients({
              id: boundarySentId,
              organizationId: ORG_A,
              recipientCount: 4,
              sentAt: DateTime.formatIso(CUTOFF_13M),
              status: "sent",
              updatedAt: DateTime.formatIso(CUTOFF_13M),
            });

            yield* seedCampaignWithRecipients({
              id: recentCancelledId,
              organizationId: ORG_A,
              recipientCount: 3,
              sentAt: null,
              status: "cancelled",
              updatedAt: "2026-11-15T00:00:00Z",
            });

            yield* seedCampaignWithRecipients({
              id: oldDraftId,
              organizationId: ORG_A,
              recipientCount: 2,
              status: "draft",
              updatedAt: "2024-01-01T00:00:00Z",
            });

            yield* seedCampaignWithRecipients({
              id: oldScheduledId,
              organizationId: ORG_A,
              recipientCount: 2,
              scheduledAt: "2024-01-02T00:00:00Z",
              status: "scheduled",
              updatedAt: "2024-01-01T00:00:00Z",
            });

            yield* seedCampaignWithRecipients({
              id: oldSendingId,
              organizationId: ORG_A,
              recipientCount: 2,
              status: "sending",
              updatedAt: "2024-01-01T00:00:00Z",
            });

            yield* seedCampaignWithRecipients({
              id: oldPausedId,
              organizationId: ORG_A,
              recipientCount: 2,
              status: "paused",
              updatedAt: "2024-01-01T00:00:00Z",
            });

            const firstContactId = `cnt_${oldSentId}_0000`;
            const urlHash = "a".repeat(64);

            yield* sql`
              insert into campaign_totals (
                organization_id,
                campaign_id,
                sent,
                bounced,
                hard_bounced,
                opened,
                clicked
              )
              values (${ORG_A}, ${oldSentId}, 11, 1, 1, 8, 4)
            `;
            yield* sql`
              insert into campaign_link_clicks (
                organization_id,
                campaign_id,
                url_hash,
                url,
                total_clicks,
                unique_clicks
              )
              values (${ORG_A}, ${oldSentId}, ${urlHash}, 'https://example.com/offer', 6, 4)
            `;
            yield* sql`
              insert into contact_engagement (
                organization_id,
                contact_id,
                sent_count,
                opened_count,
                clicked_count
              )
              values (${ORG_A}, ${firstContactId}, 1, 1, 1)
            `;
            yield* sql`
              insert into suppressions (id, organization_id, email, reason)
              values ('sup_01h455vb4pex5vsknk084sn001', ${ORG_A}, ${`user-${oldSentId}-0@retention.example`}, 'hard-bounce')
            `;

            const foreverDeleted = yield* pruneExpiredCampaignRecipients.pipe(
              Effect.provide(
                Layer.succeed(EventRetention, { window: "forever" })
              )
            );

            assert.strictEqual(foreverDeleted, 0);
            assert.strictEqual(yield* recipientCountFor(oldSentId), 11);

            const chunked = yield* campaigns.pruneExpiredRecipients(
              CUTOFF_13M,
              { chunkSize: 5, maxChunks: 20 }
            );

            assert.deepStrictEqual(chunked, {
              deleted: 23,
              reachedLimit: false,
            });

            assert.strictEqual(yield* recipientCountFor(oldSentId), 0);
            assert.strictEqual(yield* recipientCountFor(oldCancelledId), 0);
            assert.strictEqual(
              yield* recipientCountFor(oldSentNullSentAtId),
              0
            );

            assert.strictEqual(yield* recipientCountFor(boundarySentId), 4);
            assert.strictEqual(yield* recipientCountFor(recentCancelledId), 3);
            assert.strictEqual(yield* recipientCountFor(oldDraftId), 2);
            assert.strictEqual(yield* recipientCountFor(oldScheduledId), 2);
            assert.strictEqual(yield* recipientCountFor(oldSendingId), 2);
            assert.strictEqual(yield* recipientCountFor(oldPausedId), 2);

            const report = yield* campaigns
              .report(oldSentId)
              .pipe(asMemberOf(ORG_A, "owner"), asSignedIn());

            assert.strictEqual(report.sent, 11);
            assert.strictEqual(report.bounced, 1);
            assert.strictEqual(report.hardBounced, 1);
            assert.strictEqual(report.opened, 8);
            assert.strictEqual(report.clicked, 4);
            assert.deepStrictEqual(
              report.links.map((link) => ({
                totalClicks: link.totalClicks,
                uniqueClicks: link.uniqueClicks,
                url: link.url,
              })),
              [
                {
                  totalClicks: 6,
                  uniqueClicks: 4,
                  url: "https://example.com/offer",
                },
              ]
            );

            const [engagement] = yield* sql<{
              readonly clicked_count: number;
              readonly opened_count: number;
              readonly sent_count: number;
            }>`
              select sent_count, opened_count, clicked_count
              from contact_engagement
              where organization_id = ${ORG_A} and contact_id = ${firstContactId}
            `;

            assert.deepStrictEqual(engagement, {
              clicked_count: 1,
              opened_count: 1,
              sent_count: 1,
            });

            const [suppressionCount] = yield* sql<{ readonly count: number }>`
              select count(*)::int as count
              from suppressions
              where organization_id = ${ORG_A}
            `;

            assert.strictEqual(suppressionCount?.count, 1);

            const [contactCount] = yield* sql<{ readonly count: number }>`
              select count(*)::int as count
              from contacts
              where organization_id = ${ORG_A}
            `;

            assert.isAtLeast(contactCount?.count ?? 0, 11);

            const secondPass = yield* pruneExpiredCampaignRecipients.pipe(
              Effect.provide(Layer.succeed(EventRetention, { window: 13 }))
            );

            assert.strictEqual(secondPass, 0);
          }).pipe(Effect.provide(appLayer));
        })
    );

    test.effect(
      "enforces the per-run chunk cap cleanly and drains remaining backlog on the next run",
      () =>
        Effect.gen(function* verifyChunkCap() {
          const { appLayer } = yield* makeFreshDatabase;

          yield* Effect.gen(function* runCapped() {
            const campaigns = yield* Campaigns;

            yield* seedOrgAndOwner(ORG_A, "Capped Org");

            const campaignOne = "cmp_01h455vb4pex5vsknk084sn010";
            const campaignTwo = "cmp_01h455vb4pex5vsknk084sn011";

            yield* seedCampaignWithRecipients({
              id: campaignOne,
              organizationId: ORG_A,
              recipientCount: 6,
              sentAt: "2025-05-01T00:00:00Z",
              status: "sent",
              updatedAt: "2025-05-01T00:00:00Z",
            });

            yield* seedCampaignWithRecipients({
              id: campaignTwo,
              organizationId: ORG_A,
              recipientCount: 5,
              sentAt: "2025-06-01T00:00:00Z",
              status: "sent",
              updatedAt: "2025-06-01T00:00:00Z",
            });

            const firstRun = yield* campaigns.pruneExpiredRecipients(
              CUTOFF_13M,
              { chunkSize: 4, maxChunks: 2 }
            );

            assert.deepStrictEqual(firstRun, {
              deleted: 8,
              reachedLimit: true,
            });

            const remainingAfterFirst =
              (yield* recipientCountFor(campaignOne)) +
              (yield* recipientCountFor(campaignTwo));

            assert.strictEqual(remainingAfterFirst, 3);

            const secondRun = yield* campaigns.pruneExpiredRecipients(
              CUTOFF_13M,
              { chunkSize: 4, maxChunks: 2 }
            );

            assert.deepStrictEqual(secondRun, {
              deleted: 3,
              reachedLimit: false,
            });
            assert.strictEqual(yield* recipientCountFor(campaignOne), 0);
            assert.strictEqual(yield* recipientCountFor(campaignTwo), 0);
          }).pipe(Effect.provide(appLayer));
        })
    );

    test.effect(
      "skips locked rows via FOR UPDATE SKIP LOCKED without blocking concurrent transactions",
      () =>
        Effect.gen(function* verifySkipLocked() {
          const { appLayer, url } = yield* makeFreshDatabase;

          yield* Effect.gen(function* runSkipLocked() {
            const campaigns = yield* Campaigns;

            yield* seedOrgAndOwner(ORG_A, "Lock Org");

            const campaignId = "cmp_01h455vb4pex5vsknk084sn020";

            yield* seedCampaignWithRecipients({
              id: campaignId,
              organizationId: ORG_A,
              recipientCount: 4,
              sentAt: "2025-05-01T00:00:00Z",
              status: "sent",
              updatedAt: "2025-05-01T00:00:00Z",
            });

            const lockedContactId = `cnt_${campaignId}_0000`;
            const lockedReady = yield* Deferred.make<undefined>();
            const releaseLock = yield* Deferred.make<undefined>();

            const lockerLayer = PgClient.layer({ url: Redacted.make(url) });

            const lockerFiber = yield* Effect.gen(function* holdRowLock() {
              const lockerSql = yield* SqlClient.SqlClient;

              yield* lockerSql.withTransaction(
                Effect.gen(function* lockOneRow() {
                  yield* lockerSql`
                    select 1
                    from campaign_recipients
                    where campaign_id = ${campaignId}
                      and contact_id = ${lockedContactId}
                    for update
                  `;
                  yield* Deferred.succeed(lockedReady, undefined);
                  yield* Deferred.await(releaseLock);
                })
              );
            }).pipe(
              Effect.provide(lockerLayer),
              Effect.orDie,
              Effect.forkChild
            );

            yield* Deferred.await(lockedReady);

            const whileLocked = yield* campaigns
              .pruneExpiredRecipients(CUTOFF_13M, { chunkSize: 10 })
              .pipe(
                Effect.ensuring(
                  Deferred.succeed(releaseLock, undefined).pipe(
                    Effect.andThen(Fiber.join(lockerFiber))
                  )
                )
              );

            assert.deepStrictEqual(whileLocked, {
              deleted: 3,
              reachedLimit: false,
            });
            assert.strictEqual(yield* recipientCountFor(campaignId), 1);

            const afterUnlock = yield* campaigns.pruneExpiredRecipients(
              CUTOFF_13M,
              { chunkSize: 10 }
            );

            assert.deepStrictEqual(afterUnlock, {
              deleted: 1,
              reachedLimit: false,
            });
            assert.strictEqual(yield* recipientCountFor(campaignId), 0);
          }).pipe(Effect.provide(appLayer));
        })
    );

    test.effect(
      "does not advance minCampaignId past an earlier Campaign that still has locked rows",
      () =>
        Effect.gen(function* verifyNoSkippedUnlockedRows() {
          const { appLayer, url } = yield* makeFreshDatabase;

          yield* Effect.gen(function* runMultiCampaignLockScenario() {
            const campaigns = yield* Campaigns;

            yield* seedOrgAndOwner(ORG_A, "Org A");

            const campaignA = CampaignIdSchema.make(
              "cmp_01h455vb4pex5vsknk084sn0a0"
            );

            const campaignB = CampaignIdSchema.make(
              "cmp_01h455vb4pex5vsknk084sn0b0"
            );

            yield* seedCampaignWithRecipients({
              id: campaignA,
              organizationId: ORG_A,
              recipientCount: 2,
              sentAt: "2025-05-01T00:00:00Z",
              status: "sent",
              updatedAt: "2025-05-01T00:00:00Z",
            });

            yield* seedCampaignWithRecipients({
              id: campaignB,
              organizationId: ORG_A,
              recipientCount: 2,
              sentAt: "2025-05-01T00:00:00Z",
              status: "sent",
              updatedAt: "2025-05-01T00:00:00Z",
            });

            const lockedContactId = `cnt_${campaignA}_0000`;
            const lockedReady = yield* Deferred.make<undefined>();
            const releaseLock = yield* Deferred.make<undefined>();

            const lockerLayer = PgClient.layer({ url: Redacted.make(url) });

            const lockerFiber = yield* Effect.gen(function* holdRowLock() {
              const lockerSql = yield* SqlClient.SqlClient;

              yield* lockerSql.withTransaction(
                Effect.gen(function* lockFirstRow() {
                  yield* lockerSql`
                    select 1
                    from campaign_recipients
                    where campaign_id = ${campaignA}
                      and contact_id = ${lockedContactId}
                    for update
                  `;
                  yield* Deferred.succeed(lockedReady, undefined);
                  yield* Deferred.await(releaseLock);
                })
              );
            }).pipe(
              Effect.provide(lockerLayer),
              Effect.orDie,
              Effect.forkChild
            );

            yield* Deferred.await(lockedReady);

            const result = yield* campaigns
              .pruneExpiredRecipients(CUTOFF_13M, { chunkSize: 2 })
              .pipe(
                Effect.ensuring(
                  Deferred.succeed(releaseLock, undefined).pipe(
                    Effect.andThen(Fiber.join(lockerFiber))
                  )
                )
              );

            assert.deepStrictEqual(result, {
              deleted: 3,
              reachedLimit: false,
            });
            assert.strictEqual(yield* recipientCountFor(campaignA), 1);
            assert.strictEqual(yield* recipientCountFor(campaignB), 0);

            const followUp = yield* campaigns.pruneExpiredRecipients(
              CUTOFF_13M,
              { chunkSize: 2 }
            );

            assert.deepStrictEqual(followUp, {
              deleted: 1,
              reachedLimit: false,
            });
            assert.strictEqual(yield* recipientCountFor(campaignA), 0);
          }).pipe(Effect.provide(appLayer));
        })
    );

    test.effect(
      "uses campaigns_terminal_retention_idx and campaign_recipients_pkey without seq-scanning campaign_recipients",
      () =>
        Effect.gen(function* verifyExplainPlans() {
          const { appLayer } = yield* makeFreshDatabase;

          yield* Effect.gen(function* inspectPlans() {
            const sql = yield* SqlClient.SqlClient;

            yield* seedOrgAndOwner(ORG_A, "Explain Org");

            yield* sql`
              insert into campaigns (
                id,
                organization_id,
                subject,
                from_email,
                html,
                status,
                sent_at,
                created_at,
                updated_at
              )
              select
                'cmp_exp_' || lpad(g::text, 5, '0'),
                ${ORG_A},
                'Campaign ' || g,
                'news@retention.example',
                '<p>Hi</p>',
                case when g % 20 = 0 then 'cancelled' else 'sent' end,
                case
                  when g <= 10 then '2025-05-01T00:00:00Z'::timestamptz + make_interval(days => g)
                  else '2026-12-01T00:00:00Z'::timestamptz + make_interval(hours => g)
                end,
                '2025-05-01T00:00:00Z'::timestamptz,
                case
                  when g <= 10 then '2025-05-01T00:00:00Z'::timestamptz + make_interval(days => g)
                  else '2026-12-01T00:00:00Z'::timestamptz + make_interval(hours => g)
                end
              from generate_series(1, 500) as g
            `;

            yield* sql`
              insert into campaign_recipients (
                organization_id,
                campaign_id,
                contact_id,
                email,
                batch,
                status
              )
              select
                ${ORG_A},
                'cmp_exp_' || lpad(c::text, 5, '0'),
                'cnt_' || lpad(r::text, 5, '0'),
                'user' || r || '@retention.example',
                0,
                'sent'
              from generate_series(1, 200) as c
              cross join generate_series(1, 20) as r
            `;

            yield* sql`analyze campaigns`;
            yield* sql`analyze campaign_recipients`;

            const cutoffIso = DateTime.formatIso(CUTOFF_13M);

            const { deleteRoot, selectRoot } = yield* sql.withTransaction(
              Effect.gen(function* runExplains() {
                yield* sql`set local enable_seqscan = off`;

                const [selectExplain] = yield* sql<{
                  readonly "QUERY PLAN": readonly {
                    readonly Plan: ExplainNode;
                  }[];
                }>`
                  explain (format json)
                  select
                    c.id,
                    coalesce(c.sent_at, c.updated_at)::text as terminal_at
                  from campaigns as c
                  where c.status in ('sent', 'cancelled')
                    and c.recipients_pruned_at is null
                    and coalesce(c.sent_at, c.updated_at) < ${cutoffIso}::timestamptz
                  order by coalesce(c.sent_at, c.updated_at) asc, c.id asc
                  limit 500
                `;

                const [deleteExplain] = yield* sql<{
                  readonly "QUERY PLAN": readonly {
                    readonly Plan: ExplainNode;
                  }[];
                }>`
                  explain (format json)
                  with doomed as (
                    select campaign_id, contact_id
                    from campaign_recipients
                    where campaign_id = any(array['cmp_exp_00001', 'cmp_exp_00002']::text[])
                    order by campaign_id asc, contact_id asc
                    limit 5000
                    for update skip locked
                  ),
                  removed as (
                    delete from campaign_recipients as r
                    using doomed as d
                    where r.campaign_id = d.campaign_id
                      and r.contact_id = d.contact_id
                    returning r.campaign_id
                  )
                  select
                    count(*)::int as deleted,
                    max(campaign_id) as last_campaign_id
                  from removed
                `;

                return {
                  deleteRoot: deleteExplain?.["QUERY PLAN"][0]?.Plan,
                  selectRoot: selectExplain?.["QUERY PLAN"][0]?.Plan,
                };
              })
            );

            assert.isDefined(selectRoot);

            const selectNodes = collectNodes(selectRoot);

            assert.isTrue(
              selectNodes.some(
                (node) =>
                  node["Index Name"] === "campaigns_terminal_retention_idx"
              ),
              `Expected campaigns_terminal_retention_idx in plan: ${JSON.stringify(selectRoot)}`
            );
            assert.isFalse(
              selectNodes.some(
                (node) =>
                  node["Node Type"] === "Seq Scan" &&
                  node["Relation Name"] === "campaigns"
              ),
              `Unexpected Seq Scan on campaigns: ${JSON.stringify(selectRoot)}`
            );

            assert.isDefined(deleteRoot);

            const deleteNodes = collectNodes(deleteRoot);

            assert.isTrue(
              deleteNodes.some(
                (node) => node["Index Name"] === "campaign_recipients_pkey"
              ),
              `Expected campaign_recipients_pkey in delete plan: ${JSON.stringify(deleteRoot)}`
            );
            assert.isFalse(
              deleteNodes.some(
                (node) =>
                  node["Node Type"] === "Seq Scan" &&
                  node["Relation Name"] === "campaign_recipients"
              ),
              `Unexpected Seq Scan on campaign_recipients in delete plan: ${JSON.stringify(deleteRoot)}`
            );
          }).pipe(Effect.provide(appLayer));
        })
    );
  }
);
