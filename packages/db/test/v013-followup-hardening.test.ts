import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import {
  asMemberOf,
  asSignedIn,
  Automations,
  Campaigns,
  Confirmations,
  ContactImports,
  Contacts,
  CredentialCipher,
  DeliveryFeedback,
  McpOAuthStore,
  OperationalRetention,
  ProviderConnections,
  Sessions,
  SignupForms,
} from "@repo/core";
import {
  AutomationIdSchema,
  AutomationRunIdSchema,
  AutomationVersionIdSchema,
  CampaignIdSchema,
  ContactIdSchema,
  EMPTY_CONSENT_PROOF,
  ListIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  SendFailed,
  StepIdSchema,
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
  suppressErasedHashesForFeedbackBatch,
} from "../src/helpers/suppression-rules.ts";
import { AutomationsLive } from "../src/repositories/automations.ts";
import { CampaignsLive } from "../src/repositories/campaigns.ts";
import { ConfirmationsLive } from "../src/repositories/confirmations.ts";
import { ContactImportsLive } from "../src/repositories/contact-imports.ts";
import { ContactsLive } from "../src/repositories/contacts.ts";
import { DeliveryFeedbackLive } from "../src/repositories/delivery-feedback.ts";
import { McpOAuthStoreLive } from "../src/repositories/mcp-oauth.ts";
import { OrganizationsLive } from "../src/repositories/organizations.ts";
import { ProviderConnectionsLive } from "../src/repositories/provider-connections.ts";
import { RateLimiterLive } from "../src/repositories/rate-limiter.ts";
import { OperationalRetentionLive } from "../src/repositories/retention.ts";
import { SignupFormsLive } from "../src/repositories/signup-forms.ts";
import { migratedDatabase, PostgresLive, testCipherLayer } from "./postgres.ts";

const OWNER_ID = UserIdSchema.make("usr_v013_followup_owner");
const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn08a");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn08a");
const CONTACT_1 = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn08a");
const CONTACT_2 = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn08b");
const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn08a");

const CONN_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn08a"
);

const AUTOMATION_ID = AutomationIdSchema.make("aut_01h455vb4pex5vsknk084sn08a");

const VERSION_ID = AutomationVersionIdSchema.make(
  "auv_01h455vb4pex5vsknk084sn08a"
);

const RUN_ID = AutomationRunIdSchema.make("aur_01h455vb4pex5vsknk084sn08a");
const STEP_SEND = StepIdSchema.make("step_send");
const STEP_LIST = StepIdSchema.make("step_add_list");
const NOW = DateTime.makeUnsafe("2027-01-01T12:00:00.000Z");

