import { assert, it, layer } from "@effect/vitest";
import { CloudflareDns, OutboundGuard } from "@repo/core";
import {
  Context,
  Duration,
  Effect,
  Fiber,
  Layer,
  Option,
  Redacted,
  Ref,
  Schema,
} from "effect";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientError,
  HttpClientResponse,
} from "effect/http";
import type { HttpClientRequest } from "effect/http";
import { NetAddress } from "effect/net";
import { TestClock } from "effect/testing";

import { cloudflareDnsLayer } from "../src/cloudflare-dns.ts";

interface RecordedRequest {
  readonly body: unknown;
  readonly request: HttpClientRequest.HttpClientRequest;
}

interface CannedResponse {
  readonly body: unknown;
  readonly status: number;
}

class CloudflareDnsEndpoint extends Context.Service<
  CloudflareDnsEndpoint,
  {
    readonly enqueue: (
      responses: readonly CannedResponse[]
    ) => Effect.Effect<void>;
    readonly requests: Effect.Effect<readonly RecordedRequest[]>;
  }
>()("test/CloudflareDnsEndpoint") {}

const decodeJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Unknown)
);

const bodyOf = (request: HttpClientRequest.HttpClientRequest) =>
  request.body._tag === "Uint8Array" && request.body.text !== undefined
    ? decodeJson(request.body.text)
    : undefined;

const EndpointLive = Layer.effectContext(
  Effect.gen(function* endpoint() {
    const requests = yield* Ref.make<readonly RecordedRequest[]>([]);
    const queue = yield* Ref.make<readonly CannedResponse[]>([]);

    const http = HttpClient.make((request) =>
      Effect.gen(function* handle() {
        yield* Ref.update(requests, (prev) => [
          ...prev,
          { body: bodyOf(request), request },
        ]);

        const next = yield* Ref.modify(queue, ([head, ...rest]) => [
          Option.fromUndefinedOr(head),
          rest,
        ]);

        const answer = Option.getOrElse(next, () => ({
          body: { result: [] },
          status: 200,
        }));

        return HttpClientResponse.fromWeb(
          request,
          Response.json(answer.body, { status: answer.status })
        );
      })
    );

    return Context.make(HttpClient.HttpClient, http).pipe(
      Context.add(CloudflareDnsEndpoint, {
        enqueue: (responses) => Ref.set(queue, responses),
        requests: Ref.get(requests),
      })
    );
  })
);

const AllowAllGuardLive = Layer.succeed(OutboundGuard, {
  check: (_host, port) =>
    Effect.succeed(NetAddress.inetAddressFromIpStringUnsafe("1.1.1.1", port)),
});

const DnsLive = cloudflareDnsLayer.pipe(
  Layer.provideMerge(EndpointLive),
  Layer.provide(AllowAllGuardLive)
);

const TOKEN = Redacted.make("cf_test_ephemeral_token_123");

