import { ProviderConnectionSchema, SendingDomain } from "@repo/domain";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";

import { DEFAULT_SUPPRESSION_SYNC } from "../providers/test-providers.ts";
import { recordsOf } from "./dns-records.ts";
import {
  buildBindZoneFile,
  dnsHostMeta,
  formatRecordNameForHost,
  isTrackingDomainInZone,
} from "./registrar-format.ts";
import { ACME_DOMAIN, ACME_DOMAIN_HELD } from "./test-domains.ts";

const decodeConnection = Schema.decodeUnknownSync(
  Schema.toCodecJson(ProviderConnectionSchema)
);

const decodeDomain = Schema.decodeUnknownSync(
  Schema.toCodecJson(SendingDomain)
);

const SES_CONNECTION = decodeConnection({
  createdAt: "2026-11-27T09:00:00.000Z",
  defaultForCampaigns: true,
  defaultForTransactional: true,
  emailsPerMinute: null,
  from: { email: "news@acme.example", name: null },
  id: "pcn_01h455vb4pex5vsknk084sn02r",
  name: "SES (Ireland)",
  provider: "ses",
  suppressionSync: DEFAULT_SUPPRESSION_SYNC,
  ses: {
    authMode: "access-key",
    bouncePreflight: null,
    configurationSetName: null,
    enforcementStatus: null,
    healthCheckedAt: null,
    productionAccessEnabled: null,
    region: "eu-west-1",
    roleArn: null,
    sendingEnabled: null,
    snsConfirmedAt: null,
    tenantName: null,
    tenantStatus: null,
    tenantStatusCause: null,
    tenantStatusOrigin: null,
    tenantStatusUpdatedAt: null,
  },
});

