import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import {
  asMemberOf,
  asSignedIn,
  ContactImports,
  CredentialCipher,
  ProviderConnections,
  Sessions,
} from "@repo/core";
import {
  ContactIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  SuppressionIdSchema,
  UserIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option, Redacted, Stream } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";

import { Database, DatabaseLive } from "../src/database.ts";
import {
  computeSuppressionEmailHash,
  getOrCreateOrganizationSuppressionHashKey,
} from "../src/helpers/suppression-hash.ts";
import {
  suppressAddressesForFeedbackBatch,
  upsertSuppressionsBatch,
} from "../src/helpers/suppression-rules.ts";
import { ContactImportsLive } from "../src/repositories/contact-imports.ts";
import { OrganizationsLive } from "../src/repositories/organizations.ts";
import { ProviderConnectionsLive } from "../src/repositories/provider-connections.ts";
import { RateLimiterLive } from "../src/repositories/rate-limiter.ts";
import { migratedDatabase, PostgresLive, testCipherLayer } from "./postgres.ts";

const OWNER_ID = UserIdSchema.make("usr_sup_sync_owner");
const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn07a");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn07a");
const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn07a");
const NOW = DateTime.makeUnsafe("2026-12-30T12:00:00Z");

const buildReposForUrl = (url: string) => {
  const pg = PgClient.layer({ url: Redacted.make(url) });
  const database = DatabaseLive.pipe(Layer.provideMerge(pg));
  const shared = Layer.mergeAll(database, testCipherLayer);

  const sessions = Layer.succeed(Sessions, {
    currentUser: Effect.succeed(
      Option.some({
        email: "owner@example.com",
        id: OWNER_ID,
        ipAddress: Option.none(),
        signedInAt: NOW,
      })
    ),
  });

  return Layer.mergeAll(
    pg,
    database,
    sessions,
    testCipherLayer,
    SecureRandom.layerWebCrypto,
    OrganizationsLive.pipe(
      Layer.provide(shared),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    RateLimiterLive.pipe(Layer.provide(database)),
    ProviderConnectionsLive.pipe(
      Layer.provide(shared),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    ContactImportsLive.pipe(
      Layer.provide(shared),
      Layer.provide(SecureRandom.layerWebCrypto)
    )
  );
};

layer(PostgresLive, { timeout: 120_000 })(
  "Suppression legacy backfill, sync telemetry, and import sync parity (Postgres)",
  (test) => {
    test.effect(
      "consolidates coexisting erased hashed and legacy plaintext suppressions without 23505 across upsertSuppressionsBatch and suppressAddressesForFeedbackBatch",
      () =>
        Effect.gen(function* testLegacyBackfillConsolidation() {
          const url = yield* migratedDatabase;
          const repos = buildReposForUrl(url);

          yield* Effect.gen(function* runConsolidationChecks() {
            const sql = yield* SqlClient.SqlClient;
            const db = yield* Database;
            const cipher = yield* CredentialCipher;
            const random = yield* SecureRandom.SecureRandom;

            yield* sql`
              insert into organizations (id, name)
              values (${ORG_ID}, 'Suppression Sync Org')
            `;

            const orgKey = yield* getOrCreateOrganizationSuppressionHashKey(
              db,
              cipher,
              random,
              ORG_ID
            );

            const emailA = "legacy-a@example.com";
            const hashA = computeSuppressionEmailHash(orgKey, emailA);

            const erasedIdA = SuppressionIdSchema.make(
              "sup_01h455vb4pex5vsknk084sn07a"
            );

            const legacyIdA = SuppressionIdSchema.make(
              "sup_01h455vb4pex5vsknk084sn07b"
            );

            yield* sql`
              insert into suppressions (id, organization_id, email, email_hash, reason)
              values
                (${erasedIdA}, ${ORG_ID}, null, ${hashA}, 'unsubscribed'),
                (${legacyIdA}, ${ORG_ID}, ${emailA}, null, 'hard-bounce')
            `;

            yield* upsertSuppressionsBatch(db, orgKey, random, ORG_ID, [
              { email: emailA, reason: "soft-bounce" },
            ]);

            const rowsA = yield* sql<{
              readonly email: string | null;
              readonly email_hash: string | null;
              readonly id: string;
              readonly reason: string;
            }>`
              select id, email, email_hash, reason
              from suppressions
              where organization_id = ${ORG_ID}
                and (email_hash = ${hashA} or lower(email) = ${emailA})
            `;

            assert.strictEqual(rowsA.length, 1);
            assert.strictEqual(rowsA[0]?.id, erasedIdA);
            assert.isNull(rowsA[0]?.email);
            assert.strictEqual(rowsA[0]?.email_hash, hashA);
            assert.strictEqual(rowsA[0]?.reason, "hard-bounce");

            const emailB = "legacy-b@example.com";
            const hashB = computeSuppressionEmailHash(orgKey, emailB);

            const erasedIdB = SuppressionIdSchema.make(
              "sup_01h455vb4pex5vsknk084sn07c"
            );

            const legacyIdB = SuppressionIdSchema.make(
              "sup_01h455vb4pex5vsknk084sn07d"
            );

            yield* sql`
              insert into contacts (id, organization_id, email, email_hash)
              values (${CONTACT_ID}, ${ORG_ID}, ${emailB}, ${hashB})
            `;

            yield* sql`
              insert into suppressions (id, organization_id, email, email_hash, reason)
              values
                (${erasedIdB}, ${ORG_ID}, null, ${hashB}, 'unsubscribed'),
                (${legacyIdB}, ${ORG_ID}, ${emailB}, null, 'manual')
            `;

            yield* sql`
              insert into confirmation_deliveries (
                organization_id,
                provider_message_id,
                contact_id,
                email,
                soft_bounced_at
              )
              values
                (${ORG_ID}, 'confirm-soft-1', ${CONTACT_ID}, ${emailB}, now() - interval '1 day'),
                (${ORG_ID}, 'confirm-soft-2', ${CONTACT_ID}, ${emailB}, now() - interval '2 days'),
                (${ORG_ID}, 'confirm-soft-3', ${CONTACT_ID}, ${emailB}, now() - interval '3 days')
            `;

            yield* suppressAddressesForFeedbackBatch(
              db,
              orgKey,
              random,
              ORG_ID,
              [{ email: emailB, kind: "soft-bounce" }]
            );

            const rowsB = yield* sql<{
              readonly email: string | null;
              readonly email_hash: string | null;
              readonly id: string;
              readonly reason: string;
            }>`
              select id, email, email_hash, reason
              from suppressions
              where organization_id = ${ORG_ID}
                and (email_hash = ${hashB} or lower(email) = ${emailB})
            `;

            assert.strictEqual(rowsB.length, 1);
            assert.strictEqual(rowsB[0]?.id, erasedIdB);
            assert.isNull(rowsB[0]?.email);
            assert.strictEqual(rowsB[0]?.email_hash, hashB);
            assert.strictEqual(rowsB[0]?.reason, "soft-bounce");

            const emailC = "legacy-c@example.com";
            const hashC = computeSuppressionEmailHash(orgKey, emailC);

            const erasedIdC = SuppressionIdSchema.make(
              "sup_01h455vb4pex5vsknk084sn07e"
            );

            const legacyIdC = SuppressionIdSchema.make(
              "sup_01h455vb4pex5vsknk084sn07f"
            );

            yield* sql`
              insert into suppressions (id, organization_id, email, email_hash, reason)
              values
                (${erasedIdC}, ${ORG_ID}, null, ${hashC}, 'unsubscribed'),
                (${legacyIdC}, ${ORG_ID}, ${emailC}, null, 'manual')
            `;

            yield* suppressAddressesForFeedbackBatch(
              db,
              orgKey,
              random,
              ORG_ID,
              [{ email: emailC, kind: "complaint" }]
            );

            const rowsC = yield* sql<{
              readonly email: string | null;
              readonly email_hash: string | null;
              readonly id: string;
              readonly reason: string;
            }>`
              select id, email, email_hash, reason
              from suppressions
              where organization_id = ${ORG_ID}
                and (email_hash = ${hashC} or lower(email) = ${emailC})
            `;

            assert.strictEqual(rowsC.length, 1);
            assert.strictEqual(rowsC[0]?.id, erasedIdC);
            assert.isNull(rowsC[0]?.email);
            assert.strictEqual(rowsC[0]?.email_hash, hashC);
            assert.strictEqual(rowsC[0]?.reason, "complaint");
          }).pipe(Effect.provide(repos));
        })
    );

    test.effect(
      "prevents disabled-connection telemetry overwrite, clears stale telemetry on re-enable or provider change, and reconciles leaked retryingCount against pgboss.job",
      () =>
        Effect.gen(function* testSuppressionSyncTelemetryGuards() {
          const url = yield* migratedDatabase;
          const repos = buildReposForUrl(url);

          yield* Effect.gen(function* runTelemetryChecks() {
            const sql = yield* SqlClient.SqlClient;
            const connections = yield* ProviderConnections;

            yield* sql`
              insert into users (id, name, email)
              values (${OWNER_ID}, 'Owner', 'owner@example.com')
            `;
            yield* sql`
              insert into organizations (id, name)
              values (${ORG_ID}, 'Telemetry Org')
            `;
            yield* sql`
              insert into members (id, organization_id, user_id, role)
              values ('mem_sup_sync_owner', ${ORG_ID}, ${OWNER_ID}, 'owner')
            `;

            const created = yield* connections
              .create({
                credentials: {
                  accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
                  secretAccessKey: Redacted.make("test-ses-secret-key-01"),
                },
                emailsPerMinute: Option.none(),
                from: { email: "news@acme.example", name: "Acme" },
                name: "Primary SES",
                provider: "ses",
                ses: {
                  authMode: "access-key",
                  configurationSetName: null,
                  region: "us-east-1",
                  roleArn: null,
                  tenantName: null,
                },
                suppressionSync: {
                  enabled: false,
                  includeUnsubscribes: false,
                },
              })
              .pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

            const connId = ProviderConnectionIdSchema.make(created.id);

            yield* (
              connections.recordSuppressionSyncFailure?.(connId, {
                at: NOW,
                error: "in-flight error after disable",
                retryingDelta: 1,
              }) ?? Effect.void
            ).pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

            const afterDisabledWrite = yield* connections
              .get(connId)
              .pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

            assert.strictEqual(afterDisabledWrite.provider, "ses");

            if (afterDisabledWrite.provider === "ses") {
              assert.isNull(afterDisabledWrite.suppressionSync.lastError);
              assert.strictEqual(
                afterDisabledWrite.suppressionSync.retryingCount,
                0
              );
            }

            yield* sql`
              update provider_connections
              set suppression_sync_last_error = 'stale error',
                  suppression_sync_last_error_at = now(),
                  suppression_sync_retrying_count = 3
              where id = ${connId}
            `;

            const reenabled = yield* connections
              .update(connId, {
                credentials: "keep",
                emailsPerMinute: Option.none(),
                from: { email: "news@acme.example", name: "Acme" },
                name: "Primary SES",
                provider: "ses",
                ses: {
                  authMode: "access-key",
                  configurationSetName: null,
                  region: "us-east-1",
                  roleArn: null,
                  tenantName: null,
                },
                suppressionSync: {
                  enabled: true,
                  includeUnsubscribes: false,
                },
              })
              .pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

            if (reenabled.provider === "ses") {
              assert.isTrue(reenabled.suppressionSync.enabled);
              assert.isNull(reenabled.suppressionSync.lastError);
              assert.strictEqual(reenabled.suppressionSync.retryingCount, 0);
            }

            yield* sql`create schema if not exists pgboss`;
            yield* sql`
              create table if not exists pgboss.job (
                id uuid primary key default gen_random_uuid(),
                name text not null,
                group_id text,
                state text not null,
                retry_count int not null default 0,
                data jsonb
              )
            `;

            yield* sql`
              insert into pgboss.job (name, group_id, state, retry_count, data)
              values
                ('provider-suppression-sync', ${ORG_ID}, 'active', 0, jsonb_build_object('providerConnectionId', ${connId}::text)),
                ('provider-suppression-sync', ${ORG_ID}, 'active', 0, jsonb_build_object('providerConnectionId', ${connId}::text))
            `;

            yield* sql`
              update provider_connections
              set suppression_sync_retrying_count = 1,
                  suppression_sync_last_error = 'transient',
                  suppression_sync_last_error_at = now()
              where id = ${connId}
            `;

            yield* (
              connections.recordSuppressionSyncSuccess?.(connId, {
                wasRetry: false,
              }) ?? Effect.void
            ).pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

            const afterConcurrentSuccess = yield* connections
              .get(connId)
              .pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

            if (afterConcurrentSuccess.provider === "ses") {
              assert.strictEqual(
                afterConcurrentSuccess.suppressionSync.retryingCount,
                1
              );
            }

            yield* sql`delete from pgboss.job`;

            yield* sql`
              update provider_connections
              set suppression_sync_retrying_count = 4,
                  suppression_sync_last_error = 'transient',
                  suppression_sync_last_error_at = now()
              where id = ${connId}
            `;

            yield* (
              connections.recordSuppressionSyncSuccess?.(connId, {
                wasRetry: false,
              }) ?? Effect.void
            ).pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

            const afterReconcile = yield* connections
              .get(connId)
              .pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

            if (afterReconcile.provider === "ses") {
              assert.isNull(afterReconcile.suppressionSync.lastError);
              assert.strictEqual(
                afterReconcile.suppressionSync.retryingCount,
                0
              );
            }
          }).pipe(Effect.provide(repos));
        })
    );

    test.effect(
      "ContactImportsLive.processNextBatch returns newly suppressed and newly opted-out emails for downstream provider suppression sync",
      () =>
        Effect.gen(function* testContactImportReturnsSyncTargets() {
          const url = yield* migratedDatabase;
          const repos = buildReposForUrl(url);

          yield* Effect.gen(function* runImportSyncTargetsCheck() {
            const sql = yield* SqlClient.SqlClient;
            const imports = yield* ContactImports;

            yield* sql`
              insert into users (id, name, email)
              values (${OWNER_ID}, 'Owner', 'owner@example.com')
            `;
            yield* sql`
              insert into organizations (id, name)
              values (${ORG_ID}, 'Import Sync Org')
            `;
            yield* sql`
              insert into members (id, organization_id, user_id, role)
              values ('mem_import_sync_owner', ${ORG_ID}, ${OWNER_ID}, 'owner')
            `;
            yield* sql`
              insert into lists (id, organization_id, name)
              values (${LIST_ID}, ${ORG_ID}, 'Main')
            `;
            yield* sql`
              insert into contacts (id, organization_id, email, opted_out_at)
              values (${CONTACT_ID}, ${ORG_ID}, 'already-opted-out@example.com', now())
            `;

            const csv = [
              "email,status",
              "new-bounced@example.com,bounced",
              "new-complained@example.com,complained",
              "new-opted-out@example.com,unsubscribed",
              "already-opted-out@example.com,unsubscribed",
              "normal@example.com,subscribed",
            ].join("\n");

            const created = yield* imports
              .createFromStream(
                "sync-parity.csv",
                Stream.fromIterable([new TextEncoder().encode(csv)])
              )
              .pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

            yield* sql`
              update contact_import_rows
              set disposition = case row_number
                when 1 then 'hard_bounce'
                when 2 then 'complaint'
                when 3 then 'opted_out'
                when 4 then 'opted_out'
                else 'subscribed'
              end
              where import_id = ${created.id}
            `;

            yield* imports
              .start(
                created.id,
                [LIST_ID],
                { emailColumn: 0, fields: {} },
                () => Effect.void,
                true
              )
              .pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

            const batch = yield* imports
              .processNextBatch(
                created.id,
                100,
                (emails) =>
                  Effect.succeed(
                    new Map(
                      emails.map((email) => [
                        email.toLowerCase(),
                        { flags: [] as const, status: "allowed" as const },
                      ])
                    )
                  ),
                () => Effect.void
              )
              .pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

            assert.isFalse(batch.hasMore);
            assert.deepStrictEqual(batch.optedOutEmails, [
              "new-opted-out@example.com",
            ]);
            assert.deepStrictEqual(
              [...(batch.suppressedEntries ?? [])].toSorted((a, b) =>
                a.email.localeCompare(b.email)
              ),
              [
                { email: "new-bounced@example.com", reason: "hard-bounce" },
                { email: "new-complained@example.com", reason: "complaint" },
              ]
            );
          }).pipe(Effect.provide(repos));
        })
    );
  }
);
