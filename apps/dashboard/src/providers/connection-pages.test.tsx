import { Sidebar } from "@cloudflare/kumo";
import { Organization, ProviderConnectionIdSchema } from "@repo/domain";
import type { SystemMailerSettings } from "@repo/domain";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Deferred, Effect, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it } from "vitest";

import { AccountContext } from "../layout/session-gates.tsx";
import {
  ACME,
  renderInAppRouter,
  renderWithOrganizations,
  TestOrganizationsProvider,
} from "../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { ConnectPage, EditPage } from "./connection-pages.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const POSTMARK = {
  bounceMailbox: null,
  createdAt: "2026-11-22T09:00:00.000Z",
  from: { email: "news@acme.example", name: null },
  id: "pcn_01h455vb4pex5vsknk084sn02q",
  name: "Postmark",
  provider: "smtp",
  signsIn: true,
  webhookConfigured: false,
  emailsPerMinute: null,
  defaultForCampaigns: false,
  defaultForTransactional: false,
  smtp: { host: "smtp.postmarkapp.com", port: 587, security: "starttls" },
};

const SES = {
  createdAt: "2026-11-27T09:00:00.000Z",
  defaultForCampaigns: true,
  defaultForTransactional: true,
  emailsPerMinute: null,
  from: { email: "news@acme.example", name: null },
  id: "pcn_01h455vb4pex5vsknk084sn02r",
  name: "SES",
  provider: "ses",
  ses: {
    authMode: "access-key",
    configurationSetName: null,
    productionAccessEnabled: null,
    region: "eu-west-1",
    roleArn: null,
    snsConfirmedAt: null,
  },
};

const SES_IAM_ROLE = {
  createdAt: "2026-11-29T09:00:00.000Z",
  defaultForCampaigns: false,
  defaultForTransactional: false,
  emailsPerMinute: 300,
  from: { email: "news@acme.example", name: "Acme News" },
  id: "pcn_01h455vb4pex5vsknk084sn02t",
  name: "SES (IAM role)",
  provider: "ses",
  ses: {
    authMode: "iam-role",
    configurationSetName: "mailquilt-feedback",
    productionAccessEnabled: null,
    region: "eu-west-1",
    roleArn: "arn:aws:iam::123456789012:role/mailquilt-ses",
    snsConfirmedAt: null,
  },
};

const CONNECTIONS = "*/api/organizations/:organizationId/provider-connections";

const CONNECTION = `${CONNECTIONS}/:providerConnectionId`;

const Body = Schema.Record(Schema.String, Schema.Unknown);

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

const submit = () =>
  fireEvent.submit(
    screen
      .getByRole("button", { name: /^Connect$|^Save changes$/u })
      .closest("form") ?? document.body
  );

const recordBody =
  (bodies: unknown[], status: number) =>
  async ({ request }: { request: Request }) => {
    bodies.push(Schema.decodeUnknownSync(Body)(await request.json()));

    return HttpResponse.json(POSTMARK, { status });
  };

const answerWith = (status: number) => {
  const received = Deferred.makeUnsafe<typeof Body.Type>();

  return {
    handler: async ({ request }: { request: Request }) => {
      Deferred.doneUnsafe(
        received,
        Effect.succeed(Schema.decodeUnknownSync(Body)(await request.json()))
      );

      return HttpResponse.json(POSTMARK, { status });
    },
    received: Effect.runPromise(Deferred.await(received)),
  };
};

const renderEdit = (id = POSTMARK.id) =>
  renderWithOrganizations(
    <EditPage
      organization={organization}
      providerConnectionId={ProviderConnectionIdSchema.make(id)}
    />
  );

const END_ANCHOR = /\$$/u;

const chooseProvider = async (name: RegExp) => {
  const matcher = new RegExp(name.source.replace(END_ANCHOR, ""), name.flags);

  fireEvent.click(await screen.findByRole("radio", { name: matcher }));
};

const chooseRegion = async (name: RegExp) => {
  fireEvent.click(screen.getByRole("combobox", { name: /Region/u }));

  const region = await screen.findByRole("option", { name });

  // WARNING: Base UI's Select picks an option on the pointer's release, which happy-dom only sends when asked.
  fireEvent.pointerDown(region, { pointerType: "mouse" });
  fireEvent.pointerUp(region, { pointerType: "mouse" });
  fireEvent.click(region);
};

