import { Organization, ProviderConnectionIdSchema } from "@repo/domain";
import { fireEvent, screen } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { BouncesPage } from "./bounces-page.tsx";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const SES = {
  createdAt: "2026-11-27T09:00:00.000Z",
  defaultForCampaigns: true,
  defaultForTransactional: true,
  emailsPerMinute: null,
  from: { email: "news@acme.example", name: null },
  id: "pcn_01h455vb4pex5vsknk084sn02r",
  name: "SES (Ireland)",
  provider: "ses",
  ses: {
    authMode: "access-key",
    configurationSetName: null,
    region: "eu-west-1",
    roleArn: null,
  },
};

const POSTMARK = {
  createdAt: "2026-11-22T09:00:00.000Z",
  defaultForCampaigns: false,
  defaultForTransactional: false,
  emailsPerMinute: null,
  from: { email: "news@acme.example", name: null },
  id: "pcn_01h455vb4pex5vsknk084sn02q",
  name: "Postmark",
  provider: "smtp",
  signsIn: true,
  smtp: { host: "smtp.postmarkapp.com", port: 587, security: "starttls" },
};

const ADDRESS = "https://mail.acme.example/api/webhooks/ses?token=1.abc.def";

const CONNECTIONS = "*/api/organizations/:organizationId/provider-connections";

const ADDRESS_URL = `${CONNECTIONS}/:providerConnectionId/ses-notifications-url`;

const MAILGUN_ADDRESS_URL = `${CONNECTIONS}/:providerConnectionId/mailgun-notifications-url`;

const MAILGUN_SETUP_URL = `${CONNECTIONS}/:providerConnectionId/mailgun-webhooks/setup`;

const MAILGUN_SIGNING_KEY_URL = `${CONNECTIONS}/:providerConnectionId/mailgun-webhooks/signing-key`;

const MAILTRAP_ADDRESS_URL = `${CONNECTIONS}/:providerConnectionId/mailtrap-notifications-url`;

const MAILTRAP_SETUP_URL = `${CONNECTIONS}/:providerConnectionId/mailtrap-webhooks/setup`;

const MAILTRAP_SIGNING_SECRET_URL = `${CONNECTIONS}/:providerConnectionId/mailtrap-webhooks/signing-secret`;

const POSTMARK_ADDRESS_URL = `${CONNECTIONS}/:providerConnectionId/postmark-notifications-url`;

const POSTMARK_SETUP_URL = `${CONNECTIONS}/:providerConnectionId/postmark-webhooks/setup`;

const POSTMARK_SECRET_URL = `${CONNECTIONS}/:providerConnectionId/postmark-webhooks/secret`;

const POSTMARK_CONFIGURED = {
  createdAt: "2026-12-20T09:00:00.000Z",
  defaultForCampaigns: true,
  defaultForTransactional: true,
  emailsPerMinute: null,
  from: { email: "news@pm.acme.example", name: "Acme News" },
  id: "pcn_01h455vb4pex5vsknk084sn02r",
  name: "Postmark Broadcast",
  postmark: {
    messageStream: "broadcast",
    streamType: "broadcast",
    webhookConfigured: true,
  },
  provider: "postmark",
};

const POSTMARK_MANUAL = {
  ...POSTMARK_CONFIGURED,
  id: "pcn_01h455vb4pex5vsknk084sn02t",
  name: "Postmark Manual",
  postmark: {
    messageStream: "outbound",
    streamType: "transactional",
    webhookConfigured: false,
  },
};

const POSTMARK_ADDRESS =
  "https://mail.acme.example/api/webhooks/postmark?token=1.pm.sig";

const MAILGUN_CONFIGURED = {
  createdAt: "2026-12-20T09:00:00.000Z",
  defaultForCampaigns: true,
  defaultForTransactional: true,
  emailsPerMinute: null,
  from: { email: "news@mg.acme.example", name: "Acme News" },
  id: "pcn_01h455vb4pex5vsknk084sn02w",
  mailgun: {
    domain: "mg.acme.example",
    region: "eu",
    webhookConfigured: true,
  },
  name: "Mailgun EU",
  provider: "mailgun",
};

const MAILGUN_MANUAL = {
  ...MAILGUN_CONFIGURED,
  id: "pcn_01h455vb4pex5vsknk084sn02v",
  mailgun: {
    domain: "mg.acme.example",
    region: "us",
    webhookConfigured: false,
  },
  name: "Mailgun SendOnly",
};

const MAILGUN_ADDRESS =
  "https://mail.acme.example/api/webhooks/mailgun?token=1.mg.sig";

