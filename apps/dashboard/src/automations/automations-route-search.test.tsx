import { LinkProvider, Sidebar, Toasty } from "@cloudflare/kumo";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { authClient } from "../auth/auth-client.ts";
import {
  ADA_SESSION,
  emptyOrgEndpoints,
  instanceStatusHandler,
} from "../layout/app.fixture.ts";
import { RouterLink } from "../layout/router-link.tsx";
import { SignedInApp } from "../layout/signed-in-app.tsx";
import { useOrganizations } from "../organizations/organizations.tsx";
import {
  ACME,
  BOLT,
  organizationsHandler,
} from "../organizations/test-organizations.tsx";
import { Route as AutomationsRoute } from "../routes/_app/automations/index.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";

const SwitchToBoltButton = () => {
  const { active, switchTo } = useOrganizations();

  return (
    <button
      aria-label={`Active: ${active?.name ?? "none"}. Switch to Bolt`}
      onClick={() => switchTo(BOLT.id)}
      type="button"
    >
      Switch to Bolt
    </button>
  );
};

describe("Automations route organization-scoped search", () => {
  it("clears event and new search params when switching organizations", async () => {
    const queryClient = createTestQueryClient({ retry: false });

    server.use(
      ...emptyOrgEndpoints(),
      instanceStatusHandler(),
      http.get("*/api/auth/get-session", () => HttpResponse.json(ADA_SESSION)),
      organizationsHandler([ACME, BOLT]),
      http.get("*/api/organizations/:organizationId/automations", () =>
        HttpResponse.json([])
      )
    );

    const rootRoute = createRootRoute({
      component: () => (
        <LinkProvider component={RouterLink}>
          <Toasty>
            <Outlet />
          </Toasty>
        </LinkProvider>
      ),
    });

    const appLayoutRoute = createRoute({
      component: () => (
        <SignedInApp>
          <SwitchToBoltButton />
          <Outlet />
        </SignedInApp>
      ),
      getParentRoute: () => rootRoute,
      id: "/_app",
    });

    const automationsRoute = createRoute({
      component: AutomationsRoute.options.component,
      getParentRoute: () => appLayoutRoute,
      path: "/automations/",
      validateSearch: AutomationsRoute.options.validateSearch,
    });

    const router = createRouter({
      history: createMemoryHistory({
        initialEntries: ["/automations?event=org_a_signup&new=1"],
      }),
      routeTree: rootRoute.addChildren([
        appLayoutRoute.addChildren([automationsRoute]),
      ]),
    });

    render(
      <QueryClientProvider client={queryClient}>
        <Sidebar.Provider>
          <RouterProvider router={router} />
        </Sidebar.Provider>
      </QueryClientProvider>
    );

    act(() => authClient.$store.notify("$sessionSignal"));

    await expect(
      screen.findByRole("dialog", { name: "New automation" })
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("dialog", { name: "New automation" })
      ).toBeNull();
    });

    act(() => {
      fireEvent.click(
        screen.getByRole("button", {
          name: /Active: Acme Newsletter\. Switch to Bolt/u,
        })
      );
    });

    await waitFor(() => {
      expect(router.state.location.searchStr).toBe("");
    });

    expect(screen.queryByRole("dialog", { name: "New automation" })).toBeNull();
  });
});
