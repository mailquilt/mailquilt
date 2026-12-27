import { LinkProvider, Sidebar, Toasty } from "@cloudflare/kumo";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  instanceStatusHandler,
  instanceUpdateHandler,
} from "../layout/app.fixture.ts";
import { RouterLink } from "../layout/router-link.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { AccountMenu } from "./account-menu.tsx";
import { peekSignInReturnPath, saveSignInReturnPath } from "./next-path.ts";

const renderAccountMenu = ({
  instanceAdmin = false,
  sidebarOpen = true,
} = {}) => {
  const router = createRouter({
    history: createMemoryHistory(),
    routeTree: createRootRoute({
      component: () => (
        <LinkProvider component={RouterLink}>
          <Toasty>
            <Sidebar.Provider defaultOpen={sidebarOpen}>
              <AccountMenu
                account={{
                  email: "ada@example.com",
                  id: "u",
                  instanceAdmin,
                  name: "Ada",
                }}
              />
            </Sidebar.Provider>
          </Toasty>
        </LinkProvider>
      ),
    }),
  });

  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );

  return router;
};

describe("account menu", () => {
  it("offers Instance settings to the instance admin only, without reloading the app", async () => {
    renderAccountMenu();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Account: Ada, ada@example.com",
      })
    );

    expect(
      within(await screen.findByRole("menu")).queryByText("Instance settings")
    ).toBeNull();

    cleanup();
    server.use(instanceStatusHandler(), instanceUpdateHandler());
    const router = renderAccountMenu({ instanceAdmin: true });
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Account: Ada, ada@example.com",
      })
    );
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Instance settings" })
    );

    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/instance")
    );
  });

  it("signs the person out", async () => {
    let signedOut = false;

    const { promise: pendingSignOut, resolve: finishSignOut } =
      Promise.withResolvers<undefined>();

    saveSignInReturnPath("/settings?tab=api-keys");

    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(null)),
      http.post("*/api/auth/sign-out", async () => {
        signedOut = true;
        await pendingSignOut;

        return HttpResponse.json({ success: true });
      })
    );

    renderAccountMenu();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Account: Ada, ada@example.com",
      })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));

    await expect(
      screen.findByRole("menuitem", { name: "Signing out…" })
    ).resolves.toBeDefined();
    finishSignOut(undefined);

    await expect(
      screen.findByRole("menuitem", { name: "Sign out" })
    ).resolves.toBeDefined();
    expect(signedOut).toBeTruthy();
    expect(peekSignInReturnPath()).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("names who is signed in only when the collapsed sidebar hides it", async () => {
    renderAccountMenu();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Account: Ada, ada@example.com",
      })
    );

    expect(
      within(await screen.findByRole("menu")).queryByText("ada@example.com")
    ).toBeNull();

    cleanup();
    renderAccountMenu({ sidebarOpen: false });
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Account: Ada, ada@example.com",
      })
    );

    expect(
      within(await screen.findByRole("menu")).getByText("ada@example.com")
    ).toBeDefined();
  });

  it("keeps non-menu header presentation-only and renders sign-out errors outside role=menu", async () => {
    server.use(
      http.post("*/api/auth/sign-out", () =>
        HttpResponse.json({ message: "Unavailable" }, { status: 503 })
      )
    );

    renderAccountMenu({ sidebarOpen: false });
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Account: Ada, ada@example.com",
      })
    );

    const menu = await screen.findByRole("menu");
    const emailNode = within(menu).getByText("ada@example.com");
    const headerWrapper = emailNode.closest('[role="presentation"]');

    expect(headerWrapper).not.toBeNull();

    fireEvent.click(within(menu).getByRole("menuitem", { name: "Sign out" }));

    const errorNode = await screen.findByText(
      "Couldn’t sign out. Check your connection, then try again."
    );

    expect(menu.contains(errorNode)).toBeFalsy();
  });

  it("shows the avatar update pip and menu version badge for self-hosted admins with an undismissed update", async () => {
    server.use(
      instanceStatusHandler(),
      instanceUpdateHandler({
        currentVersion: "0.9.0",
        latestVersion: "0.10.0",
        releaseUrl: "https://github.com/mailquilt/mailquilt/releases/v0.10.0",
        updateAvailable: true,
      })
    );

    renderAccountMenu({ instanceAdmin: true });

    const adminTrigger = await screen.findByRole("button", {
      name: "Account: Ada, ada@example.com (update 0.10.0 available)",
    });

    const pip = adminTrigger.querySelector("[data-update-pip]");

    fireEvent.click(adminTrigger);

    const menu = await screen.findByRole("menu");

    const instanceItem = within(menu).getByRole("menuitem", {
      name: "Instance settings (update 0.10.0 available)",
    });

    expect({
      href: instanceItem.getAttribute("href"),
      pipAriaHidden: pip?.getAttribute("aria-hidden"),
      text: instanceItem.textContent,
    }).toStrictEqual({
      href: "/instance",
      pipAriaHidden: "true",
      text: "Instance settings0.10.0",
    });

    cleanup();
    renderAccountMenu({ instanceAdmin: true, sidebarOpen: false });

    const collapsedTrigger = await screen.findByRole("button", {
      name: "Account: Ada, ada@example.com (update 0.10.0 available)",
    });

    fireEvent.click(collapsedTrigger);

    const collapsedMenu = await screen.findByRole("menu");

    const collapsedInstanceItem = within(collapsedMenu).getByRole("menuitem", {
      name: "Instance settings (update 0.10.0 available)",
    });

    expect({
      collapsedHasTriggerPip:
        collapsedTrigger.querySelector("[data-update-pip]") !== null,
      collapsedMenuHasPip:
        collapsedMenu.querySelector("[data-update-pip]") !== null,
      collapsedText: collapsedInstanceItem.textContent,
    }).toStrictEqual({
      collapsedHasTriggerPip: true,
      collapsedMenuHasPip: false,
      collapsedText: "Instance settings0.10.0",
    });
  });

  it("hides the update indicator for non-admins, hosted admins, dismissed versions, and up-to-date installs", async () => {
    let updateRequested = false;

    server.use(
      instanceStatusHandler(),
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

    renderAccountMenu({ instanceAdmin: false });

    const nonAdminTrigger = await screen.findByRole("button", {
      name: "Account: Ada, ada@example.com",
    });

    expect({
      hasPip: nonAdminTrigger.querySelector("[data-update-pip]") !== null,
      updateRequested,
    }).toStrictEqual({
      hasPip: false,
      updateRequested: false,
    });

    cleanup();
    server.use(
      instanceStatusHandler({ hosted: true }),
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

    renderAccountMenu({ instanceAdmin: true });

    const hostedTrigger = await screen.findByRole("button", {
      name: "Account: Ada, ada@example.com",
    });

    await expect
      .poll(() => ({
        hasPip: hostedTrigger.querySelector("[data-update-pip]") !== null,
        updateRequested,
      }))
      .toStrictEqual({
        hasPip: false,
        updateRequested: false,
      });

    cleanup();
    localStorage.setItem("mailquilt.dismissedUpdateVersion", "0.10.0");
    server.use(
      instanceStatusHandler(),
      instanceUpdateHandler({
        currentVersion: "0.9.0",
        latestVersion: "0.10.0",
        releaseUrl: "https://github.com/mailquilt/mailquilt/releases/v0.10.0",
        updateAvailable: true,
      })
    );

    renderAccountMenu({ instanceAdmin: true });

    const dismissedTrigger = await screen.findByRole("button", {
      name: "Account: Ada, ada@example.com",
    });

    fireEvent.click(dismissedTrigger);

    const dismissedItem = within(await screen.findByRole("menu")).getByRole(
      "menuitem",
      { name: "Instance settings" }
    );

    expect({
      hasPip: dismissedTrigger.querySelector("[data-update-pip]") !== null,
      text: dismissedItem.textContent,
    }).toStrictEqual({
      hasPip: false,
      text: "Instance settings",
    });

    cleanup();
    localStorage.clear();
    server.use(
      instanceStatusHandler(),
      instanceUpdateHandler({
        currentVersion: "0.10.0",
        latestVersion: "0.10.0",
        releaseUrl: null,
        updateAvailable: false,
      })
    );

    renderAccountMenu({ instanceAdmin: true });

    const upToDateTrigger = await screen.findByRole("button", {
      name: "Account: Ada, ada@example.com",
    });

    fireEvent.click(upToDateTrigger);

    const upToDateItem = within(await screen.findByRole("menu")).getByRole(
      "menuitem",
      { name: "Instance settings" }
    );

    expect({
      hasPip: upToDateTrigger.querySelector("[data-update-pip]") !== null,
      text: upToDateItem.textContent,
    }).toStrictEqual({
      hasPip: false,
      text: "Instance settings",
    });
  });
});
