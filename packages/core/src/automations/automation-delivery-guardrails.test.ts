import { assert, describe, it } from "@effect/vitest";
import {
  AutomationIdSchema,
  AutomationRunIdSchema,
  AutomationVersionIdSchema,
  ContactIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  PlanVolumeLimitReached,
  ProviderConnectionIdSchema,
  SendFailed,
  SendingDomainIdSchema,
  StepIdSchema,
} from "@repo/domain";
import type { OutboundWebhookEvent } from "@repo/domain";
import { DateTime, Deferred, Effect, Fiber, Layer, Option } from "effect";
import { Dns } from "effect/net";
import { TestClock } from "effect/testing";

import { BillingAccounts } from "../billing/billing.ts";
import {
  DeploymentMode,
  PublicPagesUrl,
  PublicUrl,
} from "../instance/instance-config.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import { OutboundWebhooks } from "../outbound-webhooks/outbound-webhooks.ts";
import type { OutboundWebhookPayload } from "../outbound-webhooks/outbound-webhooks.ts";
import { LettermintProvider } from "../providers/lettermint/lettermint-provider.ts";
import { MailgunProvider } from "../providers/mailgun/mailgun-provider.ts";
import { PostmarkProvider } from "../providers/postmark/postmark-provider.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import { SendBounced } from "../providers/send-errors.ts";
import { SendGridProvider } from "../providers/sendgrid/sendgrid-provider.ts";
import { SesProvider } from "../providers/ses/ses-provider.ts";
import { SmtpProvider } from "../providers/smtp/smtp-provider.ts";
import { Queue } from "../queue/queue.ts";
import { Scheduler } from "../queue/scheduler.ts";
import { SignedTokens } from "../security/signed-tokens.ts";
import { SendingDomains } from "../sending-domains/sending-domains.ts";
import { AdvanceAutomationRun } from "./advance-automation-run.ts";
import { Automations } from "./automations-port.ts";
import type { LoadedAutomationRun } from "./automations-port.ts";
import { advanceAutomationRun } from "./automations.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const AUTOMATION_ID = AutomationIdSchema.make("aut_01h455vb4pex5vsknk084sn02q");

const VERSION_ID = AutomationVersionIdSchema.make(
  "auv_01h455vb4pex5vsknk084sn02q"
);

const RUN_ID = AutomationRunIdSchema.make("aur_01h455vb4pex5vsknk084sn02q");
const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");

const CONNECTION_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const SEND_STEP_ID = StepIdSchema.make("step_send");
const REMOVE_LIST_STEP_ID = StepIdSchema.make("step_remove_list");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const NOW = DateTime.makeUnsafe("2026-12-31T00:00:00.000Z");

const makeRun = () =>
  ({
    automationId: AUTOMATION_ID,
    automationProviderConnectionId: CONNECTION_ID,
    automationStatus: "active",
    contactId: CONTACT_ID,
    currentStepId: SEND_STEP_ID,
    goal: null,
    hopDepth: 0,
    organizationName: "Acme",
    postalAddress: "123 Main St",
    runId: RUN_ID,
    status: "running",
    steps: [
      {
        document: null,
        fromEmail: "news@acme.example",
        fromName: "Acme",
        html: "<p>Hello</p>",
        id: SEND_STEP_ID,
        kind: "send",
        nextStepId: null,
        preheader: null,
        providerConnectionId: CONNECTION_ID,
        replyTo: null,
        subject: "Welcome",
        text: "Hello",
        trackClicks: false,
        trackOpens: false,
      },
    ],
    trackingDomain: null,
    trigger: {
      eventName: "signed_up",
      kind: "event_recorded",
      reEntry: "once",
    },
    triggerContext: {},
    versionId: VERSION_ID,
    wakeAt: null,
  }) satisfies LoadedAutomationRun;

const smtpOpened = {
  connection: {
    bounceMailbox: null,
    createdAt: NOW,
    defaultForCampaigns: true,
    defaultForTransactional: true,
    emailsPerMinute: 60,
    from: { email: "news@acme.example", name: "Acme" },
    id: CONNECTION_ID,
    name: "SMTP",
    provider: "smtp" as const,
    signsIn: false,
    smtp: {
      host: "smtp.acme.example",
      port: 587,
      security: "starttls" as const,
    },
    webhookConfigured: false,
  },
  credentials: Option.none(),
  provider: "smtp" as const,
};

