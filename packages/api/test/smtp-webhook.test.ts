import { createHmac } from "node:crypto";

import { assert, layer } from "@effect/vitest";
import {
  SignedTokens,
  signedTokensLayer,
  SMTP_FEEDBACK_HEADER,
  SMTP_WEBHOOK_SIGNATURE_HEADER,
  SMTP_WEBHOOK_TIMESTAMP_HEADER,
  verifySmtpFeedbackToken,
} from "@repo/core";
import {
  ImapOutbox,
  QueueInbox,
  SmtpOutbox,
  SystemMailerOutbox,
} from "@repo/core/testing";
import {
  campaignAutoPausedEmailSubject,
  newContactId,
  newSubscriptionId,
  securityAlertEmailSubject,
} from "@repo/domain";
import type { ListId, OrganizationId } from "@repo/domain";
import { DateTime, Duration, Effect, Redacted } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { API_CSP, DEFAULT_REFERRER_POLICY } from "../src/security-headers.ts";
import { ownOrganization, uniqueEmail } from "./accounts.ts";
import { newList } from "./campaign-emails.ts";
import {
  APP_URL,
  AppFetch,
  QueueWorker,
  TEST_ENCRYPTION_KEYS,
  TestApp,
} from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";
import { SES_ACCOUNT } from "./sns-helpers.ts";

const SIGNING_SECRET = "test-aaaa-aaaa-aaaa";
const ROTATED_SECRET = "test-bbbb-bbbb-bbbb";

const signSmtpBody = (
  secret: string,
  timestampSeconds: number,
  rawBody: string,
  prefix: "v1=" | "" = "v1="
) => {
  const hex = createHmac("sha256", secret)
    .update(`${timestampSeconds}.${rawBody}`)
    .digest("hex");

  return `${prefix}${hex}`;
};

const assertWebhookSecurityHeaders = (headers: Headers) => {
  assert.strictEqual(headers.get("content-security-policy"), API_CSP);
  assert.strictEqual(headers.get("x-content-type-options"), "nosniff");
  assert.strictEqual(headers.get("x-frame-options"), "DENY");
  assert.strictEqual(headers.get("referrer-policy"), DEFAULT_REFERRER_POLICY);
  assert.deepStrictEqual(headers.getSetCookie(), []);
};

const postSmtpWebhook = (
  url: string,
  rawBody: string,
  options: {
    readonly signature?: string;
    readonly timestamp?: string;
  } = {}
) =>
  Effect.gen(function* postWebhook() {
    const fetch = yield* AppFetch;
    const headers = new Headers({ "content-type": "application/json" });

    if (options.timestamp !== undefined) {
      headers.set(SMTP_WEBHOOK_TIMESTAMP_HEADER, options.timestamp);
    }

    if (options.signature !== undefined) {
      headers.set(SMTP_WEBHOOK_SIGNATURE_HEADER, options.signature);
    }

    const response = yield* Effect.promise(() =>
      fetch(url, {
        body: rawBody,
        headers,
        method: "POST",
      })
    );

    assertWebhookSecurityHeaders(response.headers);

    return response.status;
  });

interface SmtpWebhookEventPayload {
  readonly eventId: string;
  readonly feedbackToken?: string;
  readonly kind: string;
  readonly messageId?: string;
  readonly recipient: string;
}

type SmtpWebhookPayloadInput =
  | SmtpWebhookEventPayload
  | readonly SmtpWebhookEventPayload[]
  | { readonly events: readonly SmtpWebhookEventPayload[] };

const postSignedSmtpWebhook = (
  url: string,
  payload: SmtpWebhookPayloadInput,
  secret: string,
  options: {
    readonly prefix?: "v1=" | "";
    readonly timestampSeconds?: number;
  } = {}
) => {
  const rawBody = JSON.stringify(payload);

  const timestampSeconds =
    options.timestampSeconds ?? Math.floor(Date.now() / 1000);

  return postSmtpWebhook(url, rawBody, {
    signature: signSmtpBody(
      secret,
      timestampSeconds,
      rawBody,
      options.prefix ?? "v1="
    ),
    timestamp: String(timestampSeconds),
  });
};

const setUpSmtpWebhookOrg = (domain: string) =>
  Effect.gen(function* setupOrg() {
    const owner = yield* ownOrganization;
    const { client, params } = owner;

    yield* client.organizations.updatePostalAddress({
      params,
      payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
    });

    yield* addReadySendingDomain(owner, domain);

    const smtp = yield* client.providerConnections.create({
      params,
      payload: {
        from: { email: `news@${domain}`, name: "Acme SMTP" },
        name: "Unauthenticated SMTP Relay",
        provider: "smtp",
        smtp: { host: `smtp.${domain}`, port: 587, security: "starttls" },
      },
    });

    const list = yield* newList(owner, "Subscribers");

    return { ...owner, domain, list, smtp };
  });

const suppressionReasonFor = (organizationId: OrganizationId, email: string) =>
  Effect.gen(function* lookupSuppression() {
    const sql = yield* SqlClient.SqlClient;

    const rows = yield* sql<{ readonly reason: string }>`
      select reason
      from suppressions
      where organization_id = ${organizationId}
        and lower(email) = lower(${email})
    `;

    return rows[0]?.reason ?? null;
  });

