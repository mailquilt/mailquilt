import { LinkProvider, Toasty } from "@cloudflare/kumo";
import { Organization } from "@repo/domain";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, render, screen } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AccountSecurityPage } from "../auth/account-security-page.tsx";
import { SignInPage } from "../auth/sign-in-page.tsx";
import { ACME_DOMAIN } from "../domains/test-domains.ts";
import { DashboardI18nProvider } from "../i18n/i18n-context.tsx";
import { resetLocaleLoaderCache } from "../i18n/loader.ts";
import { CopyableUrlRow } from "../layout/copyable-url-row.tsx";
import { CursorPager } from "../layout/cursor-pager.tsx";
import { LoadFailed } from "../layout/empty-state.tsx";
import { NotFound } from "../layout/not-found.tsx";
import { RouterLink } from "../layout/router-link.tsx";
import { AccountContext } from "../layout/session-gates.tsx";
import type { Account } from "../layout/session-gates.tsx";
import { SignedOutPages } from "../layout/signed-out-pages.tsx";
import {
  ACME,
  organizationsHandler,
  renderWithOrganizations,
} from "../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { HomeOverview } from "./home-overview.tsx";
import { HOME_POSTMARK, homeInstanceHandler } from "./home.fixture.ts";

const organization = Schema.decodeSync(Organization)(ACME);

const INSTANCE_STATUS_RESPONSE = {
  authCaptchaProvider: "none",
  hcaptchaSiteKey: null,
  hosted: false,
  imageUploadsEnabled: false,
  magicLinkEnabled: true,
  publicPagesOrigin: null,
  securityLogRetentionDays: 365,
  setUp: true,
  signUp: "open",
  socialProviders: { github: false, google: false },
  telemetryEnvDisabled: false,
  trackingCnameTarget: null,
  turnstileSiteKey: null,
} as const;

