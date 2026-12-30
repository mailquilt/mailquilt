import { describe, expect, it } from "vitest";

import {
  buildIspAnomalies,
  summarizeOrganizationDns,
  summarizeOrganizationProvider,
} from "./organizations-health.ts";

describe("organizations-health aggregation helpers", () => {
  it("summarizes DNS/DMARC states with failing > warning > passing priority", () => {
    expect(summarizeOrganizationDns([])).toStrictEqual({
      dmarcFailingDomains: 0,
      failingDomains: 0,
      primaryIssueDomain: null,
      primaryIssueKind: null,
      status: "unconfigured",
      totalDomains: 0,
      warningDomains: 0,
    });

    const readyCheck = {
      checkedAt: "2026-12-20T00:00:00.000Z",
      dkim: [
        {
          name: "mq._domainkey.ok.example",
          problem: null,
          selector: "mq",
          status: "pass",
        },
      ],
      dmarc: {
        name: "_dmarc.ok.example",
        policy: "quarantine",
        problem: null,
        record: "v=DMARC1; p=quarantine",
        status: "pass",
      },
      dnsHost: "cloudflare",
      dnsZoneApex: "ok.example",
      returnPath: {
        aligned: true,
        hasMx: true,
        name: "bounce.ok.example",
        status: "pass",
      },
      spf: {
        name: "ok.example",
        problem: null,
        record: "v=spf1 include:amazonses.com ~all",
        status: "pass",
      },
      status: "ready",
    };

    const dmarcMissingCheck = {
      ...readyCheck,
      dmarc: {
        name: "_dmarc.fail.example",
        policy: null,
        problem: "missing",
        record: null,
        status: "fail",
      },
      status: "blocked",
    };

    expect(
      summarizeOrganizationDns([
        { domain: "ok.example", lastCheck: readyCheck },
        { domain: "unchecked.example", lastCheck: null },
        { domain: "fail.example", lastCheck: dmarcMissingCheck },
      ])
    ).toStrictEqual({
      dmarcFailingDomains: 1,
      failingDomains: 1,
      primaryIssueDomain: "fail.example",
      primaryIssueKind: "dmarc-missing",
      status: "failing",
      totalDomains: 3,
      warningDomains: 1,
    });
  });

  it("picks worst-case SES tenant and enforcement states across connections", () => {
    expect(summarizeOrganizationProvider([])).toStrictEqual({
      primaryProvider: null,
      sesEnforcementStatus: null,
      sesTenantStatus: null,
    });

    expect(
      summarizeOrganizationProvider([
        {
          defaultForCampaigns: true,
          defaultForTransactional: false,
          provider: "postmark",
          sesEnforcementStatus: null,
          sesTenantStatus: null,
        },
        {
          defaultForCampaigns: false,
          defaultForTransactional: true,
          provider: "ses",
          sesEnforcementStatus: "HEALTHY",
          sesTenantStatus: "DISABLED",
        },
      ])
    ).toStrictEqual({
      primaryProvider: "ses",
      sesEnforcementStatus: "HEALTHY",
      sesTenantStatus: "DISABLED",
    });

    expect(
      summarizeOrganizationProvider([
        {
          defaultForCampaigns: true,
          defaultForTransactional: true,
          provider: "ses",
          sesEnforcementStatus: "HEALTHY",
          sesTenantStatus: "ENABLED",
        },
        {
          defaultForCampaigns: false,
          defaultForTransactional: false,
          provider: "ses",
          sesEnforcementStatus: "HEALTHY",
          sesTenantStatus: "REINSTATED",
        },
      ])
    ).toStrictEqual({
      primaryProvider: "ses",
      sesEnforcementStatus: "HEALTHY",
      sesTenantStatus: "REINSTATED",
    });
  });

  it("filters rolling 30d ISP aggregates to providers crossing bounce or complaint spikes", () => {
    const anomalies = buildIspAnomalies([
      {
        bounced: 1,
        complained: 0,
        hard_bounced: 1,
        mailbox_provider: "gmail",
        sent: 1000,
        sync_bounced: 0,
      },
      {
        bounced: 64,
        complained: 0,
        hard_bounced: 64,
        mailbox_provider: "outlook",
        sent: 1000,
        sync_bounced: 0,
      },
      {
        bounced: 71,
        complained: 2,
        hard_bounced: 71,
        mailbox_provider: "yahoo",
        sent: 1000,
        sync_bounced: 0,
      },
      {
        bounced: 2,
        complained: 0,
        hard_bounced: 2,
        mailbox_provider: "apple",
        sent: 10,
        sync_bounced: 0,
      },
    ]);

    expect(anomalies).toStrictEqual([
      {
        bounceDenominator: 1000,
        complained: 2,
        complaintSpike: true,
        hardBounced: 71,
        hardBounceSpike: true,
        provider: "yahoo",
        sent: 1000,
      },
      {
        bounceDenominator: 1000,
        complained: 0,
        complaintSpike: false,
        hardBounced: 64,
        hardBounceSpike: true,
        provider: "outlook",
        sent: 1000,
      },
    ]);
  });
});
