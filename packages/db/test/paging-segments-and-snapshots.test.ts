import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import {
  asMemberOf,
  asSignedIn,
  Campaigns,
  CampaignSnapshotConfig,
  Contacts,
  Segments,
  Sessions,
} from "@repo/core";
import {
  CampaignIdSchema,
  CampaignNotDraft,
  CampaignNotSending,
  ContactIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  PAGE_SIZE,
  ProviderConnectionIdSchema,
  SAMPLE_FIRST_MAX_SIZE,
  SAMPLE_FIRST_MIN_SIZE,
  SegmentIdSchema,
  TagIdSchema,
  UserIdSchema,
} from "@repo/domain";
import type { ContactFieldValue, SegmentDefinition } from "@repo/domain";
import { eq, sql } from "drizzle-orm";
import { EffectLogger } from "drizzle-orm/effect-core";
import * as PgDrizzle from "drizzle-orm/effect-postgres";
import { PgDialect } from "drizzle-orm/pg-core";
import { DateTime, Effect, Layer, Option, Redacted } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";

import { Database, DatabaseLive } from "../src/database.ts";
import { newestFirstPage } from "../src/helpers/newest-first-page.ts";
import { compileSegmentDefinition } from "../src/helpers/segment-compiler.ts";
import { migrateDatabase } from "../src/migrate.ts";
import { CampaignsLive } from "../src/repositories/campaigns.ts";
import {
  ContactsLive,
  hydrateContactsByIds,
  loadContactById,
} from "../src/repositories/contacts.ts";
import { OrganizationsLive } from "../src/repositories/organizations.ts";
import { RateLimiterLive } from "../src/repositories/rate-limiter.ts";
import { SegmentsLive } from "../src/repositories/segments.ts";
import { contacts } from "../src/schema.ts";
import { emptyDatabase, PostgresLive } from "./postgres.ts";

const USER_ID = UserIdSchema.make("usr_01h455vb4pex5vsknk084sn02q");
const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const TAG_ID = TagIdSchema.make("tag_01h455vb4pex5vsknk084sn02q");

const CONN_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");

const FakeSessions = Layer.succeed(Sessions, {
  currentUser: Effect.succeed(
    Option.some({
      email: "owner@scale.example",
      id: USER_ID,
      ipAddress: Option.none(),
      signedInAt: DateTime.makeUnsafe("2026-12-05T10:00:00Z"),
    })
  ),
});

const DbOptimizationTestLive = Layer.mergeAll(
  CampaignsLive,
  OrganizationsLive,
  RateLimiterLive,
  SegmentsLive,
  DatabaseLive,
  FakeSessions
).pipe(
  Layer.provide(DatabaseLive),
  Layer.provide(SecureRandom.layerWebCrypto),
  Layer.provideMerge(
    Layer.unwrap(
      Effect.gen(function* connectAndMigrate() {
        const databaseUrl = yield* emptyDatabase;
        const pgLayer = PgClient.layer({ url: Redacted.make(databaseUrl) });

        yield* migrateDatabase.pipe(
          Effect.provide(DatabaseLive),
          Effect.provide(pgLayer)
        );

        return pgLayer;
      })
    )
  ),
  Layer.provide(PostgresLive)
);

const runAsOrgOwner = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

const pgDialect = new PgDialect();

const hasNoStandaloneChildQueries = (queries: readonly string[]) =>
  queries.every((query) => {
    const normalized = query.toLowerCase();

    return (
      !normalized.startsWith('select "consent_source"') &&
      !normalized.startsWith('select "contact_tags"') &&
      !normalized.startsWith('select "contact_field_values"')
    );
  });

