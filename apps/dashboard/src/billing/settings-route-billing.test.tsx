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

const TEST_ACCOUNT = {
  email: "ada@example.com",
  id: "usr_01jq8m4k9v2x7m3n5p8q1r2s3t",
  instanceAdmin: false,
  name: "Ada",
} as const;

const instanceStatus = (hosted: boolean) => ({
  hosted,
  imageUploadsEnabled: false,
  magicLinkEnabled: hosted,
  setUp: true,
  signUp: hosted ? "open" : "invite-only",
  socialProviders: { github: false, google: false },
  publicPagesOrigin: null,
  telemetryEnvDisabled: false,
  trackingCnameTarget: null,
  turnstileSiteKey: null,
});

const BILLING_RESPONSE = {
  billingAccount: {
    betaMonthlyLimit: null,
    billingInterval: "monthly",
    createdAt: "2026-12-01T00:00:00.000Z",
    deleteAfter: null,
    extraOrganizations: 0,
    extraVolumeBlocks: 0,
    firstSendAt: null,
    graceEndsAt: null,
    hasProviderCustomer: true,
    hasProviderSubscription: true,
    highVolumeVerificationRequestedAt: null,
    highVolumeVerifiedAt: null,
    id: "bac_01jq8m4k9v2x7m3n5p8q1r2s3t",
    isBillingAccountOwner: true,
    monthlySendLimit: 1_000_000,
    organizationCount: 1,
    organizationLimit: 1,
    organizationReadOnly: false,
    ownerUserId: "usr_01jq8m4k9v2x7m3n5p8q1r2s3t",
    perOrganizationMonthlySendLimit: null,
    plan: "pro",
    provider: "creem",
    readOnlySince: null,
    status: "active",
    trialEndsAt: null,
    trialExtendedAt: null,
    updatedAt: "2026-12-15T00:00:00.000Z",
  },
  billingConfigured: true,
  hosted: true,
  usage: null,
} as const;

const renderBillingRoutes = (initialEntry: string) => {
  const root = createRootRoute({
    component: () => (
      <AccountContext value={TEST_ACCOUNT}>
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
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(false)))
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

  it("renders the top-level /billing page on hosted installs without Settings tabs", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get(`*/api/organizations/${BOLT.id}/billing`, () =>
        HttpResponse.json(BILLING_RESPONSE)
      )
    );

    renderBillingRoutes("/billing");

    await expect(
      screen.findByRole("region", { name: "Plan" })
    ).resolves.toBeDefined();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Billing"
    );
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.getByText("$39/month")).toBeDefined();
  });

  it("redirects legacy /settings?tab=billing to /billing", async () => {
    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get(`*/api/organizations/${BOLT.id}/billing`, () =>
        HttpResponse.json(BILLING_RESPONSE)
      )
    );

    const router = renderBillingRoutes("/settings?tab=billing");

    await expect(
      screen.findByRole("region", { name: "Plan" })
    ).resolves.toBeDefined();
    await vi.waitFor(() => {
      expect(router.state.location.pathname).toBe("/billing");
      expect(router.state.location.searchStr).toBe("");
    });
    expect(screen.getByText("$39/month")).toBeDefined();
  });

  it("redirects legacy /settings?tab=billing&checkout=success to /billing, confirms checkout, and cleans ?checkout=success", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let calls = 0;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get(`*/api/organizations/${BOLT.id}/billing`, () => {
        calls += 1;

        if (calls === 1) {
          return HttpResponse.json({
            ...BILLING_RESPONSE,
            billingAccount: {
              ...BILLING_RESPONSE.billingAccount,
              status: "trialing",
              trialEndsAt: "2026-12-29T00:00:00.000Z",
            },
          });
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
    expect(screen.getByText("$39/month")).toBeDefined();
  });

  it("shows LoadFailed instead of redirecting when /api/instance fails transiently on /billing", async () => {
    let failing = true;

    server.use(
      http.get("*/api/organizations", () => HttpResponse.json([BOLT])),
      http.get("*/api/instance", () => {
        if (failing) {
          return HttpResponse.error();
        }

        return HttpResponse.json(instanceStatus(true));
      }),
      http.get(`*/api/organizations/${BOLT.id}/billing`, () =>
        HttpResponse.json(BILLING_RESPONSE)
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
