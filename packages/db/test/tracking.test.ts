import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import {
  asMemberOf,
  asSignedIn,
  Campaigns,
  makeTrackingRecorderBatchedLayer,
  recordVerifiedClick,
  recordVerifiedOpen,
  Sessions,
  TrackingEvents,
  TrackingRecorder,
} from "@repo/core";
import {
  AutomationRunIdSchema,
  CampaignIdSchema,
  ContactIdSchema,
  OrganizationIdSchema,
  StepIdSchema,
  UserIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option, Redacted } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";

import { DatabaseLive } from "../src/database.ts";
import { CampaignsLive } from "../src/repositories/campaigns.ts";
import { OrganizationsLive } from "../src/repositories/organizations.ts";
import { RateLimiterLive } from "../src/repositories/rate-limiter.ts";
import { TrackingEventsLive } from "../src/repositories/tracking.ts";
import { migratedDatabase, PostgresLive, testCipherLayer } from "./postgres.ts";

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
  const url = yield* migratedDatabase;
  const pg = PgClient.layer({ url: Redacted.make(url) });
  const database = DatabaseLive.pipe(Layer.provideMerge(pg));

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
      Layer.provide(Layer.mergeAll(database, testCipherLayer)),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    RateLimiterLive.pipe(Layer.provide(database)),
    TrackingEventsLive.pipe(Layer.provide(database)),
    CampaignsLive.pipe(
      Layer.provide(database),
      Layer.provide(testCipherLayer),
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
            assert.strictEqual(report.humanClicked, 3);
            assert.deepStrictEqual(
              report.links.map((link) => ({ ...link })),
              [
                {
                  botClicks: 0,
                  humanClicks: 8,
                  reviewClicks: 0,
                  totalClicks: 8,
                  uniqueClicks: 2,
                  uniqueHumanClicks: 2,
                  url: linkA,
                },
                {
                  botClicks: 0,
                  humanClicks: 2,
                  reviewClicks: 0,
                  totalClicks: 2,
                  uniqueClicks: 2,
                  uniqueHumanClicks: 2,
                  url: linkB,
                },
                {
                  botClicks: 0,
                  humanClicks: 2,
                  reviewClicks: 0,
                  totalClicks: 2,
                  uniqueClicks: 1,
                  uniqueHumanClicks: 1,
                  url: linkLong,
                },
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
            assert.strictEqual(report.humanClicked, 1);
            assert.deepStrictEqual(
              report.links.map((item) => ({ ...item })),
              [
                {
                  botClicks: 0,
                  humanClicks: 2,
                  reviewClicks: 0,
                  totalClicks: 2,
                  uniqueClicks: 1,
                  uniqueHumanClicks: 1,
                  url: link,
                },
              ]
            );
          }).pipe(Effect.provide(env));
        })
    );

    test.effect(
      "coalesces concurrent micro-batched opens and clicks idempotently, preserves receivedAt for machine-open detection, enforces org isolation, and drains on scope shutdown",
      () =>
        Effect.gen(function* batchedTrackingPostgres() {
          const env = yield* setupTrackingDatabase;

          yield* Effect.gen(function* runBatchedFlow() {
            const sql = yield* SqlClient.SqlClient;
            const sentAt = new Date("2026-12-20T12:00:00.000Z");

            yield* sql`
              update campaign_recipients
              set processed_at = ${sentAt}
              where organization_id = ${ORG_ID}
                and campaign_id = ${CAMPAIGN_ID}
            `;

            const trackingEvents = yield* TrackingEvents;

            const linkA = "https://example.com/batch-alpha";
            const linkB = "https://example.com/batch-beta";

            const subTwoSeconds = DateTime.makeUnsafe(
              "2026-12-20T12:00:01.000Z"
            );

            const afterFiveSeconds = DateTime.makeUnsafe(
              "2026-12-20T12:00:05.000Z"
            );

            const recorderLayer = makeTrackingRecorderBatchedLayer({
              batchSize: 5,
              flushInterval: "10 seconds",
            }).pipe(
              Layer.provide(Layer.succeed(TrackingEvents, trackingEvents))
            );

            yield* Effect.scoped(
              Effect.gen(function* enqueueBatchedEvents() {
                const context = yield* Layer.build(recorderLayer);

                const recorder = yield* Effect.provide(
                  TrackingRecorder,
                  context
                );

                yield* Effect.all(
                  [
                    recorder.recordOpen(
                      {
                        campaignId: CAMPAIGN_ID,
                        contactId: CONTACT_1,
                        organizationId: ORG_ID,
                      },
                      {
                        receivedAt: subTwoSeconds,
                        userAgent: "Mozilla/5.0 Chrome/124",
                      }
                    ),
                    recorder.recordOpen(
                      {
                        campaignId: CAMPAIGN_ID,
                        contactId: CONTACT_1,
                        organizationId: ORG_ID,
                      },
                      {
                        receivedAt: afterFiveSeconds,
                        userAgent: "Mozilla/5.0 Chrome/124",
                      }
                    ),
                    recorder.recordOpen(
                      {
                        campaignId: CAMPAIGN_ID,
                        contactId: CONTACT_2,
                        organizationId: ORG_ID,
                      },
                      {
                        receivedAt: afterFiveSeconds,
                        userAgent: "GoogleImageProxy",
                      }
                    ),
                    recorder.recordClick(
                      {
                        campaignId: CAMPAIGN_ID,
                        contactId: CONTACT_1,
                        organizationId: ORG_ID,
                        url: linkA,
                      },
                      { receivedAt: afterFiveSeconds }
                    ),
                    recorder.recordClick(
                      {
                        campaignId: CAMPAIGN_ID,
                        contactId: CONTACT_1,
                        organizationId: ORG_ID,
                        url: linkA,
                      },
                      { receivedAt: afterFiveSeconds }
                    ),
                    recorder.recordClick(
                      {
                        campaignId: CAMPAIGN_ID,
                        contactId: CONTACT_2,
                        organizationId: ORG_ID,
                        url: linkA,
                      },
                      { receivedAt: afterFiveSeconds }
                    ),
                    recorder.recordClick(
                      {
                        campaignId: CAMPAIGN_ID,
                        contactId: CONTACT_3,
                        organizationId: ORG_ID,
                        url: linkB,
                      },
                      { receivedAt: afterFiveSeconds }
                    ),
                  ],
                  { concurrency: "unbounded" }
                );
              })
            );

            const report = yield* readReport(ORG_ID, CAMPAIGN_ID);

            assert.strictEqual(report.opened, 2);
            assert.strictEqual(report.clicked, 3);
            assert.strictEqual(report.humanClicked, 3);
            assert.deepStrictEqual(
              report.links.map((link) => ({ ...link })),
              [
                {
                  botClicks: 0,
                  humanClicks: 3,
                  reviewClicks: 0,
                  totalClicks: 3,
                  uniqueClicks: 2,
                  uniqueHumanClicks: 2,
                  url: linkA,
                },
                {
                  botClicks: 0,
                  humanClicks: 1,
                  reviewClicks: 0,
                  totalClicks: 1,
                  uniqueClicks: 1,
                  uniqueHumanClicks: 1,
                  url: linkB,
                },
              ]
            );

            const openMachineFlags = yield* sql<{
              readonly contact_id: string;
              readonly likely_machine_open: boolean;
            }>`
              select contact_id, likely_machine_open
              from delivery_events
              where organization_id = ${ORG_ID}
                and campaign_id = ${CAMPAIGN_ID}
                and kind = 'opened'
              order by contact_id asc, likely_machine_open asc
            `;

            assert.deepStrictEqual(openMachineFlags, [
              { contact_id: CONTACT_1, likely_machine_open: false },
              { contact_id: CONTACT_1, likely_machine_open: true },
              { contact_id: CONTACT_2, likely_machine_open: true },
            ]);

            const engagement = yield* sql<{
              readonly contact_id: string;
              readonly opened_count: number;
              readonly clicked_count: number;
            }>`
              select contact_id, opened_count, clicked_count
              from contact_engagement
              where organization_id = ${ORG_ID}
              order by contact_id asc
            `;

            assert.deepStrictEqual(engagement, [
              { clicked_count: 1, contact_id: CONTACT_1, opened_count: 1 },
              { clicked_count: 1, contact_id: CONTACT_2, opened_count: 1 },
              { clicked_count: 1, contact_id: CONTACT_3, opened_count: 0 },
            ]);

            const ignoredCrossOrg = yield* Effect.gen(
              function* tryCrossOrgBatch() {
                return yield* (
                  trackingEvents.recordBatch?.([
                    {
                      kind: "click",
                      receivedAt: afterFiveSeconds,
                      target: {
                        campaignId: CAMPAIGN_ID,
                        contactId: CONTACT_1,
                        organizationId: ORG_ID,
                        url: "https://example.com/cross-org",
                      },
                    },
                  ]) ?? Effect.succeed([])
                );
              }
            ).pipe(asMemberOf(OTHER_ORG_ID, "owner"), asSignedIn());

            assert.strictEqual(ignoredCrossOrg.length, 0);

            const reportAfterCrossOrg = yield* readReport(ORG_ID, CAMPAIGN_ID);

            assert.strictEqual(reportAfterCrossOrg.links.length, 2);

            const runId = AutomationRunIdSchema.make(
              "aur_01h455vb4pex5vsknk084sn02q"
            );

            const stepId = StepIdSchema.make("step_send_1");

            yield* sql`
              insert into automations (id, organization_id, name, status, draft_definition)
              values (
                'aut_01h455vb4pex5vsknk084sn02q',
                ${ORG_ID},
                'Batch Auto',
                'draft',
                '{"entryStepId":"step_send_1","steps":[{"id":"step_send_1","kind":"exit"}],"trigger":{"excludeMachineOpens":false,"kind":"email_opened","reEntry":"once"}}'::jsonb
              )
            `;
            yield* sql`
              insert into automation_versions (id, organization_id, automation_id, version_number, trigger, entry_step_id, steps)
              values (
                'auv_01h455vb4pex5vsknk084sn02q',
                ${ORG_ID},
                'aut_01h455vb4pex5vsknk084sn02q',
                1,
                '{"excludeMachineOpens":false,"kind":"email_opened","reEntry":"once"}'::jsonb,
                ${stepId},
                '[{"id":"step_send_1","kind":"exit"}]'::jsonb
              )
            `;
            yield* sql`
              insert into automation_runs (id, organization_id, automation_id, version_id, contact_id, status)
              values (
                ${runId},
                ${ORG_ID},
                'aut_01h455vb4pex5vsknk084sn02q',
                'auv_01h455vb4pex5vsknk084sn02q',
                ${CONTACT_3},
                'running'
              )
            `;
            yield* sql`
              insert into automation_deliveries (organization_id, run_id, step_id, contact_id, email, provider_message_id, sent_at)
              values (${ORG_ID}, ${runId}, ${stepId}, ${CONTACT_3}, 'grace@example.com', 'auto-msg-1', ${sentAt})
            `;

            const autoRecorded = yield* Effect.gen(function* recordAutoBatch() {
              if (trackingEvents.recordBatch === undefined) {
                return [];
              }

              return yield* trackingEvents.recordBatch([
                {
                  kind: "open",
                  receivedAt: subTwoSeconds,
                  target: {
                    automationRunId: runId,
                    automationStepId: stepId,
                    contactId: CONTACT_3,
                    organizationId: ORG_ID,
                  },
                  userAgent: "Mozilla/5.0 Chrome/124",
                },
                {
                  kind: "open",
                  receivedAt: afterFiveSeconds,
                  target: {
                    automationRunId: runId,
                    automationStepId: stepId,
                    contactId: CONTACT_3,
                    organizationId: ORG_ID,
                  },
                  userAgent: "Mozilla/5.0 Chrome/124",
                },
                {
                  kind: "click",
                  receivedAt: afterFiveSeconds,
                  target: {
                    automationRunId: runId,
                    automationStepId: stepId,
                    contactId: CONTACT_3,
                    organizationId: ORG_ID,
                    url: "https://example.com/auto-link",
                  },
                },
              ]);
            }).pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

            assert.strictEqual(autoRecorded.length, 3);
            assert.deepStrictEqual(autoRecorded[0], {
              automationRunId: runId,
              automationStepId: stepId,
              contactId: CONTACT_3,
              deliveryId: null,
              kind: "open",
              likelyMachineOpen: true,
            });
            assert.deepStrictEqual(autoRecorded[1], {
              automationRunId: runId,
              automationStepId: stepId,
              contactId: CONTACT_3,
              deliveryId: null,
              kind: "open",
              likelyMachineOpen: false,
            });

            const [autoDelivery] = yield* sql<{
              readonly clicked_at: Date | null;
              readonly opened_at: Date | null;
            }>`
              select opened_at, clicked_at
              from automation_deliveries
              where organization_id = ${ORG_ID}
                and run_id = ${runId}
                and step_id = ${stepId}
            `;

            assert.isNotNull(autoDelivery?.opened_at);
            assert.isNotNull(autoDelivery?.clicked_at);

            const [contact3Engagement] = yield* sql<{
              readonly clicked_count: number;
              readonly opened_count: number;
            }>`
              select opened_count, clicked_count
              from contact_engagement
              where organization_id = ${ORG_ID}
                and contact_id = ${CONTACT_3}
            `;

            assert.strictEqual(contact3Engagement?.opened_count, 1);
            assert.strictEqual(contact3Engagement?.clicked_count, 2);
          }).pipe(Effect.provide(env));
        })
    );

    test.effect(
      "recordBatch avoids AB-BA deadlocks under concurrent overlapping open and click flushes",
      () =>
        Effect.gen(function* testConcurrentBatches() {
          const env = yield* setupTrackingDatabase;

          yield* Effect.gen(function* runConcurrentCheck() {
            const sql = yield* SqlClient.SqlClient;
            const trackingEvents = yield* TrackingEvents;

            const sentAt = new Date("2026-12-20T12:00:00.000Z");
            const receivedAt = DateTime.makeUnsafe("2026-12-20T12:00:10.000Z");
            const rounds = 10;

            for (let round = 0; round < rounds; round += 1) {
              yield* sql`
                update campaign_recipients
                set opened_at = null, clicked_at = null
                where organization_id = ${ORG_ID}
                  and campaign_id = ${CAMPAIGN_ID}
                  and contact_id in (${CONTACT_1}, ${CONTACT_2})
              `;

              const flushA = (
                trackingEvents.recordBatch?.([
                  {
                    kind: "open",
                    receivedAt,
                    target: {
                      campaignId: CAMPAIGN_ID,
                      contactId: CONTACT_2,
                      organizationId: ORG_ID,
                    },
                    userAgent: "Mozilla/5.0 Chrome/124",
                  },
                  {
                    kind: "click",
                    receivedAt,
                    target: {
                      campaignId: CAMPAIGN_ID,
                      contactId: CONTACT_1,
                      organizationId: ORG_ID,
                      url: `https://example.com/a/${round}`,
                    },
                  },
                ]) ?? Effect.succeed([])
              ).pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

              const flushB = (
                trackingEvents.recordBatch?.([
                  {
                    kind: "open",
                    receivedAt,
                    target: {
                      campaignId: CAMPAIGN_ID,
                      contactId: CONTACT_1,
                      organizationId: ORG_ID,
                    },
                    userAgent: "Mozilla/5.0 Chrome/124",
                  },
                  {
                    kind: "click",
                    receivedAt,
                    target: {
                      campaignId: CAMPAIGN_ID,
                      contactId: CONTACT_2,
                      organizationId: ORG_ID,
                      url: `https://example.com/b/${round}`,
                    },
                  },
                ]) ?? Effect.succeed([])
              ).pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

              yield* Effect.all([flushA, flushB], {
                concurrency: "unbounded",
              });
            }

            const report = yield* readReport(ORG_ID, CAMPAIGN_ID);

            assert.strictEqual(report.opened, rounds * 2);
            assert.strictEqual(report.clicked, rounds * 2);

            const runA = AutomationRunIdSchema.make(
              "aur_01h455vb4pex5vsknk084sn03a"
            );

            const runB = AutomationRunIdSchema.make(
              "aur_01h455vb4pex5vsknk084sn03b"
            );

            const stepId = StepIdSchema.make("step_send_1");

            yield* sql`
              insert into automations (id, organization_id, name, status, draft_definition)
              values (
                'aut_01h455vb4pex5vsknk084sn03a',
                ${ORG_ID},
                'Concurrent Auto',
                'draft',
                '{"entryStepId":"step_send_1","steps":[{"id":"step_send_1","kind":"exit"}],"trigger":{"excludeMachineOpens":false,"kind":"email_opened","reEntry":"once"}}'::jsonb
              )
            `;
            yield* sql`
              insert into automation_versions (id, organization_id, automation_id, version_number, trigger, entry_step_id, steps)
              values (
                'auv_01h455vb4pex5vsknk084sn03a',
                ${ORG_ID},
                'aut_01h455vb4pex5vsknk084sn03a',
                1,
                '{"excludeMachineOpens":false,"kind":"email_opened","reEntry":"once"}'::jsonb,
                ${stepId},
                '[{"id":"step_send_1","kind":"exit"}]'::jsonb
              )
            `;
            yield* sql`
              insert into automation_runs (id, organization_id, automation_id, version_id, contact_id, status)
              values
                (${runA}, ${ORG_ID}, 'aut_01h455vb4pex5vsknk084sn03a', 'auv_01h455vb4pex5vsknk084sn03a', ${CONTACT_1}, 'running'),
                (${runB}, ${ORG_ID}, 'aut_01h455vb4pex5vsknk084sn03a', 'auv_01h455vb4pex5vsknk084sn03a', ${CONTACT_2}, 'running')
            `;
            yield* sql`
              insert into automation_deliveries (organization_id, run_id, step_id, contact_id, email, provider_message_id, sent_at)
              values
                (${ORG_ID}, ${runA}, ${stepId}, ${CONTACT_1}, 'ada@example.com', 'auto-msg-a', ${sentAt}),
                (${ORG_ID}, ${runB}, ${stepId}, ${CONTACT_2}, 'linus@example.com', 'auto-msg-b', ${sentAt})
            `;

            const autoFlushA = (
              trackingEvents.recordBatch?.([
                {
                  kind: "open",
                  receivedAt,
                  target: {
                    automationRunId: runB,
                    automationStepId: stepId,
                    contactId: CONTACT_2,
                    organizationId: ORG_ID,
                  },
                  userAgent: "Mozilla/5.0 Chrome/124",
                },
                {
                  kind: "click",
                  receivedAt,
                  target: {
                    automationRunId: runA,
                    automationStepId: stepId,
                    contactId: CONTACT_1,
                    organizationId: ORG_ID,
                    url: "https://example.com/auto-a",
                  },
                },
              ]) ?? Effect.succeed([])
            ).pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

            const autoFlushB = (
              trackingEvents.recordBatch?.([
                {
                  kind: "open",
                  receivedAt,
                  target: {
                    automationRunId: runA,
                    automationStepId: stepId,
                    contactId: CONTACT_1,
                    organizationId: ORG_ID,
                  },
                  userAgent: "Mozilla/5.0 Chrome/124",
                },
                {
                  kind: "click",
                  receivedAt,
                  target: {
                    automationRunId: runB,
                    automationStepId: stepId,
                    contactId: CONTACT_2,
                    organizationId: ORG_ID,
                    url: "https://example.com/auto-b",
                  },
                },
              ]) ?? Effect.succeed([])
            ).pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

            yield* Effect.all([autoFlushA, autoFlushB], {
              concurrency: "unbounded",
            });

            const autoRows = yield* sql<{
              readonly clicked_at: Date | null;
              readonly opened_at: Date | null;
              readonly run_id: string;
            }>`
              select run_id, opened_at, clicked_at
              from automation_deliveries
              where organization_id = ${ORG_ID}
                and run_id in (${runA}, ${runB})
              order by run_id asc
            `;

            assert.strictEqual(autoRows.length, 2);
            assert.isNotNull(autoRows[0]?.opened_at);
            assert.isNotNull(autoRows[0]?.clicked_at);
            assert.isNotNull(autoRows[1]?.opened_at);
            assert.isNotNull(autoRows[1]?.clicked_at);
          }).pipe(Effect.provide(env));
        })
    );

    test.effect(
      "preserves human_opened_at and clicked_url_hashes on automation_deliveries after delivery_events are deleted",
      () =>
        Effect.gen(function* durableBranchFacts() {
          const env = yield* setupTrackingDatabase;

          yield* Effect.gen(function* runDurableFactsCheck() {
            const sql = yield* SqlClient.SqlClient;

            const runId = AutomationRunIdSchema.make(
              "aur_01h455vb4pex5vsknk084sn04a"
            );

            const stepId = StepIdSchema.make("step_durable_1");
            const clickedUrl = "https://example.com/durable-link";

            const sentAt = DateTime.toDateUtc(
              DateTime.makeUnsafe("2026-12-19T10:00:00Z")
            );

            yield* sql`
              insert into automations (id, organization_id, name, status, draft_definition)
              values (
                'aut_01h455vb4pex5vsknk084sn04a',
                ${ORG_ID},
                'Durable Facts Auto',
                'draft',
                '{"entryStepId":"step_durable_1","steps":[{"id":"step_durable_1","kind":"exit"}],"trigger":{"excludeMachineOpens":false,"kind":"email_opened","reEntry":"once"}}'::jsonb
              )
            `;
            yield* sql`
              insert into automation_versions (id, organization_id, automation_id, version_number, trigger, entry_step_id, steps)
              values (
                'auv_01h455vb4pex5vsknk084sn04a',
                ${ORG_ID},
                'aut_01h455vb4pex5vsknk084sn04a',
                1,
                '{"excludeMachineOpens":false,"kind":"email_opened","reEntry":"once"}'::jsonb,
                ${stepId},
                '[{"id":"step_durable_1","kind":"exit"}]'::jsonb
              )
            `;
            yield* sql`
              insert into automation_runs (id, organization_id, automation_id, version_id, contact_id, status)
              values (
                ${runId}, ${ORG_ID}, 'aut_01h455vb4pex5vsknk084sn04a', 'auv_01h455vb4pex5vsknk084sn04a', ${CONTACT_1}, 'running'
              )
            `;
            yield* sql`
              insert into automation_deliveries (organization_id, run_id, step_id, contact_id, email, provider_message_id, sent_at)
              values (
                ${ORG_ID}, ${runId}, ${stepId}, ${CONTACT_1}, 'ada@example.com', 'durable-msg-1', ${sentAt}
              )
            `;

            yield* recordVerifiedOpen(
              {
                automationRunId: runId,
                automationStepId: stepId,
                contactId: CONTACT_1,
                organizationId: ORG_ID,
              },
              {
                receivedAt: DateTime.makeUnsafe("2026-12-19T10:05:00Z"),
                userAgent: "Mozilla/5.0 Chrome/124",
              }
            );

            yield* recordVerifiedClick({
              automationRunId: runId,
              automationStepId: stepId,
              contactId: CONTACT_1,
              organizationId: ORG_ID,
              url: clickedUrl,
            });

            yield* sql`
              delete from delivery_events
              where organization_id = ${ORG_ID}
                and automation_run_id = ${runId}
            `;

            const [row] = yield* sql<{
              readonly clicked_url_hashes: readonly string[];
              readonly human_opened_at: Date | null;
            }>`
              select human_opened_at, clicked_url_hashes
              from automation_deliveries
              where organization_id = ${ORG_ID}
                and run_id = ${runId}
                and step_id = ${stepId}
            `;

            assert.isNotNull(row?.human_opened_at);
            assert.strictEqual(row?.clicked_url_hashes.length, 1);
          }).pipe(Effect.provide(env));
        })
    );
  }
);