describe("connecting and editing an SMTP server", () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it("connects a server with its sign-in and sender", async () => {
    const create = answerWith(201);
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.post(CONNECTIONS, create.handler)
    );
    renderWithOrganizations(<ConnectPage organization={organization} />);

    await chooseProvider(/^SMTP server$/u);
    await screen.findByLabelText("Name");
    type("Name", "Postmark");
    type("Host", "smtp.postmarkapp.com");
    type("Username", "token");
    type("Password", "secret token");
    type("From name (optional)", "Acme News");
    type("From email", "news@acme.example");
    submit();

    await expect(create.received).resolves.toStrictEqual({
      credentials: { password: "secret token", username: "token" },
      emailsPerMinute: null,
      from: { email: "news@acme.example", name: "Acme News" },
      name: "Postmark",
      provider: "smtp",
      smtp: { host: "smtp.postmarkapp.com", port: 587, security: "starttls" },
    });
  });

  it("keeps connecting when the Provider is changed while the request is on its way", async () => {
    const reply = Deferred.makeUnsafe<Response>();

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.post(CONNECTIONS, () => Effect.runPromise(Deferred.await(reply)))
    );

    const router = renderWithOrganizations(
      <ConnectPage organization={organization} />
    );

    await chooseProvider(/^SMTP server$/u);
    await screen.findByLabelText("Name");
    type("Name", "Postmark");
    type("Host", "smtp.postmarkapp.com");
    type("Username", "token");
    type("Password", "secret token");
    type("From email", "news@acme.example");
    submit();

    await screen.findByRole("button", { name: "Connecting…" });
    await chooseProvider(/^Amazon SES/u);
    Deferred.doneUnsafe(
      reply,
      Effect.succeed(HttpResponse.json(POSTMARK, { status: 201 }))
    );

    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/providers")
    );
  });

  it("connects an SES account with its Region, access key and a sending rate", async () => {
    const create = answerWith(201);
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.post(CONNECTIONS, create.handler)
    );
    renderWithOrganizations(<ConnectPage organization={organization} />);

    await chooseProvider(/^Amazon SES/u);
    type("Name", "SES");
    await chooseRegion(/^Europe \(Ireland\)/u);
    type("Access key ID", " AKIAIOSFODNN7EXAMPLE ");
    type("Secret access key", "the secret");
    type("Most emails a minute (optional)", "600");
    type("From email", "news@acme.example");
    submit();

    await expect(create.received).resolves.toStrictEqual({
      credentials: {
        accessKeyId: "AKIAIOSFODNN7EXAMPLE",
        secretAccessKey: "the secret",
      },
      emailsPerMinute: 600,
      from: { email: "news@acme.example", name: null },
      name: "SES",
      provider: "ses",
      ses: { authMode: "access-key", region: "eu-west-1" },
    });
  });

  it("refuses a sending rate that isn't a whole number from 10 to 60,000 a minute", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME]))
    );
    renderWithOrganizations(<ConnectPage organization={organization} />);

    await chooseProvider(/^SMTP server$/u);
    await screen.findByLabelText("Name");
    type("Most emails a minute (optional)", "5");
    submit();

    await expect(
      screen.findByText(
        "Enter a whole number of emails from 10 to 60,000 a minute."
      )
    ).resolves.toBeTruthy();
  });

  it("says what each empty field needs, and focuses the first", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME]))
    );
    renderWithOrganizations(<ConnectPage organization={organization} />);

    await chooseProvider(/^SMTP server$/u);
    await screen.findByLabelText("Name");
    submit();

    await expect(
      screen.findByText("Enter a name for the connection.")
    ).resolves.toBeTruthy();
    expect(screen.getByText("Enter the server’s host name.")).toBeTruthy();
    expect(screen.getByText("Enter an email address.")).toBeTruthy();
    expect(screen.getByText("Enter the username.")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText("Name"));
  });

  it("counts the fields left to fix beside Connect", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME]))
    );
    renderWithOrganizations(<ConnectPage organization={organization} />);

    await chooseProvider(/^SMTP server$/u);
    await screen.findByLabelText("Name");
    submit();

    await expect(
      screen.findByText("Fix 5 fields to connect.")
    ).resolves.toBeTruthy();
  });

  it("picks the usual port when the encryption changes", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME]))
    );
    renderWithOrganizations(<ConnectPage organization={organization} />);

    await chooseProvider(/^SMTP server$/u);
    fireEvent.click(await screen.findByRole("radio", { name: /^TLS/u }));

    expect(screen.getByLabelText("Port")).toHaveProperty("value", "465");
  });

  it("asks for the username and password again when the server changes", async () => {
    const bodies: unknown[] = [];
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.put(CONNECTION, recordBody(bodies, 200))
    );
    renderEdit();

    await screen.findByDisplayValue("smtp.postmarkapp.com");
    type("Host", "smtp.elsewhere.example");

    expect(
      screen
        .getByRole("radio", { name: "Enter new ones" })
        .getAttribute("aria-checked")
    ).toBe("true");

    fireEvent.click(screen.getByRole("radio", { name: "Keep the saved ones" }));
    submit();

    await expect(
      screen.findByText(/You changed the server, so enter the username/u)
    ).resolves.toBeTruthy();
    expect(bodies).toStrictEqual([]);
  });

  it("keeps the saved sign-in when only the name changes", async () => {
    const update = answerWith(200);
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.put(CONNECTION, update.handler)
    );
    renderEdit();

    await screen.findByDisplayValue("Postmark");
    type("Name", "Postmark (broadcasts)");
    submit();

    await expect(update.received).resolves.toStrictEqual({
      emailsPerMinute: null,
      from: { email: "news@acme.example", name: null },
      name: "Postmark (broadcasts)",
      provider: "smtp",
      smtp: { host: "smtp.postmarkapp.com", port: 587, security: "starttls" },
    });
  });

  it("keeps an SES account's saved access key when only its name changes", async () => {
    const update = answerWith(200);
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK, SES])),
      http.put(CONNECTION, update.handler)
    );
    renderEdit(SES.id);

    await screen.findByLabelText("Name");
    type("Name", "SES (Ireland)");
    submit();

    await expect(update.received).resolves.toStrictEqual({
      emailsPerMinute: null,
      from: { email: "news@acme.example", name: null },
      name: "SES (Ireland)",
      provider: "ses",
      ses: { authMode: "access-key", region: "eu-west-1" },
    });
  });

  it("says to enter the access key again when the Region changed while it was kept", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([SES])),
      http.put(CONNECTION, () =>
        HttpResponse.json({ _tag: "CredentialsRequired" }, { status: 422 })
      )
    );
    renderEdit(SES.id);

    await screen.findByLabelText("Name");
    submit();

    await expect(
      screen.findByText(
        "You changed the Region, so enter the access key again. Mailquilt only sends it to the account it was entered for."
      )
    ).resolves.toBeTruthy();
  });

  it("asks for the access key again when an SES account's Region changes", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([SES]))
    );
    renderEdit(SES.id);

    await screen.findByLabelText("Name");
    expect(screen.queryByLabelText("Access key ID")).toBeNull();

    await chooseRegion(/^Europe \(London\)/u);

    await expect(screen.findByLabelText("Access key ID")).resolves.toBeTruthy();
    expect(
      screen
        .getByRole("radio", { name: "Enter a new one" })
        .getAttribute("aria-checked")
    ).toBe("true");
  });

  it("locks Region and IAM role ARN while saving allowed changes on an IAM-role SES connection", async () => {
    const update = answerWith(200);
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([SES_IAM_ROLE])),
      http.put(CONNECTION, update.handler)
    );
    renderEdit(SES_IAM_ROLE.id);

    await screen.findByDisplayValue("SES (IAM role)");

    const region = screen.getByRole("combobox", { name: /Region/u });
    const roleArn = screen.getByLabelText("IAM role ARN");

    expect({
      accessKeyInput: screen.queryByLabelText("Access key ID"),
      cloudFormationCopy: screen.queryByText(
        /Copy the RoleArn value from the CloudFormation/u
      ),
      regionDisabled: region.hasAttribute("disabled"),
      roleArnDisabled: roleArn.hasAttribute("disabled"),
      roleArnValue: roleArn.getAttribute("value"),
    }).toStrictEqual({
      accessKeyInput: null,
      cloudFormationCopy: null,
      regionDisabled: true,
      roleArnDisabled: true,
      roleArnValue: SES_IAM_ROLE.ses.roleArn,
    });
    expect(
      screen.getByText(
        "Can’t be changed on an existing IAM role connection. Connect a new SES provider to use another Region."
      )
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Can’t be changed on an existing IAM role connection. Connect a new SES provider to use another IAM role."
      )
    ).toBeTruthy();

    fireEvent.click(region);
    expect(
      screen.queryByRole("option", { name: /^Europe \(London\)/u })
    ).toBeNull();

    type("Name", "SES (IAM role updated)");
    type("Configuration set (optional)", "mailquilt-prod");
    type("Most emails a minute (optional)", "600");
    type("From name (optional)", "Acme Updates");
    type("From email", "updates@acme.example");
    submit();

    await expect(update.received).resolves.toStrictEqual({
      emailsPerMinute: 600,
      from: { email: "updates@acme.example", name: "Acme Updates" },
      name: "SES (IAM role updated)",
      provider: "ses",
      ses: {
        authMode: "iam-role",
        configurationSetName: "mailquilt-prod",
        region: "eu-west-1",
        roleArn: "arn:aws:iam::123456789012:role/mailquilt-ses",
      },
    });
  });

  it("shows IAM-role guidance instead of access-key copy when saving an IAM-role SES connection returns CredentialsRequired", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([SES_IAM_ROLE])),
      http.put(CONNECTION, () =>
        HttpResponse.json({ _tag: "CredentialsRequired" }, { status: 422 })
      )
    );
    renderEdit(SES_IAM_ROLE.id);

    await screen.findByDisplayValue("SES (IAM role)");
    submit();

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain(
      "Region and IAM role ARN can’t be changed on an IAM role connection. Connect a new SES provider to use another Region or IAM role."
    );
    expect(alert.textContent).not.toMatch(/access key/iu);
  });

  it("says so when the connection was deleted while being edited", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.put(CONNECTION, () =>
        HttpResponse.json(
          { _tag: "ProviderConnectionNotFound" },
          { status: 404 }
        )
      )
    );
    renderEdit();

    await screen.findByDisplayValue("Postmark");
    submit();

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("This connection no longer exists");
  });

  it("blocks a member from ConnectPage and EditPage without showing the form", async () => {
    const memberOrg = Schema.decodeUnknownSync(Organization)({
      ...ACME,
      role: "member",
    });

    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...ACME, role: "member" }])
      )
    );

    renderWithOrganizations(<ConnectPage organization={memberOrg} />);

    await expect(
      screen.findByRole("heading", { name: "Admin access required" })
    ).resolves.toBeTruthy();
    expect(screen.queryByRole("button", { name: "Connect" })).toBeNull();

    cleanup();

    let connectionsRequested = 0;

    server.use(
      http.get(CONNECTIONS, () => {
        connectionsRequested += 1;

        return HttpResponse.json([POSTMARK]);
      })
    );

    renderWithOrganizations(
      <EditPage
        organization={memberOrg}
        providerConnectionId={ProviderConnectionIdSchema.make(POSTMARK.id)}
      />
    );

    await expect(
      screen.findByRole("heading", { name: "Admin access required" })
    ).resolves.toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(connectionsRequested).toBe(0);
  });

  it("shows a permission message when saving a connection returns InsufficientRole", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.put(CONNECTION, () =>
        HttpResponse.json(
          { _tag: "InsufficientRole", required: "admin" },
          { status: 403 }
        )
      )
    );
    renderEdit();

    await screen.findByDisplayValue("Postmark");
    submit();

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain(
      "Only an organization owner or admin can manage provider connections."
    );
  });

  it("shows 10-minute recent sign-in guidance when creating a connection returns RecentSignInRequired", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(CONNECTIONS, () =>
        HttpResponse.json({ _tag: "RecentSignInRequired" }, { status: 403 })
      )
    );
    renderWithOrganizations(<ConnectPage organization={organization} />);

    await chooseProvider(/^SMTP server$/u);
    await screen.findByLabelText("Name");
    type("Name", "Postmark");
    type("From email", "news@acme.example");
    type("Host", "smtp.postmarkapp.com");
    type("Username", "token");
    type("Password", "secret");
    submit();

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("last 10 minutes");
    expect(alert.textContent).not.toContain("Check your connection");
    expect(
      screen.getByRole("button", { name: "Confirm sign-in" })
    ).toBeDefined();
  });

  it("shows 10-minute recent sign-in guidance when updating a connection returns RecentSignInRequired", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.put(CONNECTION, () =>
        HttpResponse.json({ _tag: "RecentSignInRequired" }, { status: 403 })
      )
    );
    renderEdit();

    await screen.findByDisplayValue("Postmark");
    submit();

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("last 10 minutes");
    expect(alert.textContent).not.toContain("Check your connection");
    expect(
      screen.getByRole("button", { name: "Confirm sign-in" })
    ).toBeDefined();
  });

  it("rejects non-ASCII characters in SES access keys client-side without calling the API", async () => {
    let posted = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(CONNECTIONS, () => {
        posted += 1;

        return HttpResponse.json(SES, { status: 201 });
      })
    );
    renderWithOrganizations(<ConnectPage organization={organization} />);

    await chooseProvider(/^Amazon SES/u);
    type("Name", "SES");
    type("Access key ID", "AKIA\u200BEXAMPLE");
    fireEvent.change(
      screen.getByLabelText("Secret access key", { selector: "input" }),
      { target: { value: "secret-key" } }
    );
    type("From email", "news@acme.example");
    submit();

    await expect(
      screen.findByText(
        "Use only printable ASCII characters without line breaks."
      )
    ).resolves.toBeDefined();
    expect(posted).toBe(0);
  });

  it("announces the saved-credentials radio error with role=alert when keeping credentials for a changed server", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK]))
    );
    renderEdit();

    await screen.findByDisplayValue("Postmark");
    type("Host", "smtp.changed.example");
    fireEvent.click(screen.getByRole("radio", { name: "Keep the saved ones" }));
    submit();

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("You changed the server");
  });

  it("keeps SMTP verification pending when host changes mid-flight instead of resetting", async () => {
    const inspectStarted = Deferred.makeUnsafe<boolean>();
    const releaseInspect = Deferred.makeUnsafe<boolean>();
    let inspectCalls = 0;

    try {
      server.use(
        http.get("*/api/organizations", () => HttpResponse.json([ACME])),
        http.get(CONNECTIONS, () => HttpResponse.json([])),
        http.post(`${CONNECTIONS}/inspect`, async () => {
          inspectCalls += 1;
          Deferred.doneUnsafe(inspectStarted, Effect.succeed(true));
          await Effect.runPromise(Deferred.await(releaseInspect));

          return HttpResponse.json({
            ok: true,
            provider: "smtp",
          });
        })
      );

      renderWithOrganizations(<ConnectPage organization={organization} />);

      await chooseProvider(/^SMTP server$/u);
      const hostInput = await screen.findByLabelText("Host");

      fireEvent.change(hostInput, { target: { value: "smtp.example.com" } });
      type("Username", "token");
      type("Password", "secret token");
      fireEvent.click(screen.getByRole("button", { name: "Verify server" }));

      await Effect.runPromise(Deferred.await(inspectStarted));

      const busyButton = await screen.findByRole("button", {
        name: "Checking server…",
      });

      expect(busyButton.getAttribute("aria-disabled")).toBe("true");

      fireEvent.change(hostInput, {
        target: { value: "smtp.other.example.com" },
      });
      await act(async () => {});

      expect(
        screen
          .getByRole("button", { name: "Checking server…" })
          .getAttribute("aria-disabled")
      ).toBe("true");

      fireEvent.click(screen.getByRole("button", { name: "Checking server…" }));
      expect(inspectCalls).toBe(1);

      Deferred.doneUnsafe(releaseInspect, Effect.succeed(true));

      await expect(
        screen.findByRole("button", { name: "Verify server" })
      ).resolves.toBeDefined();
      expect(
        screen.queryByText("Server handshake and sign-in passed")
      ).toBeNull();
    } finally {
      Deferred.doneUnsafe(releaseInspect, Effect.succeed(true));
    }
  });

  it("connects a Mailgun domain in the EU region with automatic webhook setup enabled by default", async () => {
    const create = answerWith(201);
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(CONNECTIONS, create.handler)
    );
    renderWithOrganizations(<ConnectPage organization={organization} />);

    await chooseProvider(/^Mailgun$/u);
    type("Name", "Mailgun EU");
    fireEvent.click(screen.getByRole("radio", { name: "EU" }));
    expect(document.body.textContent).toContain(
      "Sends through api.eu.mailgun.net."
    );
    type("Sending domain", "mg.acme.example");
    fireEvent.change(
      screen.getByLabelText("Mailgun API key", { selector: "input" }),
      { target: { value: " key-mg-eu-123 " } }
    );
    type("From email", "news@mg.acme.example");
    submit();

    await expect(create.received).resolves.toStrictEqual({
      autoConfigureWebhook: true,
      credentials: { apiKey: "key-mg-eu-123" },
      emailsPerMinute: null,
      from: { email: "news@mg.acme.example", name: null },
      mailgun: { domain: "mg.acme.example", region: "eu" },
      name: "Mailgun EU",
      provider: "mailgun",
    });
  });

  it("requires re-entering the Mailgun API key when changing the sending domain on edit", async () => {
    const mailgun = {
      createdAt: "2026-12-20T09:00:00.000Z",
      defaultForCampaigns: true,
      defaultForTransactional: true,
      emailsPerMinute: null,
      from: { email: "news@mg.acme.example", name: "Acme" },
      id: "pcn_01h455vb4pex5vsknk084sn02w",
      mailgun: {
        domain: "mg.acme.example",
        region: "us",
        webhookConfigured: true,
      },
      name: "Mailgun US",
      provider: "mailgun",
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([mailgun]))
    );
    renderWithOrganizations(
      <EditPage
        organization={organization}
        providerConnectionId={ProviderConnectionIdSchema.make(mailgun.id)}
      />
    );

    await screen.findByDisplayValue("Mailgun US");

    const sendingDomainInput = screen.getByLabelText("Sending domain");
    const savedApiKeyLegend = screen.getByText("Saved API key");

    expect(sendingDomainInput.compareDocumentPosition(savedApiKeyLegend)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
    expect(document.body.textContent).not.toContain("discovered domain above");

    type("Sending domain", "other.acme.example");
    fireEvent.click(screen.getByRole("radio", { name: "Keep the saved one" }));
    submit();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      "You changed the region or sending domain, so enter the Mailgun API key again."
    );
  });

  it("connects a Postmark Broadcast stream with automatic webhook setup enabled by default", async () => {
    const create = answerWith(201);
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(CONNECTIONS, create.handler)
    );
    renderWithOrganizations(<ConnectPage organization={organization} />);

    await chooseProvider(/^Postmark$/u);
    type("Name", "Postmark Broadcast");
    fireEvent.change(
      screen.getByLabelText("Server API token", { selector: "input" }),
      { target: { value: " test-pm-aaaa " } }
    );
    type("Message stream ID", "broadcast");
    type("From email", "news@pm.acme.example");
    submit();

    await expect(create.received).resolves.toStrictEqual({
      autoConfigureWebhook: true,
      credentials: { serverToken: "test-pm-aaaa" },
      emailsPerMinute: null,
      from: { email: "news@pm.acme.example", name: null },
      name: "Postmark Broadcast",
      postmark: { messageStream: "broadcast", streamType: "broadcast" },
      provider: "postmark",
    });
  });

  it("requires re-entering the Postmark Server API token when changing the Message stream ID on edit", async () => {
    const postmark = {
      createdAt: "2026-12-20T09:00:00.000Z",
      defaultForCampaigns: true,
      defaultForTransactional: true,
      emailsPerMinute: null,
      from: { email: "news@pm.acme.example", name: "Acme" },
      id: "pcn_01h455vb4pex5vsknk084sn02r",
      name: "Postmark Broadcast",
      postmark: {
        messageStream: "broadcast",
        streamType: "broadcast",
        webhookConfigured: true,
      },
      provider: "postmark",
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([postmark]))
    );
    renderWithOrganizations(
      <EditPage
        organization={organization}
        providerConnectionId={ProviderConnectionIdSchema.make(postmark.id)}
      />
    );

    await screen.findByDisplayValue("Postmark Broadcast");
    type("Message stream ID", "outbound");
    fireEvent.click(screen.getByRole("radio", { name: "Keep the saved one" }));
    submit();

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      "You changed the Message Stream ID, so enter the Postmark Server API token again."
    );
  });

  it("preserves an already-entered Message stream ID when checking a Postmark token", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(`${CONNECTIONS}/inspect`, () =>
        HttpResponse.json({
          canConfigureWebhooks: true,
          hasBroadcastStream: true,
          provider: "postmark",
          serverName: "Acme Mail",
          streams: [
            {
              id: "outbound",
              name: "Default Transactional Stream",
              streamType: "transactional",
              unsubscribeHandling: "none",
            },
            {
              id: "broadcast",
              name: "Broadcasts",
              streamType: "broadcast",
              unsubscribeHandling: "postmark",
            },
          ],
        })
      )
    );

    renderWithOrganizations(<ConnectPage organization={organization} />);

    await chooseProvider(/^Postmark$/u);
    type("Message stream ID", "outbound");
    fireEvent.change(
      screen.getByLabelText("Server API token", { selector: "input" }),
      { target: { value: "test-pm-bbbb" } }
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Check token and discover streams" })
    );

    await screen.findByText(
      "Postmark server “Acme Mail” verified. Automatic webhook setup is ready."
    );

    expect(
      screen.getByLabelText<HTMLInputElement>("Message stream ID").value
    ).toBe("outbound");
    expect(
      screen
        .getByRole("button", { name: "outbound (Transactional)" })
        .getAttribute("aria-pressed")
    ).toBe("true");
  });

  it("shows a webhook setup warning banner with a bounces link when creating a Mailgun connection returns webhookConfigured false", async () => {
    const createdMailgun = {
      createdAt: "2026-12-20T09:00:00.000Z",
      defaultForCampaigns: true,
      defaultForTransactional: true,
      emailsPerMinute: null,
      from: { email: "news@mg.acme.example", name: null },
      id: "pcn_01h455vb4pex5vsknk084sn02w",
      mailgun: {
        domain: "mg.acme.example",
        region: "eu",
        webhookConfigured: false,
      },
      name: "Mailgun EU",
      provider: "mailgun",
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(CONNECTIONS, () =>
        HttpResponse.json(createdMailgun, { status: 201 })
      )
    );

    const router = renderWithOrganizations(
      <ConnectPage organization={organization} />
    );

    await chooseProvider(/^Mailgun$/u);
    type("Name", "Mailgun EU");
    type("Sending domain", "mg.acme.example");
    fireEvent.change(
      screen.getByLabelText("Mailgun API key", { selector: "input" }),
      { target: { value: "key-mg-eu-123" } }
    );
    type("From email", "news@mg.acme.example");
    submit();

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain(
      "Automatic webhook setup didn’t finish"
    );
    expect(alert.textContent).toContain("aren’t tracked yet");
    expect(
      screen
        .getByRole("link", { name: "Set up bounce tracking" })
        .getAttribute("href")
    ).toBe(`/providers/${createdMailgun.id}/bounces`);
    expect(router.state.location.pathname).not.toBe("/providers");
  });

  it("shows a webhook setup warning banner with a bounces link when saving a SendGrid connection returns webhookConfigured false", async () => {
    const sendgrid = {
      createdAt: "2026-12-20T09:00:00.000Z",
      defaultForCampaigns: true,
      defaultForTransactional: true,
      emailsPerMinute: null,
      from: { email: "news@sg.acme.example", name: null },
      id: "pcn_01h455vb4pex5vsknk084sn02y",
      name: "SendGrid Primary",
      provider: "sendgrid",
      sendgrid: {
        webhookConfigured: false,
        webhookId: null,
      },
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([sendgrid])),
      http.put(CONNECTION, () => HttpResponse.json(sendgrid))
    );

    const router = renderEdit(sendgrid.id);

    await screen.findByDisplayValue("SendGrid Primary");
    type("Name", "SendGrid Updated");
    submit();

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("Webhook tracking isn’t set up yet");
    expect(
      screen
        .getByRole("link", { name: "Set up bounce tracking" })
        .getAttribute("href")
    ).toBe(`/providers/${sendgrid.id}/bounces`);
    expect(router.state.location.pathname).not.toBe("/providers");
  });

  it("warns while editing Mailgun when region or domain changes that webhook registration resets", async () => {
    const mailgun = {
      createdAt: "2026-12-20T09:00:00.000Z",
      defaultForCampaigns: true,
      defaultForTransactional: true,
      emailsPerMinute: null,
      from: { email: "news@mg.acme.example", name: "Acme" },
      id: "pcn_01h455vb4pex5vsknk084sn02w",
      mailgun: {
        domain: "mg.acme.example",
        region: "us",
        webhookConfigured: true,
      },
      name: "Mailgun US",
      provider: "mailgun",
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([mailgun])),
      http.put(CONNECTION, () =>
        HttpResponse.json({
          ...mailgun,
          mailgun: {
            domain: "other.acme.example",
            region: "us",
            webhookConfigured: false,
          },
        })
      )
    );
    renderEdit(mailgun.id);

    await screen.findByDisplayValue("Mailgun US");
    expect(screen.queryByText("Webhook registration will reset")).toBeNull();

    type("Sending domain", "other.acme.example");

    const notice = await screen.findByRole("status");

    expect(notice.textContent).toContain("Webhook registration will reset");
    expect(notice.textContent).toContain("Bounces and complaints");

    fireEvent.change(
      screen.getByLabelText("Mailgun API key", { selector: "input" }),
      { target: { value: "key-mg-new" } }
    );
    submit();

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain("Webhook registration was reset");
    expect(
      screen
        .getByRole("link", { name: "Set up bounce tracking" })
        .getAttribute("href")
    ).toBe(`/providers/${mailgun.id}/bounces`);
  });

  it("warns while editing Postmark when Message stream ID changes that webhook registration resets", async () => {
    const postmark = {
      createdAt: "2026-12-20T09:00:00.000Z",
      defaultForCampaigns: true,
      defaultForTransactional: true,
      emailsPerMinute: null,
      from: { email: "news@pm.acme.example", name: "Acme" },
      id: "pcn_01h455vb4pex5vsknk084sn02r",
      name: "Postmark Broadcast",
      postmark: {
        messageStream: "broadcast",
        streamType: "broadcast",
        webhookConfigured: true,
      },
      provider: "postmark",
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([postmark]))
    );
    renderEdit(postmark.id);

    await screen.findByDisplayValue("Postmark Broadcast");
    expect(screen.queryByText("Webhook registration will reset")).toBeNull();

    type("Message stream ID", "outbound");

    const notice = await screen.findByRole("status");

    expect(notice.textContent).toContain("Webhook registration will reset");
    expect(notice.textContent).toContain("Bounces and complaints");

    const guideLink = screen.getByRole("link", {
      name: "Read the guide (opens in a new tab)",
    });

    expect({
      href: guideLink.getAttribute("href"),
      rel: guideLink.getAttribute("rel"),
      target: guideLink.getAttribute("target"),
    }).toStrictEqual({
      href: "https://mailquilt.com/docs/providers",
      rel: "noopener noreferrer",
      target: "_blank",
    });
  });

  it("shows SMTP live verification on edit when entering new credentials or disabling sign-in", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK]))
    );
    renderEdit();

    await screen.findByDisplayValue("Postmark");
    expect(screen.queryByRole("button", { name: "Verify server" })).toBeNull();
    expect(
      screen.getByText(
        "Enter a new username and password to verify sign-in before saving."
      )
    ).toBeDefined();

    fireEvent.click(screen.getByRole("radio", { name: "Enter new ones" }));
    expect(screen.getByRole("button", { name: "Verify server" })).toBeDefined();

    fireEvent.click(
      screen.getByRole("radio", { name: "This server doesn’t need a sign-in" })
    );
    expect(screen.getByRole("button", { name: "Verify server" })).toBeDefined();
  });

  it("shows SES live verification on edit only when entering a new access key and keeps guided setup create-only", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([SES]))
    );
    renderEdit(SES.id);

    await screen.findByDisplayValue("SES");
    expect(screen.queryByText("1-click AWS CloudFormation setup")).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: "Check credentials and discover domains",
      })
    ).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: "Enter a new one" }));
    expect(
      screen.getByRole("button", {
        name: "Check credentials and discover domains",
      })
    ).toBeDefined();
    expect(screen.queryByText("1-click AWS CloudFormation setup")).toBeNull();
  });

  it("hides SES live verification and guided setup when editing an IAM-role SES connection", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([SES_IAM_ROLE]))
    );
    renderEdit(SES_IAM_ROLE.id);

    await screen.findByDisplayValue("SES (IAM role)");
    expect(screen.queryByText("1-click AWS CloudFormation setup")).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: "Check credentials and discover domains",
      })
    ).toBeNull();
  });

  it("shows Mailgun live verification on edit when entering a new API key", async () => {
    const mailgun = {
      createdAt: "2026-12-20T09:00:00.000Z",
      defaultForCampaigns: true,
      defaultForTransactional: true,
      emailsPerMinute: null,
      from: { email: "news@mg.acme.example", name: "Acme" },
      id: "pcn_01h455vb4pex5vsknk084sn02w",
      mailgun: {
        domain: "mg.acme.example",
        region: "us",
        webhookConfigured: true,
      },
      name: "Mailgun US",
      provider: "mailgun",
    };

    const inspectBodies: unknown[] = [];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([mailgun])),
      http.post(`${CONNECTIONS}/inspect`, async ({ request }) => {
        inspectBodies.push(
          Schema.decodeUnknownSync(Body)(await request.json())
        );

        return HttpResponse.json({
          canConfigureWebhooks: true,
          canListDomains: true,
          domains: [],
          provider: "mailgun",
          region: "us",
        });
      })
    );
    renderEdit(mailgun.id);

    await screen.findByDisplayValue("Mailgun US");
    expect(
      screen.queryByRole("button", { name: "Check key and discover domains" })
    ).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: "Enter a new one" }));
    fireEvent.change(
      screen.getByLabelText("Mailgun API key", { selector: "input" }),
      { target: { value: "key-mg-edit" } }
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Check key and discover domains" })
    );

    await waitFor(() => expect(inspectBodies).toHaveLength(1));
    expect(inspectBodies[0]).toMatchObject({
      credentials: { apiKey: "key-mg-edit" },
      provider: "mailgun",
    });
  });

  it("shows Postmark live verification on edit when entering a new Server API token", async () => {
    const postmark = {
      createdAt: "2026-12-20T09:00:00.000Z",
      defaultForCampaigns: true,
      defaultForTransactional: true,
      emailsPerMinute: null,
      from: { email: "news@pm.acme.example", name: "Acme" },
      id: "pcn_01h455vb4pex5vsknk084sn02r",
      name: "Postmark Broadcast",
      postmark: {
        messageStream: "broadcast",
        streamType: "broadcast",
        webhookConfigured: true,
      },
      provider: "postmark",
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([postmark]))
    );
    renderEdit(postmark.id);

    await screen.findByDisplayValue("Postmark Broadcast");
    expect(
      screen.queryByRole("button", {
        name: "Check token and discover streams",
      })
    ).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: "Enter a new one" }));
    expect(
      screen.getByRole("button", { name: "Check token and discover streams" })
    ).toBeDefined();
  });

  it("shows SendGrid live verification on edit when entering a new API key", async () => {
    const sendgrid = {
      createdAt: "2026-12-20T09:00:00.000Z",
      defaultForCampaigns: true,
      defaultForTransactional: true,
      emailsPerMinute: null,
      from: { email: "news@sg.acme.example", name: "Acme" },
      id: "pcn_01h455vb4pex5vsknk084sn02y",
      name: "SendGrid Primary",
      provider: "sendgrid",
      sendgrid: {
        webhookConfigured: true,
        webhookId: "wh_123",
      },
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([sendgrid]))
    );
    renderEdit(sendgrid.id);

    await screen.findByDisplayValue("SendGrid Primary");
    expect(
      screen.queryByRole("button", { name: "Check key and discover domains" })
    ).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: "Enter a new one" }));
    expect(
      screen.getByRole("button", { name: "Check key and discover domains" })
    ).toBeDefined();
  });

  it("renders all five providers as card radios with Amazon SES recommended and keeps SMTP encryption controls", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME]))
    );
    renderWithOrganizations(<ConnectPage organization={organization} />);

    const sesRadio = await screen.findByRole("radio", {
      name: /^Amazon SES Recommended/u,
    });

    expect({
      sandboxShown: screen.queryByText("Still in AWS SES sandbox?") !== null,
      sesChecked: sesRadio.getAttribute("aria-checked"),
    }).toStrictEqual({ sandboxShown: true, sesChecked: "true" });

    await chooseProvider(/^Postmark$/u);

    const postmarkVisible = {
      sandboxHidden: screen.queryByText("Still in AWS SES sandbox?") === null,
      streamField: screen.queryByLabelText("Message stream ID") !== null,
    };

    await chooseProvider(/^Mailgun$/u);

    const mailgunVisible = screen.queryByLabelText("Sending domain") !== null;

    await chooseProvider(/^SendGrid$/u);

    const sendGridVisible =
      screen.queryByLabelText("SendGrid API key", { selector: "input" }) !==
      null;

    await chooseProvider(/^SMTP server$/u);

    expect({
      encryption: [
        screen.queryByRole("radio", { name: /^STARTTLS/u }) !== null,
        screen.queryByRole("radio", { name: /^TLS/u }) !== null,
        screen.queryByRole("radio", { name: /^None/u }) !== null,
      ],
      mailgunVisible,
      postmarkVisible,
      sendGridVisible,
    }).toStrictEqual({
      encryption: [true, true, true],
      mailgunVisible: true,
      postmarkVisible: { sandboxHidden: true, streamField: true },
      sendGridVisible: true,
    });
  });

  it("persists non-secret draft fields in sessionStorage across step-up return and clears on success", async () => {
    const draftKey = `mailquilt.provider-connection-draft.${organization.id}`;
    sessionStorage.clear();

    const create = answerWith(201);
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(CONNECTIONS, create.handler)
    );

    renderWithOrganizations(<ConnectPage organization={organization} />);

    await chooseProvider(/^SMTP server$/u);
    type("Name", "Relay Draft");
    type("Host", "smtp.resend.com");
    type("Port", "465");
    fireEvent.click(screen.getByRole("radio", { name: /^TLS/u }));
    type("Username", "pm_server_token_value");
    type("Password", "re_super_secret_value");
    type("From name (optional)", "Acme");
    type("From email", "news@acme.example");

    await waitFor(() => {
      const saved = sessionStorage.getItem(draftKey);

      expect(saved).not.toBeNull();
      expect(JSON.parse(saved ?? "{}")).toMatchObject({
        host: "smtp.resend.com",
      });
      expect({
        hasPasswordKey: saved?.includes("password") ?? false,
        hasPasswordValue: saved?.includes("re_super_secret_value") ?? false,
        hasUsernameKey: saved?.includes("username") ?? false,
        hasUsernameValue: saved?.includes("pm_server_token_value") ?? false,
      }).toStrictEqual({
        hasPasswordKey: false,
        hasPasswordValue: false,
        hasUsernameKey: false,
        hasUsernameValue: false,
      });
    });

    cleanup();

    renderWithOrganizations(<ConnectPage organization={organization} />);

    const restoredName = await screen.findByLabelText<HTMLInputElement>("Name");

    expect({
      fromEmail: screen.getByLabelText<HTMLInputElement>("From email").value,
      host: screen.getByLabelText<HTMLInputElement>("Host").value,
      name: restoredName.value,
      password: screen.getByLabelText<HTMLInputElement>("Password", {
        selector: "input",
      }).value,
      port: screen.getByLabelText<HTMLInputElement>("Port").value,
      tlsChecked: screen
        .getByRole("radio", { name: /^TLS/u })
        .getAttribute("aria-checked"),
      username: screen.getByLabelText<HTMLInputElement>("Username").value,
    }).toStrictEqual({
      fromEmail: "news@acme.example",
      host: "smtp.resend.com",
      name: "Relay Draft",
      password: "",
      port: "465",
      tlsChecked: "true",
      username: "",
    });

    type("Username", "resend");
    type("Password", "re_reentered_secret");
    submit();

    await create.received;
    await waitFor(() => {
      expect(sessionStorage.getItem(draftKey)).toBeNull();
    });
  });

  it("clears the saved provider draft when Cancel is clicked", async () => {
    const draftKey = `mailquilt.provider-connection-draft.${organization.id}`;
    sessionStorage.clear();

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([]))
    );

    renderWithOrganizations(<ConnectPage organization={organization} />);
    await chooseProvider(/^Postmark$/u);
    type("Name", "Cancel Me");

    await waitFor(() => {
      expect(sessionStorage.getItem(draftKey)).toContain("Cancel Me");
    });

    fireEvent.click(screen.getByRole("link", { name: "Cancel" }));
    expect(sessionStorage.getItem(draftKey)).toBeNull();
  });
});

