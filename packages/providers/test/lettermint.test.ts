import { createHmac } from "node:crypto";

import { assert, describe, it } from "@effect/vitest";
import { LettermintProvider, OutboundBlocked, OutboundGuard } from "@repo/core";
import type { OutgoingEmail } from "@repo/core";
import {
  Clock,
  Duration,
  Effect,
  Fiber,
  Layer,
  Option,
  Redacted,
  Schema,
} from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { NetAddress } from "effect/net";
import { TestClock } from "effect/testing";

import {
  LETTERMINT_INSPECT_TIMEOUT,
  LETTERMINT_SEND_TIMEOUT,
  lettermintProviderLayer,
  verifyLettermintWebhook,
} from "../src/lettermint.ts";

const TEST_TOKEN = Redacted.make("lm_aaaa_aaaa_aaaa_1111");
const TEST_WEBHOOK_SECRET = Redacted.make("lm_whsec_aaaa_aaaa_aaaa");

const AllowLettermintGuard = Layer.succeed(OutboundGuard, {
  check: (_host, port) =>
    Effect.succeed(
      NetAddress.inetAddressFromIpStringUnsafe("198.51.100.10", port)
    ),
});

const BlockOutboundGuard = Layer.succeed(OutboundGuard, {
  check: (host) => Effect.fail(new OutboundBlocked({ host })),
});

const BASE_EMAIL: OutgoingEmail = {
  from: { email: "news@eu.example.com", name: "Acme EU" },
  headers: {
    "List-Unsubscribe": "<https://mailquilt.test/unsubscribe?token=abc>",
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  },
  html: "<p>Hello EU</p>",
  subject: "EU Update",
  text: "Hello EU",
  to: "reader@example.eu",
};