const commonLayers = Layer.mergeAll(
  Layer.succeed(CurrentOrganization, { id: ORG_ID }),
  Layer.succeed(PublicUrl, new URL("https://mail.acme.example")),
  Layer.succeed(PublicPagesUrl, {
    origin: "https://mail.acme.example",
    separateDomain: false,
  }),
  Layer.mock(Organizations, { isSuspended: Effect.succeed(false) }),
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
          id: SendingDomainIdSchema.make("sdm_01h455vb4pex5vsknk084sn02q"),
          returnPath: null,
        });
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
  Layer.mock(SignedTokens, {
    sign: () => Effect.succeed("signed-token"),
  }),
  Layer.mock(Scheduler, {}),
  Layer.mock(SesProvider, {}),
  Layer.mock(MailgunProvider, {}),
  Layer.mock(LettermintProvider, {}),
  Layer.mock(PostmarkProvider, {}),
  Layer.mock(SendGridProvider, {})
);

const runAutomationPostSleepCase = (mode: "read_only" | "quota") =>
  Effect.gen(function* executeCase() {
    let readOnlyChecks = 0;
    let volumeChecks = 0;
    let claimCalls = 0;
    let sendCalls = 0;
    let failedCount = 0;

    const env = Layer.mergeAll(
      commonLayers,
      Layer.succeed(DeploymentMode, { hosted: true }),
      Layer.mock(BillingAccounts, {
        checkSendVolume: () =>
          Effect.suspend(() => {
            volumeChecks += 1;

            if (mode === "quota" && volumeChecks > 1) {
              return Effect.fail(
                new PlanVolumeLimitReached({
                  allowance: 1000,
                  limit: 1000,
                  plan: "starter",
                  scope: "organization",
                  sentCount: 1000,
                })
              );
            }

            return Effect.void;
          }),
        isCurrentOrganizationReadOnly: Effect.suspend(() => {
          readOnlyChecks += 1;

          return Effect.succeed(mode === "read_only" && readOnlyChecks > 1);
        }),
      }),
      Layer.mock(Automations, {
        claimSendStep: () =>
          Effect.sync(() => {
            claimCalls += 1;

            return { _tag: "not_runnable" as const };
          }),
        loadRun: () => Effect.succeed(Option.some(makeRun())),
        preflightSendStep: () => Effect.succeed({ _tag: "ready" as const }),
        recordSendStepFailed: () =>
          Effect.sync(() => {
            failedCount += 1;
          }),
      }),
      Layer.mock(ProviderConnections, {
        takeSendSlot: (_id, _interval, now) =>
          Effect.succeed(Option.some(DateTime.add(now, { seconds: 5 }))),
        withCredentials: () => Effect.succeed(smtpOpened),
      }),
      Layer.mock(SmtpProvider, {
        send: () =>
          Effect.sync(() => {
            sendCalls += 1;

            return { messageId: "smtp-1" };
          }),
      }),
      Layer.mock(Queue, { enqueue: () => Effect.void })
    );

    const fiber = yield* advanceAutomationRun(
      new AdvanceAutomationRun({
        expectedStepId: SEND_STEP_ID,
        expectedWakeAt: null,
        organizationId: ORG_ID,
        runId: RUN_ID,
      }),
      1
    ).pipe(Effect.provide(env), Effect.forkChild);

    yield* TestClock.adjust("6 seconds");
    yield* Fiber.join(fiber);

    return {
      claimCalls,
      failedCount,
      readOnlyChecks,
      sendCalls,
      volumeChecks,
    };
  });

