import { Organization, SendingDomainIdSchema } from "@repo/domain";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { Deferred, Effect, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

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
  defaultForTransactional: false,
  emailsPerMinute: null,
  from: { email: "news@acme.example", name: null },
  id: "pcn_01h455vb4pex5vsknk084sn02r",
  name: "SES",
  provider: "ses",
  ses: {
    authMode: "access-key",
    configurationSetName: null,
    productionAccessEnabled: null,
    region: "eu-west-2",
    roleArn: null,
    snsConfirmedAt: null,
  },
};

const CREATED_SES_ROLE = {
  createdAt: "2026-12-08T10:05:00.000Z",
  defaultForCampaigns: false,
  defaultForTransactional: false,
  emailsPerMinute: null,
  from: { email: "news@acme.example", name: null },
  id: "pcn_01h455vb4pex5vsknk084sn02t",
  name: "SES",
  provider: "ses",
  ses: {
    authMode: "iam-role",
    configurationSetName: "mailquilt-events",
    productionAccessEnabled: null,
    region: "eu-west-1",
    roleArn: "arn:aws:iam::123456789012:role/mailquilt-ses-two",
    snsConfirmedAt: null,
  },
};

const AUTO_ADD_LABEL =
  /Also add acme\.example to Domains with its 3 discovered DKIM selectors/u;

const EXPIRED_SESSION_MESSAGE =
  "This AWS setup session expired. Start a new one and try again.";

const NOT_FOUND_SESSION_MESSAGE =
  "This AWS setup session wasn’t found. Start a new one and try again.";

const makeSesSetupSession = ({
  authMode,
  id,
  snsConfirmedAt = "2026-12-08T10:02:00.000Z",
}: {
  readonly authMode: "access-key" | "iam-role";
  readonly id: string;
  readonly snsConfirmedAt?: string | null;
}) => ({
  authMode,
  cloudFormationQuickCreateUrl:
    "https://eu-west-1.console.aws.amazon.com/cloudformation/home?region=eu-west-1#/stacks/quickcreate?stackName=mailquilt",
  configurationSetName: "mailquilt-events",
  createdAt: "2026-12-08T10:00:00.000Z",
  expiresAt: "2026-12-09T10:00:00.000Z",
  id,
  providerConnectionId: "pcn_01h455vb4pex5vsknk084sn02t",
  region: "eu-west-1",
  snsConfirmedAt,
});

const DEFAULT_INSTANCE_STATUS = http.get("*/api/instance", () =>
  HttpResponse.json({
    hosted: false,
    imageUploadsEnabled: false,
    magicLinkEnabled: true,
    publicPagesOrigin: null,
    setUp: true,
    signUp: "closed",
    socialProviders: { github: false, google: false },
    telemetryEnvDisabled: false,
    trackingCnameTarget: null,
    turnstileSiteKey: null,
  })
);

const END_ANCHOR = /\$$/u;

const chooseProvider = async (name: RegExp) => {
  const matcher = new RegExp(name.source.replace(END_ANCHOR, ""), name.flags);

  fireEvent.click(await screen.findByRole("radio", { name: matcher }));
};

