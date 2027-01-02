import { assert, describe, it } from "@effect/vitest";
import {
  Campaign,
  CampaignIdSchema,
  ContactIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  PlanVolumeLimitReached,
  ProviderConnectionIdSchema,
  SendFailed,
  SendingDomainIdSchema,
  SmtpConnection,
} from "@repo/domain";
import type { ContactId, OutboundWebhookEvent } from "@repo/domain";
import {
  DateTime,
  Deferred,
  Effect,
  Exit,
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
  DeploymentMode,
  PublicPagesUrl,
  PublicUrl,
} from "../instance/instance-config.ts";
import { SystemMailer } from "../instance/system-mailer.ts";
import { Confirmations } from "../lists/confirmations.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import { OutboundWebhooks } from "../outbound-webhooks/outbound-webhooks.ts";
import type { OutboundWebhookPayload } from "../outbound-webhooks/outbound-webhooks.ts";
import { LettermintProvider } from "../providers/lettermint/lettermint-provider.ts";
import { MailgunProvider } from "../providers/mailgun/mailgun-provider.ts";
import { PostmarkProvider } from "../providers/postmark/postmark-provider.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import type { ProviderConnectionWithCredentials } from "../providers/provider.ts";
import { SendBounced } from "../providers/send-errors.ts";
import { SendGridProvider } from "../providers/sendgrid/sendgrid-provider.ts";
import { SesProvider } from "../providers/ses/ses-provider.ts";
import { ImapClient } from "../providers/smtp/imap-client.ts";
import { SmtpBounceMailboxes } from "../providers/smtp/smtp-bounce-mailboxes.ts";
import { SmtpProvider } from "../providers/smtp/smtp-provider.ts";
import { Queue } from "../queue/queue.ts";
import type { QueueMessage } from "../queue/queue.ts";
import { Scheduler } from "../queue/scheduler.ts";
import { SignedTokens } from "../security/signed-tokens.ts";
import { SendingDomains } from "../sending-domains/sending-domains.ts";
import { TransactionalMessages } from "../transactional/transactional-messages.ts";
import {
  EvaluateCampaignSample,
  PrepareCampaignSnapshot,
  SendCampaignBatch,
} from "./campaign-jobs.ts";
import { Campaigns, handleQueueMessage, resumeCampaign } from "./campaigns.ts";
import type { CampaignBatch, RecipientOutcome } from "./campaigns.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");

const CONN_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const CREATED_AT = DateTime.makeUnsafe("2026-12-31T00:00:00.000Z");

const makeCampaign = (status: Campaign["status"]) =>
  new Campaign({
    abState: null,
    abTest: null,
    archiveSlug: null,
    archivedAt: null,
    createdAt: CREATED_AT,
    defaultLocale: "en",
    document: null,
    excludedListIds: [],
    excludedSegmentIds: [],
    format: "html",
    from: { email: "news@acme.example", name: "Acme" },
    html: "<p>Hello</p>",
    id: CAMPAIGN_ID,
    listIds: [LIST_ID],
    localeVariants: [],
    markdown: null,
    pauseDetail: null,
    pauseReason: null,
    preheader: null,
    providerConnectionId: CONN_ID,
    publishedToArchive: false,
    recipients: { failed: 0, sent: 0, total: 10 },
    replyTo: null,
    revision: 1,
    sampleEvaluateAt: null,
    sampleEvaluatedAt: null,
    sampleFirst: false,
    sampleSize: null,
    schedule: null,
    segmentIds: [],
    sendingStartedAt: null,
    sentAt: null,
    status,
    subject: "Subject",
    trackClicks: true,
    trackOpens: true,
    utmConfig: null,
    warmupCurrentDayLimit: null,
    warmupDay: null,
    warmupDaySentCount: 0,
    warmupNextSliceAt: null,
    warmupRamp: null,
  });

const makeBatch = (
  recipients: CampaignBatch["recipients"],
  status: Campaign["status"] = "sending"
) =>
  ({
    from: { email: "news@acme.example", name: "Acme" },
    html: "<p>Hello</p>",
    organizationName: "Acme",
    postalAddress: "123 Main St",
    preheader: null,
    providerConnectionId: CONN_ID,
    recipients,
    replyTo: null,
    status,
    subject: "Subject",
    trackClicks: false,
    trackingDomain: null,
    trackingDomainVerifiedAt: null,
    trackOpens: false,
  }) satisfies CampaignBatch;

