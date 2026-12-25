import { assert, describe, it } from "@effect/vitest";
import {
  ContactIdSchema,
  ListIdSchema,
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  ProviderConnectionNotFound,
  SendFailed,
  SesConnection,
  SmtpConnection,
} from "@repo/domain";
import type { ProviderConnectionId } from "@repo/domain";
import {
  DateTime,
  Effect,
  Fiber,
  Layer,
  Logger,
  Option,
  Redacted,
  Schema,
} from "effect";
import { TestClock } from "effect/testing";

import { BillingAccounts } from "../billing/billing.ts";
import { DeploymentMode, PublicPagesUrl } from "../instance/instance-config.ts";
import { Organizations } from "../organizations/organizations.ts";
import { MailgunProvider } from "../providers/mailgun/mailgun-provider.ts";
import { PostmarkProvider } from "../providers/postmark/postmark-provider.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import type { OutgoingEmail } from "../providers/provider-port.ts";
import type { ProviderConnectionWithCredentials } from "../providers/provider.ts";
import { SendDeferred } from "../providers/send-errors.ts";
import { SendGridProvider } from "../providers/sendgrid/sendgrid-provider.ts";
import { SesProvider } from "../providers/ses/ses-provider.ts";
import { SmtpProvider } from "../providers/smtp/smtp-provider.ts";
import { QUEUE_RETRIES } from "../queue/queue.ts";
import { CredentialsUnreadable } from "../security/credential-cipher.ts";
import { SignedTokens } from "../security/signed-tokens.ts";
import {
  Confirmations,
  confirmSubscription,
  sendConfirmationEmail,
} from "./confirmations.ts";
import type {
  ConfirmationDelivery,
  PendingConfirmation,
} from "./confirmations.ts";
import { SendConfirmationEmail } from "./list-jobs.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");
const LIST_ID = ListIdSchema.make("lst_01h455vb4pex5vsknk084sn02q");
const CONTACT_ID = ContactIdSchema.make("cnt_01h455vb4pex5vsknk084sn02q");

const CONN_A = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const CONN_B = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02r"
);

const CREATED_AT = DateTime.makeUnsafe("2026-11-27T10:00:00Z");

const MESSAGE = new SendConfirmationEmail({
  claimId: "clm_test_1",
  contactId: CONTACT_ID,
  listId: LIST_ID,
  organizationId: ORG_ID,
});

const pendingWith = (providerConnectionId: ProviderConnectionId | null) =>
  ({
    body: "Please confirm your subscription.",
    buttonLabel: "Confirm",
    email: "ada@example.com",
    listName: "Newsletter",
    organizationName: "Acme",
    postalAddress: "123 Main St",
    providerConnectionId,
    subject: "Confirm your subscription",
  }) satisfies PendingConfirmation;

const smtpConnection = (
  id: ProviderConnectionId,
  fromEmail: string,
  emailsPerMinute: number | null
) =>
  ({
    connection: new SmtpConnection({
      bounceMailbox: null,
      createdAt: CREATED_AT,
      defaultForCampaigns: true,
      defaultForTransactional: true,
      emailsPerMinute,
      from: { email: fromEmail, name: "Acme" },
      id,
      name: `SMTP ${id}`,
      provider: "smtp",
      signsIn: true,
      smtp: { host: "smtp.example.com", port: 587, security: "starttls" },
      webhookConfigured: false,
    }),
    credentials: Option.some({
      password: Redacted.make(`pass-${id}`),
      username: Redacted.make(`user-${id}`),
    }),
    provider: "smtp",
  }) satisfies ProviderConnectionWithCredentials;

const sesConnection = (id: ProviderConnectionId) =>
  ({
    connection: new SesConnection({
      createdAt: CREATED_AT,
      defaultForCampaigns: true,
      defaultForTransactional: true,
      emailsPerMinute: null,
      from: { email: "ses@acme.example", name: "Acme" },
      id,
      name: "SES",
      provider: "ses",
      ses: {
        authMode: "access-key",
        configurationSetName: null,
        productionAccessEnabled: null,
        region: "eu-west-1",
        roleArn: null,
        snsConfirmedAt: null,
      },
    }),
    credentials: {
      accessKeyId: Redacted.make("AKIAIOSFODNN7EXAMPLE"),
      secretAccessKey: Redacted.make(
        "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"
      ),
    },
    provider: "ses",
  }) satisfies ProviderConnectionWithCredentials;

