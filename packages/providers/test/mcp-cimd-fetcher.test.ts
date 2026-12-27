import { assert, describe, it } from "@effect/vitest";
import { McpCimdFetcher, outboundGuardLayer } from "@repo/core";
import { Effect, Layer, Result } from "effect";
import { Dns, NetAddress } from "effect/net";

import type { PinnedHttpsRequestInput } from "../src/live-import-http.ts";
import { mcpCimdFetcherLayer } from "../src/mcp-cimd-fetcher.ts";

const PUBLIC_CLIENT_ID = "https://client.example/oauth/metadata.json";
const PRIVATE_CLIENT_ID = "https://internal.example/oauth/metadata.json";

const VALID_DOC_JSON = JSON.stringify({
  client_id: PUBLIC_CLIENT_ID,
  client_name: "Example MCP Client",
  client_uri: "https://client.example",
  redirect_uris: ["https://client.example/callback"],
  token_endpoint_auth_method: "none",
});

const makeDnsLayer = (entries: readonly (readonly [string, string])[]) => {
  const dnsMap = new Map<string, readonly [NetAddress.IpAddress]>(
    entries.map(([host, ip]) => [
      host.toLowerCase(),
      [
        ip.includes(":")
          ? Result.getOrThrow(NetAddress.ipv6FromString(ip))
          : Result.getOrThrow(NetAddress.ipv4FromString(ip)),
      ] as const,
    ])
  );

  return Layer.succeed(
    Dns.Dns,
    Dns.make({
      lookup: (host) => {
        const addresses = dnsMap.get(host.toLowerCase());

        if (addresses === undefined) {
          return Effect.fail(
            new Dns.DnsError({
              hostname: host,
              method: "lookup",
              reason: "NotFound",
            })
          );
        }

        return Effect.succeed(addresses);
      },
      resolve: () => Effect.succeed([]),
    })
  );
};

