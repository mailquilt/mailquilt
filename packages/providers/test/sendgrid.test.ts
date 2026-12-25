import { generateKeyPairSync, sign } from "node:crypto";

import { assert, describe, it } from "@effect/vitest";
import {
  InvalidSendGridWebhook,
  OutboundBlocked,
  OutboundGuard,
  SendDeferred,
  SendGridProvider,
} from "@repo/core";
import type { OutgoingEmail, SendGridSettings } from "@repo/core";
import { SendFailed } from "@repo/domain";
import { DateTime, Effect, Exit, Fiber, Layer, Option, Redacted } from "effect";
import type { HttpBody } from "effect/http";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientError,
  HttpClientRequest,
  HttpClientResponse,
} from "effect/http";
import { NetAddress } from "effect/net";
import { TestClock } from "effect/testing";

import {
  normalizeSendGridMessageId,
  SENDGRID_INSPECT_TIMEOUT,
  SENDGRID_SEND_TIMEOUT,
  sendGridProviderLayer,
  verifySendGridWebhook,
} from "../src/sendgrid.ts";

const TEST_API_KEY = "test-sg-aaaa";

const SETTINGS: SendGridSettings = {
  credentials: {
    apiKey: Redacted.make(TEST_API_KEY),
  },
};

const SAMPLE_EMAIL: OutgoingEmail = {
  from: { email: "news@example.com", name: "Acme News" },
  headers: {
    "List-Unsubscribe": "<https://mailquilt.test/unsubscribe?token=abc>",
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  },
  html: "<p>Hello world</p>",
  replyTo: "replies@example.com",
  subject: "Hello\r\nSendGrid",
  text: "Hello world",
  to: "reader@example.com",
};

const ALLOW_ALL_GUARD = Layer.succeed(OutboundGuard, {
  check: (_host, port) =>
    Effect.succeed(
      NetAddress.inetAddressFromIpStringUnsafe("198.51.100.10", port)
    ),
});

const BLOCK_ALL_GUARD = Layer.succeed(OutboundGuard, {
  check: (host) => Effect.fail(new OutboundBlocked({ host })),
});

interface RecordedRequest {
  readonly authorization: string | undefined;
  readonly body: string;
  readonly method: string;
  readonly redirect: globalThis.RequestInit["redirect"];
  readonly url: string;
}

const readBodyText = (body: HttpBody.HttpBody) =>
  body._tag === "Uint8Array" ? new TextDecoder("utf-8").decode(body.body) : "";

const makeHttpClient = (
  handler: (
    request: RecordedRequest
  ) => Effect.Effect<Response, HttpClientError.HttpClientError>
) => {
  const recorded: RecordedRequest[] = [];

  const client = HttpClient.make((request) =>
    Effect.gen(function* handleFakeRequest() {
      const requestInit = yield* Effect.serviceOption(
        FetchHttpClient.RequestInit
      );

      const entry: RecordedRequest = {
        authorization: request.headers.authorization,
        body: readBodyText(request.body),
        method: request.method,
        redirect: Option.getOrUndefined(requestInit)?.redirect,
        url: request.url,
      };

      recorded.push(entry);

      const response = yield* handler(entry);

      return HttpClientResponse.fromWeb(request, response);
    })
  );

  return {
    layer: Layer.succeed(HttpClient.HttpClient, client),
    recorded,
  };
};

const generateEcdsaKeyPair = () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });

  const publicKeyDer = publicKey.export({ format: "der", type: "spki" });
  const publicKeyBase64 = publicKeyDer.toString("base64");

  const publicKeyPem = publicKey
    .export({ format: "pem", type: "spki" })
    .toString();

  return { privateKey, publicKeyBase64, publicKeyPem };
};

const signEventWebhook = (
  privateKey: ReturnType<typeof generateEcdsaKeyPair>["privateKey"],
  timestampHeader: string,
  rawBodyBytes: Uint8Array
) => {
  const payload = Buffer.concat([
    Buffer.from(timestampHeader, "utf-8"),
    rawBodyBytes,
  ]);

  return sign("sha256", payload, privateKey).toString("base64");
};

