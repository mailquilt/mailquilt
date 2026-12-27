import { assert, describe, it } from "@effect/vitest";

import { classifyDnsHost } from "../sending-domains/sending-domain-check.ts";
import { planCloudflareDnsChanges } from "./cloudflare-dns.ts";

describe(planCloudflareDnsChanges, () => {
  it("plans creates for missing records and skips existing matches, duplicate DMARC/SPF, conflicting DKIM, and apex MX", () => {
    const existing = new Map([
      [
        "s1._domainkey.acme.example",
        [
          {
            content: "s1.dkim.amazonses.com",
            id: "rec-1",
            name: "s1._domainkey.acme.example",
            type: "CNAME",
          },
        ],
      ],
      [
        "s2._domainkey.acme.example",
        [
          {
            content: "other.dkim.example.net",
            id: "rec-2",
            name: "s2._domainkey.acme.example",
            type: "CNAME",
          },
        ],
      ],
      [
        "_dmarc.acme.example",
        [
          {
            content: '"v=DMARC1; p=reject"',
            id: "rec-3",
            name: "_dmarc.acme.example",
            type: "TXT",
          },
        ],
      ],
      [
        "acme.example",
        [
          {
            content: "v=spf1 include:_spf.google.com ~all",
            id: "rec-4",
            name: "acme.example",
            type: "TXT",
          },
        ],
      ],
    ]);

    const actions = planCloudflareDnsChanges(
      "acme.example",
      [
        {
          content: "s1.dkim.amazonses.com",
          name: "s1._domainkey.acme.example",
          type: "CNAME",
        },
        {
          content: "s2.dkim.amazonses.com",
          name: "s2._domainkey.acme.example",
          type: "CNAME",
        },
        {
          content: "s3.dkim.amazonses.com",
          name: "s3._domainkey.acme.example",
          type: "CNAME",
        },
        {
          content: "v=DMARC1; p=quarantine",
          name: "_dmarc.acme.example",
          type: "TXT",
        },
        {
          content: "v=spf1 include:amazonses.com ~all",
          name: "acme.example",
          type: "TXT",
        },
        {
          content: "feedback-smtp.eu-west-1.amazonses.com",
          name: "acme.example",
          priority: 10,
          type: "MX",
        },
        {
          content: "feedback-smtp.eu-west-1.amazonses.com",
          name: "mail.acme.example",
          priority: 10,
          type: "MX",
        },
      ],
      existing
    );

    assert.deepStrictEqual(
      actions.map((item) => [item.name, item.type, item.action]),
      [
        ["s1._domainkey.acme.example", "CNAME", "already-present"],
        ["s2._domainkey.acme.example", "CNAME", "skip-existing-conflict"],
        ["s3._domainkey.acme.example", "CNAME", "create"],
        ["_dmarc.acme.example", "TXT", "skip-existing-conflict"],
        ["acme.example", "TXT", "skip-existing-conflict"],
        ["acme.example", "MX", "skip-existing-conflict"],
        ["mail.acme.example", "MX", "create"],
      ]
    );
  });

  it("plans creates for both p=none and p=quarantine DMARC policies when no record exists", () => {
    const empty = new Map();

    const noneActions = planCloudflareDnsChanges(
      "acme.example",
      [
        {
          content: "v=DMARC1; p=none",
          name: "_dmarc.acme.example",
          type: "TXT",
        },
      ],
      empty
    );

    const quarantineActions = planCloudflareDnsChanges(
      "acme.example",
      [
        {
          content: "v=DMARC1; p=quarantine",
          name: "_dmarc.acme.example",
          type: "TXT",
        },
      ],
      empty
    );

    assert.strictEqual(noneActions[0]?.action, "create");
    assert.strictEqual(noneActions[0]?.content, "v=DMARC1; p=none");
    assert.strictEqual(quarantineActions[0]?.action, "create");
    assert.strictEqual(quarantineActions[0]?.content, "v=DMARC1; p=quarantine");
  });

  it("skips creating a non-DKIM CNAME when any conflicting record already exists at the hostname", () => {
    const existing = new Map([
      [
        "track.acme.example",
        [
          {
            content: "203.0.113.10",
            id: "rec-a",
            name: "track.acme.example",
            type: "A",
          },
        ],
      ],
    ]);

    const actions = planCloudflareDnsChanges(
      "acme.example",
      [
        {
          content: "links.mailquilt.example",
          name: "track.acme.example",
          type: "CNAME",
        },
      ],
      existing
    );

    assert.deepStrictEqual(
      actions.map((item) => [item.name, item.type, item.action]),
      [["track.acme.example", "CNAME", "skip-existing-conflict"]]
    );
  });

  it("prevents duplicate or conflicting creates within the same desiredRecords batch", () => {
    const actions = planCloudflareDnsChanges(
      "acme.example",
      [
        {
          content: "v=DMARC1; p=none",
          name: "_dmarc.acme.example",
          type: "TXT",
        },
        {
          content: "v=DMARC1; p=quarantine",
          name: "_dmarc.acme.example",
          type: "TXT",
        },
        {
          content: "k1.dkim.provider.example",
          name: "s1._domainkey.acme.example",
          type: "CNAME",
        },
        {
          content: "k2.dkim.provider.example",
          name: "s1._domainkey.acme.example",
          type: "CNAME",
        },
      ],
      new Map()
    );

    assert.deepStrictEqual(
      actions.map((item) => [item.name, item.type, item.action]),
      [
        ["_dmarc.acme.example", "TXT", "create"],
        ["_dmarc.acme.example", "TXT", "skip-existing-conflict"],
        ["s1._domainkey.acme.example", "CNAME", "create"],
        ["s1._domainkey.acme.example", "CNAME", "skip-existing-conflict"],
      ]
    );
  });
});

describe(classifyDnsHost, () => {
  it("recognizes major DNS hosts from NS hostnames and falls back to unknown", () => {
    assert.strictEqual(
      classifyDnsHost(["ada.ns.cloudflare.com."]),
      "cloudflare"
    );
    assert.strictEqual(classifyDnsHost(["ns-123.awsdns-15.org"]), "route53");
    assert.strictEqual(classifyDnsHost(["ns51.domaincontrol.com"]), "godaddy");
    assert.strictEqual(
      classifyDnsHost(["dns1.registrar-servers.com"]),
      "namecheap"
    );
    assert.strictEqual(classifyDnsHost(["curitiba.ns.porkbun.com"]), "porkbun");
    assert.strictEqual(classifyDnsHost(["ns1.vercel-dns.com"]), "vercel");
    assert.strictEqual(
      classifyDnsHost(["ns1.digitalocean.com"]),
      "digitalocean"
    );
    assert.strictEqual(classifyDnsHost(["helium.ns.hetzner.de"]), "hetzner");
    assert.strictEqual(classifyDnsHost(["ns1.custom-host.example"]), "unknown");
  });
});
