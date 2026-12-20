import { assert, describe, it } from "@effect/vitest";
import { OutboundBlocked, OutboundGuard, PostmarkProvider } from "@repo/core";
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
  POSTMARK_INSPECT_TIMEOUT,
  POSTMARK_SEND_TIMEOUT,
  POSTMARK_WEBHOOK_SECRET_HEADER,
  postmarkProviderLayer,
  verifyPostmarkWebhook,
} from "../src/postmark.ts";

const SERVER_TOKEN = "test-pm-aaaa";

const WEBHOOK_SECRET = "test-sec-aaaa";

interface RecordedRequest {
  readonly body: string | null;
  readonly method: string;
  readonly redirect: globalThis.RequestInit["redirect"];
  readonly serverToken: string | undefined;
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

class FakePostmark extends Context.Service<
  FakePostmark,
  {
    readonly blockHost: (host: string) => Effect.Effect<void>;
    readonly checkedHosts: Effect.Effect<readonly string[]>;
    readonly enqueue: (
      ...responses: readonly PlannedHandler[]
    ) => Effect.Effect<void>;
    readonly requests: Effect.Effect<readonly RecordedRequest[]>;
  }
>()("test/FakePostmark") {}

const readRequestBody = (body: HttpBody.HttpBody) => {
  if (body._tag === "Uint8Array") {
    return new TextDecoder("utf-8").decode(body.body);
  }

  return null;
};

const makeFakePostmarkLayer = () =>
  Layer.effectContext(
    Effect.gen(function* setupFakePostmark() {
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
              body: readRequestBody(request.body),
              method: request.method,
              redirect: Option.isSome(requestInit)
                ? requestInit.value.redirect
                : undefined,
              serverToken: request.headers["x-postmark-server-token"],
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
              Response.json({ ErrorCode: 0, MessageID: "pm-default-id" })
            );
          }

          if (next === "never") {
            return yield* Effect.never;
          }

          if (next === "connect-error") {
            const cause = Object.assign(
              new Error(`connect ECONNREFUSED ${request.url} ${SERVER_TOKEN}`),
              { code: "ECONNREFUSED", syscall: "connect" }
            );

            return yield* new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({ cause, request }),
            });
          }

          if (next === "read-error") {
            const cause = Object.assign(
              new Error(`read ETIMEDOUT ${request.url} ${SERVER_TOKEN}`),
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
              "50.31.156.77",
              port
            );
          }),
      });

      const fake = FakePostmark.of({
        blockHost: (host) =>
          Ref.update(blockedHosts, (set) => new Set([...set, host])),
        checkedHosts: Ref.get(checkedHosts),
        enqueue: (...responses) =>
          Ref.update(queue, (items) => [...items, ...responses]),
        requests: Ref.get(requests),
      });

      const providerContext = yield* Layer.build(
        postmarkProviderLayer.pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          Layer.provide(Layer.succeed(OutboundGuard, guard))
        )
      );

      return providerContext.pipe(Context.add(FakePostmark, fake));
    })
  );

