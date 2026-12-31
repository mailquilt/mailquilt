import { Organization, SendingDomain, SesConnection } from "@repo/domain";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  ACME,
  organizationsHandler,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { BouncesPage } from "./bounces-page.tsx";
import { ProvidersPage } from "./providers-page.tsx";
import { SesProductionReadinessCard } from "./ses-readiness.tsx";
import {
  buildSesProductionAccessTemplate,
  buildSesReadinessChecks,
  isSesBouncePreflightTimedOut,
  isSesHealthDegraded,
  SES_BOUNCE_PREFLIGHT_TIMEOUT_MS,
  sesHealthSummary,
} from "./ses-sandbox.ts";
import {
  CONNECTIONS_API,
  makeSesConnection,
  ORGANIZATION_API,
} from "./test-providers.ts";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const decodeSes = Schema.decodeUnknownSync(Schema.toCodecJson(SesConnection));

const decodeDomain = Schema.decodeUnknownSync(
  Schema.toCodecJson(SendingDomain)
);

const SENDING_DOMAINS_API = `${ORGANIZATION_API}/sending-domains`;

const SES_ADDRESS_API = `${CONNECTIONS_API}/:providerConnectionId/ses-notifications-url`;

const SES_PREFLIGHT_API = `${CONNECTIONS_API}/:providerConnectionId/ses-bounce-preflight`;

const READY_DOMAIN = {
  check: {
    checkedAt: "2026-12-20T09:00:00.000Z",
    dkim: [
      {
        name: "s1._domainkey.acme.example",
        problem: null,
        selector: "s1",
        status: "pass",
      },
    ],
    dmarc: {
      name: "_dmarc.acme.example",
      policy: "quarantine",
      problem: null,
      record: "v=DMARC1; p=quarantine",
      status: "pass",
    },
    dnsHost: "cloudflare",
    dnsZoneApex: "acme.example",
    returnPath: null,
    spf: {
      name: "acme.example",
      problem: null,
      record: "v=spf1 include:amazonses.com ~all",
      status: "pass",
    },
    status: "ready",
  },
  createdAt: "2026-12-20T09:00:00.000Z",
  dkimSelectors: ["s1"],
  domain: "acme.example",
  id: "sdm_01h455vb4pex5vsknk084sn02q",
  returnPath: null,
};

