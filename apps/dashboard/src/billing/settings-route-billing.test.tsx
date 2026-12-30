import { LinkProvider, Toasty } from "@cloudflare/kumo";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RouterLink } from "../layout/router-link.tsx";
import { AccountContext } from "../layout/session-gates.tsx";
import {
  BOLT,
  TestOrganizationsProvider,
} from "../organizations/test-organizations.tsx";
import { Route as BillingRoute } from "../routes/_app/billing.tsx";
import { Route as SettingsRoute } from "../routes/_app/settings/index.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import {
  BILLING_URL,
  billingInstanceStatus,
  billingPayload,
  TEST_BILLING_USER,
} from "./test-billing.ts";

const BILLING_RESPONSE = billingPayload();

const renderBillingRoutes = (initialEntry: string) => {
  const root = createRootRoute({
    component: () => (
      <AccountContext value={TEST_BILLING_USER}>
        <TestOrganizationsProvider>
          <Outlet />
        </TestOrganizationsProvider>
      </AccountContext>
    ),
  });

  const settingsComponent = SettingsRoute.options.component;
  const billingComponent = BillingRoute.options.component;

  if (!settingsComponent || !billingComponent) {
    throw new Error("Expected Settings and Billing route components");
  }

  const settingsRoute = createRoute({
    beforeLoad: ({ search }) =>
      SettingsRoute.options.beforeLoad?.(
        // SAFETY: test router mounts SettingsRoute's real beforeLoad without the _app auth shell; beforeLoad only reads search.
        { search } as never
      ),
    component: settingsComponent,
    getParentRoute: () => root,
    path: "/settings",
    validateSearch: SettingsRoute.options.validateSearch,
  });

  const billingRoute = createRoute({
    beforeLoad: ({ search }) =>
      BillingRoute.options.beforeLoad?.(
        // SAFETY: test router mounts BillingRoute's real beforeLoad without the _app auth shell; beforeLoad only reads search.
        { search } as never
      ),
    component: billingComponent,
    getParentRoute: () => root,
    path: "/billing",
    validateSearch: BillingRoute.options.validateSearch,
  });

  const router = createRouter({
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
    routeTree: root.addChildren([settingsRoute, billingRoute]),
  });

  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <LinkProvider component={RouterLink}>
        <Toasty>
          <RouterProvider router={router} />
        </Toasty>
      </LinkProvider>
    </QueryClientProvider>
  );

  return router;
};