describe("Automation Send Step bounce webhooks and post-sleep billing rechecks", () => {
  it.effect(
    "emits email.bounced outbound webhook on synchronous SMTP SendBounced",
    () =>
      Effect.gen(function* emitsAutomationSyncBounceWebhook() {
        const emitted: {
          readonly event: OutboundWebhookEvent;
          readonly payload: OutboundWebhookPayload;
        }[] = [];

        const failedRecords: unknown[] = [];

        const env = Layer.mergeAll(
          commonLayers,
          Layer.succeed(DeploymentMode, { hosted: false }),
          Layer.mock(Automations, {
            claimSendStep: () =>
              Effect.succeed({
                _tag: "claimed" as const,
                contactEmail: "bounced@example.com",
                contactFields: {},
                organizationName: "Acme",
                postalAddress: "123 Main St",
                trackingDomain: null,
                trackingDomainVerifiedAt: null,
              }),
            loadRun: () => Effect.succeed(Option.some(makeRun())),
            preflightSendStep: () => Effect.succeed({ _tag: "ready" as const }),
            recordSendStepFailed: (input) =>
              Effect.sync(() => {
                failedRecords.push(input.syncBounce);
              }),
          }),
          Layer.mock(ProviderConnections, {
            takeSendSlot: (_id, _interval, now) =>
              Effect.succeed(Option.some(now)),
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
            createDeliveriesForEvent: (event, payload) =>
              Effect.sync(() => {
                emitted.push({ event, payload });

                return 1;
              }),
          }),
          Layer.mock(Queue, { enqueue: () => Effect.void })
        );

        yield* advanceAutomationRun(
          new AdvanceAutomationRun({
            expectedStepId: SEND_STEP_ID,
            expectedWakeAt: null,
            organizationId: ORG_ID,
            runId: RUN_ID,
          }),
          1
        ).pipe(Effect.provide(env));

        assert.deepStrictEqual(failedRecords, [
          {
            contactEmail: "bounced@example.com",
            contactId: CONTACT_ID,
            kind: "hard-bounce",
          },
        ]);
        assert.lengthOf(emitted, 1);
        assert.strictEqual(emitted[0]?.event, "email.bounced");
        assert.deepStrictEqual(emitted[0]?.payload.data, {
          automationRunId: RUN_ID,
          automationStepId: SEND_STEP_ID,
          contactId: CONTACT_ID,
          kind: "hard-bounce",
          recipient: "bounced@example.com",
          source: "automation",
        });
      })
  );

  it.effect(
    "rechecks billing read_only and soft-buffer quota after rate-limit slot sleep before claiming or sending",
    () =>
      Effect.gen(function* rechecksAfterSleep() {
        const readOnly = yield* runAutomationPostSleepCase("read_only");

        assert.strictEqual(readOnly.readOnlyChecks, 2);
        assert.strictEqual(readOnly.claimCalls, 0);
        assert.strictEqual(readOnly.sendCalls, 0);
        assert.strictEqual(readOnly.failedCount, 0);

        const quota = yield* runAutomationPostSleepCase("quota");

        assert.strictEqual(quota.volumeChecks, 2);
        assert.strictEqual(quota.claimCalls, 0);
        assert.strictEqual(quota.sendCalls, 0);
        assert.strictEqual(quota.failedCount, 1);
      })
  );

  it.effect(
    "completes post-send recordSendStepSent uninterruptibly if the fiber is interrupted after sendThrough returns (S18-1)",
    () =>
      Effect.gen(function* finishesRecordingWhenInterrupted() {
        const recordingStarted = yield* Deferred.make<boolean>();
        const allowCommit = yield* Deferred.make<boolean>();
        const recordedMessageIds: string[] = [];
        let releaseCalls = 0;

        const env = Layer.mergeAll(
          commonLayers,
          Layer.succeed(DeploymentMode, { hosted: false }),
          Layer.mock(Automations, {
            claimSendStep: () =>
              Effect.succeed({
                _tag: "claimed" as const,
                contactEmail: "ada@example.com",
                contactFields: {},
                organizationName: "Acme",
                postalAddress: "123 Main St",
                trackingDomain: null,
                trackingDomainVerifiedAt: null,
              }),
            loadRun: () => Effect.succeed(Option.some(makeRun())),
            preflightSendStep: () => Effect.succeed({ _tag: "ready" as const }),
            recordSendStepSent: (input) =>
              Effect.gen(function* commitUninterruptibly() {
                yield* Deferred.succeed(recordingStarted, true);
                yield* Deferred.await(allowCommit);
                recordedMessageIds.push(input.providerMessageId);

                return false;
              }),
            releaseSendStepClaim: () =>
              Effect.sync(() => {
                releaseCalls += 1;
              }),
          }),
          Layer.mock(ProviderConnections, {
            takeSendSlot: (_id, _interval, now) =>
              Effect.succeed(Option.some(now)),
            withCredentials: () => Effect.succeed(smtpOpened),
          }),
          Layer.mock(SmtpProvider, {
            send: () => Effect.succeed({ messageId: "smtp_msg_unint_1" }),
          }),
          Layer.mock(OutboundWebhooks, {}),
          Layer.mock(Queue, { enqueue: () => Effect.void })
        );

        const worker = yield* Effect.forkChild(
          advanceAutomationRun(
            new AdvanceAutomationRun({
              expectedStepId: SEND_STEP_ID,
              expectedWakeAt: null,
              organizationId: ORG_ID,
              runId: RUN_ID,
            }),
            1
          ).pipe(Effect.provide(env))
        );

        yield* Deferred.await(recordingStarted);

        const interruptFiber = yield* Effect.forkChild(Fiber.interrupt(worker));
        yield* Effect.yieldNow;
        yield* Deferred.succeed(allowCommit, true);
        yield* Fiber.await(interruptFiber);

        assert.deepStrictEqual(recordedMessageIds, ["smtp_msg_unint_1"]);
        assert.strictEqual(releaseCalls, 0);
      })
  );

  it.effect(
    "emits contact.unsubscribed outbound webhook only when remove_from_list changes subscription state (S18-3)",
    () =>
      Effect.gen(function* emitsRemoveFromListUnsubscribeWebhook() {
        const emitted: {
          readonly event: OutboundWebhookEvent;
          readonly payload: OutboundWebhookPayload;
        }[] = [];

        let changed = true;

        const removeListRun: LoadedAutomationRun = {
          ...makeRun(),
          currentStepId: REMOVE_LIST_STEP_ID,
          steps: [
            {
              id: REMOVE_LIST_STEP_ID,
              kind: "remove_from_list",
              listId: LIST_ID,
              nextStepId: null,
            },
          ],
        };

        const env = Layer.mergeAll(
          commonLayers,
          Layer.succeed(DeploymentMode, { hosted: false }),
          Layer.mock(Automations, {
            executeListStep: () =>
              Effect.succeed({
                _tag: "applied" as const,
                changed,
                contactEmail: "ada@example.com",
                pendingConfirmation: false,
              }),
            loadRun: () => Effect.succeed(Option.some(removeListRun)),
          }),
          Layer.mock(ProviderConnections, {}),
          Layer.mock(SmtpProvider, {}),
          Layer.mock(OutboundWebhooks, {
            createDeliveriesForEvent: (event, payload) =>
              Effect.sync(() => {
                emitted.push({ event, payload });

                return 1;
              }),
          }),
          Layer.mock(Queue, { enqueue: () => Effect.void })
        );

        yield* advanceAutomationRun(
          new AdvanceAutomationRun({
            expectedStepId: REMOVE_LIST_STEP_ID,
            expectedWakeAt: null,
            organizationId: ORG_ID,
            runId: RUN_ID,
          }),
          1
        ).pipe(Effect.provide(env));

        assert.lengthOf(emitted, 1);
        assert.strictEqual(emitted[0]?.event, "contact.unsubscribed");
        assert.deepStrictEqual(emitted[0]?.payload.data, {
          contactId: CONTACT_ID,
          email: "ada@example.com",
          listId: LIST_ID,
        });

        changed = false;

        yield* advanceAutomationRun(
          new AdvanceAutomationRun({
            expectedStepId: REMOVE_LIST_STEP_ID,
            expectedWakeAt: null,
            organizationId: ORG_ID,
            runId: RUN_ID,
          }),
          1
        ).pipe(Effect.provide(env));

        assert.lengthOf(emitted, 1);
      })
  );
});