const unused = () => {
  throw new Error("Unexpected call in test");
};

const unusedEffect = Effect.die(new Error("Unexpected effect in test"));

const baseLayers = Layer.mergeAll(
  Layer.succeed(PublicPagesUrl, {
    origin: "https://pages.acme.example",
    separateDomain: false,
  }),
  Layer.succeed(SignedTokens, {
    sign: () => Effect.succeed("signed-token"),
    signCompact: () => Effect.succeed("1-compact-tag"),
    verify: unused,
    verifyCompact: unused,
  })
);

describe(sendConfirmationEmail, () => {
  it.effect(
    "reloads the freshly re-read providerConnectionId after waiting for a send slot",
    () =>
      Effect.gen(function* reloadsChangedConnection() {
        const sent: {
          readonly hostUser: string;
          readonly email: OutgoingEmail;
        }[] = [];

        let pendingReads = 0;

        const confirmationsLayer = Layer.succeed(Confirmations, {
          claimDelivery: () => Effect.succeed(true),
          confirm: unused,
          confirmationOf: unused,
          pendingFor: () =>
            Effect.sync(() => {
              pendingReads += 1;

              return Option.some(
                pendingWith(pendingReads === 1 ? CONN_A : CONN_B)
              );
            }),
          recordDelivery: () => Effect.void,
          recordSyncBounce: () => Effect.void,
          releaseClaim: () => Effect.void,
        });

        const connections = new Map<
          ProviderConnectionId,
          ProviderConnectionWithCredentials
        >([
          [CONN_A, smtpConnection(CONN_A, "old@acme.example", 60)],
          [CONN_B, smtpConnection(CONN_B, "new@acme.example", 60)],
        ]);

        const connectionsLayer = Layer.succeed(ProviderConnections, {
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
            Effect.succeed(Option.some(DateTime.add(now, { seconds: 5 }))),
          takeSendSlots: unused,
          update: unused,
          updateMailgunWebhookConfig: unused,
          updatePostmarkWebhookConfig: unused,
          updateSendGridWebhookConfig: unused,
          withCredentials: (id) => {
            const found = connections.get(id);

            return found === undefined
              ? Effect.fail(new ProviderConnectionNotFound())
              : Effect.succeed(found);
          },
          withSmtpWebhookSecret: unused,
        });

        const smtpLayer = Layer.succeed(SmtpProvider, {
          send: (settings, email) =>
            Effect.sync(() => {
              const user = settings.credentials.pipe(
                Option.map(({ username }) => Redacted.value(username)),
                Option.getOrElse(() => "")
              );

              sent.push({ email, hostUser: user });

              return { messageId: "msg-1" };
            }),
          verify: unused,
        });

        const sesLayer = Layer.succeed(SesProvider, {
          createDomainIdentity: unused,
          inspect: unused,
          maxSendRate: unused,
          send: unused,
        });

        const fiber = yield* sendConfirmationEmail(MESSAGE, 1).pipe(
          Effect.provide(
            Layer.mergeAll(
              baseLayers,
              confirmationsLayer,
              connectionsLayer,
              smtpLayer,
              sesLayer,
              Layer.mock(MailgunProvider, {}),
              Layer.mock(PostmarkProvider, {}),
              Layer.mock(SendGridProvider, {})
            )
          ),
          Effect.forkChild
        );

        yield* TestClock.adjust("6 seconds");
        yield* Fiber.join(fiber);

        assert.strictEqual(pendingReads, 2);
        assert.lengthOf(sent, 1);
        assert.strictEqual(sent[0]?.email.from.email, "new@acme.example");
        assert.strictEqual(sent[0]?.hostUser, `user-${CONN_B}`);
      })
  );

  it.effect(
    "skips sending cleanly if the provider connection is cleared during the rate-limit wait",
    () =>
      Effect.gen(function* skipsWhenCleared() {
        let sentCount = 0;
        let pendingReads = 0;

        const confirmationsLayer = Layer.succeed(Confirmations, {
          claimDelivery: () => Effect.succeed(true),
          confirm: unused,
          confirmationOf: unused,
          pendingFor: () =>
            Effect.sync(() => {
              pendingReads += 1;

              return Option.some(
                pendingWith(pendingReads === 1 ? CONN_A : null)
              );
            }),
          recordDelivery: unused,
          recordSyncBounce: unused,
          releaseClaim: unused,
        });

        const connectionsLayer = Layer.succeed(ProviderConnections, {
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
            Effect.succeed(Option.some(DateTime.add(now, { seconds: 5 }))),
          takeSendSlots: unused,
          update: unused,
          updateMailgunWebhookConfig: unused,
          updatePostmarkWebhookConfig: unused,
          updateSendGridWebhookConfig: unused,
          withCredentials: () =>
            Effect.succeed(smtpConnection(CONN_A, "old@acme.example", 60)),
          withSmtpWebhookSecret: unused,
        });

        const smtpLayer = Layer.succeed(SmtpProvider, {
          send: () =>
            Effect.sync(() => {
              sentCount += 1;

              return { messageId: "msg-1" };
            }),
          verify: unused,
        });

        const sesLayer = Layer.succeed(SesProvider, {
          createDomainIdentity: unused,
          inspect: unused,
          maxSendRate: unused,
          send: unused,
        });

        const fiber = yield* sendConfirmationEmail(MESSAGE, 1).pipe(
          Effect.provide(
            Layer.mergeAll(
              baseLayers,
              confirmationsLayer,
              connectionsLayer,
              smtpLayer,
              sesLayer,
              Layer.mock(MailgunProvider, {}),
              Layer.mock(PostmarkProvider, {}),
              Layer.mock(SendGridProvider, {})
            )
          ),
          Effect.forkChild
        );

        yield* TestClock.adjust("6 seconds");
        yield* Fiber.join(fiber);

        assert.strictEqual(pendingReads, 2);
        assert.strictEqual(sentCount, 0);
      })
  );

  it.effect(
    "rechecks pendingFor after an external SES maxSendRate lookup even without waiting for a slot",
    () =>
      Effect.gen(function* rechecksAfterSesRateLookup() {
        let sentCount = 0;
        let pendingReads = 0;

        const confirmationsLayer = Layer.succeed(Confirmations, {
          claimDelivery: () => Effect.succeed(true),
          confirm: unused,
          confirmationOf: unused,
          pendingFor: () =>
            Effect.sync(() => {
              pendingReads += 1;

              return pendingReads === 1
                ? Option.some(pendingWith(CONN_A))
                : Option.none();
            }),
          recordDelivery: unused,
          recordSyncBounce: unused,
          releaseClaim: unused,
        });

        const connectionsLayer = Layer.succeed(ProviderConnections, {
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
          takeSendSlots: unused,
          update: unused,
          updateMailgunWebhookConfig: unused,
          updatePostmarkWebhookConfig: unused,
          updateSendGridWebhookConfig: unused,
          withCredentials: () => Effect.succeed(sesConnection(CONN_A)),
          withSmtpWebhookSecret: unused,
        });

        const sesLayer = Layer.succeed(SesProvider, {
          createDomainIdentity: unused,
          inspect: unused,
          maxSendRate: () => Effect.succeed(Option.some(14)),
          send: () =>
            Effect.sync(() => {
              sentCount += 1;

              return { messageId: "ses-1" };
            }),
        });

        const smtpLayer = Layer.succeed(SmtpProvider, {
          send: unused,
          verify: unused,
        });

        yield* sendConfirmationEmail(MESSAGE, 1).pipe(
          Effect.provide(
            Layer.mergeAll(
              baseLayers,
              confirmationsLayer,
              connectionsLayer,
              smtpLayer,
              sesLayer,
              Layer.mock(MailgunProvider, {}),
              Layer.mock(PostmarkProvider, {}),
              Layer.mock(SendGridProvider, {})
            )
          )
        );

        assert.strictEqual(pendingReads, 2);
        assert.strictEqual(sentCount, 0);
      })
  );

  it.effect(
    "rechecks pendingFor but skips redundant withCredentials reload on short slot waits (< 5s) when connection is unchanged",
    () =>
      Effect.gen(function* skipsCredentialReloadOnShortWait() {
        let sentCount = 0;
        let pendingReads = 0;
        let credentialLoads = 0;

        const confirmationsLayer = Layer.succeed(Confirmations, {
          claimDelivery: () => Effect.succeed(true),
          confirm: unused,
          confirmationOf: unused,
          pendingFor: () =>
            Effect.sync(() => {
              pendingReads += 1;

              return Option.some(pendingWith(CONN_A));
            }),
          recordDelivery: () => Effect.void,
          recordSyncBounce: unused,
          releaseClaim: unused,
        });

        const connectionsLayer = Layer.succeed(ProviderConnections, {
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
            Effect.succeed(Option.some(DateTime.add(now, { seconds: 2 }))),
          takeSendSlots: unused,
          update: unused,
          updateMailgunWebhookConfig: unused,
          updatePostmarkWebhookConfig: unused,
          updateSendGridWebhookConfig: unused,
          withCredentials: () =>
            Effect.sync(() => {
              credentialLoads += 1;

              return sesConnection(CONN_A);
            }),
          withSmtpWebhookSecret: unused,
        });

        const sesLayer = Layer.succeed(SesProvider, {
          createDomainIdentity: unused,
          inspect: unused,
          maxSendRate: () => Effect.succeed(Option.some(14)),
          send: () =>
            Effect.sync(() => {
              sentCount += 1;

              return { messageId: "ses-1" };
            }),
        });

        const smtpLayer = Layer.succeed(SmtpProvider, {
          send: unused,
          verify: unused,
        });

        const fiber = yield* sendConfirmationEmail(MESSAGE, 1).pipe(
          Effect.provide(
            Layer.mergeAll(
              baseLayers,
              confirmationsLayer,
              connectionsLayer,
              smtpLayer,
              sesLayer,
              Layer.mock(MailgunProvider, {}),
              Layer.mock(PostmarkProvider, {}),
              Layer.mock(SendGridProvider, {})
            )
          ),
          Effect.forkChild
        );

        yield* TestClock.adjust("3 seconds");
        yield* Fiber.join(fiber);

        assert.strictEqual(pendingReads, 2);
        assert.strictEqual(credentialLoads, 1);
        assert.strictEqual(sentCount, 1);
      })
  );

  it.effect(
    "persists the returned provider messageId after sending a confirmation email",
    () =>
      Effect.gen(function* persistsProviderMessageId() {
        const recorded: ConfirmationDelivery[] = [];

        const confirmationsLayer = Layer.succeed(Confirmations, {
          claimDelivery: () => Effect.succeed(true),
          confirm: unused,
          confirmationOf: unused,
          pendingFor: () => Effect.succeed(Option.some(pendingWith(CONN_A))),
          recordDelivery: (delivery) =>
            Effect.sync(() => {
              recorded.push(delivery);
            }),
          recordSyncBounce: unused,
          releaseClaim: unused,
        });

        const connectionsLayer = Layer.succeed(ProviderConnections, {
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
          takeSendSlots: unused,
          update: unused,
          updateMailgunWebhookConfig: unused,
          updatePostmarkWebhookConfig: unused,
          updateSendGridWebhookConfig: unused,
          withCredentials: () => Effect.succeed(sesConnection(CONN_A)),
          withSmtpWebhookSecret: unused,
        });

        const sesLayer = Layer.succeed(SesProvider, {
          createDomainIdentity: unused,
          inspect: unused,
          maxSendRate: () => Effect.succeed(Option.some(14)),
          send: () => Effect.succeed({ messageId: "ses-confirm-42" }),
        });

        const smtpLayer = Layer.succeed(SmtpProvider, {
          send: unused,
          verify: unused,
        });

        yield* sendConfirmationEmail(MESSAGE, 1).pipe(
          Effect.provide(
            Layer.mergeAll(
              baseLayers,
              confirmationsLayer,
              connectionsLayer,
              smtpLayer,
              sesLayer,
              Layer.mock(MailgunProvider, {}),
              Layer.mock(PostmarkProvider, {}),
              Layer.mock(SendGridProvider, {})
            )
          )
        );

        assert.deepStrictEqual(recorded, [
          {
            contactId: CONTACT_ID,
            email: "ada@example.com",
            providerMessageId: "ses-confirm-42",
          },
        ]);
      })
  );

  it.effect(
    "skips sending when claimDelivery returns false for a concurrent or retried delivery",
    () =>
      Effect.gen(function* skipsDuplicateClaim() {
        let sentCount = 0;

        const confirmationsLayer = Layer.succeed(Confirmations, {
          claimDelivery: () => Effect.succeed(false),
          confirm: unused,
          confirmationOf: unused,
          pendingFor: () => Effect.succeed(Option.some(pendingWith(CONN_A))),
          recordDelivery: unused,
          recordSyncBounce: unused,
          releaseClaim: unused,
        });

        const connectionsLayer = Layer.succeed(ProviderConnections, {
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
          takeSendSlots: unused,
          update: unused,
          updateMailgunWebhookConfig: unused,
          updatePostmarkWebhookConfig: unused,
          updateSendGridWebhookConfig: unused,
          withCredentials: () =>
            Effect.succeed(smtpConnection(CONN_A, "from@acme.example", null)),
          withSmtpWebhookSecret: unused,
        });

        const smtpLayer = Layer.succeed(SmtpProvider, {
          send: () =>
            Effect.sync(() => {
              sentCount += 1;

              return { messageId: "msg-dup" };
            }),
          verify: unused,
        });

        yield* sendConfirmationEmail(MESSAGE, 1).pipe(
          Effect.provide(
            Layer.mergeAll(
              baseLayers,
              confirmationsLayer,
              connectionsLayer,
              smtpLayer,
              Layer.mock(SesProvider, {}),
              Layer.mock(MailgunProvider, {}),
              Layer.mock(PostmarkProvider, {}),
              Layer.mock(SendGridProvider, {})
            )
          )
        );

        assert.strictEqual(sentCount, 0);
      })
  );

  it.effect(
    "releases the confirmation claim when retrying a deferred send",
    () =>
      Effect.gen(function* releasesClaimOnDefer() {
        let released = 0;

        const confirmationsLayer = Layer.succeed(Confirmations, {
          claimDelivery: () => Effect.succeed(true),
          confirm: unused,
          confirmationOf: unused,
          pendingFor: () => Effect.succeed(Option.some(pendingWith(CONN_A))),
          recordDelivery: unused,
          recordSyncBounce: unused,
          releaseClaim: () =>
            Effect.sync(() => {
              released += 1;
            }),
        });

        const connectionsLayer = Layer.succeed(ProviderConnections, {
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
          takeSendSlots: unused,
          update: unused,
          updateMailgunWebhookConfig: unused,
          updatePostmarkWebhookConfig: unused,
          updateSendGridWebhookConfig: unused,
          withCredentials: () =>
            Effect.succeed(smtpConnection(CONN_A, "from@acme.example", null)),
          withSmtpWebhookSecret: unused,
        });

        const smtpLayer = Layer.succeed(SmtpProvider, {
          send: () =>
            Effect.fail(
              new SendDeferred({
                everyEmail: true,
                failed: new SendFailed({
                  detail: "451 temporary",
                  reason: "unreachable",
                }),
              })
            ),
          verify: unused,
        });

        const error = yield* sendConfirmationEmail(MESSAGE, 1).pipe(
          Effect.provide(
            Layer.mergeAll(
              baseLayers,
              confirmationsLayer,
              connectionsLayer,
              smtpLayer,
              Layer.mock(SesProvider, {}),
              Layer.mock(MailgunProvider, {}),
              Layer.mock(PostmarkProvider, {}),
              Layer.mock(SendGridProvider, {})
            )
          ),
          Effect.flip
        );

        assert.strictEqual(error._tag, "BatchDeferred");
        assert.strictEqual(released, 1);
      })
  );

  it.effect(
    "releases the confirmation claim on permanent SendFailed and skips claiming when claimId is absent",
    () =>
      Effect.gen(function* releasesOnFailedAndHandlesLegacy() {
        let released = 0;

        const failedLayer = Layer.mergeAll(
          baseLayers,
          Layer.succeed(Confirmations, {
            claimDelivery: () => Effect.succeed(true),
            confirm: unused,
            confirmationOf: unused,
            pendingFor: () => Effect.succeed(Option.some(pendingWith(CONN_A))),
            recordDelivery: unused,
            recordSyncBounce: unused,
            releaseClaim: () =>
              Effect.sync(() => {
                released += 1;
              }),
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
            takeSendSlots: unused,
            update: unused,
            updateMailgunWebhookConfig: unused,
            updatePostmarkWebhookConfig: unused,
            updateSendGridWebhookConfig: unused,
            withCredentials: () =>
              Effect.succeed(smtpConnection(CONN_A, "from@acme.example", null)),
            withSmtpWebhookSecret: unused,
          }),
          Layer.succeed(SmtpProvider, {
            send: () =>
              Effect.fail(
                new SendFailed({
                  detail: "550 permanent rejection",
                  reason: "rejected",
                })
              ),
            verify: unused,
          }),
          Layer.mock(SesProvider, {}),
          Layer.mock(MailgunProvider, {}),
          Layer.mock(PostmarkProvider, {}),
          Layer.mock(SendGridProvider, {})
        );

        yield* sendConfirmationEmail(MESSAGE, 1).pipe(
          Effect.provide(failedLayer)
        );

        assert.strictEqual(released, 1);

        let sentLegacy = 0;

        const legacyLayer = Layer.mergeAll(
          baseLayers,
          Layer.succeed(Confirmations, {
            claimDelivery: unused,
            confirm: unused,
            confirmationOf: unused,
            pendingFor: () => Effect.succeed(Option.some(pendingWith(CONN_A))),
            recordDelivery: () => Effect.void,
            recordSyncBounce: unused,
            releaseClaim: unused,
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
            takeSendSlots: unused,
            update: unused,
            updateMailgunWebhookConfig: unused,
            updatePostmarkWebhookConfig: unused,
            updateSendGridWebhookConfig: unused,
            withCredentials: () =>
              Effect.succeed(smtpConnection(CONN_A, "from@acme.example", null)),
            withSmtpWebhookSecret: unused,
          }),
          Layer.succeed(SmtpProvider, {
            send: () =>
              Effect.sync(() => {
                sentLegacy += 1;

                return { messageId: "msg-legacy" };
              }),
            verify: unused,
          }),
          Layer.mock(SesProvider, {}),
          Layer.mock(MailgunProvider, {}),
          Layer.mock(PostmarkProvider, {}),
          Layer.mock(SendGridProvider, {})
        );

        const legacyMessage = new SendConfirmationEmail({
          contactId: CONTACT_ID,
          listId: LIST_ID,
          organizationId: ORG_ID,
        });

        yield* sendConfirmationEmail(legacyMessage, 1).pipe(
          Effect.provide(legacyLayer)
        );

        assert.strictEqual(sentLegacy, 1);
      })
  );

  it.effect(
    "re-checks billing read-only after waiting for a rate-limit slot and skips sending",
    () =>
      Effect.gen(function* skipsWhenReadOnlyAfterWait() {
        let sentCount = 0;
        let readOnlyChecks = 0;

        const confirmationsLayer = Layer.succeed(Confirmations, {
          claimDelivery: unused,
          confirm: unused,
          confirmationOf: unused,
          pendingFor: () => Effect.succeed(Option.some(pendingWith(CONN_A))),
          recordDelivery: unused,
          recordSyncBounce: unused,
          releaseClaim: unused,
        });

        const billingLayer = Layer.mock(BillingAccounts, {
          checkSendVolume: () => Effect.void,
          isCurrentOrganizationReadOnly: Effect.sync(() => {
            readOnlyChecks += 1;

            return readOnlyChecks > 1;
          }),
        });

        const hostedLayer = Layer.succeed(DeploymentMode, { hosted: true });

        const connectionsLayer = Layer.succeed(ProviderConnections, {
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
            Effect.succeed(Option.some(DateTime.add(now, { seconds: 2 }))),
          takeSendSlots: unused,
          update: unused,
          updateMailgunWebhookConfig: unused,
          updatePostmarkWebhookConfig: unused,
          updateSendGridWebhookConfig: unused,
          withCredentials: () =>
            Effect.succeed(smtpConnection(CONN_A, "from@acme.example", 60)),
          withSmtpWebhookSecret: unused,
        });

        const smtpLayer = Layer.succeed(SmtpProvider, {
          send: () =>
            Effect.sync(() => {
              sentCount += 1;

              return { messageId: "msg-ro" };
            }),
          verify: unused,
        });

        const fiber = yield* sendConfirmationEmail(MESSAGE, 1).pipe(
          Effect.provide(
            Layer.mergeAll(
              baseLayers,
              hostedLayer,
              billingLayer,
              confirmationsLayer,
              connectionsLayer,
              smtpLayer,
              Layer.mock(SesProvider, {}),
              Layer.mock(MailgunProvider, {}),
              Layer.mock(PostmarkProvider, {}),
              Layer.mock(SendGridProvider, {})
            )
          ),
          Effect.forkChild
        );

        yield* TestClock.adjust("3 seconds");
        yield* Fiber.join(fiber);

        assert.strictEqual(readOnlyChecks, 2);
        assert.strictEqual(sentCount, 0);
      })
  );
});