describe(mcpCimdFetcherLayer, () => {
  it.effect(
    "pins HTTPS fetches to the OutboundGuard-checked public IP and caches validated documents",
    () =>
      Effect.gen(function* verifyPinnedAndCached() {
        const calls: PinnedHttpsRequestInput[] = [];
        const dns = makeDnsLayer([["client.example", "93.184.216.34"]]);

        const layer = mcpCimdFetcherLayer({
          pinnedHttps: (input) => {
            calls.push(input);

            return Effect.succeed({
              body: VALID_DOC_JSON,
              contentType: "application/json; charset=utf-8",
              status: 200,
            });
          },
        }).pipe(
          Layer.provide(
            outboundGuardLayer({ blockPrivateNetworks: false }).pipe(
              Layer.provide(dns)
            )
          )
        );

        const result = yield* Effect.gen(function* fetchTwice() {
          const fetcher = yield* McpCimdFetcher;
          const first = yield* fetcher.fetchMetadataDocument(PUBLIC_CLIENT_ID);
          const second = yield* fetcher.fetchMetadataDocument(PUBLIC_CLIENT_ID);

          return { first, second };
        }).pipe(Effect.provide(layer));

        assert.strictEqual(result.first.client_name, "Example MCP Client");
        assert.strictEqual(result.second.client_id, PUBLIC_CLIENT_ID);
        assert.strictEqual(calls.length, 1);
        assert.strictEqual(calls[0]?.checkedIp, "93.184.216.34");
        assert.strictEqual(calls[0]?.hostname, "client.example");
        assert.strictEqual(calls[0]?.path, "/oauth/metadata.json");
      })
  );

  it.effect(
    "blocks private, loopback, and cloud-metadata IPs even when OutboundGuard allows private relays",
    () =>
      Effect.gen(function* verifyPrivateIpBlocked() {
        let called = false;

        const dns = makeDnsLayer([
          ["internal.example", "10.0.0.5"],
          ["loopback.example", "127.0.0.1"],
          ["meta.example", "169.254.169.254"],
          ["mapped-v6.example", "::ffff:127.0.0.1"],
          ["linklocal-v6.example", "fe80::1"],
          ["aws-v6-meta.example", "fd00:ec2::254"],
        ]);

        const layer = mcpCimdFetcherLayer({
          pinnedHttps: () => {
            called = true;

            return Effect.succeed({
              body: VALID_DOC_JSON,
              contentType: "application/json",
              status: 200,
            });
          },
        }).pipe(
          Layer.provide(
            outboundGuardLayer({ blockPrivateNetworks: false }).pipe(
              Layer.provide(dns)
            )
          )
        );

        for (const url of [
          PRIVATE_CLIENT_ID,
          "https://loopback.example/oauth/metadata.json",
          "https://meta.example/oauth/metadata.json",
          "https://mapped-v6.example/oauth/metadata.json",
          "https://linklocal-v6.example/oauth/metadata.json",
          "https://aws-v6-meta.example/oauth/metadata.json",
        ]) {
          const err = yield* Effect.gen(function* tryFetch() {
            const fetcher = yield* McpCimdFetcher;

            return yield* Effect.flip(fetcher.fetchMetadataDocument(url));
          }).pipe(Effect.provide(layer));

          assert.strictEqual(err._tag, "McpOAuthInvalidClient");
        }

        assert.isFalse(called);
      })
  );

  it.effect(
    "rejects non-JSON Content-Type, redirects, and mismatched client_id documents",
    () =>
      Effect.gen(function* verifyStrictResponseChecks() {
        const dns = makeDnsLayer([["client.example", "93.184.216.34"]]);

        const runWithResponse = (response: {
          readonly body: string;
          readonly contentType?: string;
          readonly status: number;
        }) =>
          Effect.gen(function* runFetch() {
            const fetcher = yield* McpCimdFetcher;

            return yield* Effect.flip(
              fetcher.fetchMetadataDocument(PUBLIC_CLIENT_ID)
            );
          }).pipe(
            Effect.provide(
              mcpCimdFetcherLayer({
                pinnedHttps: () => Effect.succeed(response),
              }).pipe(
                Layer.provide(
                  outboundGuardLayer({ blockPrivateNetworks: true }).pipe(
                    Layer.provide(dns)
                  )
                )
              )
            )
          );

        const htmlErr = yield* runWithResponse({
          body: VALID_DOC_JSON,
          contentType: "text/html",
          status: 200,
        });

        assert.strictEqual(htmlErr._tag, "McpOAuthInvalidClient");

        const redirectErr = yield* runWithResponse({
          body: "",
          contentType: "application/json",
          status: 302,
        });

        assert.strictEqual(redirectErr._tag, "McpOAuthInvalidClient");

        const mismatchErr = yield* runWithResponse({
          body: JSON.stringify({
            client_id: "https://spoof.example/oauth/metadata.json",
            client_name: "Spoof",
            redirect_uris: ["https://client.example/callback"],
          }),
          contentType: "application/json",
          status: 200,
        });

        assert.strictEqual(mismatchErr._tag, "McpOAuthInvalidClient");
      })
  );

  it.effect(
    "strips brackets from IPv6 literal hostnames before guard.check and pinnedHttps",
    () =>
      Effect.gen(function* stripIpv6Brackets() {
        const ipv6Host = "2606:4700:4700::1111";
        const clientId = `https://[${ipv6Host}]/oauth/metadata.json`;
        const seenHostnames: string[] = [];

        const dns = makeDnsLayer([]);

        const doc = yield* Effect.gen(function* fetchIpv6() {
          const fetcher = yield* McpCimdFetcher;

          return yield* fetcher.fetchMetadataDocument(clientId);
        }).pipe(
          Effect.provide(
            mcpCimdFetcherLayer({
              pinnedHttps: (input) => {
                seenHostnames.push(input.hostname);

                return Effect.succeed({
                  body: JSON.stringify({
                    client_id: clientId,
                    client_name: "IPv6 Client",
                    redirect_uris: ["https://client.example/callback"],
                    token_endpoint_auth_method: "none",
                  }),
                  contentType: "application/json",
                  status: 200,
                });
              },
            }).pipe(
              Layer.provide(
                outboundGuardLayer({ blockPrivateNetworks: true }).pipe(
                  Layer.provide(dns)
                )
              )
            )
          )
        );

        assert.strictEqual(doc.client_id, clientId);
        assert.deepStrictEqual(seenHostnames, [ipv6Host]);
      })
  );
});