layer(DnsLive)("CloudflareDns adapter", (test) => {
  test.effect(
    "walks subdomain candidates until it finds the active parent zone",
    () =>
      Effect.gen(function* walksSubdomain() {
        const endpoint = yield* CloudflareDnsEndpoint;
        const dns = yield* CloudflareDns;

        yield* endpoint.enqueue([
          { body: { result: [] }, status: 200 },
          {
            body: { result: [{ id: "zone_acme", name: "acme.example" }] },
            status: 200,
          },
        ]);

        const zone = yield* dns.findZone(TOKEN, "mail.acme.example");

        assert.deepStrictEqual(zone, { id: "zone_acme", name: "acme.example" });

        const calls = yield* endpoint.requests;

        assert.strictEqual(calls.length, 2);
        assert.include(calls[0]?.request.url ?? "", "name=mail.acme.example");
        assert.include(calls[1]?.request.url ?? "", "name=acme.example");
        assert.strictEqual(
          calls[0]?.request.headers.authorization,
          `Bearer ${Redacted.value(TOKEN)}`
        );
      })
  );

  test.effect("creates records with proxied: false and automatic ttl", () =>
    Effect.gen(function* createsUnproxied() {
      const endpoint = yield* CloudflareDnsEndpoint;
      const dns = yield* CloudflareDns;

      yield* endpoint.enqueue([
        { body: { result: { id: "rec_1" } }, status: 200 },
      ]);

      yield* dns.createRecord(TOKEN, "zone_acme", {
        content: "abc123.dkim.amazonses.com",
        name: "abc123._domainkey.acme.example",
        type: "CNAME",
      });

      const calls = yield* endpoint.requests;
      const last = calls.at(-1);

      assert.include(last?.request.url ?? "", "/zones/zone_acme/dns_records");
      assert.deepStrictEqual(last?.body, {
        content: "abc123.dkim.amazonses.com",
        name: "abc123._domainkey.acme.example",
        proxied: false,
        ttl: 1,
        type: "CNAME",
      });
    })
  );

  test.effect(
    "fails with auth SendFailed on 403 and rejects non-ASCII tokens before calling Cloudflare",
    () =>
      Effect.gen(function* authFailures() {
        const endpoint = yield* CloudflareDnsEndpoint;
        const dns = yield* CloudflareDns;

        const badToken = yield* Effect.flip(
          dns.findZone(Redacted.make("bad\ntoken"), "acme.example")
        );

        assert.strictEqual(badToken.reason, "auth");

        yield* endpoint.enqueue([
          {
            body: {
              errors: [{ code: 10_000, message: "Authentication error" }],
            },
            status: 403,
          },
        ]);

        const forbidden = yield* Effect.flip(
          dns.findZone(TOKEN, "acme.example")
        );

        assert.strictEqual(forbidden.reason, "auth");
        assert.include(forbidden.detail, "Authentication error");
      })
  );

  test.effect(
    "listRecords handles null priority and fails closed on unexpected response payloads",
    () =>
      Effect.gen(function* listRecordsSafely() {
        const endpoint = yield* CloudflareDnsEndpoint;
        const dns = yield* CloudflareDns;

        yield* endpoint.enqueue([
          {
            body: {
              result: [
                {
                  content: "v=DMARC1; p=none;",
                  id: "rec_txt",
                  name: "_dmarc.acme.example",
                  priority: null,
                  type: "TXT",
                },
              ],
            },
            status: 200,
          },
        ]);

        const records = yield* dns.listRecords(
          TOKEN,
          "zone_acme",
          "_dmarc.acme.example"
        );

        assert.lengthOf(records, 1);
        assert.isUndefined(records[0]?.priority);

        yield* endpoint.enqueue([
          { body: { unexpected: "shape" }, status: 200 },
        ]);

        const failed = yield* Effect.flip(
          dns.listRecords(TOKEN, "zone_acme", "_dmarc.acme.example")
        );

        assert.strictEqual(failed.reason, "failed");
      })
  );
});

it.effect(
  "CloudflareDns adapter enforces OutboundGuard, redirect: manual, and propagates bounded response failures",
  () =>
    Effect.gen(function* enforcesHttpGuards() {
      const checkedHosts: string[] = [];
      const redirects: unknown[] = [];

      const guardedHttp = HttpClient.make((request) =>
        Effect.gen(function* handle() {
          const init = yield* Effect.serviceOption(FetchHttpClient.RequestInit);
          redirects.push(Option.isSome(init) ? init.value.redirect : undefined);

          return HttpClientResponse.fromWeb(
            request,
            new Response("x".repeat(70_000), { status: 200 })
          );
        })
      );

      const guard = Layer.succeed(OutboundGuard, {
        check: (host, port) =>
          Effect.sync(() => {
            checkedHosts.push(`${host}:${port}`);

            return NetAddress.inetAddressFromIpStringUnsafe("1.1.1.1", port);
          }),
      });

      const dnsLayer = cloudflareDnsLayer.pipe(
        Layer.provide(Layer.succeed(HttpClient.HttpClient, guardedHttp)),
        Layer.provide(guard)
      );

      const { findErr, listErr } = yield* Effect.gen(
        function* callOversizedEndpoints() {
          const dns = yield* CloudflareDns;

          const findFailure = yield* Effect.flip(
            dns.findZone(TOKEN, "acme.example")
          );

          const listFailure = yield* Effect.flip(
            dns.listRecords(TOKEN, "zone_acme", "_dmarc.acme.example")
          );

          return { findErr: findFailure, listErr: listFailure };
        }
      ).pipe(Effect.provide(dnsLayer));

      assert.deepStrictEqual(checkedHosts, ["api.cloudflare.com:443"]);
      assert.deepStrictEqual(redirects, ["manual", "manual"]);
      assert.strictEqual(findErr.reason, "failed");
      assert.include(findErr.detail, "maximum allowed size");
      assert.strictEqual(listErr.reason, "failed");
      assert.include(listErr.detail, "maximum allowed size");
    })
);