const smtpOpened = {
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
  credentials: Option.some({
    password: Redacted.make("secret"),
    username: Redacted.make("user"),
  }),
  provider: "smtp" as const,
};

const idleLayers = Layer.mergeAll(
  Layer.succeed(CurrentOrganization, { id: ORG_ID }),
  Layer.succeed(PublicPagesUrl, {
    origin: "https://pages.acme.example",
    separateDomain: false,
  }),
  Layer.succeed(PublicUrl, new URL("https://app.acme.example")),
  Layer.mock(AddressVerifier, {}),
  Layer.mock(Automations, {}),
  Layer.mock(Confirmations, {}),
  Layer.mock(ContactImports, {}),
  Layer.mock(DeliveryFeedback, {}),
  Layer.mock(Dns.Dns, {}),
  Layer.mock(ImapClient, {}),
  Layer.mock(Integrations, {}),
  Layer.mock(LettermintProvider, {}),
  Layer.mock(MailgunProvider, {}),
  Layer.mock(PostmarkProvider, {}),
  Layer.mock(ProviderConnections, {}),
  Layer.mock(Queue, {}),
  Layer.mock(Scheduler, {}),
  Layer.mock(SendGridProvider, {}),
  Layer.mock(SendingDomains, {}),
  Layer.mock(SesProvider, {}),
  Layer.mock(SignedTokens, {
    sign: () => Effect.succeed("signed-token"),
    signCompact: () => Effect.succeed("1-compact-tag"),
  }),
  Layer.mock(SmtpBounceMailboxes, {
    listDueForPolling: () => Effect.succeed([]),
  }),
  Layer.mock(SmtpProvider, {}),
  Layer.mock(SystemMailer, {}),
  Layer.mock(TransactionalMessages, {})
);