describe("Postmark provider adapter", () => {
  it.effect(
    "sends JSON to fixed api.postmarkapp.com with X-Postmark-Server-Token, checks OutboundGuard, disables redirects, and returns MessageID",
    () =>
      Effect.gen(function* sendsJsonEmail() {
        const provider = yield* PostmarkProvider;
        const fake = yield* FakePostmark;

        yield* fake.enqueue({
          body: JSON.stringify({
            ErrorCode: 0,
            Message: "OK",
            MessageID: "pm-msg-001",
          }),
          status: 200,
        });

        const sent = yield* provider.send(
          {
            account: {
              messageStream: "broadcast",
              streamType: "broadcast",
              webhookConfigured: true,
            },
            credentials: { serverToken: Redacted.make(SERVER_TOKEN) },
          },
          {
            from: { email: "news@acme.example", name: "Acme News" },
            headers: {
              "List-Unsubscribe": "<https://mailquilt.test/u/1>",
              "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
            },
            html: "<p>Hello</p>",
            replyTo: "reply@acme.example",
            subject: "Launch\r\nUpdate",
            text: "Hello",
            to: "reader@example.com",
          }
        );

        assert.strictEqual(sent.messageId, "pm-msg-001");
        assert.deepStrictEqual(yield* fake.checkedHosts, [
          "api.postmarkapp.com",
        ]);

        const requests = yield* fake.requests;
        assert.lengthOf(requests, 1);

        const [req] = requests;
        assert.isDefined(req);
        assert.strictEqual(req?.method, "POST");
        assert.strictEqual(req?.url, "https://api.postmarkapp.com/email");
        assert.strictEqual(req?.serverToken, SERVER_TOKEN);
        assert.strictEqual(req?.redirect, "manual");

        assert.deepStrictEqual(JSON.parse(req?.body ?? "{}"), {
          From: "Acme News <news@acme.example>",
          Headers: [
            {
              Name: "List-Unsubscribe",
              Value: "<https://mailquilt.test/u/1>",
            },
            {
              Name: "List-Unsubscribe-Post",
              Value: "List-Unsubscribe=One-Click",
            },
          ],
          HtmlBody: "<p>Hello</p>",
          MessageStream: "broadcast",
          ReplyTo: "reply@acme.example",
          Subject: "LaunchUpdate",
          TextBody: "Hello",
          To: "reader@example.com",
        });
      }).pipe(Effect.provide(makeFakePostmarkLayer()))
  );

  it.effect(
    "classifies HTTP status codes, Postmark ErrorCodes, connect/read errors, OutboundGuard blocks, oversized responses, and timeouts without leaking secrets",
    () =>
      Effect.gen(function* classifiesErrors() {
        const provider = yield* PostmarkProvider;
        const fake = yield* FakePostmark;

        const settings = {
          account: {
            messageStream: "broadcast",
            streamType: "broadcast" as const,
            webhookConfigured: true,
          },
          credentials: { serverToken: Redacted.make(SERVER_TOKEN) },
        };

        const email = {
          from: { email: "news@acme.example", name: null },
          subject: "Test",
          text: "Hi",
          to: "reader@example.com",
        };

        yield* fake.enqueue(
          {
            body: JSON.stringify({ ErrorCode: 10, Message: "Bad token" }),
            status: 401,
          },
          {
            body: JSON.stringify({ ErrorCode: 10, Message: "Bad token" }),
            status: 422,
          },
          {
            body: JSON.stringify({
              ErrorCode: 406,
              Message: "Inactive recipient",
            }),
            status: 422,
          },
          { body: "rate limited", status: 429 },
          { body: "unavailable", status: 503 },
          { body: "server error", status: 500 },
          { body: "bad gateway", status: 502 },
          { body: "gateway timeout", status: 504 },
          { body: "not found", status: 404 },
          "connect-error",
          "read-error",
          { body: "x".repeat(70 * 1024), status: 200 }
        );

        const auth401 = yield* provider.send(settings, email).pipe(Effect.flip);
        assert.strictEqual(auth401._tag, "SendFailed");

        if (auth401._tag === "SendFailed") {
          assert.strictEqual(auth401.reason, "auth");
        }

        const authCode10 = yield* provider
          .send(settings, email)
          .pipe(Effect.flip);

        assert.strictEqual(authCode10._tag, "SendFailed");

        if (authCode10._tag === "SendFailed") {
          assert.strictEqual(authCode10.reason, "auth");
        }

        const rejected406 = yield* provider
          .send(settings, email)
          .pipe(Effect.flip);

        assert.strictEqual(rejected406._tag, "SendFailed");

        if (rejected406._tag === "SendFailed") {
          assert.strictEqual(rejected406.reason, "rejected");
          assert.include(rejected406.detail, "406");
        }

        const deferred429 = yield* provider
          .send(settings, email)
          .pipe(Effect.flip);

        assert.strictEqual(deferred429._tag, "SendDeferred");

        if (deferred429._tag === "SendDeferred") {
          assert.isTrue(deferred429.everyEmail);
          assert.strictEqual(deferred429.failed.reason, "unavailable");
        }

        const deferred503 = yield* provider
          .send(settings, email)
          .pipe(Effect.flip);

        assert.strictEqual(deferred503._tag, "SendDeferred");

        for (const expectedStatus of [500, 502, 504]) {
          const failed5xx = yield* provider
            .send(settings, email)
            .pipe(Effect.flip);

          assert.strictEqual(failed5xx._tag, "SendFailed");

          if (failed5xx._tag === "SendFailed") {
            assert.strictEqual(failed5xx.reason, "failed");
            assert.include(failed5xx.detail, String(expectedStatus));
          }
        }

        const rejected404 = yield* provider
          .send(settings, email)
          .pipe(Effect.flip);

        assert.strictEqual(rejected404._tag, "SendFailed");

        if (rejected404._tag === "SendFailed") {
          assert.strictEqual(rejected404.reason, "rejected");
        }

        const connectErr = yield* provider
          .send(settings, email)
          .pipe(Effect.flip);

        assert.strictEqual(connectErr._tag, "SendDeferred");

        if (connectErr._tag === "SendDeferred") {
          assert.strictEqual(connectErr.failed.reason, "unreachable");
          assert.notInclude(connectErr.failed.detail, SERVER_TOKEN);
        }

        const readErr = yield* provider.send(settings, email).pipe(Effect.flip);
        assert.strictEqual(readErr._tag, "SendFailed");

        if (readErr._tag === "SendFailed") {
          assert.strictEqual(readErr.reason, "failed");
          assert.notInclude(readErr.detail, SERVER_TOKEN);
        }

        const oversized = yield* provider
          .send(settings, email)
          .pipe(Effect.flip);

        assert.strictEqual(oversized._tag, "SendFailed");

        if (oversized._tag === "SendFailed") {
          assert.strictEqual(oversized.reason, "failed");
          assert.include(oversized.detail, "maximum allowed size");
        }

        yield* fake.enqueue("never");

        const sendFiber = yield* Effect.forkChild(
          provider.send(settings, email)
        );

        yield* TestClock.adjust(
          Duration.sum(POSTMARK_SEND_TIMEOUT, Duration.seconds(1))
        );

        const timedOut = yield* Fiber.await(sendFiber);
        assert.isTrue(Exit.isFailure(timedOut));

        yield* fake.blockHost("api.postmarkapp.com");

        const blocked = yield* provider.send(settings, email).pipe(Effect.flip);
        assert.strictEqual(blocked._tag, "SendFailed");

        if (blocked._tag === "SendFailed") {
          assert.strictEqual(blocked.reason, "blocked");
        }
      }).pipe(Effect.provide(makeFakePostmarkLayer()))
  );

  it.effect(
    "inspects server metadata and Message Streams, ignores Inbound streams, and creates Broadcast streams",
    () =>
      Effect.gen(function* inspectsAndCreatesStreams() {
        const provider = yield* PostmarkProvider;
        const fake = yield* FakePostmark;

        yield* fake.enqueue(
          {
            body: JSON.stringify({ Name: "Production Mail" }),
            status: 200,
          },
          {
            body: JSON.stringify({
              MessageStreams: [
                {
                  ID: "outbound",
                  MessageStreamType: "Transactional",
                  Name: "Default Transactional Stream",
                },
                {
                  ID: "inbound",
                  MessageStreamType: "Inbound",
                  Name: "Default Inbound Stream",
                },
              ],
            }),
            status: 200,
          },
          {
            body: JSON.stringify({
              ID: "broadcast",
              MessageStreamType: "Broadcasts",
              Name: "Broadcasts",
            }),
            status: 200,
          }
        );

        const inspection = yield* provider.inspect({
          serverToken: Redacted.make(SERVER_TOKEN),
        });

        assert.deepStrictEqual(inspection, {
          canConfigureWebhooks: true,
          hasBroadcastStream: false,
          provider: "postmark",
          serverName: "Production Mail",
          streams: [
            {
              id: "outbound",
              name: "Default Transactional Stream",
              streamType: "transactional",
            },
          ],
        });

        const created = yield* provider.createBroadcastStream({
          id: "broadcast",
          name: "Broadcasts",
          serverToken: Redacted.make(SERVER_TOKEN),
        });

        assert.deepStrictEqual(created, {
          id: "broadcast",
          name: "Broadcasts",
          streamType: "broadcast",
        });

        const requests = yield* fake.requests;
        assert.lengthOf(requests, 3);
        assert.strictEqual(
          requests[0]?.url,
          "https://api.postmarkapp.com/server"
        );
        assert.strictEqual(
          requests[1]?.url,
          "https://api.postmarkapp.com/message-streams?MessageStreamType=All&IncludeArchivedStreams=false"
        );
        assert.strictEqual(
          requests[2]?.url,
          "https://api.postmarkapp.com/message-streams"
        );
        assert.deepStrictEqual(JSON.parse(requests[2]?.body ?? "{}"), {
          ID: "broadcast",
          MessageStreamType: "Broadcasts",
          Name: "Broadcasts",
        });

        yield* fake.enqueue("never");

        const inspectFiber = yield* Effect.forkChild(
          provider.inspect({ serverToken: Redacted.make(SERVER_TOKEN) })
        );

        yield* TestClock.adjust(
          Duration.sum(POSTMARK_INSPECT_TIMEOUT, Duration.seconds(1))
        );

        const inspectExit = yield* Fiber.await(inspectFiber);
        assert.isTrue(Exit.isFailure(inspectExit));
      }).pipe(Effect.provide(makeFakePostmarkLayer()))
  );

  it.effect(
    "configures new webhooks via POST, updates existing matching webhooks via PUT, and degrades gracefully on 401/403/422",
    () =>
      Effect.gen(function* configuresWebhooks() {
        const provider = yield* PostmarkProvider;
        const fake = yield* FakePostmark;

        const webhookUrl =
          "https://mailquilt.test/api/webhooks/postmark?token=1.pm.sig";

        yield* fake.enqueue(
          { body: JSON.stringify({ Webhooks: [] }), status: 200 },
          { body: JSON.stringify({ ID: 101 }), status: 200 },
          {
            body: JSON.stringify({
              Webhooks: [{ ID: 101, Url: webhookUrl }],
            }),
            status: 200,
          },
          { body: JSON.stringify({ ID: 101 }), status: 200 },
          { body: JSON.stringify({ ErrorCode: 10 }), status: 401 }
        );

        const created = yield* provider.configureWebhooks({
          messageStream: "broadcast",
          serverToken: Redacted.make(SERVER_TOKEN),
          webhookSecret: Redacted.make(WEBHOOK_SECRET),
          webhookUrl,
        });

        assert.deepStrictEqual(created, {
          eventsConfigured: ["Bounce", "SpamComplaint"],
          reason: null,
          webhookConfigured: true,
        });

        const updated = yield* provider.configureWebhooks({
          messageStream: "broadcast",
          serverToken: Redacted.make(SERVER_TOKEN),
          webhookSecret: Redacted.make("test-sec-bbbb"),
          webhookUrl,
        });

        assert.isTrue(updated.webhookConfigured);

        const degraded = yield* provider.configureWebhooks({
          messageStream: "broadcast",
          serverToken: Redacted.make(SERVER_TOKEN),
          webhookSecret: Redacted.make(WEBHOOK_SECRET),
          webhookUrl,
        });

        assert.isFalse(degraded.webhookConfigured);
        assert.isNotNull(degraded.reason);

        const requests = yield* fake.requests;
        assert.strictEqual(requests[1]?.method, "POST");
        assert.strictEqual(
          requests[1]?.url,
          "https://api.postmarkapp.com/webhooks"
        );
        assert.deepStrictEqual(JSON.parse(requests[1]?.body ?? "{}"), {
          HttpHeaders: [
            { Name: POSTMARK_WEBHOOK_SECRET_HEADER, Value: WEBHOOK_SECRET },
          ],
          MessageStream: "broadcast",
          Triggers: {
            Bounce: { Enabled: true, IncludeContent: false },
            SpamComplaint: { Enabled: true, IncludeContent: false },
          },
          Url: webhookUrl,
        });

        assert.strictEqual(requests[3]?.method, "PUT");
        assert.strictEqual(
          requests[3]?.url,
          "https://api.postmarkapp.com/webhooks/101"
        );
      }).pipe(Effect.provide(makeFakePostmarkLayer()))
  );

  it.effect(
    "verifies webhook secrets in constant time and maps HardBounce, TypeCode 1, SoftBounce, SpamComplaint, and unknown RecordTypes",
    () =>
      Effect.gen(function* verifiesWebhooks() {
        const expectedSecret = Redacted.make(WEBHOOK_SECRET);

        const missingSecret = yield* verifyPostmarkWebhook({
          expectedSecret,
          rawBody: JSON.stringify({
            ID: 1,
            MessageID: "pm-1",
            RecordType: "Bounce",
            Type: "HardBounce",
          }),
          secretHeader: undefined,
        }).pipe(Effect.flip);

        assert.strictEqual(missingSecret._tag, "InvalidPostmarkWebhook");

        const wrongSecret = yield* verifyPostmarkWebhook({
          expectedSecret,
          rawBody: JSON.stringify({
            ID: 1,
            MessageID: "pm-1",
            RecordType: "Bounce",
            Type: "HardBounce",
          }),
          secretHeader: "test-sec-bbbb",
        }).pipe(Effect.flip);

        assert.strictEqual(wrongSecret._tag, "InvalidPostmarkWebhook");

        const hardByType = yield* verifyPostmarkWebhook({
          expectedSecret,
          rawBody: JSON.stringify({
            ID: 42,
            MessageID: "pm-hard-1",
            RecordType: "Bounce",
            Type: "HardBounce",
            TypeCode: 1,
          }),
          secretHeader: WEBHOOK_SECRET,
        });

        assert.strictEqual(hardByType.eventId, "postmark:42");
        assert.deepStrictEqual(
          hardByType.feedback,
          Option.some({ kind: "hard-bounce", providerMessageId: "pm-hard-1" })
        );

        const hardByCode = yield* verifyPostmarkWebhook({
          expectedSecret,
          rawBody: JSON.stringify({
            MessageID: "pm-hard-2",
            RecordType: "Bounce",
            TypeCode: 1,
          }),
          secretHeader: WEBHOOK_SECRET,
        });

        assert.strictEqual(hardByCode.eventId, "postmark:Bounce:pm-hard-2");
        assert.deepStrictEqual(
          hardByCode.feedback,
          Option.some({ kind: "hard-bounce", providerMessageId: "pm-hard-2" })
        );

        const softBounce = yield* verifyPostmarkWebhook({
          expectedSecret,
          rawBody: JSON.stringify({
            ID: "99",
            MessageID: "pm-soft-1",
            RecordType: "Bounce",
            Type: "SoftBounce",
            TypeCode: 4096,
          }),
          secretHeader: WEBHOOK_SECRET,
        });

        assert.strictEqual(softBounce.eventId, "postmark:99");
        assert.deepStrictEqual(
          softBounce.feedback,
          Option.some({ kind: "soft-bounce", providerMessageId: "pm-soft-1" })
        );

        const complaint = yield* verifyPostmarkWebhook({
          expectedSecret,
          rawBody: JSON.stringify({
            ID: 77,
            MessageID: "pm-comp-1",
            RecordType: "SpamComplaint",
          }),
          secretHeader: WEBHOOK_SECRET,
        });

        assert.strictEqual(complaint.eventId, "postmark:77");
        assert.deepStrictEqual(
          complaint.feedback,
          Option.some({ kind: "complaint", providerMessageId: "pm-comp-1" })
        );

        const ignored = yield* verifyPostmarkWebhook({
          expectedSecret,
          rawBody: JSON.stringify({
            ID: 88,
            MessageID: "pm-open-1",
            RecordType: "Delivery",
          }),
          secretHeader: WEBHOOK_SECRET,
        });

        assert.strictEqual(ignored.eventId, "postmark:88");
        assert.isTrue(Option.isNone(ignored.feedback));
      })
  );
});
