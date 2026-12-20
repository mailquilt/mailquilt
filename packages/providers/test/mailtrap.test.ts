import { createHmac } from "node:crypto";

import { assert, describe, it } from "@effect/vitest";
import { MailtrapProvider, OutboundBlocked, OutboundGuard } from "@repo/core";
import {
  Context,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Redacted,
  Ref,
} from "effect";
import type { HttpBody } from "effect/http";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientError,
  HttpClientResponse,
} from "effect/http";
import { NetAddress } from "effect/net";
import { TestClock } from "effect/testing";

import {
  MAILTRAP_INSPECT_TIMEOUT,
  MAILTRAP_SEND_TIMEOUT,
  mailtrapProviderLayer,
  verifyMailtrapWebhook,
} from "../src/mailtrap.ts";

const SECRET_API_TOKEN = "test-tok-aaaa";

const SIGNING_SECRET = "test-sign-aaaa";

interface RecordedRequest {
  readonly authorization: string | undefined;
  readonly body: string | null;
  readonly method: string;
  readonly redirect: globalThis.RequestInit["redirect"];
  readonly url: string;
}

type PlannedHandler =
  | {
      readonly body: string | ReadableStream<Uint8Array>;
      readonly status: number;
    }
  | "never"
  | "connect-error"
  | "read-error";

class FakeMailtrap extends Context.Service<
  FakeMailtrap,
  {
    readonly blockHost: (host: string) => Effect.Effect<void>;
    readonly checkedHosts: Effect.Effect<readonly string[]>;
    readonly enqueue: (
      ...responses: readonly PlannedHandler[]
    ) => Effect.Effect<void>;
    readonly requests: Effect.Effect<readonly RecordedRequest[]>;
  }
>()("test/FakeMailtrap") {}

const readRequestBody = (body: HttpBody.HttpBody) => {
  if (body._tag === "Uint8Array") {
    return new TextDecoder("utf-8").decode(body.body);
  }

  return null;
};

const makeFakeMailtrapLayer = () =>
  Layer.effectContext(
    Effect.gen(function* setupFakeMailtrap() {
      const requests = yield* Ref.make<readonly RecordedRequest[]>([]);
      const checkedHosts = yield* Ref.make<readonly string[]>([]);
      const blockedHosts = yield* Ref.make<ReadonlySet<string>>(new Set());
      const queue = yield* Ref.make<readonly PlannedHandler[]>([]);

      const http = HttpClient.make((request) =>
        Effect.gen(function* handleRequest() {
          const requestInit = yield* Effect.serviceOption(
            FetchHttpClient.RequestInit
          );

          yield* Ref.update(requests, (list) => [
            ...list,
            {
              authorization: request.headers.authorization,
              body: readRequestBody(request.body),
              method: request.method,
              redirect: Option.isSome(requestInit)
                ? requestInit.value.redirect
                : undefined,
              url: request.url,
            },
          ]);

          const next = yield* Ref.modify(queue, (items) => {
            const [head, ...tail] = items;

            return [head, tail] as const;
          });

          if (next === undefined) {
            return HttpClientResponse.fromWeb(
              request,
              Response.json({
                message_ids: ["0c7fd939-02cf-11ed-88c2-0a58a9feac02"],
                success: true,
              })
            );
          }

          if (next === "never") {
            return yield* Effect.never;
          }

          if (next === "connect-error") {
            const cause = Object.assign(
              new Error(
                `connect ECONNREFUSED ${request.url} Bearer ${SECRET_API_TOKEN}`
              ),
              { code: "ECONNREFUSED", syscall: "connect" }
            );

            return yield* new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({ cause, request }),
            });
          }

          if (next === "read-error") {
            const cause = Object.assign(
              new Error(
                `read ETIMEDOUT ${request.url} Bearer ${SECRET_API_TOKEN}`
              ),
              { code: "ETIMEDOUT", syscall: "read" }
            );

            return yield* new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({ cause, request }),
            });
          }

          return HttpClientResponse.fromWeb(
            request,
            new Response(next.body, { status: next.status })
          );
        })
      );

      const guard = OutboundGuard.of({
        check: (host, port) =>
          Effect.gen(function* checkOutboundHost() {
            yield* Ref.update(checkedHosts, (hosts) => [...hosts, host]);

            const blocked = yield* Ref.get(blockedHosts);

            if (blocked.has(host)) {
              return yield* new OutboundBlocked({ host });
            }

            return NetAddress.inetAddressFromIpStringUnsafe(
              "203.0.113.10",
              port
            );
          }),
      });

      const fake = FakeMailtrap.of({
        blockHost: (host) =>
          Ref.update(blockedHosts, (set) => new Set([...set, host])),
        checkedHosts: Ref.get(checkedHosts),
        enqueue: (...responses) =>
          Ref.update(queue, (existing) => [...existing, ...responses]),
        requests: Ref.get(requests),
      });

      return Context.make(HttpClient.HttpClient, http).pipe(
        Context.add(OutboundGuard, guard),
        Context.add(FakeMailtrap, fake)
      );
    })
  );