const startSesSetupInIreland = async () => {
  await chooseProvider(/^Amazon SES$/u);
  await chooseRegion(/Ireland/u);
  fireEvent.click(
    screen.getByRole("button", { name: "Start 1-click AWS setup" })
  );
};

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
  beforeEach(() => {
    sessionStorage.clear();
    server.use(DEFAULT_INSTANCE_STATUS);
  });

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

    await chooseProvider(/^SMTP server$/u);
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

    await chooseProvider(/^Amazon SES$/u);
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

    await chooseProvider(/^Amazon SES$/u);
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

    await chooseProvider(/^Amazon SES$/u);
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

    await chooseProvider(/^Amazon SES$/u);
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

  it("fills Cloudflare Email SMTP settings from the one-click preset", async () => {
    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([]))
    );

    renderWithOrganizations(<ConnectPage organization={organization} />);

    await chooseProvider(/^SMTP server$/u);
    fireEvent.click(
      await screen.findByRole("button", { name: "Cloudflare Email" })
    );

    expect({
      host: screen.getByLabelText<HTMLInputElement>("Host").value,
      name: screen.getByLabelText<HTMLInputElement>("Name").value,
      port: screen.getByLabelText<HTMLInputElement>("Port").value,
      tlsChecked: screen
        .getByRole("radio", { name: /^TLS\b/u })
        .getAttribute("aria-checked"),
      username: screen.getByLabelText<HTMLInputElement>("Username").value,
    }).toStrictEqual({
      host: "smtp.mx.cloudflare.net",
      name: "Cloudflare Email",
      port: "465",
      tlsChecked: "true",
      username: "api_token",
    });
    expect(
      screen.getByText(
        "Username is always api_token; password is a Cloudflare API token with Email Sending: Edit."
      )
    ).toBeDefined();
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

  it("clears an active iam-role setup session and restores access-key fields when creating a connection fails with SesSetupSessionExpired or SesSetupSessionNotFound", async () => {
    const sessionIds = [
      "pss_01h455vb4pex5vsknk084sn031",
      "pss_01h455vb4pex5vsknk084sn032",
      "pss_01h455vb4pex5vsknk084sn033",
    ] as const;

    let sessionCount = 0;
    let createCalls = 0;

    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(SES_SESSIONS, () => {
        const id = sessionIds[sessionCount] ?? sessionIds[0];

        sessionCount += 1;

        return HttpResponse.json(
          makeSesSetupSession({
            authMode: "iam-role",
            id,
          }),
          { status: 201 }
        );
      }),
      http.get(`${SES_SESSIONS}/:setupSessionId`, ({ params }) =>
        HttpResponse.json(
          makeSesSetupSession({
            authMode: "iam-role",
            id: String(params.setupSessionId),
          })
        )
      ),
      http.post(INSPECT, () => HttpResponse.json(SES_INSPECTION)),
      http.post(CONNECTIONS, () => {
        createCalls += 1;

        if (createCalls === 1) {
          return HttpResponse.json(
            { _tag: "SesSetupSessionExpired" },
            { status: 409 }
          );
        }

        return HttpResponse.json(
          { _tag: "SesSetupSessionNotFound" },
          { status: 404 }
        );
      })
    );

    renderWithOrganizations(<ConnectPage organization={organization} />);

    await startSesSetupInIreland();
    await screen.findByLabelText("IAM role ARN");

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "SES Hosted" },
    });
    fireEvent.change(screen.getByLabelText("IAM role ARN"), {
      target: { value: "arn:aws:iam::123456789012:role/mailquilt-ses" },
    });

    await discoverAndPickAcmeDomain();
    submitConnect();

    await screen.findByText(EXPIRED_SESSION_MESSAGE);
    expect({
      accessKeyId: screen.queryByLabelText("Access key ID") !== null,
      autoAddDomain: screen.queryByText(AUTO_ADD_LABEL),
      roleArn: screen.queryByLabelText("IAM role ARN"),
      secretAccessKey: screen.queryByLabelText("Secret access key") !== null,
      startButton:
        screen.queryByRole("button", { name: "Start 1-click AWS setup" }) !==
        null,
    }).toStrictEqual({
      accessKeyId: true,
      autoAddDomain: null,
      roleArn: null,
      secretAccessKey: true,
      startButton: true,
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Start 1-click AWS setup" })
    );
    await screen.findByLabelText("IAM role ARN");
    expect(screen.queryByText(EXPIRED_SESSION_MESSAGE)).toBeNull();

    submitConnect();

    await screen.findByText(NOT_FOUND_SESSION_MESSAGE);
    expect({
      accessKeyId: screen.queryByLabelText("Access key ID") !== null,
      roleArn: screen.queryByLabelText("IAM role ARN"),
      startButton:
        screen.queryByRole("button", { name: "Start 1-click AWS setup" }) !==
        null,
    }).toStrictEqual({
      accessKeyId: true,
      roleArn: null,
      startButton: true,
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Start 1-click AWS setup" })
    );
    await screen.findByLabelText("IAM role ARN");
    expect(screen.queryByText(NOT_FOUND_SESSION_MESSAGE)).toBeNull();
  });

  it("drops a dead access-key setupSessionId after SesSetupSessionExpired so resubmitting with access keys succeeds", async () => {
    const CreateSesPayload = Schema.Struct({
      setupSessionId: Schema.optional(Schema.String),
    });

    const submittedSessionIds: (string | undefined)[] = [];

    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(SES_SESSIONS, () =>
        HttpResponse.json(
          makeSesSetupSession({
            authMode: "access-key",
            id: "pss_01h455vb4pex5vsknk084sn034",
          }),
          { status: 201 }
        )
      ),
      http.get(`${SES_SESSIONS}/:setupSessionId`, ({ params }) =>
        HttpResponse.json(
          makeSesSetupSession({
            authMode: "access-key",
            id: String(params.setupSessionId),
          })
        )
      ),
      http.post(CONNECTIONS, async ({ request }) => {
        const body = Schema.decodeUnknownSync(CreateSesPayload)(
          await request.json()
        );

        submittedSessionIds.push(body.setupSessionId);

        if (submittedSessionIds.length === 1) {
          return HttpResponse.json(
            { _tag: "SesSetupSessionExpired" },
            { status: 409 }
          );
        }

        return HttpResponse.json(CREATED_SES, { status: 201 });
      })
    );

    const router = renderWithOrganizations(
      <ConnectPage organization={organization} />
    );

    await startSesSetupInIreland();
    await screen.findByRole("link", {
      name: /Launch CloudFormation in eu-west-1/u,
    });

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "SES Self-hosted" },
    });
    fireEvent.change(screen.getByLabelText("Access key ID"), {
      target: { value: "AKIAIOSFODNN7EXAMPLE" },
    });
    fireEvent.change(screen.getByLabelText("Secret access key"), {
      target: { value: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" },
    });
    fireEvent.change(screen.getByLabelText("From email"), {
      target: { value: "news@acme.example" },
    });

    submitConnect();

    await screen.findByText(EXPIRED_SESSION_MESSAGE);
    expect(
      screen.getByRole("button", { name: "Start 1-click AWS setup" })
    ).toBeDefined();

    submitConnect();

    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/providers")
    );
    expect(submittedSessionIds).toStrictEqual([
      "pss_01h455vb4pex5vsknk084sn034",
      undefined,
    ]);
  });

  it("recovers and preserves the error message when pre-save iam-role inspection fails with SesSetupSessionExpired or SesSetupSessionNotFound", async () => {
    const sessionIds = [
      "pss_01h455vb4pex5vsknk084sn035",
      "pss_01h455vb4pex5vsknk084sn036",
      "pss_01h455vb4pex5vsknk084sn037",
    ] as const;

    let sessionCount = 0;
    let inspectCalls = 0;

    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(SES_SESSIONS, () => {
        const id = sessionIds[sessionCount] ?? sessionIds[0];

        sessionCount += 1;

        return HttpResponse.json(
          makeSesSetupSession({
            authMode: "iam-role",
            id,
          }),
          { status: 201 }
        );
      }),
      http.get(`${SES_SESSIONS}/:setupSessionId`, ({ params }) =>
        HttpResponse.json(
          makeSesSetupSession({
            authMode: "iam-role",
            id: String(params.setupSessionId),
          })
        )
      ),
      http.post(INSPECT, () => {
        inspectCalls += 1;

        if (inspectCalls === 1) {
          return HttpResponse.json(
            { _tag: "SesSetupSessionExpired" },
            { status: 409 }
          );
        }

        return HttpResponse.json(
          { _tag: "SesSetupSessionNotFound" },
          { status: 404 }
        );
      })
    );

    renderWithOrganizations(<ConnectPage organization={organization} />);

    await startSesSetupInIreland();
    await screen.findByLabelText("IAM role ARN");

    fireEvent.change(screen.getByLabelText("IAM role ARN"), {
      target: { value: "arn:aws:iam::123456789012:role/mailquilt-ses" },
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: "Check credentials and discover domains",
      })
    );

    await screen.findByText(EXPIRED_SESSION_MESSAGE);
    expect({
      accessKeyId: screen.queryByLabelText("Access key ID") !== null,
      roleArn: screen.queryByLabelText("IAM role ARN"),
      startButton:
        screen.queryByRole("button", { name: "Start 1-click AWS setup" }) !==
        null,
    }).toStrictEqual({
      accessKeyId: true,
      roleArn: null,
      startButton: true,
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Start 1-click AWS setup" })
    );
    await screen.findByLabelText("IAM role ARN");
    expect(screen.queryByText(EXPIRED_SESSION_MESSAGE)).toBeNull();

    fireEvent.click(
      screen.getByRole("button", {
        name: "Check credentials and discover domains",
      })
    );

    await screen.findByText(NOT_FOUND_SESSION_MESSAGE);
    expect({
      accessKeyId: screen.queryByLabelText("Access key ID") !== null,
      startButton:
        screen.queryByRole("button", { name: "Start 1-click AWS setup" }) !==
        null,
    }).toStrictEqual({
      accessKeyId: true,
      startButton: true,
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Start 1-click AWS setup" })
    );
    await screen.findByLabelText("IAM role ARN");
    expect(screen.queryByText(NOT_FOUND_SESSION_MESSAGE)).toBeNull();
  });

  it("clears the setup session when polling returns SesSetupSessionNotFound, and keeps the session with Check again on transient polling errors", async () => {
    let sessionCount = 0;
    let transientPolls = 0;

    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(SES_SESSIONS, () => {
        sessionCount += 1;

        return HttpResponse.json(
          makeSesSetupSession({
            authMode: "iam-role",
            id:
              sessionCount === 1
                ? "pss_01h455vb4pex5vsknk084sn038"
                : "pss_01h455vb4pex5vsknk084sn039",
            snsConfirmedAt: null,
          }),
          { status: 201 }
        );
      }),
      http.get(`${SES_SESSIONS}/:setupSessionId`, ({ params }) => {
        const id = String(params.setupSessionId);

        if (id === "pss_01h455vb4pex5vsknk084sn038") {
          return HttpResponse.json(
            { _tag: "SesSetupSessionNotFound" },
            { status: 404 }
          );
        }

        transientPolls += 1;

        if (transientPolls === 1) {
          return HttpResponse.json(
            { _tag: "RateLimited", retryAfterSeconds: 30 },
            { status: 429 }
          );
        }

        return HttpResponse.json(
          makeSesSetupSession({
            authMode: "iam-role",
            id,
            snsConfirmedAt: "2026-12-08T10:03:00.000Z",
          })
        );
      })
    );

    renderWithOrganizations(<ConnectPage organization={organization} />);

    await startSesSetupInIreland();

    await screen.findByText(NOT_FOUND_SESSION_MESSAGE);
    expect({
      accessKeyId: screen.queryByLabelText("Access key ID") !== null,
      checkAgain: screen.queryByRole("button", { name: "Check again" }),
      startButton:
        screen.queryByRole("button", { name: "Start 1-click AWS setup" }) !==
        null,
    }).toStrictEqual({
      accessKeyId: true,
      checkAgain: null,
      startButton: true,
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Start 1-click AWS setup" })
    );

    await screen.findByRole("button", { name: "Check again" });
    expect({
      launchLink:
        screen.queryByRole("link", {
          name: /Launch CloudFormation in eu-west-1/u,
        }) !== null,
      notFoundBanner: screen.queryByText(NOT_FOUND_SESSION_MESSAGE),
      roleArn: screen.queryByLabelText("IAM role ARN") !== null,
      startOver: screen.queryByRole("button", { name: "Start over" }) !== null,
    }).toStrictEqual({
      launchLink: true,
      notFoundBanner: null,
      roleArn: true,
      startOver: true,
    });

    fireEvent.click(screen.getByRole("button", { name: "Check again" }));

    await expect(
      screen.findByText("SNS bounce notifications confirmed")
    ).resolves.toBeDefined();
  });

  it("resets an active setup session with Start over while waiting or SNS-confirmed, clears discovered domains, and moves focus to Start 1-click AWS setup", async () => {
    let sessionCount = 0;

    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(SES_SESSIONS, () => {
        sessionCount += 1;

        return HttpResponse.json(
          makeSesSetupSession({
            authMode: "iam-role",
            id:
              sessionCount === 1
                ? "pss_01h455vb4pex5vsknk084sn040"
                : "pss_01h455vb4pex5vsknk084sn041",
            snsConfirmedAt:
              sessionCount === 1 ? null : "2026-12-08T10:02:00.000Z",
          }),
          { status: 201 }
        );
      }),
      http.get(`${SES_SESSIONS}/:setupSessionId`, ({ params }) => {
        const id = String(params.setupSessionId);

        return HttpResponse.json(
          makeSesSetupSession({
            authMode: "iam-role",
            id,
            snsConfirmedAt:
              id === "pss_01h455vb4pex5vsknk084sn040"
                ? null
                : "2026-12-08T10:02:00.000Z",
          })
        );
      }),
      http.post(INSPECT, () => HttpResponse.json(SES_INSPECTION))
    );

    renderWithOrganizations(<ConnectPage organization={organization} />);

    await startSesSetupInIreland();
    await screen.findByText("Waiting for SNS confirmation…");
    expect(screen.getByLabelText("IAM role ARN")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Start over" }));

    const startAfterWaiting = await screen.findByRole("button", {
      name: "Start 1-click AWS setup",
    });

    expect({
      accessKeyId: screen.queryByLabelText("Access key ID") !== null,
      focusedStart: document.activeElement === startAfterWaiting,
      roleArn: screen.queryByLabelText("IAM role ARN"),
    }).toStrictEqual({
      accessKeyId: true,
      focusedStart: true,
      roleArn: null,
    });

    fireEvent.click(startAfterWaiting);
    await screen.findByText("SNS bounce notifications confirmed");

    fireEvent.change(screen.getByLabelText("IAM role ARN"), {
      target: { value: "arn:aws:iam::123456789012:role/mailquilt-ses" },
    });
    await discoverAndPickAcmeDomain();

    fireEvent.click(screen.getByRole("button", { name: "Start over" }));

    const startAfterConfirmed = await screen.findByRole("button", {
      name: "Start 1-click AWS setup",
    });

    expect({
      accessKeyId: screen.queryByLabelText("Access key ID") !== null,
      autoAddDomain: screen.queryByText(AUTO_ADD_LABEL),
      configSet: screen.getByLabelText<HTMLInputElement>(
        "Configuration set (optional)"
      ).value,
      focusedStart: document.activeElement === startAfterConfirmed,
    }).toStrictEqual({
      accessKeyId: true,
      autoAddDomain: null,
      configSet: "",
      focusedStart: true,
    });
  });

  it("recovers focus to Start 1-click AWS setup when IAM role ARN unmounts on Enter-submit or polling expiry, and drops superseded in-flight inspections", async () => {
    const sessionIds = [
      "pss_01h455vb4pex5vsknk084sn050",
      "pss_01h455vb4pex5vsknk084sn051",
      "pss_01h455vb4pex5vsknk084sn052",
    ] as const;

    let sessionCount = 0;
    const deferredInspect = Deferred.makeUnsafe<Response>();
    const deferredExpiredPoll = Deferred.makeUnsafe<Response>();

    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(SES_SESSIONS, () => {
        const id = sessionIds[sessionCount] ?? sessionIds[2];

        sessionCount += 1;

        return HttpResponse.json(
          makeSesSetupSession({
            authMode: "iam-role",
            id,
            snsConfirmedAt: null,
          }),
          { status: 201 }
        );
      }),
      http.get(`${SES_SESSIONS}/:setupSessionId`, async ({ params }) => {
        const id = String(params.setupSessionId);

        if (id === sessionIds[2]) {
          return await Effect.runPromise(Deferred.await(deferredExpiredPoll));
        }

        return HttpResponse.json(
          makeSesSetupSession({
            authMode: "iam-role",
            id,
            snsConfirmedAt: null,
          })
        );
      }),
      http.post(CONNECTIONS, () =>
        HttpResponse.json(
          {
            _tag: "SesSetupSessionExpired",
            setupSessionId: sessionIds[0],
          },
          { status: 409 }
        )
      ),
      http.post(
        INSPECT,
        async () => await Effect.runPromise(Deferred.await(deferredInspect))
      )
    );

    renderWithOrganizations(<ConnectPage organization={organization} />);

    await startSesSetupInIreland();
    await screen.findByText("Waiting for SNS confirmation…");

    const roleInput = screen.getByLabelText<HTMLInputElement>("IAM role ARN");

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "SES Role" },
    });
    fireEvent.change(screen.getByLabelText("From email"), {
      target: { value: "news@acme.example" },
    });
    fireEvent.change(roleInput, {
      target: { value: "arn:aws:iam::123456789012:role/mailquilt-ses" },
    });
    roleInput.focus();

    const formElement = roleInput.closest("form");

    if (formElement === null) {
      throw new Error("Expected IAM role input to belong to a form");
    }

    fireEvent.submit(formElement);

    const startAfterCreateExpiry = await screen.findByRole("button", {
      name: "Start 1-click AWS setup",
    });

    expect({
      configSet: screen.getByLabelText<HTMLInputElement>(
        "Configuration set (optional)"
      ).value,
      focusedStart: document.activeElement === startAfterCreateExpiry,
    }).toStrictEqual({
      configSet: "",
      focusedStart: true,
    });

    fireEvent.click(startAfterCreateExpiry);
    await screen.findByText("Waiting for SNS confirmation…");

    const roleInputSecond =
      screen.getByLabelText<HTMLInputElement>("IAM role ARN");

    fireEvent.change(roleInputSecond, {
      target: { value: "arn:aws:iam::123456789012:role/mailquilt-ses" },
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: "Check credentials and discover domains",
      })
    );
    fireEvent.click(screen.getByRole("button", { name: "Start over" }));

    const startAfterReset = await screen.findByRole("button", {
      name: "Start 1-click AWS setup",
    });

    Deferred.doneUnsafe(
      deferredInspect,
      Effect.succeed(HttpResponse.json(SES_INSPECTION))
    );

    await waitFor(() => {
      expect(screen.queryByText(/AWS credentials verified/u)).toBeNull();
    });

    fireEvent.click(startAfterReset);

    const roleInputThird =
      await screen.findByLabelText<HTMLInputElement>("IAM role ARN");

    roleInputThird.focus();

    Deferred.doneUnsafe(
      deferredExpiredPoll,
      Effect.succeed(
        HttpResponse.json(
          {
            _tag: "SesSetupSessionNotFound",
            setupSessionId: sessionIds[2],
          },
          { status: 404 }
        )
      )
    );

    const startAfterPollExpiry = await screen.findByRole("button", {
      name: "Start 1-click AWS setup",
    });

    expect(document.activeElement).toBe(startAfterPollExpiry);
  });

  it("discovers Mailgun domains with DKIM selectors and auto-adds the picked domain on connect", async () => {
    let createdDomainPayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(INSPECT, () =>
        HttpResponse.json({
          canConfigureWebhooks: true,
          canListDomains: true,
          domains: [
            {
              dkimSelectors: ["k1", "pic"],
              domain: "mg.acme.example",
              state: "active",
              verified: true,
            },
          ],
          provider: "mailgun",
          region: "us",
        })
      ),
      http.post(CONNECTIONS, () =>
        HttpResponse.json(
          {
            createdAt: "2026-12-20T09:00:00.000Z",
            defaultForCampaigns: true,
            defaultForTransactional: true,
            emailsPerMinute: null,
            from: { email: "news@mg.acme.example", name: null },
            id: "pcn_01h455vb4pex5vsknk084sn02w",
            mailgun: {
              domain: "mg.acme.example",
              region: "us",
              webhookConfigured: true,
            },
            name: "Mailgun",
            provider: "mailgun",
          },
          { status: 201 }
        )
      ),
      http.post(DOMAINS, async ({ request }) => {
        createdDomainPayload = await request.json();

        return HttpResponse.json(
          {
            check: null,
            createdAt: "2026-12-20T09:00:00.000Z",
            dkimSelectors: ["k1", "pic"],
            domain: "mg.acme.example",
            id: "sdm_01h455vb4pex5vsknk084sn02w",
            returnPath: null,
          },
          { status: 201 }
        );
      })
    );

    renderWithOrganizations(<ConnectPage organization={organization} />);

    await chooseProvider(/^Mailgun$/u);
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Mailgun" },
    });
    fireEvent.change(
      screen.getByLabelText("Mailgun API key", { selector: "input" }),
      { target: { value: "test-key-aaaa" } }
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Check key and discover domains" })
    );

    const domainButton = await screen.findByRole("button", {
      name: "mg.acme.example",
    });

    fireEvent.click(domainButton);

    expect(
      screen.getByLabelText<HTMLInputElement>("Sending domain").value
    ).toBe("mg.acme.example");
    expect(screen.getByLabelText<HTMLInputElement>("From email").value).toBe(
      "news@mg.acme.example"
    );
    expect(
      screen.getByRole("checkbox", {
        name: /Also add mg\.acme\.example to Domains with its 2 discovered DKIM selectors/u,
      })
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Connect" }));

    await waitFor(() => {
      expect(createdDomainPayload).toStrictEqual({
        dkimSelectors: ["k1", "pic"],
        domain: "mg.acme.example",
      });
    });

    await screen.findByText("Domain added");
    expect(screen.getByRole("button", { name: "View domain" })).toBeTruthy();
  });

  it("shows a calm Domain sending key detected notice when Mailgun inspection cannot list domains or configure webhooks", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(INSPECT, () =>
        HttpResponse.json({
          canConfigureWebhooks: false,
          canListDomains: false,
          domains: [],
          provider: "mailgun",
          region: "eu",
        })
      )
    );

    renderWithOrganizations(<ConnectPage organization={organization} />);

    await chooseProvider(/^Mailgun$/u);
    fireEvent.change(
      screen.getByLabelText("Mailgun API key", { selector: "input" }),
      { target: { value: "test-key-bbbb" } }
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Check key and discover domains" })
    );

    await screen.findByText("Domain sending key detected");
    expect(
      screen.getByText("Manual webhook setup after connecting")
    ).toBeTruthy();
  });

  it("discovers Postmark server streams, creates a Broadcast stream in 1 click, and selects it automatically", async () => {
    let createStreamPayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(INSPECT, () =>
        HttpResponse.json({
          canConfigureWebhooks: true,
          hasBroadcastStream: false,
          provider: "postmark",
          serverName: "Acme Mail",
          streams: [
            {
              id: "outbound",
              name: "Default Transactional Stream",
              streamType: "transactional",
              unsubscribeHandling: "none",
            },
          ],
        })
      ),
      http.post(
        `${CONNECTIONS}/postmark/broadcast-stream`,
        async ({ request }) => {
          createStreamPayload = await request.json();

          return HttpResponse.json(
            {
              id: "broadcast",
              name: "Broadcasts",
              streamType: "broadcast",
              unsubscribeHandling: "postmark",
            },
            { status: 201 }
          );
        }
      )
    );

    renderWithOrganizations(<ConnectPage organization={organization} />);

    await chooseProvider(/^Postmark$/u);
    fireEvent.change(
      screen.getByLabelText("Server API token", { selector: "input" }),
      { target: { value: "test-pm-aaaa" } }
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Check token and discover streams" })
    );

    await screen.findByText(
      "Postmark server “Acme Mail” verified. Automatic webhook setup is ready."
    );
    expect(
      screen.getByRole("button", { name: "outbound (Transactional)" })
    ).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: "Create Broadcast stream" })
    );

    const broadcastChip = await screen.findByRole("button", {
      name: "broadcast (Broadcast)",
    });

    expect(createStreamPayload).toStrictEqual({
      credentials: { serverToken: "test-pm-aaaa" },
    });
    expect(
      screen.getByLabelText<HTMLInputElement>("Message stream ID").value
    ).toBe("broadcast");
    expect(document.activeElement).toBe(broadcastChip);
    expect(
      screen.getByText(
        "This Broadcast stream uses Postmark’s default unsubscribe footer and header. Mailquilt syncs Postmark unsubscribes back automatically, or ask Postmark Support to enable “Manage unsubscribes on your own” on this stream to use only Mailquilt’s unsubscribe link."
      )
    ).toBeTruthy();
  });

  it("shows the Postmark unsubscribe notice for default Broadcast streams and hides it for Custom mode", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(INSPECT, () =>
        HttpResponse.json({
          canConfigureWebhooks: true,
          hasBroadcastStream: true,
          provider: "postmark",
          serverName: "Acme Mail",
          streams: [
            {
              id: "broadcast-default",
              name: "Broadcast Default",
              streamType: "broadcast",
              unsubscribeHandling: "postmark",
            },
            {
              id: "broadcast-custom",
              name: "Broadcast Custom",
              streamType: "broadcast",
              unsubscribeHandling: "custom",
            },
          ],
        })
      )
    );

    renderWithOrganizations(<ConnectPage organization={organization} />);

    await chooseProvider(/^Postmark$/u);
    fireEvent.change(
      screen.getByLabelText("Server API token", { selector: "input" }),
      { target: { value: "test-pm-aaaa" } }
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Check token and discover streams" })
    );

    const noticeText =
      "This Broadcast stream uses Postmark’s default unsubscribe footer and header. Mailquilt syncs Postmark unsubscribes back automatically, or ask Postmark Support to enable “Manage unsubscribes on your own” on this stream to use only Mailquilt’s unsubscribe link.";

    await screen.findByText(noticeText);

    fireEvent.click(
      screen.getByRole("button", { name: "broadcast-custom (Broadcast)" })
    );

    expect(screen.queryByText(noticeText)).toBeNull();
  });

  it("discovers authenticated SendGrid domains and auto-adds the selected domain on connect", async () => {
    let createdDomainPayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(INSPECT, () =>
        HttpResponse.json({
          canConfigureWebhooks: true,
          canListDomains: true,
          canSend: true,
          domains: [
            {
              dkimSelectors: ["s1", "s2"],
              domain: "sg.acme.example",
              verified: true,
            },
          ],
          provider: "sendgrid",
        })
      ),
      http.post(CONNECTIONS, () =>
        HttpResponse.json(
          {
            createdAt: "2026-12-20T09:00:00.000Z",
            defaultForCampaigns: true,
            defaultForTransactional: true,
            emailsPerMinute: null,
            from: { email: "news@sg.acme.example", name: null },
            id: "pcn_01h455vb4pex5vsknk084sn02y",
            name: "SendGrid",
            provider: "sendgrid",
            sendgrid: {
              webhookConfigured: true,
              webhookId: "wh_sg_1",
            },
          },
          { status: 201 }
        )
      ),
      http.post(DOMAINS, async ({ request }) => {
        createdDomainPayload = await request.json();

        return HttpResponse.json(
          {
            check: null,
            createdAt: "2026-12-20T09:00:00.000Z",
            dkimSelectors: ["s1", "s2"],
            domain: "sg.acme.example",
            id: "sdm_01h455vb4pex5vsknk084sn02y",
            returnPath: null,
          },
          { status: 201 }
        );
      })
    );

    renderWithOrganizations(<ConnectPage organization={organization} />);

    await chooseProvider(/^SendGrid$/u);
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "SendGrid" },
    });
    fireEvent.change(
      screen.getByLabelText("SendGrid API key", { selector: "input" }),
      { target: { value: "test-sg-aaaa" } }
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Check key and discover domains" })
    );

    const domainButton = await screen.findByRole("button", {
      name: "sg.acme.example",
    });

    fireEvent.click(domainButton);

    expect(screen.getByLabelText<HTMLInputElement>("From email").value).toBe(
      "news@sg.acme.example"
    );
    expect(
      screen.getByRole("checkbox", {
        name: /Also add sg\.acme\.example to Domains with its 2 discovered DKIM selectors/u,
      })
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Connect" }));

    await waitFor(() => {
      expect(createdDomainPayload).toStrictEqual({
        dkimSelectors: ["s1", "s2"],
        domain: "sg.acme.example",
      });
    });
  });

  it("shows Send-only API key detected when SendGrid key lacks webhook and domain scopes, and warns when mail.send is missing", async () => {
    let callCount = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(INSPECT, () => {
        callCount += 1;

        if (callCount === 1) {
          return HttpResponse.json({
            canConfigureWebhooks: false,
            canListDomains: false,
            canSend: true,
            domains: [],
            provider: "sendgrid",
          });
        }

        return HttpResponse.json({
          canConfigureWebhooks: false,
          canListDomains: false,
          canSend: false,
          domains: [],
          provider: "sendgrid",
        });
      })
    );

    renderWithOrganizations(<ConnectPage organization={organization} />);

    await chooseProvider(/^SendGrid$/u);
    fireEvent.change(
      screen.getByLabelText("SendGrid API key", { selector: "input" }),
      { target: { value: "test-sg-bbbb" } }
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Check key and discover domains" })
    );

    await screen.findByText("Send-only API key detected");
    expect(
      screen.getByText("Manual webhook setup after connecting")
    ).toBeTruthy();

    fireEvent.change(
      screen.getByLabelText("SendGrid API key", { selector: "input" }),
      { target: { value: "test-sg-cccc" } }
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Check key and discover domains" })
    );

    await screen.findByText("API key cannot send email");
  });

  it("syncs the guided SES sending domain field into the CloudFormation session payload and shows 3-step Outputs instructions", async () => {
    const payloads: unknown[] = [];

    const session = makeSesSetupSession({
      authMode: "access-key",
      id: "pss_01h455vb4pex5vsknk084sn02z",
    });

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.post(SES_SESSIONS, async ({ request }) => {
        payloads.push(await request.json());

        return HttpResponse.json(session, { status: 201 });
      }),
      http.get(`${SES_SESSIONS}/:setupSessionId`, () =>
        HttpResponse.json(session)
      )
    );

    renderWithOrganizations(<ConnectPage organization={organization} />);

    await chooseProvider(/^Amazon SES$/u);
    await chooseRegion(/Ireland/u);

    fireEvent.change(screen.getByLabelText("Sending domain (optional)"), {
      target: { value: "fernhill.example" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Start 1-click AWS setup" })
    );

    await screen.findByRole("link", {
      name: /Launch CloudFormation in eu-west-1/iu,
    });
    expect(payloads).toStrictEqual([
      {
        domain: "fernhill.example",
        region: "eu-west-1",
      },
    ]);
    expect(document.body.textContent).toContain("CREATE_COMPLETE");
    expect(document.body.textContent).toContain("Outputs");
    expect(screen.getByLabelText("From email")).toHaveProperty(
      "value",
      "news@fernhill.example"
    );
  });

  it("allows clearing the guided SES sending domain field and omits domain from the session payload", async () => {
    const payloads: unknown[] = [];

    const session = makeSesSetupSession({
      authMode: "access-key",
      id: "pss_01h455vb4pex5vsknk084sn02y",
    });

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.post(SES_SESSIONS, async ({ request }) => {
        payloads.push(await request.json());

        return HttpResponse.json(session, { status: 201 });
      }),
      http.get(`${SES_SESSIONS}/:setupSessionId`, () =>
        HttpResponse.json(session)
      )
    );

    renderWithOrganizations(<ConnectPage organization={organization} />);

    await chooseProvider(/^Amazon SES$/u);
    await chooseRegion(/Ireland/u);

    const domainInput = screen.getByLabelText("Sending domain (optional)");

    fireEvent.change(domainInput, { target: { value: "fernhill.example" } });
    fireEvent.change(domainInput, { target: { value: "" } });

    expect(domainInput).toHaveProperty("value", "");
    expect(screen.getByLabelText("From email")).toHaveProperty("value", "");

    fireEvent.click(
      screen.getByRole("button", { name: "Start 1-click AWS setup" })
    );

    await screen.findByRole("link", {
      name: /Launch CloudFormation in eu-west-1/iu,
    });
    expect(payloads).toStrictEqual([{ region: "eu-west-1" }]);
  });

  it("offers Switch to native Postmark when selecting the Postmark SMTP preset and preserves entered name and sender", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([]))
    );

    renderWithOrganizations(<ConnectPage organization={organization} />);

    await chooseProvider(/^SMTP server$/u);
    const nameInput = await screen.findByLabelText<HTMLInputElement>("Name");

    expect(nameInput.getAttribute("placeholder")).toBe("SMTP relay");

    const fromInput = screen.getByLabelText<HTMLInputElement>("From email");

    fireEvent.change(fromInput, { target: { value: "news@acme.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Postmark" }));

    expect(nameInput.value).toBe("Postmark");

    const switchButton = await screen.findByRole("button", {
      name: "Switch to native Postmark",
    });

    fireEvent.click(switchButton);

    await screen.findByLabelText("Server API token", { selector: "input" });
    expect(document.activeElement).not.toBe(document.body);
    expect(screen.getByLabelText<HTMLInputElement>("Name").value).toBe(
      "Postmark"
    );
    expect(screen.getByLabelText<HTMLInputElement>("From email").value).toBe(
      "news@acme.example"
    );
  });

  it("clears SMTP-only fields when switching from an SMTP preset to a native provider", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([]))
    );

    renderWithOrganizations(<ConnectPage organization={organization} />);

    await chooseProvider(/^SMTP server$/u);
    await screen.findByLabelText<HTMLInputElement>("Name");
    fireEvent.change(screen.getByLabelText<HTMLInputElement>("Username"), {
      target: { value: "smtp-user" },
    });
    fireEvent.change(screen.getByLabelText("Password", { selector: "input" }), {
      target: { value: "smtp-secret-123" },
    });
    fireEvent.change(
      screen.getByLabelText<HTMLInputElement>(
        "Most emails a minute (optional)"
      ),
      { target: { value: "120" } }
    );
    fireEvent.click(screen.getByRole("button", { name: "Postmark" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Switch to native Postmark" })
    );

    await screen.findByLabelText("Server API token", { selector: "input" });
    expect(
      screen.getByLabelText<HTMLInputElement>("Most emails a minute (optional)")
        .value
    ).toBe("120");

    await chooseProvider(/^SMTP server$/u);
    expect(screen.getByLabelText<HTMLInputElement>("Host").value).toBe("");
    expect(screen.getByLabelText<HTMLInputElement>("Port").value).toBe("587");
    expect(screen.getByLabelText<HTMLInputElement>("Username").value).toBe("");
    expect(
      screen.getByLabelText<HTMLInputElement>("Password", { selector: "input" })
        .value
    ).toBe("");
  });

  it("renders Mailgun Sending domain below API key discovery", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([]))
    );

    renderWithOrganizations(<ConnectPage organization={organization} />);

    await chooseProvider(/^Mailgun$/u);

    const apiKeyInput = screen.getByLabelText("Mailgun API key", {
      selector: "input",
    });

    const sendingDomainInput = screen.getByLabelText("Sending domain");

    expect(apiKeyInput.compareDocumentPosition(sendingDomainInput)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
  });

  it("validates Mailgun Sending domain and SMTP host client-side before calling inspect", async () => {
    let inspectCalls = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(INSPECT, () => {
        inspectCalls += 1;

        return HttpResponse.json(SES_INSPECTION);
      })
    );

    renderWithOrganizations(<ConnectPage organization={organization} />);

    await chooseProvider(/^Mailgun$/u);
    fireEvent.change(
      screen.getByLabelText("Mailgun API key", { selector: "input" }),
      { target: { value: "key-test" } }
    );
    fireEvent.change(screen.getByLabelText("Sending domain"), {
      target: { value: "not a domain!" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Check key and discover domains" })
    );

    await screen.findByText(/Enter a valid sending domain/u);
    expect(inspectCalls).toBe(0);

    await chooseProvider(/^SMTP server$/u);
    fireEvent.change(screen.getByLabelText("Host"), {
      target: { value: "invalid host!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Verify server" }));

    await screen.findByText("Enter a valid SMTP host and port first.");
    expect(inspectCalls).toBe(0);
  });

  it("clears hidden autoConfigureWebhook when Mailgun inspection reports canConfigureWebhooks false", async () => {
    let createdPayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(INSPECT, () =>
        HttpResponse.json({
          canConfigureWebhooks: false,
          canListDomains: true,
          domains: [
            {
              dkimSelectors: ["k1"],
              domain: "mg.acme.example",
              state: "active",
              verified: true,
            },
          ],
          provider: "mailgun",
          region: "us",
        })
      ),
      http.post("*/api/organizations/:organizationId/sending-domains", () =>
        HttpResponse.json(
          {
            check: null,
            createdAt: "2026-12-20T09:00:00.000Z",
            dkimSelectors: ["k1"],
            domain: "mg.acme.example",
            id: "sdm_01h455vb4pex5vsknk084sn02w",
            returnPath: null,
          },
          { status: 201 }
        )
      ),
      http.post(CONNECTIONS, async ({ request }) => {
        createdPayload = await request.json();

        return HttpResponse.json(
          {
            createdAt: "2026-12-20T09:00:00.000Z",
            defaultForCampaigns: true,
            defaultForTransactional: true,
            emailsPerMinute: null,
            from: { email: "news@mg.acme.example", name: null },
            id: "pcn_01h455vb4pex5vsknk084sn02w",
            mailgun: {
              domain: "mg.acme.example",
              region: "us",
              webhookConfigured: false,
            },
            name: "Mailgun",
            provider: "mailgun",
          },
          { status: 201 }
        );
      })
    );

    renderWithOrganizations(<ConnectPage organization={organization} />);

    await chooseProvider(/^Mailgun$/u);
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Mailgun" },
    });
    fireEvent.change(
      screen.getByLabelText("Mailgun API key", { selector: "input" }),
      { target: { value: "key-domain-only" } }
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Check key and discover domains" })
    );

    await screen.findByText("Manual webhook setup after connecting");
    fireEvent.click(screen.getByRole("button", { name: "mg.acme.example" }));
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));

    await waitFor(() => {
      expect(createdPayload).toBeDefined();
    });

    expect(createdPayload).toMatchObject({
      autoConfigureWebhook: false,
      mailgun: { domain: "mg.acme.example", region: "us" },
    });
  });

  it("drops stale startSession responses and clears errors when the SES Region changes mid-request", async () => {
    const deferredSession = await Effect.runPromise(Deferred.make<Response>());
    let postCount = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.post(SES_SESSIONS, () => {
        postCount += 1;

        if (postCount === 1) {
          return Effect.runPromise(Deferred.await(deferredSession));
        }

        return HttpResponse.json(
          { _tag: "RateLimited", retryAfterSeconds: 10 },
          { status: 429 }
        );
      })
    );

    renderWithOrganizations(<ConnectPage organization={organization} />);

    await chooseProvider(/^Amazon SES$/u);
    await chooseRegion(/Ireland/u);
    fireEvent.click(
      screen.getByRole("button", { name: "Start 1-click AWS setup" })
    );

    await waitFor(() => {
      expect(postCount).toBe(1);
    });

    await chooseRegion(/Virginia|us-east-1/u);

    await Effect.runPromise(
      Deferred.succeed(
        deferredSession,
        HttpResponse.json(
          makeSesSetupSession({
            authMode: "access-key",
            id: "pss_01h455vb4pex5vsknk084sn02z",
          }),
          { status: 201 }
        )
      )
    );

    await waitFor(() => {
      expect(
        screen.queryByRole("link", {
          name: /Launch CloudFormation in eu-west-1/iu,
        })
      ).toBeNull();
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Start 1-click AWS setup" })
    );

    await screen.findByText(/Couldn’t start AWS setup/u);

    await chooseRegion(/Frankfurt|eu-central-1/u);

    await waitFor(() => {
      expect(screen.queryByText(/Couldn’t start AWS setup/u)).toBeNull();
    });
  });

  it("preserves autoConfigureWebhook when replacing a restricted Mailgun key with a full-access key", async () => {
    let inspectCalls = 0;
    let createdPayload: unknown;

    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(INSPECT, () => {
        inspectCalls += 1;

        return HttpResponse.json({
          canConfigureWebhooks: inspectCalls > 1,
          canListDomains: true,
          domains: [
            {
              dkimSelectors: ["k1"],
              domain: "mg.acme.example",
              state: "active",
              verified: true,
            },
          ],
          provider: "mailgun",
          region: "us",
        });
      }),
      http.post(CONNECTIONS, async ({ request }) => {
        createdPayload = await request.json();

        return HttpResponse.json(
          {
            createdAt: "2026-12-20T09:00:00.000Z",
            defaultForCampaigns: true,
            defaultForTransactional: true,
            emailsPerMinute: null,
            from: { email: "news@mg.acme.example", name: null },
            id: "pcn_01h455vb4pex5vsknk084sn099",
            mailgun: {
              domain: "mg.acme.example",
              region: "us",
              webhookConfigured: true,
            },
            name: "Mailgun",
            provider: "mailgun",
          },
          { status: 201 }
        );
      })
    );

    renderWithOrganizations(<ConnectPage organization={organization} />);

    await chooseProvider(/^Mailgun$/u);
    fireEvent.change(
      screen.getByLabelText("Mailgun API key", { selector: "input" }),
      { target: { value: "key-restricted" } }
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Check key and discover domains" })
    );
    await screen.findByText("Manual webhook setup after connecting");

    fireEvent.change(
      screen.getByLabelText("Mailgun API key", { selector: "input" }),
      { target: { value: "key-full-access" } }
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Check key and discover domains" })
    );
    await screen.findByRole("checkbox", {
      name: /Configure bounce and complaint webhooks automatically/u,
    });

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Mailgun" },
    });
    fireEvent.change(screen.getByLabelText("Sending domain"), {
      target: { value: "mg.acme.example" },
    });
    fireEvent.change(screen.getByLabelText("From email"), {
      target: { value: "news@mg.acme.example" },
    });
    fireEvent.submit(
      screen.getByLabelText("Name").closest("form") ?? document.body
    );

    await waitFor(() => {
      expect(createdPayload).toMatchObject({
        autoConfigureWebhook: true,
        provider: "mailgun",
      });
    });
  });

  it("validates non-ASCII and oversized credentials locally before calling inspect", async () => {
    let inspectCalls = 0;

    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(INSPECT, () => {
        inspectCalls += 1;

        return HttpResponse.json({
          canConfigureWebhooks: true,
          canListDomains: true,
          domains: [],
          provider: "mailgun",
          region: "us",
        });
      })
    );

    renderWithOrganizations(<ConnectPage organization={organization} />);

    await chooseProvider(/^Mailgun$/u);
    fireEvent.change(
      screen.getByLabelText("Mailgun API key", { selector: "input" }),
      { target: { value: "key-with-en-dash–bad" } }
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Check key and discover domains" })
    );

    await screen.findByText(
      "Use only printable ASCII characters without line breaks."
    );
    expect(inspectCalls).toBe(0);
    expect(screen.queryByText(/Check your connection/u)).toBeNull();
  });

  it("stops useSesSetupSession polling after a terminal 4xx error", async () => {
    const { act, renderHook } = await import("@testing-library/react");
    const { useSesSetupSession } = await import("./providers-api.ts");
    const { ProviderSetupSessionIdSchema } = await import("@repo/domain");
    const { createTestQueryClient } = await import("../test-query-client.ts");
    const { QueryClientProvider } = await import("@tanstack/react-query");

    const sessionId = ProviderSetupSessionIdSchema.make(
      "pss_01h455vb4pex5vsknk084sn055"
    );

    const queryClient = createTestQueryClient();
    let calls = 0;

    server.use(
      http.get(`${SES_SESSIONS}/:setupSessionId`, () => {
        calls += 1;

        if (calls === 1) {
          return HttpResponse.json(
            makeSesSetupSession({
              authMode: "iam-role",
              id: sessionId,
              snsConfirmedAt: null,
            })
          );
        }

        return HttpResponse.json(
          { _tag: "RateLimited", retryAfterSeconds: 30 },
          { status: 429 }
        );
      })
    );

    vi.useFakeTimers({ shouldAdvanceTime: true });

    try {
      const { result, unmount } = renderHook(
        () => {
          const query = useSesSetupSession(organization.id, sessionId, {
            poll: true,
          });

          return {
            data: query.data,
            error: query.error,
            isError: query.isError,
          };
        },
        {
          wrapper: ({ children }: { readonly children: React.ReactNode }) => (
            <QueryClientProvider client={queryClient}>
              {children}
            </QueryClientProvider>
          ),
        }
      );

      await waitFor(() => {
        expect(result.current.data?.snsConfirmedAt).toBeNull();
      });

      expect(calls).toBe(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(3500);
      });

      await waitFor(() => {
        expect(calls).toBe(2);
        expect(result.current.isError).toBeTruthy();
      });

      const callsAfterError = calls;

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });

      expect(calls).toBe(callsAfterError);
      unmount();
    } finally {
      vi.useRealTimers();
    }
  });
});
