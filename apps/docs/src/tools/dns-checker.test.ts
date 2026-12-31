import { describe, expect, it, vi } from "vitest";

import {
  COMMON_DKIM_SELECTORS,
  buildDnsDeliverabilityReport,
  buildFailingDnsSample,
  buildHealthyDnsSample,
  dmarcNamesFor,
  evaluateBimi,
  evaluateDkim,
  evaluateDmarc,
  evaluateMx,
  evaluateSpf,
  inspectDomainDns,
  normalizeDomainInput,
  normalizeSelectorInput,
  parseTxtData,
} from "./dns-checker.ts";

interface DohMockBody {
  readonly Answer: readonly {
    readonly data: string;
    readonly name: string;
    readonly type: number;
  }[];
  readonly Status: number;
}

const makeJsonResponse = (body: DohMockBody, status = 200) =>
  Response.json(body, {
    headers: { "Content-Type": "application/dns-json" },
    status,
  });

// oxlint-disable-next-line landmines-testing/no-test-doubles -- apps/docs has no msw dependency and inspectDomainDns accepts an injectable fetchImpl to test Google DoH fallback offline.
const fallbackFetch: typeof globalThis.fetch = (input) => {
  const url = String(input);

  if (url.startsWith("https://cloudflare-dns.com/")) {
    return Promise.resolve(new Response("upstream error", { status: 503 }));
  }

  return Promise.resolve(
    makeJsonResponse({
      Answer: [{ data: '"v=spf1 ~all"', name: "fallback.example", type: 16 }],
      Status: 0,
    })
  );
};

// oxlint-disable-next-line landmines-testing/no-test-doubles -- apps/docs has no msw dependency and inspectDomainDns accepts an injectable fetchImpl to test NXDOMAIN handling offline.
const nxFetch: typeof globalThis.fetch = () =>
  Promise.resolve(makeJsonResponse({ Answer: [], Status: 3 }));

const EMPTY_STRINGS: readonly string[] = [];

const makeAbortablePendingResponse = (signal: AbortSignal | undefined) => {
  const { promise, reject } = Promise.withResolvers<Response>();

  signal?.addEventListener(
    "abort",
    () => {
      reject(new Error("aborted"));
    },
    { once: true }
  );

  return promise;
};

// oxlint-disable-next-line landmines-testing/no-test-doubles -- apps/docs has no msw dependency; injectable fetchImpl tests subdomain DMARC tree walk offline.
const subdomainFetch: typeof globalThis.fetch = (input) => {
  const parsed = new URL(String(input));
  const qname = parsed.searchParams.get("name") ?? "";
  const recordType = parsed.searchParams.get("type") ?? "";

  if (qname === "news.example.com" && recordType === "TXT") {
    return Promise.resolve(
      makeJsonResponse({
        Answer: [
          {
            data: '"v=spf1 include:amazonses.com ~all"',
            name: qname,
            type: 16,
          },
        ],
        Status: 0,
      })
    );
  }

  if (qname === "news.example.com" && recordType === "MX") {
    return Promise.resolve(
      makeJsonResponse({
        Answer: [{ data: "10 mail.example.com.", name: qname, type: 15 }],
        Status: 0,
      })
    );
  }

  if (qname === "_dmarc.example.com" && recordType === "TXT") {
    return Promise.resolve(
      makeJsonResponse({
        Answer: [
          {
            data: '"v=DMARC1; p=none; sp=reject; pct=100; rua=mailto:dmarc@example.com"',
            name: qname,
            type: 16,
          },
        ],
        Status: 0,
      })
    );
  }

  if (qname === "s1._domainkey.news.example.com" && recordType === "TXT") {
    return Promise.resolve(
      makeJsonResponse({
        Answer: [
          {
            data: '"v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0"',
            name: qname,
            type: 16,
          },
        ],
        Status: 0,
      })
    );
  }

  return Promise.resolve(makeJsonResponse({ Answer: [], Status: 3 }));
};

