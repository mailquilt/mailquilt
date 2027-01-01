import { assert, layer } from "@effect/vitest";
import {
  asMemberOf,
  asSignedIn,
  Campaigns,
  CampaignSnapshotConfig,
  Sessions,
} from "@repo/core";
import {
  CampaignIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  UserIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";

import { DatabaseLive } from "../src/database.ts";
import { CampaignsLive } from "../src/repositories/campaigns.ts";
import { OrganizationsLive } from "../src/repositories/organizations.ts";
import { RateLimiterLive } from "../src/repositories/rate-limiter.ts";
import { migratedPgLayer, PostgresLive, testCipherLayer } from "./postgres.ts";

const OWNER_ID = UserIdSchema.make("usr_01h455vb4pex5vsknk084ab01a");
const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084ab01a");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084ab01a");
const PRUNE_CMP_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084ab01a");
const CHUNK_CMP_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084ab02a");
const WARMUP_CMP_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084wm01a");
const NOW = DateTime.makeUnsafe("2026-12-29T12:00:00Z");

const TestLive = Layer.mergeAll(
  CampaignsLive,
  OrganizationsLive,
  RateLimiterLive,
  DatabaseLive,
  Layer.succeed(Sessions, {
    currentUser: Effect.succeed(
      Option.some({
        email: "owner@ab.example",
        id: OWNER_ID,
        ipAddress: Option.none(),
        signedInAt: NOW,
      })
    ),
  })
).pipe(
  Layer.provide(DatabaseLive),
  Layer.provide(testCipherLayer),
  Layer.provide(SecureRandom.layerWebCrypto),
  Layer.provideMerge(migratedPgLayer),
  Layer.provide(PostgresLive)
);

const AB_TEST_JSON = JSON.stringify({
  axis: "subject_preheader",
  evaluationWindowHours: 4,
  samplePercent: 20,
  variants: [
    { id: "A", preheader: null, subject: "Subject A" },
    { id: "B", preheader: null, subject: "Subject B" },
  ],
  winningMetric: "verified_human_ctr",
});

