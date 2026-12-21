import { PgClient } from "@effect/sql-pg";
import { assert, layer } from "@effect/vitest";
import {
  asMemberOf,
  asSignedIn,
  Campaigns,
  CredentialCipher,
  ProviderConnections,
  Sessions,
  SmtpBounceMailboxes,
} from "@repo/core";
import type { CampaignDraft } from "@repo/domain";
import {
  CampaignHtml,
  CampaignSubject,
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

import { CampaignsLive } from "../src/campaigns.ts";
import { DatabaseLive } from "../src/database.ts";
import { OrganizationsLive } from "../src/organizations.ts";
import { ProviderConnectionsLive } from "../src/provider-connections.ts";
import { RateLimiterLive } from "../src/rate-limiter.ts";
import { SmtpBounceMailboxesLive } from "../src/smtp-bounce-mailboxes.ts";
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
      sessions,
      OrganizationsLive.pipe(
        Layer.provide(database),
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
  }
);
