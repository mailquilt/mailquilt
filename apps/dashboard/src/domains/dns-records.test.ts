import { ProviderConnectionSchema, SendingDomain } from "@repo/domain";
import { DateTime, Schema } from "effect";
import { describe, expect, it } from "vitest";

import { makeSesConnection } from "../providers/test-providers.ts";
import {
  blockedBy,
  checkedWhen,
  domainLiveCheckAdvisory,
  domainOf,
  recordsOf,
  sendingDomainPreflight,
  sesConnectionFor,
  summaryOf,
  warningsIn,
} from "./dns-records.ts";
import { ACME_DOMAIN, ACME_DOMAIN_HELD } from "./test-domains.ts";

const decodeDomain = Schema.decodeUnknownSync(
  Schema.toCodecJson(SendingDomain)
);

const decodeConnection = Schema.decodeUnknownSync(
  Schema.toCodecJson(ProviderConnectionSchema)
);

const READY_DOMAIN = decodeDomain(ACME_DOMAIN);
const BLOCKED_DOMAIN = decodeDomain(ACME_DOMAIN_HELD);
const UNCHECKED_DOMAIN = decodeDomain({ ...ACME_DOMAIN, check: null });

const SES_CONNECTION = decodeConnection(
  makeSesConnection({
    from: { email: "news@acme.example", name: null },
    ses: { region: "eu-west-1" },
  })
);

const dmarcOf = (domain: SendingDomain, policy?: "none" | "quarantine") =>
  recordsOf(domain, [], policy).find((row) => row.key === "dmarc");

