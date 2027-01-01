import { assert, describe, it } from "@effect/vitest";
import {
  AutomationIdSchema,
  AutomationRunIdSchema,
  AutomationVersionIdSchema,
  CampaignIdSchema,
  ContactIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  SendFailed,
  SendingDomainIdSchema,
  SesConnection,
  SmtpConnection,
  StepIdSchema,
  TransactionalMessageIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option, Redacted } from "effect";
import { Base64 } from "effect/encoding";
import { Dns } from "effect/net";

import { AddressVerifier } from "../address-checks/address-verifier.ts";
import { Integrations } from "../address-checks/integrations.ts";
import { AdvanceAutomationRun } from "../automations/advance-automation-run.ts";
import { Automations } from "../automations/automations-port.ts";
import type { LoadedAutomationRun } from "../automations/automations-port.ts";
import { advanceAutomationRun } from "../automations/automations.ts";
import { SendCampaignBatch } from "../campaigns/campaign-jobs.ts";
import { Campaigns, handleQueueMessage } from "../campaigns/campaigns.ts";
import { ContactImports } from "../contacts/contact-imports.ts";
import { DeliveryFeedback } from "../delivery/delivery-feedback.ts";
import type { AppliedDeliveryFeedbackOutcome } from "../delivery/delivery-feedback.ts";
import {
  DeploymentMode,
  PublicPagesUrl,
  PublicUrl,
} from "../instance/instance-config.ts";
import { SystemMailer } from "../instance/system-mailer.ts";
import {
  Confirmations,
  sendConfirmationEmail,
} from "../lists/confirmations.ts";
import { SendConfirmationEmail } from "../lists/list-jobs.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { Organizations } from "../organizations/organizations.ts";
import { Queue } from "../queue/queue.ts";
import type { QueueMessage } from "../queue/queue.ts";
import { Scheduler } from "../queue/scheduler.ts";
import { signedTokensLayer } from "../security/signed-tokens.ts";
import { SendingDomains } from "../sending-domains/sending-domains.ts";
import { encodeUtf8 } from "../shared/utf8.ts";
import { SendTransactionalMessage } from "../transactional/send-transactional-message.ts";
import {
  deliverTransactionalMessage,
  TransactionalMessages,
} from "../transactional/transactional-messages.ts";
import { LettermintProvider } from "./lettermint/lettermint-provider.ts";
import { MailgunProvider } from "./mailgun/mailgun-provider.ts";
import { PostmarkProvider } from "./postmark/postmark-provider.ts";
import { ProviderConnections } from "./provider-connections.ts";
import { SendBounced } from "./send-errors.ts";
import type { RejectedRecipient } from "./send-errors.ts";
import { SendGridProvider } from "./sendgrid/sendgrid-provider.ts";
import { SesProvider } from "./ses/ses-provider.ts";
import { ImapClient } from "./smtp/imap-client.ts";
import {
  pollSmtpBounceMailbox,
  SmtpBounceMailboxes,
} from "./smtp/smtp-bounce-mailboxes.ts";
import {
  signSmtpFeedbackToken,
  SMTP_FEEDBACK_HEADER,
} from "./smtp/smtp-feedback-token.ts";
import { SmtpProvider } from "./smtp/smtp-provider.ts";
import { SyncProviderSuppression } from "./suppression-sync-job.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const CAMPAIGN_ID = CampaignIdSchema.make("cmp_01h455vb4pex5vsknk084sn02q");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const CONTACT_1 = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");
const CONTACT_2 = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02r");
const AUTOMATION_ID = AutomationIdSchema.make("aut_01h455vb4pex5vsknk084sn02q");

const VERSION_ID = AutomationVersionIdSchema.make(
  "auv_01h455vb4pex5vsknk084sn02q"
);

const RUN_ID = AutomationRunIdSchema.make("aur_01h455vb4pex5vsknk084sn02q");
const STEP_ID = StepIdSchema.make("step_send");

const TRX_ID = TransactionalMessageIdSchema.make(
  "trx_01h455vb4pex5vsknk084sn02q"
);

const SMTP_CONN_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const SES_SYNC_CONN_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02r"
);

const NOW = DateTime.makeUnsafe("2026-12-31T12:00:00.000Z");

