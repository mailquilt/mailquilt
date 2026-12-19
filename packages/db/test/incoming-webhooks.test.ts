import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import {
  asMemberOf,
  asSignedIn,
  credentialCipherLayer,
  IncomingWebhooks,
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
import { IncomingWebhooksLive } from "../src/incoming-webhooks.ts";
import { migrateDatabase } from "../src/migrate.ts";
import { OrganizationsLive } from "../src/organizations.ts";
import { RateLimiterLive } from "../src/rate-limiter.ts";
import { emptyDatabase, PostgresLive } from "./postgres.ts";

const OWNER_ID = UserIdSchema.make("usr_wh_owner");
const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const TEST_KEYS = Redacted.make(
  "1:BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc="
);

const setupDatabase = Effect.gen(function* setupWebhookDb() {
  const url = yield* emptyDatabase;
  const pg = PgClient.layer({ url: Redacted.make(url) });
  const database = DatabaseLive.pipe(Layer.provideMerge(pg));
  const cipher = credentialCipherLayer(TEST_KEYS);

  yield* migrateDatabase.pipe(Effect.provide(database));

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
    OrganizationsLive.pipe(
      Layer.provide(database),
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
  }
);
