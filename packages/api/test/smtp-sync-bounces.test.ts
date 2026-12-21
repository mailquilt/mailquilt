import { assert, layer } from "@effect/vitest";
import {
  DeliveryFeedback,
  SendBounced,
  SMTP_FEEDBACK_HEADER,
  verifySmtpFeedbackToken,
} from "@repo/core";
import type { CurrentOrganization, ProviderFeedback } from "@repo/core";
import {
  MailgunOutbox,
  QueueInbox,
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
import type { ListId, OrganizationId } from "@repo/domain";
import { Context, DateTime, Effect, Redacted } from "effect";
import { SecureRandom } from "effect/crypto";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import { ownOrganization, uniqueEmail } from "./accounts.ts";
import { newList } from "./campaign-emails.ts";
import { QueueWorker, TestApp } from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";
import { nextSnsMessageId, SES_ACCOUNT } from "./sns-helpers.ts";

const SMTP_CONNECTION = {
  from: { email: "hello@acme.example", name: "Acme" },
  name: "SMTP Relay",
  smtp: { host: "smtp.acme.example", port: 587, security: "starttls" },
} as const;

const makeCurrentOrganizationContext = (organizationId: OrganizationId) =>
  Context.makeUnsafe<CurrentOrganization>(
    new Map([["@repo/core/CurrentOrganization", { id: organizationId }]])
  );

const recordFeedback = (
  organizationId: OrganizationId,
  feedback: ProviderFeedback,
  messageId = `msg-${nextSnsMessageId()}`
) =>
  Effect.gen(function* recordDeliveryFeedback() {
    const deliveryFeedback = yield* DeliveryFeedback;
    const now = yield* DateTime.now;

    return yield* deliveryFeedback
      .record(
        {
          expiresAt: DateTime.add(now, { days: 7 }),
          id: messageId,
        },
        feedback
      )
      .pipe(Effect.provide(makeCurrentOrganizationContext(organizationId)));
  });

const setUpSmtpOrg = (domain = "smtp-metrics.example") =>
  Effect.gen(function* setupSmtpOrg() {
    const owner = yield* ownOrganization;
    const { client, params } = owner;

    yield* client.organizations.updatePostalAddress({
      params,
      payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
    });

    const smtp = yield* client.providerConnections.create({
      params,
      payload: {
        ...SMTP_CONNECTION,
        from: { email: `hello@${domain}`, name: "Acme" },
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

const makeBounceError = (kind: "hard-bounce" | "soft-bounce", detail: string) =>
  new SendBounced({
    failed: new SendFailed({ detail, reason: "rejected" }),
    kind,
  });

layer(TestApp, { timeout: "2 minutes" })(
  "SMTP feedback tokens, target/bracket matching, and synchronous bounces",
  (test) => {
    test.effect(
      "signs X-Mailquilt-Feedback across all 4 SMTP send surfaces and omits it on SES and Mailgun Campaign sends",
      () =>
        Effect.gen(function* feedbackHeadersAcrossSurfaces() {
          const domain = "headers-smtp.example";
          const owner = yield* setUpSmtpOrg(domain);
          const { client, list, params, smtp } = owner;
          const smtpOutbox = yield* SmtpOutbox;
          const sesOutbox = yield* SesOutbox;
          const mailgunOutbox = yield* MailgunOutbox;
          const worker = yield* QueueWorker;

          const campaignContactEmail = uniqueEmail();
          const automationContactEmail = uniqueEmail();
          const transactionalEmail = uniqueEmail();
          const confirmationEmail = uniqueEmail();

          const campaignContact = yield* client.contacts.create({
            params,
            payload: { email: campaignContactEmail, listIds: [list.id] },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: `news@${domain}` },
              html: "<p>SMTP Campaign</p>",
              listIds: [list.id],
              providerConnectionId: smtp.id,
              subject: "SMTP feedback header campaign",
            },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });
          yield* TestClock.withLive(worker.deliverAll);

          const ses = yield* client.providerConnections.create({
            params,
            payload: {
              ...SES_ACCOUNT,
              from: { email: `ses@${domain}` },
            },
          });

          const mailgun = yield* client.providerConnections.create({
            params,
            payload: {
              credentials: { apiKey: Redacted.make("test-key-mailgun") },
              from: { email: `mg@${domain}`, name: "Acme MG" },
              mailgun: { domain, region: "eu" },
              name: "Mailgun EU",
              provider: "mailgun",
            },
          });

          const sesCampaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: `ses@${domain}` },
              html: "<p>SES Campaign</p>",
              listIds: [list.id],
              providerConnectionId: ses.id,
              subject: "SES no feedback header",
            },
          });

          const mailgunCampaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: `mg@${domain}` },
              html: "<p>Mailgun Campaign</p>",
              listIds: [list.id],
              providerConnectionId: mailgun.id,
              subject: "Mailgun no feedback header",
            },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: sesCampaign.id },
          });
          yield* client.campaigns.send({
            params: { ...params, campaignId: mailgunCampaign.id },
          });
          yield* TestClock.withLive(worker.deliverAll);

          const sesRecord = (yield* sesOutbox.sent).find(
            (entry) => entry.email.subject === "SES no feedback header"
          );

          const mailgunRecord = (yield* mailgunOutbox.sent).find(
            (entry) => entry.email.subject === "Mailgun no feedback header"
          );

          assert.isDefined(sesRecord);
          assert.isDefined(mailgunRecord);
          assert.isUndefined(sesRecord?.email.headers?.[SMTP_FEEDBACK_HEADER]);
          assert.isUndefined(
            mailgunRecord?.email.headers?.[SMTP_FEEDBACK_HEADER]
          );

          const autoList = yield* newList(owner, "Automation Trigger");

          const automation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "welcome_step",
                steps: [
                  {
                    fromEmail: `hello@${domain}`,
                    fromName: "Acme",
                    html: "<p>Welcome</p>",
                    id: "welcome_step",
                    kind: "send",
                    nextStepId: null,
                    providerConnectionId: smtp.id,
                    replyTo: null,
                    subject: "SMTP feedback header automation",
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
              name: "Feedback header automation",
            },
          });

          yield* client.automations.publish({
            params: { ...params, automationId: automation.id },
          });

          const automationContact = yield* client.contacts.create({
            params,
            payload: { email: automationContactEmail, listIds: [autoList.id] },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const runs = yield* client.automations.listRuns({
            params: { ...params, automationId: automation.id },
            query: {},
          });

          assert.lengthOf(runs.runs, 1);

          const [automationRun] = runs.runs;

          assert.isDefined(automationRun);

          const trx = yield* client.transactional.send({
            headers: {},
            params,
            payload: {
              html: "<p>Transactional SMTP</p>",
              subject: "SMTP feedback header transactional",
              to: transactionalEmail,
            },
          });

          const doiList = yield* client.lists.create({
            params,
            payload: {
              confirmationEmail: {
                providerConnectionId: smtp.id,
                subject: "SMTP feedback header confirmation",
              },
              doubleOptIn: true,
              name: "Double Opt-in",
            },
          });

          const confirmationContact = yield* client.contacts.create({
            params,
            payload: { email: confirmationEmail, listIds: [doiList.id] },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const allSmtp = yield* smtpOutbox.sent;

          const campaignSend = allSmtp.find(
            (entry) =>
              entry.email.to === campaignContactEmail &&
              entry.email.subject === "SMTP feedback header campaign"
          );

          const automationSend = allSmtp.find(
            (entry) =>
              entry.email.to === automationContactEmail &&
              entry.email.subject === "SMTP feedback header automation"
          );

          const transactionalSend = allSmtp.find(
            (entry) =>
              entry.email.to === transactionalEmail &&
              entry.email.subject === "SMTP feedback header transactional"
          );

          const confirmationSend = allSmtp.find(
            (entry) =>
              entry.email.to === confirmationEmail &&
              entry.email.subject === "SMTP feedback header confirmation"
          );

          assert.isDefined(campaignSend);
          assert.isDefined(automationSend);
          assert.isDefined(transactionalSend);
          assert.isDefined(confirmationSend);

          const campaignToken =
            campaignSend?.email.headers?.[SMTP_FEEDBACK_HEADER];

          const automationToken =
            automationSend?.email.headers?.[SMTP_FEEDBACK_HEADER];

          const transactionalToken =
            transactionalSend?.email.headers?.[SMTP_FEEDBACK_HEADER];

          const confirmationToken =
            confirmationSend?.email.headers?.[SMTP_FEEDBACK_HEADER];

          assert.isDefined(campaignToken);
          assert.isDefined(automationToken);
          assert.isDefined(transactionalToken);
          assert.isDefined(confirmationToken);

          assert.deepStrictEqual(
            yield* verifySmtpFeedbackToken(campaignToken ?? ""),
            {
              organizationId: params.organizationId,
              target: {
                campaignId: campaign.id,
                contactId: campaignContact.id,
                kind: "campaign",
              },
            }
          );

          assert.deepStrictEqual(
            yield* verifySmtpFeedbackToken(automationToken ?? ""),
            {
              organizationId: params.organizationId,
              target: {
                automationRunId: automationRun?.id,
                automationStepId: "welcome_step",
                contactId: automationContact.id,
                kind: "automation",
              },
            }
          );

          assert.deepStrictEqual(
            yield* verifySmtpFeedbackToken(transactionalToken ?? ""),
            {
              organizationId: params.organizationId,
              target: {
                kind: "transactional",
                messageId: trx.id,
              },
            }
          );

          assert.deepStrictEqual(
            yield* verifySmtpFeedbackToken(confirmationToken ?? ""),
            {
              organizationId: params.organizationId,
              target: {
                contactId: confirmationContact.id,
                kind: "confirmation",
              },
            }
          );
        })
    );

    test.effect(
      "matches target feedback across all 4 surfaces, refuses forwarded-alias mismatches, and normalizes angle brackets on providerMessageId lookups",
      () =>
        Effect.gen(function* targetAndBracketMatching() {
          const domain = "matching-smtp.example";
          const owner = yield* setUpSmtpOrg(domain);
          const { client, list, params, smtp } = owner;
          const worker = yield* QueueWorker;
          const sql = yield* SqlClient.SqlClient;
          const smtpOutbox = yield* SmtpOutbox;
          const sesOutbox = yield* SesOutbox;

          const campaignEmail = uniqueEmail();
          const aliasGuardEmail = uniqueEmail();
          const automationEmail = uniqueEmail();
          const transactionalEmail = uniqueEmail();
          const confirmationEmail = uniqueEmail();
          const bracketSmtpEmail = uniqueEmail();
          const bracketSesEmail = uniqueEmail();

          const campaignContact = yield* client.contacts.create({
            params,
            payload: { email: campaignEmail, listIds: [list.id] },
          });

          const aliasContact = yield* client.contacts.create({
            params,
            payload: { email: aliasGuardEmail, listIds: [list.id] },
          });

          const bracketSmtpContact = yield* client.contacts.create({
            params,
            payload: { email: bracketSmtpEmail, listIds: [list.id] },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: `news@${domain}` },
              html: "<p>Target matching</p>",
              listIds: [list.id],
              providerConnectionId: smtp.id,
              subject: "Target match campaign",
            },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: campaign.id },
          });
          yield* TestClock.withLive(worker.deliverAll);

          yield* sql`
            update campaign_recipients
            set provider_message_id = 'unmatched-smtp-id'
            where organization_id = ${params.organizationId}
              and campaign_id = ${campaign.id}
              and contact_id = ${campaignContact.id}
          `;

          const aliasForwardedTo = uniqueEmail();

          yield* recordFeedback(params.organizationId, {
            expectedRecipient: aliasForwardedTo,
            kind: "hard-bounce",
            target: {
              campaignId: campaign.id,
              contactId: aliasContact.id,
              kind: "campaign",
            },
          });

          assert.isNull(
            yield* suppressionReasonFor(params.organizationId, aliasGuardEmail)
          );
          assert.isNull(
            yield* suppressionReasonFor(params.organizationId, aliasForwardedTo)
          );

          yield* recordFeedback(params.organizationId, {
            expectedRecipient: campaignEmail,
            kind: "hard-bounce",
            target: {
              campaignId: campaign.id,
              contactId: campaignContact.id,
              kind: "campaign",
            },
          });

          assert.strictEqual(
            yield* suppressionReasonFor(params.organizationId, campaignEmail),
            "hard-bounce"
          );

          const smtpSentIndex = (yield* smtpOutbox.sent).findIndex(
            (entry) =>
              entry.email.to === bracketSmtpEmail &&
              entry.email.subject === "Target match campaign"
          );

          assert.isAtLeast(smtpSentIndex, 0);

          const bareSmtpMessageId = `${smtpSentIndex + 1}@smtp.test`;

          yield* recordFeedback(params.organizationId, {
            expectedRecipient: uniqueEmail(),
            kind: "hard-bounce",
            providerMessageId: bareSmtpMessageId,
          });

          assert.isNull(
            yield* suppressionReasonFor(params.organizationId, bracketSmtpEmail)
          );

          yield* recordFeedback(params.organizationId, {
            expectedRecipient: bracketSmtpEmail,
            kind: "hard-bounce",
            providerMessageId: bareSmtpMessageId,
          });

          assert.strictEqual(
            yield* suppressionReasonFor(
              params.organizationId,
              bracketSmtpEmail
            ),
            "hard-bounce"
          );

          const campaignReport = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(campaignReport.sent, 3);
          assert.strictEqual(campaignReport.bounced, 2);
          assert.strictEqual(campaignReport.hardBounced, 2);
          assert.strictEqual(campaignReport.delivered, 1);

          const [aliasEngagement] = yield* sql<{
            readonly bounced_count: number;
          }>`
            select coalesce(bounced_count, 0)::int as bounced_count
            from contact_engagement
            where organization_id = ${params.organizationId}
              and contact_id = ${aliasContact.id}
          `;

          assert.strictEqual(aliasEngagement?.bounced_count ?? 0, 0);

          const [campaignEngagement] = yield* sql<{
            readonly bounced_count: number;
          }>`
            select bounced_count::int as bounced_count
            from contact_engagement
            where organization_id = ${params.organizationId}
              and contact_id = ${campaignContact.id}
          `;

          assert.strictEqual(campaignEngagement?.bounced_count, 1);

          const [bracketEngagement] = yield* sql<{
            readonly bounced_count: number;
          }>`
            select bounced_count::int as bounced_count
            from contact_engagement
            where organization_id = ${params.organizationId}
              and contact_id = ${bracketSmtpContact.id}
          `;

          assert.strictEqual(bracketEngagement?.bounced_count, 1);

          const campaignBounceEvents = yield* sql<{ readonly count: number }>`
            select count(*)::int as count
            from delivery_events
            where organization_id = ${params.organizationId}
              and campaign_id = ${campaign.id}
              and kind = 'bounced'
          `;

          assert.strictEqual(campaignBounceEvents[0]?.count, 2);

          const ses = yield* client.providerConnections.create({
            params,
            payload: {
              ...SES_ACCOUNT,
              from: { email: `ses@${domain}` },
            },
          });

          const sesList = yield* newList(owner, "SES Bracket List");

          yield* client.contacts.create({
            params,
            payload: { email: bracketSesEmail, listIds: [sesList.id] },
          });

          const sesCampaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: `ses@${domain}` },
              html: "<p>SES bracket match</p>",
              listIds: [sesList.id],
              providerConnectionId: ses.id,
              subject: "SES bracket match campaign",
            },
          });

          yield* client.campaigns.send({
            params: { ...params, campaignId: sesCampaign.id },
          });
          yield* TestClock.withLive(worker.deliverAll);

          const sesSentIndex = (yield* sesOutbox.sent).findIndex(
            (entry) =>
              entry.email.to === bracketSesEmail &&
              entry.email.subject === "SES bracket match campaign"
          );

          assert.isAtLeast(sesSentIndex, 0);

          yield* recordFeedback(params.organizationId, {
            kind: "complaint",
            providerMessageId: `<ses-${sesSentIndex + 1}>`,
          });

          assert.strictEqual(
            yield* suppressionReasonFor(params.organizationId, bracketSesEmail),
            "complaint"
          );

          const autoList = yield* newList(owner, "Target Auto List");

          const automation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "auto_step",
                steps: [
                  {
                    fromEmail: `hello@${domain}`,
                    fromName: "Acme",
                    html: "<p>Auto target</p>",
                    id: "auto_step",
                    kind: "send",
                    nextStepId: null,
                    providerConnectionId: smtp.id,
                    replyTo: null,
                    subject: "Auto target match",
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
              name: "Target match automation",
            },
          });

          yield* client.automations.publish({
            params: { ...params, automationId: automation.id },
          });

          const autoContact = yield* client.contacts.create({
            params,
            payload: { email: automationEmail, listIds: [autoList.id] },
          });

          yield* TestClock.withLive(worker.deliverAll);

          const [autoRun] = (yield* client.automations.listRuns({
            params: { ...params, automationId: automation.id },
            query: {},
          })).runs;

          assert.isDefined(autoRun);

          yield* sql`
            update automation_deliveries
            set provider_message_id = 'unmatched-auto-id'
            where organization_id = ${params.organizationId}
              and run_id = ${autoRun?.id ?? ""}
          `;

          yield* recordFeedback(params.organizationId, {
            expectedRecipient: automationEmail,
            kind: "hard-bounce",
            target: {
              automationRunId: autoRun?.id ?? assert.fail(),
              automationStepId: "auto_step",
              contactId: autoContact.id,
              kind: "automation",
            },
          });

          assert.strictEqual(
            yield* suppressionReasonFor(params.organizationId, automationEmail),
            "hard-bounce"
          );

          const [autoEngagement] = yield* sql<{
            readonly bounced_count: number;
          }>`
            select bounced_count::int as bounced_count
            from contact_engagement
            where organization_id = ${params.organizationId}
              and contact_id = ${autoContact.id}
          `;

          assert.strictEqual(autoEngagement?.bounced_count, 1);

          const trx = yield* client.transactional.send({
            headers: {},
            params,
            payload: {
              html: "<p>Trx target</p>",
              subject: "Trx target match",
              to: transactionalEmail,
            },
          });

          yield* TestClock.withLive(worker.deliverAll);

          yield* sql`
            update transactional_messages
            set provider_message_id = 'unmatched-trx-id'
            where organization_id = ${params.organizationId}
              and id = ${trx.id}
          `;

          yield* recordFeedback(params.organizationId, {
            expectedRecipient: transactionalEmail,
            kind: "complaint",
            target: {
              kind: "transactional",
              messageId: trx.id,
            },
          });

          assert.strictEqual(
            yield* suppressionReasonFor(
              params.organizationId,
              transactionalEmail
            ),
            "complaint"
          );

          const doiList = yield* client.lists.create({
            params,
            payload: {
              confirmationEmail: {
                providerConnectionId: smtp.id,
                subject: "Confirm target match",
              },
              doubleOptIn: true,
              name: "Target DOI List",
            },
          });

          const confirmContact = yield* client.contacts.create({
            params,
            payload: { email: confirmationEmail, listIds: [doiList.id] },
          });

          yield* TestClock.withLive(worker.deliverAll);

          yield* sql`
            update confirmation_deliveries
            set provider_message_id = 'unmatched-confirm-id'
            where organization_id = ${params.organizationId}
              and contact_id = ${confirmContact.id}
          `;

          yield* recordFeedback(params.organizationId, {
            expectedRecipient: confirmationEmail,
            kind: "hard-bounce",
            target: {
              contactId: confirmContact.id,
              kind: "confirmation",
            },
          });

          assert.strictEqual(
            yield* suppressionReasonFor(
              params.organizationId,
              confirmationEmail
            ),
            "hard-bounce"
          );
        })
    );

    test.effect(
      "records synchronous SMTP 5xx bounces in Campaigns without subtracting sync bounces from delivered, updates engagement and Suppressions, and subtracts only async bounces",
      () =>
        Effect.gen(function* campaignSyncBouncesAndReport() {
          const domain = "campaign-sync.example";
          const owner = yield* setUpSmtpOrg(domain);
          const { client, list, params, smtp } = owner;
          const smtpOutbox = yield* SmtpOutbox;
          const worker = yield* QueueWorker;
          const sql = yield* SqlClient.SqlClient;

          const acceptedEmail = uniqueEmail();
          const asyncBounceEmail = uniqueEmail();
          const syncHardEmail = uniqueEmail();
          const syncSoftEmail = uniqueEmail();
          const plainFailEmail = uniqueEmail();

          yield* client.contacts.create({
            params,
            payload: { email: acceptedEmail, listIds: [list.id] },
          });

          yield* client.contacts.create({
            params,
            payload: { email: asyncBounceEmail, listIds: [list.id] },
          });

          const syncHardContact = yield* client.contacts.create({
            params,
            payload: { email: syncHardEmail, listIds: [list.id] },
          });

          const syncSoftContact = yield* client.contacts.create({
            params,
            payload: { email: syncSoftEmail, listIds: [list.id] },
          });

          yield* client.contacts.create({
            params,
            payload: { email: plainFailEmail, listIds: [list.id] },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: `news@${domain}` },
              html: "<p>Mixed SMTP outcomes</p>",
              listIds: [list.id],
              providerConnectionId: smtp.id,
              subject: "Mixed SMTP outcomes",
            },
          });

          yield* smtpOutbox.failSendWhen((email) => {
            if (email.to === syncHardEmail) {
              return makeBounceError("hard-bounce", "550 5.1.1 User unknown");
            }

            if (email.to === syncSoftEmail) {
              return makeBounceError("soft-bounce", "552 5.2.2 Mailbox full");
            }

            if (email.to === plainFailEmail) {
              return new SendFailed({
                detail: "550 5.7.1 Relay access denied",
                reason: "rejected",
              });
            }
          });

          yield* Effect.gen(function* runMixedCampaign() {
            yield* client.campaigns.send({
              params: { ...params, campaignId: campaign.id },
            });
            yield* TestClock.withLive(worker.deliverAll);
          }).pipe(Effect.ensuring(smtpOutbox.failSendWhen(undefined)));

          const fetched = yield* client.campaigns.get({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(fetched.recipients.sent, 2);
          assert.strictEqual(fetched.recipients.failed, 3);

          const [totalsRow] = yield* sql<{
            readonly bounced: number;
            readonly hard_bounced: number;
            readonly sent: number;
            readonly soft_bounced: number;
            readonly sync_bounced: number;
          }>`
            select sent, bounced, hard_bounced, soft_bounced, sync_bounced
            from campaign_totals
            where organization_id = ${params.organizationId}
              and campaign_id = ${campaign.id}
          `;

          assert.deepStrictEqual(totalsRow, {
            bounced: 2,
            hard_bounced: 1,
            sent: 2,
            soft_bounced: 1,
            sync_bounced: 2,
          });

          const beforeAsync = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(beforeAsync.sent, 2);
          assert.strictEqual(beforeAsync.bounced, 2);
          assert.strictEqual(beforeAsync.hardBounced, 1);
          assert.strictEqual(beforeAsync.softBounced, 1);
          assert.strictEqual(beforeAsync.delivered, 2);

          const syncEvents = yield* sql<{
            readonly contact_id: string;
            readonly kind: string;
          }>`
            select contact_id, kind
            from delivery_events
            where organization_id = ${params.organizationId}
              and campaign_id = ${campaign.id}
              and kind in ('bounced', 'soft-bounced')
            order by kind asc
          `;

          assert.deepStrictEqual(syncEvents, [
            { contact_id: syncHardContact.id, kind: "bounced" },
            { contact_id: syncSoftContact.id, kind: "soft-bounced" },
          ]);

          const engagementRows = yield* sql<{
            readonly bounced_count: number;
            readonly contact_id: string;
          }>`
            select contact_id, bounced_count::int as bounced_count
            from contact_engagement
            where organization_id = ${params.organizationId}
              and contact_id in (${syncHardContact.id}, ${syncSoftContact.id})
            order by contact_id asc
          `;

          assert.lengthOf(engagementRows, 2);
          assert.isTrue(engagementRows.every((row) => row.bounced_count === 1));

          assert.strictEqual(
            yield* suppressionReasonFor(params.organizationId, syncHardEmail),
            "hard-bounce"
          );
          assert.isNull(
            yield* suppressionReasonFor(params.organizationId, syncSoftEmail)
          );
          assert.isNull(
            yield* suppressionReasonFor(params.organizationId, plainFailEmail)
          );

          const asyncSentIndex = (yield* smtpOutbox.sent).findIndex(
            (entry) =>
              entry.email.to === asyncBounceEmail &&
              entry.email.subject === "Mixed SMTP outcomes"
          );

          assert.isAtLeast(asyncSentIndex, 0);

          yield* recordFeedback(params.organizationId, {
            expectedRecipient: asyncBounceEmail,
            kind: "hard-bounce",
            providerMessageId: `${asyncSentIndex + 1}@smtp.test`,
          });

          const afterAsync = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(afterAsync.sent, 2);
          assert.strictEqual(afterAsync.bounced, 3);
          assert.strictEqual(afterAsync.hardBounced, 2);
          assert.strictEqual(afterAsync.softBounced, 1);
          assert.strictEqual(afterAsync.delivered, 1);

          const sendSoftBounceCampaign = (subject: string) =>
            Effect.gen(function* sendSoftBounce() {
              const next = yield* client.campaigns.create({
                params,
                payload: {
                  excludedListIds: [],
                  from: { email: `news@${domain}` },
                  html: "<p>Soft bounce repeat</p>",
                  listIds: [list.id],
                  providerConnectionId: smtp.id,
                  subject,
                },
              });

              yield* smtpOutbox.failSendWhen((email) =>
                email.to === syncSoftEmail
                  ? makeBounceError("soft-bounce", "552 5.2.2 Mailbox full")
                  : undefined
              );

              yield* Effect.gen(function* deliverSoftBounce() {
                yield* client.campaigns.send({
                  params: { ...params, campaignId: next.id },
                });
                yield* TestClock.withLive(worker.deliverAll);
              }).pipe(Effect.ensuring(smtpOutbox.failSendWhen(undefined)));
            });

          yield* sendSoftBounceCampaign("Soft bounce 2");
          assert.isNull(
            yield* suppressionReasonFor(params.organizationId, syncSoftEmail)
          );

          yield* sendSoftBounceCampaign("Soft bounce 3");
          assert.strictEqual(
            yield* suppressionReasonFor(params.organizationId, syncSoftEmail),
            "soft-bounce"
          );
        })
    );

    test.effect(
      "auto-pauses a Campaign at >= 100 attempted sends (sent + syncBounced) when sync hard bounces reach 5%, stops remaining batches, and alerts owners",
      () =>
        Effect.gen(function* campaignSyncAutoPause() {
          const domain = "sync-autopause.example";
          const owner = yield* setUpSmtpOrg(domain);
          const { client, list, params, smtp } = owner;
          const smtpOutbox = yield* SmtpOutbox;
          const mailerOutbox = yield* SystemMailerOutbox;
          const inbox = yield* QueueInbox;
          const worker = yield* QueueWorker;

          yield* seedSubscribedContacts(
            params.organizationId,
            list.id,
            "syncpause",
            200
          );

          const subject = `Sync Auto Pause ${nextSnsMessageId()}`;

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: `news@${domain}` },
              html: "<p>Auto pause check</p>",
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

          const [batch0, batch1] = batches;

          assert.isDefined(batch0);
          assert.isDefined(batch1);

          const alertsBefore = (yield* mailerOutbox.sent).length;

          let failedCount = 0;

          yield* smtpOutbox.failSendWhen((email) => {
            if (email.subject === subject && failedCount < 5) {
              failedCount += 1;

              return makeBounceError("hard-bounce", "550 5.1.1 User unknown");
            }
          });

          yield* TestClock.withLive(worker.deliver(batch0)).pipe(
            Effect.ensuring(smtpOutbox.failSendWhen(undefined))
          );

          const paused = yield* client.campaigns.get({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(paused.status, "paused");
          assert.strictEqual(paused.pauseReason, "hard-bounce-rate");
          assert.include(paused.pauseDetail ?? "", "5.0%");

          const report = yield* client.campaigns.report({
            params: { ...params, campaignId: campaign.id },
          });

          assert.strictEqual(report.sent, 95);
          assert.strictEqual(report.hardBounced, 5);
          assert.strictEqual(report.delivered, 95);

          const newAlerts = (yield* mailerOutbox.sent).slice(alertsBefore);

          assert.lengthOf(newAlerts, 1);

          const [ownerMember] = yield* client.members.list({ params });
          const org = yield* client.organizations.get({ params });

          assert.strictEqual(newAlerts[0]?.to, ownerMember?.email);
          assert.strictEqual(
            newAlerts[0]?.subject,
            campaignAutoPausedEmailSubject(org.name)
          );
          assert.include(newAlerts[0]?.text ?? "", subject);
          assert.include(newAlerts[0]?.text ?? "", "100 unsent");

          const sentCountBeforeBatch1 = (yield* smtpOutbox.sent).filter(
            (entry) => entry.email.subject === subject
          ).length;

          yield* TestClock.withLive(worker.deliver(batch1));

          const sentCountAfterBatch1 = (yield* smtpOutbox.sent).filter(
            (entry) => entry.email.subject === subject
          ).length;

          assert.strictEqual(sentCountBeforeBatch1, 95);
          assert.strictEqual(sentCountAfterBatch1, 95);
        })
    );

    test.effect(
      "records synchronous SMTP hard bounces on Automation Send Steps, Transactional Messages, and Double Opt-in Confirmations",
      () =>
        Effect.gen(function* syncBouncesOnOtherSurfaces() {
          const domain = "other-sync.example";
          const owner = yield* setUpSmtpOrg(domain);
          const { client, params, smtp } = owner;
          const smtpOutbox = yield* SmtpOutbox;
          const worker = yield* QueueWorker;
          const sql = yield* SqlClient.SqlClient;

          const autoList = yield* newList(owner, "Sync Auto List");
          const autoBounceEmail = uniqueEmail();

          const automation = yield* client.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: "sync_step",
                steps: [
                  {
                    fromEmail: `hello@${domain}`,
                    fromName: "Acme",
                    html: "<p>Auto sync bounce</p>",
                    id: "sync_step",
                    kind: "send",
                    nextStepId: null,
                    providerConnectionId: smtp.id,
                    replyTo: null,
                    subject: "Auto sync bounce",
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
              name: "Sync bounce automation",
            },
          });

          yield* client.automations.publish({
            params: { ...params, automationId: automation.id },
          });

          const autoContact = yield* client.contacts.create({
            params,
            payload: { email: autoBounceEmail, listIds: [autoList.id] },
          });

          yield* smtpOutbox.failNextSend(
            makeBounceError("hard-bounce", "550 5.1.1 Mailbox unavailable")
          );
          yield* TestClock.withLive(worker.deliverAll);

          const [autoRun] = (yield* client.automations.listRuns({
            params: { ...params, automationId: automation.id },
            query: {},
          })).runs;

          assert.isDefined(autoRun);
          assert.strictEqual(autoRun?.status, "failed");

          const autoSteps = yield* client.automations.getRunSteps({
            params: {
              ...params,
              automationId: automation.id,
              runId: autoRun?.id ?? assert.fail(),
            },
          });

          assert.strictEqual(autoSteps[0]?.status, "failed");

          const [autoDelivery] = yield* sql<{
            readonly hard_bounced_at: Date | null;
          }>`
            select hard_bounced_at
            from automation_deliveries
            where organization_id = ${params.organizationId}
              and run_id = ${autoRun?.id ?? ""}
              and step_id = 'sync_step'
          `;

          assert.isNotNull(autoDelivery?.hard_bounced_at);

          const [autoEvent] = yield* sql<{ readonly kind: string }>`
            select kind
            from delivery_events
            where organization_id = ${params.organizationId}
              and automation_run_id = ${autoRun?.id ?? ""}
              and automation_step_id = 'sync_step'
          `;

          assert.strictEqual(autoEvent?.kind, "bounced");

          const [autoEngagement] = yield* sql<{
            readonly bounced_count: number;
          }>`
            select bounced_count::int as bounced_count
            from contact_engagement
            where organization_id = ${params.organizationId}
              and contact_id = ${autoContact.id}
          `;

          assert.strictEqual(autoEngagement?.bounced_count, 1);

          assert.strictEqual(
            yield* suppressionReasonFor(params.organizationId, autoBounceEmail),
            "hard-bounce"
          );

          const trxBounceEmail = uniqueEmail();

          const trx = yield* client.transactional.send({
            headers: {},
            params,
            payload: {
              html: "<p>Trx sync bounce</p>",
              subject: "Trx sync bounce",
              to: trxBounceEmail,
            },
          });

          yield* smtpOutbox.failNextSend(
            makeBounceError("hard-bounce", "550 5.1.1 No such user")
          );
          yield* TestClock.withLive(worker.deliverAll);

          const failedTrx = yield* client.transactional.get({
            params: { ...params, messageId: trx.id },
          });

          assert.strictEqual(failedTrx.status, "failed");
          assert.isNotNull(failedTrx.hardBouncedAt);
          assert.strictEqual(
            yield* suppressionReasonFor(params.organizationId, trxBounceEmail),
            "hard-bounce"
          );

          const refusedTrx = yield* client.transactional
            .send({
              headers: {},
              params,
              payload: {
                html: "<p>Retry after bounce</p>",
                subject: "Blocked",
                to: trxBounceEmail,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(refusedTrx._tag, "RecipientSuppressed");

          if (refusedTrx._tag === "RecipientSuppressed") {
            assert.strictEqual(refusedTrx.reason, "hard-bounce");
          }

          const doiHardList = yield* client.lists.create({
            params,
            payload: {
              confirmationEmail: {
                providerConnectionId: smtp.id,
                subject: "Confirm sync hard",
              },
              doubleOptIn: true,
              name: "DOI Sync Hard",
            },
          });

          const confirmHardEmail = uniqueEmail();

          const confirmHardContact = yield* client.contacts.create({
            params,
            payload: { email: confirmHardEmail, listIds: [doiHardList.id] },
          });

          yield* smtpOutbox.failNextSend(
            makeBounceError("hard-bounce", "550 5.1.1 Address rejected")
          );
          yield* TestClock.withLive(worker.deliverAll);

          const [confirmHardDelivery] = yield* sql<{
            readonly hard_bounced_at: Date | null;
          }>`
            select hard_bounced_at
            from confirmation_deliveries
            where organization_id = ${params.organizationId}
              and contact_id = ${confirmHardContact.id}
          `;

          assert.isNotNull(confirmHardDelivery?.hard_bounced_at);
          assert.strictEqual(
            yield* suppressionReasonFor(
              params.organizationId,
              confirmHardEmail
            ),
            "hard-bounce"
          );

          const confirmSoftEmail = uniqueEmail();

          const confirmSoftContact = yield* client.contacts.create({
            params,
            payload: { email: confirmSoftEmail },
          });

          for (let attempt = 1; attempt <= 3; attempt += 1) {
            const softList = yield* client.lists.create({
              params,
              payload: {
                confirmationEmail: {
                  providerConnectionId: smtp.id,
                  subject: `Confirm sync soft ${attempt}`,
                },
                doubleOptIn: true,
                name: `DOI Sync Soft ${attempt}`,
              },
            });

            yield* client.lists.addContacts({
              params: { ...params, listId: softList.id },
              payload: { contactIds: [confirmSoftContact.id] },
            });

            yield* smtpOutbox.failNextSend(
              makeBounceError("soft-bounce", "552 5.2.2 Mailbox full")
            );
            yield* TestClock.withLive(worker.deliverAll);

            const reason = yield* suppressionReasonFor(
              params.organizationId,
              confirmSoftEmail
            );

            if (attempt < 3) {
              assert.isNull(reason);
            } else {
              assert.strictEqual(reason, "soft-bounce");
            }
          }
        })
    );
  }
);
