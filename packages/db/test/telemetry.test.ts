import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import { credentialCipherLayer, Instance, TelemetrySnapshot } from "@repo/core";
import { Effect, Layer, Option, Redacted } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";

import { DatabaseLive } from "../src/database.ts";
import { migrateDatabase } from "../src/migrate.ts";
import { InstanceLive } from "../src/repositories/instance.ts";
import { TelemetrySnapshotLive } from "../src/repositories/telemetry.ts";
import { emptyDatabase, PostgresLive } from "./postgres.ts";

const TEST_ENCRYPTION_KEYS = Redacted.make(
  "1:BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc="
);

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

const TelemetryDbTestLive = Layer.mergeAll(
  InstanceLive,
  TelemetrySnapshotLive
).pipe(
  Layer.provide(DatabaseLive),
  Layer.provide(credentialCipherLayer(TEST_ENCRYPTION_KEYS)),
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

layer(TelemetryDbTestLive, { timeout: "2 minutes" })(
  "instance telemetry persistence and aggregate snapshot",
  (test) => {
    test.effect(
      "returns None before setup, generates a random telemetry_id on setup, and aggregates heartbeat counts without PII",
      () =>
        Effect.gen(function* checkTelemetryDb() {
          const instance = yield* Instance;
          const snapshot = yield* TelemetrySnapshot;
          const sql = yield* SqlClient.SqlClient;

          assert.isTrue(Option.isNone(yield* instance.telemetryState));
          assert.isTrue(Option.isNone(yield* snapshot.read));

          const createdState = yield* instance.setUp({
            email: "admin@example.com",
            name: "Admin",
            passwordHash: "hashed-password",
          });

          assert.match(createdState.telemetryId, UUID_PATTERN);
          assert.isTrue(createdState.telemetryEnabled);

          const persistedState = yield* instance.telemetryState;

          assert.isTrue(Option.isSome(persistedState));
          assert.deepStrictEqual(
            Option.getOrNull(persistedState),
            createdState
          );

          yield* sql`
            insert into organizations (id, name, tracking_domain)
            values ('org_01h455vb4pex5vsknk084sn02q', 'Acme', 'track.acme.example')
          `;

          yield* sql`
            insert into lists (id, organization_id, name, double_opt_in, signup_form_enabled, signup_form_slug)
            values ('lst_01h455vb4pex5vsknk084sn02q', 'org_01h455vb4pex5vsknk084sn02q', 'Newsletter', true, true, 'acme-news')
          `;

          yield* sql`
            insert into contacts (id, organization_id, email)
            values ('cnt_01h455vb4pex5vsknk084sn02q', 'org_01h455vb4pex5vsknk084sn02q', 'reader@example.com')
          `;

          yield* sql`
            insert into sending_domains (id, organization_id, domain, dkim_selectors, last_check)
            values (
              'sdm_01h455vb4pex5vsknk084sn02q',
              'org_01h455vb4pex5vsknk084sn02q',
              'acme.example',
              array['s1'],
              '{"status":"ready"}'::jsonb
            )
          `;

          yield* sql`
            insert into provider_connections (id, organization_id, name, provider, from_email, settings)
            values (
              'pcn_01h455vb4pex5vsknk084sn02q',
              'org_01h455vb4pex5vsknk084sn02q',
              'Local SMTP',
              'smtp',
              'news@acme.example',
              '{"host":"smtp.example.com","port":587,"security":"starttls"}'::jsonb
            )
          `;

          yield* sql`
            insert into templates (id, organization_id, name, format, html, text)
            values (
              'tpl_01h455vb4pex5vsknk084sn02q',
              'org_01h455vb4pex5vsknk084sn02q',
              'Welcome',
              'html',
              '<p>Hi</p>',
              'Hi'
            )
          `;

          const read = yield* snapshot.read;

          assert.isTrue(Option.isSome(read));

          if (Option.isSome(read)) {
            assert.strictEqual(read.value.signUpPolicy, "invite-only");
            assert.strictEqual(read.value.orgCount, 1);
            assert.strictEqual(read.value.contactCount, 1);
            assert.strictEqual(read.value.listCount, 1);
            assert.strictEqual(read.value.templateCount, 1);
            assert.strictEqual(read.value.campaignSentTotal, 0);
            assert.deepStrictEqual(read.value.activeProviders, ["smtp"]);
            assert.deepStrictEqual(read.value.templateFormatsUsed, ["html"]);
            assert.isTrue(read.value.hasVerifiedSendingDomain);
            assert.isTrue(read.value.hasEnabledSignupForm);
            assert.isTrue(read.value.hasDoubleOptInList);
            assert.isTrue(read.value.hasCustomTrackingDomain);
            assert.isFalse(read.value.hasApiKeys);
            assert.isFalse(read.value.hasTwoFactorUsers);
          }

          yield* sql`analyze contacts`;

          const analyzedRead = yield* snapshot.read;

          assert.isTrue(Option.isSome(analyzedRead));

          if (Option.isSome(analyzedRead)) {
            assert.strictEqual(analyzedRead.value.contactCount, 1);
          }

          yield* sql`update instance set telemetry_enabled = false where id = true`;
          assert.isTrue(Option.isNone(yield* snapshot.read));
        })
    );
  }
);