const signLettermint = (
  rawBody: string,
  timestamp: number,
  secret = Redacted.value(TEST_WEBHOOK_SECRET)
) => {
  const digest = createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`, "utf-8")
    .digest("hex");

  return `t=${timestamp},v1=${digest}`;
};

const SentRoutePayloadSchema = Schema.Struct({
  route: Schema.optionalKey(Schema.String),
});

const BatchRequestPayloadSchema = Schema.Struct({
  messages: Schema.Array(Schema.Unknown),
});

describe("Lettermint provider adapter", () => {
  it.effect(
    "routes marketing sends to broadcastRoute and transactional sends to transactionalRoute",
    () =>
      Effect.gen(function* testDualStreamRouting() {
        const sentPayloads: (typeof SentRoutePayloadSchema.Type)[] = [];
        const sentHeaders: Record<string, string | undefined>[] = [];

        const http = HttpClient.make((request) =>
          Effect.sync(() => {
            sentHeaders.push({
              token: request.headers["x-lettermint-token"],
            });

            if (request.body._tag === "Uint8Array") {
              const text = new TextDecoder("utf-8").decode(request.body.body);
              sentPayloads.push(
                Schema.decodeUnknownSync(SentRoutePayloadSchema)(
                  JSON.parse(text)
                )
              );
            }

            return HttpClientResponse.fromWeb(
              request,
              Response.json(
                {
                  message_id: `lm-msg-${sentPayloads.length}`,
                  status: "pending",
                },
                { status: 202 }
              )
            );
          })
        );

        const layer = lettermintProviderLayer.pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          Layer.provide(AllowLettermintGuard)
        );

        const settings = {
          account: {
            broadcastRoute: "marketing-eu",
            sandboxRoute: "sandbox-eu",
            transactionalRoute: "transactional-eu",
          },
          credentials: { apiToken: TEST_TOKEN },
        };

        const [broadcastSent, transactionalSent] = yield* Effect.gen(
          function* sendBoth() {
            const lettermint = yield* LettermintProvider;

            const first = yield* lettermint.send(settings, {
              ...BASE_EMAIL,
              stream: "broadcast",
            });

            const second = yield* lettermint.send(settings, {
              ...BASE_EMAIL,
              stream: "transactional",
            });

            return [first, second] as const;
          }
        ).pipe(Effect.provide(layer));

        assert.strictEqual(broadcastSent.messageId, "lm-msg-1");
        assert.strictEqual(transactionalSent.messageId, "lm-msg-2");
        assert.strictEqual(sentPayloads.length, 2);
        assert.strictEqual(sentPayloads[0]?.route, "marketing-eu");
        assert.strictEqual(sentPayloads[1]?.route, "transactional-eu");
        assert.strictEqual(sentHeaders[0]?.token, "lm_aaaa_aaaa_aaaa_1111");
      })
  );

  it.effect(
    "refuses marketing broadcast sends clearly when broadcastRoute is not configured",
    () =>
      Effect.gen(function* testMissingBroadcastRoute() {
        let called = false;

        const http = HttpClient.make(() => {
          called = true;

          return Effect.die(new Error("Should not call HTTP"));
        });

        const layer = lettermintProviderLayer.pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          Layer.provide(AllowLettermintGuard)
        );

        const failure = yield* Effect.gen(function* tryBroadcast() {
          const lettermint = yield* LettermintProvider;

          return yield* Effect.flip(
            lettermint.send(
              {
                account: {
                  broadcastRoute: null,
                  sandboxRoute: null,
                  transactionalRoute: "default",
                },
                credentials: { apiToken: TEST_TOKEN },
              },
              { ...BASE_EMAIL, stream: "broadcast" }
            )
          );
        }).pipe(Effect.provide(layer));

        assert.strictEqual(called, false);
        assert.strictEqual(failure._tag, "SendFailed");

        if (failure._tag === "SendFailed") {
          assert.strictEqual(failure.reason, "rejected");
          assert.include(failure.detail, "Broadcast route");
        }
      })
  );

  it.effect(
    "sends native batches via /v1/send/batch and maps per-item outcomes",
    () =>
      Effect.gen(function* testBatchSend() {
        let capturedUrl = "";
        let capturedMessagesCount = 0;

        const http = HttpClient.make((request) =>
          Effect.sync(() => {
            capturedUrl = request.url;

            if (request.body._tag === "Uint8Array") {
              const parsed = Schema.decodeUnknownSync(
                BatchRequestPayloadSchema
              )(JSON.parse(new TextDecoder("utf-8").decode(request.body.body)));

              capturedMessagesCount = parsed.messages.length;
            }

            return HttpClientResponse.fromWeb(
              request,
              Response.json(
                [
                  { message_id: "lm-batch-1", status: "pending" },
                  { error: "Suppressed recipient", status: "failed" },
                ],
                { status: 202 }
              )
            );
          })
        );

        const layer = lettermintProviderLayer.pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          Layer.provide(AllowLettermintGuard)
        );

        const results = yield* Effect.gen(function* runBatch() {
          const lettermint = yield* LettermintProvider;

          if (lettermint.sendBatch === undefined) {
            return yield* Effect.die(new Error("Missing sendBatch"));
          }

          return yield* lettermint.sendBatch(
            {
              account: {
                broadcastRoute: "broadcast",
                sandboxRoute: null,
                transactionalRoute: "default",
              },
              credentials: { apiToken: TEST_TOKEN },
            },
            [
              { ...BASE_EMAIL, stream: "broadcast", to: "a@example.eu" },
              { ...BASE_EMAIL, stream: "broadcast", to: "b@example.eu" },
            ]
          );
        }).pipe(Effect.provide(layer));

        assert.strictEqual(
          capturedUrl,
          "https://api.lettermint.co/v1/send/batch"
        );
        assert.strictEqual(capturedMessagesCount, 2);
        assert.strictEqual(results.length, 2);
        assert.deepStrictEqual(results[0], {
          _tag: "sent",
          sent: { messageId: "lm-batch-1" },
        });
        assert.strictEqual(results[1]?._tag, "failed");
      })
  );

  it.effect(
    "treats sendBatch informational message as sent when message_id is present and extracts bounded 422 batch errors",
    () =>
      Effect.gen(function* testBatchInformationalMessageAndErrors() {
        const settings = {
          account: {
            broadcastRoute: "broadcast",
            sandboxRoute: null,
            transactionalRoute: "default",
          },
          credentials: { apiToken: TEST_TOKEN },
        };

        const queuedHttp = HttpClient.make((request) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              Response.json(
                [
                  {
                    message: "Queued",
                    message_id: "lm_msg_1",
                    status: "queued",
                  },
                  {
                    message: "Domain not verified",
                    status: "rejected",
                  },
                  {
                    message: "Missing recipient",
                  },
                ],
                { status: 202 }
              )
            )
          )
        );

        const queuedLayer = lettermintProviderLayer.pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, queuedHttp)),
          Layer.provide(AllowLettermintGuard)
        );

        const batchResults = yield* Effect.gen(function* runBatch() {
          const lettermint = yield* LettermintProvider;

          if (lettermint.sendBatch === undefined) {
            return yield* Effect.die(new Error("Missing sendBatch"));
          }

          return yield* lettermint.sendBatch(settings, [
            { ...BASE_EMAIL, stream: "broadcast", to: "a@example.eu" },
            { ...BASE_EMAIL, stream: "broadcast", to: "b@example.eu" },
            { ...BASE_EMAIL, stream: "broadcast", to: "c@example.eu" },
          ]);
        }).pipe(Effect.provide(queuedLayer));

        assert.deepStrictEqual(batchResults[0], {
          _tag: "sent",
          sent: { messageId: "lm_msg_1" },
        });
        assert.strictEqual(batchResults[1]?._tag, "failed");

        if (
          batchResults[1]?._tag === "failed" &&
          batchResults[1].error._tag === "SendFailed"
        ) {
          assert.include(batchResults[1].error.detail, "Domain not verified");
        }

        assert.strictEqual(batchResults[2]?._tag, "failed");

        if (
          batchResults[2]?._tag === "failed" &&
          batchResults[2].error._tag === "SendFailed"
        ) {
          assert.include(batchResults[2].error.detail, "Missing recipient");
        }

        const rejectedBatchHttp = HttpClient.make((request) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              Response.json(
                { message: "Unknown broadcast route slug" },
                { status: 422 }
              )
            )
          )
        );

        const rejectedLayer = lettermintProviderLayer.pipe(
          Layer.provide(
            Layer.succeed(HttpClient.HttpClient, rejectedBatchHttp)
          ),
          Layer.provide(AllowLettermintGuard)
        );

        const batchError = yield* Effect.gen(function* runRejectedBatch() {
          const lettermint = yield* LettermintProvider;

          if (lettermint.sendBatch === undefined) {
            return yield* Effect.die(new Error("Missing sendBatch"));
          }

          return yield* Effect.flip(
            lettermint.sendBatch(settings, [
              { ...BASE_EMAIL, stream: "broadcast", to: "a@example.eu" },
            ])
          );
        }).pipe(Effect.provide(rejectedLayer));

        assert.strictEqual(batchError._tag, "SendFailed");

        if (batchError._tag === "SendFailed") {
          assert.strictEqual(batchError.reason, "rejected");
          assert.include(batchError.detail, "Unknown broadcast route slug");
        }
      })
  );

  it.effect(
    "classifies 401 as auth, 429 as SendDeferred(everyEmail), and respects OutboundGuard + timeouts",
    () =>
      Effect.gen(function* testErrorClassification() {
        const makeLayer = (status: number, guard = AllowLettermintGuard) => {
          const http = HttpClient.make((request) =>
            Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json({ message: "error" }, { status })
              )
            )
          );

          return lettermintProviderLayer.pipe(
            Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
            Layer.provide(guard)
          );
        };

        const settings = {
          account: {
            broadcastRoute: "broadcast",
            sandboxRoute: null,
            transactionalRoute: "default",
          },
          credentials: { apiToken: TEST_TOKEN },
        };

        const authFailure = yield* Effect.gen(function* check401() {
          const lettermint = yield* LettermintProvider;

          return yield* Effect.flip(lettermint.send(settings, BASE_EMAIL));
        }).pipe(Effect.provide(makeLayer(401)));

        assert.strictEqual(authFailure._tag, "SendFailed");

        if (authFailure._tag === "SendFailed") {
          assert.strictEqual(authFailure.reason, "auth");
        }

        const rateLimited = yield* Effect.gen(function* check429() {
          const lettermint = yield* LettermintProvider;

          return yield* Effect.flip(lettermint.send(settings, BASE_EMAIL));
        }).pipe(Effect.provide(makeLayer(429)));

        assert.strictEqual(rateLimited._tag, "SendDeferred");

        if (rateLimited._tag === "SendDeferred") {
          assert.strictEqual(rateLimited.everyEmail, true);
        }

        const blocked = yield* Effect.gen(function* checkBlocked() {
          const lettermint = yield* LettermintProvider;

          return yield* Effect.flip(lettermint.send(settings, BASE_EMAIL));
        }).pipe(Effect.provide(makeLayer(202, BlockOutboundGuard)));

        assert.strictEqual(blocked._tag, "SendFailed");

        if (blocked._tag === "SendFailed") {
          assert.strictEqual(blocked.reason, "blocked");
        }

        const hangingHttp = HttpClient.make(() => Effect.never);

        const hangingLayer = lettermintProviderLayer.pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, hangingHttp)),
          Layer.provide(AllowLettermintGuard)
        );

        const timedOutFiber = yield* Effect.forkChild(
          Effect.gen(function* checkTimeout() {
            const lettermint = yield* LettermintProvider;

            return yield* Effect.flip(lettermint.send(settings, BASE_EMAIL));
          }).pipe(Effect.provide(hangingLayer))
        );

        yield* TestClock.adjust(
          Duration.sum(LETTERMINT_SEND_TIMEOUT, Duration.seconds(1))
        );

        const timedOut = yield* Fiber.join(timedOutFiber);
        assert.strictEqual(timedOut._tag, "SendFailed");

        if (timedOut._tag === "SendFailed") {
          assert.strictEqual(timedOut.reason, "failed");
        }
      })
  );

  it.effect(
    "inspects Lettermint routes and domain DNS verification state (DKIM/SPF/DMARC)",
    () =>
      Effect.gen(function* testInspect() {
        const http = HttpClient.make((request) => {
          if (request.url === "https://api.lettermint.co/v1/routes") {
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json({
                  data: [
                    {
                      is_default: true,
                      name: "Transactional",
                      route_type: "transactional",
                      slug: "default",
                    },
                    {
                      is_default: false,
                      name: "Newsletters",
                      route_type: "broadcast",
                      slug: "broadcast",
                    },
                    {
                      is_sandbox: true,
                      name: "Test Sandbox",
                      route_type: "transactional",
                      slug: "sandbox",
                    },
                    {
                      name: "Inbound",
                      route_type: "inbound",
                      slug: "inbound",
                    },
                  ],
                })
              )
            );
          }

          if (request.url === "https://api.lettermint.co/v1/domains") {
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json({
                  data: [
                    {
                      dns_records: [
                        {
                          content: "dkim1.lettermint.co",
                          fqdn: "lm1._domainkey.eu.example.com",
                          hostname: "lm1._domainkey",
                          type: "CNAME",
                          verified: true,
                        },
                        {
                          content: "dkim2.lettermint.co",
                          fqdn: "lm2._domainkey.eu.example.com",
                          hostname: "lm2._domainkey",
                          type: "CNAME",
                          verified: true,
                        },
                        {
                          content: "bounce.lettermint.co",
                          fqdn: "lm.eu.example.com",
                          hostname: "lm",
                          type: "CNAME",
                          verified: true,
                        },
                        {
                          content: "v=DMARC1; p=quarantine;",
                          fqdn: "_dmarc.eu.example.com",
                          hostname: "_dmarc",
                          type: "TXT",
                          verified: true,
                        },
                      ],
                      domain: "eu.example.com",
                      status: "verified",
                      verified_at: "2026-12-01T10:00:00Z",
                    },
                  ],
                })
              )
            );
          }

          return Effect.die(new Error(`Unexpected URL: ${request.url}`));
        });

        const layer = lettermintProviderLayer.pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          Layer.provide(AllowLettermintGuard)
        );

        const result = yield* Effect.gen(function* runInspect() {
          const lettermint = yield* LettermintProvider;

          return yield* lettermint.inspect({ apiToken: TEST_TOKEN });
        }).pipe(Effect.provide(layer));

        assert.strictEqual(result.provider, "lettermint");
        assert.strictEqual(result.canListRoutes, true);
        assert.strictEqual(result.canListDomains, true);
        assert.strictEqual(result.hasBroadcastRoute, true);
        assert.strictEqual(result.hasSandboxRoute, true);
        assert.deepStrictEqual(result.routes, [
          {
            id: "default",
            isDefault: true,
            name: "Transactional",
            routeType: "transactional",
          },
          {
            id: "broadcast",
            isDefault: false,
            name: "Newsletters",
            routeType: "broadcast",
          },
          {
            id: "sandbox",
            isDefault: false,
            name: "Test Sandbox",
            routeType: "sandbox",
          },
        ]);
        assert.deepStrictEqual(result.domains, [
          {
            dkimSelectors: ["lm1", "lm2"],
            dns: { dkim: true, dmarc: true, spf: true },
            domain: "eu.example.com",
            returnPath: "lm.eu.example.com",
            state: "verified",
            verified: true,
          },
        ]);
      })
  );

  it.effect(
    "gracefully degrades when /v1/domains returns 403 and fails on inspect timeout",
    () =>
      Effect.gen(function* testInspectDegradeAndTimeout() {
        const http = HttpClient.make((request) => {
          if (request.url.endsWith("/v1/routes")) {
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json({
                  data: [
                    {
                      is_default: true,
                      name: "Default",
                      route_type: "transactional",
                      slug: "default",
                    },
                  ],
                })
              )
            );
          }

          return Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              new Response("Forbidden", { status: 403 })
            )
          );
        });

        const layer = lettermintProviderLayer.pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          Layer.provide(AllowLettermintGuard)
        );

        const result = yield* Effect.gen(function* runInspect() {
          const lettermint = yield* LettermintProvider;

          return yield* lettermint.inspect({ apiToken: TEST_TOKEN });
        }).pipe(Effect.provide(layer));

        assert.strictEqual(result.canListRoutes, true);
        assert.strictEqual(result.canListDomains, false);
        assert.deepStrictEqual(result.domains, []);

        const hangingLayer = lettermintProviderLayer.pipe(
          Layer.provide(
            Layer.succeed(
              HttpClient.HttpClient,
              HttpClient.make(() => Effect.never)
            )
          ),
          Layer.provide(AllowLettermintGuard)
        );

        const fiber = yield* Effect.forkChild(
          Effect.gen(function* runHangingInspect() {
            const lettermint = yield* LettermintProvider;

            return yield* Effect.flip(
              lettermint.inspect({ apiToken: TEST_TOKEN })
            );
          }).pipe(Effect.provide(hangingLayer))
        );

        yield* TestClock.adjust(
          Duration.sum(LETTERMINT_INSPECT_TIMEOUT, Duration.seconds(1))
        );

        const timedOut = yield* Fiber.join(fiber);
        assert.strictEqual(timedOut._tag, "SendFailed");
        assert.strictEqual(timedOut.reason, "failed");
      })
  );
});

describe(verifyLettermintWebhook, () => {
  it.effect(
    "verifies HMAC-SHA256 signatures and maps hard bounce, soft bounce, and spam complaint with expectedRecipient",
    () =>
      Effect.gen(function* testValidWebhooks() {
        yield* TestClock.setTime(1_700_000_000_000);
        const nowSeconds = Math.floor((yield* Clock.currentTimeMillis) / 1000);

        const cases = [
          {
            event: "message.hard_bounced",
            expectedKind: "hard-bounce",
            id: "evt-hard-1",
            messageId: "lm-msg-101",
            recipient: "cc-bounced@example.eu",
          },
          {
            event: "message.soft_bounced",
            expectedKind: "soft-bounce",
            id: "evt-soft-1",
            messageId: "lm-msg-102",
            recipient: "temp@example.eu",
          },
          {
            event: "message.spam_complaint",
            expectedKind: "complaint",
            id: "evt-spam-1",
            messageId: "lm-msg-103",
            recipient: "complainer@example.eu",
          },
        ] as const;

        for (const item of cases) {
          const rawBody = JSON.stringify({
            created_at: "2026-12-26T10:00:00Z",
            data: {
              message_id: item.messageId,
              to: [`Reader <${item.recipient}>`],
            },
            event: item.event,
            id: item.id,
          });

          const verified = yield* verifyLettermintWebhook({
            expectedSecret: TEST_WEBHOOK_SECRET,
            rawBody,
            signatureHeader: signLettermint(rawBody, nowSeconds),
          });

          assert.strictEqual(verified.eventId, `lettermint:${item.id}`);
          assert.isTrue(Option.isSome(verified.feedback));

          if (Option.isSome(verified.feedback)) {
            assert.deepStrictEqual(verified.feedback.value, {
              expectedRecipient: item.recipient,
              kind: item.expectedKind,
              providerMessageId: item.messageId,
            });
          }
        }
      })
  );

  it.effect(
    "rejects missing, malformed, expired (>5 min), and forged signatures",
    () =>
      Effect.gen(function* testInvalidWebhooks() {
        yield* TestClock.setTime(1_700_000_000_000);
        const nowSeconds = Math.floor((yield* Clock.currentTimeMillis) / 1000);

        const rawBody = JSON.stringify({
          data: { message_id: "lm-msg-200", to: ["bad@example.eu"] },
          event: "message.hard_bounced",
          id: "evt-bad-1",
        });

        const missing = yield* Effect.flip(
          verifyLettermintWebhook({
            expectedSecret: TEST_WEBHOOK_SECRET,
            rawBody,
            signatureHeader: undefined,
          })
        );

        assert.strictEqual(missing._tag, "InvalidLettermintWebhook");

        const malformed = yield* Effect.flip(
          verifyLettermintWebhook({
            expectedSecret: TEST_WEBHOOK_SECRET,
            rawBody,
            signatureHeader: "v1=nothex",
          })
        );

        assert.strictEqual(malformed._tag, "InvalidLettermintWebhook");

        const expired = yield* Effect.flip(
          verifyLettermintWebhook({
            expectedSecret: TEST_WEBHOOK_SECRET,
            rawBody,
            signatureHeader: signLettermint(rawBody, nowSeconds - 301),
          })
        );

        assert.strictEqual(expired._tag, "InvalidLettermintWebhook");

        const forged = yield* Effect.flip(
          verifyLettermintWebhook({
            expectedSecret: TEST_WEBHOOK_SECRET,
            rawBody,
            signatureHeader: signLettermint(
              rawBody,
              nowSeconds,
              "lm_whsec_xxxx_xxxx_xxxx"
            ),
          })
        );

        assert.strictEqual(forged._tag, "InvalidLettermintWebhook");
      })
  );

  it.effect(
    "omits expectedRecipient on ambiguous multi-recipient data.to and disambiguates fallback replay IDs per recipient",
    () =>
      Effect.gen(function* testMultiRecipientAndFallbackIds() {
        yield* TestClock.setTime(1_700_000_000_000);
        const nowSeconds = Math.floor((yield* Clock.currentTimeMillis) / 1000);

        const multiToBody = JSON.stringify({
          created_at: "2026-12-26T10:00:00Z",
          data: {
            message_id: "lm-msg-multi",
            to: ["first@example.eu", "second@example.eu"],
          },
          event: "message.hard_bounced",
          id: "evt-multi-1",
        });

        const multiVerified = yield* verifyLettermintWebhook({
          expectedSecret: TEST_WEBHOOK_SECRET,
          rawBody: multiToBody,
          signatureHeader: signLettermint(multiToBody, nowSeconds),
        });

        assert.isTrue(Option.isSome(multiVerified.feedback));

        if (Option.isSome(multiVerified.feedback)) {
          assert.deepStrictEqual(multiVerified.feedback.value, {
            kind: "hard-bounce",
            providerMessageId: "lm-msg-multi",
          });
        }

        const firstNoId = JSON.stringify({
          created_at: "2026-12-26T10:00:00Z",
          data: {
            message_id: "lm-msg-same",
            recipient: "Alpha@example.eu",
          },
          event: "message.hard_bounced",
        });

        const secondNoId = JSON.stringify({
          created_at: "2026-12-26T10:00:00Z",
          data: {
            message_id: "lm-msg-same",
            recipient: "Beta@example.eu",
          },
          event: "message.hard_bounced",
        });

        const verifiedFirst = yield* verifyLettermintWebhook({
          expectedSecret: TEST_WEBHOOK_SECRET,
          rawBody: firstNoId,
          signatureHeader: signLettermint(firstNoId, nowSeconds),
        });

        const verifiedSecond = yield* verifyLettermintWebhook({
          expectedSecret: TEST_WEBHOOK_SECRET,
          rawBody: secondNoId,
          signatureHeader: signLettermint(secondNoId, nowSeconds),
        });

        assert.strictEqual(
          verifiedFirst.eventId,
          "lettermint:message.hard_bounced:lm-msg-same:alpha@example.eu:2026-12-26T10:00:00Z"
        );
        assert.strictEqual(
          verifiedSecond.eventId,
          "lettermint:message.hard_bounced:lm-msg-same:beta@example.eu:2026-12-26T10:00:00Z"
        );
        assert.notStrictEqual(verifiedFirst.eventId, verifiedSecond.eventId);
      })
  );

  it.effect(
    "preserves /v1/domains 429 and 500 errors instead of masking them as /v1/routes 403",
    () =>
      Effect.gen(function* preservesDomainsStatus() {
        for (const [domainStatus, expectedReason] of [
          [429, "unavailable"],
          [500, "failed"],
        ] as const) {
          const http = HttpClient.make((request) => {
            if (request.url.endsWith("/v1/routes")) {
              return Effect.succeed(
                HttpClientResponse.fromWeb(
                  request,
                  new Response("Forbidden", { status: 403 })
                )
              );
            }

            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                new Response("Unavailable", { status: domainStatus })
              )
            );
          });

          const layer = lettermintProviderLayer.pipe(
            Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
            Layer.provide(AllowLettermintGuard)
          );

          const error = yield* Effect.gen(function* runInspect() {
            const lettermint = yield* LettermintProvider;

            return yield* lettermint.inspect({ apiToken: TEST_TOKEN });
          }).pipe(Effect.flip, Effect.provide(layer));

          assert.strictEqual(error.reason, expectedReason);
          assert.notInclude(error.detail, "rejected that API token");
        }
      })
  );
});
