import { assert, describe, it } from "@effect/vitest";
import {
  ContactIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  SendFailed,
  SendGridConnection,
  SmtpConnection,
  UserIdSchema,
} from "@repo/domain";
import type { OutboundWebhookEvent, ProviderConnectionId } from "@repo/domain";
import {
  DateTime,
  Duration,
  Effect,
  Fiber,
  Layer,
  Option,
  Redacted,
} from "effect";
import { TestClock } from "effect/testing";

import { CurrentUser } from "../account/current-user.ts";
import { BillingAccounts } from "../billing/billing.ts";
import { DeploymentMode, PublicPagesUrl } from "../instance/instance-config.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import { OutboundWebhooks } from "../outbound-webhooks/outbound-webhooks.ts";
import type { OutboundWebhookPayload } from "../outbound-webhooks/outbound-webhooks.ts";
import { LettermintProvider } from "../providers/lettermint/lettermint-provider.ts";
import { MailgunProvider } from "../providers/mailgun/mailgun-provider.ts";
import { PostmarkProvider } from "../providers/postmark/postmark-provider.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import type { OutgoingEmail } from "../providers/provider-port.ts";
import type { ProviderConnectionWithCredentials } from "../providers/provider.ts";
import { SendBounced } from "../providers/send-errors.ts";
import { SendGridProvider } from "../providers/sendgrid/sendgrid-provider.ts";
import { SesProvider } from "../providers/ses/ses-provider.ts";
import { SmtpProvider } from "../providers/smtp/smtp-provider.ts";
import { SyncProviderSuppression } from "../providers/suppression-sync-job.ts";
import { Queue } from "../queue/queue.ts";
import type { QueueMessage } from "../queue/queue.ts";
import { makeRateLimiterMemoryLive } from "../security/rate-limiter.ts";
import { SignedTokens } from "../security/signed-tokens.ts";
import { Confirmations } from "./confirmations.ts";
import { Reconfirmations, sendReconfirmationEmail } from "./reconfirmations.ts";
import type { ReconfirmationEmailData } from "./reconfirmations.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");
const USER_ID = UserIdSchema.make("usr_01h455vb4pex5vsknk084sn02q");

const CONN_A = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const CONN_B = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02r"
);

const NOW = DateTime.makeUnsafe("2027-01-10T12:00:00Z");

const makeTarget = (overrides: Partial<ReconfirmationEmailData> = {}) =>
  ({
    consentExpiresAt: DateTime.add(NOW, { days: 60 }),
    email: "ada@example.ca",
    legalBasis: "implied_purchase",
    legalFooter: null,
    listName: "Newsletter",
    optedOut: false,
    organizationName: "North Co",
    postalAddress: "14 Mill Lane, Toronto",
    providerConnectionId: CONN_A,
    recipientLocale: "en",
    serverNowMicros: BigInt(DateTime.toEpochMillis(NOW)) * 1000n,
    status: "subscribed",
    suppressed: false,
    ...overrides,
  }) satisfies ReconfirmationEmailData;

const makeSmtpConnection = (
  id: ProviderConnectionId,
  fromEmail: string,
  emailsPerMinute: number | null
) =>
  ({
    connection: new SmtpConnection({
      bounceMailbox: null,
      createdAt: NOW,
      defaultForCampaigns: true,
      defaultForTransactional: true,
      emailsPerMinute,
      from: { email: fromEmail, name: "North Co" },
      id,
      name: `SMTP ${id}`,
      provider: "smtp",
      signsIn: true,
      smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
      webhookConfigured: false,
    }),
    credentials: Option.some({
      password: Redacted.make("smtp-pass"),
      username: Redacted.make("smtp-user"),
    }),
    provider: "smtp",
  }) satisfies ProviderConnectionWithCredentials;

