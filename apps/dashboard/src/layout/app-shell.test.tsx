import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { delay, http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { authClient } from "../auth/auth-client.ts";
import { OrganizationSettingsPage } from "../organizations/organization-settings-page.tsx";
import { useOrganizations } from "../organizations/organizations.tsx";
import {
  ACME,
  BOLT,
  renderInAppRouter,
} from "../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { AppShell } from "./app-shell.tsx";
import { SignedInApp } from "./signed-in-app.tsx";

const MembersSettings = () => {
  const { active } = useOrganizations();

  return active === null ? null : (
    <OrganizationSettingsPage activeTab="members" organization={active} />
  );
};

const SESSION = {
  session: { expiresAt: "2026-12-01T00:00:00.000Z", id: "s", userId: "u" },
  user: { email: "ada@example.com", emailVerified: true, id: "u", name: "Ada" },
};

const ADA = {
  createdAt: "2026-11-21T09:00:00.000Z",
  email: "ada@example.com",
  engagement: {
    bounced: 0,
    clicked: 0,
    complained: 0,
    lastClickedAt: null,
    lastOpenedAt: null,
    lastSentAt: null,
    opened: 0,
    sent: 0,
    unsubscribed: 0,
  },
  addressFlags: [],
  addressVerificationStatus: null,
  addressVerifiedAt: null,
  fields: {},
  id: "cnt_01h455vb4pex5vsknk084sn02q",
  optedOutAt: null,
  subscriptions: [],
  suppression: null,
  tags: [],
};

const ORGANIZATION = "*/api/organizations/:organizationId";

const SELF_HOSTED_INSTANCE = {
  hosted: false,
  imageUploadsEnabled: false,
  magicLinkEnabled: false,
  setUp: true,
  signUp: "invite-only",
  socialProviders: { github: false, google: false },
  publicPagesOrigin: null,
  telemetryEnvDisabled: false,
  trackingCnameTarget: null,
  turnstileSiteKey: null,
} as const;

const signedIn = [
  http.get("*/api/auth/get-session", () => HttpResponse.json(SESSION)),
  http.get("*/api/instance", () => HttpResponse.json(SELF_HOSTED_INSTANCE)),
  http.get("*/api/invitations/pending", () => HttpResponse.json([])),
  http.get("*/api/organizations", () => HttpResponse.json([ACME])),
];

const quietOrganization = [
  http.get(`${ORGANIZATION}/automations`, () => HttpResponse.json([])),
  http.get(`${ORGANIZATION}/campaigns`, () =>
    HttpResponse.json({
      campaigns: [],
      next: null,
      previous: null,
      start: 0,
      total: 0,
    })
  ),
  http.get(`${ORGANIZATION}/contact-fields`, () => HttpResponse.json([])),
  http.get(`${ORGANIZATION}/lists`, () => HttpResponse.json([])),
  http.get(`${ORGANIZATION}/segments`, () => HttpResponse.json([])),
  http.get(`${ORGANIZATION}/tags`, () => HttpResponse.json([])),
  http.get(`${ORGANIZATION}/provider-connections`, () => HttpResponse.json([])),
  http.get(`${ORGANIZATION}/contacts`, () =>
    HttpResponse.json({
      contacts: [],
      next: null,
      previous: null,
      start: 0,
      total: 0,
    })
  ),
  http.get(`${ORGANIZATION}/templates`, () =>
    HttpResponse.json({
      next: null,
      previous: null,
      start: 0,
      templates: [],
      total: 0,
    })
  ),
  http.get(`${ORGANIZATION}/sending-domains`, () => HttpResponse.json([])),
  http.get(`${ORGANIZATION}/suppressions`, () =>
    HttpResponse.json({
      next: null,
      previous: null,
      start: 0,
      suppressions: [],
      total: 0,
    })
  ),
];

const contactsPage = (total: number, totalCapped = false) => ({
  contacts: [ADA],
  next: ADA.id,
  previous: null,
  start: 0,
  total,
  totalCapped,
});

const renderShell = (options?: {
  readonly initialEntries?: string[];
  readonly retry?: boolean;
}) => {
  const router = renderInAppRouter(
    <SignedInApp>
      <AppShell>
        <p>Page</p>
      </AppShell>
    </SignedInApp>,
    {
      initialEntries: options?.initialEntries,
      queryClient: createTestQueryClient({ retry: options?.retry ?? false }),
    }
  );

  act(() => authClient.$store.notify("$sessionSignal"));

  return router;
};

// WARNING: the loading frame's own menu button is inert, which happy-dom ignores, so wait for the loaded bar, which names the Organization.
const loadedMenuButton = async () => {
  await screen.findAllByText(ACME.name, {}, { timeout: 3000 });

  return screen.getByRole("button", { name: "Open navigation" });
};

describe("app shell", () => {
  beforeEach(() => {
    server.use(
      http.get("*/api/instance", () => HttpResponse.json(SELF_HOSTED_INSTANCE)),
      http.get("*/api/invitations/pending", () => HttpResponse.json([]))
    );
  });

  afterEach(() => {
    window.happyDOM?.setViewport({ height: 768, width: 1024 });
  });

  it("counts what a built page holds beside it, and leaves out a count that's none or couldn't load", async () => {
    let listsAnswered = false;
    let providersAnswered = false;
    server.use(
      ...signedIn,
      http.get(`${ORGANIZATION}/campaigns`, () =>
        HttpResponse.json({
          campaigns: [],
          next: null,
          previous: null,
          start: 0,
          total: 64,
        })
      ),
      http.get(`${ORGANIZATION}/lists`, () => {
        listsAnswered = true;

        return HttpResponse.error();
      }),
      http.get(`${ORGANIZATION}/provider-connections`, () => {
        providersAnswered = true;

        return HttpResponse.json([]);
      }),
      http.get(`${ORGANIZATION}/contacts`, async () => {
        await vi.waitUntil(() => listsAnswered && providersAnswered);
        await delay(50);

        return HttpResponse.json(contactsPage(12_480));
      }),
      ...quietOrganization
    );

    renderShell();

    await expect(
      screen.findByRole(
        "button",
        { name: "Contacts, 12,480" },
        { timeout: 3000 }
      )
    ).resolves.toBeDefined();
    expect({
      allContacts: screen
        .getByRole("link", { name: "All contacts" })
        .getAttribute("href"),
      campaigns: Boolean(screen.getByRole("link", { name: "Campaigns, 64" })),
      customFields: screen
        .getByRole("link", { name: "Custom fields" })
        .getAttribute("href"),
      lists: Boolean(screen.getByRole("link", { name: "Lists" })),
      providers: Boolean(screen.getByRole("link", { name: "Providers" })),
      tags: screen.getByRole("link", { name: "Tags" }).getAttribute("href"),
    }).toStrictEqual({
      allContacts: "/contacts",
      campaigns: true,
      customFields: "/contacts/fields",
      lists: true,
      providers: true,
      tags: "/tags",
    });
  });

  it("renders capped sidebar counts with a trailing plus sign when totalCapped is true", async () => {
    server.use(
      ...signedIn,
      http.get(`${ORGANIZATION}/contacts`, () =>
        HttpResponse.json(contactsPage(10_000, true))
      ),
      http.get(`${ORGANIZATION}/suppressions`, () =>
        HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          suppressions: [],
          total: 10_000,
          totalCapped: true,
        })
      ),
      ...quietOrganization
    );

    renderShell();

    await expect(
      screen.findByRole(
        "button",
        { name: "Contacts, 10,000+" },
        { timeout: 3000 }
      )
    ).resolves.toBeDefined();
    expect(
      screen.getByRole("link", { name: "Suppressions, 10,000+" })
    ).toBeDefined();
  });

  it("links to Templates in the navigation alongside Home", async () => {
    server.use(...signedIn, ...quietOrganization);

    renderShell();

    const templates = await screen.findByRole(
      "link",
      { name: "Templates" },
      { timeout: 3000 }
    );

    expect(templates.getAttribute("href")).toBe("/templates");
    expect(screen.getByRole("link", { name: "Home" })).toBeDefined();
  });

  it("draws the frame with its navigation while the session and Organizations load, and adds the Organization and account once they have", async () => {
    let listed = false;
    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(SESSION)),
      http.get("*/api/organizations", async () => {
        await vi.waitUntil(() => listed, { timeout: 5000 });

        return HttpResponse.json([ACME]);
      }),
      ...quietOrganization
    );

    renderShell();

    await expect
      .poll(() => screen.queryByRole("button", { name: "Contacts" }))
      .not.toBeNull();
    expect(screen.getByText("Loading")).toBeDefined();
    expect(
      screen.queryByRole("button", { name: /^Organization:/u })
    ).toBeNull();
    expect(screen.queryByRole("button", { name: /^Account:/u })).toBeNull();

    listed = true;

    await expect(
      screen.findByRole(
        "button",
        { name: /^Organization: Acme Newsletter/u },
        { timeout: 3000 }
      )
    ).resolves.toBeDefined();
  });

  it("closes the full-screen navigation once a page is chosen", async () => {
    window.happyDOM?.setViewport({ height: 844, width: 390 });
    server.use(
      ...signedIn,
      http.get(`${ORGANIZATION}/contact-fields`, () => HttpResponse.json([])),
      http.get(`${ORGANIZATION}/lists`, () => HttpResponse.json([])),
      http.get(`${ORGANIZATION}/tags`, () => HttpResponse.json([])),
      http.get(`${ORGANIZATION}/provider-connections`, () =>
        HttpResponse.json([])
      ),
      http.get(`${ORGANIZATION}/contacts`, () =>
        HttpResponse.json(contactsPage(1))
      ),
      ...quietOrganization
    );

    renderShell();

    const menu = await loadedMenuButton();

    fireEvent.click(menu);
    expect(menu.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(screen.getByRole("link", { name: "Lists" }));

    await expect.poll(() => menu.getAttribute("aria-expanded")).toBe("false");
  });

  it("keeps Skip to content out of reach while the full-screen navigation covers the page", async () => {
    window.happyDOM?.setViewport({ height: 844, width: 390 });
    server.use(...signedIn, ...quietOrganization);

    renderShell();

    const menu = await loadedMenuButton();

    const skip = screen.getByRole("link", { name: "Skip to content" });

    expect(skip.closest("[inert]")).toBeNull();

    fireEvent.click(menu);

    await expect.poll(() => skip.closest("[inert]")).not.toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Close navigation" })
        .closest("[inert]")
    ).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Close navigation" }));

    await expect.poll(() => skip.closest("[inert]")).toBeNull();
  });

  it("gives focus back to the menu button when the navigation's Close button closes it", async () => {
    window.happyDOM?.setViewport({ height: 844, width: 390 });
    server.use(...signedIn, ...quietOrganization);

    renderShell();

    const menu = await loadedMenuButton();

    fireEvent.click(menu);

    const close = screen.getByRole("button", { name: "Close navigation" });

    close.focus();
    fireEvent.click(close);

    await expect.poll(() => document.activeElement).toBe(menu);
  });

  it("moves focus to the page when an Organization is chosen in the full-screen navigation", async () => {
    window.happyDOM?.setViewport({ height: 844, width: 390 });
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME, BOLT])),
      ...signedIn,
      ...quietOrganization
    );

    renderShell();

    fireEvent.click(await loadedMenuButton());
    fireEvent.click(
      screen.getByRole("button", { name: /^Organization: Acme Newsletter/u })
    );
    fireEvent.click(
      await screen.findByRole("menuitemradio", { name: /Bolt Weekly/u })
    );

    await expect.poll(() => document.activeElement?.id).toBe("main");
  });

  it("still renders /account and /instance when organizations fail to load, while blocking organization routes", async () => {
    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(SESSION)),
      http.get("*/api/organizations", () => HttpResponse.error())
    );

    renderShell({ initialEntries: ["/account"] });
    await expect(screen.findByText("Page")).resolves.toBeDefined();
    expect(
      screen.queryByRole("heading", { name: "Your organizations didn’t load" })
    ).toBeNull();

    cleanup();
    const router = renderShell({ initialEntries: ["/instance"] });

    expect(router.state.location.pathname).toBe("/instance");
    await expect(screen.findByText("Page")).resolves.toBeDefined();
  });

  it("does not automatically retry failed sidebar provider or domain counts", async () => {
    let providerCalls = 0;
    let domainCalls = 0;
    server.use(
      ...signedIn,
      http.get(`${ORGANIZATION}/provider-connections`, () => {
        providerCalls += 1;

        return HttpResponse.error();
      }),
      http.get(`${ORGANIZATION}/sending-domains`, () => {
        domainCalls += 1;

        return HttpResponse.error();
      }),
      ...quietOrganization
    );

    renderShell({ retry: true });

    await expect(
      screen.findByRole("button", { name: /^Organization: Acme Newsletter/u })
    ).resolves.toBeDefined();
    await delay(50);

    expect(providerCalls).toBe(1);
    expect(domainCalls).toBe(1);
  });

  it("shows Settings in the sidebar footer and Tracking domain under Deliverability on self-hosted installs without Billing", async () => {
    server.use(...signedIn, ...quietOrganization);

    renderShell({ initialEntries: ["/settings/tracking-domain"] });

    const settingsLink = await screen.findByRole(
      "link",
      { name: "Settings" },
      { timeout: 3000 }
    );

    const trackingLink = screen.getByRole("link", { name: "Tracking domain" });

    expect({
      billingLink: screen.queryByRole("link", { name: /Billing/u }),
      settingsActive: Object.hasOwn(settingsLink.dataset, "active"),
      settingsHref: settingsLink.getAttribute("href"),
      trackingActive: Object.hasOwn(trackingLink.dataset, "active"),
      trackingHref: trackingLink.getAttribute("href"),
    }).toStrictEqual({
      billingLink: null,
      settingsActive: false,
      settingsHref: "/settings",
      trackingActive: true,
      trackingHref: "/settings/tracking-domain",
    });
  });

  it("shows account-scoped Billing in the sidebar footer on hosted installs for non-owners and highlights the active footer link", async () => {
    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(SESSION)),
      http.get("*/api/instance", () =>
        HttpResponse.json({
          ...SELF_HOSTED_INSTANCE,
          hosted: true,
          magicLinkEnabled: true,
          signUp: "open",
        })
      ),
      http.get("*/api/invitations/pending", () => HttpResponse.json([])),
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...ACME, role: "member" }])
      ),
      http.get(`${ORGANIZATION}/billing`, () =>
        HttpResponse.json({
          billingAccount: null,
          billingConfigured: false,
          hosted: true,
          usage: null,
        })
      ),
      ...quietOrganization
    );

    renderShell({ initialEntries: ["/billing"] });

    const billingLink = await screen.findByRole(
      "link",
      { name: /Billing/u },
      { timeout: 3000 }
    );

    const settingsLink = screen.getByRole("link", { name: "Settings" });

    expect({
      billingActive: Object.hasOwn(billingLink.dataset, "active"),
      billingAriaLabel: billingLink.getAttribute("aria-label"),
      billingHref: billingLink.getAttribute("href"),
      settingsActive: Object.hasOwn(settingsLink.dataset, "active"),
    }).toStrictEqual({
      billingActive: true,
      billingAriaLabel: "Billing (billing account)",
      billingHref: "/billing",
      settingsActive: false,
    });
  });

  it("opens the organization switcher from the mobile topbar trigger", async () => {
    window.happyDOM?.setViewport({ height: 844, width: 390 });
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([ACME, BOLT])),
      ...signedIn,
      ...quietOrganization
    );

    renderShell();

    const topbarSwitcher = await screen.findByRole(
      "button",
      { name: /^Switch organization: Acme Newsletter/u },
      { timeout: 3000 }
    );

    fireEvent.click(topbarSwitcher);
    fireEvent.click(
      await screen.findByRole("menuitemradio", { name: /Bolt Weekly/u })
    );

    await expect(
      screen.findByRole("button", {
        name: /^Switch organization: Bolt Weekly/u,
      })
    ).resolves.toBeDefined();
  });

  it("renders a persistent suspension banner with the reason on org routes and hides it on /account", async () => {
    const suspendedAcme = {
      ...ACME,
      suspendedAt: "2026-12-20T09:00:00.000Z",
      suspendedReason: "High spam complaint rate.",
    };

    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(SESSION)),
      http.get("*/api/organizations", () => HttpResponse.json([suspendedAcme])),
      ...quietOrganization
    );

    renderShell({ initialEntries: ["/campaigns"] });

    const alert = await screen.findByRole("alert", {}, { timeout: 3000 });

    expect(alert.textContent).toContain("This organization is suspended");
    expect(alert.textContent).toContain("High spam complaint rate.");
    expect(alert.textContent).toContain("invitations");

    cleanup();
    renderShell({ initialEntries: ["/account"] });
    await expect(screen.findByText("Page")).resolves.toBeDefined();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("renders the persistent suspension banner with clean fallback copy when suspendedReason is null", async () => {
    const suspendedBolt = {
      ...BOLT,
      suspendedAt: "2026-12-20T09:00:00.000Z",
      suspendedReason: null,
    };

    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(SESSION)),
      http.get("*/api/organizations", () => HttpResponse.json([suspendedBolt])),
      ...quietOrganization
    );

    renderShell({ initialEntries: ["/"] });

    const alert = await screen.findByRole("alert", {}, { timeout: 3000 });

    expect(alert.textContent).toContain("This organization is suspended");
    expect(alert.textContent).not.toContain("Reason:");
  });

  it("notifies the user with a toast and redirects off a detail route when the remembered organization disappears", async () => {
    sessionStorage.setItem(
      "mailquilt.organization",
      "org_01h455vb4pex5vsknk084sn999"
    );
    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(SESSION)),
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      ...quietOrganization
    );

    const router = renderShell({
      initialEntries: ["/campaigns/cmp_01h455vb4pex5vsknk084sn02q"],
    });

    await expect(
      screen.findByText("Switched to Bolt Weekly", {}, { timeout: 3000 })
    ).resolves.toBeDefined();
    expect(
      screen.getByText("Your previous organization is no longer available.")
    ).toBeDefined();
    await expect.poll(() => router.state.location.pathname).toBe("/campaigns");
    sessionStorage.clear();
    localStorage.clear();
  });

  it("names the disappeared organization in the fallback toast after a refetch", async () => {
    let list = [ACME, BOLT];

    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(SESSION)),
      http.get("*/api/organizations", () => HttpResponse.json(list)),
      ...quietOrganization
    );

    const queryClient = createTestQueryClient({ retry: false });

    const router = renderInAppRouter(
      <SignedInApp>
        <AppShell>
          <p>Page</p>
        </AppShell>
      </SignedInApp>,
      {
        initialEntries: ["/lists/lst_01h455vb4pex5vsknk084sn02q"],
        queryClient,
      }
    );

    act(() => authClient.$store.notify("$sessionSignal"));

    await expect(
      screen.findByRole(
        "button",
        { name: /^Organization: Acme Newsletter/u },
        { timeout: 3000 }
      )
    ).resolves.toBeDefined();

    list = [BOLT];
    await queryClient.invalidateQueries({
      queryKey: ["organizations", SESSION.user.id],
    });

    await expect(
      screen.findByText("Switched to Bolt Weekly", {}, { timeout: 3000 })
    ).resolves.toBeDefined();
    expect(
      screen.getByText("Acme Newsletter is no longer available.")
    ).toBeDefined();
    await expect.poll(() => router.state.location.pathname).toBe("/lists");
    sessionStorage.clear();
    localStorage.clear();
  });

  it("updates stale localStorage on fallback so a fresh tab does not repeat the fallback toast", async () => {
    const staleId = "org_01h455vb4pex5vsknk084sn999";
    localStorage.setItem("mailquilt.organization", staleId);
    sessionStorage.setItem("mailquilt.organization", staleId);
    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(SESSION)),
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      ...quietOrganization
    );

    renderShell({ initialEntries: ["/"] });

    await expect(
      screen.findByText("Switched to Bolt Weekly", {}, { timeout: 3000 })
    ).resolves.toBeDefined();
    await expect
      .poll(() => localStorage.getItem("mailquilt.organization"))
      .toBe(BOLT.id);

    cleanup();
    sessionStorage.clear();

    renderShell({ initialEntries: ["/"] });

    await expect(
      screen.findByRole(
        "button",
        { name: /^Organization: Bolt Weekly/u },
        { timeout: 3000 }
      )
    ).resolves.toBeDefined();
    expect(screen.queryByText("Switched to Bolt Weekly")).toBeNull();
    sessionStorage.clear();
    localStorage.clear();
  });

  it("suppresses the fallback toast and updates localStorage when leaving the active organization", async () => {
    let organizations = [ACME, BOLT];

    localStorage.setItem("mailquilt.organization", ACME.id);
    sessionStorage.setItem("mailquilt.organization", ACME.id);

    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(SESSION)),
      http.get("*/api/organizations", () => HttpResponse.json(organizations)),
      http.get(`*/api/organizations/${ACME.id}/members`, () =>
        HttpResponse.json([
          {
            createdAt: "2026-12-01T10:00:00.000Z",
            email: "ada@example.com",
            id: "mem_01h455vb4pex5vsknk084sn02q",
            name: "Ada Lovelace",
            role: "owner",
          },
          {
            createdAt: "2026-12-02T10:00:00.000Z",
            email: "grace@example.com",
            id: "mem_01h455vb4pex5vsknk084sn02r",
            name: "Grace Hopper",
            role: "owner",
          },
        ])
      ),
      http.get(`*/api/organizations/${ACME.id}/invitations`, () =>
        HttpResponse.json([])
      ),
      http.get(`*/api/organizations/${BOLT.id}/members`, () =>
        HttpResponse.json([
          {
            createdAt: "2026-12-01T10:00:00.000Z",
            email: "ada@example.com",
            id: "mem_01h455vb4pex5vsknk084sn02s",
            name: "Ada Lovelace",
            role: "owner",
          },
        ])
      ),
      http.get(`*/api/organizations/${BOLT.id}/invitations`, () =>
        HttpResponse.json([])
      ),
      http.delete(
        `*/api/organizations/${ACME.id}/members/mem_01h455vb4pex5vsknk084sn02q`,
        () => {
          organizations = [BOLT];

          return new HttpResponse(null, { status: 204 });
        }
      ),
      ...quietOrganization
    );

    renderInAppRouter(
      <SignedInApp>
        <AppShell>
          <MembersSettings />
        </AppShell>
      </SignedInApp>,
      { initialEntries: ["/settings"] }
    );

    act(() => authClient.$store.notify("$sessionSignal"));

    fireEvent.click(await screen.findByRole("button", { name: "Leave" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Leave organization" })
    );

    await expect(
      screen.findByText(`Left ${ACME.name}`, {}, { timeout: 3000 })
    ).resolves.toBeDefined();
    await expect
      .poll(() => localStorage.getItem("mailquilt.organization"))
      .toBe(BOLT.id);
    expect(screen.queryByText(/is no longer available\./u)).toBeNull();
    sessionStorage.clear();
    localStorage.clear();
  });

  it("hides org-scoped navigation groups and displays helper text when no organization exists yet", async () => {
    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(SESSION)),
      http.get("*/api/organizations", () => HttpResponse.json([])),
      ...quietOrganization
    );

    renderShell({ initialEntries: ["/"] });

    await expect(
      screen.findByText(
        "Name your organization to open Audience, Send, and Deliverability."
      )
    ).resolves.toBeDefined();
    expect({
      campaigns: screen.queryByRole("link", { name: "Campaigns" }),
      contacts: screen.queryByRole("link", { name: "Contacts" }),
      domains: screen.queryByRole("link", { name: "Domains" }),
      home: screen.queryByRole("link", { name: "Home" }) !== null,
      settings: screen.queryByRole("link", { name: "Settings" }),
    }).toStrictEqual({
      campaigns: null,
      contacts: null,
      domains: null,
      home: true,
      settings: null,
    });
  });

  it("displays remaining trial days in the sidebar Billing item with amber indicator when 3 days or fewer remain", async () => {
    const twoDaysFromNow = new Date(Date.now() + 2 * 86_400_000).toISOString();

    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(SESSION)),
      http.get("*/api/instance", () =>
        HttpResponse.json({
          ...SELF_HOSTED_INSTANCE,
          hosted: true,
          magicLinkEnabled: true,
          signUp: "open",
        })
      ),
      http.get("*/api/invitations/pending", () => HttpResponse.json([])),
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(`${ORGANIZATION}/billing`, () =>
        HttpResponse.json({
          billingAccount: {
            betaMonthlyLimit: null,
            billingInterval: "monthly",
            createdAt: "2026-12-10T00:00:00.000Z",
            deleteAfter: null,
            extraOrganizations: 0,
            extraVolumeBlocks: 0,
            firstSendAt: null,
            graceEndsAt: null,
            hasProviderCustomer: false,
            hasProviderSubscription: false,
            highVolumeVerificationRequestedAt: null,
            highVolumeVerifiedAt: null,
            id: "bac_01h455vb4pex5vsknk084sn02q",
            monthlySendLimit: 1_000_000,
            organizationCount: 1,
            organizationLimit: 2,
            ownerUserId: SESSION.user.id,
            perOrganizationMonthlySendLimit: null,
            plan: "pro",
            provider: "creem",
            readOnlySince: null,
            status: "trialing",
            trialEndsAt: twoDaysFromNow,
            trialExtendedAt: null,
            updatedAt: "2026-12-10T00:00:00.000Z",
          },
          billingConfigured: true,
          hosted: true,
          usage: null,
        })
      ),
      ...quietOrganization
    );

    renderShell({ initialEntries: ["/"] });

    const billingLink = await screen.findByRole("link", {
      name: /Billing \(billing account\), Trial, 2d left/u,
    });

    expect(billingLink.textContent).toContain("Trial, 2d left");
  });

  it("displays 'Trial ends today' in the sidebar Billing item when 0 days or fewer remain", async () => {
    const expiredMomentsAgo = new Date(Date.now() - 60_000).toISOString();

    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(SESSION)),
      http.get("*/api/instance", () =>
        HttpResponse.json({
          ...SELF_HOSTED_INSTANCE,
          hosted: true,
          magicLinkEnabled: true,
          signUp: "open",
        })
      ),
      http.get("*/api/invitations/pending", () => HttpResponse.json([])),
      http.get("*/api/organizations", () => HttpResponse.json([ACME])),
      http.get(`${ORGANIZATION}/billing`, () =>
        HttpResponse.json({
          billingAccount: {
            betaMonthlyLimit: null,
            billingInterval: "monthly",
            createdAt: "2026-12-10T00:00:00.000Z",
            deleteAfter: null,
            extraOrganizations: 0,
            extraVolumeBlocks: 0,
            firstSendAt: null,
            graceEndsAt: null,
            hasProviderCustomer: false,
            hasProviderSubscription: false,
            highVolumeVerificationRequestedAt: null,
            highVolumeVerifiedAt: null,
            id: "bac_01h455vb4pex5vsknk084sn02q",
            monthlySendLimit: 1_000_000,
            organizationCount: 1,
            organizationLimit: 2,
            ownerUserId: SESSION.user.id,
            perOrganizationMonthlySendLimit: null,
            plan: "pro",
            provider: "creem",
            readOnlySince: null,
            status: "trialing",
            trialEndsAt: expiredMomentsAgo,
            trialExtendedAt: null,
            updatedAt: "2026-12-10T00:00:00.000Z",
          },
          billingConfigured: true,
          hosted: true,
          usage: null,
        })
      ),
      ...quietOrganization
    );

    renderShell({ initialEntries: ["/"] });

    const billingLink = await screen.findByRole("link", {
      name: /Billing \(billing account\), Trial ends today/u,
    });

    expect(billingLink.textContent).toContain("Trial ends today");
    expect(billingLink.textContent).not.toContain("Trial, 0d left");
  });
});
