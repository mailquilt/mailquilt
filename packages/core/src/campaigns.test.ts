import { assert, describe, it } from "@effect/vitest";
import {
  Campaign,
  CampaignIdSchema,
  ContactIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  ProviderConnectionNotFound,
  SendingDomain,
  SendingDomainIdSchema,
  SmtpConnection,
} from "@repo/domain";
import type { CampaignStatus, MissedScheduleReason } from "@repo/domain";
import {
  DateTime,
  Duration,
  Effect,
  Fiber,
  Layer,
  Option,
  Redacted,
} from "effect";
import { Dns } from "effect/net";
import { TestClock } from "effect/testing";

import { AddressVerifier } from "./address-verifier.ts";
import { Automations } from "./automations.ts";
import { CampaignChanged } from "./campaign-changed.ts";
import {
  Campaigns,
  handleQueueMessage,
  resumeCampaign,
  scheduleCampaign,
  sendCampaign,
} from "./campaigns.ts";
import type { CampaignBatch, RecipientOutcome } from "./campaigns.ts";
import { Confirmations } from "./confirmations.ts";
import { ContactImports } from "./contact-imports.ts";
import { CurrentOrganization } from "./current-organization.ts";
import { DeliveryFeedback } from "./delivery-feedback.ts";
import { DeploymentMode } from "./deployment-mode.ts";
import { ImapClient } from "./imap-client.ts";
import { Integrations } from "./integrations.ts";
import { MailgunProvider } from "./mailgun-provider.ts";
import { Organizations } from "./organizations.ts";
import { PostmarkProvider } from "./postmark-provider.ts";
import { ProviderConnections } from "./provider-connections.ts";
import type { ProviderConnectionWithCredentials } from "./provider.ts";
import { PublicPagesUrl } from "./public-pages-url.ts";
import { PublicUrl } from "./public-url.ts";
import { Queue } from "./queue.ts";
import { consumeRateLimit, RateLimiter } from "./rate-limiter.ts";
import { Scheduler } from "./scheduler.ts";
import { txtRecord } from "./scripted-dns.ts";
import { SendCampaignBatch } from "./send-campaign-batch.ts";
import { SendGridProvider } from "./sendgrid-provider.ts";
import { SendingDomains } from "./sending-domains.ts";
import { SesProvider } from "./ses-provider.ts";
import { SignedTokens } from "./signed-tokens.ts";
import { SmtpBounceMailboxes } from "./smtp-bounce-mailboxes.ts";
import { SmtpProvider } from "./smtp-provider.ts";
import { StartScheduledCampaign } from "./start-scheduled-campaign.ts";
import { SystemMailer } from "./system-mailer.ts";
import { TransactionalMessages } from "./transactional-messages.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const CONTACT_1 = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");
const CONTACT_2 = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02r");

const CONN_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const CREATED_AT = DateTime.makeUnsafe("2026-11-27T10:00:00Z");

const unused = () => {
  throw new Error("Unexpected call in test");
};

const unusedEffect = Effect.die(new Error("Unexpected effect in test"));

const SENDING_DOMAIN_ID = SendingDomainIdSchema.make(
  "sdm_01h455vb4pex5vsknk084sn02q"
);

const READY_DKIM_KEY =
  "v=DKIM1; k=rsa; p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC";

const readySendingDomain = (domain: string) =>
  new SendingDomain({
    check: null,
    createdAt: CREATED_AT,
    dkimSelectors: ["s1"],
    domain,
    id: SENDING_DOMAIN_ID,
    returnPath: null,
  });

const readyDnsFor = (domain: string) =>
  Layer.succeed(
    Dns.Dns,
    Dns.make({
      lookup: unused,
      resolve: (hostname, recordType) => {
        if (recordType === "TXT" && hostname === `s1._domainkey.${domain}`) {
          return Effect.succeed([txtRecord(READY_DKIM_KEY)]);
        }

        if (recordType === "TXT" && hostname === `_dmarc.${domain}`) {
          return Effect.succeed([txtRecord("v=DMARC1; p=reject")]);
        }

        return Effect.succeed([]);
      },
    })
  );

