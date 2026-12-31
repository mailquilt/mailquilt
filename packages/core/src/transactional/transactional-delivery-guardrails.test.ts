import { assert, describe, it } from "@effect/vitest";
import {
  OrganizationIdSchema,
  PlanVolumeLimitReached,
  ProviderConnectionIdSchema,
  SendFailed,
  TransactionalMessageIdSchema,
} from "@repo/domain";
import type { OutboundWebhookEvent } from "@repo/domain";
import { DateTime, Effect, Fiber, Layer, Option, Ref } from "effect";
import { TestClock } from "effect/testing";

import { BillingAccounts } from "../billing/billing.ts";
import { DeploymentMode } from "../instance/instance-config.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { OutboundWebhooks } from "../outbound-webhooks/outbound-webhooks.ts";
import type { OutboundWebhookPayload } from "../outbound-webhooks/outbound-webhooks.ts";
import { RecordingLettermintProviderLive } from "../providers/lettermint/lettermint-outbox.ts";
import { RecordingMailgunProviderLive } from "../providers/mailgun/mailgun-outbox.ts";
import { RecordingPostmarkProviderLive } from "../providers/postmark/postmark-outbox.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import { SendBounced } from "../providers/send-errors.ts";
import type { RejectedRecipient } from "../providers/send-errors.ts";
import { RecordingSendGridProviderLive } from "../providers/sendgrid/sendgrid-outbox.ts";
import { RecordingSesProviderLive } from "../providers/ses/ses-outbox.ts";
import { SmtpProvider } from "../providers/smtp/smtp-provider.ts";
import { Queue } from "../queue/queue.ts";
import { SignedTokens } from "../security/signed-tokens.ts";
import { SendTransactionalMessage } from "./send-transactional-message.ts";
import {
  deliverTransactionalMessage,
  TransactionalMessages,
} from "./transactional-messages.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const CONN_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const MSG_ID = TransactionalMessageIdSchema.make(
  "trx_01h455vb4pex5vsknk084sn02q"
);

const NOW = DateTime.makeUnsafe("2026-12-31T00:00:00.000Z");