const inOrg = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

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
    AutomationsLive.pipe(
      Layer.provide(shared),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    CampaignsLive.pipe(
      Layer.provide(shared),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    ConfirmationsLive.pipe(
      Layer.provide(shared),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    ContactImportsLive.pipe(
      Layer.provide(shared),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    ContactsLive.pipe(
      Layer.provide(shared),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    DeliveryFeedbackLive.pipe(
      Layer.provide(shared),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    McpOAuthStoreLive.pipe(
      Layer.provide(database),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    OperationalRetentionLive.pipe(Layer.provide(database)),
    OrganizationsLive.pipe(
      Layer.provide(shared),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    ProviderConnectionsLive.pipe(
      Layer.provide(shared),
      Layer.provide(SecureRandom.layerWebCrypto)
    ),
    RateLimiterLive.pipe(Layer.provide(database)),
    SignupFormsLive.pipe(
      Layer.provide(shared),
      Layer.provide(SecureRandom.layerWebCrypto)
    )
  );
};

layer(PostgresLive, { timeout: 120_000 })(
  "v0.13 follow-up DB and core hardening (Postgres)",
  (test) => {
    test.effect(
      "creates S1-01/F1-03 indexes and prunes consent_manager_withdrawals by hmac vs id retention windows",
      () =>
        Effect.gen(function* testIndexesAndWithdrawalRetention() {
          const url = yield* migratedDatabase;
          const repos = buildReposForUrl(url);

          yield* Effect.gen(function* runRetentionChecks() {
            const sql = yield* SqlClient.SqlClient;
            const retention = yield* OperationalRetention;

            const indexes = yield* sql<{ readonly indexname: string }>`
              select indexname
              from pg_indexes
              where schemaname = 'public'
                and indexname in (
                  'campaign_recipients_soft_bounces_hash_idx',
                  'consent_manager_withdrawals_created_at_idx'
                )
              order by indexname asc
            `;

            assert.deepStrictEqual(
              indexes.map((row) => row.indexname),
              [
                "campaign_recipients_soft_bounces_hash_idx",
                "consent_manager_withdrawals_created_at_idx",
              ]
            );

            yield* sql`
              insert into organizations (id, name)
              values (${ORG_ID}, 'Retention Org')
            `;

            yield* sql`
              insert into consent_manager_withdrawals (
                organization_id, withdrawal_id, occurred_at, created_at
              ) values
                (${ORG_ID}, 'hmac:old', '2026-12-30T00:00:00Z', '2026-12-30T00:00:00Z'),
                (${ORG_ID}, 'hmac:fresh', '2027-01-01T06:00:00Z', '2027-01-01T06:00:00Z'),
                (${ORG_ID}, 'id:old', '2026-08-01T00:00:00Z', '2026-08-01T00:00:00Z'),
                (${ORG_ID}, 'id:recent', '2026-11-15T00:00:00Z', '2026-11-15T00:00:00Z')
            `;

            const pruned = yield* retention.prune({
              confirmationRetentionCutoff: DateTime.makeUnsafe(
                "2026-10-01T00:00:00.000Z"
              ),
              eventRetentionCutoff: null,
              fixedRetentionCutoff: DateTime.makeUnsafe(
                "2026-10-01T00:00:00.000Z"
              ),
              now: NOW,
            });

            assert.strictEqual(pruned.consentManagerWithdrawals, 2);

            const remaining = yield* sql<{ readonly withdrawal_id: string }>`
              select withdrawal_id
              from consent_manager_withdrawals
              where organization_id = ${ORG_ID}
              order by withdrawal_id asc
            `;

            assert.deepStrictEqual(
              remaining.map((row) => row.withdrawal_id),
              ["hmac:fresh", "id:recent"]
            );
          }).pipe(Effect.provide(repos));
        })
    );

    test.effect(
      "enforces legacy null-hash keyed-hash suppressions in Confirmations, Automations, and Contacts reads (S14-01, F2-04, S14-05)",
      () =>
        Effect.gen(function* testLegacyNullHashFallbacks() {
          const url = yield* migratedDatabase;
          const repos = buildReposForUrl(url);

          yield* Effect.gen(function* runLegacyChecks() {
            const sql = yield* SqlClient.SqlClient;
            const db = yield* Database;
            const cipher = yield* CredentialCipher;
            const random = yield* SecureRandom.SecureRandom;
            const confirmations = yield* Confirmations;
            const automations = yield* Automations;
            const contacts = yield* Contacts;

            yield* sql`
              insert into users (id, name, email)
              values (${OWNER_ID}, 'Owner', 'owner@example.com')
            `;
            yield* sql`
              insert into organizations (id, name)
              values (${ORG_ID}, 'Legacy Hash Org')
            `;
            yield* sql`
              insert into members (id, organization_id, user_id, role)
              values ('mem_legacy_owner', ${ORG_ID}, ${OWNER_ID}, 'owner')
            `;
            yield* sql`
              insert into lists (id, organization_id, name)
              values (${LIST_ID}, ${ORG_ID}, 'Main')
            `;

            const orgKey = yield* getOrCreateOrganizationSuppressionHashKey(
              db,
              cipher,
              random,
              ORG_ID
            );

            const legacyEmail = "legacy-erased@example.com";
            const hash = computeSuppressionEmailHash(orgKey, legacyEmail);

            yield* sql`
              insert into contacts (id, organization_id, email, email_hash)
              values (${CONTACT_1}, ${ORG_ID}, ${legacyEmail}, null)
            `;
            yield* sql`
              insert into subscriptions (id, organization_id, list_id, contact_id, status)
              values ('sub_legacy_1', ${ORG_ID}, ${LIST_ID}, ${CONTACT_1}, 'pending')
            `;
            yield* sql`
              insert into suppressions (id, organization_id, email, email_hash, reason)
              values ('sup_01h455vb4pex5vsknk084sn08a', ${ORG_ID}, null, ${hash}, 'hard-bounce')
            `;

            const pending = yield* confirmations
              .pendingFor(LIST_ID, CONTACT_1)
              .pipe(inOrg);

            assert.isTrue(Option.isNone(pending));

            const loaded = yield* contacts.get(CONTACT_1).pipe(inOrg);
            assert.strictEqual(loaded.suppression?.reason, "hard-bounce");

            const page = yield* contacts.page({}).pipe(inOrg);
            assert.strictEqual(
              page.contacts[0]?.suppression?.reason,
              "hard-bounce"
            );

            const exported = yield* contacts
              .exportContact(CONTACT_1)
              .pipe(inOrg);

            assert.strictEqual(
              exported.contact.suppression?.reason,
              "hard-bounce"
            );

            yield* sql`
              insert into suppressions (id, organization_id, email, email_hash, reason)
              values ('sup_01h455vb4pex5vsknk084sn08z', ${ORG_ID}, ${legacyEmail}, null, 'manual')
            `;

            const rankedGet = yield* contacts.get(CONTACT_1).pipe(inOrg);
            assert.strictEqual(rankedGet.suppression?.reason, "hard-bounce");

            const rankedPage = yield* contacts.page({}).pipe(inOrg);
            assert.strictEqual(
              rankedPage.contacts[0]?.suppression?.reason,
              "hard-bounce"
            );

            const rankedExport = yield* contacts
              .exportContact(CONTACT_1)
              .pipe(inOrg);

            assert.strictEqual(
              rankedExport.contact.suppression?.reason,
              "hard-bounce"
            );

            yield* sql`
              update subscriptions
              set status = 'subscribed'
              where id = 'sub_legacy_1'
            `;

            const triggerJson = JSON.stringify({
              kind: "list_joined",
              listId: LIST_ID,
              reEntry: "once",
            });

            const stepsJson = JSON.stringify([
              {
                id: STEP_SEND,
                kind: "send_email",
                nextStepId: STEP_LIST,
                subject: "Hello",
                templateId: "tpl_01h455vb4pex5vsknk084sn08a",
              },
              {
                id: STEP_LIST,
                kind: "add_to_list",
                listId: LIST_ID,
                nextStepId: null,
              },
            ]);

            const definitionJson = JSON.stringify({
              entryStepId: STEP_SEND,
              goal: null,
              steps: JSON.parse(stepsJson),
              trigger: JSON.parse(triggerJson),
            });

            yield* sql`
              insert into automations (
                id, organization_id, name, status, draft_definition
              ) values (
                ${AUTOMATION_ID}, ${ORG_ID}, 'Welcome', 'draft',
                ${definitionJson}::jsonb
              )
            `;
            yield* sql`
              insert into automation_versions (
                id, organization_id, automation_id, version_number, trigger, entry_step_id, steps
              ) values (
                ${VERSION_ID}, ${ORG_ID}, ${AUTOMATION_ID}, 1,
                ${triggerJson}::jsonb, ${STEP_SEND}, ${stepsJson}::jsonb
              )
            `;
            yield* sql`
              update automations
              set status = 'active', published_version_id = ${VERSION_ID}
              where id = ${AUTOMATION_ID}
            `;
            yield* sql`
              insert into automation_runs (
                id, organization_id, automation_id, version_id, contact_id, status, current_step_id
              ) values (
                ${RUN_ID}, ${ORG_ID}, ${AUTOMATION_ID}, ${VERSION_ID}, ${CONTACT_1}, 'running', ${STEP_SEND}
              )
            `;

            const claim = yield* automations
              .claimSendStep({
                automationId: AUTOMATION_ID,
                contactId: CONTACT_1,
                runId: RUN_ID,
                stepId: STEP_SEND,
                trigger: {
                  kind: "list_joined",
                  listId: LIST_ID,
                  reEntry: "once",
                },
                versionId: VERSION_ID,
              })
              .pipe(inOrg);

            assert.strictEqual(claim._tag, "blocked_consent");

            const list2 = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn08b");

            const run2 = AutomationRunIdSchema.make(
              "aur_01h455vb4pex5vsknk084sn08b"
            );

            yield* sql`
              insert into lists (id, organization_id, name)
              values (${list2}, ${ORG_ID}, 'Secondary')
            `;
            yield* sql`
              insert into automation_runs (
                id, organization_id, automation_id, version_id, contact_id, status, current_step_id
              ) values (
                ${run2}, ${ORG_ID}, ${AUTOMATION_ID}, ${VERSION_ID}, ${CONTACT_1}, 'running', ${STEP_LIST}
              )
            `;

            const listStepOutcome = yield* (
              automations.executeListStep?.({
                action: "add",
                automationId: AUTOMATION_ID,
                contactId: CONTACT_1,
                listId: list2,
                nextStepId: null,
                runId: run2,
                stepId: STEP_LIST,
                versionId: VERSION_ID,
              }) ?? Effect.die(new Error("Missing executeListStep"))
            ).pipe(inOrg);

            assert.strictEqual(listStepOutcome._tag, "skipped");

            const [list2SubCount] = yield* sql<{ readonly cnt: number }>`
              select count(*)::int as cnt
              from subscriptions
              where organization_id = ${ORG_ID}
                and list_id = ${list2}
            `;

            assert.strictEqual(list2SubCount?.cnt, 0);
          }).pipe(Effect.provide(repos));
        })
    );

    test.effect(
      "preserves ADR 0049 erasure on delayed unsubscribes, confirmation sync bounces, and campaign sync bounces (S14-02, S14-03, S12-02)",
      () =>
        Effect.gen(function* testErasedFeedbackNoPiiRestoration() {
          const url = yield* migratedDatabase;
          const repos = buildReposForUrl(url);

          yield* Effect.gen(function* runErasedFeedbackChecks() {
            const sql = yield* SqlClient.SqlClient;
            const db = yield* Database;
            const cipher = yield* CredentialCipher;
            const random = yield* SecureRandom.SecureRandom;
            const feedback = yield* DeliveryFeedback;
            const confirmations = yield* Confirmations;
            const campaigns = yield* Campaigns;

            yield* sql`
              insert into users (id, name, email)
              values (${OWNER_ID}, 'Owner', 'owner@example.com')
            `;
            yield* sql`
              insert into organizations (id, name)
              values (${ORG_ID}, 'Erasure Org')
            `;
            yield* sql`
              insert into members (id, organization_id, user_id, role)
              values ('mem_erasure_owner', ${ORG_ID}, ${OWNER_ID}, 'owner')
            `;

            const orgKey = yield* getOrCreateOrganizationSuppressionHashKey(
              db,
              cipher,
              random,
              ORG_ID
            );

            yield* sql`
              insert into campaigns (
                id, organization_id, subject, html, status, from_email, recipients_total
              ) values (
                ${CAMPAIGN_ID}, ${ORG_ID}, 'Issue 1', '<p>Hi</p>', 'sending', 'news@acme.example', 2
              )
            `;

            const unsubEmail = "erased-unsub@example.com";
            const unsubHash = computeSuppressionEmailHash(orgKey, unsubEmail);

            yield* sql`
              insert into campaign_recipients (
                organization_id, campaign_id, contact_id, email, email_hash, batch, status, provider_message_id
              ) values (
                ${ORG_ID}, ${CAMPAIGN_ID}, ${CONTACT_1}, null, ${unsubHash}, 0, 'sent', 'msg-erased-unsub'
              )
            `;

            yield* feedback
              .recordUnsubscribe(
                {
                  expiresAt: DateTime.add(NOW, { hours: 1 }),
                  id: "unsub-erased-1",
                },
                {
                  providerMessageId: "msg-erased-unsub",
                  recipient: unsubEmail,
                }
              )
              .pipe(inOrg);

            const [unsubSup] = yield* sql<{
              readonly email: string | null;
              readonly email_hash: string | null;
              readonly reason: string;
            }>`
              select email, email_hash, reason
              from suppressions
              where organization_id = ${ORG_ID}
                and email_hash = ${unsubHash}
            `;

            assert.isNull(unsubSup?.email);
            assert.strictEqual(unsubSup?.email_hash, unsubHash);
            assert.strictEqual(unsubSup?.reason, "unsubscribed");

            const confirmEmail = "erased-confirm-bounce@example.com";

            const confirmHash = computeSuppressionEmailHash(
              orgKey,
              confirmEmail
            );

            yield* confirmations
              .recordSyncBounce({
                contactId: CONTACT_2,
                email: confirmEmail,
                kind: "hard-bounce",
              })
              .pipe(inOrg);

            const [confirmSup] = yield* sql<{
              readonly email: string | null;
              readonly reason: string;
            }>`
              select email, reason
              from suppressions
              where organization_id = ${ORG_ID}
                and email_hash = ${confirmHash}
            `;

            assert.isNull(confirmSup?.email);
            assert.strictEqual(confirmSup?.reason, "hard-bounce");

            const campEmail = "erased-camp-sync-bounce@example.com";
            const campHash = computeSuppressionEmailHash(orgKey, campEmail);

            yield* sql`
              insert into campaign_recipients (
                organization_id, campaign_id, contact_id, email, email_hash, batch, status
              ) values (
                ${ORG_ID}, ${CAMPAIGN_ID}, ${CONTACT_2}, null, ${campHash}, 0, 'sending'
              )
            `;

            yield* campaigns
              .recordOutcomesBatch(CAMPAIGN_ID, [
                {
                  contactId: CONTACT_2,
                  failed: new SendFailed({
                    detail: "550 5.1.1 User unknown",
                    reason: "rejected",
                  }),
                  syncBounce: "hard-bounce",
                },
              ])
              .pipe(inOrg);

            const [campSup] = yield* sql<{
              readonly email: string | null;
              readonly reason: string;
            }>`
              select email, reason
              from suppressions
              where organization_id = ${ORG_ID}
                and email_hash = ${campHash}
            `;

            assert.isNull(campSup?.email);
            assert.strictEqual(campSup?.reason, "hard-bounce");
          }).pipe(Effect.provide(repos));
        })
    );

    test.effect(
      "counts erased 7-day soft bounces and preserves ascending-id lock order in suppression-rules (S17-1, S17-2)",
      () =>
        Effect.gen(function* testSoftBounceThresholdAndLockOrder() {
          const url = yield* migratedDatabase;
          const repos = buildReposForUrl(url);

          yield* Effect.gen(function* runSuppressionRuleChecks() {
            const sql = yield* SqlClient.SqlClient;
            const db = yield* Database;
            const cipher = yield* CredentialCipher;
            const random = yield* SecureRandom.SecureRandom;

            yield* sql`
              insert into organizations (id, name)
              values (${ORG_ID}, 'Soft Bounce Org')
            `;
            yield* sql`
              insert into campaigns (
                id, organization_id, subject, html, status, from_email
              ) values
                ('cmp_01h455vb4pex5vsknk084sn081', ${ORG_ID}, 'C1', '<p>1</p>', 'sent', 'a@acme.example'),
                ('cmp_01h455vb4pex5vsknk084sn082', ${ORG_ID}, 'C2', '<p>2</p>', 'sent', 'a@acme.example'),
                ('cmp_01h455vb4pex5vsknk084sn083', ${ORG_ID}, 'C3', '<p>3</p>', 'sent', 'a@acme.example')
            `;

            const orgKey = yield* getOrCreateOrganizationSuppressionHashKey(
              db,
              cipher,
              random,
              ORG_ID
            );

            const email = "soft-threshold@example.com";
            const emailHash = computeSuppressionEmailHash(orgKey, email);

            yield* sql`
              insert into campaign_recipients (
                organization_id, campaign_id, contact_id, email, email_hash, batch, status, soft_bounced_at
              ) values
                (${ORG_ID}, 'cmp_01h455vb4pex5vsknk084sn081', ${CONTACT_1}, null, ${emailHash}, 0, 'sent', now() - interval '2 days'),
                (${ORG_ID}, 'cmp_01h455vb4pex5vsknk084sn082', ${CONTACT_1}, null, ${emailHash}, 0, 'sent', now() - interval '1 day'),
                (${ORG_ID}, 'cmp_01h455vb4pex5vsknk084sn083', ${CONTACT_2}, ${email}, ${emailHash}, 0, 'sent', now())
            `;

            yield* suppressAddressesForFeedbackBatch(
              db,
              orgKey,
              random,
              ORG_ID,
              [{ email, kind: "soft-bounce" }]
            );

            const [sup] = yield* sql<{ readonly reason: string }>`
              select reason
              from suppressions
              where organization_id = ${ORG_ID}
                and email_hash = ${emailHash}
            `;

            assert.strictEqual(sup?.reason, "soft-bounce");

            const hashHigh = "f".repeat(64);
            const hashLow = "0".repeat(64);

            yield* sql`
              insert into suppressions (id, organization_id, email, email_hash, reason)
              values
                ('sup_01000000000000000000000001', ${ORG_ID}, null, ${hashHigh}, 'manual'),
                ('sup_01000000000000000000000002', ${ORG_ID}, null, ${hashLow}, 'manual')
            `;

            yield* suppressErasedHashesForFeedbackBatch(db, random, ORG_ID, [
              { emailHash: hashHigh, kind: "hard-bounce" },
              { emailHash: hashLow, kind: "complaint" },
            ]);

            const upgraded = yield* sql<{
              readonly email_hash: string;
              readonly reason: string;
            }>`
              select email_hash, reason
              from suppressions
              where organization_id = ${ORG_ID}
                and email_hash in (${hashHigh}, ${hashLow})
              order by id asc
            `;

            assert.deepStrictEqual(
              upgraded.map((row) => [row.email_hash, row.reason]),
              [
                [hashHigh, "hard-bounce"],
                [hashLow, "complaint"],
              ]
            );
          }).pipe(Effect.provide(repos));
        })
    );

    test.effect(
      "keeps retryingCount intact on Attempt 2+ retryable failure (F2-01) and executes import batch in parent-first lock order (F2-02)",
      () =>
        Effect.gen(function* testRetryingCountAndImportOrder() {
          const url = yield* migratedDatabase;
          const repos = buildReposForUrl(url);

          yield* Effect.gen(function* runChecks() {
            const sql = yield* SqlClient.SqlClient;
            const connections = yield* ProviderConnections;
            const imports = yield* ContactImports;

            yield* sql`
              insert into users (id, name, email)
              values (${OWNER_ID}, 'Owner', 'owner@example.com')
            `;
            yield* sql`
              insert into organizations (id, name)
              values (${ORG_ID}, 'Sync Org')
            `;
            yield* sql`
              insert into members (id, organization_id, user_id, role)
              values ('mem_v013_owner', ${ORG_ID}, ${OWNER_ID}, 'owner')
            `;
            yield* sql`
              insert into provider_connections (
                id, organization_id, name, provider, settings, from_email,
                credentials, credentials_key_version,
                suppression_sync_enabled, suppression_sync_retrying_count
              ) values (
                ${CONN_ID}, ${ORG_ID}, 'SES', 'ses',
                '{"region":"us-east-1"}'::jsonb, 'news@acme.example',
                'sealed-placeholder', 1, true, 1
              )
            `;

            yield* sql`create schema if not exists pgboss`;
            yield* sql`
              create table if not exists pgboss.job (
                id uuid primary key,
                name text not null,
                group_id text,
                data jsonb,
                state text not null
              )
            `;
            yield* sql`
              insert into pgboss.job (id, name, group_id, data, state)
              values (
                '00000000-0000-0000-0000-000000000001',
                'provider-suppression-sync',
                ${ORG_ID},
                ${JSON.stringify({ providerConnectionId: CONN_ID })}::jsonb,
                'active'
              )
            `;

            yield* (
              connections.recordSuppressionSyncFailure?.(CONN_ID, {
                at: NOW,
                error: "Attempt 2 transient throttling",
                retryingDelta: 0,
                stillRetrying: true,
              }) ??
              Effect.die(new Error("Missing recordSuppressionSyncFailure"))
            ).pipe(inOrg);

            const [afterAttempt2] = yield* sql<{
              readonly suppression_sync_retrying_count: number;
            }>`
              select suppression_sync_retrying_count
              from provider_connections
              where id = ${CONN_ID}
            `;

            assert.strictEqual(
              afterAttempt2?.suppression_sync_retrying_count,
              1
            );

            yield* (
              connections.recordSuppressionSyncFailure?.(CONN_ID, {
                at: NOW,
                error: "Final attempt exhausted",
                retryingDelta: -1,
                stillRetrying: false,
              }) ??
              Effect.die(new Error("Missing recordSuppressionSyncFailure"))
            ).pipe(inOrg);

            const [afterFinal] = yield* sql<{
              readonly suppression_sync_retrying_count: number;
            }>`
              select suppression_sync_retrying_count
              from provider_connections
              where id = ${CONN_ID}
            `;

            assert.strictEqual(afterFinal?.suppression_sync_retrying_count, 0);

            yield* sql`
              insert into lists (id, organization_id, name)
              values (${LIST_ID}, ${ORG_ID}, 'Import List')
            `;

            const csv = [
              "email,tags,status",
              "mixed@example.com,vip,subscribed",
              "mixed@example.com,vip,bounced",
            ].join("\n");

            const created = yield* imports
              .createFromStream(
                "mixed.csv",
                Stream.fromIterable([new TextEncoder().encode(csv)])
              )
              .pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

            yield* sql`
              update contact_import_rows
              set disposition = case row_number when 2 then 'hard_bounce' else 'subscribed' end
              where import_id = ${created.id}
            `;

            yield* imports
              .start(
                created.id,
                [LIST_ID],
                { emailColumn: 0, fields: {}, tagsColumn: 1 },
                () => Effect.void,
                true
              )
              .pipe(asMemberOf(ORG_ID, "owner"), asSignedIn());

            const result = yield* imports
              .processNextBatch(
                created.id,
                50,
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

            assert.isFalse(result.hasMore);
            assert.lengthOf(result.suppressedEntries ?? [], 1);

            const [subRow] = yield* sql<{ readonly cnt: number }>`
              select count(*)::int as cnt
              from subscriptions
              where organization_id = ${ORG_ID}
            `;

            assert.strictEqual(subRow?.cnt, 0);
          }).pipe(Effect.provide(repos));
        })
    );

    test.effect(
      "guards repeat signup upgrades (F1-01), falls back and backfills partial tracking counts (F2-03), links opted-out identify refs (S13-02), and atomically checks membership on MCP OAuth exchange (S15-1)",
      () =>
        Effect.gen(function* testSignupTrackingIdentifyAndMcp() {
          const url = yield* migratedDatabase;
          const repos = buildReposForUrl(url);

          yield* Effect.gen(function* runChecks() {
            const sql = yield* SqlClient.SqlClient;
            const signupForms = yield* SignupForms;
            const confirmations = yield* Confirmations;
            const campaigns = yield* Campaigns;
            const contacts = yield* Contacts;
            const mcpOAuth = yield* McpOAuthStore;

            yield* sql`
              insert into users (id, name, email, two_factor_enabled)
              values (${OWNER_ID}, 'Owner', 'owner@example.com', false)
            `;
            yield* sql`
              insert into organizations (id, name, require_two_factor)
              values (${ORG_ID}, 'Mixed Guard Org', false)
            `;
            yield* sql`
              insert into members (id, organization_id, user_id, role)
              values ('mem_v013_mixed', ${ORG_ID}, ${OWNER_ID}, 'owner')
            `;
            yield* sql`
              insert into lists (
                id, organization_id, name, double_opt_in, signup_form_enabled, signup_form_slug
              ) values (
                ${LIST_ID}, ${ORG_ID}, 'Newsletter', true, true, 'mixed-guard-news'
              )
            `;
            yield* sql`
              insert into contacts (id, organization_id, email)
              values (${CONTACT_1}, ${ORG_ID}, 'implied@example.com')
            `;
            yield* sql`
              insert into subscriptions (
                id, organization_id, list_id, contact_id, status, legal_basis
              ) values (
                'sub_implied_1', ${ORG_ID}, ${LIST_ID}, ${CONTACT_1}, 'subscribed', 'implied_purchase'
              )
            `;

            let pendingCalls = 0;

            yield* signupForms.subscribe(
              "mixed-guard-news",
              "implied@example.com",
              [],
              () =>
                Effect.sync(() => {
                  pendingCalls += 1;
                }),
              EMPTY_CONSENT_PROOF,
              undefined,
              undefined,
              { trackingOptIn: false }
            );

            yield* signupForms.subscribe(
              "mixed-guard-news",
              "implied@example.com",
              [],
              () =>
                Effect.sync(() => {
                  pendingCalls += 1;
                }),
              EMPTY_CONSENT_PROOF,
              undefined,
              undefined,
              { locale: "fr", trackingOptIn: true }
            );

            assert.strictEqual(pendingCalls, 1);

            const [pendingStateRow] = yield* sql<{
              readonly pending_signup_state: {
                readonly locale?: string;
                readonly trackingOptIn?: boolean;
                readonly upgradeToExpress?: boolean;
              } | null;
            }>`
              select pending_signup_state
              from subscriptions
              where id = 'sub_implied_1'
            `;

            assert.strictEqual(
              pendingStateRow?.pending_signup_state?.upgradeToExpress,
              true
            );
            assert.isUndefined(
              pendingStateRow?.pending_signup_state?.trackingOptIn
            );

            const confirmOutcome = yield* confirmations
              .confirm(LIST_ID, CONTACT_1)
              .pipe(inOrg);

            assert.strictEqual(confirmOutcome, "confirmed");

            yield* sql`
              insert into campaigns (
                id, organization_id, subject, html, status, from_email, track_opens, track_clicks, sent_at
              ) values (
                ${CAMPAIGN_ID}, ${ORG_ID}, 'In-flight', '<p>Hi</p>', 'sent',
                'news@acme.example', true, true, '2025-01-01T00:00:00Z'
              )
            `;
            yield* sql`
              insert into campaign_totals (
                organization_id, campaign_id, sent, tracked_delivered, untracked_delivered
              ) values (
                ${ORG_ID}, ${CAMPAIGN_ID}, 3, 1, 0
              )
            `;
            yield* sql`
              insert into campaign_recipients (
                organization_id, campaign_id, contact_id, email, batch, status, open_tracking_enabled, click_tracking_enabled
              ) values
                (${ORG_ID}, ${CAMPAIGN_ID}, 'cnt_01h455vb4pex5vsknk084sn091', 't1@example.com', 0, 'sent', true, true),
                (${ORG_ID}, ${CAMPAIGN_ID}, 'cnt_01h455vb4pex5vsknk084sn092', 't2@example.com', 0, 'sent', true, true),
                (${ORG_ID}, ${CAMPAIGN_ID}, 'cnt_01h455vb4pex5vsknk084sn093', 'u1@example.com', 0, 'sent', false, false)
            `;

            const reportBeforePrune = yield* campaigns
              .report(CAMPAIGN_ID)
              .pipe(inOrg);

            assert.strictEqual(reportBeforePrune.trackedDeliveredCount, 2);
            assert.strictEqual(reportBeforePrune.untrackedDeliveredCount, 1);

            yield* campaigns.pruneExpiredRecipients(
              DateTime.makeUnsafe("2026-01-01T00:00:00.000Z")
            );

            const [backfilledTotals] = yield* sql<{
              readonly tracked_delivered: number;
              readonly untracked_delivered: number;
            }>`
              select tracked_delivered, untracked_delivered
              from campaign_totals
              where campaign_id = ${CAMPAIGN_ID}
            `;

            assert.strictEqual(backfilledTotals?.tracked_delivered, 2);
            assert.strictEqual(backfilledTotals?.untracked_delivered, 1);

            yield* sql`
              insert into contacts (id, organization_id, email, opted_out_at)
              values (${CONTACT_2}, ${ORG_ID}, 'opted-out-cm@example.com', now())
            `;

            yield* contacts
              .identify({
                consentManagerRef: {
                  consentManagerId: "cm_india_demo",
                  externalRef: "ref_opted_out_1",
                },
                listIds: [LIST_ID],
                onPending: () => Effect.void,
                target: { email: "opted-out-cm@example.com", kind: "email" },
                traits: {},
              })
              .pipe(inOrg);

            const linkedEvents = yield* sql<{
              readonly action: string;
              readonly consent_manager_id: string | null;
              readonly external_ref: string | null;
            }>`
              select action, consent_manager_id, external_ref
              from contact_consent_events
              where organization_id = ${ORG_ID}
                and contact_id = ${CONTACT_2}
            `;

            assert.lengthOf(linkedEvents, 1);
            assert.strictEqual(
              linkedEvents[0]?.action,
              "consent_manager_linked"
            );
            assert.strictEqual(
              linkedEvents[0]?.consent_manager_id,
              "cm_india_demo"
            );
            assert.strictEqual(
              linkedEvents[0]?.external_ref,
              "ref_opted_out_1"
            );

            const codeHash = "1".repeat(64);
            const accessHash = "2".repeat(64);
            const refreshHash = "3".repeat(64);

            yield* mcpOAuth.createAuthorizationCode({
              clientHost: "client.example.com",
              clientId: "https://client.example.com/oauth.json",
              clientName: "Test Client",
              codeChallenge: "challenge_val_000000000000000000000000000000",
              codeHash,
              expiresAt: DateTime.add(NOW, { minutes: 5 }),
              organizationId: ORG_ID,
              redirectUri: "https://client.example.com/cb",
              scopes: ["mcp:read"],
              userId: OWNER_ID,
            });

            yield* sql`
              update organizations
              set require_two_factor = true
              where id = ${ORG_ID}
            `;

            const exchangeFn = mcpOAuth.exchangeAuthorizationCodeForGrant;

            assert.isDefined(exchangeFn);

            if (exchangeFn !== undefined) {
              const blocked = yield* exchangeFn({
                accessTokenExpiresAt: DateTime.add(NOW, { hours: 1 }),
                accessTokenHash: accessHash,
                clientId: "https://client.example.com/oauth.json",
                codeChallenge: "challenge_val_000000000000000000000000000000",
                codeHash,
                now: NOW,
                redirectUri: "https://client.example.com/cb",
                refreshTokenExpiresAt: DateTime.add(NOW, { days: 30 }),
                refreshTokenHash: refreshHash,
              });

              assert.isTrue(Option.isNone(blocked));

              const [grantCount] = yield* sql<{ readonly cnt: number }>`
                select count(*)::int as cnt
                from mcp_oauth_tokens
                where organization_id = ${ORG_ID}
              `;

              assert.strictEqual(grantCount?.cnt, 0);

              yield* sql`
                update organizations
                set require_two_factor = false
                where id = ${ORG_ID}
              `;

              const replayedAfterPolicyCleared = yield* exchangeFn({
                accessTokenExpiresAt: DateTime.add(NOW, { hours: 1 }),
                accessTokenHash: accessHash,
                clientId: "https://client.example.com/oauth.json",
                codeChallenge: "challenge_val_000000000000000000000000000000",
                codeHash,
                now: NOW,
                redirectUri: "https://client.example.com/cb",
                refreshTokenExpiresAt: DateTime.add(NOW, { days: 30 }),
                refreshTokenHash: refreshHash,
              });

              assert.isTrue(Option.isNone(replayedAfterPolicyCleared));
            }
          }).pipe(Effect.provide(repos));
        })
    );
  }
);
