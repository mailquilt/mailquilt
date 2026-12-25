import { createHmac } from "node:crypto";

import { assert, describe, it } from "@effect/vitest";
import { MailgunProvider, OutboundBlocked, OutboundGuard } from "@repo/core";
import {
  Context,
  DateTime,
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
  MAILGUN_INSPECT_TIMEOUT,
  MAILGUN_SEND_TIMEOUT,
  mailgunProviderLayer,
  normalizeMailgunMessageId,
  verifyMailgunWebhook,
} from "../src/mailgun.ts";

const SECRET_API_KEY = "test-key-aaaa";

const SIGNING_KEY = "test-sign-aaaa";

interface RecordedRequest {
  readonly authorization: string | undefined;
  readonly body: readonly (readonly [string, string])[] | string | null;
  readonly method: string;
  readonly redirect: globalThis.RequestInit["redirect"];
  readonly url: string;
}

interface MailgunTestEventData {
  readonly event: string;
  readonly id: string;
  readonly message?: {
    readonly headers?: {
      readonly "message-id"?: string;
    };
  };
  readonly severity?: string;
}

type PlannedHandler =
  | {
      readonly body: string | ReadableStream<Uint8Array>;
      readonly status: number;
    }
  | "never"
  | "connect-error"
  | "read-error";

class FakeMailgun extends Context.Service<
  FakeMailgun,
  {
    readonly blockHost: (host: string) => Effect.Effect<void>;
    readonly checkedHosts: Effect.Effect<readonly string[]>;
    readonly enqueue: (
      ...responses: readonly PlannedHandler[]
    ) => Effect.Effect<void>;
    readonly requests: Effect.Effect<readonly RecordedRequest[]>;
  }
>()("test/FakeMailgun") {}

const readRequestBody = (body: HttpBody.HttpBody) => {
  if (body._tag === "FormData") {
    const entries: [string, string][] = [];

    for (const [key, value] of body.formData.entries()) {
      entries.push([key, value instanceof File ? "[file]" : value]);
    }

    return entries;
  }

  if (body._tag === "Uint8Array") {
    return new TextDecoder("utf-8").decode(body.body);
  }

  return null;
};

const makeFakeMailgunLayer = () =>
  Layer.effectContext(
    Effect.gen(function* setupFakeMailgun() {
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
              Response.json({ id: "<20261220.default@mg.example.com>" })
            );
          }

          if (next === "never") {
            return yield* Effect.never;
          }

          if (next === "connect-error") {
            const cause = Object.assign(
              new Error(
                `connect ECONNREFUSED ${request.url} api:${SECRET_API_KEY}`
              ),
              { code: "ECONNREFUSED", syscall: "connect" }
            );

            return yield* new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({ cause, request }),
            });
          }

          if (next === "read-error") {
            const cause = Object.assign(
              new Error(`read ETIMEDOUT ${request.url} api:${SECRET_API_KEY}`),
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
              "34.160.63.108",
              port
            );
          }),
      });

      const fake = FakeMailgun.of({
        blockHost: (host) =>
          Ref.update(blockedHosts, (set) => new Set([...set, host])),
        checkedHosts: Ref.get(checkedHosts),
        enqueue: (...responses) =>
          Ref.update(queue, (items) => [...items, ...responses]),
        requests: Ref.get(requests),
      });

      const providerContext = yield* Layer.build(
        mailgunProviderLayer.pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          Layer.provide(Layer.succeed(OutboundGuard, guard))
        )
      );

      return providerContext.pipe(Context.add(FakeMailgun, fake));
    })
  );

const signPayload = (
  signingKey: string,
  timestamp: number | string,
  token: string,
  eventData: MailgunTestEventData
) => {
  const sig = createHmac("sha256", signingKey)
    .update(`${timestamp}${token}`)
    .digest("hex");

  return JSON.stringify({
    "event-data": eventData,
    signature: {
      signature: sig,
      timestamp: String(timestamp),
      token,
    },
  });
};

