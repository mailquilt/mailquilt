import { createHmac } from "node:crypto";

import { assert, layer } from "@effect/vitest";
import { MailquiltApi } from "@repo/contract";
import { OutboundGuard } from "@repo/core";
import { QueueInbox, SmtpOutbox, SystemMailerOutbox } from "@repo/core/testing";
import {
  billingUsageAlertEmailSubject,
  ContactEmail,
  DomainName,
  StepIdSchema,
} from "@repo/domain";
import type { OrganizationBilling, OrganizationId } from "@repo/domain";
import { creemBillingProviderLayer } from "@repo/providers/creem";
import { Clock, DateTime, Duration, Effect, Layer, Redacted } from "effect";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  HttpClientResponse,
} from "effect/http";
import { HttpApiClient } from "effect/http-api";
import { NetAddress } from "effect/net";
import { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";

import {
  inviteAndJoin,
  PASSWORD,
  send,
  sessionCookie,
  signedInClient,
  signIn,
  signUp,
  uniqueEmail,
  uniqueIp,
  verificationLinkFor,
} from "./accounts.ts";
import {
  APP_URL,
  AppFetchWithClock,
  InstanceAdminCookie,
  makeTestApp,
  QueueWorker,
  TestApp,
} from "./harness.ts";
import { addReadySendingDomain } from "./ready-sending-domain.ts";

const CREEM_WEBHOOK_SECRET = "whsec_hosted_usage_metering_test";

const CREEM_CONFIG = {
  addOns: {
    extraOrganizationAnnual: "prod_extra_org_yr",
    extraOrganizationMonthly: "prod_extra_org_mo",
    extraVolumeAnnual: "prod_extra_vol_yr",
    extraVolumeMonthly: "prod_extra_vol_mo",
  },
  apiKey: Redacted.make("creem_test_api_key_usage"),
  products: {
    agencyAnnual: "prod_agency_yr",
    agencyMonthly: "prod_agency_mo",
    proAnnual: "prod_pro_yr",
    proMonthly: "prod_pro_mo",
    scaleAnnual: "prod_scale_yr",
    scaleMonthly: "prod_scale_mo",
  },
  webhookSecret: Redacted.make(CREEM_WEBHOOK_SECRET),
};

const assertIsolatedAgencyMemberView = (
  billing: OrganizationBilling,
  orgId: OrganizationId
) => {
  const memberBreakdownIds = (billing.usage?.organizationBreakdown ?? []).map(
    (item) => item.organizationId
  );

  assert.deepStrictEqual(memberBreakdownIds, [orgId]);
  assert.strictEqual(billing.billingAccount?.isBillingAccountOwner, false);
  assert.isNull(billing.billingAccount?.ownerUserId);
  assert.strictEqual(billing.billingAccount?.organizationCount, 1);
  assert.strictEqual(billing.billingAccount?.organizationLimit, 1);
  assert.strictEqual(billing.billingAccount?.organizationReadOnly, false);
  assert.strictEqual(billing.billingAccount?.extraOrganizations, 0);
  assert.strictEqual(billing.billingAccount?.extraVolumeBlocks, 0);
  assert.strictEqual(billing.billingAccount?.monthlySendLimit, 1_000_000);
  assert.isNull(billing.billingAccount?.firstSendAt);
  assert.isNull(billing.billingAccount?.highVolumeVerificationRequestedAt);
  assert.isNull(billing.billingAccount?.highVolumeVerifiedAt);
  assert.isNull(billing.usage?.highVolumeVerificationRequestedAt);
  assert.isNull(billing.usage?.combinedAllowance);
  assert.isNull(billing.usage?.combinedSentCount);
  assert.isNull(billing.usage?.combinedSoftBufferLimit);
};

const signCreemBody = (rawBody: string) =>
  createHmac("sha256", CREEM_WEBHOOK_SECRET)
    .update(rawBody, "utf-8")
    .digest("hex");

const makeFakeCreemProvider = () => {
  const http = HttpClient.make((request) => {
    if (request.url.endsWith("/v1/checkouts")) {
      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          Response.json({
            checkout_url: "https://checkout.creem.io/ch_usage_test",
            id: "ch_usage_test",
          })
        )
      );
    }

    if (request.url.endsWith("/v1/customers/billing")) {
      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          Response.json({
            customer_portal_link: "https://creem.io/portal/cust_usage_test",
          })
        )
      );
    }

    return Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        Response.json({ id: "sub_usage_updated", status: "active" })
      )
    );
  });

  const guard = OutboundGuard.of({
    check: (_host, port) =>
      Effect.succeed(
        NetAddress.inetAddressFromIpStringUnsafe("203.0.113.10", port)
      ),
  });

  return creemBillingProviderLayer(CREEM_CONFIG).pipe(
    Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
    Layer.provide(Layer.succeed(OutboundGuard, guard))
  );
};

const postCreemWebhook = (payload: {
  readonly eventType: string;
  readonly id: string;
  readonly object: {
    readonly customer?: string | { readonly id: string };
    readonly id?: string;
    readonly metadata?: { readonly billingAccountId?: string | undefined };
    readonly product?: { readonly id: string };
    readonly subscription?: { readonly id: string };
  };
}) =>
  Effect.gen(function* sendWebhook() {
    const envelope = {
      created_at: DateTime.toEpochMillis(yield* DateTime.now),
      ...payload,
    };

    const rawBody = JSON.stringify(envelope);
    const headers = new Headers({ "content-type": "application/json" });
    headers.set("creem-signature", signCreemBody(rawBody));
    const fetchWithClock = yield* AppFetchWithClock;

    return yield* fetchWithClock(`${APP_URL}/api/webhooks/creem`, {
      body: rawBody,
      headers,
      method: "POST",
    });
  });