const seedSubscribedContacts = (
  organizationId: OrganizationId,
  listId: ListId,
  prefix: string,
  count: number
) =>
  Effect.gen(function* seedContacts() {
    const sql = yield* SqlClient.SqlClient;
    const emails: string[] = [];

    const contactIds = yield* Effect.all(
      Array.from({ length: count }, () => newContactId)
    ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

    const subscriptionIds = yield* Effect.all(
      Array.from({ length: count }, () => newSubscriptionId)
    ).pipe(Effect.provide(SecureRandom.layerWebCrypto));

    for (let index = 0; index < count; index += 1) {
      emails.push(`${prefix}-${index}@example.com`);
    }

    yield* sql`
      insert into contacts (id, organization_id, email)
      select id, ${organizationId}, email
      from unnest(${contactIds}::text[], ${emails}::text[]) as t(id, email)
    `;

    yield* sql`
      insert into subscriptions (id, organization_id, list_id, contact_id, status, consent_source, consented_at)
      select sub_id, ${organizationId}, ${listId}, contact_id, 'subscribed', 'member', now()
      from unnest(${subscriptionIds}::text[], ${contactIds}::text[]) as t(sub_id, contact_id)
    `;

    return emails;
  });

const feedbackTokenForSent = (email: {
  readonly headers?: Readonly<Record<string, string>>;
}) => email.headers?.[SMTP_FEEDBACK_HEADER] ?? "";

const createAndSendCampaign = (
  owner: Effect.Success<ReturnType<typeof setUpSmtpWebhookOrg>>,
  subject: string
) =>
  Effect.gen(function* sendOne() {
    const { client, domain, list, params, smtp } = owner;

    const campaign = yield* client.campaigns.create({
      params,
      payload: {
        excludedListIds: [],
        from: { email: `news@${domain}` },
        html: "<p>SMTP webhook test</p>",
        listIds: [list.id],
        providerConnectionId: smtp.id,
        subject,
      },
    });

    yield* client.campaigns.send({
      params: { ...params, campaignId: campaign.id },
    });
    yield* TestClock.withLive((yield* QueueWorker).deliverAll);

    return campaign;
  });

layer(TestApp, { timeout: Duration.minutes(2) })(
  "SMTP signed feedback webhook",
  (test) => {
    test.effect(
      "returns notifications URL only for SMTP, saves and removes signing secret on an unauthenticated relay with security events and owner alerts, and enforces rotation",
      () =>
        Effect.gen(function* lifecycleAndRotation() {
          const owner = yield* setUpSmtpWebhookOrg("smtp-wh-life.example");
          const { client, domain, list, params, smtp } = owner;
          const mailerOutbox = yield* SystemMailerOutbox;
          const smtpOutbox = yield* SmtpOutbox;
          const org = yield* client.organizations.get({ params });
          const [ownerMember] = yield* client.members.list({ params });

          const expectedAlertSubject = securityAlertEmailSubject(
            org.name,
            "Provider connection updated"
          );

          assert.strictEqual(smtp.provider, "smtp");

          if (smtp.provider !== "smtp") {
            return;
          }

          assert.isFalse(smtp.signsIn);
          assert.isFalse(smtp.webhookConfigured);

          const ses = yield* client.providerConnections.create({
            params,
            payload: { ...SES_ACCOUNT, from: { email: `ses@${domain}` } },
          });

          const mailgun = yield* client.providerConnections.create({
            params,
            payload: {
              credentials: { apiKey: Redacted.make("test-key-smtp-wh") },
              from: { email: `mg@${domain}` },
              mailgun: { domain, region: "eu" },
              name: "Mailgun Non-SMTP",
              provider: "mailgun",
            },
          });

          const sesErr = yield* client.providerConnections
            .smtpNotificationsUrl({
              params: { ...params, providerConnectionId: ses.id },
            })
            .pipe(Effect.flip);

          const mailgunErr = yield* client.providerConnections
            .smtpNotificationsUrl({
              params: { ...params, providerConnectionId: mailgun.id },
            })
            .pipe(Effect.flip);

          assert.strictEqual(sesErr._tag, "ProviderConnectionNotFound");
          assert.strictEqual(mailgunErr._tag, "ProviderConnectionNotFound");

          const { url: webhookUrl } =
            yield* client.providerConnections.smtpNotificationsUrl({
              params: { ...params, providerConnectionId: smtp.id },
            });

          assert.include(webhookUrl, `${APP_URL}/api/webhooks/smtp?token=`);

          const noSecretStatus = yield* postSignedSmtpWebhook(
            webhookUrl,
            {
              eventId: "evt-no-secret",
              kind: "hard-bounce",
              messageId: "missing-msg-1",
              recipient: "nobody@example.com",
            },
            SIGNING_SECRET
          );

          assert.strictEqual(noSecretStatus, 403);

          const alertsBeforeSave = (yield* mailerOutbox.sent).length;

          const saved = yield* client.providerConnections.saveSmtpWebhookSecret(
            {
              params: { ...params, providerConnectionId: smtp.id },
              payload: { signingSecret: Redacted.make(SIGNING_SECRET) },
            }
          );

          assert.isTrue(saved.webhookConfigured);
          assert.isFalse(saved.signsIn);
          assert.notInclude(JSON.stringify(saved), SIGNING_SECRET);

          const saveAlerts = (yield* mailerOutbox.sent).slice(alertsBeforeSave);

          assert.isTrue(
            saveAlerts.some(
              (email) =>
                email.to === ownerMember?.email &&
                email.subject === expectedAlertSubject
            )
          );

          const eventsAfterSave = yield* client.securityEvents.list({
            params,
            query: {},
          });

          assert.isTrue(
            eventsAfterSave.events.some(
              (event) =>
                event.kind === "provider_connection_updated" &&
                event.summary.includes(
                  "Saved SMTP feedback webhook signing secret"
                )
            )
          );

          const contactEmail = uniqueEmail();
          yield* client.contacts.create({
            params,
            payload: { email: contactEmail, listIds: [list.id] },
          });

          const subject = "Rotation Campaign";
          yield* createAndSendCampaign(owner, subject);

          const sent = (yield* smtpOutbox.sent).find(
            (entry) =>
              entry.email.to === contactEmail && entry.email.subject === subject
          );

          assert.isDefined(sent);

          const rotated =
            yield* client.providerConnections.saveSmtpWebhookSecret({
              params: { ...params, providerConnectionId: smtp.id },
              payload: { signingSecret: Redacted.make(ROTATED_SECRET) },
            });

          assert.isTrue(rotated.webhookConfigured);

          const eventPayload = {
            eventId: "evt-rotated-1",
            feedbackToken: feedbackTokenForSent(sent?.email ?? {}),
            kind: "soft-bounce",
            recipient: contactEmail,
          };

          const oldSecretStatus = yield* postSignedSmtpWebhook(
            webhookUrl,
            eventPayload,
            SIGNING_SECRET
          );

          assert.strictEqual(oldSecretStatus, 403);

          const newSecretStatus = yield* postSignedSmtpWebhook(
            webhookUrl,
            eventPayload,
            ROTATED_SECRET
          );

          assert.strictEqual(newSecretStatus, 200);

          const alertsBeforeRemove = (yield* mailerOutbox.sent).length;

          const removed =
            yield* client.providerConnections.removeSmtpWebhookSecret({
              params: { ...params, providerConnectionId: smtp.id },
            });

          assert.isFalse(removed.webhookConfigured);

          const removeAlerts = (yield* mailerOutbox.sent).slice(
            alertsBeforeRemove
          );

          assert.isTrue(
            removeAlerts.some(
              (email) =>
                email.to === ownerMember?.email &&
                email.subject === expectedAlertSubject
            )
          );

          const eventsAfterRemove = yield* client.securityEvents.list({
            params,
            query: {},
          });

          assert.isTrue(
            eventsAfterRemove.events.some(
              (event) =>
                event.kind === "provider_connection_updated" &&
                event.summary.includes(
                  "Removed SMTP feedback webhook signing secret"
                )
            )
          );

          const afterRemoveStatus = yield* postSignedSmtpWebhook(
            webhookUrl,
            { ...eventPayload, eventId: "evt-after-remove" },
            ROTATED_SECRET
          );

          assert.strictEqual(afterRemoveStatus, 403);
        })
    );

    test.effect(
      "accepts v1= and bare signatures across single, wrapped, and array payloads, updates totals and engagement, and scopes replay dedupe per connection",
      () =>
        Effect.gen(function* formatsAndReplayDedupe() {
          const owner = yield* setUpSmtpWebhookOrg("smtp-wh-formats.example");
          const { client, domain, list, params, smtp } = owner;
          const smtpOutbox = yield* SmtpOutbox;
          const sql = yield* SqlClient.SqlClient;

          const secondSmtp = yield* client.providerConnections.create({
            params,
            payload: {
              from: { email: `news2@${domain}`, name: "Acme SMTP 2" },
              name: "Second SMTP Relay",
              provider: "smtp",
              smtp: {
                host: `smtp2.${domain}`,
                port: 587,
                security: "starttls",
              },
            },
          });

          yield* client.providerConnections.saveSmtpWebhookSecret({
            params: { ...params, providerConnectionId: smtp.id },
            payload: { signingSecret: Redacted.make(SIGNING_SECRET) },
          });

          yield* client.providerConnections.saveSmtpWebhookSecret({
            params: { ...params, providerConnectionId: secondSmtp.id },
            payload: { signingSecret: Redacted.make(SIGNING_SECRET) },
          });

          const { url: urlOne } =
            yield* client.providerConnections.smtpNotificationsUrl({
              params: { ...params, providerConnectionId: smtp.id },
            });

          const { url: urlTwo } =
            yield* client.providerConnections.smtpNotificationsUrl({
              params: { ...params, providerConnectionId: secondSmtp.id },
            });

          const hardEmail = "hard@smtp-wh-formats.example";
          const softEmail = "soft@smtp-wh-formats.example";
          const complaintEmail = "complaint@smtp-wh-formats.example";
          const deliveredEmail = "delivered@smtp-wh-formats.example";

          for (const email of [
            hardEmail,
            softEmail,
            complaintEmail,
            deliveredEmail,
          ]) {
            yield* client.contacts.create({
              params,
              payload: { email, listIds: [list.id] },
            });
          }

          const subject = "Formats Campaign";
          const campaign = yield* createAndSendCampaign(owner, subject);

          const sentByTo = new Map<
            string,
            {
              readonly email: {
                readonly headers?: Readonly<Record<string, string>>;
              };
              readonly index: number;
            }
          >();

          const allSent = yield* smtpOutbox.sent;

          for (const [index, entry] of allSent.entries()) {
            if (entry.email.subject === subject) {
              sentByTo.set(entry.email.to, { email: entry.email, index });
            }
          }

          const hardEntry = sentByTo.get(hardEmail);
          const softEntry = sentByTo.get(softEmail);
          const complaintEntry = sentByTo.get(complaintEmail);

          assert.isDefined(hardEntry);
          assert.isDefined(softEntry);
          assert.isDefined(complaintEntry);

          const hardStatus = yield* postSignedSmtpWebhook(
            urlOne,
            {
              eventId: "shared-evt-id",
              feedbackToken: feedbackTokenForSent(hardEntry?.email ?? {}),
              kind: "hard-bounce",
              recipient: hardEmail,
            },
            SIGNING_SECRET,
            { prefix: "v1=" }
          );

          assert.strictEqual(hardStatus, 200);

          const replayStatus = yield* postSignedSmtpWebhook(
            urlOne,
            {
              eventId: "shared-evt-id",
              feedbackToken: feedbackTokenForSent(hardEntry?.email ?? {}),
              kind: "complaint",
              recipient: hardEmail,
            },
            SIGNING_SECRET,
            { prefix: "v1=" }
          );

          assert.strictEqual(replayStatus, 200);

          const otherConnectionSameEventId = yield* postSignedSmtpWebhook(
            urlTwo,
            {
              eventId: "shared-evt-id",
              feedbackToken: feedbackTokenForSent(softEntry?.email ?? {}),
              kind: "soft-bounce",
              recipient: softEmail,
            },
            SIGNING_SECRET,
            { prefix: "" }
          );

          assert.strictEqual(otherConnectionSameEventId, 200);

          const wrappedStatus = yield* postSignedSmtpWebhook(
            urlOne,
            {
              events: [
                {
                  eventId: "evt-wrapped-soft",
                  feedbackToken: feedbackTokenForSent(softEntry?.email ?? {}),
                  kind: "soft-bounce",
                  recipient: softEmail,
                },
              ],
            },
            SIGNING_SECRET,
            { prefix: "" }
          );

          assert.strictEqual(wrappedStatus, 200);

          const complaintToken = feedbackTokenForSent(
            complaintEntry?.email ?? {}
          );

          const arrayStatus = yield* postSignedSmtpWebhook(
            urlOne,
            [
              {
                eventId: "evt-array-complaint",
                feedbackToken: complaintToken,
                kind: "complaint",
                recipient: complaintEmail,
              },
            ],
            SIGNING_SECRET,
            { prefix: "v1=" }
          );

          assert.strictEqual(arrayStatus, 200);

          const report = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(report.sent, 4);
          assert.strictEqual(report.bounced, 2);
          assert.strictEqual(report.hardBounced, 1);
          assert.strictEqual(report.softBounced, 1);
          assert.strictEqual(report.complained, 1);
          assert.strictEqual(report.delivered, 2);
          assert.isTrue(report.feedbackTracked);

          assert.strictEqual(
            yield* suppressionReasonFor(params.organizationId, hardEmail),
            "hard-bounce"
          );
          assert.strictEqual(
            yield* suppressionReasonFor(params.organizationId, complaintEmail),
            "complaint"
          );
          assert.isNull(
            yield* suppressionReasonFor(params.organizationId, softEmail)
          );
          assert.isNull(
            yield* suppressionReasonFor(params.organizationId, deliveredEmail)
          );

          const engagementRows = yield* sql<{
            readonly bounced_count: number;
            readonly complained_count: number;
            readonly email: string;
          }>`
            select c.email, coalesce(ce.bounced_count, 0)::int as bounced_count,
                   coalesce(ce.complained_count, 0)::int as complained_count
            from contacts c
            left join contact_engagement ce
              on ce.organization_id = c.organization_id and ce.contact_id = c.id
            where c.organization_id = ${params.organizationId}
            order by c.email asc
          `;

          assert.deepStrictEqual(engagementRows, [
            { bounced_count: 0, complained_count: 1, email: complaintEmail },
            { bounced_count: 0, complained_count: 0, email: deliveredEmail },
            { bounced_count: 1, complained_count: 0, email: hardEmail },
            { bounced_count: 1, complained_count: 0, email: softEmail },
          ]);
        })
    );

    test.effect(
      "correlates via header feedbackToken, VERP token, and bracket-normalized messageId while enforcing recipient mismatch and foreign-org token isolation",
      () =>
        Effect.gen(function* correlationAndIsolation() {
          const domain = "smtp-wh-corr.example";
          const owner = yield* setUpSmtpWebhookOrg(domain);
          const other = yield* setUpSmtpWebhookOrg("smtp-wh-other.example");
          const { client, list, params, smtp } = owner;
          const smtpOutbox = yield* SmtpOutbox;
          const imapOutbox = yield* ImapOutbox;
          const sql = yield* SqlClient.SqlClient;

          yield* imapOutbox.setUidValidity(1);

          yield* client.providerConnections.saveSmtpBounceMailbox({
            params: { ...params, providerConnectionId: smtp.id },
            payload: {
              credentials: {
                password: Redacted.make("imap-corr-secret"),
                username: Redacted.make("imap-corr-user"),
              },
              host: `imap.${domain}`,
              port: 993,
              returnPath: `bounces@${domain}`,
              security: "tls",
              useVerp: true,
            },
          });

          yield* client.providerConnections.saveSmtpWebhookSecret({
            params: { ...params, providerConnectionId: smtp.id },
            payload: { signingSecret: Redacted.make(SIGNING_SECRET) },
          });

          const { url: webhookUrl } =
            yield* client.providerConnections.smtpNotificationsUrl({
              params: { ...params, providerConnectionId: smtp.id },
            });

          const verpEmail = "verp@smtp-wh-corr.example";
          const msgIdEmail = "msgid@smtp-wh-corr.example";
          const mismatchEmail = "mismatch@smtp-wh-corr.example";
          const otherOrgEmail = "other@smtp-wh-other.example";

          yield* client.contacts.create({
            params,
            payload: { email: verpEmail, listIds: [list.id] },
          });

          yield* client.contacts.create({
            params,
            payload: { email: msgIdEmail, listIds: [list.id] },
          });

          yield* client.contacts.create({
            params,
            payload: { email: mismatchEmail, listIds: [list.id] },
          });

          yield* other.client.contacts.create({
            params: other.params,
            payload: { email: otherOrgEmail, listIds: [other.list.id] },
          });

          const subject = "Correlation Campaign";
          const campaign = yield* createAndSendCampaign(owner, subject);
          yield* createAndSendCampaign(other, "Other Org Campaign");

          const verpSent = (yield* smtpOutbox.sent).find(
            (entry) =>
              entry.email.to === verpEmail && entry.email.subject === subject
          );

          const envelopeFrom = verpSent?.email.envelopeFrom ?? "";
          const plusIndex = envelopeFrom.indexOf("+");
          const atIndex = envelopeFrom.indexOf("@");

          assert.isAbove(plusIndex, 0);
          assert.isAbove(atIndex, plusIndex);

          const verpToken = envelopeFrom.slice(plusIndex + 1, atIndex);

          const verpStatus = yield* postSignedSmtpWebhook(
            webhookUrl,
            {
              eventId: "evt-verp",
              feedbackToken: verpToken,
              kind: "hard-bounce",
              recipient: verpEmail,
            },
            SIGNING_SECRET
          );

          assert.strictEqual(verpStatus, 200);
          assert.strictEqual(
            yield* suppressionReasonFor(params.organizationId, verpEmail),
            "hard-bounce"
          );

          const verpSentHeader =
            verpSent?.email.headers?.[SMTP_FEEDBACK_HEADER];

          assert.isDefined(verpSentHeader);

          const [msgIdRow] = yield* sql<{
            readonly provider_message_id: string;
          }>`
            select cr.provider_message_id
            from campaign_recipients cr
            join contacts c on c.organization_id = cr.organization_id and c.id = cr.contact_id
            where cr.organization_id = ${params.organizationId}
              and cr.campaign_id = ${campaign.id}
              and c.email = ${msgIdEmail}
          `;

          assert.isDefined(msgIdRow?.provider_message_id);

          const bareId = (msgIdRow?.provider_message_id ?? "").replaceAll(
            /^<|>$/gu,
            ""
          );

          const msgIdStatus = yield* postSignedSmtpWebhook(
            webhookUrl,
            {
              eventId: "evt-msgid-brackets",
              kind: "hard-bounce",
              messageId: `<${bareId}>`,
              recipient: msgIdEmail,
            },
            SIGNING_SECRET
          );

          assert.strictEqual(msgIdStatus, 200);
          assert.strictEqual(
            yield* suppressionReasonFor(params.organizationId, msgIdEmail),
            "hard-bounce"
          );

          const mismatchSent = (yield* smtpOutbox.sent).find(
            (entry) =>
              entry.email.to === mismatchEmail &&
              entry.email.subject === subject
          );

          const mismatchToken = feedbackTokenForSent(mismatchSent?.email ?? {});

          const verifiedMismatch = yield* verifySmtpFeedbackToken(
            mismatchToken
          ).pipe(Effect.provide(signedTokensLayer(TEST_ENCRYPTION_KEYS)));

          assert.strictEqual(
            verifiedMismatch.organizationId,
            params.organizationId
          );

          const mismatchStatus = yield* postSignedSmtpWebhook(
            webhookUrl,
            {
              eventId: "evt-mismatch",
              feedbackToken: mismatchToken,
              kind: "hard-bounce",
              recipient: "wrong-recipient@example.com",
            },
            SIGNING_SECRET
          );

          assert.strictEqual(mismatchStatus, 200);
          assert.isNull(
            yield* suppressionReasonFor(params.organizationId, mismatchEmail)
          );
          assert.isNull(
            yield* suppressionReasonFor(
              params.organizationId,
              "wrong-recipient@example.com"
            )
          );

          const foreignSent = (yield* smtpOutbox.sent).find(
            (entry) =>
              entry.email.to === otherOrgEmail &&
              entry.email.subject === "Other Org Campaign"
          );

          const foreignStatus = yield* postSignedSmtpWebhook(
            webhookUrl,
            {
              eventId: "evt-foreign-token",
              feedbackToken: feedbackTokenForSent(foreignSent?.email ?? {}),
              kind: "hard-bounce",
              recipient: otherOrgEmail,
            },
            SIGNING_SECRET
          );

          assert.strictEqual(foreignStatus, 200);
          assert.isNull(
            yield* suppressionReasonFor(
              other.params.organizationId,
              otherOrgEmail
            )
          );
        })
    );

    test.effect(
      "rejects missing/invalid/tampered/cross-purpose URL tokens, deleted or non-SMTP connections, bad signatures, skewed timestamps, malformed batches, and oversized bodies",
      () =>
        Effect.gen(function* securityRejections() {
          const owner = yield* setUpSmtpWebhookOrg("smtp-wh-sec.example");
          const { client, domain, params, smtp } = owner;

          yield* client.providerConnections.saveSmtpWebhookSecret({
            params: { ...params, providerConnectionId: smtp.id },
            payload: { signingSecret: Redacted.make(SIGNING_SECRET) },
          });

          const { url: webhookUrl } =
            yield* client.providerConnections.smtpNotificationsUrl({
              params: { ...params, providerConnectionId: smtp.id },
            });

          const sampleBody = JSON.stringify({
            eventId: "evt-sec-1",
            kind: "hard-bounce",
            messageId: "msg-sec-1",
            recipient: "a@example.com",
          });

          const nowSeconds = Math.floor(Date.now() / 1000);

          const validHeaders = {
            signature: signSmtpBody(SIGNING_SECRET, nowSeconds, sampleBody),
            timestamp: String(nowSeconds),
          };

          assert.strictEqual(
            yield* postSmtpWebhook(
              `${APP_URL}/api/webhooks/smtp`,
              sampleBody,
              validHeaders
            ),
            404
          );

          assert.strictEqual(
            yield* postSmtpWebhook(
              `${APP_URL}/api/webhooks/smtp?token=invalid.token.here`,
              sampleBody,
              validHeaders
            ),
            404
          );

          const crossPurposeToken = yield* SignedTokens.pipe(
            Effect.flatMap((tokens) =>
              tokens.sign(
                "mailgun-notifications",
                `${params.organizationId}.${smtp.id}`
              )
            ),
            Effect.provide(signedTokensLayer(TEST_ENCRYPTION_KEYS))
          );

          assert.strictEqual(
            yield* postSmtpWebhook(
              `${APP_URL}/api/webhooks/smtp?token=${crossPurposeToken}`,
              sampleBody,
              validHeaders
            ),
            404
          );

          const ses = yield* client.providerConnections.create({
            params,
            payload: { ...SES_ACCOUNT, from: { email: `ses@${domain}` } },
          });

          const sesIdSmtpToken = yield* SignedTokens.pipe(
            Effect.flatMap((tokens) =>
              tokens.sign(
                "smtp-notifications",
                `${params.organizationId}.${ses.id}`
              )
            ),
            Effect.provide(signedTokensLayer(TEST_ENCRYPTION_KEYS))
          );

          assert.strictEqual(
            yield* postSmtpWebhook(
              `${APP_URL}/api/webhooks/smtp?token=${sesIdSmtpToken}`,
              sampleBody,
              validHeaders
            ),
            404
          );

          assert.strictEqual(
            yield* postSmtpWebhook(webhookUrl, sampleBody, {
              signature: signSmtpBody(
                "wrong-secret-0000",
                nowSeconds,
                sampleBody
              ),
              timestamp: String(nowSeconds),
            }),
            403
          );

          assert.strictEqual(
            yield* postSmtpWebhook(webhookUrl, `${sampleBody} `, validHeaders),
            403
          );

          assert.strictEqual(
            yield* postSmtpWebhook(webhookUrl, sampleBody, {
              signature: validHeaders.signature,
            }),
            403
          );

          assert.strictEqual(
            yield* postSmtpWebhook(webhookUrl, sampleBody, {
              signature: validHeaders.signature,
              timestamp: "not-a-number",
            }),
            403
          );

          assert.strictEqual(
            yield* postSignedSmtpWebhook(
              webhookUrl,
              JSON.parse(sampleBody),
              SIGNING_SECRET,
              { timestampSeconds: nowSeconds - 901 }
            ),
            403
          );

          assert.strictEqual(
            yield* postSignedSmtpWebhook(
              webhookUrl,
              JSON.parse(sampleBody),
              SIGNING_SECRET,
              { timestampSeconds: Math.floor(Date.now() / 1000) + 905 }
            ),
            403
          );

          assert.strictEqual(
            yield* postSignedSmtpWebhook(webhookUrl, [], SIGNING_SECRET),
            403
          );

          const tooMany = Array.from({ length: 101 }, (_, idx) => ({
            eventId: `evt-${idx}`,
            kind: "soft-bounce",
            messageId: `msg-${idx}`,
            recipient: `user-${idx}@example.com`,
          }));

          assert.strictEqual(
            yield* postSignedSmtpWebhook(webhookUrl, tooMany, SIGNING_SECRET),
            403
          );

          assert.strictEqual(
            yield* postSignedSmtpWebhook(
              webhookUrl,
              {
                eventId: "evt-no-correlation",
                kind: "hard-bounce",
                recipient: "a@example.com",
              },
              SIGNING_SECRET
            ),
            403
          );

          const oversizedBody = " ".repeat(257 * 1024);

          assert.strictEqual(
            yield* postSmtpWebhook(webhookUrl, oversizedBody, {
              signature: signSmtpBody(
                SIGNING_SECRET,
                nowSeconds,
                oversizedBody
              ),
              timestamp: String(nowSeconds),
            }),
            413
          );

          const deletedSmtp = yield* client.providerConnections.create({
            params,
            payload: {
              from: { email: `gone@${domain}`, name: "Deleted Relay" },
              name: "Deleted SMTP Relay",
              provider: "smtp",
              smtp: { host: `gone.${domain}`, port: 587, security: "starttls" },
            },
          });

          const { url: deletedUrl } =
            yield* client.providerConnections.smtpNotificationsUrl({
              params: { ...params, providerConnectionId: deletedSmtp.id },
            });

          yield* client.providerConnections.delete({
            params: { ...params, providerConnectionId: deletedSmtp.id },
          });

          assert.strictEqual(
            yield* postSmtpWebhook(deletedUrl, sampleBody, validHeaders),
            404
          );
        })
    );

    test.effect(
      "triggers Sample-first evaluation (sample-failed) and live hard-bounce-rate auto-pause with owner alerts via SMTP webhook",
      () =>
        Effect.gen(function* autoPauseViaWebhook() {
          const owner = yield* setUpSmtpWebhookOrg("smtp-wh-pause.example");
          const { client, domain, list, params, smtp } = owner;
          const smtpOutbox = yield* SmtpOutbox;
          const mailerOutbox = yield* SystemMailerOutbox;
          const inbox = yield* QueueInbox;
          const worker = yield* QueueWorker;

          yield* client.providerConnections.saveSmtpWebhookSecret({
            params: { ...params, providerConnectionId: smtp.id },
            payload: { signingSecret: Redacted.make(SIGNING_SECRET) },
          });

          const { url: webhookUrl } =
            yield* client.providerConnections.smtpNotificationsUrl({
              params: { ...params, providerConnectionId: smtp.id },
            });

          const emails = yield* seedSubscribedContacts(
            params.organizationId,
            list.id,
            "whpause",
            200
          );

          const subject = "SMTP Webhook Sample-First";

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: `news@${domain}` },
              html: "<p>Sample first check</p>",
              listIds: [list.id],
              providerConnectionId: smtp.id,
              sampleFirst: true,
              subject,
            },
          });

          assert.isTrue(campaign.sampleFirst);

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });

          const afterSend = yield* client.campaigns.get({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(afterSend.status, "sending");
          assert.strictEqual(afterSend.sampleSize, 100);

          yield* TestClock.withLive(worker.deliverAll);

          const waiting = yield* client.campaigns.get({
            params: { ...params, campaignId: campaign.id },
          });

          assert.isNotNull(waiting.sampleEvaluateAt);

          const sentRecords = (yield* smtpOutbox.sent).filter(
            (entry) => entry.email.subject === subject
          );

          assert.strictEqual(sentRecords.length, 100);
          const alertsBefore = (yield* mailerOutbox.sent).length;

          const events = sentRecords.slice(0, 6).map((entry, idx) => ({
            eventId: `evt-sample-pause-${idx}`,
            feedbackToken: feedbackTokenForSent(entry.email),
            kind: "hard-bounce",
            recipient: entry.email.to,
          }));

          const status = yield* postSignedSmtpWebhook(
            webhookUrl,
            { events },
            SIGNING_SECRET
          );

          assert.strictEqual(status, 200);

          if (waiting.sampleEvaluateAt === null) {
            return;
          }

          yield* TestClock.setTime(
            DateTime.toEpochMillis(waiting.sampleEvaluateAt)
          );

          const [evalMessage] = yield* inbox.takeAll;

          assert.isDefined(evalMessage);
          assert.strictEqual(evalMessage?._tag, "EvaluateCampaignSample");

          if (evalMessage !== undefined) {
            yield* worker.deliver(evalMessage);
          }

          const paused = yield* client.campaigns.get({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(paused.status, "paused");
          assert.strictEqual(paused.pauseReason, "sample-failed");

          const newAlerts = (yield* mailerOutbox.sent).slice(alertsBefore);
          const [ownerMember] = yield* client.members.list({ params });
          const org = yield* client.organizations.get({ params });

          assert.isTrue(
            newAlerts.some(
              (email) =>
                email.to === ownerMember?.email &&
                email.subject === campaignAutoPausedEmailSubject(org.name) &&
                email.text.includes(subject)
            )
          );

          const liveList = yield* newList(owner, "Live Pause");

          yield* seedSubscribedContacts(
            params.organizationId,
            liveList.id,
            "whlive",
            150
          );

          const liveSubject = "SMTP Webhook Live Auto-Pause";

          const liveCampaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: `news@${domain}` },
              html: "<p>Live auto pause check</p>",
              listIds: [liveList.id],
              providerConnectionId: smtp.id,
              sampleFirst: false,
              subject: liveSubject,
            },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: liveCampaign.id },
          });

          const firstLiveBatch = yield* inbox.takeAll;

          assert.isAtLeast(firstLiveBatch.length, 2);

          if (firstLiveBatch[0] !== undefined) {
            yield* TestClock.withLive(worker.deliver(firstLiveBatch[0]));
          }

          const liveSent = (yield* smtpOutbox.sent).filter(
            (entry) => entry.email.subject === liveSubject
          );

          assert.strictEqual(liveSent.length, 100);
          const liveAlertsBefore = (yield* mailerOutbox.sent).length;

          const liveStatus = yield* postSignedSmtpWebhook(
            webhookUrl,
            {
              events: liveSent.slice(0, 6).map((entry, idx) => ({
                eventId: `evt-live-pause-${idx}`,
                feedbackToken: feedbackTokenForSent(entry.email),
                kind: "hard-bounce",
                recipient: entry.email.to,
              })),
            },
            SIGNING_SECRET
          );

          assert.strictEqual(liveStatus, 200);

          const livePaused = yield* client.campaigns.get({
            params: { ...params, campaignId: liveCampaign.id },
          });

          assert.strictEqual(livePaused.status, "paused");
          assert.strictEqual(livePaused.pauseReason, "hard-bounce-rate");

          const liveAlerts = (yield* mailerOutbox.sent).slice(liveAlertsBefore);

          assert.isTrue(
            liveAlerts.some(
              (email) =>
                email.to === ownerMember?.email &&
                email.subject === campaignAutoPausedEmailSubject(org.name) &&
                email.text.includes(liveSubject)
            )
          );

          assert.strictEqual(emails.length, 200);
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "processes a 100-event SMTP webhook batch in one transaction with exact totals, engagement, suppressions, and at-most-once auto-pause",
      () =>
        Effect.gen(function* hundredEventSmtpBatch() {
          const owner = yield* ownOrganization;
          const { client, params } = owner;
          const org = yield* client.organizations.get({ params });
          const smtpOutbox = yield* SmtpOutbox;
          const inbox = yield* QueueInbox;
          const worker = yield* QueueWorker;
          const mailerOutbox = yield* SystemMailerOutbox;
          const sql = yield* SqlClient.SqlClient;

          const domain = "smtpbatch100.example";

          yield* client.organizations.updatePostalAddress({
            params,
            payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
          });

          yield* addReadySendingDomain(owner, domain);

          const smtp = yield* client.providerConnections.create({
            params,
            payload: {
              from: { email: `news@${domain}` },
              name: "SMTP Batch 100",
              provider: "smtp",
              smtp: {
                host: "smtp.batch100.example",
                port: 587,
                security: "starttls",
              },
            },
          });

          yield* client.providerConnections.saveSmtpWebhookSecret({
            params: { ...params, providerConnectionId: smtp.id },
            payload: { signingSecret: Redacted.make(SIGNING_SECRET) },
          });

          const { url: webhookUrl } =
            yield* client.providerConnections.smtpNotificationsUrl({
              params: { ...params, providerConnectionId: smtp.id },
            });

          const list = yield* newList(owner, "SMTP 100 Batch List");

          yield* seedSubscribedContacts(
            params.organizationId,
            list.id,
            "smtpb100",
            150
          );

          const subject = "SMTP 100-Event Batch Campaign";

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: `news@${domain}` },
              html: "<p>Hello SMTP 100 batch</p>",
              listIds: [list.id],
              providerConnectionId: smtp.id,
              sampleFirst: false,
              subject,
            },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });

          const jobs = yield* inbox.takeAll;

          assert.isAtLeast(jobs.length, 2);

          if (jobs[0] !== undefined) {
            yield* TestClock.withLive(worker.deliver(jobs[0]));
          }

          const sent = (yield* smtpOutbox.sent).filter(
            (entry) => entry.email.subject === subject
          );

          assert.strictEqual(sent.length, 100);

          const messageIdRows = yield* sql<{
            readonly email: string;
            readonly provider_message_id: string;
          }>`
            select email, provider_message_id
            from campaign_recipients
            where organization_id = ${params.organizationId}
              and campaign_id = ${campaign.id}
              and provider_message_id is not null
          `;

          const messageIdByEmail = new Map(
            messageIdRows.map((row) => [row.email, row.provider_message_id])
          );

          const events = sent.map((entry, idx) => {
            const feedbackToken = feedbackTokenForSent(entry.email);

            if (idx < 7) {
              return {
                eventId: `smtp-b100-hard-${idx}`,
                feedbackToken,
                kind: "hard-bounce" as const,
                recipient: entry.email.to,
              };
            }

            if (idx < 10) {
              return {
                eventId: `smtp-b100-comp-${idx}`,
                kind: "complaint" as const,
                messageId: messageIdByEmail.get(entry.email.to) ?? "",
                recipient: entry.email.to,
              };
            }

            return {
              eventId: `smtp-b100-soft-${idx}`,
              feedbackToken,
              kind: "soft-bounce" as const,
              recipient: entry.email.to,
            };
          });

          assert.strictEqual(events.length, 100);

          const alertsBefore = (yield* mailerOutbox.sent).length;

          const status = yield* postSignedSmtpWebhook(
            webhookUrl,
            { events },
            SIGNING_SECRET
          );

          assert.strictEqual(status, 200);

          const replayStatus = yield* postSignedSmtpWebhook(
            webhookUrl,
            { events },
            SIGNING_SECRET
          );

          assert.strictEqual(replayStatus, 200);

          const report = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(report.hardBounced, 7);
          assert.strictEqual(report.softBounced, 90);
          assert.strictEqual(report.bounced, 97);
          assert.strictEqual(report.complained, 3);

          const paused = yield* client.campaigns.get({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(paused.status, "paused");
          assert.strictEqual(paused.pauseReason, "complaint-rate");

          const alerts = (yield* mailerOutbox.sent)
            .slice(alertsBefore)
            .filter(
              (email) =>
                email.subject === campaignAutoPausedEmailSubject(org.name) &&
                email.text.includes(subject)
            );

          assert.strictEqual(alerts.length, 1);

          const [eventCounts] = yield* sql<{ readonly count: number }>`
            select count(*)::int as count
            from delivery_events
            where organization_id = ${params.organizationId}
              and campaign_id = ${campaign.id}
              and kind in ('bounced', 'soft-bounced', 'complained')
          `;

          assert.strictEqual(eventCounts?.count, 100);

          const [engagementCounts] = yield* sql<{
            readonly bounced: number;
            readonly complained: number;
          }>`
            select
              coalesce(sum(bounced_count), 0)::int as bounced,
              coalesce(sum(complained_count), 0)::int as complained
            from contact_engagement
            where organization_id = ${params.organizationId}
          `;

          assert.strictEqual(engagementCounts?.bounced, 97);
          assert.strictEqual(engagementCounts?.complained, 3);

          const [suppressionCounts] = yield* sql<{ readonly count: number }>`
            select count(*)::int as count
            from suppressions
            where organization_id = ${params.organizationId}
          `;

          assert.strictEqual(suppressionCounts?.count, 10);
        })
    );
  }
);
