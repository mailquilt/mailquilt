import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import { asMemberOf, asSignedIn, Organizations, Sessions } from "@repo/core";
import {
  OrganizationIdSchema,
  PAGE_TOTAL_CAP,
  SidebarCounts,
  UserIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option, Redacted } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";

import { DatabaseLive } from "../src/database.ts";
import { OrganizationsLive } from "../src/repositories/organizations.ts";
import { RateLimiterLive } from "../src/repositories/rate-limiter.ts";
import { migratedDatabase, PostgresLive, testCipherLayer } from "./postgres.ts";

const OWNER_ID = UserIdSchema.make("usr_sidebar_counts_owner");
const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const OTHER_ORG_ID = OrganizationIdSchema.make(
  "org_01h455vb4pex5vsknk084sn02r"
);

const EMPTY_AUTOMATION_DEF = JSON.stringify({
  steps: [],
  trigger: { kind: "list-subscribed", listId: "lst_a_1" },
});

const EMPTY_SEGMENT_DEF = JSON.stringify({
  conditions: [],
  match: "all",
});

const setupDatabase = Effect.gen(function* setupSidebarCountsDatabase() {
  const url = yield* migratedDatabase;
  const pg = PgClient.layer({ url: Redacted.make(url) });
  const database = DatabaseLive.pipe(Layer.provideMerge(pg));

  yield* Effect.gen(function* seedUsersAndOrgs() {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`
      insert into users (id, name, email)
      values (${OWNER_ID}, 'Sidebar Owner', 'sidebar-owner@example.com')
    `;
    yield* sql`
      insert into organizations (id, name)
      values
        (${ORG_ID}, 'Acme Corp'),
        (${OTHER_ORG_ID}, 'Other Corp')
    `;
    yield* sql`
      insert into members (id, organization_id, user_id, role)
      values
        ('mem_sb_1', ${ORG_ID}, ${OWNER_ID}, 'owner'),
        ('mem_sb_2', ${OTHER_ORG_ID}, ${OWNER_ID}, 'owner')
    `;
  }).pipe(Effect.provide(pg));

  const sessions = Layer.succeed(Sessions, {
    currentUser: Effect.succeed(
      Option.some({
        email: "sidebar-owner@example.com",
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

  return { repos };
});

layer(PostgresLive, { timeout: "2 minutes" })(
  "OrganizationsLive.sidebarCounts",
  (test) => {
    test.effect(
      "counts every sidebar resource for the current Organization only and caps large tables at PAGE_TOTAL_CAP",
      () =>
        Effect.gen(function* testSidebarCounts() {
          const { repos } = yield* setupDatabase;

          yield* Effect.gen(function* runAssertions() {
            const sql = yield* SqlClient.SqlClient;
            const organizations = yield* Organizations;

            const readCounts = (organizationId: typeof ORG_ID) =>
              organizations.sidebarCounts.pipe(
                asMemberOf(organizationId, "member"),
                asSignedIn()
              );

            assert.deepStrictEqual(
              yield* readCounts(ORG_ID),
              new SidebarCounts({
                automations: 0,
                campaigns: 0,
                campaignsCapped: false,
                contactFields: 0,
                contacts: 0,
                contactsCapped: false,
                domains: 0,
                lists: 0,
                providers: 0,
                segments: 0,
                suppressions: 0,
                suppressionsCapped: false,
                tags: 0,
                templates: 0,
                templatesCapped: false,
              })
            );

            yield* sql`
              insert into provider_connections (id, organization_id, name, provider, from_email, settings)
              values
                ('pcn_a_1', ${ORG_ID}, 'SMTP A', 'smtp', 'a@example.com', '{"host":"smtp.example.com","port":587,"security":"starttls"}'::jsonb),
                ('pcn_b_1', ${OTHER_ORG_ID}, 'SMTP B', 'smtp', 'b@example.com', '{"host":"smtp.example.com","port":587,"security":"starttls"}'::jsonb)
            `;
            yield* sql`
              insert into sending_domains (id, organization_id, domain, dkim_selectors)
              values
                ('sdm_a_1', ${ORG_ID}, 'a1.example.com', array['s1']),
                ('sdm_a_2', ${ORG_ID}, 'a2.example.com', array['s1']),
                ('sdm_b_1', ${OTHER_ORG_ID}, 'b1.example.com', array['s1'])
            `;
            yield* sql`
              insert into lists (id, organization_id, name)
              values
                ('lst_a_1', ${ORG_ID}, 'Newsletter'),
                ('lst_a_2', ${ORG_ID}, 'Updates'),
                ('lst_a_3', ${ORG_ID}, 'VIP'),
                ('lst_b_1', ${OTHER_ORG_ID}, 'Other List')
            `;
            yield* sql`
              insert into contact_fields (id, organization_id, key, name, type)
              values
                ('fld_a_1', ${ORG_ID}, 'plan', 'Plan', 'text'),
                ('fld_b_1', ${OTHER_ORG_ID}, 'plan', 'Plan', 'text')
            `;
            yield* sql`
              insert into tags (id, organization_id, name)
              values
                ('tag_a_1', ${ORG_ID}, 'Alpha'),
                ('tag_a_2', ${ORG_ID}, 'Beta'),
                ('tag_b_1', ${OTHER_ORG_ID}, 'Other')
            `;
            yield* sql`
              insert into segments (id, organization_id, name, definition)
              values
                ('seg_a_1', ${ORG_ID}, 'Active', ${EMPTY_SEGMENT_DEF}::jsonb),
                ('seg_b_1', ${OTHER_ORG_ID}, 'Other Seg', ${EMPTY_SEGMENT_DEF}::jsonb)
            `;
            yield* sql`
              insert into templates (id, organization_id, name, format, html, text)
              values
                ('tpl_a_1', ${ORG_ID}, 'Welcome', 'html', '<p>Hi</p>', 'Hi'),
                ('tpl_a_2', ${ORG_ID}, 'Digest', 'html', '<p>News</p>', 'News'),
                ('tpl_b_1', ${OTHER_ORG_ID}, 'Other', 'html', '<p>Other</p>', 'Other')
            `;
            yield* sql`
              insert into campaigns (id, organization_id, subject, from_email, html)
              values
                ('cmp_a_1', ${ORG_ID}, 'Launch', 'a@example.com', '<p>Hi</p>'),
                ('cmp_b_1', ${OTHER_ORG_ID}, 'Other', 'b@example.com', '<p>Hi</p>')
            `;
            yield* sql`
              insert into automations (id, organization_id, name, draft_definition)
              values
                ('aut_a_1', ${ORG_ID}, 'Onboarding', ${EMPTY_AUTOMATION_DEF}::jsonb),
                ('aut_b_1', ${OTHER_ORG_ID}, 'Other Auto', ${EMPTY_AUTOMATION_DEF}::jsonb)
            `;
            yield* sql`
              insert into contacts (id, organization_id, email)
              select
                'cnt_a_' || g::text,
                ${ORG_ID},
                'user' || g::text || '@a.example.com'
              from generate_series(1, ${PAGE_TOTAL_CAP + 5}) as g
            `;
            yield* sql`
              insert into contacts (id, organization_id, email)
              values ('cnt_b_1', ${OTHER_ORG_ID}, 'other@b.example.com')
            `;
            yield* sql`
              insert into suppressions (id, organization_id, email, reason)
              select
                'sup_a_' || g::text,
                ${ORG_ID},
                'sup' || g::text || '@a.example.com',
                'manual'
              from generate_series(1, ${PAGE_TOTAL_CAP + 2}) as g
            `;
            yield* sql`
              insert into suppressions (id, organization_id, email, reason)
              values ('sup_b_1', ${OTHER_ORG_ID}, 'sup@b.example.com', 'manual')
            `;

            assert.deepStrictEqual(
              yield* readCounts(ORG_ID),
              new SidebarCounts({
                automations: 1,
                campaigns: 1,
                campaignsCapped: false,
                contactFields: 1,
                contacts: PAGE_TOTAL_CAP,
                contactsCapped: true,
                domains: 2,
                lists: 3,
                providers: 1,
                segments: 1,
                suppressions: PAGE_TOTAL_CAP,
                suppressionsCapped: true,
                tags: 2,
                templates: 2,
                templatesCapped: false,
              })
            );

            assert.deepStrictEqual(
              yield* readCounts(OTHER_ORG_ID),
              new SidebarCounts({
                automations: 1,
                campaigns: 1,
                campaignsCapped: false,
                contactFields: 1,
                contacts: 1,
                contactsCapped: false,
                domains: 1,
                lists: 1,
                providers: 1,
                segments: 1,
                suppressions: 1,
                suppressionsCapped: false,
                tags: 1,
                templates: 1,
                templatesCapped: false,
              })
            );
          }).pipe(Effect.provide(repos));
        })
    );
  }
);