const clientWithClockCookie = (cookie: string) =>
  Effect.gen(function* makeClockedClient() {
    const fetchWithClock = yield* AppFetchWithClock;
    const clock = yield* Clock.Clock;

    const clockedFetch: typeof globalThis.fetch = (input, init) =>
      Effect.runPromise(
        fetchWithClock(input, init).pipe(
          Effect.provideService(Clock.Clock, clock)
        )
      );

    return yield* HttpApiClient.make(MailquiltApi, {
      baseUrl: APP_URL,
      transformClient: HttpClient.mapRequest(
        HttpClientRequest.setHeader("cookie", cookie)
      ),
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, clockedFetch)
    );
  });

const clientWithClockApiKey = (token: string) =>
  Effect.gen(function* makeClockedApiKeyClient() {
    const fetchWithClock = yield* AppFetchWithClock;
    const clock = yield* Clock.Clock;

    const clockedFetch: typeof globalThis.fetch = (input, init) =>
      Effect.runPromise(
        fetchWithClock(input, init).pipe(
          Effect.provideService(Clock.Clock, clock)
        )
      );

    return yield* HttpApiClient.make(MailquiltApi, {
      baseUrl: APP_URL,
      transformClient: HttpClient.mapRequest(
        HttpClientRequest.setHeader("authorization", `Bearer ${token}`)
      ),
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.Fetch, clockedFetch)
    );
  });

const clockedAdminClient = Effect.gen(function* makeClockedAdminClient() {
  return yield* clientWithClockCookie(yield* InstanceAdminCookie);
});

const createHostedOwner = Effect.gen(function* makeHostedOwner() {
  const email = uniqueEmail();
  const signedUp = yield* signUp(email);
  assert.strictEqual(signedUp.status, 200);

  const link = yield* verificationLinkFor(email);

  if (link === undefined) {
    return yield* Effect.die(new Error("Missing verification email"));
  }

  yield* send("GET", link.slice(APP_URL.length));

  const signedIn = yield* signIn(email, PASSWORD, uniqueIp());
  assert.strictEqual(signedIn.status, 200);

  const client = yield* clientWithClockCookie(sessionCookie(signedIn));

  return { client, email };
});

const setUpSendingOrg = (
  client: Effect.Success<typeof signedInClient>,
  name: string,
  domainName: string
) =>
  Effect.gen(function* setupOrg() {
    const org = yield* client.organizations.create({ payload: { name } });
    const params = { organizationId: org.id };

    yield* client.organizations.updatePostalAddress({
      params,
      payload: { postalAddress: "14 Mill Lane\nBristol BS1 4XE" },
    });

    const domain = DomainName.make(domainName);
    yield* addReadySendingDomain({ client, params }, domain);

    const connection = yield* client.providerConnections.create({
      params,
      payload: {
        from: { email: `news@${domain}`, name },
        name: "SMTP",
        provider: "smtp",
        smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
      },
    });

    yield* client.providerConnections.makeTransactionalDefault({
      params: {
        organizationId: org.id,
        providerConnectionId: connection.id,
      },
    });

    const list = yield* client.lists.create({
      params,
      payload: { doubleOptIn: false, name: "Subscribers" },
    });

    const doiList = yield* client.lists.create({
      params,
      payload: { doubleOptIn: true, name: "Double Opt-In" },
    });

    return { connection, doiList, domain, list, org, params };
  });

const drainAllQueued = Effect.gen(function* drain() {
  const queue = yield* QueueInbox;
  const worker = yield* QueueWorker;

  for (let round = 0; round < 20; round += 1) {
    const messages = yield* queue.takeAll;

    if (messages.length === 0) {
      return;
    }

    for (const message of messages) {
      yield* worker.deliver(message);
    }
  }
});

const seedUsageRow = (input: {
  readonly alert80SentAt?: Date | null;
  readonly alert100SentAt?: Date | null;
  readonly billingAccountId: string;
  readonly organizationId: OrganizationId;
  readonly periodEnd: DateTime.Utc;
  readonly periodStart: DateTime.Utc;
  readonly sentCount: number;
}) =>
  Effect.gen(function* upsertSeededUsage() {
    const sql = yield* SqlClient.SqlClient;
    const periodStartDate = DateTime.toDateUtc(input.periodStart);
    const periodEndDate = DateTime.toDateUtc(input.periodEnd);

    yield* sql`
      insert into billing_usage_periods (
        billing_account_id,
        organization_id,
        period_start,
        period_end,
        sent_count,
        alert_80_sent_at,
        alert_100_sent_at
      )
      values (
        ${input.billingAccountId},
        ${input.organizationId},
        ${periodStartDate},
        ${periodEndDate},
        ${input.sentCount},
        ${input.alert80SentAt ?? null},
        ${input.alert100SentAt ?? null}
      )
      on conflict (billing_account_id, organization_id, period_start)
      do update set
        sent_count = excluded.sent_count,
        period_end = excluded.period_end,
        alert_80_sent_at = excluded.alert_80_sent_at,
        alert_100_sent_at = excluded.alert_100_sent_at
    `;
  });

