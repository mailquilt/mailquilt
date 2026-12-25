import { Toasty } from "@cloudflare/kumo";
import { Organization } from "@repo/domain";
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
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Schema } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { AccountContext, SignedOutOnly } from "../layout/session-gates.tsx";
import {
  OrganizationsContext,
  useOrganizationsController,
} from "../organizations/organizations.tsx";
import { ACME, BOLT } from "../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { authClient } from "./auth-client.ts";
import { peekSignInReturnPath } from "./next-path.ts";
import {
  RecentSignInDisclosure,
  RecentSignInErrorBanner,
} from "./recent-sign-in-notice.tsx";

const INSTANCE_STATUS = {
  hosted: false,
  imageUploadsEnabled: false,
  magicLinkEnabled: true,
  setUp: true,
  signUp: "invite-only",
  socialProviders: { github: false, google: false },
  publicPagesOrigin: null,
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

const BOLT_ORG = Schema.decodeUnknownSync(Organization)(BOLT);

const ActiveOrgProbe = ({ userId }: { readonly userId: string }) => {
  const controller = useOrganizationsController(userId);

  return <div>Active org: {controller.state.active?.id ?? "none"}</div>;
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
          <RecentSignInErrorBanner
            action="Creating an API key"
            message="Creating an API key requires a sign-in within the last 10 minutes."
          />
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
      <Toasty>
        <RouterProvider router={router} />
      </Toasty>
    </QueryClientProvider>
  );

  return router;
};

