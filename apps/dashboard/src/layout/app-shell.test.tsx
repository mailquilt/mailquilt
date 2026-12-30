import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { delay, http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { authClient } from "../auth/auth-client.ts";
import { OrganizationSettingsPage } from "../organizations/organization-settings-page.tsx";
import { useOrganizations } from "../organizations/organizations.tsx";
import {
  ACME,
  BOLT,
  organizationsHandler,
  renderInAppRouter,
} from "../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { AppShell } from "./app-shell.tsx";
import {
  ADA_SESSION,
  EMPTY_SIDEBAR_COUNTS,
  instanceStatusHandler,
  makeInstanceStatus,
} from "./app.fixture.ts";
import { SignedInApp } from "./signed-in-app.tsx";

const SELF_HOSTED_INSTANCE = makeInstanceStatus();

const MembersSettings = () => {
  const { active } = useOrganizations();

  return active === null ? null : (
    <OrganizationSettingsPage activeTab="members" organization={active} />
  );
};

const SESSION = ADA_SESSION;

const ORGANIZATION = "*/api/organizations/:organizationId";

const signedIn = [
  http.get("*/api/auth/get-session", () => HttpResponse.json(SESSION)),
  instanceStatusHandler(),
  http.get("*/api/invitations/pending", () => HttpResponse.json([])),
  organizationsHandler([ACME]),
];

const EMPTY_COUNTS = EMPTY_SIDEBAR_COUNTS;

const quietOrganization = [
  http.get(`${ORGANIZATION}/sidebar-counts`, () =>
    HttpResponse.json(EMPTY_COUNTS)
  ),
];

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
  const originalFontSize = document.documentElement.style.fontSize;

  beforeEach(() => {
    server.use(
      instanceStatusHandler(),
      http.get("*/api/invitations/pending", () => HttpResponse.json([]))
    );
  });

  afterEach(() => {
    document.documentElement.style.fontSize = originalFontSize;
    window.happyDOM?.setViewport({ height: 768, width: 1024 });
  });

  it("counts what a built page holds from a single sidebar-counts request, and leaves out zero counts", async () => {
    let sidebarCountCalls = 0;
    server.use(
      ...signedIn,
      http.get(`${ORGANIZATION}/sidebar-counts`, async () => {
        sidebarCountCalls += 1;
        await delay(20);

        return HttpResponse.json({
          ...EMPTY_COUNTS,
          campaigns: 64,
          contacts: 12_480,
        });
      })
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
      home: Boolean(screen.getByRole("link", { name: "Home" })),
      lists: Boolean(screen.getByRole("link", { name: "Lists" })),
      providers: Boolean(screen.getByRole("link", { name: "Providers" })),
      sidebarCountCalls,
      tags: screen.getByRole("link", { name: "Tags" }).getAttribute("href"),
      templates: screen
        .getByRole("link", { name: "Templates" })
        .getAttribute("href"),
    }).toStrictEqual({
      allContacts: "/contacts",
      campaigns: true,
      customFields: "/contacts/fields",
      home: true,
      lists: true,
      providers: true,
      sidebarCountCalls: 1,
      tags: "/tags",
      templates: "/templates",
    });
  });

  it("renders capped sidebar counts with a trailing plus sign when capped flags are true", async () => {
    server.use(
      ...signedIn,
      http.get(`${ORGANIZATION}/sidebar-counts`, () =>
        HttpResponse.json({
          ...EMPTY_COUNTS,
          contacts: 10_000,
          contactsCapped: true,
          suppressions: 10_000,
          suppressionsCapped: true,
        })
      )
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

  it("closes the full-screen navigation once a page is chosen", async () => {
    window.happyDOM?.setViewport({ height: 844, width: 390 });
    server.use(
      ...signedIn,
      http.get(`${ORGANIZATION}/sidebar-counts`, () =>
        HttpResponse.json({
          ...EMPTY_COUNTS,
          contacts: 1,
        })
      )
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

  it("does not automatically retry failed sidebar counts and leaves badges omitted", async () => {
    let sidebarCountCalls = 0;
    server.use(
      ...signedIn,
      http.get(`${ORGANIZATION}/sidebar-counts`, () => {
        sidebarCountCalls += 1;

        return HttpResponse.error();
      })
    );

    renderShell({ retry: true });

    await expect(
      screen.findByRole("button", { name: /^Organization: Acme Newsletter/u })
    ).resolves.toBeDefined();
    await delay(50);

    expect(sidebarCountCalls).toBe(1);
    expect(screen.getByRole("link", { name: "Providers" })).toBeDefined();
    expect(screen.getByRole("link", { name: "Lists" })).toBeDefined();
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
      JSON.stringify({
        organizationId: "org_01h455vb4pex5vsknk084sn999",
        userId: SESSION.user.id,
      })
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

    const rememberedStale = JSON.stringify({
      organizationId: staleId,
      userId: SESSION.user.id,
    });

    localStorage.setItem("mailquilt.organization", rememberedStale);
    sessionStorage.setItem("mailquilt.organization", rememberedStale);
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
      .toBe(
        JSON.stringify({
          organizationId: BOLT.id,
          userId: SESSION.user.id,
        })
      );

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

    const rememberedAcme = JSON.stringify({
      organizationId: ACME.id,
      userId: SESSION.user.id,
    });

    localStorage.setItem("mailquilt.organization", rememberedAcme);
    sessionStorage.setItem("mailquilt.organization", rememberedAcme);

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
      .toBe(
        JSON.stringify({
          organizationId: BOLT.id,
          userId: SESSION.user.id,
        })
      );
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
            extraBurstBlocks: 0,
            extraOrganizations: 0,
            extraVolumeBlocks: 0,
            firstSendAt: null,
            graceEndsAt: null,
            hasProviderCustomer: false,
            hasProviderSubscription: false,
            highVolumeVerificationRequestedAt: null,
            highVolumeVerifiedAt: null,
            id: "bac_01h455vb4pex5vsknk084sn02q",
            isBillingAccountOwner: true,
            monthlySendLimit: 1_000_000,
            organizationCount: 1,
            organizationLimit: 2,
            organizationReadOnly: false,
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
            extraBurstBlocks: 0,
            extraOrganizations: 0,
            extraVolumeBlocks: 0,
            firstSendAt: null,
            graceEndsAt: null,
            hasProviderCustomer: false,
            hasProviderSubscription: false,
            highVolumeVerificationRequestedAt: null,
            highVolumeVerifiedAt: null,
            id: "bac_01h455vb4pex5vsknk084sn02q",
            isBillingAccountOwner: true,
            monthlySendLimit: 1_000_000,
            organizationCount: 1,
            organizationLimit: 2,
            organizationReadOnly: false,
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

  it("does not request organizations-health from the sidebar Billing item when a Billing Account owner is an admin in the active org", async () => {
    let healthRequests = 0;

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
        HttpResponse.json([{ ...ACME, role: "admin" }])
      ),
      http.get(`${ORGANIZATION}/billing`, () =>
        HttpResponse.json({
          billingAccount: {
            betaMonthlyLimit: null,
            billingInterval: "monthly",
            createdAt: "2026-12-10T00:00:00.000Z",
            deleteAfter: null,
            extraBurstBlocks: 0,
            extraOrganizations: 0,
            extraVolumeBlocks: 0,
            firstSendAt: "2026-12-11T00:00:00.000Z",
            graceEndsAt: null,
            hasProviderCustomer: true,
            hasProviderSubscription: true,
            highVolumeVerificationRequestedAt: null,
            highVolumeVerifiedAt: null,
            id: "bac_01h455vb4pex5vsknk084sn02q",
            isBillingAccountOwner: true,
            monthlySendLimit: 1_000_000,
            organizationCount: 2,
            organizationLimit: 2,
            organizationReadOnly: false,
            ownerUserId: SESSION.user.id,
            perOrganizationMonthlySendLimit: null,
            plan: "pro",
            provider: "creem",
            readOnlySince: null,
            status: "active",
            trialEndsAt: null,
            trialExtendedAt: null,
            updatedAt: "2026-12-10T00:00:00.000Z",
          },
          billingConfigured: true,
          hosted: true,
          usage: null,
        })
      ),
      http.get(`${ORGANIZATION}/billing/organizations-health`, () => {
        healthRequests += 1;

        return HttpResponse.json(
          { error: "InsufficientRole" },
          { status: 403 }
        );
      }),
      ...quietOrganization
    );

    renderShell({ initialEntries: ["/"] });

    const billingLink = await screen.findByRole("link", {
      name: "Billing (billing account)",
    });

    expect(billingLink.textContent).toContain("Account");
    expect(healthRequests).toBe(0);
  });

  it("recomputes the 64rem sidebar breakpoint on resize after a live root font-size increase", async () => {
    document.documentElement.style.fontSize = "16px";
    window.happyDOM?.setViewport({ height: 900, width: 1440 });
    server.use(...signedIn, ...quietOrganization);

    renderShell();
    await screen.findByRole("button", { name: new RegExp(ACME.name, "u") });

    // WARNING: happy-dom initializes MediaQueryList's internal change tracker to false until the first resize; prime it at 1439px so MIN_LG_QUERY starts at true as in real browsers.
    act(() => {
      window.happyDOM?.setViewport({ height: 900, width: 1439 });
    });

    act(() => {
      document.documentElement.style.fontSize = "20px";
      window.happyDOM?.setViewport({ height: 900, width: 1200 });
    });

    expect(
      screen.getByRole("button", { name: "Open navigation" })
    ).toBeDefined();
  });

  it("hides the Name your organization sidebar hint when organizations fail to load", async () => {
    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(SESSION)),
      http.get(
        "*/api/organizations",
        () => new HttpResponse(null, { status: 500 })
      )
    );

    renderShell({ initialEntries: ["/"] });

    await screen.findByText("Your organizations didn’t load");
    expect(
      screen.queryByText(
        "Name your organization to open Audience, Send, and Deliverability."
      )
    ).toBeNull();
  });

  it("omits a permanent Instance link from the sidebar footer and surfaces self-hosted updates on AccountMenu", async () => {
    const adminSession = {
      ...SESSION,
      user: { ...SESSION.user, instanceAdmin: true },
    };

    let updateRequested = false;

    server.use(
      ...signedIn,
      ...quietOrganization,
      http.get("*/api/instance/update", () => {
        updateRequested = true;

        return HttpResponse.json({
          currentVersion: "0.9.0",
          latestVersion: "0.10.0",
          releaseUrl: "https://github.com/mailquilt/mailquilt/releases/v0.10.0",
          updateAvailable: true,
        });
      })
    );

    renderShell({ initialEntries: ["/"] });

    await screen.findByRole("link", { name: "Settings" });
    expect(screen.queryByRole("link", { name: /^Instance/u })).toBeNull();
    expect(updateRequested).toBeFalsy();

    cleanup();
    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(adminSession)),
      instanceStatusHandler(),
      http.get("*/api/invitations/pending", () => HttpResponse.json([])),
      organizationsHandler([ACME]),
      ...quietOrganization,
      http.get("*/api/instance/update", () =>
        HttpResponse.json({
          currentVersion: "0.9.0",
          latestVersion: "0.10.0",
          releaseUrl: "https://github.com/mailquilt/mailquilt/releases/v0.10.0",
          updateAvailable: true,
        })
      )
    );

    renderShell({ initialEntries: ["/"] });

    const accountTrigger = await screen.findByRole("button", {
      name: "Account: Ada, ada@example.com (update 0.10.0 available)",
    });

    expect({
      hasOldSidebarNotice: screen.queryByLabelText("Update available") !== null,
      hasPermanentInstanceLink:
        screen.queryByRole("link", { name: /^Instance/u }) !== null,
      hasUpdatePip: accountTrigger.querySelector("[data-update-pip]") !== null,
    }).toStrictEqual({
      hasOldSidebarNotice: false,
      hasPermanentInstanceLink: false,
      hasUpdatePip: true,
    });

    cleanup();
    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(adminSession)),
      instanceStatusHandler(),
      http.get("*/api/invitations/pending", () => HttpResponse.json([])),
      organizationsHandler([ACME]),
      ...quietOrganization,
      http.get("*/api/instance/update", () =>
        HttpResponse.json({
          currentVersion: "0.10.0",
          latestVersion: "0.10.0",
          releaseUrl: null,
          updateAvailable: false,
        })
      )
    );

    renderShell({ initialEntries: ["/"] });

    await screen.findByRole("link", { name: "Settings" });
    expect(screen.queryByRole("link", { name: /^Instance/u })).toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Account: Ada, ada@example.com" })
        .querySelector("[data-update-pip]")
    ).toBeNull();
  });

  it("omits footerNav when an instance admin has no organization and still opens /instance from AccountMenu", async () => {
    const adminSession = {
      ...SESSION,
      user: { ...SESSION.user, instanceAdmin: true },
    };

    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(adminSession)),
      instanceStatusHandler(),
      http.get("*/api/invitations/pending", () => HttpResponse.json([])),
      organizationsHandler([]),
      http.get("*/api/instance/update", () =>
        HttpResponse.json({
          currentVersion: "0.9.0",
          latestVersion: "0.10.0",
          releaseUrl: "https://github.com/mailquilt/mailquilt/releases/v0.10.0",
          updateAvailable: true,
        })
      )
    );

    const router = renderShell({ initialEntries: ["/"] });

    const accountTrigger = await screen.findByRole("button", {
      name: "Account: Ada, ada@example.com (update 0.10.0 available)",
    });

    expect(screen.queryByRole("link", { name: "Settings" })).toBeNull();
    expect(screen.queryByRole("link", { name: /^Instance/u })).toBeNull();

    fireEvent.click(accountTrigger);
    fireEvent.click(
      await screen.findByRole("menuitem", {
        name: "Instance settings (update 0.10.0 available)",
      })
    );

    await expect.poll(() => router.state.location.pathname).toBe("/instance");
  });

  it("keeps the AccountMenu update indicator accessible in the collapsed desktop sidebar and mobile navigation drawer", async () => {
    const adminSession = {
      ...SESSION,
      user: { ...SESSION.user, instanceAdmin: true },
    };

    const adminUpdateHandlers = [
      http.get("*/api/auth/get-session", () => HttpResponse.json(adminSession)),
      instanceStatusHandler(),
      http.get("*/api/invitations/pending", () => HttpResponse.json([])),
      organizationsHandler([ACME]),
      ...quietOrganization,
      http.get("*/api/instance/update", () =>
        HttpResponse.json({
          currentVersion: "0.9.0",
          latestVersion: "0.10.0",
          releaseUrl: "https://github.com/mailquilt/mailquilt/releases/v0.10.0",
          updateAvailable: true,
        })
      ),
    ];

    window.happyDOM?.setViewport({ height: 900, width: 1440 });
    server.use(...adminUpdateHandlers);
    renderShell({ initialEntries: ["/"] });

    await screen.findByRole("button", {
      name: "Account: Ada, ada@example.com (update 0.10.0 available)",
    });

    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));

    const collapsedTrigger = screen.getByRole("button", {
      name: "Account: Ada, ada@example.com (update 0.10.0 available)",
    });

    expect(collapsedTrigger.querySelector("[data-update-pip]")).not.toBeNull();

    cleanup();
    window.happyDOM?.setViewport({ height: 844, width: 390 });
    server.use(...adminUpdateHandlers);

    const router = renderShell({ initialEntries: ["/"] });
    const menu = await loadedMenuButton();

    fireEvent.click(menu);

    const mobileAccountTrigger = await screen.findByRole("button", {
      name: "Account: Ada, ada@example.com (update 0.10.0 available)",
    });

    expect(
      mobileAccountTrigger.querySelector("[data-update-pip]")
    ).not.toBeNull();
    fireEvent.click(mobileAccountTrigger);

    const mobileInstanceItem = await screen.findByRole("menuitem", {
      name: "Instance settings (update 0.10.0 available)",
    });

    expect(mobileInstanceItem.textContent).toContain("0.10.0");
    fireEvent.click(mobileInstanceItem);

    await expect.poll(() => router.state.location.pathname).toBe("/instance");
    await expect.poll(() => menu.getAttribute("aria-expanded")).toBe("false");
  });

  it("renders the quiet framed + New campaign shortcut in Send and highlights it exclusively on /campaigns/new", async () => {
    server.use(...signedIn, ...quietOrganization);

    renderShell({ initialEntries: ["/campaigns/new"] });

    const newCampaignLink = await screen.findByRole(
      "link",
      { name: "New campaign" },
      { timeout: 3000 }
    );

    const campaignsLink = screen.getByRole("link", { name: "Campaigns" });

    expect({
      campaignsActive: Object.hasOwn(campaignsLink.dataset, "active"),
      newCampaignActive: Object.hasOwn(newCampaignLink.dataset, "active"),
      newCampaignHref: newCampaignLink.getAttribute("href"),
      shortcutAttr: newCampaignLink.getAttribute("aria-keyshortcuts"),
    }).toStrictEqual({
      campaignsActive: false,
      newCampaignActive: true,
      newCampaignHref: "/campaigns/new",
      shortcutAttr: "C",
    });
  });
});
