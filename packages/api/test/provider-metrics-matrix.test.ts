import { createHmac } from "node:crypto";

import { assert, layer } from "@effect/vitest";
import {
  SendBounced,
  SMTP_FEEDBACK_HEADER,
  SMTP_WEBHOOK_SIGNATURE_HEADER,
  SMTP_WEBHOOK_TIMESTAMP_HEADER,
} from "@repo/core";
import {
  ImapOutbox,
  MailgunOutbox,
  PostmarkOutbox,
  QueueInbox,
  RECORDING_MAILGUN_SIGNING_KEY,
  SendGridOutbox,
  SesOutbox,
  SmtpOutbox,
  SystemMailerOutbox,
} from "@repo/core/testing";
import {
  campaignAutoPausedEmailSubject,
  newContactId,
  newSubscriptionId,
  SendFailed,
} from "@repo/domain";
import type {
  ListId,
  OrganizationId,
  ProviderConnectionId,
} from "@repo/domain";
import { sesBounce, sesComplaint } from "@repo/providers/testing";
import { Clock, DateTime, Duration, Effect, Redacted } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { API_CSP, DEFAULT_REFERRER_POLICY } from "../src/security-headers.ts";
import { ownOrganization } from "./accounts.ts";
import { newList, post, unsubscribePath } from "./campaign-emails.ts";
import type { Owner } from "./campaign-emails.ts";
import { AppFetch, QueueWorker, SnsSigner, TestApp } from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";
import { notification, postSignedSns, SES_ACCOUNT } from "./sns-helpers.ts";