const INSTANCE_ADMIN = {
  email: "maya@fernhillcoffee.com",
  id: "u-admin",
  instanceAdmin: true,
  name: "Maya Lin",
} as const;

const renderAsInstanceAdmin = (ui: React.ReactNode) =>
  renderInAppRouter(
    <AccountContext value={INSTANCE_ADMIN}>
      <TestOrganizationsProvider>
        <Sidebar.Provider>{ui}</Sidebar.Provider>
      </TestOrganizationsProvider>
    </AccountContext>
  );

const mockSelfHostedInstance = (
  overrides?: Partial<{
    hosted: boolean;
    systemMailer: SystemMailerSettings | null;
  }>
) => {
  const hosted = overrides?.hosted ?? false;

  const systemMailer =
    overrides?.systemMailer === undefined ? null : overrides.systemMailer;

  server.use(
    http.get("*/api/organizations", () => HttpResponse.json([ACME])),
    http.get("*/api/instance", () =>
      HttpResponse.json({
        hosted,
        imageUploadsEnabled: false,
        magicLinkEnabled: systemMailer !== null,
        publicPagesOrigin: hosted ? "https://mail.mailquilt.app" : null,
        setUp: true,
        signUp: hosted ? "open" : "invite-only",
        socialProviders: { github: hosted, google: hosted },
        telemetryEnvDisabled: false,
        trackingCnameTarget: hosted ? "track.mailquilt.app" : null,
        turnstileSiteKey: null,
      })
    ),
    http.get("*/api/instance/settings", () =>
      HttpResponse.json({
        signUp: hosted ? "open" : "invite-only",
        systemMailer,
        telemetry: { enabled: true, source: "settings" },
      })
    )
  );
};

