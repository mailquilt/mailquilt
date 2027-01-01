import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import {
  asMemberOf,
  asSignedIn,
  credentialCipherLayer,
  IncomingWebhooks,
  Integrations,
  Sessions,
} from "@repo/core";
import {
  EMPTY_INCOMING_WEBHOOK_MAPPING,
  OrganizationIdSchema,
  UserIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option, Redacted } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";

import { DatabaseLive } from "../src/database.ts";
import { IncomingWebhooksLive } from "../src/repositories/incoming-webhooks.ts";
import { IntegrationsLive } from "../src/repositories/integrations.ts";
import { OrganizationsLive } from "../src/repositories/organizations.ts";
import { RateLimiterLive } from "../src/repositories/rate-limiter.ts";
import { migratedDatabase, PostgresLive } from "./postgres.ts";

const OWNER_ID = UserIdSchema.make("usr_wh_owner");
const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const TEST_KEYS = Redacted.make(
  "1:BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc="
);

const setupDatabase = Effect.gen(function* setupWebhookDb() {
  const url = yield* migratedDatabase;
  const pg = PgClient.layer({ url: Redacted.make(url) });
  const database = DatabaseLive.pipe(Layer.provideMerge(pg));
  const cipher = credentialCipherLayer(TEST_KEYS);

  yield* Effect.gen(function* seedOrg() {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`
      insert into users (id, name, email)
      values (${OWNER_ID}, 'Webhook Admin', 'admin@example.com')
    `;
    yield* sql`
      insert into organizations (id, name)
      values (${ORG_ID}, 'Webhook Org')
    `;
    yield* sql`
      insert into members (id, organization_id, user_id, role)
      values ('mem_wh_1', ${ORG_ID}, ${OWNER_ID}, 'admin')
    `;
  }).pipe(Effect.provide(pg));

  const sessions = Layer.succeed(Sessions, {
    currentUser: Effect.succeed(
      Option.some({
        email: "admin@example.com",
        id: OWNER_ID,
        ipAddress: Option.none(),
        signedInAt: DateTime.makeUnsafe("2026-12-19T10:00:00Z"),
      })
    ),
  });

  const repos = Layer.mergeAll(
    pg,
    sessions,
    IncomingWebhooksLive.pipe(
      Layer.provide(database),
      Layer.provide(cipher),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    IntegrationsLive.pipe(
      Layer.provide(database),
      Layer.provide(cipher),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    OrganizationsLive.pipe(
      Layer.provide(Layer.mergeAll(database, cipher)),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    RateLimiterLive.pipe(Layer.provide(database))
  );

  return { pg, repos };
});

layer(PostgresLive, { timeout: "2 minutes" })(
  "IncomingWebhooksLive sample cap, TTL pruning, and sealed secrets",
  (test) => {
    test.effect(
      "enforces a rolling max of 5 captured samples per webhook and prunes expired samples older than 24h",
      () =>
        Effect.gen(function* verifySampleCapAndPruning() {
          const { pg, repos } = yield* setupDatabase;

          const webhook = yield* Effect.gen(function* createAndRecordSamples() {
            const webhooks = yield* IncomingWebhooks;

            const created = yield* webhooks.create({
              authHeader: null,
              authMode: "hmac-typeform",
              captureMode: true,
              enabled: false,
              mapping: EMPTY_INCOMING_WEBHOOK_MAPPING,
              name: "Typeform Lead",
              secret: Redacted.make("tf_secret_123"),
            });

            for (let index = 1; index <= 7; index += 1) {
              yield* webhooks.recordSample({
                headersScrubbed: { "content-type": "application/json" },
                payload: { seq: index },
                sizeBytes: 12,
                updateLastReceived: true,
                webhookId: created.id,
              });
            }

            const samples = yield* webhooks.listSamples(created.id);
            assert.strictEqual(samples.length, 5);
            assert.deepStrictEqual(
              samples.map((sample) => sample.payload),
              [{ seq: 7 }, { seq: 6 }, { seq: 5 }, { seq: 4 }, { seq: 3 }]
            );

            return created;
          }).pipe(
            asMemberOf(ORG_ID, "admin"),
            asSignedIn(),
            Effect.provide(repos)
          );

          yield* Effect.gen(function* expireTwoSamples() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              update incoming_webhook_samples
              set expires_at = now() - interval '1 hour'
              where webhook_id = ${webhook.id}
                and (payload->>'seq')::int <= 4
            `;
          }).pipe(Effect.provide(pg));

          const pruned = yield* Effect.gen(function* runPrune() {
            const webhooks = yield* IncomingWebhooks;

            return yield* webhooks.pruneExpiredSamples(DateTime.nowUnsafe());
          }).pipe(Effect.provide(repos));

          assert.strictEqual(pruned, 2);

          const remaining = yield* Effect.gen(function* readRemaining() {
            const webhooks = yield* IncomingWebhooks;

            return yield* webhooks.listSamples(webhook.id);
          }).pipe(
            asMemberOf(ORG_ID, "admin"),
            asSignedIn(),
            Effect.provide(repos)
          );

          assert.strictEqual(remaining.length, 3);
          assert.deepStrictEqual(
            remaining.map((sample) => sample.payload),
            [{ seq: 7 }, { seq: 6 }, { seq: 5 }]
          );
        })
    );

    test.effect(
      "binds sealed secrets to their Organization and row ID (ADR 0009)",
      () =>
        Effect.gen(function* verifyRowBoundSecret() {
          const { pg, repos } = yield* setupDatabase;

          const webhooksPair = yield* Effect.gen(function* createTwo() {
            const webhooks = yield* IncomingWebhooks;

            const first = yield* webhooks.create({
              authHeader: null,
              authMode: "shared-secret",
              captureMode: true,
              enabled: false,
              mapping: EMPTY_INCOMING_WEBHOOK_MAPPING,
              name: "Hook A",
              secret: Redacted.make("secret-alpha"),
            });

            const second = yield* webhooks.create({
              authHeader: null,
              authMode: "shared-secret",
              captureMode: true,
              enabled: false,
              mapping: EMPTY_INCOMING_WEBHOOK_MAPPING,
              name: "Hook B",
              secret: Redacted.make("secret-beta"),
            });

            return { first, second };
          }).pipe(
            asMemberOf(ORG_ID, "admin"),
            asSignedIn(),
            Effect.provide(repos)
          );

          yield* Effect.gen(function* copyCiphertextAcrossRows() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              update incoming_webhooks
              set secret_sealed = (
                select secret_sealed from incoming_webhooks where id = ${webhooksPair.first.id}
              )
              where id = ${webhooksPair.second.id}
            `;
          }).pipe(Effect.provide(pg));

          const loaded = yield* Effect.gen(function* loadCopiedRow() {
            const webhooks = yield* IncomingWebhooks;

            return yield* webhooks.loadForIngestion(webhooksPair.second.id);
          }).pipe(
            asMemberOf(ORG_ID, "admin"),
            asSignedIn(),
            Effect.provide(repos)
          );

          assert.isTrue(Option.isNone(loaded));
        })
    );

    test.effect(
      "throttles last_received_at updates to 60s, records delivery inside applyMapping, and prunes overflow deliveries in maintenance",
      () =>
        Effect.gen(function* verifyThrottleAndDeliveryPruning() {
          const { pg, repos } = yield* setupDatabase;

          const webhook = yield* Effect.gen(function* createMappedHook() {
            const webhooks = yield* IncomingWebhooks;

            return yield* webhooks.create({
              authHeader: null,
              authMode: "shared-secret",
              captureMode: false,
              enabled: true,
              mapping: {
                ...EMPTY_INCOMING_WEBHOOK_MAPPING,
                emailPath: "email",
              },
              name: "Throttled Hook",
              secret: Redacted.make("secret-throttle"),
            });
          }).pipe(
            asMemberOf(ORG_ID, "admin"),
            asSignedIn(),
            Effect.provide(repos)
          );

          const firstTimestamp = yield* Effect.gen(function* firstDelivery() {
            const webhooks = yield* IncomingWebhooks;

            yield* webhooks.applyMapping({
              customFields: {},
              delivery: {
                detail: "Mapped payload applied to contact.",
                httpStatus: 200,
                outcome: "processed",
              },
              dynamicTagName: null,
              email: "first@example.com",
              event: null,
              listId: null,
              onPending: () => Effect.void,
              tagIds: [],
              webhookId: webhook.id,
            });

            const afterFirst = yield* webhooks.get(webhook.id);

            assert.isNotNull(afterFirst.lastReceivedAt);

            return afterFirst.lastReceivedAt;
          }).pipe(
            asMemberOf(ORG_ID, "admin"),
            asSignedIn(),
            Effect.provide(repos)
          );

          yield* Effect.gen(function* backdateWithinWindow() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              update incoming_webhooks
              set last_received_at = now() - interval '30 seconds'
              where id = ${webhook.id}
            `;
          }).pipe(Effect.provide(pg));

          const pinnedTimestamp = yield* Effect.gen(function* readPinned() {
            const webhooks = yield* IncomingWebhooks;

            return (yield* webhooks.get(webhook.id)).lastReceivedAt;
          }).pipe(
            asMemberOf(ORG_ID, "admin"),
            asSignedIn(),
            Effect.provide(repos)
          );

          assert.isNotNull(firstTimestamp);
          assert.isNotNull(pinnedTimestamp);

          const afterThrottled = yield* Effect.gen(function* secondDelivery() {
            const webhooks = yield* IncomingWebhooks;

            yield* webhooks.applyMapping({
              customFields: {},
              delivery: {
                detail: "Mapped payload applied to contact.",
                httpStatus: 200,
                outcome: "processed",
              },
              dynamicTagName: null,
              email: "second@example.com",
              event: null,
              listId: null,
              onPending: () => Effect.void,
              tagIds: [],
              webhookId: webhook.id,
            });

            return (yield* webhooks.get(webhook.id)).lastReceivedAt;
          }).pipe(
            asMemberOf(ORG_ID, "admin"),
            asSignedIn(),
            Effect.provide(repos)
          );

          assert.deepStrictEqual(afterThrottled, pinnedTimestamp);

          yield* Effect.gen(function* backdatePastWindow() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              update incoming_webhooks
              set last_received_at = now() - interval '65 seconds'
              where id = ${webhook.id}
            `;
          }).pipe(Effect.provide(pg));

          const afterWindow = yield* Effect.gen(function* thirdDelivery() {
            const webhooks = yield* IncomingWebhooks;

            for (let index = 0; index < 23; index += 1) {
              yield* webhooks.applyMapping({
                customFields: {},
                delivery: {
                  detail: `Delivery ${index}`,
                  httpStatus: 200,
                  outcome: "processed",
                },
                dynamicTagName: null,
                email: `user-${index}@example.com`,
                event: null,
                listId: null,
                onPending: () => Effect.void,
                tagIds: [],
                webhookId: webhook.id,
              });
            }

            return (yield* webhooks.get(webhook.id)).lastReceivedAt;
          }).pipe(
            asMemberOf(ORG_ID, "admin"),
            asSignedIn(),
            Effect.provide(repos)
          );

          assert.isNotNull(afterWindow);

          if (afterWindow !== null && pinnedTimestamp !== null) {
            assert.isTrue(
              DateTime.toEpochMillis(afterWindow) >
                DateTime.toEpochMillis(pinnedTimestamp)
            );
          }

          const rawCountBeforePrune = yield* Effect.gen(function* countRaw() {
            const sql = yield* SqlClient.SqlClient;

            const [row] = yield* sql<{ readonly count: number }>`
              select count(*)::int as count
              from incoming_webhook_deliveries
              where webhook_id = ${webhook.id}
            `;

            return row?.count ?? 0;
          }).pipe(Effect.provide(pg));

          assert.strictEqual(rawCountBeforePrune, 25);

          const prunedCount = yield* Effect.gen(function* runPrune() {
            const webhooks = yield* IncomingWebhooks;

            return yield* webhooks.pruneOverflowDeliveries;
          }).pipe(Effect.provide(repos));

          assert.strictEqual(prunedCount, 5);

          const rawCountAfterPrune = yield* Effect.gen(function* countAfter() {
            const sql = yield* SqlClient.SqlClient;

            const [row] = yield* sql<{ readonly count: number }>`
              select count(*)::int as count
              from incoming_webhook_deliveries
              where webhook_id = ${webhook.id}
            `;

            return row?.count ?? 0;
          }).pipe(Effect.provide(pg));

          assert.strictEqual(rawCountAfterPrune, 20);

          const listed = yield* Effect.gen(function* listAfterPrune() {
            const webhooks = yield* IncomingWebhooks;

            return yield* webhooks.listDeliveries(webhook.id);
          }).pipe(
            asMemberOf(ORG_ID, "admin"),
            asSignedIn(),
            Effect.provide(repos)
          );

          assert.strictEqual(listed.length, 20);
          assert.strictEqual(listed[0]?.detail, "Delivery 22");
        })
    );

    test.effect(
      "returns only actually changed fields from applyMapping via IS DISTINCT FROM and returning",
      () =>
        Effect.gen(function* verifyChangedFields() {
          const { pg, repos } = yield* setupDatabase;

          yield* Effect.gen(function* seedField() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              insert into contact_fields (id, organization_id, key, name, type)
              values ('fld_01h455vb4pex5vsknk084sn02q', ${ORG_ID}, 'plan', 'Plan', 'text')
            `;
          }).pipe(Effect.provide(pg));

          const webhook = yield* Effect.gen(function* createWebhook() {
            const webhooks = yield* IncomingWebhooks;

            return yield* webhooks.create({
              authHeader: null,
              authMode: "hmac-typeform",
              captureMode: false,
              enabled: true,
              mapping: EMPTY_INCOMING_WEBHOOK_MAPPING,
              name: "Plan Updates",
              secret: Redacted.make("tf_secret_changed"),
            });
          }).pipe(
            asMemberOf(ORG_ID, "admin"),
            asSignedIn(),
            Effect.provide(repos)
          );

          const apply = (planValue: string) =>
            Effect.gen(function* applyWebhook() {
              const webhooks = yield* IncomingWebhooks;

              return yield* webhooks.applyMapping({
                customFields: { plan: planValue },
                delivery: {
                  detail: "ok",
                  httpStatus: 200,
                  outcome: "processed",
                },
                dynamicTagName: null,
                email: "changed@example.com",
                event: null,
                listId: null,
                onPending: () => Effect.void,
                tagIds: [],
                webhookId: webhook.id,
              });
            }).pipe(
              asMemberOf(ORG_ID, "admin"),
              asSignedIn(),
              Effect.provide(repos)
            );

          const first = yield* apply("starter");
          assert.isFalse(first.duplicate);
          assert.deepStrictEqual(first.outcome?.changedFields, [
            { key: "plan", value: "starter" },
          ]);

          const unchanged = yield* apply("starter");
          assert.isFalse(unchanged.duplicate);
          assert.deepStrictEqual(unchanged.outcome?.changedFields, []);

          const updated = yield* apply("pro");
          assert.isFalse(updated.duplicate);
          assert.deepStrictEqual(updated.outcome?.changedFields, [
            { key: "plan", value: "pro" },
          ]);
        })
    );

    test.effect(
      "deduplicates live keys, re-claims expired keys, and prunes expired deduplication entries in maintenance",
      () =>
        Effect.gen(function* verifyDedupLifecycleAndPruning() {
          const { pg, repos } = yield* setupDatabase;

          const webhook = yield* Effect.gen(function* createWebhook() {
            const webhooks = yield* IncomingWebhooks;

            return yield* webhooks.create({
              authHeader: null,
              authMode: "hmac-stripe",
              captureMode: false,
              enabled: true,
              mapping: {
                ...EMPTY_INCOMING_WEBHOOK_MAPPING,
                deduplication: { path: "id", source: "body" },
                emailPath: "email",
              },
              name: "Dedup Lifecycle Hook",
              secret: Redacted.make("dedup-secret"),
            });
          }).pipe(
            asMemberOf(ORG_ID, "admin"),
            asSignedIn(),
            Effect.provide(repos)
          );

          const applyDedup = (deduplicationId: string) =>
            Effect.gen(function* applyWithDedup() {
              const webhooks = yield* IncomingWebhooks;

              return yield* webhooks.applyMapping({
                customFields: {},
                deduplicationId,
                delivery: {
                  detail: "ok",
                  httpStatus: 200,
                  outcome: "processed",
                },
                dynamicTagName: null,
                email: "dedup@example.com",
                event: null,
                listId: null,
                onPending: () => Effect.void,
                tagIds: [],
                webhookId: webhook.id,
              });
            }).pipe(
              asMemberOf(ORG_ID, "admin"),
              asSignedIn(),
              Effect.provide(repos)
            );

          const first = yield* applyDedup("evt_live_1");
          assert.isFalse(first.duplicate);

          const second = yield* applyDedup("evt_live_1");
          assert.isTrue(second.duplicate);

          const expiredKey = yield* applyDedup("evt_expire_1");
          assert.isFalse(expiredKey.duplicate);

          yield* Effect.gen(function* ageDedupRows() {
            const sql = yield* SqlClient.SqlClient;

            yield* sql`
              update incoming_webhook_deduplications
              set expires_at = now() - interval '1 hour'
              where organization_id = ${ORG_ID}
                and webhook_id = ${webhook.id}
                and deduplication_id = 'evt_expire_1'
            `;

            yield* sql`
              insert into incoming_webhook_deduplications (organization_id, webhook_id, deduplication_id, expires_at)
              values (${ORG_ID}, ${webhook.id}, 'evt_prune_me', now() - interval '1 day')
            `;
          }).pipe(Effect.provide(pg));

          const reclaimed = yield* applyDedup("evt_expire_1");
          assert.isFalse(reclaimed.duplicate);

          yield* Effect.gen(function* runPrune() {
            const webhooks = yield* IncomingWebhooks;

            return yield* webhooks.pruneExpiredSamples(DateTime.nowUnsafe());
          }).pipe(Effect.provide(repos));

          const remaining = yield* Effect.gen(function* inspectDedupRows() {
            const sql = yield* SqlClient.SqlClient;

            return yield* sql<{ readonly deduplication_id: string }>`
              select deduplication_id
              from incoming_webhook_deduplications
              where organization_id = ${ORG_ID}
                and webhook_id = ${webhook.id}
              order by deduplication_id asc
            `;
          }).pipe(Effect.provide(pg));

          assert.deepStrictEqual(
            remaining.map((row) => row.deduplication_id),
            ["evt_expire_1", "evt_live_1"]
          );
        })
    );

    test.effect(
      "rejects IntegrationsLive.updateAddressVerification when expectedVendor does not match the persisted vendor",
      () =>
        Effect.gen(function* verifyVendorMismatchGuard() {
          const { repos } = yield* setupDatabase;

          yield* Effect.gen(function* checkVendorGuard() {
            const integrations = yield* Integrations;

            yield* integrations.connectAddressVerification({
              apiKey: Redacted.make("zb_live_key_mismatch"),
              enabled: true,
              settings: {
                actionOnCatchAll: "flag",
                actionOnInvalid: "block",
                onlyUnmailed: true,
                runOnImports: true,
                runOnSignups: true,
              },
              vendor: "zerobounce",
            });

            const error = yield* integrations
              .updateAddressVerification({
                apiKey: Redacted.make("mv_live_key_mismatch"),
                expectedVendor: "millionverifier",
              })
              .pipe(Effect.flip);

            assert.strictEqual(error._tag, "InvalidIntegrationApiKey");
          }).pipe(
            asMemberOf(ORG_ID, "admin"),
            asSignedIn(),
            Effect.provide(repos)
          );
        })
    );

    test.effect(
      "rejects two-step partial webhook updates that introduce an authHeader collision with eventRouting or deduplication headers",
      () =>
        Effect.gen(function* verifyPartialUpdateHeaderConflict() {
          const { repos } = yield* setupDatabase;

          yield* Effect.gen(function* testBothOrders() {
            const webhooks = yield* IncomingWebhooks;

            const authFirst = yield* webhooks.create({
              authHeader: "X-Vendor-Check",
              authMode: "hmac-custom",
              captureMode: false,
              enabled: true,
              mapping: {
                ...EMPTY_INCOMING_WEBHOOK_MAPPING,
                emailPath: "email",
              },
              name: "Auth First Hook",
              secret: Redacted.make("secret-auth-first"),
            });

            const dedupConflict = yield* webhooks
              .update(authFirst.id, {
                mapping: {
                  ...EMPTY_INCOMING_WEBHOOK_MAPPING,
                  deduplication: {
                    header: "x-vendor-check",
                    source: "header",
                  },
                  emailPath: "email",
                },
              })
              .pipe(Effect.flip);

            assert.strictEqual(
              dedupConflict._tag,
              "IncomingWebhookMappingRequired"
            );

            const reloadedAuthFirst = yield* webhooks.get(authFirst.id);
            assert.isNull(reloadedAuthFirst.mapping.deduplication);

            const mappingFirst = yield* webhooks.create({
              authHeader: null,
              authMode: "hmac-custom",
              captureMode: false,
              enabled: true,
              mapping: {
                ...EMPTY_INCOMING_WEBHOOK_MAPPING,
                emailPath: "email",
                eventRouting: {
                  header: "X-Vendor-Event",
                  properties: {},
                  rules: [],
                  source: "header",
                },
              },
              name: "Mapping First Hook",
              secret: Redacted.make("secret-mapping-first"),
            });

            const authConflict = yield* webhooks
              .update(mappingFirst.id, { authHeader: "x-vendor-event" })
              .pipe(Effect.flip);

            assert.strictEqual(
              authConflict._tag,
              "IncomingWebhookMappingRequired"
            );

            const reloadedMappingFirst = yield* webhooks.get(mappingFirst.id);
            assert.isNull(reloadedMappingFirst.authHeader);
          }).pipe(
            asMemberOf(ORG_ID, "admin"),
            asSignedIn(),
            Effect.provide(repos)
          );
        })
    );

    test.effect(
      "clamps overlong delivery details to 240 characters so listDeliveries stays decodable",
      () =>
        Effect.gen(function* verifyDeliveryDetailClamping() {
          const { repos } = yield* setupDatabase;

          yield* Effect.gen(function* checkClamping() {
            const webhooks = yield* IncomingWebhooks;

            const hook = yield* webhooks.create({
              authHeader: null,
              authMode: "shared-secret",
              captureMode: false,
              enabled: true,
              mapping: {
                ...EMPTY_INCOMING_WEBHOOK_MAPPING,
                emailPath: "email",
              },
              name: "Clamped Delivery Hook",
              secret: Redacted.make("secret-clamp"),
            });

            yield* webhooks.recordDelivery({
              detail: "d".repeat(320),
              httpStatus: 200,
              outcome: "ignored",
              webhookId: hook.id,
            });

            yield* webhooks.applyMapping({
              customFields: {},
              delivery: {
                detail: "a".repeat(320),
                httpStatus: 200,
                outcome: "processed",
              },
              dynamicTagName: null,
              email: "clamp@example.com",
              event: null,
              listId: null,
              onPending: () => Effect.void,
              tagIds: [],
              webhookId: hook.id,
            });

            const deliveries = yield* webhooks.listDeliveries(hook.id);
            assert.strictEqual(deliveries.length, 2);

            for (const entry of deliveries) {
              assert.strictEqual(entry.detail.length, 240);
            }
          }).pipe(
            asMemberOf(ORG_ID, "admin"),
            asSignedIn(),
            Effect.provide(repos)
          );
        })
    );
  }
);
