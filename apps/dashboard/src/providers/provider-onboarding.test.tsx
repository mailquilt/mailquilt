import { Organization, SendingDomainIdSchema } from "@repo/domain";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { DomainPage } from "../domains/domain-page.tsx";
import { ACME_DOMAIN_HELD } from "../domains/test-domains.ts";
import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { ConnectPage } from "./connection-pages.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const ORGANIZATION = "*/api/organizations/:organizationId";
const CONNECTIONS = `${ORGANIZATION}/provider-connections`;
const INSPECT = `${CONNECTIONS}/inspect`;
const SES_SESSIONS = `${ORGANIZATION}/ses-setup-sessions`;
const DOMAINS = `${ORGANIZATION}/sending-domains`;
const CLOUDFLARE_DNS = `${DOMAINS}/:sendingDomainId/cloudflare-dns`;

const ModeBody = Schema.Struct({ mode: Schema.String });
const decodeMode = Schema.decodeUnknownSync(ModeBody);

const organizations = http.get("*/api/organizations", () =>
  HttpResponse.json([ACME])
);

const SES_INSPECTION = {
  canListIdentities: true,
  identities: [
    {
      dkimSelectors: ["sel1", "sel2", "sel3"],
      dkimStatus: "SUCCESS",
      identity: "acme.example",
      mailFromDomain: "bounce.acme.example",
      mailFromStatus: "SUCCESS",
      type: "DOMAIN",
      verified: true,
    },
  ],
  max24HourSend: 200,
  maxSendRate: 1,
  productionAccessEnabled: false,
  provider: "ses",
  sendingEnabled: true,
  sentLast24Hours: 0,
};

const CREATED_SES = {
  createdAt: "2026-12-08T10:05:00.000Z",
  defaultForCampaigns: false,
  emailsPerMinute: null,
  from: { email: "news@acme.example", name: null },
  id: "pcn_01h455vb4pex5vsknk084sn02r",
  name: "SES",
  provider: "ses",
  ses: {
    authMode: "access-key",
    configurationSetName: null,
    region: "eu-west-2",
    roleArn: null,
  },
};

const CREATED_SES_ROLE = {
  createdAt: "2026-12-08T10:05:00.000Z",
  defaultForCampaigns: false,
  emailsPerMinute: null,
  from: { email: "news@acme.example", name: null },
  id: "pcn_01h455vb4pex5vsknk084sn02t",
  name: "SES",
  provider: "ses",
  ses: {
    authMode: "iam-role",
    configurationSetName: "mailquilt-events",
    region: "eu-west-1",
    roleArn: "arn:aws:iam::123456789012:role/mailquilt-ses-two",
  },
};

const AUTO_ADD_LABEL =
  /Also add acme\.example to Domains with its 3 discovered DKIM selectors/u;

const chooseRegion = async (name: RegExp) => {
  fireEvent.click(screen.getByRole("combobox", { name: /Region/u }));

  const region = await screen.findByRole("option", { name });

  // WARNING: Base UI's Select picks an option on the pointer's release, which happy-dom only sends when asked.
  fireEvent.pointerDown(region, { pointerType: "mouse" });
  fireEvent.pointerUp(region, { pointerType: "mouse" });
  fireEvent.click(region);
};

const discoverAndPickAcmeDomain = async () => {
  fireEvent.click(
    screen.getByRole("button", {
      name: "Check credentials and discover domains",
    })
  );
  fireEvent.click(await screen.findByRole("button", { name: "acme.example" }));
  await expect(screen.findByText(AUTO_ADD_LABEL)).resolves.toBeDefined();
};

const submitConnect = () => {
  const button = screen.getByRole("button", { name: "Connect" });

  fireEvent.submit(button.closest("form") ?? document.body);
};