describe("Also use these credentials for Account emails", () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it("saves an SMTP connection for Account emails too when checked by a self-hosted instance admin", async () => {
    let systemMailerSaved: unknown;
    mockSelfHostedInstance({ hosted: false, systemMailer: null });
    server.use(
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(CONNECTIONS, () =>
        HttpResponse.json(POSTMARK, { status: 201 })
      ),
      http.put("*/api/instance/settings/system-mailer", async ({ request }) => {
        systemMailerSaved = await request.json();

        return HttpResponse.json({
          signUp: "invite-only",
          systemMailer: {
            from: { email: "news@acme.example", name: null },
            provider: "smtp",
            signsIn: true,
            smtp: {
              host: "smtp.postmarkapp.com",
              port: 587,
              security: "starttls",
            },
            source: "settings",
          },
          telemetry: { enabled: true, source: "settings" },
        });
      })
    );

    const router = renderAsInstanceAdmin(
      <ConnectPage organization={organization} />
    );

    await chooseProvider(/^SMTP server$/u);

    const checkbox = await screen.findByRole("checkbox", {
      name: "Also use these credentials for Account emails",
    });

    const initialChecked = checkbox.getAttribute("aria-checked");
    fireEvent.click(
      screen.getByText("Also use these credentials for Account emails")
    );
    const afterClickChecked = checkbox.getAttribute("aria-checked");

    const emptyEmailHint =
      screen.queryByText(
        "Uses the From email entered above for Account emails."
      ) !== null;

    type("Name", "Postmark");
    type("Host", "smtp.postmarkapp.com");
    type("Username", "token");
    type("Password", "secret token");
    type("From email", "news@acme.example");

    const filledEmailHint =
      screen.getByText(/Account emails will send from/u).textContent ?? "";

    submit();

    await expect(
      screen.findByText("Saved Account emails too")
    ).resolves.toBeDefined();
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/providers")
    );
    expect({
      afterClickChecked,
      emptyEmailHint,
      filledEmailHint,
      initialChecked,
      systemMailerSaved,
    }).toStrictEqual({
      afterClickChecked: "true",
      emptyEmailHint: true,
      filledEmailHint: "Account emails will send from news@acme.example.",
      initialChecked: "false",
      systemMailerSaved: {
        credentials: { password: "secret token", username: "token" },
        from: { email: "news@acme.example", name: null },
        provider: "smtp",
        smtp: { host: "smtp.postmarkapp.com", port: 587, security: "starttls" },
      },
    });
  });

  it("saves an access-key SES connection without authMode or configurationSetName when checked", async () => {
    let systemMailerSaved: unknown;
    mockSelfHostedInstance({ hosted: false, systemMailer: null });
    server.use(
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(CONNECTIONS, () => HttpResponse.json(SES, { status: 201 })),
      http.put("*/api/instance/settings/system-mailer", async ({ request }) => {
        systemMailerSaved = await request.json();

        return HttpResponse.json({
          signUp: "invite-only",
          systemMailer: {
            from: { email: "news@acme.example", name: null },
            provider: "ses",
            ses: { region: "eu-west-1" },
            source: "settings",
          },
          telemetry: { enabled: true, source: "settings" },
        });
      })
    );

    renderAsInstanceAdmin(<ConnectPage organization={organization} />);

    await chooseProvider(/^Amazon SES/u);

    const checkbox = await screen.findByRole("checkbox", {
      name: "Also use these credentials for Account emails",
    });

    fireEvent.click(
      screen.getByText("Also use these credentials for Account emails")
    );
    expect(checkbox.getAttribute("aria-checked")).toBe("true");
    type("Name", "SES");
    await chooseRegion(/^Europe \(Ireland\)/u);
    type("Configuration set (optional)", "my-config-set");
    type("Access key ID", "AKIAIOSFODNN7EXAMPLE");
    type("Secret access key", "the secret");
    type("From email", "news@acme.example");
    submit();

    await expect(
      screen.findByText("Saved Account emails too")
    ).resolves.toBeDefined();
    expect(systemMailerSaved).toStrictEqual({
      credentials: {
        accessKeyId: "AKIAIOSFODNN7EXAMPLE",
        secretAccessKey: "the secret",
      },
      from: { email: "news@acme.example", name: null },
      provider: "ses",
      ses: { region: "eu-west-1" },
    });
  });

  it("shows a warning toast and keeps the created provider when saving Account emails fails", async () => {
    mockSelfHostedInstance({ hosted: false, systemMailer: null });
    server.use(
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(CONNECTIONS, () =>
        HttpResponse.json(POSTMARK, { status: 201 })
      ),
      http.put("*/api/instance/settings/system-mailer", () =>
        HttpResponse.json(
          { _tag: "SystemMailerFromEnvironment" },
          { status: 409 }
        )
      )
    );

    const router = renderAsInstanceAdmin(
      <ConnectPage organization={organization} />
    );

    await chooseProvider(/^SMTP server$/u);
    fireEvent.click(
      await screen.findByText("Also use these credentials for Account emails")
    );
    type("Name", "Postmark");
    type("Host", "smtp.postmarkapp.com");
    fireEvent.click(screen.getByText("This server doesn’t need a sign-in"));
    type("From email", "news@acme.example");
    submit();

    await expect(
      screen.findByText(
        "Provider connected, but Account emails couldn’t be saved. Configure it in Instance settings."
      )
    ).resolves.toBeDefined();
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/providers")
    );
  });

  it("saves Mailgun, SendGrid, and Postmark (Transactional) for Account emails too when checked", async () => {
    const savedSystemMailers: unknown[] = [];

    mockSelfHostedInstance({ hosted: false, systemMailer: null });
    server.use(
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.post(CONNECTIONS, async ({ request }) => {
        const body = Schema.decodeUnknownSync(Body)(await request.json());

        if (body.provider === "mailgun") {
          return HttpResponse.json(
            {
              createdAt: "2026-12-20T09:00:00.000Z",
              defaultForCampaigns: true,
              defaultForTransactional: true,
              emailsPerMinute: null,
              from: { email: "news@mg.acme.example", name: null },
              id: "pcn_01h455vb4pex5vsknk084sn02x",
              mailgun: {
                domain: "mg.acme.example",
                region: "eu",
                webhookConfigured: true,
              },
              name: "Mailgun EU",
              provider: "mailgun",
            },
            { status: 201 }
          );
        }

        if (body.provider === "sendgrid") {
          return HttpResponse.json(
            {
              createdAt: "2026-12-20T09:00:00.000Z",
              defaultForCampaigns: true,
              defaultForTransactional: true,
              emailsPerMinute: null,
              from: { email: "news@acme.example", name: null },
              id: "pcn_01h455vb4pex5vsknk084sn02y",
              name: "SendGrid Main",
              provider: "sendgrid",
              sendgrid: { webhookConfigured: true, webhookId: "wh_123" },
            },
            { status: 201 }
          );
        }

        return HttpResponse.json(
          {
            createdAt: "2026-12-20T09:00:00.000Z",
            defaultForCampaigns: false,
            defaultForTransactional: true,
            emailsPerMinute: null,
            from: { email: "news@acme.example", name: null },
            id: "pcn_01h455vb4pex5vsknk084sn02z",
            name: "Postmark Transactional",
            postmark: {
              messageStream: "outbound",
              streamType: "transactional",
              webhookConfigured: true,
            },
            provider: "postmark",
          },
          { status: 201 }
        );
      }),
      http.put("*/api/instance/settings/system-mailer", async ({ request }) => {
        savedSystemMailers.push(await request.json());

        return HttpResponse.json({
          signUp: "invite-only",
          systemMailer: {
            from: { email: "news@acme.example", name: null },
            provider: "sendgrid",
            source: "settings",
          },
          telemetry: { enabled: true, source: "settings" },
        });
      })
    );

    renderAsInstanceAdmin(<ConnectPage organization={organization} />);
    await chooseProvider(/^Mailgun$/u);

    const mailgunCopy = await screen.findByText(
      /Also saves this Mailgun connection/u
    );

    fireEvent.click(
      screen.getByText("Also use these credentials for Account emails")
    );
    type("Name", "Mailgun EU");
    fireEvent.click(screen.getByRole("radio", { name: "EU" }));
    fireEvent.change(
      screen.getByLabelText("Mailgun API key", { selector: "input" }),
      { target: { value: "mg-key-1" } }
    );
    type("Sending domain", "mg.acme.example");
    type("From email", "news@mg.acme.example");
    submit();
    await screen.findByText("Saved Account emails too");

    cleanup();
    renderAsInstanceAdmin(<ConnectPage organization={organization} />);
    await chooseProvider(/^SendGrid$/u);

    const sendGridCopy = await screen.findByText(
      /Also saves this SendGrid connection/u
    );

    fireEvent.click(
      screen.getByText("Also use these credentials for Account emails")
    );
    type("Name", "SendGrid Main");
    fireEvent.change(
      screen.getByLabelText("SendGrid API key", { selector: "input" }),
      { target: { value: "SG.key-2" } }
    );
    type("From email", "news@acme.example");
    submit();
    await screen.findByText("Saved Account emails too");

    cleanup();
    renderAsInstanceAdmin(<ConnectPage organization={organization} />);
    await chooseProvider(/^Postmark$/u);

    const postmarkBroadcastChecks = {
      accountEmailsRegion: screen.queryByRole("region", {
        name: "Account emails",
      }),
      broadcastDisclaimer: screen.queryByText(
        /Broadcast streams aren’t offered/iu
      ),
    };

    fireEvent.click(screen.getByRole("radio", { name: "Transactional" }));

    const postmarkCopy = await screen.findByText(
      /Also saves this Postmark connection/u
    );

    fireEvent.click(
      screen.getByText("Also use these credentials for Account emails")
    );
    type("Name", "Postmark Transactional");
    fireEvent.change(
      screen.getByLabelText("Server API token", { selector: "input" }),
      { target: { value: "pm-token-3" } }
    );
    type("Message stream ID", "outbound");
    type("From email", "news@acme.example");
    submit();
    await screen.findByText("Saved Account emails too");

    expect({
      hasMailgunCopy: mailgunCopy !== null,
      hasPostmarkCopy: postmarkCopy !== null,
      hasSendGridCopy: sendGridCopy !== null,
      postmarkBroadcastChecks,
      savedSystemMailers,
    }).toStrictEqual({
      hasMailgunCopy: true,
      hasPostmarkCopy: true,
      hasSendGridCopy: true,
      postmarkBroadcastChecks: {
        accountEmailsRegion: null,
        broadcastDisclaimer: null,
      },
      savedSystemMailers: [
        {
          credentials: { apiKey: "mg-key-1" },
          from: { email: "news@mg.acme.example", name: null },
          mailgun: { domain: "mg.acme.example", region: "eu" },
          provider: "mailgun",
        },
        {
          credentials: { apiKey: "SG.key-2" },
          from: { email: "news@acme.example", name: null },
          provider: "sendgrid",
        },
        {
          credentials: { serverToken: "pm-token-3" },
          from: { email: "news@acme.example", name: null },
          postmark: { messageStream: "outbound", streamType: "transactional" },
          provider: "postmark",
        },
      ],
    });
  });

  it("hides and resets the checkbox for Postmark Broadcast, hosted installs, already-configured installs, and edit mode", async () => {
    mockSelfHostedInstance({ hosted: false, systemMailer: null });
    server.use(http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])));

    renderAsInstanceAdmin(<ConnectPage organization={organization} />);
    await chooseProvider(/^Postmark$/u);

    const initialRegion = screen.queryByRole("region", {
      name: "Account emails",
    });

    const initialDisclaimer = screen.queryByText(
      /Broadcast streams aren’t offered/iu
    );

    fireEvent.click(screen.getByRole("radio", { name: "Transactional" }));

    const checkbox = await screen.findByRole("checkbox", {
      name: "Also use these credentials for Account emails",
    });

    fireEvent.click(
      screen.getByText("Also use these credentials for Account emails")
    );
    const checkedAfterClick = checkbox.getAttribute("aria-checked");

    fireEvent.click(screen.getByRole("radio", { name: "Broadcast" }));

    const broadcastRegion = screen.queryByRole("region", {
      name: "Account emails",
    });

    const broadcastDisclaimer = screen.queryByText(
      /Broadcast streams aren’t offered/iu
    );

    fireEvent.click(screen.getByRole("radio", { name: "Transactional" }));

    const resetCheckbox = await screen.findByRole("checkbox", {
      name: "Also use these credentials for Account emails",
    });

    const checkedAfterReset = resetCheckbox.getAttribute("aria-checked");

    cleanup();

    mockSelfHostedInstance({ hosted: true, systemMailer: null });
    renderAsInstanceAdmin(<ConnectPage organization={organization} />);
    await chooseProvider(/^SMTP server$/u);
    await screen.findByLabelText("Name");

    const hostedRegion = screen.queryByRole("region", {
      name: "Account emails",
    });

    cleanup();

    mockSelfHostedInstance({
      hosted: false,
      systemMailer: {
        from: { email: "accounts@acme.example", name: null },
        provider: "smtp",
        signsIn: false,
        smtp: { host: "smtp.example.com", port: 25, security: "none" },
        source: "settings",
      },
    });
    renderAsInstanceAdmin(<ConnectPage organization={organization} />);
    await chooseProvider(/^SMTP server$/u);
    await screen.findByLabelText("Name");

    const configuredRegion = screen.queryByRole("region", {
      name: "Account emails",
    });

    cleanup();

    mockSelfHostedInstance({ hosted: false, systemMailer: null });
    renderAsInstanceAdmin(
      <EditPage
        organization={organization}
        providerConnectionId={ProviderConnectionIdSchema.make(POSTMARK.id)}
      />
    );
    await screen.findByDisplayValue("Postmark");

    const editRegion = within(document.body).queryByRole("region", {
      name: "Account emails",
    });

    expect({
      broadcastDisclaimer,
      broadcastRegion,
      checkedAfterClick,
      checkedAfterReset,
      configuredRegion,
      editRegion,
      hostedRegion,
      initialDisclaimer,
      initialRegion,
    }).toStrictEqual({
      broadcastDisclaimer: null,
      broadcastRegion: null,
      checkedAfterClick: "true",
      checkedAfterReset: "false",
      configuredRegion: null,
      editRegion: null,
      hostedRegion: null,
      initialDisclaimer: null,
      initialRegion: null,
    });
  });

  it("reconciles clean edit form state with background refetches without overwriting dirty edits", async () => {
    const queryClient = createTestQueryClient();
    let currentConnections = [POSTMARK];

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json(currentConnections))
    );

    renderWithOrganizations(
      <EditPage
        organization={organization}
        providerConnectionId={ProviderConnectionIdSchema.make(POSTMARK.id)}
      />,
      { queryClient }
    );

    await screen.findByDisplayValue("Postmark");

    currentConnections = [
      {
        ...POSTMARK,
        name: "Postmark EU",
      },
    ];

    await queryClient.invalidateQueries({
      queryKey: ["organizations", organization.id, "provider-connections"],
    });

    await expect(
      screen.findByDisplayValue("Postmark EU")
    ).resolves.toBeDefined();

    type("Name", "Local edited name");

    currentConnections = [
      {
        ...POSTMARK,
        name: "Postmark US",
      },
    ];

    await queryClient.invalidateQueries({
      queryKey: ["organizations", organization.id, "provider-connections"],
    });

    await waitFor(() => {
      expect(screen.getByLabelText<HTMLInputElement>("Name").value).toBe(
        "Local edited name"
      );
    });
  });

  it("associates SignInChoice and SavedSecretChoice validation errors via aria-describedby on the enclosing fieldset", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK]))
    );

    renderWithOrganizations(
      <EditPage
        organization={organization}
        providerConnectionId={ProviderConnectionIdSchema.make(POSTMARK.id)}
      />
    );

    await screen.findByDisplayValue("Postmark");
    fireEvent.change(screen.getByLabelText("Host"), {
      target: { value: "smtp.other.example" },
    });
    fireEvent.click(screen.getByRole("radio", { name: "Keep the saved ones" }));
    fireEvent.submit(
      screen.getByLabelText("Host").closest("form") ?? document.body
    );

    const signInError = await screen.findByText(
      /You changed the server, so enter the username and password again/u
    );

    expect(
      signInError.closest("fieldset")?.getAttribute("aria-describedby")
    ).toBe(signInError.id);

    cleanup();

    const mailgun = {
      bounceMailbox: null,
      createdAt: "2026-11-01T09:00:00.000Z",
      defaultForCampaigns: false,
      defaultForTransactional: false,
      emailsPerMinute: null,
      from: { email: "news@mg.acme.example", name: null },
      id: "pcn_01h455vb4pex5vsknk084sn077",
      mailgun: {
        domain: "mg.acme.example",
        region: "us",
        webhookConfigured: false,
      },
      name: "Mailgun",
      provider: "mailgun",
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([mailgun]))
    );

    renderWithOrganizations(
      <EditPage
        organization={organization}
        providerConnectionId={ProviderConnectionIdSchema.make(mailgun.id)}
      />
    );

    await screen.findByDisplayValue("Mailgun");
    fireEvent.click(screen.getByRole("radio", { name: "EU" }));
    fireEvent.click(screen.getByRole("radio", { name: "Keep the saved one" }));
    fireEvent.submit(
      screen.getByLabelText("Name").closest("form") ?? document.body
    );

    const apiKeyError = await screen.findByText(
      /You changed the region or sending domain, so enter the Mailgun API key again/u
    );

    expect(
      apiKeyError.closest("fieldset")?.getAttribute("aria-describedby")
    ).toBe(apiKeyError.id);
  });

  it("preserves saved SMTP settings when switching providers and back on an existing chooseProvider ConnectionForm", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME]))
    );

    const { ConnectionForm } = await import("./connection-form.tsx");

    renderWithOrganizations(
      <ConnectionForm
        busy={false}
        busyLabel="Saving…"
        chooseProvider
        connection={{
          from: { email: "alerts@acme.example", name: "Alerts" },
          signsIn: true,
          smtp: {
            host: "smtp.saved.example",
            port: 465,
            security: "tls",
          },
        }}
        failureMessage={() => ""}
        named={false}
        onSubmit={() => {}}
        senderDescription={() => ""}
        senderExample={{ email: "alerts@acme.example", name: "Alerts" }}
        submitLabel="Save"
      />
    );

    const initialHost = await screen.findByLabelText<HTMLInputElement>("Host");

    expect(initialHost.value).toBe("smtp.saved.example");
    expect(screen.getByLabelText<HTMLInputElement>("Port").value).toBe("465");

    fireEvent.click(screen.getByRole("radio", { name: /^Mailgun/u }));
    await screen.findByLabelText("Mailgun API key", { selector: "input" });

    fireEvent.click(screen.getByRole("radio", { name: /^SMTP server/u }));

    const restoredHost = await screen.findByLabelText<HTMLInputElement>("Host");

    expect(restoredHost.value).toBe("smtp.saved.example");
    expect(screen.getByLabelText<HTMLInputElement>("Port").value).toBe("465");
    expect(
      screen
        .getByRole("radio", { name: "Keep the saved ones" })
        .getAttribute("aria-checked")
    ).toBe("true");
  });
});
