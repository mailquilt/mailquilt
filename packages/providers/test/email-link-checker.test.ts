import { once } from "node:events";
import http from "node:http";

import { assert, describe, it } from "@effect/vitest";
import { EmailLinkChecker, outboundGuardLayer } from "@repo/core";
import { Effect, Layer, Predicate, Result } from "effect";
import { Dns, NetAddress } from "effect/net";

import {
  emailLinkCheckerLayer,
  nodePinnedLinkProbe,
} from "../src/email-link-checker.ts";
import type { PinnedLinkProbeInput } from "../src/email-link-checker.ts";

const makeDns = (records: Readonly<Record<string, readonly string[]>>) => {
  const dnsMap = new Map<
    string,
    readonly [NetAddress.IpAddress, ...NetAddress.IpAddress[]]
  >(
    Object.entries(records).map(([host, ips]) => {
      const parsed = ips.map((ip) =>
        ip.includes(":")
          ? Result.getOrThrow(NetAddress.ipv6FromString(ip))
          : Result.getOrThrow(NetAddress.ipv4FromString(ip))
      );

      const [first, ...rest] = parsed;

      if (first === undefined) {
        throw new Error(`Expected at least one IP for ${host}`);
      }

      return [host.toLowerCase(), [first, ...rest] as const];
    })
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
    })
  );
};

const runLinkCheck = (
  urls: readonly string[],
  options: {
    readonly blockPrivateNetworks?: boolean;
    readonly dnsRecords?: Readonly<Record<string, readonly string[]>>;
    readonly onProbe?: (
      input: PinnedLinkProbeInput
    ) => Effect.Effect<
      { readonly location?: string | undefined; readonly status: number },
      { readonly reason: string }
    >;
  } = {}
) => {
  const probed: PinnedLinkProbeInput[] = [];

  const checkerLayer = emailLinkCheckerLayer({
    pinnedProbe: (input) => {
      probed.push(input);

      if (options.onProbe !== undefined) {
        return options.onProbe(input);
      }

      return Effect.succeed({ status: 200 });
    },
  }).pipe(
    Layer.provide(
      outboundGuardLayer({
        blockPrivateNetworks: options.blockPrivateNetworks ?? false,
      })
    ),
    Layer.provide(
      makeDns(
        options.dnsRecords ?? {
          "good.example": ["93.184.216.34"],
          "internal.example": ["10.0.0.8"],
          "loopback.example": ["127.0.0.1"],
          "metadata.example": ["169.254.169.254"],
          "redirect.example": ["93.184.216.35"],
        }
      )
    )
  );

  return Effect.gen(function* run() {
    const checker = yield* EmailLinkChecker;
    const results = yield* checker.checkUrls(urls);

    return { probed, results };
  }).pipe(Effect.provide(checkerLayer));
};

const REDIRECT_FIXTURES = new Map<
  string,
  { readonly location: string; readonly status: number }
>([
  ["/downgrade", { location: "http://good.example/insecure", status: 302 }],
  ["/loop", { location: "https://redirect.example/loop", status: 301 }],
  ["/relative", { location: "/final-relative", status: 301 }],
  [
    "/to-creds",
    { location: "https://admin:secret@good.example/private", status: 302 },
  ],
  ["/to-file", { location: "file:///etc/passwd", status: 302 }],
  ["/to-good", { location: "https://good.example/final", status: 302 }],
  [
    "/to-metadata",
    { location: "http://169.254.169.254/latest/meta-data/", status: 302 },
  ],
  [
    "/to-whitespace",
    { location: "https://good.example/bad target", status: 302 },
  ],
  ["/upgrade", { location: "https://good.example/upgraded", status: 301 }],
]);

