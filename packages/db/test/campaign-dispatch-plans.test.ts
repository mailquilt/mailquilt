import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import { asMemberOf, asSignedIn, Campaigns, Sessions } from "@repo/core";
import {
  ContactIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  SegmentIdSchema,
  SendFailed,
  UserIdSchema,
} from "@repo/domain";
import { EffectLogger } from "drizzle-orm/effect-core";
import * as PgDrizzle from "drizzle-orm/effect-postgres";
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

import { Database, DatabaseLive } from "../src/database.ts";
import { CampaignsLive } from "../src/repositories/campaigns.ts";
import { OrganizationsLive } from "../src/repositories/organizations.ts";
import { RateLimiterLive } from "../src/repositories/rate-limiter.ts";
import { migratedDatabase, PostgresLive, testCipherLayer } from "./postgres.ts";

const USER_ID = UserIdSchema.make("usr_01h455vb4pex5vsknk084sp001");
const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sp001");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sp001");
const SEGMENT_ID = SegmentIdSchema.make("seg_01h455vb4pex5vsknk084sp001");

const CONN_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sp001"
);

const FakeSessions = Layer.succeed(Sessions, {
  currentUser: Effect.succeed(
    Option.some({
      email: "owner@plan.example",
      id: USER_ID,
      ipAddress: Option.none(),
      signedInAt: DateTime.makeUnsafe("2026-04-01T12:00:00Z"),
    })
  ),
});

interface CapturedQuery {
  readonly params: readonly unknown[];
  readonly query: string;
}

const collectExplainText = (
  rows: readonly { readonly "QUERY PLAN": string }[]
) => rows.map((row) => row["QUERY PLAN"]).join("\n");