layer(DbOptimizationTestLive, { timeout: "2 minutes" })(
  "capped pagination, optimized segment SQL, and chunked campaign snapshots",
  (test) => {
    test.effect(
      "compiles engagement counts as Semi/Anti-Joins and OR EXISTS branches as UNION",
      () =>
        Effect.sync(() => {
          const engagementDefinition: SegmentDefinition = {
            match: "all",
            rules: [
              {
                kind: "engagement",
                metric: "opened_count",
                operator: "gt",
                value: 0,
              },
              {
                kind: "engagement",
                metric: "clicked_count",
                operator: "eq",
                value: 0,
              },
              {
                kind: "engagement",
                metric: "sent_count",
                operator: "gte",
                value: 2,
              },
            ],
          };

          const engagementSql = pgDialect.sqlToQuery(
            compileSegmentDefinition(engagementDefinition, {
              contactAlias: sql.raw("c"),
              fieldsByKey: new Map(),
              organizationId: ORG_ID,
            })
          ).sql;

          assert.notInclude(engagementSql.toLowerCase(), "coalesce(");
          assert.include(engagementSql.toLowerCase(), "exists (");
          assert.include(engagementSql.toLowerCase(), "not exists (");

          const orDefinition: SegmentDefinition = {
            match: "any",
            rules: [
              { kind: "tag", operator: "has", tagId: TAG_ID },
              {
                kind: "list_subscription",
                listId: LIST_ID,
                operator: "subscribed",
              },
              {
                kind: "engagement",
                metric: "opened_count",
                operator: "gt",
                value: 0,
              },
            ],
          };

          const orSql = pgDialect.sqlToQuery(
            compileSegmentDefinition(orDefinition, {
              contactAlias: sql.raw("c"),
              fieldsByKey: new Map(),
              organizationId: ORG_ID,
            })
          ).sql;

          assert.include(orSql.toLowerCase(), "c.id in (");
          assert.include(orSql.toLowerCase(), " union ");
        })
    );

    test.effect(
      "caps newestFirstPage totals and navigates forward and backward past the cap with PAGE_SIZE + 1",
      () =>
        Effect.gen(function* verifyCappedPaging() {
          const db = yield* Database;
          const pgSql = yield* SqlClient.SqlClient;

          const pagingOrg = OrganizationIdSchema.make(
            "org_01h455vb4pex5vsknk084sn02r"
          );

          yield* pgSql`
            insert into organizations (id, name)
            values (${pagingOrg}, 'Paging Org')
          `;

          yield* pgSql`
            insert into contacts (id, organization_id, email)
            select
              'cnt_01h455vb4pex5vsknk08' || lpad(n::text, 6, '0'),
              ${pagingOrg},
              'paged-' || n || '@example.com'
            from generate_series(1, 150) as n
          `;

          const readPage = (cursor: {
            readonly after?: string;
            readonly before?: string;
          }) =>
            newestFirstPage(db, {
              cursor,
              id: contacts.id,
              rows: (where, order, limit) =>
                db
                  .select({ id: contacts.id })
                  .from(contacts)
                  .where(where)
                  .orderBy(order)
                  .limit(limit),
              scope: eq(contacts.organizationId, pagingOrg),
              table: contacts,
              totalCap: 120,
            });

          const page1 = yield* readPage({});

          assert.strictEqual(page1.items.length, PAGE_SIZE);
          assert.strictEqual(page1.total, 120);
          assert.isTrue(page1.totalCapped);
          assert.strictEqual(page1.start, 0);
          assert.isNull(page1.previous);
          assert.isNotNull(page1.next);

          const page2 = yield* readPage({ after: page1.next ?? undefined });

          assert.strictEqual(page2.items.length, PAGE_SIZE);
          assert.strictEqual(page2.total, 120);
          assert.isTrue(page2.totalCapped);
          assert.strictEqual(page2.start, PAGE_SIZE);
          assert.isNotNull(page2.previous);
          assert.isNotNull(page2.next);

          const page3 = yield* readPage({ after: page2.next ?? undefined });

          assert.strictEqual(page3.items.length, PAGE_SIZE);
          assert.strictEqual(page3.total, 120);
          assert.isTrue(page3.totalCapped);
          assert.strictEqual(page3.start, PAGE_SIZE * 2);
          assert.isNotNull(page3.previous);
          assert.isNull(page3.next);

          const backToPage2 = yield* readPage({
            before: page3.previous ?? undefined,
          });

          assert.deepStrictEqual(backToPage2.items, page2.items);
          assert.strictEqual(backToPage2.start, PAGE_SIZE);
          assert.isNotNull(backToPage2.previous);
          assert.isNotNull(backToPage2.next);
        })
    );

    test.effect(
      "snapshots >20,000 recipients in keyset chunks and selects a deterministic 1,000-row sample via hashtextextended",
      () =>
        Effect.gen(function* verifyLargeSampleFirstSnapshot() {
          const campaigns = yield* Campaigns;
          const segments = yield* Segments;
          const pgSql = yield* SqlClient.SqlClient;
          const totalContacts = 20_050;

          yield* pgSql`
            insert into users (id, name, email)
            values (${USER_ID}, 'Scale Owner', 'owner@scale.example')
          `;

          yield* pgSql`
            insert into organizations (id, name, postal_address)
            values (${ORG_ID}, 'Scale Org', '123 Main St')
          `;

          yield* pgSql`
            insert into members (id, organization_id, user_id, role)
            values ('mem_01h455vb4pex5vsknk084sn02q', ${ORG_ID}, ${USER_ID}, 'owner')
          `;

          yield* pgSql`
            insert into lists (id, organization_id, name)
            values (${LIST_ID}, ${ORG_ID}, 'All Subscribers')
          `;

          yield* pgSql`
            insert into tags (id, organization_id, name)
            values (${TAG_ID}, ${ORG_ID}, 'VIP')
          `;

          yield* pgSql`
            insert into provider_connections (
              id, organization_id, name, provider, from_email, settings,
              credentials, credentials_key_version
            )
            values (
              ${CONN_ID},
              ${ORG_ID},
              'SES',
              'ses',
              'news@scale.example',
              '{"region":"us-east-1"}'::jsonb,
              'sealed-test-credentials',
              1
            )
          `;

          yield* pgSql`
            insert into contacts (id, organization_id, email)
            select
              'cnt_01h455vb4pex5vsknk' || lpad(n::text, 8, '0'),
              ${ORG_ID},
              'scale-' || n || '@example.com'
            from generate_series(1, ${totalContacts}) as n
          `;

          yield* pgSql`
            insert into subscriptions (id, organization_id, list_id, contact_id, status, consent_source, consented_at)
            select
              'sub_01h455vb4pex5vsknk' || lpad(n::text, 8, '0'),
              ${ORG_ID},
              ${LIST_ID},
              'cnt_01h455vb4pex5vsknk' || lpad(n::text, 8, '0'),
              'subscribed',
              'import',
              now()
            from generate_series(1, ${totalContacts}) as n
          `;

          const segmentPage = yield* runAsOrgOwner(
            segments.preview(
              {
                match: "any",
                rules: [
                  {
                    kind: "list_subscription",
                    listId: LIST_ID,
                    operator: "subscribed",
                  },
                  { kind: "tag", operator: "has", tagId: TAG_ID },
                ],
              },
              {}
            )
          );

          assert.strictEqual(segmentPage.total, 10_000);
          assert.isTrue(segmentPage.totalCapped);
          assert.strictEqual(segmentPage.emailable, 10_000);
          assert.strictEqual(segmentPage.contacts.length, PAGE_SIZE);
          assert.isNotNull(segmentPage.next);

          yield* pgSql`
            insert into campaigns (
              id, organization_id, status, subject, from_email, html,
              provider_connection_id, sample_first
            )
            values (
              ${CAMPAIGN_ID},
              ${ORG_ID},
              'draft',
              'Large Sample Launch',
              'news@scale.example',
              '<p>Hello</p>',
              ${CONN_ID},
              true
            )
          `;

          yield* pgSql`
            insert into campaign_lists (organization_id, campaign_id, list_id, excluded)
            values (${ORG_ID}, ${CAMPAIGN_ID}, ${LIST_ID}, false)
          `;

          let enqueuedBatches: readonly number[] = [];
          let prepareEnqueued = 0;

          const started = yield* runAsOrgOwner(
            campaigns.startSending(
              CAMPAIGN_ID,
              100,
              {
                fromEmail: "news@scale.example",
                trackClicks: false,
                trackOpens: false,
              },
              (batches) =>
                Effect.sync(() => {
                  enqueuedBatches = batches;
                }),
              undefined,
              undefined,
              Effect.sync(() => {
                prepareEnqueued += 1;
              })
            )
          );

          assert.strictEqual(started.status, "preparing");
          assert.strictEqual(started.recipients.total, 0);
          assert.strictEqual(started.sampleSize, null);
          assert.strictEqual(prepareEnqueued, 1);
          assert.deepStrictEqual(enqueuedBatches, []);

          let continueCount = 0;

          const chunk1 = yield* runAsOrgOwner(
            campaigns.prepareSnapshotChunk(
              CAMPAIGN_ID,
              100,
              Effect.sync(() => {
                continueCount += 1;
              }),
              (batches) =>
                Effect.sync(() => {
                  enqueuedBatches = batches;
                })
            )
          );

          assert.isTrue(Option.isNone(chunk1));
          assert.strictEqual(continueCount, 1);
          assert.deepStrictEqual(enqueuedBatches, []);

          const afterChunk1 = yield* runAsOrgOwner(campaigns.get(CAMPAIGN_ID));

          assert.strictEqual(afterChunk1.status, "preparing");
          assert.strictEqual(afterChunk1.recipients.total, 20_000);

          const chunk2 = yield* runAsOrgOwner(
            campaigns.prepareSnapshotChunk(
              CAMPAIGN_ID,
              100,
              Effect.sync(() => {
                continueCount += 1;
              }),
              (batches) =>
                Effect.sync(() => {
                  enqueuedBatches = batches;
                })
            )
          );

          assert.isTrue(Option.isSome(chunk2));
          assert.strictEqual(continueCount, 1);

          if (Option.isSome(chunk2)) {
            assert.strictEqual(chunk2.value.status, "sending");
            assert.strictEqual(chunk2.value.recipients.total, totalContacts);
            assert.strictEqual(chunk2.value.sampleSize, SAMPLE_FIRST_MAX_SIZE);
          }

          assert.deepStrictEqual(enqueuedBatches, [0, 1, 2, 3]);

          const [stats] = yield* pgSql<{
            readonly max_sample_batch: number;
            readonly min_remainder_batch: number;
            readonly mixed_batches: number;
            readonly remainder_count: number;
            readonly sample_count: number;
          }>`
            select
              count(*) filter (where is_sample)::int as sample_count,
              count(*) filter (where not is_sample)::int as remainder_count,
              max(batch) filter (where is_sample)::int as max_sample_batch,
              min(batch) filter (where not is_sample)::int as min_remainder_batch,
              (
                select count(*)::int
                from (
                  select batch
                  from campaign_recipients
                  where organization_id = ${ORG_ID}
                    and campaign_id = ${CAMPAIGN_ID}
                  group by batch
                  having count(distinct is_sample) > 1
                ) as mixed
              ) as mixed_batches
            from campaign_recipients
            where organization_id = ${ORG_ID}
              and campaign_id = ${CAMPAIGN_ID}
          `;

          assert.strictEqual(stats?.sample_count, SAMPLE_FIRST_MAX_SIZE);
          assert.strictEqual(
            stats?.remainder_count,
            totalContacts - SAMPLE_FIRST_MAX_SIZE
          );
          assert.strictEqual(stats?.max_sample_batch, 9);
          assert.strictEqual(stats?.min_remainder_batch, 10);
          assert.strictEqual(stats?.mixed_batches, 0);
        }),
      // oxlint-disable-next-line landmines-testing/no-flake-masking -- seeds >20,000 contacts and subscriptions and runs multi-chunk campaign snapshotting against real Postgres.
      30_000
    );

    test.effect(
      "handles multi-chunk async preparing, streaming sampleFirst top-up, cancel-during-preparing, crash-retry idempotency, suspension, and zero-recipient completion",
      () =>
        Effect.gen(function* verifyAsyncPreparingLifecycle() {
          const campaigns = yield* Campaigns;
          const pgSql = yield* SqlClient.SqlClient;

          const asyncOrg = OrganizationIdSchema.make(
            "org_01h455vb4pex5vsknk084sn03a"
          );

          const asyncUser = UserIdSchema.make("usr_01h455vb4pex5vsknk084sn03a");
          const asyncList = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn03a");

          const asyncConn = ProviderConnectionIdSchema.make(
            "pcn_01h455vb4pex5vsknk084sn03a"
          );

          const runAsAsyncOwner = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
            effect.pipe(
              asMemberOf(asyncOrg, "owner"),
              asSignedIn(),
              Effect.provideService(Sessions, {
                currentUser: Effect.succeed(
                  Option.some({
                    email: "owner@async.example",
                    id: asyncUser,
                    ipAddress: Option.none(),
                    signedInAt: DateTime.makeUnsafe("2026-12-05T10:00:00Z"),
                  })
                ),
              })
            );

          yield* pgSql`
            insert into users (id, name, email)
            values (${asyncUser}, 'Async Owner', 'owner@async.example')
          `;
          yield* pgSql`
            insert into organizations (id, name, postal_address)
            values (${asyncOrg}, 'Async Org', '500 Scale Way')
          `;
          yield* pgSql`
            insert into members (id, organization_id, user_id, role)
            values ('mem_01h455vb4pex5vsknk084sn03a', ${asyncOrg}, ${asyncUser}, 'owner')
          `;
          yield* pgSql`
            insert into lists (id, organization_id, name)
            values (${asyncList}, ${asyncOrg}, 'Async Subscribers')
          `;
          yield* pgSql`
            insert into provider_connections (
              id, organization_id, name, provider, from_email, settings,
              credentials, credentials_key_version
            )
            values (
              ${asyncConn},
              ${asyncOrg},
              'SES Async',
              'ses',
              'news@async.example',
              '{"region":"us-east-1"}'::jsonb,
              'sealed-test-credentials',
              1
            )
          `;

          const totalContacts = 240;

          yield* pgSql`
            insert into contacts (id, organization_id, email)
            select
              'cnt_01h455vb4pex5vsknm' || lpad(n::text, 8, '0'),
              ${asyncOrg},
              'async-' || n || '@example.com'
            from generate_series(1, ${totalContacts}) as n
          `;
          yield* pgSql`
            insert into subscriptions (id, organization_id, list_id, contact_id, status, consent_source, consented_at)
            select
              'sub_01h455vb4pex5vsknm' || lpad(n::text, 8, '0'),
              ${asyncOrg},
              ${asyncList},
              'cnt_01h455vb4pex5vsknm' || lpad(n::text, 8, '0'),
              'subscribed',
              'import',
              now()
            from generate_series(1, ${totalContacts}) as n
          `;

          const sampleCampaign = yield* runAsAsyncOwner(
            campaigns.create({
              from: { email: "news@async.example" },
              html: "<p>Sample streaming</p>",
              listIds: [asyncList],
              providerConnectionId: asyncConn,
              sampleFirst: true,
              subject: "Streaming Sample",
            })
          );

          let prepareQueued = 0;
          let dispatchedBatches: readonly number[] = [];

          const startedSample = yield* runAsAsyncOwner(
            campaigns.startSending(
              sampleCampaign.id,
              10,
              {
                fromEmail: "news@async.example",
                trackClicks: false,
                trackOpens: false,
              },
              (batches) =>
                Effect.sync(() => {
                  dispatchedBatches = batches;
                }),
              undefined,
              4,
              Effect.sync(() => {
                prepareQueued += 1;
              })
            )
          ).pipe(
            Effect.provideService(CampaignSnapshotConfig, { chunkSize: 50 })
          );

          assert.strictEqual(startedSample.status, "preparing");
          assert.strictEqual(startedSample.recipients.total, 0);
          assert.strictEqual(prepareQueued, 1);
          assert.deepStrictEqual(dispatchedBatches, []);

          const pauseResult = yield* Effect.flip(
            runAsAsyncOwner(campaigns.pause(sampleCampaign.id))
          );

          assert.isTrue(pauseResult instanceof CampaignNotSending);

          const updateResult = yield* Effect.flip(
            runAsAsyncOwner(
              campaigns.update(sampleCampaign.id, {
                from: { email: "news@async.example" },
                html: "<p>Edited</p>",
                listIds: [asyncList],
                providerConnectionId: asyncConn,
                subject: "Edited",
              })
            )
          );

          assert.isTrue(updateResult instanceof CampaignNotDraft);

          const duplicated = yield* runAsAsyncOwner(
            campaigns.duplicate(sampleCampaign.id)
          );

          assert.strictEqual(duplicated.status, "draft");

          yield* pgSql`
            insert into campaign_recipients (organization_id, campaign_id, contact_id, email, batch, is_sample)
            values (
              ${asyncOrg},
              ${sampleCampaign.id},
              'cnt_01h455vb4pex5vsknm00000001',
              'async-1@example.com',
              100,
              false
            )
          `;

          let chunksRun = 0;

          let finishedCampaign: Option.Option<typeof startedSample> =
            Option.none();

          const recordContinue = Effect.sync(() => {
            prepareQueued += 1;
          });

          const recordDispatched = (batches: readonly number[]) =>
            Effect.sync(() => {
              dispatchedBatches = batches;
            });

          while (Option.isNone(finishedCampaign) && chunksRun < 10) {
            chunksRun += 1;
            finishedCampaign = yield* runAsAsyncOwner(
              campaigns.prepareSnapshotChunk(
                sampleCampaign.id,
                10,
                recordContinue,
                recordDispatched,
                4
              )
            ).pipe(
              Effect.provideService(CampaignSnapshotConfig, { chunkSize: 50 })
            );
          }

          assert.strictEqual(chunksRun, 5);
          assert.isTrue(Option.isSome(finishedCampaign));

          if (Option.isSome(finishedCampaign)) {
            assert.strictEqual(finishedCampaign.value.status, "sending");
            assert.strictEqual(
              finishedCampaign.value.sampleSize,
              SAMPLE_FIRST_MIN_SIZE
            );
            assert.strictEqual(
              finishedCampaign.value.recipients.total,
              totalContacts - 1
            );
          }

          assert.deepStrictEqual(dispatchedBatches, [0, 1, 2, 3]);

          const replayBatches: number[] = [];

          const replayResult = yield* runAsAsyncOwner(
            campaigns.prepareSnapshotChunk(
              sampleCampaign.id,
              10,
              Effect.void,
              (batches) =>
                Effect.sync(() => {
                  replayBatches.push(...batches);
                }),
              4
            )
          ).pipe(
            Effect.provideService(CampaignSnapshotConfig, { chunkSize: 50 })
          );

          assert.isTrue(Option.isNone(replayResult));
          assert.deepStrictEqual(replayBatches, []);

          const [sampleStats] = yield* pgSql<{
            readonly max_sample_batch: number;
            readonly min_remainder_batch: number;
            readonly mixed_batches: number;
            readonly sample_count: number;
            readonly total_rows: number;
          }>`
            select
              count(*)::int as total_rows,
              count(*) filter (where is_sample)::int as sample_count,
              max(batch) filter (where is_sample)::int as max_sample_batch,
              min(batch) filter (where not is_sample)::int as min_remainder_batch,
              (
                select count(*)::int
                from (
                  select batch
                  from campaign_recipients
                  where organization_id = ${asyncOrg}
                    and campaign_id = ${sampleCampaign.id}
                  group by batch
                  having count(distinct is_sample) > 1
                ) as mixed
              ) as mixed_batches
            from campaign_recipients
            where organization_id = ${asyncOrg}
              and campaign_id = ${sampleCampaign.id}
          `;

          assert.strictEqual(sampleStats?.total_rows, totalContacts);
          assert.strictEqual(sampleStats?.sample_count, SAMPLE_FIRST_MIN_SIZE);
          assert.strictEqual(sampleStats?.mixed_batches, 0);
          assert.isBelow(
            sampleStats?.max_sample_batch ?? 999,
            sampleStats?.min_remainder_batch ?? 0
          );

          const cancelCampaign = yield* runAsAsyncOwner(
            campaigns.create({
              from: { email: "news@async.example" },
              html: "<p>Cancel mid prep</p>",
              listIds: [asyncList],
              providerConnectionId: asyncConn,
              subject: "Cancel Mid Prep",
            })
          );

          const startedCancel = yield* runAsAsyncOwner(
            campaigns.startSending(
              cancelCampaign.id,
              10,
              {
                fromEmail: "news@async.example",
                trackClicks: false,
                trackOpens: false,
              },
              () => Effect.void,
              undefined,
              4,
              Effect.void
            )
          ).pipe(
            Effect.provideService(CampaignSnapshotConfig, { chunkSize: 50 })
          );

          assert.strictEqual(startedCancel.status, "preparing");

          yield* runAsAsyncOwner(
            campaigns.prepareSnapshotChunk(
              cancelCampaign.id,
              10,
              Effect.void,
              () => Effect.void,
              4
            )
          ).pipe(
            Effect.provideService(CampaignSnapshotConfig, { chunkSize: 50 })
          );

          const cancelled = yield* runAsAsyncOwner(
            campaigns.cancel(cancelCampaign.id)
          );

          assert.strictEqual(cancelled.status, "cancelled");
          assert.strictEqual(cancelled.recipients.total, 50);

          let dispatchedAfterCancel = false;

          const afterCancelChunk = yield* runAsAsyncOwner(
            campaigns.prepareSnapshotChunk(
              cancelCampaign.id,
              10,
              Effect.sync(() => {
                dispatchedAfterCancel = true;
              }),
              () =>
                Effect.sync(() => {
                  dispatchedAfterCancel = true;
                }),
              4
            )
          ).pipe(
            Effect.provideService(CampaignSnapshotConfig, { chunkSize: 50 })
          );

          assert.isTrue(Option.isNone(afterCancelChunk));
          assert.isFalse(dispatchedAfterCancel);

          const cancelZeroCampaign = yield* runAsAsyncOwner(
            campaigns.create({
              from: { email: "news@async.example" },
              html: "<p>Cancel at zero</p>",
              listIds: [asyncList],
              providerConnectionId: asyncConn,
              subject: "Cancel Zero",
            })
          );

          yield* runAsAsyncOwner(
            campaigns.startSending(
              cancelZeroCampaign.id,
              10,
              {
                fromEmail: "news@async.example",
                trackClicks: false,
                trackOpens: false,
              },
              () => Effect.void,
              undefined,
              4,
              Effect.void
            )
          ).pipe(
            Effect.provideService(CampaignSnapshotConfig, { chunkSize: 50 })
          );

          const cancelledZero = yield* runAsAsyncOwner(
            campaigns.cancel(cancelZeroCampaign.id)
          );

          assert.strictEqual(cancelledZero.status, "cancelled");
          assert.strictEqual(cancelledZero.recipients.total, 0);

          const suspendCampaign = yield* runAsAsyncOwner(
            campaigns.create({
              from: { email: "news@async.example" },
              html: "<p>Suspend mid prep</p>",
              listIds: [asyncList],
              providerConnectionId: asyncConn,
              subject: "Suspend Mid Prep",
            })
          );

          yield* runAsAsyncOwner(
            campaigns.startSending(
              suspendCampaign.id,
              10,
              {
                fromEmail: "news@async.example",
                trackClicks: false,
                trackOpens: false,
              },
              () => Effect.void,
              undefined,
              4,
              Effect.void
            )
          ).pipe(
            Effect.provideService(CampaignSnapshotConfig, { chunkSize: 50 })
          );

          yield* pgSql`
            update organizations
            set suspended_at = now(),
              suspended_reason = 'Test suspension'
            where id = ${asyncOrg}
          `;

          let dispatchedWhileSuspended = false;

          const suspendedChunk = yield* runAsAsyncOwner(
            campaigns.prepareSnapshotChunk(
              suspendCampaign.id,
              10,
              Effect.sync(() => {
                dispatchedWhileSuspended = true;
              }),
              () =>
                Effect.sync(() => {
                  dispatchedWhileSuspended = true;
                }),
              4
            )
          ).pipe(
            Effect.provideService(CampaignSnapshotConfig, { chunkSize: 50 })
          );

          assert.isTrue(Option.isNone(suspendedChunk));
          assert.isFalse(dispatchedWhileSuspended);

          const afterSuspend = yield* runAsAsyncOwner(
            campaigns.get(suspendCampaign.id)
          );

          assert.strictEqual(afterSuspend.status, "cancelled");
          assert.strictEqual(afterSuspend.recipients.total, 0);

          yield* pgSql`
            update organizations
            set suspended_at = null,
              suspended_reason = null
            where id = ${asyncOrg}
          `;

          const zeroCampaign = yield* runAsAsyncOwner(
            campaigns.create({
              from: { email: "news@async.example" },
              html: "<p>Zero recipients</p>",
              listIds: [asyncList],
              providerConnectionId: asyncConn,
              subject: "Zero After Start",
            })
          );

          yield* runAsAsyncOwner(
            campaigns.startSending(
              zeroCampaign.id,
              10,
              {
                fromEmail: "news@async.example",
                trackClicks: false,
                trackOpens: false,
              },
              () => Effect.void,
              undefined,
              4,
              Effect.void
            )
          ).pipe(
            Effect.provideService(CampaignSnapshotConfig, { chunkSize: 50 })
          );

          yield* pgSql`
            update subscriptions
            set status = 'unsubscribed'
            where organization_id = ${asyncOrg}
          `;

          const zeroFinalChunk = yield* runAsAsyncOwner(
            campaigns.prepareSnapshotChunk(
              zeroCampaign.id,
              10,
              Effect.void,
              () => Effect.void,
              4
            )
          ).pipe(
            Effect.provideService(CampaignSnapshotConfig, { chunkSize: 50 })
          );

          assert.isTrue(Option.isNone(zeroFinalChunk));

          const afterZero = yield* runAsAsyncOwner(
            campaigns.get(zeroCampaign.id)
          );

          assert.strictEqual(afterZero.status, "cancelled");
          assert.strictEqual(afterZero.recipients.total, 0);
        })
    );

    test.effect(
      "hydrates Contact subscriptions, tags, and typed fields in a single SQL query across get, page, hydrateContactsByIds, and segment contacts",
      () =>
        Effect.gen(function* verifySingleQueryContactHydration() {
          const pgSql = yield* SqlClient.SqlClient;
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

          const countingDbLayer = Layer.succeed(Database, countingDb);

          const hydOrg = OrganizationIdSchema.make(
            "org_01h455vb4pex5vsknk084sn02s"
          );

          const hydUser = UserIdSchema.make("usr_01h455vb4pex5vsknk084sn02s");

          const contactId = ContactIdSchema.make(
            "cnt_01h455vb4pex5vsknk084sn02s"
          );

          const segmentId = SegmentIdSchema.make(
            "seg_01h455vb4pex5vsknk084sn02s"
          );

          const listA = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02a");
          const listB = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02b");
          const listC = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02c");

          const tagAlpha = TagIdSchema.make("tag_01h455vb4pex5vsknk084sn02a");
          const tagBeta = TagIdSchema.make("tag_01h455vb4pex5vsknk084sn02b");
          const tagZeta = TagIdSchema.make("tag_01h455vb4pex5vsknk084sn02z");

          const hydSessions = Layer.succeed(Sessions, {
            currentUser: Effect.succeed(
              Option.some({
                email: "hydration@example.com",
                id: hydUser,
                ipAddress: Option.none(),
                signedInAt: DateTime.makeUnsafe("2026-12-05T10:00:00Z"),
              })
            ),
          });

          const countingRepos = Layer.mergeAll(
            Layer.fresh(ContactsLive),
            Layer.fresh(OrganizationsLive),
            Layer.fresh(SegmentsLive),
            hydSessions
          ).pipe(
            Layer.provide(countingDbLayer),
            Layer.provide(SecureRandom.layerWebCrypto)
          );

          yield* pgSql`
            insert into users (id, name, email)
            values (${hydUser}, 'Hydration Owner', 'hydration@example.com')
          `;
          yield* pgSql`
            insert into organizations (id, name)
            values (${hydOrg}, 'Hydration Org')
          `;
          yield* pgSql`
            insert into members (id, organization_id, user_id, role)
            values ('mem_01h455vb4pex5vsknk084sn02s', ${hydOrg}, ${hydUser}, 'owner')
          `;
          yield* pgSql`
            insert into lists (id, organization_id, name)
            values
              (${listA}, ${hydOrg}, 'Earlier List'),
              (${listB}, ${hydOrg}, 'Tiebreak First'),
              (${listC}, ${hydOrg}, 'Tiebreak Second')
          `;
          yield* pgSql`
            insert into tags (id, organization_id, name)
            values
              (${tagZeta}, ${hydOrg}, 'zeta'),
              (${tagBeta}, ${hydOrg}, 'Beta'),
              (${tagAlpha}, ${hydOrg}, 'alpha')
          `;
          yield* pgSql`
            insert into contact_fields (id, organization_id, key, name, type)
            values
              ('fld_01h455vb4pex5vsknk084sn021', ${hydOrg}, 'company', 'Company', 'text'),
              ('fld_01h455vb4pex5vsknk084sn022', ${hydOrg}, 'seats', 'Seats', 'number'),
              ('fld_01h455vb4pex5vsknk084sn023', ${hydOrg}, 'renewal_on', 'Renewal On', 'date'),
              ('fld_01h455vb4pex5vsknk084sn024', ${hydOrg}, 'vip', 'VIP', 'boolean')
          `;
          yield* pgSql`
            insert into contacts (id, organization_id, email)
            values (${contactId}, ${hydOrg}, 'hydrated@example.com')
          `;
          yield* pgSql`
            insert into subscriptions (
              id, organization_id, list_id, contact_id, status,
              consent_source, consented_at, created_at, updated_at
            )
            values
              (
                'sub_01h455vb4pex5vsknk084sn022', ${hydOrg}, ${listC}, ${contactId}, 'pending',
                null, null, '2026-12-02T10:00:00Z', '2026-12-02T10:00:00Z'
              ),
              (
                'sub_01h455vb4pex5vsknk084sn021', ${hydOrg}, ${listB}, ${contactId}, 'subscribed',
                'member', '2026-12-02T10:00:00Z', '2026-12-02T10:00:00Z', '2026-12-02T10:00:00Z'
              ),
              (
                'sub_01h455vb4pex5vsknk084sn020', ${hydOrg}, ${listA}, ${contactId}, 'subscribed',
                'import', '2026-12-01T09:00:00Z', '2026-12-01T09:00:00Z', '2026-12-01T09:00:00Z'
              )
          `;
          yield* pgSql`
            insert into contact_tags (organization_id, contact_id, tag_id)
            values
              (${hydOrg}, ${contactId}, ${tagZeta}),
              (${hydOrg}, ${contactId}, ${tagBeta}),
              (${hydOrg}, ${contactId}, ${tagAlpha})
          `;
          yield* pgSql`
            insert into contact_field_values (
              organization_id, contact_id, field_id,
              value_text, value_number, value_date, value_boolean
            )
            values
              (${hydOrg}, ${contactId}, 'fld_01h455vb4pex5vsknk084sn021', 'Acme Co', null, null, null),
              (${hydOrg}, ${contactId}, 'fld_01h455vb4pex5vsknk084sn022', null, 42.5, null, null),
              (${hydOrg}, ${contactId}, 'fld_01h455vb4pex5vsknk084sn023', null, null, '2026-05-15', null),
              (${hydOrg}, ${contactId}, 'fld_01h455vb4pex5vsknk084sn024', null, null, null, true)
          `;
          yield* pgSql`
            insert into segments (id, organization_id, name, definition)
            values (
              ${segmentId},
              ${hydOrg},
              'Hydrated Segment',
              ${JSON.stringify({
                match: "all",
                rules: [{ kind: "tag", operator: "has", tagId: tagAlpha }],
              })}::jsonb
            )
          `;

          const assertHydratedContact = (contact: {
            readonly fields: Readonly<Record<string, ContactFieldValue>>;
            readonly subscriptions: readonly {
              readonly consentSource: string | null;
              readonly consentedAt: DateTime.Utc | null;
              readonly listId: string;
              readonly listName: string;
              readonly status: string;
            }[];
            readonly tags: readonly {
              readonly id: string;
              readonly name: string;
            }[];
          }) => {
            assert.deepStrictEqual(
              contact.subscriptions.map((sub) => ({
                consentSource: sub.consentSource,
                hasConsentedAt: sub.consentedAt !== null,
                listId: sub.listId,
                listName: sub.listName,
                status: sub.status,
              })),
              [
                {
                  consentSource: "import",
                  hasConsentedAt: true,
                  listId: listA,
                  listName: "Earlier List",
                  status: "subscribed",
                },
                {
                  consentSource: "member",
                  hasConsentedAt: true,
                  listId: listB,
                  listName: "Tiebreak First",
                  status: "subscribed",
                },
                {
                  consentSource: null,
                  hasConsentedAt: false,
                  listId: listC,
                  listName: "Tiebreak Second",
                  status: "pending",
                },
              ]
            );
            assert.deepStrictEqual(
              contact.tags.map((tag) => tag.name),
              ["alpha", "Beta", "zeta"]
            );
            assert.deepStrictEqual(contact.fields, {
              company: "Acme Co",
              renewal_on: "2026-05-15",
              seats: 42.5,
              vip: true,
            });
          };

          loggedQueries.length = 0;

          const directLoaded = yield* loadContactById(
            countingDb,
            hydOrg,
            contactId
          );

          assert.strictEqual(loggedQueries.length, 1);
          assertHydratedContact(directLoaded);

          loggedQueries.length = 0;

          const batchHydrated = yield* hydrateContactsByIds(
            countingDb,
            hydOrg,
            [contactId]
          );

          assert.strictEqual(loggedQueries.length, 1);
          assert.strictEqual(batchHydrated.length, 1);

          const [firstHydrated] = batchHydrated;

          assert.isDefined(firstHydrated);

          if (firstHydrated !== undefined) {
            assertHydratedContact(firstHydrated);
          }

          const runAsHydOrg = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
            effect.pipe(
              asMemberOf(hydOrg, "owner"),
              asSignedIn(),
              Effect.provide(countingRepos)
            );

          loggedQueries.length = 0;

          const viaGet = yield* runAsHydOrg(
            Effect.gen(function* getViaRepo() {
              const repo = yield* Contacts;

              return yield* repo.get(contactId);
            })
          );

          assert.isTrue(hasNoStandaloneChildQueries(loggedQueries));
          assert.strictEqual(
            loggedQueries.filter((query) =>
              query.toLowerCase().includes("jsonb_agg")
            ).length,
            1
          );
          assertHydratedContact(viaGet);

          loggedQueries.length = 0;

          const viaPage = yield* runAsHydOrg(
            Effect.gen(function* pageViaRepo() {
              const repo = yield* Contacts;

              return yield* repo.page({});
            })
          );

          assert.isTrue(hasNoStandaloneChildQueries(loggedQueries));
          assert.strictEqual(
            loggedQueries.filter((query) =>
              query.toLowerCase().includes("jsonb_agg")
            ).length,
            1
          );
          assert.strictEqual(viaPage.contacts.length, 1);

          const [firstPageContact] = viaPage.contacts;

          assert.isDefined(firstPageContact);

          if (firstPageContact !== undefined) {
            assertHydratedContact(firstPageContact);
          }

          loggedQueries.length = 0;

          const viaSegment = yield* runAsHydOrg(
            Effect.gen(function* segmentContactsViaRepo() {
              const repo = yield* Segments;

              return yield* repo.contacts(segmentId, {});
            })
          );

          assert.isTrue(hasNoStandaloneChildQueries(loggedQueries));
          assert.strictEqual(
            loggedQueries.filter((query) =>
              query.toLowerCase().includes("jsonb_agg")
            ).length,
            1
          );
          assert.strictEqual(viaSegment.contacts.length, 1);

          const [firstSegmentContact] = viaSegment.contacts;

          assert.isDefined(firstSegmentContact);

          if (firstSegmentContact !== undefined) {
            assertHydratedContact(firstSegmentContact);
          }
        })
    );

    test.effect(
      "paginates segment contacts accurately with cursors near and past PAGE_TOTAL_CAP (10,000)",
      () =>
        Effect.gen(function* verifySegmentCursorNearCap() {
          const pgSql = yield* SqlClient.SqlClient;

          const capOrg = OrganizationIdSchema.make(
            "org_01h455vb4pex5vsknk084sn09z"
          );

          const capList = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn09z");

          const capSegment = SegmentIdSchema.make(
            "seg_01h455vb4pex5vsknk084sn09z"
          );

          yield* pgSql`
            insert into users (id, name, email)
            values (${USER_ID}, 'Cap Owner', 'cap-owner@scale.example')
            on conflict (id) do nothing
          `;

          yield* pgSql`
            insert into organizations (id, name)
            values (${capOrg}, 'Segment Cap Org')
          `;

          yield* pgSql`
            insert into members (id, organization_id, user_id, role)
            values ('mem_01h455vb4pex5vsknk084sn09z', ${capOrg}, ${USER_ID}, 'owner')
          `;

          yield* pgSql`
            insert into lists (id, organization_id, name)
            values (${capList}, ${capOrg}, 'Cap List')
          `;

          yield* pgSql`
            insert into contacts (id, organization_id, email)
            select
              'cnt_01h455vb4pex5vsknp' || lpad(n::text, 8, '0'),
              ${capOrg},
              'cap-' || n || '@example.com'
            from generate_series(1, 10025) as n
          `;

          yield* pgSql`
            insert into subscriptions (id, organization_id, list_id, contact_id, status)
            select
              'sub_01h455vb4pex5vsknp' || lpad(n::text, 8, '0'),
              ${capOrg},
              ${capList},
              'cnt_01h455vb4pex5vsknp' || lpad(n::text, 8, '0'),
              'subscribed'
            from generate_series(1, 10025) as n
          `;

          yield* pgSql`
            insert into segments (id, organization_id, name, definition)
            values (
              ${capSegment},
              ${capOrg},
              'Cap Segment',
              ${JSON.stringify({
                match: "all",
                rules: [
                  {
                    kind: "list_subscription",
                    listId: capList,
                    operator: "subscribed",
                  },
                ],
              })}::jsonb
            )
          `;

          const page1 = yield* Effect.gen(function* readFirst() {
            const segments = yield* Segments;

            return yield* segments.contacts(capSegment, {});
          }).pipe(asMemberOf(capOrg, "owner"), asSignedIn());

          assert.strictEqual(page1.contacts.length, PAGE_SIZE);
          assert.isTrue(page1.totalCapped);
          assert.isNotNull(page1.next);

          const cursorNearCap = ContactIdSchema.make(
            "cnt_01h455vb4pex5vsknp00000030"
          );

          const deepPage = yield* Effect.gen(function* readDeep() {
            const segments = yield* Segments;

            return yield* segments.contacts(capSegment, {
              after: cursorNearCap,
            });
          }).pipe(asMemberOf(capOrg, "owner"), asSignedIn());

          assert.strictEqual(deepPage.contacts.length, 29);
          assert.isNull(deepPage.next);
          assert.isNotNull(deepPage.previous);

          const backPage = yield* Effect.gen(function* readBack() {
            const segments = yield* Segments;

            return yield* segments.contacts(capSegment, {
              before: deepPage.previous ?? undefined,
            });
          }).pipe(asMemberOf(capOrg, "owner"), asSignedIn());

          assert.strictEqual(backPage.contacts.length, PAGE_SIZE);
          assert.isTrue(
            backPage.contacts.every(
              (contact) =>
                contact.id >= cursorNearCap &&
                contact.id > (deepPage.previous ?? "")
            )
          );
        }),
      // oxlint-disable-next-line landmines-testing/no-flake-masking -- seeds >10,000 contacts and subscriptions and runs capped segment cursor pagination against real Postgres.
      30_000
    );
  }
);
