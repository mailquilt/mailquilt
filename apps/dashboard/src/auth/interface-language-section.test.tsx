import { LinkProvider, Sidebar, Toasty } from "@cloudflare/kumo";
import { UpdateAccountUiLocaleInput } from "@repo/domain";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";

import { DashboardI18nProvider } from "../i18n/i18n-context.tsx";
import { resetLocaleLoaderCache } from "../i18n/loader.ts";
import { readCachedUiLocale } from "../i18n/storage.ts";
import { instanceStatusHandler } from "../layout/app.fixture.ts";
import { Navigation } from "../layout/frame.tsx";
import { RouterLink } from "../layout/router-link.tsx";
import { AccountContext } from "../layout/session-gates.tsx";
import type { Account } from "../layout/session-gates.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { AccountSecurityPage } from "./account-security-page.tsx";

const decodeUpdatePayload = Schema.decodeUnknownSync(
  UpdateAccountUiLocaleInput
);

const renderAccountWithNavigation = ({
  browserLanguages = ["en-US"],
  initialUiLocale = null,
}: {
  readonly browserLanguages?: readonly string[];
  readonly initialUiLocale?: "de" | "en" | "es" | "fr" | "it" | "pt" | null;
} = {}) => {
  server.use(instanceStatusHandler({ hosted: false }));

  const account: Account = {
    email: "priya@fernhillcoffee.com",
    id: "usr_1",
    instanceAdmin: false,
    name: "Priya Shah",
    twoFactorEnabled: false,
    uiLocale: initialUiLocale,
  };

  const root = createRootRoute({ component: Outlet });

  const router = createRouter({
    history: createMemoryHistory({ initialEntries: ["/account"] }),
    routeTree: root.addChildren([
      createRoute({
        component: () => (
          <Sidebar.Provider defaultOpen>
            <Navigation counts={{}} />
            <AccountSecurityPage activeTab="two-factor" />
          </Sidebar.Provider>
        ),
        getParentRoute: () => root,
        path: "/account",
      }),
    ]),
  });

  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <LinkProvider component={RouterLink}>
        <DashboardI18nProvider
          browserLanguages={browserLanguages}
          initialUserLocale={initialUiLocale}
        >
          <Toasty>
            <AccountContext value={account}>
              <RouterProvider router={router} />
            </AccountContext>
          </Toasty>
        </DashboardI18nProvider>
      </LinkProvider>
    </QueryClientProvider>
  );
};

const chooseLanguageOption = async (
  trigger: HTMLElement,
  optionLabel: string
) => {
  fireEvent.click(trigger);

  const option = await screen.findByRole("option", {
    name: optionLabel,
  });

  fireEvent.pointerDown(option, { pointerType: "mouse" });
  fireEvent.pointerUp(option, { pointerType: "mouse" });
  fireEvent.click(option);
};

describe("InterfaceLanguageSection on Account page", () => {
  afterEach(() => {
    resetLocaleLoaderCache();
    document.documentElement.lang = "en";
    document.documentElement.dir = "ltr";
  });

  it("persists a chosen locale via PUT /api/account/ui-locale, translates Account + sidebar chrome immediately, and can reset to Browser default", async () => {
    const savedPayloads: { readonly uiLocale: string | null }[] = [];

    server.use(
      http.put("*/api/account/ui-locale", async ({ request }) => {
        const body = decodeUpdatePayload(await request.json());

        savedPayloads.push(body);

        return HttpResponse.json({ uiLocale: body.uiLocale });
      })
    );

    renderAccountWithNavigation();

    await screen.findByRole("heading", { name: "Interface language" });

    const trigger = screen.getByRole("combobox", {
      name: "Dashboard language",
    });

    expect({
      hasCampaigns: screen.queryByText("Campaigns") !== null,
      hasDeliverability: screen.queryByText("Deliverability") !== null,
      hasHelper:
        screen.queryByText(
          "Only changes your personal dashboard interface. Organization recipient emails and public pages still use each organization’s configured language."
        ) !== null,
      triggerText: trigger.textContent?.includes("Browser default (English)"),
    }).toStrictEqual({
      hasCampaigns: true,
      hasDeliverability: true,
      hasHelper: true,
      triggerText: true,
    });

    await chooseLanguageOption(trigger, "Deutsch (German)");

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Oberflächensprache" })
      ).toBeDefined();
    });

    await screen.findByText("Oberflächensprache aktualisiert");

    expect({
      cached: readCachedUiLocale(),
      docDir: document.documentElement.dir,
      docLang: document.documentElement.lang,
      hasAccountTitle:
        screen.queryByRole("heading", { name: "Kontosicherheit" }) !== null,
      hasCampaignsDe: screen.queryByText("Kampagnen") !== null,
      hasDeliverabilityDe: screen.queryByText("Zustellbarkeit") !== null,
      savedPayloads,
    }).toStrictEqual({
      cached: "de",
      docDir: "ltr",
      docLang: "de",
      hasAccountTitle: true,
      hasCampaignsDe: true,
      hasDeliverabilityDe: true,
      savedPayloads: [{ uiLocale: "de" }],
    });

    await chooseLanguageOption(
      screen.getByRole("combobox", { name: "Dashboard-Sprache" }),
      "Browserstandard (English)"
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Interface language" })
      ).toBeDefined();
    });

    expect({
      cached: readCachedUiLocale(),
      docLang: document.documentElement.lang,
      hasCampaignsEn: screen.queryByText("Campaigns") !== null,
      savedPayloads,
    }).toStrictEqual({
      cached: null,
      docLang: "en",
      hasCampaignsEn: true,
      savedPayloads: [{ uiLocale: "de" }, { uiLocale: null }],
    });
  });

  it("shows an inline error banner and preserves the active locale when saving fails", async () => {
    server.use(
      http.put("*/api/account/ui-locale", () =>
        HttpResponse.json({ message: "Unavailable" }, { status: 503 })
      )
    );

    renderAccountWithNavigation();

    await screen.findByRole("heading", { name: "Interface language" });

    await chooseLanguageOption(
      screen.getByRole("combobox", { name: "Dashboard language" }),
      "Français (French)"
    );

    const alert = await screen.findByRole("alert");

    expect({
      alertMatches: alert.textContent?.includes(
        "Mailquilt couldn’t save your interface language"
      ),
      docLang: document.documentElement.lang,
      headingStillEnglish:
        screen.queryByRole("heading", { name: "Interface language" }) !== null,
    }).toStrictEqual({
      alertMatches: true,
      docLang: "en",
      headingStillEnglish: true,
    });
  });
});