const SMTP_WEBHOOK_SECRET = "test-aaaa-aaaa-aaaa";
const ONE_CLICK = "List-Unsubscribe=One-Click";
const TRACK_OPEN_SRC = /<img src="(?<src>[^"]*\/t\/o\?token=[^"]+)"/u;
const TRACK_CLICK_HREFS = /href="(?<href>[^"]*\/t\/c\?token=[^"]+)"/gu;
const textEncoder = new TextEncoder();

type FeedbackKind = "hard-bounce" | "soft-bounce" | "complaint";

type MatrixKey =
  | "ses"
  | "mailgun"
  | "postmark"
  | "sendgrid"
  | "smtp-imap"
  | "smtp-webhook";

interface SentMessageRecord {
  readonly envelopeFrom?: string | undefined;
  readonly headers?: Record<string, string> | undefined;
  readonly html: string;
  readonly subject: string;
  readonly text: string;
  readonly to: string;
}

interface DeliveryEventInput {
  readonly eventId: string;
  readonly kind: FeedbackKind;
  readonly providerMessageId: string;
  readonly recipient: string;
  readonly sent: SentMessageRecord | undefined;
}

interface SmtpWebhookEventBody {
  eventId: string;
  feedbackToken?: string;
  kind: FeedbackKind;
  messageId: string;
  recipient: string;
}

interface ProviderHarness {
  readonly connectionId: ProviderConnectionId;
  readonly deliverFeedback: (
    events: readonly DeliveryEventInput[]
  ) => Effect.Effect<void, unknown>;
  readonly domain: string;
  readonly fromEmail: string;
  readonly listId: ListId;
  readonly owner: Owner;
  readonly sentMessages: Effect.Effect<readonly SentMessageRecord[]>;
}

const assertWebhookSecurityHeaders = (headers: Headers) => {
  assert.strictEqual(headers.get("content-security-policy"), API_CSP);
  assert.strictEqual(headers.get("x-content-type-options"), "nosniff");
  assert.strictEqual(headers.get("x-frame-options"), "DENY");
  assert.strictEqual(headers.get("referrer-policy"), DEFAULT_REFERRER_POLICY);
  assert.deepStrictEqual(headers.getSetCookie(), []);
};

const postText = (
  fetchFn: typeof globalThis.fetch,
  url: string,
  body: string,
  headers: Record<string, string>
) =>
  Effect.gen(function* sendTextPost() {
    const response = yield* Effect.promise(() =>
      fetchFn(url, { body, headers, method: "POST" })
    );

    assertWebhookSecurityHeaders(response.headers);
    assert.strictEqual(response.status, 200);
  });

const postBytes = (
  fetchFn: typeof globalThis.fetch,
  url: string,
  body: Uint8Array,
  headers: Record<string, string>
) =>
  Effect.gen(function* sendBytePost() {
    const response = yield* Effect.promise(() =>
      fetchFn(url, {
        body: new Blob([new Uint8Array(body)], { type: "application/json" }),
        headers,
        method: "POST",
      })
    );

    assertWebhookSecurityHeaders(response.headers);
    assert.strictEqual(response.status, 200);
  });

const getUrl = (url: string, redirect: "follow" | "manual" = "follow") =>
  Effect.gen(function* sendGet() {
    const fetchFn = yield* AppFetch;

    return yield* Effect.promise(() => fetchFn(url, { redirect }));
  });

const headersOf = (sent: SentMessageRecord | undefined) =>
  sent?.headers === undefined ? {} : { headers: sent.headers };

const encodeRawEmail = (lines: readonly string[]) =>
  textEncoder.encode(lines.join("\r\n"));

const buildDsnEmail = (options: {
  readonly deliveredTo: string;
  readonly feedbackToken?: string | undefined;
  readonly finalRecipient: string;
  readonly originalMessageId: string;
  readonly status: string;
}) => {
  const originalHeaders = [
    "From: news@acme.example",
    `To: ${options.finalRecipient}`,
    "Subject: Original",
  ];

  if (options.feedbackToken !== undefined) {
    originalHeaders.push(`${SMTP_FEEDBACK_HEADER}: ${options.feedbackToken}`);
  }

  return encodeRawEmail([
    "From: Mail Delivery Subsystem <mailer-daemon@mx.example.com>",
    `To: ${options.deliveredTo}`,
    `Delivered-To: ${options.deliveredTo}`,
    "Subject: Delivery Status Notification (Failure)",
    'Content-Type: multipart/report; report-type=delivery-status; boundary="dsn-boundary"',
    "",
    "--dsn-boundary",
    "Content-Type: text/plain; charset=utf-8",
    "",
    "Delivery failed.",
    "",
    "--dsn-boundary",
    "Content-Type: message/delivery-status",
    "",
    "Reporting-MTA: dns; mx.example.com",
    `Original-Message-ID: ${options.originalMessageId}`,
    "",
    `Final-Recipient: rfc822; ${options.finalRecipient}`,
    "Action: failed",
    `Status: ${options.status}`,
    "",
    "--dsn-boundary",
    "Content-Type: text/rfc822-headers",
    "",
    ...originalHeaders,
    "",
    "--dsn-boundary--",
    "",
  ]);
};

const buildArfEmail = (options: {
  readonly deliveredTo: string;
  readonly feedbackToken?: string | undefined;
  readonly originalMailFrom?: string | undefined;
  readonly originalMessageId: string;
  readonly originalRcptTo: string;
}) => {
  const reportLines = [
    "Feedback-Type: abuse",
    "User-Agent: ISP-FBL/1.0",
    "Version: 1",
    `Original-Rcpt-To: ${options.originalRcptTo}`,
  ];

  if (options.originalMailFrom !== undefined) {
    reportLines.push(`Original-Mail-From: ${options.originalMailFrom}`);
  }

  const originalHeaders = [
    "From: news@acme.example",
    `To: ${options.originalRcptTo}`,
    "Subject: Original",
    `Message-ID: ${options.originalMessageId}`,
  ];

  if (options.feedbackToken !== undefined) {
    originalHeaders.push(`${SMTP_FEEDBACK_HEADER}: ${options.feedbackToken}`);
  }

  return encodeRawEmail([
    "From: feedback@isp.example.com",
    `To: ${options.deliveredTo}`,
    `Delivered-To: ${options.deliveredTo}`,
    "Subject: FW: Spam complaint",
    'Content-Type: multipart/report; report-type=feedback-report; boundary="arf-boundary"',
    "",
    "--arf-boundary",
    "Content-Type: text/plain; charset=utf-8",
    "",
    "Abuse report.",
    "",
    "--arf-boundary",
    "Content-Type: message/feedback-report",
    "",
    ...reportLines,
    "",
    "--arf-boundary",
    "Content-Type: text/rfc822-headers",
    "",
    ...originalHeaders,
    "",
    "--arf-boundary--",
    "",
  ]);
};

const makeBounceError = (kind: "hard-bounce" | "soft-bounce", detail: string) =>
  new SendBounced({
    failed: new SendFailed({ detail, reason: "rejected" }),
    kind,
  });

const normalizeSent = (entry: {
  readonly email: {
    readonly envelopeFrom?: string | undefined;
    readonly headers?: Readonly<Record<string, string>> | undefined;
    readonly html?: string | undefined;
    readonly subject?: string | undefined;
    readonly text?: string | undefined;
    readonly to?: string | undefined;
  };
}) =>
  ({
    envelopeFrom: entry.email.envelopeFrom,
    headers:
      entry.email.headers === undefined
        ? undefined
        : { ...entry.email.headers },
    html: entry.email.html ?? "",
    subject: entry.email.subject ?? "",
    text: entry.email.text ?? "",
    to: entry.email.to ?? "",
  }) satisfies SentMessageRecord;

const startOwnClock = Effect.gen(function* initClock() {
  const now = yield* TestClock.withLive(Clock.currentTimeMillis);
  yield* TestClock.setTime(now);
});

const setupBaseOrg = (domain: string) =>
  Effect.gen(function* initOrg() {
    const owner = yield* ownOrganization;
    const { client, params } = owner;

    yield* client.organizations.updatePostalAddress({
      params,
      payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
    });

    yield* addReadySendingDomain(owner, domain);
    const list = yield* newList(owner, "Subscribers");

    return { list, owner };
  });

const setupSesHarness = (domain: string) =>
  Effect.gen(function* initSes() {
    const { list, owner } = yield* setupBaseOrg(domain);
    const { client, params } = owner;
    const outbox = yield* SesOutbox;
    const fetchFn = yield* AppFetch;
    const signer = yield* SnsSigner;
    const fromEmail = `news@${domain}`;

    const connection = yield* client.providerConnections.create({
      params,
      payload: { ...SES_ACCOUNT, from: { email: fromEmail } },
    });

    const { url } = yield* client.providerConnections.sesNotificationsUrl({
      params: { ...params, providerConnectionId: connection.id },
    });

    return {
      connectionId: connection.id,
      deliverFeedback: (events) =>
        Effect.gen(function* deliverSes() {
          for (const event of events) {
            const message =
              event.kind === "complaint"
                ? sesComplaint(event.providerMessageId)
                : sesBounce(
                    event.providerMessageId,
                    event.kind === "hard-bounce" ? "Permanent" : "Transient"
                  );

            const status = yield* postSignedSns(
              url,
              notification(message)
            ).pipe(
              Effect.provideService(AppFetch, fetchFn),
              Effect.provideService(SnsSigner, signer)
            );

            assert.strictEqual(status, 200);
          }
        }),
      domain,
      fromEmail,
      listId: list.id,
      owner,
      sentMessages: outbox.sent.pipe(
        Effect.map((entries) => entries.map(normalizeSent))
      ),
    } satisfies ProviderHarness;
  });

const setupMailgunHarness = (domain: string) =>
  Effect.gen(function* initMailgun() {
    const { list, owner } = yield* setupBaseOrg(domain);
    const { client, params } = owner;
    const outbox = yield* MailgunOutbox;
    const fetchFn = yield* AppFetch;
    const fromEmail = `news@${domain}`;

    const connection = yield* client.providerConnections.create({
      params,
      payload: {
        credentials: { apiKey: Redacted.make("test-mg-matrix-key") },
        from: { email: fromEmail, name: "Acme MG" },
        mailgun: { domain, region: "eu" },
        name: "Mailgun Matrix",
        provider: "mailgun",
      },
    });

    const { url } = yield* client.providerConnections.mailgunNotificationsUrl({
      params: { ...params, providerConnectionId: connection.id },
    });

    return {
      connectionId: connection.id,
      deliverFeedback: (events) =>
        Effect.gen(function* deliverMailgun() {
          const ts = String(Math.floor(Date.now() / 1000));

          for (const event of events) {
            const token = `tok-${event.eventId}`;

            const sig = createHmac("sha256", RECORDING_MAILGUN_SIGNING_KEY)
              .update(`${ts}${token}`)
              .digest("hex");

            const eventData =
              event.kind === "complaint"
                ? {
                    event: "complained",
                    id: event.eventId,
                    message: {
                      headers: { "message-id": `<${event.providerMessageId}>` },
                    },
                  }
                : {
                    event: "failed",
                    id: event.eventId,
                    message: {
                      headers: { "message-id": `<${event.providerMessageId}>` },
                    },
                    severity:
                      event.kind === "hard-bounce" ? "permanent" : "temporary",
                  };

            yield* postText(
              fetchFn,
              url,
              JSON.stringify({
                "event-data": eventData,
                signature: { signature: sig, timestamp: ts, token },
              }),
              { "content-type": "application/json" }
            );
          }
        }),
      domain,
      fromEmail,
      listId: list.id,
      owner,
      sentMessages: outbox.sent.pipe(
        Effect.map((entries) => entries.map(normalizeSent))
      ),
    } satisfies ProviderHarness;
  });

const setupPostmarkHarness = (domain: string) =>
  Effect.gen(function* initPostmark() {
    const { list, owner } = yield* setupBaseOrg(domain);
    const { client, params } = owner;
    const outbox = yield* PostmarkOutbox;
    const fetchFn = yield* AppFetch;
    const fromEmail = `news@${domain}`;

    const connection = yield* client.providerConnections.create({
      params,
      payload: {
        credentials: { serverToken: Redacted.make("test-pm-matrix-token") },
        from: { email: fromEmail, name: "Acme PM" },
        name: "Postmark Matrix",
        postmark: { messageStream: "broadcast", streamType: "broadcast" },
        provider: "postmark",
      },
    });

    const { url } = yield* client.providerConnections.postmarkNotificationsUrl({
      params: { ...params, providerConnectionId: connection.id },
    });

    const setups = yield* outbox.webhookSetups;
    const matching = setups.find((item) => item.webhookUrl === url);

    const secret = Redacted.value(matching?.webhookSecret ?? Redacted.make(""));
    assert.strictEqual(secret.length, 64);

    let nextId = 1000;

    return {
      connectionId: connection.id,
      deliverFeedback: (events) =>
        Effect.gen(function* deliverPostmark() {
          for (const event of events) {
            nextId += 1;

            const body =
              event.kind === "complaint"
                ? {
                    ID: nextId,
                    MessageID: event.providerMessageId,
                    RecordType: "SpamComplaint",
                  }
                : {
                    ID: nextId,
                    MessageID: event.providerMessageId,
                    RecordType: "Bounce",
                    Type:
                      event.kind === "hard-bounce"
                        ? "HardBounce"
                        : "SoftBounce",
                    TypeCode: event.kind === "hard-bounce" ? 1 : 4096,
                  };

            yield* postText(fetchFn, url, JSON.stringify(body), {
              "X-Mailquilt-Webhook-Secret": secret,
              "content-type": "application/json",
            });
          }
        }),
      domain,
      fromEmail,
      listId: list.id,
      owner,
      sentMessages: outbox.sent.pipe(
        Effect.map((entries) => entries.map(normalizeSent))
      ),
    } satisfies ProviderHarness;
  });

const setupSendGridHarness = (domain: string) =>
  Effect.gen(function* initSendGrid() {
    const { list, owner } = yield* setupBaseOrg(domain);
    const { client, params } = owner;
    const outbox = yield* SendGridOutbox;
    const fetchFn = yield* AppFetch;
    const fromEmail = `news@${domain}`;

    const connection = yield* client.providerConnections.create({
      params,
      payload: {
        credentials: { apiKey: Redacted.make("test-sg-matrix-key") },
        from: { email: fromEmail, name: "Acme SG" },
        name: "SendGrid Matrix",
        provider: "sendgrid",
      },
    });

    const { url } = yield* client.providerConnections.sendGridNotificationsUrl({
      params: { ...params, providerConnectionId: connection.id },
    });

    return {
      connectionId: connection.id,
      deliverFeedback: (events) =>
        Effect.gen(function* deliverSendGrid() {
          const ts = String(Math.floor(Date.now() / 1000));

          const payload = events.map((event) => {
            if (event.kind === "complaint") {
              return {
                event: "spamreport",
                sg_event_id: event.eventId,
                sg_message_id: `${event.providerMessageId}.filterdrecv.0`,
              };
            }

            return {
              event: "bounce",
              sg_event_id: event.eventId,
              sg_message_id: `${event.providerMessageId}.filterdrecv.0`,
              status: event.kind === "hard-bounce" ? "5.1.1" : "4.2.2",
              type: "bounce",
            };
          });

          const rawBytes = textEncoder.encode(JSON.stringify(payload));
          const signature = yield* outbox.signWebhook(ts, rawBytes);

          yield* postBytes(fetchFn, url, rawBytes, {
            "content-type": "application/json",
            "x-twilio-email-event-webhook-signature": signature,
            "x-twilio-email-event-webhook-timestamp": ts,
          });
        }),
      domain,
      fromEmail,
      listId: list.id,
      owner,
      sentMessages: outbox.sent.pipe(
        Effect.map((entries) => entries.map(normalizeSent))
      ),
    } satisfies ProviderHarness;
  });

const setupSmtpImapHarness = (domain: string) =>
  Effect.gen(function* initSmtpImap() {
    const { list, owner } = yield* setupBaseOrg(domain);
    const { client, params } = owner;
    const outbox = yield* SmtpOutbox;
    const imapOutbox = yield* ImapOutbox;
    const fromEmail = `news@${domain}`;
    const returnPath = `bounces@${domain}`;

    const connection = yield* client.providerConnections.create({
      params,
      payload: {
        from: { email: fromEmail, name: "Acme SMTP IMAP" },
        name: "SMTP IMAP Matrix",
        provider: "smtp",
        smtp: { host: `smtp.${domain}`, port: 587, security: "starttls" },
      },
    });

    yield* imapOutbox.setUidValidity(1);

    yield* client.providerConnections.saveSmtpBounceMailbox({
      params: { ...params, providerConnectionId: connection.id },
      payload: {
        credentials: {
          password: Redacted.make("imap-matrix-secret"),
          username: Redacted.make("imap-matrix-user"),
        },
        host: `imap.${domain}`,
        port: 993,
        returnPath,
        security: "tls",
        useVerp: true,
      },
    });

    return {
      connectionId: connection.id,
      deliverFeedback: (events) =>
        Effect.gen(function* deliverSmtpImap() {
          for (const event of events) {
            const feedbackToken = event.sent?.headers?.[SMTP_FEEDBACK_HEADER];

            const message =
              event.kind === "complaint"
                ? buildArfEmail({
                    deliveredTo: returnPath,
                    feedbackToken,
                    originalMailFrom: event.sent?.envelopeFrom,
                    originalMessageId: event.providerMessageId,
                    originalRcptTo: event.recipient,
                  })
                : buildDsnEmail({
                    deliveredTo: event.sent?.envelopeFrom ?? returnPath,
                    feedbackToken,
                    finalRecipient: event.recipient,
                    originalMessageId: event.providerMessageId,
                    status: event.kind === "hard-bounce" ? "5.1.1" : "4.2.2",
                  });

            yield* imapOutbox.pushMessage(message);
          }

          yield* client.providerConnections.pollSmtpBounceMailbox({
            params: { ...params, providerConnectionId: connection.id },
          });
        }),
      domain,
      fromEmail,
      listId: list.id,
      owner,
      sentMessages: outbox.sent.pipe(
        Effect.map((entries) => entries.map(normalizeSent))
      ),
    } satisfies ProviderHarness;
  });

const setupSmtpWebhookHarness = (domain: string) =>
  Effect.gen(function* initSmtpWebhook() {
    const { list, owner } = yield* setupBaseOrg(domain);
    const { client, params } = owner;
    const outbox = yield* SmtpOutbox;
    const fetchFn = yield* AppFetch;
    const fromEmail = `news@${domain}`;

    const connection = yield* client.providerConnections.create({
      params,
      payload: {
        from: { email: fromEmail, name: "Acme SMTP Webhook" },
        name: "SMTP Webhook Matrix",
        provider: "smtp",
        smtp: { host: `smtp.${domain}`, port: 587, security: "starttls" },
      },
    });

    yield* client.providerConnections.saveSmtpWebhookSecret({
      params: { ...params, providerConnectionId: connection.id },
      payload: { signingSecret: Redacted.make(SMTP_WEBHOOK_SECRET) },
    });

    const { url } = yield* client.providerConnections.smtpNotificationsUrl({
      params: { ...params, providerConnectionId: connection.id },
    });

    return {
      connectionId: connection.id,
      deliverFeedback: (events) =>
        Effect.gen(function* deliverSmtpWebhook() {
          const ts = String(Math.floor(Date.now() / 1000));

          const rawBody = JSON.stringify({
            events: events.map((event) => {
              const feedbackToken = event.sent?.headers?.[SMTP_FEEDBACK_HEADER];

              const base: SmtpWebhookEventBody = {
                eventId: event.eventId,
                kind: event.kind,
                messageId: event.providerMessageId,
                recipient: event.recipient,
              };

              if (feedbackToken !== undefined) {
                base.feedbackToken = feedbackToken;
              }

              return base;
            }),
          });

          const sig = createHmac("sha256", SMTP_WEBHOOK_SECRET)
            .update(`${ts}.${rawBody}`)
            .digest("hex");

          yield* postText(fetchFn, url, rawBody, {
            "content-type": "application/json",
            [SMTP_WEBHOOK_SIGNATURE_HEADER]: `v1=${sig}`,
            [SMTP_WEBHOOK_TIMESTAMP_HEADER]: ts,
          });
        }),
      domain,
      fromEmail,
      listId: list.id,
      owner,
      sentMessages: outbox.sent.pipe(
        Effect.map((entries) => entries.map(normalizeSent))
      ),
    } satisfies ProviderHarness;
  });

const createHarnessFor = (key: MatrixKey, domain: string) => {
  if (key === "ses") {
    return setupSesHarness(domain);
  }

  if (key === "mailgun") {
    return setupMailgunHarness(domain);
  }

  if (key === "postmark") {
    return setupPostmarkHarness(domain);
  }

  if (key === "sendgrid") {
    return setupSendGridHarness(domain);
  }

  if (key === "smtp-imap") {
    return setupSmtpImapHarness(domain);
  }

  return setupSmtpWebhookHarness(domain);
};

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

const assertBounceAndComplaintSuppressions = (
  organizationId: OrganizationId,
  emails: {
    readonly complaint: string;
    readonly hard: string;
    readonly soft: string;
  }
) =>
  Effect.gen(function* checkSuppressions() {
    assert.strictEqual(
      yield* suppressionReasonFor(organizationId, emails.hard),
      "hard-bounce"
    );
    assert.strictEqual(
      yield* suppressionReasonFor(organizationId, emails.complaint),
      "complaint"
    );
    assert.isNull(yield* suppressionReasonFor(organizationId, emails.soft));
  });

const verifyCampaignSurface = (
  harness: ProviderHarness,
  providerKey: MatrixKey
) =>
  Effect.gen(function* checkCampaign() {
    const { client, params } = harness.owner;
    const worker = yield* QueueWorker;
    const sql = yield* SqlClient.SqlClient;
    const { domain } = harness;
    const targetUrl = `https://example.com/${providerKey}/offer`;
    const deliveredEmail = `del-${providerKey}@${domain}`;
    const engagedEmail = `eng-${providerKey}@${domain}`;
    const unsubEmail = `uns-${providerKey}@${domain}`;
    const hardEmail = `hrd-${providerKey}@${domain}`;
    const softEmail = `sft-${providerKey}@${domain}`;
    const complaintEmail = `cmp-${providerKey}@${domain}`;

    for (const email of [
      deliveredEmail,
      engagedEmail,
      unsubEmail,
      hardEmail,
      softEmail,
      complaintEmail,
    ]) {
      yield* client.contacts.create({
        params,
        payload: { email, listIds: [harness.listId] },
      });
    }

    const subject = `Matrix Campaign ${providerKey}`;

    const campaign = yield* client.campaigns.create({
      params,
      payload: {
        excludedListIds: [],
        from: { email: harness.fromEmail },
        html: `<html><body><p><a href="${targetUrl}">Offer</a></p></body></html>`,
        listIds: [harness.listId],
        providerConnectionId: harness.connectionId,
        sampleFirst: true,
        subject,
        trackClicks: true,
        trackOpens: true,
      },
    });

    assert.isTrue(campaign.sampleFirst);

    yield* client.campaigns.send({
      params: { ...params, campaignId: campaign.id },
    });
    yield* TestClock.withLive(worker.deliverAll);

    const sent = (yield* harness.sentMessages).filter(
      (entry) => entry.subject === subject
    );

    const byTo = new Map(sent.map((entry) => [entry.to, entry]));
    const engagedSent = byTo.get(engagedEmail);

    const openUrl =
      TRACK_OPEN_SRC.exec(engagedSent?.html ?? "")?.groups?.src ?? "";

    const clickUrl =
      [...(engagedSent?.html ?? "").matchAll(TRACK_CLICK_HREFS)][0]?.groups
        ?.href ?? "";

    assert.isNotEmpty(openUrl);
    assert.isNotEmpty(clickUrl);
    assert.strictEqual((yield* getUrl(openUrl)).status, 200);
    assert.strictEqual((yield* getUrl(clickUrl, "manual")).status, 302);

    const unsubPath = unsubscribePath(headersOf(byTo.get(unsubEmail)));

    assert.strictEqual((yield* post(unsubPath, ONE_CLICK)).status, 200);

    const msgRows = yield* sql<{
      readonly email: string;
      readonly provider_message_id: string;
    }>`
      select c.email, cr.provider_message_id
      from campaign_recipients cr
      join contacts c on c.organization_id = cr.organization_id and c.id = cr.contact_id
      where cr.organization_id = ${params.organizationId}
        and cr.campaign_id = ${campaign.id}
    `;

    const msgIdByEmail = new Map(
      msgRows.map((row) => [row.email, row.provider_message_id])
    );

    yield* harness.deliverFeedback([
      {
        eventId: `${providerKey}-cmp-hard`,
        kind: "hard-bounce",
        providerMessageId: msgIdByEmail.get(hardEmail) ?? "",
        recipient: hardEmail,
        sent: byTo.get(hardEmail),
      },
      {
        eventId: `${providerKey}-cmp-soft`,
        kind: "soft-bounce",
        providerMessageId: msgIdByEmail.get(softEmail) ?? "",
        recipient: softEmail,
        sent: byTo.get(softEmail),
      },
      {
        eventId: `${providerKey}-cmp-comp`,
        kind: "complaint",
        providerMessageId: msgIdByEmail.get(complaintEmail) ?? "",
        recipient: complaintEmail,
        sent: byTo.get(complaintEmail),
      },
    ]);

    const report = yield* client.campaigns.report({
      params: { ...params, campaignId: campaign.id },
    });

    assert.strictEqual(report.sent, 6);
    assert.strictEqual(report.failed, 0);
    assert.strictEqual(report.bounced, 2);
    assert.strictEqual(report.hardBounced, 1);
    assert.strictEqual(report.softBounced, 1);
    assert.strictEqual(report.complained, 1);
    assert.strictEqual(report.delivered, 4);
    assert.strictEqual(report.opened, 1);
    assert.strictEqual(report.clicked, 1);
    assert.strictEqual(report.unsubscribed, 1);
    assert.isTrue(report.feedbackTracked);
    assert.deepStrictEqual(
      report.links.map((link) => ({ ...link })),
      [{ totalClicks: 1, uniqueClicks: 1, url: targetUrl }]
    );

    yield* assertBounceAndComplaintSuppressions(params.organizationId, {
      complaint: complaintEmail,
      hard: hardEmail,
      soft: softEmail,
    });
    assert.isNull(
      yield* suppressionReasonFor(params.organizationId, deliveredEmail)
    );
  });

const assertAutomationDeliveryOutcomes = (
  organizationId: OrganizationId,
  emails: {
    readonly complaint: string;
    readonly engaged: string;
    readonly hard: string;
    readonly soft: string;
  }
) =>
  Effect.gen(function* checkAutoRows() {
    const sql = yield* SqlClient.SqlClient;

    const finalRows = yield* sql<{
      readonly clicked_at: unknown;
      readonly complained_at: unknown;
      readonly email: string;
      readonly hard_bounced_at: unknown;
      readonly opened_at: unknown;
      readonly soft_bounced_at: unknown;
      readonly unsubscribed_at: unknown;
    }>`
      select c.email, ad.opened_at, ad.clicked_at, ad.unsubscribed_at,
             ad.hard_bounced_at, ad.soft_bounced_at, ad.complained_at
      from automation_deliveries ad
      join contacts c on c.organization_id = ad.organization_id and c.id = ad.contact_id
      where ad.organization_id = ${organizationId}
    `;

    const finalByEmail = new Map(finalRows.map((row) => [row.email, row]));

    assert.isNotNull(finalByEmail.get(emails.engaged)?.opened_at);
    assert.isNotNull(finalByEmail.get(emails.engaged)?.clicked_at);
    assert.isNotNull(finalByEmail.get(emails.engaged)?.unsubscribed_at);
    assert.isNotNull(finalByEmail.get(emails.hard)?.hard_bounced_at);
    assert.isNotNull(finalByEmail.get(emails.soft)?.soft_bounced_at);
    assert.isNotNull(finalByEmail.get(emails.complaint)?.complained_at);

    yield* assertBounceAndComplaintSuppressions(organizationId, emails);
  });

const verifyAutomationSurface = (
  harness: ProviderHarness,
  providerKey: MatrixKey
) =>
  Effect.gen(function* checkAutomation() {
    const { client, params } = harness.owner;
    const worker = yield* QueueWorker;
    const sql = yield* SqlClient.SqlClient;
    const { domain } = harness;
    const autoList = yield* newList(harness.owner, `Auto ${providerKey}`);
    const subject = `Matrix Auto ${providerKey}`;
    const targetUrl = `https://example.com/${providerKey}/auto`;

    const automation = yield* client.automations.create({
      params,
      payload: {
        definition: {
          entryStepId: "send_step",
          steps: [
            {
              fromEmail: harness.fromEmail,
              fromName: "Acme Auto",
              html: `<html><body><p><a href="${targetUrl}">Go</a></p></body></html>`,
              id: "send_step",
              kind: "send",
              nextStepId: null,
              providerConnectionId: null,
              replyTo: null,
              subject,
              text: null,
              trackClicks: true,
              trackOpens: true,
            },
          ],
          trigger: {
            kind: "list_joined",
            listId: autoList.id,
            reEntry: "always",
          },
        },
        name: `Matrix Flow ${providerKey}`,
        providerConnectionId: harness.connectionId,
      },
    });

    yield* client.automations.publish({
      params: { ...params, automationId: automation.id },
    });

    const hardEmail = `ahrd-${providerKey}@${domain}`;
    const softEmail = `asft-${providerKey}@${domain}`;
    const compEmail = `acmp-${providerKey}@${domain}`;
    const engEmail = `aeng-${providerKey}@${domain}`;

    for (const email of [hardEmail, softEmail, compEmail, engEmail]) {
      yield* client.contacts.create({
        params,
        payload: { email, listIds: [autoList.id] },
      });
      yield* TestClock.withLive(worker.deliverAll);
    }

    const sent = (yield* harness.sentMessages).filter(
      (entry) => entry.subject === subject
    );

    const byTo = new Map(sent.map((entry) => [entry.to, entry]));
    const engSent = byTo.get(engEmail);

    const openUrl = TRACK_OPEN_SRC.exec(engSent?.html ?? "")?.groups?.src ?? "";

    const clickUrl =
      [...(engSent?.html ?? "").matchAll(TRACK_CLICK_HREFS)][0]?.groups?.href ??
      "";

    const unsubPath = unsubscribePath(headersOf(engSent));

    assert.strictEqual((yield* getUrl(openUrl)).status, 200);
    assert.strictEqual((yield* getUrl(clickUrl, "manual")).status, 302);
    assert.strictEqual((yield* post(unsubPath, ONE_CLICK)).status, 200);

    const msgRows = yield* sql<{
      readonly email: string;
      readonly provider_message_id: string;
    }>`
      select c.email, ad.provider_message_id
      from automation_deliveries ad
      join contacts c on c.organization_id = ad.organization_id and c.id = ad.contact_id
      where ad.organization_id = ${params.organizationId}
    `;

    assert.strictEqual(msgRows.length, 4);

    const msgIdByEmail = new Map(
      msgRows.map((row) => [row.email, row.provider_message_id])
    );

    yield* harness.deliverFeedback([
      {
        eventId: `${providerKey}-auto-hard`,
        kind: "hard-bounce",
        providerMessageId: msgIdByEmail.get(hardEmail) ?? "",
        recipient: hardEmail,
        sent: byTo.get(hardEmail),
      },
      {
        eventId: `${providerKey}-auto-soft`,
        kind: "soft-bounce",
        providerMessageId: msgIdByEmail.get(softEmail) ?? "",
        recipient: softEmail,
        sent: byTo.get(softEmail),
      },
      {
        eventId: `${providerKey}-auto-comp`,
        kind: "complaint",
        providerMessageId: msgIdByEmail.get(compEmail) ?? "",
        recipient: compEmail,
        sent: byTo.get(compEmail),
      },
    ]);

    yield* assertAutomationDeliveryOutcomes(params.organizationId, {
      complaint: compEmail,
      engaged: engEmail,
      hard: hardEmail,
      soft: softEmail,
    });
  });

const verifyTransactionalSurface = (
  harness: ProviderHarness,
  providerKey: MatrixKey
) =>
  Effect.gen(function* checkTransactional() {
    const { client, params } = harness.owner;
    const worker = yield* QueueWorker;
    const sql = yield* SqlClient.SqlClient;
    const { domain } = harness;
    const hardEmail = `thrd-${providerKey}@${domain}`;
    const softEmail = `tsft-${providerKey}@${domain}`;
    const compEmail = `tcmp-${providerKey}@${domain}`;
    const subject = `Matrix Trx ${providerKey}`;

    for (const email of [hardEmail, softEmail, compEmail]) {
      yield* client.transactional.send({
        headers: {},
        params,
        payload: {
          fromEmail: harness.fromEmail,
          html: '<p>Code: <a href="https://example.com/reset">Reset</a></p>',
          providerConnectionId: harness.connectionId,
          subject,
          to: email,
        },
      });
    }

    yield* TestClock.withLive(worker.deliverAll);

    const sent = (yield* harness.sentMessages).filter(
      (entry) => entry.subject === subject
    );

    assert.strictEqual(sent.length, 3);

    for (const entry of sent) {
      assert.notInclude(entry.html, "/t/o?token=");
      assert.notInclude(entry.html, "/t/c?token=");
      assert.isUndefined(entry.headers?.["List-Unsubscribe"]);
    }

    const byTo = new Map(sent.map((entry) => [entry.to, entry]));

    const msgRows = yield* sql<{
      readonly provider_message_id: string;
      readonly to_email: string;
    }>`
      select to_email, provider_message_id
      from transactional_messages
      where organization_id = ${params.organizationId}
    `;

    const msgIdByEmail = new Map(
      msgRows.map((row) => [row.to_email, row.provider_message_id])
    );

    yield* harness.deliverFeedback([
      {
        eventId: `${providerKey}-trx-hard`,
        kind: "hard-bounce",
        providerMessageId: msgIdByEmail.get(hardEmail) ?? "",
        recipient: hardEmail,
        sent: byTo.get(hardEmail),
      },
      {
        eventId: `${providerKey}-trx-soft`,
        kind: "soft-bounce",
        providerMessageId: msgIdByEmail.get(softEmail) ?? "",
        recipient: softEmail,
        sent: byTo.get(softEmail),
      },
      {
        eventId: `${providerKey}-trx-comp`,
        kind: "complaint",
        providerMessageId: msgIdByEmail.get(compEmail) ?? "",
        recipient: compEmail,
        sent: byTo.get(compEmail),
      },
    ]);

    const finalRows = yield* sql<{
      readonly complained_at: unknown;
      readonly hard_bounced_at: unknown;
      readonly soft_bounced_at: unknown;
      readonly to_email: string;
    }>`
      select to_email, hard_bounced_at, soft_bounced_at, complained_at
      from transactional_messages
      where organization_id = ${params.organizationId}
    `;

    const finalByEmail = new Map(finalRows.map((row) => [row.to_email, row]));

    assert.isNotNull(finalByEmail.get(hardEmail)?.hard_bounced_at);
    assert.isNotNull(finalByEmail.get(softEmail)?.soft_bounced_at);
    assert.isNotNull(finalByEmail.get(compEmail)?.complained_at);

    yield* assertBounceAndComplaintSuppressions(params.organizationId, {
      complaint: compEmail,
      hard: hardEmail,
      soft: softEmail,
    });
  });

const verifyConfirmationSurface = (
  harness: ProviderHarness,
  providerKey: MatrixKey
) =>
  Effect.gen(function* checkConfirmation() {
    const { client, params } = harness.owner;
    const worker = yield* QueueWorker;
    const sql = yield* SqlClient.SqlClient;
    const { domain } = harness;
    const subject = `Confirm ${providerKey}`;

    const doiList = yield* client.lists.create({
      params,
      payload: {
        confirmationEmail: {
          body: "Please confirm.",
          buttonLabel: "Confirm",
          providerConnectionId: harness.connectionId,
          subject,
        },
        doubleOptIn: true,
        name: `DOI ${providerKey}`,
      },
    });

    const hardEmail = `dhrd-${providerKey}@${domain}`;
    const softEmail = `dsft-${providerKey}@${domain}`;
    const compEmail = `dcmp-${providerKey}@${domain}`;

    for (const email of [hardEmail, softEmail, compEmail]) {
      yield* client.contacts.create({
        params,
        payload: { email, listIds: [doiList.id] },
      });
    }

    yield* TestClock.withLive(worker.deliverAll);

    const sent = (yield* harness.sentMessages).filter(
      (entry) => entry.subject === subject
    );

    const byTo = new Map(sent.map((entry) => [entry.to, entry]));

    const msgRows = yield* sql<{
      readonly email: string;
      readonly provider_message_id: string;
    }>`
      select email, provider_message_id
      from confirmation_deliveries
      where organization_id = ${params.organizationId}
    `;

    const msgIdByEmail = new Map(
      msgRows.map((row) => [row.email, row.provider_message_id])
    );

    yield* harness.deliverFeedback([
      {
        eventId: `${providerKey}-doi-hard`,
        kind: "hard-bounce",
        providerMessageId: msgIdByEmail.get(hardEmail) ?? "",
        recipient: hardEmail,
        sent: byTo.get(hardEmail),
      },
      {
        eventId: `${providerKey}-doi-soft`,
        kind: "soft-bounce",
        providerMessageId: msgIdByEmail.get(softEmail) ?? "",
        recipient: softEmail,
        sent: byTo.get(softEmail),
      },
      {
        eventId: `${providerKey}-doi-comp`,
        kind: "complaint",
        providerMessageId: msgIdByEmail.get(compEmail) ?? "",
        recipient: compEmail,
        sent: byTo.get(compEmail),
      },
    ]);

    const finalRows = yield* sql<{
      readonly complained_at: unknown;
      readonly email: string;
      readonly hard_bounced_at: unknown;
      readonly soft_bounced_at: unknown;
    }>`
      select email, hard_bounced_at, soft_bounced_at, complained_at
      from confirmation_deliveries
      where organization_id = ${params.organizationId}
    `;

    const finalByEmail = new Map(finalRows.map((row) => [row.email, row]));

    assert.isNotNull(finalByEmail.get(hardEmail)?.hard_bounced_at);
    assert.isNotNull(finalByEmail.get(softEmail)?.soft_bounced_at);
    assert.isNotNull(finalByEmail.get(compEmail)?.complained_at);

    yield* assertBounceAndComplaintSuppressions(params.organizationId, {
      complaint: compEmail,
      hard: hardEmail,
      soft: softEmail,
    });
  });

const verifyAutoPauseSurface = (
  harness: ProviderHarness,
  providerKey: MatrixKey
) =>
  Effect.gen(function* checkAutoPause() {
    const { client, params } = harness.owner;
    const worker = yield* QueueWorker;
    const inbox = yield* QueueInbox;
    const sql = yield* SqlClient.SqlClient;
    const mailerOutbox = yield* SystemMailerOutbox;
    const pauseList = yield* newList(harness.owner, `Pause ${providerKey}`);

    yield* seedSubscribedContacts(
      params.organizationId,
      pauseList.id,
      `mxp-${providerKey}`,
      200
    );

    const subject = `Matrix AutoPause ${providerKey}`;

    const campaign = yield* client.campaigns.create({
      params,
      payload: {
        excludedListIds: [],
        from: { email: harness.fromEmail },
        html: "<p>Sample first and auto-pause</p>",
        listIds: [pauseList.id],
        providerConnectionId: harness.connectionId,
        sampleFirst: true,
        subject,
      },
    });

    assert.isTrue(campaign.sampleFirst);

    yield* client.campaigns.send({
      params: { ...params, campaignId: campaign.id },
    });

    const afterStart = yield* client.campaigns.get({
      params: { ...params, campaignId: campaign.id },
    });

    assert.strictEqual(afterStart.status, "sending");
    assert.strictEqual(afterStart.sampleSize, 100);

    const alertsBefore = (yield* mailerOutbox.sent).length;
    yield* TestClock.withLive(worker.deliverAll);

    const waiting = yield* client.campaigns.get({
      params: { ...params, campaignId: campaign.id },
    });

    assert.isNotNull(waiting.sampleEvaluateAt);

    const sent = (yield* harness.sentMessages).filter(
      (entry) => entry.subject === subject
    );

    const byTo = new Map(sent.map((entry) => [entry.to, entry]));

    const msgRows = yield* sql<{
      readonly email: string;
      readonly provider_message_id: string;
    }>`
      select c.email, cr.provider_message_id
      from campaign_recipients cr
      join contacts c on c.organization_id = cr.organization_id and c.id = cr.contact_id
      where cr.organization_id = ${params.organizationId}
        and cr.campaign_id = ${campaign.id}
        and cr.provider_message_id is not null
      limit 6
    `;

    assert.strictEqual(msgRows.length, 6);

    yield* harness.deliverFeedback(
      msgRows.map((row, idx) => ({
        eventId: `${providerKey}-pause-${idx}`,
        kind: "hard-bounce" as const,
        providerMessageId: row.provider_message_id,
        recipient: row.email,
        sent: byTo.get(row.email),
      }))
    );

    if (waiting.sampleEvaluateAt === null) {
      return;
    }

    yield* TestClock.setTime(DateTime.toEpochMillis(waiting.sampleEvaluateAt));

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
  });

const MATRIX_PROVIDERS: readonly MatrixKey[] = [
  "ses",
  "mailgun",
  "postmark",
  "sendgrid",
  "smtp-imap",
  "smtp-webhook",
];

layer(TestApp, { timeout: Duration.minutes(3) })(
  "5-Provider × 4-Surface cross-provider metrics matrix",
  (test) => {
    for (const providerKey of MATRIX_PROVIDERS) {
      test.effect(
        `${providerKey}: identical metrics, Suppressions, Sample-first, and Auto-pause across Campaigns, Automations, Transactional, and Confirmations`,
        () =>
          Effect.gen(function* runMatrixRow() {
            yield* startOwnClock;

            const harness = yield* createHarnessFor(
              providerKey,
              `mx-${providerKey}.example`
            );

            yield* verifyCampaignSurface(harness, providerKey);
            yield* verifyAutomationSurface(harness, providerKey);
            yield* verifyTransactionalSurface(harness, providerKey);
            yield* verifyConfirmationSurface(harness, providerKey);
            yield* verifyAutoPauseSurface(harness, providerKey);
          }).pipe(Effect.provide(TestClock.layer()))
      );
    }

    test.effect(
      "plain unconfigured SMTP tracks opens, per-link clicks, unsubscribes, and sync 5xx bounces while keeping feedbackTracked false and coercing sampleFirst to false",
      () =>
        Effect.gen(function* plainUnconfiguredSmtp() {
          const domain = "mx-smtp-plain.example";
          const { list, owner } = yield* setupBaseOrg(domain);
          const { client, params } = owner;
          const smtpOutbox = yield* SmtpOutbox;
          const worker = yield* QueueWorker;

          const smtp = yield* client.providerConnections.create({
            params,
            payload: {
              from: { email: `news@${domain}`, name: "Plain SMTP" },
              name: "Plain Unconfigured SMTP",
              provider: "smtp",
              smtp: { host: `smtp.${domain}`, port: 587, security: "starttls" },
            },
          });

          const bounceEmail = `syncbounce@${domain}`;
          const engagedEmail = `synceng@${domain}`;
          const unsubEmail = `syncunsub@${domain}`;

          for (const email of [bounceEmail, engagedEmail, unsubEmail]) {
            yield* client.contacts.create({
              params,
              payload: { email, listIds: [list.id] },
            });
          }

          const targetUrl = `https://example.com/${domain}/plain`;
          const subject = "Plain SMTP Campaign";

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: `news@${domain}` },
              html: `<html><body><p><a href="${targetUrl}">Read</a></p></body></html>`,
              listIds: [list.id],
              providerConnectionId: smtp.id,
              sampleFirst: true,
              subject,
              trackClicks: true,
              trackOpens: true,
            },
          });

          assert.isFalse(campaign.sampleFirst);

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });

          yield* smtpOutbox.failNextSend(
            makeBounceError("hard-bounce", "550 5.1.1 User unknown")
          );
          yield* TestClock.withLive(worker.deliverAll);

          const sent = (yield* smtpOutbox.sent)
            .map(normalizeSent)
            .filter((entry) => entry.subject === subject);

          assert.strictEqual(sent.length, 2);

          const allEmails = [bounceEmail, engagedEmail, unsubEmail];

          const bouncedRecipient = allEmails.find(
            (email) => !sent.some((entry) => entry.to === email)
          );

          assert.isDefined(bouncedRecipient);

          const [engSent, unsubSent] = sent;

          assert.isDefined(engSent);
          assert.isDefined(unsubSent);

          const openUrl =
            TRACK_OPEN_SRC.exec(engSent?.html ?? "")?.groups?.src ?? "";

          const clickUrl =
            [...(engSent?.html ?? "").matchAll(TRACK_CLICK_HREFS)][0]?.groups
              ?.href ?? "";

          assert.strictEqual((yield* getUrl(openUrl)).status, 200);
          assert.strictEqual((yield* getUrl(clickUrl, "manual")).status, 302);
          assert.strictEqual(
            (yield* post(unsubscribePath(headersOf(unsubSent)), ONE_CLICK))
              .status,
            200
          );

          const report = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(report.sent, 2);
          assert.strictEqual(report.failed, 1);
          assert.strictEqual(report.bounced, 1);
          assert.strictEqual(report.hardBounced, 1);
          assert.strictEqual(report.softBounced, 0);
          assert.strictEqual(report.complained, 0);
          assert.strictEqual(report.delivered, 2);
          assert.strictEqual(report.opened, 1);
          assert.strictEqual(report.clicked, 1);
          assert.strictEqual(report.unsubscribed, 1);
          assert.isFalse(report.feedbackTracked);
          assert.deepStrictEqual(
            report.links.map((link) => ({ ...link })),
            [{ totalClicks: 1, uniqueClicks: 1, url: targetUrl }]
          );

          assert.strictEqual(
            yield* suppressionReasonFor(
              params.organizationId,
              bouncedRecipient ?? ""
            ),
            "hard-bounce"
          );
        })
    );
  }
);