const makeCampaign = (
  status: CampaignStatus,
  overrides?: {
    readonly fromEmail?: string;
    readonly schedule?: Campaign["schedule"];
  }
) =>
  new Campaign({
    createdAt: CREATED_AT,
    excludedListIds: [],
    excludedSegmentIds: [],
    from: { email: overrides?.fromEmail ?? "news@acme.example", name: "Acme" },
    html: "<p>Hello</p>",
    id: CAMPAIGN_ID,
    listIds: [LIST_ID],
    pauseDetail: null,
    pauseReason: null,
    providerConnectionId: CONN_ID,
    recipients: { failed: 0, sent: 0, total: 2 },
    replyTo: null,
    sampleEvaluateAt: null,
    sampleEvaluatedAt: null,
    sampleFirst: false,
    sampleSize: null,
    schedule: overrides?.schedule ?? null,
    segmentIds: [],
    sendingStartedAt: CREATED_AT,
    sentAt: null,
    status,
    subject: "Hello",
    trackClicks: false,
    trackOpens: false,
  });

const makeBatch = () =>
  ({
    from: { email: "news@acme.example", name: "Acme" },
    html: "<p>Hello</p>",
    organizationName: "Acme",
    postalAddress: "123 Main St",
    providerConnectionId: CONN_ID,
    recipients: [
      { contactId: CONTACT_1, email: "ada@example.com", fields: {} },
      { contactId: CONTACT_2, email: "grace@example.com", fields: {} },
    ],
    replyTo: null,
    subject: "Hello",
    trackClicks: false,
    trackingDomain: null,
    trackingDomainVerifiedAt: null,
    trackOpens: false,
  }) satisfies CampaignBatch;

const smtpOpened = (password: string) =>
  ({
    connection: new SmtpConnection({
      bounceMailbox: null,
      createdAt: CREATED_AT,
      defaultForCampaigns: true,
      defaultForTransactional: true,
      emailsPerMinute: 60,
      from: { email: "news@acme.example", name: "Acme" },
      id: CONN_ID,
      name: "SMTP",
      provider: "smtp",
      signsIn: true,
      smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
      webhookConfigured: false,
    }),
    credentials: Option.some({
      password: Redacted.make(password),
      username: Redacted.make("smtp-user"),
    }),
    provider: "smtp",
  }) satisfies ProviderConnectionWithCredentials;

const BATCH_MESSAGE = new SendCampaignBatch({
  batch: 0,
  campaignId: CAMPAIGN_ID,
  organizationId: ORG_ID,
});

const organizationsLayer = Layer.succeed(Organizations, {
  addressCheckSettings: unusedEffect,
  create: unused,
  current: unusedEffect,
  isSuspended: Effect.succeed(false),
  isVerifiedTrackingDomainAllowed: () => Effect.succeed(false),
  listAll: unusedEffect,
  listFor: unused,
  ownerAlertTargetsForUser: unused,
  ownerEmails: unusedEffect,
  remove: unusedEffect,
  roleOf: unused,
  saveTrackingDomainCheck: unused,
  suspend: unused,
  trackingDomain: Effect.succeed(
    Option.some({ domain: null, verifiedAt: null })
  ),
  unsuspend: unused,
  updateAddressCheckSettings: unused,
  updateName: unused,
  updateOnboardingGoal: unused,
  updatePostalAddress: unused,
  updateTrackingDomain: unused,
});