describe("registrar-aware DNS formatting and BIND zone export", () => {
  it("shortens record names for apex-appending hosts unless full names are requested", () => {
    expect(
      formatRecordNameForHost(
        "_dmarc.acme.example",
        "acme.example",
        "namecheap",
        false
      )
    ).toBe("_dmarc");
    expect(
      formatRecordNameForHost(
        "acme.example",
        "acme.example",
        "cloudflare",
        false
      )
    ).toBe("@");
    expect(
      formatRecordNameForHost(
        "_dmarc.acme.example",
        "acme.example",
        "namecheap",
        true
      )
    ).toBe("_dmarc.acme.example");
    expect(
      formatRecordNameForHost(
        "_dmarc.acme.example",
        "acme.example",
        "route53",
        false
      )
    ).toBe("_dmarc.acme.example");
    expect(dnsHostMeta("cloudflare").label).toBe("Cloudflare");
  });

  it("shortens subdomain Sending Domain records relative to the parent zone apex, never the subdomain itself", () => {
    expect(
      formatRecordNameForHost(
        "s1._domainkey.news.example.com",
        "example.com",
        "cloudflare",
        false
      )
    ).toBe("s1._domainkey.news");
    expect(
      formatRecordNameForHost(
        "_dmarc.news.example.com",
        "example.com",
        "cloudflare",
        false
      )
    ).toBe("_dmarc.news");
    expect(
      formatRecordNameForHost(
        "news.example.com",
        "example.com",
        "cloudflare",
        false
      )
    ).toBe("news");
    expect(
      formatRecordNameForHost(
        "bounce.news.example.com",
        "example.com",
        "cloudflare",
        false
      )
    ).toBe("bounce.news");
    expect(
      formatRecordNameForHost(
        "_dmarc.example.com",
        "example.com",
        "cloudflare",
        false
      )
    ).toBe("_dmarc");
  });

  it("keeps full host names whenever the zone apex is unknown", () => {
    expect(
      formatRecordNameForHost(
        "s1._domainkey.news.example.com",
        null,
        "cloudflare",
        false
      )
    ).toBe("s1._domainkey.news.example.com");
    expect(
      formatRecordNameForHost(
        "_dmarc.news.example.com",
        undefined,
        "cloudflare",
        false
      )
    ).toBe("_dmarc.news.example.com");
    expect(
      formatRecordNameForHost("news.example.com", null, "cloudflare", false)
    ).toBe("news.example.com");
  });

  it("generates an RFC 1035 BIND zone file for records with known values", () => {
    const zone = buildBindZoneFile("acme.example", [
      {
        found: "",
        group: "dkim",
        key: "dkim-s1",
        label: "DKIM key",
        mark: "fail",
        name: "s1._domainkey.acme.example",
        type: "CNAME",
        value: "s1.dkim.amazonses.com",
      },
      {
        found: "",
        group: "dmarc",
        key: "dmarc",
        label: "DMARC record",
        mark: "fail",
        name: "_dmarc.acme.example",
        type: "TXT",
        value: "v=DMARC1; p=quarantine",
      },
      {
        found: "",
        group: "spf",
        key: "mx",
        label: "MX record",
        mark: "warn",
        name: "mail.acme.example",
        type: "MX",
        value: "10 feedback-smtp.eu-west-1.amazonses.com",
      },
    ]);

    expect(zone).toContain("$ORIGIN acme.example.");
    expect(zone).toContain(
      "s1._domainkey.acme.example. 300 IN CNAME s1.dkim.amazonses.com."
    );
    expect(zone).toContain(
      '_dmarc.acme.example. 300 IN TXT "v=DMARC1; p=quarantine"'
    );
    expect(zone).toContain(
      "mail.acme.example. 300 IN MX 10 feedback-smtp.eu-west-1.amazonses.com."
    );
  });

  it("omits passing, pending, and already-existing DNS records while emitting missing records", () => {
    const passingAndExisting = decodeDomain({
      ...ACME_DOMAIN_HELD,
      check: {
        ...ACME_DOMAIN_HELD.check,
        dkim: [
          {
            name: "s1._domainkey.acme.example",
            problem: null,
            selector: "s1",
            status: "pass",
          },
          {
            name: "s2._domainkey.acme.example",
            problem: "missing",
            selector: "s2",
            status: "fail",
          },
          {
            name: "s3._domainkey.acme.example",
            problem: "revoked",
            selector: "s3",
            status: "fail",
          },
        ],
        dmarc: {
          name: "_dmarc.acme.example",
          policy: "reject",
          problem: null,
          record: "v=DMARC1; p=reject",
          status: "pass",
        },
        spf: {
          name: "acme.example",
          problem: null,
          record: "v=spf1 include:amazonses.com ~all",
          status: "pass",
        },
      },
      dkimSelectors: ["s1", "s2", "s3"],
    });

    const zone = buildBindZoneFile(
      passingAndExisting.domain,
      recordsOf(passingAndExisting, [SES_CONNECTION])
    );

    expect(zone).toBe(
      [
        "; Mailquilt DNS records for acme.example",
        "$ORIGIN acme.example.",
        "$TTL 300",
        "",
        "s2._domainkey.acme.example. 300 IN CNAME s2.dkim.amazonses.com.",
        "",
      ].join("\n")
    );

    const missingSpfAndDmarc = decodeDomain({
      ...ACME_DOMAIN_HELD,
      check: {
        ...ACME_DOMAIN_HELD.check,
        dkim: [
          {
            name: "pm._domainkey.acme.example",
            problem: null,
            selector: "pm",
            status: "pass",
          },
        ],
        dmarc: {
          name: "_dmarc.acme.example",
          policy: null,
          problem: "missing",
          record: null,
          status: "fail",
        },
        spf: {
          name: "acme.example",
          problem: "missing",
          record: null,
          status: "warn",
        },
      },
    });

    const missingZone = buildBindZoneFile(
      missingSpfAndDmarc.domain,
      recordsOf(missingSpfAndDmarc, [SES_CONNECTION])
    );

    expect(missingZone).toBe(
      [
        "; Mailquilt DNS records for acme.example",
        "$ORIGIN acme.example.",
        "$TTL 300",
        "",
        '_dmarc.acme.example. 300 IN TXT "v=DMARC1; p=none"',
        'acme.example. 300 IN TXT "v=spf1 include:amazonses.com ~all"',
        "",
      ].join("\n")
    );
  });

  it("returns null when only existing warning/invalid DMARC or SPF, passing, or unchecked records exist", () => {
    const dmarcPolicyNoneAndSpfSeveral = decodeDomain({
      ...ACME_DOMAIN,
      check: {
        ...ACME_DOMAIN.check,
        dmarc: {
          name: "_dmarc.acme.example",
          policy: "none",
          problem: "policy-none",
          record: "v=DMARC1; p=none",
          status: "warn",
        },
        spf: {
          name: "acme.example",
          problem: "several",
          record: null,
          status: "warn",
        },
        status: "warning",
      },
    });

    expect(
      buildBindZoneFile(
        dmarcPolicyNoneAndSpfSeveral.domain,
        recordsOf(dmarcPolicyNoneAndSpfSeveral, [SES_CONNECTION])
      )
    ).toBeNull();

    const invalidDmarcAndUnalignedExistingSpf = decodeDomain({
      ...ACME_DOMAIN,
      check: {
        ...ACME_DOMAIN.check,
        dmarc: {
          name: "_dmarc.acme.example",
          policy: null,
          problem: "invalid",
          record: "v=DMARC1; p=bogus",
          status: "fail",
        },
        returnPath: {
          aligned: false,
          hasMx: true,
          name: "mail.acme.example",
          status: "warn",
        },
        spf: {
          name: "mail.acme.example",
          problem: null,
          record: "v=spf1 include:amazonses.com ~all",
          status: "pass",
        },
        status: "blocked",
      },
      returnPath: "mail.acme.example",
    });

    expect(
      buildBindZoneFile(
        invalidDmarcAndUnalignedExistingSpf.domain,
        recordsOf(invalidDmarcAndUnalignedExistingSpf, [SES_CONNECTION])
      )
    ).toBeNull();

    const unchecked = decodeDomain({ ...ACME_DOMAIN, check: null });

    expect(
      buildBindZoneFile(
        unchecked.domain,
        recordsOf(unchecked, [SES_CONNECTION])
      )
    ).toBeNull();

    const nonSesMissingDkimOnly = decodeDomain({
      ...ACME_DOMAIN_HELD,
      check: {
        ...ACME_DOMAIN_HELD.check,
        dmarc: ACME_DOMAIN.check.dmarc,
      },
    });

    expect(
      buildBindZoneFile(
        nonSesMissingDkimOnly.domain,
        recordsOf(nonSesMissingDkimOnly, [])
      )
    ).toBeNull();
  });

  it("omits apex MX records while keeping missing subdomain return-path MX records", () => {
    expect(
      buildBindZoneFile("acme.example", [
        {
          found: "No MX record here, so bounces sent to it are lost.",
          group: "spf",
          key: "mx",
          label: "MX record",
          mark: "warn",
          name: " ACME.EXAMPLE. ",
          type: "MX",
          value: "10 feedback-smtp.eu-west-1.amazonses.com",
        },
      ])
    ).toBeNull();

    const mixedMxZone = buildBindZoneFile(
      "news.example.com",
      [
        {
          found: "No MX record here, so bounces sent to it are lost.",
          group: "spf",
          key: "mx-sending-apex",
          label: "MX record",
          mark: "warn",
          name: "news.example.com",
          type: "MX",
          value: "10 feedback-smtp.eu-west-1.amazonses.com",
        },
        {
          found: "No MX record here, so bounces sent to it are lost.",
          group: "spf",
          key: "mx-zone-apex",
          label: "MX record",
          mark: "warn",
          name: "example.com",
          type: "MX",
          value: "10 feedback-smtp.eu-west-1.amazonses.com",
        },
        {
          found: "No MX record here, so bounces sent to it are lost.",
          group: "spf",
          key: "mx-sub",
          label: "MX record",
          mark: "warn",
          name: "bounce.news.example.com",
          type: "MX",
          value: "10 feedback-smtp.eu-west-1.amazonses.com",
        },
      ],
      "example.com"
    );

    expect(mixedMxZone).toContain(
      "bounce.news.example.com. 300 IN MX 10 feedback-smtp.eu-west-1.amazonses.com."
    );
    expect(mixedMxZone).not.toMatch(/^news\.example\.com\.\s/mu);
    expect(mixedMxZone).not.toMatch(/^example\.com\.\s/mu);
  });

  it("checks whether a tracking domain sits strictly under the zone apex", () => {
    expect([
      isTrackingDomainInZone("track.example.com", "example.com", "example.com"),
      isTrackingDomainInZone(
        "track.example.com",
        "news.example.com",
        "example.com"
      ),
      isTrackingDomainInZone("example.com", "example.com", "example.com"),
      isTrackingDomainInZone(
        "track.other.example",
        "example.com",
        "example.com"
      ),
    ]).toStrictEqual([true, true, false, false]);
  });

  it("includes a pending tracking domain CNAME only when it sits under the same zone apex", () => {
    const sameZone = buildBindZoneFile("news.example.com", [], "example.com", {
      name: "track.example.com",
      target: "links.hosted.example",
    });

    expect(sameZone).toBe(
      [
        "; Mailquilt DNS records for news.example.com",
        "$ORIGIN news.example.com.",
        "$TTL 300",
        "",
        "track.example.com. 300 IN CNAME links.hosted.example.",
        "",
      ].join("\n")
    );

    const otherZone = buildBindZoneFile("example.com", [], "example.com", {
      name: "track.other.example",
      target: "links.hosted.example",
    });

    expect(otherZone).toBeNull();
  });

  it("omits out-of-zone SES returnPath SPF and MX records from BIND export while keeping in-zone records", () => {
    const externalReturnPath = decodeDomain({
      ...ACME_DOMAIN_HELD,
      check: {
        ...ACME_DOMAIN_HELD.check,
        dmarc: {
          ...ACME_DOMAIN_HELD.check.dmarc,
          name: "_dmarc.news.example.com",
          problem: "missing",
          record: null,
          status: "fail",
        },
        spf: {
          ...ACME_DOMAIN_HELD.check.spf,
          name: "bounce.other.example",
          problem: "missing",
          record: null,
          status: "warn",
        },
      },
      domain: "news.example.com",
      returnPath: "bounce.other.example",
    });

    const sesSubdomain = {
      ...SES_CONNECTION,
      from: { email: "news@news.example.com", name: null },
    };

    const records = recordsOf(externalReturnPath, [sesSubdomain], "none");

    const zone = buildBindZoneFile(
      externalReturnPath.domain,
      records,
      "example.com"
    );

    expect(zone).not.toBeNull();
    expect(zone).toContain("_dmarc.news.example.com.");
    expect(zone).not.toContain("bounce.other.example.");
  });
});