describe("SendGrid provider adapter", () => {
  it.effect(
    "sends Email API v3 JSON with text before html, Bearer auth, headers, and returns X-Message-Id",
    () =>
      Effect.gen(function* sendSuccess() {
        const fake = makeHttpClient(() =>
          Effect.succeed(
            new Response(null, {
              headers: { "x-message-id": "sg_msg_abc123" },
              status: 202,
            })
          )
        );

        const layer = sendGridProviderLayer.pipe(
          Layer.provide(fake.layer),
          Layer.provide(ALLOW_ALL_GUARD)
        );

        const sent = yield* Effect.gen(function* runSend() {
          const provider = yield* SendGridProvider;

          return yield* provider.send(SETTINGS, SAMPLE_EMAIL);
        }).pipe(Effect.provide(layer));

        assert.deepStrictEqual(sent, { messageId: "sg_msg_abc123" });
        assert.strictEqual(fake.recorded.length, 1);

        const [req] = fake.recorded;

        assert.strictEqual(req?.method, "POST");
        assert.strictEqual(req?.url, "https://api.sendgrid.com/v3/mail/send");
        assert.strictEqual(req?.authorization, `Bearer ${TEST_API_KEY}`);
        assert.strictEqual(req?.redirect, "manual");

        assert.deepStrictEqual(JSON.parse(req?.body ?? "{}"), {
          content: [
            { type: "text/plain", value: "Hello world" },
            { type: "text/html", value: "<p>Hello world</p>" },
          ],
          from: { email: "news@example.com", name: "Acme News" },
          headers: {
            "List-Unsubscribe":
              "<https://mailquilt.test/unsubscribe?token=abc>",
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          },
          personalizations: [{ to: [{ email: "reader@example.com" }] }],
          reply_to: { email: "replies@example.com" },
          subject: "HelloSendGrid",
        });

        const htmlOnlyFake = makeHttpClient(() =>
          Effect.succeed(
            new Response(null, {
              headers: { "x-message-id": "sg_msg_html_only" },
              status: 202,
            })
          )
        );

        const htmlOnlySent = yield* Effect.gen(function* runHtmlOnly() {
          const provider = yield* SendGridProvider;

          return yield* provider.send(SETTINGS, {
            ...SAMPLE_EMAIL,
            text: "",
          });
        }).pipe(
          Effect.provide(
            sendGridProviderLayer.pipe(
              Layer.provide(htmlOnlyFake.layer),
              Layer.provide(ALLOW_ALL_GUARD)
            )
          )
        );

        assert.deepStrictEqual(htmlOnlySent, { messageId: "sg_msg_html_only" });
        assert.deepStrictEqual(
          JSON.parse(htmlOnlyFake.recorded[0]?.body ?? "{}").content,
          [{ type: "text/html", value: "<p>Hello world</p>" }]
        );
      })
  );

  it.effect("blocks requests when OutboundGuard refuses api.sendgrid.com", () =>
    Effect.gen(function* blockedByGuard() {
      const fake = makeHttpClient(() =>
        Effect.succeed(new Response(null, { status: 202 }))
      );

      const layer = sendGridProviderLayer.pipe(
        Layer.provide(fake.layer),
        Layer.provide(BLOCK_ALL_GUARD)
      );

      const exit = yield* Effect.gen(function* runSend() {
        const provider = yield* SendGridProvider;

        return yield* provider.send(SETTINGS, SAMPLE_EMAIL);
      }).pipe(Effect.provide(layer), Effect.exit);

      assert.isTrue(Exit.isFailure(exit));
      assert.strictEqual(fake.recorded.length, 0);

      if (Exit.isFailure(exit)) {
        const [err] = exit.cause.reasons;

        assert.isTrue(
          err?._tag === "Fail" &&
            err.error instanceof SendFailed &&
            err.error.reason === "blocked"
        );
      }
    })
  );

  it.effect(
    "classifies HTTP status codes into auth, deferred, failed, and rejected without leaking secrets",
    () =>
      Effect.gen(function* classifyStatuses() {
        const cases: readonly {
          readonly expected: "auth" | "deferred" | "failed" | "rejected";
          readonly status: number;
        }[] = [
          { expected: "auth", status: 401 },
          { expected: "auth", status: 403 },
          { expected: "deferred", status: 429 },
          { expected: "deferred", status: 503 },
          { expected: "failed", status: 500 },
          { expected: "failed", status: 502 },
          { expected: "failed", status: 504 },
          { expected: "rejected", status: 400 },
          { expected: "rejected", status: 413 },
          { expected: "rejected", status: 422 },
        ];

        for (const testCase of cases) {
          const fake = makeHttpClient(() =>
            Effect.succeed(
              new Response(`error body containing ${TEST_API_KEY}`, {
                status: testCase.status,
              })
            )
          );

          const layer = sendGridProviderLayer.pipe(
            Layer.provide(fake.layer),
            Layer.provide(ALLOW_ALL_GUARD)
          );

          const exit = yield* Effect.gen(function* runSend() {
            const provider = yield* SendGridProvider;

            return yield* provider.send(SETTINGS, SAMPLE_EMAIL);
          }).pipe(Effect.provide(layer), Effect.exit);

          assert.isTrue(Exit.isFailure(exit), `status ${testCase.status}`);

          if (Exit.isFailure(exit) && exit.cause.reasons[0]?._tag === "Fail") {
            const failure = exit.cause.reasons[0].error;

            if (testCase.expected === "deferred") {
              assert.instanceOf(failure, SendDeferred);
              assert.isTrue(failure.everyEmail);
              assert.notInclude(failure.failed.detail, TEST_API_KEY);
            } else {
              assert.instanceOf(failure, SendFailed);
              assert.strictEqual(failure.reason, testCase.expected);
              assert.notInclude(failure.detail, TEST_API_KEY);
            }
          }
        }
      })
  );

  it.effect("defers on connect errors and fails cleanly on send timeout", () =>
    Effect.gen(function* transportAndTimeout() {
      const connectError = new HttpClientError.HttpClientError({
        reason: new HttpClientError.TransportError({
          cause: Object.assign(new Error(`secret ${TEST_API_KEY}`), {
            code: "ECONNREFUSED",
          }),
          request: HttpClientRequest.post(
            "https://api.sendgrid.com/v3/mail/send"
          ),
        }),
      });

      const connectFake = makeHttpClient(() => Effect.fail(connectError));

      const connectExit = yield* Effect.gen(function* runSend() {
        const provider = yield* SendGridProvider;

        return yield* provider.send(SETTINGS, SAMPLE_EMAIL);
      }).pipe(
        Effect.provide(
          sendGridProviderLayer.pipe(
            Layer.provide(connectFake.layer),
            Layer.provide(ALLOW_ALL_GUARD)
          )
        ),
        Effect.exit
      );

      assert.isTrue(Exit.isFailure(connectExit));

      if (
        Exit.isFailure(connectExit) &&
        connectExit.cause.reasons[0]?._tag === "Fail"
      ) {
        const failure = connectExit.cause.reasons[0].error;

        assert.instanceOf(failure, SendDeferred);
        assert.isTrue(failure.everyEmail);
        assert.notInclude(failure.failed.detail, TEST_API_KEY);
      }

      const hangingFake = makeHttpClient(() => Effect.never);

      const fiber = yield* Effect.gen(function* runTimeout() {
        const provider = yield* SendGridProvider;

        return yield* provider.send(SETTINGS, SAMPLE_EMAIL);
      }).pipe(
        Effect.provide(
          sendGridProviderLayer.pipe(
            Layer.provide(hangingFake.layer),
            Layer.provide(ALLOW_ALL_GUARD)
          )
        ),
        Effect.forkChild
      );

      yield* TestClock.adjust(SENDGRID_SEND_TIMEOUT);
      const timeoutExit = yield* Fiber.await(fiber);

      assert.isTrue(Exit.isFailure(timeoutExit));

      if (
        Exit.isFailure(timeoutExit) &&
        timeoutExit.cause.reasons[0]?._tag === "Fail"
      ) {
        const failure = timeoutExit.cause.reasons[0].error;

        assert.instanceOf(failure, SendFailed);
        assert.strictEqual(failure.reason, "failed");
      }
    })
  );

  it.effect(
    "inspects scopes and discovers authenticated domains + DKIM selectors, degrading cleanly for narrow send-only keys",
    () =>
      Effect.gen(function* inspectScopesAndDomains() {
        const fullFake = makeHttpClient((req) => {
          if (req.url.endsWith("/v3/scopes")) {
            return Effect.succeed(
              Response.json({
                scopes: [
                  "mail.send",
                  "whitelabel.read",
                  "user.webhooks.event.settings.read",
                  "user.webhooks.event.settings.create",
                  "user.webhooks.event.settings.update",
                ],
              })
            );
          }

          if (req.url.endsWith("/v3/whitelabel/domains?limit=50")) {
            return Effect.succeed(
              Response.json([
                {
                  dns: {
                    dkim1: { host: "s1._domainkey.acme.test" },
                    dkim2: { host: "s2._domainkey" },
                  },
                  domain: "acme.test",
                  valid: true,
                },
                {
                  dns: {
                    dkim: { host: "m1._domainkey.manual.test" },
                  },
                  domain: "manual.test",
                  valid: true,
                },
                {
                  dns: {
                    dkim1: { host: "em1._domainkey.pending.test" },
                  },
                  domain: "pending.test",
                  valid: false,
                },
              ])
            );
          }

          return Effect.succeed(new Response("not found", { status: 404 }));
        });

        const fullInspection = yield* Effect.gen(function* runInspect() {
          const provider = yield* SendGridProvider;

          return yield* provider.inspect({
            apiKey: Redacted.make(TEST_API_KEY),
          });
        }).pipe(
          Effect.provide(
            sendGridProviderLayer.pipe(
              Layer.provide(fullFake.layer),
              Layer.provide(ALLOW_ALL_GUARD)
            )
          )
        );

        assert.deepStrictEqual(fullInspection, {
          canConfigureWebhooks: true,
          canListDomains: true,
          canSend: true,
          domains: [
            {
              dkimSelectors: ["s1", "s2"],
              domain: "acme.test",
              verified: true,
            },
            {
              dkimSelectors: ["m1"],
              domain: "manual.test",
              verified: true,
            },
            {
              dkimSelectors: ["em1"],
              domain: "pending.test",
              verified: false,
            },
          ],
          provider: "sendgrid",
        });

        const partialWebhookFake = makeHttpClient(() =>
          Effect.succeed(
            Response.json({
              scopes: ["mail.send", "user.webhooks.event.settings.create"],
            })
          )
        );

        const partialWebhookInspection = yield* Effect.gen(
          function* runPartial() {
            const provider = yield* SendGridProvider;

            return yield* provider.inspect({
              apiKey: Redacted.make("test-sg-cccc"),
            });
          }
        ).pipe(
          Effect.provide(
            sendGridProviderLayer.pipe(
              Layer.provide(partialWebhookFake.layer),
              Layer.provide(ALLOW_ALL_GUARD)
            )
          )
        );

        assert.isFalse(partialWebhookInspection.canConfigureWebhooks);

        const narrowFake = makeHttpClient(() =>
          Effect.succeed(Response.json({ scopes: ["mail.send"] }))
        );

        const narrowInspection = yield* Effect.gen(function* runNarrow() {
          const provider = yield* SendGridProvider;

          return yield* provider.inspect({
            apiKey: Redacted.make("test-sg-bbbb"),
          });
        }).pipe(
          Effect.provide(
            sendGridProviderLayer.pipe(
              Layer.provide(narrowFake.layer),
              Layer.provide(ALLOW_ALL_GUARD)
            )
          )
        );

        assert.deepStrictEqual(narrowInspection, {
          canConfigureWebhooks: false,
          canListDomains: false,
          canSend: true,
          domains: [],
          provider: "sendgrid",
        });
        assert.strictEqual(narrowFake.recorded.length, 1);
      })
  );

  it.effect(
    "fails inspection with auth on 401/403 and fails on inspect timeout or malformed JSON",
    () =>
      Effect.gen(function* inspectFailures() {
        const authFake = makeHttpClient(() =>
          Effect.succeed(new Response("unauthorized", { status: 401 }))
        );

        const authExit = yield* Effect.gen(function* runAuth() {
          const provider = yield* SendGridProvider;

          return yield* provider.inspect({
            apiKey: Redacted.make(TEST_API_KEY),
          });
        }).pipe(
          Effect.provide(
            sendGridProviderLayer.pipe(
              Layer.provide(authFake.layer),
              Layer.provide(ALLOW_ALL_GUARD)
            )
          ),
          Effect.exit
        );

        assert.isTrue(
          Exit.isFailure(authExit) &&
            authExit.cause.reasons[0]?._tag === "Fail" &&
            authExit.cause.reasons[0].error.reason === "auth"
        );

        const malformedFake = makeHttpClient(() =>
          Effect.succeed(new Response("not-json", { status: 200 }))
        );

        const malformedExit = yield* Effect.gen(function* runMalformed() {
          const provider = yield* SendGridProvider;

          return yield* provider.inspect({
            apiKey: Redacted.make(TEST_API_KEY),
          });
        }).pipe(
          Effect.provide(
            sendGridProviderLayer.pipe(
              Layer.provide(malformedFake.layer),
              Layer.provide(ALLOW_ALL_GUARD)
            )
          ),
          Effect.exit
        );

        assert.isTrue(
          Exit.isFailure(malformedExit) &&
            malformedExit.cause.reasons[0]?._tag === "Fail" &&
            malformedExit.cause.reasons[0].error.reason === "failed"
        );

        const hangingFake = makeHttpClient(() => Effect.never);

        const fiber = yield* Effect.gen(function* runTimeout() {
          const provider = yield* SendGridProvider;

          return yield* provider.inspect({
            apiKey: Redacted.make(TEST_API_KEY),
          });
        }).pipe(
          Effect.provide(
            sendGridProviderLayer.pipe(
              Layer.provide(hangingFake.layer),
              Layer.provide(ALLOW_ALL_GUARD)
            )
          ),
          Effect.forkChild
        );

        yield* TestClock.adjust(SENDGRID_INSPECT_TIMEOUT);
        const timeoutExit = yield* Fiber.await(fiber);

        assert.isTrue(
          Exit.isFailure(timeoutExit) &&
            timeoutExit.cause.reasons[0]?._tag === "Fail" &&
            timeoutExit.cause.reasons[0].error.reason === "failed"
        );
      })
  );

  it.effect(
    "creates a dedicated Event Webhook without overwriting existing webhooks, enables ECDSA signing, and degrades gracefully on 403/409 limits",
    () =>
      Effect.gen(function* configureWebhooksFlows() {
        const { publicKeyBase64 } = generateEcdsaKeyPair();

        const targetUrl =
          "https://mailquilt.test/api/webhooks/sendgrid?token=t1";

        const createFake = makeHttpClient((req) => {
          if (
            req.method === "GET" &&
            req.url.endsWith("/v3/user/webhooks/event/settings/all")
          ) {
            return Effect.succeed(
              Response.json({
                webhooks: [
                  {
                    enabled: true,
                    id: "wh_existing_other",
                    url: "https://other.example/hook",
                  },
                ],
              })
            );
          }

          if (
            req.method === "POST" &&
            req.url.endsWith("/v3/user/webhooks/event/settings")
          ) {
            assert.deepStrictEqual(JSON.parse(req.body), {
              bounce: true,
              dropped: true,
              enabled: true,
              friendly_name: "Mailquilt",
              spam_report: true,
              url: targetUrl,
            });

            return Effect.succeed(
              Response.json({ id: "wh_mailquilt_new" }, { status: 201 })
            );
          }

          if (
            req.method === "PATCH" &&
            req.url.endsWith(
              "/v3/user/webhooks/event/settings/signed/wh_mailquilt_new"
            )
          ) {
            assert.deepStrictEqual(JSON.parse(req.body), { enabled: true });

            return Effect.succeed(
              Response.json({ public_key: publicKeyBase64 })
            );
          }

          return Effect.succeed(new Response("unexpected", { status: 500 }));
        });

        const created = yield* Effect.gen(function* runCreate() {
          const provider = yield* SendGridProvider;

          return yield* provider.configureWebhooks({
            apiKey: Redacted.make(TEST_API_KEY),
            existingWebhookId: null,
            webhookUrl: targetUrl,
          });
        }).pipe(
          Effect.provide(
            sendGridProviderLayer.pipe(
              Layer.provide(createFake.layer),
              Layer.provide(ALLOW_ALL_GUARD)
            )
          )
        );

        assert.isTrue(created.webhookConfigured);
        assert.strictEqual(created.webhookId, "wh_mailquilt_new");
        assert.strictEqual(created.reason, null);
        assert.strictEqual(
          created.webhookPublicKey === null
            ? null
            : Redacted.value(created.webhookPublicKey),
          publicKeyBase64
        );

        const limitFake = makeHttpClient((req) => {
          if (req.method === "GET") {
            return Effect.succeed(Response.json({ webhooks: [] }));
          }

          return Effect.succeed(
            Response.json({ errors: [{ message: "limit" }] }, { status: 409 })
          );
        });

        const limited = yield* Effect.gen(function* runLimited() {
          const provider = yield* SendGridProvider;

          return yield* provider.configureWebhooks({
            apiKey: Redacted.make(TEST_API_KEY),
            existingWebhookId: null,
            webhookUrl: targetUrl,
          });
        }).pipe(
          Effect.provide(
            sendGridProviderLayer.pipe(
              Layer.provide(limitFake.layer),
              Layer.provide(ALLOW_ALL_GUARD)
            )
          )
        );

        assert.isFalse(limited.webhookConfigured);
        assert.isNotNull(limited.reason);

        const forbiddenFake = makeHttpClient(() =>
          Effect.succeed(new Response("forbidden", { status: 403 }))
        );

        const forbidden = yield* Effect.gen(function* runForbidden() {
          const provider = yield* SendGridProvider;

          return yield* provider.configureWebhooks({
            apiKey: Redacted.make("test-sg-bbbb"),
            existingWebhookId: null,
            webhookUrl: targetUrl,
          });
        }).pipe(
          Effect.provide(
            sendGridProviderLayer.pipe(
              Layer.provide(forbiddenFake.layer),
              Layer.provide(ALLOW_ALL_GUARD)
            )
          )
        );

        assert.isFalse(forbidden.webhookConfigured);
        assert.isNotNull(forbidden.reason);

        const badKeyFake = makeHttpClient((req) => {
          if (req.method === "GET") {
            return Effect.succeed(Response.json({ webhooks: [] }));
          }

          if (req.method === "POST") {
            return Effect.succeed(
              Response.json({ id: "wh_bad_key" }, { status: 201 })
            );
          }

          return Effect.succeed(
            Response.json({ public_key: "AAAAAAAAAAAAAAAA" })
          );
        });

        const badKeyResult = yield* Effect.gen(function* runBadKey() {
          const provider = yield* SendGridProvider;

          return yield* provider.configureWebhooks({
            apiKey: Redacted.make(TEST_API_KEY),
            existingWebhookId: null,
            webhookUrl: targetUrl,
          });
        }).pipe(
          Effect.provide(
            sendGridProviderLayer.pipe(
              Layer.provide(badKeyFake.layer),
              Layer.provide(ALLOW_ALL_GUARD)
            )
          )
        );

        assert.isFalse(badKeyResult.webhookConfigured);
        assert.isNull(badKeyResult.webhookPublicKey);
        assert.isNotNull(badKeyResult.reason);

        const writeMethods: string[] = [];

        const unreadableListFake = makeHttpClient((req) => {
          if (req.method !== "GET") {
            writeMethods.push(req.method);
          }

          return Effect.succeed(new Response("not-json", { status: 200 }));
        });

        const unreadableListResult = yield* Effect.gen(
          function* runUnreadableList() {
            const provider = yield* SendGridProvider;

            return yield* provider.configureWebhooks({
              apiKey: Redacted.make(TEST_API_KEY),
              existingWebhookId: null,
              webhookUrl: targetUrl,
            });
          }
        ).pipe(
          Effect.provide(
            sendGridProviderLayer.pipe(
              Layer.provide(unreadableListFake.layer),
              Layer.provide(ALLOW_ALL_GUARD)
            )
          )
        );

        assert.isFalse(unreadableListResult.webhookConfigured);
        assert.include(
          unreadableListResult.reason ?? "",
          "unreadable Event Webhook list"
        );
        assert.deepStrictEqual(writeMethods, []);
      })
  );

  it.effect(
    "verifies native node:crypto ECDSA P-256 webhook signatures (raw base64 & PEM), maps all feedback types, and rejects stale/tampered signatures",
    () =>
      Effect.gen(function* verifyWebhooks() {
        const { privateKey, publicKeyBase64, publicKeyPem } =
          generateEcdsaKeyPair();

        const now = DateTime.makeUnsafe(1_760_000_000_000);
        const timestampHeader = "1760000000";

        const rawJson = JSON.stringify([
          {
            event: "bounce",
            sg_event_id: "ev_hard",
            sg_message_id: "sg_msg_1.filterdrecv-12345.0",
            status: "5.1.1",
            type: "bounce",
          },
          {
            event: "bounce",
            sg_event_id: "ev_blocked",
            sg_message_id: "sg_msg_2.filterdrecv-12345.0",
            status: "5.7.1",
            type: "blocked",
          },
          {
            event: "bounce",
            sg_event_id: "ev_temp_4xx",
            sg_message_id: "sg_msg_3.filterdrecv-12345.0",
            status: "4.2.2",
            type: "bounce",
          },
          {
            event: "dropped",
            sg_event_id: "ev_drop",
            sg_message_id: "sg_msg_4.recvd-1",
          },
          {
            event: "deferred",
            sg_event_id: "ev_def",
            sg_message_id: "sg_msg_5.recvd-2",
          },
          {
            event: "spamreport",
            sg_event_id: "ev_spam",
            sg_message_id: "sg_msg_6.recvd-3",
          },
          {
            event: "delivered",
            sg_event_id: "ev_ok",
            sg_message_id: "sg_msg_7.recvd-4",
          },
          {
            event: "open",
            sg_event_id: "ev_open",
            sg_message_id: "sg_msg_8.recvd-5",
          },
        ]);

        const rawBodyBytes = new TextEncoder().encode(rawJson);

        const signatureHeader = signEventWebhook(
          privateKey,
          timestampHeader,
          rawBodyBytes
        );

        const verified = yield* verifySendGridWebhook({
          now,
          publicKeyBase64: Redacted.make(publicKeyBase64),
          rawBodyBytes,
          signatureHeader,
          timestampHeader,
        });

        assert.deepStrictEqual(verified.items, [
          {
            eventId: "ev_hard",
            feedback: { kind: "hard-bounce", providerMessageId: "sg_msg_1" },
          },
          {
            eventId: "ev_blocked",
            feedback: { kind: "soft-bounce", providerMessageId: "sg_msg_2" },
          },
          {
            eventId: "ev_temp_4xx",
            feedback: { kind: "soft-bounce", providerMessageId: "sg_msg_3" },
          },
          {
            eventId: "ev_drop",
            feedback: { kind: "hard-bounce", providerMessageId: "sg_msg_4" },
          },
          {
            eventId: "ev_spam",
            feedback: { kind: "complaint", providerMessageId: "sg_msg_6" },
          },
        ]);

        const verifiedPem = yield* verifySendGridWebhook({
          now,
          publicKeyBase64: Redacted.make(publicKeyPem),
          rawBodyBytes,
          signatureHeader,
          timestampHeader,
        });

        assert.strictEqual(verifiedPem.items.length, 5);

        const staleTimestamp = String(1_760_000_000 - 901);

        const staleSig = signEventWebhook(
          privateKey,
          staleTimestamp,
          rawBodyBytes
        );

        const staleExit = yield* verifySendGridWebhook({
          now,
          publicKeyBase64: Redacted.make(publicKeyBase64),
          rawBodyBytes,
          signatureHeader: staleSig,
          timestampHeader: staleTimestamp,
        }).pipe(Effect.exit);

        assert.isTrue(
          Exit.isFailure(staleExit) &&
            staleExit.cause.reasons[0]?._tag === "Fail" &&
            staleExit.cause.reasons[0].error instanceof InvalidSendGridWebhook
        );

        const tamperedBytes = new TextEncoder().encode(`${rawJson} `);

        const tamperedExit = yield* verifySendGridWebhook({
          now,
          publicKeyBase64: Redacted.make(publicKeyBase64),
          rawBodyBytes: tamperedBytes,
          signatureHeader,
          timestampHeader,
        }).pipe(Effect.exit);

        assert.isTrue(
          Exit.isFailure(tamperedExit) &&
            tamperedExit.cause.reasons[0]?._tag === "Fail" &&
            tamperedExit.cause.reasons[0].error instanceof
              InvalidSendGridWebhook
        );

        const malformedKeyExit = yield* verifySendGridWebhook({
          now,
          publicKeyBase64: Redacted.make("not-a-valid-spki-key===="),
          rawBodyBytes,
          signatureHeader,
          timestampHeader,
        }).pipe(Effect.exit);

        assert.isTrue(
          Exit.isFailure(malformedKeyExit) &&
            malformedKeyExit.cause.reasons[0]?._tag === "Fail" &&
            malformedKeyExit.cause.reasons[0].error instanceof
              InvalidSendGridWebhook
        );

        assert.strictEqual(
          normalizeSendGridMessageId("  abc123.filterdrecv-1  "),
          "abc123"
        );
      })
  );
});
