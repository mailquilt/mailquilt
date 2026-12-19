import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import {
  asMemberOf,
  asSignedIn,
  Campaigns,
  recordVerifiedClick,
  recordVerifiedOpen,
  Sessions,
} from "@repo/core";
import {
  CampaignIdSchema,
  ContactIdSchema,
  OrganizationIdSchema,
  UserIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option, Redacted } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";

import { CampaignsLive } from "../src/campaigns.ts";
import { DatabaseLive } from "../src/database.ts";
import { migrateDatabase } from "../src/migrate.ts";
import { OrganizationsLive } from "../src/organizations.ts";
import { RateLimiterLive } from "../src/rate-limiter.ts";
import { TrackingEventsLive } from "../src/tracking.ts";
import { emptyDatabase, PostgresLive } from "./postgres.ts";

const USER_ID = UserIdSchema.make("usr_tracking_owner");
const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const OTHER_ORG_ID = OrganizationIdSchema.make(
  "org_01h455vb4pex5vsknk084sn02r"
);

const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");

const OTHER_CAMPAIGN_ID = CampaignIdSchema.make(
  "cmp_01h455vb4pex5vsknk084sn02r"
);

const CONTACT_1 = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");
const CONTACT_2 = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02r");
const CONTACT_3 = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02s");

const SessionLive = Layer.succeed(Sessions, {
  currentUser: Effect.succeed(
    Option.some({
      email: "owner@example.com",
      id: USER_ID,
      ipAddress: Option.none(),
      signedInAt: DateTime.makeUnsafe("2026-12-19T00:00:00Z"),
    })
  ),
});

