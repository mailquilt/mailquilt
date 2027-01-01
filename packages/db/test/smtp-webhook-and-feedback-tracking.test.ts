import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import {
  asMemberOf,
  asSignedIn,
  Campaigns,
  Confirmations,
  CredentialCipher,
  DeliveryFeedback,
  ProviderConnections,
  Sessions,
  SmtpBounceMailboxes,
} from "@repo/core";
import type { CampaignDraft } from "@repo/domain";
import {
  CampaignHtml,
  CampaignSubject,
  ContactIdSchema,
  ListIdSchema,
  MailAddress,
  OrganizationIdSchema,
  ProviderConnectionName,
  SAMPLE_FIRST_MIN_RECIPIENTS,
  SmtpHost,
  SmtpPort,
  UserIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option, Redacted } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";

import { Database, DatabaseLive } from "../src/database.ts";
import {
  computeSuppressionEmailHash,
  getOrganizationSuppressionHashKeyIfPresent,
} from "../src/helpers/suppression-hash.ts";
import { upsertSuppressionsBatch } from "../src/helpers/suppression-rules.ts";
import { CampaignsLive } from "../src/repositories/campaigns.ts";
import { ConfirmationsLive } from "../src/repositories/confirmations.ts";
import { DeliveryFeedbackLive } from "../src/repositories/delivery-feedback.ts";
import { OrganizationsLive } from "../src/repositories/organizations.ts";
import { ProviderConnectionsLive } from "../src/repositories/provider-connections.ts";
import { RateLimiterLive } from "../src/repositories/rate-limiter.ts";
import { SmtpBounceMailboxesLive } from "../src/repositories/smtp-bounce-mailboxes.ts";
import { migratedDatabase, PostgresLive } from "./postgres.ts";

const OWNER_ID = UserIdSchema.make("usr_smtp_webhook_owner");
const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const MEMBER_ID = "mem_01h455vb4pex5vsknk084sn02q";
const FROM_EMAIL = MailAddress.make("news@acme.example");
const FROM_NAME = "Acme News";
const NOW = DateTime.makeUnsafe("2026-12-21T05:00:00.000Z");

const setupLayer = () =>
  Effect.gen(function* setup() {
    const url = yield* migratedDatabase;
    const pg = PgClient.layer({ url: Redacted.make(url) });
    const database = DatabaseLive.pipe(Layer.provideMerge(pg));
    const sealedAads: string[] = [];
    const openedAads: string[] = [];

    const cipher = Layer.succeed(CredentialCipher, {
      newestKeyVersion: 1,
      open: (sealed, aad) => {
        openedAads.push(aad);

        if (!sealed.value.startsWith(`${aad}::`)) {
          return Effect.die(new Error(`Unexpected AAD: ${aad}`));
        }

        return Effect.succeed(
          Redacted.make(sealed.value.slice(`${aad}::`.length))
        );
      },
      seal: (plain, aad) => {
        sealedAads.push(aad);

        return Effect.succeed({
          keyVersion: 1,
          value: `${aad}::${Redacted.value(plain)}`,
        });
      },
    });

    const sessions = Layer.succeed(Sessions, {
      currentUser: Effect.succeed(
        Option.some({
          email: "owner@acme.example",
          id: OWNER_ID,
          ipAddress: Option.none(),
          signedInAt: NOW,
        })
      ),
    });

    const repos = Layer.mergeAll(
      pg,
      database,
      cipher,
      sessions,
      SecureRandom.layerWebCrypto,
      OrganizationsLive.pipe(
        Layer.provide(Layer.mergeAll(database, cipher)),
        Layer.provide(SecureRandom.layerWebCrypto)
      ),
      RateLimiterLive.pipe(Layer.provide(database)),
      ProviderConnectionsLive.pipe(
        Layer.provide(database),
        Layer.provide(cipher),
        Layer.provide(SecureRandom.layerWebCrypto)
      ),
      SmtpBounceMailboxesLive.pipe(
        Layer.provide(database),
        Layer.provide(cipher)
      ),
      CampaignsLive.pipe(
        Layer.provide(database),
        Layer.provide(cipher),
        Layer.provide(SecureRandom.layerWebCrypto)
      ),
      ConfirmationsLive.pipe(
        Layer.provide(database),
        Layer.provide(cipher),
        Layer.provide(SecureRandom.layerWebCrypto)
      ),
      DeliveryFeedbackLive.pipe(
        Layer.provide(database),
        Layer.provide(cipher),
        Layer.provide(SecureRandom.layerWebCrypto)
      )
    );

    return { openedAads, repos, sealedAads };
  });

