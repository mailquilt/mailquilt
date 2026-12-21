import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { delay, http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { authClient } from "../auth/auth-client.ts";
import {
  ACME,
  BOLT,
  renderInAppRouter,
} from "../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { AppShell } from "./app-shell.tsx";
import { SignedInApp } from "./signed-in-app.tsx";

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

const contactsPage = (total: number) => ({
  contacts: [ADA],
  next: ADA.id,
  previous: null,
  start: 0,
  total,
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
});