describe("home, auth, and layout German (de) i18n rendering", () => {
  afterEach(() => {
    cleanup();
    resetLocaleLoaderCache();
    document.documentElement.lang = "en";
    document.documentElement.dir = "ltr";
  });

  it("renders Home overview copy in German under DashboardI18nProvider(de)", async () => {
    server.use(
      homeInstanceHandler(),
      organizationsHandler([ACME]),
      http.get("*/api/organizations/:organizationId/contacts", () =>
        HttpResponse.json({
          contacts: [],
          next: null,
          previous: null,
          start: 0,
          total: 42,
        })
      ),
      http.get("*/api/organizations/:organizationId/lists", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/suppressions", () =>
        HttpResponse.json({
          next: null,
          previous: null,
          start: 0,
          suppressions: [],
          total: 0,
        })
      ),
      http.get("*/api/organizations/:organizationId/provider-connections", () =>
        HttpResponse.json([HOME_POSTMARK])
      ),
      http.get("*/api/organizations/:organizationId/sending-domains", () =>
        HttpResponse.json([ACME_DOMAIN])
      ),
      http.get("*/api/organizations/:organizationId/campaigns", () =>
        HttpResponse.json({
          campaigns: [],
          next: null,
          previous: null,
          start: 0,
          total: 1,
        })
      ),
      http.get("*/api/organizations/:organizationId/campaigns/overview", () =>
        HttpResponse.json({
          delivered: { campaigns: 1, sent: 10, total: 10 },
          drafts: 0,
          hasActiveCampaign: true,
          nextScheduled: null,
          total: 1,
        })
      ),
      http.get("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json([])
      ),
      http.get("*/api/organizations/:organizationId/members", () =>
        HttpResponse.json([])
      )
    );

    renderWithOrganizations(
      <DashboardI18nProvider initialUserLocale="de">
        <HomeOverview organization={organization} />
      </DashboardI18nProvider>
    );

    await expect(
      screen.findByRole("heading", { name: "Letzte Kampagnen" })
    ).resolves.toBeDefined();

    expect({
      allPassing: screen.getByText("Alle Domains bereit").textContent,
      audience: screen.getByText("Zielgruppe").textContent,
      importCsv: screen.getByRole("link", { name: "CSV importieren" })
        .textContent,
      newCampaign: screen.getByRole("link", { name: "Neue Kampagne" })
        .textContent,
      sendingSetup: screen.getByRole("heading", { name: "Versand-Setup" })
        .textContent,
    }).toStrictEqual({
      allPassing: "Alle Domains bereit",
      audience: "Zielgruppe",
      importCsv: "CSV importieren",
      newCampaign: "Neue Kampagne",
      sendingSetup: "Versand-Setup",
    });
  });

  it("renders Sign-in page copy and AuthLayout chrome in German under DashboardI18nProvider(de)", async () => {
    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json(INSTANCE_STATUS_RESPONSE)
      ),
      http.get("*/api/auth/get-session", () => HttpResponse.json(null))
    );

    const root = createRootRoute({ component: Outlet });

    const signedOut = createRoute({
      component: () => (
        <SignedOutPages>
          <Outlet />
        </SignedOutPages>
      ),
      getParentRoute: () => root,
      id: "signed-out",
    });

    const router = createRouter({
      history: createMemoryHistory({ initialEntries: ["/sign-in"] }),
      routeTree: root.addChildren([
        createRoute({
          component: () => <p>Home</p>,
          getParentRoute: () => root,
          path: "/",
        }),
        signedOut.addChildren([
          createRoute({
            component: () => <SignInPage />,
            getParentRoute: () => signedOut,
            path: "/sign-in",
          }),
        ]),
      ]),
    });

    render(
      <DashboardI18nProvider
        browserLanguages={["de-DE"]}
        initialUserLocale="de"
      >
        <QueryClientProvider client={createTestQueryClient()}>
          <LinkProvider component={RouterLink}>
            <RouterProvider router={router} />
          </LinkProvider>
        </QueryClientProvider>
      </DashboardI18nProvider>
    );

    await expect(
      screen.findByRole("heading", { level: 1, name: "Anmelden" })
    ).resolves.toBeDefined();

    expect({
      createAccount: screen.getByRole("link", { name: "Konto erstellen" })
        .textContent,
      emailLabel: screen.getByLabelText(/^E-Mail/u).getAttribute("type"),
      forgotPassword: screen.getByRole("link", { name: "Passwort vergessen?" })
        .textContent,
      githubLink: screen.getByRole("link", { name: /Code auf GitHub ansehen/u })
        .textContent,
      submitButton: screen.getByRole("button", { name: "Anmelden" })
        .textContent,
    }).toStrictEqual({
      createAccount: "Konto erstellen",
      emailLabel: "email",
      forgotPassword: "Passwort vergessen?",
      githubLink: "Code auf GitHub ansehen (öffnet in neuem Tab)",
      submitButton: "Anmelden",
    });
  });

  it("renders Account security 2FA and language sections in German under DashboardI18nProvider(de)", async () => {
    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json(INSTANCE_STATUS_RESPONSE)
      )
    );

    const account: Account = {
      email: "ada@example.com",
      id: "usr_1",
      instanceAdmin: false,
      name: "Ada Lovelace",
      twoFactorEnabled: false,
    };

    const root = createRootRoute({ component: Outlet });

    const router = createRouter({
      history: createMemoryHistory({ initialEntries: ["/account"] }),
      routeTree: root.addChildren([
        createRoute({
          component: () => <AccountSecurityPage activeTab="two-factor" />,
          getParentRoute: () => root,
          path: "/account",
        }),
      ]),
    });

    render(
      <DashboardI18nProvider initialUserLocale="de">
        <QueryClientProvider client={createTestQueryClient()}>
          <Toasty>
            <AccountContext value={account}>
              <RouterProvider router={router} />
            </AccountContext>
          </Toasty>
        </QueryClientProvider>
      </DashboardI18nProvider>
    );

    await expect(
      screen.findByRole("heading", { level: 1, name: "Kontosicherheit" })
    ).resolves.toBeDefined();

    expect({
      languageHeading: screen.getByRole("heading", {
        name: "Oberflächensprache",
      }).textContent,
      setupButton: screen.getByRole("button", {
        name: "Authenticator-App einrichten",
      }).textContent,
      twoFactorHeading: screen.getByRole("heading", {
        name: "Zwei-Faktor-Authentifizierung",
      }).textContent,
    }).toStrictEqual({
      languageHeading: "Oberflächensprache",
      setupButton: "Authenticator-App einrichten",
      twoFactorHeading: "Zwei-Faktor-Authentifizierung",
    });
  });

  it("renders shared layout states (NotFound, LoadFailed, CursorPager, CopyableUrlRow) in German", async () => {
    const root = createRootRoute({
      component: () => (
        <DashboardI18nProvider initialUserLocale="de">
          <div>
            <NotFound />
            <LoadFailed
              onRetry={vi.fn<() => void>()}
              retrying={false}
              title="Daten konnten nicht geladen werden"
            />
            <CursorPager
              label="Seiten"
              loading={false}
              next="next_1"
              onPage={vi.fn<() => void>()}
              previous={null}
              shown={25}
              start={0}
              total={100}
            />
            <CopyableUrlRow
              onCopied={vi.fn<() => void>()}
              onCopyFailed={vi.fn<() => void>()}
              openHref="https://example.com"
              url="https://example.com"
            />
          </div>
        </DashboardI18nProvider>
      ),
    });

    const router = createRouter({
      history: createMemoryHistory({ initialEntries: ["/missing"] }),
      routeTree: root,
    });

    render(
      <LinkProvider component={RouterLink}>
        <RouterProvider router={router} />
      </LinkProvider>
    );

    await expect(
      screen.findByRole("heading", { name: "Diese Seite gibt es nicht" })
    ).resolves.toBeDefined();

    expect({
      copyButton: screen.getByRole("button", { name: "Kopieren" }).textContent,
      goHome: screen.getByRole("link", { name: "Zu Mailquilt" }).textContent,
      openLink: screen.getByRole("link", { name: /Öffnen/u }).textContent,
      pagerInfo: screen.getByText("1–25 von 100").textContent,
      retryButton: screen.getByRole("button", { name: "Erneut versuchen" })
        .textContent,
    }).toStrictEqual({
      copyButton: "Kopieren",
      goHome: "Zu Mailquilt",
      openLink: "Öffnen (öffnet in neuem Tab)",
      pagerInfo: "1–25 von 100",
      retryButton: "Erneut versuchen",
    });
  });
});