// oxlint-disable-next-line landmines-testing/no-test-doubles -- apps/docs has no msw dependency; injectable fetchImpl tests SERVFAIL fallback offline.
const servfailFetch: typeof globalThis.fetch = (input) => {
  const url = String(input);

  if (url.startsWith("https://cloudflare-dns.com/")) {
    return Promise.resolve(makeJsonResponse({ Answer: [], Status: 2 }));
  }

  return Promise.resolve(
    makeJsonResponse({
      Answer: [{ data: '"v=spf1 ~all"', name: "servfail.example", type: 16 }],
      Status: 0,
    })
  );
};

// oxlint-disable-next-line landmines-testing/no-test-doubles -- apps/docs has no msw dependency; injectable fetchImpl tests per-request timeout fallback offline.
const hangingCfFetch: typeof globalThis.fetch = (input, init) => {
  const url = String(input);

  if (url.startsWith("https://cloudflare-dns.com/")) {
    return makeAbortablePendingResponse(init?.signal ?? undefined);
  }

  return Promise.resolve(
    makeJsonResponse({
      Answer: [{ data: '"v=spf1 ~all"', name: "timeout.example", type: 16 }],
      Status: 0,
    })
  );
};

// oxlint-disable-next-line landmines-testing/no-test-doubles -- apps/docs has no msw dependency; injectable fetchImpl tests wildcard TXT filtering offline.
const wildcardFetch: typeof globalThis.fetch = (input) => {
  const parsed = new URL(String(input));
  const qname = parsed.searchParams.get("name") ?? "";
  const recordType = parsed.searchParams.get("type") ?? "";

  if (qname === "wild.example" && recordType === "TXT") {
    return Promise.resolve(
      makeJsonResponse({
        Answer: [
          { data: '"v=spf1 ~all"', name: qname, type: 16 },
          { data: '"app=site-verification-token"', name: qname, type: 16 },
        ],
        Status: 0,
      })
    );
  }

  if (qname === "_dmarc.wild.example" && recordType === "TXT") {
    return Promise.resolve(
      makeJsonResponse({
        Answer: [{ data: '"v=DMARC1; p=reject"', name: qname, type: 16 }],
        Status: 0,
      })
    );
  }

  if (qname === "wild.example" && recordType === "MX") {
    return Promise.resolve(
      makeJsonResponse({
        Answer: [{ data: "10 mail.wild.example.", name: qname, type: 15 }],
        Status: 0,
      })
    );
  }

  return Promise.resolve(
    makeJsonResponse({
      Answer: [{ data: '"app=wildcard-verification"', name: qname, type: 16 }],
      Status: 0,
    })
  );
};

