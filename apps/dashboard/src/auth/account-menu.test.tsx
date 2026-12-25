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

  it("says so when signing out fails", async () => {
    server.use(
      http.post("*/api/auth/sign-out", () =>
        HttpResponse.json({ message: "Unavailable" }, { status: 503 })
      )
    );

    renderAccountMenu();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Account: Ada, ada@example.com",
      })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));

    await expect(
      screen.findByText(
        "Couldn’t sign out. Check your connection, then try again."
      )
    ).resolves.toBeDefined();
  });

  it("uses authErrorMessage when signing out is rate limited", async () => {
    server.use(
      http.post("*/api/auth/sign-out", () =>
        HttpResponse.json({ message: "Too many requests" }, { status: 429 })
      )
    );

    renderAccountMenu();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Account: Ada, ada@example.com",
      })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }));

    await expect(
      screen.findByText("Too many attempts. Try again later.")
    ).resolves.toBeDefined();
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
});