describe("Campaign quota, streaming finalizer, and sync-bounce regressions", () => {
  it.effect(
    "pauses EvaluateCampaignSample and rejects resumeCampaign for regular paused Campaigns when monthly quota is reached",
    () =>
      Effect.gen(function* enforcesSampleAndResumeQuota() {
        const samplePauseFlags: (boolean | undefined)[] = [];
        let resumeCalls = 0;

        const quotaError = new PlanVolumeLimitReached({
          allowance: 1000,
          limit: 1000,
          plan: "starter",
          scope: "organization",
          sentCount: 1000,
        });

        const layer = Layer.mergeAll(
          idleLayers,
          Layer.succeed(DeploymentMode, { hosted: true }),
          Layer.mock(Organizations, {
            isSuspended: Effect.succeed(false),
            trackingDomain: Effect.succeed(
              Option.some({
                domain: "track.acme.example",
                verifiedAt: CREATED_AT,
              })
            ),
          }),
          Layer.mock(BillingAccounts, {
            checkSendVolume: () => Effect.fail(quotaError),
            isCurrentOrganizationReadOnly: Effect.succeed(false),
          }),
          Layer.mock(SendingDomains, {
            find: () =>
              Effect.gen(function* findReadyDomain() {
                const now = yield* DateTime.now;

                return Option.some({
                  check: {
                    checkedAt: now,
                    dkim: [
                      {
                        name: "s1._domainkey.acme.example",
                        problem: null,
                        selector: "s1",
                        status: "pass" as const,
                      },
                    ],
                    dmarc: {
                      name: "_dmarc.acme.example",
                      policy: "reject",
                      problem: null,
                      record: "v=DMARC1; p=reject",
                      status: "pass" as const,
                    },
                    dnsHost: "cloudflare" as const,
                    dnsZoneApex: "acme.example",
                    returnPath: null,
                    spf: {
                      name: "acme.example",
                      problem: null,
                      record: "v=spf1 include:_spf.acme.example -all",
                      status: "pass" as const,
                    },
                    status: "ready" as const,
                  },
                  createdAt: now,
                  dkimSelectors: ["s1"] as const,
                  domain: "acme.example",
                  id: SendingDomainIdSchema.make(
                    "sdm_01h455vb4pex5vsknk084sn02q"
                  ),
                  returnPath: null,
                });
              }),
            saveCheck: (_id, check) =>
              Effect.succeed({
                check,
                createdAt: CREATED_AT,
                dkimSelectors: ["s1"] as const,
                domain: "acme.example",
                id: SendingDomainIdSchema.make(
                  "sdm_01h455vb4pex5vsknk084sn02q"
                ),
                returnPath: null,
              }),
          }),
          Layer.succeed(
            Dns.Dns,
            Dns.make({
              lookup: () => Effect.succeed([]),
              resolve: (hostname, type) => {
                if (type === "NS") {
                  return Effect.succeed([]);
                }

                if (hostname === "s1._domainkey.acme.example") {
                  return Effect.succeed([
                    Dns.makeRecordUnsafe("TXT", {
                      chunks: [
                        "v=DKIM1; k=rsa; p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDwIRP/UC3SBsEmGqZ9ZJW3/DkM",
                      ],
                    }),
                  ]);
                }

                if (hostname === "_dmarc.acme.example") {
                  return Effect.succeed([
                    Dns.makeRecordUnsafe("TXT", {
                      chunks: ["v=DMARC1; p=quarantine"],
                    }),
                  ]);
                }

                return Effect.succeed([
                  Dns.makeRecordUnsafe("TXT", { chunks: ["v=spf1 -all"] }),
                ]);
              },
            })
          ),
          Layer.mock(Campaigns, {
            evaluateSample: (
              _id,
              _at,
              _enqueue,
              _window,
              _now,
              _scheduleWarmup,
              pauseInsteadOfDispatch
            ) =>
              Effect.sync(() => {
                samplePauseFlags.push(pauseInsteadOfDispatch);

                return Option.none();
              }),
            get: () => Effect.succeed(makeCampaign("paused")),
            resume: () =>
              Effect.sync(() => {
                resumeCalls += 1;

                return makeCampaign("sending");
              }),
          })
        );

        yield* handleQueueMessage(
          new EvaluateCampaignSample({
            campaignId: CAMPAIGN_ID,
            evaluateAt: CREATED_AT,
            organizationId: ORG_ID,
          }),
          1
        ).pipe(Effect.provide(layer));

        assert.deepStrictEqual(samplePauseFlags, [true]);

        const resumeErr = yield* resumeCampaign(CAMPAIGN_ID).pipe(
          Effect.provide(layer),
          Effect.flip
        );

        assert.strictEqual(resumeErr._tag, "PlanVolumeLimitReached");
        assert.strictEqual(resumeCalls, 0);
      })
  );

  it.effect(
    "pauses SendCampaignBatch and PrepareCampaignSnapshot on per-Org monthlyHardSendQuota while allowing account-pool in-flight batches to finish",
    () =>
      Effect.gen(function* enforcesOrgHardQuotaWithoutBreakingAccountPool() {
        const recipients = Array.from({ length: 5 }, (_, index) => ({
          clickProfilingAllowed: null,
          contactId: ContactIdSchema.make(
            `cnt_01h455vb4pex5vsknk084sn02${String(index)}`
          ),
          email: `user${index}@example.com`,
          fields: {},
          openPixelAllowed: null,
        }));

        let sentCount = 0;
        let pauseCalls = 0;

        yield* handleQueueMessage(
          new SendCampaignBatch({
            batch: 0,
            campaignId: CAMPAIGN_ID,
            organizationId: ORG_ID,
          }),
          1
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              idleLayers,
              Layer.succeed(DeploymentMode, { hosted: true }),
              Layer.mock(Organizations, {
                isSuspended: Effect.succeed(false),
              }),
              Layer.mock(BillingAccounts, {
                checkSendVolume: () =>
                  sentCount >= 1
                    ? Effect.fail(
                        new PlanVolumeLimitReached({
                          allowance: 1000,
                          limit: 1000,
                          plan: "agency",
                          scope: "organization",
                          sentCount: 1000,
                        })
                      )
                    : Effect.void,
                isCurrentOrganizationReadOnly: Effect.succeed(false),
                planStatusForOrganization: () => Effect.succeed(Option.none()),
                recordAcceptedSends: (count) =>
                  Effect.sync(() => {
                    sentCount += count;

                    return Option.none();
                  }),
              }),
              Layer.mock(ProviderConnections, {
                takeSendSlot: (_id, _interval, now) =>
                  Effect.succeed(Option.some(now)),
                takeSendSlots: (_id, _interval, count, now) =>
                  Effect.succeed(Option.some({ count, firstSlot: now })),
                withCredentials: () => Effect.succeed(smtpOpened),
              }),
              Layer.mock(SmtpProvider, {
                send: () => Effect.succeed({ messageId: "smtp-msg" }),
              }),
              Layer.mock(Campaigns, {
                claimBatch: (_id, ids) =>
                  Effect.succeed(
                    new Map(ids.map((id) => [id, "consents" as const]))
                  ),
                pause: () =>
                  Effect.sync(() => {
                    pauseCalls += 1;

                    return makeCampaign("paused");
                  }),
                putBackBatch: () => Effect.void,
                queuedBatch: () =>
                  Effect.succeed(Option.some(makeBatch(recipients))),
                recordOutcomesBatch: (_id, outcomes) =>
                  Effect.succeed({
                    autoPaused: Option.none(),
                    recordedSent: outcomes.filter((o) => "sent" in o).length,
                  }),
                settleBatch: () => Effect.succeed({ unsettled: false }),
              })
            )
          )
        );

        assert.strictEqual(sentCount, 1);
        assert.strictEqual(pauseCalls, 1);

        let accountPoolSent = 0;
        let accountPoolPaused = 0;

        yield* handleQueueMessage(
          new SendCampaignBatch({
            batch: 0,
            campaignId: CAMPAIGN_ID,
            organizationId: ORG_ID,
          }),
          1
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              idleLayers,
              Layer.succeed(DeploymentMode, { hosted: true }),
              Layer.mock(Organizations, {
                isSuspended: Effect.succeed(false),
              }),
              Layer.mock(BillingAccounts, {
                checkSendVolume: () =>
                  Effect.fail(
                    new PlanVolumeLimitReached({
                      allowance: 10_000,
                      limit: 11_000,
                      plan: "starter",
                      scope: "account",
                      sentCount: 11_000,
                    })
                  ),
                isCurrentOrganizationReadOnly: Effect.succeed(false),
                planStatusForOrganization: () => Effect.succeed(Option.none()),
                recordAcceptedSends: (count) =>
                  Effect.sync(() => {
                    accountPoolSent += count;

                    return Option.none();
                  }),
              }),
              Layer.mock(ProviderConnections, {
                takeSendSlot: (_id, _interval, now) =>
                  Effect.succeed(Option.some(now)),
                takeSendSlots: (_id, _interval, count, now) =>
                  Effect.succeed(Option.some({ count, firstSlot: now })),
                withCredentials: () => Effect.succeed(smtpOpened),
              }),
              Layer.mock(SmtpProvider, {
                send: () => Effect.succeed({ messageId: "smtp-msg" }),
              }),
              Layer.mock(Campaigns, {
                claimBatch: (_id, ids) =>
                  Effect.succeed(
                    new Map(ids.map((id) => [id, "consents" as const]))
                  ),
                pause: () =>
                  Effect.sync(() => {
                    accountPoolPaused += 1;

                    return makeCampaign("paused");
                  }),
                putBackBatch: () => Effect.void,
                queuedBatch: () =>
                  Effect.succeed(
                    Option.some(makeBatch(recipients.slice(0, 2)))
                  ),
                recordOutcomesBatch: (_id, outcomes) =>
                  Effect.succeed({
                    autoPaused: Option.none(),
                    recordedSent: outcomes.filter((o) => "sent" in o).length,
                  }),
                settleBatch: () => Effect.succeed({ unsettled: false }),
              })
            )
          )
        );

        assert.strictEqual(accountPoolSent, 2);
        assert.strictEqual(accountPoolPaused, 0);

        const enqueuedMessages: QueueMessage[] = [];
        let snapshotPaused = 0;

        yield* handleQueueMessage(
          new PrepareCampaignSnapshot({
            campaignId: CAMPAIGN_ID,
            organizationId: ORG_ID,
          }),
          1
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              idleLayers,
              Layer.succeed(DeploymentMode, { hosted: true }),
              Layer.mock(Organizations, { isSuspended: Effect.succeed(false) }),
              Layer.mock(BillingAccounts, {
                checkSendVolume: () =>
                  Effect.fail(
                    new PlanVolumeLimitReached({
                      allowance: 1000,
                      limit: 1000,
                      plan: "agency",
                      scope: "organization",
                      sentCount: 1000,
                    })
                  ),
                isCurrentOrganizationReadOnly: Effect.succeed(false),
                planStatusForOrganization: () => Effect.succeed(Option.none()),
              }),
              Layer.mock(Queue, {
                enqueue: (messages) =>
                  Effect.sync(() => {
                    enqueuedMessages.push(...messages);
                  }),
              }),
              Layer.mock(Campaigns, {
                pause: () =>
                  Effect.sync(() => {
                    snapshotPaused += 1;

                    return makeCampaign("paused");
                  }),
                prepareSnapshotChunk: (
                  _id,
                  _batchSize,
                  _enqueueContinue,
                  enqueueInitialBatches
                ) =>
                  enqueueInitialBatches([0, 1]).pipe(
                    Effect.as(Option.some(makeCampaign("sending")))
                  ),
              })
            )
          )
        );

        assert.lengthOf(enqueuedMessages, 0);
        assert.strictEqual(snapshotPaused, 1);
      })
  );

  it.effect(
    "delegates read-only snapshot cancellation to prepareSnapshotChunk instead of cancelling paused or sending Campaigns directly",
    () =>
      Effect.gen(function* delegatesReadOnlySnapshotCancellation() {
        let cancelledCount = 0;
        let prepareChunkCalls = 0;

        yield* handleQueueMessage(
          new PrepareCampaignSnapshot({
            campaignId: CAMPAIGN_ID,
            organizationId: ORG_ID,
          }),
          1
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              idleLayers,
              Layer.succeed(DeploymentMode, { hosted: true }),
              Layer.mock(Organizations, { isSuspended: Effect.succeed(false) }),
              Layer.mock(BillingAccounts, {
                checkSendVolume: () => Effect.void,
                isCurrentOrganizationReadOnly: Effect.succeed(true),
                planStatusForOrganization: () => Effect.succeed(Option.none()),
              }),
              Layer.mock(Campaigns, {
                cancel: () =>
                  Effect.sync(() => {
                    cancelledCount += 1;

                    return makeCampaign("cancelled");
                  }),
                prepareSnapshotChunk: () => {
                  prepareChunkCalls += 1;

                  return Effect.succeed(Option.none());
                },
              })
            )
          )
        );

        assert.strictEqual(cancelledCount, 0);
        assert.strictEqual(prepareChunkCalls, 1);
      })
  );

  it.effect(
    "flushes buffered streaming outcomes and puts back claimed unsent readyQueue recipients on mid-pool defect and interruption",
    () =>
      Effect.gen(function* flushesStreamingPoolOnDefectAndInterrupt() {
        const recipients = Array.from({ length: 8 }, (_, index) => ({
          clickProfilingAllowed: null,
          contactId: ContactIdSchema.make(
            `cnt_01h455vb4pex5vsknk084sn02${String(index)}`
          ),
          email: `user${index}@example.com`,
          fields: {},
          openPixelAllowed: null,
        }));

        const recordedIds: ContactId[] = [];
        const putBackIds: ContactId[] = [];
        let claimCalls = 0;

        const defectExit = yield* handleQueueMessage(
          new SendCampaignBatch({
            batch: 1,
            campaignId: CAMPAIGN_ID,
            organizationId: ORG_ID,
          }),
          1
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              idleLayers,
              Layer.succeed(DeploymentMode, { hosted: false }),
              Layer.mock(Organizations, { isSuspended: Effect.succeed(false) }),
              Layer.mock(ProviderConnections, {
                takeSendSlots: (_id, _interval, count, now) =>
                  Effect.succeed(Option.some({ count, firstSlot: now })),
                withCredentials: () => Effect.succeed(smtpOpened),
              }),
              Layer.mock(SmtpProvider, {
                send: () => Effect.succeed({ messageId: "smtp-msg" }),
              }),
              Layer.mock(Campaigns, {
                claimBatch: (_id, ids) =>
                  Effect.suspend(() => {
                    claimCalls += 1;

                    if (claimCalls === 2) {
                      return Effect.die(new Error("transient db defect"));
                    }

                    return Effect.succeed(
                      new Map(ids.map((id) => [id, "consents" as const]))
                    );
                  }),
                putBackBatch: (_id, ids) =>
                  Effect.sync(() => {
                    putBackIds.push(...ids);
                  }),
                queuedBatch: () =>
                  Effect.succeed(Option.some(makeBatch(recipients))),
                recordOutcomesBatch: (
                  _id,
                  outcomes: readonly RecipientOutcome[]
                ) =>
                  Effect.sync(() => {
                    for (const outcome of outcomes) {
                      recordedIds.push(outcome.contactId);
                    }

                    return {
                      autoPaused: Option.none(),
                      recordedSent: outcomes.length,
                    };
                  }),
                settleBatch: () => Effect.succeed({ unsettled: false }),
              })
            )
          ),
          Effect.exit
        );

        assert.isTrue(Exit.isFailure(defectExit));
        assert.isAbove(recordedIds.length, 0);

        const interruptRecorded: ContactId[] = [];
        const interruptPutBacks: ContactId[] = [];
        const firstSentGate = yield* Deferred.make<boolean>();
        const holdGate = yield* Deferred.make<boolean>();
        let sendCalls = 0;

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
              idleLayers,
              Layer.succeed(DeploymentMode, { hosted: false }),
              Layer.mock(Organizations, { isSuspended: Effect.succeed(false) }),
              Layer.mock(ProviderConnections, {
                takeSendSlots: (_id, _interval, count, now) =>
                  Effect.succeed(Option.some({ count, firstSlot: now })),
                withCredentials: () => Effect.succeed(smtpOpened),
              }),
              Layer.mock(SmtpProvider, {
                send: () =>
                  Effect.gen(function* controlledSend() {
                    sendCalls += 1;

                    if (sendCalls === 1) {
                      yield* Deferred.succeed(firstSentGate, true);

                      return { messageId: "smtp-first" };
                    }

                    yield* Deferred.await(holdGate);

                    return { messageId: "smtp-held" };
                  }),
              }),
              Layer.mock(Campaigns, {
                claimBatch: (_id, ids) =>
                  Effect.succeed(
                    new Map(ids.map((id) => [id, "consents" as const]))
                  ),
                putBackBatch: (_id, ids) =>
                  Effect.sync(() => {
                    interruptPutBacks.push(...ids);
                  }),
                queuedBatch: () =>
                  Effect.succeed(
                    Option.some(makeBatch(recipients.slice(0, 4)))
                  ),
                recordOutcomesBatch: (
                  _id,
                  outcomes: readonly RecipientOutcome[]
                ) =>
                  Effect.sync(() => {
                    for (const outcome of outcomes) {
                      interruptRecorded.push(outcome.contactId);
                    }

                    return {
                      autoPaused: Option.none(),
                      recordedSent: outcomes.length,
                    };
                  }),
                settleBatch: () => Effect.succeed({ unsettled: false }),
              })
            )
          ),
          Effect.forkChild
        );

        yield* Deferred.await(firstSentGate);
        yield* Effect.yieldNow;
        yield* Effect.yieldNow;
        yield* Fiber.interrupt(fiber);

        assert.lengthOf(interruptRecorded, 1);

        const readyQueuePutBacks: ContactId[] = [];
        let readyQueueSendCalls = 0;

        const readyDefectExit = yield* handleQueueMessage(
          new SendCampaignBatch({
            batch: 1,
            campaignId: CAMPAIGN_ID,
            organizationId: ORG_ID,
          }),
          1
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              idleLayers,
              Layer.succeed(DeploymentMode, { hosted: false }),
              Layer.mock(Organizations, { isSuspended: Effect.succeed(false) }),
              Layer.mock(ProviderConnections, {
                takeSendSlots: (_id, _interval, count, now) =>
                  Effect.succeed(Option.some({ count, firstSlot: now })),
                withCredentials: () => Effect.succeed(smtpOpened),
              }),
              Layer.mock(SmtpProvider, {
                send: () =>
                  Effect.suspend(() => {
                    readyQueueSendCalls += 1;

                    if (readyQueueSendCalls === 1) {
                      return Effect.die(new Error("mid-send defect"));
                    }

                    return Effect.succeed({ messageId: "smtp-msg" });
                  }),
              }),
              Layer.mock(Campaigns, {
                claimBatch: (_id, ids) =>
                  Effect.succeed(
                    new Map(ids.map((id) => [id, "consents" as const]))
                  ),
                putBackBatch: (_id, ids) =>
                  Effect.sync(() => {
                    readyQueuePutBacks.push(...ids);
                  }),
                queuedBatch: () =>
                  Effect.succeed(
                    Option.some(makeBatch(recipients.slice(0, 4)))
                  ),
                recordOutcomesBatch: () =>
                  Effect.succeed({
                    autoPaused: Option.none(),
                    recordedSent: 0,
                  }),
                settleBatch: () => Effect.succeed({ unsettled: false }),
              })
            )
          ),
          Effect.exit
        );

        assert.isTrue(Exit.isFailure(readyDefectExit));
        assert.isAbove(readyQueuePutBacks.length, 0);
      })
  );

  it.effect(
    "emits email.bounced outbound webhook for synchronous SMTP SendBounced during SendCampaignBatch",
    () =>
      Effect.gen(function* emitsCampaignSyncBounceWebhook() {
        const contactId = ContactIdSchema.make(
          "cnt_01h455vb4pex5vsknk084sn02q"
        );

        const emitted: {
          readonly event: OutboundWebhookEvent;
          readonly payload: OutboundWebhookPayload;
        }[] = [];

        yield* handleQueueMessage(
          new SendCampaignBatch({
            batch: 0,
            campaignId: CAMPAIGN_ID,
            organizationId: ORG_ID,
          }),
          1
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              idleLayers,
              Layer.succeed(DeploymentMode, { hosted: false }),
              Layer.mock(Organizations, { isSuspended: Effect.succeed(false) }),
              Layer.mock(ProviderConnections, {
                takeSendSlot: (_id, _interval, now) =>
                  Effect.succeed(Option.some(now)),
                takeSendSlots: (_id, _interval, count, now) =>
                  Effect.succeed(Option.some({ count, firstSlot: now })),
                withCredentials: () => Effect.succeed(smtpOpened),
              }),
              Layer.mock(SmtpProvider, {
                send: () =>
                  Effect.fail(
                    new SendBounced({
                      failed: new SendFailed({
                        detail: "550 5.1.1 User unknown",
                        reason: "rejected",
                      }),
                      kind: "hard-bounce",
                    })
                  ),
              }),
              Layer.mock(OutboundWebhooks, {
                activeSubscribedEvents: (events) =>
                  Effect.succeed(new Set(events)),
                createDeliveriesForEvent: (event, payload) =>
                  Effect.sync(() => {
                    emitted.push({ event, payload });

                    return 1;
                  }),
              }),
              Layer.mock(Queue, { enqueue: () => Effect.void }),
              Layer.mock(Campaigns, {
                claimBatch: (_id, ids) =>
                  Effect.succeed(
                    new Map(ids.map((id) => [id, "consents" as const]))
                  ),
                putBackBatch: () => Effect.void,
                queuedBatch: () =>
                  Effect.succeed(
                    Option.some(
                      makeBatch([
                        {
                          clickProfilingAllowed: null,
                          contactId,
                          email: "bounced@example.com",
                          fields: {},
                          openPixelAllowed: null,
                        },
                      ])
                    )
                  ),
                recordOutcomesBatch: () =>
                  Effect.succeed({
                    autoPaused: Option.none(),
                    recordedSent: 0,
                  }),
                settleBatch: () => Effect.succeed({ unsettled: false }),
              })
            )
          )
        );

        assert.lengthOf(emitted, 1);
        assert.strictEqual(emitted[0]?.event, "email.bounced");
        assert.deepStrictEqual(emitted[0]?.payload.data, {
          campaignId: CAMPAIGN_ID,
          contactId,
          kind: "hard-bounce",
          recipient: "bounced@example.com",
          source: "campaign",
        });
      })
  );

  it.effect(
    "attaches mailboxProvider on SMTP outcomes while bounding claims to worker concurrency (4)",
    () =>
      Effect.gen(function* verifyUnthrottledSmtpMailboxProvider() {
        const contactIds = Array.from({ length: 10 }, (_, index) =>
          ContactIdSchema.make(
            `cnt_01h455vb4pex5vsknk084sn0${String(index).padStart(2, "0")}`
          )
        );

        const unthrottledSmtp: ProviderConnectionWithCredentials = {
          connection: new SmtpConnection({
            bounceMailbox: null,
            createdAt: DateTime.makeUnsafe("2026-01-01T00:00:00Z"),
            defaultForCampaigns: true,
            defaultForTransactional: true,
            emailsPerMinute: null,
            from: { email: "news@acme.example", name: "Acme" },
            id: CONN_ID,
            name: "Unthrottled SMTP",
            provider: "smtp",
            signsIn: false,
            smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
            webhookConfigured: false,
          }),
          credentials: Option.none(),
          provider: "smtp",
        };

        const claimedSizes: number[] = [];
        const recordedSizes: number[] = [];
        const recordedProviders: (string | undefined)[] = [];
        let activeSends = 0;
        let maxActiveSends = 0;

        const recipients = contactIds.map((contactId, index) => ({
          clickProfilingAllowed: null,
          contactId,
          email:
            index % 2 === 0
              ? `user${index}@gmail.com`
              : `user${index}@example.com`,
          fields: {},
          openPixelAllowed: null,
        }));

        const fiber = yield* handleQueueMessage(
          new SendCampaignBatch({
            batch: 0,
            campaignId: CAMPAIGN_ID,
            organizationId: ORG_ID,
          }),
          1
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              idleLayers,
              Layer.succeed(DeploymentMode, { hosted: false }),
              Layer.mock(Organizations, { isSuspended: Effect.succeed(false) }),
              Layer.mock(Queue, { enqueue: () => Effect.void }),
              Layer.mock(ProviderConnections, {
                withCredentials: () => Effect.succeed(unthrottledSmtp),
              }),
              Layer.mock(SmtpProvider, {
                send: () =>
                  Effect.gen(function* simulatePooledSend() {
                    activeSends += 1;
                    maxActiveSends = Math.max(maxActiveSends, activeSends);
                    yield* Effect.sleep("20 millis");
                    activeSends -= 1;

                    return { messageId: "smtp-msg" };
                  }),
              }),
              Layer.mock(Campaigns, {
                claimBatch: (_id, ids) =>
                  Effect.sync(() => {
                    claimedSizes.push(ids.length);

                    return new Map(ids.map((id) => [id, "consents" as const]));
                  }),
                putBackBatch: () => Effect.void,
                queuedBatch: () =>
                  Effect.succeed(Option.some(makeBatch(recipients))),
                recordOutcomesBatch: (_id, outcomes) =>
                  Effect.sync(() => {
                    recordedSizes.push(outcomes.length);

                    for (const outcome of outcomes) {
                      recordedProviders.push(outcome.mailboxProvider);
                    }

                    return {
                      autoPaused: Option.none(),
                      recordedSent: outcomes.filter((o) => "sent" in o).length,
                    };
                  }),
                settleBatch: () => Effect.succeed({ unsettled: false }),
              })
            )
          ),
          Effect.forkChild
        );

        yield* TestClock.adjust("2 seconds");
        yield* Fiber.join(fiber);

        assert.deepStrictEqual(claimedSizes, [1, 4, 4, 1]);
        assert.deepStrictEqual(recordedSizes, [1, 4, 4, 1]);
        assert.isAtMost(maxActiveSends, 4);
        assert.strictEqual(
          recordedProviders.filter((provider) => provider === "gmail").length,
          5
        );
        assert.strictEqual(
          recordedProviders.filter((provider) => provider === "other").length,
          5
        );
      })
  );
});
