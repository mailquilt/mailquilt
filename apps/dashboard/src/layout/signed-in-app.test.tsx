import { LinkProvider, Toasty } from "@cloudflare/kumo";
import { QueryClientProvider, useQuery } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useLocation,
} from "@tanstack/react-router";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { delay, http, HttpResponse } from "msw";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { authClient } from "../auth/auth-client.ts";
import {
  peekSignInReturnPath,
  saveSignInReturnPath,
} from "../auth/next-path.ts";
import {
  useCreateOrganization,
  useOrganizations,
} from "../organizations/organizations.tsx";
import { ACME, BOLT } from "../organizations/test-organizations.tsx";
import { createQueryClient } from "../router.tsx";
import { server } from "../test-setup.ts";
import { AppShell } from "./app-shell.tsx";
import { RouterLink } from "./router-link.tsx";
import { SignedOutOnly, useAccount } from "./session-gates.tsx";
import { SignedInApp } from "./signed-in-app.tsx";

const ADA_SESSION = {
  session: { expiresAt: "2026-12-01T00:00:00.000Z", id: "s1", userId: "u1" },
  user: {
    email: "ada@example.com",
    emailVerified: true,
    id: "u1",
    instanceAdmin: false,
    name: "Ada",
  },
};

const GRACE_SESSION = {
  session: { expiresAt: "2026-12-01T00:00:00.000Z", id: "s2", userId: "u2" },
  user: {
    email: "grace@example.com",
    emailVerified: true,
    id: "u2",
    instanceAdmin: false,
    name: "Grace",
  },
};

const LATE = {
  id: "org_01h455vb4pex5vsknk084sn02s",
  name: "Late Gazette",
  onboardingGoal: null,
  ownBillingAccount: true,
  postalAddress: null,
  role: "owner",
  suspendedAt: null,
  suspendedReason: null,
  trackingDomain: null,
  trackingDomainLastCheck: null,
  trackingDomainVerifiedAt: null,
} as const;

