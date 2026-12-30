import { Organization, ProviderConnectionIdSchema } from "@repo/domain";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";

import {
  ACME,
  organizationsHandler,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { BouncesPage } from "./bounces-page.tsx";
import { ConnectionForm } from "./connection-form.tsx";
import type { ConnectionFormResult } from "./connection-form/types-and-validation.ts";
import { ProvidersPage } from "./providers-page.tsx";
import {
  chooseProvider,
  chooseRegion,
  CONNECTIONS_API,
  makeSesConnection,
} from "./test-providers.ts";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

describe("SES tenant isolation UI", () => {
  it("validates and submits SES Tenant name in ConnectionForm", async () => {
    const onSubmit = vi.fn<(connection: ConnectionFormResult) => void>();

    server.use(organizationsHandler([ACME]));

    renderWithOrganizations(
      <ConnectionForm
        busy={false}
        busyLabel="Connecting…"
        cancelHref="/providers"
        chooseProvider
        failureMessage={() => {
          // WARNING: intentionally empty for submit inspection.
        }}
        onSubmit={onSubmit}
        organizationId={organization.id}
        senderDescription={() => "The address your emails appear to come from."}
        senderExample={{ email: "news@acme.example", name: "Acme News" }}
        submitLabel="Connect"
      />
    );

    await chooseProvider(/Amazon SES/u);
    await chooseRegion(/N\. Virginia/u);

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Primary SES" },
    });
    fireEvent.change(screen.getByLabelText("From email"), {
      target: { value: "news@acme.example" },
    });
    fireEvent.change(screen.getByLabelText("Access key ID"), {
      target: { value: "AKIAIOSFODNN7EXAMPLE" },
    });
    fireEvent.change(
      screen.getByLabelText("Secret access key", { selector: "input" }),
      {
        target: { value: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" },
      }
    );

    const tenantInput = screen.getByLabelText("SES Tenant name (optional)");

    fireEvent.change(tenantInput, { target: { value: "bad tenant/name" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));

    await expect(
      screen.findByText(
        "Use only letters, numbers, hyphens and underscores (up to 64 characters)."
      )
    ).resolves.toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.change(tenantInput, { target: { value: "client-acme_01" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledOnce();
    });

    const submitted = onSubmit.mock.calls[0]?.[0];

    expect(submitted).toMatchObject({
      provider: "ses",
      ses: { tenantName: "client-acme_01" },
    });
  });

  it("renders tenant chip, healthy tenant status, and disabled tenant alert on ProvidersPage", async () => {
    const enabledSes = makeSesConnection({
      id: "pcn_01h455vb4pex5vsknk084sn02r",
      name: "SES Enabled",
      ses: {
        enforcementStatus: "HEALTHY",
        productionAccessEnabled: true,
        sendingEnabled: true,
        tenantName: "client-alpha",
        tenantStatus: "ENABLED",
      },
    });

    const disabledSes = makeSesConnection({
      defaultForCampaigns: false,
      defaultForTransactional: false,
      id: "pcn_01h455vb4pex5vsknk084sn02s",
      name: "SES Disabled",
      ses: {
        enforcementStatus: "HEALTHY",
        productionAccessEnabled: true,
        sendingEnabled: true,
        tenantName: "client-beta",
        tenantStatus: "DISABLED",
        tenantStatusCause: "Bounce rate exceeded limit",
        tenantStatusOrigin: "AWS_SES",
        tenantStatusUpdatedAt: "2026-12-30T10:00:00.000Z",
      },
    });

    server.use(
      organizationsHandler([ACME]),
      http.get(CONNECTIONS_API, () =>
        HttpResponse.json([enabledSes, disabledSes])
      )
    );

    renderWithOrganizations(
      <ProvidersPage
        organization={organization}
        testEmailTo="ada@acme.example"
      />
    );

    const enabledRow = await screen.findByRole("row", {
      name: /^SES Enabled/u,
    });

    expect(enabledRow.textContent).toContain("Tenant: client-alpha");
    expect(enabledRow.textContent).toContain("Tenant enabled");

    const disabledRow = await screen.findByRole("row", {
      name: /^SES Disabled/u,
    });

    expect(disabledRow.textContent).toContain("Tenant: client-beta");
    expect(disabledRow.textContent).toContain("Tenant disabled");

    const alert = await screen.findByRole("alert", {
      name: "SES tenant client-beta is disabled on SES Disabled",
    });

    expect(alert.textContent).toContain("Bounce rate exceeded limit");
  });

  it("shows the EventBridge-to-SNS tenant status step on the SES BouncesPage", async () => {
    const connId = ProviderConnectionIdSchema.make(
      "pcn_01h455vb4pex5vsknk084sn02r"
    );

    const ses = makeSesConnection({
      id: connId,
      name: "Primary SES",
      ses: {
        region: "us-east-1",
        snsConfirmedAt: null,
        tenantName: "client-acme",
      },
    });

    server.use(
      organizationsHandler([ACME]),
      http.get(CONNECTIONS_API, () => HttpResponse.json([ses])),
      http.get(`${CONNECTIONS_API}/${connId}/ses-notifications-url`, () =>
        HttpResponse.json({
          url: "https://app.acme.example/api/webhooks/ses?token=tok",
        })
      ),
      http.get("*/api/organizations/:organizationId/sending-domains", () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(
      <BouncesPage organization={organization} providerConnectionId={connId} />
    );

    await expect(
      screen.findByText("Optional: forward SES tenant status from EventBridge")
    ).resolves.toBeTruthy();
    expect(screen.getByText("Sending Status Disabled")).toBeTruthy();
    expect(screen.getByText("client-acme")).toBeTruthy();
  });
});
