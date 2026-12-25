import {
  CampaignIdSchema,
  Organization,
  SendingDomainIdSchema,
} from "@repo/domain";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  within,
} from "@testing-library/react";
import { Deferred, Effect, Schema } from "effect";
import { http, HttpResponse } from "msw";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useOrganizations } from "../organizations/organizations.tsx";
import {
  ACME,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { server } from "../test-setup.ts";
import { AddDomainPage } from "./add-domain-page.tsx";
import { DomainPage } from "./domain-page.tsx";
import { DomainsPage } from "./domains-page.tsx";
import { ACME_DOMAIN, ACME_DOMAIN_HELD } from "./test-domains.ts";

const organization = Schema.decodeUnknownSync(Organization)(ACME);

const ORGANIZATION = "*/api/organizations/:organizationId";

const DOMAINS = `${ORGANIZATION}/sending-domains`;

const CHECK = `${DOMAINS}/:sendingDomainId/check`;

const CONNECTIONS = `${ORGANIZATION}/provider-connections`;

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
    productionAccessEnabled: null,
    region: "eu-west-1",
    roleArn: null,
    snsConfirmedAt: null,
  },
};

const UNCHECKED = { ...ACME_DOMAIN, check: null };

const organizations = http.get("*/api/organizations", () =>
  HttpResponse.json([ACME])
);

const renderDomain = (id: string = ACME_DOMAIN.id) =>
  renderWithOrganizations(
    <DomainPage
      organization={organization}
      sendingDomainId={SendingDomainIdSchema.make(id)}
    />
  );

const SwitchableAddDomain = () => {
  const [domain, setDomain] = useState("first.example");

  return (
    <>
      <button
        onClick={() => {
          setDomain("second.example");
        }}
        type="button"
      >
        Switch test domain
      </button>
      <AddDomainPage domain={domain} organization={organization} />
    </>
  );
};

const decodeOrg = Schema.decodeUnknownSync(Schema.toCodecJson(Organization));

const LiveDomainPage = ({ id }: { readonly id: string }) => {
  const { active } = useOrganizations();

  if (active === null) {
    return null;
  }

  return (
    <DomainPage
      organization={active}
      sendingDomainId={SendingDomainIdSchema.make(id)}
    />
  );
};

const preventDownloadNavigation = (event: MouseEvent) => {
  if (event.target instanceof HTMLAnchorElement && event.target.download) {
    event.preventDefault();
  }
};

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