const PENDING: PendingConfirmation = {
  body: "Secret confirmation body text",
  buttonLabel: "Confirm",
  email: "subscriber.o'brien@example.com",
  listName: "Weekly Picks",
  organizationName: "Acme",
  postalAddress: "14 Mill Lane, Bristol",
  providerConnectionId: CONN_A,
  subject: "Confirm your subscription",
};

const SMTP_CONNECTION = Schema.decodeUnknownSync(SmtpConnection)({
  bounceMailbox: null,
  createdAt: DateTime.makeUnsafe("2026-12-05T10:00:00Z"),
  defaultForCampaigns: true,
  defaultForTransactional: true,
  emailsPerMinute: null,
  from: { email: "news@acme.example", name: "Acme" },
  id: CONN_A,
  name: "SMTP",
  provider: "smtp",
  signsIn: false,
  smtp: {
    host: "smtp.example.com",
    port: 587,
    security: "starttls",
  },
  webhookConfigured: false,
});

const captureWarnings = () => {
  const lines: string[] = [];
  const logger = Logger.formatJson.pipe(Logger.map((line) => lines.push(line)));

  return { layer: Logger.layer([logger]), lines };
};

const basePorts = (overrides: {
  readonly pending?: PendingConfirmation;
  readonly providerConnections?: Layer.Layer<ProviderConnections>;
  readonly smtp?: Layer.Layer<SmtpProvider>;
}) =>
  Layer.mergeAll(
    Layer.mock(Confirmations, {
      claimDelivery: () => Effect.succeed(true),
      pendingFor: () =>
        Effect.succeed(Option.some(overrides.pending ?? PENDING)),
      releaseClaim: () => Effect.void,
    }),
    Layer.mock(Organizations, { isSuspended: Effect.succeed(false) }),
    overrides.providerConnections ??
      Layer.mock(ProviderConnections, {
        withCredentials: () =>
          Effect.succeed({
            connection: SMTP_CONNECTION,
            credentials: Option.none(),
            provider: "smtp" as const,
          }),
      }),
    Layer.succeed(PublicPagesUrl, {
      origin: "https://pages.mailquilt.test",
      separateDomain: true,
    }),
    Layer.mock(SignedTokens, {
      sign: () => Effect.succeed("1.signed.token"),
    }),
    Layer.mock(SesProvider, {}),
    Layer.mock(MailgunProvider, {}),
    Layer.mock(PostmarkProvider, {}),
    Layer.mock(SendGridProvider, {}),
    overrides.smtp ?? Layer.mock(SmtpProvider, {})
  );

