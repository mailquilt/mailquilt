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

import { SignedOutOnly } from "../layout/session-gates.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { authClient } from "./auth-client.ts";
import { peekSignInReturnPath } from "./next-path.ts";
import { RecentSignInErrorBanner } from "./recent-sign-in-notice.tsx";

const INSTANCE_STATUS = {
  hosted: false,
  imageUploadsEnabled: false,
  magicLinkEnabled: true,
  setUp: true,
  signUp: "invite-only",
  socialProviders: { github: false, google: false },
  telemetryEnvDisabled: false,
  trackingCnameTarget: null,
  turnstileSiteKey: null,
} as const;

const ACTIVE_SESSION = {
  session: { expiresAt: "2026-12-01T00:00:00.000Z", id: "s1", userId: "u1" },
  user: {
    email: "ada@example.com",
    emailVerified: true,
    id: "u1",
    instanceAdmin: false,
    name: "Ada",
  },
};

const SignInTarget = () => {
  const { href } = useLocation();

  return (
    <SignedOutOnly redirectTo="/">
      <div>Sign in landed: {href}</div>
    </SignedOutOnly>
  );
};

const renderNotice = (initialEntry: string) => {
  const root = createRootRoute({ component: Outlet });

  const router = createRouter({
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
    routeTree: root.addChildren([
      createRoute({
        component: () => <div>Home bounced</div>,
        getParentRoute: () => root,
        path: "/",
      }),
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
  it("clears remembered org and return path, refreshes session, signs out, and lands on /sign-in?next without bouncing back", async () => {
    let signedIn = true;

    localStorage.setItem("mailquilt.organization", "org_123");
    sessionStorage.setItem("mailquilt.organization", "org_123");
    sessionStorage.setItem("mailquilt.verificationEmail", "ada@example.com");

    server.use(
      http.get("*/api/instance", () => HttpResponse.json(INSTANCE_STATUS)),
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json(signedIn ? ACTIVE_SESSION : null)
      ),
      http.post("*/api/auth/sign-out", () => {
        signedIn = false;

        return HttpResponse.json({ success: true });
      })
    );

    await authClient.$store.atoms.session?.get().refetch();
    renderNotice("/settings?tab=api-keys");

    fireEvent.click(
      await screen.findByRole("button", { name: "Sign out & return here" })
    );

    await expect(
      screen.findByText(
        "Sign in landed: /sign-in?next=%2Fsettings%3Ftab%3Dapi-keys"
      )
    ).resolves.toBeDefined();
    expect({
      homeBounced: screen.queryByText("Home bounced"),
      localOrg: localStorage.getItem("mailquilt.organization"),
      returnPath: peekSignInReturnPath(),
      sessionOrg: sessionStorage.getItem("mailquilt.organization"),
      verificationEmail: sessionStorage.getItem("mailquilt.verificationEmail"),
    }).toStrictEqual({
      homeBounced: null,
      localOrg: null,
      returnPath: null,
      sessionOrg: null,
      verificationEmail: null,
    });
  });

  it("shows an error alert and clears the return path when sign-out fails", async () => {
    server.use(
      http.get("*/api/instance", () => HttpResponse.json(INSTANCE_STATUS)),
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json(ACTIVE_SESSION)
      ),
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
    expect(peekSignInReturnPath()).toBeNull();
  });
});