const KEY_1 = `1:${Base64.encode(new Uint8Array(32).fill(9))}`;
const TOKENS_LAYER = signedTokensLayer(Redacted.make(KEY_1));

const SMTP_CONNECTION = new SmtpConnection({
  bounceMailbox: null,
  createdAt: NOW,
  defaultForCampaigns: true,
  defaultForTransactional: true,
  emailsPerMinute: null,
  from: { email: "news@acme.example", name: "Acme" },
  id: SMTP_CONN_ID,
  name: "Primary SMTP",
  provider: "smtp",
  signsIn: false,
  smtp: { host: "smtp.acme.example", port: 587, security: "starttls" },
  webhookConfigured: false,
});

const SES_SYNC_CONNECTION = new SesConnection({
  createdAt: NOW,
  defaultForCampaigns: false,
  defaultForTransactional: false,
  emailsPerMinute: null,
  from: { email: "news@acme.example", name: "Acme" },
  id: SES_SYNC_CONN_ID,
  name: "Sync SES",
  provider: "ses",
  ses: {
    authMode: "access-key",
    bouncePreflight: null,
    configurationSetName: null,
    enforcementStatus: null,
    healthCheckedAt: null,
    productionAccessEnabled: true,
    region: "us-east-1",
    roleArn: null,
    sendingEnabled: true,
    snsConfirmedAt: null,
    tenantName: null,
    tenantStatus: null,
    tenantStatusCause: null,
    tenantStatusOrigin: null,
    tenantStatusUpdatedAt: null,
  },
  suppressionSync: {
    enabled: true,
    includeUnsubscribes: true,
    lastError: null,
    lastErrorAt: null,
    retryingCount: 0,
  },
});

const UNUSED_PROVIDERS = Layer.mergeAll(
  Layer.mock(SesProvider, {}),
  Layer.mock(MailgunProvider, {}),
  Layer.mock(PostmarkProvider, {}),
  Layer.mock(SendGridProvider, {}),
  Layer.mock(LettermintProvider, {})
);

const READY_SENDING_DOMAINS = Layer.mock(SendingDomains, {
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
});

const READY_DNS = Layer.succeed(
  Dns.Dns,
  Dns.make({
    lookup: () => Effect.succeed([]),
    resolve: (hostname, type) => {
      if (type === "TXT" && hostname === "acme.example") {
        return Effect.succeed([
          Dns.makeRecordUnsafe("TXT", {
            chunks: ["v=spf1 include:_spf.acme.example -all"],
          }),
        ]);
      }

      if (type === "TXT" && hostname === "_dmarc.acme.example") {
        return Effect.succeed([
          Dns.makeRecordUnsafe("TXT", {
            chunks: ["v=DMARC1; p=reject"],
          }),
        ]);
      }

      if (type === "TXT" && hostname === "s1._domainkey.acme.example") {
        return Effect.succeed([
          Dns.makeRecordUnsafe("TXT", {
            chunks: ["v=DKIM1; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8A"],
          }),
        ]);
      }

      return Effect.succeed([]);
    },
  })
);

const WORKER_STUB_DEPS = Layer.mergeAll(
  UNUSED_PROVIDERS,
  READY_DNS,
  READY_SENDING_DOMAINS,
  Layer.mock(AddressVerifier, {}),
  Layer.mock(Integrations, {}),
  Layer.mock(Automations, {}),
  Layer.mock(Confirmations, {}),
  Layer.mock(ContactImports, {}),
  Layer.mock(DeliveryFeedback, {}),
  Layer.mock(TransactionalMessages, {}),
  Layer.mock(Organizations, { isSuspended: Effect.succeed(false) }),
  Layer.mock(Scheduler, {}),
  Layer.mock(SmtpBounceMailboxes, {}),
  Layer.mock(ImapClient, {}),
  Layer.mock(SystemMailer, {})
);

const BASE_INSTANCE = Layer.mergeAll(
  Layer.succeed(CurrentOrganization, { id: ORG_ID }),
  Layer.succeed(DeploymentMode, { hosted: false }),
  Layer.succeed(PublicUrl, new URL("https://app.acme.example")),
  Layer.succeed(PublicPagesUrl, {
    origin: "https://pages.acme.example",
    separateDomain: true,
  }),
  TOKENS_LAYER
);