const commonBatchLayers = Layer.mergeAll(
  organizationsLayer,
  Layer.succeed(DeploymentMode, { hosted: false }),
  Layer.succeed(PublicPagesUrl, {
    origin: "https://pages.acme.example",
    separateDomain: false,
  }),
  Layer.succeed(PublicUrl, { origin: "https://app.acme.example" }),
  Layer.succeed(Queue, { enqueue: unused }),
  Layer.succeed(Scheduler, { schedule: unused }),
  Layer.succeed(SystemMailer, { send: unused }),
  Layer.succeed(SendingDomains, {
    create: unused,
    find: unused,
    get: unused,
    list: unused,
    remove: unused,
    saveCheck: unused,
    update: unused,
  }),
  Layer.succeed(
    Dns.Dns,
    Dns.make({
      lookup: unused,
      resolve: unused,
    })
  ),
  Layer.succeed(SignedTokens, {
    sign: () => Effect.succeed("signed-token"),
    signCompact: () => Effect.succeed("1-compact-tag"),
    verify: unused,
    verifyCompact: unused,
  }),
  Layer.succeed(DeliveryFeedback, {
    claimMessage: unused,
    pruneExpiredMessages: unused,
    record: unused,
    recordBatch: unused,
    recordUnsubscribe: unused,
    releaseMessage: unused,
  }),
  Layer.succeed(ImapClient, {
    fetchNew: unused,
    inspect: unused,
  }),
  Layer.succeed(SmtpBounceMailboxes, {
    listDueForPolling: () => Effect.succeed([]),
    loadWithCredentials: unused,
    recordPollFailure: unused,
    recordPollSuccess: unused,
    remove: unused,
    upsert: unused,
  }),
  Layer.succeed(Confirmations, {
    confirm: unused,
    confirmationOf: unused,
    pendingFor: unused,
    recordDelivery: unused,
    recordSyncBounce: unused,
  }),
  Layer.succeed(ContactImports, {
    createFromStream: unused,
    discard: unused,
    estimateVerification: unused,
    get: unused,
    markFailed: unused,
    page: unused,
    processNextBatch: unused,
    pruneAbandonedPendingMapping: unused,
    skippedRows: unused,
    start: unused,
  }),
  Layer.succeed(Integrations, {
    connectAddressVerification: unused,
    disconnectAddressVerification: unusedEffect,
    findVerificationTarget: unused,
    getAddressVerification: unusedEffect,
    loadVerificationStates: unused,
    recordVerificationResult: unused,
    updateAddressVerification: unused,
    withAddressVerificationCredentials: unusedEffect,
  }),
  Layer.succeed(AddressVerifier, {
    validateCredentials: unused,
    verify: unused,
  }),
  Layer.succeed(Automations, {
    advancePastExecutedStep: unused,
    archive: unused,
    claimSendStep: unused,
    completeExitStep: unused,
    completeStepAndAdvance: unused,
    completeWaitStep: unused,
    create: unused,
    enrollMatching: unused,
    enterWaitStep: unused,
    evaluateBranchCondition: unused,
    executeTagStep: unused,
    executeUpdateFieldStep: unused,
    get: unused,
    getRunSteps: unused,
    getStepCounts: unused,
    list: unused,
    listRuns: unused,
    loadRun: unused,
    pause: unused,
    publish: unused,
    recordSendStepFailed: unused,
    recordSendStepSent: unused,
    releaseSendStepClaim: unused,
    remove: unused,
    resume: unused,
    simulate: unused,
    update: unused,
  }),
  Layer.succeed(TransactionalMessages, {
    claim: unused,
    createAndEnqueue: unused,
    findBlockingSuppression: unused,
    findByIdempotencyKey: unused,
    get: unused,
    loadForDelivery: unused,
    page: unused,
    pruneExpiredIdempotencyKeys: unused,
    putBack: unused,
    recordFailed: unused,
    recordSent: unused,
  })
);

