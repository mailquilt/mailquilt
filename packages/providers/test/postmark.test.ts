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
  Schema,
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
  POSTMARK_MAX_BATCH_SIZE,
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

const makeBatchTestEmail = (index: number) => ({
  from: { email: "news@acme.example", name: "Acme" },
  headers: { "List-Unsubscribe": `<https://acme.example/u/${index}>` },
  html: `<p>Hello ${index}</p>`,
  subject: `Digest #${index}`,
  text: `Hello ${index}`,
  to: `user${index}@example.com`,
});

const BatchRequestPayloadSchema = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      MessageStream: Schema.String,
      To: Schema.String,
    })
  )
);

const decodeBatchRequestPayload = Schema.decodeUnknownSync(
  BatchRequestPayloadSchema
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
          assert.include(rejected406.detail, "not billed");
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

        yield* TestClock.adjust(Duration.seconds(60));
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
                  SubscriptionManagementConfiguration: {
                    UnsubscribeHandlingType: "None",
                  },
                },
                {
                  ID: "broadcast-default",
                  MessageStreamType: "Broadcasts",
                  Name: "Broadcast Default",
                  SubscriptionManagementConfiguration: {
                    UnsubscribeHandlingType: "Postmark",
                  },
                },
                {
                  ID: "broadcast-custom",
                  MessageStreamType: "Broadcasts",
                  Name: "Broadcast Custom",
                  SubscriptionManagementConfiguration: {
                    UnsubscribeHandlingType: "Custom",
                  },
                },
                {
                  ID: "broadcast-unknown",
                  MessageStreamType: "Broadcasts",
                  Name: "Broadcast Unknown",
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
          hasBroadcastStream: true,
          provider: "postmark",
          serverName: "Production Mail",
          streams: [
            {
              id: "outbound",
              name: "Default Transactional Stream",
              streamType: "transactional",
              unsubscribeHandling: "none",
            },
            {
              id: "broadcast-default",
              name: "Broadcast Default",
              streamType: "broadcast",
              unsubscribeHandling: "postmark",
            },
            {
              id: "broadcast-custom",
              name: "Broadcast Custom",
              streamType: "broadcast",
              unsubscribeHandling: "custom",
            },
            {
              id: "broadcast-unknown",
              name: "Broadcast Unknown",
              streamType: "broadcast",
              unsubscribeHandling: null,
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
          unsubscribeHandling: "postmark",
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
          eventsConfigured: ["Bounce", "SpamComplaint", "SubscriptionChange"],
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
            SubscriptionChange: { Enabled: true },
          },
          Url: webhookUrl,
        });

        assert.strictEqual(requests[3]?.method, "PUT");
        assert.strictEqual(
          requests[3]?.url,
          "https://api.postmarkapp.com/webhooks/101"
        );

        yield* fake.enqueue({ body: "not-json", status: 200 });

        const unreadable = yield* provider.configureWebhooks({
          messageStream: "broadcast",
          serverToken: Redacted.make(SERVER_TOKEN),
          webhookSecret: Redacted.make(WEBHOOK_SECRET),
          webhookUrl,
        });

        assert.isFalse(unreadable.webhookConfigured);
        assert.include(unreadable.reason ?? "", "unreadable webhook list");
        assert.lengthOf(yield* fake.requests, 6);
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

        const badEmail = yield* verifyPostmarkWebhook({
          expectedSecret,
          rawBody: JSON.stringify({
            ID: 100,
            MessageID: "pm-bad-addr",
            RecordType: "Bounce",
            Type: "BadEmailAddress",
            TypeCode: 100_000,
          }),
          secretHeader: WEBHOOK_SECRET,
        });

        assert.deepStrictEqual(
          badEmail.feedback,
          Option.some({ kind: "hard-bounce", providerMessageId: "pm-bad-addr" })
        );

        const spamBounce = yield* verifyPostmarkWebhook({
          expectedSecret,
          rawBody: JSON.stringify({
            ID: 101,
            MessageID: "pm-spam-bounce",
            RecordType: "Bounce",
            Type: "SpamNotification",
            TypeCode: 512,
          }),
          secretHeader: WEBHOOK_SECRET,
        });

        assert.deepStrictEqual(
          spamBounce.feedback,
          Option.some({
            kind: "soft-bounce",
            providerMessageId: "pm-spam-bounce",
          })
        );

        const blockedBounce = yield* verifyPostmarkWebhook({
          expectedSecret,
          rawBody: JSON.stringify({
            ID: 102,
            MessageID: "pm-blocked-bounce",
            RecordType: "Bounce",
            Type: "Blocked",
            TypeCode: 100_006,
          }),
          secretHeader: WEBHOOK_SECRET,
        });

        assert.deepStrictEqual(
          blockedBounce.feedback,
          Option.some({
            kind: "soft-bounce",
            providerMessageId: "pm-blocked-bounce",
          })
        );

        const dmarcBounce = yield* verifyPostmarkWebhook({
          expectedSecret,
          rawBody: JSON.stringify({
            ID: 103,
            MessageID: "pm-dmarc-bounce",
            RecordType: "Bounce",
            Type: "DMARCPolicy",
            TypeCode: 100_009,
          }),
          secretHeader: WEBHOOK_SECRET,
        });

        assert.deepStrictEqual(
          dmarcBounce.feedback,
          Option.some({
            kind: "soft-bounce",
            providerMessageId: "pm-dmarc-bounce",
          })
        );

        const complaintBounce = yield* verifyPostmarkWebhook({
          expectedSecret,
          rawBody: JSON.stringify({
            ID: 104,
            MessageID: "pm-complaint-bounce",
            RecordType: "Bounce",
            Type: "SpamComplaint",
            TypeCode: 100_001,
          }),
          secretHeader: WEBHOOK_SECRET,
        });

        assert.deepStrictEqual(
          complaintBounce.feedback,
          Option.some({
            kind: "complaint",
            providerMessageId: "pm-complaint-bounce",
          })
        );

        for (const infoType of [
          { Type: "AutoResponder", TypeCode: 64 },
          { Type: "Subscribe", TypeCode: 32 },
          { Type: "AddressChange", TypeCode: 128 },
          { Type: "ChallengeVerification", TypeCode: 16_384 },
        ] as const) {
          const ignored = yield* verifyPostmarkWebhook({
            expectedSecret,
            rawBody: JSON.stringify({
              MessageID: `pm-info-${infoType.TypeCode}`,
              RecordType: "Bounce",
              Type: infoType.Type,
              TypeCode: infoType.TypeCode,
            }),
            secretHeader: WEBHOOK_SECRET,
          });

          assert.isTrue(Option.isNone(ignored.feedback));
        }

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
        assert.isTrue(Option.isNone(ignored.unsubscribe));

        const manualUnsubWithMsgId = yield* verifyPostmarkWebhook({
          expectedSecret,
          rawBody: JSON.stringify({
            ChangedAt: "2026-12-20T10:00:00Z",
            MessageID: "pm-sub-1",
            Origin: "Recipient",
            Recipient: "reader@example.com",
            RecordType: "SubscriptionChange",
            SuppressSending: true,
            SuppressionReason: "ManualSuppression",
          }),
          secretHeader: WEBHOOK_SECRET,
        });

        assert.strictEqual(
          manualUnsubWithMsgId.eventId,
          "postmark:SubscriptionChange:pm-sub-1:2026-12-20T10:00:00Z"
        );
        assert.isTrue(Option.isNone(manualUnsubWithMsgId.feedback));
        assert.deepStrictEqual(
          manualUnsubWithMsgId.unsubscribe,
          Option.some({
            providerMessageId: "pm-sub-1",
            recipient: "reader@example.com",
          })
        );

        const manualUnsubNullMsgId = yield* verifyPostmarkWebhook({
          expectedSecret,
          rawBody: JSON.stringify({
            ChangedAt: "2026-12-20T10:05:00Z",
            MessageID: null,
            Origin: "Customer",
            Recipient: "manual@example.com",
            RecordType: "SubscriptionChange",
            SuppressSending: true,
            SuppressionReason: "ManualSuppression",
          }),
          secretHeader: WEBHOOK_SECRET,
        });

        assert.strictEqual(
          manualUnsubNullMsgId.eventId,
          "postmark:SubscriptionChange:manual@example.com:2026-12-20T10:05:00Z"
        );
        assert.deepStrictEqual(
          manualUnsubNullMsgId.unsubscribe,
          Option.some({
            providerMessageId: null,
            recipient: "manual@example.com",
          })
        );

        for (const ignoredPayload of [
          {
            MessageID: "pm-sub-2",
            Recipient: "hb@example.com",
            RecordType: "SubscriptionChange",
            SuppressSending: true,
            SuppressionReason: "HardBounce",
          },
          {
            MessageID: "pm-sub-3",
            Recipient: "sc@example.com",
            RecordType: "SubscriptionChange",
            SuppressSending: true,
            SuppressionReason: "SpamComplaint",
          },
          {
            MessageID: "pm-sub-4",
            Recipient: "reactivated@example.com",
            RecordType: "SubscriptionChange",
            SuppressSending: false,
            SuppressionReason: "ManualSuppression",
          },
        ]) {
          const parsed = yield* verifyPostmarkWebhook({
            expectedSecret,
            rawBody: JSON.stringify(ignoredPayload),
            secretHeader: WEBHOOK_SECRET,
          });

          assert.isTrue(Option.isNone(parsed.feedback));
          assert.isTrue(Option.isNone(parsed.unsubscribe));
        }
      })
  );

  it.effect(
    "sendBatch posts JSON arrays to /email/batch, maps per-recipient MessageID and ErrorCode, and chunks past 50",
    () =>
      Effect.gen(function* testsPostmarkSendBatchSuccessAndChunking() {
        const provider = yield* PostmarkProvider;
        const fake = yield* FakePostmark;

        const settings = {
          account: {
            messageStream: "broadcast",
            streamType: "broadcast" as const,
          },
          credentials: { serverToken: Redacted.make(SERVER_TOKEN) },
        };

        const { sendBatch } = provider;

        if (sendBatch === undefined) {
          return assert.fail("Expected PostmarkProvider.sendBatch");
        }

        yield* fake.enqueue({
          body: JSON.stringify([
            { ErrorCode: 0, Message: "OK", MessageID: "pm-b-1" },
            {
              ErrorCode: 406,
              Message: "Inactive recipient",
              MessageID: "",
            },
            {
              ErrorCode: 300,
              Message: "Invalid recipient",
              MessageID: "",
            },
            { ErrorCode: 0, Message: "OK", MessageID: "  " },
          ]),
          status: 200,
        });

        const mixed = yield* sendBatch(settings, [
          makeBatchTestEmail(1),
          makeBatchTestEmail(2),
          makeBatchTestEmail(3),
          makeBatchTestEmail(4),
        ]);

        assert.lengthOf(mixed, 4);
        assert.deepStrictEqual(mixed[0], {
          _tag: "sent",
          sent: { messageId: "pm-b-1" },
        });
        assert.strictEqual(mixed[1]?._tag, "failed");

        if (
          mixed[1]?._tag === "failed" &&
          mixed[1].error._tag === "SendFailed"
        ) {
          assert.strictEqual(mixed[1].error.reason, "rejected");
          assert.include(mixed[1].error.detail, "406");
        }

        if (
          mixed[2]?._tag === "failed" &&
          mixed[2].error._tag === "SendFailed"
        ) {
          assert.strictEqual(mixed[2].error.reason, "rejected");
          assert.include(mixed[2].error.detail, "300");
        }

        assert.strictEqual(mixed[3]?._tag, "failed");

        const [firstRequest] = yield* fake.requests;

        assert.strictEqual(
          firstRequest?.url,
          "https://api.postmarkapp.com/email/batch"
        );
        assert.strictEqual(firstRequest?.method, "POST");
        assert.strictEqual(firstRequest?.redirect, "manual");
        assert.strictEqual(firstRequest?.serverToken, SERVER_TOKEN);

        const parsedPayload = decodeBatchRequestPayload(
          firstRequest?.body ?? "[]"
        );

        assert.lengthOf(parsedPayload, 4);
        assert.strictEqual(parsedPayload[0]?.MessageStream, "broadcast");
        assert.strictEqual(parsedPayload[0]?.To, "user1@example.com");

        const overChunkCount = POSTMARK_MAX_BATCH_SIZE + 2;

        yield* fake.enqueue(
          {
            body: JSON.stringify(
              Array.from({ length: POSTMARK_MAX_BATCH_SIZE }, (_, idx) => ({
                ErrorCode: 0,
                Message: "OK",
                MessageID: `pm-chunk1-${idx}`,
              }))
            ),
            status: 200,
          },
          {
            body: JSON.stringify([
              { ErrorCode: 0, Message: "OK", MessageID: "pm-chunk2-0" },
              { ErrorCode: 0, Message: "OK", MessageID: "pm-chunk2-1" },
            ]),
            status: 200,
          }
        );

        const chunkedResults = yield* sendBatch(
          settings,
          Array.from({ length: overChunkCount }, (_, idx) =>
            makeBatchTestEmail(idx)
          )
        );

        assert.lengthOf(chunkedResults, overChunkCount);
        assert.strictEqual(chunkedResults[0]?._tag, "sent");
        assert.strictEqual(chunkedResults[overChunkCount - 1]?._tag, "sent");
      }).pipe(Effect.provide(makeFakePostmarkLayer()))
  );

  it.effect(
    "sendBatch preserves already-sent chunk outcomes when a subsequent chunk fails",
    () =>
      Effect.gen(function* testsPostmarkSendBatchPartialChunkFailure() {
        const provider = yield* PostmarkProvider;
        const fake = yield* FakePostmark;

        const settings = {
          account: {
            messageStream: "broadcast",
            streamType: "broadcast" as const,
          },
          credentials: { serverToken: Redacted.make(SERVER_TOKEN) },
        };

        const { sendBatch } = provider;

        if (sendBatch === undefined) {
          return assert.fail("Expected PostmarkProvider.sendBatch");
        }

        const overChunkCount = POSTMARK_MAX_BATCH_SIZE + 2;

        yield* fake.enqueue(
          {
            body: JSON.stringify(
              Array.from({ length: POSTMARK_MAX_BATCH_SIZE }, (_, idx) => ({
                ErrorCode: 0,
                Message: "OK",
                MessageID: `pm-partial-${idx}`,
              }))
            ),
            status: 200,
          },
          { body: "rate limited", status: 429 }
        );

        const partialResults = yield* sendBatch(
          settings,
          Array.from({ length: overChunkCount }, (_, idx) =>
            makeBatchTestEmail(idx)
          )
        );

        assert.lengthOf(partialResults, overChunkCount);
        assert.deepStrictEqual(partialResults[0], {
          _tag: "sent",
          sent: { messageId: "pm-partial-0" },
        });
        assert.deepStrictEqual(partialResults[POSTMARK_MAX_BATCH_SIZE - 1], {
          _tag: "sent",
          sent: { messageId: `pm-partial-${POSTMARK_MAX_BATCH_SIZE - 1}` },
        });
        assert.strictEqual(
          partialResults[POSTMARK_MAX_BATCH_SIZE]?._tag,
          "failed"
        );
        assert.strictEqual(partialResults[overChunkCount - 1]?._tag, "failed");

        if (partialResults[POSTMARK_MAX_BATCH_SIZE]?._tag === "failed") {
          assert.strictEqual(
            partialResults[POSTMARK_MAX_BATCH_SIZE].error._tag,
            "SendDeferred"
          );
        }
      }).pipe(Effect.provide(makeFakePostmarkLayer()))
  );

  it.effect(
    "sendBatch handles batch-level 429 deferral, length mismatches, connect failures without token leaks, and timeouts",
    () =>
      Effect.gen(function* testsPostmarkSendBatchErrors() {
        const provider = yield* PostmarkProvider;
        const fake = yield* FakePostmark;

        const settings = {
          account: {
            messageStream: "broadcast",
            streamType: "broadcast" as const,
          },
          credentials: { serverToken: Redacted.make(SERVER_TOKEN) },
        };

        const { sendBatch } = provider;

        if (sendBatch === undefined) {
          return assert.fail("Expected PostmarkProvider.sendBatch");
        }

        yield* fake.enqueue({ body: "rate limited", status: 429 });

        const deferred = yield* sendBatch(settings, [
          makeBatchTestEmail(1),
        ]).pipe(Effect.flip);

        assert.strictEqual(deferred._tag, "SendDeferred");

        yield* fake.enqueue({
          body: JSON.stringify([{ ErrorCode: 0, MessageID: "only-one" }]),
          status: 200,
        });

        const lengthMismatch = yield* sendBatch(settings, [
          makeBatchTestEmail(1),
          makeBatchTestEmail(2),
        ]).pipe(Effect.flip);

        assert.strictEqual(lengthMismatch._tag, "SendFailed");

        yield* fake.enqueue("connect-error");

        const connectDeferred = yield* sendBatch(settings, [
          makeBatchTestEmail(1),
        ]).pipe(Effect.flip);

        assert.strictEqual(connectDeferred._tag, "SendDeferred");

        if (connectDeferred._tag === "SendDeferred") {
          assert.notInclude(connectDeferred.failed.detail, SERVER_TOKEN);
        }

        yield* fake.enqueue("never");

        const timeoutFiber = yield* sendBatch(settings, [
          makeBatchTestEmail(1),
        ]).pipe(Effect.exit, Effect.forkChild);

        yield* TestClock.adjust(POSTMARK_SEND_TIMEOUT);

        const timeoutExit = yield* Fiber.join(timeoutFiber);

        assert.isTrue(Exit.isFailure(timeoutExit));
      }).pipe(Effect.provide(makeFakePostmarkLayer()))
  );

  it.effect(
    "classifies HTTP 403 as reason auth across send, sendBatch, inspect, and createBroadcastStream",
    () =>
      Effect.gen(function* classifies403AsAuth() {
        const provider = yield* PostmarkProvider;
        const fake = yield* FakePostmark;

        const settings = {
          account: {
            messageStream: "broadcast",
            streamType: "broadcast" as const,
          },
          credentials: { serverToken: Redacted.make(SERVER_TOKEN) },
        };

        yield* fake.enqueue(
          {
            body: JSON.stringify({ ErrorCode: 10, Message: "Denied" }),
            status: 403,
          },
          {
            body: JSON.stringify({ ErrorCode: 10, Message: "Denied" }),
            status: 403,
          },
          { body: "Forbidden", status: 403 },
          { body: "Forbidden", status: 403 }
        );

        const sendErr = yield* Effect.flip(
          provider.send(settings, makeBatchTestEmail(1))
        );

        assert.strictEqual(sendErr._tag, "SendFailed");

        if (sendErr._tag === "SendFailed") {
          assert.strictEqual(sendErr.reason, "auth");
        }

        if (provider.sendBatch === undefined) {
          return assert.fail("Expected PostmarkProvider.sendBatch");
        }

        const batchErr = yield* Effect.flip(
          provider.sendBatch(settings, [makeBatchTestEmail(1)])
        );

        assert.strictEqual(batchErr._tag, "SendFailed");

        if (batchErr._tag === "SendFailed") {
          assert.strictEqual(batchErr.reason, "auth");
        }

        const inspectErr = yield* Effect.flip(
          provider.inspect({ serverToken: Redacted.make(SERVER_TOKEN) })
        );

        assert.strictEqual(inspectErr.reason, "auth");

        const streamErr = yield* Effect.flip(
          provider.createBroadcastStream({
            id: "broadcast",
            name: "Broadcasts",
            serverToken: Redacted.make(SERVER_TOKEN),
          })
        );

        assert.strictEqual(streamErr.reason, "auth");
      }).pipe(Effect.provide(makeFakePostmarkLayer()))
  );
});