describe("sendConfirmationEmail warning logs", () => {
  it.effect(
    "logs warnings without leaking recipient email or message content across failure modes",
    () =>
      Effect.gen(function* testConfirmationWarnings() {
        const cases = [
          {
            attempt: 1,
            expected: "no provider connection",
            ports: basePorts({
              pending: { ...PENDING, providerConnectionId: null },
            }),
          },
          {
            attempt: 1,
            expected: "credentials couldn't be read",
            ports: basePorts({
              providerConnections: Layer.mock(ProviderConnections, {
                withCredentials: () => Effect.fail(new CredentialsUnreadable()),
              }),
            }),
          },
          {
            attempt: 1,
            expected: "provider connection was removed",
            ports: basePorts({
              providerConnections: Layer.mock(ProviderConnections, {
                withCredentials: () =>
                  Effect.fail(new ProviderConnectionNotFound()),
              }),
            }),
          },
          {
            attempt: 1,
            expected: "rejected",
            ports: basePorts({
              smtp: Layer.mock(SmtpProvider, {
                send: () =>
                  Effect.fail(
                    new SendFailed({
                      detail: `550 rejected ${PENDING.email}`,
                      reason: "rejected",
                    })
                  ),
              }),
            }),
          },
          {
            attempt: QUEUE_RETRIES + 1,
            expected: "after retries (unreachable)",
            ports: basePorts({
              smtp: Layer.mock(SmtpProvider, {
                send: () =>
                  Effect.fail(
                    new SendDeferred({
                      everyEmail: true,
                      failed: new SendFailed({
                        detail: `451 deferred ${PENDING.email}`,
                        reason: "unreachable",
                      }),
                    })
                  ),
              }),
            }),
          },
        ] as const;

        for (const testCase of cases) {
          const captured = captureWarnings();

          yield* sendConfirmationEmail(MESSAGE, testCase.attempt).pipe(
            Effect.provide(testCase.ports),
            Effect.provide(captured.layer)
          );

          assert.strictEqual(captured.lines.length, 1);
          const [line = ""] = captured.lines;

          assert.include(line, testCase.expected);
          assert.notInclude(line, PENDING.email);
          assert.notInclude(line, PENDING.body);
          assert.notInclude(line, "550 rejected");
          assert.notInclude(line, "451 deferred");
        }
      })
  );
});