const emptyOrgEndpoints = [
  http.get("*/api/instance", () =>
    HttpResponse.json({
      hosted: false,
      imageUploadsEnabled: false,
      magicLinkEnabled: false,
      setUp: true,
      signUp: "invite-only",
      socialProviders: { github: false, google: false },
      publicPagesOrigin: null,
      telemetryEnvDisabled: false,
      trackingCnameTarget: null,
      turnstileSiteKey: null,
    })
  ),
  http.get("*/api/organizations/:organizationId/sidebar-counts", () =>
    HttpResponse.json({
      automations: 0,
      campaigns: 0,
      campaignsCapped: false,
      contactFields: 0,
      contacts: 0,
      contactsCapped: false,
      domains: 0,
      lists: 0,
      providers: 0,
      segments: 0,
      suppressions: 0,
      suppressionsCapped: false,
      tags: 0,
      templates: 0,
      templatesCapped: false,
    })
  ),
  http.get("*/api/organizations/:organizationId/automations", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/campaigns", () =>
    HttpResponse.json({
      campaigns: [],
      next: null,
      previous: null,
      start: 0,
      total: 0,
    })
  ),
  http.get("*/api/organizations/:organizationId/contacts", () =>
    HttpResponse.json({
      contacts: [],
      next: null,
      previous: null,
      start: 0,
      total: 0,
    })
  ),
  http.get("*/api/organizations/:organizationId/contact-fields", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/lists", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/segments", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/tags", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/templates", () =>
    HttpResponse.json({
      next: null,
      previous: null,
      start: 0,
      templates: [],
      total: 0,
    })
  ),
  http.get("*/api/organizations/:organizationId/provider-connections", () =>
    HttpResponse.json([])
  ),
  http.get("*/api/organizations/:organizationId/sending-domains", () =>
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
];

const resetSessionAtom = () => {
  const sessionAtom = authClient.$store.atoms.session;

  if (!sessionAtom) {
    throw new Error("Expected Better Auth session atom to exist");
  }

  const current = sessionAtom.get();

  sessionAtom.set({
    ...current,
    data: null,
    error: null,
    isPending: true,
    isRefetching: false,
  });
};

const SignedInHome = () => {
  const account = useAccount();
  const { active } = useOrganizations();

  return (
    <p>
      Signed in as {account.name} in {active?.name ?? "no organization"}
    </p>
  );
};

const renderAppAt = (path: string, queryClient = createQueryClient()) => {
  const root = createRootRoute({
    component: () => (
      <LinkProvider component={RouterLink}>
        <Toasty>
          <Outlet />
        </Toasty>
      </LinkProvider>
    ),
  });

  const router = createRouter({
    history: createMemoryHistory({ initialEntries: [path] }),
    routeTree: root.addChildren([
      createRoute({
        component: () => (
          <SignedInApp>
            <AppShell>
              <SignedInHome />
            </AppShell>
          </SignedInApp>
        ),
        getParentRoute: () => root,
        path: "/",
      }),
      createRoute({
        component: () => (
          <SignedOutOnly>
            <p>Sign in page</p>
          </SignedOutOnly>
        ),
        getParentRoute: () => root,
        path: "/sign-in",
      }),
      createRoute({
        component: () => (
          <SignedOutOnly>
            <p>Sign up page</p>
          </SignedOutOnly>
        ),
        getParentRoute: () => root,
        path: "/sign-up",
      }),
      createRoute({
        component: () => <p>Setup page</p>,
        getParentRoute: () => root,
        path: "/setup",
      }),
    ]),
  });

  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
  act(() => authClient.$store.notify("$sessionSignal"));

  return { queryClient };
};

const SignInWithLocation = () => {
  const { pathname } = useLocation();

  return (
    <SignedOutOnly>
      <p>Sign in at {pathname}</p>
    </SignedOutOnly>
  );
};

describe("signed-in app loading", () => {
  beforeEach(() => {
    server.use(
      http.get("*/api/invitations/pending", () => HttpResponse.json([]))
    );
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    resetSessionAtom();
  });

  it("loads the session and organizations in parallel on a signed-in route without a second organizations request", async () => {
    let sessionAsked = false;
    let orgsAsked = false;
    let orgsCount = 0;
    let resolveSession = false;
    let resolveOrgs = false;

    server.use(
      ...emptyOrgEndpoints,
      http.get("*/api/auth/get-session", async () => {
        sessionAsked = true;
        await vi.waitUntil(() => resolveSession, { timeout: 5000 });

        return HttpResponse.json(ADA_SESSION);
      }),
      http.get("*/api/organizations", async () => {
        orgsAsked = true;
        orgsCount += 1;
        await vi.waitUntil(() => resolveOrgs, { timeout: 5000 });

        return HttpResponse.json([ACME]);
      })
    );

    renderAppAt("/");

    await vi.waitUntil(() => sessionAsked && orgsAsked, { timeout: 2000 });

    resolveOrgs = true;
    resolveSession = true;

    await expect(
      screen.findByText(`Signed in as Ada in ${ACME.name}`)
    ).resolves.toBeDefined();
    expect(orgsCount).toBe(1);
  });

  it("keeps one FrameLoading instance mounted across the session and organizations waits", async () => {
    let resolveSession = false;
    let resolveOrgs = false;

    server.use(
      ...emptyOrgEndpoints,
      http.get("*/api/auth/get-session", async () => {
        await vi.waitUntil(() => resolveSession, { timeout: 5000 });

        return HttpResponse.json(ADA_SESSION);
      }),
      http.get("*/api/organizations", async () => {
        await vi.waitUntil(() => resolveOrgs, { timeout: 5000 });

        return HttpResponse.json([ACME]);
      })
    );

    renderAppAt("/");

    const initialStatuses = await screen.findAllByRole("status");
    expect(initialStatuses).toHaveLength(1);

    const [initialStatus] = initialStatuses;
    const initialMain = screen.getByRole("main");

    resolveSession = true;
    await expect
      .poll(() => authClient.$store.atoms.session?.get().data?.user.id)
      .toBe(ADA_SESSION.user.id);

    const afterSessionStatuses = screen.getAllByRole("status");
    expect(afterSessionStatuses).toHaveLength(1);
    expect(afterSessionStatuses[0]).toBe(initialStatus);
    expect(screen.getByRole("main")).toBe(initialMain);

    resolveOrgs = true;

    await expect(
      screen.findByText(`Signed in as Ada in ${ACME.name}`)
    ).resolves.toBeDefined();
  });

  it.each(["/sign-in", "/sign-up", "/setup"])(
    "never requests organizations on signed-out route %s",
    async (path) => {
      let orgsCount = 0;

      server.use(
        http.get("*/api/auth/get-session", () => HttpResponse.json(null)),
        http.get("*/api/organizations", () => {
          orgsCount += 1;

          return HttpResponse.json({ _tag: "SignInRequired" }, { status: 401 });
        })
      );

      renderAppAt(path);

      await expect(
        screen.findByText(/Sign in page|Sign up page|Setup page/u)
      ).resolves.toBeDefined();
      expect(orgsCount).toBe(0);
    }
  );

  it("shows PageLoadFailed when the session check fails, and retries both on Try again", async () => {
    let available = false;

    server.use(
      ...emptyOrgEndpoints,
      http.get("*/api/auth/get-session", () =>
        available
          ? HttpResponse.json(ADA_SESSION)
          : HttpResponse.json({ message: "Unavailable" }, { status: 503 })
      ),
      http.get("*/api/organizations", () =>
        available ? HttpResponse.json([ACME]) : HttpResponse.error()
      )
    );

    renderAppAt("/");

    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(
      screen.getByRole("heading", {
        name: "Mailquilt couldn’t check your session",
      })
    ).toBeDefined();
    expect(
      screen.queryByRole("heading", {
        name: "Your organizations didn’t load",
      })
    ).toBeNull();

    available = true;
    fireEvent.click(retry);

    await expect(
      screen.findByText(`Signed in as Ada in ${ACME.name}`)
    ).resolves.toBeDefined();
  });

  it("redirects signed-out visitors without flashing OrganizationsUnavailable or re-fetching session on 401", async () => {
    let sessionRequests = 0;
    let resolveSession = false;
    let orgsAnswered = false;
    let sawUnavailable = false;

    server.use(
      http.get("*/api/auth/get-session", async () => {
        sessionRequests += 1;
        await vi.waitUntil(() => resolveSession, { timeout: 5000 });

        return HttpResponse.json(null);
      }),
      http.get("*/api/organizations", () => {
        orgsAnswered = true;

        return HttpResponse.json({ _tag: "SignInRequired" }, { status: 401 });
      })
    );

    const queryClient = createQueryClient();
    queryClient.setQueryData(["stale"], "old");

    renderAppAt("/", queryClient);

    await vi.waitUntil(() => orgsAnswered, { timeout: 2000 });

    if (screen.queryByText("Your organizations didn’t load")) {
      sawUnavailable = true;
    }

    resolveSession = true;

    await expect(screen.findByText("Sign in page")).resolves.toBeDefined();
    expect(sawUnavailable).toBeFalsy();
    expect(sessionRequests).toBe(1);
    expect(queryClient.getQueryData(["stale"])).toBeUndefined();
  });

  it("mounts the app shell with OrganizationsUnavailable when session succeeds and organizations fail", async () => {
    const queryClient = createQueryClient();
    queryClient.setDefaultOptions({ queries: { retry: false } });

    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(ADA_SESSION)),
      http.get("*/api/organizations", () => HttpResponse.error())
    );

    renderAppAt("/", queryClient);

    await expect(
      screen.findByRole("heading", { name: "Your organizations didn’t load" })
    ).resolves.toBeDefined();
    expect(
      screen.getByRole("button", { name: "Account: Ada, ada@example.com" })
    ).toBeDefined();
  });

  it("re-checks the session and redirects to sign-in when session succeeds but organizations return SignInRequired", async () => {
    let sessionCalls = 0;

    server.use(
      http.get("*/api/auth/get-session", () => {
        sessionCalls += 1;

        return HttpResponse.json(sessionCalls === 1 ? ADA_SESSION : null);
      }),
      http.get("*/api/organizations", () =>
        HttpResponse.json({ _tag: "SignInRequired" }, { status: 401 })
      )
    );

    renderAppAt("/");

    await expect(screen.findByText("Sign in page")).resolves.toBeDefined();
    expect(sessionCalls).toBe(2);
    expect(
      screen.queryByRole("heading", { name: "Your organizations didn’t load" })
    ).toBeNull();
  });

  it("shows OrganizationsUnavailable with Try again when organizations return SignInRequired and the session re-check fails", async () => {
    let sessionCalls = 0;

    server.use(
      http.get("*/api/auth/get-session", () => {
        sessionCalls += 1;

        return sessionCalls === 1
          ? HttpResponse.json(ADA_SESSION)
          : HttpResponse.json({ message: "Unavailable" }, { status: 503 });
      }),
      http.get("*/api/organizations", () =>
        HttpResponse.json({ _tag: "SignInRequired" }, { status: 401 })
      )
    );

    renderAppAt("/");

    await expect(
      screen.findByRole("heading", { name: "Your organizations didn’t load" })
    ).resolves.toBeDefined();
    expect(screen.getByRole("button", { name: "Try again" })).toBeDefined();
    expect(sessionCalls).toBe(2);
  });

  it("discards a boot organizations response if a replacement session check settles for another account", async () => {
    let sessionCalls = 0;
    let orgsCalls = 0;
    let resolveSecondSession = false;

    server.use(
      ...emptyOrgEndpoints,
      http.get("*/api/auth/get-session", async () => {
        sessionCalls += 1;

        if (sessionCalls === 1) {
          await vi.waitUntil(() => false, { timeout: 5000 }).catch(() => {});

          return HttpResponse.json(ADA_SESSION);
        }

        await vi.waitUntil(() => resolveSecondSession, { timeout: 5000 });

        return HttpResponse.json(GRACE_SESSION);
      }),
      http.get("*/api/organizations", () => {
        orgsCalls += 1;

        return HttpResponse.json(orgsCalls === 1 ? [ACME] : [BOLT]);
      })
    );

    renderAppAt("/");
    await vi.waitUntil(() => orgsCalls >= 1, { timeout: 2000 });

    act(() => authClient.$store.notify("$sessionSignal"));
    resolveSecondSession = true;

    await expect(
      screen.findByText(`Signed in as Grace in ${BOLT.name}`)
    ).resolves.toBeDefined();
    expect(screen.queryByText(ACME.name)).toBeNull();
  });

  it("keeps organizations isolated per account across sign-out and a late create", async () => {
    let session: typeof ADA_SESSION | typeof GRACE_SESSION | null = ADA_SESSION;
    let createAsked = false;
    let answerCreate = false;
    let createSettled = false;
    const shown = new Set<string>();

    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(session)),
      http.get("*/api/organizations", () =>
        HttpResponse.json(session === ADA_SESSION ? [ACME] : [BOLT])
      ),
      http.post("*/api/organizations", async () => {
        createAsked = true;
        await vi.waitUntil(() => answerCreate, { timeout: 5000 });

        return HttpResponse.json(LATE, { status: 201 });
      })
    );

    const Organizations = () => {
      const { organizations } = useOrganizations();
      const create = useCreateOrganization();

      for (const organization of organizations) {
        shown.add(organization.name);
      }

      return (
        <>
          <ul aria-label="Organizations">
            {organizations.map((organization) => (
              <li key={organization.id}>{organization.name}</li>
            ))}
          </ul>
          <button
            onClick={async () => {
              await create.mutateAsync({ name: LATE.name });
              createSettled = true;
            }}
            type="button"
          >
            Create
          </button>
        </>
      );
    };

    const root = createRootRoute({ component: Outlet });

    const router = createRouter({
      history: createMemoryHistory({ initialEntries: ["/"] }),
      routeTree: root.addChildren([
        createRoute({
          component: () => (
            <SignedInApp>
              <Organizations />
            </SignedInApp>
          ),
          getParentRoute: () => root,
          path: "/",
        }),
        createRoute({
          component: () => <p>Sign in page</p>,
          getParentRoute: () => root,
          path: "/sign-in",
        }),
      ]),
    });

    render(
      <QueryClientProvider client={createQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    );
    act(() => authClient.$store.notify("$sessionSignal"));

    await screen.findByText(ACME.name);
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    await vi.waitUntil(() => createAsked);

    session = null;
    act(() => authClient.$store.notify("$sessionSignal"));
    await screen.findByText("Sign in page");

    session = GRACE_SESSION;
    act(() => authClient.$store.notify("$sessionSignal"));
    await vi.waitUntil(
      () =>
        authClient.$store.atoms.session?.get().data?.user.id ===
        GRACE_SESSION.user.id
    );
    await act(async () => {
      await router.navigate({ to: "/" });
    });
    await screen.findByText(BOLT.name);

    answerCreate = true;
    await vi.waitUntil(() => createSettled);

    expect(shown).not.toContain(LATE.name);
    expect(
      screen.getByRole("list", { name: "Organizations" }).textContent
    ).toBe(BOLT.name);
  });

  it("clears cached queries when the session switches directly to another account without signing out", async () => {
    let session: typeof ADA_SESSION | typeof GRACE_SESSION = ADA_SESSION;

    server.use(
      ...emptyOrgEndpoints,
      http.get("*/api/auth/get-session", () => HttpResponse.json(session)),
      http.get("*/api/organizations", () =>
        HttpResponse.json(session === ADA_SESSION ? [ACME] : [BOLT])
      )
    );

    const queryClient = createQueryClient();

    renderAppAt("/", queryClient);

    await expect(
      screen.findByText(`Signed in as Ada in ${ACME.name}`)
    ).resolves.toBeDefined();

    queryClient.setQueryData(["account", "sessions"], [{ id: "s1" }]);
    queryClient.setQueryData(["instance", "settings"], { signUp: "open" });

    session = GRACE_SESSION;
    act(() => authClient.$store.notify("$sessionSignal"));

    await expect(
      screen.findByText(`Signed in as Grace in ${BOLT.name}`)
    ).resolves.toBeDefined();

    expect(queryClient.getQueryData(["account", "sessions"])).toBeUndefined();
    expect(queryClient.getQueryData(["instance", "settings"])).toBeUndefined();
    expect(
      queryClient.getQueryData(["organizations", ADA_SESSION.user.id])
    ).toBeUndefined();
  });

  it("discards a boot organizations response when a cross-tab storage event triggers a replacement session check for another account", async () => {
    let sessionCalls = 0;
    let orgsCalls = 0;
    let resolveSecondSession = false;

    server.use(
      ...emptyOrgEndpoints,
      http.get("*/api/auth/get-session", async () => {
        sessionCalls += 1;

        if (sessionCalls === 1) {
          await vi.waitUntil(() => false, { timeout: 5000 }).catch(() => {});

          return HttpResponse.json(ADA_SESSION);
        }

        await vi.waitUntil(() => resolveSecondSession, { timeout: 5000 });

        return HttpResponse.json(GRACE_SESSION);
      }),
      http.get("*/api/organizations", () => {
        orgsCalls += 1;

        return HttpResponse.json(orgsCalls === 1 ? [ACME] : [BOLT]);
      })
    );

    renderAppAt("/");
    await vi.waitUntil(() => sessionCalls >= 1 && orgsCalls >= 1, {
      timeout: 2000,
    });

    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "better-auth.message",
          newValue: JSON.stringify({
            clientId: "other-tab",
            data: { trigger: "signout" },
            event: "session",
            timestamp: Math.floor(Date.now() / 1000),
          }),
        })
      );
    });

    await vi.waitUntil(() => sessionCalls >= 2, { timeout: 2000 });
    resolveSecondSession = true;

    await expect(
      screen.findByText(`Signed in as Grace in ${BOLT.name}`)
    ).resolves.toBeDefined();
    expect(screen.queryByText(ACME.name)).toBeNull();
    expect(orgsCalls).toBe(2);
  });

  it("discards a boot organizations response when window focus or reconnect triggers a replacement session check for another account", async () => {
    let sessionCalls = 0;
    let orgsCalls = 0;
    let resolveSecondSession = false;

    server.use(
      ...emptyOrgEndpoints,
      http.get("*/api/auth/get-session", async () => {
        sessionCalls += 1;

        if (sessionCalls === 1) {
          await vi.waitUntil(() => false, { timeout: 5000 }).catch(() => {});

          return HttpResponse.json(ADA_SESSION);
        }

        await vi.waitUntil(() => resolveSecondSession, { timeout: 5000 });

        return HttpResponse.json(GRACE_SESSION);
      }),
      http.get("*/api/organizations", () => {
        orgsCalls += 1;

        return HttpResponse.json(orgsCalls === 1 ? [ACME] : [BOLT]);
      })
    );

    renderAppAt("/");
    await vi.waitUntil(() => sessionCalls >= 1 && orgsCalls >= 1, {
      timeout: 2000,
    });

    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    await vi.waitUntil(() => sessionCalls >= 2, { timeout: 2000 });
    resolveSecondSession = true;

    await expect(
      screen.findByText(`Signed in as Grace in ${BOLT.name}`)
    ).resolves.toBeDefined();
    expect(screen.queryByText(ACME.name)).toBeNull();
    expect(orgsCalls).toBe(2);
  });

  it("clears unkeyed caches when SignedInApp unmounts, another tab switches accounts, and SignedInApp remounts with the same QueryClient", async () => {
    let session: typeof ADA_SESSION | typeof GRACE_SESSION = ADA_SESSION;

    const observedSessionsByUser: {
      readonly sessions: readonly { readonly id: string }[] | undefined;
      readonly userId: string;
    }[] = [];

    server.use(
      ...emptyOrgEndpoints,
      http.get("*/api/auth/get-session", () => HttpResponse.json(session)),
      http.get("*/api/organizations", () =>
        HttpResponse.json(session === ADA_SESSION ? [ACME] : [BOLT])
      )
    );

    const UnkeyedCacheReader = () => {
      const account = useAccount();
      const { active } = useOrganizations();

      const sessionsQuery = useQuery<readonly { readonly id: string }[]>({
        enabled: false,
        queryFn: () => Promise.resolve([]),
        queryKey: ["account", "sessions"],
      });

      observedSessionsByUser.push({
        sessions: sessionsQuery.data,
        userId: account.id,
      });

      return (
        <p>
          Signed in as {account.name} in {active?.name ?? "no organization"}
        </p>
      );
    };

    const queryClient = createQueryClient();
    const root = createRootRoute({ component: Outlet });

    const router = createRouter({
      history: createMemoryHistory({ initialEntries: ["/"] }),
      routeTree: root.addChildren([
        createRoute({
          component: () => (
            <SignedInApp>
              <UnkeyedCacheReader />
            </SignedInApp>
          ),
          getParentRoute: () => root,
          path: "/",
        }),
        createRoute({
          component: () => <p>Accept invitation page</p>,
          getParentRoute: () => root,
          path: "/invitations/accept",
        }),
      ]),
    });

    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    );
    act(() => authClient.$store.notify("$sessionSignal"));

    await expect(
      screen.findByText(`Signed in as Ada in ${ACME.name}`)
    ).resolves.toBeDefined();

    queryClient.setQueryData(["account", "sessions"], [{ id: "ada-session" }]);
    queryClient.setQueryData(["instance", "settings"], { signUp: "open" });
    queryClient.setQueryData(["instance", "organizations"], [ACME]);

    await act(async () => {
      await router.navigate({ to: "/invitations/accept" });
    });

    await expect(
      screen.findByText("Accept invitation page")
    ).resolves.toBeDefined();

    session = GRACE_SESSION;
    const sessionAtom = authClient.$store.atoms.session;

    if (!sessionAtom) {
      throw new Error("Expected Better Auth session atom to exist");
    }

    act(() => {
      sessionAtom.set({
        ...sessionAtom.get(),
        data: GRACE_SESSION,
        error: null,
        isPending: false,
        isRefetching: false,
      });
    });

    await act(async () => {
      await router.navigate({ to: "/" });
    });

    await expect(
      screen.findByText(`Signed in as Grace in ${BOLT.name}`)
    ).resolves.toBeDefined();

    expect([
      queryClient.getQueryData(["account", "sessions"]),
      queryClient.getQueryData(["instance", "settings"]),
      queryClient.getQueryData(["instance", "organizations"]),
      queryClient.getQueryData(["organizations", ADA_SESSION.user.id]),
    ]).toStrictEqual([undefined, undefined, undefined, undefined]);

    const graceObservations = observedSessionsByUser.filter(
      (entry) => entry.userId === GRACE_SESSION.user.id
    );

    expect(
      graceObservations.length > 0 &&
        graceObservations.every(
          (observation) => observation.sessions === undefined
        )
    ).toBeTruthy();
  });

  it("redirects once from a router-subscribed signed-out page when the target route loads asynchronously", async () => {
    server.use(
      http.get("*/api/auth/get-session", () => HttpResponse.json(ADA_SESSION))
    );

    const root = createRootRoute({ component: Outlet });

    const router = createRouter({
      history: createMemoryHistory({ initialEntries: ["/sign-in"] }),
      routeTree: root.addChildren([
        createRoute({
          beforeLoad: async () => {
            await delay(20);
          },
          component: () => <p>Home ready</p>,
          getParentRoute: () => root,
          path: "/",
        }),
        createRoute({
          component: SignInWithLocation,
          getParentRoute: () => root,
          path: "/sign-in",
        }),
      ]),
    });

    const navigateSpy = vi.spyOn(router, "navigate");

    render(<RouterProvider router={router} />);

    await expect(screen.findByText("Home ready")).resolves.toBeDefined();
    expect(navigateSpy).toHaveBeenCalledOnce();
  });

  it("clears remembered organization on sign-out so the next user sees no fallback toast", async () => {
    let session: typeof ADA_SESSION | typeof GRACE_SESSION | null = ADA_SESSION;

    localStorage.setItem("mailquilt.organization", ACME.id);
    sessionStorage.setItem("mailquilt.organization", ACME.id);

    server.use(
      ...emptyOrgEndpoints,
      http.get("*/api/auth/get-session", () => HttpResponse.json(session)),
      http.get("*/api/organizations", () =>
        HttpResponse.json(session === ADA_SESSION ? [ACME] : [BOLT])
      )
    );

    renderAppAt("/");

    await expect(
      screen.findByText(`Signed in as Ada in ${ACME.name}`)
    ).resolves.toBeDefined();

    session = null;
    act(() => authClient.$store.notify("$sessionSignal"));

    await expect(screen.findByText("Sign in page")).resolves.toBeDefined();
    expect({
      local: localStorage.getItem("mailquilt.organization"),
      session: sessionStorage.getItem("mailquilt.organization"),
    }).toStrictEqual({ local: null, session: null });

    session = GRACE_SESSION;
    cleanup();
    resetSessionAtom();
    renderAppAt("/");

    await expect(
      screen.findByText(`Signed in as Grace in ${BOLT.name}`)
    ).resolves.toBeDefined();
    expect(screen.queryByText(/is no longer available\./u)).toBeNull();
  });

  it("preserves ?next= across StrictMode double renders without mutating sessionStorage during render", async () => {
    saveSignInReturnPath("/settings?tab=api-keys");

    server.use(
      ...emptyOrgEndpoints,
      http.get("*/api/auth/get-session", () => HttpResponse.json(null)),
      http.get("*/api/organizations", () => HttpResponse.json([]))
    );

    const root = createRootRoute({ component: Outlet });

    const router = createRouter({
      history: createMemoryHistory({ initialEntries: ["/settings"] }),
      routeTree: root.addChildren([
        createRoute({
          component: () => (
            <SignedInApp>
              <div>Signed in page</div>
            </SignedInApp>
          ),
          getParentRoute: () => root,
          path: "/settings",
        }),
        createRoute({
          component: SignInWithLocation,
          getParentRoute: () => root,
          path: "/sign-in",
        }),
      ]),
    });

    render(
      <StrictMode>
        <QueryClientProvider client={createQueryClient()}>
          <LinkProvider component={RouterLink}>
            <Toasty>
              <RouterProvider router={router} />
            </Toasty>
          </LinkProvider>
        </QueryClientProvider>
      </StrictMode>
    );

    await expect(
      screen.findByText("Sign in at /sign-in")
    ).resolves.toBeDefined();
    expect(router.state.location.href).toBe(
      "/sign-in?next=%2Fsettings%3Ftab%3Dapi-keys"
    );
    expect(peekSignInReturnPath()).toBeNull();
  });

  it("clears remembered organization and sign-in return path on a direct cross-tab user switch", async () => {
    let session: typeof ADA_SESSION | typeof GRACE_SESSION = ADA_SESSION;

    localStorage.setItem(
      "mailquilt.organization",
      JSON.stringify({ organizationId: ACME.id, userId: ADA_SESSION.user.id })
    );
    sessionStorage.setItem(
      "mailquilt.organization",
      JSON.stringify({ organizationId: ACME.id, userId: ADA_SESSION.user.id })
    );
    sessionStorage.setItem(
      "mailquilt.signInReturnPath",
      "/settings?tab=billing"
    );

    server.use(
      ...emptyOrgEndpoints,
      http.get("*/api/auth/get-session", () => HttpResponse.json(session)),
      http.get("*/api/organizations", () =>
        HttpResponse.json(session === ADA_SESSION ? [ACME] : [BOLT])
      )
    );

    renderAppAt("/");

    await expect(
      screen.findByText(`Signed in as Ada in ${ACME.name}`)
    ).resolves.toBeDefined();

    session = GRACE_SESSION;
    act(() => authClient.$store.notify("$sessionSignal"));

    await expect(
      screen.findByText(`Signed in as Grace in ${BOLT.name}`)
    ).resolves.toBeDefined();

    expect({
      localOrg: localStorage.getItem("mailquilt.organization"),
      returnPath: peekSignInReturnPath(),
    }).toStrictEqual({
      localOrg: null,
      returnPath: null,
    });
  });
});