describe("SES health, bounce preflight, and readiness helpers", () => {
  it("classifies PROBATION, SHUTDOWN, and sendingEnabled=false as degraded and HEALTHY as clean", () => {
    const healthy = decodeSes(
      makeSesConnection({
        ses: { enforcementStatus: "HEALTHY", sendingEnabled: true },
      })
    );

    const probation = decodeSes(
      makeSesConnection({
        name: "SES EU",
        ses: { enforcementStatus: "PROBATION", sendingEnabled: true },
      })
    );

    const shutdown = decodeSes(
      makeSesConnection({
        name: "SES US",
        ses: { enforcementStatus: "SHUTDOWN", sendingEnabled: false },
      })
    );

    const disabled = decodeSes(
      makeSesConnection({
        name: "SES AP",
        ses: { enforcementStatus: "HEALTHY", sendingEnabled: false },
      })
    );

    expect([
      {
        degraded: isSesHealthDegraded(healthy),
        summary: sesHealthSummary(healthy),
      },
      {
        degraded: isSesHealthDegraded(probation),
        rowLabel: sesHealthSummary(probation)?.rowLabel,
        severity: sesHealthSummary(probation)?.severity,
      },
      {
        degraded: isSesHealthDegraded(shutdown),
        rowLabel: sesHealthSummary(shutdown)?.rowLabel,
        severity: sesHealthSummary(shutdown)?.severity,
      },
      {
        degraded: isSesHealthDegraded(disabled),
        rowLabel: sesHealthSummary(disabled)?.rowLabel,
        severity: sesHealthSummary(disabled)?.severity,
      },
    ]).toStrictEqual([
      { degraded: false, summary: null },
      { degraded: true, rowLabel: "On probation", severity: "warn" },
      { degraded: true, rowLabel: "Account shutdown", severity: "danger" },
      { degraded: true, rowLabel: "Sending disabled", severity: "danger" },
    ]);

    const disabledTenantWithPeriod = decodeSes(
      makeSesConnection({
        name: "SES Tenant Period",
        ses: {
          enforcementStatus: "HEALTHY",
          sendingEnabled: true,
          tenantName: "client-gamma",
          tenantStatus: "DISABLED",
          tenantStatusCause: "Bounce rate exceeded limit.",
          tenantStatusOrigin: "AWS_SES",
        },
      })
    );

    const disabledTenantNoPeriod = decodeSes(
      makeSesConnection({
        name: "SES Tenant Bare",
        ses: {
          enforcementStatus: "HEALTHY",
          sendingEnabled: true,
          tenantName: "client-delta",
          tenantStatus: "DISABLED",
          tenantStatusCause: "Complaint threshold exceeded",
          tenantStatusOrigin: "AWS_SES",
        },
      })
    );

    expect({
      noPeriod: sesHealthSummary(disabledTenantNoPeriod)?.description,
      withPeriod: sesHealthSummary(disabledTenantWithPeriod)?.description,
    }).toStrictEqual({
      noPeriod:
        "AWS SES disabled sending for this tenant (client-delta) in eu-west-1. Reason: Complaint threshold exceeded. Active campaigns using this connection are paused automatically until the tenant is reinstated in AWS SES.",
      withPeriod:
        "AWS SES disabled sending for this tenant (client-gamma) in eu-west-1. Reason: Bounce rate exceeded limit. Active campaigns using this connection are paused automatically until the tenant is reinstated in AWS SES.",
    });
  });

  it("evaluates all 4 SES production-access readiness checks and formats the 5-part AWS brief", () => {
    const readyConn = decodeSes(
      makeSesConnection({
        ses: {
          bouncePreflight: {
            confirmedAt: "2026-12-26T10:05:00.000Z",
            startedAt: "2026-12-26T10:00:00.000Z",
            status: "passed",
          },
          snsConfirmedAt: "2026-12-26T09:00:00.000Z",
        },
      })
    );

    const orgWithAddress = Schema.decodeUnknownSync(Organization)({
      ...ACME,
      postalAddress: "14 Mill Lane\nBristol BS1 4XE",
    });

    const checks = buildSesReadinessChecks({
      connection: readyConn,
      domains: [decodeDomain(READY_DOMAIN)],
      organization: orgWithAddress,
    });

    expect(checks.map((check) => check.passed)).toStrictEqual([
      true,
      true,
      true,
      true,
    ]);

    const brief = buildSesProductionAccessTemplate({
      bouncePreflightVerified: true,
      domain: "acme.example",
      organizationName: "Acme",
      postalAddress: orgWithAddress.postalAddress,
      region: "eu-west-1",
      snsConfigured: true,
    });

    expect({
      hasAddress: brief.includes("14 Mill Lane, Bristol BS1 4XE"),
      hasAlaCarte: brief.includes("$0.10 per 1,000 emails"),
      hasEssentials: brief.includes("$0.16 per 1,000 emails"),
      hasReviewWindow: brief.includes("96 hours"),
      hasSimulator: brief.includes("bounce@simulator.amazonses.com"),
    }).toStrictEqual({
      hasAddress: true,
      hasAlaCarte: true,
      hasEssentials: true,
      hasReviewWindow: true,
      hasSimulator: true,
    });
  });

  it("passes warning domains with valid DKIM and DMARC and qualifies unverified domain lines in the AWS brief", () => {
    const warningDomain = decodeDomain({
      ...READY_DOMAIN,
      check: {
        ...READY_DOMAIN.check,
        dmarc: {
          ...READY_DOMAIN.check.dmarc,
          policy: "none",
          record: "v=DMARC1; p=none",
          status: "warn",
        },
        status: "warning",
      },
    });

    const ses = decodeSes(
      makeSesConnection({
        from: { email: "ops@acme.example", name: "Acme" },
        ses: { productionAccessEnabled: false, region: "eu-west-1" },
      })
    );

    const checks = buildSesReadinessChecks({
      connection: ses,
      domains: [warningDomain],
      domainsState: "ready",
      organization,
    });

    const domainCheck = checks.find((check) => check.id === "domain");

    const pendingBrief = buildSesProductionAccessTemplate({
      domain: "acme.example",
      domainReady: false,
      organizationName: "Acme",
      region: "eu-west-1",
      snsConfigured: false,
    });

    const unknownBrief = buildSesProductionAccessTemplate({
      domain: "acme.example",
      organizationName: "Acme",
      region: "eu-west-1",
      snsConfigured: false,
    });

    const readyBrief = buildSesProductionAccessTemplate({
      domain: "acme.example",
      domainReady: true,
      organizationName: "Acme",
      region: "eu-west-1",
      snsConfigured: true,
    });

    expect({
      detailHasWarning: domainCheck?.detail.includes(
        "non-blocking DNS warning"
      ),
      passed: domainCheck?.passed,
      pendingQualified: pendingBrief.includes(
        "Sending domain: acme.example (DKIM and DMARC verification pending)"
      ),
      readyQualified: readyBrief.includes(
        "Sending domain: acme.example (authenticated with DKIM and DMARC)"
      ),
      status: domainCheck?.status,
      unknownClaimsAuth: unknownBrief.includes(
        "authenticated with DKIM and DMARC"
      ),
    }).toStrictEqual({
      detailHasWarning: true,
      passed: true,
      pendingQualified: true,
      readyQualified: true,
      status: "pass",
      unknownClaimsAuth: false,
    });
  });
});