layer(TestLive, { timeout: "2 minutes" })(
  "campaign A/B retention, pruning markers, chunked snapshots, and stale pause guards",
  (test) => {
    test.effect(
      "stamps recipients_pruning_started_at before chunk deletion, prefers ab_summary_json mid-prune without overwriting, and drops redundant leading-prefix indexes",
      () =>
        Effect.gen(function* verifyRetentionAndIndexes() {
          const pg = yield* SqlClient.SqlClient;
          const campaignsRepo = yield* Campaigns;

          yield* pg`
            insert into users (id, name, email)
            values (${OWNER_ID}, 'AB Owner', 'owner@ab.example')
            on conflict (id) do nothing
          `;
          yield* pg`
            insert into organizations (id, name, postal_address)
            values (${ORG_ID}, 'AB Retention Org', '123 Main St')
            on conflict (id) do nothing
          `;
          yield* pg`
            insert into members (id, organization_id, user_id, role)
            values (${`mem_${ORG_ID}`}, ${ORG_ID}, ${OWNER_ID}, 'owner')
            on conflict (organization_id, user_id) do nothing
          `;

          yield* pg`
            insert into campaigns (
              id, organization_id, subject, from_email, html, status,
              ab_test_json, ab_test_count, ab_holdout_count,
              ab_winner_variant_id, ab_winner_selected_by, ab_winner_selected_at,
              recipients_total, recipients_sent, recipients_failed,
              sent_at, created_at, updated_at
            )
            values (
              ${PRUNE_CMP_ID}, ${ORG_ID}, 'Subject A', 'from@ab.example', '<p>hi</p>', 'sent',
              ${AB_TEST_JSON}::jsonb, 2, 2,
              'A', 'auto', '2025-05-01T00:00:00Z'::timestamptz,
              4, 4, 0,
              '2025-05-01T00:00:00Z'::timestamptz,
              '2025-05-01T00:00:00Z'::timestamptz,
              '2025-05-01T00:00:00Z'::timestamptz
            )
          `;
          yield* pg`
            insert into campaign_totals (organization_id, campaign_id, sent)
            values (${ORG_ID}, ${PRUNE_CMP_ID}, 4)
          `;
          yield* pg`
            insert into campaign_recipients (
              organization_id, campaign_id, contact_id, email, batch, status, ab_phase, ab_variant_id
            )
            values
              (${ORG_ID}, ${PRUNE_CMP_ID}, 'cnt_ab_1', 'a1@ab.example', 0, 'sent', 'test', 'A'),
              (${ORG_ID}, ${PRUNE_CMP_ID}, 'cnt_ab_2', 'b1@ab.example', 0, 'sent', 'test', 'B'),
              (${ORG_ID}, ${PRUNE_CMP_ID}, 'cnt_ab_3', 'h1@ab.example', 1, 'sent', 'holdout', null),
              (${ORG_ID}, ${PRUNE_CMP_ID}, 'cnt_ab_4', 'h2@ab.example', 1, 'sent', 'holdout', null)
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

          const [afterFirst] = yield* pg<{
            readonly pruned: boolean;
            readonly pruningStarted: boolean;
            readonly summary: string;
          }>`
            select
              recipients_pruned_at is not null as pruned,
              recipients_pruning_started_at is not null as "pruningStarted",
              ab_summary_json::text as summary
            from campaigns
            where id = ${PRUNE_CMP_ID}
          `;

          assert.isFalse(afterFirst?.pruned ?? true);
          assert.isTrue(afterFirst?.pruningStarted ?? false);

          const midReport = yield* campaignsRepo
            .report(PRUNE_CMP_ID)
            .pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

          assert.strictEqual(midReport.abTest?.variants[0]?.sent, 1);
          assert.strictEqual(midReport.abTest?.variants[1]?.sent, 1);
          assert.strictEqual(midReport.abTest?.holdout.sent, 2);

          yield* campaignsRepo.pruneExpiredRecipients(cutoff, {
            chunkSize: 1,
            maxChunks: 1,
          });

          const [afterSecond] = yield* pg<{ readonly summary: string }>`
            select ab_summary_json::text as summary
            from campaigns
            where id = ${PRUNE_CMP_ID}
          `;

          assert.strictEqual(afterSecond?.summary, afterFirst?.summary);

          const redundantIndexes = yield* pg<{ readonly indexname: string }>`
            select indexname
            from pg_indexes
            where schemaname = 'public'
              and indexname in (
                'incoming_webhook_deduplications_webhook_idx',
                'incoming_webhooks_organization_id_idx',
                'automation_versions_organization_id_automation_id_idx',
                'outbound_webhooks_organization_id_idx'
              )
          `;

          assert.deepStrictEqual(redundantIndexes, []);
        })
    );

    test.effect(
      "streams chunked A/B snapshots with non-overlapping test and holdout batches and keeps stale evaluateAbTest/advanceWarmupDay no-op when pauseInsteadOfDispatch is true",
      () =>
        Effect.gen(function* verifyChunkedAbAndStalePauseGuards() {
          const pg = yield* SqlClient.SqlClient;

          yield* pg`
            insert into lists (id, organization_id, name)
            values (${LIST_ID}, ${ORG_ID}, 'AB Audience')
            on conflict (id) do nothing
          `;
          yield* pg`
            insert into contacts (id, organization_id, email)
            select
              'cnt_chunk_' || lpad(g::text, 4, '0'),
              ${ORG_ID},
              'chunk_' || g::text || '@ab.example'
            from generate_series(1, 50) as g
          `;
          yield* pg`
            insert into subscriptions (id, organization_id, contact_id, list_id, status, consent_source, consented_at)
            select
              'sub_chunk_' || lpad(g::text, 4, '0'),
              ${ORG_ID},
              'cnt_chunk_' || lpad(g::text, 4, '0'),
              ${LIST_ID},
              'subscribed',
              'member',
              now()
            from generate_series(1, 50) as g
          `;
          yield* pg`
            insert into campaigns (
              id, organization_id, subject, from_email, html, status,
              ab_test_json, track_clicks, recipients_total, recipients_sent, recipients_failed
            )
            values (
              ${CHUNK_CMP_ID}, ${ORG_ID}, 'Subject A', 'sender@ab.example', '<p>Hi</p>', 'preparing',
              ${AB_TEST_JSON}::jsonb, true, 0, 0, 0
            )
          `;
          yield* pg`
            insert into campaign_lists (organization_id, campaign_id, list_id, excluded)
            values (${ORG_ID}, ${CHUNK_CMP_ID}, ${LIST_ID}, false)
          `;

          const initialBatches: number[] = [];

          const chunkSnapshots: {
            readonly actualTestCount: number;
            readonly storedTestCount: number;
          }[] = [];

          let continueCount = 0;

          yield* Effect.gen(function* drivePrepareChunks() {
            const campaigns = yield* Campaigns;
            const state = { continued: true };

            const runOneChunk = Effect.gen(function* executeChunk() {
              state.continued = false;

              const done = yield* campaigns.prepareSnapshotChunk(
                CHUNK_CMP_ID,
                4,
                Effect.sync(() => {
                  state.continued = true;
                  continueCount += 1;
                }),
                (batches) =>
                  Effect.sync(() => {
                    initialBatches.push(...batches);
                  }),
                10
              );

              if (Option.isNone(done)) {
                const [progress] = yield* pg<{
                  readonly actual_test_count: number;
                  readonly stored_test_count: number;
                }>`
                  select
                    c.ab_test_count::int as stored_test_count,
                    (
                      select count(*)::int
                      from campaign_recipients as cr
                      where cr.organization_id = c.organization_id
                        and cr.campaign_id = c.id
                        and cr.ab_phase = 'test'
                    ) as actual_test_count
                  from campaigns as c
                  where c.id = ${CHUNK_CMP_ID}
                `;

                chunkSnapshots.push({
                  actualTestCount: progress?.actual_test_count ?? -1,
                  storedTestCount: progress?.stored_test_count ?? -1,
                });
              }

              if (Option.isSome(done)) {
                state.continued = false;
              }
            });

            yield* Effect.whileLoop({
              body: () => runOneChunk,
              step: () => null,
              while: () => state.continued,
            });
          }).pipe(
            Effect.provideService(CampaignSnapshotConfig, { chunkSize: 15 }),
            asMemberOf(ORG_ID, "owner"),
            asSignedIn()
          );

          assert.isAbove(continueCount, 0);
          assert.isAbove(initialBatches.length, 0);
          assert.isAbove(chunkSnapshots.length, 0);

          for (const snapshot of chunkSnapshots) {
            assert.strictEqual(
              snapshot.storedTestCount,
              snapshot.actualTestCount
            );
          }

          assert.isTrue(chunkSnapshots.some((s) => s.storedTestCount > 0));

          const [stats] = yield* pg<{
            readonly a_count: number;
            readonly b_count: number;
            readonly final_ab_test_count: number;
            readonly holdout_count: number;
            readonly invalid_pairs: number;
            readonly max_test_batch: number;
            readonly min_holdout_batch: number;
          }>`
            select
              count(*) filter (where ab_phase = 'test' and ab_variant_id = 'A')::int as a_count,
              count(*) filter (where ab_phase = 'test' and ab_variant_id = 'B')::int as b_count,
              count(*) filter (where ab_phase = 'holdout')::int as holdout_count,
              count(*) filter (
                where not (
                  (ab_phase = 'test' and ab_variant_id is not null) or
                  (ab_phase = 'holdout' and ab_variant_id is null)
                )
              )::int as invalid_pairs,
              max(batch) filter (where ab_phase = 'test')::int as max_test_batch,
              min(batch) filter (where ab_phase = 'holdout')::int as min_holdout_batch,
              (
                select ab_test_count::int
                from campaigns
                where id = ${CHUNK_CMP_ID}
              ) as final_ab_test_count
            from campaign_recipients
            where organization_id = ${ORG_ID}
              and campaign_id = ${CHUNK_CMP_ID}
          `;

          assert.strictEqual(stats?.a_count, 5);
          assert.strictEqual(stats?.b_count, 5);
          assert.strictEqual(stats?.holdout_count, 40);
          assert.strictEqual(stats?.final_ab_test_count, 10);
          assert.strictEqual(stats?.invalid_pairs, 0);
          assert.isBelow(
            stats?.max_test_batch ?? Number.POSITIVE_INFINITY,
            stats?.min_holdout_batch ?? Number.NEGATIVE_INFINITY
          );

          const staleEvalAt = DateTime.makeUnsafe("2026-12-25T13:00:00.000Z");

          yield* pg`
            update campaigns
            set
              ab_winner_variant_id = 'A',
              ab_winner_selected_by = 'manual',
              ab_winner_selected_at = now(),
              ab_evaluate_at = null
            where id = ${CHUNK_CMP_ID}
          `;

          yield* Effect.gen(function* callStaleEval() {
            const campaigns = yield* Campaigns;

            if (campaigns.evaluateAbTest !== undefined) {
              yield* campaigns.evaluateAbTest(
                CHUNK_CMP_ID,
                staleEvalAt,
                () => Effect.void,
                undefined,
                true
              );
            }
          }).pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

          const [afterStaleAb] = yield* pg<{ readonly status: string }>`
            select status from campaigns where id = ${CHUNK_CMP_ID}
          `;

          assert.strictEqual(afterStaleAb?.status, "sending");

          yield* pg`
            insert into campaigns (
              id, organization_id, subject, from_email, html, status,
              warmup_ramp_json, warmup_day, warmup_next_slice_at,
              recipients_total, recipients_sent, recipients_failed
            )
            values (
              ${WARMUP_CMP_ID}, ${ORG_ID}, 'Warmup', 'sender@ab.example', '<p>Hi</p>', 'sending',
              '{"dailyLimits":[100,250],"intervalHours":24,"preset":"standard"}'::jsonb,
              2,
              '2026-12-26T13:00:00.000Z'::timestamptz,
              100, 10, 0
            )
          `;

          yield* Effect.gen(function* callStaleWarmup() {
            const campaigns = yield* Campaigns;

            yield* campaigns.advanceWarmupDay(
              WARMUP_CMP_ID,
              1,
              staleEvalAt,
              () => Effect.void,
              undefined,
              true
            );
          }).pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

          const [afterStaleWarmup] = yield* pg<{ readonly status: string }>`
            select status from campaigns where id = ${WARMUP_CMP_ID}
          `;

          assert.strictEqual(afterStaleWarmup?.status, "sending");
        })
    );
  }
);
