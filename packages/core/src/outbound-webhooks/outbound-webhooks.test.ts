import { assert, describe, it } from "@effect/vitest";
import {
  OrganizationIdSchema,
  OutboundWebhookDelivery,
  OutboundWebhookDeliveryIdSchema,
  OutboundWebhookIdSchema,
  ProviderConnectionIdSchema,
  ProviderWebhookDeliveryIdSchema,
} from "@repo/domain";
import { DateTime, Effect, Layer, Option, Redacted } from "effect";

import { DeliveryFeedback } from "../delivery/delivery-feedback.ts";
import { CurrentOrganization } from "../organizations/current-organization.ts";
import { receiveLettermintNotification } from "../providers/lettermint/lettermint-notifications.ts";
import {
  LettermintProvider,
  InvalidLettermintWebhook,
} from "../providers/lettermint/lettermint-provider.ts";
import { receiveMailgunNotification } from "../providers/mailgun/mailgun-notifications.ts";
import {
  MailgunProvider,
  InvalidMailgunWebhook,
} from "../providers/mailgun/mailgun-provider.ts";
import { receivePostmarkNotification } from "../providers/postmark/postmark-notifications.ts";
import {
  PostmarkProvider,
  InvalidPostmarkWebhook,
} from "../providers/postmark/postmark-provider.ts";
import { ProviderConnections } from "../providers/provider-connections.ts";
import { receiveSendGridNotification } from "../providers/sendgrid/sendgrid-notifications.ts";
import {
  SendGridProvider,
  InvalidSendGridWebhook,
} from "../providers/sendgrid/sendgrid-provider.ts";
import { InvalidSnsMessage } from "../providers/ses/ses-errors.ts";
import {
  receiveSesNotification,
  SesNotifications,
} from "../providers/ses/ses-notifications.ts";
import { ProviderSetupSessions } from "../providers/ses/ses-setup-sessions.ts";
import { receiveSmtpNotification } from "../providers/smtp/smtp-notifications.ts";
import { Queue } from "../queue/queue.ts";
import {
  makeInMemoryRateLimiter,
  RateLimiter,
} from "../security/rate-limiter.ts";
import { SignedTokens } from "../security/signed-tokens.ts";
import { DeliverOutboundWebhook } from "./deliver-outbound-webhook.ts";
import {
  deliverOutboundWebhook,
  OutboundWebhooks,
  OutboundWebhookSender,
  recordRejectedIncomingProviderWebhook,
  sanitizeOutboundWebhookText,
  sendTestOutboundWebhook,
} from "./outbound-webhooks.ts";
import type {
  NewProviderWebhookDeliveryRecord,
  OutboundWebhookAttemptUpdate,
  OutboundWebhookSendOutcome,
} from "./outbound-webhooks.ts";

const ORG_ID = OrganizationIdSchema.make("org_01h455vb4pex5vsknk084sn02q");

const WEBHOOK_ID = OutboundWebhookIdSchema.make(
  "owh_01h455vb4pex5vsknk084sn02q"
);

const DELIVERY_ID = OutboundWebhookDeliveryIdSchema.make(
  "owd_01h455vb4pex5vsknk084sn02q"
);

const CONNECTION_ID = ProviderConnectionIdSchema.make(
  "pcn_01h455vb4pex5vsknk084sn02q"
);

const PROVIDER_DELIVERY_ID = ProviderWebhookDeliveryIdSchema.make(
  "pwd_01h455vb4pex5vsknk084sn02q"
);

const PROVIDER_TARGET = {
  organizationId: ORG_ID,
  providerConnectionId: CONNECTION_ID,
};