const MAILTRAP_CONFIGURED = {
  createdAt: "2026-12-20T09:00:00.000Z",
  defaultForCampaigns: true,
  defaultForTransactional: true,
  emailsPerMinute: null,
  from: { email: "news@mt.acme.example", name: "Acme News" },
  id: "pcn_01h455vb4pex5vsknk084sn02z",
  mailtrap: {
    domainId: 42,
    stream: "bulk",
    webhookConfigured: true,
  },
  name: "Mailtrap Bulk",
  provider: "mailtrap",
};

const MAILTRAP_MANUAL = {
  ...MAILTRAP_CONFIGURED,
  id: "pcn_01h455vb4pex5vsknk084sn02y",
  mailtrap: {
    domainId: null,
    stream: "transactional",
    webhookConfigured: false,
  },
  name: "Mailtrap SendOnly",
};

const MAILTRAP_ADDRESS =
  "https://mail.acme.example/api/webhooks/mailtrap?token=1.mt.sig";

const renderBounces = (id: string) =>
  renderWithOrganizations(
    <BouncesPage
      organization={organization}
      providerConnectionId={ProviderConnectionIdSchema.make(id)}
    />
  );

describe("the steps for an SES connection's bounces and complaints", () => {
  it("gives the steps in the connection's Region, with its address hidden until shown", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK, SES])),
      http.get(ADDRESS_URL, ({ params }) =>
        params.providerConnectionId === SES.id
          ? HttpResponse.json({ url: ADDRESS })
          : HttpResponse.json(
              { _tag: "ProviderConnectionNotFound" },
              { status: 404 }
            )
      )
    );
    renderBounces(SES.id);

    await screen.findByRole("heading", {
      name: "Step 1: Create an SNS topic in eu-west-1",
    });

    expect(
      screen
        .getByRole("link", { name: /^Open SNS in eu-west-1/u })
        .getAttribute("href")
    ).toBe(
      "https://eu-west-1.console.aws.amazon.com/sns/v3/home?region=eu-west-1#/topics"
    );
    expect(document.body.textContent).toContain(
      "Standard topic in Europe (Ireland), the Region SES (Ireland) sends from"
    );
    expect(document.body.textContent).toContain(
      "allow the service ses.amazonaws.com to sns:Publish"
    );
    expect(document.body.textContent).not.toContain(ADDRESS);

    fireEvent.click(screen.getByRole("button", { name: "Show the address" }));

    await expect(screen.findByText(ADDRESS)).resolves.toBeTruthy();
  });

  it("says when the address didn't load, and shows it once Try again gets it", async () => {
    let shouldFail = true;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([SES])),
      http.get(ADDRESS_URL, () =>
        shouldFail ? HttpResponse.error() : HttpResponse.json({ url: ADDRESS })
      )
    );
    renderBounces(SES.id);

    const failed = await screen.findByRole("alert");

    expect(failed.textContent).toContain("The address didn’t load.");

    shouldFail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Show the address" })
    );

    await expect(screen.findByText(ADDRESS)).resolves.toBeTruthy();
  });

  it("links a GovCloud connection's steps to GovCloud's own console", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () =>
        HttpResponse.json([
          { ...SES, ses: { ...SES.ses, region: "us-gov-west-1" } },
        ])
      ),
      http.get(ADDRESS_URL, () => HttpResponse.json({ url: ADDRESS }))
    );
    renderBounces(SES.id);

    const sns = await screen.findByRole("link", {
      name: /^Open SNS in us-gov-west-1/u,
    });

    expect(sns.getAttribute("href")).toBe(
      "https://console.amazonaws-us-gov.com/sns/v3/home?region=us-gov-west-1#/topics"
    );
  });

  it("says when the connection isn't in the Organization", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([SES]))
    );
    renderBounces("pcn_00000000000000000000000000");

    await screen.findByRole("heading", { name: "This connection isn’t here" });

    expect(document.body.textContent).not.toContain("Have SES report them");
  });

  it("says an SMTP server has no such steps, without asking for an address", async () => {
    let asked = false;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK])),
      http.get(ADDRESS_URL, () => {
        asked = true;

        return HttpResponse.json({ url: ADDRESS });
      })
    );
    renderBounces(POSTMARK.id);

    await screen.findByRole("heading", {
      name: "This page is for Amazon SES, Mailgun, Mailtrap, and Postmark connections",
    });

    expect(asked).toBeFalsy();
    expect(document.body.textContent).toContain(
      "SMTP servers don’t report bounces to Mailquilt yet"
    );
    expect(screen.queryByRole("link", { name: "Edit Postmark" })).toBeNull();
  });

  it("does not request the notifications address and shows no error banner for a member", async () => {
    let asked = 0;

    const memberOrg = Schema.decodeUnknownSync(Organization)({
      ...ACME,
      role: "member",
    });

    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...ACME, role: "member" }])
      ),
      http.get(CONNECTIONS, () => HttpResponse.json([SES])),
      http.get(ADDRESS_URL, () => {
        asked += 1;

        return HttpResponse.json(
          { _tag: "InsufficientRole", required: "admin" },
          { status: 403 }
        );
      })
    );

    renderWithOrganizations(
      <BouncesPage
        organization={memberOrg}
        providerConnectionId={ProviderConnectionIdSchema.make(SES.id)}
      />
    );

    await screen.findByRole("heading", { name: "Admin access required" });

    expect(asked).toBe(0);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not retry InsufficientRole and shows a permission error when the notifications address is refused", async () => {
    let asked = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([SES])),
      http.get(ADDRESS_URL, () => {
        asked += 1;

        return HttpResponse.json(
          { _tag: "InsufficientRole", required: "admin" },
          { status: 403 }
        );
      })
    );
    renderBounces(SES.id);

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain(
      "Only an organization owner or admin can view this notifications address."
    );
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(asked).toBe(1);
  });

  it("shows configured Mailgun webhook status and repairs webhooks on demand", async () => {
    let setupCalls = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([MAILGUN_CONFIGURED])),
      http.get(MAILGUN_ADDRESS_URL, () =>
        HttpResponse.json({ url: MAILGUN_ADDRESS })
      ),
      http.post(MAILGUN_SETUP_URL, () => {
        setupCalls += 1;

        return HttpResponse.json({
          eventsConfigured: ["permanent_fail", "temporary_fail", "complained"],
          reason: null,
          webhookConfigured: true,
        });
      })
    );

    renderBounces(MAILGUN_CONFIGURED.id);

    await screen.findByText("Webhook configured on mg.acme.example (EU)");
    expect(screen.getByText("HMAC-SHA256 verified")).toBeTruthy();

    const repairButton = screen.getByRole("button", {
      name: "Re-check or repair webhooks",
    });

    fireEvent.click(repairButton);

    await screen.findByText("Mailgun webhooks configured on mg.acme.example");
    expect(setupCalls).toBe(1);
  });

  it("shows manual Mailgun webhook setup, reveals masked URL, and saves signing key", async () => {
    let savedPayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([MAILGUN_MANUAL])),
      http.get(MAILGUN_ADDRESS_URL, () =>
        HttpResponse.json({ url: MAILGUN_ADDRESS })
      ),
      http.put(MAILGUN_SIGNING_KEY_URL, async ({ request }) => {
        savedPayload = await request.json();

        return HttpResponse.json({
          ...MAILGUN_MANUAL,
          mailgun: { ...MAILGUN_MANUAL.mailgun, webhookConfigured: true },
        });
      })
    );

    renderBounces(MAILGUN_MANUAL.id);

    await screen.findByRole("heading", { name: "Manual webhook setup" });
    expect(screen.getByText("Send-only key")).toBeTruthy();
    expect(document.body.textContent).not.toContain(MAILGUN_ADDRESS);

    fireEvent.click(screen.getByRole("button", { name: "Show the address" }));
    await expect(screen.findByText(MAILGUN_ADDRESS)).resolves.toBeTruthy();

    fireEvent.change(
      screen.getByLabelText("Mailgun HTTP webhook signing key", {
        selector: "input",
      }),
      { target: { value: "test-sign-aaaa" } }
    );
    fireEvent.click(screen.getByRole("button", { name: "Save signing key" }));

    await screen.findByText("Saved Mailgun HTTP webhook signing key");
    expect(savedPayload).toStrictEqual({
      httpSigningKey: "test-sign-aaaa",
    });
  });

  it("shows configured Mailtrap webhook status without fetching URL and re-creates webhook on demand", async () => {
    let urlCalls = 0;
    let setupCalls = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([MAILTRAP_CONFIGURED])),
      http.get(MAILTRAP_ADDRESS_URL, () => {
        urlCalls += 1;

        return HttpResponse.json({ url: MAILTRAP_ADDRESS });
      }),
      http.post(MAILTRAP_SETUP_URL, () => {
        setupCalls += 1;

        return HttpResponse.json({
          eventsConfigured: ["bounce", "soft_bounce", "spam_complaint"],
          reason: null,
          webhookConfigured: true,
        });
      })
    );

    renderBounces(MAILTRAP_CONFIGURED.id);

    await screen.findByText("Webhook configured (Bulk stream)");
    expect(screen.getByText("HMAC-SHA256 verified")).toBeTruthy();
    expect(urlCalls).toBe(0);

    fireEvent.click(screen.getByRole("button", { name: "Re-create webhook" }));

    await screen.findByText("Mailtrap webhooks configured (Bulk stream)");
    expect(setupCalls).toBe(1);
  });

  it("shows manual Mailtrap webhook setup, reveals masked URL, and saves signing secret", async () => {
    let savedPayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([MAILTRAP_MANUAL])),
      http.get(MAILTRAP_ADDRESS_URL, () =>
        HttpResponse.json({ url: MAILTRAP_ADDRESS })
      ),
      http.put(MAILTRAP_SIGNING_SECRET_URL, async ({ request }) => {
        savedPayload = await request.json();

        return HttpResponse.json({
          ...MAILTRAP_MANUAL,
          mailtrap: { ...MAILTRAP_MANUAL.mailtrap, webhookConfigured: true },
        });
      })
    );

    renderBounces(MAILTRAP_MANUAL.id);

    await screen.findByRole("heading", { name: "Manual webhook setup" });
    expect(screen.getByText("Send-only token")).toBeTruthy();
    expect(document.body.textContent).not.toContain(MAILTRAP_ADDRESS);

    fireEvent.click(screen.getByRole("button", { name: "Show the address" }));
    await expect(screen.findByText(MAILTRAP_ADDRESS)).resolves.toBeTruthy();

    fireEvent.change(
      screen.getByLabelText("Mailtrap webhook signing secret", {
        selector: "input",
      }),
      { target: { value: "test-sign-aaaa" } }
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Save signing secret" })
    );

    await screen.findByText("Saved Mailtrap webhook signing secret");
    expect(savedPayload).toStrictEqual({
      webhookSigningSecret: "test-sign-aaaa",
    });
  });

  it("shows configured Postmark webhook status without fetching URL and repairs webhook on demand", async () => {
    let urlCalls = 0;
    let setupCalls = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK_CONFIGURED])),
      http.get(POSTMARK_ADDRESS_URL, () => {
        urlCalls += 1;

        return HttpResponse.json({ url: POSTMARK_ADDRESS });
      }),
      http.post(POSTMARK_SETUP_URL, () => {
        setupCalls += 1;

        return HttpResponse.json({
          eventsConfigured: ["Bounce", "SpamComplaint"],
          reason: null,
          webhookConfigured: true,
        });
      })
    );

    renderBounces(POSTMARK_CONFIGURED.id);

    await screen.findByText("Webhook configured on broadcast (broadcast)");
    expect(screen.getByText("Secret header verified")).toBeTruthy();
    expect(urlCalls).toBe(0);

    fireEvent.click(
      screen.getByRole("button", { name: "Re-check or repair webhook" })
    );

    await screen.findByText("Postmark webhook configured on broadcast");
    expect(setupCalls).toBe(1);
  });

  it("shows manual Postmark webhook setup, reveals masked URL, and saves webhook secret", async () => {
    let savedPayload: unknown;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([POSTMARK_MANUAL])),
      http.get(POSTMARK_ADDRESS_URL, () =>
        HttpResponse.json({ url: POSTMARK_ADDRESS })
      ),
      http.put(POSTMARK_SECRET_URL, async ({ request }) => {
        savedPayload = await request.json();

        return HttpResponse.json({
          ...POSTMARK_MANUAL,
          postmark: { ...POSTMARK_MANUAL.postmark, webhookConfigured: true },
        });
      })
    );

    renderBounces(POSTMARK_MANUAL.id);

    await screen.findByRole("heading", { name: "Manual webhook setup" });
    expect(document.body.textContent).not.toContain(POSTMARK_ADDRESS);

    fireEvent.click(screen.getByRole("button", { name: "Show the address" }));
    await expect(screen.findByText(POSTMARK_ADDRESS)).resolves.toBeTruthy();

    fireEvent.change(
      screen.getByLabelText("Postmark webhook secret", { selector: "input" }),
      { target: { value: "test-sec-aaaa" } }
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Save webhook secret" })
    );

    await screen.findByText("Saved Postmark webhook secret");
    expect(savedPayload).toStrictEqual({
      webhookSecret: "test-sec-aaaa",
    });
  });
});
