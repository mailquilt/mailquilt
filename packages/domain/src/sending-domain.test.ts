import { assert, describe, it } from "@effect/vitest";
import { Option, Schema } from "effect";

import { DkimSelector, SendingDomainCheck } from "./sending-domain.ts";

const isSelector = Schema.is(DkimSelector);

const decodeCheck = Schema.decodeUnknownOption(
  Schema.toCodecJson(SendingDomainCheck)
);

describe("a DKIM selector", () => {
  it("takes several labels, each up to 63 characters", () => {
    assert.isTrue(isSelector(`${"a".repeat(32)}.${"b".repeat(32)}`));
  });

  it("refuses a label longer than 63 characters", () => {
    assert.isFalse(isSelector("a".repeat(64)));
  });
});

describe("SendingDomainCheck response schema", () => {
  it("requires explicit dnsHost and dnsZoneApex keys", () => {
    const base = {
      checkedAt: "2026-11-27T10:00:00.000Z",
      dkim: [
        {
          name: "s1._domainkey.news.example.com",
          problem: null,
          selector: "s1",
          status: "pass",
        },
      ],
      dmarc: {
        name: "_dmarc.news.example.com",
        policy: "reject",
        problem: null,
        record: "v=DMARC1; p=reject",
        status: "pass",
      },
      dnsHost: "cloudflare",
      dnsZoneApex: null,
      returnPath: null,
      spf: {
        name: "news.example.com",
        problem: null,
        record: "v=spf1 -all",
        status: "pass",
      },
      status: "ready",
    };

    assert.isTrue(Option.isSome(decodeCheck(base)));

    const { dnsHost: _omittedHost, ...withoutDnsHost } = base;

    assert.isTrue(Option.isNone(decodeCheck(withoutDnsHost)));

    const { dnsZoneApex: _omittedApex, ...withoutDnsZoneApex } = base;

    assert.isTrue(Option.isNone(decodeCheck(withoutDnsZoneApex)));
  });
});
