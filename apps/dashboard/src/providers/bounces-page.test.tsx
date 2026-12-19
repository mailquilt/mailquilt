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
      name: "This page is for Amazon SES connections",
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
});
