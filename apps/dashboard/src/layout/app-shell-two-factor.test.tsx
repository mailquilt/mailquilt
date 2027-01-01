import {
  OrganizationIdSchema,
  OrganizationTwoFactorRequired,
} from "@repo/domain";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { authClient } from "../auth/auth-client.ts";
import {
  ACME,
  BOLT,
  organizationsHandler,
  renderInAppRouter,
} from "../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import { AppShell } from "./app-shell.tsx";
import {
  ADA_SESSION,
  EMPTY_SIDEBAR_COUNTS,
  instanceStatusHandler,
} from "./app.fixture.ts";
import { SignedInApp } from "./signed-in-app.tsx";

const ORGANIZATION = "*/api/organizations/:organizationId";

const makeSession = (twoFactorEnabled: boolean) => ({
  ...ADA_SESSION,
  user: {
    ...ADA_SESSION.user,
    twoFactorEnabled,
  },
});

const FailingTenantProbe = ({
  errorOrgId,
  probeKey,
}: {
  readonly errorOrgId: string;
  readonly probeKey: string;
}) => {
  useQuery({
    queryFn: () => {
      throw new OrganizationTwoFactorRequired({
        detail: "Two-factor authentication is required.",
        organizationId: OrganizationIdSchema.make(errorOrgId),
        organizationName: BOLT.name,
      });
    },
    queryKey: ["two-factor-probe", probeKey],
    retry: false,
  });

  return <p>Active org workspace</p>;
};

const FailingMutationProbe = ({
  errorOrgId,
}: {
  readonly errorOrgId: string;
}) => {
  const mutate = useMutation({
    mutationFn: () =>
      Promise.reject(
        new OrganizationTwoFactorRequired({
          detail: "Two-factor authentication is required.",
          organizationId: OrganizationIdSchema.make(errorOrgId),
          organizationName: ACME.name,
        })
      ),
  });

  return (
    <button
      onClick={() => {
        mutate.mutate();
      }}
      type="button"
    >
      Trigger write
    </button>
  );
};

const setupShellHandlers = (
  organizations: readonly object[],
  sessionResponder: () => Response
) => {
  server.use(
    http.get("*/api/auth/get-session", sessionResponder),
    instanceStatusHandler(),
    http.get("*/api/invitations/pending", () => HttpResponse.json([])),
    organizationsHandler(organizations),
    http.get(`${ORGANIZATION}/sidebar-counts`, () =>
      HttpResponse.json(EMPTY_SIDEBAR_COUNTS)
    )
  );
};