describe("SES health alerts and bounce-loop preflight UI", () => {
  it("shows SES enforcement alerts on ProvidersPage when an account is on PROBATION or SHUTDOWN", async () => {
    const shutdownConn = makeSesConnection({
      id: "pcn_01h455vb4pex5vsknk084sn02s",
      name: "SES Production",
      ses: {
        enforcementStatus: "SHUTDOWN",
        productionAccessEnabled: true,
        region: "us-east-1",
        sendingEnabled: false,
      },
    });

    server.use(
      organizationsHandler([ACME]),
      http.get(CONNECTIONS_API, () => HttpResponse.json([shutdownConn]))
    );

    renderWithOrganizations(
      <ProvidersPage
        organization={organization}
        testEmailTo="ada@example.com"
      />
    );

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain(
      "SES Production is shut down in Amazon SES"
    );
    expect(document.body.textContent).toContain("Account shutdown");
  });

  it("consolidates 2 or more degraded SES connections into one alert banner with AWS console region links", async () => {
    const shutdownConn = makeSesConnection({
      id: "pcn_01h455vb4pex5vsknk084sn02s",
      name: "SES Production",
      ses: {
        enforcementStatus: "SHUTDOWN",
        productionAccessEnabled: true,
        region: "us-east-1",
        sendingEnabled: false,
      },
    });

    const disabledTenantConn = makeSesConnection({
      defaultForCampaigns: false,
      defaultForTransactional: false,
      id: "pcn_01h455vb4pex5vsknk084sn02t",
      name: "SES Client Beta",
      ses: {
        enforcementStatus: "HEALTHY",
        productionAccessEnabled: true,
        region: "eu-west-1",
        sendingEnabled: true,
        tenantName: "client-beta",
        tenantStatus: "DISABLED",
        tenantStatusCause: "Bounce rate exceeded limit.",
        tenantStatusOrigin: "AWS_SES",
      },
    });

    server.use(
      organizationsHandler([ACME]),
      http.get(CONNECTIONS_API, () =>
        HttpResponse.json([shutdownConn, disabledTenantConn])
      )
    );

    renderWithOrganizations(
      <ProvidersPage
        organization={organization}
        testEmailTo="ada@example.com"
      />
    );

    const alerts = await screen.findAllByRole("alert");
    const [alert] = alerts;
    const text = alert?.textContent ?? "";

    expect({
      alertCount: alerts.length,
      hasBeta: text.includes("SES Client Beta"),
      hasCause: text.includes("Bounce rate exceeded limit."),
      hasDoublePeriod: text.includes(".."),
      hasEuWestLink:
        screen.queryByRole("link", { name: /AWS console \(eu-west-1\)/u }) !==
        null,
      hasHeading: text.includes("2 Amazon SES connections need attention"),
      hasProduction: text.includes("SES Production"),
      hasUsEastLink:
        screen.queryByRole("link", { name: /AWS console \(us-east-1\)/u }) !==
        null,
    }).toStrictEqual({
      alertCount: 1,
      hasBeta: true,
      hasCause: true,
      hasDoublePeriod: false,
      hasEuWestLink: true,
      hasHeading: true,
      hasProduction: true,
      hasUsEastLink: true,
    });
  });

  it("runs the guided bounce-loop preflight and renders readiness audit on BouncesPage", async () => {
    const sesConn = makeSesConnection({
      name: "SES Sandbox",
      ses: {
        enforcementStatus: "PROBATION",
        productionAccessEnabled: false,
        region: "us-east-1",
        sendingEnabled: true,
        snsConfirmedAt: "2026-12-26T09:00:00.000Z",
      },
    });

    const pendingConn = {
      ...sesConn,
      ses: {
        ...sesConn.ses,
        bouncePreflight: {
          confirmedAt: null,
          startedAt: new Date().toISOString(),
          status: "pending" as const,
        },
      },
    };

    let currentConn = sesConn;
    let preflightCalls = 0;

    server.use(
      organizationsHandler([ACME]),
      http.get(CONNECTIONS_API, () => HttpResponse.json([currentConn])),
      http.get(SENDING_DOMAINS_API, () => HttpResponse.json([READY_DOMAIN])),
      http.get(SES_ADDRESS_API, () =>
        HttpResponse.json({
          url: "https://mail.acme.example/api/webhooks/ses?token=1.abc.def",
        })
      ),
      http.post(SES_PREFLIGHT_API, () => {
        preflightCalls += 1;
        currentConn = pendingConn;

        return HttpResponse.json({
          connection: pendingConn,
          messageId: "ses-preflight-1",
        });
      })
    );

    renderWithOrganizations(
      <BouncesPage
        organization={organization}
        providerConnectionId={decodeSes(sesConn).id}
      />
    );

    await screen.findByRole("heading", { name: "Bounce-loop preflight" });

    expect(document.body.textContent).toContain(
      "SES Sandbox is on Amazon SES probation"
    );
    expect(document.body.textContent).toContain(
      "Production-access readiness audit"
    );
    expect(document.body.textContent).toContain("Pricing note:");
    expect(document.body.textContent).toContain("$0.16/1k");

    fireEvent.click(
      screen.getByRole("button", { name: "Run bounce-loop test" })
    );

    await waitFor(() => {
      expect(preflightCalls).toBe(1);
    });

    await screen.findByText("Waiting for AWS SNS bounce notification…");
  });

  it("shows a neutral loading line while sending domains load without false missing-domain warnings", async () => {
    const sesConn = decodeSes(
      makeSesConnection({
        name: "SES Sandbox",
        ses: {
          productionAccessEnabled: false,
          region: "us-east-1",
          snsConfirmedAt: "2026-12-26T09:00:00.000Z",
        },
      })
    );

    const pendingDomains = Promise.withResolvers<Response>();

    server.use(
      organizationsHandler([ACME]),
      http.get(SENDING_DOMAINS_API, () => pendingDomains.promise)
    );

    renderWithOrganizations(
      <SesProductionReadinessCard
        connection={sesConn}
        organization={organization}
      />
    );

    await screen.findByText("Checking your sending domains…");

    expect({
      hasAddDomain: document.body.textContent?.includes("Add acme.example"),
      hasCountLine: document.body.textContent?.includes("of 4 checks ready"),
      hasLoadingSubtitle: document.body.textContent?.includes(
        "Checking readiness for AWS Trust & Safety review…"
      ),
    }).toStrictEqual({
      hasAddDomain: false,
      hasCountLine: false,
      hasLoadingSubtitle: true,
    });

    pendingDomains.resolve(HttpResponse.json([READY_DOMAIN]));
    await screen.findByText("acme.example passes DKIM and DMARC checks.");
  });

  it("shows a retryable error state when sending domains fail to load without false missing-domain warnings", async () => {
    const sesConn = decodeSes(
      makeSesConnection({
        name: "SES Sandbox",
        ses: {
          productionAccessEnabled: false,
          region: "us-east-1",
          snsConfirmedAt: "2026-12-26T09:00:00.000Z",
        },
      })
    );

    let domainAttempts = 0;

    server.use(
      organizationsHandler([ACME]),
      http.get(SENDING_DOMAINS_API, () => {
        domainAttempts += 1;

        if (domainAttempts === 1) {
          return HttpResponse.json(
            { _tag: "InsufficientRole", message: "Forbidden" },
            { status: 403 }
          );
        }

        return HttpResponse.json([READY_DOMAIN]);
      })
    );

    renderWithOrganizations(
      <SesProductionReadinessCard
        connection={sesConn}
        organization={organization}
      />
    );

    await screen.findByText(
      "Couldn’t load sending domains. Try again to check DKIM and DMARC."
    );

    expect({
      hasAddDomain: document.body.textContent?.includes("Add acme.example"),
      hasCountLine: document.body.textContent?.includes("of 4 checks ready"),
    }).toStrictEqual({
      hasAddDomain: false,
      hasCountLine: false,
    });

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await screen.findByText("acme.example passes DKIM and DMARC checks.");
    expect(domainAttempts).toBe(2);
  });

  it("shows a calm timed-out troubleshooting state when pending bounce-loop preflight exceeds 5 minutes while keeping Check status and Send again", async () => {
    const staleStartedAt = new Date(
      Date.now() - SES_BOUNCE_PREFLIGHT_TIMEOUT_MS - 60_000
    ).toISOString();

    const stalePendingConn = makeSesConnection({
      name: "SES Stale",
      ses: {
        bouncePreflight: {
          confirmedAt: null,
          startedAt: staleStartedAt,
          status: "pending",
        },
        productionAccessEnabled: false,
        region: "us-east-1",
        snsConfirmedAt: "2026-12-26T09:00:00.000Z",
      },
    });

    const decodedStale = decodeSes(stalePendingConn);

    server.use(
      organizationsHandler([ACME]),
      http.get(CONNECTIONS_API, () => HttpResponse.json([stalePendingConn])),
      http.get(SENDING_DOMAINS_API, () => HttpResponse.json([READY_DOMAIN])),
      http.get(SES_ADDRESS_API, () =>
        HttpResponse.json({
          url: "https://mail.acme.example/api/webhooks/ses?token=1.abc.def",
        })
      )
    );

    renderWithOrganizations(
      <BouncesPage
        organization={organization}
        providerConnectionId={decodedStale.id}
      />
    );

    await screen.findByText("No SNS bounce received after 5 minutes");

    expect({
      hasCheckStatus:
        screen.queryByRole("button", { name: "Check status" }) !== null,
      hasSendAgain:
        screen.queryByRole("button", { name: "Send again" }) !== null,
      hasWaitingLine:
        screen.queryByText("Waiting for AWS SNS bounce notification…") !== null,
      timedOutHelper: isSesBouncePreflightTimedOut(
        decodedStale.ses.bouncePreflight
      ),
    }).toStrictEqual({
      hasCheckStatus: true,
      hasSendAgain: true,
      hasWaitingLine: false,
      timedOutHelper: true,
    });
  });

  it("invalidates provider connections and clears stale verified UI when a preflight re-run fails", async () => {
    const verifiedConn = makeSesConnection({
      name: "SES Verified",
      ses: {
        bouncePreflight: {
          confirmedAt: "2026-12-26T10:05:00.000Z",
          startedAt: "2026-12-26T10:00:00.000Z",
          status: "passed",
        },
        productionAccessEnabled: true,
        region: "us-east-1",
        snsConfirmedAt: "2026-12-26T09:00:00.000Z",
      },
    });

    const failedConn = {
      ...verifiedConn,
      ses: {
        ...verifiedConn.ses,
        bouncePreflight: {
          confirmedAt: null,
          startedAt: "2026-12-26T11:00:00.000Z",
          status: "failed" as const,
        },
      },
    };

    let currentConn = verifiedConn;

    server.use(
      organizationsHandler([ACME]),
      http.get(CONNECTIONS_API, () => HttpResponse.json([currentConn])),
      http.get(SENDING_DOMAINS_API, () => HttpResponse.json([READY_DOMAIN])),
      http.get(SES_ADDRESS_API, () =>
        HttpResponse.json({
          url: "https://mail.acme.example/api/webhooks/ses?token=1.abc.def",
        })
      ),
      http.post(SES_PREFLIGHT_API, () => {
        currentConn = failedConn;

        return HttpResponse.json(
          {
            _tag: "SendFailed",
            detail: "Identity not verified in SES",
            reason: "rejected",
          },
          { status: 502 }
        );
      })
    );

    renderWithOrganizations(
      <BouncesPage
        organization={organization}
        providerConnectionId={decodeSes(verifiedConn).id}
      />
    );

    await screen.findByText(/Bounce-loop preflight verified on/u);

    expect(screen.queryByText("Pricing note:")).toBeNull();
    expect(
      screen.getByText("Preview 5-part AWS brief (for another region)")
    ).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Run again" }));

    await screen.findByText("Identity not verified in SES");

    await waitFor(() => {
      expect(
        screen.queryByText(/Bounce-loop preflight verified on/u)
      ).toBeNull();
    });
  });
});
