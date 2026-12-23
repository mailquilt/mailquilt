import { Toasty } from "@cloudflare/kumo";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { fireEvent, render, screen } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { AccountContext } from "../layout/session-gates.tsx";
import type { Account } from "../layout/session-gates.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { AccountSecurityPage } from "./account-security-page.tsx";
import type { AccountSecurityTab } from "./account-security-page.tsx";

const renderAccountPage = ({
  activeTab = "two-factor",
  hosted,
}: {
  readonly activeTab?: AccountSecurityTab;
  readonly hosted: boolean;
}) => {
  server.use(
    http.get("*/api/instance", () =>
      HttpResponse.json({
        hosted,
        imageUploadsEnabled: false,
        magicLinkEnabled: false,
        publicPagesOrigin: null,
        setUp: true,
        signUp: "open",
        socialProviders: { github: false, google: false },
        telemetryEnvDisabled: false,
        trackingCnameTarget: null,
        turnstileSiteKey: null,
      })
    )
  );

  const account: Account = {
    email: "priya@fernhillcoffee.com",
    id: "usr_1",
    instanceAdmin: false,
    name: "Priya Shah",
    twoFactorEnabled: false,
  };

  const root = createRootRoute({ component: Outlet });

  const router = createRouter({
    history: createMemoryHistory({
      initialEntries: [
        activeTab === "two-factor" ? "/account" : `/account?tab=${activeTab}`,
      ],
    }),
    routeTree: root.addChildren([
      createRoute({
        component: () => <AccountSecurityPage activeTab={activeTab} />,
        getParentRoute: () => root,
        path: "/account",
      }),
    ]),
  });

  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <Toasty>
        <AccountContext value={account}>
          <RouterProvider router={router} />
        </AccountContext>
      </Toasty>
    </QueryClientProvider>
  );
};

describe("Account onboarding email preferences", () => {
  it("hides the Emails tab and toggle on self-hosted installs", async () => {
    renderAccountPage({ activeTab: "emails", hosted: false });

    await screen.findByRole("button", { name: "Set up authenticator app" });
    expect(screen.queryByRole("tab", { name: "Emails" })).toBeNull();
    expect(
      screen.queryByRole("switch", { name: "Receive onboarding emails" })
    ).toBeNull();
  });

  it("waits for instance status on /account?tab=emails without flashing two-factor setup", async () => {
    const instanceDeferred = Promise.withResolvers<Response>();

    server.use(
      http.get("*/api/instance", () => instanceDeferred.promise),
      http.get("*/api/account/onboarding-emails", () =>
        HttpResponse.json({ enabled: true, hosted: true })
      )
    );

    const account: Account = {
      email: "priya@fernhillcoffee.com",
      id: "usr_1",
      instanceAdmin: false,
      name: "Priya Shah",
      twoFactorEnabled: false,
    };

    const root = createRootRoute({ component: Outlet });

    const router = createRouter({
      history: createMemoryHistory({
        initialEntries: ["/account?tab=emails"],
      }),
      routeTree: root.addChildren([
        createRoute({
          component: () => <AccountSecurityPage activeTab="emails" />,
          getParentRoute: () => root,
          path: "/account",
        }),
      ]),
    });

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <Toasty>
          <AccountContext value={account}>
            <RouterProvider router={router} />
          </AccountContext>
        </Toasty>
      </QueryClientProvider>
    );

    expect(
      screen.queryByRole("button", { name: "Set up authenticator app" })
    ).toBeNull();

    instanceDeferred.resolve(
      HttpResponse.json({
        hosted: true,
        imageUploadsEnabled: false,
        magicLinkEnabled: false,
        publicPagesOrigin: null,
        setUp: true,
        signUp: "open",
        socialProviders: { github: false, google: false },
        telemetryEnvDisabled: false,
        trackingCnameTarget: null,
        turnstileSiteKey: null,
      })
    );

    await screen.findByRole("switch", {
      name: "Receive onboarding emails",
    });
    expect(
      screen.queryByRole("button", { name: "Set up authenticator app" })
    ).toBeNull();
  });

  it("loads and updates the onboarding emails toggle optimistically without disabling focus", async () => {
    const savedValues: boolean[] = [];
    const saveDeferred = Promise.withResolvers<Response>();

    server.use(
      http.get("*/api/account/onboarding-emails", () =>
        HttpResponse.json({ enabled: true, hosted: true })
      ),
      http.put("*/api/account/onboarding-emails", async ({ request }) => {
        const body = Schema.decodeUnknownSync(
          Schema.Struct({ enabled: Schema.Boolean })
        )(await request.json());

        savedValues.push(body.enabled);

        return await saveDeferred.promise;
      })
    );

    renderAccountPage({ activeTab: "emails", hosted: true });

    const toggle = await screen.findByRole("switch", {
      name: "Receive onboarding emails",
    });

    toggle.focus();
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);

    await expect
      .poll(() => ({
        busy: toggle.getAttribute("aria-busy"),
        checked: toggle.getAttribute("aria-checked"),
        disabled: toggle.hasAttribute("disabled"),
        focused: document.activeElement === toggle,
      }))
      .toStrictEqual({
        busy: "true",
        checked: "false",
        disabled: false,
        focused: true,
      });

    saveDeferred.resolve(HttpResponse.json({ enabled: false, hosted: true }));

    await screen.findByText("Onboarding emails turned off");
    expect({
      busy: toggle.getAttribute("aria-busy"),
      checked: toggle.getAttribute("aria-checked"),
      focused: document.activeElement === toggle,
      savedValues,
    }).toStrictEqual({
      busy: null,
      checked: "false",
      focused: true,
      savedValues: [false],
    });
  });
});