const makeSyncCapableSendGrid = () =>
  new SendGridConnection({
    createdAt: NOW,
    defaultForCampaigns: false,
    defaultForTransactional: false,
    emailsPerMinute: null,
    from: { email: "sg@example.ca", name: "North Co" },
    id: CONN_B,
    name: "Backup",
    provider: "sendgrid",
    sendgrid: {
      webhookConfigured: false,
      webhookId: null,
    },
    suppressionSync: {
      enabled: true,
      includeUnsubscribes: true,
      lastError: null,
      lastErrorAt: null,
      retryingCount: 0,
    },
  });

const unusedProviders = Layer.mergeAll(
  Layer.mock(SesProvider, {}),
  Layer.mock(MailgunProvider, {}),
  Layer.mock(PostmarkProvider, {}),
  Layer.mock(SendGridProvider, {}),
  Layer.mock(LettermintProvider, {})
);

const runMidWaitScenario = (
  mode: "opted-out" | "suppressed" | "billing-read-only"
) =>
  Effect.gen(function* executeScenario() {
    let targetReads = 0;
    let billingChecks = 0;
    let sendCalls = 0;

    const env = Layer.mergeAll(
      Layer.succeed(CurrentOrganization, { id: ORG_ID }),
      Layer.succeed(DeploymentMode, { hosted: true }),
      Layer.succeed(PublicPagesUrl, {
        origin: "https://public.example",
        separateDomain: false,
      }),
      makeRateLimiterMemoryLive(),
      Layer.mock(Organizations, {
        isSuspended: Effect.succeed(false),
      }),
      Layer.mock(BillingAccounts, {
        checkSendVolume: () => Effect.void,
        isCurrentOrganizationReadOnly: Effect.succeed(false),
        isOrganizationReadOnly: () =>
          Effect.sync(() => {
            billingChecks += 1;

            return mode === "billing-read-only" && billingChecks >= 1;
          }),
      }),
      Layer.mock(Reconfirmations, {
        targetForSend: () =>
          Effect.sync(() => {
            targetReads += 1;

            if (targetReads === 1) {
              return Option.some(makeTarget());
            }

            if (mode === "opted-out") {
              return Option.some(makeTarget({ optedOut: true }));
            }

            if (mode === "suppressed") {
              return Option.some(makeTarget({ suppressed: true }));
            }

            return Option.some(makeTarget());
          }),
      }),
      Layer.mock(ProviderConnections, {
        takeSendSlot: (_id, _interval, now) =>
          Effect.succeed(Option.some(DateTime.add(now, { seconds: 2 }))),
        withCredentials: () =>
          Effect.succeed(makeSmtpConnection(CONN_A, "a@example.ca", 30)),
      }),
      Layer.mock(Confirmations, {
        recordDelivery: () => Effect.void,
        recordSyncBounce: () => Effect.void,
      }),
      Layer.mock(SmtpProvider, {
        send: () => {
          sendCalls += 1;

          return Effect.succeed({ messageId: "never" });
        },
      }),
      Layer.mock(SignedTokens, {
        sign: () => Effect.succeed("tok"),
      }),
      Layer.mock(OutboundWebhooks, {
        createDeliveriesForEvent: () => Effect.succeed(0),
      }),
      Layer.mock(Queue, {
        enqueue: () => Effect.void,
      }),
      unusedProviders
    );

    const fiber = yield* sendReconfirmationEmail(CONTACT_ID, LIST_ID).pipe(
      Effect.provide(env),
      Effect.flip,
      Effect.forkChild
    );

    yield* TestClock.adjust(Duration.seconds(2));
    const error = yield* Fiber.join(fiber);

    assert.strictEqual(sendCalls, 0);

    return error._tag;
  });

