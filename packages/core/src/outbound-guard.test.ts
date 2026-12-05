import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { Dns, NetAddress } from "effect/net";

import {
  classifyAddress,
  OutboundGuard,
  outboundGuardLayer,
  resolveBlockPrivateNetworks,
} from "./outbound-guard.ts";
import type { AddressClass } from "./outbound-guard.ts";

const ADDRESSES: readonly (readonly [string, AddressClass])[] = [
  ["93.184.215.14", "public"],
  ["8.8.8.8", "public"],
  ["2606:4700::1111", "public"],
  ["10.0.0.1", "private"],
  ["172.16.0.1", "private"],
  ["172.31.255.255", "private"],
  ["172.32.0.1", "public"],
  ["192.168.1.1", "private"],
  ["100.64.0.1", "private"],
  ["198.18.0.1", "private"],
  ["fd12:3456::1", "private"],
  ["127.0.0.1", "loopback"],
  ["127.255.255.254", "loopback"],
  ["::1", "loopback"],
  ["0.0.0.0", "loopback"],
  ["::", "loopback"],
  ["169.254.1.1", "link-local"],
  ["fe80::1", "link-local"],
  ["169.254.169.254", "metadata"],
  ["100.100.100.200", "metadata"],
  ["fd00:ec2::254", "metadata"],
  ["::ffff:10.0.0.1", "private"],
  ["::ffff:169.254.169.254", "metadata"],
  ["64:ff9b::a9fe:a9fe", "metadata"],
  ["64:ff9b::808:808", "public"],
  ["2002:a9fe:a9fe::", "metadata"],
  ["2002:0808:0808::", "public"],
  ["192.0.0.1", "reserved"],
  ["192.0.2.1", "reserved"],
  ["198.51.100.1", "reserved"],
  ["203.0.113.1", "reserved"],
  ["224.0.0.1", "reserved"],
  ["240.0.0.1", "reserved"],
  ["255.255.255.255", "reserved"],
  ["2001:db8::1", "reserved"],
  ["2001::1", "reserved"],
  ["ff02::1", "reserved"],
  ["fec0::1", "reserved"],
  ["100::1", "reserved"],
  ["3fff::1", "reserved"],
  ["4000::1", "reserved"],
];

describe("classifying an address an outbound request would connect to", () => {
  it.each(ADDRESSES)("classifies %s as %s", (address, expected) => {
    assert.strictEqual(
      classifyAddress(NetAddress.ipFromStringUnsafe(address)),
      expected
    );
  });
});

const HOSTS = {
  "link-local-v6.example.com": ["fe80::1"],
  "localhost.example.com": ["127.0.0.1"],
  "mail.example.com": ["93.184.215.14"],
  "metadata.example.com": ["169.254.169.254"],
  "mixed-link-local-v6.example.com": ["93.184.215.14", "fe80::1"],
  "mixed.example.com": ["93.184.215.14", "10.0.0.25"],
  "relay.internal": ["10.0.0.25"],
  "reserved.example.com": ["192.0.2.1"],
};

const guardWith = (blockPrivateNetworks: boolean) =>
  outboundGuardLayer({ blockPrivateNetworks }).pipe(
    Layer.provide(Dns.layerStatic({ hosts: HOSTS }))
  );

const connectTo = (host: string) =>
  Effect.gen(function* connect() {
    const guard = yield* OutboundGuard;
    const address = yield* guard.check(host, 587);

    return NetAddress.formatInet(address);
  });

const refusal = (host: string) =>
  connectTo(host).pipe(
    Effect.flip,
    Effect.map((error) => error._tag)
  );