layer(TestApp, { timeout: "2 minutes" })(
  "self-hosted send-volume metering inertness (MAILQUILT_HOSTED=false)",
  (test) => {
    test.effect(
      "executes zero billing_usage_periods writes, zero volume gates, and zero usage alerts across all 4 send channels when MAILQUILT_HOSTED=false",
      () =>
        Effect.gen(function* testSelfHostedZeroWrites() {
          const client = yield* signedInClient;
          const sql = yield* SqlClient.SqlClient;
          const mailer = yield* SystemMailerOutbox;

          const { connection, doiList, domain, list, org, params } =
            yield* setUpSendingOrg(
              client,
              "Self-Hosted Metering",
              "self-hosted-meter.example"
            );

          const billing = yield* client.billing.get({ params });
          assert.isFalse(billing.hosted);
          assert.isNull(billing.billingAccount);
          assert.isNull(billing.usage);

          const requestErr = yield* client.billing
            .requestHighVolumeVerification({ params })
            .pipe(Effect.flip);

          assert.strictEqual(requestErr._tag, "BillingNotConfigured");

          yield* client.contacts.create({
            params,
            payload: {
              email: ContactEmail.make(uniqueEmail()),
              listIds: [list.id],
            },
          });

          const campaign = yield* client.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: `news@${domain}`, name: "Self-Hosted" },
              html: "<p>Self-hosted campaign</p>",
              listIds: [list.id],
              providerConnectionId: connection.id,
              subject: "Self-hosted campaign",
            },
          });

          yield* client.campaigns.send({
            params: { campaignId: campaign.id, organizationId: org.id },
          });

          yield* client.transactional.send({
            headers: {},
            params,
            payload: {
              html: "<p>Receipt</p>",
              subject: "Receipt",
              to: ContactEmail.make(uniqueEmail()),
            },
          });

          yield* client.contacts.create({
            params,
            payload: {
              email: ContactEmail.make(uniqueEmail()),
              listIds: [doiList.id],
            },
          });

          yield* drainAllQueued;

          const usageRows = yield* sql<{ readonly count: number }>`
            select count(*)::int as count from billing_usage_periods
          `;

          assert.strictEqual(usageRows[0]?.count, 0);

          const alerts = (yield* mailer.sent).filter(
            (email) =>
              email.subject === billingUsageAlertEmailSubject(80) ||
              email.subject === billingUsageAlertEmailSubject(100)
          );

          assert.strictEqual(alerts.length, 0);
        })
    );
  }
);