describe("dns-records", () => {
  it("resolves sendingDomainPreflight across invalid, missing, ready, warning, blocked, and unchecked domains", () => {
    const warningDomain = decodeDomain({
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
        status: "warning",
      },
      domain: "warn.example",
      id: "sdm_01h455vb4pex5vsknk084sn02r",
    });

    const uncheckedDomain = decodeDomain({
      ...ACME_DOMAIN,
      check: null,
      domain: "unchecked.example",
      id: "sdm_01h455vb4pex5vsknk084sn02s",
    });

    const blockedDomain = decodeDomain({
      ...ACME_DOMAIN_HELD,
      domain: "blocked.example",
      id: "sdm_01h455vb4pex5vsknk084sn02t",
    });

    const domains = [
      READY_DOMAIN,
      warningDomain,
      uncheckedDomain,
      blockedDomain,
    ];

    expect({
      blocked: sendingDomainPreflight("ops@blocked.example", domains),
      blockedCopy: domainLiveCheckAdvisory("acme.example", "blocked"),
      emptyAfterAt: sendingDomainPreflight("ops@", domains),
      missing: sendingDomainPreflight("ops@other.example", domains),
      noAt: sendingDomainPreflight("not-an-email", domains),
      readyUpper: sendingDomainPreflight("News@ACME.EXAMPLE ", domains),
      unchecked: sendingDomainPreflight("ops@unchecked.example", domains),
      uncheckedCopy: domainLiveCheckAdvisory("acme.example", "unchecked"),
      warning: sendingDomainPreflight("ops@warn.example", domains),
    }).toStrictEqual({
      blocked: {
        advisory: "blocked",
        domain: "blocked.example",
        domainId: blockedDomain.id,
        kind: "needs-live-check",
        status: "blocked",
      },
      blockedCopy: expect.stringContaining("failed its last DNS check"),
      emptyAfterAt: { domain: "", kind: "invalid" },
      missing: { domain: "other.example", kind: "missing" },
      noAt: { domain: "", kind: "invalid" },
      readyUpper: {
        domain: "acme.example",
        domainId: READY_DOMAIN.id,
        kind: "ready",
        status: "ready",
      },
      unchecked: {
        advisory: "unchecked",
        domain: "unchecked.example",
        domainId: uncheckedDomain.id,
        kind: "needs-live-check",
        status: "unchecked",
      },
      uncheckedCopy: expect.stringContaining("hasn’t been checked yet"),
      warning: {
        domain: "warn.example",
        domainId: warningDomain.id,
        kind: "ready",
        status: "warning",
      },
    });
  });

  it("formats checkedWhen relative and calendar timestamps", () => {
    const now = DateTime.makeUnsafe("2026-11-27T12:00:00.000Z");

    expect({
      earlierToday: checkedWhen(
        DateTime.makeUnsafe("2026-11-27T10:15:00.000Z"),
        now
      ),
      justNow: checkedWhen(
        DateTime.makeUnsafe("2026-11-27T11:59:30.000Z"),
        now
      ),
      oneMinute: checkedWhen(
        DateTime.makeUnsafe("2026-11-27T11:59:00.000Z"),
        now
      ),
      previousDay: checkedWhen(
        DateTime.makeUnsafe("2026-11-26T10:15:00.000Z"),
        now
      ),
      tenMinutes: checkedWhen(
        DateTime.makeUnsafe("2026-11-27T11:50:00.000Z"),
        now
      ),
    }).toStrictEqual({
      earlierToday: expect.stringMatching(/^at \d{1,2}:\d{2}$/u),
      justNow: "just now",
      oneMinute: "1 minute ago",
      previousDay: expect.stringMatching(/^on /u),
      tenMinutes: "10 minutes ago",
    });
  });

  it("classifies DMARC rows across pending, missing (apex and subdomain), invalid, policy-none, and inherited pass", () => {
    const missingSubdomain = decodeDomain({
      ...ACME_DOMAIN_HELD,
      domain: "mail.acme.example",
    });

    const invalidDmarc = decodeDomain({
      ...ACME_DOMAIN,
      check: {
        ...ACME_DOMAIN.check,
        dmarc: {
          name: "_dmarc.acme.example",
          policy: null,
          problem: "invalid",
          record: "v=DMARC1",
          status: "fail",
        },
        status: "blocked",
      },
    });

    const inheritedWarn = decodeDomain({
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
        status: "warning",
      },
      domain: "mail.acme.example",
    });

    expect({
      inheritedWarn: dmarcOf(inheritedWarn),
      invalid: dmarcOf(invalidDmarc),
      missingApex: dmarcOf(BLOCKED_DOMAIN),
      missingSubdomain: dmarcOf(missingSubdomain),
      pending: dmarcOf(UNCHECKED_DOMAIN, "quarantine"),
      ready: dmarcOf(READY_DOMAIN),
    }).toMatchObject({
      inheritedWarn: {
        existing: true,
        found: expect.stringContaining("on _dmarc.acme.example"),
        mark: "warn",
        name: "_dmarc.acme.example",
      },
      invalid: { existing: true, mark: "fail", wrong: true },
      missingApex: { found: "No DMARC record on acme.example.", mark: "fail" },
      missingSubdomain: {
        found: "No DMARC record on mail.acme.example or the domains above it.",
        mark: "fail",
      },
      pending: { found: "", mark: "pending", value: "v=DMARC1; p=quarantine" },
      ready: {
        existing: true,
        found: "Found: v=DMARC1; p=reject",
        mark: "pass",
      },
    });
  });

  it("classifies SPF, MX, and DKIM rows and produces accurate summaryOf, blockedBy, and warningsIn", () => {
    const multiDkimBlocked = decodeDomain({
      ...ACME_DOMAIN_HELD,
      check: {
        ...ACME_DOMAIN_HELD.check,
        dkim: [
          {
            name: "s1._domainkey.acme.example",
            problem: "revoked",
            selector: "s1",
            status: "fail",
          },
          {
            name: "s2._domainkey.acme.example",
            problem: "invalid",
            selector: "s2",
            status: "fail",
          },
        ],
      },
      dkimSelectors: ["s1", "s2"],
    });

    const multiBlockedRecords = recordsOf(multiDkimBlocked, [SES_CONNECTION]);

    const spfCases = [
      {
        check: {
          ...ACME_DOMAIN.check,
          spf: {
            name: "acme.example",
            problem: "missing",
            record: null,
            status: "warn",
          },
          status: "warning",
        },
        returnPath: null,
      },
      {
        check: {
          ...ACME_DOMAIN.check,
          spf: {
            name: "acme.example",
            problem: "several",
            record: null,
            status: "warn",
          },
          status: "warning",
        },
        returnPath: null,
      },
      {
        check: {
          ...ACME_DOMAIN.check,
          returnPath: {
            aligned: false,
            hasMx: false,
            name: "bounce.acme.example",
            status: "warn",
          },
          spf: {
            name: "bounce.acme.example",
            problem: null,
            record: "v=spf1 include:amazonses.com ~all",
            status: "warn",
          },
          status: "warning",
        },
        returnPath: "bounce.acme.example",
      },
      {
        check: {
          ...ACME_DOMAIN.check,
          returnPath: {
            aligned: false,
            hasMx: true,
            name: "bounce.other.example",
            status: "warn",
          },
          spf: {
            name: "bounce.other.example",
            problem: null,
            record: "v=spf1 include:amazonses.com ~all",
            status: "warn",
          },
          status: "warning",
        },
        returnPath: "bounce.other.example",
      },
    ] as const;

    const spfResults = spfCases.map((testCase) => {
      const domain = decodeDomain({
        ...ACME_DOMAIN,
        check: testCase.check,
        returnPath: testCase.returnPath,
      });

      const records = recordsOf(domain, [SES_CONNECTION]);

      return {
        summary: summaryOf(domain, records),
        warnings: warningsIn(records),
      };
    });

    expect({
      blockedBy: blockedBy(multiBlockedRecords),
      domain: domainOf("News@Acme.Example"),
      multiSummary: summaryOf(multiDkimBlocked, multiBlockedRecords),
      readySummary: summaryOf(READY_DOMAIN, recordsOf(READY_DOMAIN, [])),
      sesFound: sesConnectionFor(READY_DOMAIN, [SES_CONNECTION])?.id,
      spfResults,
      uncheckedSummary: summaryOf(
        UNCHECKED_DOMAIN,
        recordsOf(UNCHECKED_DOMAIN, [])
      ),
    }).toStrictEqual({
      blockedBy: "2 DKIM records and DMARC",
      domain: "acme.example",
      multiSummary: "Fix 2 DKIM records and DMARC",
      readySummary: "Every record passes",
      sesFound: SES_CONNECTION.id,
      spfResults: [
        { summary: "No SPF record found", warnings: 1 },
        { summary: "Multiple SPF records found", warnings: 1 },
        {
          summary:
            "Return path isn’t strictly aligned for DMARC. The return path has no MX record",
          warnings: 2,
        },
        { summary: "Return path isn’t aligned with this domain", warnings: 1 },
      ],
      uncheckedSummary: "Open it to check its DNS records",
    });
  });
});