const runDelivery = (outcome: OutboundWebhookSendOutcome, attempt = 5) =>
  Effect.gen(function* runOneAttempt() {
    const recorded: OutboundWebhookAttemptUpdate[] = [];

    const webhooksLayer = Layer.mock(OutboundWebhooks, {
      getDeliveryForDispatch: () =>
        Effect.succeed(
          Option.some({
            attemptCount: attempt - 1,
            deliveryId: DELIVERY_ID,
            enabled: true,
            eventType: "webhook.test" as const,
            maxAttempts: 5,
            payload: { event: "webhook.test" },
            secret: Option.some(Redacted.make("whsec_aaaa_aaaa_aaaa_0000")),
            status: "pending" as const,
            url: "https://hooks.example.com/events",
            webhookId: WEBHOOK_ID,
          })
        ),
      recordDeliveryAttempt: (update) =>
        Effect.sync(() => {
          recorded.push(update);
        }),
    });

    const senderLayer = Layer.mock(OutboundWebhookSender, {
      send: () => Effect.succeed(outcome),
    });

    yield* deliverOutboundWebhook(
      new DeliverOutboundWebhook({
        deliveryId: DELIVERY_ID,
        organizationId: ORG_ID,
        webhookId: WEBHOOK_ID,
      }),
      attempt
    ).pipe(Effect.provide(Layer.mergeAll(webhooksLayer, senderLayer)));

    return recorded;
  });

describe("outbound webhook diagnostics scrubbing and status clamping", () => {
  it("strips NUL bytes and control characters, normalizes CR/LF, and redacts whsec_ and sensitive headers", () => {
    const raw =
      "HTTP/1.1 500\r\n" +
      "Set-Cookie: session=abc123; HttpOnly\r\n" +
      "Cookie: sid=xyz789\n" +
      "X-API-Key: super-secret-key\n" +
      "body=ok\u0000\u0007\u001B whsec_aaaa_aaaa_aaaa_1111";

    const scrubbed = sanitizeOutboundWebhookText(raw);

    assert.isFalse(scrubbed.includes("\u0000"));
    assert.isFalse(scrubbed.includes("\u0007"));
    assert.isFalse(scrubbed.includes("\u001B"));
    assert.isFalse(scrubbed.includes("\r"));
    assert.isFalse(scrubbed.includes("\n"));
    assert.isFalse(scrubbed.includes("abc123"));
    assert.isFalse(scrubbed.includes("xyz789"));
    assert.isFalse(scrubbed.includes("super-secret-key"));
    assert.isFalse(scrubbed.includes("whsec_aaaa_aaaa_aaaa_1111"));
    assert.isTrue(scrubbed.includes("Set-Cookie: [redacted]"));
    assert.isTrue(scrubbed.includes("Cookie: [redacted]"));
    assert.isTrue(scrubbed.includes("X-API-Key: [redacted]"));
    assert.isTrue(scrubbed.includes("body=ok [redacted]"));

    const authAndSigs = sanitizeOutboundWebhookText(
      "Authorization: Basic dXNlcjpwYXNz\n" +
        "X-Mailquilt-Webhook-Secret: pm-secret-value\n" +
        "X-Lettermint-Signature: t=123,v1=deadbeef\n" +
        "X-Mailquilt-Signature: v1=cafebabe\n" +
        "X-Twilio-Email-Event-Webhook-Signature: MEUCIQfake"
    );

    assert.isFalse(authAndSigs.includes("dXNlcjpwYXNz"));
    assert.isFalse(authAndSigs.includes("pm-secret-value"));
    assert.isFalse(authAndSigs.includes("deadbeef"));
    assert.isFalse(authAndSigs.includes("cafebabe"));
    assert.isFalse(authAndSigs.includes("MEUCIQfake"));
    assert.isTrue(authAndSigs.includes("Authorization: [redacted]"));
    assert.isTrue(
      authAndSigs.includes("X-Mailquilt-Webhook-Secret: [redacted]")
    );
    assert.isTrue(authAndSigs.includes("X-Lettermint-Signature: [redacted]"));
    assert.isTrue(authAndSigs.includes("X-Mailquilt-Signature: [redacted]"));
    assert.isTrue(
      authAndSigs.includes("X-Twilio-Email-Event-Webhook-Signature: [redacted]")
    );

    const jsonBody = sanitizeOutboundWebhookText(
      '{"x-api-key":"secret123","set-cookie":"sid=abc"}'
    );

    assert.isFalse(jsonBody.includes("secret123"));
    assert.isFalse(jsonBody.includes("sid=abc"));
    assert.isTrue(jsonBody.includes("[redacted]"));
  });

  it.effect(
    "clamps out-of-range HTTP status 0 and 600 to null and strips NUL bytes before saving attempt",
    () =>
      Effect.gen(function* verifyClampingAndNulScrubbing() {
        const zeroStatus = yield* runDelivery({
          errorMessage: "Bad status\u0000 with whsec_aaaa_aaaa_aaaa_2222",
          httpStatus: 0,
          ok: false,
          responseSnippet:
            "prefix\u0000suffix\r\nSet-Cookie: auth=secret\r\nwhsec_aaaa_aaaa_aaaa_3333",
        });

        const sixHundredStatus = yield* runDelivery({
          errorMessage: "Out of range status",
          httpStatus: 600,
          ok: false,
          responseSnippet: "x-api-key: hidden-token",
        });

        assert.strictEqual(zeroStatus.length, 1);
        assert.strictEqual(zeroStatus[0]?.httpStatus, null);
        assert.strictEqual(zeroStatus[0]?.status, "failed");
        assert.isFalse(zeroStatus[0]?.errorMessage?.includes("\u0000"));
        assert.isFalse(zeroStatus[0]?.errorMessage?.includes("whsec_"));
        assert.isFalse(zeroStatus[0]?.responseSnippet?.includes("\u0000"));
        assert.isFalse(zeroStatus[0]?.responseSnippet?.includes("auth=secret"));
        assert.isFalse(zeroStatus[0]?.responseSnippet?.includes("whsec_"));

        assert.strictEqual(sixHundredStatus.length, 1);
        assert.strictEqual(sixHundredStatus[0]?.httpStatus, null);
        assert.isFalse(
          sixHundredStatus[0]?.responseSnippet?.includes("hidden-token")
        );
      })
  );
});

