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
import {
  buildSesProductionAccessTemplate,
  buildSesReadinessChecks,
  isSesHealthDegraded,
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
          startedAt: "2026-12-26T10:00:00.000Z",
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
    expect(document.body.textContent).toContain("$0.16/1k");

    fireEvent.click(
      screen.getByRole("button", { name: "Run bounce-loop test" })
    );

    await waitFor(() => {
      expect(preflightCalls).toBe(1);
    });

    await screen.findByText("Waiting for AWS SNS bounce notification…");
  });
});