describe("AppShell two-factor gate", () => {
  afterEach(() => {
    vi.useRealTimers();
    cleanup();
    localStorage.clear();
  });

  it("ignores an OrganizationTwoFactorRequired error belonging to a different organization", async () => {
    setupShellHandlers([ACME, BOLT], () =>
      HttpResponse.json(makeSession(false))
    );

    renderInAppRouter(
      <SignedInApp>
        <AppShell>
          <FailingTenantProbe errorOrgId={BOLT.id} probeKey="cross-org" />
        </AppShell>
      </SignedInApp>,
      {
        initialEntries: ["/"],
        queryClient: createTestQueryClient({ retry: false }),
      }
    );

    act(() => authClient.$store.notify("$sessionSignal"));

    await screen.findByText("Active org workspace");
    expect(
      screen.queryByRole("heading", {
        name: "Two-factor authentication required",
      })
    ).toBeNull();
  });

  it("opens the gate on a 403 even when cached session says 2FA is enabled, refreshes session, and clears once fresh session confirms 2FA", async () => {
    let sessionFetches = 0;

    setupShellHandlers([{ ...ACME, requireTwoFactor: true }], () => {
      sessionFetches += 1;

      return HttpResponse.json(makeSession(true));
    });

    const queryClient = createTestQueryClient({ retry: false });

    renderInAppRouter(
      <SignedInApp>
        <AppShell>
          <p>Protected workspace</p>
        </AppShell>
      </SignedInApp>,
      {
        initialEntries: ["/"],
        queryClient,
      }
    );

    act(() => authClient.$store.notify("$sessionSignal"));
    await screen.findByText("Protected workspace");

    const baselineFetches = sessionFetches;

    await act(async () => {
      await expect(
        queryClient.fetchQuery({
          queryFn: () => {
            throw new OrganizationTwoFactorRequired({
              detail: "Two-factor authentication is required.",
              organizationId: OrganizationIdSchema.make(ACME.id),
              organizationName: ACME.name,
            });
          },
          queryKey: ["stale-session-403"],
          retry: false,
        })
      ).rejects.toBeInstanceOf(OrganizationTwoFactorRequired);
    });

    await waitFor(() => {
      expect(sessionFetches).toBeGreaterThan(baselineFetches);
    });

    await screen.findByText("Protected workspace");
  });

  it("keeps the gate open when a stale-session 403 triggers refresh and the server confirms 2FA is disabled", async () => {
    let twoFactorEnabled = true;
    let sessionFetches = 0;

    setupShellHandlers([{ ...ACME, requireTwoFactor: false }], () => {
      sessionFetches += 1;

      return HttpResponse.json(makeSession(twoFactorEnabled));
    });

    const queryClient = createTestQueryClient({ retry: false });

    renderInAppRouter(
      <SignedInApp>
        <AppShell>
          <p>Protected workspace</p>
        </AppShell>
      </SignedInApp>,
      {
        initialEntries: ["/"],
        queryClient,
      }
    );

    act(() => authClient.$store.notify("$sessionSignal"));
    await screen.findByText("Protected workspace");

    const baselineFetches = sessionFetches;
    twoFactorEnabled = false;

    await act(async () => {
      await expect(
        queryClient.fetchQuery({
          queryFn: () => {
            throw new OrganizationTwoFactorRequired({
              detail: "Two-factor authentication is required.",
              organizationId: OrganizationIdSchema.make(ACME.id),
              organizationName: ACME.name,
            });
          },
          queryKey: ["disabled-in-other-tab"],
          retry: false,
        })
      ).rejects.toBeInstanceOf(OrganizationTwoFactorRequired);
    });

    const gateHeading = await screen.findByRole("heading", {
      name: "Two-factor authentication required",
    });

    expect(gateHeading).toBeDefined();

    await waitFor(() => {
      expect(sessionFetches).toBeGreaterThan(baselineFetches);
    });
  });

  it("redirects deep entity URLs to their parent list route when switching organizations from the gate", async () => {
    setupShellHandlers(
      [
        { ...BOLT, requireTwoFactor: true },
        { ...ACME, requireTwoFactor: false },
      ],
      () => HttpResponse.json(makeSession(false))
    );

    const router = renderInAppRouter(
      <SignedInApp>
        <AppShell>
          <p>Workspace ready</p>
        </AppShell>
      </SignedInApp>,
      {
        initialEntries: ["/campaigns/cmp_123"],
        queryClient: createTestQueryClient({ retry: false }),
      }
    );

    act(() => authClient.$store.notify("$sessionSignal"));

    const gateHeading = await screen.findByRole("heading", {
      name: "Two-factor authentication required",
    });

    expect(gateHeading).toBeDefined();

    fireEvent.click(
      screen.getByRole("button", { name: "Switch organization" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: ACME.name }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/campaigns");
    });

    await screen.findByText("Workspace ready");
  });

  it("opens the gate when a mutation returns 403 OrganizationTwoFactorRequired and keeps the org blocked after switching away and back", async () => {
    let orgEnforced = false;

    setupShellHandlers([ACME, BOLT], () =>
      HttpResponse.json(makeSession(false))
    );
    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([
          { ...ACME, requireTwoFactor: orgEnforced },
          { ...BOLT, requireTwoFactor: false },
        ])
      )
    );

    const queryClient = createTestQueryClient({ retry: false });

    renderInAppRouter(
      <SignedInApp>
        <AppShell>
          <FailingMutationProbe errorOrgId={ACME.id} />
        </AppShell>
      </SignedInApp>,
      {
        initialEntries: ["/"],
        queryClient,
      }
    );

    act(() => authClient.$store.notify("$sessionSignal"));

    const triggerButton = await screen.findByRole("button", {
      name: "Trigger write",
    });

    orgEnforced = true;
    fireEvent.click(triggerButton);

    const gateHeading = await screen.findByRole("heading", {
      name: "Two-factor authentication required",
    });

    expect(gateHeading).toBeDefined();

    fireEvent.click(
      screen.getByRole("button", { name: "Switch organization" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: BOLT.name }));

    await screen.findByRole("button", { name: "Trigger write" });

    const switcher = screen.getByRole("button", {
      name: new RegExp(`Organization: ${BOLT.name}`, "u"),
    });

    fireEvent.click(switcher);
    fireEvent.click(
      await screen.findByRole("menuitemradio", {
        name: new RegExp(ACME.name, "u"),
      })
    );

    const reopenedGateHeading = await screen.findByRole("heading", {
      name: "Two-factor authentication required",
    });

    expect(reopenedGateHeading).toBeDefined();
  });

  it("skips blocked sidebar tenant queries on /account and refetches failed OrganizationTwoFactorRequired queries once 2FA is enabled", async () => {
    let twoFactorEnabled = false;
    let sidebarCountFetches = 0;
    let billingFetches = 0;

    server.use(
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json(makeSession(twoFactorEnabled))
      ),
      instanceStatusHandler({ hosted: true }),
      http.get("*/api/invitations/pending", () => HttpResponse.json([])),
      organizationsHandler([{ ...ACME, requireTwoFactor: true }]),
      http.get(`${ORGANIZATION}/sidebar-counts`, () => {
        sidebarCountFetches += 1;

        if (!twoFactorEnabled) {
          return HttpResponse.json(
            {
              _tag: "OrganizationTwoFactorRequired",
              detail: "Two-factor authentication is required.",
              organizationId: ACME.id,
              organizationName: ACME.name,
            },
            { status: 403 }
          );
        }

        return HttpResponse.json({
          ...EMPTY_SIDEBAR_COUNTS,
          contacts: 14,
        });
      }),
      http.get(`${ORGANIZATION}/billing`, () => {
        billingFetches += 1;

        return HttpResponse.json(
          {
            _tag: "OrganizationTwoFactorRequired",
            detail: "Two-factor authentication is required.",
            organizationId: ACME.id,
            organizationName: ACME.name,
          },
          { status: 403 }
        );
      })
    );

    const queryClient = createTestQueryClient({ retry: false });

    const RetriableProbe = () => {
      const probe = useQuery({
        queryFn: () => {
          if (!twoFactorEnabled) {
            throw new OrganizationTwoFactorRequired({
              detail: "Two-factor authentication is required.",
              organizationId: OrganizationIdSchema.make(ACME.id),
              organizationName: ACME.name,
            });
          }

          return "unlocked";
        },
        queryKey: ["probe-after-2fa"],
        retry: false,
      });

      return <p>{probe.data ?? "account-enrollment-view"}</p>;
    };

    renderInAppRouter(
      <SignedInApp>
        <AppShell>
          <RetriableProbe />
        </AppShell>
      </SignedInApp>,
      {
        initialEntries: ["/account"],
        queryClient,
      }
    );

    act(() => authClient.$store.notify("$sessionSignal"));

    await screen.findByText("account-enrollment-view");
    expect(sidebarCountFetches).toBe(0);
    expect(billingFetches).toBe(0);

    twoFactorEnabled = true;
    act(() => authClient.$store.notify("$sessionSignal"));

    await screen.findByText("unlocked");
    await waitFor(() => {
      expect(sidebarCountFetches).toBeGreaterThan(0);
    });
  });

  it("skips CommandPalette live tenant search queries while unenrolled on /account with a 2FA-enforced active organization", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });

    let sessionFetches = 0;
    let campaignSearches = 0;
    let contactSearches = 0;
    let templateSearches = 0;
    let listSearches = 0;

    server.use(
      http.get("*/api/auth/get-session", () => {
        sessionFetches += 1;

        return HttpResponse.json(makeSession(false));
      }),
      instanceStatusHandler(),
      http.get("*/api/invitations/pending", () => HttpResponse.json([])),
      organizationsHandler([{ ...ACME, requireTwoFactor: true }]),
      http.get(`${ORGANIZATION}/campaigns`, () => {
        campaignSearches += 1;

        return HttpResponse.json(
          {
            _tag: "OrganizationTwoFactorRequired",
            detail: "Two-factor authentication is required.",
            organizationId: ACME.id,
            organizationName: ACME.name,
          },
          { status: 403 }
        );
      }),
      http.get(`${ORGANIZATION}/contacts`, () => {
        contactSearches += 1;

        return HttpResponse.json(
          {
            _tag: "OrganizationTwoFactorRequired",
            detail: "Two-factor authentication is required.",
            organizationId: ACME.id,
            organizationName: ACME.name,
          },
          { status: 403 }
        );
      }),
      http.get(`${ORGANIZATION}/templates`, () => {
        templateSearches += 1;

        return HttpResponse.json(
          {
            _tag: "OrganizationTwoFactorRequired",
            detail: "Two-factor authentication is required.",
            organizationId: ACME.id,
            organizationName: ACME.name,
          },
          { status: 403 }
        );
      }),
      http.get(`${ORGANIZATION}/lists`, () => {
        listSearches += 1;

        return HttpResponse.json(
          {
            _tag: "OrganizationTwoFactorRequired",
            detail: "Two-factor authentication is required.",
            organizationId: ACME.id,
            organizationName: ACME.name,
          },
          { status: 403 }
        );
      })
    );

    renderInAppRouter(
      <SignedInApp>
        <AppShell>
          <p>Account two-factor setup</p>
        </AppShell>
      </SignedInApp>,
      {
        initialEntries: ["/account"],
        queryClient: createTestQueryClient({ retry: false }),
      }
    );

    act(() => authClient.$store.notify("$sessionSignal"));

    await screen.findByText("Account two-factor setup");
    const sessionFetchesBeforeSearch = sessionFetches;

    fireEvent.keyDown(window, { key: "k", metaKey: true });

    const combobox = await screen.findByRole("combobox", {
      name: "Search commands and workspace",
    });

    fireEvent.change(combobox, { target: { value: "spring" } });

    act(() => {
      vi.advanceTimersByTime(250);
    });

    await screen.findByText(/No matches for “spring”/u);

    expect({
      campaignSearches,
      contactSearches,
      listSearches,
      sessionFetchesAfterSearch: sessionFetches - sessionFetchesBeforeSearch,
      templateSearches,
    }).toStrictEqual({
      campaignSearches: 0,
      contactSearches: 0,
      listSearches: 0,
      sessionFetchesAfterSearch: 0,
      templateSearches: 0,
    });
  });
});