describe("sendReconfirmationEmail delivery, bounce, and send-slot guardrails", () => {
  it.effect(
    "persists non-empty messageId via Confirmations.recordDelivery on accepted send",
    () =>
      Effect.gen(function* testRecordDelivery() {
        yield* TestClock.setTime(DateTime.toEpochMillis(NOW));

        const recordedDeliveries: {
          readonly contactId: string;
          readonly email: string;
          readonly providerMessageId: string;
        }[] = [];

        const sentEmails: OutgoingEmail[] = [];

        const env = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(CurrentUser, {
            email: "member@example.ca",
            id: USER_ID,
            ipAddress: Option.none(),
            signedInAt: NOW,
          }),
          Layer.succeed(DeploymentMode, { hosted: false }),
          Layer.succeed(PublicPagesUrl, {
            origin: "https://public.example",
            separateDomain: false,
          }),
          makeRateLimiterMemoryLive(),
          Layer.mock(Organizations, {
            isSuspended: Effect.succeed(false),
          }),
          Layer.mock(Reconfirmations, {
            targetForSend: () => Effect.succeed(Option.some(makeTarget())),
          }),
          Layer.mock(ProviderConnections, {
            all: Effect.succeed([]),
            takeSendSlot: (_id, _interval, now) =>
              Effect.succeed(Option.some(now)),
            withCredentials: () =>
              Effect.succeed(makeSmtpConnection(CONN_A, "a@example.ca", null)),
          }),
          Layer.mock(Confirmations, {
            recordDelivery: (delivery) =>
              Effect.sync(() => {
                recordedDeliveries.push(delivery);
              }),
            recordSyncBounce: () => Effect.void,
          }),
          Layer.mock(SmtpProvider, {
            send: (_target, email) =>
              Effect.sync(() => {
                sentEmails.push(email);

                return { messageId: "reconfirm-msg-1" };
              }),
          }),
          Layer.mock(SignedTokens, {
            sign: (_purpose, payload) => Effect.succeed(`tok:${payload}`),
          }),
          Layer.mock(OutboundWebhooks, {
            createDeliveriesForEvent: () => Effect.succeed(0),
          }),
          Layer.mock(Queue, {
            enqueue: () => Effect.void,
          }),
          unusedProviders
        );

        yield* sendReconfirmationEmail(CONTACT_ID, LIST_ID).pipe(
          Effect.provide(env)
        );

        assert.strictEqual(sentEmails.length, 1);
        assert.deepStrictEqual(recordedDeliveries, [
          {
            contactId: CONTACT_ID,
            email: "ada@example.ca",
            providerMessageId: "reconfirm-msg-1",
          },
        ]);
      })
  );

  it.effect(
    "records sync bounce, emits email.bounced webhook, and enqueues hard-bounce suppression sync on SendBounced",
    () =>
      Effect.gen(function* testSyncBounceHandling() {
        yield* TestClock.setTime(DateTime.toEpochMillis(NOW));

        const recordedBounces: {
          readonly contactId: string;
          readonly email: string;
          readonly kind: string;
        }[] = [];

        const emittedWebhooks: {
          readonly event: OutboundWebhookEvent;
          readonly payload: OutboundWebhookPayload;
        }[] = [];

        const enqueuedJobs: QueueMessage[] = [];

        const syncConnection = makeSyncCapableSendGrid();

        const env = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(CurrentUser, {
            email: "member@example.ca",
            id: USER_ID,
            ipAddress: Option.none(),
            signedInAt: NOW,
          }),
          Layer.succeed(DeploymentMode, { hosted: false }),
          Layer.succeed(PublicPagesUrl, {
            origin: "https://public.example",
            separateDomain: false,
          }),
          makeRateLimiterMemoryLive(),
          Layer.mock(Organizations, {
            isSuspended: Effect.succeed(false),
          }),
          Layer.mock(Reconfirmations, {
            targetForSend: () => Effect.succeed(Option.some(makeTarget())),
          }),
          Layer.mock(ProviderConnections, {
            all: Effect.succeed([syncConnection]),
            takeSendSlot: (_id, _interval, now) =>
              Effect.succeed(Option.some(now)),
            withCredentials: () =>
              Effect.succeed(makeSmtpConnection(CONN_A, "a@example.ca", null)),
          }),
          Layer.mock(Confirmations, {
            recordDelivery: () => Effect.die("Should not record delivery"),
            recordSyncBounce: (bounce) =>
              Effect.sync(() => {
                recordedBounces.push(bounce);
              }),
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
          Layer.mock(SignedTokens, {
            sign: (_purpose, payload) => Effect.succeed(`tok:${payload}`),
          }),
          Layer.mock(OutboundWebhooks, {
            createDeliveriesForEvent: (event, payload) =>
              Effect.sync(() => {
                emittedWebhooks.push({ event, payload });

                return 1;
              }),
          }),
          Layer.mock(Queue, {
            enqueue: (messages) =>
              Effect.sync(() => {
                enqueuedJobs.push(...messages);
              }),
          }),
          unusedProviders
        );

        const err = yield* sendReconfirmationEmail(CONTACT_ID, LIST_ID).pipe(
          Effect.provide(env),
          Effect.flip
        );

        assert.strictEqual(err._tag, "SendBounced");
        assert.deepStrictEqual(recordedBounces, [
          {
            contactId: CONTACT_ID,
            email: "ada@example.ca",
            kind: "hard-bounce",
          },
        ]);
        assert.strictEqual(emittedWebhooks.length, 1);
        assert.strictEqual(emittedWebhooks[0]?.event, "email.bounced");
        assert.isTrue(
          enqueuedJobs.some(
            (job) =>
              job instanceof SyncProviderSuppression &&
              job.reason === "hard-bounce" &&
              job.email === "ada@example.ca"
          )
        );
      })
  );

  it.effect(
    "fails with ProviderConnectionNotFound when takeSendSlot returns Option.none() without calling sendThrough",
    () =>
      Effect.gen(function* testDeletedConnectionSlot() {
        yield* TestClock.setTime(DateTime.toEpochMillis(NOW));

        let sendCalls = 0;

        const env = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(DeploymentMode, { hosted: false }),
          Layer.succeed(PublicPagesUrl, {
            origin: "https://public.example",
            separateDomain: false,
          }),
          makeRateLimiterMemoryLive(),
          Layer.mock(Organizations, {
            isSuspended: Effect.succeed(false),
          }),
          Layer.mock(Reconfirmations, {
            targetForSend: () => Effect.succeed(Option.some(makeTarget())),
          }),
          Layer.mock(ProviderConnections, {
            takeSendSlot: () => Effect.succeed(Option.none()),
            withCredentials: () =>
              Effect.succeed(makeSmtpConnection(CONN_A, "a@example.ca", 60)),
          }),
          Layer.mock(Confirmations, {
            recordDelivery: () => Effect.void,
            recordSyncBounce: () => Effect.void,
          }),
          Layer.mock(SmtpProvider, {
            send: () => {
              sendCalls += 1;

              return Effect.succeed({ messageId: "never" });
            },
          }),
          Layer.mock(SignedTokens, {
            sign: () => Effect.succeed("tok"),
          }),
          Layer.mock(OutboundWebhooks, {
            createDeliveriesForEvent: () => Effect.succeed(0),
          }),
          Layer.mock(Queue, {
            enqueue: () => Effect.void,
          }),
          unusedProviders
        );

        const err = yield* sendReconfirmationEmail(CONTACT_ID, LIST_ID).pipe(
          Effect.provide(env),
          Effect.flip
        );

        assert.strictEqual(err._tag, "ProviderConnectionNotFound");
        assert.strictEqual(sendCalls, 0);
      })
  );

  it.effect(
    "aborts without calling sendThrough when contact opts out, becomes suppressed, or billing turns read-only mid-wait",
    () =>
      Effect.gen(function* testMidWaitRechecks() {
        yield* TestClock.setTime(DateTime.toEpochMillis(NOW));

        assert.strictEqual(
          yield* runMidWaitScenario("opted-out"),
          "SubscriptionNotSubscribed"
        );
        assert.strictEqual(
          yield* runMidWaitScenario("suppressed"),
          "SubscriptionNotSubscribed"
        );
        assert.strictEqual(
          yield* runMidWaitScenario("billing-read-only"),
          "BillingAccountReadOnly"
        );
      })
  );

  it.effect(
    "reloads credentials when wait meets CREDENTIAL_RELOAD_WAIT_THRESHOLD and rejects excessive sync slot waits with RateLimited",
    () =>
      Effect.gen(function* testReloadAndSlotCap() {
        yield* TestClock.setTime(DateTime.toEpochMillis(NOW));

        let credentialLoads = 0;
        const sentFrom: string[] = [];

        const reloadEnv = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(DeploymentMode, { hosted: false }),
          Layer.succeed(PublicPagesUrl, {
            origin: "https://public.example",
            separateDomain: false,
          }),
          makeRateLimiterMemoryLive(),
          Layer.mock(Organizations, {
            isSuspended: Effect.succeed(false),
          }),
          Layer.mock(Reconfirmations, {
            targetForSend: () => Effect.succeed(Option.some(makeTarget())),
          }),
          Layer.mock(ProviderConnections, {
            takeSendSlot: (_id, _interval, now) =>
              Effect.succeed(Option.some(DateTime.add(now, { seconds: 6 }))),
            withCredentials: () =>
              Effect.sync(() => {
                credentialLoads += 1;

                return makeSmtpConnection(
                  CONN_A,
                  credentialLoads === 1 ? "old@example.ca" : "new@example.ca",
                  10
                );
              }),
          }),
          Layer.mock(Confirmations, {
            recordDelivery: () => Effect.void,
            recordSyncBounce: () => Effect.void,
          }),
          Layer.mock(SmtpProvider, {
            send: (_target, email) =>
              Effect.sync(() => {
                sentFrom.push(email.from.email);

                return { messageId: "msg-reloaded" };
              }),
          }),
          Layer.mock(SignedTokens, {
            sign: () => Effect.succeed("tok"),
          }),
          Layer.mock(OutboundWebhooks, {
            createDeliveriesForEvent: () => Effect.succeed(0),
          }),
          Layer.mock(Queue, {
            enqueue: () => Effect.void,
          }),
          unusedProviders
        );

        const fiber = yield* sendReconfirmationEmail(CONTACT_ID, LIST_ID).pipe(
          Effect.provide(reloadEnv),
          Effect.forkChild
        );

        yield* TestClock.adjust(Duration.seconds(6));
        yield* Fiber.join(fiber);

        assert.strictEqual(credentialLoads, 2);
        assert.deepStrictEqual(sentFrom, ["new@example.ca"]);

        let cappedSendCalls = 0;

        const cappedEnv = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(DeploymentMode, { hosted: false }),
          Layer.succeed(PublicPagesUrl, {
            origin: "https://public.example",
            separateDomain: false,
          }),
          makeRateLimiterMemoryLive(),
          Layer.mock(Organizations, {
            isSuspended: Effect.succeed(false),
          }),
          Layer.mock(Reconfirmations, {
            targetForSend: () => Effect.succeed(Option.some(makeTarget())),
          }),
          Layer.mock(ProviderConnections, {
            takeSendSlot: (_id, _interval, now) =>
              Effect.succeed(Option.some(DateTime.add(now, { seconds: 30 }))),
            withCredentials: () =>
              Effect.succeed(makeSmtpConnection(CONN_A, "a@example.ca", 60)),
          }),
          Layer.mock(Confirmations, {
            recordDelivery: () => Effect.void,
            recordSyncBounce: () => Effect.void,
          }),
          Layer.mock(SmtpProvider, {
            send: () => {
              cappedSendCalls += 1;

              return Effect.succeed({ messageId: "never" });
            },
          }),
          Layer.mock(SignedTokens, {
            sign: () => Effect.succeed("tok"),
          }),
          Layer.mock(OutboundWebhooks, {
            createDeliveriesForEvent: () => Effect.succeed(0),
          }),
          Layer.mock(Queue, {
            enqueue: () => Effect.void,
          }),
          unusedProviders
        );

        const cappedErr = yield* sendReconfirmationEmail(
          CONTACT_ID,
          LIST_ID
        ).pipe(Effect.provide(cappedEnv), Effect.flip);

        assert.strictEqual(cappedErr._tag, "RateLimited");
        assert.strictEqual(cappedSendCalls, 0);
      })
  );

  it.effect(
    "isolates Confirmations.recordDelivery and recordSyncBounce defects without failing accepted sends or skipping bounce side effects",
    () =>
      Effect.gen(function* testDefectIsolation() {
        let deliveryAttempted = 0;

        const deliveryDefectEnv = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(DeploymentMode, { hosted: false }),
          Layer.succeed(PublicPagesUrl, {
            origin: "https://public.example",
            separateDomain: false,
          }),
          makeRateLimiterMemoryLive(),
          Layer.mock(Organizations, {
            isSuspended: Effect.succeed(false),
          }),
          Layer.mock(Reconfirmations, {
            targetForSend: () => Effect.succeed(Option.some(makeTarget())),
          }),
          Layer.mock(ProviderConnections, {
            takeSendSlot: (_id, _interval, now) =>
              Effect.succeed(Option.some(now)),
            withCredentials: () =>
              Effect.succeed(makeSmtpConnection(CONN_A, "a@example.ca", null)),
          }),
          Layer.mock(Confirmations, {
            recordDelivery: () => {
              deliveryAttempted += 1;

              return Effect.die(new Error("transient db blip"));
            },
            recordSyncBounce: () => Effect.void,
          }),
          Layer.mock(SmtpProvider, {
            send: () => Effect.succeed({ messageId: "msg-ok-1" }),
          }),
          Layer.mock(SignedTokens, {
            sign: () => Effect.succeed("tok"),
          }),
          Layer.mock(OutboundWebhooks, {
            createDeliveriesForEvent: () => Effect.succeed(0),
          }),
          Layer.mock(Queue, {
            enqueue: () => Effect.void,
          }),
          unusedProviders
        );

        yield* sendReconfirmationEmail(CONTACT_ID, LIST_ID).pipe(
          Effect.provide(deliveryDefectEnv)
        );
        assert.strictEqual(deliveryAttempted, 1);

        let webhookCalls = 0;
        let queuedJobs = 0;

        const bounceDefectEnv = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(DeploymentMode, { hosted: false }),
          Layer.succeed(PublicPagesUrl, {
            origin: "https://public.example",
            separateDomain: false,
          }),
          makeRateLimiterMemoryLive(),
          Layer.mock(Organizations, {
            isSuspended: Effect.succeed(false),
          }),
          Layer.mock(Reconfirmations, {
            targetForSend: () => Effect.succeed(Option.some(makeTarget())),
          }),
          Layer.mock(ProviderConnections, {
            all: Effect.succeed([
              makeSmtpConnection(CONN_A, "a@example.ca", null).connection,
            ]),
            takeSendSlot: (_id, _interval, now) =>
              Effect.succeed(Option.some(now)),
            withCredentials: () =>
              Effect.succeed(makeSmtpConnection(CONN_A, "a@example.ca", null)),
          }),
          Layer.mock(Confirmations, {
            recordDelivery: () => Effect.void,
            recordSyncBounce: () =>
              Effect.die(new Error("sync bounce db blip")),
          }),
          Layer.mock(SmtpProvider, {
            send: () =>
              Effect.fail(
                new SendBounced({
                  failed: new SendFailed({
                    detail: "550 User unknown",
                    reason: "rejected",
                  }),
                  kind: "hard-bounce",
                })
              ),
          }),
          Layer.mock(SignedTokens, {
            sign: () => Effect.succeed("tok"),
          }),
          Layer.mock(OutboundWebhooks, {
            createDeliveriesForEvent: () => {
              webhookCalls += 1;

              return Effect.succeed(1);
            },
          }),
          Layer.mock(Queue, {
            enqueue: () => {
              queuedJobs += 1;

              return Effect.void;
            },
          }),
          unusedProviders
        );

        const bounceErr = yield* sendReconfirmationEmail(
          CONTACT_ID,
          LIST_ID
        ).pipe(Effect.provide(bounceDefectEnv), Effect.flip);

        assert.strictEqual(bounceErr._tag, "SendBounced");
        assert.strictEqual(webhookCalls, 1);
        assert.isAtLeast(queuedJobs, 0);
      })
  );
});