describe("the outbound guard on the hosted service", () => {
  it.effect("connects to the public address the host resolved to", () =>
    Effect.gen(function* publicHost() {
      assert.strictEqual(
        yield* connectTo("mail.example.com"),
        "93.184.215.14:587"
      );
    }).pipe(Effect.provide(guardWith(true)))
  );

  it.effect(
    "refuses a host that resolves to a private or loopback address",
    () =>
      Effect.gen(function* internalHosts() {
        assert.strictEqual(yield* refusal("relay.internal"), "OutboundBlocked");
        assert.strictEqual(
          yield* refusal("localhost.example.com"),
          "OutboundBlocked"
        );
        assert.strictEqual(yield* refusal("10.0.0.25"), "OutboundBlocked");
      }).pipe(Effect.provide(guardWith(true)))
  );

  it.effect("refuses a host when any address it resolves to is blocked", () =>
    Effect.gen(function* mixedHost() {
      assert.strictEqual(
        yield* refusal("mixed.example.com"),
        "OutboundBlocked"
      );
      assert.strictEqual(
        yield* refusal("link-local-v6.example.com"),
        "OutboundBlocked"
      );
      assert.strictEqual(
        yield* refusal("mixed-link-local-v6.example.com"),
        "OutboundBlocked"
      );
      assert.strictEqual(yield* refusal("fe80::1"), "OutboundBlocked");
      assert.strictEqual(yield* refusal("fe80::1%eth0"), "OutboundBlocked");
    }).pipe(Effect.provide(guardWith(true)))
  );

  it.effect("reports a host with no address as not found", () =>
    Effect.gen(function* unknownHost() {
      assert.strictEqual(yield* refusal("nowhere.example.com"), "HostNotFound");
    }).pipe(Effect.provide(guardWith(true)))
  );
});

const failingDns = Layer.succeed(
  Dns.Dns,
  Dns.make({
    lookup: (host) =>
      Effect.fail(
        new Dns.DnsError({
          hostname: host,
          method: "lookup",
          reason: "Timeout",
        })
      ),
  })
);

describe("the outbound guard when DNS fails", () => {
  it.effect("reports a lookup that failed, not a host with no address", () =>
    Effect.gen(function* lookupFailed() {
      const guard = yield* OutboundGuard;

      const error = yield* guard
        .check("mail.example.com", 587)
        .pipe(Effect.flip);

      assert.strictEqual(error._tag, "HostLookupFailed");
    }).pipe(
      Effect.provide(
        outboundGuardLayer({ blockPrivateNetworks: true }).pipe(
          Layer.provide(failingDns)
        )
      )
    )
  );
});

describe("the outbound guard on a self-hosted install", () => {
  it.effect("connects to private networks and loopback by default", () =>
    Effect.gen(function* selfHosted() {
      assert.strictEqual(yield* connectTo("relay.internal"), "10.0.0.25:587");
      assert.strictEqual(
        yield* connectTo("localhost.example.com"),
        "127.0.0.1:587"
      );
    }).pipe(Effect.provide(guardWith(false)))
  );

  it.effect(
    "still refuses cloud metadata, link-local and reserved addresses",
    () =>
      Effect.gen(function* metadata() {
        assert.strictEqual(
          yield* refusal("metadata.example.com"),
          "OutboundBlocked"
        );
        assert.strictEqual(yield* refusal("169.254.10.10"), "OutboundBlocked");
        assert.strictEqual(
          yield* refusal("link-local-v6.example.com"),
          "OutboundBlocked"
        );
        assert.strictEqual(
          yield* refusal("mixed-link-local-v6.example.com"),
          "OutboundBlocked"
        );
        assert.strictEqual(
          yield* refusal("reserved.example.com"),
          "OutboundBlocked"
        );
      }).pipe(Effect.provide(guardWith(false)))
  );
});

describe("hosted mode outbound guard default", () => {
  it("always blocks private networks in hosted mode even when blockPrivateNetworks is false", () => {
    assert.isTrue(
      resolveBlockPrivateNetworks({ blockPrivateNetworks: false, hosted: true })
    );
    assert.isTrue(
      resolveBlockPrivateNetworks({ blockPrivateNetworks: true, hosted: true })
    );
    assert.isFalse(
      resolveBlockPrivateNetworks({
        blockPrivateNetworks: false,
        hosted: false,
      })
    );
    assert.isTrue(
      resolveBlockPrivateNetworks({ blockPrivateNetworks: true, hosted: false })
    );
  });
});