layer(PostgresLive, { timeout: "2 minutes" })(
  "Campaign dispatch plans, EPQ concurrency, and inline ISP totals",
  (test) => {
    test.effect(
      "keeps claimBatch and recordOutcomesBatch on index/PK lookups under force_generic_plan on unanalyzed tables, preserves EPQ under concurrent updates, works with prepare:false, and matches inline vs fallback campaign_isp_totals",
      () =>
        Effect.gen(function* verifyDispatchPlansAndIspTotals() {
          const url = yield* migratedDatabase;
          const pg = PgClient.layer({ url: Redacted.make(url) });
          const capturedQueries: CapturedQuery[] = [];

          const db = Layer.effect(Database, PgDrizzle.make()).pipe(
            Layer.provide(
              EffectLogger.layerFromDrizzle({
                logQuery: (query, params) => {
                  capturedQueries.push({ params, query });
                },
              })
            ),
            Layer.provide(pg)
          );

          const repos = Layer.mergeAll(
            pg,
            db,
            FakeSessions,
            RateLimiterLive.pipe(Layer.provide(db)),
            OrganizationsLive.pipe(
              Layer.provide(Layer.mergeAll(db, testCipherLayer)),
              Layer.provide(SecureRandom.layerWebCrypto)
            ),
            CampaignsLive.pipe(
              Layer.provide(db),
              Layer.provide(testCipherLayer),
              Layer.provide(SecureRandom.layerWebCrypto)
            )
          );

          yield* Effect.gen(function* seedOrg() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              insert into users (id, name, email, email_verified)
              values (${USER_ID}, 'Plan Owner', 'owner@plan.example', true)
            `;
            yield* sql`
              insert into organizations (id, name, postal_address)
              values (${ORG_ID}, 'Plan Org', '100 Plan Way')
            `;
            yield* sql`
              insert into members (id, organization_id, user_id, role)
              values ('mem_01h455vb4pex5vsknk084sp001', ${ORG_ID}, ${USER_ID}, 'owner')
            `;
          }).pipe(Effect.provide(pg));

          const draftId = yield* Effect.gen(function* runChecks() {
            const sql = yield* SqlClient.SqlClient;
            const campaigns = yield* Campaigns;
            const baseTime = DateTime.makeUnsafe("2026-04-01T12:00:00Z");

            yield* sql`
              insert into lists (id, organization_id, name)
              values (${LIST_ID}, ${ORG_ID}, 'Subscribers')
            `;
            yield* sql`
              insert into provider_connections (id, organization_id, name, provider, from_email, settings)
              values (
                ${CONN_ID},
                ${ORG_ID},
                'SMTP',
                'smtp',
                'news@plan.example',
                '{"host":"127.0.0.1","port":1025,"security":"none"}'::jsonb
              )
            `;
            yield* sql`
              insert into segments (id, organization_id, name, definition)
              values (
                ${SEGMENT_ID},
                ${ORG_ID},
                'German Locale',
                '{"match":"all","rules":[{"kind":"locale","operator":"equals","value":"de"}]}'::jsonb
              )
            `;

            yield* sql`
              insert into contacts (id, organization_id, email, locale)
              select
                'cnt_01h455vb4pex5vsknk0' || lpad(g::text, 7, '0'),
                ${ORG_ID},
                case
                  when g % 3 = 0 then 'u' || g || '@gmail.com'
                  when g % 3 = 1 then 'u' || g || '@outlook.com'
                  else 'u' || g || '@example.com'
                end,
                case when g <= 20 then 'de' else 'en' end
              from generate_series(1, 1000) as g
            `;
            yield* sql`
              insert into subscriptions (id, organization_id, list_id, contact_id, status)
              select
                'sub_01h455vb4pex5vsknk0' || lpad(g::text, 7, '0'),
                ${ORG_ID},
                ${LIST_ID},
                'cnt_01h455vb4pex5vsknk0' || lpad(g::text, 7, '0'),
                'subscribed'
              from generate_series(1, 1000) as g
            `;

            const draft = yield* campaigns.create({
              excludedListIds: [],
              excludedSegmentIds: [],
              format: "html",
              from: { email: "news@plan.example", name: "Plan" },
              html: "<p>Hello</p>",
              listIds: [LIST_ID],
              providerConnectionId: CONN_ID,
              segmentIds: [],
              subject: "Plan test",
              trackClicks: false,
              trackOpens: false,
            });

            yield* campaigns.startSending(
              draft.id,
              100,
              {
                fromEmail: "news@plan.example",
                trackClicks: false,
                trackOpens: false,
              },
              () => Effect.void
            );

            const contactInlineGmail = ContactIdSchema.make(
              "cnt_01h455vb4pex5vsknk00000003"
            );

            const contactInlineDeleted = ContactIdSchema.make(
              "cnt_01h455vb4pex5vsknk00000006"
            );

            const contactInlineOutlookBounce = ContactIdSchema.make(
              "cnt_01h455vb4pex5vsknk00000004"
            );

            const contactInlineSoftBounce = ContactIdSchema.make(
              "cnt_01h455vb4pex5vsknk00000007"
            );

            const contactFallbackGmail = ContactIdSchema.make(
              "cnt_01h455vb4pex5vsknk00000009"
            );

            const contactUnsubscribed = ContactIdSchema.make(
              "cnt_01h455vb4pex5vsknk00000010"
            );

            yield* sql`
              update subscriptions
              set status = 'unsubscribed'
              where organization_id = ${ORG_ID}
                and contact_id = ${contactUnsubscribed}
            `;

            capturedQueries.length = 0;

            const claims = yield* sql.withTransaction(
              Effect.gen(function* claimUnderGenericPlan() {
                yield* sql.unsafe(
                  "SET LOCAL plan_cache_mode = force_generic_plan"
                );

                return yield* campaigns.claimBatch(
                  draft.id,
                  [
                    contactInlineGmail,
                    contactInlineDeleted,
                    contactInlineOutlookBounce,
                    contactInlineSoftBounce,
                    contactFallbackGmail,
                    contactUnsubscribed,
                  ],
                  baseTime
                );
              })
            );

            assert.strictEqual(claims.get(contactInlineGmail), "consents");
            assert.strictEqual(claims.get(contactInlineDeleted), "consents");
            assert.strictEqual(
              claims.get(contactInlineOutlookBounce),
              "consents"
            );
            assert.strictEqual(claims.get(contactInlineSoftBounce), "consents");
            assert.strictEqual(claims.get(contactFallbackGmail), "consents");
            assert.strictEqual(claims.get(contactUnsubscribed), "left");

            const claimQuery = capturedQueries.find((entry) =>
              entry.query.includes("lock_order as (")
            );

            if (claimQuery === undefined) {
              throw new Error("Expected claimBatch query to be captured");
            }

            const claimPlanText = yield* sql.withTransaction(
              Effect.gen(function* inspectClaimPlan() {
                yield* sql.unsafe(
                  "SET LOCAL plan_cache_mode = force_generic_plan"
                );

                // SAFETY: Drizzle's query logger passes the exact driver parameter array bound to `@effect/sql-pg`.
                const rows = yield* sql.unsafe<{
                  readonly "QUERY PLAN": string;
                }>(
                  `EXPLAIN (ANALYZE, BUFFERS) ${claimQuery.query}`,
                  claimQuery.params as readonly never[]
                );

                return collectExplainText(rows);
              })
            );

            assert.include(claimPlanText, "campaign_recipients_pkey");
            assert.notInclude(
              claimPlanText,
              "campaign_recipients_org_campaign_batch_active_idx"
            );
            assert.include(claimPlanText, "contacts_pkey");
            assert.notInclude(claimPlanText, "contacts_org_created_at_idx");
            assert.include(
              claimPlanText,
              "subscriptions_organization_id_contact_id_idx"
            );
            assert.notInclude(
              claimPlanText,
              "subscriptions_org_list_created_at_idx"
            );

            yield* sql`
              update campaign_recipients
              set email = null
              where organization_id = ${ORG_ID}
                and campaign_id = ${draft.id}
                and contact_id = ${contactInlineDeleted}
            `;

            capturedQueries.length = 0;

            const inlineResult = yield* sql.withTransaction(
              Effect.gen(function* recordInlineUnderGenericPlan() {
                yield* sql.unsafe(
                  "SET LOCAL plan_cache_mode = force_generic_plan"
                );

                return yield* campaigns.recordOutcomesBatch(draft.id, [
                  {
                    contactId: contactInlineGmail,
                    mailboxProvider: "gmail",
                    sent: { messageId: "msg-gmail-inline" },
                  },
                  {
                    contactId: contactInlineDeleted,
                    mailboxProvider: "gmail",
                    sent: { messageId: "msg-deleted-inline" },
                  },
                  {
                    contactId: contactInlineOutlookBounce,
                    failed: new SendFailed({
                      detail: "550 5.7.515",
                      reason: "rejected",
                    }),
                    mailboxProvider: "outlook",
                    syncBounce: "hard-bounce",
                  },
                  {
                    contactId: contactInlineSoftBounce,
                    failed: new SendFailed({
                      detail: "452 4.2.2 Mailbox full",
                      reason: "rejected",
                    }),
                    mailboxProvider: "outlook",
                    syncBounce: "soft-bounce",
                  },
                ]);
              })
            );

            assert.strictEqual(inlineResult.recordedSent, 2);
            assert.isTrue(Option.isNone(inlineResult.autoPaused));

            const recordQuery = capturedQueries.find((entry) =>
              entry.query.includes("isp_deltas as (")
            );

            if (recordQuery === undefined) {
              throw new Error(
                "Expected recordOutcomesBatch query to be captured"
              );
            }

            const recordPlanText = yield* sql.withTransaction(
              Effect.gen(function* inspectRecordPlan() {
                yield* sql.unsafe(
                  "SET LOCAL plan_cache_mode = force_generic_plan"
                );

                // SAFETY: Drizzle's query logger passes the exact driver parameter array bound to `@effect/sql-pg`.
                const rows = yield* sql.unsafe<{
                  readonly "QUERY PLAN": string;
                }>(
                  `EXPLAIN (ANALYZE, BUFFERS) ${recordQuery.query}`,
                  recordQuery.params as readonly never[]
                );

                return collectExplainText(rows);
              })
            );

            assert.include(recordPlanText, "campaign_recipients_pkey");
            assert.notInclude(
              recordPlanText,
              "campaign_recipients_org_campaign_batch_active_idx"
            );
            assert.include(recordPlanText, "contacts_pkey");
            assert.notInclude(recordPlanText, "contacts_org_created_at_idx");

            const fallbackResult = yield* campaigns.recordOutcomesBatch(
              draft.id,
              [
                {
                  contactId: contactFallbackGmail,
                  sent: { messageId: "msg-gmail-fallback" },
                },
              ]
            );

            assert.strictEqual(fallbackResult.recordedSent, 1);

            const ispRows = yield* sql<{
              readonly bounced: number;
              readonly hard_bounced: number;
              readonly mailbox_provider: string;
              readonly sent: number;
              readonly soft_bounced: number;
              readonly sync_bounced: number;
            }>`
              select mailbox_provider, sent, bounced, hard_bounced, soft_bounced, sync_bounced
              from campaign_isp_totals
              where organization_id = ${ORG_ID}
                and campaign_id = ${draft.id}
              order by mailbox_provider asc
            `;

            assert.deepStrictEqual(ispRows, [
              {
                bounced: 0,
                hard_bounced: 0,
                mailbox_provider: "gmail",
                sent: 2,
                soft_bounced: 0,
                sync_bounced: 0,
              },
              {
                bounced: 0,
                hard_bounced: 0,
                mailbox_provider: "other",
                sent: 1,
                soft_bounced: 0,
                sync_bounced: 0,
              },
              {
                bounced: 2,
                hard_bounced: 1,
                mailbox_provider: "outlook",
                sent: 0,
                soft_bounced: 1,
                sync_bounced: 2,
              },
            ]);

            const epqContact = ContactIdSchema.make(
              "cnt_01h455vb4pex5vsknk00000012"
            );

            const rowLocked = yield* Deferred.make<boolean>();
            const releaseLock = yield* Deferred.make<boolean>();

            const updaterFiber = yield* sql
              .withTransaction(
                Effect.gen(function* updateRecipientConcurrently() {
                  yield* sql`
                    update campaign_recipients
                    set email = null
                    where organization_id = ${ORG_ID}
                      and campaign_id = ${draft.id}
                      and contact_id = ${epqContact}
                  `;
                  yield* Deferred.succeed(rowLocked, true);
                  yield* Deferred.await(releaseLock);
                })
              )
              .pipe(Effect.forkChild);

            yield* Deferred.await(rowLocked);

            const claimFiber = yield* campaigns
              .claimBatch(draft.id, [epqContact], baseTime)
              .pipe(Effect.forkChild);

            yield* Effect.yieldNow;
            yield* Deferred.succeed(releaseLock, true);
            yield* Fiber.join(updaterFiber);

            const epqClaims = yield* Fiber.join(claimFiber);

            assert.strictEqual(epqClaims.get(epqContact), "consents");

            const hybridDraft = yield* campaigns.create({
              excludedListIds: [],
              excludedSegmentIds: [],
              format: "html",
              from: { email: "news@plan.example", name: "Plan" },
              html: "<p>Hybrid</p>",
              listIds: [LIST_ID],
              providerConnectionId: CONN_ID,
              segmentIds: [SEGMENT_ID],
              subject: "Hybrid plan test",
              trackClicks: false,
              trackOpens: false,
            });

            yield* campaigns.startSending(
              hybridDraft.id,
              100,
              {
                fromEmail: "news@plan.example",
                trackClicks: false,
                trackOpens: false,
              },
              () => Effect.void
            );

            const hybridContact = ContactIdSchema.make(
              "cnt_01h455vb4pex5vsknk00000005"
            );

            const hybridLeftContact = ContactIdSchema.make(
              "cnt_01h455vb4pex5vsknk00000011"
            );

            yield* sql`
              update subscriptions
              set status = 'unsubscribed'
              where organization_id = ${ORG_ID}
                and contact_id = ${hybridLeftContact}
            `;

            const hybridClaims = yield* campaigns.claimBatch(
              hybridDraft.id,
              [hybridContact, hybridLeftContact],
              baseTime
            );

            assert.strictEqual(hybridClaims.get(hybridContact), "consents");
            assert.strictEqual(hybridClaims.get(hybridLeftContact), "left");

            return draft.id;
          }).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(repos)
          );

          const pgNoPrepare = PgClient.layer({
            prepare: false,
            url: Redacted.make(url),
          });

          const dbNoPrepare = DatabaseLive.pipe(Layer.provide(pgNoPrepare));

          const reposNoPrepare = Layer.mergeAll(
            pgNoPrepare,
            dbNoPrepare,
            FakeSessions,
            RateLimiterLive.pipe(Layer.provide(dbNoPrepare)),
            OrganizationsLive.pipe(
              Layer.provide(Layer.mergeAll(dbNoPrepare, testCipherLayer)),
              Layer.provide(SecureRandom.layerWebCrypto)
            ),
            CampaignsLive.pipe(
              Layer.provide(dbNoPrepare),
              Layer.provide(testCipherLayer),
              Layer.provide(SecureRandom.layerWebCrypto)
            )
          );

          yield* Effect.gen(function* verifyPrepareFalse() {
            const campaigns = yield* Campaigns;

            const contactPrepareFalse = ContactIdSchema.make(
              "cnt_01h455vb4pex5vsknk00000015"
            );

            const claims = yield* campaigns.claimBatch(
              draftId,
              [contactPrepareFalse],
              DateTime.makeUnsafe("2026-04-01T12:00:00Z")
            );

            assert.strictEqual(claims.get(contactPrepareFalse), "consents");

            const recorded = yield* campaigns.recordOutcomesBatch(draftId, [
              {
                contactId: contactPrepareFalse,
                mailboxProvider: "gmail",
                sent: { messageId: "msg-prepare-false" },
              },
            ]);

            assert.strictEqual(recorded.recordedSent, 1);
          }).pipe(
            asMemberOf(ORG_ID, "owner"),
            asSignedIn(),
            Effect.provide(reposNoPrepare)
          );
        })
    );
  }
);