const seedBase = Effect.gen(function* seed() {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into users (id, name, email, email_verified)
    values (${OWNER_ID}, 'Owner', 'owner@acme.example', true)
  `;
  yield* sql`
    insert into organizations (id, name, postal_address)
    values (${ORG_ID}, 'Acme', '1 Main St, Springfield')
  `;
  yield* sql`
    insert into members (id, organization_id, user_id, role)
    values (${MEMBER_ID}, ${ORG_ID}, ${OWNER_ID}, 'owner')
  `;
  yield* sql`
    insert into lists (id, organization_id, name)
    values (${LIST_ID}, ${ORG_ID}, 'Newsletter')
  `;
});

const seedSubscribers = (count: number) =>
  Effect.gen(function* seedContacts() {
    const sql = yield* SqlClient.SqlClient;

    yield* sql`
      insert into contacts (id, organization_id, email)
      select
        'cnt_test_' || lpad(g::text, 4, '0'),
        ${ORG_ID},
        'reader' || g::text || '@example.test'
      from generate_series(1, ${count}) as g
    `;
    yield* sql`
      insert into subscriptions (id, organization_id, list_id, contact_id, status)
      select
        'sub_test_' || lpad(g::text, 4, '0'),
        ${ORG_ID},
        ${LIST_ID},
        'cnt_test_' || lpad(g::text, 4, '0'),
        'subscribed'
      from generate_series(1, ${count}) as g
    `;
  });

const makeDraft = (
  providerConnectionId: typeof CampaignDraft.Type.providerConnectionId,
  sampleFirst: boolean
) =>
  ({
    from: { email: FROM_EMAIL, name: FROM_NAME },
    html: CampaignHtml.make("<p>Hello world</p>"),
    listIds: [LIST_ID],
    providerConnectionId,
    sampleFirst,
    subject: CampaignSubject.make("Weekly digest"),
  }) satisfies typeof CampaignDraft.Type;

const CHECKED_SEND = {
  fromEmail: FROM_EMAIL,
  trackClicks: false,
  trackOpens: false,
};

const runAsOwner = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    asMemberOf(ORG_ID, "owner"),
    asSignedIn(() => Effect.void)
  );

layer(PostgresLive, { timeout: "2 minutes" })(
  "SMTP webhook secret and Campaign feedback tracking",
  (test) => {
    test.effect(
      "saves, opens with row-bound AAD, removes, and clears SMTP webhook secret on provider switch",
      () =>
        Effect.gen(function* verifyWebhookSecretLifecycle() {
          const { openedAads, repos, sealedAads } = yield* setupLayer();

          yield* seedBase.pipe(Effect.provide(repos));

          yield* Effect.gen(function* run() {
            const sql = yield* SqlClient.SqlClient;
            const connections = yield* ProviderConnections;
            const mailboxes = yield* SmtpBounceMailboxes;

            const smtp = yield* connections.create({
              credentials: Option.none(),
              emailsPerMinute: Option.none(),
              from: { email: FROM_EMAIL, name: FROM_NAME },
              name: ProviderConnectionName.make("SMTP Relay"),
              provider: "smtp",
              smtp: {
                host: SmtpHost.make("smtp.acme.example"),
                port: SmtpPort.make(587),
                security: "starttls",
              },
            });

            if (smtp.provider !== "smtp") {
              assert.fail("Expected SMTP connection");
            }

            assert.isFalse(smtp.webhookConfigured);

            const emptySecret = yield* connections.withSmtpWebhookSecret(
              smtp.id
            );

            assert.isTrue(Option.isNone(emptySecret));

            yield* mailboxes.upsert({
              credentials: {
                password: Redacted.make("imap-secret"),
                username: Redacted.make("bounces@acme.example"),
              },
              folder: "INBOX",
              host: SmtpHost.make("imap.acme.example"),
              now: NOW,
              port: SmtpPort.make(993),
              providerConnectionId: smtp.id,
              returnPath: null,
              security: "tls",
              useVerp: false,
            });

            const saved = yield* connections.saveSmtpWebhookSecret(
              smtp.id,
              Redacted.make("whsec_super_secret")
            );

            assert.isTrue(saved.webhookConfigured);
            assert.isNotNull(saved.bounceMailbox);

            const expectedAad = `provider_connections_smtp_webhook:${ORG_ID}:${smtp.id}`;

            assert.isTrue(sealedAads.includes(expectedAad));

            const loaded = yield* connections.get(smtp.id);

            assert.strictEqual(loaded.provider, "smtp");

            if (loaded.provider === "smtp") {
              assert.isTrue(loaded.webhookConfigured);
              assert.isNotNull(loaded.bounceMailbox);
            }

            const opened = yield* connections.withSmtpWebhookSecret(smtp.id);

            assert.isTrue(Option.isSome(opened));

            if (Option.isSome(opened)) {
              assert.strictEqual(
                Redacted.value(opened.value),
                "whsec_super_secret"
              );
            }

            assert.isTrue(openedAads.includes(expectedAad));

            const removed = yield* connections.removeSmtpWebhookSecret(smtp.id);

            assert.isFalse(removed.webhookConfigured);
            assert.isNotNull(removed.bounceMailbox);

            const afterRemove = yield* connections.withSmtpWebhookSecret(
              smtp.id
            );

            assert.isTrue(Option.isNone(afterRemove));

            yield* connections.saveSmtpWebhookSecret(
              smtp.id,
              Redacted.make("whsec_to_be_cleared")
            );

            const switched = yield* connections.update(smtp.id, {
              credentials: {
                apiKey: Redacted.make("sg-api-key"),
              },
              emailsPerMinute: "keep",
              from: { email: FROM_EMAIL, name: FROM_NAME },
              name: ProviderConnectionName.make("SendGrid Now"),
              provider: "sendgrid",
            });

            assert.strictEqual(switched.provider, "sendgrid");

            const [rawRow] = yield* sql<{
              readonly secret: string | null;
              readonly version: number | null;
            }>`
              select
                smtp_webhook_secret as secret,
                smtp_webhook_secret_key_version as version
              from provider_connections
              where id = ${smtp.id}
            `;

            assert.isNull(rawRow?.secret);
            assert.isNull(rawRow?.version);

            const nonSmtpSave = yield* Effect.result(
              connections.saveSmtpWebhookSecret(
                smtp.id,
                Redacted.make("should-fail")
              )
            );

            assert.strictEqual(nonSmtpSave._tag, "Failure");

            if (nonSmtpSave._tag === "Failure") {
              assert.strictEqual(
                nonSmtpSave.failure._tag,
                "ProviderConnectionNotFound"
              );
            }

            const nonSmtpRead = yield* Effect.result(
              connections.withSmtpWebhookSecret(smtp.id)
            );

            assert.strictEqual(nonSmtpRead._tag, "Failure");

            if (nonSmtpRead._tag === "Failure") {
              assert.strictEqual(
                nonSmtpRead.failure._tag,
                "ProviderConnectionNotFound"
              );
            }

            const badPair = yield* Effect.result(sql`
              update provider_connections
              set smtp_webhook_secret = 'only-secret'
              where id = ${smtp.id}
            `);

            assert.strictEqual(badPair._tag, "Failure");

            const badProvider = yield* Effect.result(sql`
              update provider_connections
              set smtp_webhook_secret = 'secret', smtp_webhook_secret_key_version = 1
              where id = ${smtp.id}
            `);

            assert.strictEqual(badProvider._tag, "Failure");
          }).pipe(runAsOwner, Effect.provide(repos));
        })
    );

    test.effect(
      "enforces connection-level feedback capability for SendGrid, plain SMTP, webhook SMTP, and bounce-mailbox SMTP",
      () =>
        Effect.gen(function* verifyCampaignFeedbackTracking() {
          const { repos } = yield* setupLayer();

          yield* seedBase.pipe(Effect.provide(repos));
          yield* seedSubscribers(SAMPLE_FIRST_MIN_RECIPIENTS).pipe(
            Effect.provide(repos)
          );

          yield* Effect.gen(function* run() {
            const sql = yield* SqlClient.SqlClient;
            const connections = yield* ProviderConnections;
            const mailboxes = yield* SmtpBounceMailboxes;
            const campaigns = yield* Campaigns;

            const sendgridUnconfigured = yield* connections.create({
              credentials: { apiKey: Redacted.make("sg-key") },
              emailsPerMinute: Option.none(),
              from: { email: FROM_EMAIL, name: FROM_NAME },
              name: ProviderConnectionName.make("SendGrid unconfigured"),
              provider: "sendgrid",
              sendgrid: { webhookConfigured: false, webhookId: null },
            });

            const sgUnconfiguredDraft = yield* campaigns.create(
              makeDraft(sendgridUnconfigured.id, true)
            );

            assert.isFalse(sgUnconfiguredDraft.sampleFirst);

            const sgUnconfiguredStarted = yield* campaigns.startSending(
              sgUnconfiguredDraft.id,
              50,
              CHECKED_SEND,
              () => Effect.void
            );

            assert.isFalse(sgUnconfiguredStarted.sampleFirst);
            assert.isNull(sgUnconfiguredStarted.sampleSize);

            const sgUnconfiguredReport = yield* campaigns.report(
              sgUnconfiguredDraft.id
            );

            assert.isFalse(sgUnconfiguredReport.feedbackTracked);

            const sendgrid = yield* connections.create({
              credentials: { apiKey: Redacted.make("sg-key-configured") },
              emailsPerMinute: Option.none(),
              from: { email: FROM_EMAIL, name: FROM_NAME },
              name: ProviderConnectionName.make("SendGrid"),
              provider: "sendgrid",
              sendgrid: { webhookConfigured: true, webhookId: "wh_sg_1" },
            });

            const sgDraft = yield* campaigns.create(
              makeDraft(sendgrid.id, true)
            );

            assert.isTrue(sgDraft.sampleFirst);

            const sgStarted = yield* campaigns.startSending(
              sgDraft.id,
              50,
              CHECKED_SEND,
              () => Effect.void
            );

            assert.isTrue(sgStarted.sampleFirst);
            assert.isNotNull(sgStarted.sampleSize);

            const sgReport = yield* campaigns.report(sgDraft.id);

            assert.isTrue(sgReport.feedbackTracked);
            assert.strictEqual(sgReport.failed, 0);

            const plainSmtp = yield* connections.create({
              credentials: Option.none(),
              emailsPerMinute: Option.none(),
              from: { email: FROM_EMAIL, name: FROM_NAME },
              name: ProviderConnectionName.make("Plain SMTP"),
              provider: "smtp",
              smtp: {
                host: SmtpHost.make("plain.acme.example"),
                port: SmtpPort.make(587),
                security: "starttls",
              },
            });

            const plainDraft = yield* campaigns.create(
              makeDraft(plainSmtp.id, true)
            );

            assert.isFalse(plainDraft.sampleFirst);

            const plainUpdated = yield* campaigns.update(
              plainDraft.id,
              makeDraft(plainSmtp.id, true)
            );

            assert.isFalse(plainUpdated.sampleFirst);

            yield* campaigns.startSending(
              plainDraft.id,
              50,
              CHECKED_SEND,
              () => Effect.void
            );

            yield* sql`
              update campaigns set recipients_failed = 3 where id = ${plainDraft.id}
            `;
            yield* sql`
              insert into campaign_totals (
                organization_id,
                campaign_id,
                sent,
                bounced,
                hard_bounced,
                sync_bounced
              )
              values (${ORG_ID}, ${plainDraft.id}, 10, 2, 2, 2)
            `;

            const plainReport = yield* campaigns.report(plainDraft.id);

            assert.isFalse(plainReport.feedbackTracked);
            assert.strictEqual(plainReport.failed, 3);
            assert.strictEqual(plainReport.bounced, 2);

            const webhookSmtp = yield* connections.create({
              credentials: Option.none(),
              emailsPerMinute: Option.none(),
              from: { email: FROM_EMAIL, name: FROM_NAME },
              name: ProviderConnectionName.make("Webhook SMTP"),
              provider: "smtp",
              smtp: {
                host: SmtpHost.make("webhook.acme.example"),
                port: SmtpPort.make(587),
                security: "starttls",
              },
            });

            yield* connections.saveSmtpWebhookSecret(
              webhookSmtp.id,
              Redacted.make("whsec_feedback_test")
            );

            const webhookDraft = yield* campaigns.create(
              makeDraft(webhookSmtp.id, true)
            );

            assert.isTrue(webhookDraft.sampleFirst);

            const webhookStarted = yield* campaigns.startSending(
              webhookDraft.id,
              50,
              CHECKED_SEND,
              () => Effect.void
            );

            assert.isTrue(webhookStarted.sampleFirst);
            assert.isNotNull(webhookStarted.sampleSize);

            const webhookReport = yield* campaigns.report(webhookDraft.id);

            assert.isTrue(webhookReport.feedbackTracked);

            const mailboxSmtp = yield* connections.create({
              credentials: Option.none(),
              emailsPerMinute: Option.none(),
              from: { email: FROM_EMAIL, name: FROM_NAME },
              name: ProviderConnectionName.make("Mailbox SMTP"),
              provider: "smtp",
              smtp: {
                host: SmtpHost.make("mailbox.acme.example"),
                port: SmtpPort.make(587),
                security: "starttls",
              },
            });

            yield* mailboxes.upsert({
              credentials: {
                password: Redacted.make("imap-secret"),
                username: Redacted.make("bounces@acme.example"),
              },
              folder: "INBOX",
              host: SmtpHost.make("imap.acme.example"),
              now: NOW,
              port: SmtpPort.make(993),
              providerConnectionId: mailboxSmtp.id,
              returnPath: null,
              security: "tls",
              useVerp: false,
            });

            const mailboxDraft = yield* campaigns.create(
              makeDraft(mailboxSmtp.id, true)
            );

            assert.isTrue(mailboxDraft.sampleFirst);

            yield* mailboxes.remove(mailboxSmtp.id);

            const mailboxStarted = yield* campaigns.startSending(
              mailboxDraft.id,
              50,
              CHECKED_SEND,
              () => Effect.void
            );

            assert.isFalse(mailboxStarted.sampleFirst);
            assert.isNull(mailboxStarted.sampleSize);

            const mailboxReport = yield* campaigns.report(mailboxDraft.id);

            assert.isFalse(mailboxReport.feedbackTracked);

            yield* sql`
              update campaigns set feedback_tracked = null where id = ${plainDraft.id}
            `;
            const legacySyncOnlyReport = yield* campaigns.report(plainDraft.id);

            assert.isFalse(legacySyncOnlyReport.feedbackTracked);

            yield* sql`
              update campaign_totals set bounced = 3 where campaign_id = ${plainDraft.id}
            `;
            const legacyAsyncReport = yield* campaigns.report(plainDraft.id);

            assert.isTrue(legacyAsyncReport.feedbackTracked);
          }).pipe(runAsOwner, Effect.provide(repos));
        })
    );

    test.effect(
      "reclaims expired unpruned sns_messages rows, blocks active replays, and prunes expired rows in background maintenance",
      () =>
        Effect.gen(function* verifySnsReplayReclaimAndPrune() {
          const { repos } = yield* setupLayer();

          yield* seedBase.pipe(Effect.provide(repos));

          yield* Effect.gen(function* run() {
            const sql = yield* SqlClient.SqlClient;
            const feedback = yield* DeliveryFeedback;

            const activeExpiry = DateTime.add(DateTime.nowUnsafe(), {
              hours: 1,
            });

            const expiredAt = DateTime.subtract(DateTime.nowUnsafe(), {
              minutes: 5,
            });

            assert.isTrue(
              yield* feedback.claimMessage({
                expiresAt: activeExpiry,
                id: "msg-active-1",
              })
            );

            assert.isFalse(
              yield* feedback.claimMessage({
                expiresAt: activeExpiry,
                id: "msg-active-1",
              })
            );

            yield* sql`
              insert into sns_messages (organization_id, message_id, expires_at)
              values
                (${ORG_ID}, 'msg-expired-reclaim', ${DateTime.formatIso(expiredAt)}::timestamptz),
                (${ORG_ID}, 'msg-expired-prune', ${DateTime.formatIso(expiredAt)}::timestamptz)
            `;

            assert.isTrue(
              yield* feedback.claimMessage({
                expiresAt: activeExpiry,
                id: "msg-expired-reclaim",
              })
            );

            assert.isFalse(
              yield* feedback.claimMessage({
                expiresAt: activeExpiry,
                id: "msg-expired-reclaim",
              })
            );

            const [stillPresentBeforePrune] = yield* sql<{
              readonly count: number;
            }>`
              select count(*)::int as count
              from sns_messages
              where organization_id = ${ORG_ID}
                and message_id = 'msg-expired-prune'
            `;

            assert.strictEqual(stillPresentBeforePrune?.count, 1);

            const pruned = yield* feedback.pruneExpiredMessages(
              DateTime.nowUnsafe()
            );

            assert.strictEqual(pruned, 1);

            const [remaining] = yield* sql<{ readonly count: number }>`
              select count(*)::int as count
              from sns_messages
              where organization_id = ${ORG_ID}
            `;

            assert.strictEqual(remaining?.count, 2);
          }).pipe(runAsOwner, Effect.provide(repos));
        })
    );

    test.effect(
      "records batched feedback in one transaction with duplicate message IDs, soft+hard deduplication, recipient verification, and expired row reclamation",
      () =>
        Effect.gen(function* verifyRecordBatchSemantics() {
          const { repos } = yield* setupLayer();

          yield* seedBase.pipe(Effect.provide(repos));
          yield* seedSubscribers(10).pipe(Effect.provide(repos));

          yield* Effect.gen(function* run() {
            const sql = yield* SqlClient.SqlClient;
            const connections = yield* ProviderConnections;
            const campaigns = yield* Campaigns;
            const feedback = yield* DeliveryFeedback;

            const smtp = yield* connections.create({
              credentials: Option.none(),
              emailsPerMinute: Option.none(),
              from: { email: FROM_EMAIL, name: FROM_NAME },
              name: ProviderConnectionName.make("Batch Test SMTP"),
              provider: "smtp",
              smtp: {
                host: SmtpHost.make("batch.acme.example"),
                port: SmtpPort.make(587),
                security: "starttls",
              },
            });

            const draft = yield* campaigns.create(makeDraft(smtp.id, false));

            yield* campaigns.startSending(
              draft.id,
              50,
              CHECKED_SEND,
              () => Effect.void
            );

            yield* sql`
              update campaign_recipients
              set status = 'sent',
                  provider_message_id = '<msg-' || contact_id || '@acme.example>'
              where organization_id = ${ORG_ID}
                and campaign_id = ${draft.id}
            `;

            const activeExpiry = DateTime.add(DateTime.nowUnsafe(), {
              hours: 24,
            });

            const expiredAt = DateTime.subtract(DateTime.nowUnsafe(), {
              minutes: 10,
            });

            yield* sql`
              insert into sns_messages (organization_id, message_id, expires_at)
              values (${ORG_ID}, 'batch-expired-evt', ${DateTime.formatIso(expiredAt)}::timestamptz)
            `;

            const paused = yield* feedback.recordBatch([
              {
                feedback: {
                  expectedRecipient: "READER1@EXAMPLE.TEST",
                  kind: "soft-bounce",
                  providerMessageId: "msg-cnt_test_0001@acme.example",
                },
                message: { expiresAt: activeExpiry, id: "batch-evt-1" },
              },
              {
                feedback: {
                  expectedRecipient: "reader1@example.test",
                  kind: "hard-bounce",
                  providerMessageId: "<msg-cnt_test_0001@acme.example>",
                },
                message: { expiresAt: activeExpiry, id: "batch-evt-2" },
              },
              {
                feedback: {
                  expectedRecipient: "reader2@example.test",
                  kind: "complaint",
                  providerMessageId: "msg-cnt_test_0002@acme.example",
                },
                message: { expiresAt: activeExpiry, id: "batch-evt-2" },
              },
              {
                feedback: {
                  expectedRecipient: "wrong-person@example.test",
                  kind: "hard-bounce",
                  providerMessageId: "msg-cnt_test_0003@acme.example",
                },
                message: { expiresAt: activeExpiry, id: "batch-evt-3" },
              },
              {
                feedback: {
                  expectedRecipient: "reader4@example.test",
                  kind: "complaint",
                  providerMessageId: "msg-cnt_test_0004@acme.example",
                },
                message: { expiresAt: activeExpiry, id: "batch-expired-evt" },
              },
              {
                feedback: {
                  kind: "hard-bounce",
                  providerMessageId: "unknown-external-message-id",
                },
                message: { expiresAt: activeExpiry, id: "batch-evt-unknown" },
              },
            ]);

            assert.deepStrictEqual(paused, []);

            const report = yield* campaigns.report(draft.id);

            assert.strictEqual(report.bounced, 1);
            assert.strictEqual(report.softBounced, 1);
            assert.strictEqual(report.hardBounced, 1);
            assert.strictEqual(report.complained, 1);

            const suppressionRows = yield* sql<{
              readonly email: string;
              readonly reason: string;
            }>`
              select email, reason
              from suppressions
              where organization_id = ${ORG_ID}
              order by lower(email) asc
            `;

            assert.deepStrictEqual(
              suppressionRows.map((row) => [row.email, row.reason]),
              [
                ["reader1@example.test", "hard-bounce"],
                ["reader4@example.test", "complaint"],
              ]
            );

            assert.isDefined(feedback.recordBatchWithCount);

            if (feedback.recordBatchWithCount !== undefined) {
              const counted = yield* feedback.recordBatchWithCount([
                {
                  feedback: {
                    expectedRecipient: "reader2@example.test",
                    kind: "soft-bounce",
                    providerMessageId: "msg-cnt_test_0002@acme.example",
                  },
                  message: { expiresAt: activeExpiry, id: "count-evt-new" },
                },
                {
                  feedback: {
                    expectedRecipient: "reader1@example.test",
                    kind: "hard-bounce",
                    providerMessageId: "msg-cnt_test_0001@acme.example",
                  },
                  message: {
                    expiresAt: activeExpiry,
                    id: "count-evt-already-hard",
                  },
                },
                {
                  feedback: {
                    expectedRecipient: "wrong@example.test",
                    kind: "complaint",
                    providerMessageId: "msg-cnt_test_0005@acme.example",
                  },
                  message: {
                    expiresAt: activeExpiry,
                    id: "count-evt-mismatch",
                  },
                },
                {
                  feedback: {
                    expectedRecipient: "reader2@example.test",
                    kind: "soft-bounce",
                    providerMessageId: "msg-cnt_test_0002@acme.example",
                  },
                  message: {
                    expiresAt: activeExpiry,
                    id: "count-evt-dup-in-batch",
                  },
                },
                {
                  feedback: {
                    kind: "hard-bounce",
                    providerMessageId: "unknown-count-message-id",
                  },
                  message: {
                    expiresAt: activeExpiry,
                    id: "count-evt-unknown",
                  },
                },
              ]);

              assert.strictEqual(counted.recordedCount, 1);
              assert.deepStrictEqual(counted.autoPaused, []);
            }

            const sigClaim = {
              expiresAt: activeExpiry,
              id: "mailgun-sig:atomic-test-token",
            };

            const primaryFirst = {
              expiresAt: activeExpiry,
              id: "mailgun:atomic-evt-1",
            };

            const firstWithSig = yield* feedback.record(
              primaryFirst,
              {
                expectedRecipient: "reader6@example.test",
                kind: "hard-bounce",
                providerMessageId: "msg-cnt_test_0006@acme.example",
              },
              [sigClaim]
            );

            assert.isTrue(Option.isNone(firstWithSig));

            const swappedReplay = yield* feedback.record(
              { expiresAt: activeExpiry, id: "mailgun:atomic-evt-2" },
              {
                expectedRecipient: "reader7@example.test",
                kind: "hard-bounce",
                providerMessageId: "msg-cnt_test_0007@acme.example",
              },
              [sigClaim]
            );

            assert.isTrue(Option.isNone(swappedReplay));

            const [reader6Row] = yield* sql<{ readonly bounced: boolean }>`
              select (hard_bounced_at is not null) as bounced
              from campaign_recipients
              where organization_id = ${ORG_ID}
                and campaign_id = ${draft.id}
                and email = 'reader6@example.test'
            `;

            const [reader7Row] = yield* sql<{ readonly bounced: boolean }>`
              select (hard_bounced_at is not null) as bounced
              from campaign_recipients
              where organization_id = ${ORG_ID}
                and campaign_id = ${draft.id}
                and email = 'reader7@example.test'
            `;

            assert.isTrue(reader6Row?.bounced);
            assert.isFalse(reader7Row?.bounced);

            assert.isTrue(
              yield* feedback.claimMessage({
                expiresAt: activeExpiry,
                id: "mailgun:atomic-evt-2",
              })
            );
          }).pipe(runAsOwner, Effect.provide(repos));
        })
    );

    test.effect(
      "enforces full monotonic suppression rank upgrades, handles confirmation claims and deleted-contact sync bounces, and matches non-latest confirmations without matching sync-bounce rows",
      () =>
        Effect.gen(function* verifyRegressionInvariants() {
          const { repos } = yield* setupLayer();

          yield* seedBase.pipe(Effect.provide(repos));

          yield* Effect.gen(function* runChecks() {
            const sql = yield* SqlClient.SqlClient;
            const db = yield* Database;
            const random = yield* SecureRandom.SecureRandom;
            const orgKey = new Uint8Array(32).fill(0x55);
            const confirmations = yield* Confirmations;
            const feedback = yield* DeliveryFeedback;

            const rankedEmail = "rank-test@example.test";

            const first = yield* upsertSuppressionsBatch(
              db,
              orgKey,
              random,
              ORG_ID,
              [{ email: rankedEmail, reason: "manual" }]
            );

            assert.lengthOf(first, 1);

            const progression = [
              "unsubscribed",
              "soft-bounce",
              "hard-bounce",
              "complaint",
            ] as const;

            for (const reason of progression) {
              const upgraded = yield* upsertSuppressionsBatch(
                db,
                orgKey,
                random,
                ORG_ID,
                [{ email: rankedEmail, reason }]
              );

              assert.lengthOf(upgraded, 1);

              const [row] = yield* sql<{ readonly reason: string }>`
                select reason
                from suppressions
                where organization_id = ${ORG_ID}
                  and lower(email) = ${rankedEmail}
              `;

              assert.strictEqual(row?.reason, reason);
            }

            const downgrades = [
              "hard-bounce",
              "soft-bounce",
              "unsubscribed",
              "manual",
            ] as const;

            for (const reason of downgrades) {
              const ignored = yield* upsertSuppressionsBatch(
                db,
                orgKey,
                random,
                ORG_ID,
                [{ email: rankedEmail, reason }]
              );

              assert.lengthOf(ignored, 0);
            }

            assert.isTrue(
              yield* confirmations.claimDelivery({ claimId: "c1" })
            );
            assert.isFalse(
              yield* confirmations.claimDelivery({ claimId: "c1" })
            );
            assert.isTrue(
              yield* confirmations.claimDelivery({ claimId: "c2" })
            );
            yield* confirmations.releaseClaim({ claimId: "c1" });
            assert.isTrue(
              yield* confirmations.claimDelivery({ claimId: "c1" })
            );

            const [claimRows] = yield* sql<{ readonly count: number }>`
              select count(*)::int as count
              from confirmation_deliveries
              where organization_id = ${ORG_ID}
            `;

            assert.strictEqual(claimRows?.count, 0);

            const missingContactId = ContactIdSchema.make(
              "cnt_01h455vb4pex5vsknk084sn99z"
            );

            yield* confirmations.recordSyncBounce({
              contactId: missingContactId,
              email: "gone-hard@example.test",
              kind: "hard-bounce",
            });

            const persistedOrgKey =
              yield* getOrganizationSuppressionHashKeyIfPresent(
                db,
                yield* CredentialCipher,
                ORG_ID
              );

            assert.isNotNull(persistedOrgKey);

            const goneHardHash = persistedOrgKey
              ? computeSuppressionEmailHash(
                  persistedOrgKey,
                  "gone-hard@example.test"
                )
              : "";

            const [goneHardSuppression] = yield* sql<{
              readonly email: string | null;
              readonly reason: string;
            }>`
              select email, reason from suppressions
              where organization_id = ${ORG_ID} and email_hash = ${goneHardHash}
            `;

            assert.strictEqual(goneHardSuppression?.email, null);
            assert.strictEqual(goneHardSuppression?.reason, "hard-bounce");

            yield* confirmations.recordSyncBounce({
              contactId: missingContactId,
              email: "gone-soft@example.test",
              kind: "soft-bounce",
            });

            const [goneSoftCount] = yield* sql<{ readonly count: number }>`
              select count(*)::int as count
              from confirmation_deliveries
              where organization_id = ${ORG_ID}
            `;

            assert.strictEqual(goneSoftCount?.count, 0);

            const contactId = ContactIdSchema.make(
              "cnt_01h455vb4pex5vsknk084sn02q"
            );

            yield* sql`
              insert into contacts (id, organization_id, email)
              values (${contactId}, ${ORG_ID}, 'confirm-multi@example.test')
            `;

            yield* sql`
              insert into confirmation_deliveries (
                organization_id,
                provider_message_id,
                contact_id,
                email,
                created_at
              )
              values
                (${ORG_ID}, 'msg-older', ${contactId}, 'confirm-multi@example.test', '2026-12-20T10:00:00Z'),
                (${ORG_ID}, 'msg-newer', ${contactId}, 'confirm-multi@example.test', '2026-12-20T11:00:00Z'),
                (${ORG_ID}, 'sync-bounce:probe', ${contactId}, 'confirm-multi@example.test', '2026-12-20T12:00:00Z')
            `;

            const expiry = DateTime.add(NOW, { days: 1 });

            yield* feedback.record(
              { expiresAt: expiry, id: "smtp:confirm-1" },
              {
                expectedRecipient: "confirm-multi@example.test",
                kind: "soft-bounce",
                target: { contactId, kind: "confirmation" },
              }
            );
            yield* feedback.record(
              { expiresAt: expiry, id: "smtp:confirm-2" },
              {
                expectedRecipient: "confirm-multi@example.test",
                kind: "soft-bounce",
                target: { contactId, kind: "confirmation" },
              }
            );

            const targeted = yield* sql<{
              readonly provider_message_id: string;
              readonly soft_bounced: boolean;
            }>`
              select
                provider_message_id,
                (soft_bounced_at is not null) as soft_bounced
              from confirmation_deliveries
              where organization_id = ${ORG_ID}
                and provider_message_id in ('msg-older', 'msg-newer', 'sync-bounce:probe')
              order by provider_message_id asc
            `;

            assert.deepStrictEqual(targeted, [
              { provider_message_id: "msg-newer", soft_bounced: true },
              { provider_message_id: "msg-older", soft_bounced: true },
              { provider_message_id: "sync-bounce:probe", soft_bounced: false },
            ]);

            yield* feedback.record(
              { expiresAt: expiry, id: "smtp:sync-probe" },
              {
                expectedRecipient: "confirm-multi@example.test",
                kind: "hard-bounce",
                providerMessageId: "sync-bounce:probe",
              }
            );

            const [syncProbeRow] = yield* sql<{
              readonly hard_bounced: boolean;
            }>`
              select (hard_bounced_at is not null) as hard_bounced
              from confirmation_deliveries
              where organization_id = ${ORG_ID}
                and provider_message_id = 'sync-bounce:probe'
            `;

            assert.isFalse(syncProbeRow?.hard_bounced);
          }).pipe(runAsOwner, Effect.provide(repos));
        })
    );
  }
);