describe("campaign sending and resume reliability", () => {
  it.effect(
    "returns immediately on idempotent resume when Campaign is already sending without DNS lookups",
    () =>
      Effect.gen(function* idempotentResume() {
        let dnsLookups = 0;
        let resumeCalls = 0;

        const sending = makeCampaign("sending");

        const result = yield* resumeCampaign(CAMPAIGN_ID).pipe(
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(CurrentOrganization, { id: ORG_ID }),
              Layer.succeed(Campaigns, {
                cancel: unused,
                cancelSchedule: unused,
                claim: unused,
                countRecipients: unused,
                create: unused,
                delete: unused,
                deliveryIssues: unused,
                duplicate: unused,
                evaluateSample: unused,
                get: () => Effect.succeed(sending),
                missSchedule: unused,
                overview: unused,
                page: unused,
                pause: unused,
                putBack: unused,
                queuedBatch: unused,
                recordOutcome: unused,
                report: unused,
                resume: () => {
                  resumeCalls += 1;

                  return Effect.succeed(sending);
                },
                schedule: unused,
                settleBatch: unused,
                startSending: unused,
                update: unused,
              }),
              Layer.succeed(Queue, { enqueue: unused }),
              organizationsLayer,
              Layer.succeed(DeploymentMode, { hosted: false }),
              Layer.succeed(SendingDomains, {
                create: unused,
                find: unused,
                get: unused,
                list: unused,
                remove: unused,
                saveCheck: unused,
                update: unused,
              }),
              Layer.succeed(
                Dns.Dns,
                Dns.make({
                  lookup: () => {
                    dnsLookups += 1;

                    return Effect.die("DNS should not be called");
                  },
                  resolve: (hostname, recordType) => {
                    dnsLookups += 1;

                    return Effect.fail(
                      new Dns.DnsError({
                        hostname,
                        method: "resolve",
                        reason: "Timeout",
                        recordType,
                      })
                    );
                  },
                })
              )
            )
          )
        );

        assert.strictEqual(result.status, "sending");
        assert.strictEqual(dnsLookups, 0);
        assert.strictEqual(resumeCalls, 0);
      })
  );

  it.effect(
    "skips credentials, rate lookups, and send slots when a batch arrives for a paused or cancelled Campaign",
    () =>
      Effect.gen(function* skipsNonSendingBatch() {
        for (const status of ["paused", "cancelled"] as const) {
          let queuedBatchCalls = 0;
          let credentialLoads = 0;
          let slotTakes = 0;
          let settleCalls = 0;

          yield* handleQueueMessage(BATCH_MESSAGE, 1).pipe(
            Effect.provide(
              Layer.mergeAll(
                commonBatchLayers,
                Layer.succeed(Campaigns, {
                  cancel: unused,
                  cancelSchedule: unused,
                  claim: unused,
                  countRecipients: unused,
                  create: unused,
                  delete: unused,
                  deliveryIssues: unused,
                  duplicate: unused,
                  evaluateSample: unused,
                  get: () => Effect.succeed(makeCampaign(status)),
                  missSchedule: unused,
                  overview: unused,
                  page: unused,
                  pause: unused,
                  putBack: unused,
                  queuedBatch: () => {
                    queuedBatchCalls += 1;

                    return Effect.succeed(Option.some(makeBatch()));
                  },
                  recordOutcome: unused,
                  report: unused,
                  resume: unused,
                  schedule: unused,
                  settleBatch: () => {
                    settleCalls += 1;

                    return Effect.succeed({ unsettled: false });
                  },
                  startSending: unused,
                  update: unused,
                }),
                Layer.succeed(ProviderConnections, {
                  all: unusedEffect,
                  create: unused,
                  defaultForTransactional: unusedEffect,
                  existsSesConnection: unused,
                  get: unused,
                  makeCampaignDefault: unused,
                  makeTransactionalDefault: unused,
                  markSesSnsConfirmed: unused,
                  remove: unused,
                  removeSmtpWebhookSecret: unused,
                  saveSmtpWebhookSecret: unused,
                  takeSendSlot: () => {
                    slotTakes += 1;

                    return Effect.succeed(Option.none());
                  },
                  update: unused,
                  updateMailgunWebhookConfig: unused,
                  updatePostmarkWebhookConfig: unused,
                  updateSendGridWebhookConfig: unused,
                  withCredentials: () => {
                    credentialLoads += 1;

                    return Effect.fail(new ProviderConnectionNotFound());
                  },
                  withSmtpWebhookSecret: unused,
                }),
                Layer.succeed(SmtpProvider, { send: unused, verify: unused }),
                Layer.succeed(SesProvider, {
                  createDomainIdentity: unused,
                  inspect: unused,
                  maxSendRate: unused,
                  send: unused,
                }),
                Layer.succeed(MailgunProvider, {
                  configureWebhooks: unused,
                  inspect: unused,
                  send: unused,
                  verifyWebhook: unused,
                }),
                Layer.succeed(PostmarkProvider, {
                  configureWebhooks: unused,
                  createBroadcastStream: unused,
                  inspect: unused,
                  send: unused,
                  verifyWebhook: unused,
                }),
                Layer.succeed(SendGridProvider, {
                  configureWebhooks: unused,
                  inspect: unused,
                  send: unused,
                  verifyWebhook: unused,
                })
              )
            )
          );

          assert.strictEqual(queuedBatchCalls, 0);
          assert.strictEqual(credentialLoads, 0);
          assert.strictEqual(slotTakes, 0);
          assert.strictEqual(settleCalls, status === "paused" ? 1 : 0);
        }
      })
  );

  it.effect(
    "fails remaining recipients cleanly when the Provider Connection is deleted during waitForSendSlot",
    () =>
      Effect.gen(function* deletedMidBatch() {
        let deleted = false;
        let slotCalls = 0;
        const sentPasswords: string[] = [];
        const outcomes: RecipientOutcome[] = [];

        const fiber = yield* handleQueueMessage(BATCH_MESSAGE, 1).pipe(
          Effect.provide(
            Layer.mergeAll(
              commonBatchLayers,
              Layer.succeed(Campaigns, {
                cancel: unused,
                cancelSchedule: unused,
                claim: () => Effect.succeed("consents" as const),
                countRecipients: unused,
                create: unused,
                delete: unused,
                deliveryIssues: unused,
                duplicate: unused,
                evaluateSample: unused,
                get: () => Effect.succeed(makeCampaign("sending")),
                missSchedule: unused,
                overview: unused,
                page: unused,
                pause: unused,
                putBack: unused,
                queuedBatch: () => Effect.succeed(Option.some(makeBatch())),
                recordOutcome: (_id, outcome) =>
                  Effect.sync(() => {
                    outcomes.push(outcome);

                    return Option.none();
                  }),
                report: unused,
                resume: unused,
                schedule: unused,
                settleBatch: () => Effect.succeed({ unsettled: false }),
                startSending: unused,
                update: unused,
              }),
              Layer.succeed(ProviderConnections, {
                all: unusedEffect,
                create: unused,
                defaultForTransactional: unusedEffect,
                existsSesConnection: unused,
                get: unused,
                makeCampaignDefault: unused,
                makeTransactionalDefault: unused,
                markSesSnsConfirmed: unused,
                remove: unused,
                removeSmtpWebhookSecret: unused,
                saveSmtpWebhookSecret: unused,
                takeSendSlot: (_id, _interval, now) => {
                  slotCalls += 1;

                  if (slotCalls === 1) {
                    return Effect.succeed(Option.some(now));
                  }

                  deleted = true;

                  return Effect.succeed(
                    Option.some(DateTime.add(now, { seconds: 5 }))
                  );
                },
                update: unused,
                updateMailgunWebhookConfig: unused,
                updatePostmarkWebhookConfig: unused,
                updateSendGridWebhookConfig: unused,
                withCredentials: () =>
                  deleted
                    ? Effect.fail(new ProviderConnectionNotFound())
                    : Effect.succeed(smtpOpened("initial-secret")),
                withSmtpWebhookSecret: unused,
              }),
              Layer.succeed(SmtpProvider, {
                send: (settings) =>
                  Effect.sync(() => {
                    const pass = settings.credentials.pipe(
                      Option.map(({ password }) => Redacted.value(password)),
                      Option.getOrElse(() => "")
                    );

                    sentPasswords.push(pass);

                    return { messageId: "msg-1" };
                  }),
                verify: unused,
              }),
              Layer.succeed(SesProvider, {
                createDomainIdentity: unused,
                inspect: unused,
                maxSendRate: unused,
                send: unused,
              }),
              Layer.succeed(MailgunProvider, {
                configureWebhooks: unused,
                inspect: unused,
                send: unused,
                verifyWebhook: unused,
              }),
              Layer.succeed(PostmarkProvider, {
                configureWebhooks: unused,
                createBroadcastStream: unused,
                inspect: unused,
                send: unused,
                verifyWebhook: unused,
              }),
              Layer.succeed(SendGridProvider, {
                configureWebhooks: unused,
                inspect: unused,
                send: unused,
                verifyWebhook: unused,
              })
            )
          ),
          Effect.forkChild
        );

        yield* TestClock.adjust("6 seconds");
        yield* Fiber.join(fiber);

        assert.deepStrictEqual(sentPasswords, ["initial-secret"]);
        assert.lengthOf(outcomes, 2);
        assert.isTrue("sent" in (outcomes[0] ?? {}));
        assert.isTrue("failed" in (outcomes[1] ?? {}));

        if (outcomes[1] !== undefined && "failed" in outcomes[1]) {
          assert.include(outcomes[1].failed.detail, "was deleted");
        }
      })
  );

  it.effect(
    "uses rotated credentials reloaded after sleeping in waitForSendSlot",
    () =>
      Effect.gen(function* rotatedMidBatch() {
        let currentPassword = "secret-v1";
        let slotCalls = 0;
        const sentPasswords: string[] = [];

        const fiber = yield* handleQueueMessage(BATCH_MESSAGE, 1).pipe(
          Effect.provide(
            Layer.mergeAll(
              commonBatchLayers,
              Layer.succeed(Campaigns, {
                cancel: unused,
                cancelSchedule: unused,
                claim: () => Effect.succeed("consents" as const),
                countRecipients: unused,
                create: unused,
                delete: unused,
                deliveryIssues: unused,
                duplicate: unused,
                evaluateSample: unused,
                get: () => Effect.succeed(makeCampaign("sending")),
                missSchedule: unused,
                overview: unused,
                page: unused,
                pause: unused,
                putBack: unused,
                queuedBatch: () => Effect.succeed(Option.some(makeBatch())),
                recordOutcome: () => Effect.succeed(Option.none()),
                report: unused,
                resume: unused,
                schedule: unused,
                settleBatch: () => Effect.succeed({ unsettled: false }),
                startSending: unused,
                update: unused,
              }),
              Layer.succeed(ProviderConnections, {
                all: unusedEffect,
                create: unused,
                defaultForTransactional: unusedEffect,
                existsSesConnection: unused,
                get: unused,
                makeCampaignDefault: unused,
                makeTransactionalDefault: unused,
                markSesSnsConfirmed: unused,
                remove: unused,
                removeSmtpWebhookSecret: unused,
                saveSmtpWebhookSecret: unused,
                takeSendSlot: (_id, _interval, now) => {
                  slotCalls += 1;

                  if (slotCalls === 1) {
                    return Effect.succeed(Option.some(now));
                  }

                  currentPassword = "secret-v2";

                  return Effect.succeed(
                    Option.some(DateTime.add(now, { seconds: 5 }))
                  );
                },
                update: unused,
                updateMailgunWebhookConfig: unused,
                updatePostmarkWebhookConfig: unused,
                updateSendGridWebhookConfig: unused,
                withCredentials: () =>
                  Effect.succeed(smtpOpened(currentPassword)),
                withSmtpWebhookSecret: unused,
              }),
              Layer.succeed(SmtpProvider, {
                send: (settings) =>
                  Effect.sync(() => {
                    const pass = settings.credentials.pipe(
                      Option.map(({ password }) => Redacted.value(password)),
                      Option.getOrElse(() => "")
                    );

                    sentPasswords.push(pass);

                    return { messageId: "msg-1" };
                  }),
                verify: unused,
              }),
              Layer.succeed(SesProvider, {
                createDomainIdentity: unused,
                inspect: unused,
                maxSendRate: unused,
                send: unused,
              }),
              Layer.succeed(MailgunProvider, {
                configureWebhooks: unused,
                inspect: unused,
                send: unused,
                verifyWebhook: unused,
              }),
              Layer.succeed(PostmarkProvider, {
                configureWebhooks: unused,
                createBroadcastStream: unused,
                inspect: unused,
                send: unused,
                verifyWebhook: unused,
              }),
              Layer.succeed(SendGridProvider, {
                configureWebhooks: unused,
                inspect: unused,
                send: unused,
                verifyWebhook: unused,
              })
            )
          ),
          Effect.forkChild
        );

        yield* TestClock.adjust("6 seconds");
        yield* Fiber.join(fiber);

        assert.deepStrictEqual(sentPasswords, ["secret-v1", "secret-v2"]);
      })
  );

  it.effect(
    "skips reloading credentials in waitForSendSlot when the slot sleep is under 5 seconds",
    () =>
      Effect.gen(function* skipsReloadOnShortSleep() {
        let credentialLoads = 0;
        let slotCalls = 0;
        const sentPasswords: string[] = [];

        const fiber = yield* handleQueueMessage(BATCH_MESSAGE, 1).pipe(
          Effect.provide(
            Layer.mergeAll(
              commonBatchLayers,
              Layer.succeed(Campaigns, {
                cancel: unused,
                cancelSchedule: unused,
                claim: () => Effect.succeed("consents" as const),
                countRecipients: unused,
                create: unused,
                delete: unused,
                deliveryIssues: unused,
                duplicate: unused,
                evaluateSample: unused,
                get: () => Effect.succeed(makeCampaign("sending")),
                missSchedule: unused,
                overview: unused,
                page: unused,
                pause: unused,
                putBack: unused,
                queuedBatch: () => Effect.succeed(Option.some(makeBatch())),
                recordOutcome: () => Effect.succeed(Option.none()),
                report: unused,
                resume: unused,
                schedule: unused,
                settleBatch: () => Effect.succeed({ unsettled: false }),
                startSending: unused,
                update: unused,
              }),
              Layer.succeed(ProviderConnections, {
                all: unusedEffect,
                create: unused,
                defaultForTransactional: unusedEffect,
                existsSesConnection: unused,
                get: unused,
                makeCampaignDefault: unused,
                makeTransactionalDefault: unused,
                markSesSnsConfirmed: unused,
                remove: unused,
                removeSmtpWebhookSecret: unused,
                saveSmtpWebhookSecret: unused,
                takeSendSlot: (_id, _interval, now) => {
                  slotCalls += 1;

                  return Effect.succeed(
                    Option.some(
                      slotCalls === 1 ? now : DateTime.add(now, { seconds: 2 })
                    )
                  );
                },
                update: unused,
                updateMailgunWebhookConfig: unused,
                updatePostmarkWebhookConfig: unused,
                updateSendGridWebhookConfig: unused,
                withCredentials: () =>
                  Effect.sync(() => {
                    credentialLoads += 1;

                    return smtpOpened("secret-v1");
                  }),
                withSmtpWebhookSecret: unused,
              }),
              Layer.succeed(SmtpProvider, {
                send: (settings) =>
                  Effect.sync(() => {
                    const pass = settings.credentials.pipe(
                      Option.map(({ password }) => Redacted.value(password)),
                      Option.getOrElse(() => "")
                    );

                    sentPasswords.push(pass);

                    return { messageId: "msg-1" };
                  }),
                verify: unused,
              }),
              Layer.succeed(SesProvider, {
                createDomainIdentity: unused,
                inspect: unused,
                maxSendRate: unused,
                send: unused,
              }),
              Layer.succeed(MailgunProvider, {
                configureWebhooks: unused,
                inspect: unused,
                send: unused,
                verifyWebhook: unused,
              }),
              Layer.succeed(PostmarkProvider, {
                configureWebhooks: unused,
                createBroadcastStream: unused,
                inspect: unused,
                send: unused,
                verifyWebhook: unused,
              }),
              Layer.succeed(SendGridProvider, {
                configureWebhooks: unused,
                inspect: unused,
                send: unused,
                verifyWebhook: unused,
              })
            )
          ),
          Effect.forkChild
        );

        yield* TestClock.adjust("3 seconds");
        yield* Fiber.join(fiber);

        assert.strictEqual(credentialLoads, 1);
        assert.deepStrictEqual(sentPasswords, ["secret-v1", "secret-v1"]);
      })
  );

  it.effect("clamps rate-limit retryAfterSeconds to at least 1 second", () =>
    Effect.gen(function* clampsZeroRetryAfter() {
      const zeroLimiter = Layer.succeed(RateLimiter, {
        consume: () =>
          Effect.succeed({
            allowed: false as const,
            limit: 10,
            remaining: 0 as const,
            resetSeconds: 0,
            retryAfter: Duration.zero,
          }),
      });

      const error = yield* consumeRateLimit("test-email:user:u1", {
        max: 10,
        window: Duration.minutes(10),
      }).pipe(Effect.provide(zeroLimiter), Effect.flip);

      assert.strictEqual(error._tag, "RateLimited");
      assert.strictEqual(error.retryAfterSeconds, 1);
    })
  );

  it.effect(
    "returns CampaignNotDraft after bounded retries when concurrent edits keep racing sendCampaign and scheduleCampaign",
    () =>
      Effect.gen(function* boundedCasExhaustion() {
        let sendAttempts = 0;
        let scheduleAttempts = 0;
        let enqueued = 0;
        let scheduled = 0;

        const domain = readySendingDomain("acme.example");

        const sharedLayers = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          organizationsLayer,
          Layer.succeed(DeploymentMode, { hosted: false }),
          readyDnsFor("acme.example"),
          Layer.succeed(SendingDomains, {
            create: unused,
            find: (host) =>
              Effect.succeed(
                host === "acme.example" ? Option.some(domain) : Option.none()
              ),
            get: unused,
            list: unused,
            remove: unused,
            saveCheck: () => Effect.succeed(domain),
            update: unused,
          }),
          Layer.succeed(Queue, {
            enqueue: () =>
              Effect.sync(() => {
                enqueued += 1;
              }),
          }),
          Layer.succeed(Scheduler, {
            schedule: () =>
              Effect.sync(() => {
                scheduled += 1;
              }),
          }),
          Layer.succeed(Campaigns, {
            cancel: unused,
            cancelSchedule: unused,
            claim: unused,
            countRecipients: unused,
            create: unused,
            delete: unused,
            deliveryIssues: unused,
            duplicate: unused,
            evaluateSample: unused,
            get: () => Effect.succeed(makeCampaign("draft")),
            missSchedule: unused,
            overview: unused,
            page: unused,
            pause: unused,
            putBack: unused,
            queuedBatch: unused,
            recordOutcome: unused,
            report: unused,
            resume: unused,
            schedule: () => {
              scheduleAttempts += 1;

              return Effect.fail(new CampaignChanged());
            },
            settleBatch: unused,
            startSending: () => {
              sendAttempts += 1;

              return Effect.fail(new CampaignChanged());
            },
            update: unused,
          })
        );

        const sendError = yield* sendCampaign(CAMPAIGN_ID).pipe(
          Effect.provide(sharedLayers),
          Effect.flip
        );

        const scheduleError = yield* scheduleCampaign(CAMPAIGN_ID, {
          localDateTime: "2099-12-01T09:00",
          timeZone: "UTC",
        }).pipe(Effect.provide(sharedLayers), Effect.flip);

        assert.strictEqual(sendError._tag, "CampaignNotDraft");
        assert.strictEqual(scheduleError._tag, "CampaignNotDraft");
        assert.strictEqual(sendAttempts, 3);
        assert.strictEqual(scheduleAttempts, 3);
        assert.strictEqual(enqueued, 0);
        assert.strictEqual(scheduled, 0);
      })
  );

  it.effect(
    "re-checks a scheduled Campaign and records a missed schedule when its From address changes before startSending commits",
    () =>
      Effect.gen(function* scheduledStartCasRecheck() {
        const scheduledAt = DateTime.makeUnsafe("2099-12-01T09:00:00Z");
        let currentFrom = "news@acme.example";
        const missedReasons: MissedScheduleReason[] = [];
        const domain = readySendingDomain("acme.example");

        yield* handleQueueMessage(
          new StartScheduledCampaign({
            at: scheduledAt,
            campaignId: CAMPAIGN_ID,
            organizationId: ORG_ID,
          }),
          1
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              commonBatchLayers,
              readyDnsFor("acme.example"),
              Layer.succeed(SendingDomains, {
                create: unused,
                find: (host) =>
                  Effect.succeed(
                    host === "acme.example"
                      ? Option.some(domain)
                      : Option.none()
                  ),
                get: unused,
                list: unused,
                remove: unused,
                saveCheck: () => Effect.succeed(domain),
                update: unused,
              }),
              Layer.succeed(ProviderConnections, {
                all: unusedEffect,
                create: unused,
                defaultForTransactional: unusedEffect,
                existsSesConnection: unused,
                get: unused,
                makeCampaignDefault: unused,
                makeTransactionalDefault: unused,
                markSesSnsConfirmed: unused,
                remove: unused,
                removeSmtpWebhookSecret: unused,
                saveSmtpWebhookSecret: unused,
                takeSendSlot: unused,
                update: unused,
                updateMailgunWebhookConfig: unused,
                updatePostmarkWebhookConfig: unused,
                updateSendGridWebhookConfig: unused,
                withCredentials: unused,
                withSmtpWebhookSecret: unused,
              }),
              Layer.succeed(SmtpProvider, { send: unused, verify: unused }),
              Layer.succeed(SesProvider, {
                createDomainIdentity: unused,
                inspect: unused,
                maxSendRate: unused,
                send: unused,
              }),
              Layer.succeed(MailgunProvider, {
                configureWebhooks: unused,
                inspect: unused,
                send: unused,
                verifyWebhook: unused,
              }),
              Layer.succeed(PostmarkProvider, {
                configureWebhooks: unused,
                createBroadcastStream: unused,
                inspect: unused,
                send: unused,
                verifyWebhook: unused,
              }),
              Layer.succeed(SendGridProvider, {
                configureWebhooks: unused,
                inspect: unused,
                send: unused,
                verifyWebhook: unused,
              }),
              Layer.succeed(Campaigns, {
                cancel: unused,
                cancelSchedule: unused,
                claim: unused,
                countRecipients: unused,
                create: unused,
                delete: unused,
                deliveryIssues: unused,
                duplicate: unused,
                evaluateSample: unused,
                get: () =>
                  Effect.succeed(
                    makeCampaign("scheduled", {
                      fromEmail: currentFrom,
                      schedule: {
                        at: scheduledAt,
                        missed: null,
                        timeZone: "UTC",
                      },
                    })
                  ),
                missSchedule: (_id, _at, reason) =>
                  Effect.sync(() => {
                    missedReasons.push(reason);
                  }),
                overview: unused,
                page: unused,
                pause: unused,
                putBack: unused,
                queuedBatch: unused,
                recordOutcome: unused,
                report: unused,
                resume: unused,
                schedule: unused,
                settleBatch: unused,
                startSending: (_id, _batchSize, checked) => {
                  if (checked.fromEmail === "news@acme.example") {
                    currentFrom = "news@unverified.example";

                    return Effect.fail(new CampaignChanged());
                  }

                  return Effect.die("Should not start unchecked domain");
                },
                update: unused,
              })
            )
          )
        );

        assert.deepStrictEqual(missedReasons, ["no-sending-domain"]);
      })
  );
});