layer(
  makeTestApp({
    billingProvider: makeFakeCreemProvider(),
    hosted: true,
    publicPagesUrl: "https://pages.mailquilt.test",
  }),
  { timeout: "3 minutes" }
)(
  "hosted send-volume metering, alerts, soft buffers, and >10M gate",
  (test) => {
    test.effect(
      "atomically counts accepted sends across Campaigns, Automations, Transactional Messages, and double opt-in confirmations while excluding test sends, and deduplicates concurrent 80% alerts",
      () =>
        Effect.gen(function* testAllFourChannelsAndConcurrency() {
          const startMs = yield* TestClock.withLive(Clock.currentTimeMillis);
          yield* TestClock.setTime(startMs);

          const { client: owner, email: ownerEmail } = yield* createHostedOwner;

          const { connection, doiList, domain, list, org, params } =
            yield* setUpSendingOrg(
              owner,
              "Metering Channels",
              "meter-channels.example"
            );

          const smtpOutbox = yield* SmtpOutbox;
          const mailerOutbox = yield* SystemMailerOutbox;

          yield* owner.contacts.create({
            params,
            payload: {
              email: ContactEmail.make(uniqueEmail()),
              listIds: [list.id],
            },
          });

          yield* owner.contacts.create({
            params,
            payload: {
              email: ContactEmail.make(uniqueEmail()),
              listIds: [list.id],
            },
          });

          const campaign = yield* owner.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: `news@${domain}`, name: "Metering" },
              html: "<p>Hello world</p>",
              listIds: [list.id],
              providerConnectionId: connection.id,
              subject: "Metered campaign",
            },
          });

          yield* owner.campaigns.testSend({
            params: { campaignId: campaign.id, organizationId: org.id },
            payload: {},
          });

          yield* owner.providerConnections.sendTestEmail({
            params: {
              organizationId: org.id,
              providerConnectionId: connection.id,
            },
            payload: { to: ContactEmail.make(uniqueEmail()) },
          });

          const billingAfterTests = yield* owner.billing.get({ params });
          assert.strictEqual(billingAfterTests.usage?.sentCount, 0);

          yield* owner.campaigns.send({
            params: { campaignId: campaign.id, organizationId: org.id },
          });

          yield* drainAllQueued;

          const autoList = yield* owner.lists.create({
            params,
            payload: { doubleOptIn: false, name: "Automation List" },
          });

          const sendStepId = StepIdSchema.make("send_welcome");

          const automation = yield* owner.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: sendStepId,
                steps: [
                  {
                    fromEmail: `news@${domain}`,
                    fromName: "Metering",
                    html: "<p>Welcome automation</p>",
                    id: sendStepId,
                    kind: "send",
                    nextStepId: null,
                    providerConnectionId: connection.id,
                    replyTo: null,
                    subject: "Welcome automation",
                    text: null,
                    trackClicks: false,
                    trackOpens: false,
                  },
                ],
                trigger: {
                  kind: "list_joined",
                  listId: autoList.id,
                  reEntry: "always",
                },
              },
              name: "Welcome Flow",
              providerConnectionId: connection.id,
            },
          });

          yield* owner.automations.publish({
            params: { automationId: automation.id, organizationId: org.id },
          });

          yield* owner.contacts.create({
            params,
            payload: {
              email: ContactEmail.make(uniqueEmail()),
              listIds: [autoList.id],
            },
          });

          yield* owner.transactional.send({
            headers: {},
            params,
            payload: {
              html: "<p>Password reset</p>",
              subject: "Reset your password",
              to: ContactEmail.make(uniqueEmail()),
            },
          });

          yield* owner.contacts.create({
            params,
            payload: {
              email: ContactEmail.make(uniqueEmail()),
              listIds: [doiList.id],
            },
          });

          yield* drainAllQueued;

          const allSmtp = yield* smtpOutbox.sent;
          assert.isAtLeast(allSmtp.length, 7);

          const billingAfterAll4 = yield* owner.billing.get({ params });
          assert.strictEqual(billingAfterAll4.usage?.sentCount, 5);
          assert.strictEqual(billingAfterAll4.usage?.monthlyAllowance, 10_000);
          assert.strictEqual(billingAfterAll4.usage?.softBufferLimit, 11_000);
          assert.isNull(billingAfterAll4.usage?.alert80SentAt);
          assert.isNull(billingAfterAll4.usage?.alert100SentAt);

          const admin = yield* clockedAdminClient;
          const instanceAccounts = yield* admin.instance.listBillingAccounts();

          const instanceAccount = instanceAccounts.find(
            (account) => account.id === billingAfterAll4.billingAccount?.id
          );

          assert.strictEqual(instanceAccount?.sentCount, 5);
          assert.strictEqual(instanceAccount?.monthlyAllowance, 10_000);

          if (
            billingAfterAll4.billingAccount === null ||
            billingAfterAll4.usage === null
          ) {
            return yield* Effect.die(
              new Error("Expected hosted billing usage")
            );
          }

          yield* seedUsageRow({
            billingAccountId: billingAfterAll4.billingAccount.id,
            organizationId: org.id,
            periodEnd: billingAfterAll4.usage.periodEnd,
            periodStart: billingAfterAll4.usage.periodStart,
            sentCount: 7997,
          });

          for (let i = 0; i < 5; i += 1) {
            yield* owner.transactional.send({
              headers: {},
              params,
              payload: {
                html: `<p>Concurrent ${i}</p>`,
                subject: `Concurrent ${i}`,
                to: ContactEmail.make(uniqueEmail()),
              },
            });
          }

          const queue = yield* QueueInbox;
          const worker = yield* QueueWorker;
          const queuedMessages = yield* queue.takeAll;
          assert.strictEqual(queuedMessages.length, 5);

          yield* Effect.forEach(
            queuedMessages,
            (message) => worker.deliver(message),
            { concurrency: "unbounded", discard: true }
          );

          const billingAfter80 = yield* owner.billing.get({ params });
          assert.strictEqual(billingAfter80.usage?.sentCount, 8002);
          assert.isNotNull(billingAfter80.usage?.alert80SentAt);
          assert.isNull(billingAfter80.usage?.alert100SentAt);

          const alert80Emails = (yield* mailerOutbox.sent).filter(
            (email) =>
              email.to.toLowerCase() === ownerEmail &&
              email.subject === billingUsageAlertEmailSubject(80)
          );

          assert.strictEqual(alert80Emails.length, 1);
          assert.include(alert80Emails[0]?.text ?? "", "/billing");
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "finishes an already-sending Campaign across 100%, blocks new/scheduled Campaigns at 100%, allows Transactional & Automation soft buffer up to 110%, and blocks past 110%",
      () =>
        Effect.gen(function* testSoftBuffersAndInFlightCampaign() {
          const startMs = yield* TestClock.withLive(Clock.currentTimeMillis);
          yield* TestClock.setTime(startMs);

          const { client: owner, email: ownerEmail } = yield* createHostedOwner;

          const { connection, domain, list, org, params } =
            yield* setUpSendingOrg(
              owner,
              "Soft Buffer Co",
              "soft-buffer.example"
            );

          const mailerOutbox = yield* SystemMailerOutbox;

          for (let i = 0; i < 3; i += 1) {
            yield* owner.contacts.create({
              params,
              payload: {
                email: ContactEmail.make(uniqueEmail()),
                listIds: [list.id],
              },
            });
          }

          const initialBilling = yield* owner.billing.get({ params });

          if (
            initialBilling.billingAccount === null ||
            initialBilling.usage === null
          ) {
            return yield* Effect.die(
              new Error("Expected hosted billing usage")
            );
          }

          const billingAccountId = initialBilling.billingAccount.id;
          const { periodEnd, periodStart } = initialBilling.usage;

          yield* seedUsageRow({
            alert80SentAt: DateTime.toDateUtc(yield* DateTime.now),
            billingAccountId,
            organizationId: org.id,
            periodEnd,
            periodStart,
            sentCount: 9999,
          });

          const inFlightCampaign = yield* owner.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: `news@${domain}`, name: "Soft Buffer Co" },
              html: "<p>In flight</p>",
              listIds: [list.id],
              providerConnectionId: connection.id,
              subject: "In-flight campaign",
            },
          });

          yield* owner.campaigns.send({
            params: {
              campaignId: inFlightCampaign.id,
              organizationId: org.id,
            },
          });

          yield* drainAllQueued;

          const finished = yield* owner.campaigns.get({
            params: {
              campaignId: inFlightCampaign.id,
              organizationId: org.id,
            },
          });

          assert.strictEqual(finished.status, "sent");
          assert.strictEqual(finished.recipients.sent, 3);

          const after100 = yield* owner.billing.get({ params });
          assert.strictEqual(after100.usage?.sentCount, 10_002);
          assert.isNotNull(after100.usage?.alert100SentAt);

          const alert100Emails = (yield* mailerOutbox.sent).filter(
            (email) =>
              email.to.toLowerCase() === ownerEmail &&
              email.subject === billingUsageAlertEmailSubject(100)
          );

          assert.strictEqual(alert100Emails.length, 1);
          assert.include(alert100Emails[0]?.text ?? "", "/billing");

          const blockedCampaign = yield* owner.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: `news@${domain}`, name: "Soft Buffer Co" },
              html: "<p>Blocked campaign</p>",
              listIds: [list.id],
              providerConnectionId: connection.id,
              subject: "Blocked campaign",
            },
          });

          const sendErr = yield* owner.campaigns
            .send({
              params: {
                campaignId: blockedCampaign.id,
                organizationId: org.id,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(sendErr._tag, "PlanVolumeLimitReached");

          if (sendErr._tag === "PlanVolumeLimitReached") {
            assert.strictEqual(sendErr.allowance, 10_000);
            assert.strictEqual(sendErr.limit, 10_000);
            assert.strictEqual(sendErr.scope, "account");
          }

          const scheduleErr = yield* owner.campaigns
            .schedule({
              params: {
                campaignId: blockedCampaign.id,
                organizationId: org.id,
              },
              payload: {
                localDateTime: "2027-06-15T10:00",
                timeZone: "UTC",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(scheduleErr._tag, "PlanVolumeLimitReached");

          const trxInsideBuffer = yield* owner.transactional.send({
            headers: {},
            params,
            payload: {
              html: "<p>Auth code</p>",
              subject: "Auth code",
              to: ContactEmail.make(uniqueEmail()),
            },
          });

          yield* drainAllQueued;

          const trxInsideStatus = yield* owner.transactional.get({
            params: { messageId: trxInsideBuffer.id, organizationId: org.id },
          });

          assert.strictEqual(trxInsideStatus.status, "sent");

          const autoList = yield* owner.lists.create({
            params,
            payload: { doubleOptIn: false, name: "Buffer Auto List" },
          });

          const stepId = StepIdSchema.make("send_buffer");

          const automation = yield* owner.automations.create({
            params,
            payload: {
              definition: {
                entryStepId: stepId,
                steps: [
                  {
                    fromEmail: `news@${domain}`,
                    fromName: "Soft Buffer Co",
                    html: "<p>Inside buffer</p>",
                    id: stepId,
                    kind: "send",
                    nextStepId: null,
                    providerConnectionId: connection.id,
                    replyTo: null,
                    subject: "Inside buffer",
                    text: null,
                    trackClicks: false,
                    trackOpens: false,
                  },
                ],
                trigger: {
                  kind: "list_joined",
                  listId: autoList.id,
                  reEntry: "always",
                },
              },
              name: "Buffer Flow",
              providerConnectionId: connection.id,
            },
          });

          yield* owner.automations.publish({
            params: { automationId: automation.id, organizationId: org.id },
          });

          yield* owner.contacts.create({
            params,
            payload: {
              email: ContactEmail.make(uniqueEmail()),
              listIds: [autoList.id],
            },
          });

          yield* drainAllQueued;

          const afterBuffer = yield* owner.billing.get({ params });
          assert.strictEqual(afterBuffer.usage?.sentCount, 10_004);

          const alert100AfterBuffer = (yield* mailerOutbox.sent).filter(
            (email) =>
              email.to.toLowerCase() === ownerEmail &&
              email.subject === billingUsageAlertEmailSubject(100)
          );

          assert.strictEqual(alert100AfterBuffer.length, 1);

          yield* seedUsageRow({
            alert80SentAt: DateTime.toDateUtc(yield* DateTime.now),
            alert100SentAt: DateTime.toDateUtc(yield* DateTime.now),
            billingAccountId,
            organizationId: org.id,
            periodEnd,
            periodStart,
            sentCount: 11_000,
          });

          const trxBlocked = yield* owner.transactional
            .send({
              headers: {},
              params,
              payload: {
                html: "<p>Blocked receipt</p>",
                subject: "Blocked receipt",
                to: ContactEmail.make(uniqueEmail()),
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(trxBlocked._tag, "PlanVolumeLimitReached");

          if (trxBlocked._tag === "PlanVolumeLimitReached") {
            assert.strictEqual(trxBlocked.allowance, 10_000);
            assert.strictEqual(trxBlocked.limit, 11_000);
          }

          const smtpOutbox = yield* SmtpOutbox;
          const sentBeforeAutoSkip = (yield* smtpOutbox.sent).length;

          yield* owner.contacts.create({
            params,
            payload: {
              email: ContactEmail.make(uniqueEmail()),
              listIds: [autoList.id],
            },
          });

          yield* drainAllQueued;

          assert.strictEqual(
            (yield* smtpOutbox.sent).length,
            sentBeforeAutoSkip
          );

          const runs = yield* owner.automations.listRuns({
            params: { automationId: automation.id, organizationId: org.id },
            query: {},
          });

          const [latestRun] = runs.runs;
          assert.strictEqual(latestRun?.status, "failed");
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "gates >10M Scale blocks on high_volume_verified_at with owner request flow and unblocks on upgrade or next month rollover",
      () =>
        Effect.gen(function* testScaleVerificationAndRollover() {
          const startMs = yield* TestClock.withLive(Clock.currentTimeMillis);
          yield* TestClock.setTime(startMs);

          const { client: owner } = yield* createHostedOwner;
          const admin = yield* clockedAdminClient;

          const { connection, domain, list, org, params } =
            yield* setUpSendingOrg(
              owner,
              "Scale Verify Co",
              "scale-verify.example"
            );

          yield* owner.contacts.create({
            params,
            payload: {
              email: ContactEmail.make(uniqueEmail()),
              listIds: [list.id],
            },
          });

          const trialBilling = yield* owner.billing.get({ params });
          const billingAccountId = trialBilling.billingAccount?.id;

          if (billingAccountId === undefined) {
            return yield* Effect.die(new Error("Missing billingAccountId"));
          }

          const proRes = yield* postCreemWebhook({
            eventType: "checkout.completed",
            id: "evt_usage_pro_1",
            object: {
              customer: { id: "cust_usage_pro" },
              metadata: { billingAccountId },
              product: { id: CREEM_CONFIG.products.proMonthly },
              subscription: { id: "sub_usage_pro" },
            },
          });

          assert.strictEqual(proRes.status, 200);

          const proBilling = yield* owner.billing.get({ params });

          if (proBilling.billingAccount === null || proBilling.usage === null) {
            return yield* Effect.die(new Error("Missing pro billing"));
          }

          assert.strictEqual(proBilling.billingAccount.plan, "pro");
          assert.strictEqual(proBilling.usage.monthlyAllowance, 1_000_000);
          assert.strictEqual(proBilling.usage.softBufferLimit, 1_100_000);

          const unverifiedUpdateErr = yield* owner.billing
            .updatePlan({
              params,
              payload: {
                billingInterval: "monthly",
                extraOrganizations: 0,
                extraVolumeBlocks: 1,
                plan: "scale",
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            unverifiedUpdateErr._tag,
            "HighVolumeVerificationRequired"
          );

          const requested = yield* owner.billing.requestHighVolumeVerification({
            params,
          });

          if (requested.billingAccount === null || requested.usage === null) {
            return yield* Effect.die(new Error("Missing requested billing"));
          }

          const requestedAt =
            requested.billingAccount.highVolumeVerificationRequestedAt;

          assert.isNotNull(requestedAt);
          assert.deepStrictEqual(
            requested.usage.highVolumeVerificationRequestedAt,
            requestedAt
          );

          yield* TestClock.adjust(Duration.minutes(5));

          const requestedAgain =
            yield* owner.billing.requestHighVolumeVerification({ params });

          assert.deepStrictEqual(
            requestedAgain.billingAccount?.highVolumeVerificationRequestedAt,
            requestedAt
          );

          const instanceList = yield* admin.instance.listBillingAccounts();

          const pendingAccount = instanceList.find(
            (account) => account.id === billingAccountId
          );

          if (pendingAccount === undefined) {
            return yield* Effect.die(new Error("Missing pending account"));
          }

          assert.deepStrictEqual(
            pendingAccount.highVolumeVerificationRequestedAt,
            requestedAt
          );
          assert.isNull(pendingAccount.highVolumeVerifiedAt);

          yield* seedUsageRow({
            alert80SentAt: DateTime.toDateUtc(yield* DateTime.now),
            alert100SentAt: DateTime.toDateUtc(yield* DateTime.now),
            billingAccountId,
            organizationId: org.id,
            periodEnd: proBilling.usage.periodEnd,
            periodStart: proBilling.usage.periodStart,
            sentCount: 1_000_000,
          });

          const draft = yield* owner.campaigns.create({
            params,
            payload: {
              excludedListIds: [],
              from: { email: `news@${domain}`, name: "Scale Verify Co" },
              html: "<p>Pro cap test</p>",
              listIds: [list.id],
              providerConnectionId: connection.id,
              subject: "Pro cap test",
            },
          });

          const proBlocked = yield* owner.campaigns
            .send({
              params: { campaignId: draft.id, organizationId: org.id },
            })
            .pipe(Effect.flip);

          assert.strictEqual(proBlocked._tag, "PlanVolumeLimitReached");

          const verified =
            yield* admin.instance.setBillingAccountHighVolumeVerification({
              params: { billingAccountId },
              payload: { verified: true },
            });

          assert.isNotNull(verified.highVolumeVerifiedAt);

          const scaleUpdated = yield* owner.billing.updatePlan({
            params,
            payload: {
              billingInterval: "monthly",
              extraOrganizations: 0,
              extraVolumeBlocks: 1,
              plan: "scale",
            },
          });

          if (
            scaleUpdated.billingAccount === null ||
            scaleUpdated.usage === null
          ) {
            return yield* Effect.die(new Error("Missing scale billing"));
          }

          assert.strictEqual(scaleUpdated.billingAccount.plan, "scale");
          assert.strictEqual(scaleUpdated.billingAccount.extraVolumeBlocks, 1);
          assert.strictEqual(scaleUpdated.usage.monthlyAllowance, 20_000_000);
          assert.strictEqual(scaleUpdated.usage.softBufferLimit, 22_000_000);
          assert.isNull(scaleUpdated.usage.alert80SentAt);
          assert.isNull(scaleUpdated.usage.alert100SentAt);

          const sentAfterUpgrade = yield* owner.campaigns.send({
            params: { campaignId: draft.id, organizationId: org.id },
          });

          assert.strictEqual(sentAfterUpgrade.status, "sending");
          yield* drainAllQueued;

          const afterUpgradeUsage = yield* owner.billing.get({ params });
          assert.strictEqual(afterUpgradeUsage.usage?.sentCount, 1_000_001);

          const nextPeriodMs =
            DateTime.toEpochMillis(scaleUpdated.usage.periodEnd) + 3_600_000;

          yield* TestClock.setTime(nextPeriodMs);

          const nextMonthBilling = yield* owner.billing.get({ params });

          if (nextMonthBilling.usage === null) {
            return yield* Effect.die(new Error("Missing next month usage"));
          }

          assert.strictEqual(nextMonthBilling.usage.sentCount, 0);
          assert.isNull(nextMonthBilling.usage.alert80SentAt);
          assert.isNull(nextMonthBilling.usage.alert100SentAt);
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "defaults beta monthly allowance to 1M when unset and enforces custom beta_monthly_limit",
      () =>
        Effect.gen(function* testBetaLimits() {
          const startMs = yield* TestClock.withLive(Clock.currentTimeMillis);
          yield* TestClock.setTime(startMs);

          const { client: owner } = yield* createHostedOwner;
          const admin = yield* clockedAdminClient;

          const { org, params } = yield* setUpSendingOrg(
            owner,
            "Beta Limit Co",
            "beta-limit.example"
          );

          const initial = yield* owner.billing.get({ params });
          const billingAccountId = initial.billingAccount?.id;

          if (billingAccountId === undefined) {
            return yield* Effect.die(new Error("Missing billingAccountId"));
          }

          const betaDefault = yield* admin.instance.setBillingAccountBeta({
            params: { billingAccountId },
            payload: { betaMonthlyLimit: null, enabled: true },
          });

          assert.strictEqual(betaDefault.monthlyAllowance, 1_000_000);

          const betaCustom = yield* admin.instance.setBillingAccountBeta({
            params: { billingAccountId },
            payload: { betaMonthlyLimit: 50, enabled: true },
          });

          assert.strictEqual(betaCustom.monthlyAllowance, 50);

          const betaUsage = yield* owner.billing.get({ params });
          assert.strictEqual(betaUsage.usage?.monthlyAllowance, 50);
          assert.strictEqual(betaUsage.usage?.softBufferLimit, 55);

          if (betaUsage.usage === null) {
            return yield* Effect.die(new Error("Missing beta usage"));
          }

          yield* seedUsageRow({
            billingAccountId,
            organizationId: org.id,
            periodEnd: betaUsage.usage.periodEnd,
            periodStart: betaUsage.usage.periodStart,
            sentCount: 55,
          });

          const blocked = yield* owner.transactional
            .send({
              headers: {},
              params,
              payload: {
                html: "<p>Over beta limit</p>",
                subject: "Over beta limit",
                to: ContactEmail.make(uniqueEmail()),
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(blocked._tag, "PlanVolumeLimitReached");
        }).pipe(Effect.provide(TestClock.layer()))
    );

    test.effect(
      "enforces Agency per-Org (1M / 1.1M) and combined (10M / 11M) caps and scopes per-Org breakdown strictly under ADR 0007",
      () =>
        Effect.gen(function* testAgencyDualCapsAndIsolation() {
          const startMs = yield* TestClock.withLive(Clock.currentTimeMillis);
          yield* TestClock.setTime(startMs);

          const { client: agencyOwner } = yield* createHostedOwner;

          const org1Setup = yield* setUpSendingOrg(
            agencyOwner,
            "Agency Client One",
            "agency-one.example"
          );

          const initial = yield* agencyOwner.billing.get({
            params: org1Setup.params,
          });

          const billingAccountId = initial.billingAccount?.id;

          if (billingAccountId === undefined) {
            return yield* Effect.die(new Error("Missing billingAccountId"));
          }

          const agencyRes = yield* postCreemWebhook({
            eventType: "checkout.completed",
            id: "evt_usage_agency_1",
            object: {
              customer: { id: "cust_usage_agency" },
              metadata: { billingAccountId },
              product: { id: CREEM_CONFIG.products.agencyMonthly },
              subscription: { id: "sub_usage_agency" },
            },
          });

          assert.strictEqual(agencyRes.status, 200);

          const org2Setup = yield* setUpSendingOrg(
            agencyOwner,
            "Agency Client Two",
            "agency-two.example"
          );

          const { client: unrelatedOwner } = yield* createHostedOwner;

          const unrelatedOrg = yield* unrelatedOwner.organizations.create({
            payload: { name: "Unrelated Tenant" },
          });

          const clientOnlyMember = yield* inviteAndJoin(
            agencyOwner,
            org1Setup.org.id,
            "member"
          );

          const clientOnlyOwner = yield* inviteAndJoin(
            agencyOwner,
            org1Setup.org.id,
            "owner"
          );

          const org1ApiKey = yield* agencyOwner.apiKeys.create({
            params: org1Setup.params,
            payload: {
              name: "Agency Transactional Key",
              scopes: ["transactional:send", "transactional:read"],
            },
          });

          const org1ApiKeyClient = yield* clientWithClockApiKey(
            org1ApiKey.token
          );

          const agencyBilling = yield* agencyOwner.billing.get({
            params: org1Setup.params,
          });

          assert.strictEqual(agencyBilling.billingAccount?.plan, "agency");
          assert.strictEqual(agencyBilling.usage?.monthlyAllowance, 1_000_000);
          assert.strictEqual(agencyBilling.usage?.softBufferLimit, 1_100_000);
          assert.strictEqual(
            agencyBilling.usage?.combinedAllowance,
            10_000_000
          );
          assert.strictEqual(
            agencyBilling.usage?.combinedSoftBufferLimit,
            11_000_000
          );

          const ownerBreakdownIds = (
            agencyBilling.usage?.organizationBreakdown ?? []
          ).map((item) => item.organizationId);

          assert.include(ownerBreakdownIds, org1Setup.org.id);
          assert.include(ownerBreakdownIds, org2Setup.org.id);
          assert.notInclude(ownerBreakdownIds, unrelatedOrg.id);

          const clientMemberBilling =
            yield* clientOnlyMember.client.billing.get({
              params: org1Setup.params,
            });

          assertIsolatedAgencyMemberView(clientMemberBilling, org1Setup.org.id);

          if (agencyBilling.usage === null) {
            return yield* Effect.die(new Error("Expected agency usage"));
          }

          const { periodEnd, periodStart } = agencyBilling.usage;

          yield* agencyOwner.contacts.create({
            params: org1Setup.params,
            payload: {
              email: ContactEmail.make(uniqueEmail()),
              listIds: [org1Setup.list.id],
            },
          });

          yield* agencyOwner.contacts.create({
            params: org2Setup.params,
            payload: {
              email: ContactEmail.make(uniqueEmail()),
              listIds: [org2Setup.list.id],
            },
          });

          yield* seedUsageRow({
            billingAccountId,
            organizationId: org1Setup.org.id,
            periodEnd,
            periodStart,
            sentCount: 1_000_000,
          });

          const org1Campaign = yield* agencyOwner.campaigns.create({
            params: org1Setup.params,
            payload: {
              excludedListIds: [],
              from: {
                email: `news@${org1Setup.domain}`,
                name: "Agency Client One",
              },
              html: "<p>Org 1 capped</p>",
              listIds: [org1Setup.list.id],
              providerConnectionId: org1Setup.connection.id,
              subject: "Org 1 capped",
            },
          });

          const org1CapErr = yield* agencyOwner.campaigns
            .send({
              params: {
                campaignId: org1Campaign.id,
                organizationId: org1Setup.org.id,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(org1CapErr._tag, "PlanVolumeLimitReached");

          if (org1CapErr._tag === "PlanVolumeLimitReached") {
            assert.strictEqual(org1CapErr.scope, "organization");
            assert.strictEqual(org1CapErr.allowance, 1_000_000);
            assert.strictEqual(org1CapErr.limit, 1_000_000);
          }

          const clientOwnerOrgCapErr = yield* clientOnlyOwner.client.campaigns
            .send({
              params: {
                campaignId: org1Campaign.id,
                organizationId: org1Setup.org.id,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            clientOwnerOrgCapErr._tag,
            "PlanVolumeLimitReached"
          );

          if (clientOwnerOrgCapErr._tag === "PlanVolumeLimitReached") {
            assert.strictEqual(clientOwnerOrgCapErr.scope, "organization");
            assert.strictEqual(clientOwnerOrgCapErr.allowance, 1_000_000);
            assert.strictEqual(clientOwnerOrgCapErr.limit, 1_000_000);
            assert.strictEqual(clientOwnerOrgCapErr.sentCount, 1_000_000);
          }

          const org2Campaign = yield* agencyOwner.campaigns.create({
            params: org2Setup.params,
            payload: {
              excludedListIds: [],
              from: {
                email: `news@${org2Setup.domain}`,
                name: "Agency Client Two",
              },
              html: "<p>Org 2 ok</p>",
              listIds: [org2Setup.list.id],
              providerConnectionId: org2Setup.connection.id,
              subject: "Org 2 ok",
            },
          });

          const org2Sent = yield* agencyOwner.campaigns.send({
            params: {
              campaignId: org2Campaign.id,
              organizationId: org2Setup.org.id,
            },
          });

          assert.strictEqual(org2Sent.status, "sending");
          yield* drainAllQueued;

          const org1TrxOk = yield* agencyOwner.transactional.send({
            headers: {},
            params: org1Setup.params,
            payload: {
              html: "<p>Org 1 trx buffer</p>",
              subject: "Org 1 trx buffer",
              to: ContactEmail.make(uniqueEmail()),
            },
          });

          assert.strictEqual(org1TrxOk.status, "queued");
          yield* drainAllQueued;

          yield* seedUsageRow({
            billingAccountId,
            organizationId: org1Setup.org.id,
            periodEnd,
            periodStart,
            sentCount: 1_100_000,
          });

          const org1TrxBlocked = yield* agencyOwner.transactional
            .send({
              headers: {},
              params: org1Setup.params,
              payload: {
                html: "<p>Org 1 trx over 110%</p>",
                subject: "Org 1 trx over 110%",
                to: ContactEmail.make(uniqueEmail()),
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(org1TrxBlocked._tag, "PlanVolumeLimitReached");

          if (org1TrxBlocked._tag === "PlanVolumeLimitReached") {
            assert.strictEqual(org1TrxBlocked.scope, "organization");
            assert.strictEqual(org1TrxBlocked.limit, 1_100_000);
          }

          yield* seedUsageRow({
            billingAccountId,
            organizationId: org1Setup.org.id,
            periodEnd,
            periodStart,
            sentCount: 500_000,
          });

          yield* seedUsageRow({
            billingAccountId,
            organizationId: org2Setup.org.id,
            periodEnd,
            periodStart,
            sentCount: 9_500_000,
          });

          const org1CombinedBlocked = yield* agencyOwner.campaigns
            .send({
              params: {
                campaignId: org1Campaign.id,
                organizationId: org1Setup.org.id,
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            org1CombinedBlocked._tag,
            "PlanVolumeLimitReached"
          );

          if (org1CombinedBlocked._tag === "PlanVolumeLimitReached") {
            assert.strictEqual(org1CombinedBlocked.scope, "account");
            assert.strictEqual(org1CombinedBlocked.allowance, 10_000_000);
            assert.strictEqual(org1CombinedBlocked.limit, 10_000_000);
          }

          const clientOwnerCombinedBlocked =
            yield* clientOnlyOwner.client.campaigns
              .send({
                params: {
                  campaignId: org1Campaign.id,
                  organizationId: org1Setup.org.id,
                },
              })
              .pipe(Effect.flip);

          assert.strictEqual(
            clientOwnerCombinedBlocked._tag,
            "PlanVolumeLimitReached"
          );

          if (clientOwnerCombinedBlocked._tag === "PlanVolumeLimitReached") {
            assert.strictEqual(clientOwnerCombinedBlocked.scope, "account");
            assert.isNull(clientOwnerCombinedBlocked.allowance);
            assert.isNull(clientOwnerCombinedBlocked.limit);
            assert.isNull(clientOwnerCombinedBlocked.sentCount);
          }

          const org1CombinedTrxOk = yield* agencyOwner.transactional.send({
            headers: {},
            params: org1Setup.params,
            payload: {
              html: "<p>Combined buffer ok</p>",
              subject: "Combined buffer ok",
              to: ContactEmail.make(uniqueEmail()),
            },
          });

          assert.strictEqual(org1CombinedTrxOk.status, "queued");
          yield* drainAllQueued;

          yield* seedUsageRow({
            billingAccountId,
            organizationId: org2Setup.org.id,
            periodEnd,
            periodStart,
            sentCount: 10_500_000,
          });

          const org1CombinedTrxBlocked = yield* agencyOwner.transactional
            .send({
              headers: {},
              params: org1Setup.params,
              payload: {
                html: "<p>Combined buffer blocked</p>",
                subject: "Combined buffer blocked",
                to: ContactEmail.make(uniqueEmail()),
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            org1CombinedTrxBlocked._tag,
            "PlanVolumeLimitReached"
          );

          if (org1CombinedTrxBlocked._tag === "PlanVolumeLimitReached") {
            assert.strictEqual(org1CombinedTrxBlocked.scope, "account");
            assert.strictEqual(org1CombinedTrxBlocked.limit, 11_000_000);
          }

          const apiKeyCombinedTrxBlocked = yield* org1ApiKeyClient.transactional
            .send({
              headers: {},
              params: org1Setup.params,
              payload: {
                html: "<p>API key combined buffer blocked</p>",
                subject: "API key combined buffer blocked",
                to: ContactEmail.make(uniqueEmail()),
              },
            })
            .pipe(Effect.flip);

          assert.strictEqual(
            apiKeyCombinedTrxBlocked._tag,
            "PlanVolumeLimitReached"
          );

          if (apiKeyCombinedTrxBlocked._tag === "PlanVolumeLimitReached") {
            assert.strictEqual(apiKeyCombinedTrxBlocked.scope, "account");
            assert.isNull(apiKeyCombinedTrxBlocked.allowance);
            assert.isNull(apiKeyCombinedTrxBlocked.limit);
            assert.isNull(apiKeyCombinedTrxBlocked.sentCount);
          }
        }).pipe(Effect.provide(TestClock.layer()))
    );
  }
);
