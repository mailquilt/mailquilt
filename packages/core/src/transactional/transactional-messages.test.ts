import { assert, describe, it } from "@effect/vitest";
import {
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  TransactionalMessageIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Fiber, Layer, Option, Redacted, Ref } from "effect";
import { TestClock } from "effect/testing";

import { BillingAccounts } from "../billing/billing.ts";
import { DeploymentMode } from "../instance/instance-config.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { RecordingLettermintProviderLive } from "../providers/lettermint/lettermint-outbox.ts";
import { RecordingMailgunProviderLive } from "../providers/mailgun/mailgun-outbox.ts";
import { RecordingPostmarkProviderLive } from "../providers/postmark/postmark-outbox.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import { RecordingSendGridProviderLive } from "../providers/sendgrid/sendgrid-outbox.ts";
import { RecordingSesProviderLive } from "../providers/ses/ses-outbox.ts";
import { SesProvider } from "../providers/ses/ses-provider.ts";
import { RecordingSmtpProviderLive } from "../providers/smtp/smtp-outbox.ts";
import { SmtpProvider } from "../providers/smtp/smtp-provider.ts";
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

const runTransactionalWithWait = (
  waitSeconds: number,
  providerKind: "smtp" | "ses"
) =>
  Effect.gen(function* runCase() {
    const loads = yield* Ref.make(0);
    const sentSecrets = yield* Ref.make<readonly string[]>([]);

    const messagesLayer = Layer.mock(TransactionalMessages, {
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
            html: "<p>Hello</p>",
            id: MSG_ID,
            providerConnectionId: CONN_ID,
            replyTo: null,
            sandbox: false,
            scheduledFor: null,
            status: "queued" as const,
            subject: "Hello",
            text: "Hello",
            toEmail: "alice@example.com",
          })
        ),
      recordFailed: () => Effect.void,
      recordSent: () => Effect.void,
    });

    const connectionsLayer = Layer.mock(ProviderConnections, {
      takeSendSlot: (_id, _interval, now) =>
        Effect.succeed(
          Option.some(
            waitSeconds === 0
              ? now
              : DateTime.add(now, { seconds: waitSeconds })
          )
        ),
      withCredentials: () =>
        Ref.updateAndGet(loads, (count) => count + 1).pipe(
          Effect.map((count) =>
            providerKind === "ses"
              ? {
                  connection: {
                    createdAt: NOW,
                    defaultForCampaigns: false,
                    defaultForTransactional: true,
                    emailsPerMinute: null,
                    from: {
                      email: "noreply@acme.example",
                      name: "Acme",
                    },
                    id: CONN_ID,
                    name: "SES",
                    provider: "ses" as const,
                    ses: {
                      authMode: "access-key" as const,
                      bouncePreflight: null,
                      configurationSetName: null,
                      enforcementStatus: null,
                      healthCheckedAt: null,
                      productionAccessEnabled: true,
                      region: "eu-west-1" as const,
                      roleArn: null,
                      sendingEnabled: null,
                      snsConfirmedAt: null,
                    },
                  },
                  credentials: {
                    accessKeyId: Redacted.make(`AKIA-v${count}`),
                    secretAccessKey: Redacted.make(`secret-v${count}`),
                  },
                  provider: "ses" as const,
                }
              : {
                  connection: {
                    bounceMailbox: null,
                    createdAt: NOW,
                    defaultForCampaigns: false,
                    defaultForTransactional: true,
                    emailsPerMinute: 60,
                    from: {
                      email: "noreply@acme.example",
                      name: "Acme",
                    },
                    id: CONN_ID,
                    name: "SMTP",
                    provider: "smtp" as const,
                    signsIn: true,
                    smtp: {
                      host: "smtp.acme.example",
                      port: 587,
                      security: "starttls" as const,
                    },
                    webhookConfigured: false,
                  },
                  credentials: Option.some({
                    password: Redacted.make(`pass-v${count}`),
                    username: Redacted.make("smtp-user"),
                  }),
                  provider: "smtp" as const,
                }
          )
        ),
    });

    const smtpLayer = Layer.mock(SmtpProvider, {
      send: (settings) =>
        Ref.update(sentSecrets, (list) => [
          ...list,
          settings.credentials.pipe(
            Option.map(({ password }) => Redacted.value(password)),
            Option.getOrElse(() => "")
          ),
        ]).pipe(Effect.as({ messageId: "smtp-1" })),
    });

    const sesLayer = Layer.mock(SesProvider, {
      maxSendRate: () => Effect.succeed(Option.some(14)),
      send: (settings) =>
        Ref.update(sentSecrets, (list) => [
          ...list,
          "accessKeyId" in settings.credentials
            ? Redacted.value(settings.credentials.accessKeyId)
            : "",
        ]).pipe(Effect.as({ messageId: "ses-1" })),
    });

    const fiber = yield* deliverTransactionalMessage(
      new SendTransactionalMessage({
        messageId: MSG_ID,
        organizationId: ORG_ID,
      }),
      1
    ).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.mock(SignedTokens, {
            sign: () => Effect.succeed("signed-feedback-token"),
          }),
          messagesLayer,
          connectionsLayer,
          smtpLayer,
          sesLayer,
          RecordingMailgunProviderLive,
          RecordingLettermintProviderLive,
          RecordingPostmarkProviderLive,
          RecordingSendGridProviderLive
        )
      ),
      Effect.forkChild
    );

    if (waitSeconds > 0) {
      yield* TestClock.adjust(`${waitSeconds + 1} seconds`);
    }

    yield* Fiber.join(fiber);

    return {
      loads: yield* Ref.get(loads),
      sentSecrets: yield* Ref.get(sentSecrets),
    };
  });

