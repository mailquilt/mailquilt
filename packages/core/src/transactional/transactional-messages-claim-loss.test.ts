import { assert, describe, it } from "@effect/vitest";
import {
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  SendFailed,
  TransactionalMessageIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option } from "effect";

import { BillingAccounts } from "../billing/billing.ts";
import { DeploymentMode } from "../instance/instance-config.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { OutboundWebhooks } from "../outbound-webhooks/outbound-webhooks.ts";
import { RecordingLettermintProviderLive } from "../providers/lettermint/lettermint-outbox.ts";
import { RecordingMailgunProviderLive } from "../providers/mailgun/mailgun-outbox.ts";
import { RecordingPostmarkProviderLive } from "../providers/postmark/postmark-outbox.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import { RecordingSendGridProviderLive } from "../providers/sendgrid/sendgrid-outbox.ts";
import { RecordingSesProviderLive } from "../providers/ses/ses-outbox.ts";
import { RecordingSmtpProviderLive } from "../providers/smtp/smtp-outbox.ts";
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

const NOW = DateTime.makeUnsafe("2026-12-19T12:00:00Z");

const makeLostClaimEnv = (options: {
  readonly hosted?: boolean;
  readonly onMeter?: (count: number) => void;
  readonly onRecordFailed?: () => Effect.Effect<boolean>;
  readonly onRecordSent?: () => Effect.Effect<boolean>;
  readonly onWebhook: (eventType: string) => void;
  readonly smtpLayer?: Layer.Layer<SmtpProvider>;
}) =>
  Layer.mergeAll(
    Layer.succeed(CurrentOrganization, { id: ORG_ID }),
    Layer.succeed(DeploymentMode, { hosted: options.hosted ?? false }),
    Layer.mock(BillingAccounts, {
      checkSendVolume: () => Effect.void,
      isCurrentOrganizationReadOnly: Effect.succeed(false),
      recordAcceptedSends: (count) =>
        Effect.sync(() => {
          options.onMeter?.(count);

          return Option.none();
        }),
    }),
    Layer.mock(SignedTokens, {
      sign: () => Effect.succeed("signed-feedback-token"),
    }),
    Layer.mock(TransactionalMessages, {
      claim: () => Effect.succeed("claimed" as const),
      loadForDelivery: () =>
        Effect.succeed(
          Option.some({
            attachments: null,
            bccEmails: [],
            ccEmails: [],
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
          })
        ),
      recordFailed:
        options.onRecordFailed ?? (() => Effect.die("Should not mark failed")),
      recordSent:
        options.onRecordSent ?? (() => Effect.die("Should not mark sent")),
    }),
    Layer.mock(ProviderConnections, {
      takeSendSlot: (_id, _interval, now) => Effect.succeed(Option.some(now)),
      withCredentials: () =>
        Effect.succeed({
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
        }),
    }),
    Layer.mock(OutboundWebhooks, {
      createDeliveriesForEvent: (eventType) => {
        options.onWebhook(eventType);

        return Effect.succeed(1);
      },
    }),
    Layer.mock(Queue, { enqueue: () => Effect.void }),
    options.smtpLayer ?? RecordingSmtpProviderLive,
    RecordingSesProviderLive,
    RecordingMailgunProviderLive,
    RecordingLettermintProviderLive,
    RecordingPostmarkProviderLive,
    RecordingSendGridProviderLive
  );

describe("deliverTransactionalMessage lost-claim gating", () => {
  it.effect(
    "skips outbound webhooks and hosted billing metering when recordSent reports a lost claim",
    () =>
      Effect.gen(function* skipsSideEffectsOnLostSentClaim() {
        const emittedEvents: string[] = [];
        const meteredCounts: number[] = [];
        let recordSentCalls = 0;

        const env = makeLostClaimEnv({
          hosted: true,
          onMeter: (count) => meteredCounts.push(count),
          onRecordSent: () => {
            recordSentCalls += 1;

            return Effect.succeed(false);
          },
          onWebhook: (eventType) => emittedEvents.push(eventType),
        });

        yield* deliverTransactionalMessage(
          new SendTransactionalMessage({
            messageId: MSG_ID,
            organizationId: ORG_ID,
          }),
          1
        ).pipe(Effect.provide(env));

        assert.strictEqual(recordSentCalls, 1);
        assert.deepStrictEqual(emittedEvents, []);
        assert.deepStrictEqual(meteredCounts, []);
      })
  );

  it.effect(
    "skips transactional.failed webhook when recordFailed reports a lost claim",
    () =>
      Effect.gen(function* skipsWebhookOnLostFailedClaim() {
        const emittedEvents: string[] = [];
        let recordFailedCalls = 0;

        const env = makeLostClaimEnv({
          onRecordFailed: () => {
            recordFailedCalls += 1;

            return Effect.succeed(false);
          },
          onWebhook: (eventType) => emittedEvents.push(eventType),
          smtpLayer: Layer.mock(SmtpProvider, {
            send: () =>
              Effect.fail(
                new SendFailed({
                  detail: "550 permanent failure",
                  reason: "failed",
                })
              ),
          }),
        });

        yield* deliverTransactionalMessage(
          new SendTransactionalMessage({
            messageId: MSG_ID,
            organizationId: ORG_ID,
          }),
          1
        ).pipe(Effect.provide(env));

        assert.strictEqual(recordFailedCalls, 1);
        assert.deepStrictEqual(emittedEvents, []);
      })
  );
});
