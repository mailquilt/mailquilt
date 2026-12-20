import { LinkProvider } from "@cloudflare/kumo";
import {
  BillingAccount,
  BillingAccountIdSchema,
  Organization,
  OrganizationIdSchema,
  UserIdSchema,
} from "@repo/domain";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import { DateTime } from "effect";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { RouterLink } from "../layout/router-link.tsx";
import { BOLT } from "../organizations/test-organizations.tsx";
import { createTestQueryClient } from "../test-query-client.ts";
import { server } from "../test-setup.ts";
import {
  GlobalBillingBanner,
  resolveGlobalBillingNotice,
} from "./global-billing-banner.tsx";

const instanceStatus = (hosted: boolean) => ({
  hosted,
  magicLinkEnabled: hosted,
  setUp: true,
  signUp: hosted ? "open" : "invite-only",
  socialProviders: { github: false, google: false },
  trackingCnameTarget: null,
  turnstileSiteKey: null,
});

const BILLING_URL = `*/api/organizations/${BOLT.id}/billing`;

const encodedAccount = {
  betaMonthlyLimit: null,
  billingInterval: "monthly",
  createdAt: "2026-12-01T00:00:00.000Z",
  deleteAfter: null,
  extraOrganizations: 0,
  extraVolumeBlocks: 0,
  graceEndsAt: null,
  hasProviderCustomer: true,
  hasProviderSubscription: true,
  highVolumeVerificationRequestedAt: null,
  highVolumeVerifiedAt: null,
  id: "bac_01jq8m4k9v2x7m3n5p8q1r2s3t",
  monthlySendLimit: 1_000_000,
  organizationCount: 1,
  organizationLimit: 1,
  ownerUserId: "usr_01jq8m4k9v2x7m3n5p8q1r2s3t",
  perOrganizationMonthlySendLimit: null,
  plan: "pro",
  provider: "creem",
  readOnlySince: null,
  status: "active",
  trialEndsAt: null,
  updatedAt: "2026-12-15T00:00:00.000Z",
} as const;

const buildBillingAccount = (
  overrides: Partial<ConstructorParameters<typeof BillingAccount>[0]> = {}
) =>
  new BillingAccount({
    betaMonthlyLimit: null,
    billingInterval: "monthly",
    createdAt: DateTime.makeUnsafe("2026-12-01T00:00:00.000Z"),
    deleteAfter: null,
    extraOrganizations: 0,
    extraVolumeBlocks: 0,
    graceEndsAt: null,
    hasProviderCustomer: true,
    hasProviderSubscription: true,
    highVolumeVerificationRequestedAt: null,
    highVolumeVerifiedAt: null,
    id: BillingAccountIdSchema.make("bac_01jq8m4k9v2x7m3n5p8q1r2s3t"),
    monthlySendLimit: 1_000_000,
    organizationCount: 1,
    organizationLimit: 1,
    ownerUserId: UserIdSchema.make("usr_01jq8m4k9v2x7m3n5p8q1r2s3t"),
    perOrganizationMonthlySendLimit: null,
    plan: "pro",
    provider: "creem",
    readOnlySince: null,
    status: "active",
    trialEndsAt: null,
    updatedAt: DateTime.makeUnsafe("2026-12-15T00:00:00.000Z"),
    ...overrides,
  });

const BOLT_ORG = new Organization({
  ...BOLT,
  id: OrganizationIdSchema.make(BOLT.id),
});

const renderBannerAt = (
  initialPath: string,
  organization: Organization = BOLT_ORG
) => {
  const root = createRootRoute({
    component: () => (
      <>
        <GlobalBillingBanner organization={organization} />
        <Outlet />
      </>
    ),
  });

  const router = createRouter({
    history: createMemoryHistory({ initialEntries: [initialPath] }),
    routeTree: root.addChildren([
      createRoute({
        component: () => <p>Campaigns page</p>,
        getParentRoute: () => root,
        path: "/campaigns",
      }),
      createRoute({
        component: () => <p>Settings page</p>,
        getParentRoute: () => root,
        path: "/settings",
      }),
      createRoute({
        component: () => <p>Contacts page</p>,
        getParentRoute: () => root,
        path: "/contacts",
      }),
    ]),
  });

  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <LinkProvider component={RouterLink}>
        <RouterProvider router={router} />
      </LinkProvider>
    </QueryClientProvider>
  );
};

