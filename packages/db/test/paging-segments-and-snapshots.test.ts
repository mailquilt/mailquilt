import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import {
  asMemberOf,
  asSignedIn,
  Campaigns,
  Segments,
  Sessions,
} from "@repo/core";
import {
  CampaignIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  PAGE_SIZE,
  ProviderConnectionIdSchema,
  SAMPLE_FIRST_MAX_SIZE,
  TagIdSchema,
  UserIdSchema,
} from "@repo/domain";
import type { SegmentDefinition } from "@repo/domain";
import { eq, sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { DateTime, Effect, Layer, Option, Redacted } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";

import { CampaignsLive } from "../src/campaigns.ts";
import { Database, DatabaseLive } from "../src/database.ts";
import { migrateDatabase } from "../src/migrate.ts";
import { newestFirstPage } from "../src/newest-first-page.ts";
import { OrganizationsLive } from "../src/organizations.ts";
import { RateLimiterLive } from "../src/rate-limiter.ts";
import { contacts } from "../src/schema.ts";
import { compileSegmentDefinition } from "../src/segment-compiler.ts";
import { SegmentsLive } from "../src/segments.ts";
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
                })
            )
          );

          assert.strictEqual(started.status, "sending");
          assert.strictEqual(started.recipients.total, totalContacts);
          assert.strictEqual(started.sampleSize, SAMPLE_FIRST_MAX_SIZE);
          assert.deepStrictEqual(enqueuedBatches, [0, 1, 2, 3]);

          const [stats] = yield* pgSql<{
            readonly max_sample_batch: number;
            readonly min_remainder_batch: number;
            readonly remainder_count: number;
            readonly sample_count: number;
          }>`
            select
              count(*) filter (where is_sample)::int as sample_count,
              count(*) filter (where not is_sample)::int as remainder_count,
              max(batch) filter (where is_sample)::int as max_sample_batch,
              min(batch) filter (where not is_sample)::int as min_remainder_batch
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
        })
    );
  }
);