const testLayer = () =>
  mailtrapProviderLayer.pipe(Layer.provideMerge(makeFakeMailtrapLayer()));

const signMailtrapBody = (rawBody: string, secret = SIGNING_SECRET) =>
  createHmac("sha256", secret).update(rawBody, "utf-8").digest("hex");

const sampleEmail = {
  from: { email: "news@example.com", name: "Acme News" },
  headers: {
    "List-Unsubscribe": "<https://mailquilt.test/unsubscribe?token=abc>",
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  },
  html: "<p>Hello</p>",
  replyTo: "reply@example.com",
  subject: "Spring\r\nUpdate",
  text: "Hello",
  to: "reader@example.org",
};

describe(MailtrapProvider, () => {
  describe("send", () => {
    it.effect(
      "sends bulk stream messages to bulk.api.mailtrap.io with Bearer auth and JSON payload",
      () =>
        Effect.gen(function* testBulkSend() {
          const provider = yield* MailtrapProvider;
          const fake = yield* FakeMailtrap;

          const sent = yield* provider.send(
            {
              account: {
                domainId: 12,
                stream: "bulk",
                webhookConfigured: true,
              },
              credentials: { apiToken: Redacted.make(SECRET_API_TOKEN) },
            },
            sampleEmail
          );

          assert.strictEqual(
            sent.messageId,
            "0c7fd939-02cf-11ed-88c2-0a58a9feac02"
          );

          const hosts = yield* fake.checkedHosts;
          assert.deepStrictEqual(hosts, ["bulk.api.mailtrap.io"]);

          const [req] = yield* fake.requests;
          assert.isDefined(req);
          assert.strictEqual(req?.method, "POST");
          assert.strictEqual(req?.url, "https://bulk.api.mailtrap.io/api/send");
          assert.strictEqual(req?.authorization, `Bearer ${SECRET_API_TOKEN}`);
          assert.strictEqual(req?.redirect, "manual");

          const payload = JSON.parse(req?.body ?? "{}");

          assert.deepStrictEqual(payload, {
            from: { email: "news@example.com", name: "Acme News" },
            headers: {
              "List-Unsubscribe":
                "<https://mailquilt.test/unsubscribe?token=abc>",
              "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
              "Reply-To": "reply@example.com",
            },
            html: "<p>Hello</p>",
            subject: "SpringUpdate",
            text: "Hello",
            to: [{ email: "reader@example.org" }],
          });
        }).pipe(Effect.provide(testLayer()))
    );

    it.effect(
      "sends transactional stream messages to send.api.mailtrap.io and omits empty sender name",
      () =>
        Effect.gen(function* testTransactionalSend() {
          const provider = yield* MailtrapProvider;
          const fake = yield* FakeMailtrap;

          yield* provider.send(
            {
              account: {
                domainId: null,
                stream: "transactional",
                webhookConfigured: false,
              },
              credentials: { apiToken: Redacted.make(SECRET_API_TOKEN) },
            },
            {
              from: { email: "receipts@example.com", name: null },
              subject: "Receipt",
              text: "Thanks",
              to: "buyer@example.org",
            }
          );

          const hosts = yield* fake.checkedHosts;
          assert.deepStrictEqual(hosts, ["send.api.mailtrap.io"]);

          const [req] = yield* fake.requests;
          assert.strictEqual(req?.url, "https://send.api.mailtrap.io/api/send");

          const payload = JSON.parse(req?.body ?? "{}");

          assert.deepStrictEqual(payload, {
            from: { email: "receipts@example.com" },
            subject: "Receipt",
            text: "Thanks",
            to: [{ email: "buyer@example.org" }],
          });
        }).pipe(Effect.provide(testLayer()))
    );

    it.effect(
      "maps 401/403 to auth, 429/503/connect to deferred, 500/502/504/read to failed, and 400/422 to rejected without leaking secrets",
      () =>
        Effect.gen(function* testErrorMapping() {
          const provider = yield* MailtrapProvider;
          const fake = yield* FakeMailtrap;

          const settings = {
            account: {
              domainId: null,
              stream: "bulk" as const,
              webhookConfigured: false,
            },
            credentials: { apiToken: Redacted.make(SECRET_API_TOKEN) },
          };

          yield* fake.enqueue(
            { body: "unauthorized", status: 401 },
            { body: "forbidden", status: 403 },
            { body: "rate limited", status: 429 },
            { body: "unavailable", status: 503 },
            "connect-error",
            { body: "boom", status: 500 },
            { body: "bad gw", status: 502 },
            { body: "timeout", status: 504 },
            "read-error",
            { body: "bad req", status: 400 },
            { body: "unprocessable", status: 422 }
          );

          const expectSendFailed = (expectedReason: string) =>
            Effect.gen(function* checkFail() {
              const exit = yield* provider
                .send(settings, sampleEmail)
                .pipe(Effect.exit);

              assert.isTrue(Exit.isFailure(exit));

              if (Exit.isFailure(exit)) {
                const [error] = exit.cause.reasons;
                assert.isDefined(error);

                if (error?._tag === "Fail") {
                  assert.strictEqual(error.error._tag, "SendFailed");

                  if (error.error._tag === "SendFailed") {
                    assert.strictEqual(error.error.reason, expectedReason);
                    assert.notInclude(error.error.detail, SECRET_API_TOKEN);
                  }
                }
              }
            });

          const expectDeferred = () =>
            Effect.gen(function* checkDefer() {
              const exit = yield* provider
                .send(settings, sampleEmail)
                .pipe(Effect.exit);

              assert.isTrue(Exit.isFailure(exit));

              if (Exit.isFailure(exit)) {
                const [error] = exit.cause.reasons;
                assert.isDefined(error);

                if (error?._tag === "Fail") {
                  assert.strictEqual(error.error._tag, "SendDeferred");

                  if (error.error._tag === "SendDeferred") {
                    assert.isTrue(error.error.everyEmail);
                    assert.notInclude(
                      error.error.failed.detail,
                      SECRET_API_TOKEN
                    );
                  }
                }
              }
            });

          yield* expectSendFailed("auth");
          yield* expectSendFailed("auth");
          yield* expectDeferred();
          yield* expectDeferred();
          yield* expectDeferred();
          yield* expectSendFailed("failed");
          yield* expectSendFailed("failed");
          yield* expectSendFailed("failed");
          yield* expectSendFailed("failed");
          yield* expectSendFailed("rejected");
          yield* expectSendFailed("rejected");
        }).pipe(Effect.provide(testLayer()))
    );

    it.effect("blocks send when OutboundGuard refuses the Mailtrap host", () =>
      Effect.gen(function* testGuardBlock() {
        const provider = yield* MailtrapProvider;
        const fake = yield* FakeMailtrap;

        yield* fake.blockHost("bulk.api.mailtrap.io");

        const exit = yield* provider
          .send(
            {
              account: {
                domainId: null,
                stream: "bulk",
                webhookConfigured: false,
              },
              credentials: { apiToken: Redacted.make(SECRET_API_TOKEN) },
            },
            sampleEmail
          )
          .pipe(Effect.exit);

        assert.isTrue(Exit.isFailure(exit));

        if (Exit.isFailure(exit) && exit.cause.reasons[0]?._tag === "Fail") {
          const err = exit.cause.reasons[0].error;
          assert.strictEqual(err._tag, "SendFailed");

          if (err._tag === "SendFailed") {
            assert.strictEqual(err.reason, "blocked");
          }
        }
      }).pipe(Effect.provide(testLayer()))
    );

    it.effect(
      "fails with SendFailed(failed) when send response exceeds 64 KiB or times out",
      () =>
        Effect.gen(function* testOversizeAndTimeout() {
          const provider = yield* MailtrapProvider;
          const fake = yield* FakeMailtrap;

          const settings = {
            account: {
              domainId: null,
              stream: "bulk" as const,
              webhookConfigured: false,
            },
            credentials: { apiToken: Redacted.make(SECRET_API_TOKEN) },
          };

          yield* fake.enqueue(
            { body: "x".repeat(70 * 1024), status: 200 },
            "never"
          );

          const oversizeExit = yield* provider
            .send(settings, sampleEmail)
            .pipe(Effect.exit);

          assert.isTrue(Exit.isFailure(oversizeExit));

          const fiber = yield* Effect.forkChild(
            provider.send(settings, sampleEmail)
          );

          yield* TestClock.adjust(
            Duration.sum(MAILTRAP_SEND_TIMEOUT, Duration.seconds(1))
          );

          const timeoutExit = yield* Fiber.await(fiber);
          assert.isTrue(Exit.isFailure(timeoutExit));
        }).pipe(Effect.provide(testLayer()))
    );
  });

  describe("inspect", () => {
    it.effect(
      "discovers account, verified domains, and DKIM selectors from mailtrap.io/api",
      () =>
        Effect.gen(function* testInspectSuccess() {
          const provider = yield* MailtrapProvider;
          const fake = yield* FakeMailtrap;

          yield* fake.enqueue(
            {
              body: JSON.stringify([{ id: 777, name: "Acme Account" }]),
              status: 200,
            },
            {
              body: JSON.stringify({
                data: [
                  {
                    compliance_status: "pending",
                    dns_records: [],
                    dns_verified: false,
                    domain_name: "pending.example.com",
                    id: 10,
                  },
                  {
                    compliance_status: "compliant",
                    dns_records: [
                      {
                        domain: "mt1._domainkey.mail.example.com",
                        type: "CNAME",
                      },
                      {
                        domain: "mt2._domainkey.mail.example.com",
                        name: "mt2._domainkey",
                        type: "CNAME",
                      },
                    ],
                    dns_verified: true,
                    domain_name: "MAIL.Example.COM",
                    id: 20,
                  },
                ],
              }),
              status: 200,
            }
          );

          const result = yield* provider.inspect({
            apiToken: Redacted.make(SECRET_API_TOKEN),
            stream: "bulk",
          });

          assert.deepStrictEqual(result, {
            accountId: 777,
            canConfigureWebhooks: true,
            canListDomains: true,
            domains: [
              {
                dkimSelectors: ["mt1", "mt2"],
                domain: "mail.example.com",
                id: 20,
                verified: true,
              },
              {
                dkimSelectors: [],
                domain: "pending.example.com",
                id: 10,
                verified: false,
              },
            ],
            provider: "mailtrap",
            stream: "bulk",
          });

          const hosts = yield* fake.checkedHosts;
          assert.deepStrictEqual(hosts, ["mailtrap.io", "mailtrap.io"]);
        }).pipe(Effect.provide(testLayer()))
    );

    it.effect(
      "fails with SendFailed(auth) on 401 and degrades gracefully on 403 send-only tokens",
      () =>
        Effect.gen(function* testInspectAuthAndNarrow() {
          const provider = yield* MailtrapProvider;
          const fake = yield* FakeMailtrap;

          yield* fake.enqueue(
            { body: "invalid", status: 401 },
            { body: "forbidden", status: 403 }
          );

          const authExit = yield* provider
            .inspect({
              apiToken: Redacted.make(SECRET_API_TOKEN),
              stream: "transactional",
            })
            .pipe(Effect.exit);

          assert.isTrue(Exit.isFailure(authExit));

          const narrow = yield* provider.inspect({
            apiToken: Redacted.make(SECRET_API_TOKEN),
            stream: "transactional",
          });

          assert.deepStrictEqual(narrow, {
            accountId: null,
            canConfigureWebhooks: false,
            canListDomains: false,
            domains: [],
            provider: "mailtrap",
            stream: "transactional",
          });
        }).pipe(Effect.provide(testLayer()))
    );

    it.effect("enforces inspect timeout", () =>
      Effect.gen(function* testInspectTimeout() {
        const provider = yield* MailtrapProvider;
        const fake = yield* FakeMailtrap;

        yield* fake.enqueue("never");

        const fiber = yield* Effect.forkChild(
          provider.inspect({
            apiToken: Redacted.make(SECRET_API_TOKEN),
            stream: "bulk",
          })
        );

        yield* TestClock.adjust(
          Duration.sum(MAILTRAP_INSPECT_TIMEOUT, Duration.seconds(1))
        );

        const exit = yield* Fiber.await(fiber);
        assert.isTrue(Exit.isFailure(exit));
      }).pipe(Effect.provide(testLayer()))
    );
  });

  describe("configureWebhooks", () => {
    it.effect("creates a Mailtrap webhook and captures signing_secret", () =>
      Effect.gen(function* testConfigureSuccess() {
        const provider = yield* MailtrapProvider;
        const fake = yield* FakeMailtrap;

        yield* fake.enqueue({
          body: JSON.stringify({
            data: { id: 99, signing_secret: SIGNING_SECRET },
          }),
          status: 201,
        });

        const result = yield* provider.configureWebhooks({
          apiToken: Redacted.make(SECRET_API_TOKEN),
          domainId: 20,
          stream: "bulk",
          webhookUrl:
            "https://mailquilt.test/api/webhooks/mailtrap?token=1.a.b",
        });

        assert.isTrue(result.webhookConfigured);
        assert.isNull(result.reason);
        assert.deepStrictEqual(result.eventsConfigured, [
          "bounce",
          "soft_bounce",
          "spam_complaint",
        ]);
        assert.strictEqual(
          Redacted.value(result.webhookSigningSecret ?? Redacted.make("")),
          SIGNING_SECRET
        );

        const reqs = yield* fake.requests;
        assert.strictEqual(reqs.length, 1);
        assert.strictEqual(reqs[0]?.url, "https://mailtrap.io/api/webhooks");
        assert.deepStrictEqual(JSON.parse(reqs[0]?.body ?? "{}"), {
          webhook: {
            domain_id: 20,
            event_types: ["bounce", "soft_bounce", "spam_complaint"],
            payload_format: "json",
            sending_stream: "bulk",
            url: "https://mailquilt.test/api/webhooks/mailtrap?token=1.a.b",
            webhook_type: "email_sending",
          },
        });
      }).pipe(Effect.provide(testLayer()))
    );

    it.effect("degrades gracefully on 403 or 422 webhook cap", () =>
      Effect.gen(function* testConfigureDegrade() {
        const provider = yield* MailtrapProvider;
        const fake = yield* FakeMailtrap;

        yield* fake.enqueue(
          { body: "forbidden", status: 403 },
          { body: "limit reached", status: 422 }
        );

        const forbidden = yield* provider.configureWebhooks({
          apiToken: Redacted.make(SECRET_API_TOKEN),
          domainId: null,
          stream: "bulk",
          webhookUrl:
            "https://mailquilt.test/api/webhooks/mailtrap?token=1.a.b",
        });

        assert.isFalse(forbidden.webhookConfigured);
        assert.isNull(forbidden.webhookSigningSecret);
        assert.isNotNull(forbidden.reason);

        const capped = yield* provider.configureWebhooks({
          apiToken: Redacted.make(SECRET_API_TOKEN),
          domainId: null,
          stream: "transactional",
          webhookUrl:
            "https://mailquilt.test/api/webhooks/mailtrap?token=1.a.b",
        });

        assert.isFalse(capped.webhookConfigured);
        assert.isNull(capped.webhookSigningSecret);
        assert.isNotNull(capped.reason);
      }).pipe(Effect.provide(testLayer()))
    );
  });

  describe(verifyMailtrapWebhook, () => {
    it.effect(
      "verifies valid raw-body HMAC-SHA256 (with or without sha256= prefix) and maps bounce, soft_bounce, spam, and ignores delivery",
      () =>
        Effect.gen(function* testVerifyValid() {
          const rawBody = JSON.stringify({
            events: [
              {
                event: "bounce",
                event_id: "evt-1",
                message_id: "msg-hard",
              },
              {
                event: "soft_bounce",
                event_id: "evt-2",
                message_id: "msg-soft",
              },
              {
                event: "spam",
                event_id: "evt-3",
                message_id: "msg-spam",
              },
              {
                event: "spam_complaint",
                event_id: "evt-4",
                message_id: "msg-complaint",
              },
              {
                event: "delivery",
                event_id: "evt-5",
                message_id: "msg-delivered",
              },
            ],
          });

          const hex = signMailtrapBody(rawBody);

          const verified = yield* verifyMailtrapWebhook({
            rawBody,
            signatureHeader: hex,
            signingSecret: Redacted.make(SIGNING_SECRET),
          });

          assert.deepStrictEqual(verified.events, [
            {
              eventId: "evt-1",
              feedback: Option.some({
                kind: "hard-bounce",
                providerMessageId: "msg-hard",
              }),
            },
            {
              eventId: "evt-2",
              feedback: Option.some({
                kind: "soft-bounce",
                providerMessageId: "msg-soft",
              }),
            },
            {
              eventId: "evt-3",
              feedback: Option.some({
                kind: "complaint",
                providerMessageId: "msg-spam",
              }),
            },
            {
              eventId: "evt-4",
              feedback: Option.some({
                kind: "complaint",
                providerMessageId: "msg-complaint",
              }),
            },
            {
              eventId: "evt-5",
              feedback: Option.none(),
            },
          ]);

          const prefixed = yield* verifyMailtrapWebhook({
            rawBody,
            signatureHeader: `sha256=${hex.toUpperCase()}`,
            signingSecret: Redacted.make(SIGNING_SECRET),
          });

          assert.strictEqual(prefixed.events.length, 5);
        })
    );

    it.effect("rejects missing, malformed, or tampered signatures", () =>
      Effect.gen(function* testVerifyInvalid() {
        const rawBody = JSON.stringify({
          events: [{ event: "bounce", event_id: "evt-1", message_id: "msg-1" }],
        });

        const wrongSig = signMailtrapBody(rawBody, "test-sign-bbbb");

        for (const badHeader of ["", "not-hex", wrongSig]) {
          const exit = yield* verifyMailtrapWebhook({
            rawBody,
            signatureHeader: badHeader,
            signingSecret: Redacted.make(SIGNING_SECRET),
          }).pipe(Effect.exit);

          assert.isTrue(Exit.isFailure(exit));
        }
      })
    );
  });
});