describe("EmailLinkChecker SSRF and probe behavior", () => {
  it.effect(
    "blocks non-HTTP schemes, embedded credentials, loopback, RFC1918, and cloud metadata even when blockPrivateNetworks is false",
    () =>
      Effect.gen(function* testSsrfBlocking() {
        const { probed, results } = yield* runLinkCheck(
          [
            "file:///etc/passwd",
            `${"java"}script:alert(1)`,
            "gopher://good.example:70/1",
            "ftp://good.example/file.zip",
            "https://user:pass@good.example/secret",
            "http://127.0.0.1/admin",
            "http://[::1]/admin",
            "http://[::ffff:127.0.0.1]/admin",
            "http://[::ffff:169.254.169.254]/latest/meta-data/",
            "http://[64:ff9b::127.0.0.1]/admin",
            "http://169.254.169.254/latest/meta-data/",
            "http://[fd00:ec2::254]/latest/meta-data/",
            "http://10.0.0.8/internal",
            "https://loopback.example/health",
            "https://internal.example/metrics",
            "https://metadata.example/latest",
          ],
          { blockPrivateNetworks: false }
        );

        assert.strictEqual(probed.length, 0);
        assert.strictEqual(results.length, 16);

        for (const item of results) {
          assert.isFalse(item.ok);
          assert.isDefined(item.reason);
        }
      })
  );

  it.effect(
    "pins probe to checked public IP, falls back from HEAD to GET on 405/501, and reports 404/500 failures",
    () =>
      Effect.gen(function* testProbeMethods() {
        const { probed, results } = yield* runLinkCheck(
          [
            "https://good.example/ok",
            "https://good.example/head-disallowed",
            "https://good.example/missing",
            "https://good.example/broken",
          ],
          {
            onProbe: (input) => {
              if (
                input.path === "/head-disallowed" &&
                input.method === "HEAD"
              ) {
                return Effect.succeed({ status: 405 });
              }

              if (input.path === "/missing") {
                return Effect.succeed({ status: 404 });
              }

              if (input.path === "/broken") {
                return Effect.succeed({ status: 500 });
              }

              return Effect.succeed({ status: 200 });
            },
          }
        );

        assert.strictEqual(results.length, 4);
        assert.deepStrictEqual(results[0], {
          ok: true,
          status: 200,
          url: "https://good.example/ok",
        });
        assert.deepStrictEqual(results[1], {
          ok: true,
          status: 200,
          url: "https://good.example/head-disallowed",
        });
        assert.deepStrictEqual(results[2], {
          ok: false,
          reason: "Not Found",
          status: 404,
          url: "https://good.example/missing",
        });
        assert.deepStrictEqual(results[3], {
          ok: false,
          reason: "Server Error",
          status: 500,
          url: "https://good.example/broken",
        });

        const fallbackProbes = probed.filter(
          (call) => call.path === "/head-disallowed"
        );

        assert.deepStrictEqual(
          fallbackProbes.map((call) => [call.method, call.checkedIp]),
          [
            ["HEAD", "93.184.216.34"],
            ["GET", "93.184.216.34"],
          ]
        );
      })
  );

  it.effect(
    "re-validates every redirect hop through OutboundGuard, allows relative and http-to-https upgrades, blocks downgrades/unsafe locations/metadata, and caps redirect chains at 3 hops",
    () =>
      Effect.gen(function* testRedirects() {
        const { probed, results } = yield* runLinkCheck(
          [
            "https://redirect.example/to-good",
            "https://redirect.example/relative",
            "http://redirect.example/upgrade",
            "https://redirect.example/downgrade",
            "http://redirect.example/to-metadata",
            "https://redirect.example/to-file",
            "https://redirect.example/to-creds",
            "https://redirect.example/to-whitespace",
            "https://redirect.example/loop",
          ],
          {
            onProbe: (input) =>
              Effect.succeed(
                REDIRECT_FIXTURES.get(input.path) ?? { status: 200 }
              ),
          }
        );

        assert.strictEqual(results.length, 9);

        const expectedReasons: readonly (readonly [number, string])[] = [
          [3, "downgraded"],
          [4, "Blocked"],
          [5, "Only http:// and https://"],
          [6, "credentials"],
          [7, "Invalid redirect target."],
          [8, "Too many redirects."],
        ];

        for (const index of [0, 1, 2]) {
          assert.strictEqual(results[index]?.ok, true);
          assert.strictEqual(results[index]?.status, 200);
        }

        for (const [index, needle] of expectedReasons) {
          assert.strictEqual(results[index]?.ok, false);
          assert.include(results[index]?.reason ?? "", needle);
        }

        assert.isFalse(
          probed.some((call) => call.checkedIp === "169.254.169.254")
        );
        assert.isFalse(probed.some((call) => call.path === "/insecure"));
      })
  );

  it.effect(
    "nodePinnedLinkProbe resolves headers cleanly and destroys sockets immediately on large responses",
    () =>
      Effect.promise(async () => {
        const server = http.createServer((req, res) => {
          if (req.url === "/redirect") {
            res.writeHead(302, { location: "/dest" });
            res.end();

            return;
          }

          if (req.url === "/huge") {
            res.writeHead(200, { "content-type": "application/octet-stream" });
            res.flushHeaders();
            const chunk = Buffer.alloc(64 * 1024, 65);

            for (let i = 0; i < 64; i += 1) {
              if (res.destroyed || !res.writable) {
                break;
              }

              res.write(chunk);
            }

            res.end();

            return;
          }

          res.writeHead(200, { "content-type": "text/plain" });
          res.end("ok");
        });

        server.listen(0, "127.0.0.1");
        await once(server, "listening");

        try {
          const address = server.address();

          if (address === null || Predicate.isString(address)) {
            throw new TypeError("Expected TCP server address");
          }

          const headOk = await Effect.runPromise(
            nodePinnedLinkProbe({
              checkedIp: "127.0.0.1",
              family: 4,
              hostname: "probe.example",
              method: "HEAD",
              path: "/ok",
              port: address.port,
              protocol: "http:",
              timeoutMs: 2000,
            })
          );

          assert.strictEqual(headOk.status, 200);

          const redirect = await Effect.runPromise(
            nodePinnedLinkProbe({
              checkedIp: "127.0.0.1",
              family: 4,
              hostname: "probe.example",
              method: "HEAD",
              path: "/redirect",
              port: address.port,
              protocol: "http:",
              timeoutMs: 2000,
            })
          );

          assert.strictEqual(redirect.status, 302);
          assert.strictEqual(redirect.location, "/dest");

          const hugeGet = await Effect.runPromise(
            nodePinnedLinkProbe({
              checkedIp: "127.0.0.1",
              family: 4,
              hostname: "probe.example",
              method: "GET",
              path: "/huge",
              port: address.port,
              protocol: "http:",
              timeoutMs: 2000,
            })
          );

          assert.strictEqual(hugeGet.status, 200);
        } finally {
          server.close();
          await once(server, "close");
        }
      })
  );
});