describe("provider and domain onboarding assistants", () => {
  it("fills SMTP fields from a preset and runs live verification", async () => {
    const inspected: unknown[] = [];

    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(INSPECT, async ({ request }) => {
        inspected.push(await request.json());

        return HttpResponse.json({
          ok: true,
          provider: "smtp",
        });
      })
    );

    renderWithOrganizations(<ConnectPage organization={organization} />);

    fireEvent.click(await screen.findByRole("button", { name: "Postmark" }));

    expect(screen.getByLabelText("Host")).toHaveProperty(
      "value",
      "smtp.postmarkapp.com"
    );
    expect(screen.getByLabelText("Port")).toHaveProperty("value", "587");

    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "pm-token" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "pm-secret" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Verify server" }));

    await expect(
      screen.findByText("Server handshake and sign-in passed")
    ).resolves.toBeDefined();
    expect(inspected).toHaveLength(1);
  });

  it("runs SES 1-click CloudFormation setup, discovers identities, and shows sandbox notice", async () => {
    const createdSession = {
      authMode: "access-key",
      cloudFormationQuickCreateUrl:
        "https://eu-west-1.console.aws.amazon.com/cloudformation/home?region=eu-west-1#/stacks/quickcreate?stackName=mailquilt",
      configurationSetName: "mailquilt-events",
      createdAt: "2026-12-08T10:00:00.000Z",
      expiresAt: "2026-12-09T10:00:00.000Z",
      id: "pss_01h455vb4pex5vsknk084sn02q",
      providerConnectionId: "pcn_01h455vb4pex5vsknk084sn02r",
      region: "eu-west-1",
      snsConfirmedAt: "2026-12-08T10:02:00.000Z",
    };

    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(SES_SESSIONS, () =>
        HttpResponse.json(createdSession, { status: 201 })
      ),
      http.get(`${SES_SESSIONS}/:setupSessionId`, () =>
        HttpResponse.json(createdSession)
      ),
      http.post(INSPECT, () =>
        HttpResponse.json({
          canListIdentities: true,
          identities: [
            {
              dkimSelectors: ["sel1", "sel2", "sel3"],
              dkimStatus: "SUCCESS",
              identity: "acme.example",
              mailFromDomain: "bounce.acme.example",
              mailFromStatus: "SUCCESS",
              type: "DOMAIN",
              verified: true,
            },
          ],
          max24HourSend: 200,
          maxSendRate: 1,
          productionAccessEnabled: false,
          provider: "ses",
          sendingEnabled: true,
          sentLast24Hours: 0,
        })
      )
    );

    renderWithOrganizations(<ConnectPage organization={organization} />);

    fireEvent.click(await screen.findByRole("radio", { name: /Amazon SES/u }));
    await chooseRegion(/Ireland/u);

    fireEvent.click(
      screen.getByRole("button", { name: "Start 1-click AWS setup" })
    );

    const launchLink = await screen.findByRole("link", {
      name: /Launch CloudFormation in eu-west-1/u,
    });

    expect(launchLink.getAttribute("href")).toBe(
      createdSession.cloudFormationQuickCreateUrl
    );
    await expect(
      screen.findByText("SNS bounce notifications confirmed")
    ).resolves.toBeDefined();

    fireEvent.change(screen.getByLabelText("Access key ID"), {
      target: { value: "AKIAIOSFODNN7EXAMPLE" },
    });
    fireEvent.change(screen.getByLabelText("Secret access key"), {
      target: { value: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" },
    });

    fireEvent.click(
      screen.getByRole("button", {
        name: "Check credentials and discover domains",
      })
    );

    await expect(screen.findByText("SES sandbox mode")).resolves.toBeDefined();

    fireEvent.click(
      await screen.findByRole("button", { name: "acme.example" })
    );

    expect(screen.getByLabelText("From email")).toHaveProperty(
      "value",
      "news@acme.example"
    );
    await expect(
      screen.findByText(
        /Also add acme\.example to Domains with its 3 discovered DKIM selectors/u
      )
    ).resolves.toBeDefined();
  });

  it("clears a discovered Sending Domain when the SES Region changes so submitting does not register stale selectors", async () => {
    const createdConnections: unknown[] = [];
    const addedDomains: unknown[] = [];

    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(INSPECT, () => HttpResponse.json(SES_INSPECTION)),
      http.post(CONNECTIONS, async ({ request }) => {
        createdConnections.push(await request.json());

        return HttpResponse.json(CREATED_SES, { status: 201 });
      }),
      http.post(DOMAINS, async ({ request }) => {
        addedDomains.push(await request.json());

        return HttpResponse.json(ACME_DOMAIN_HELD, { status: 201 });
      })
    );

    const router = renderWithOrganizations(
      <ConnectPage organization={organization} />
    );

    fireEvent.click(await screen.findByRole("radio", { name: /Amazon SES/u }));
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "SES" },
    });
    await chooseRegion(/Ireland/u);
    fireEvent.change(screen.getByLabelText("Access key ID"), {
      target: { value: "TEST_SES_KEY_ONE" },
    });
    fireEvent.change(screen.getByLabelText("Secret access key"), {
      target: { value: "test-ses-secret-one" },
    });

    await discoverAndPickAcmeDomain();

    await chooseRegion(/London/u);

    expect(screen.queryByText(AUTO_ADD_LABEL)).toBeNull();
    expect(screen.queryByRole("button", { name: "acme.example" })).toBeNull();

    submitConnect();

    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/providers")
    );
    expect({
      addedDomains,
      createdConnections: createdConnections.length,
    }).toStrictEqual({
      addedDomains: [],
      createdConnections: 1,
    });
  });

  it("clears a discovered Sending Domain when SES access keys, setup session, or IAM role ARN change", async () => {
    const roleSession = {
      authMode: "iam-role",
      cloudFormationQuickCreateUrl:
        "https://eu-west-1.console.aws.amazon.com/cloudformation/home?region=eu-west-1#/stacks/quickcreate?stackName=mailquilt",
      configurationSetName: "mailquilt-events",
      createdAt: "2026-12-08T10:00:00.000Z",
      expiresAt: "2026-12-09T10:00:00.000Z",
      id: "pss_01h455vb4pex5vsknk084sn02w",
      providerConnectionId: "pcn_01h455vb4pex5vsknk084sn02t",
      region: "eu-west-1",
      snsConfirmedAt: "2026-12-08T10:02:00.000Z",
    };

    const createdConnections: unknown[] = [];
    const addedDomains: unknown[] = [];

    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(SES_SESSIONS, () =>
        HttpResponse.json(roleSession, { status: 201 })
      ),
      http.get(`${SES_SESSIONS}/:setupSessionId`, () =>
        HttpResponse.json(roleSession)
      ),
      http.post(INSPECT, () => HttpResponse.json(SES_INSPECTION)),
      http.post(CONNECTIONS, async ({ request }) => {
        createdConnections.push(await request.json());

        return HttpResponse.json(CREATED_SES_ROLE, { status: 201 });
      }),
      http.post(DOMAINS, async ({ request }) => {
        addedDomains.push(await request.json());

        return HttpResponse.json(ACME_DOMAIN_HELD, { status: 201 });
      })
    );

    const router = renderWithOrganizations(
      <ConnectPage organization={organization} />
    );

    fireEvent.click(await screen.findByRole("radio", { name: /Amazon SES/u }));
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "SES" },
    });
    await chooseRegion(/Ireland/u);
    fireEvent.change(screen.getByLabelText("Access key ID"), {
      target: { value: "TEST_SES_KEY_ONE" },
    });
    fireEvent.change(screen.getByLabelText("Secret access key"), {
      target: { value: "test-ses-secret-one" },
    });

    await discoverAndPickAcmeDomain();

    fireEvent.change(screen.getByLabelText("Access key ID"), {
      target: { value: "TEST_SES_KEY_TWO" },
    });
    expect(screen.queryByText(AUTO_ADD_LABEL)).toBeNull();

    await discoverAndPickAcmeDomain();

    fireEvent.change(screen.getByLabelText("Secret access key"), {
      target: { value: "test-ses-secret-two" },
    });
    expect(screen.queryByText(AUTO_ADD_LABEL)).toBeNull();

    await discoverAndPickAcmeDomain();

    fireEvent.click(
      screen.getByRole("button", { name: "Start 1-click AWS setup" })
    );
    await screen.findByLabelText("IAM role ARN");
    expect(screen.queryByText(AUTO_ADD_LABEL)).toBeNull();

    fireEvent.change(screen.getByLabelText("IAM role ARN"), {
      target: { value: "arn:aws:iam::123456789012:role/mailquilt-ses-one" },
    });

    await discoverAndPickAcmeDomain();

    fireEvent.change(screen.getByLabelText("IAM role ARN"), {
      target: { value: "arn:aws:iam::123456789012:role/mailquilt-ses-two" },
    });
    expect(screen.queryByText(AUTO_ADD_LABEL)).toBeNull();

    submitConnect();

    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/providers")
    );
    expect({
      addedDomains,
      createdConnections: createdConnections.length,
    }).toStrictEqual({
      addedDomains: [],
      createdConnections: 1,
    });
  });

  it("clears a previously discovered Sending Domain when re-running SES inspection fails", async () => {
    let inspectCalls = 0;
    const createdConnections: unknown[] = [];
    const addedDomains: unknown[] = [];

    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(INSPECT, () => {
        inspectCalls += 1;

        if (inspectCalls === 1) {
          return HttpResponse.json(SES_INSPECTION);
        }

        return HttpResponse.json(
          {
            _tag: "SendFailed",
            detail: "AWS rejected these credentials.",
            provider: "ses",
          },
          { status: 422 }
        );
      }),
      http.post(CONNECTIONS, async ({ request }) => {
        createdConnections.push(await request.json());

        return HttpResponse.json(CREATED_SES, { status: 201 });
      }),
      http.post(DOMAINS, async ({ request }) => {
        addedDomains.push(await request.json());

        return HttpResponse.json(ACME_DOMAIN_HELD, { status: 201 });
      })
    );

    const router = renderWithOrganizations(
      <ConnectPage organization={organization} />
    );

    fireEvent.click(await screen.findByRole("radio", { name: /Amazon SES/u }));
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "SES" },
    });
    await chooseRegion(/Ireland/u);
    fireEvent.change(screen.getByLabelText("Access key ID"), {
      target: { value: "TEST_SES_KEY_ONE" },
    });
    fireEvent.change(screen.getByLabelText("Secret access key"), {
      target: { value: "test-ses-secret-one" },
    });

    await discoverAndPickAcmeDomain();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Check credentials and discover domains",
      })
    );

    await expect(screen.findByText("SES check failed")).resolves.toBeDefined();
    expect(screen.queryByText(AUTO_ADD_LABEL)).toBeNull();

    submitConnect();

    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/providers")
    );
    expect({
      addedDomains,
      createdConnections: createdConnections.length,
    }).toStrictEqual({
      addedDomains: [],
      createdConnections: 1,
    });
  });

  it("discovers and auto-fills Cloudflare Account ID from a token", async () => {
    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(INSPECT, () =>
        HttpResponse.json({
          accountLookupAllowed: true,
          accounts: [
            {
              id: "023e105f4ecef8ad9ca31a8372d0c353",
              name: "Acme Cloudflare",
            },
          ],
          provider: "cloudflare",
          selectedAccountId: "023e105f4ecef8ad9ca31a8372d0c353",
          sendingReady: true,
        })
      )
    );

    renderWithOrganizations(<ConnectPage organization={organization} />);

    fireEvent.click(
      await screen.findByRole("radio", { name: /Cloudflare Email/u })
    );
    fireEvent.change(
      screen.getByLabelText("API token", { selector: "input" }),
      {
        target: { value: "cf_valid_token_12345" },
      }
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Find account and check token" })
    );

    await waitFor(() => {
      expect(screen.getByLabelText("Account ID")).toHaveProperty(
        "value",
        "023e105f4ecef8ad9ca31a8372d0c353"
      );
    });
    await expect(
      screen.findByText(
        "Acme Cloudflare selected and Email Sending token verified."
      )
    ).resolves.toBeDefined();
  });

  it("shows detected Cloudflare DNS host on DomainPage and runs preview-then-apply in CloudflareDnsDialog", async () => {
    const domainWithHost = {
      ...ACME_DOMAIN_HELD,
      check: {
        ...ACME_DOMAIN_HELD.check,
        dnsHost: "cloudflare" as const,
        dnsZoneApex: "acme.example" as const,
      },
    };

    const dnsModes: string[] = [];

    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.get(DOMAINS, () => HttpResponse.json([domainWithHost])),
      http.get(`${DOMAINS}/:sendingDomainId`, () =>
        HttpResponse.json(domainWithHost)
      ),
      http.post(CLOUDFLARE_DNS, async ({ request }) => {
        const body = decodeMode(await request.json());

        dnsModes.push(body.mode);

        if (body.mode === "preview") {
          return HttpResponse.json({
            actions: [
              {
                action: "create",
                content: "v=DMARC1; p=none;",
                name: "_dmarc.acme.example",
                priority: null,
                reason: "Missing DMARC record will be created with p=none.",
                type: "TXT",
              },
            ],
            mode: "preview",
            zoneName: "acme.example",
          });
        }

        return HttpResponse.json({
          actions: [
            {
              action: "create",
              content: "v=DMARC1; p=none;",
              name: "_dmarc.acme.example",
              priority: null,
              reason: "Created DMARC record.",
              type: "TXT",
            },
          ],
          appliedCount: 1,
          domain: domainWithHost,
          mode: "apply",
          skippedCount: 0,
          zoneName: "acme.example",
        });
      })
    );

    renderWithOrganizations(
      <DomainPage
        organization={organization}
        sendingDomainId={SendingDomainIdSchema.make(domainWithHost.id)}
      />
    );

    await expect(
      screen.findByText(/DNS hosted on Cloudflare/u)
    ).resolves.toBeDefined();

    fireEvent.click(
      screen.getByRole("button", { name: "Add records to Cloudflare" })
    );

    const tokenField = await screen.findByLabelText(
      "One-time Cloudflare API token"
    );

    fireEvent.change(tokenField, { target: { value: "cf_ephemeral_token" } });
    fireEvent.submit(tokenField.closest("form") ?? document.body);

    await expect(
      screen.findByText("Planned changes for zone acme.example")
    ).resolves.toBeDefined();

    fireEvent.submit(tokenField.closest("form") ?? document.body);

    await expect(
      screen.findByText("Cloudflare DNS updated")
    ).resolves.toBeDefined();
    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "Add records to Cloudflare" })
      ).toBeNull();
    });
    expect(dnsModes).toStrictEqual(["preview", "apply"]);
  });
});
