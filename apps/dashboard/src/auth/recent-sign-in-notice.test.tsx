import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useLocation,
} from "@tanstack/react-router";
import { fireEvent, render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { consumeSignInReturnPath } from "./next-path.ts";
import { RecentSignInErrorBanner } from "./recent-sign-in-notice.tsx";

const SignInTarget = () => {
  const { href } = useLocation();

  return <div>Sign in landed: {href}</div>;
};

const renderNotice = (initialEntry: string) => {
  const root = createRootRoute({ component: Outlet });

  const router = createRouter({
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
    routeTree: root.addChildren([
      createRoute({
        component: () => (
          <RecentSignInErrorBanner message="Creating an API key requires a sign-in within the last 10 minutes." />
        ),
        getParentRoute: () => root,
        path: "/settings",
      }),
      createRoute({
        component: SignInTarget,
        getParentRoute: () => root,
        path: "/sign-in",
      }),
    ]),
  });

  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );

  return router;
};

describe("recent sign-in error banner", () => {
  it("clears remembered org, signs out, and navigates to /sign-in?next=<currentPathAndSearch>", async () => {
    localStorage.setItem("mailquilt.organization", "org_123");
    sessionStorage.setItem("mailquilt.organization", "org_123");

    server.use(
      http.post("*/api/auth/sign-out", () =>
        HttpResponse.json({ success: true })
      )
    );

    renderNotice("/settings?tab=api-keys");

    fireEvent.click(
      await screen.findByRole("button", { name: "Sign out & return here" })
    );

    await expect(
      screen.findByText(
        "Sign in landed: /sign-in?next=%2Fsettings%3Ftab%3Dapi-keys"
      )
    ).resolves.toBeDefined();
    expect(localStorage.getItem("mailquilt.organization")).toBeNull();
    expect(sessionStorage.getItem("mailquilt.organization")).toBeNull();
  });

  it("shows an error alert and clears the return path when sign-out fails", async () => {
    server.use(
      http.post("*/api/auth/sign-out", () =>
        HttpResponse.json({ message: "Unavailable" }, { status: 503 })
      )
    );

    renderNotice("/settings?tab=members");

    fireEvent.click(
      await screen.findByRole("button", { name: "Sign out & return here" })
    );

    await expect(
      screen.findByText(
        "Couldn’t sign out. Check your connection, then try again."
      )
    ).resolves.toBeDefined();
    expect(consumeSignInReturnPath()).toBeNull();
  });
});