describe("DNS deliverability checker", () => {
  it("normalizes valid domains and rejects malformed hostnames", () => {
    expect([
      normalizeDomainInput("  FernHillCoffee.COM. "),
      normalizeDomainInput("sub.news.example.co.uk"),
      normalizeDomainInput("https://fernhillcoffee.com/news"),
      normalizeDomainInput("not a domain!!"),
      normalizeDomainInput("localhost"),
      normalizeDomainInput("example.com:8080"),
      normalizeDomainInput("-bad.example.com"),
      normalizeDomainInput(""),
    ]).toStrictEqual([
      { domain: "fernhillcoffee.com", ok: true },
      { domain: "sub.news.example.co.uk", ok: true },
      {
        error:
          "Enter only the hostname such as fernhillcoffee.com (omit https:// and any path).",
        ok: false,
      },
      {
        error:
          "Enter a valid domain hostname such as fernhillcoffee.com (no spaces, protocol, port, or path).",
        ok: false,
      },
      {
        error:
          "Enter a full domain with a top-level label, such as fernhillcoffee.com.",
        ok: false,
      },
      {
        error:
          "Enter a valid domain hostname such as fernhillcoffee.com (no spaces, protocol, port, or path).",
        ok: false,
      },
      {
        error:
          "Enter a valid domain hostname such as fernhillcoffee.com (letters, numbers, and internal hyphens only).",
        ok: false,
      },
      {
        error: "Enter a sending domain such as fernhillcoffee.com.",
        ok: false,
      },
    ]);
  });

  it("validates optional DKIM selectors", () => {
    expect([
      normalizeSelectorInput("   "),
      normalizeSelectorInput(" S1 "),
      normalizeSelectorInput("mail_2026-a.sub"),
      normalizeSelectorInput("bad selector!"),
      normalizeSelectorInput(".leading"),
    ]).toStrictEqual([
      { ok: true, selector: null },
      { ok: true, selector: "s1" },
      { ok: true, selector: "mail_2026-a.sub" },
      {
        error:
          "DKIM selector labels may contain only letters, numbers, hyphens, and underscores.",
        ok: false,
      },
      {
        error:
          "Enter a valid DKIM selector such as s1, google, or selector1._domainkey prefix.",
        ok: false,
      },
    ]);
  });

  it("joins adjacent quoted TXT chunks and unescapes quotes", () => {
    expect([
      parseTxtData('"v=DKIM1; k=rsa; " "p=ABC\\"123"'),
      parseTxtData("v=spf1 include:amazonses.com ~all"),
    ]).toStrictEqual([
      'v=DKIM1; k=rsa; p=ABC"123',
      "v=spf1 include:amazonses.com ~all",
    ]);
  });

  it("evaluates SPF missing, duplicate, lookup ceiling, and qualifiers", () => {
    const missing = evaluateSpf([], 0);

    const duplicate = evaluateSpf(
      ["v=spf1 include:a.example ~all", "v=spf1 include:b.example ~all"],
      2
    );

    const overLimit = evaluateSpf(["v=spf1 include:a.example ~all"], 12);
    const plusAll = evaluateSpf(["v=spf1 +all"], 0);
    const questionAll = evaluateSpf(["v=spf1 ?all"], 0);
    const softFail = evaluateSpf(["v=spf1 include:amazonses.com ~all"], 3);
    const hardFail = evaluateSpf(["v=spf1 include:amazonses.com -all"], 2);

    expect({
      duplicateStatus: duplicate.status,
      hardFailDetailContains: hardFail.detail.includes(
        "hardfail qualifier (-all)"
      ),
      hardFailStatus: hardFail.status,
      missingStatus: missing.status,
      overLimitStatus: overLimit.status,
      plusAllStatus: plusAll.status,
      questionAllStatus: questionAll.status,
      softFailDetailContains: softFail.detail.includes(
        "softfail qualifier (~all)"
      ),
      softFailStatus: softFail.status,
    }).toStrictEqual({
      duplicateStatus: "fail",
      hardFailDetailContains: true,
      hardFailStatus: "pass",
      missingStatus: "fail",
      overLimitStatus: "fail",
      plusAllStatus: "fail",
      questionAllStatus: "warn",
      softFailDetailContains: true,
      softFailStatus: "pass",
    });
  });

  it("evaluates DMARC policies and extracts policy metadata", () => {
    const missing = evaluateDmarc("example.com", []);

    const duplicate = evaluateDmarc("example.com", [
      "v=DMARC1; p=none",
      "v=DMARC1; p=reject",
    ]);

    const none = evaluateDmarc("example.com", [
      "v=DMARC1; p=none; rua=mailto:dmarc@example.com",
    ]);

    const quarantine = evaluateDmarc("example.com", [
      "v=DMARC1; p=quarantine; pct=50; rua=mailto:dmarc@example.com",
    ]);

    const reject = evaluateDmarc("example.com", ["v=DMARC1; p=reject"]);

    expect({
      duplicateStatus: duplicate.check.status,
      missingStatus: missing.check.status,
      nonePolicy: none.policy,
      noneStatus: none.check.status,
      quarantinePct: quarantine.pct,
      quarantinePolicy: quarantine.policy,
      quarantineRua: quarantine.rua,
      rejectPolicy: reject.policy,
      rejectStatus: reject.check.status,
    }).toStrictEqual({
      duplicateStatus: "fail",
      missingStatus: "fail",
      nonePolicy: "none",
      noneStatus: "pass",
      quarantinePct: "50",
      quarantinePolicy: "quarantine",
      quarantineRua: "mailto:dmarc@example.com",
      rejectPolicy: "reject",
      rejectStatus: "pass",
    });
  });

  it("evaluates DKIM auto-detect, CNAME route, revoked key, and custom selector miss", () => {
    const autoHit = evaluateDkim(
      [
        {
          record: "v=DKIM1; k=rsa; p=MIIBIjAN",
          selector: "s1",
          viaCname: true,
        },
      ],
      null
    );

    const revoked = evaluateDkim(
      [
        {
          record: "v=DKIM1; k=rsa; p=",
          selector: "s1",
          viaCname: false,
        },
      ],
      "s1"
    );

    const autoMiss = evaluateDkim([], null);
    const customMiss = evaluateDkim([], "ses-custom");

    expect({
      autoHitCnameNote: autoHit.check.detail.includes("CNAME to TXT active"),
      autoHitStatus: autoHit.check.status,
      autoMissBadge: autoMiss.check.badge,
      autoMissStatus: autoMiss.check.status,
      customMissStatus: customMiss.check.status,
      revokedBadge: revoked.check.badge,
      revokedStatus: revoked.check.status,
    }).toStrictEqual({
      autoHitCnameNote: true,
      autoHitStatus: "pass",
      autoMissBadge: "NOT FOUND",
      autoMissStatus: "warn",
      customMissStatus: "fail",
      revokedBadge: "REVOKED",
      revokedStatus: "fail",
    });
  });

  it("sorts MX hosts ascending on separate lines and warns on Null MX", () => {
    const multi = evaluateMx([
      { exchange: "alt2.example.com.", priority: 30 },
      { exchange: "primary.example.com.", priority: 10 },
    ]);

    const nullMx = evaluateMx([{ exchange: ".", priority: 0 }]);

    expect({
      multiCount: multi.count,
      multiRaw: multi.check.raw,
      multiStatus: multi.check.status,
      nullMxBadge: nullMx.check.badge,
      nullMxStatus: nullMx.check.status,
    }).toStrictEqual({
      multiCount: 2,
      multiRaw: "10 primary.example.com\n30 alt2.example.com",
      multiStatus: "pass",
      nullMxBadge: "NULL MX",
      nullMxStatus: "warn",
    });
  });

  it("treats missing BIMI as optional and warns if BIMI exists with DMARC p=none", () => {
    const missing = evaluateBimi([], "quarantine");

    const valid = evaluateBimi(
      ["v=BIMI1; l=https://example.com/logo.svg;"],
      "reject"
    );

    const weakDmarc = evaluateBimi(
      ["v=BIMI1; l=https://example.com/logo.svg;"],
      "none"
    );

    expect({
      missingStatus: missing.status,
      validStatus: valid.status,
      weakDmarcStatus: weakDmarc.status,
    }).toStrictEqual({
      missingStatus: "muted",
      validStatus: "pass",
      weakDmarcStatus: "warn",
    });
  });

  it("builds healthy and failing mockup samples accurately", () => {
    const healthy = buildHealthyDnsSample();
    const failing = buildFailingDnsSample();

    expect({
      failingDomain: failing.report.domain,
      failingFixes: failing.report.fixCards.length,
      failingLookupCount: failing.report.lookupCount,
      failingVerdict: failing.report.verdictLabel,
      healthyDomain: healthy.report.domain,
      healthyLookupCount: healthy.report.lookupCount,
      healthySelector: healthy.selector,
      healthyVerdict: healthy.report.verdictLabel,
      selectorCount: COMMON_DKIM_SELECTORS.length,
    }).toStrictEqual({
      failingDomain: "northstarpress.example",
      failingFixes: 3,
      failingLookupCount: 12,
      failingVerdict: "FIX REQUIRED",
      healthyDomain: "fernhillcoffee.com",
      healthyLookupCount: 3,
      healthySelector: "s1",
      healthyVerdict: "BULK READY",
      selectorCount: 10,
    });
  });

  it("builds a complete report with p=none guidance and blocked verdict when SPF exceeds 10 lookups", () => {
    const report = buildDnsDeliverabilityReport({
      bimiTxtRecords: [],
      customSelector: null,
      dkimMatches: [],
      dmarcTxtRecords: ["v=DMARC1; p=none; rua=mailto:dmarc@example.com"],
      domain: "example.com",
      elapsedMs: 42.4,
      mxRecords: [{ exchange: "mail.example.com", priority: 10 }],
      resolver: "Cloudflare 1.1.1.1 DoH",
      spfLookupCount: 11,
      spfTxtRecords: ["v=spf1 include:a.example ~all"],
    });

    expect({
      elapsedMs: report.elapsedMs,
      hasSpfFix: report.fixCards.some((card) =>
        card.title.includes("Trim SPF")
      ),
      rightHeading: report.rightHeading,
      verdict: report.verdict,
      verdictLabel: report.verdictLabel,
    }).toStrictEqual({
      elapsedMs: 42,
      hasSpfFix: true,
      rightHeading: "ACTIONABLE FIXES",
      verdict: "blocked",
      verdictLabel: "FIX REQUIRED",
    });
  });

  it("queries Cloudflare DoH, guards recursive SPF cycles, and falls back to Google DoH", async () => {
    let clock = 100;
    const calledUrls: string[] = [];

    // oxlint-disable-next-line landmines-testing/no-test-doubles -- apps/docs has no msw dependency and inspectDomainDns accepts an injectable fetchImpl for deterministic offline DoH tests.
    const mockFetch: typeof globalThis.fetch = (input) => {
      const url = String(input);

      calledUrls.push(url);
      const parsed = new URL(url);
      const qname = parsed.searchParams.get("name") ?? "";
      const recordType = parsed.searchParams.get("type") ?? "";

      if (qname === "cycle.example" && recordType === "TXT") {
        return Promise.resolve(
          makeJsonResponse({
            Answer: [
              {
                data: '"v=spf1 include:spf-a.example ~all"',
                name: qname,
                type: 16,
              },
            ],
            Status: 0,
          })
        );
      }

      if (qname === "spf-a.example" && recordType === "TXT") {
        return Promise.resolve(
          makeJsonResponse({
            Answer: [
              {
                data: '"v=spf1 include:cycle.example include:spf-b.example ~all"',
                name: qname,
                type: 16,
              },
            ],
            Status: 0,
          })
        );
      }

      if (qname === "spf-b.example" && recordType === "TXT") {
        return Promise.resolve(
          makeJsonResponse({
            Answer: [
              { data: '"v=spf1 ip4:192.0.2.0/24 ~all"', name: qname, type: 16 },
            ],
            Status: 0,
          })
        );
      }

      if (qname === "cycle.example" && recordType === "MX") {
        return Promise.resolve(
          makeJsonResponse({
            Answer: [{ data: "10 mail.cycle.example.", name: qname, type: 15 }],
            Status: 0,
          })
        );
      }

      if (qname === "_dmarc.cycle.example" && recordType === "TXT") {
        return Promise.resolve(
          makeJsonResponse({
            Answer: [
              {
                data: '"v=DMARC1; p=quarantine; pct=100; rua=mailto:dmarc@cycle.example"',
                name: qname,
                type: 16,
              },
            ],
            Status: 0,
          })
        );
      }

      if (qname === "s1._domainkey.cycle.example" && recordType === "TXT") {
        return Promise.resolve(
          makeJsonResponse({
            Answer: [
              { data: "s1.dkim.provider.example.", name: qname, type: 5 },
              {
                data: '"v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0"',
                name: "s1.dkim.provider.example.",
                type: 16,
              },
            ],
            Status: 0,
          })
        );
      }

      return Promise.resolve(makeJsonResponse({ Answer: [], Status: 3 }));
    };

    const cfResult = await inspectDomainDns("cycle.example", "s1", {
      fetchImpl: mockFetch,
      nowImpl: () => {
        clock += 25;

        return clock;
      },
    });

    const googleResult = await inspectDomainDns("fallback.example", "s1", {
      fetchImpl: fallbackFetch,
      nowImpl: () => 50,
    });

    const nxResult = await inspectDomainDns("missing.invalid", null, {
      fetchImpl: nxFetch,
      nowImpl: () => 10,
    });

    expect({
      cfLookupCount: cfResult.ok ? cfResult.report.lookupCount : -1,
      cfResolver: cfResult.ok ? cfResult.report.resolver : "",
      cfVerdict: cfResult.ok ? cfResult.report.verdict : "",
      googleResolver: googleResult.ok ? googleResult.report.resolver : "",
      nxKind: nxResult.ok ? "" : nxResult.kind,
      nxMessageHasResolver: nxResult.ok
        ? false
        : nxResult.message.includes("via Cloudflare 1.1.1.1 DoH"),
      usedCloudflareFirst: calledUrls[0]?.startsWith(
        "https://cloudflare-dns.com/"
      ),
    }).toStrictEqual({
      cfLookupCount: 3,
      cfResolver: "Cloudflare 1.1.1.1 DoH",
      cfVerdict: "ready",
      googleResolver: "Google 8.8.8.8 DoH",
      nxKind: "nxdomain",
      nxMessageHasResolver: true,
      usedCloudflareFirst: true,
    });
  });

  it("walks parent DMARC records for sending subdomains, honors sp=, and flags pct=0", async () => {
    const names = dmarcNamesFor("news.example.com");

    const subResult = await inspectDomainDns("news.example.com", "s1", {
      fetchImpl: subdomainFetch,
      nowImpl: () => 25,
    });

    const zeroPct = evaluateDmarc("example.com", [
      "v=DMARC1; p=reject; pct=0; rua=mailto:dmarc@example.com",
    ]);

    const dmarcCheck = subResult.ok
      ? subResult.report.checks.find((item) => item.id === "dmarc")
      : undefined;

    expect({
      dmarcPolicy: subResult.ok ? subResult.report.dmarcPolicy : null,
      dmarcStatus: dmarcCheck?.status,
      dmarcSubtitle: dmarcCheck?.subtitle,
      names,
      verdict: subResult.ok ? subResult.report.verdict : null,
      zeroPctBadge: zeroPct.check.badge,
      zeroPctStatus: zeroPct.check.status,
    }).toStrictEqual({
      dmarcPolicy: "reject",
      dmarcStatus: "pass",
      dmarcSubtitle: "_dmarc.example.com (inherited)",
      names: ["_dmarc.news.example.com", "_dmarc.example.com"],
      verdict: "ready",
      zeroPctBadge: "PCT=0",
      zeroPctStatus: "warn",
    });
  });

  it("matches SPF remediation cards to each failure reason and populates fix cards on NEEDS CHECK warnings", () => {
    const baseInput = {
      bimiTxtRecords: EMPTY_STRINGS,
      customSelector: "s1",
      dkimMatches: [
        {
          record: "v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0",
          selector: "s1",
          viaCname: false,
        },
      ],
      dmarcTxtRecords: ["v=DMARC1; p=reject; rua=mailto:dmarc@example.com"],
      domain: "example.com",
      elapsedMs: 30,
      mxRecords: [{ exchange: "mail.example.com", priority: 10 }],
      resolver: "Cloudflare 1.1.1.1 DoH" as const,
      spfLookupCount: 1,
      spfTxtRecords: ["v=spf1 include:amazonses.com ~all"],
    };

    const missingSpf = buildDnsDeliverabilityReport({
      ...baseInput,
      spfLookupCount: 0,
      spfTxtRecords: [],
    });

    const duplicateSpf = buildDnsDeliverabilityReport({
      ...baseInput,
      spfTxtRecords: [
        "v=spf1 include:a.example ~all",
        "v=spf1 include:b.example ~all",
      ],
    });

    const plusAllSpf = buildDnsDeliverabilityReport({
      ...baseInput,
      spfLookupCount: 0,
      spfTxtRecords: ["v=spf1 +all"],
    });

    const nullMxWarn = buildDnsDeliverabilityReport({
      ...baseInput,
      mxRecords: [{ exchange: ".", priority: 0 }],
    });

    const questionAllWarn = buildDnsDeliverabilityReport({
      ...baseInput,
      spfTxtRecords: ["v=spf1 include:amazonses.com ?all"],
    });

    const bimiWarn = buildDnsDeliverabilityReport({
      ...baseInput,
      bimiTxtRecords: ["v=BIMI1; l=http://insecure.example/logo.svg;"],
    });

    expect({
      bimiWarnTitle: bimiWarn.fixCards[0]?.title,
      bimiWarnVerdict: bimiWarn.verdict,
      duplicateTitle: duplicateSpf.fixCards[0]?.title,
      missingTitle: missingSpf.fixCards[0]?.title,
      nullMxTitle: nullMxWarn.fixCards[0]?.title,
      nullMxVerdict: nullMxWarn.verdict,
      plusAllTitle: plusAllSpf.fixCards[0]?.title,
      questionAllTitle: questionAllWarn.fixCards[0]?.title,
      questionAllVerdict: questionAllWarn.verdict,
    }).toStrictEqual({
      bimiWarnTitle: "1. Fix BIMI logo URL",
      bimiWarnVerdict: "attention",
      duplicateTitle: "1. Merge duplicate SPF records into one",
      missingTitle: "1. Publish an SPF record",
      nullMxTitle: "1. Confirm Reply-To for Null MX domain",
      nullMxVerdict: "attention",
      plusAllTitle: "1. Replace +all with ~all or -all",
      questionAllTitle: "1. Tighten SPF from ?all to ~all or -all",
      questionAllVerdict: "attention",
    });
  });

  it("falls back to Google DoH on SERVFAIL and timeout, and honors AbortSignal cancellation", async () => {
    const servfailResult = await inspectDomainDns("servfail.example", "s1", {
      fetchImpl: servfailFetch,
      nowImpl: () => 20,
    });

    vi.useFakeTimers();

    try {
      const timeoutPromise = inspectDomainDns("timeout.example", "s1", {
        fetchImpl: hangingCfFetch,
        nowImpl: () => 30,
        timeoutMs: 500,
      });

      await vi.advanceTimersByTimeAsync(600);
      const timeoutResult = await timeoutPromise;

      const controller = new AbortController();
      let googleCalled = false;

      // oxlint-disable-next-line landmines-testing/no-test-doubles -- apps/docs has no msw dependency; injectable fetchImpl tests caller AbortSignal cancellation offline.
      const abortFetch: typeof globalThis.fetch = (input, init) => {
        if (String(input).startsWith("https://dns.google/")) {
          googleCalled = true;
        }

        return makeAbortablePendingResponse(init?.signal ?? undefined);
      };

      const abortPromise = inspectDomainDns("cancel.example", "s1", {
        fetchImpl: abortFetch,
        signal: controller.signal,
        timeoutMs: 5000,
      });

      controller.abort();
      const abortResult = await abortPromise;

      expect({
        abortKind: abortResult.ok ? "" : abortResult.kind,
        googleCalledOnAbort: googleCalled,
        servfailResolver: servfailResult.ok
          ? servfailResult.report.resolver
          : "",
        timeoutResolver: timeoutResult.ok ? timeoutResult.report.resolver : "",
      }).toStrictEqual({
        abortKind: "aborted",
        googleCalledOnAbort: false,
        servfailResolver: "Google 8.8.8.8 DoH",
        timeoutResolver: "Google 8.8.8.8 DoH",
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores wildcard non-DKIM TXT records during auto-detect and rejects invalid base64 keys", async () => {
    const wildResult = await inspectDomainDns("wild.example", null, {
      fetchImpl: wildcardFetch,
      nowImpl: () => 15,
    });

    const badBase64 = evaluateDkim(
      [
        {
          record: "v=DKIM1; k=rsa; p=not!valid@base64",
          selector: "s1",
          viaCname: false,
        },
      ],
      "s1"
    );

    const dkimCheck = wildResult.ok
      ? wildResult.report.checks.find((item) => item.id === "dkim")
      : undefined;

    expect({
      badBase64Badge: badBase64.check.badge,
      badBase64Status: badBase64.check.status,
      wildDkimBadge: dkimCheck?.badge,
      wildDkimStatus: dkimCheck?.status,
    }).toStrictEqual({
      badBase64Badge: "INVALID",
      badBase64Status: "fail",
      wildDkimBadge: "NOT FOUND",
      wildDkimStatus: "warn",
    });
  });
});