describe(GlobalBillingBanner, () => {
  it("stays completely inert on self-hosted installs without requesting billing", async () => {
    let billingRequests = 0;
    server.use(
      http.get("*/api/instance", () =>
        HttpResponse.json(instanceStatus(false))
      ),
      http.get(BILLING_URL, () => {
        billingRequests += 1;

        return HttpResponse.json({
          billingAccount: null,
          billingConfigured: false,
          hosted: false,
          usage: null,
        });
      })
    );

    renderBannerAt("/campaigns");

    await expect(screen.findByText("Campaigns page")).resolves.toBeDefined();
    expect(billingRequests).toBe(0);
    expect(screen.queryByRole("link", { name: "Reactivate plan" })).toBeNull();
  });

  it("shows Priority 1 read_only banner with Export contacts and owner Reactivate plan link", async () => {
    server.use(
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: {
            ...encodedAccount,
            deleteAfter: "2027-01-19T00:00:00.000Z",
            readOnlySince: "2026-12-20T00:00:00.000Z",
            status: "read_only",
          },
          billingConfigured: true,
          hosted: true,
          usage: null,
        })
      )
    );

    renderBannerAt("/campaigns");

    await expect(
      screen.findByText(
        "Bolt Weekly is read-only — permanent deletion on Jan 19, 2027"
      )
    ).resolves.toBeDefined();
    expect(
      screen.getByRole("link", { name: "Export contacts" }).getAttribute("href")
    ).toBe("/contacts");
    expect(
      screen.getByRole("link", { name: "Reactivate plan" }).getAttribute("href")
    ).toBe("/settings?tab=billing");
  });

  it("shows Priority 2 past_due banner with grace deadline and Update payment link", async () => {
    server.use(
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: {
            ...encodedAccount,
            graceEndsAt: "2026-12-24T00:00:00.000Z",
            status: "past_due",
          },
          billingConfigured: true,
          hosted: true,
          usage: null,
        })
      )
    );

    renderBannerAt("/campaigns");

    await expect(screen.findByText(/Payment failed/u)).resolves.toBeDefined();
    expect(
      screen.getByRole("link", { name: "Update payment" }).getAttribute("href")
    ).toBe("/settings?tab=billing");
  });

  it("suppresses the global banner on /settings?tab=billing to avoid duplicate banners", async () => {
    server.use(
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true)))
    );

    renderBannerAt("/settings?tab=billing");

    await expect(screen.findByText("Settings page")).resolves.toBeDefined();
    expect(screen.queryByRole("link", { name: "Reactivate plan" })).toBeNull();
  });

  it("resolves priority notices only for read_only and past_due", () => {
    expect(resolveGlobalBillingNotice(buildBillingAccount())).toBeNull();
    expect(
      resolveGlobalBillingNotice(buildBillingAccount({ status: "trialing" }))
    ).toBeNull();
    expect(
      resolveGlobalBillingNotice(buildBillingAccount({ status: "beta" }))
    ).toBeNull();
    expect(
      resolveGlobalBillingNotice(
        buildBillingAccount({
          graceEndsAt: DateTime.makeUnsafe("2026-12-24T00:00:00.000Z"),
          status: "past_due",
        })
      )?.kind
    ).toBe("past_due");
    expect(
      resolveGlobalBillingNotice(
        buildBillingAccount({
          deleteAfter: DateTime.makeUnsafe("2027-01-19T00:00:00.000Z"),
          status: "read_only",
        })
      )?.kind
    ).toBe("read_only");
  });
});