describe("Sending Domains in the dashboard", () => {
  beforeEach(() => {
    server.use(DEFAULT_INSTANCE_STATUS);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("lists each domain with whether Campaigns can be sent from it, and what stops one", async () => {
    server.use(
      organizations,
      http.get(DOMAINS, () =>
        HttpResponse.json([
          ACME_DOMAIN,
          {
            ...ACME_DOMAIN_HELD,
            domain: "bolt.example",
            id: "sdm_01h455vb4pex5vsknk084sn02r",
          },
        ])
      )
    );
    renderWithOrganizations(<DomainsPage organization={organization} />);

    const rows = await screen.findAllByRole("row");

    expect(rows.map((row) => row.textContent)).toStrictEqual([
      expect.stringContaining("Domain"),
      expect.stringContaining("ReadyEvery record passes"),
      expect.stringContaining("Can’t send yetFix 1 DKIM record and DMARC"),
    ]);
    expect(
      screen.getByRole("link", { name: "acme.example" }).getAttribute("href")
    ).toBe(`/domains/${ACME_DOMAIN.id}`);
  });

  it("invites adding the first domain", async () => {
    server.use(
      organizations,
      http.get(DOMAINS, () => HttpResponse.json([]))
    );
    renderWithOrganizations(<DomainsPage organization={organization} />);

    await expect(screen.findByText("No domains yet")).resolves.toBeDefined();
    expect(
      screen.getByRole("link", { name: "Add a domain" }).getAttribute("href")
    ).toBe("/domains/new");
  });

  it("refuses a domain or selector DNS can't name, and a selector given twice, before sending anything", async () => {
    let posted = false;
    server.use(
      organizations,
      http.post(DOMAINS, () => {
        posted = true;

        return HttpResponse.json(ACME_DOMAIN, { status: 201 });
      })
    );
    renderWithOrganizations(<AddDomainPage organization={organization} />);

    fireEvent.change(await screen.findByRole("textbox", { name: "Domain" }), {
      target: { value: "acme" },
    });
    fireEvent.change(screen.getByLabelText("Selector 1"), {
      target: { value: "pm._domainkey.acme.example" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Add another selector" })
    );
    fireEvent.change(screen.getByLabelText("Selector 2"), {
      target: { value: "s1" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Add another selector" })
    );
    fireEvent.change(screen.getByLabelText("Selector 3"), {
      target: { value: "S1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add domain" }));

    await expect(
      screen.findByText("Fix 4 fields to add the domain.")
    ).resolves.toBeDefined();
    expect(screen.getByText("Enter a domain like example.com.")).toBeDefined();
    expect(
      screen.getByText("Enter only the selector, the part before ._domainkey.")
    ).toBeDefined();
    expect(screen.getAllByText("Enter each selector once.")).toHaveLength(2);
    expect(posted).toBeFalsy();
  });

  it("moves focus to the selector added, and to the one before a selector removed", async () => {
    server.use(organizations);
    renderWithOrganizations(<AddDomainPage organization={organization} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "Add another selector" })
    );

    await expect
      .poll(() => document.activeElement)
      .toBe(screen.getByLabelText("Selector 2"));

    for (const _ of [3, 4, 5]) {
      fireEvent.click(
        screen.getByRole("button", { name: "Add another selector" })
      );
    }

    await expect
      .poll(() => document.activeElement)
      .toBe(screen.getByLabelText("Selector 5"));
    expect(
      screen.queryByRole("button", { name: "Add another selector" })
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Remove selector 5" }));

    await expect
      .poll(() => document.activeElement)
      .toBe(screen.getByLabelText("Selector 4"));
  });

  it("adds a domain, lowercased, and opens its page", async () => {
    let payload: unknown;
    server.use(
      organizations,
      http.post(DOMAINS, async ({ request }) => {
        payload = await request.json();

        return HttpResponse.json(ACME_DOMAIN, { status: 201 });
      })
    );

    const router = renderWithOrganizations(
      <AddDomainPage domain="acme.example" organization={organization} />
    );

    await expect(
      screen.findByDisplayValue("acme.example")
    ).resolves.toBeDefined();
    fireEvent.change(screen.getByLabelText("Selector 1"), {
      target: { value: " PM " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add domain" }));

    await vi.waitFor(() =>
      expect(router.state.location.pathname).toBe(`/domains/${ACME_DOMAIN.id}`)
    );
    expect(payload).toStrictEqual({
      dkimSelectors: ["pm"],
      domain: "acme.example",
    });
  });

  it("says when the domain is already added", async () => {
    server.use(
      organizations,
      http.post(DOMAINS, () =>
        HttpResponse.json(
          { _tag: "SendingDomainAlreadyExists" },
          { status: 409 }
        )
      )
    );
    renderWithOrganizations(<AddDomainPage organization={organization} />);

    fireEvent.change(await screen.findByRole("textbox", { name: "Domain" }), {
      target: { value: "acme.example" },
    });
    fireEvent.change(screen.getByLabelText("Selector 1"), {
      target: { value: "pm" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add domain" }));

    await expect(screen.findByRole("alert")).resolves.toHaveProperty(
      "textContent",
      "acme.example is already added. Open it from Domains to see its records."
    );
  });

  it("checks a domain not checked yet as its page opens, and fills in its steps", async () => {
    let checks = 0;
    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.get(DOMAINS, () =>
        HttpResponse.json([checks === 0 ? UNCHECKED : ACME_DOMAIN_HELD])
      ),
      http.post(CHECK, () => {
        checks += 1;

        return HttpResponse.json(ACME_DOMAIN_HELD);
      })
    );
    renderDomain();

    await expect(
      screen.findByText("Checking its DNS records…")
    ).resolves.toBeDefined();
    await expect(
      screen.findByText("2 records need fixing")
    ).resolves.toBeDefined();
    expect(checks).toBe(1);
    expect(
      screen.getByRole("heading", {
        name: "Step 1, next: Publish your provider’s DKIM keys",
      })
    ).toBeDefined();
    expect(
      screen.getByText("The value your provider gave you for this selector")
    ).toBeDefined();
  });

  it("says a domain isn't checked, rather than still checking, when its first check fails", async () => {
    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.get(DOMAINS, () => HttpResponse.json([UNCHECKED])),
      http.post(CHECK, () =>
        HttpResponse.json(
          {
            _tag: "DnsLookupFailed",
            detail: "The DNS lookup timed out.",
            name: "pm._domainkey.acme.example",
          },
          { status: 502 }
        )
      )
    );
    renderDomain();

    await expect(screen.findByRole("alert")).resolves.toBeDefined();
    expect(screen.getByText("Not checked yet")).toBeDefined();
    expect(screen.queryByText("Checking its DNS records…")).toBeNull();
  });

  it("copies a value, and says so", async () => {
    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN_HELD]))
    );
    renderDomain();

    const copyButton = await screen.findByRole("button", {
      name: "Copy the DMARC record value",
    });

    fireEvent.click(copyButton);

    await expect(
      screen.findByText("Copied the DMARC record value")
    ).resolves.toBeDefined();
    expect(copyButton.dataset.copied).toBe("");
    await expect(navigator.clipboard.readText()).resolves.toBe(
      "v=DMARC1; p=none"
    );
  });

  it("reverts the inline copied checkmark after 1.5 seconds", async () => {
    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN_HELD]))
    );
    renderDomain();

    const copyButton = await screen.findByRole("button", {
      name: "Copy the DMARC record value",
    });

    vi.useFakeTimers();

    try {
      await act(async () => {
        fireEvent.click(copyButton);
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(copyButton.dataset.copied).toBe("");

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1500);
      });
      expect(copyButton.dataset.copied).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives SES's own values when an SES connection sends from the domain", async () => {
    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([SES])),
      http.get(DOMAINS, () =>
        HttpResponse.json([
          { ...ACME_DOMAIN_HELD, returnPath: "mail.acme.example" },
        ])
      )
    );
    renderDomain();

    await screen.findByRole("heading", {
      name: "Step 1, next: Publish Amazon SES’s DKIM keys",
    });

    expect(
      screen.getByRole("button", { name: "Copy the DKIM key value" })
    ).toBeDefined();
    expect(document.body.textContent).toContain("pm.dkim.amazonses.com");
    expect(document.body.textContent).toContain(
      "10 feedback-smtp.eu-west-1.amazonses.com"
    );
  });

  it("keeps the last results, and says which lookup failed, when a check can't run", async () => {
    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN_HELD])),
      http.post(CHECK, () =>
        HttpResponse.json(
          {
            _tag: "DnsLookupFailed",
            detail: "The DNS lookup timed out.",
            name: "_dmarc.acme.example",
          },
          { status: 502 }
        )
      )
    );
    renderDomain();

    fireEvent.click(await screen.findByRole("button", { name: "Check now" }));

    const alert = await screen.findByRole("alert");

    expect(
      within(alert).getByText("Mailquilt couldn’t check its DNS records")
    ).toBeDefined();
    expect(alert.textContent).toContain(
      "Looking up _dmarc.acme.example failed: The DNS lookup timed out."
    );
    expect(screen.getByText("Can’t send yet")).toBeDefined();
  });

  it("checks again every minute while it can't send, and stops once it's ready", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let checks = 0;
    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.get(DOMAINS, () =>
        HttpResponse.json([checks === 0 ? ACME_DOMAIN_HELD : ACME_DOMAIN])
      ),
      http.post(CHECK, () => {
        checks += 1;

        return HttpResponse.json(ACME_DOMAIN);
      })
    );
    renderDomain();

    await screen.findByText("Can’t send yet");
    await act(() => vi.advanceTimersByTimeAsync(60_000));

    await expect(screen.findByText("Ready")).resolves.toBeDefined();
    expect(checks).toBe(1);

    await act(() => vi.advanceTimersByTimeAsync(120_000));

    expect(checks).toBe(1);
  });

  it("moves focus to a step's heading when a check makes the record it was on pass", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let checks = 0;
    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.get(DOMAINS, () =>
        HttpResponse.json([checks === 0 ? ACME_DOMAIN_HELD : ACME_DOMAIN])
      ),
      http.post(CHECK, () => {
        checks += 1;

        return HttpResponse.json(ACME_DOMAIN);
      })
    );
    renderDomain();

    const copyName = await screen.findByRole("button", {
      name: "Copy the DMARC record name",
    });

    copyName.focus();
    await act(() => vi.advanceTimersByTimeAsync(60_000));

    await expect(screen.findByText("Ready")).resolves.toBeDefined();
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { name: /^Step 2/u })
    );
  });

  it("says a return path under the domain doesn't align when DMARC asks for strict SPF alignment", async () => {
    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.get(DOMAINS, () =>
        HttpResponse.json([
          {
            ...ACME_DOMAIN,
            check: {
              ...ACME_DOMAIN.check,
              returnPath: {
                aligned: false,
                hasMx: true,
                name: "mail.acme.example",
                status: "warn",
              },
              spf: { ...ACME_DOMAIN.check.spf, name: "mail.acme.example" },
              status: "warning",
            },
            returnPath: "mail.acme.example",
          },
        ])
      )
    );
    renderDomain();

    await expect(
      screen.findByText(
        "acme.example’s DMARC record asks for strict SPF alignment (aspf=s), which counts SPF toward DMARC only for acme.example itself, not a subdomain."
      )
    ).resolves.toBeDefined();
  });

  it("doesn't carry one domain's failed check over to the next domain opened", async () => {
    const BETA = {
      ...ACME_DOMAIN,
      domain: "beta.example",
      id: "sdm_01h455vb4pex5vsknk084sn02r",
    };

    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN_HELD, BETA])),
      http.post(CHECK, () =>
        HttpResponse.json(
          {
            _tag: "DnsLookupFailed",
            detail: "The DNS lookup timed out.",
            name: "_dmarc.acme.example",
          },
          { status: 502 }
        )
      )
    );

    const OneThenTheOther = () => {
      const [id, setId] = useState(ACME_DOMAIN_HELD.id);

      return (
        <>
          <button onClick={() => setId(BETA.id)} type="button">
            Open beta.example
          </button>
          <DomainPage
            organization={organization}
            sendingDomainId={SendingDomainIdSchema.make(id)}
          />
        </>
      );
    };

    renderWithOrganizations(<OneThenTheOther />);

    fireEvent.click(await screen.findByRole("button", { name: "Check now" }));
    await expect(
      screen.findByText("Mailquilt couldn’t check its DNS records")
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Open beta.example" }));

    await expect(
      screen.findByRole("heading", { name: "beta.example" })
    ).resolves.toBeDefined();
    expect(
      screen.queryByText("Mailquilt couldn’t check its DNS records")
    ).toBeNull();
  });

  it("removes a domain once confirmed, and goes back to Domains", async () => {
    let removed = false;
    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.get(DOMAINS, () => HttpResponse.json(removed ? [] : [ACME_DOMAIN])),
      http.delete(`${DOMAINS}/:sendingDomainId`, () => {
        removed = true;

        return new HttpResponse(null, { status: 204 });
      })
    );
    const router = renderDomain();

    fireEvent.click(
      await screen.findByRole("button", { name: "More for acme.example" })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Remove domain" })
    );

    const dialog = await screen.findByRole("alertdialog", {
      name: "Remove acme.example?",
    });

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Remove domain" })
    );

    await vi.waitFor(() =>
      expect(router.state.location.pathname).toBe("/domains")
    );
    expect(removed).toBeTruthy();
    await expect(
      screen.findByText("Removed acme.example")
    ).resolves.toBeDefined();
  });

  it("says when the Organization has no such domain", async () => {
    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN]))
    );
    renderDomain("sdm_01h455vb4pex5vsknk084sn02z");

    await expect(
      screen.findByText("This domain isn’t here")
    ).resolves.toBeDefined();
  });

  it("does not auto-check or show admin controls on an unready Sending Domain for a member", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let checks = 0;

    const memberOrg = Schema.decodeUnknownSync(Organization)({
      ...ACME,
      role: "member",
    });

    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...ACME, role: "member" }])
      ),
      http.get(CONNECTIONS, () => HttpResponse.json([SES])),
      http.get(DOMAINS, () => HttpResponse.json([UNCHECKED])),
      http.post(CHECK, () => {
        checks += 1;

        return HttpResponse.json(
          { _tag: "InsufficientRole", required: "admin" },
          { status: 403 }
        );
      })
    );

    renderWithOrganizations(
      <DomainPage
        organization={memberOrg}
        sendingDomainId={SendingDomainIdSchema.make(UNCHECKED.id)}
      />
    );

    await screen.findByRole("heading", { name: UNCHECKED.domain });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(65_000);
    });

    expect(checks).toBe(0);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Check now" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: `More for ${UNCHECKED.domain}` })
    ).toBeNull();
    expect(document.body.textContent).toContain(
      "Ask an organization admin or owner to check its records."
    );
  });

  it("shows a permission message instead of a connection error when a domain check returns InsufficientRole", async () => {
    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN])),
      http.post(CHECK, () =>
        HttpResponse.json(
          { _tag: "InsufficientRole", required: "admin" },
          { status: 403 }
        )
      )
    );
    renderDomain();

    fireEvent.click(await screen.findByRole("button", { name: "Check now" }));

    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toContain(
      "You don’t have permission to check this domain"
    );
    expect(alert.textContent).not.toContain("couldn’t reach its server");
  });

  it("hides add and remove domain controls from a member on Domains and AddDomainPage", async () => {
    const memberOrg = Schema.decodeUnknownSync(Organization)({
      ...ACME,
      role: "member",
    });

    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...ACME, role: "member" }])
      ),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN]))
    );

    renderWithOrganizations(<DomainsPage organization={memberOrg} />);

    await expect(
      screen.findByRole("link", { name: "acme.example" })
    ).resolves.toBeDefined();
    expect(screen.queryByRole("link", { name: "Add a domain" })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "More for acme.example" })
    ).toBeNull();

    renderWithOrganizations(<AddDomainPage organization={memberOrg} />);

    await expect(
      screen.findByRole("heading", { name: "Admin access required" })
    ).resolves.toBeDefined();
    expect(screen.queryByRole("button", { name: "Add domain" })).toBeNull();
  });

  it("enforces the 253-character DNS name limit in AddDomainPage and updates the domain input when the domain prop changes", async () => {
    let posted = 0;

    server.use(
      organizations,
      http.post(DOMAINS, () => {
        posted += 1;

        return HttpResponse.json(ACME_DOMAIN, { status: 201 });
      })
    );

    renderWithOrganizations(<SwitchableAddDomain />);

    const domainInput = await screen.findByRole<HTMLInputElement>("textbox", {
      name: "Domain",
    });

    expect(domainInput.value).toBe("first.example");

    fireEvent.click(screen.getByRole("button", { name: "Switch test domain" }));

    await expect.poll(() => domainInput.value).toBe("second.example");

    const label = "a".repeat(60);
    const longDomain = `${label}.${label}.${label}.${label}.com`;

    fireEvent.change(domainInput, { target: { value: longDomain } });
    fireEvent.change(screen.getByLabelText("Selector 1"), {
      target: { value: "s1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add domain" }));

    await expect(
      screen.findAllByText(
        "This domain and its selectors are too long for DNS to look up."
      )
    ).resolves.not.toHaveLength(0);
    expect(posted).toBe(0);
  });

  it("stops 60-second polling in DomainPage after a terminal error", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let checks = 0;

    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN_HELD])),
      http.post(CHECK, () => {
        checks += 1;

        return HttpResponse.json(
          { _tag: "SendingDomainNotFound" },
          { status: 404 }
        );
      })
    );

    renderWithOrganizations(
      <DomainPage
        organization={organization}
        sendingDomainId={SendingDomainIdSchema.make(ACME_DOMAIN_HELD.id)}
      />
    );

    await screen.findByRole("heading", { name: ACME_DOMAIN_HELD.domain });
    fireEvent.click(screen.getByRole("button", { name: "Check now" }));

    await expect(
      screen.findByText("This domain no longer exists")
    ).resolves.toBeDefined();
    expect(checks).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(130_000);
    });

    expect(checks).toBe(1);
  });

  it("shortens subdomain Sending Domain record names against the parent zone apex on Cloudflare", async () => {
    const subdomain = {
      ...ACME_DOMAIN_HELD,
      check: {
        ...ACME_DOMAIN_HELD.check,
        dkim: [
          {
            name: "s1._domainkey.news.example.com",
            problem: "missing",
            selector: "s1",
            status: "fail",
          },
        ],
        dmarc: {
          name: "_dmarc.news.example.com",
          policy: null,
          problem: "missing",
          record: null,
          status: "fail",
        },
        dnsHost: "cloudflare",
        dnsZoneApex: "example.com",
        spf: {
          name: "news.example.com",
          problem: "missing",
          record: null,
          status: "warn",
        },
      },
      dkimSelectors: ["s1"],
      domain: "news.example.com",
    };

    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.get(DOMAINS, () => HttpResponse.json([subdomain]))
    );
    renderDomain(subdomain.id);

    await screen.findByRole("heading", { name: "news.example.com" });

    fireEvent.click(
      screen.getByRole("button", { name: "Copy the DKIM key name" })
    );
    await expect(navigator.clipboard.readText()).resolves.toBe(
      "s1._domainkey.news"
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Copy the DMARC record name" })
    );
    await expect(navigator.clipboard.readText()).resolves.toBe("_dmarc.news");

    fireEvent.click(
      screen.getByRole("button", { name: "Copy the SPF record name" })
    );
    await expect(navigator.clipboard.readText()).resolves.toBe("news");

    fireEvent.click(
      screen.getByRole("button", { name: "Show full host names" })
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Copy the DKIM key name" })
    );
    await expect(navigator.clipboard.readText()).resolves.toBe(
      "s1._domainkey.news.example.com"
    );
  });

  it("keeps full host names on DomainPage when the zone apex is unknown", async () => {
    const subdomainWithoutZoneApex = {
      ...ACME_DOMAIN_HELD,
      check: {
        ...ACME_DOMAIN_HELD.check,
        dkim: [
          {
            name: "s1._domainkey.news.example.com",
            problem: "missing",
            selector: "s1",
            status: "fail",
          },
        ],
        dmarc: {
          name: "_dmarc.news.example.com",
          policy: null,
          problem: "missing",
          record: null,
          status: "fail",
        },
        dnsHost: "cloudflare",
        dnsZoneApex: null,
        spf: {
          name: "news.example.com",
          problem: "missing",
          record: null,
          status: "warn",
        },
      },
      dkimSelectors: ["s1"],
      domain: "news.example.com",
    };

    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.get(DOMAINS, () => HttpResponse.json([subdomainWithoutZoneApex]))
    );
    renderDomain(subdomainWithoutZoneApex.id);

    await screen.findByRole("heading", { name: "news.example.com" });

    expect(
      screen.queryByRole("button", { name: "Show full host names" })
    ).toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Copy the DKIM key name" })
    );
    await expect(navigator.clipboard.readText()).resolves.toBe(
      "s1._domainkey.news.example.com"
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Copy the DMARC record name" })
    );
    await expect(navigator.clipboard.readText()).resolves.toBe(
      "_dmarc.news.example.com"
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Copy the SPF record name" })
    );
    await expect(navigator.clipboard.readText()).resolves.toBe(
      "news.example.com"
    );
  });

  it("hides Download BIND file when no missing records are safe to import", async () => {
    const existingWarningsAndApexMx = {
      ...ACME_DOMAIN,
      check: {
        ...ACME_DOMAIN.check,
        dmarc: {
          name: "_dmarc.acme.example",
          policy: "none",
          problem: "policy-none",
          record: "v=DMARC1; p=none",
          status: "warn",
        },
        returnPath: {
          aligned: true,
          hasMx: false,
          name: "acme.example",
          status: "warn",
        },
        spf: {
          name: "acme.example",
          problem: "several",
          record: null,
          status: "warn",
        },
        status: "warning",
      },
      returnPath: "acme.example",
    };

    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([SES])),
      http.get(DOMAINS, () => HttpResponse.json([existingWarningsAndApexMx]))
    );
    renderDomain();

    await screen.findByRole("button", { name: "Add records to Cloudflare" });

    expect(
      screen.queryByRole("button", { name: "Download BIND file" })
    ).toBeNull();
  });

  it("keeps Cloudflare DNS apply pending when Clear preview is clicked mid-flight", async () => {
    const applyStarted = Deferred.makeUnsafe<boolean>();
    const releaseApply = Deferred.makeUnsafe<boolean>();
    let applyCount = 0;

    const cloudflareDomain = {
      ...ACME_DOMAIN_HELD,
      check: {
        ...ACME_DOMAIN_HELD.check,
        dnsHost: "cloudflare",
      },
    };

    try {
      server.use(
        organizations,
        http.get(CONNECTIONS, () => HttpResponse.json([SES])),
        http.get(DOMAINS, () => HttpResponse.json([cloudflareDomain])),
        http.post(
          `${DOMAINS}/:sendingDomainId/cloudflare-dns`,
          async ({ request }) => {
            const body = Schema.decodeUnknownSync(
              Schema.Struct({
                mode: Schema.Literals(["apply", "preview"]),
              })
            )(await request.json());

            if (body.mode === "preview") {
              return HttpResponse.json({
                actions: [
                  {
                    action: "create",
                    content: "v=DMARC1; p=none",
                    name: "_dmarc.acme.example",
                    priority: null,
                    reason: "Missing DMARC record",
                    type: "TXT",
                  },
                ],
                mode: "preview",
                zoneName: "acme.example",
              });
            }

            applyCount += 1;
            Deferred.doneUnsafe(applyStarted, Effect.succeed(true));
            await Effect.runPromise(Deferred.await(releaseApply));

            return HttpResponse.json({
              actions: [
                {
                  action: "create",
                  content: "v=DMARC1; p=none",
                  name: "_dmarc.acme.example",
                  priority: null,
                  reason: "Missing DMARC record",
                  type: "TXT",
                },
              ],
              appliedCount: 1,
              domain: ACME_DOMAIN,
              mode: "apply",
              skippedCount: 0,
              zoneName: "acme.example",
            });
          }
        )
      );
      renderDomain();

      fireEvent.click(
        await screen.findByRole("button", { name: "Add records to Cloudflare" })
      );

      const dialog = await screen.findByRole("dialog");

      fireEvent.change(
        within(dialog).getByLabelText("One-time Cloudflare API token"),
        { target: { value: "cf-secret-token" } }
      );
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Preview changes" })
      );

      const clearPreview = await within(dialog).findByRole("button", {
        name: "Clear preview",
      });

      const applyButton = within(dialog).getByRole("button", {
        name: "Add 1 record",
      });

      fireEvent.click(applyButton);
      await Effect.runPromise(Deferred.await(applyStarted));

      await expect
        .poll(() => applyButton.hasAttribute("disabled"))
        .toBeTruthy();

      fireEvent.click(clearPreview);

      expect(applyButton.hasAttribute("disabled")).toBeTruthy();
      expect(
        within(dialog).getByText("Planned changes for zone acme.example")
      ).toBeDefined();
      expect(applyCount).toBe(1);

      Deferred.doneUnsafe(releaseApply, Effect.succeed(true));

      await expect(
        screen.findByText("Cloudflare DNS updated")
      ).resolves.toBeDefined();
    } finally {
      Deferred.doneUnsafe(releaseApply, Effect.succeed(true));
    }
  });

  it("exports only missing safe records when Download BIND file is clicked", async () => {
    const missingDkimAndSubdomainMx = {
      ...ACME_DOMAIN_HELD,
      check: {
        ...ACME_DOMAIN_HELD.check,
        dmarc: ACME_DOMAIN.check.dmarc,
        returnPath: {
          aligned: true,
          hasMx: false,
          name: "mail.acme.example",
          status: "warn",
        },
        spf: {
          name: "mail.acme.example",
          problem: null,
          record: "v=spf1 include:amazonses.com ~all",
          status: "pass",
        },
      },
      returnPath: "mail.acme.example",
    };

    const createObjectURL = vi.spyOn(URL, "createObjectURL");

    document.addEventListener("click", preventDownloadNavigation);

    try {
      server.use(
        organizations,
        http.get(CONNECTIONS, () => HttpResponse.json([SES])),
        http.get(DOMAINS, () => HttpResponse.json([missingDkimAndSubdomainMx]))
      );
      renderDomain();

      const downloadButton = await screen.findByRole("button", {
        name: "Download BIND file",
      });

      fireEvent.click(downloadButton);

      const exportedBlob = createObjectURL.mock.calls[0]?.[0];

      expect(exportedBlob).toBeInstanceOf(Blob);

      const text =
        exportedBlob instanceof Blob ? await exportedBlob.text() : "";

      expect(text).toBe(
        [
          "; Mailquilt DNS records for acme.example",
          "$ORIGIN acme.example.",
          "$TTL 300",
          "",
          "pm._domainkey.acme.example. 300 IN CNAME pm.dkim.amazonses.com.",
          "mail.acme.example. 300 IN MX 10 feedback-smtp.eu-west-1.amazonses.com.",
          "",
        ].join("\n")
      );

      const guideLink = screen.getByRole("link", {
        name: "Read the guide (opens in a new tab)",
      });

      expect({
        href: guideLink.getAttribute("href"),
        rel: guideLink.getAttribute("rel"),
        target: guideLink.getAttribute("target"),
      }).toStrictEqual({
        href: "https://mailquilt.com/docs/deliverability/sending-domains",
        rel: "noopener noreferrer",
        target: "_blank",
      });
    } finally {
      document.removeEventListener("click", preventDownloadNavigation);
      createObjectURL.mockRestore();
    }
  });

  it("defaults DMARC to p=none with an optional rua note and switches to p=quarantine", async () => {
    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN_HELD]))
    );
    renderDomain();

    await screen.findByText("Monitor only (recommended safe start)");
    expect(document.body.textContent).toContain("v=DMARC1; p=none");
    expect(document.body.textContent).toContain(
      "rua=mailto:dmarc@acme.example"
    );

    fireEvent.click(
      screen.getByRole("radio", { name: /Quarantine failing mail/u })
    );

    const copyButton = screen.getByRole("button", {
      name: "Copy the DMARC record value",
    });

    fireEvent.click(copyButton);
    await expect(navigator.clipboard.readText()).resolves.toBe(
      "v=DMARC1; p=quarantine"
    );
  });

  it("edits a domain's DKIM selectors and return path and re-checks DNS on save", async () => {
    const saved: unknown[] = [];
    let checkCalls = 0;

    const updatedDomain = {
      ...ACME_DOMAIN_HELD,
      check: null,
      dkimSelectors: ["new1"] as const,
      returnPath: "bounces.acme.example",
    };

    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN_HELD])),
      http.put(`${DOMAINS}/:sendingDomainId`, async ({ request }) => {
        saved.push(await request.json());

        return HttpResponse.json(updatedDomain);
      }),
      http.post(CHECK, () => {
        checkCalls += 1;

        return HttpResponse.json({
          ...updatedDomain,
          check: ACME_DOMAIN.check,
        });
      })
    );

    renderDomain();

    fireEvent.click(
      await screen.findByRole("button", {
        name: `More for ${ACME_DOMAIN_HELD.domain}`,
      })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Edit domain" })
    );

    const dialog = await screen.findByRole("dialog");

    fireEvent.change(within(dialog).getByLabelText("Selector 1"), {
      target: { value: "new1" },
    });
    fireEvent.change(
      within(dialog).getByLabelText("Return path domain (optional)"),
      { target: { value: "bounces.acme.example" } }
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save changes" })
    );

    await screen.findByText(`Updated ${ACME_DOMAIN_HELD.domain}`);
    expect(saved).toStrictEqual([
      {
        dkimSelectors: ["new1"],
        returnPath: "bounces.acme.example",
      },
    ]);
    expect(checkCalls).toBe(1);
  });

  it("links back to the campaign when returnToCampaign is set", async () => {
    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN]))
    );

    renderWithOrganizations(
      <DomainPage
        organization={organization}
        returnToCampaign={CampaignIdSchema.make(
          "cmp_01h455vb4pex5vsknk084sn02q"
        )}
        sendingDomainId={SendingDomainIdSchema.make(ACME_DOMAIN.id)}
      />
    );

    const backLink = await screen.findByRole("link", {
      name: "Back to campaign",
    });

    expect(backLink.getAttribute("href")).toBe(
      "/campaigns/cmp_01h455vb4pex5vsknk084sn02q"
    );
  });

  it("shows specific SPF warning reasons on DomainsPage", async () => {
    const missingSpf = {
      ...ACME_DOMAIN,
      check: {
        ...ACME_DOMAIN.check,
        spf: {
          name: "acme.example",
          problem: "missing" as const,
          record: null,
          status: "warn" as const,
        },
        status: "warning" as const,
      },
      domain: "missing-spf.example",
      id: "sdm_01h455vb4pex5vsknk084sn021",
    };

    const severalSpf = {
      ...ACME_DOMAIN,
      check: {
        ...ACME_DOMAIN.check,
        spf: {
          name: "acme.example",
          problem: "several" as const,
          record: null,
          status: "warn" as const,
        },
        status: "warning" as const,
      },
      domain: "several-spf.example",
      id: "sdm_01h455vb4pex5vsknk084sn022",
    };

    server.use(
      organizations,
      http.get(DOMAINS, () => HttpResponse.json([missingSpf, severalSpf]))
    );
    renderWithOrganizations(<DomainsPage organization={organization} />);

    await screen.findByText(/No SPF record found/u);
    expect(screen.getByText(/Multiple SPF records found/u)).toBeDefined();
    expect(screen.queryByText(/SPF needs a look/u)).toBeNull();
  });

  it("toggles visibility of the one-time Cloudflare API token on the domain DNS dialog", async () => {
    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([SES])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN_HELD]))
    );
    renderDomain();

    fireEvent.click(
      await screen.findByRole("button", { name: "Add records to Cloudflare" })
    );

    const dialog = await screen.findByRole("dialog");

    const input = within(dialog).getByLabelText(
      "One-time Cloudflare API token"
    );

    const showButton = within(dialog).getByRole("button", {
      name: "Show token",
    });

    expect([
      input.getAttribute("type"),
      showButton.getAttribute("aria-pressed"),
    ]).toStrictEqual(["password", "false"]);
    fireEvent.click(showButton);
    expect([
      input.getAttribute("type"),
      showButton.getAttribute("aria-pressed"),
    ]).toStrictEqual(["text", "true"]);

    fireEvent.click(showButton);
    expect([
      input.getAttribute("type"),
      showButton.getAttribute("aria-pressed"),
    ]).toStrictEqual(["password", "false"]);
  });

  it("resets Cloudflare API token visibility when closing and reopening the dialog", async () => {
    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([SES])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN_HELD]))
    );
    renderDomain();

    fireEvent.click(
      await screen.findByRole("button", { name: "Add records to Cloudflare" })
    );

    const dialog = await screen.findByRole("dialog");

    fireEvent.click(within(dialog).getByRole("button", { name: "Show token" }));
    expect(
      within(dialog)
        .getByLabelText("One-time Cloudflare API token")
        .getAttribute("type")
    ).toBe("text");

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Add records to Cloudflare" })
    );

    const reopenedDialog = await screen.findByRole("dialog");

    expect(
      within(reopenedDialog)
        .getByLabelText("One-time Cloudflare API token")
        .getAttribute("type")
    ).toBe("password");
    expect(
      within(reopenedDialog).getByRole("button", { name: "Show token" })
    ).toBeTruthy();
  });

  it("lists provider DKIM selector examples on AddDomainPage", async () => {
    server.use(organizations);
    renderWithOrganizations(<AddDomainPage organization={organization} />);

    const selectorInput = await screen.findByLabelText("Selector 1");
    const descriptionId = selectorInput.getAttribute("aria-describedby") ?? "";

    const description = document.querySelector(
      `#${descriptionId}`
    )?.textContent;

    for (const provider of [
      "Mailgun",
      "Postmark",
      "SendGrid",
      "Resend",
      "Brevo (brevo1, brevo2)",
      "Cloudflare Email (cf-bounce)",
    ]) {
      expect(description).toContain(provider);
    }

    expect(description).not.toContain("cf2024-1");
    expect(description).not.toContain("Brevo (mail)");
  });

  it("defaults DMARC picker to p=quarantine when the existing record already has p=none", async () => {
    const policyNoneDomain = {
      ...ACME_DOMAIN,
      check: {
        ...ACME_DOMAIN.check,
        dmarc: {
          name: "_dmarc.acme.example",
          policy: "none",
          problem: "policy-none",
          record: "v=DMARC1; p=none",
          status: "warn",
        },
      },
    };

    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.get(DOMAINS, () => HttpResponse.json([policyNoneDomain]))
    );
    renderDomain();

    await screen.findByText("Quarantine failing mail (recommended next step)");
    expect(document.body.textContent).toContain(
      "Update your existing _dmarc.acme.example TXT record. Do not add a second one."
    );
    expect(document.body.textContent).toContain("v=DMARC1; p=quarantine");
  });

  it("hides Step 4 tracking domain when not hosted or missing trackingCnameTarget", async () => {
    server.use(
      organizations,
      http.get("*/api/instance", () =>
        HttpResponse.json({
          hosted: false,
          imageUploadsEnabled: false,
          magicLinkEnabled: true,
          publicPagesOrigin: null,
          setUp: true,
          signUp: "closed",
          socialProviders: { github: false, google: false },
          telemetryEnvDisabled: false,
          trackingCnameTarget: "links.hosted.example",
          turnstileSiteKey: null,
        })
      ),
      http.get(CONNECTIONS, () => HttpResponse.json([SES])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN_HELD]))
    );
    renderDomain(ACME_DOMAIN_HELD.id);

    await screen.findByText("Publish Amazon SES’s DKIM keys");
    expect(screen.queryByText(/Add a tracking domain/u)).toBeNull();
  });

  it("shows Step 4 unset, saves track.<domain>, and renders pending CopyValue + Change/Remove + BIND export", async () => {
    const savedBodies: unknown[] = [];

    const hostedStatus = http.get("*/api/instance", () =>
      HttpResponse.json({
        hosted: true,
        imageUploadsEnabled: false,
        magicLinkEnabled: true,
        publicPagesOrigin: null,
        setUp: true,
        signUp: "open",
        socialProviders: { github: false, google: false },
        telemetryEnvDisabled: false,
        trackingCnameTarget: "links.hosted.example",
        turnstileSiteKey: null,
      })
    );

    const orgWithPending = {
      ...ACME,
      trackingDomain: "track.acme.example",
      trackingDomainVerifiedAt: null,
    };

    let currentOrg: typeof ACME | typeof orgWithPending = ACME;

    server.use(
      hostedStatus,
      http.get("*/api/organizations", () => HttpResponse.json([currentOrg])),
      http.put(`${ORGANIZATION}/tracking-domain`, async ({ request }) => {
        const body = await request.json();
        savedBodies.push(body);
        currentOrg = orgWithPending;

        return HttpResponse.json(orgWithPending);
      }),
      http.get(CONNECTIONS, () => HttpResponse.json([SES])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN_HELD]))
    );
    renderWithOrganizations(<LiveDomainPage id={ACME_DOMAIN_HELD.id} />);

    const input = await screen.findByLabelText<HTMLInputElement>(
      "Tracking domain hostname"
    );

    expect(input.value).toBe("track.acme.example");
    fireEvent.click(screen.getByRole("button", { name: "Include CNAME" }));

    await screen.findByText("Pending CNAME verification");
    expect(savedBodies).toStrictEqual([
      { trackingDomain: "track.acme.example" },
    ]);
    expect(
      screen.getByRole("button", {
        name: "Copy the tracking domain CNAME name",
      })
    ).toBeDefined();
    expect(
      screen.getByRole("button", {
        name: "Copy the tracking domain CNAME value",
      })
    ).toBeDefined();
    expect(screen.getByRole("button", { name: "Change" })).toBeDefined();
    const createObjectURL = vi.spyOn(URL, "createObjectURL");

    document.addEventListener("click", preventDownloadNavigation);

    try {
      fireEvent.click(
        screen.getByRole("button", { name: "Download BIND file" })
      );

      const exportedBlob = createObjectURL.mock.calls[0]?.[0];

      const text =
        exportedBlob instanceof Blob ? await exportedBlob.text() : "";

      expect(text).toContain(
        "track.acme.example. 300 IN CNAME links.hosted.example."
      );
    } finally {
      document.removeEventListener("click", preventDownloadNavigation);
      createObjectURL.mockRestore();
    }
  });

  it("warns instead of overwriting when the organization already has a verified tracking domain on another zone", async () => {
    const otherVerifiedOrg = {
      ...ACME,
      trackingDomain: "track.other-brand.example",
      trackingDomainVerifiedAt: "2026-12-01T10:00:00.000Z",
    };

    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json({
          hosted: true,
          imageUploadsEnabled: false,
          magicLinkEnabled: true,
          publicPagesOrigin: null,
          setUp: true,
          signUp: "open",
          socialProviders: { github: false, google: false },
          telemetryEnvDisabled: false,
          trackingCnameTarget: "links.hosted.example",
          turnstileSiteKey: null,
        })
      ),
      http.get("*/api/organizations", () =>
        HttpResponse.json([otherVerifiedOrg])
      ),
      http.get(CONNECTIONS, () => HttpResponse.json([SES])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN_HELD]))
    );

    renderWithOrganizations(
      <DomainPage
        organization={decodeOrg(otherVerifiedOrg)}
        sendingDomainId={SendingDomainIdSchema.make(ACME_DOMAIN_HELD.id)}
      />
    );

    await screen.findByText(/Your organization already uses/u);
    expect(document.body.textContent).toContain("track.other-brand.example");
    expect(document.body.textContent).toContain("across all sending domains");
    expect(
      screen
        .getByRole("link", { name: /Settings › Tracking domain/u })
        .getAttribute("href")
    ).toBe("/settings/tracking-domain");
    expect(screen.queryByRole("button", { name: "Include CNAME" })).toBeNull();
  });

  it("shows Step 4 completed state when the tracking domain in the same zone is verified", async () => {
    const verifiedOrg = {
      ...ACME,
      trackingDomain: "track.acme.example",
      trackingDomainVerifiedAt: "2026-12-01T10:00:00.000Z",
    };

    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json({
          hosted: true,
          imageUploadsEnabled: false,
          magicLinkEnabled: true,
          publicPagesOrigin: null,
          setUp: true,
          signUp: "open",
          socialProviders: { github: false, google: false },
          telemetryEnvDisabled: false,
          trackingCnameTarget: "links.hosted.example",
          turnstileSiteKey: null,
        })
      ),
      http.get("*/api/organizations", () => HttpResponse.json([verifiedOrg])),
      http.get(CONNECTIONS, () => HttpResponse.json([SES])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN_HELD]))
    );

    renderWithOrganizations(
      <DomainPage
        organization={decodeOrg(verifiedOrg)}
        sendingDomainId={SendingDomainIdSchema.make(ACME_DOMAIN_HELD.id)}
      />
    );

    await screen.findByText("Verified:");
    expect(screen.getByText(/Step 4, done:/u)).toBeDefined();
    expect(
      screen
        .getByRole("link", { name: "Manage tracking domain" })
        .getAttribute("href")
    ).toBe("/settings/tracking-domain");
  });

  it("rejects the zone apex hostname inline in Step 4 instead of saving it", async () => {
    const savedBodies: unknown[] = [];

    server.use(
      organizations,
      http.get("*/api/instance", () =>
        HttpResponse.json({
          hosted: true,
          imageUploadsEnabled: false,
          magicLinkEnabled: true,
          publicPagesOrigin: null,
          setUp: true,
          signUp: "open",
          socialProviders: { github: false, google: false },
          telemetryEnvDisabled: false,
          trackingCnameTarget: "links.hosted.example",
          turnstileSiteKey: null,
        })
      ),
      http.put(`${ORGANIZATION}/tracking-domain`, async ({ request }) => {
        savedBodies.push(await request.json());

        return HttpResponse.json(ACME);
      }),
      http.get(CONNECTIONS, () => HttpResponse.json([SES])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN_HELD]))
    );

    renderWithOrganizations(<LiveDomainPage id={ACME_DOMAIN_HELD.id} />);

    const input = await screen.findByLabelText<HTMLInputElement>(
      "Tracking domain hostname"
    );

    fireEvent.change(input, { target: { value: "acme.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Include CNAME" }));

    const alert = await screen.findByText(
      "Enter a subdomain of acme.example, such as track.acme.example."
    );

    expect(alert).toBeDefined();
    expect(savedBodies).toStrictEqual([]);
  });

  it("shows read-only Step 4 copy for a member in unset and pending states without helper-bar claims", async () => {
    const hostedStatus = http.get("*/api/instance", () =>
      HttpResponse.json({
        hosted: true,
        imageUploadsEnabled: false,
        magicLinkEnabled: true,
        publicPagesOrigin: null,
        setUp: true,
        signUp: "open",
        socialProviders: { github: false, google: false },
        telemetryEnvDisabled: false,
        trackingCnameTarget: "links.hosted.example",
        turnstileSiteKey: null,
      })
    );

    const memberUnset = { ...ACME, role: "member" as const };

    server.use(
      hostedStatus,
      http.get("*/api/organizations", () => HttpResponse.json([memberUnset])),
      http.get(CONNECTIONS, () => HttpResponse.json([SES])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN_HELD]))
    );

    renderWithOrganizations(
      <DomainPage
        organization={decodeOrg(memberUnset)}
        sendingDomainId={SendingDomainIdSchema.make(ACME_DOMAIN_HELD.id)}
      />
    );

    await screen.findByText(
      /No tracking domain is configured yet\. Ask an organization owner or admin to add one in/u
    );
    expect(document.body.textContent).not.toContain("add one here");
    expect(screen.queryByRole("button", { name: "Include CNAME" })).toBeNull();

    cleanup();

    const memberPending = {
      ...memberUnset,
      trackingDomain: "track.acme.example",
      trackingDomainVerifiedAt: null,
    };

    server.use(
      hostedStatus,
      http.get("*/api/organizations", () => HttpResponse.json([memberPending])),
      http.get(CONNECTIONS, () => HttpResponse.json([SES])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN_HELD]))
    );

    renderWithOrganizations(
      <DomainPage
        organization={decodeOrg(memberPending)}
        sendingDomainId={SendingDomainIdSchema.make(ACME_DOMAIN_HELD.id)}
      />
    );

    await screen.findByText("Pending CNAME verification");
    expect(document.body.textContent).not.toContain(
      "Included in Add records to Cloudflare"
    );
    expect(screen.queryByRole("button", { name: "Change" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
  });

  it("moves keyboard focus cleanly across Change and Cancel in Step 4", async () => {
    const pendingOrg = {
      ...ACME,
      trackingDomain: "track.acme.example",
      trackingDomainVerifiedAt: null,
    };

    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json({
          hosted: true,
          imageUploadsEnabled: false,
          magicLinkEnabled: true,
          publicPagesOrigin: null,
          setUp: true,
          signUp: "open",
          socialProviders: { github: false, google: false },
          telemetryEnvDisabled: false,
          trackingCnameTarget: "links.hosted.example",
          turnstileSiteKey: null,
        })
      ),
      http.get("*/api/organizations", () => HttpResponse.json([pendingOrg])),
      http.get(CONNECTIONS, () => HttpResponse.json([SES])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN_HELD]))
    );

    renderWithOrganizations(
      <DomainPage
        organization={decodeOrg(pendingOrg)}
        sendingDomainId={SendingDomainIdSchema.make(ACME_DOMAIN_HELD.id)}
      />
    );

    const changeButton = await screen.findByRole("button", { name: "Change" });

    fireEvent.click(changeButton);

    const input = await screen.findByLabelText<HTMLInputElement>(
      "Tracking domain hostname"
    );

    expect(document.activeElement).toBe(input);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    const heading = await screen.findByRole("heading", {
      name: /Add a tracking domain/u,
    });

    expect(document.activeElement).toBe(heading);
  });

  it("rejects tracking domain hostnames outside the sending domain zone", async () => {
    let putCalls = 0;

    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json({
          hosted: true,
          imageUploadsEnabled: false,
          magicLinkEnabled: true,
          publicPagesOrigin: null,
          setUp: true,
          signUp: "open",
          socialProviders: { github: false, google: false },
          telemetryEnvDisabled: false,
          trackingCnameTarget: "links.hosted.example",
          turnstileSiteKey: null,
        })
      ),
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.put(`${ORGANIZATION}/tracking-domain`, () => {
        putCalls += 1;

        return HttpResponse.json(ACME);
      }),
      http.get(CONNECTIONS, () => HttpResponse.json([SES])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN_HELD]))
    );

    renderWithOrganizations(
      <DomainPage
        organization={decodeOrg(ACME)}
        sendingDomainId={SendingDomainIdSchema.make(ACME_DOMAIN_HELD.id)}
      />
    );

    const input = await screen.findByLabelText("Tracking domain hostname");

    fireEvent.change(input, { target: { value: "track.other.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Include CNAME" }));

    await expect(
      screen.findByText(/Enter a subdomain of acme\.example/u)
    ).resolves.toBeDefined();
    expect(putCalls).toBe(0);
  });

  it("disables Cloudflare DNS dialog inputs and policy choices while a request is pending", async () => {
    const { promise: pending, resolve: release } =
      Promise.withResolvers<undefined>();

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(CONNECTIONS, () => HttpResponse.json([SES])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN_HELD])),
      http.post(
        `${DOMAINS}/${ACME_DOMAIN_HELD.id}/cloudflare-dns`,
        async () => {
          await pending;

          return HttpResponse.json({
            actions: [],
            mode: "preview",
            zoneName: "acme.example",
          });
        }
      )
    );

    renderWithOrganizations(
      <DomainPage
        organization={decodeOrg(ACME)}
        sendingDomainId={SendingDomainIdSchema.make(ACME_DOMAIN_HELD.id)}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Add records to Cloudflare" })
    );

    const dialog = await screen.findByRole("dialog");

    const tokenInput = within(dialog).getByLabelText(
      "One-time Cloudflare API token"
    );

    const toggleButton = within(dialog).getByRole("button", {
      name: "Show token",
    });

    fireEvent.change(tokenInput, { target: { value: "test-token-aaaa" } });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Preview changes" })
    );

    await expect
      .poll(() => ({
        inputDisabled: tokenInput.hasAttribute("disabled"),
        radioDisabled:
          within(dialog)
            .getByRole("radio", { name: /Quarantine failing mail/u })
            .getAttribute("aria-disabled") === "true",
        toggleDisabled: toggleButton.hasAttribute("disabled"),
      }))
      .toStrictEqual({
        inputDisabled: true,
        radioDisabled: true,
        toggleDisabled: true,
      });

    release(undefined);

    await expect
      .poll(() => ({
        inputDisabled: tokenInput.hasAttribute("disabled"),
        toggleDisabled: toggleButton.hasAttribute("disabled"),
      }))
      .toStrictEqual({ inputDisabled: false, toggleDisabled: false });
  });

  it("shows the inherited parent DMARC host in DmarcPolicyPicker for subdomains with policy none", async () => {
    const subdomain = {
      ...ACME_DOMAIN_HELD,
      check: {
        ...ACME_DOMAIN_HELD.check,
        dmarc: {
          ...ACME_DOMAIN_HELD.check.dmarc,
          name: "_dmarc.example.com",
          problem: "policy-none",
          record: "v=DMARC1; p=none",
          status: "fail",
        },
      },
      domain: "news.example.com",
    };

    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.get(DOMAINS, () => HttpResponse.json([subdomain]))
    );

    renderWithOrganizations(
      <DomainPage
        organization={decodeOrg(ACME)}
        sendingDomainId={SendingDomainIdSchema.make(subdomain.id)}
      />
    );

    await expect(
      screen.findByText(/Update your existing/u)
    ).resolves.toBeDefined();
    expect(screen.getAllByText("_dmarc.example.com").length).toBeGreaterThan(0);
    expect(screen.queryByText("_dmarc.news.example.com")).toBeNull();
  });

  it("does not trigger a duplicate check when EditDomainDialog saves and clears firstCheckRunning if the recheck fails", async () => {
    let checkCalls = 0;

    let currentDomain: Omit<typeof ACME_DOMAIN_HELD, "check"> & {
      check: typeof ACME_DOMAIN_HELD.check | null;
    } = ACME_DOMAIN_HELD;

    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.get(DOMAINS, () => HttpResponse.json([currentDomain])),
      http.put(`${DOMAINS}/${ACME_DOMAIN_HELD.id}`, () => {
        currentDomain = { ...ACME_DOMAIN_HELD, check: null };

        return HttpResponse.json(currentDomain);
      }),
      http.post(CHECK, () => {
        checkCalls += 1;

        return HttpResponse.json(
          { _tag: "DnsLookupFailed", detail: "NXDOMAIN", name: "acme.example" },
          { status: 502 }
        );
      })
    );

    renderWithOrganizations(
      <DomainPage
        organization={decodeOrg(ACME)}
        sendingDomainId={SendingDomainIdSchema.make(ACME_DOMAIN_HELD.id)}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", {
        name: `More for ${ACME_DOMAIN_HELD.domain}`,
      })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Edit domain" })
    );

    const dialog = await screen.findByRole("dialog", {
      name: `Edit ${ACME_DOMAIN_HELD.domain}`,
    });

    fireEvent.change(within(dialog).getByLabelText("Selector 1"), {
      target: { value: "s2" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Save changes" })
    );

    await expect
      .poll(() =>
        screen.queryByRole("dialog", {
          name: `Edit ${ACME_DOMAIN_HELD.domain}`,
        })
      )
      .toBeNull();
    await expect(
      screen.findByText("Check now to look its records up.")
    ).resolves.toBeDefined();
    expect(checkCalls).toBe(1);
    expect(
      screen.getByRole("button", { name: "Add records to Cloudflare" })
    ).toBeDefined();
    expect(screen.getByRole("button", { name: "Check now" })).toBeDefined();
    expect(screen.queryByText("Checking its DNS records…")).toBeNull();
  });

  it("clears SendingDomainAlreadyExists error on input edit in AddDomainPage", async () => {
    server.use(
      organizations,
      http.post(DOMAINS, () =>
        HttpResponse.json(
          { _tag: "SendingDomainAlreadyExists" },
          { status: 409 }
        )
      )
    );

    renderWithOrganizations(<AddDomainPage organization={decodeOrg(ACME)} />);

    const domainInput = await screen.findByRole("textbox", { name: "Domain" });
    fireEvent.change(domainInput, { target: { value: "acme.example" } });
    fireEvent.change(screen.getByLabelText("Selector 1"), {
      target: { value: "s1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add domain" }));

    await expect(
      screen.findByText(
        "acme.example is already added. Open it from Domains to see its records."
      )
    ).resolves.toBeDefined();

    fireEvent.change(domainInput, { target: { value: "new.example" } });

    await expect.poll(() => screen.queryByText(/is already added/u)).toBeNull();
  });

  it("rejects a non-ASCII Cloudflare API token before calling the server in CloudflareDnsDialog", async () => {
    let calls = 0;

    server.use(
      organizations,
      http.get(CONNECTIONS, () => HttpResponse.json([])),
      http.get(DOMAINS, () => HttpResponse.json([ACME_DOMAIN_HELD])),
      http.post(`${DOMAINS}/${ACME_DOMAIN_HELD.id}/cloudflare-dns`, () => {
        calls += 1;

        return HttpResponse.json({
          actions: [],
          mode: "preview",
          zoneName: "acme.example",
        });
      })
    );

    renderWithOrganizations(
      <DomainPage
        organization={decodeOrg(ACME)}
        sendingDomainId={SendingDomainIdSchema.make(ACME_DOMAIN_HELD.id)}
      />
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Add records to Cloudflare" })
    );

    const dialog = await screen.findByRole("dialog");

    const tokenInput = within(dialog).getByLabelText(
      "One-time Cloudflare API token"
    );

    fireEvent.change(tokenInput, { target: { value: "tokén-non-ascii" } });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Preview changes" })
    );

    await expect(
      within(dialog).findByText(
        "Use only printable ASCII characters without line breaks."
      )
    ).resolves.toBeDefined();
    expect(calls).toBe(0);
  });
});
