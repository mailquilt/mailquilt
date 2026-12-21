import { assert, describe, it } from "@effect/vitest";
import {
  OrganizationIdSchema,
  ProviderConnectionIdSchema,
  SendingDomainIdSchema,
  TransactionalMessageIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option, Ref } from "effect";
import { Dns } from "effect/net";

import { CurrentOrganization } from "./current-organization.ts";
import { RecordingMailgunProviderLive } from "./mailgun-outbox.ts";
import { RecordingPostmarkProviderLive } from "./postmark-outbox.ts";
import { ProviderConnections } from "./provider-connections.ts";
import { SendTransactionalMessage } from "./send-transactional-message.ts";
import { RecordingSendGridProviderLive } from "./sendgrid-outbox.ts";
import {
  requireReadySendingDomainCached,
  SendingDomains,
} from "./sending-domains.ts";
import { RecordingSesProviderLive } from "./ses-outbox.ts";
import { SignedTokens } from "./signed-tokens.ts";
import { RecordingSmtpProviderLive } from "./smtp-outbox.ts";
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

const DOMAIN_ID = SendingDomainIdSchema.make("sdm_01h455vb4pex5vsknk084sn02q");

const NOW = DateTime.makeUnsafe("2026-12-19T12:00:00Z");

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
                claimedAt: NOW,
                fromEmail: "noreply@acme.example",
                fromName: "Acme",
                html: "<p>Reset</p>",
                id: MSG_ID,
                providerConnectionId: CONN_ID,
                replyTo: null,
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
    "rejects transactional sends when saveCheck returns check: null after a concurrent Sending Domain edit",
    () =>
      Effect.gen(function* verifyNullCheckRejected() {
        const unverifiedDomain = {
          check: null,
          createdAt: NOW,
          dkimSelectors: ["s1"] as const,
          domain: "acme.example",
          id: DOMAIN_ID,
          returnPath: null,
        };

        const domainsLayer = Layer.mock(SendingDomains, {
          find: () => Effect.succeed(Option.some(unverifiedDomain)),
          saveCheck: () => Effect.succeed(unverifiedDomain),
        });

        const error = yield* requireReadySendingDomainCached(
          "noreply@acme.example"
        ).pipe(
          Effect.flip,
          Effect.provide(
            Layer.mergeAll(
              Layer.succeed(CurrentOrganization, { id: ORG_ID }),
              domainsLayer,
              Dns.layerStatic({ records: {} })
            )
          )
        );

        assert.strictEqual(error._tag, "SendingDomainNotReady");
      })
  );
});