describe("/billing route and legacy /settings?tab=billing redirect", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("redirects /billing to /settings on self-hosted installs", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get("*/api/instance", () =>
        HttpResponse.json(billingInstanceStatus(false))
      )
    );

    const router = renderBillingRoutes("/billing");

    await expect(
      screen.findByRole("region", { name: "Postal address" })
    ).resolves.toBeDefined();
    expect(screen.queryByRole("tab", { name: "Billing" })).toBeNull();

    await vi.waitFor(() => {
      expect(router.state.location.pathname).toBe("/settings");
      expect(router.state.location.searchStr).toBe("");
    });
  });

  it("renders Organizations health and Plan & billing tabs for Billing Account owners, and omits tabs for non-owners", async () => {
    const healthResponse = {
      billingAccountId: "bac_01jq8m4k9v2x7m3n5p8q1r2s3t",
      combinedAllowance: 1_000_000,
      combinedSentCount: 12_500,
      organizations: [
        {
          bounced30d: 40,
          complained30d: 2,
          dns: {
            dmarcFailingDomains: 0,
            failingDomains: 0,
            primaryIssueDomain: null,
            primaryIssueKind: null,
            status: "passing",
            totalDomains: 1,
            warningDomains: 0,
          },
          hardBounced30d: 15,
          ispAnomalies: [],
          monthlyHardSendQuota: 50_000,
          monthlySentCount: 12_500,
          monthlySoftSendQuota: 40_000,
          organizationId: BOLT.id,
          organizationName: BOLT.name,
          orgSoftQuotaAlertSentAt: null,
          pausedCampaigns: [],
          provider: {
            primaryProvider: "ses",
            sesEnforcementStatus: "HEALTHY",
            sesTenantStatus: "ENABLED",
          },
          role: "owner",
          sent30d: 12_500,
          suspended: false,
        },
      ],
      periodEnd: "2027-01-01T00:00:00.000Z",
      periodStart: "2026-12-01T00:00:00.000Z",
      plan: "pro",
      status: "active",
    };

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get("*/api/instance", () =>
        HttpResponse.json(billingInstanceStatus(true))
      ),
      http.get(BILLING_URL, () => HttpResponse.json(BILLING_RESPONSE)),
      http.get(`${BILLING_URL}/organizations-health`, () =>
        HttpResponse.json(healthResponse)
      )
    );

    renderBillingRoutes("/billing");

    await expect(
      screen.findByRole("tab", { name: "Organizations health" })
    ).resolves.toBeDefined();
    expect(screen.getByRole("tab", { name: "Plan & billing" })).toBeDefined();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain(
      "Billing"
    );

    fireEvent.click(screen.getByRole("tab", { name: "Plan & billing" }));

    await expect(
      screen.findByRole("region", { name: "Plan" })
    ).resolves.toBeDefined();
    expect(screen.getByText("$49/month")).toBeDefined();
  });

  it("omits Organizations health tabs for non-Billing-Account-owner callers", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get("*/api/instance", () =>
        HttpResponse.json(billingInstanceStatus(true))
      ),
      http.get(BILLING_URL, () =>
        HttpResponse.json(billingPayload({ isBillingAccountOwner: false }))
      )
    );

    renderBillingRoutes("/billing");

    await expect(
      screen.findByRole("region", { name: "Plan" })
    ).resolves.toBeDefined();
    expect(screen.queryByRole("tablist")).toBeNull();
  });

  it("renders Plan & billing without calling organizations-health when a Billing Account owner is an admin in the active org", async () => {
    let healthRequests = 0;

    server.use(
      http.get("*/api/organizations", () =>
        HttpResponse.json([{ ...BOLT, role: "admin" }])
      ),
      http.get("*/api/instance", () =>
        HttpResponse.json(billingInstanceStatus(true))
      ),
      http.get(BILLING_URL, () =>
        HttpResponse.json(billingPayload({ isBillingAccountOwner: true }))
      ),
      http.get(`${BILLING_URL}/organizations-health`, () => {
        healthRequests += 1;

        return HttpResponse.json(
          { error: "InsufficientRole" },
          { status: 403 }
        );
      })
    );

    renderBillingRoutes("/billing");

    await expect(
      screen.findByRole("region", { name: "Plan" })
    ).resolves.toBeDefined();
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(healthRequests).toBe(0);
  });

  it("redirects legacy /settings?tab=billing&checkout=success to /billing, confirms checkout, and cleans ?checkout=success", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let calls = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get("*/api/instance", () =>
        HttpResponse.json(billingInstanceStatus(true))
      ),
      http.get(BILLING_URL, () => {
        calls += 1;

        if (calls === 1) {
          return HttpResponse.json(
            billingPayload({
              status: "trialing",
              trialEndsAt: "2026-12-29T00:00:00.000Z",
            })
          );
        }

        return HttpResponse.json(BILLING_RESPONSE);
      })
    );

    const router = renderBillingRoutes(
      "/settings?tab=billing&checkout=success"
    );

    await expect(
      screen.findByRole("region", { name: "Plan" })
    ).resolves.toBeDefined();
    expect(
      screen.getByText("Confirming your checkout with Creem…")
    ).toBeDefined();

    await vi.waitFor(() => {
      expect(router.state.location.pathname).toBe("/billing");
      expect(router.state.location.searchStr).toBe("");
    });

    act(() => {
      vi.advanceTimersByTime(2000);
    });

    await expect(screen.findByText("Plan updated")).resolves.toBeDefined();

    await vi.waitFor(() => {
      expect(
        screen.queryByText("Confirming your checkout with Creem…")
      ).toBeNull();
    });
    expect(screen.getByText("$49/month")).toBeDefined();
  });

  it("shows LoadFailed instead of redirecting when /api/instance fails transiently on /billing", async () => {
    let failing = true;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get("*/api/instance", () => {
        if (failing) {
          return HttpResponse.error();
        }

        return HttpResponse.json(billingInstanceStatus(true));
      }),
      http.get(BILLING_URL, () =>
        HttpResponse.json(billingPayload({ isBillingAccountOwner: false }))
      )
    );

    const router = renderBillingRoutes("/billing");

    const retryButton = await screen.findByRole("button", {
      name: "Try again",
    });

    expect(router.state.location.pathname).toBe("/billing");

    failing = false;
    fireEvent.click(retryButton);

    await expect(
      screen.findByRole("region", { name: "Plan" })
    ).resolves.toBeDefined();
  });
});