describe("Mailgun provider adapter", () => {
  it.effect(
    "sends multipart form data to fixed US and EU hosts with Basic auth, strips angle brackets, checks OutboundGuard, and disables redirects",
    () =>
      Effect.gen(function* sendsMultipartWithFixedHost() {
        const provider = yield* MailgunProvider;
        const fake = yield* FakeMailgun;

        yield* fake.enqueue(
          {
            body: JSON.stringify({ id: "  <20261220.abc@mg.example.com>  " }),
            status: 200,
          },
          {
            body: JSON.stringify({ id: "20261220.eu@eu.example.com" }),
            status: 200,
          }
        );

        const usSent = yield* provider.send(
          {
            account: {
              domain: "mg.example.com",
              region: "us",
            },
            credentials: { apiKey: Redacted.make(SECRET_API_KEY) },
          },
          {
            from: { email: "news@mg.example.com", name: "Acme News" },
            headers: {
              "List-Unsubscribe": "<https://mailquilt.test/u/1>",
              "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
            },
            html: "<p>Hello</p>",
            replyTo: "reply@mg.example.com",
            subject: "Weekly\r\nUpdate",
            text: "Hello",
            to: "alice@example.com",
          }
        );

        assert.strictEqual(usSent.messageId, "20261220.abc@mg.example.com");

        const euSent = yield* provider.send(
          {
            account: {
              domain: "eu.example.com",
              region: "eu",
            },
            credentials: { apiKey: Redacted.make(SECRET_API_KEY) },
          },
          {
            from: { email: "news@eu.example.com", name: null },
            subject: "EU Update",
            text: "Hi",
            to: "bob@example.com",
          }
        );

        assert.strictEqual(euSent.messageId, "20261220.eu@eu.example.com");
        assert.deepStrictEqual(yield* fake.checkedHosts, [
          "api.mailgun.net",
          "api.eu.mailgun.net",
        ]);

        const recorded = yield* fake.requests;
        assert.lengthOf(recorded, 2);

        const expectedAuth = `Basic ${Buffer.from(`api:${SECRET_API_KEY}`, "utf-8").toString("base64")}`;

        assert.strictEqual(
          recorded[0]?.url,
          "https://api.mailgun.net/v3/mg.example.com/messages"
        );
        assert.strictEqual(recorded[0]?.authorization, expectedAuth);
        assert.strictEqual(recorded[0]?.redirect, "manual");
        assert.deepStrictEqual(recorded[0]?.body, [
          ["from", "Acme News <news@mg.example.com>"],
          ["to", "alice@example.com"],
          ["subject", "WeeklyUpdate"],
          ["html", "<p>Hello</p>"],
          ["text", "Hello"],
          ["h:Reply-To", "reply@mg.example.com"],
          ["h:List-Unsubscribe", "<https://mailquilt.test/u/1>"],
          ["h:List-Unsubscribe-Post", "List-Unsubscribe=One-Click"],
        ]);

        assert.strictEqual(
          recorded[1]?.url,
          "https://api.eu.mailgun.net/v3/eu.example.com/messages"
        );
      }).pipe(Effect.provide(makeFakeMailgunLayer()))
  );

  it.effect(
    "blocks outbound requests before calling HttpClient when OutboundGuard refuses the host",
    () =>
      Effect.gen(function* refusesBlockedHost() {
        const provider = yield* MailgunProvider;
        const fake = yield* FakeMailgun;

        yield* fake.blockHost("api.mailgun.net");

        const error = yield* provider
          .send(
            {
              account: {
                domain: "mg.example.com",
                region: "us",
              },
              credentials: { apiKey: Redacted.make(SECRET_API_KEY) },
            },
            {
              from: { email: "news@mg.example.com", name: null },
              subject: "Test",
              text: "Hi",
              to: "alice@example.com",
            }
          )
          .pipe(Effect.flip);

        assert.strictEqual(error._tag, "SendFailed");

        if (error._tag === "SendFailed") {
          assert.strictEqual(error.reason, "blocked");
        }

        assert.deepStrictEqual(yield* fake.requests, []);
      }).pipe(Effect.provide(makeFakeMailgunLayer()))
  );

  it.effect(
    "maps HTTP statuses, connect/read errors, oversized bodies, and 15s timeouts accurately without leaking raw errors or API keys",
    () =>
      Effect.gen(function* verifiesErrorMapping() {
        const provider = yield* MailgunProvider;
        const fake = yield* FakeMailgun;

        const settings = {
          account: {
            domain: "mg.example.com",
            region: "us" as const,
          },
          credentials: { apiKey: Redacted.make(SECRET_API_KEY) },
        };

        const email = {
          from: { email: "news@mg.example.com", name: null },
          subject: "Hello",
          text: "Body",
          to: "alice@example.com",
        };

        const cases = [
          { expectedReason: "auth", expectedTag: "SendFailed", status: 401 },
          { expectedReason: "auth", expectedTag: "SendFailed", status: 403 },
          {
            expectedReason: "unavailable",
            expectedTag: "SendDeferred",
            status: 429,
          },
          {
            expectedReason: "unavailable",
            expectedTag: "SendDeferred",
            status: 503,
          },
          { expectedReason: "failed", expectedTag: "SendFailed", status: 500 },
          { expectedReason: "failed", expectedTag: "SendFailed", status: 502 },
          { expectedReason: "failed", expectedTag: "SendFailed", status: 504 },
          {
            expectedReason: "rejected",
            expectedTag: "SendFailed",
            status: 400,
          },
          {
            expectedReason: "rejected",
            expectedTag: "SendFailed",
            status: 402,
          },
          {
            expectedReason: "rejected",
            expectedTag: "SendFailed",
            status: 404,
          },
          {
            expectedReason: "rejected",
            expectedTag: "SendFailed",
            status: 422,
          },
        ] as const;

        for (const testCase of cases) {
          yield* fake.enqueue({ body: "error body", status: testCase.status });

          const error = yield* provider.send(settings, email).pipe(Effect.flip);

          assert.strictEqual(error._tag, testCase.expectedTag);

          if (error._tag === "SendDeferred") {
            assert.isTrue(error.everyEmail);
            assert.strictEqual(error.failed.reason, testCase.expectedReason);
          } else {
            assert.strictEqual(error.reason, testCase.expectedReason);
          }
        }

        yield* fake.enqueue("connect-error");

        const connectErr = yield* provider
          .send(settings, email)
          .pipe(Effect.flip);

        assert.strictEqual(connectErr._tag, "SendDeferred");

        if (connectErr._tag === "SendDeferred") {
          assert.isTrue(connectErr.everyEmail);
          assert.isFalse(connectErr.failed.detail.includes(SECRET_API_KEY));
          assert.isFalse(connectErr.failed.detail.includes("ECONNREFUSED"));
        }

        yield* fake.enqueue("read-error");
        const readErr = yield* provider.send(settings, email).pipe(Effect.flip);
        assert.strictEqual(readErr._tag, "SendFailed");

        if (readErr._tag === "SendFailed") {
          assert.strictEqual(readErr.reason, "failed");
          assert.isFalse(readErr.detail.includes(SECRET_API_KEY));
          assert.isFalse(readErr.detail.includes("ETIMEDOUT"));
        }

        yield* fake.enqueue({
          body: "x".repeat(70 * 1024),
          status: 200,
        });

        const oversizedErr = yield* provider
          .send(settings, email)
          .pipe(Effect.flip);

        assert.strictEqual(oversizedErr._tag, "SendFailed");

        yield* fake.enqueue({ body: "not-json", status: 200 });

        const unreadableErr = yield* provider
          .send(settings, email)
          .pipe(Effect.flip);

        assert.strictEqual(unreadableErr._tag, "SendFailed");

        yield* fake.enqueue("never");

        const fiber = yield* provider
          .send(settings, email)
          .pipe(Effect.flip, Effect.forkChild);

        yield* TestClock.adjust(
          Duration.sum(MAILGUN_SEND_TIMEOUT, Duration.seconds(1))
        );
        const timeoutErr = yield* Fiber.join(fiber);
        assert.strictEqual(timeoutErr._tag, "SendFailed");

        if (timeoutErr._tag === "SendFailed") {
          assert.strictEqual(timeoutErr.reason, "failed");
        }
      }).pipe(Effect.provide(makeFakeMailgunLayer()))
  );

  it.effect(
    "inspects Account API keys, extracts DKIM selectors, rejects 401 invalid keys, and degrades gracefully for narrow Domain Sending Keys",
    () =>
      Effect.gen(function* inspectsKeys() {
        const provider = yield* MailgunProvider;
        const fake = yield* FakeMailgun;

        yield* fake.enqueue(
          {
            body: JSON.stringify({
              items: [
                { name: "mg.example.com", state: "active" },
                { name: "pending.example.com", state: "unverified" },
              ],
            }),
            status: 200,
          },
          {
            body: JSON.stringify({
              domain: { name: "mg.example.com", state: "active" },
              sending_dns_records: [
                {
                  name: "k1._domainkey.mg.example.com",
                  record_type: "TXT",
                },
                {
                  name: "pic._domainkey.mg.example.com",
                  record_type: "TXT",
                },
                {
                  name: "email.mg.example.com",
                  record_type: "CNAME",
                },
              ],
            }),
            status: 200,
          },
          {
            body: JSON.stringify({ http_signing_key: SIGNING_KEY }),
            status: 200,
          }
        );

        const accountResult = yield* provider.inspect({
          apiKey: Redacted.make(SECRET_API_KEY),
          region: "us",
        });

        assert.deepStrictEqual(accountResult, {
          canConfigureWebhooks: true,
          canListDomains: true,
          domains: [
            {
              dkimSelectors: ["k1", "pic"],
              domain: "mg.example.com",
              state: "active",
              verified: true,
            },
            {
              dkimSelectors: [],
              domain: "pending.example.com",
              state: "unverified",
              verified: false,
            },
          ],
          provider: "mailgun",
          region: "us",
        });

        yield* fake.enqueue({ body: "Unauthorized", status: 401 });

        const invalidErr = yield* provider
          .inspect({
            apiKey: Redacted.make("bad-key"),
            region: "us",
          })
          .pipe(Effect.flip);

        assert.strictEqual(invalidErr.reason, "auth");

        yield* fake.enqueue(
          { body: "Forbidden", status: 403 },
          { body: "Forbidden", status: 403 }
        );

        const sendOnlyResult = yield* provider.inspect({
          apiKey: Redacted.make("domain-send-only-key"),
          domain: "mg.example.com",
          region: "eu",
        });

        assert.deepStrictEqual(sendOnlyResult, {
          canConfigureWebhooks: false,
          canListDomains: false,
          domains: [],
          provider: "mailgun",
          region: "eu",
        });

        yield* fake.enqueue("never");

        const fiber = yield* provider
          .inspect({
            apiKey: Redacted.make(SECRET_API_KEY),
            region: "us",
          })
          .pipe(Effect.flip, Effect.forkChild);

        yield* TestClock.adjust(
          Duration.sum(MAILGUN_INSPECT_TIMEOUT, Duration.seconds(1))
        );
        const timeoutErr = yield* Fiber.join(fiber);
        assert.strictEqual(timeoutErr.reason, "failed");
      }).pipe(Effect.provide(makeFakeMailgunLayer()))
  );

  it.effect(
    "configures webhooks without overwriting existing URLs and degrades cleanly on 3-URL cap or narrow keys",
    () =>
      Effect.gen(function* configuresWebhooks() {
        const provider = yield* MailgunProvider;
        const fake = yield* FakeMailgun;

        const targetUrl =
          "https://mailquilt.test/api/webhooks/mailgun?token=1.abc.def";

        yield* fake.enqueue(
          {
            body: JSON.stringify({ http_signing_key: SIGNING_KEY }),
            status: 200,
          },
          {
            body: JSON.stringify({
              webhooks: {
                complained: { urls: [targetUrl] },
                permanent_fail: { urls: ["https://existing.example/hook"] },
              },
            }),
            status: 200,
          },
          { body: JSON.stringify({ message: "updated" }), status: 200 },
          { body: JSON.stringify({ message: "created" }), status: 200 }
        );

        const configured = yield* provider.configureWebhooks({
          apiKey: Redacted.make(SECRET_API_KEY),
          domain: "mg.example.com",
          region: "us",
          webhookUrl: targetUrl,
        });

        assert.isTrue(configured.webhookConfigured);
        assert.isNull(configured.reason);
        assert.strictEqual(
          Redacted.value(configured.httpSigningKey ?? Redacted.make("")),
          SIGNING_KEY
        );
        assert.deepStrictEqual(configured.eventsConfigured, [
          "permanent_fail",
          "temporary_fail",
          "complained",
        ]);

        const reqs = yield* fake.requests;
        const putReq = reqs.find((req) => req.method === "PUT");
        const postReq = reqs.find((req) => req.method === "POST");

        assert.strictEqual(
          putReq?.url,
          "https://api.mailgun.net/v3/domains/mg.example.com/webhooks/permanent_fail"
        );
        const putParams = new URLSearchParams(String(putReq?.body ?? ""));
        assert.deepStrictEqual(putParams.getAll("url"), [
          "https://existing.example/hook",
          targetUrl,
        ]);

        assert.strictEqual(
          postReq?.url,
          "https://api.mailgun.net/v3/domains/mg.example.com/webhooks"
        );
        const postParams = new URLSearchParams(String(postReq?.body ?? ""));
        assert.strictEqual(postParams.get("id"), "temporary_fail");
        assert.strictEqual(postParams.get("url"), targetUrl);

        yield* fake.enqueue(
          {
            body: JSON.stringify({ http_signing_key: SIGNING_KEY }),
            status: 200,
          },
          {
            body: JSON.stringify({
              webhooks: {
                permanent_fail: {
                  urls: [
                    "https://a.example/1",
                    "https://b.example/2",
                    "https://c.example/3",
                  ],
                },
              },
            }),
            status: 200,
          }
        );

        const capped = yield* provider.configureWebhooks({
          apiKey: Redacted.make(SECRET_API_KEY),
          domain: "mg.example.com",
          region: "us",
          webhookUrl: targetUrl,
        });

        assert.isFalse(capped.webhookConfigured);
        assert.isNull(capped.httpSigningKey);
        assert.include(capped.reason ?? "", "3 webhook URLs");

        yield* fake.enqueue({ body: "Forbidden", status: 403 });

        const forbidden = yield* provider.configureWebhooks({
          apiKey: Redacted.make("send-only"),
          domain: "mg.example.com",
          region: "us",
          webhookUrl: targetUrl,
        });

        assert.isFalse(forbidden.webhookConfigured);
        assert.isNull(forbidden.httpSigningKey);
        assert.isNotNull(forbidden.reason);

        yield* fake.enqueue(
          {
            body: JSON.stringify({ http_signing_key: SIGNING_KEY }),
            status: 200,
          },
          { body: "not valid json", status: 200 }
        );

        const unreadableList = yield* provider.configureWebhooks({
          apiKey: Redacted.make(SECRET_API_KEY),
          domain: "mg.example.com",
          region: "us",
          webhookUrl: targetUrl,
        });

        assert.isFalse(unreadableList.webhookConfigured);
        assert.isNull(unreadableList.httpSigningKey);
        assert.include(unreadableList.reason ?? "", "unreadable webhook list");

        yield* fake.enqueue(
          {
            body: JSON.stringify({ http_signing_key: SIGNING_KEY }),
            status: 200,
          },
          {
            body: JSON.stringify({
              webhooks: {
                complained: { urls: [targetUrl] },
                delivered: null,
                permanent_fail: { urls: [targetUrl] },
                temporary_fail: { urls: [targetUrl] },
              },
            }),
            status: 200,
          }
        );

        const toleratesNullUnrelated = yield* provider.configureWebhooks({
          apiKey: Redacted.make(SECRET_API_KEY),
          domain: "mg.example.com",
          region: "us",
          webhookUrl: targetUrl,
        });

        assert.isTrue(toleratesNullUnrelated.webhookConfigured);
      }).pipe(Effect.provide(makeFakeMailgunLayer()))
  );

  it.effect(
    "verifies Mailgun HMAC-SHA256 webhooks, maps events, strips angle brackets, and rejects tampered or stale signatures",
    () =>
      Effect.gen(function* verifiesWebhooks() {
        const now = DateTime.makeUnsafe("2026-12-20T12:00:00Z");
        const nowSec = Math.floor(DateTime.toEpochMillis(now) / 1000);
        const key = Redacted.make(SIGNING_KEY);

        assert.strictEqual(
          normalizeMailgunMessageId(" <abc@mg.example.com> "),
          "abc@mg.example.com"
        );

        const hardBounce = yield* verifyMailgunWebhook({
          body: signPayload(SIGNING_KEY, nowSec, "tok-1", {
            event: "failed",
            id: "evt-hard-1",
            message: { headers: { "message-id": "<msg-1@mg.example.com>" } },
            severity: "permanent",
          }),
          httpSigningKey: key,
          now,
        });

        assert.strictEqual(hardBounce.eventId, "evt-hard-1");
        assert.deepStrictEqual(
          hardBounce.feedback,
          Option.some({
            kind: "hard-bounce",
            providerMessageId: "msg-1@mg.example.com",
          })
        );

        const softBounce = yield* verifyMailgunWebhook({
          body: signPayload(SIGNING_KEY, nowSec - 60, "tok-2", {
            event: "failed",
            id: "evt-soft-1",
            message: { headers: { "message-id": "msg-2@mg.example.com" } },
            severity: "temporary",
          }),
          httpSigningKey: key,
          now,
        });

        assert.deepStrictEqual(
          softBounce.feedback,
          Option.some({
            kind: "soft-bounce",
            providerMessageId: "msg-2@mg.example.com",
          })
        );

        const complaint = yield* verifyMailgunWebhook({
          body: signPayload(SIGNING_KEY, nowSec + 60, "tok-3", {
            event: "complained",
            id: "evt-comp-1",
            message: { headers: { "message-id": "<msg-3@mg.example.com>" } },
          }),
          httpSigningKey: key,
          now,
        });

        assert.deepStrictEqual(
          complaint.feedback,
          Option.some({
            kind: "complaint",
            providerMessageId: "msg-3@mg.example.com",
          })
        );

        const delivered = yield* verifyMailgunWebhook({
          body: signPayload(SIGNING_KEY, nowSec, "tok-4", {
            event: "delivered",
            id: "evt-deliv-1",
            message: { headers: { "message-id": "<msg-4@mg.example.com>" } },
          }),
          httpSigningKey: key,
          now,
        });

        assert.isTrue(Option.isNone(delivered.feedback));

        const wrongSig = yield* Effect.exit(
          verifyMailgunWebhook({
            body: signPayload("wrong-signing-key", nowSec, "tok-5", {
              event: "complained",
              id: "evt-bad-sig",
            }),
            httpSigningKey: key,
            now,
          })
        );

        assert.isTrue(Exit.isFailure(wrongSig));

        const stale = yield* Effect.exit(
          verifyMailgunWebhook({
            body: signPayload(SIGNING_KEY, nowSec - 901, "tok-6", {
              event: "complained",
              id: "evt-stale",
            }),
            httpSigningKey: key,
            now,
          })
        );

        assert.isTrue(Exit.isFailure(stale));

        const malformed = yield* Effect.exit(
          verifyMailgunWebhook({
            body: "{not-json",
            httpSigningKey: key,
            now,
          })
        );

        assert.isTrue(Exit.isFailure(malformed));

        const verified = yield* verifyMailgunWebhook({
          body: signPayload(SIGNING_KEY, nowSec, "tok-returned", {
            event: "delivered",
            id: "evt-delivered-token",
          }),
          httpSigningKey: key,
          now,
        });

        assert.strictEqual(verified.token, "tok-returned");
      })
  );
});
