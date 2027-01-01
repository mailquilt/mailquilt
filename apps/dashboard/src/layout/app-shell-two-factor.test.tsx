import {
  OrganizationIdSchema,
  OrganizationTwoFactorRequired,
} from "@repo/domain";
import { useQuery } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";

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

    await screen.findByRole("heading", {
      name: "Two-factor authentication required",
    });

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

    await screen.findByRole("heading", {
      name: "Two-factor authentication required",
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Switch organization" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: ACME.name }));

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/campaigns");
    });

    await screen.findByText("Workspace ready");
  });
});
