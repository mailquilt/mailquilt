import { assert, describe, it } from "@effect/vitest";
import {
  AutomationRunIdSchema,
  AutomationVersionIdSchema,
  Campaign,
  CampaignIdSchema,
  ContactIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  PlanVolumeLimitReached,
  PostmarkConnection,
  ProviderConnectionIdSchema,
  ProviderConnectionNotFound,
  renderMergeTagsHtml,
  renderMergeTagsSubject,
  SendFailed,
  SendingDomain,
  SendingDomainIdSchema,
  SesConnection,
  SmtpConnection,
  StepIdSchema,
  withFooterHtml,
  withFooterText,
} from "@repo/domain";
import type { CampaignStatus, MissedScheduleReason } from "@repo/domain";
import {
  DateTime,
  Deferred,
  Duration,
  Effect,
  Fiber,
  Layer,
  Option,
  Redacted,
} from "effect";
import { Dns } from "effect/net";
import { TestClock } from "effect/testing";

import { AddressVerifier } from "../address-checks/address-verifier.ts";
import { Integrations } from "../address-checks/integrations.ts";
import { Automations } from "../automations/automations.ts";
import { BillingAccounts } from "../billing/billing.ts";
import { ContactImports } from "../contacts/contact-imports.ts";
import { DeliveryFeedback } from "../delivery/delivery-feedback.ts";
import {
  injectOpenPixel,
  openTrackingUrl,
  rewriteLinksForTracking,
} from "../delivery/tracking.ts";
import {
  DeploymentMode,
  PublicPagesUrl,
  PublicUrl,
} from "../instance/instance-config.ts";
import { SystemMailer } from "../instance/system-mailer.ts";
import { Confirmations } from "../lists/confirmations.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import { MailgunProvider } from "../providers/mailgun/mailgun-provider.ts";
import { PostmarkProvider } from "../providers/postmark/postmark-provider.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import type { ProviderConnectionWithCredentials } from "../providers/provider.ts";
import { SendDeferred } from "../providers/send-errors.ts";
import { SendGridProvider } from "../providers/sendgrid/sendgrid-provider.ts";
import { SesProvider } from "../providers/ses/ses-provider.ts";
import { ImapClient } from "../providers/smtp/imap-client.ts";
import { SmtpBounceMailboxes } from "../providers/smtp/smtp-bounce-mailboxes.ts";
import { SmtpProvider } from "../providers/smtp/smtp-provider.ts";
import { Queue } from "../queue/queue.ts";
import { Scheduler } from "../queue/scheduler.ts";
import { consumeRateLimit, RateLimiter } from "../security/rate-limiter.ts";
import { SignedTokens } from "../security/signed-tokens.ts";
import { txtRecord } from "../sending-domains/scripted-dns.ts";
import { SendingDomains } from "../sending-domains/sending-domains.ts";
import { plainTextOf } from "../shared/plain-text.ts";
import { TransactionalMessages } from "../transactional/transactional-messages.ts";
import { CampaignChanged } from "./campaign-errors.ts";
import {
  EvaluateCampaignSample,
  SendCampaignBatch,
  StartScheduledCampaign,
} from "./campaign-jobs.ts";
import {
  compileAutomationStepTemplate,
  compileCampaignTemplate,
  renderCompiledAutomationEmail,
  renderCompiledCampaignEmail,
} from "./campaign-render.ts";
import {
  CAMPAIGN_DISPATCH_WINDOW_SIZE,
  CAMPAIGN_SCALE_DISPATCH_WINDOW_SIZE,
  campaignDispatchWindowSizeFor,
  Campaigns,
  handleQueueMessage,
  resumeCampaign,
  scheduleCampaign,
  sendCampaign,
} from "./campaigns.ts";
import type { CampaignBatch, RecipientOutcome } from "./campaigns.ts";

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

