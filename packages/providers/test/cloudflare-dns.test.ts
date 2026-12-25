import { assert, it, layer } from "@effect/vitest";
import { CloudflareDns, OutboundGuard } from "@repo/core";
import { Context, Effect, Layer, Option, Redacted, Ref, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";
import type { HttpClientRequest } from "effect/http";
import { NetAddress } from "effect/net";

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
  "CloudflareDns adapter enforces OutboundGuard, redirect: manual, and bounded response reads",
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

      const err = yield* Effect.gen(function* callFindZone() {
        const dns = yield* CloudflareDns;

        return yield* dns.findZone(TOKEN, "acme.example");
      }).pipe(
        Effect.provide(
          cloudflareDnsLayer.pipe(
            Layer.provide(Layer.succeed(HttpClient.HttpClient, guardedHttp)),
            Layer.provide(guard)
          )
        ),
        Effect.flip
      );

      assert.deepStrictEqual(checkedHosts, ["api.cloudflare.com:443"]);
      assert.deepStrictEqual(redirects, ["manual"]);
      assert.strictEqual(err.reason, "rejected");
      assert.include(err.detail, "No active Cloudflare DNS zone");
    })
);