describe("recent sign-in error banner", () => {
  it("confirms sign-in in place from the error banner and switches to a confirmation notice", async () => {
    let submittedPassword: string | undefined;

    server.use(
      http.get("*/api/account/step-up", () =>
        HttpResponse.json({
          hasPassword: true,
          socialProviders: [],
          twoFactorEnabled: false,
        })
      ),
      http.post("*/api/account/step-up", async ({ request }) => {
        const body = Schema.decodeUnknownSync(
          Schema.Struct({ password: Schema.String })
        )(await request.json());

        submittedPassword = body.password;

        return HttpResponse.json({
          signedInAt: "2026-12-22T08:20:00.000Z",
        });
      }),
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json(ACTIVE_SESSION)
      )
    );

    renderNotice("/settings?tab=api-keys");

    fireEvent.click(
      await screen.findByRole("button", { name: "Confirm sign-in" })
    );

    fireEvent.change(await screen.findByLabelText(/Password/u), {
      target: { value: "correct-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm sign-in" }));

    await expect(
      screen.findByText("Sign-in confirmed. You can retry your action now.")
    ).resolves.toBeDefined();
    expect(submittedPassword).toBe("correct-password");
  });

  it("clears remembered org and return path, refreshes session, signs out, and lands on /sign-in?next via dialog fallback", async () => {
    let signedIn = true;

    localStorage.setItem("mailquilt.organization", "org_123");
    sessionStorage.setItem("mailquilt.organization", "org_123");
    sessionStorage.setItem("mailquilt.verificationEmail", "ada@example.com");

    server.use(
      http.get("*/api/instance", () => HttpResponse.json(INSTANCE_STATUS)),
      http.get("*/api/account/step-up", () =>
        HttpResponse.json({
          hasPassword: false,
          socialProviders: [],
          twoFactorEnabled: false,
        })
      ),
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
      await screen.findByRole("button", { name: "Confirm sign-in" })
    );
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
      http.get("*/api/account/step-up", () =>
        HttpResponse.json({
          hasPassword: false,
          socialProviders: [],
          twoFactorEnabled: false,
        })
      ),
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json(ACTIVE_SESSION)
      ),
      http.post("*/api/auth/sign-out", () =>
        HttpResponse.json({ message: "Unavailable" }, { status: 503 })
      )
    );

    renderNotice("/settings?tab=members");

    fireEvent.click(
      await screen.findByRole("button", { name: "Confirm sign-in" })
    );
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

  it("preserves the active organization across Sign out & return here only for the same user", async () => {
    let signedIn = true;

    server.use(
      http.get("*/api/instance", () => HttpResponse.json(INSTANCE_STATUS)),
      http.get("*/api/account/step-up", () =>
        HttpResponse.json({
          hasPassword: false,
          socialProviders: [],
          twoFactorEnabled: false,
        })
      ),
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json(signedIn ? ACTIVE_SESSION : null)
      ),
      http.post("*/api/auth/sign-out", () => {
        signedIn = false;

        return HttpResponse.json({ success: true });
      }),
      http.get("*/api/organizations", () => HttpResponse.json([ACME, BOLT]))
    );

    await authClient.$store.atoms.session?.get().refetch();

    const root = createRootRoute({ component: Outlet });

    const router = createRouter({
      history: createMemoryHistory({
        initialEntries: ["/settings?tab=general"],
      }),
      routeTree: root.addChildren([
        createRoute({
          component: () => (
            <AccountContext
              value={{
                email: "ada@example.com",
                id: "u1",
                instanceAdmin: false,
                name: "Ada",
              }}
            >
              <OrganizationsContext
                value={{
                  acknowledgeFallback: () => {},
                  active: BOLT_ORG,
                  choose: () => {},
                  clearChoice: () => {},
                  fallbackNotice: null,
                  organizations: [BOLT_ORG],
                  retry: () => {},
                  retrying: false,
                  status: "ready",
                  suppressFallback: () => {},
                }}
              >
                <RecentSignInErrorBanner message="Deleting an organization requires a sign-in within the last 10 minutes." />
              </OrganizationsContext>
            </AccountContext>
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

    const first = render(
      <QueryClientProvider client={createTestQueryClient()}>
        <Toasty>
          <RouterProvider router={router} />
        </Toasty>
      </QueryClientProvider>
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Confirm sign-in" })
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Sign out & return here" })
    );

    await screen.findByText(
      "Sign in landed: /sign-in?next=%2Fsettings%3Ftab%3Dgeneral"
    );

    expect({
      hasReauthKey:
        sessionStorage.getItem("mailquilt.reauth-organization") !== null,
      localOrg: localStorage.getItem("mailquilt.organization"),
      sessionOrg: sessionStorage.getItem("mailquilt.organization"),
    }).toStrictEqual({
      hasReauthKey: true,
      localOrg: null,
      sessionOrg: null,
    });

    first.unmount();

    const second = render(
      <QueryClientProvider client={createTestQueryClient()}>
        <ActiveOrgProbe userId="u1" />
      </QueryClientProvider>
    );

    await screen.findByText(`Active org: ${BOLT.id}`);

    const afterSameUser = sessionStorage.getItem(
      "mailquilt.reauth-organization"
    );

    second.unmount();

    sessionStorage.setItem(
      "mailquilt.reauth-organization",
      JSON.stringify({ organizationId: BOLT.id, userId: "u1" })
    );
    sessionStorage.removeItem("mailquilt.organization");
    localStorage.removeItem("mailquilt.organization");

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <ActiveOrgProbe userId="u2" />
      </QueryClientProvider>
    );

    await screen.findByText(`Active org: ${ACME.id}`);

    expect({
      afterDifferentUser: sessionStorage.getItem(
        "mailquilt.reauth-organization"
      ),
      afterSameUser,
    }).toStrictEqual({
      afterDifferentUser: null,
      afterSameUser: null,
    });
  });
});

const renderDisclosure = (signedInAt: Date | string | undefined) => {
  const root = createRootRoute({ component: Outlet });

  const router = createRouter({
    history: createMemoryHistory({ initialEntries: ["/settings"] }),
    routeTree: root.addChildren([
      createRoute({
        component: () => (
          <AccountContext
            value={{
              email: "ada@example.com",
              id: "u1",
              instanceAdmin: false,
              name: "Ada",
              signedInAt,
            }}
          >
            <RecentSignInDisclosure action="Creating an API key" />
            <div>Disclosure mounted</div>
          </AccountContext>
        ),
        getParentRoute: () => root,
        path: "/settings",
      }),
    ]),
  });

  return render(
    <QueryClientProvider client={createTestQueryClient()}>
      <Toasty>
        <RouterProvider router={router} />
      </Toasty>
    </QueryClientProvider>
  );
};

const LiveFreshnessDisclosure = () => {
  const { data: session } = authClient.useSession();

  return (
    <AccountContext
      value={{
        email: "ada@example.com",
        id: "u1",
        instanceAdmin: false,
        name: "Ada",
        signedInAt: session?.session.createdAt,
      }}
    >
      <RecentSignInDisclosure action="Creating an API key" />
      <div>Disclosure mounted</div>
    </AccountContext>
  );
};

const NestedModalHarness = () => {
  const { data: session } = authClient.useSession();

  return (
    <AccountContext
      value={{
        email: "ada@example.com",
        id: "u1",
        instanceAdmin: false,
        name: "Ada",
        signedInAt: session?.session.createdAt,
      }}
    >
      <main id="main" tabIndex={-1}>
        Background page
      </main>
      <div aria-label="Delete organization" role="alertdialog" tabIndex={-1}>
        <RecentSignInErrorBanner
          action="Deleting an organization"
          message="Deleting an organization requires a sign-in within the last 10 minutes."
        />
        <input aria-label="Organization name" type="text" />
      </div>
    </AccountContext>
  );
};

describe("recent sign-in disclosure freshness", () => {
  it("hides the disclosure while the current session is fresh", async () => {
    renderDisclosure(new Date());

    await screen.findByText("Disclosure mounted");

    expect(
      screen.queryByText(/Creating an API key requires a sign-in/u)
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Confirm sign-in" })
    ).toBeNull();
  });

  it("shows an upfront warning with Confirm sign-in when the session is stale and hides automatically after confirming", async () => {
    const staleIso = new Date(Date.now() - 15 * 60_000).toISOString();
    const freshIso = new Date().toISOString();
    let currentCreatedAt = staleIso;

    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json({
          ...ACTIVE_SESSION,
          session: {
            ...ACTIVE_SESSION.session,
            createdAt: currentCreatedAt,
          },
        })
      ),
      http.get("*/api/account/step-up", () =>
        HttpResponse.json({
          hasPassword: true,
          socialProviders: [],
          twoFactorEnabled: false,
        })
      ),
      http.post("*/api/account/step-up", () => {
        currentCreatedAt = freshIso;

        return HttpResponse.json({ signedInAt: freshIso });
      })
    );

    await authClient.$store.atoms.session?.get().refetch();

    const root = createRootRoute({ component: Outlet });

    const router = createRouter({
      history: createMemoryHistory({ initialEntries: ["/settings"] }),
      routeTree: root.addChildren([
        createRoute({
          component: LiveFreshnessDisclosure,
          getParentRoute: () => root,
          path: "/settings",
        }),
      ]),
    });

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <Toasty>
          <RouterProvider router={router} />
        </Toasty>
      </QueryClientProvider>
    );

    await expect(
      screen.findByText(/Recent sign-in needed\./u)
    ).resolves.toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Confirm sign-in" }));
    fireEvent.change(await screen.findByLabelText(/Password/u), {
      target: { value: "correct-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm sign-in" }));

    await waitFor(() => {
      expect(screen.queryByText(/Recent sign-in needed\./u)).toBeNull();
    });
  });

  it("falls back to passive notice without action when signedInAt is unavailable", async () => {
    renderDisclosure(undefined);

    await expect(
      screen.findByText(
        "Creating an API key requires a sign-in within the last 10 minutes."
      )
    ).resolves.toBeDefined();
    expect(
      screen.queryByRole("button", { name: "Confirm sign-in" })
    ).toBeNull();
  });

  it("restores focus inside an enclosing parent dialog after in-place confirmation", async () => {
    const staleIso = new Date(Date.now() - 15 * 60_000).toISOString();
    const freshIso = new Date().toISOString();
    let currentCreatedAt = staleIso;

    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json({
          ...ACTIVE_SESSION,
          session: {
            ...ACTIVE_SESSION.session,
            createdAt: currentCreatedAt,
          },
        })
      ),
      http.get("*/api/account/step-up", () =>
        HttpResponse.json({
          hasPassword: true,
          socialProviders: [],
          twoFactorEnabled: false,
        })
      ),
      http.post("*/api/account/step-up", () => {
        currentCreatedAt = freshIso;

        return HttpResponse.json({ signedInAt: freshIso });
      })
    );

    await authClient.$store.atoms.session?.get().refetch();

    const root = createRootRoute({ component: Outlet });

    const router = createRouter({
      history: createMemoryHistory({ initialEntries: ["/settings"] }),
      routeTree: root.addChildren([
        createRoute({
          component: NestedModalHarness,
          getParentRoute: () => root,
          path: "/settings",
        }),
      ]),
    });

    render(
      <QueryClientProvider client={createTestQueryClient()}>
        <Toasty>
          <RouterProvider router={router} />
        </Toasty>
      </QueryClientProvider>
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Confirm sign-in" })
    );
    fireEvent.change(await screen.findByLabelText(/Password/u), {
      target: { value: "correct-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm sign-in" }));

    await expect(
      screen.findByText("Sign-in confirmed. You can retry your action now.")
    ).resolves.toBeDefined();

    const parentDialog = screen.getByRole("alertdialog", {
      name: "Delete organization",
    });

    await waitFor(() => {
      expect(parentDialog.contains(document.activeElement)).toBeTruthy();
    });
  });
});