const makeDsnBytes = (recipient: string, feedbackToken: string) =>
  encodeUtf8(
    [
      "From: Mail Delivery Subsystem <mailer-daemon@mx.example.com>",
      "To: bounces@acme.example",
      "Subject: Delivery Status Notification (Failure)",
      'Content-Type: multipart/report; report-type=delivery-status; boundary="b1"',
      "",
      "--b1",
      "Content-Type: text/plain",
      "",
      "Delivery failed.",
      "--b1",
      "Content-Type: message/delivery-status",
      "",
      "Reporting-MTA: dns; mx.example.com",
      "",
      `Final-Recipient: rfc822; ${recipient}`,
      "Action: failed",
      "Status: 5.1.1",
      "",
      "--b1",
      "Content-Type: text/rfc822-headers",
      "",
      `${SMTP_FEEDBACK_HEADER}: ${feedbackToken}`,
      "Message-ID: <orig@acme.example>",
      "",
      "--b1--",
      "",
    ].join("\r\n")
  );

describe("downstream provider suppression sync parity across bounce paths", () => {
  it.effect(
    "campaigns enqueue SyncProviderSuppression on synchronous SendBounced and partial rejectedRecipients hard bounces",
    () =>
      Effect.gen(function* campaignBounceParity() {
        const enqueued: QueueMessage[] = [];

        const layer = Layer.mergeAll(
          BASE_INSTANCE,
          WORKER_STUB_DEPS,
          Layer.mock(Queue, {
            enqueue: (messages) =>
              Effect.sync(() => {
                enqueued.push(...messages);
              }),
          }),
          Layer.mock(ProviderConnections, {
            all: Effect.succeed([SMTP_CONNECTION, SES_SYNC_CONNECTION]),
            withCredentials: () =>
              Effect.succeed({
                connection: SMTP_CONNECTION,
                credentials: Option.none(),
                provider: "smtp" as const,
              }),
          }),
          Layer.mock(SmtpProvider, {
            send: (_settings, email) => {
              if (email.to === "sync-bounce@example.com") {
                return Effect.fail(
                  new SendBounced({
                    failed: new SendFailed({
                      detail: "550 5.1.1 User unknown",
                      reason: "rejected",
                    }),
                    kind: "hard-bounce",
                  })
                );
              }

              return Effect.succeed({
                messageId: "<partial@acme.example>",
                rejectedRecipients: [
                  {
                    bounceKind: "hard-bounce",
                    detail: "550 5.1.1 Rejected",
                    email: "partial-bounce@example.com",
                  },
                ],
              });
            },
          }),
          Layer.mock(Campaigns, {
            claimBatch: (_id, contactIds) =>
              Effect.succeed(
                new Map(
                  contactIds.map((contactId) => [
                    contactId,
                    "consents" as const,
                  ])
                )
              ),
            queuedBatch: () =>
              Effect.succeed(
                Option.some({
                  abTest: null,
                  defaultLocale: "en",
                  from: { email: "news@acme.example", name: "Acme" },
                  grievanceOfficerContact: null,
                  html: "<p>Hello</p>",
                  id: CAMPAIGN_ID,
                  localeVariants: new Map(),
                  organizationName: "Acme",
                  postalAddress: "123 Main St",
                  preheader: null,
                  privacyNoticeUrl: null,
                  providerConnectionId: SMTP_CONN_ID,
                  recipients: [
                    {
                      clickProfilingAllowed: null,
                      contactId: CONTACT_1,
                      email: "sync-bounce@example.com",
                      fields: {},
                      openPixelAllowed: null,
                    },
                    {
                      clickProfilingAllowed: null,
                      contactId: CONTACT_2,
                      email: "partial-recipient@example.com",
                      fields: {},
                      openPixelAllowed: null,
                    },
                  ],
                  replyTo: null,
                  status: "sending" as const,
                  subject: "Update",
                  text: "Hello",
                  trackClicks: false,
                  trackingDomain: null,
                  trackingDomainVerifiedAt: null,
                  trackingPrivacyProfile: "standard",
                  trackOpens: false,
                  utmConfig: null,
                })
              ),
            recordOutcomesBatch: () =>
              Effect.succeed({ autoPaused: Option.none(), recordedSent: 1 }),
            settleBatch: () =>
              Effect.succeed({
                unsettled: false,
              }),
          })
        );

        yield* handleQueueMessage(
          new SendCampaignBatch({
            batch: 0,
            campaignId: CAMPAIGN_ID,
            organizationId: ORG_ID,
          }),
          1
        ).pipe(Effect.provide(layer));

        const syncJobs = enqueued.filter(
          (msg): msg is SyncProviderSuppression =>
            msg._tag === "SyncProviderSuppression"
        );

        assert.deepStrictEqual(
          syncJobs.map((job) => ({
            connectionId: job.providerConnectionId,
            email: job.email,
            reason: job.reason,
          })),
          [
            {
              connectionId: SES_SYNC_CONN_ID,
              email: "sync-bounce@example.com",
              reason: "hard-bounce",
            },
            {
              connectionId: SES_SYNC_CONN_ID,
              email: "partial-bounce@example.com",
              reason: "hard-bounce",
            },
          ]
        );
      })
  );

  it.effect(
    "automations enqueue SyncProviderSuppression on synchronous SendBounced hard bounce",
    () =>
      Effect.gen(function* automationBounceParity() {
        const enqueued: QueueMessage[] = [];

        const run: LoadedAutomationRun = {
          automationId: AUTOMATION_ID,
          automationProviderConnectionId: SMTP_CONN_ID,
          automationStatus: "active",
          contactId: CONTACT_1,
          currentStepId: STEP_ID,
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
              id: STEP_ID,
              kind: "send",
              nextStepId: null,
              preheader: null,
              providerConnectionId: SMTP_CONN_ID,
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
        };

        const layer = Layer.mergeAll(
          BASE_INSTANCE,
          WORKER_STUB_DEPS,
          Layer.mock(Queue, {
            enqueue: (messages) =>
              Effect.sync(() => {
                enqueued.push(...messages);
              }),
          }),
          Layer.mock(Organizations, {
            isSuspended: Effect.succeed(false),
          }),
          Layer.mock(ProviderConnections, {
            all: Effect.succeed([SMTP_CONNECTION, SES_SYNC_CONNECTION]),
            withCredentials: () =>
              Effect.succeed({
                connection: SMTP_CONNECTION,
                credentials: Option.none(),
                provider: "smtp" as const,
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
          Layer.mock(Automations, {
            claimSendStep: () =>
              Effect.succeed({
                _tag: "claimed" as const,
                contactEmail: "auto-bounce@example.com",
                contactFields: {},
                organizationName: "Acme",
                postalAddress: "123 Main St",
                trackingDomain: null,
                trackingDomainVerifiedAt: null,
              }),
            loadRun: () => Effect.succeed(Option.some(run)),
            preflightSendStep: () => Effect.succeed({ _tag: "ready" as const }),
            recordSendStepFailed: () => Effect.void,
          })
        );

        yield* advanceAutomationRun(
          new AdvanceAutomationRun({
            expectedStepId: STEP_ID,
            expectedWakeAt: null,
            organizationId: ORG_ID,
            runId: RUN_ID,
          }),
          1
        ).pipe(Effect.provide(layer));

        const syncJobs = enqueued.filter(
          (msg): msg is SyncProviderSuppression =>
            msg._tag === "SyncProviderSuppression"
        );

        assert.deepStrictEqual(syncJobs, [
          new SyncProviderSuppression({
            email: "auto-bounce@example.com",
            organizationId: ORG_ID,
            providerConnectionId: SES_SYNC_CONN_ID,
            reason: "hard-bounce",
          }),
        ]);
      })
  );

  it.effect(
    "confirmations enqueue SyncProviderSuppression on synchronous SendBounced hard bounce",
    () =>
      Effect.gen(function* confirmationBounceParity() {
        const enqueued: QueueMessage[] = [];

        const layer = Layer.mergeAll(
          BASE_INSTANCE,
          WORKER_STUB_DEPS,
          Layer.mock(Queue, {
            enqueue: (messages) =>
              Effect.sync(() => {
                enqueued.push(...messages);
              }),
          }),
          Layer.mock(ProviderConnections, {
            all: Effect.succeed([SMTP_CONNECTION, SES_SYNC_CONNECTION]),
            withCredentials: () =>
              Effect.succeed({
                connection: SMTP_CONNECTION,
                credentials: Option.none(),
                provider: "smtp" as const,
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
          Layer.mock(Confirmations, {
            claimDelivery: () => Effect.succeed(true),
            pendingFor: () =>
              Effect.succeed(
                Option.some({
                  body: "Confirm your subscription",
                  buttonLabel: "Confirm",
                  email: "confirm-bounce@example.com",
                  listName: "Updates",
                  organizationName: "Acme",
                  postalAddress: "123 Main St",
                  providerConnectionId: SMTP_CONN_ID,
                  subject: "Confirm subscription",
                })
              ),
            recordSyncBounce: () => Effect.void,
          })
        );

        yield* sendConfirmationEmail(
          new SendConfirmationEmail({
            claimId: "clm_01h455vb4pex5vsknk084sn02q",
            contactId: CONTACT_1,
            listId: LIST_ID,
            organizationId: ORG_ID,
          }),
          1
        ).pipe(Effect.provide(layer));

        const syncJobs = enqueued.filter(
          (msg): msg is SyncProviderSuppression =>
            msg._tag === "SyncProviderSuppression"
        );

        assert.deepStrictEqual(syncJobs, [
          new SyncProviderSuppression({
            email: "confirm-bounce@example.com",
            organizationId: ORG_ID,
            providerConnectionId: SES_SYNC_CONN_ID,
            reason: "hard-bounce",
          }),
        ]);
      })
  );

  it.effect(
    "transactional messages enqueue SyncProviderSuppression on SendBounced and partial rejectedRecipients hard bounces",
    () =>
      Effect.gen(function* transactionalBounceParity() {
        const enqueued: QueueMessage[] = [];
        let mode: "bounced" | "partial" = "bounced";

        const rejectedRecipients: readonly RejectedRecipient[] = [
          {
            bounceKind: "hard-bounce",
            detail: "550 5.1.1 Bad CC",
            email: "trx-partial-bounce@example.com",
          },
        ];

        const layer = Layer.mergeAll(
          BASE_INSTANCE,
          WORKER_STUB_DEPS,
          Layer.mock(Queue, {
            enqueue: (messages) =>
              Effect.sync(() => {
                enqueued.push(...messages);
              }),
          }),
          Layer.mock(ProviderConnections, {
            all: Effect.succeed([SMTP_CONNECTION, SES_SYNC_CONNECTION]),
            withCredentials: () =>
              Effect.succeed({
                connection: SMTP_CONNECTION,
                credentials: Option.none(),
                provider: "smtp" as const,
              }),
          }),
          Layer.mock(SmtpProvider, {
            send: () => {
              if (mode === "bounced") {
                return Effect.fail(
                  new SendBounced({
                    failed: new SendFailed({
                      detail: "550 5.1.1 User unknown",
                      reason: "rejected",
                    }),
                    kind: "hard-bounce",
                  })
                );
              }

              return Effect.succeed({
                messageId: "<trx@acme.example>",
                rejectedRecipients,
              });
            },
          }),
          Layer.mock(TransactionalMessages, {
            claim: () => Effect.succeed("claimed" as const),
            loadForDelivery: () =>
              Effect.succeed(
                Option.some({
                  attachments: null,
                  bccEmails: [],
                  ccEmails:
                    mode === "partial"
                      ? ["trx-partial-bounce@example.com"]
                      : [],
                  claimedAt: null,
                  customHeaders: {},
                  fromEmail: "noreply@acme.example",
                  fromName: "Acme",
                  html: "<p>Receipt</p>",
                  id: TRX_ID,
                  providerConnectionId: SMTP_CONN_ID,
                  replyTo: null,
                  sandbox: false,
                  scheduledFor: null,
                  status: "queued" as const,
                  subject: "Receipt",
                  text: "Receipt",
                  toEmail: "trx-bounce@example.com",
                })
              ),
            recordFailed: () => Effect.succeed(true),
            recordSent: () => Effect.succeed(true),
          })
        );

        const job = new SendTransactionalMessage({
          messageId: TRX_ID,
          organizationId: ORG_ID,
        });

        yield* deliverTransactionalMessage(job, 1).pipe(Effect.provide(layer));
        mode = "partial";
        yield* deliverTransactionalMessage(job, 1).pipe(Effect.provide(layer));

        const syncJobs = enqueued.filter(
          (msg): msg is SyncProviderSuppression =>
            msg._tag === "SyncProviderSuppression"
        );

        assert.deepStrictEqual(syncJobs, [
          new SyncProviderSuppression({
            email: "trx-bounce@example.com",
            organizationId: ORG_ID,
            providerConnectionId: SES_SYNC_CONN_ID,
            reason: "hard-bounce",
          }),
          new SyncProviderSuppression({
            email: "trx-partial-bounce@example.com",
            organizationId: ORG_ID,
            providerConnectionId: SES_SYNC_CONN_ID,
            reason: "hard-bounce",
          }),
        ]);
      })
  );

  it.effect(
    "IMAP bounce mailbox polling enqueues SyncProviderSuppression for hard-bounce and complaint outcomes",
    () =>
      Effect.gen(function* imapBounceParity() {
        const enqueued: QueueMessage[] = [];

        const feedbackToken = yield* signSmtpFeedbackToken(ORG_ID, {
          campaignId: CAMPAIGN_ID,
          contactId: CONTACT_1,
          kind: "campaign",
        }).pipe(Effect.provide(TOKENS_LAYER));

        const dsnRaw = makeDsnBytes("imap-bounce@example.com", feedbackToken);

        const recordedOutcomes: readonly AppliedDeliveryFeedbackOutcome[] = [
          {
            campaignId: CAMPAIGN_ID,
            contactId: CONTACT_1,
            kind: "hard-bounce",
            recipientEmail: "imap-bounce@example.com",
            source: "campaign",
          },
          {
            campaignId: CAMPAIGN_ID,
            contactId: CONTACT_2,
            kind: "complaint",
            recipientEmail: "imap-complaint@example.com",
            source: "campaign",
          },
        ];

        const layer = Layer.mergeAll(
          BASE_INSTANCE,
          Layer.mock(Organizations, { isSuspended: Effect.succeed(false) }),
          Layer.mock(SystemMailer, {}),
          Layer.mock(Queue, {
            enqueue: (messages) =>
              Effect.sync(() => {
                enqueued.push(...messages);
              }),
          }),
          Layer.mock(Scheduler, {
            schedule: () => Effect.void,
          }),
          Layer.mock(ProviderConnections, {
            all: Effect.succeed([SMTP_CONNECTION, SES_SYNC_CONNECTION]),
          }),
          Layer.mock(SmtpBounceMailboxes, {
            loadWithCredentials: () =>
              Effect.succeed(
                Option.some({
                  consecutiveFailures: 0,
                  credentials: {
                    password: Redacted.make("test-password"),
                    username: Redacted.make("bounces@acme.example"),
                  },
                  folder: "INBOX",
                  host: "imap.acme.example",
                  lastUid: 0,
                  port: 993,
                  returnPath: null,
                  security: "tls" as const,
                  uidValidity: 100,
                  useVerp: false,
                })
              ),
            recordPollSuccess: () => Effect.void,
          }),
          Layer.mock(ImapClient, {
            fetchNew: () =>
              Effect.succeed({
                hasMore: false,
                highestSeenUid: 1,
                messages: [{ oversized: false, raw: dsnRaw, uid: 1 }],
                uidValidity: 100,
              }),
          }),
          Layer.mock(DeliveryFeedback, {
            recordBatchWithOutcomes: () =>
              Effect.succeed({
                autoPaused: [],
                outcomes: recordedOutcomes,
                recordedCount: 2,
              }),
          })
        );

        yield* pollSmtpBounceMailbox(SMTP_CONN_ID).pipe(Effect.provide(layer));

        const syncJobs = enqueued.filter(
          (msg): msg is SyncProviderSuppression =>
            msg._tag === "SyncProviderSuppression"
        );

        assert.deepStrictEqual(syncJobs, [
          new SyncProviderSuppression({
            email: "imap-bounce@example.com",
            organizationId: ORG_ID,
            providerConnectionId: SES_SYNC_CONN_ID,
            reason: "hard-bounce",
          }),
          new SyncProviderSuppression({
            email: "imap-complaint@example.com",
            organizationId: ORG_ID,
            providerConnectionId: SES_SYNC_CONN_ID,
            reason: "complaint",
          }),
        ]);
      })
  );
});