describe("Transactional Messages review regressions", () => {
  it.effect(
    "does not double-claim when a prior worker puts a sending row back to queued before claim",
    () =>
      Effect.gen(function* verifySendingToQueuedRace() {
        const claimCalls = yield* Ref.make<
          readonly { readonly onlyIfSending: boolean }[]
        >([]);

        const sentIds = yield* Ref.make<readonly string[]>([]);
        const failedIds = yield* Ref.make<readonly string[]>([]);
        const statusRef = yield* Ref.make<"queued" | "sending">("queued");

        const messagesLayer = Layer.mock(TransactionalMessages, {
          claim: (_id, _now, _staleBefore, options) =>
            Effect.gen(function* fakeClaim() {
              const onlyIfSending = options?.onlyIfSending === true;

              yield* Ref.update(claimCalls, (calls) => [
                ...calls,
                { onlyIfSending },
              ]);

              const current = yield* Ref.get(statusRef);

              if (current === "sending") {
                return "still_sending" as const;
              }

              if (onlyIfSending) {
                return "queued" as const;
              }

              yield* Ref.set(statusRef, "sending");

              return "claimed" as const;
            }),
          loadForDelivery: () =>
            Effect.succeed(
              Option.some({
                attachments: null,
                bccEmails: [],
                ccEmails: [],
                claimedAt: NOW,
                customHeaders: {},
                fromEmail: "noreply@acme.example",
                fromName: "Acme",
                html: "<p>Reset</p>",
                id: MSG_ID,
                providerConnectionId: CONN_ID,
                replyTo: null,
                sandbox: false,
                scheduledFor: null,
                status: "sending" as const,
                subject: "Reset",
                text: "Reset",
                toEmail: "alice@example.com",
              })
            ),
          recordFailed: (id) => Ref.update(failedIds, (ids) => [...ids, id]),
          recordSent: (id) => Ref.update(sentIds, (ids) => [...ids, id]),
        });

        const connectionsLayer = Layer.mock(ProviderConnections, {
          takeSendSlot: (_id, _interval, now) =>
            Effect.succeed(Option.some(now)),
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
        });

        const env = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.mock(SignedTokens, {
            sign: () => Effect.succeed("signed-feedback-token"),
          }),
          messagesLayer,
          connectionsLayer,
          RecordingSmtpProviderLive,
          RecordingSesProviderLive,
          RecordingMailgunProviderLive,
          RecordingLettermintProviderLive,
          RecordingPostmarkProviderLive,
          RecordingSendGridProviderLive
        );

        yield* deliverTransactionalMessage(
          new SendTransactionalMessage({
            messageId: MSG_ID,
            organizationId: ORG_ID,
          }),
          1
        ).pipe(Effect.provide(env));

        const calls = yield* Ref.get(claimCalls);
        const sent = yield* Ref.get(sentIds);
        const failed = yield* Ref.get(failedIds);

        assert.deepStrictEqual(calls, [
          { onlyIfSending: true },
          { onlyIfSending: false },
        ]);
        assert.deepStrictEqual(sent, [MSG_ID]);
        assert.deepStrictEqual(failed, []);
      })
  );

  it.effect(
    "skips reloading credentials on short send-slot waits (< 5s) and reloads on long waits (>= 5s)",
    () =>
      Effect.gen(function* verifiesCredentialReloadThreshold() {
        const shortSmtp = yield* runTransactionalWithWait(2, "smtp");

        assert.strictEqual(shortSmtp.loads, 1);
        assert.deepStrictEqual(shortSmtp.sentSecrets, ["pass-v1"]);

        const zeroWaitSes = yield* runTransactionalWithWait(0, "ses");

        assert.strictEqual(zeroWaitSes.loads, 1);
        assert.deepStrictEqual(zeroWaitSes.sentSecrets, ["AKIA-v1"]);

        const longSmtp = yield* runTransactionalWithWait(5, "smtp");

        assert.strictEqual(longSmtp.loads, 2);
        assert.deepStrictEqual(longSmtp.sentSecrets, ["pass-v2"]);
      })
  );

  it.effect(
    "fails a queued Transactional Message when the Organization billing account is read_only",
    () =>
      Effect.gen(function* failQueuedWhenReadOnly() {
        const failed = yield* Ref.make<
          readonly { readonly detail: string; readonly reason: string }[]
        >([]);

        const messagesLayer = Layer.mock(TransactionalMessages, {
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
                html: "<p>Secret body</p>",
                id: MSG_ID,
                providerConnectionId: CONN_ID,
                replyTo: null,
                sandbox: false,
                scheduledFor: null,
                status: "queued" as const,
                subject: "Hello",
                text: "Secret body",
                toEmail: "alice@example.com",
              })
            ),
          recordFailed: (_id, failure) =>
            Ref.update(failed, (items) => [
              ...items,
              { detail: failure.detail, reason: failure.reason },
            ]),
          recordSent: () => Effect.die("Should not send when read_only"),
        });

        const env = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(DeploymentMode, { hosted: true }),
          Layer.mock(BillingAccounts, {
            isCurrentOrganizationReadOnly: Effect.succeed(true),
          }),
          Layer.mock(SignedTokens, {
            sign: () => Effect.succeed("signed-feedback-token"),
          }),
          messagesLayer,
          Layer.mock(ProviderConnections, {}),
          RecordingSmtpProviderLive,
          RecordingSesProviderLive,
          RecordingMailgunProviderLive,
          RecordingLettermintProviderLive,
          RecordingPostmarkProviderLive,
          RecordingSendGridProviderLive
        );

        yield* deliverTransactionalMessage(
          new SendTransactionalMessage({
            messageId: MSG_ID,
            organizationId: ORG_ID,
          }),
          1
        ).pipe(Effect.provide(env));

        const recorded = yield* Ref.get(failed);

        assert.lengthOf(recorded, 1);
        assert.strictEqual(recorded[0]?.reason, "failed");
        assert.include(recorded[0]?.detail ?? "", "read-only");
      })
  );

  it.effect(
    "meters hosted billing volume by total recipient count (1 + cc + bcc) on accepted transactional delivery",
    () =>
      Effect.gen(function* metersMultiRecipientTransactional() {
        const meteredCounts = yield* Ref.make<readonly number[]>([]);

        const messagesLayer = Layer.mock(TransactionalMessages, {
          claim: () => Effect.succeed("claimed" as const),
          loadForDelivery: () =>
            Effect.succeed(
              Option.some({
                attachments: null,
                bccEmails: ["audit@example.com"],
                ccEmails: ["billing@example.com", "finance@example.com"],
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
          recordFailed: () => Effect.void,
          recordSent: () => Effect.void,
        });

        const connectionsLayer = Layer.mock(ProviderConnections, {
          takeSendSlot: (_id, _interval, now) =>
            Effect.succeed(Option.some(now)),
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
        });

        const env = Layer.mergeAll(
          Layer.succeed(CurrentOrganization, { id: ORG_ID }),
          Layer.succeed(DeploymentMode, { hosted: true }),
          Layer.mock(BillingAccounts, {
            checkSendVolume: () => Effect.void,
            isCurrentOrganizationReadOnly: Effect.succeed(false),
            recordAcceptedSends: (count) =>
              Ref.update(meteredCounts, (list) => [...list, count]).pipe(
                Effect.as(Option.none())
              ),
          }),
          Layer.mock(SignedTokens, {
            sign: () => Effect.succeed("signed-feedback-token"),
          }),
          messagesLayer,
          connectionsLayer,
          RecordingSmtpProviderLive,
          RecordingSesProviderLive,
          RecordingMailgunProviderLive,
          RecordingLettermintProviderLive,
          RecordingPostmarkProviderLive,
          RecordingSendGridProviderLive
        );

        yield* deliverTransactionalMessage(
          new SendTransactionalMessage({
            messageId: MSG_ID,
            organizationId: ORG_ID,
          }),
          1
        ).pipe(Effect.provide(env));

        assert.deepStrictEqual(yield* Ref.get(meteredCounts), [4]);
      })
  );
});