describe(confirmSubscription, () => {
  it.effect(
    "calls confirmations.confirm directly without a redundant confirmationOf pre-read and maps notFound to InvalidToken",
    () =>
      Effect.gen(function* testConfirmDirect() {
        let confirmCalls = 0;

        const makePorts = (outcome: "confirmed" | "notFound" | "unchanged") =>
          Layer.mergeAll(
            Layer.succeed(SignedTokens, {
              sign: unused,
              signCompact: unused,
              verify: () =>
                Effect.succeed(`${ORG_ID}.${LIST_ID}.${CONTACT_ID}`),
              verifyCompact: unused,
            }),
            Layer.succeed(Confirmations, {
              claimDelivery: unused,
              confirm: () =>
                Effect.sync(() => {
                  confirmCalls += 1;

                  return outcome;
                }),
              confirmationOf: unused,
              pendingFor: unused,
              recordDelivery: unused,
              recordSyncBounce: unused,
              releaseClaim: unused,
            })
          );

        yield* confirmSubscription("valid-token").pipe(
          Effect.provide(makePorts("confirmed"))
        );

        assert.strictEqual(confirmCalls, 1);

        const notFound = yield* confirmSubscription("missing-token").pipe(
          Effect.provide(makePorts("notFound")),
          Effect.flip
        );

        assert.strictEqual(notFound._tag, "InvalidToken");
        assert.strictEqual(confirmCalls, 2);
      })
  );
});