const setupTrackingDatabase = Effect.gen(function* setupDb() {
  const url = yield* emptyDatabase;
  const pg = PgClient.layer({ url: Redacted.make(url) });
  const database = DatabaseLive.pipe(Layer.provideMerge(pg));

  yield* migrateDatabase.pipe(Effect.provide(database));

  yield* Effect.gen(function* seed() {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`
      insert into users (id, name, email, instance_admin)
      values (${USER_ID}, 'Owner', 'owner@example.com', false)
    `;

    yield* sql`
      insert into organizations (id, name)
      values
        (${ORG_ID}, 'Acme'),
        (${OTHER_ORG_ID}, 'Beta')
    `;

    yield* sql`
      insert into members (id, organization_id, user_id, role)
      values
        ('mem_01h455vb4pex5vsknk084sn02q', ${ORG_ID}, ${USER_ID}, 'owner'),
        ('mem_01h455vb4pex5vsknk084sn02r', ${OTHER_ORG_ID}, ${USER_ID}, 'owner')
    `;

    yield* sql`
      insert into contacts (id, organization_id, email)
      values
        (${CONTACT_1}, ${ORG_ID}, 'ada@example.com'),
        (${CONTACT_2}, ${ORG_ID}, 'lin@example.com'),
        (${CONTACT_3}, ${ORG_ID}, 'grace@example.com')
    `;

    yield* sql`
      insert into campaigns (id, organization_id, subject, from_email, html, status, recipients_total, recipients_sent)
      values
        (${CAMPAIGN_ID}, ${ORG_ID}, 'Tracked', 'news@acme.example', '<p>Hi</p>', 'sent', 3, 3),
        (${OTHER_CAMPAIGN_ID}, ${OTHER_ORG_ID}, 'Other', 'news@beta.example', '<p>Hi</p>', 'sent', 0, 0)
    `;

    yield* sql`
      insert into campaign_totals (organization_id, campaign_id, sent)
      values (${ORG_ID}, ${CAMPAIGN_ID}, 3)
    `;

    yield* sql`
      insert into campaign_recipients (organization_id, campaign_id, contact_id, email, batch, status, provider_message_id)
      values
        (${ORG_ID}, ${CAMPAIGN_ID}, ${CONTACT_1}, 'ada@example.com', 0, 'sent', 'msg-1'),
        (${ORG_ID}, ${CAMPAIGN_ID}, ${CONTACT_2}, 'lin@example.com', 0, 'sent', 'msg-2'),
        (${ORG_ID}, ${CAMPAIGN_ID}, ${CONTACT_3}, 'grace@example.com', 0, 'sent', 'msg-3')
    `;
  }).pipe(Effect.provide(database));

  return Layer.mergeAll(
    database,
    SessionLive,
    OrganizationsLive.pipe(
      Layer.provide(database),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    RateLimiterLive.pipe(Layer.provide(database)),
    TrackingEventsLive.pipe(Layer.provide(database)),
    CampaignsLive.pipe(
      Layer.provide(database),
      Layer.provide(SecureRandom.layerWebCrypto)
    )
  );
});

const readReport = (
  organizationId: typeof ORG_ID,
  campaignId: typeof CAMPAIGN_ID
) =>
  Effect.gen(function* getReport() {
    const campaigns = yield* Campaigns;

    return yield* campaigns.report(campaignId);
  }).pipe(asMemberOf(organizationId, "member"), asSignedIn());

layer(PostgresLive, { timeout: "2 minutes" })(
  "TrackingEvents per-link click concurrency and durability",
  (test) => {
    test.effect(
      "keeps uniqueClicks idempotent while incrementing totalClicks under repeated and concurrent clicks across recipients and links",
      () =>
        Effect.gen(function* concurrentClicks() {
          const env = yield* setupTrackingDatabase;

          yield* Effect.gen(function* runConcurrentClicks() {
            const sql = yield* SqlClient.SqlClient;

            const linkA = "https://example.com/alpha";
            const linkB = "https://example.com/beta";
            const linkLong = `https://example.com/${"a".repeat(4000)}`;

            yield* recordVerifiedOpen({
              campaignId: CAMPAIGN_ID,
              contactId: CONTACT_1,
              organizationId: ORG_ID,
            });

            const click = (contactId: typeof CONTACT_1, url: string) =>
              recordVerifiedClick({
                campaignId: CAMPAIGN_ID,
                contactId,
                organizationId: ORG_ID,
                url,
              });

            yield* Effect.all(
              [
                click(CONTACT_1, linkA),
                click(CONTACT_1, linkA),
                click(CONTACT_1, linkA),
                click(CONTACT_1, linkA),
                click(CONTACT_1, linkA),
                click(CONTACT_1, linkA),
                click(CONTACT_1, linkB),
                click(CONTACT_2, linkA),
                click(CONTACT_2, linkA),
                click(CONTACT_2, linkB),
                click(CONTACT_3, linkLong),
                click(CONTACT_3, linkLong),
              ],
              { concurrency: "unbounded" }
            );

            const report = yield* readReport(ORG_ID, CAMPAIGN_ID);

            assert.strictEqual(report.opened, 1);
            assert.strictEqual(report.clicked, 3);
            assert.deepStrictEqual(
              report.links.map((link) => ({ ...link })),
              [
                { totalClicks: 8, uniqueClicks: 2, url: linkA },
                { totalClicks: 2, uniqueClicks: 2, url: linkB },
                { totalClicks: 2, uniqueClicks: 1, url: linkLong },
              ]
            );

            const events = yield* sql<{
              readonly kind: string;
              readonly url: string | null;
              readonly count: number;
            }>`
              select kind, url, count(*)::int as count
              from delivery_events
              where organization_id = ${ORG_ID}
                and campaign_id = ${CAMPAIGN_ID}
              group by kind, url
              order by kind asc, url asc nulls first
            `;

            assert.deepStrictEqual(events, [
              { count: 2, kind: "clicked", url: linkLong },
              { count: 8, kind: "clicked", url: linkA },
              { count: 2, kind: "clicked", url: linkB },
              { count: 1, kind: "opened", url: null },
            ]);

            const [recipientLinksCount] = yield* sql<{
              readonly count: number;
            }>`
              select count(*)::int as count
              from campaign_recipient_link_clicks
              where organization_id = ${ORG_ID}
                and campaign_id = ${CAMPAIGN_ID}
            `;

            assert.strictEqual(recipientLinksCount?.count, 5);

            const otherOrgReport = yield* readReport(
              OTHER_ORG_ID,
              OTHER_CAMPAIGN_ID
            );

            assert.deepStrictEqual(otherOrgReport.links, []);
          }).pipe(Effect.provide(env));
        })
    );

    test.effect(
      "preserves per-link click idempotency when a Contact is deleted and later clicks the same link again",
      () =>
        Effect.gen(function* deletedContactClick() {
          const env = yield* setupTrackingDatabase;

          yield* Effect.gen(function* runDeletedContactFlow() {
            const sql = yield* SqlClient.SqlClient;

            const link = "https://example.com/still-valid";

            yield* recordVerifiedClick({
              campaignId: CAMPAIGN_ID,
              contactId: CONTACT_1,
              organizationId: ORG_ID,
              url: link,
            });

            yield* sql`
              update campaign_recipients
              set email = null
              where organization_id = ${ORG_ID}
                and contact_id = ${CONTACT_1}
            `;
            yield* sql`
              delete from contacts
              where organization_id = ${ORG_ID}
                and id = ${CONTACT_1}
            `;

            yield* recordVerifiedClick({
              campaignId: CAMPAIGN_ID,
              contactId: CONTACT_1,
              organizationId: ORG_ID,
              url: link,
            });

            const report = yield* readReport(ORG_ID, CAMPAIGN_ID);

            assert.strictEqual(report.clicked, 1);
            assert.deepStrictEqual(
              report.links.map((item) => ({ ...item })),
              [{ totalClicks: 2, uniqueClicks: 1, url: link }]
            );
          }).pipe(Effect.provide(env));
        })
    );
  }
);