const smtpConnection = {
  connection: {
    bounceMailbox: null,
    createdAt: NOW,
    defaultForCampaigns: false,
    defaultForTransactional: true,
    emailsPerMinute: 60,
    from: { email: "noreply@acme.example", name: "Acme" },
    id: CONN_ID,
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

const EMPTY_EMAILS: readonly string[] = [];

const makeQueuedMessage = (ccEmails: readonly string[] = EMPTY_EMAILS) => ({
  attachments: null,
  bccEmails: EMPTY_EMAILS,
  ccEmails,
  claimedAt: null,
  customHeaders: {},
  fromEmail: "noreply@acme.example",
  fromName: "Acme",
  html: "<p>Receipt</p>",
  id: MSG_ID,
  providerConnectionId: CONN_ID,
  replyTo: null,
  sandbox: false,
  scheduledFor: null,
  status: "queued" as const,
  subject: "Receipt",
  text: "Receipt",
  toEmail: "alice@example.com",
});

const recordingProviders = Layer.mergeAll(
  RecordingSesProviderLive,
  RecordingMailgunProviderLive,
  RecordingLettermintProviderLive,
  RecordingPostmarkProviderLive,
  RecordingSendGridProviderLive
);

const runPostSleepBillingCase = (mode: "read_only" | "quota") =>
  Effect.gen(function* runCase() {
    let readOnlyChecks = 0;
    let volumeChecks = 0;
    let sendCalls = 0;
    const recordedFailures: SendFailed[] = [];

    const env = Layer.mergeAll(
      Layer.succeed(CurrentOrganization, { id: ORG_ID }),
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
      Layer.mock(SignedTokens, {
        sign: () => Effect.succeed("signed-feedback-token"),
      }),
      Layer.mock(TransactionalMessages, {
        claim: () => Effect.succeed("claimed" as const),
        loadForDelivery: () => Effect.succeed(Option.some(makeQueuedMessage())),
        recordFailed: (_id, failure) =>
          Effect.sync(() => {
            recordedFailures.push(failure);

            return true;
          }),
        recordSent: () => Effect.die("Should not mark sent"),
      }),
      Layer.mock(ProviderConnections, {
        takeSendSlot: (_id, _interval, now) =>
          Effect.succeed(Option.some(DateTime.add(now, { seconds: 5 }))),
        withCredentials: () => Effect.succeed(smtpConnection),
      }),
      Layer.mock(SmtpProvider, {
        send: () =>
          Effect.sync(() => {
            sendCalls += 1;

            return { messageId: "smtp-1" };
          }),
      }),
      Layer.mock(OutboundWebhooks, {
        createDeliveriesForEvent: () => Effect.succeed(0),
      }),
      Layer.mock(Queue, { enqueue: () => Effect.void }),
      recordingProviders
    );

    const fiber = yield* deliverTransactionalMessage(
      new SendTransactionalMessage({
        messageId: MSG_ID,
        organizationId: ORG_ID,
      }),
      1
    ).pipe(Effect.provide(env), Effect.forkChild);

    yield* TestClock.adjust("6 seconds");
    yield* Fiber.join(fiber);

    return {
      readOnlyChecks,
      recordedFailures,
      sendCalls,
      volumeChecks,
    };
  });

describe("Transactional Messages bounce webhooks and post-sleep billing rechecks", () => {
  it.effect(
    "emits transactional.failed, transactional.bounced, and email.bounced on synchronous SMTP SendBounced for single and multi-recipient sends",
    () =>
      Effect.gen(function* emitsAllRejectedSyncBounces() {
        const runCase = (
          ccEmails: readonly string[],
          rejectedRecipients?: readonly RejectedRecipient[]
        ) =>
          Effect.gen(function* runBounceCase() {
            const emitted = yield* Ref.make<
              readonly {
                readonly event: OutboundWebhookEvent;
                readonly payload: OutboundWebhookPayload;
              }[]
            >([]);

            const env = Layer.mergeAll(
              Layer.succeed(CurrentOrganization, { id: ORG_ID }),
              Layer.mock(SignedTokens, {
                sign: () => Effect.succeed("signed-feedback-token"),
              }),
              Layer.mock(TransactionalMessages, {
                claim: () => Effect.succeed("claimed" as const),
                loadForDelivery: () =>
                  Effect.succeed(Option.some(makeQueuedMessage(ccEmails))),
                recordFailed: () => Effect.succeed(true),
                recordSent: () => Effect.die("Should not mark sent"),
              }),
              Layer.mock(ProviderConnections, {
                takeSendSlot: (_id, _interval, now) =>
                  Effect.succeed(Option.some(now)),
                withCredentials: () => Effect.succeed(smtpConnection),
              }),
              Layer.mock(SmtpProvider, {
                send: () => {
                  const failed = new SendFailed({
                    detail: "550 5.1.1 User unknown",
                    reason: "rejected",
                  });

                  return Effect.fail(
                    rejectedRecipients === undefined
                      ? new SendBounced({ failed, kind: "hard-bounce" })
                      : new SendBounced({
                          failed,
                          kind: "hard-bounce",
                          rejectedRecipients,
                        })
                  );
                },
              }),
              Layer.mock(OutboundWebhooks, {
                createDeliveriesForEvent: (event, payload) =>
                  Ref.update(emitted, (list) => [
                    ...list,
                    { event, payload },
                  ]).pipe(Effect.as(1)),
              }),
              Layer.mock(Queue, { enqueue: () => Effect.void }),
              recordingProviders
            );

            yield* deliverTransactionalMessage(
              new SendTransactionalMessage({
                messageId: MSG_ID,
                organizationId: ORG_ID,
              }),
              1
            ).pipe(Effect.provide(env));

            return yield* Ref.get(emitted);
          });

        const singleEvents = yield* runCase([]);

        assert.deepStrictEqual(
          singleEvents.map((entry) => entry.event),
          ["transactional.failed", "transactional.bounced", "email.bounced"]
        );
        assert.deepStrictEqual(singleEvents[1]?.payload.data, {
          kind: "hard-bounce",
          messageId: MSG_ID,
          recipient: "alice@example.com",
          source: "transactional",
        });
        assert.deepStrictEqual(singleEvents[2]?.payload.data, {
          kind: "hard-bounce",
          messageId: MSG_ID,
          recipient: "alice@example.com",
          source: "transactional",
        });

        const multiEvents = yield* runCase(
          ["bob@example.com"],
          [
            {
              bounceKind: "hard-bounce",
              detail: "550 unknown",
              email: "alice@example.com",
            },
            {
              bounceKind: "soft-bounce",
              detail: "452 mailbox full",
              email: "bob@example.com",
            },
            {
              bounceKind: null,
              detail: "554 policy",
              email: "ignored@example.com",
            },
          ]
        );

        assert.deepStrictEqual(
          multiEvents.map((entry) => entry.event),
          [
            "transactional.failed",
            "transactional.bounced",
            "email.bounced",
            "transactional.bounced",
            "email.bounced",
          ]
        );
      })
  );

  it.effect(
    "rechecks billing read_only and soft-buffer quota after rate-limit slot sleep before claiming or sending",
    () =>
      Effect.gen(function* rechecksBillingAfterSleep() {
        const readOnlyResult = yield* runPostSleepBillingCase("read_only");

        assert.strictEqual(readOnlyResult.sendCalls, 0);
        assert.strictEqual(readOnlyResult.readOnlyChecks, 2);
        assert.lengthOf(readOnlyResult.recordedFailures, 1);
        assert.strictEqual(
          readOnlyResult.recordedFailures[0]?.reason,
          "failed"
        );

        const quotaResult = yield* runPostSleepBillingCase("quota");

        assert.strictEqual(quotaResult.sendCalls, 0);
        assert.strictEqual(quotaResult.volumeChecks, 2);
        assert.lengthOf(quotaResult.recordedFailures, 1);
        assert.strictEqual(quotaResult.recordedFailures[0]?.reason, "failed");
      })
  );
});