const makeBatch = (status: CampaignStatus = "sending") =>
  ({
    from: { email: "news@acme.example", name: "Acme" },
    html: "<p>Hello</p>",
    organizationName: "Acme",
    postalAddress: "123 Main St",
    providerConnectionId: CONN_ID,
    recipients:
      status === "sending"
        ? [
            { contactId: CONTACT_1, email: "ada@example.com", fields: {} },
            { contactId: CONTACT_2, email: "grace@example.com", fields: {} },
          ]
        : [],
    replyTo: null,
    status,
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
  sidebarCounts: unusedEffect,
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
    claimDelivery: unused,
    confirm: unused,
    confirmationOf: unused,
    pendingFor: unused,
    recordDelivery: unused,
    recordSyncBounce: unused,
    releaseClaim: unused,
  }),
  Layer.succeed(ContactImports, {
    countActive: unused,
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
    preflightSendStep: unused,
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
                claimBatch: unused,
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
                prepareSnapshotChunk: unused,
                pruneExpiredRecipients: unused,
                putBack: unused,
                putBackBatch: unused,
                queuedBatch: unused,
                recordOutcome: unused,
                recordOutcomesBatch: unused,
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
              Layer.succeed(Scheduler, { schedule: unused }),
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
          let getCalls = 0;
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
                  claimBatch: unused,
                  countRecipients: unused,
                  create: unused,
                  delete: unused,
                  deliveryIssues: unused,
                  duplicate: unused,
                  evaluateSample: unused,
                  get: () => {
                    getCalls += 1;

                    return Effect.succeed(makeCampaign(status));
                  },
                  missSchedule: unused,
                  overview: unused,
                  page: unused,
                  pause: unused,
                  prepareSnapshotChunk: unused,
                  pruneExpiredRecipients: unused,
                  putBack: unused,
                  putBackBatch: unused,
                  queuedBatch: () => {
                    queuedBatchCalls += 1;

                    return Effect.succeed(Option.some(makeBatch(status)));
                  },
                  recordOutcome: unused,
                  recordOutcomesBatch: unused,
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
                  takeSendSlots: () => {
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

          assert.strictEqual(getCalls, 0);
          assert.strictEqual(queuedBatchCalls, 1);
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
                claimBatch: (_id, contactIds) =>
                  Effect.succeed(
                    new Map(
                      contactIds.map(
                        (contactId) => [contactId, "consents" as const] as const
                      )
                    )
                  ),
                countRecipients: unused,
                create: unused,
                delete: unused,
                deliveryIssues: unused,
                duplicate: unused,
                evaluateSample: unused,
                get: unused,
                missSchedule: unused,
                overview: unused,
                page: unused,
                pause: unused,
                prepareSnapshotChunk: unused,
                pruneExpiredRecipients: unused,
                putBack: unused,
                putBackBatch: unused,
                queuedBatch: () => Effect.succeed(Option.some(makeBatch())),
                recordOutcome: (_id, outcome) =>
                  Effect.sync(() => {
                    outcomes.push(outcome);

                    return Option.none();
                  }),
                recordOutcomesBatch: (_id, batchOutcomes) =>
                  Effect.sync(() => {
                    outcomes.push(...batchOutcomes);

                    return {
                      autoPaused: Option.none(),
                      recordedSent: batchOutcomes.filter((o) => "sent" in o)
                        .length,
                    };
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
                takeSendSlots: unused,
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
                claimBatch: (_id, contactIds) =>
                  Effect.succeed(
                    new Map(
                      contactIds.map(
                        (contactId) => [contactId, "consents" as const] as const
                      )
                    )
                  ),
                countRecipients: unused,
                create: unused,
                delete: unused,
                deliveryIssues: unused,
                duplicate: unused,
                evaluateSample: unused,
                get: unused,
                missSchedule: unused,
                overview: unused,
                page: unused,
                pause: unused,
                prepareSnapshotChunk: unused,
                pruneExpiredRecipients: unused,
                putBack: unused,
                putBackBatch: unused,
                queuedBatch: () => Effect.succeed(Option.some(makeBatch())),
                recordOutcome: () => Effect.succeed(Option.none()),
                recordOutcomesBatch: (_id, outcomes) =>
                  Effect.succeed({
                    autoPaused: Option.none(),
                    recordedSent: outcomes.filter((o) => "sent" in o).length,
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

                  currentPassword = "secret-v2";

                  return Effect.succeed(
                    Option.some(DateTime.add(now, { seconds: 5 }))
                  );
                },
                takeSendSlots: unused,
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
                claimBatch: (_id, contactIds) =>
                  Effect.succeed(
                    new Map(
                      contactIds.map(
                        (contactId) => [contactId, "consents" as const] as const
                      )
                    )
                  ),
                countRecipients: unused,
                create: unused,
                delete: unused,
                deliveryIssues: unused,
                duplicate: unused,
                evaluateSample: unused,
                get: unused,
                missSchedule: unused,
                overview: unused,
                page: unused,
                pause: unused,
                prepareSnapshotChunk: unused,
                pruneExpiredRecipients: unused,
                putBack: unused,
                putBackBatch: unused,
                queuedBatch: () => Effect.succeed(Option.some(makeBatch())),
                recordOutcome: () => Effect.succeed(Option.none()),
                recordOutcomesBatch: (_id, outcomes) =>
                  Effect.succeed({
                    autoPaused: Option.none(),
                    recordedSent: outcomes.filter((o) => "sent" in o).length,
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

                  return Effect.succeed(
                    Option.some(
                      slotCalls === 1 ? now : DateTime.add(now, { seconds: 2 })
                    )
                  );
                },
                takeSendSlots: unused,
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
            saveCheck: (_id, check) =>
              Effect.succeed(new SendingDomain({ ...domain, check })),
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
            claimBatch: unused,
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
            prepareSnapshotChunk: unused,
            pruneExpiredRecipients: unused,
            putBack: unused,
            putBackBatch: unused,
            queuedBatch: unused,
            recordOutcome: unused,
            recordOutcomesBatch: unused,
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
                saveCheck: (_id, check) =>
                  Effect.succeed(new SendingDomain({ ...domain, check })),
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
                takeSendSlots: unused,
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
                claimBatch: unused,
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
                prepareSnapshotChunk: unused,
                pruneExpiredRecipients: unused,
                putBack: unused,
                putBackBatch: unused,
                queuedBatch: unused,
                recordOutcome: unused,
                recordOutcomesBatch: unused,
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

  it.effect(
    "probes the first recipient then leases send slots and claims/records micro-batches of 4 for fast SMTP connections",
    () =>
      Effect.gen(function* smtpMicroBatchLeasing() {
        const contactIds = [
          ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn021"),
          ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn022"),
          ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn023"),
          ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn024"),
          ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn025"),
          ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn026"),
          ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn027"),
          ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn028"),
          ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn029"),
        ];

        let singleSlotCalls = 0;
        const leasedCounts: number[] = [];
        const claimedBatchSizes: number[] = [];
        const recordedBatchSizes: number[] = [];
        let activeSends = 0;
        let maxActiveSends = 0;

        const fastSmtp: ProviderConnectionWithCredentials = {
          connection: new SmtpConnection({
            bounceMailbox: null,
            createdAt: CREATED_AT,
            defaultForCampaigns: true,
            defaultForTransactional: true,
            emailsPerMinute: 600,
            from: { email: "news@acme.example", name: "Acme" },
            id: CONN_ID,
            name: "Fast SMTP",
            provider: "smtp",
            signsIn: false,
            smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
            webhookConfigured: false,
          }),
          credentials: Option.none(),
          provider: "smtp",
        };

        const batch: CampaignBatch = {
          ...makeBatch(),
          recipients: contactIds.map((contactId, index) => ({
            contactId,
            email: `user${index}@example.com`,
            fields: {},
          })),
        };

        const fiber = yield* handleQueueMessage(BATCH_MESSAGE, 1).pipe(
          Effect.provide(
            Layer.mergeAll(
              commonBatchLayers,
              Layer.succeed(Campaigns, {
                cancel: unused,
                cancelSchedule: unused,
                claim: unused,
                claimBatch: (_id, ids) =>
                  Effect.sync(() => {
                    claimedBatchSizes.push(ids.length);

                    return new Map(
                      ids.map(
                        (contactId) => [contactId, "consents" as const] as const
                      )
                    );
                  }),
                countRecipients: unused,
                create: unused,
                delete: unused,
                deliveryIssues: unused,
                duplicate: unused,
                evaluateSample: unused,
                get: unused,
                missSchedule: unused,
                overview: unused,
                page: unused,
                pause: unused,
                prepareSnapshotChunk: unused,
                pruneExpiredRecipients: unused,
                putBack: unused,
                putBackBatch: unused,
                queuedBatch: () => Effect.succeed(Option.some(batch)),
                recordOutcome: unused,
                recordOutcomesBatch: (_id, outcomes) =>
                  Effect.sync(() => {
                    recordedBatchSizes.push(outcomes.length);

                    return {
                      autoPaused: Option.none(),
                      recordedSent: outcomes.filter((o) => "sent" in o).length,
                    };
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
                takeSendSlot: (_id, _interval, now) =>
                  Effect.sync(() => {
                    singleSlotCalls += 1;

                    return Option.some(now);
                  }),
                takeSendSlots: (_id, _interval, count, now) =>
                  Effect.sync(() => {
                    leasedCounts.push(count);

                    return Option.some({ count, firstSlot: now });
                  }),
                update: unused,
                updateMailgunWebhookConfig: unused,
                updatePostmarkWebhookConfig: unused,
                updateSendGridWebhookConfig: unused,
                withCredentials: () => Effect.succeed(fastSmtp),
                withSmtpWebhookSecret: unused,
              }),
              Layer.succeed(SmtpProvider, {
                send: () =>
                  Effect.gen(function* simulatedSend() {
                    activeSends += 1;
                    maxActiveSends = Math.max(maxActiveSends, activeSends);
                    yield* Effect.sleep("50 millis");
                    activeSends -= 1;

                    return { messageId: "msg-fast" };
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

        yield* TestClock.adjust("5 seconds");
        yield* Fiber.join(fiber);

        assert.strictEqual(singleSlotCalls, 1);
        assert.deepStrictEqual(leasedCounts, [4, 4]);
        assert.deepStrictEqual(claimedBatchSizes, [1, 4, 4]);
        assert.deepStrictEqual(recordedBatchSizes, [1, 4, 4]);
        assert.isAtMost(maxActiveSends, 4);
      })
  );

  it.effect(
    "produces byte-identical HTML, subject, and plain text from pre-compiled templates for both static and merge-tag Campaigns",
    () =>
      Effect.gen(function* precompiledTemplateParity() {
        const cases = [
          {
            fields: {},
            html: '<html><body><p>Read <a href="https://example.com/news?a=1&amp;b=2">our update</a> or <a href="https://pages.acme.example/unsubscribe?token=keep">unsub</a>.</p></body></html>',
            subject: "Weekly digest",
          },
          {
            fields: { first_name: "Ada <3 & Co" },
            html: '<html><body><p>Hello {{ first_name | default: "friend" }}, visit <a href="https://example.com/docs">Docs</a>!</p></body></html>',
            subject: "Welcome {{ first_name | 'friend' }}",
          },
          {
            fields: { first_name: "" },
            html: '<html><body><p>Hi {{ first_name }}! Visit <a href="https://example.com/docs">Docs</a></p></body></html>',
            subject: "Plain subject",
          },
          {
            fields: { first_name: "", last_name: "" },
            html: "<html><body><p>Hello {{ first_name }} {{ last_name }} there!</p><p>{{ first_name }} welcome</p><p>Ending {{ first_name }} </p><p>Next</p><ul><li>{{ first_name }}</li><li>Item</li></ul></body></html>",
            subject: "Empty tags {{ first_name }}",
          },
          {
            fields: { code: "abc123", first_name: "Ada" },
            html: '<html><body><p>Hi {{ first_name }}, open <a href="https://example.com/r/{{ code }}">your link</a>.</p></body></html>',
            subject: "Invite for {{ first_name }}",
          },
          {
            fields: { first_name: "" },
            html: '<html><body><p data-x={{ first_name }} title="a">Hi {{ first_name }}, <a href="https://example.com/docs">Docs</a></p></body></html>',
            subject: "Unquoted attr {{ first_name }}",
          },
          {
            fields: { first_name: "Ada" },
            html: '<html><body><p>Hi {{ first_name | default: "O\\"Brien }} \\\\ Co" }}</p></body></html>',
            subject: "Fallback with closing braces",
          },
          {
            fields: {},
            html: '<html><body><p>Hi {{ first_name | default: "O\\"Brien }} \\\\ Co" }}</p></body></html>',
            subject: "Fallback with closing braces used",
          },
          {
            fields: {},
            html: `<html><body><p>Intro {{ first_name | default: "${"longfallback ".repeat(90).trim()}" }} end</p></body></html>`,
            subject: "Fallback over subject limit",
          },
          {
            fields: {},
            html: `<html><body><p>{{ first_name | default: "${"a".repeat(1050)}" }}</p></body></html>`,
            subject: "Single-token fallback over subject limit",
          },
        ];

        for (const testCase of cases) {
          const compiled = yield* compileCampaignTemplate({
            canTrack: true,
            html: testCase.html,
            subject: testCase.subject,
            trackClicks: true,
            trackingDomain: null,
            trackOpens: true,
          });

          const unsubscribe = "https://pages.acme.example/unsubscribe?token=u1";
          const preferences = "https://pages.acme.example/preferences?token=p1";
          const addressLine = "Acme, 123 Main St";

          const actual = yield* renderCompiledCampaignEmail(compiled, {
            addressLine,
            campaignId: CAMPAIGN_ID,
            contactId: CONTACT_1,
            email: "ada@example.com",
            fields: testCase.fields,
            organizationId: ORG_ID,
            preferencesUrl: preferences,
            unsubscribeUrl: unsubscribe,
          });

          const mergeContext = {
            email: "ada@example.com",
            fields: testCase.fields,
          };

          let expectedBody = testCase.html.includes("{{")
            ? renderMergeTagsHtml(testCase.html, mergeContext)
            : testCase.html;

          const expectedText = withFooterText(plainTextOf(expectedBody), {
            addressLine,
            preferencesUrl: preferences,
            unsubscribeUrl: unsubscribe,
          });

          expectedBody = yield* rewriteLinksForTracking(expectedBody, {
            campaignId: CAMPAIGN_ID,
            contactId: CONTACT_1,
            organizationId: ORG_ID,
            trackingDomain: null,
          });

          const expectedOpenUrl = yield* openTrackingUrl(
            {
              campaignId: CAMPAIGN_ID,
              contactId: CONTACT_1,
              organizationId: ORG_ID,
            },
            null
          );

          const expectedHtml = injectOpenPixel(
            withFooterHtml(expectedBody, {
              addressLine,
              preferencesUrl: preferences,
              unsubscribeUrl: unsubscribe,
            }),
            expectedOpenUrl
          );

          const expectedSubject = renderMergeTagsSubject(
            testCase.subject,
            mergeContext
          );

          assert.strictEqual(actual.subject, expectedSubject);
          assert.strictEqual(actual.html, expectedHtml);
          assert.strictEqual(actual.text, expectedText);
        }
      }).pipe(Effect.provide(commonBatchLayers))
  );

  it.effect(
    "preserves prescanned links and closing body index on non-overlapping merge-tag templates, caches across batches, and caches immutable Automation Send Steps",
    () =>
      Effect.gen(function* verifiesPrescanAndCaches() {
        const html =
          '<html><body><p>Hello {{ first_name }}, visit <a href="https://example.com/docs">Docs</a>.</p></body></html>';

        const first = yield* compileCampaignTemplate({
          cacheKey: `campaign:${ORG_ID}:${CAMPAIGN_ID}:cache-test`,
          canTrack: true,
          html,
          subject: "Hello {{ first_name }}",
          trackClicks: true,
          trackingDomain: null,
          trackOpens: true,
        });

        assert.isNotNull(first.prescannedLinks);
        assert.lengthOf(first.prescannedLinks ?? [], 1);
        assert.isDefined(first.prescannedClosingBodyIndex);
        assert.isNotNull(first.precompiledText);

        const second = yield* compileCampaignTemplate({
          cacheKey: `campaign:${ORG_ID}:${CAMPAIGN_ID}:cache-test`,
          canTrack: true,
          html,
          subject: "Hello {{ first_name }}",
          trackClicks: true,
          trackingDomain: null,
          trackOpens: true,
        });

        assert.strictEqual(second, first);

        const changed = yield* compileCampaignTemplate({
          cacheKey: `campaign:${ORG_ID}:${CAMPAIGN_ID}:cache-test`,
          canTrack: true,
          html: `${html} `,
          subject: "Hello {{ first_name }}",
          trackClicks: true,
          trackingDomain: null,
          trackOpens: true,
        });

        assert.notStrictEqual(changed, first);

        const versionId = AutomationVersionIdSchema.make(
          "auv_01h455vb4pex5vsknk084sn02q"
        );

        const runId = AutomationRunIdSchema.make(
          "aur_01h455vb4pex5vsknk084sn02q"
        );

        const stepId = StepIdSchema.make("stp_01h455vb4pex5vsknk084sn02q");

        const autoFirst = yield* compileAutomationStepTemplate({
          cacheKey: `${ORG_ID}:${versionId}:${stepId}`,
          canTrack: true,
          html,
          subject: "Auto {{ first_name }}",
          text: 'Hello {{ first_name | default: "there" }}!',
          trackClicks: true,
          trackingDomain: null,
          trackOpens: true,
        });

        const autoSecond = yield* compileAutomationStepTemplate({
          cacheKey: `${ORG_ID}:${versionId}:${stepId}`,
          canTrack: true,
          html,
          subject: "Auto {{ first_name }}",
          text: 'Hello {{ first_name | default: "there" }}!',
          trackClicks: true,
          trackingDomain: null,
          trackOpens: true,
        });

        assert.strictEqual(autoSecond, autoFirst);

        const rendered = yield* renderCompiledAutomationEmail(autoFirst, {
          addressLine: "Acme, 123 Main St",
          automationRunId: runId,
          automationStepId: stepId,
          contactId: CONTACT_1,
          email: "ada@example.com",
          fields: { first_name: "Ada & Co" },
          organizationId: ORG_ID,
          preferencesUrl: "https://pages.acme.example/preferences?token=p1",
          unsubscribeUrl: "https://pages.acme.example/unsubscribe?token=u1",
        });

        assert.strictEqual(rendered.subject, "Auto Ada & Co");
        assert.include(rendered.html, "/t/c?token=");
        assert.include(rendered.html, "/t/o?token=");
        assert.include(rendered.text, "Hello Ada & Co!");
        assert.notInclude(rendered.text, "{{");
      }).pipe(Effect.provide(commonBatchLayers))
  );

  it("uses 4-batch sliding window for standard lane and 12-batch window for scale lane", () => {
    assert.strictEqual(
      campaignDispatchWindowSizeFor("standard"),
      CAMPAIGN_DISPATCH_WINDOW_SIZE
    );
    assert.strictEqual(
      campaignDispatchWindowSizeFor("scale"),
      CAMPAIGN_SCALE_DISPATCH_WINDOW_SIZE
    );
    assert.strictEqual(CAMPAIGN_DISPATCH_WINDOW_SIZE, 4);
    assert.strictEqual(CAMPAIGN_SCALE_DISPATCH_WINDOW_SIZE, 12);
  });

  it.effect(
    "fans out HTTP sends to 25 concurrent streaming fibers without 10-item barriers and skips the slow-start probe after batch 0",
    () =>
      Effect.gen(function* streamsHttpPoolWithoutBarriers() {
        const recipients = Array.from({ length: 60 }, (_, index) => ({
          contactId: ContactIdSchema.make(
            `cnt_01h455vb4pex5vsknk${String(index).padStart(8, "0")}`
          ),
          email: `user${index}@example.com`,
          fields: {},
        }));

        const fastSes: ProviderConnectionWithCredentials = {
          connection: new SesConnection({
            createdAt: CREATED_AT,
            defaultForCampaigns: true,
            defaultForTransactional: true,
            emailsPerMinute: null,
            from: { email: "news@acme.example", name: "Acme" },
            id: CONN_ID,
            name: "Fast SES",
            provider: "ses",
            ses: {
              authMode: "access-key",
              configurationSetName: null,
              productionAccessEnabled: true,
              region: "us-east-1",
              roleArn: null,
              snsConfirmedAt: null,
            },
          }),
          credentials: {
            accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
            secretAccessKey: Redacted.make("test-secret-key"),
          },
          provider: "ses",
        };

        const claimedBatchSizes: number[] = [];
        const recordedBatchSizes: number[] = [];
        let activeSends = 0;
        let maxActiveSends = 0;
        let completedWhileSlowInFlight = 0;
        let slowInFlight = false;

        const batch: CampaignBatch = {
          ...makeBatch(),
          recipients,
        };

        const fiber = yield* handleQueueMessage(
          new SendCampaignBatch({
            batch: 1,
            campaignId: CAMPAIGN_ID,
            organizationId: ORG_ID,
          }),
          1
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              commonBatchLayers,
              Layer.succeed(Campaigns, {
                cancel: unused,
                cancelSchedule: unused,
                claim: unused,
                claimBatch: (_id, ids) =>
                  Effect.sync(() => {
                    claimedBatchSizes.push(ids.length);

                    return new Map(
                      ids.map(
                        (contactId) => [contactId, "consents" as const] as const
                      )
                    );
                  }),
                countRecipients: unused,
                create: unused,
                delete: unused,
                deliveryIssues: unused,
                duplicate: unused,
                evaluateSample: unused,
                get: unused,
                missSchedule: unused,
                overview: unused,
                page: unused,
                pause: unused,
                prepareSnapshotChunk: unused,
                pruneExpiredRecipients: unused,
                putBack: unused,
                putBackBatch: unused,
                queuedBatch: () => Effect.succeed(Option.some(batch)),
                recordOutcome: unused,
                recordOutcomesBatch: (_id, outcomes) =>
                  Effect.sync(() => {
                    recordedBatchSizes.push(outcomes.length);

                    return {
                      autoPaused: Option.none(),
                      recordedSent: outcomes.filter((o) => "sent" in o).length,
                    };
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
                takeSendSlot: (_id, _interval, now) =>
                  Effect.succeed(Option.some(now)),
                takeSendSlots: (_id, _interval, count, now) =>
                  Effect.succeed(Option.some({ count, firstSlot: now })),
                update: unused,
                updateMailgunWebhookConfig: unused,
                updatePostmarkWebhookConfig: unused,
                updateSendGridWebhookConfig: unused,
                withCredentials: () => Effect.succeed(fastSes),
                withSmtpWebhookSecret: unused,
              }),
              Layer.succeed(SmtpProvider, { send: unused, verify: unused }),
              Layer.succeed(SesProvider, {
                createDomainIdentity: unused,
                inspect: unused,
                maxSendRate: () => Effect.succeed(Option.some(1000)),
                send: (_settings, email) =>
                  Effect.gen(function* simulatedSesSend() {
                    activeSends += 1;
                    maxActiveSends = Math.max(maxActiveSends, activeSends);

                    if (email.to === "user0@example.com") {
                      slowInFlight = true;
                      yield* Effect.sleep("500 millis");
                      slowInFlight = false;
                    } else {
                      yield* Effect.sleep("20 millis");

                      if (slowInFlight) {
                        completedWhileSlowInFlight += 1;
                      }
                    }

                    activeSends -= 1;

                    return { messageId: `ses-${email.to}` };
                  }),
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

        yield* TestClock.adjust("2 seconds");
        yield* Fiber.join(fiber);

        assert.deepStrictEqual(claimedBatchSizes, [25, 25, 10]);
        assert.isAtLeast(maxActiveSends, 20);
        assert.isAtMost(maxActiveSends, 25);
        assert.isAtLeast(completedWhileSlowInFlight, 50);
        assert.strictEqual(
          recordedBatchSizes.reduce((acc, n) => acc + n, 0),
          60
        );
      })
  );

  it.effect(
    "uses PostmarkProvider.sendBatch after batch-0 probe, maps partial per-recipient failures, and puts back on batch-level 429 deferral",
    () =>
      Effect.gen(function* postmarkNativeBatchIntegration() {
        const recipients = Array.from({ length: 55 }, (_, index) => ({
          contactId: ContactIdSchema.make(
            `cnt_01h455vb4pex5vskpm${String(index).padStart(8, "0")}`
          ),
          email: `pm${index}@example.com`,
          fields: {},
        }));

        const postmarkOpened: ProviderConnectionWithCredentials = {
          connection: new PostmarkConnection({
            createdAt: CREATED_AT,
            defaultForCampaigns: true,
            defaultForTransactional: true,
            emailsPerMinute: null,
            from: { email: "news@acme.example", name: "Acme" },
            id: CONN_ID,
            name: "Postmark",
            postmark: {
              messageStream: "broadcast",
              streamType: "broadcast",
              webhookConfigured: true,
            },
            provider: "postmark",
          }),
          credentials: {
            serverToken: Redacted.make("pm-token"),
          },
          provider: "postmark",
        };

        const singleSends: string[] = [];
        const batchChunkSizes: number[] = [];
        const recordedOutcomes: RecipientOutcome[] = [];
        const putBackAll: string[] = [];

        const batch: CampaignBatch = {
          ...makeBatch(),
          recipients,
        };

        const runBatch = (batchIndex: number, deferSecondBatch: boolean) =>
          handleQueueMessage(
            new SendCampaignBatch({
              batch: batchIndex,
              campaignId: CAMPAIGN_ID,
              organizationId: ORG_ID,
            }),
            1
          ).pipe(
            Effect.provide(
              Layer.mergeAll(
                commonBatchLayers,
                Layer.succeed(Campaigns, {
                  cancel: unused,
                  cancelSchedule: unused,
                  claim: unused,
                  claimBatch: (_id, ids) =>
                    Effect.succeed(
                      new Map(
                        ids.map(
                          (contactId) =>
                            [contactId, "consents" as const] as const
                        )
                      )
                    ),
                  countRecipients: unused,
                  create: unused,
                  delete: unused,
                  deliveryIssues: unused,
                  duplicate: unused,
                  evaluateSample: unused,
                  get: unused,
                  missSchedule: unused,
                  overview: unused,
                  page: unused,
                  pause: unused,
                  prepareSnapshotChunk: unused,
                  pruneExpiredRecipients: unused,
                  putBack: unused,
                  putBackBatch: (_id, ids) =>
                    Effect.sync(() => {
                      putBackAll.push(...ids);
                    }),
                  queuedBatch: () => Effect.succeed(Option.some(batch)),
                  recordOutcome: unused,
                  recordOutcomesBatch: (_id, outcomes) =>
                    Effect.sync(() => {
                      recordedOutcomes.push(...outcomes);

                      return {
                        autoPaused: Option.none(),
                        recordedSent: outcomes.filter((o) => "sent" in o)
                          .length,
                      };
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
                  takeSendSlot: unused,
                  takeSendSlots: unused,
                  update: unused,
                  updateMailgunWebhookConfig: unused,
                  updatePostmarkWebhookConfig: unused,
                  updateSendGridWebhookConfig: unused,
                  withCredentials: () => Effect.succeed(postmarkOpened),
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
                  send: (_settings, email) =>
                    Effect.sync(() => {
                      singleSends.push(email.to);

                      return { messageId: `single-${email.to}` };
                    }),
                  sendBatch: (_settings, emails) => {
                    batchChunkSizes.push(emails.length);

                    if (deferSecondBatch && batchChunkSizes.length === 2) {
                      return Effect.fail(
                        new SendDeferred({
                          everyEmail: true,
                          failed: new SendFailed({
                            detail: "Postmark rate limited.",
                            reason: "unavailable",
                          }),
                        })
                      );
                    }

                    return Effect.succeed(
                      emails.map((email, idx) =>
                        idx === 1
                          ? {
                              _tag: "failed" as const,
                              error: new SendFailed({
                                detail: "Inactive recipient (ErrorCode 406)",
                                reason: "rejected",
                              }),
                            }
                          : {
                              _tag: "sent" as const,
                              sent: { messageId: `batch-${email.to}` },
                            }
                      )
                    );
                  },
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

        const batch0Error = yield* runBatch(0, true).pipe(Effect.flip);

        assert.strictEqual(batch0Error._tag, "BatchDeferred");
        assert.deepStrictEqual(singleSends, ["pm0@example.com"]);
        assert.deepStrictEqual(batchChunkSizes, [50, 4]);
        assert.lengthOf(recordedOutcomes, 51);
        assert.lengthOf(putBackAll, 4);

        const failedCount = recordedOutcomes.filter(
          (o) => "failed" in o
        ).length;

        assert.strictEqual(failedCount, 1);

        singleSends.length = 0;
        batchChunkSizes.length = 0;
        recordedOutcomes.length = 0;
        putBackAll.length = 0;

        yield* runBatch(1, false);

        assert.lengthOf(singleSends, 0);
        assert.deepStrictEqual(batchChunkSizes, [50, 5]);
        assert.lengthOf(recordedOutcomes, 55);
      })
  );

  it.effect(
    "schedules future EvaluateCampaignSample and immediately enqueues elapsed EvaluateCampaignSample on resume",
    () =>
      Effect.gen(function* resumeSampleEvalWiring() {
        const paused = makeCampaign("paused");
        const now = DateTime.makeUnsafe("2026-12-01T10:00:00Z");
        const futureEvalAt = DateTime.addDuration(now, Duration.minutes(30));
        const pastEvalAt = DateTime.subtractDuration(now, Duration.minutes(5));

        const scheduled: { readonly at: DateTime.Utc; readonly tag: string }[] =
          [];

        const enqueued: { readonly tag: string }[] = [];

        const runWithEvalAt = (evalAt: DateTime.Utc) =>
          resumeCampaign(CAMPAIGN_ID).pipe(
            Effect.provide(
              Layer.mergeAll(
                Layer.succeed(CurrentOrganization, { id: ORG_ID }),
                Layer.succeed(Campaigns, {
                  cancel: unused,
                  cancelSchedule: unused,
                  claim: unused,
                  claimBatch: unused,
                  countRecipients: unused,
                  create: unused,
                  delete: unused,
                  deliveryIssues: unused,
                  duplicate: unused,
                  evaluateSample: unused,
                  get: () => Effect.succeed(paused),
                  missSchedule: unused,
                  overview: unused,
                  page: unused,
                  pause: unused,
                  prepareSnapshotChunk: unused,
                  pruneExpiredRecipients: unused,
                  putBack: unused,
                  putBackBatch: unused,
                  queuedBatch: unused,
                  recordOutcome: unused,
                  recordOutcomesBatch: unused,
                  report: unused,
                  resume: (
                    _id,
                    _now,
                    _enqueue,
                    _window,
                    scheduleSampleEvaluation
                  ) =>
                    Effect.gen(function* invokeCallback() {
                      yield* scheduleSampleEvaluation(evalAt);

                      return makeCampaign("sending");
                    }),
                  schedule: unused,
                  settleBatch: unused,
                  startSending: unused,
                  update: unused,
                }),
                Layer.succeed(Queue, {
                  enqueue: (messages) =>
                    Effect.sync(() => {
                      for (const message of messages) {
                        enqueued.push({ tag: message._tag });
                      }
                    }),
                }),
                Layer.succeed(Scheduler, {
                  schedule: (message, at) =>
                    Effect.sync(() => {
                      scheduled.push({ at, tag: message._tag });
                    }),
                }),
                organizationsLayer,
                Layer.succeed(DeploymentMode, { hosted: false }),
                Layer.succeed(SendingDomains, {
                  create: unused,
                  find: () =>
                    Effect.succeed(
                      Option.some(readySendingDomain("acme.example"))
                    ),
                  get: unused,
                  list: unused,
                  remove: unused,
                  saveCheck: (_id, check) =>
                    Effect.succeed(
                      new SendingDomain({
                        ...readySendingDomain("acme.example"),
                        check,
                      })
                    ),
                  update: unused,
                }),
                readyDnsFor("acme.example")
              )
            )
          );

        yield* TestClock.setTime(DateTime.toEpochMillis(now));
        yield* runWithEvalAt(futureEvalAt);
        yield* runWithEvalAt(pastEvalAt);

        assert.deepStrictEqual(scheduled, [
          { at: futureEvalAt, tag: "EvaluateCampaignSample" },
        ]);
        assert.deepStrictEqual(enqueued, [{ tag: "EvaluateCampaignSample" }]);
      })
  );

  it.effect(
    "records a missed schedule when startScheduledCampaign encounters billing read_only or PlanVolumeLimitReached",
    () =>
      Effect.gen(function* missedScheduleForBilling() {
        const scheduledAt = DateTime.makeUnsafe("2099-12-01T09:00:00Z");

        for (const mode of ["read_only", "volume_limit"] as const) {
          const missedReasons: MissedScheduleReason[] = [];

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
                Layer.succeed(DeploymentMode, { hosted: true }),
                Layer.mock(BillingAccounts, {
                  checkSendVolume: () =>
                    mode === "volume_limit"
                      ? Effect.fail(
                          new PlanVolumeLimitReached({
                            allowance: 100,
                            limit: 100,
                            plan: "pro",
                            scope: "account",
                            sentCount: 100,
                          })
                        )
                      : Effect.void,
                  isCurrentOrganizationReadOnly: Effect.succeed(
                    mode === "read_only"
                  ),
                  planStatusForOrganization: () =>
                    Effect.succeed(Option.none()),
                }),
                readyDnsFor("acme.example"),
                Layer.succeed(SendingDomains, {
                  create: unused,
                  find: () =>
                    Effect.succeed(
                      Option.some(readySendingDomain("acme.example"))
                    ),
                  get: unused,
                  list: unused,
                  remove: unused,
                  saveCheck: (_id, check) =>
                    Effect.succeed(
                      new SendingDomain({
                        ...readySendingDomain("acme.example"),
                        check,
                      })
                    ),
                  update: unused,
                }),
                Layer.mock(ProviderConnections, {}),
                Layer.mock(SmtpProvider, {}),
                Layer.mock(SesProvider, {}),
                Layer.mock(MailgunProvider, {}),
                Layer.mock(PostmarkProvider, {}),
                Layer.mock(SendGridProvider, {}),
                Layer.succeed(Campaigns, {
                  cancel: unused,
                  cancelSchedule: unused,
                  claim: unused,
                  claimBatch: unused,
                  countRecipients: unused,
                  create: unused,
                  delete: unused,
                  deliveryIssues: unused,
                  duplicate: unused,
                  evaluateSample: unused,
                  get: () =>
                    Effect.succeed(
                      makeCampaign("scheduled", {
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
                  prepareSnapshotChunk: unused,
                  pruneExpiredRecipients: unused,
                  putBack: unused,
                  putBackBatch: unused,
                  queuedBatch: unused,
                  recordOutcome: unused,
                  recordOutcomesBatch: unused,
                  report: unused,
                  resume: unused,
                  schedule: unused,
                  settleBatch: unused,
                  startSending: unused,
                  update: unused,
                })
              )
            )
          );

          assert.deepStrictEqual(
            missedReasons,
            mode === "read_only"
              ? ["billing-read-only"]
              : ["plan-volume-limit-reached"]
          );
        }
      })
  );

  it.effect(
    "does not fail SendCampaignBatch when recordHostedAcceptedSends fails after outcomes commit",
    () =>
      Effect.gen(function* hostedUsageFailureIsolated() {
        let settled = false;
        let recorded = 0;

        yield* handleQueueMessage(BATCH_MESSAGE, 1).pipe(
          Effect.provide(
            Layer.mergeAll(
              commonBatchLayers,
              Layer.succeed(DeploymentMode, { hosted: true }),
              Layer.mock(BillingAccounts, {
                isCurrentOrganizationReadOnly: Effect.succeed(false),
                planStatusForOrganization: () => Effect.succeed(Option.none()),
                recordAcceptedSends: () =>
                  Effect.die(new Error("transient billing db error")),
              }),
              Layer.mock(ProviderConnections, {
                takeSendSlot: (_id, _interval, now) =>
                  Effect.succeed(Option.some(now)),
                takeSendSlots: (_id, _interval, count, now) =>
                  Effect.succeed(Option.some({ count, firstSlot: now })),
                withCredentials: () =>
                  Effect.succeed(smtpOpened("secret-password")),
              }),
              Layer.mock(SesProvider, {}),
              Layer.mock(MailgunProvider, {}),
              Layer.mock(PostmarkProvider, {}),
              Layer.mock(SendGridProvider, {}),
              Layer.succeed(SmtpProvider, {
                send: () => Effect.succeed({ messageId: "smtp-msg-1" }),
                verify: unused,
              }),
              Layer.succeed(Campaigns, {
                cancel: unused,
                cancelSchedule: unused,
                claim: () => Effect.succeed("consents" as const),
                claimBatch: (_id, ids) =>
                  Effect.succeed(
                    new Map(ids.map((id) => [id, "consents" as const]))
                  ),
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
                prepareSnapshotChunk: unused,
                pruneExpiredRecipients: unused,
                putBack: () => Effect.void,
                putBackBatch: () => Effect.void,
                queuedBatch: () => Effect.succeed(Option.some(makeBatch())),
                recordOutcome: () => {
                  recorded += 1;

                  return Effect.succeed(Option.none());
                },
                recordOutcomesBatch: (_id, outcomes) => {
                  recorded += outcomes.length;

                  return Effect.succeed({
                    autoPaused: Option.none(),
                    recordedSent: outcomes.filter((o) => "sent" in o).length,
                  });
                },
                report: unused,
                resume: unused,
                schedule: unused,
                settleBatch: () => {
                  settled = true;

                  return Effect.succeed({ unsettled: false });
                },
                startSending: unused,
                update: unused,
              })
            )
          )
        );

        assert.isAbove(recorded, 0);
        assert.isTrue(settled);
      })
  );

  it.effect(
    "flushes buffered delivered outcomes before sleeping on subsequent rate-limit slots and bills recordedSent",
    () =>
      Effect.gen(function* flushBeforeSlotSleepAndBillRecordedSent() {
        const recipients = Array.from({ length: 9 }, (_, index) => ({
          contactId: ContactIdSchema.make(
            `cnt_01h455vb4pex5vsknk084sn02${String(index)}`
          ),
          email: `user${index}@example.com`,
          fields: {},
        }));

        const events: string[] = [];
        const billedCounts: number[] = [];
        let expectedBilled = 0;
        let slotCalls = 0;
        const sleepRequested = yield* Deferred.make<boolean>();

        const batch = {
          ...makeBatch("sending"),
          recipients,
        } satisfies CampaignBatch;

        const fiber = yield* handleQueueMessage(BATCH_MESSAGE, 1).pipe(
          Effect.provide(
            Layer.mergeAll(
              commonBatchLayers,
              Layer.succeed(DeploymentMode, { hosted: true }),
              Layer.mock(BillingAccounts, {
                isCurrentOrganizationReadOnly: Effect.succeed(false),
                planStatusForOrganization: () => Effect.succeed(Option.none()),
                recordAcceptedSends: (count) =>
                  Effect.sync(() => {
                    billedCounts.push(count);

                    return Option.none();
                  }),
              }),
              Layer.mock(ProviderConnections, {
                takeSendSlot: (_id, _interval, now) =>
                  Effect.succeed(Option.some(now)),
                takeSendSlots: (_id, _interval, count, now) =>
                  Effect.gen(function* nextLease() {
                    slotCalls += 1;

                    if (slotCalls === 2) {
                      events.push("reserve-sleep");
                      yield* Deferred.succeed(sleepRequested, true);

                      return Option.some({
                        count,
                        firstSlot: DateTime.addDuration(
                          now,
                          Duration.minutes(3)
                        ),
                      });
                    }

                    return Option.some({ count, firstSlot: now });
                  }),
                withCredentials: () =>
                  Effect.succeed({
                    ...smtpOpened("secret-password"),
                    connection: new SmtpConnection({
                      bounceMailbox: null,
                      createdAt: CREATED_AT,
                      defaultForCampaigns: true,
                      defaultForTransactional: true,
                      emailsPerMinute: 600,
                      from: { email: "news@acme.example", name: "Acme" },
                      id: CONN_ID,
                      name: "SMTP",
                      provider: "smtp",
                      signsIn: true,
                      smtp: {
                        host: "smtp.example.com",
                        port: 587,
                        security: "starttls",
                      },
                      webhookConfigured: false,
                    }),
                  }),
              }),
              Layer.mock(SesProvider, {}),
              Layer.mock(MailgunProvider, {}),
              Layer.mock(PostmarkProvider, {}),
              Layer.mock(SendGridProvider, {}),
              Layer.succeed(SmtpProvider, {
                send: () => Effect.succeed({ messageId: "smtp-msg" }),
                verify: unused,
              }),
              Layer.succeed(Campaigns, {
                cancel: unused,
                cancelSchedule: unused,
                claim: () => Effect.succeed("consents" as const),
                claimBatch: (_id, ids) =>
                  Effect.succeed(
                    new Map(ids.map((id) => [id, "consents" as const]))
                  ),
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
                prepareSnapshotChunk: unused,
                pruneExpiredRecipients: unused,
                putBack: () => Effect.void,
                putBackBatch: () => Effect.void,
                queuedBatch: () => Effect.succeed(Option.some(batch)),
                recordOutcome: () => {
                  expectedBilled += 1;

                  return Effect.succeed(Option.none());
                },
                recordOutcomesBatch: (_id, outcomes) =>
                  Effect.sync(() => {
                    events.push(`flush:${outcomes.length}`);

                    const recordedSent = Math.max(0, outcomes.length - 1);

                    expectedBilled += recordedSent;

                    return {
                      autoPaused: Option.none(),
                      recordedSent,
                    };
                  }),
                report: unused,
                resume: unused,
                schedule: unused,
                settleBatch: () => Effect.succeed({ unsettled: false }),
                startSending: unused,
                update: unused,
              })
            )
          ),
          Effect.forkChild
        );

        yield* Deferred.await(sleepRequested);
        yield* Effect.yieldNow;
        yield* Effect.yieldNow;

        const sleepIndex = events.indexOf("reserve-sleep");

        assert.isAtLeast(sleepIndex, 0);
        assert.isAbove(
          events.slice(sleepIndex).filter((e) => e.startsWith("flush:")).length,
          0
        );

        yield* TestClock.adjust(Duration.minutes(4));
        yield* Fiber.join(fiber);

        assert.strictEqual(
          billedCounts.reduce((a, b) => a + b, 0),
          expectedBilled
        );
        assert.isBelow(expectedBilled, recipients.length);
      })
  );

  it.effect(
    "propagates fiber interruption from pre-sample IMAP bounce polling without calling evaluateSample",
    () =>
      Effect.gen(function* propagatePreSampleInterrupt() {
        let evaluateCalled = false;

        const evaluateMessage = new EvaluateCampaignSample({
          campaignId: CAMPAIGN_ID,
          evaluateAt: DateTime.makeUnsafe("2026-12-25T12:30:00.000Z"),
          organizationId: ORG_ID,
        });

        const exit = yield* handleQueueMessage(evaluateMessage, 1).pipe(
          Effect.provide(
            Layer.mergeAll(
              commonBatchLayers,
              Layer.mock(MailgunProvider, {}),
              Layer.mock(PostmarkProvider, {}),
              Layer.mock(SendGridProvider, {}),
              Layer.mock(SesProvider, {}),
              Layer.mock(SmtpProvider, {}),
              Layer.mock(ProviderConnections, {
                get: () =>
                  Effect.succeed(
                    new SmtpConnection({
                      bounceMailbox: {
                        consecutiveFailures: 0,
                        createdAt: CREATED_AT,
                        folder: "INBOX",
                        host: "imap.example.com",
                        lastError: null,
                        lastPolledAt: null,
                        nextPollAt: null,
                        port: 993,
                        returnPath: null,
                        security: "tls",
                        updatedAt: CREATED_AT,
                        useVerp: false,
                      },
                      createdAt: CREATED_AT,
                      defaultForCampaigns: true,
                      defaultForTransactional: true,
                      emailsPerMinute: null,
                      from: { email: "news@acme.example", name: "Acme" },
                      id: CONN_ID,
                      name: "SMTP",
                      provider: "smtp",
                      signsIn: true,
                      smtp: {
                        host: "smtp.example.com",
                        port: 587,
                        security: "starttls",
                      },
                      webhookConfigured: false,
                    })
                  ),
              }),
              Layer.mock(SmtpBounceMailboxes, {
                loadWithCredentials: () => Effect.interrupt,
              }),
              Layer.mock(Campaigns, {
                evaluateSample: () =>
                  Effect.sync(() => {
                    evaluateCalled = true;

                    return Option.none();
                  }),
                get: () => Effect.succeed(makeCampaign("sending")),
              })
            )
          ),
          Effect.exit
        );

        assert.strictEqual(exit._tag, "Failure");
        assert.isFalse(evaluateCalled);
      })
  );
});