describe("incoming provider webhook rejection logging", () => {
  it.effect(
    "records scrubbed status=rejected rows across all six providers and never logs unknown connections",
    () =>
      Effect.gen(function* verifyAllSixProvidersLogRejections() {
        const recorded: NewProviderWebhookDeliveryRecord[] = [];
        const limiter = makeInMemoryRateLimiter();

        const webhooksLayer = Layer.mock(OutboundWebhooks, {
          recordProviderWebhookDelivery: (entry) =>
            Effect.sync(() => {
              recorded.push(entry);

              return PROVIDER_DELIVERY_ID;
            }),
        });

        const baseLayer = Layer.mergeAll(
          webhooksLayer,
          Layer.succeed(RateLimiter, limiter),
          Layer.mock(Queue, {}),
          Layer.mock(DeliveryFeedback, {}),
          Layer.mock(SignedTokens, {}),
          Layer.mock(ProviderSetupSessions, {
            findActiveForWebhook: () => Effect.succeed(Option.none()),
          })
        );

        const sesError = yield* receiveSesNotification(
          PROVIDER_TARGET,
          "{}"
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              baseLayer,
              Layer.mock(ProviderConnections, {
                existsSesConnection: () => Effect.succeed(true),
              }),
              Layer.mock(SesNotifications, {
                read: () =>
                  Effect.fail(
                    new InvalidSnsMessage({
                      detail:
                        "Bad SNS signature\nAuthorization: Bearer topsecret",
                    })
                  ),
              })
            )
          ),
          Effect.flip
        );

        assert.strictEqual(sesError._tag, "InvalidSnsMessage");

        const mailgunError = yield* receiveMailgunNotification(
          PROVIDER_TARGET,
          "{}"
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              baseLayer,
              Layer.mock(ProviderConnections, {
                withWebhookAuth: () =>
                  Effect.succeed({
                    httpSigningKey: Redacted.make("mg-secret"),
                    provider: "mailgun" as const,
                  }),
              }),
              Layer.mock(MailgunProvider, {
                verifyWebhook: () =>
                  Effect.fail(
                    new InvalidMailgunWebhook({
                      detail: "Bad Mailgun signature\nCookie: s=secret",
                    })
                  ),
              })
            )
          ),
          Effect.flip
        );

        assert.strictEqual(mailgunError._tag, "InvalidMailgunWebhook");

        const postmarkError = yield* receivePostmarkNotification(
          PROVIDER_TARGET,
          "{}",
          "wrong-secret"
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              baseLayer,
              Layer.mock(ProviderConnections, {
                withWebhookAuth: () =>
                  Effect.succeed({
                    provider: "postmark" as const,
                    webhookSecret: Redacted.make("pm-secret"),
                  }),
              }),
              Layer.mock(PostmarkProvider, {
                verifyWebhook: () =>
                  Effect.fail(
                    new InvalidPostmarkWebhook({
                      detail:
                        "Invalid secret\nX-Mailquilt-Webhook-Secret: pm-secret",
                    })
                  ),
              })
            )
          ),
          Effect.flip
        );

        assert.strictEqual(postmarkError._tag, "InvalidPostmarkWebhook");

        const sendgridError = yield* receiveSendGridNotification(
          PROVIDER_TARGET,
          {
            rawBodyBytes: new Uint8Array(),
            signatureHeader: "bad",
            timestampHeader: "1700000000",
          }
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              baseLayer,
              Layer.mock(ProviderConnections, {
                withWebhookAuth: () =>
                  Effect.succeed({
                    provider: "sendgrid" as const,
                    webhookPublicKey: Redacted.make("pubkey"),
                  }),
              }),
              Layer.mock(SendGridProvider, {
                verifyWebhook: () =>
                  Effect.fail(
                    new InvalidSendGridWebhook({
                      detail:
                        "Invalid ECDSA signature\nX-Twilio-Email-Event-Webhook-Signature: raw-sig",
                    })
                  ),
              })
            )
          ),
          Effect.flip
        );

        assert.strictEqual(sendgridError._tag, "InvalidSendGridWebhook");

        const lettermintError = yield* receiveLettermintNotification(
          PROVIDER_TARGET,
          "{}",
          "t=1,v1=bad"
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              baseLayer,
              Layer.mock(ProviderConnections, {
                withWebhookAuth: () =>
                  Effect.succeed({
                    provider: "lettermint" as const,
                    webhookSecret: Redacted.make("lm-secret"),
                  }),
              }),
              Layer.mock(LettermintProvider, {
                verifyWebhook: () =>
                  Effect.fail(
                    new InvalidLettermintWebhook({
                      detail:
                        "Invalid signature\nX-Lettermint-Signature: t=1,v1=raw-lm-sig",
                    })
                  ),
              })
            )
          ),
          Effect.flip
        );

        assert.strictEqual(lettermintError._tag, "InvalidLettermintWebhook");

        const smtpError = yield* receiveSmtpNotification(PROVIDER_TARGET, {
          rawBody: "{}",
          signatureHeader: "bad",
          timestampHeader: "bad",
        }).pipe(
          Effect.provide(
            Layer.mergeAll(
              baseLayer,
              Layer.mock(ProviderConnections, {
                withSmtpWebhookSecret: () =>
                  Effect.succeed(Option.some(Redacted.make("smtp-secret"))),
              })
            )
          ),
          Effect.flip
        );

        assert.strictEqual(smtpError._tag, "InvalidSmtpWebhook");

        const missingError = yield* receiveSesNotification(
          PROVIDER_TARGET,
          "{}"
        ).pipe(
          Effect.provide(
            Layer.mergeAll(
              baseLayer,
              Layer.mock(ProviderConnections, {
                existsSesConnection: () => Effect.succeed(false),
              }),
              Layer.mock(SesNotifications, {})
            )
          ),
          Effect.flip
        );

        assert.strictEqual(missingError._tag, "InvalidToken");

        assert.strictEqual(recorded.length, 6);
        assert.deepStrictEqual(
          recorded.map((entry) => [
            entry.provider,
            entry.status,
            entry.httpStatus,
          ]),
          [
            ["ses", "rejected", 403],
            ["mailgun", "rejected", 403],
            ["postmark", "rejected", 403],
            ["sendgrid", "rejected", 403],
            ["lettermint", "rejected", 401],
            ["smtp", "rejected", 403],
          ]
        );

        for (const entry of recorded) {
          assert.strictEqual(entry.eventCount, 0);
          assert.strictEqual(entry.retryPayload, null);
          assert.strictEqual(entry.providerConnectionId, CONNECTION_ID);
          assert.isFalse(entry.detail.includes("topsecret"));
          assert.isFalse(entry.detail.includes("s=secret"));
          assert.isFalse(entry.detail.includes("pm-secret"));
          assert.isFalse(entry.detail.includes("raw-sig"));
          assert.isFalse(entry.detail.includes("raw-lm-sig"));
        }
      })
  );

  it.effect(
    "caps rejected provider webhook log writes per connection to prevent DB flooding",
    () =>
      Effect.gen(function* verifyFloodProtectionCap() {
        const recorded: NewProviderWebhookDeliveryRecord[] = [];
        const limiter = makeInMemoryRateLimiter();

        const webhooksLayer = Layer.mock(OutboundWebhooks, {
          recordProviderWebhookDelivery: (entry) =>
            Effect.sync(() => {
              recorded.push(entry);

              return PROVIDER_DELIVERY_ID;
            }),
        });

        for (let idx = 0; idx < 30; idx += 1) {
          yield* recordRejectedIncomingProviderWebhook({
            detail: `Rejected attempt ${idx}`,
            httpStatus: 403,
            provider: "mailgun",
            providerConnectionId: CONNECTION_ID,
          }).pipe(
            Effect.provide(
              Layer.mergeAll(webhooksLayer, Layer.succeed(RateLimiter, limiter))
            ),
            Effect.provideService(CurrentOrganization, { id: ORG_ID })
          );
        }

        assert.strictEqual(recorded.length, 20);
      })
  );

  it.effect(
    "marks final-attempt outbound webhook delivery failed when an unexpected failure occurs before recording",
    () =>
      Effect.gen(function* verifyFinalAttemptTapCause() {
        const recorded: OutboundWebhookAttemptUpdate[] = [];

        const webhooksLayer = Layer.mock(OutboundWebhooks, {
          getDeliveryForDispatch: () =>
            Effect.succeed(
              Option.some({
                attemptCount: 4,
                deliveryId: DELIVERY_ID,
                enabled: true,
                eventType: "webhook.test" as const,
                maxAttempts: 5,
                payload: { event: "webhook.test" },
                secret: Option.some(Redacted.make("whsec_aaaa_aaaa_aaaa_0000")),
                status: "retrying" as const,
                url: "https://hooks.example.com/events",
                webhookId: WEBHOOK_ID,
              })
            ),
          recordDeliveryAttempt: (update) =>
            Effect.sync(() => {
              recorded.push(update);
            }),
        });

        const senderLayer = Layer.mock(OutboundWebhookSender, {
          send: () => Effect.die(new Error("boom during final attempt")),
        });

        const exit = yield* deliverOutboundWebhook(
          new DeliverOutboundWebhook({
            deliveryId: DELIVERY_ID,
            organizationId: ORG_ID,
            webhookId: WEBHOOK_ID,
          }),
          5
        ).pipe(
          Effect.provide(Layer.mergeAll(webhooksLayer, senderLayer)),
          Effect.exit
        );

        assert.strictEqual(exit._tag, "Failure");
        assert.strictEqual(recorded.length, 1);
        assert.strictEqual(recorded[0]?.status, "failed");
        assert.strictEqual(recorded[0]?.attemptCount, 5);
      })
  );

  it.effect(
    "does not overwrite a final-attempt HTTP-2xx outbound webhook delivery as failed when recordDeliveryAttempt dies",
    () =>
      Effect.gen(function* verifyHttpDeliveredPreventsTapCauseFail() {
        const recorded: OutboundWebhookAttemptUpdate[] = [];

        const webhooksLayer = Layer.mock(OutboundWebhooks, {
          getDeliveryForDispatch: () =>
            Effect.succeed(
              Option.some({
                attemptCount: 4,
                deliveryId: DELIVERY_ID,
                enabled: true,
                eventType: "webhook.test" as const,
                maxAttempts: 5,
                payload: { event: "webhook.test" },
                secret: Option.some(Redacted.make("whsec_aaaa_aaaa_aaaa_0000")),
                status: "retrying" as const,
                url: "https://hooks.example.com/events",
                webhookId: WEBHOOK_ID,
              })
            ),
          recordDeliveryAttempt: (update) =>
            Effect.gen(function* failRecordingDelivered() {
              recorded.push(update);

              if (update.status === "delivered") {
                return yield* Effect.die(
                  new Error("transient DB error after HTTP 200")
                );
              }
            }),
        });

        const senderLayer = Layer.mock(OutboundWebhookSender, {
          send: () =>
            Effect.succeed({
              errorMessage: null,
              httpStatus: 200,
              ok: true,
              responseSnippet: "ok",
            }),
        });

        const exit = yield* deliverOutboundWebhook(
          new DeliverOutboundWebhook({
            deliveryId: DELIVERY_ID,
            organizationId: ORG_ID,
            webhookId: WEBHOOK_ID,
          }),
          5
        ).pipe(
          Effect.provide(Layer.mergeAll(webhooksLayer, senderLayer)),
          Effect.exit
        );

        assert.strictEqual(exit._tag, "Failure");
        assert.deepStrictEqual(
          recorded.map((entry) => entry.status),
          ["delivered"]
        );
      })
  );

  it.effect("rate limits repeated sendTestOutboundWebhook pings", () =>
    Effect.gen(function* testWebhookPingRateLimit() {
      const limiter = makeInMemoryRateLimiter();
      let created = 0;

      const deps = Layer.mergeAll(
        Layer.succeed(CurrentOrganization, { id: ORG_ID }),
        Layer.succeed(RateLimiter, limiter),
        Layer.mock(OutboundWebhooks, {
          createDeliveryForWebhook: (_id, _event, _payload, enqueue) => {
            created += 1;

            return enqueue(DELIVERY_ID).pipe(
              Effect.as(
                new OutboundWebhookDelivery({
                  attemptCount: 0,
                  createdAt: DateTime.makeUnsafe(0),
                  deliveredAt: null,
                  errorMessage: null,
                  eventType: "webhook.test",
                  failedAt: null,
                  httpStatus: null,
                  id: DELIVERY_ID,
                  maxAttempts: 5,
                  nextRetryAt: null,
                  responseSnippet: null,
                  status: "pending",
                  updatedAt: DateTime.makeUnsafe(0),
                  webhookId: WEBHOOK_ID,
                  webhookUrl: "https://hooks.example.com/events",
                })
              )
            );
          },
        }),
        Layer.mock(Queue, { enqueue: () => Effect.void })
      );

      for (let i = 0; i < 10; i += 1) {
        yield* sendTestOutboundWebhook(WEBHOOK_ID).pipe(Effect.provide(deps));
      }

      const err = yield* sendTestOutboundWebhook(WEBHOOK_ID).pipe(
        Effect.provide(deps),
        Effect.flip
      );

      assert.strictEqual(created, 10);
      assert.strictEqual(err._tag, "RateLimited");
    })
  );
});