it.effect(
  "CloudflareDns adapter fails on 30s timeout and maps transport errors through unanswered",
  () =>
    Effect.gen(function* timeoutAndTransportErrors() {
      const hangingHttp = HttpClient.make(() => Effect.never);

      const hangingLayer = cloudflareDnsLayer.pipe(
        Layer.provide(Layer.succeed(HttpClient.HttpClient, hangingHttp)),
        Layer.provide(AllowAllGuardLive)
      );

      const timeoutFiber = yield* Effect.gen(function* callHanging() {
        const dns = yield* CloudflareDns;

        return yield* dns.findZone(TOKEN, "acme.example");
      }).pipe(Effect.provide(hangingLayer), Effect.flip, Effect.forkChild);

      yield* TestClock.adjust(Duration.seconds(31));

      const timedOut = yield* Fiber.join(timeoutFiber);

      assert.strictEqual(timedOut.reason, "failed");
      assert.include(timedOut.detail, "30s");

      const stalledBodyHttp = HttpClient.make((request) =>
        Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            new Response(
              new ReadableStream({
                start() {},
              }),
              { status: 200 }
            )
          )
        )
      );

      const stalledBodyLayer = cloudflareDnsLayer.pipe(
        Layer.provide(Layer.succeed(HttpClient.HttpClient, stalledBodyHttp)),
        Layer.provide(AllowAllGuardLive)
      );

      const stalledBodyFiber = yield* Effect.gen(function* callStalledBody() {
        const dns = yield* CloudflareDns;

        return yield* dns.listRecords(TOKEN, "zone_acme", "acme.example");
      }).pipe(Effect.provide(stalledBodyLayer), Effect.flip, Effect.forkChild);

      yield* TestClock.adjust(Duration.seconds(31));

      const bodyTimedOut = yield* Fiber.join(stalledBodyFiber);

      assert.strictEqual(bodyTimedOut.reason, "failed");
      assert.include(bodyTimedOut.detail, "30s");

      const connectHttp = HttpClient.make((request) =>
        Effect.fail(
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({
              cause: Object.assign(
                new Error("connect ECONNREFUSED 1.1.1.1:443"),
                { code: "ECONNREFUSED", syscall: "connect" }
              ),
              request,
            }),
          })
        )
      );

      const unreachable = yield* Effect.gen(function* callUnreachable() {
        const dns = yield* CloudflareDns;

        return yield* dns.findZone(TOKEN, "acme.example");
      }).pipe(
        Effect.provide(
          cloudflareDnsLayer.pipe(
            Layer.provide(Layer.succeed(HttpClient.HttpClient, connectHttp)),
            Layer.provide(AllowAllGuardLive)
          )
        ),
        Effect.flip
      );

      assert.strictEqual(unreachable.reason, "unreachable");
      assert.include(unreachable.detail, "Cloudflare DNS didn't answer");

      const readResetHttp = HttpClient.make((request) =>
        Effect.fail(
          new HttpClientError.HttpClientError({
            reason: new HttpClientError.TransportError({
              cause: new Error(
                `socket hang up Bearer ${Redacted.value(TOKEN)}`
              ),
              request,
            }),
          })
        )
      );

      const transportFailed = yield* Effect.gen(function* callReset() {
        const dns = yield* CloudflareDns;

        return yield* dns.listRecords(TOKEN, "zone_acme", "acme.example");
      }).pipe(
        Effect.provide(
          cloudflareDnsLayer.pipe(
            Layer.provide(Layer.succeed(HttpClient.HttpClient, readResetHttp)),
            Layer.provide(AllowAllGuardLive)
          )
        ),
        Effect.flip
      );

      assert.strictEqual(transportFailed.reason, "failed");
      assert.notInclude(transportFailed.detail, Redacted.value(TOKEN));
    })
);

it.effect(
  "fails immediately with reason failed when findZone receives an unexpected HTTP 200 body",
  () =>
    Effect.gen(function* unexpectedZoneBody() {
      const endpoint = yield* CloudflareDnsEndpoint;
      const dns = yield* CloudflareDns;

      yield* endpoint.enqueue([{ body: { unexpected: true }, status: 200 }]);

      const error = yield* dns
        .findZone(TOKEN, "mail.acme.example")
        .pipe(Effect.flip);

      assert.strictEqual(error.reason, "failed");
      assert.include(error.detail, "unexpected zone list");

      const calls = yield* endpoint.requests;
      assert.strictEqual(calls.length, 1);
    }).pipe(Effect.provide(DnsLive))
);
