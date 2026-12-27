import { assert, describe, it } from "@effect/vitest";
import { DomainConnect, outboundGuardLayer } from "@repo/core";
import { LiveImportFailed } from "@repo/domain";
import { Effect, Fiber, Layer, Option, Result } from "effect";
import { Dns, NetAddress } from "effect/net";
import { TestClock } from "effect/testing";

import { domainConnectLayer } from "../src/domain-connect.ts";
import type {
  PinnedHttpsRequest,
  PinnedHttpsRequestInput,
} from "../src/live-import-http.ts";

const makeDns = (records: {
  readonly a?: Readonly<Record<string, readonly string[]>>;
  readonly txt?: Readonly<Record<string, readonly string[]>>;
}) =>
  Layer.succeed(
    Dns.Dns,
    Dns.make({
      lookup: (hostname) => {
        const ips = records.a?.[hostname.toLowerCase()] ?? [];

        if (ips.length === 0) {
          return Effect.fail(
            new Dns.DnsError({
              hostname,
              method: "lookup",
              reason: "NotFound",
            })
          );
        }

        return Effect.succeed(
          ips.map((ip) => Result.getOrThrow(NetAddress.ipv4FromString(ip)))
        );
      },
      resolve: (hostname, type) => {
        if (type !== "TXT") {
          return Effect.succeed([]);
        }

        const values = records.txt?.[hostname.toLowerCase()] ?? [];

        return Effect.succeed(
          values.map((value) =>
            Dns.makeRecordUnsafe("TXT", { chunks: [value] })
          )
        );
      },
    })
  );

const makeLayer = (
  records: Parameters<typeof makeDns>[0],
  pinnedHttps: PinnedHttpsRequest,
  blockPrivateNetworks = false
) => {
  const dns = makeDns(records);

  const guard = outboundGuardLayer({ blockPrivateNetworks }).pipe(
    Layer.provide(dns)
  );

  return domainConnectLayer({ pinnedHttps }).pipe(
    Layer.provide(dns),
    Layer.provide(guard)
  );
};

const runFailureCase = (responder: PinnedHttpsRequest, adjustClock = false) =>
  Effect.gen(function* runCase() {
    const dc = yield* DomainConnect;

    if (adjustClock) {
      const fiber = yield* Effect.forkChild(
        dc.discover("track.fernhillcoffee.com")
      );

      yield* TestClock.adjust("6 seconds");

      return yield* Fiber.join(fiber);
    }

    return yield* dc.discover("track.fernhillcoffee.com");
  }).pipe(
    Effect.provide(
      makeLayer(
        {
          a: { "dc.provider.example": ["198.51.100.20"] },
          txt: { "_domainconnect.fernhillcoffee.com": ["dc.provider.example"] },
        },
        responder
      )
    )
  );

describe(domainConnectLayer, () => {
  it.effect(
    "walks parent _domainconnect TXT labels, checks OutboundGuard, pins the resolved IP, and caches valid settings",
    () => {
      const requests: PinnedHttpsRequestInput[] = [];

      return Effect.gen(function* happyPath() {
        const dc = yield* DomainConnect;
        const first = yield* dc.discover("track.fernhillcoffee.com");
        const second = yield* dc.discover("mail.fernhillcoffee.com");

        assert.isTrue(Option.isSome(first));
        assert.isTrue(Option.isSome(second));

        if (Option.isSome(first)) {
          assert.deepStrictEqual(first.value, {
            providerId: "cloudflare.com",
            providerName: "Cloudflare",
            urlSyncUX: "https://dash.cloudflare.com/domainconnect",
            zoneDomain: "fernhillcoffee.com",
          });
        }

        assert.strictEqual(requests.length, 1);
        assert.strictEqual(requests[0]?.checkedIp, "104.16.132.229");
        assert.strictEqual(
          requests[0]?.hostname,
          "domainconnect.cloudflare.com"
        );
        assert.strictEqual(
          requests[0]?.path,
          "/v2/fernhillcoffee.com/settings"
        );
        assert.strictEqual(requests[0]?.port, 443);
      }).pipe(
        Effect.provide(
          makeLayer(
            {
              a: { "domainconnect.cloudflare.com": ["104.16.132.229"] },
              txt: {
                "_domainconnect.fernhillcoffee.com": [
                  "domainconnect.cloudflare.com",
                ],
              },
            },
            (input) => {
              requests.push(input);

              return Effect.succeed({
                body: JSON.stringify({
                  providerId: "cloudflare.com",
                  providerName: "Cloudflare",
                  urlSyncUX: "https://dash.cloudflare.com/domainconnect/",
                }),
                contentType: "application/json; charset=utf-8",
                status: 200,
              });
            }
          )
        )
      );
    }
  );

  it.effect(
    "blocks private, loopback, and metadata urlAPI targets even when blockPrivateNetworks is false",
    () =>
      Effect.gen(function* ssrfBlocked() {
        let calls = 0;

        const unexpectedHttp: PinnedHttpsRequest = () => {
          calls += 1;

          return Effect.succeed({
            body: JSON.stringify({
              providerId: "evil.example",
              providerName: "Evil",
              urlSyncUX: "https://evil.example/dc",
            }),
            contentType: "application/json",
            status: 200,
          });
        };

        for (const ip of ["127.0.0.1", "10.0.0.5", "169.254.169.254"]) {
          const result = yield* Effect.gen(function* probe() {
            const dc = yield* DomainConnect;

            return yield* dc.discover("track.private.example");
          }).pipe(
            Effect.provide(
              makeLayer(
                {
                  a: { "dc.internal.example": [ip] },
                  txt: {
                    "_domainconnect.private.example": ["dc.internal.example"],
                  },
                },
                unexpectedHttp,
                false
              )
            )
          );

          assert.isTrue(Option.isNone(result), `expected ${ip} to be blocked`);
        }

        assert.strictEqual(calls, 0);
      })
  );

  it.effect(
    "fails open to Option.none() on non-HTTPS urlSyncUX, non-JSON Content-Type, HTTP errors, and timeouts",
    () =>
      Effect.gen(function* failureModes() {
        assert.isTrue(
          Option.isNone(
            yield* runFailureCase(() =>
              Effect.succeed({
                body: JSON.stringify({
                  providerId: "provider.example",
                  providerName: "Provider",
                  urlSyncUX: "http://insecure.provider.example/dc",
                }),
                contentType: "application/json",
                status: 200,
              })
            )
          )
        );

        assert.isTrue(
          Option.isNone(
            yield* runFailureCase(() =>
              Effect.succeed({
                body: JSON.stringify({
                  providerId: "provider.example",
                  providerName: "Provider",
                  urlSyncUX: "https://provider.example/dc",
                }),
                contentType: "text/html",
                status: 200,
              })
            )
          )
        );

        assert.isTrue(
          Option.isNone(
            yield* runFailureCase(() =>
              Effect.succeed({
                body: "",
                contentType: "application/json",
                status: 302,
              })
            )
          )
        );

        assert.isTrue(
          Option.isNone(
            yield* runFailureCase(
              () =>
                Effect.fail(
                  new LiveImportFailed({
                    detail: "unreachable",
                    reason: "unreachable",
                  })
                ),
              false
            )
          )
        );

        assert.isTrue(
          Option.isNone(yield* runFailureCase(() => Effect.never, true))
        );
      })
  );
});
