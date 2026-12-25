import { assert, layer } from "@effect/vitest";
import {
  dispatchDueSmtpBouncePolls,
  SMTP_FEEDBACK_HEADER,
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
  SendFailed,
} from "@repo/domain";
import type { ListId, OrganizationId, SmtpConnection } from "@repo/domain";
import { DateTime, Duration, Effect, Redacted } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { send, signUpAndSignIn, uniqueEmail } from "./accounts.ts";
import type { signedInClient } from "./accounts.ts";
import { newList } from "./campaign-emails.ts";
import { QueueWorker, TestApp } from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";
import { SES_ACCOUNT } from "./sns-helpers.ts";

const IMAP_CREDS = {
  password: Redacted.make("imap-super-secret-password"),
  username: Redacted.make("imap-bounce-user"),
};

const IMAP_BASE = {
  host: "imap.acme.example",
  port: 993,
  security: "tls" as const,
};

const textEncoder = new TextEncoder();

const encodeRawEmail = (lines: readonly string[]) =>
  textEncoder.encode(lines.join("\r\n"));

const buildDsnEmail = (options: {
  readonly action?: string | undefined;
  readonly deliveredTo?: string | undefined;
  readonly feedbackToken?: string | undefined;
  readonly finalRecipient: string;
  readonly originalMessageId?: string | undefined;
  readonly status: string;
}) => {
  const topHeaders = [
    "From: Mail Delivery Subsystem <mailer-daemon@mx.example.com>",
    `To: ${options.deliveredTo ?? "bounces@acme.example"}`,
    "Subject: Delivery Status Notification (Failure)",
    'Content-Type: multipart/report; report-type=delivery-status; boundary="dsn-boundary"',
  ];

  if (options.deliveredTo !== undefined) {
    topHeaders.push(`Delivered-To: ${options.deliveredTo}`);
  }

  const perMessageLines = ["Reporting-MTA: dns; mx.example.com"];

  if (options.originalMessageId !== undefined) {
    perMessageLines.push(`Original-Message-ID: ${options.originalMessageId}`);
  }

  const originalHeaders = ["From: news@acme.example", "Subject: Original"];

  if (options.feedbackToken !== undefined) {
    originalHeaders.push(`${SMTP_FEEDBACK_HEADER}: ${options.feedbackToken}`);
  }

  return encodeRawEmail([
    ...topHeaders,
    "",
    "--dsn-boundary",
    "Content-Type: text/plain; charset=utf-8",
    "",
    "The message could not be delivered.",
    "",
    "--dsn-boundary",
    "Content-Type: message/delivery-status",
    "",
    ...perMessageLines,
    "",
    `Final-Recipient: rfc822; ${options.finalRecipient}`,
    `Action: ${options.action ?? "failed"}`,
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
  readonly deliveredTo?: string | undefined;
  readonly feedbackToken?: string | undefined;
  readonly feedbackType?: "abuse" | "fraud" | undefined;
  readonly originalMailFrom?: string | undefined;
  readonly originalMessageId?: string | undefined;
  readonly originalRcptTo: string;
}) => {
  const topHeaders = [
    "From: feedback@isp.example.com",
    `To: ${options.deliveredTo ?? "bounces@acme.example"}`,
    "Subject: FW: Spam complaint",
    'Content-Type: multipart/report; report-type=feedback-report; boundary="arf-boundary"',
  ];

  if (options.deliveredTo !== undefined) {
    topHeaders.push(`Delivered-To: ${options.deliveredTo}`);
  }

  const reportLines = [
    `Feedback-Type: ${options.feedbackType ?? "abuse"}`,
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
  ];

  if (options.feedbackToken !== undefined) {
    originalHeaders.push(`${SMTP_FEEDBACK_HEADER}: ${options.feedbackToken}`);
  }

  if (options.originalMessageId !== undefined) {
    originalHeaders.push(`Message-ID: ${options.originalMessageId}`);
  }

  return encodeRawEmail([
    ...topHeaders,
    "",
    "--arf-boundary",
    "Content-Type: text/plain; charset=utf-8",
    "",
    "This is an email abuse report.",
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

const setUpSmtpOrg = (domain = "imap-bounce.example") =>
  Effect.gen(function* setupImapOrg() {
    const account = yield* signUpAndSignIn(uniqueEmail());
    const { client, cookie } = account;

    const organization = yield* client.organizations.create({
      payload: { name: "Acme" },
    });

    const params = { organizationId: organization.id };
    const owner = { client, cookie, params };

    yield* client.organizations.updatePostalAddress({
      params,
      payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
    });

    const smtp = yield* client.providerConnections.create({
      params,
      payload: {
        from: { email: `hello@${domain}`, name: "Acme" },
        name: "SMTP Relay",
        smtp: { host: "smtp.acme.example", port: 587, security: "starttls" },
      },
    });

    yield* addReadySendingDomain(owner, domain);
    const list = yield* newList(owner, "Subscribers");

    return {
      ...owner,
      domain,
      list,
      smtp,
    };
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

const bouncedCountFor = (organizationId: OrganizationId, contactId: string) =>
  Effect.gen(function* lookupBouncedCount() {
    const sql = yield* SqlClient.SqlClient;

    const rows = yield* sql<{ readonly bounced_count: number }>`
      select coalesce(bounced_count, 0)::int as bounced_count
      from contact_engagement
      where organization_id = ${organizationId}
        and contact_id = ${contactId}
    `;

    return rows[0]?.bounced_count ?? 0;
  });

const complainedCountFor = (
  organizationId: OrganizationId,
  contactId: string
) =>
  Effect.gen(function* lookupComplainedCount() {
    const sql = yield* SqlClient.SqlClient;

    const rows = yield* sql<{ readonly complained_count: number }>`
      select coalesce(complained_count, 0)::int as complained_count
      from contact_engagement
      where organization_id = ${organizationId}
        and contact_id = ${contactId}
    `;

    return rows[0]?.complained_count ?? 0;
  });

const getMailboxFromList = (
  client: Effect.Success<typeof signedInClient>,
  organizationId: OrganizationId,
  providerConnectionId: SmtpConnection["id"]
) =>
  Effect.gen(function* findMailbox() {
    const connections = yield* client.providerConnections.list({
      params: { organizationId },
    });

    const found = connections.find((item) => item.id === providerConnectionId);

    if (found === undefined || found.provider !== "smtp") {
      return yield* Effect.die(new Error("Expected SMTP connection in list"));
    }

    return found.bounceMailbox;
  });

const createMailboxAndReturnOwner = (options: {
  readonly domain: string;
  readonly returnPath: string | null;
  readonly useVerp: boolean;
}) =>
  Effect.gen(function* setupWithMailbox() {
    const owner = yield* setUpSmtpOrg(options.domain);
    const { client, params, smtp } = owner;

    yield* client.providerConnections.saveSmtpBounceMailbox({
      params: { ...params, providerConnectionId: smtp.id },
      payload: {
        ...IMAP_BASE,
        credentials: IMAP_CREDS,
        returnPath: options.returnPath,
        useVerp: options.useVerp,
      },
    });

    return owner;
  });

layer(TestApp, { timeout: "2 minutes" })(
  "SMTP IMAP bounce mailbox lifecycle, 3-tier DSN/ARF correlation, and safety guards",
  (test) => {
    test.effect(
      "verifies live, snapshots cursor ignoring pre-existing mail, enforces credential rules, records security events, alerts owners, and never leaks credentials",
      () =>
        Effect.gen(function* crudVerifyAndSecurity() {
          const owner = yield* setUpSmtpOrg("crud-imap.example");
          const { client, cookie, params, smtp } = owner;
          const imapOutbox = yield* ImapOutbox;
          const mailerOutbox = yield* SystemMailerOutbox;
          const org = yield* client.organizations.get({ params });
          const [ownerMember] = yield* client.members.list({ params });

          yield* imapOutbox.clear;
          yield* imapOutbox.setUidValidity(42);

          const preExistingUid = yield* imapOutbox.pushMessage(
            encodeRawEmail([
              "From: old@example.com",
              "Subject: Pre-existing",
              "",
              "Old message before mailbox setup",
            ])
          );

          const verifyPath = `/api/organizations/${params.organizationId}/provider-connections/${smtp.id}/smtp-bounce-mailbox/verify`;

          const verifyRes = yield* send("POST", verifyPath, {
            body: {
              credentials: {
                password: "imap-super-secret-password",
                username: "imap-bounce-user",
              },
              folder: "INBOX",
              ...IMAP_BASE,
            },
            headers: { cookie },
          });

          assert.strictEqual(verifyRes.status, 200);
          assert.strictEqual(verifyRes.headers.get("ratelimit-limit"), "20");
          assert.strictEqual(
            verifyRes.headers.get("ratelimit-remaining"),
            "19"
          );
          assert.deepStrictEqual(
            yield* Effect.promise(() => verifyRes.json()),
            {
              folder: "INBOX",
              messageCount: 1,
              uidValidity: 42,
            }
          );

          const ses = yield* client.providerConnections.create({
            params,
            payload: {
              ...SES_ACCOUNT,
              from: { email: "ses@crud-imap.example" },
            },
          });

          const nonSmtpVerifyErr = yield* client.providerConnections
            .verifySmtpBounceMailbox({
              params: { ...params, providerConnectionId: ses.id },
              payload: {
                ...IMAP_BASE,
                credentials: IMAP_CREDS,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            nonSmtpVerifyErr._tag,
            "ProviderConnectionNotFound"
          );

          const initialWithoutCreds = yield* client.providerConnections
            .saveSmtpBounceMailbox({
              params: { ...params, providerConnectionId: smtp.id },
              payload: {
                ...IMAP_BASE,
                returnPath: "bounces@crud-imap.example",
                useVerp: true,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(initialWithoutCreds._tag, "CredentialsRequired");

          const alertsBeforeSave = (yield* mailerOutbox.sent).length;

          const saved = yield* client.providerConnections.saveSmtpBounceMailbox(
            {
              params: { ...params, providerConnectionId: smtp.id },
              payload: {
                ...IMAP_BASE,
                credentials: IMAP_CREDS,
                returnPath: "bounces@crud-imap.example",
                useVerp: false,
              },
            }
          );

          assert.isNotNull(saved.bounceMailbox);
          assert.strictEqual(saved.bounceMailbox?.host, IMAP_BASE.host);
          assert.strictEqual(saved.bounceMailbox?.folder, "INBOX");
          assert.strictEqual(saved.bounceMailbox?.useVerp, false);
          assert.strictEqual(
            saved.bounceMailbox?.returnPath,
            "bounces@crud-imap.example"
          );

          const sql = yield* SqlClient.SqlClient;

          const [cursorRow] = yield* sql<{
            readonly last_uid: number;
            readonly uid_validity: number;
          }>`
            select last_uid::int as last_uid, uid_validity::int as uid_validity
            from smtp_bounce_mailboxes
            where organization_id = ${params.organizationId}
              and provider_connection_id = ${smtp.id}
          `;

          assert.strictEqual(cursorRow?.uid_validity, 42);
          assert.strictEqual(cursorRow?.last_uid, preExistingUid);

          const firstPoll =
            yield* client.providerConnections.pollSmtpBounceMailbox({
              params: { ...params, providerConnectionId: smtp.id },
            });

          assert.strictEqual(firstPoll.processed, 0);
          assert.strictEqual(firstPoll.recorded, 0);
          assert.strictEqual(firstPoll.skipped, 0);

          const updatedWithoutCreds =
            yield* client.providerConnections.saveSmtpBounceMailbox({
              params: { ...params, providerConnectionId: smtp.id },
              payload: {
                ...IMAP_BASE,
                folder: "Bounces",
                returnPath: "returns@crud-imap.example",
                useVerp: true,
              },
            });

          assert.strictEqual(
            updatedWithoutCreds.bounceMailbox?.folder,
            "Bounces"
          );
          assert.strictEqual(
            updatedWithoutCreds.bounceMailbox?.returnPath,
            "returns@crud-imap.example"
          );
          assert.strictEqual(updatedWithoutCreds.bounceMailbox?.useVerp, true);

          const hostChangeErr = yield* client.providerConnections
            .saveSmtpBounceMailbox({
              params: { ...params, providerConnectionId: smtp.id },
              payload: {
                ...IMAP_BASE,
                host: "imap2.acme.example",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(hostChangeErr._tag, "CredentialsRequired");

          const portChangeErr = yield* client.providerConnections
            .saveSmtpBounceMailbox({
              params: { ...params, providerConnectionId: smtp.id },
              payload: {
                ...IMAP_BASE,
                port: 143,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(portChangeErr._tag, "CredentialsRequired");

          const securityChangeErr = yield* client.providerConnections
            .saveSmtpBounceMailbox({
              params: { ...params, providerConnectionId: smtp.id },
              payload: {
                ...IMAP_BASE,
                security: "starttls",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(securityChangeErr._tag, "CredentialsRequired");

          const listed = yield* client.providerConnections.list({ params });
          const listedJson = JSON.stringify(listed);

          assert.isFalse(listedJson.includes("imap-super-secret-password"));
          assert.isFalse(listedJson.includes("imap-bounce-user"));
          assert.isFalse(listedJson.includes("credentials"));

          const saveAlerts = (yield* mailerOutbox.sent).slice(alertsBeforeSave);

          const expectedAlertSubject = securityAlertEmailSubject(
            org.name,
            "Provider connection updated"
          );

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
                event.summary.includes("Updated IMAP bounce mailbox settings")
            )
          );

          const alertsBeforeRemove = (yield* mailerOutbox.sent).length;

          const removed =
            yield* client.providerConnections.removeSmtpBounceMailbox({
              params: { ...params, providerConnectionId: smtp.id },
            });

          assert.isNull(removed.bounceMailbox);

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
                event.summary.includes("Removed IMAP bounce mailbox settings")
            )
          );
        })
    );

    test.effect(
      "correlates Tier 1 opt-in VERP hard bounces (case-insensitive) across Campaign, Automation, Transactional, and Confirmation sends",
      () =>
        Effect.gen(function* tierOneVerpCorrelation() {
          const domain = "verp-tier1.example";

          const owner = yield* createMailboxAndReturnOwner({
            domain,
            returnPath: `bounces@${domain}`,
            useVerp: true,
          });

          const { client, list, params, smtp } = owner;
          const smtpOutbox = yield* SmtpOutbox;
          const imapOutbox = yield* ImapOutbox;
          const worker = yield* QueueWorker;
          const sql = yield* SqlClient.SqlClient;

          yield* imapOutbox.clear;

          const campaignEmail = uniqueEmail();
          const autoEmail = uniqueEmail();
          const trxEmail = uniqueEmail();
          const confirmEmail = uniqueEmail();

          const campaignContact = yield* client.contacts.create({
            params,
            payload: { email: campaignEmail, listIds: [list.id] },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: `news@${domain}` },
              html: "<p>VERP Campaign</p>",
              listIds: [list.id],
              providerConnectionId: smtp.id,
              subject: "VERP campaign subject",
            },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });
          yield* TestClock.withLive(worker.deliverAll);

          const autoList = yield* newList(owner, "VERP Auto List");

          const automation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "verp_step",
                steps: [
                  {
                    fromEmail: `hello@${domain}`,
                    fromName: "Acme",
                    html: "<p>VERP Auto</p>",
                    id: "verp_step",
                    kind: "send",
                    nextStepId: null,
                    providerConnectionId: smtp.id,
                    replyTo: null,
                    subject: "VERP auto subject",
                    text: null,
                    trackClicks: false,
                    trackOpens: false,
                  },
                ],
                trigger: {
                  kind: "list_joined",
                  listId: autoList.id,
                  reEntry: "once",
                },
              },
              name: "VERP automation",
            },
          });

          yield* client.automations.publish({
            params: { ...params, automationId: automation.id },
          });

          const autoContact = yield* client.contacts.create({
            params,
            payload: { email: autoEmail, listIds: [autoList.id] },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const trx = yield* client.transactional.send({
            headers: {},
            params,
            payload: {
              html: "<p>VERP Trx</p>",
              subject: "VERP trx subject",
              to: trxEmail,
            },
          });

          const doiList = yield* client.lists.create({
            params,
            payload: {
              confirmationEmail: {
                providerConnectionId: smtp.id,
                subject: "VERP confirm subject",
              },
              doubleOptIn: true,
              name: "VERP DOI",
            },
          });

          const confirmContact = yield* client.contacts.create({
            params,
            payload: { email: confirmEmail, listIds: [doiList.id] },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const allSent = yield* smtpOutbox.sent;

          const campaignSend = allSent.find(
            (entry) =>
              entry.email.to === campaignEmail &&
              entry.email.subject === "VERP campaign subject"
          );

          const autoSend = allSent.find(
            (entry) =>
              entry.email.to === autoEmail &&
              entry.email.subject === "VERP auto subject"
          );

          const trxSend = allSent.find(
            (entry) =>
              entry.email.to === trxEmail &&
              entry.email.subject === "VERP trx subject"
          );

          const confirmSend = allSent.find(
            (entry) =>
              entry.email.to === confirmEmail &&
              entry.email.subject === "VERP confirm subject"
          );

          for (const sendRecord of [
            campaignSend,
            autoSend,
            trxSend,
            confirmSend,
          ]) {
            assert.isDefined(sendRecord?.email.envelopeFrom);
            assert.include(sendRecord?.email.envelopeFrom ?? "", `bounces+`);
            assert.isTrue(
              (sendRecord?.email.envelopeFrom ?? "").endsWith(`@${domain}`)
            );
          }

          yield* imapOutbox.pushMessage(
            buildDsnEmail({
              deliveredTo: (
                campaignSend?.email.envelopeFrom ?? ""
              ).toUpperCase(),
              finalRecipient: campaignEmail,
              originalMessageId: "<rewritten-cmp@relay.example>",
              status: "5.1.1",
            })
          );

          yield* imapOutbox.pushMessage(
            buildDsnEmail({
              deliveredTo: (autoSend?.email.envelopeFrom ?? "").toUpperCase(),
              finalRecipient: autoEmail,
              originalMessageId: "<rewritten-auto@relay.example>",
              status: "5.1.1",
            })
          );

          yield* imapOutbox.pushMessage(
            buildDsnEmail({
              deliveredTo: (trxSend?.email.envelopeFrom ?? "").toUpperCase(),
              finalRecipient: trxEmail,
              originalMessageId: "<rewritten-trx@relay.example>",
              status: "5.1.1",
            })
          );

          yield* imapOutbox.pushMessage(
            buildDsnEmail({
              deliveredTo: (
                confirmSend?.email.envelopeFrom ?? ""
              ).toUpperCase(),
              finalRecipient: confirmEmail,
              originalMessageId: "<rewritten-confirm@relay.example>",
              status: "5.1.1",
            })
          );

          const poll = yield* client.providerConnections.pollSmtpBounceMailbox({
            params: { ...params, providerConnectionId: smtp.id },
          });

          assert.strictEqual(poll.processed, 4);
          assert.strictEqual(poll.recorded, 4);
          assert.strictEqual(poll.skipped, 0);

          const report = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(report.sent, 1);
          assert.strictEqual(report.bounced, 1);
          assert.strictEqual(report.hardBounced, 1);
          assert.strictEqual(report.delivered, 0);

          assert.strictEqual(
            yield* bouncedCountFor(params.organizationId, campaignContact.id),
            1
          );
          assert.strictEqual(
            yield* bouncedCountFor(params.organizationId, autoContact.id),
            1
          );

          const [deliveryEventRow] = yield* sql<{ readonly count: number }>`
            select count(*)::int as count
            from delivery_events
            where organization_id = ${params.organizationId}
              and campaign_id = ${campaign.id}
              and kind = 'bounced'
          `;

          assert.strictEqual(deliveryEventRow?.count, 1);

          const trxAfter = yield* client.transactional.get({
            params: { ...params, messageId: trx.id },
          });

          assert.isNotNull(trxAfter.hardBouncedAt);

          const [confirmAfter] = yield* sql<{
            readonly hard_bounced_at: Date | null;
          }>`
            select hard_bounced_at
            from confirmation_deliveries
            where organization_id = ${params.organizationId}
              and contact_id = ${confirmContact.id}
          `;

          assert.isNotNull(confirmAfter?.hard_bounced_at);

          for (const email of [
            campaignEmail,
            autoEmail,
            trxEmail,
            confirmEmail,
          ]) {
            assert.strictEqual(
              yield* suppressionReasonFor(params.organizationId, email),
              "hard-bounce"
            );
          }
        })
    );

    test.effect(
      "correlates Tier 2 X-Mailquilt-Feedback soft bounces (5.2.2, 5.7.1, 4.4.7) and suppresses on 3rd within 7 days",
      () =>
        Effect.gen(function* tierTwoSoftBounces() {
          const domain = "tier2-soft.example";

          const owner = yield* createMailboxAndReturnOwner({
            domain,
            returnPath: `bounces@${domain}`,
            useVerp: false,
          });

          const { client, list, params, smtp } = owner;
          const smtpOutbox = yield* SmtpOutbox;
          const imapOutbox = yield* ImapOutbox;
          const worker = yield* QueueWorker;

          yield* imapOutbox.clear;

          const email = uniqueEmail();

          yield* client.contacts.create({
            params,
            payload: { email, listIds: [list.id] },
          });

          const statuses = ["5.2.2", "5.7.1", "4.4.7"] as const;

          for (let attempt = 0; attempt < statuses.length; attempt += 1) {
            const status = statuses[attempt] ?? "4.4.7";
            const subject = `Tier2 soft ${attempt + 1}`;

            const campaign = yield* client.campaigns.create({
              params,
              payload: {
                excludedListIds: [],
                from: { email: `news@${domain}` },
                html: "<p>Soft bounce check</p>",
                listIds: [list.id],
                providerConnectionId: smtp.id,
                subject,
              },
            });

            yield* client.campaigns.send({
              params: { ...params, campaignId: campaign.id },
            });
            yield* TestClock.withLive(worker.deliverAll);

            const sent = (yield* smtpOutbox.sent).find(
              (entry) =>
                entry.email.to === email && entry.email.subject === subject
            );

            assert.isDefined(sent);
            assert.strictEqual(sent?.email.envelopeFrom, `bounces@${domain}`);

            const token = sent?.email.headers?.[SMTP_FEEDBACK_HEADER];
            assert.isDefined(token);
            yield* verifySmtpFeedbackToken(token ?? "");

            yield* imapOutbox.pushMessage(
              buildDsnEmail({
                deliveredTo: `bounces@${domain}`,
                feedbackToken: token,
                finalRecipient: email,
                originalMessageId: `<rewritten-${attempt}@relay.example>`,
                status,
              })
            );

            const poll =
              yield* client.providerConnections.pollSmtpBounceMailbox({
                params: { ...params, providerConnectionId: smtp.id },
              });

            assert.strictEqual(poll.recorded, 1);

            const reason = yield* suppressionReasonFor(
              params.organizationId,
              email
            );

            if (attempt < 2) {
              assert.isNull(reason);
            } else {
              assert.strictEqual(reason, "soft-bounce");
            }
          }
        })
    );

    test.effect(
      "correlates Tier 3 normalized Message-ID fallback when VERP is off and X-Mailquilt-Feedback is stripped",
      () =>
        Effect.gen(function* tierThreeMessageIdFallback() {
          const domain = "tier3-msgid.example";

          const owner = yield* createMailboxAndReturnOwner({
            domain,
            returnPath: `bounces@${domain}`,
            useVerp: false,
          });

          const { client, list, params, smtp } = owner;
          const smtpOutbox = yield* SmtpOutbox;
          const imapOutbox = yield* ImapOutbox;
          const worker = yield* QueueWorker;

          yield* imapOutbox.clear;

          const email = uniqueEmail();

          yield* client.contacts.create({
            params,
            payload: { email, listIds: [list.id] },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: `news@${domain}` },
              html: "<p>Fallback check</p>",
              listIds: [list.id],
              providerConnectionId: smtp.id,
              subject: "Tier3 fallback campaign",
            },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });
          yield* TestClock.withLive(worker.deliverAll);

          const sentIndex = (yield* smtpOutbox.sent).findIndex(
            (entry) =>
              entry.email.to === email &&
              entry.email.subject === "Tier3 fallback campaign"
          );

          assert.isAtLeast(sentIndex, 0);

          const bareMessageId = `${sentIndex + 1}@smtp.test`;

          yield* imapOutbox.pushMessage(
            buildDsnEmail({
              deliveredTo: `bounces@${domain}`,
              finalRecipient: email,
              originalMessageId: bareMessageId,
              status: "5.1.1",
            })
          );

          const poll = yield* client.providerConnections.pollSmtpBounceMailbox({
            params: { ...params, providerConnectionId: smtp.id },
          });

          assert.strictEqual(poll.recorded, 1);
          assert.strictEqual(
            yield* suppressionReasonFor(params.organizationId, email),
            "hard-bounce"
          );
        })
    );

    test.effect(
      "processes RFC 5965 ARF spam complaints and triggers live complaint-rate auto-pause with owner alert",
      () =>
        Effect.gen(function* arfComplaintAndAutoPause() {
          const domain = "arf-pause.example";

          const owner = yield* createMailboxAndReturnOwner({
            domain,
            returnPath: `bounces@${domain}`,
            useVerp: true,
          });

          const { client, list, params, smtp } = owner;
          const smtpOutbox = yield* SmtpOutbox;
          const imapOutbox = yield* ImapOutbox;
          const mailerOutbox = yield* SystemMailerOutbox;
          const inbox = yield* QueueInbox;
          const worker = yield* QueueWorker;
          const sql = yield* SqlClient.SqlClient;

          yield* imapOutbox.clear;

          const seededEmails = yield* seedSubscribedContacts(
            params.organizationId,
            list.id,
            "arfpause",
            200
          );

          const subject = "ARF auto-pause campaign";

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: `news@${domain}` },
              html: "<p>ARF check</p>",
              listIds: [list.id],
              providerConnectionId: smtp.id,
              subject,
            },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });

          const batches = (yield* inbox.takeAll).filter(
            (msg) =>
              msg._tag === "SendCampaignBatch" && msg.campaignId === campaign.id
          );

          assert.lengthOf(batches, 2);

          const [batch0] = batches;
          assert.isDefined(batch0);

          if (batch0 === undefined) {
            return yield* Effect.die(new Error("Expected first batch"));
          }

          yield* TestClock.withLive(worker.deliver(batch0));

          const sentRecord = (yield* smtpOutbox.sent).find(
            (entry) =>
              entry.email.subject === subject &&
              seededEmails.includes(entry.email.to)
          );

          assert.isDefined(sentRecord);
          const complainedEmail = sentRecord?.email.to ?? assert.fail();

          const [contactRow] = yield* sql<{ readonly id: string }>`
            select id from contacts
            where organization_id = ${params.organizationId}
              and lower(email) = lower(${complainedEmail})
          `;

          assert.isDefined(contactRow);

          const alertsBefore = (yield* mailerOutbox.sent).length;

          yield* imapOutbox.pushMessage(
            buildArfEmail({
              deliveredTo: sentRecord?.email.envelopeFrom,
              feedbackType: "abuse",
              originalMailFrom: sentRecord?.email.envelopeFrom,
              originalRcptTo: complainedEmail,
            })
          );

          const poll = yield* client.providerConnections.pollSmtpBounceMailbox({
            params: { ...params, providerConnectionId: smtp.id },
          });

          assert.strictEqual(poll.recorded, 1);

          const paused = yield* client.campaigns.get({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(paused.status, "paused");
          assert.strictEqual(paused.pauseReason, "complaint-rate");

          const report = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(report.complained, 1);

          assert.strictEqual(
            yield* complainedCountFor(
              params.organizationId,
              contactRow?.id ?? assert.fail()
            ),
            1
          );
          assert.strictEqual(
            yield* suppressionReasonFor(params.organizationId, complainedEmail),
            "complaint"
          );

          const org = yield* client.organizations.get({ params });
          const [ownerMember] = yield* client.members.list({ params });
          const newAlerts = (yield* mailerOutbox.sent).slice(alertsBefore);

          assert.isTrue(
            newAlerts.some(
              (email) =>
                email.to === ownerMember?.email &&
                email.subject === campaignAutoPausedEmailSubject(org.name)
            )
          );
        })
    );

    test.effect(
      "ignores forwarded-alias mismatches and cross-Organization VERP/header tokens",
      () =>
        Effect.gen(function* aliasAndCrossOrgGuards() {
          const domainA = "guard-a.example";
          const domainB = "guard-b.example";

          const orgA = yield* createMailboxAndReturnOwner({
            domain: domainA,
            returnPath: `bounces@${domainA}`,
            useVerp: true,
          });

          const orgB = yield* createMailboxAndReturnOwner({
            domain: domainB,
            returnPath: `bounces@${domainA}`,
            useVerp: false,
          });

          const smtpOutbox = yield* SmtpOutbox;
          const imapOutbox = yield* ImapOutbox;
          const worker = yield* QueueWorker;

          yield* imapOutbox.clear;

          const victimEmail = uniqueEmail();

          const victimContact = yield* orgA.client.contacts.create({
            params: orgA.params,
            payload: { email: victimEmail, listIds: [orgA.list.id] },
          });

          const campaign = yield* orgA.client.campaigns.create({
            params: orgA.params,
            payload: {
              excludedListIds: [],
              from: { email: `news@${domainA}` },
              html: "<p>Guard check</p>",
              listIds: [orgA.list.id],
              providerConnectionId: orgA.smtp.id,
              subject: "Guard campaign",
            },
          });

          yield* orgA.client.campaigns.send({
            params: { ...orgA.params, campaignId: campaign.id },
          });
          yield* TestClock.withLive(worker.deliverAll);

          const sent = (yield* smtpOutbox.sent).find(
            (entry) =>
              entry.email.to === victimEmail &&
              entry.email.subject === "Guard campaign"
          );

          assert.isDefined(sent);
          const token = sent?.email.headers?.[SMTP_FEEDBACK_HEADER];
          assert.isDefined(token);

          const forwardedEmail = uniqueEmail();

          yield* imapOutbox.pushMessage(
            buildDsnEmail({
              deliveredTo: sent?.email.envelopeFrom,
              finalRecipient: forwardedEmail,
              status: "5.1.1",
            })
          );

          yield* orgA.client.providerConnections.pollSmtpBounceMailbox({
            params: { ...orgA.params, providerConnectionId: orgA.smtp.id },
          });

          assert.isNull(
            yield* suppressionReasonFor(orgA.params.organizationId, victimEmail)
          );
          assert.isNull(
            yield* suppressionReasonFor(
              orgA.params.organizationId,
              forwardedEmail
            )
          );
          assert.strictEqual(
            yield* bouncedCountFor(
              orgA.params.organizationId,
              victimContact.id
            ),
            0
          );

          yield* imapOutbox.clear;

          yield* imapOutbox.pushMessage(
            buildDsnEmail({
              deliveredTo: sent?.email.envelopeFrom,
              feedbackToken: token,
              finalRecipient: victimEmail,
              status: "5.1.1",
            })
          );

          const crossOrgPoll =
            yield* orgB.client.providerConnections.pollSmtpBounceMailbox({
              params: { ...orgB.params, providerConnectionId: orgB.smtp.id },
            });

          assert.strictEqual(crossOrgPoll.recorded, 0);
          assert.strictEqual(crossOrgPoll.skipped, 1);
          assert.isNull(
            yield* suppressionReasonFor(orgA.params.organizationId, victimEmail)
          );
          assert.isNull(
            yield* suppressionReasonFor(orgB.params.organizationId, victimEmail)
          );
        })
    );

    test.effect(
      "handles duplicate DSN replays idempotently, skips oversized messages without stalling cursor, and chunks hasMore batches",
      () =>
        Effect.gen(function* idempotencyOversizedAndChunking() {
          const domain = "chunking.example";

          const owner = yield* createMailboxAndReturnOwner({
            domain,
            returnPath: `bounces@${domain}`,
            useVerp: true,
          });

          const { client, list, params, smtp } = owner;
          const smtpOutbox = yield* SmtpOutbox;
          const imapOutbox = yield* ImapOutbox;
          const inbox = yield* QueueInbox;
          const worker = yield* QueueWorker;
          const sql = yield* SqlClient.SqlClient;

          yield* imapOutbox.clear;

          const email = uniqueEmail();

          const contact = yield* client.contacts.create({
            params,
            payload: { email, listIds: [list.id] },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: `news@${domain}` },
              html: "<p>Idempotent check</p>",
              listIds: [list.id],
              providerConnectionId: smtp.id,
              subject: "Idempotent campaign",
            },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });
          yield* TestClock.withLive(worker.deliverAll);

          const sent = (yield* smtpOutbox.sent).find(
            (entry) =>
              entry.email.to === email &&
              entry.email.subject === "Idempotent campaign"
          );

          assert.isDefined(sent);

          yield* imapOutbox.pushMessage(
            encodeRawEmail([
              "From: big@example.com",
              "Subject: Huge message",
              "",
              "oversized",
            ]),
            { oversized: true }
          );

          const dsnUid = yield* imapOutbox.pushMessage(
            buildDsnEmail({
              deliveredTo: sent?.email.envelopeFrom,
              finalRecipient: email,
              status: "5.1.1",
            })
          );

          const firstPoll =
            yield* client.providerConnections.pollSmtpBounceMailbox({
              params: { ...params, providerConnectionId: smtp.id },
            });

          assert.strictEqual(firstPoll.recorded, 1);
          assert.strictEqual(firstPoll.skipped, 1);

          yield* sql`
            update smtp_bounce_mailboxes
            set last_uid = ${dsnUid - 1}
            where organization_id = ${params.organizationId}
              and provider_connection_id = ${smtp.id}
          `;

          const replayPoll =
            yield* client.providerConnections.pollSmtpBounceMailbox({
              params: { ...params, providerConnectionId: smtp.id },
            });

          assert.strictEqual(replayPoll.processed, 1);
          assert.strictEqual(
            yield* bouncedCountFor(params.organizationId, contact.id),
            1
          );

          yield* imapOutbox.clear;

          for (let index = 0; index < 102; index += 1) {
            yield* imapOutbox.pushMessage(
              encodeRawEmail([
                "From: noise@example.com",
                `Subject: Noise ${index}`,
                "",
                "Not a report",
              ])
            );
          }

          const finalUid = yield* imapOutbox.pushMessage(
            encodeRawEmail([
              "From: noise@example.com",
              "Subject: Noise Final",
              "",
              "Not a report",
            ])
          );

          const chunkPoll =
            yield* client.providerConnections.pollSmtpBounceMailbox({
              params: { ...params, providerConnectionId: smtp.id },
            });

          assert.strictEqual(chunkPoll.hasMore, true);
          assert.strictEqual(chunkPoll.skipped, 100);

          const immediateFollowUps = (yield* TestClock.withLive(
            inbox.takeAll
          )).filter(
            (msg) =>
              msg._tag === "PollSmtpBounceMailbox" &&
              msg.providerConnectionId === smtp.id
          );

          assert.lengthOf(immediateFollowUps, 0);

          const followUpJobs = (yield* Effect.gen(
            function* takeDelayedFollowUp() {
              const now = yield* TestClock.withLive(DateTime.now);

              yield* TestClock.setTime(
                DateTime.toEpochMillis(
                  DateTime.addDuration(now, Duration.seconds(16))
                )
              );

              return yield* inbox.takeAll;
            }
          ).pipe(Effect.provide(TestClock.layer()))).filter(
            (msg) =>
              msg._tag === "PollSmtpBounceMailbox" &&
              msg.providerConnectionId === smtp.id
          );

          assert.lengthOf(followUpJobs, 1);

          const [followUp] = followUpJobs;
          assert.isDefined(followUp);

          if (followUp === undefined) {
            return yield* Effect.die(new Error("Expected follow-up poll job"));
          }

          yield* TestClock.withLive(worker.deliver(followUp));

          const [afterChunkRow] = yield* sql<{ readonly last_uid: number }>`
            select last_uid::int as last_uid
            from smtp_bounce_mailboxes
            where organization_id = ${params.organizationId}
              and provider_connection_id = ${smtp.id}
          `;

          assert.strictEqual(afterChunkRow?.last_uid, finalUid);
        })
    );

    test.effect(
      "tracks IMAP poll failures with exponential backoff, alerts owners only on the 3rd consecutive failure, and clears on recovery",
      () =>
        Effect.gen(function* failuresBackoffAndRecovery() {
          const domain = "backoff.example";

          const owner = yield* createMailboxAndReturnOwner({
            domain,
            returnPath: `bounces@${domain}`,
            useVerp: false,
          });

          const { client, params, smtp } = owner;
          const imapOutbox = yield* ImapOutbox;
          const mailerOutbox = yield* SystemMailerOutbox;
          const org = yield* client.organizations.get({ params });
          const [ownerMember] = yield* client.members.list({ params });
          const sql = yield* SqlClient.SqlClient;

          yield* imapOutbox.clear;

          const failureSubject = securityAlertEmailSubject(
            org.name,
            "IMAP bounce mailbox polling failing"
          );

          const countFailureAlerts = () =>
            mailerOutbox.sent.pipe(
              Effect.map(
                (sent) =>
                  sent.filter(
                    (email) =>
                      email.to === ownerMember?.email &&
                      email.subject === failureSubject
                  ).length
              )
            );

          const expectedBackoffs = [2, 4, 8, 16] as const;

          for (
            let attempt = 1;
            attempt <= expectedBackoffs.length;
            attempt += 1
          ) {
            yield* imapOutbox.failNextFetch(
              new SendFailed({
                detail: `IMAP login failed attempt ${attempt}`,
                reason: "failed",
              })
            );

            const before = yield* TestClock.withLive(DateTime.now);

            yield* client.providerConnections.pollSmtpBounceMailbox({
              params: { ...params, providerConnectionId: smtp.id },
            });

            const mailbox = yield* getMailboxFromList(
              client,
              params.organizationId,
              smtp.id
            );

            assert.strictEqual(mailbox?.consecutiveFailures, attempt);
            assert.include(
              mailbox?.lastError ?? "",
              `IMAP login failed attempt ${attempt}`
            );

            const expectedNext = DateTime.addDuration(
              before,
              Duration.minutes(expectedBackoffs[attempt - 1] ?? 2)
            );

            assert.isNotNull(mailbox?.nextPollAt);

            if (
              mailbox?.nextPollAt !== null &&
              mailbox?.nextPollAt !== undefined
            ) {
              const diffMs = Math.abs(
                DateTime.toEpochMillis(mailbox.nextPollAt) -
                  DateTime.toEpochMillis(expectedNext)
              );

              assert.isBelow(diffMs, 5000);
            }

            const alertCount = yield* countFailureAlerts();
            assert.strictEqual(alertCount, attempt < 3 ? 0 : 1);
          }

          yield* client.providerConnections.pollSmtpBounceMailbox({
            params: { ...params, providerConnectionId: smtp.id },
          });

          const recovered = yield* getMailboxFromList(
            client,
            params.organizationId,
            smtp.id
          );

          assert.strictEqual(recovered?.consecutiveFailures, 0);
          assert.isNull(recovered?.lastError);

          const [dbRow] = yield* sql<{
            readonly consecutive_failures: number;
            readonly last_error: string | null;
          }>`
            select consecutive_failures::int as consecutive_failures, last_error
            from smtp_bounce_mailboxes
            where organization_id = ${params.organizationId}
              and provider_connection_id = ${smtp.id}
          `;

          assert.strictEqual(dbRow?.consecutive_failures, 0);
          assert.isNull(dbRow?.last_error);
        })
    );

    test.effect(
      "dispatchDueSmtpBouncePolls enqueues due mailboxes and skips suspended Organizations and read_only Billing Accounts",
      () =>
        Effect.gen(function* dispatchSkipsSuspendedAndReadOnly() {
          const activeOwner = yield* createMailboxAndReturnOwner({
            domain: "dispatch-active.example",
            returnPath: null,
            useVerp: false,
          });

          const suspendedOwner = yield* createMailboxAndReturnOwner({
            domain: "dispatch-suspended.example",
            returnPath: null,
            useVerp: false,
          });

          const readOnlyOwner = yield* createMailboxAndReturnOwner({
            domain: "dispatch-readonly.example",
            returnPath: null,
            useVerp: false,
          });

          const sql = yield* SqlClient.SqlClient;
          const inbox = yield* QueueInbox;

          yield* sql`
            update organizations
            set suspended_at = now(),
                suspended_reason = 'Policy violation'
            where id = ${suspendedOwner.params.organizationId}
          `;

          const [billingRow] = yield* sql<{
            readonly billing_account_id: string | null;
          }>`
            select billing_account_id
            from organizations
            where id = ${readOnlyOwner.params.organizationId}
          `;

          if (
            billingRow?.billing_account_id !== null &&
            billingRow?.billing_account_id !== undefined
          ) {
            yield* sql`
              update billing_accounts
              set status = 'read_only',
                  read_only_since = now(),
                  delete_after = now() + interval '30 days'
              where id = ${billingRow.billing_account_id}
            `;
          } else {
            const billingAccountId = `bac_readonly_${Date.now()}`;

            yield* sql`
              insert into billing_accounts (id, status, read_only_since, delete_after)
              values (${billingAccountId}, 'read_only', now(), now() + interval '30 days')
            `;

            yield* sql`
              update organizations
              set billing_account_id = ${billingAccountId}
              where id = ${readOnlyOwner.params.organizationId}
            `;
          }

          yield* sql`
            update smtp_bounce_mailboxes
            set next_poll_at = now() - interval '1 minute'
            where provider_connection_id in (
              ${activeOwner.smtp.id},
              ${suspendedOwner.smtp.id},
              ${readOnlyOwner.smtp.id}
            )
          `;

          yield* inbox.takeAll;

          const enqueuedCount = yield* TestClock.withLive(
            dispatchDueSmtpBouncePolls
          );

          assert.strictEqual(enqueuedCount, 1);

          const queued = yield* inbox.takeAll;

          assert.deepStrictEqual(
            queued
              .filter((msg) => msg._tag === "PollSmtpBounceMailbox")
              .map((msg) => msg.providerConnectionId),
            [activeOwner.smtp.id]
          );
        })
    );

    test.effect(
      "preserves lastUid when rotating IMAP credentials on the same mailbox after a poll outage so outage DSNs are still ingested",
      () =>
        Effect.gen(function* credentialRotationPreservesLastUid() {
          const domain = "rotate-creds.example";

          const owner = yield* createMailboxAndReturnOwner({
            domain,
            returnPath: `bounces@${domain}`,
            useVerp: true,
          });

          const { client, list, params, smtp } = owner;
          const smtpOutbox = yield* SmtpOutbox;
          const imapOutbox = yield* ImapOutbox;
          const worker = yield* QueueWorker;
          const sql = yield* SqlClient.SqlClient;

          yield* imapOutbox.clear;
          yield* imapOutbox.setUidValidity(101);
          yield* imapOutbox.setNextUid(1);

          yield* client.providerConnections.saveSmtpBounceMailbox({
            params: { ...params, providerConnectionId: smtp.id },
            payload: {
              ...IMAP_BASE,
              credentials: IMAP_CREDS,
              returnPath: `bounces@${domain}`,
              useVerp: true,
            },
          });

          const firstEmail = uniqueEmail();
          const outageEmail = uniqueEmail();

          yield* client.contacts.create({
            params,
            payload: { email: firstEmail, listIds: [list.id] },
          });

          yield* client.contacts.create({
            params,
            payload: { email: outageEmail, listIds: [list.id] },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: `news@${domain}` },
              html: "<p>Rotation check</p>",
              listIds: [list.id],
              providerConnectionId: smtp.id,
              subject: "Rotation campaign",
            },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });
          yield* TestClock.withLive(worker.deliverAll);

          const sent = yield* smtpOutbox.sent;

          const firstSend = sent.find(
            (entry) =>
              entry.email.to === firstEmail &&
              entry.email.subject === "Rotation campaign"
          );

          const outageSend = sent.find(
            (entry) =>
              entry.email.to === outageEmail &&
              entry.email.subject === "Rotation campaign"
          );

          assert.isDefined(firstSend);
          assert.isDefined(outageSend);

          const firstUid = yield* imapOutbox.pushMessage(
            buildDsnEmail({
              deliveredTo: firstSend?.email.envelopeFrom,
              finalRecipient: firstEmail,
              status: "5.1.1",
            })
          );

          const initialPoll =
            yield* client.providerConnections.pollSmtpBounceMailbox({
              params: { ...params, providerConnectionId: smtp.id },
            });

          assert.strictEqual(initialPoll.recorded, 1);

          yield* imapOutbox.failNextFetch(
            new SendFailed({
              detail: "IMAP password expired",
              reason: "failed",
            })
          );

          yield* client.providerConnections.pollSmtpBounceMailbox({
            params: { ...params, providerConnectionId: smtp.id },
          });

          const outageUid = yield* imapOutbox.pushMessage(
            buildDsnEmail({
              deliveredTo: outageSend?.email.envelopeFrom,
              finalRecipient: outageEmail,
              status: "5.1.1",
            })
          );

          yield* client.providerConnections.saveSmtpBounceMailbox({
            params: { ...params, providerConnectionId: smtp.id },
            payload: {
              ...IMAP_BASE,
              credentials: {
                password: Redacted.make("rotated-imap-password"),
                username: Redacted.make("rotated-imap-user"),
              },
              returnPath: `bounces@${domain}`,
              useVerp: true,
            },
          });

          const [afterRotate] = yield* sql<{
            readonly consecutive_failures: number;
            readonly last_error: string | null;
            readonly last_uid: string;
          }>`
            select consecutive_failures::int as consecutive_failures,
                   last_error,
                   last_uid::text as last_uid
            from smtp_bounce_mailboxes
            where organization_id = ${params.organizationId}
              and provider_connection_id = ${smtp.id}
          `;

          assert.strictEqual(Number(afterRotate?.last_uid), firstUid);
          assert.strictEqual(afterRotate?.consecutive_failures, 0);
          assert.isNull(afterRotate?.last_error);

          const recoveryPoll =
            yield* client.providerConnections.pollSmtpBounceMailbox({
              params: { ...params, providerConnectionId: smtp.id },
            });

          assert.strictEqual(recoveryPoll.recorded, 1);
          assert.strictEqual(
            yield* suppressionReasonFor(params.organizationId, outageEmail),
            "hard-bounce"
          );

          const [afterRecovery] = yield* sql<{ readonly last_uid: string }>`
            select last_uid::text as last_uid
            from smtp_bounce_mailboxes
            where organization_id = ${params.organizationId}
              and provider_connection_id = ${smtp.id}
          `;

          assert.strictEqual(Number(afterRecovery?.last_uid), outageUid);
        })
    );

    test.effect(
      "persists and polls high-bit unsigned 32-bit uidValidity and uid values in Postgres bigint without overflow",
      () =>
        Effect.gen(function* highBitUnsigned32BitUids() {
          const domain = "bigint-uid.example";
          const owner = yield* setUpSmtpOrg(domain);
          const { client, list, params, smtp } = owner;
          const smtpOutbox = yield* SmtpOutbox;
          const imapOutbox = yield* ImapOutbox;
          const worker = yield* QueueWorker;
          const sql = yield* SqlClient.SqlClient;

          const highUidValidity = 3_000_000_001;
          const highMessageUid = 3_000_000_005;

          yield* imapOutbox.clear;
          yield* imapOutbox.setUidValidity(highUidValidity);
          yield* imapOutbox.setNextUid(highMessageUid);

          yield* client.providerConnections.saveSmtpBounceMailbox({
            params: { ...params, providerConnectionId: smtp.id },
            payload: {
              ...IMAP_BASE,
              credentials: IMAP_CREDS,
              returnPath: `bounces@${domain}`,
              useVerp: true,
            },
          });

          const [snapshotRow] = yield* sql<{
            readonly last_uid: string;
            readonly uid_validity: string;
          }>`
            select last_uid::text as last_uid, uid_validity::text as uid_validity
            from smtp_bounce_mailboxes
            where organization_id = ${params.organizationId}
              and provider_connection_id = ${smtp.id}
          `;

          assert.strictEqual(
            Number(snapshotRow?.uid_validity),
            highUidValidity
          );
          assert.strictEqual(Number(snapshotRow?.last_uid), highMessageUid - 1);

          const email = uniqueEmail();

          yield* client.contacts.create({
            params,
            payload: { email, listIds: [list.id] },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: `news@${domain}` },
              html: "<p>Bigint UID check</p>",
              listIds: [list.id],
              providerConnectionId: smtp.id,
              subject: "Bigint UID campaign",
            },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });
          yield* TestClock.withLive(worker.deliverAll);

          const sent = (yield* smtpOutbox.sent).find(
            (entry) =>
              entry.email.to === email &&
              entry.email.subject === "Bigint UID campaign"
          );

          assert.isDefined(sent);

          const pushedUid = yield* imapOutbox.pushMessage(
            buildDsnEmail({
              deliveredTo: sent?.email.envelopeFrom,
              finalRecipient: email,
              status: "5.1.1",
            })
          );

          assert.strictEqual(pushedUid, highMessageUid);

          const poll = yield* client.providerConnections.pollSmtpBounceMailbox({
            params: { ...params, providerConnectionId: smtp.id },
          });

          assert.strictEqual(poll.recorded, 1);
          assert.strictEqual(
            yield* suppressionReasonFor(params.organizationId, email),
            "hard-bounce"
          );

          const [polledRow] = yield* sql<{
            readonly last_uid: string;
            readonly uid_validity: string;
          }>`
            select last_uid::text as last_uid, uid_validity::text as uid_validity
            from smtp_bounce_mailboxes
            where organization_id = ${params.organizationId}
              and provider_connection_id = ${smtp.id}
          `;

          assert.strictEqual(Number(polledRow?.uid_validity), highUidValidity);
          assert.strictEqual(Number(polledRow?.last_uid), highMessageUid);
        })
    );

    test.effect(
      "records poll failure, applies exponential backoff, and alerts owners on 3rd failure when credentials are unreadable",
      () =>
        Effect.gen(function* credentialsUnreadableRecordsFailureAndBackoff() {
          const domain = "unreadable-creds.example";

          const owner = yield* createMailboxAndReturnOwner({
            domain,
            returnPath: `bounces@${domain}`,
            useVerp: false,
          });

          const { client, params, smtp } = owner;
          const mailerOutbox = yield* SystemMailerOutbox;
          const org = yield* client.organizations.get({ params });
          const [ownerMember] = yield* client.members.list({ params });
          const sql = yield* SqlClient.SqlClient;

          yield* sql`
            update smtp_bounce_mailboxes
            set credentials_key_version = 999
            where organization_id = ${params.organizationId}
              and provider_connection_id = ${smtp.id}
          `;

          const failureSubject = securityAlertEmailSubject(
            org.name,
            "IMAP bounce mailbox polling failing"
          );

          const expectedBackoffs = [2, 4, 8] as const;

          for (
            let attempt = 1;
            attempt <= expectedBackoffs.length;
            attempt += 1
          ) {
            const before = yield* TestClock.withLive(DateTime.now);

            const poll =
              yield* client.providerConnections.pollSmtpBounceMailbox({
                params: { ...params, providerConnectionId: smtp.id },
              });

            assert.strictEqual(poll.processed, 0);
            assert.strictEqual(poll.recorded, 0);

            const mailbox = yield* getMailboxFromList(
              client,
              params.organizationId,
              smtp.id
            );

            assert.strictEqual(mailbox?.consecutiveFailures, attempt);
            assert.strictEqual(
              mailbox?.lastError,
              "Bounce mailbox credentials could not be read. Re-enter the IMAP username and password to resume polling."
            );

            const expectedNext = DateTime.addDuration(
              before,
              Duration.minutes(expectedBackoffs[attempt - 1] ?? 2)
            );

            assert.isNotNull(mailbox?.nextPollAt);

            if (
              mailbox?.nextPollAt !== null &&
              mailbox?.nextPollAt !== undefined
            ) {
              const diffMs = Math.abs(
                DateTime.toEpochMillis(mailbox.nextPollAt) -
                  DateTime.toEpochMillis(expectedNext)
              );

              assert.isBelow(diffMs, 5000);
            }

            const alertCount = (yield* mailerOutbox.sent).filter(
              (email) =>
                email.to === ownerMember?.email &&
                email.subject === failureSubject
            ).length;

            assert.strictEqual(alertCount, attempt < 3 ? 0 : 1);
          }
        })
    );
  }
);
