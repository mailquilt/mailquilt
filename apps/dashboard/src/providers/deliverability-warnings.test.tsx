import { Organization } from "@repo/domain";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  ACME,
  organizationsHandler,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { ConnectionForm } from "./connection-form.tsx";
import { ProvidersPage } from "./providers-page.tsx";
import {
  BREVO_SMTP_HOST,
  CLOUDFLARE_EMAIL_SMTP_HOST,
  isCloudflareEmailSmtpConnection,
  isTransactionalOnlySmtpConnection,
  RESEND_SMTP_HOST,
  SMTP_PRESETS,
} from "./smtp-presets.ts";
import {
  CONNECTIONS_API,
  makeSesConnection,
  makeSmtpConnection,
} from "./test-providers.ts";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const withConnections = (connections: readonly object[]) =>
  server.use(
    organizationsHandler([ACME]),
    http.get(CONNECTIONS_API, () => HttpResponse.json(connections))
  );

describe("deliverability provider warnings", () => {
  it("tags Cloudflare Email, Resend, and Brevo SMTP presets as transactional-only and warns when selected", async () => {
    const cloudflarePreset = SMTP_PRESETS.find(
      (preset) => preset.id === "cloudflare-email"
    );

    const resendPreset = SMTP_PRESETS.find((preset) => preset.id === "resend");
    const brevoPreset = SMTP_PRESETS.find((preset) => preset.id === "brevo");

    expect({
      brevoPreset,
      cloudflarePreset,
      resendPreset,
    }).toMatchObject({
      brevoPreset: {
        host: BREVO_SMTP_HOST,
        transactionalOnly: true,
      },
      cloudflarePreset: {
        host: CLOUDFLARE_EMAIL_SMTP_HOST,
        transactionalOnly: true,
      },
      resendPreset: {
        host: RESEND_SMTP_HOST,
        transactionalOnly: true,
      },
    });

    server.use(organizationsHandler([ACME]));

    renderWithOrganizations(
      <ConnectionForm
        busy={false}
        busyLabel="Connecting…"
        cancelHref="/providers"
        chooseProvider
        failureMessage={() => {
          // WARNING: intentionally empty for preset selection test.
        }}
        onSubmit={() => {
          // WARNING: intentionally no-op for preset selection test.
        }}
        organizationId={organization.id}
        senderDescription={() => "The address your emails appear to come from."}
        senderExample={{ email: "news@acme.example", name: "Acme News" }}
        submitLabel="Connect"
      />
    );

    fireEvent.click(await screen.findByRole("radio", { name: /SMTP server/u }));
    fireEvent.click(screen.getByRole("button", { name: /Cloudflare Email/u }));

    const cloudflareNote = await screen.findByRole("note");
    const cloudflareNotice = cloudflareNote.textContent ?? "";

    fireEvent.click(screen.getByRole("button", { name: /Resend/u }));
    const resendNote = await screen.findByRole("note");
    const resendNotice = resendNote.textContent ?? "";

    fireEvent.click(screen.getByRole("button", { name: /Brevo/u }));
    const brevoNote = await screen.findByRole("note");
    const brevoNotice = brevoNote.textContent ?? "";

    expect({
      brevoNotice,
      cloudflareNotice,
      resendNotice,
    }).toMatchObject({
      brevoNotice: expect.stringContaining(
        "SMTP relay is designed for transactional email"
      ),
      cloudflareNotice: expect.stringContaining(
        "prohibits bulk and marketing email and has no open or click tracking"
      ),
      resendNotice: expect.stringContaining(
        "not built for Mailquilt bulk Campaigns"
      ),
    });
  });

  it("warns on ProvidersPage when Resend or Brevo SMTP is set as Campaigns default", async () => {
    const resendCampaignDefault = makeSmtpConnection({
      defaultForCampaigns: true,
      defaultForTransactional: false,
      from: { email: "news@acme.example", name: "Acme News" },
      id: "pcn_01h455vb4pex5vsknk084sn055",
      name: "Resend SMTP",
      smtp: {
        host: RESEND_SMTP_HOST,
        port: 465,
        security: "tls",
      },
    });

    const brevoSmtp = makeSmtpConnection({
      defaultForCampaigns: false,
      defaultForTransactional: true,
      from: { email: "receipts@tx.acme.example", name: "Acme Receipts" },
      id: "pcn_01h455vb4pex5vsknk084sn056",
      name: "Brevo SMTP",
      smtp: {
        host: BREVO_SMTP_HOST,
        port: 587,
        security: "starttls",
      },
    });

    withConnections([resendCampaignDefault, brevoSmtp]);

    renderWithOrganizations(
      <ProvidersPage
        organization={organization}
        testEmailTo="ada@acme.example"
      />
    );

    const resendRow = await screen.findByRole("row", {
      name: /^Resend SMTP/u,
    });

    const brevoRow = screen.getByRole("row", {
      name: /^Brevo SMTP/u,
    });

    const resendAlert = screen.getByRole("alert", {
      name: "Resend is transactional only",
    });

    expect({
      brevoRow: brevoRow.textContent ?? "",
      isTransactionalOnlyUndefined:
        isTransactionalOnlySmtpConnection(undefined),
      resendAlert: resendAlert.textContent ?? "",
      resendRow: resendRow.textContent ?? "",
    }).toMatchObject({
      brevoRow: expect.stringContaining("Transactional only"),
      isTransactionalOnlyUndefined: false,
      resendAlert: expect.stringContaining(
        "Resend SMTP is set as Campaigns default, but Resend is transactional only"
      ),
      resendRow: expect.stringContaining("Transactional only"),
    });
  });

  it("shows Cloudflare Email transactional-only and shared-domain warnings on ProvidersPage and clears shared-domain when separated onto a subdomain", async () => {
    const cloudflareCampaignDefault = makeSmtpConnection({
      defaultForCampaigns: true,
      defaultForTransactional: false,
      from: { email: "news@acme.example", name: "Acme News" },
      id: "pcn_01h455vb4pex5vsknk084sn051",
      name: "Cloudflare SMTP",
      smtp: {
        host: CLOUDFLARE_EMAIL_SMTP_HOST,
        port: 465,
        security: "tls",
      },
    });

    const transactionalSes = makeSesConnection({
      defaultForCampaigns: false,
      defaultForTransactional: true,
      from: { email: "receipts@acme.example", name: "Acme Receipts" },
      id: "pcn_01h455vb4pex5vsknk084sn052",
      name: "Transactional SES",
    });

    withConnections([cloudflareCampaignDefault, transactionalSes]);

    renderWithOrganizations(
      <ProvidersPage
        organization={organization}
        testEmailTo="ada@acme.example"
      />
    );

    const cloudflareRow = await screen.findByRole("row", {
      name: /^Cloudflare SMTP/u,
    });

    const cloudflareAlert = screen.getByRole("alert", {
      name: "Cloudflare Email is transactional only",
    });

    const sharedDomainNotice = screen.getByRole("note", {
      name: "Shared marketing and transactional sending domain",
    });

    expect({
      cloudflareAlert: cloudflareAlert.textContent ?? "",
      cloudflareRow: cloudflareRow.textContent ?? "",
      sharedDomainNotice: sharedDomainNotice.textContent ?? "",
    }).toMatchObject({
      cloudflareAlert: expect.stringContaining(
        "Cloudflare SMTP is set as Campaigns default, but Cloudflare Email is transactional only"
      ),
      cloudflareRow: expect.stringContaining("Transactional only"),
      sharedDomainNotice: expect.stringContaining(
        "Gmail’s Manage Subscriptions"
      ),
    });

    cleanup();

    const marketingSubdomainSes = makeSesConnection({
      defaultForCampaigns: true,
      defaultForTransactional: false,
      from: { email: "news@mail.acme.example", name: "Acme News" },
      id: "pcn_01h455vb4pex5vsknk084sn053",
      name: "Marketing SES",
    });

    withConnections([marketingSubdomainSes, transactionalSes]);

    renderWithOrganizations(
      <ProvidersPage
        organization={organization}
        testEmailTo="ada@acme.example"
      />
    );

    await screen.findByRole("row", { name: /^Marketing SES/u });
    const sesRow = screen.getByRole("row", { name: /^Transactional SES/u });

    expect({
      cloudflareAlert: screen.queryByRole("alert", {
        name: "Cloudflare Email is transactional only",
      }),
      cloudflareUndefined: isCloudflareEmailSmtpConnection(undefined),
      sesTransactionalOnlyChip:
        within(sesRow).queryByText("Transactional only"),
      sharedDomainNotice: screen.queryByRole("note", {
        name: "Shared marketing and transactional sending domain",
      }),
    }).toStrictEqual({
      cloudflareAlert: null,
      cloudflareUndefined: false,
      sesTransactionalOnlyChip: null,
      sharedDomainNotice: null,
    });

    cleanup();

    const sharedMailSubdomainSes = makeSesConnection({
      defaultForCampaigns: true,
      defaultForTransactional: true,
      from: { email: "news@mail.acme.example", name: "Acme Mail" },
      id: "pcn_01h455vb4pex5vsknk084sn054",
      name: "Shared Mail SES",
    });

    withConnections([sharedMailSubdomainSes]);

    renderWithOrganizations(
      <ProvidersPage
        organization={organization}
        testEmailTo="ada@acme.example"
      />
    );

    const subdomainNotice = await screen.findByRole("note", {
      name: "Shared marketing and transactional sending domain",
    });

    expect(subdomainNotice.textContent).toContain(
      "mail.acme.example and tx.acme.example"
    );
    expect(subdomainNotice.textContent).not.toContain("mail.mail.acme.example");
  });
});
