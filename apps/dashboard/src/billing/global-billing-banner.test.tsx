import { LinkProvider, Toasty } from "@cloudflare/kumo";
import {
  BillingAccount,
  BillingAccountIdSchema,
  Organization,
  OrganizationBillingUsage,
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
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DateTime } from "effect";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";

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
  firstSendAt: null,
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
    firstSendAt: null,
    graceEndsAt: null,
    hasProviderCustomer: true,
    hasProviderSubscription: true,
    highVolumeVerificationRequestedAt: null,
    highVolumeVerifiedAt: null,
    id: BillingAccountIdSchema.make("bac_01jq8m4k9v2x7m3n5p8q1r2s3t"),
    isBillingAccountOwner: true,
    monthlySendLimit: 1_000_000,
    organizationCount: 1,
    organizationLimit: 1,
    organizationReadOnly: false,
    ownerUserId: UserIdSchema.make("usr_01jq8m4k9v2x7m3n5p8q1r2s3t"),
    perOrganizationMonthlySendLimit: null,
    plan: "pro",
    provider: "creem",
    readOnlySince: null,
    status: "active",
    trialEndsAt: null,
    trialExtendedAt: null,
    updatedAt: DateTime.makeUnsafe("2026-12-15T00:00:00.000Z"),
    ...overrides,
  });

const BOLT_ORG = new Organization({
  ...BOLT,
  id: OrganizationIdSchema.make(BOLT.id),
});

const BOLT_MEMBER_ORG = new Organization({
  ...BOLT,
  id: OrganizationIdSchema.make(BOLT.id),
  role: "member",
});

const encodedUsage = {
  alert80SentAt: null,
  alert100SentAt: null,
  combinedAllowance: null,
  combinedSentCount: null,
  combinedSoftBufferLimit: null,
  highVolumeVerificationRequestedAt: null,
  monthlyAllowance: 1_000_000,
  organizationBreakdown: null,
  periodEnd: "2027-01-01T00:00:00.000Z",
  periodStart: "2026-12-01T00:00:00.000Z",
  sentCount: 840_000,
  softBufferLimit: 1_100_000,
} as const;

const buildUsage = (
  overrides: Partial<
    ConstructorParameters<typeof OrganizationBillingUsage>[0]
  > = {}
) =>
  new OrganizationBillingUsage({
    alert80SentAt: null,
    alert100SentAt: null,
    combinedAllowance: null,
    combinedSentCount: null,
    combinedSoftBufferLimit: null,
    highVolumeVerificationRequestedAt: null,
    monthlyAllowance: 1_000_000,
    organizationBreakdown: null,
    periodEnd: DateTime.makeUnsafe("2027-01-01T00:00:00.000Z"),
    periodStart: DateTime.makeUnsafe("2026-12-01T00:00:00.000Z"),
    sentCount: 840_000,
    softBufferLimit: 1_100_000,
    ...overrides,
  });

const renderBannerAt = (
  initialPath: string,
  organization: Organization = BOLT_ORG
) => {
  const root = createRootRoute({
    component: () => (
      <main id="main" tabIndex={-1}>
        <GlobalBillingBanner organization={organization} />
        <Outlet />
      </main>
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
        component: () => <p>Billing page</p>,
        getParentRoute: () => root,
        path: "/billing",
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
        <Toasty>
          <RouterProvider router={router} />
        </Toasty>
      </LinkProvider>
    </QueryClientProvider>
  );
};

describe(GlobalBillingBanner, () => {
  afterEach(() => {
    window.localStorage.clear();
  });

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
            organizationReadOnly: true,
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
        "Bolt Weekly is read-only, permanent deletion on Jan 19, 2027"
      )
    ).resolves.toBeDefined();
    expect(
      screen.getByRole("link", { name: "Export contacts" }).getAttribute("href")
    ).toBe("/contacts");
    expect(
      screen.getByRole("link", { name: "Reactivate plan" }).getAttribute("href")
    ).toBe("/billing");
  });

  it("states multi-organization billing account scope on read_only Agency banners", async () => {
    server.use(
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: {
            ...encodedAccount,
            deleteAfter: "2027-01-19T00:00:00.000Z",
            monthlySendLimit: 10_000_000,
            organizationCount: 3,
            organizationLimit: 5,
            organizationReadOnly: true,
            perOrganizationMonthlySendLimit: 1_000_000,
            plan: "agency",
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
        "This billing account is read-only (3 organizations), permanent deletion on Jan 19, 2027"
      )
    ).resolves.toBeDefined();
    expect(
      screen.getByText(
        /All 3 organizations sharing this billing account \(including Bolt Weekly\) are affected\./u
      )
    ).toBeDefined();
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
    ).toBe("/billing");
  });

  it("states multi-organization billing account scope on past_due Agency banners", async () => {
    server.use(
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: {
            ...encodedAccount,
            graceEndsAt: "2026-12-24T00:00:00.000Z",
            monthlySendLimit: 10_000_000,
            organizationCount: 3,
            organizationLimit: 5,
            perOrganizationMonthlySendLimit: 1_000_000,
            plan: "agency",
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
      screen.getByText(
        /avoid read-only mode across all 3 organizations on this billing account\./u
      )
    ).toBeDefined();
  });

  it("suppresses the global banner on /billing and legacy /settings?tab=billing to avoid duplicate banners", async () => {
    server.use(
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true)))
    );

    renderBannerAt("/billing");

    await expect(screen.findByText("Billing page")).resolves.toBeDefined();
    expect(screen.queryByRole("link", { name: "Reactivate plan" })).toBeNull();

    cleanup();
    renderBannerAt("/settings?tab=billing");

    await expect(screen.findByText("Settings page")).resolves.toBeDefined();
    expect(screen.queryByRole("link", { name: "Reactivate plan" })).toBeNull();
  });

  it("shows Priority 3 non-dismissible 100% cap banner with role- and plan-aware CTA", async () => {
    server.use(
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: encodedAccount,
          billingConfigured: true,
          hosted: true,
          usage: {
            ...encodedUsage,
            sentCount: 1_038_400,
          },
        })
      )
    );

    renderBannerAt("/campaigns");

    await expect(
      screen.findByText("Monthly send cap reached, new campaigns are paused")
    ).resolves.toBeDefined();
    expect(
      screen
        .getByRole("link", { name: "Upgrade to Scale" })
        .getAttribute("href")
    ).toBe("/billing");
    expect(
      screen.queryByRole("button", { name: "Dismiss usage warning" })
    ).toBeNull();
  });

  it("shows Review billing CTA for non-owners on 100% cap banner", async () => {
    server.use(
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: encodedAccount,
          billingConfigured: true,
          hosted: true,
          usage: {
            ...encodedUsage,
            sentCount: 1_000_000,
          },
        })
      )
    );

    renderBannerAt("/campaigns", BOLT_MEMBER_ORG);

    await expect(
      screen.findByText("Monthly send cap reached, new campaigns are paused")
    ).resolves.toBeDefined();
    expect(
      screen.getByRole("link", { name: "Review billing" }).getAttribute("href")
    ).toBe("/billing");
  });

  it("shows Priority 4 dismissible 80% warning, moves focus to #main on dismiss, and persists per (organizationId, periodStart)", async () => {
    server.use(
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: {
            ...encodedAccount,
            monthlySendLimit: 10_000_000,
            organizationCount: 3,
            organizationLimit: 5,
            perOrganizationMonthlySendLimit: 1_000_000,
            plan: "agency",
          },
          billingConfigured: true,
          hosted: true,
          usage: {
            ...encodedUsage,
            combinedAllowance: 10_000_000,
            combinedSentCount: 8_420_000,
            combinedSoftBufferLimit: 11_000_000,
            sentCount: 500_000,
          },
        })
      )
    );

    renderBannerAt("/campaigns");

    await expect(
      screen.findByText("84% of your monthly send allowance used")
    ).resolves.toBeDefined();
    expect(
      screen.getByRole("link", { name: "Review billing" }).getAttribute("href")
    ).toBe("/billing");
    expect(
      screen.queryByRole("link", { name: "Request >10M verification" })
    ).toBeNull();

    const dismissButtons = screen.getAllByRole("button", {
      name: "Dismiss usage warning",
    });

    const [dismissButton] = dismissButtons;

    if (dismissButton === undefined) {
      throw new Error("Expected dismiss button to be present");
    }

    dismissButton.focus();
    fireEvent.click(dismissButton);

    expect({
      dismissButtonCount: dismissButtons.length,
      focusMovedToMain:
        document.activeElement === document.querySelector("#main"),
    }).toStrictEqual({
      dismissButtonCount: 1,
      focusMovedToMain: true,
    });

    cleanup();
    renderBannerAt("/campaigns");
    await screen.findByText("Campaigns page");
    expect(
      screen.queryByText("84% of your monthly send allowance used")
    ).toBeNull();
  });

  it("states multi-organization billing account scope on combined-pool usage_80 and usage_100 banners and omits it for per-organization caps", async () => {
    server.use(
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: {
            ...encodedAccount,
            monthlySendLimit: 10_000_000,
            organizationCount: 3,
            organizationLimit: 5,
            perOrganizationMonthlySendLimit: 1_000_000,
            plan: "agency",
          },
          billingConfigured: true,
          hosted: true,
          usage: {
            ...encodedUsage,
            combinedAllowance: 10_000_000,
            combinedSentCount: 8_420_000,
            combinedSoftBufferLimit: 11_000_000,
            sentCount: 500_000,
          },
        })
      )
    );

    renderBannerAt("/campaigns");

    const warningHeading = await screen.findByText(
      "84% of your monthly send allowance used"
    );

    expect(warningHeading.parentElement?.textContent).toContain(
      "Applies to all 3 organizations on this billing account."
    );

    cleanup();
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: {
            ...encodedAccount,
            monthlySendLimit: 10_000_000,
            organizationCount: 3,
            organizationLimit: 5,
            perOrganizationMonthlySendLimit: 1_000_000,
            plan: "agency",
          },
          billingConfigured: true,
          hosted: true,
          usage: {
            ...encodedUsage,
            combinedAllowance: 10_000_000,
            combinedSentCount: 10_250_000,
            combinedSoftBufferLimit: 11_000_000,
            sentCount: 500_000,
          },
        })
      )
    );

    renderBannerAt("/campaigns");

    const capHeading = await screen.findByText(
      "Monthly send cap reached, new campaigns are paused"
    );

    expect(capHeading.parentElement?.textContent).toContain(
      "Applies to all 3 organizations on this billing account."
    );

    cleanup();
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: {
            ...encodedAccount,
            monthlySendLimit: 10_000_000,
            organizationCount: 3,
            organizationLimit: 5,
            perOrganizationMonthlySendLimit: 1_000_000,
            plan: "agency",
          },
          billingConfigured: true,
          hosted: true,
          usage: {
            ...encodedUsage,
            combinedAllowance: 10_000_000,
            combinedSentCount: 4_500_000,
            combinedSoftBufferLimit: 11_000_000,
            monthlyAllowance: 1_000_000,
            sentCount: 1_000_000,
            softBufferLimit: 1_100_000,
          },
        })
      )
    );

    renderBannerAt("/campaigns");

    await expect(
      screen.findByText(
        "Bolt Weekly monthly send cap reached, new campaigns are paused"
      )
    ).resolves.toBeDefined();
    expect(
      screen.queryByText(
        /Applies to all 3 organizations on this billing account\./u
      )
    ).toBeNull();
  });

  it("uses Review billing instead of a mutation-like label on Global 100% cap banner for unverified Scale/Agency", async () => {
    server.use(
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: {
            ...encodedAccount,
            monthlySendLimit: 10_000_000,
            plan: "scale",
          },
          billingConfigured: true,
          hosted: true,
          usage: {
            ...encodedUsage,
            monthlyAllowance: 10_000_000,
            sentCount: 10_000_000,
            softBufferLimit: 11_000_000,
          },
        })
      )
    );

    renderBannerAt("/campaigns");

    await expect(
      screen.findByText("Monthly send cap reached, new campaigns are paused")
    ).resolves.toBeDefined();
    expect(
      screen.getByRole("link", { name: "Review billing" }).getAttribute("href")
    ).toBe("/billing");
    expect(
      screen.queryByRole("link", { name: "Request >10M verification" })
    ).toBeNull();
  });

  it("enforces the 4-level priority stack across read_only, past_due, usage_100, and usage_80", () => {
    expect(
      resolveGlobalBillingNotice(
        buildBillingAccount(),
        buildUsage({ sentCount: 799_999 })
      )
    ).toBeNull();
    expect(
      resolveGlobalBillingNotice(
        buildBillingAccount(),
        buildUsage({ sentCount: 800_000 })
      )?.kind
    ).toBe("usage_80");
    expect(
      resolveGlobalBillingNotice(
        buildBillingAccount(),
        buildUsage({ sentCount: 1_000_000 })
      )?.kind
    ).toBe("usage_100");
    expect(
      resolveGlobalBillingNotice(
        buildBillingAccount({
          graceEndsAt: DateTime.makeUnsafe("2026-12-24T00:00:00.000Z"),
          status: "past_due",
        }),
        buildUsage({ sentCount: 1_000_000 })
      )?.kind
    ).toBe("past_due");
    expect(
      resolveGlobalBillingNotice(
        buildBillingAccount({
          deleteAfter: DateTime.makeUnsafe("2027-01-19T00:00:00.000Z"),
          organizationReadOnly: true,
          status: "read_only",
        }),
        buildUsage({ sentCount: 1_000_000 })
      )?.kind
    ).toBe("read_only");
  });

  it("prioritizes an Agency per-organization 100% cap over a combined 84% warning", () => {
    const agencyPerOrgCap = resolveGlobalBillingNotice(
      buildBillingAccount({
        monthlySendLimit: 10_000_000,
        perOrganizationMonthlySendLimit: 1_000_000,
        plan: "agency",
      }),
      buildUsage({
        combinedAllowance: 10_000_000,
        combinedSentCount: 8_420_000,
        combinedSoftBufferLimit: 11_000_000,
        monthlyAllowance: 1_000_000,
        sentCount: 1_000_000,
        softBufferLimit: 1_100_000,
      })
    );

    expect(agencyPerOrgCap?.kind).toBe("usage_100");
    expect(
      agencyPerOrgCap?.kind === "usage_100" ? agencyPerOrgCap.alert.scope : null
    ).toBe("organization");
  });

  it("shows Extend 7 days beside Choose a plan on expired trial-ended read_only banner for eligible owners and confirms extension", async () => {
    let extended = false;
    server.use(
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: extended
            ? {
                ...encodedAccount,
                deleteAfter: null,
                hasProviderCustomer: false,
                hasProviderSubscription: false,
                monthlySendLimit: 10_000,
                readOnlySince: null,
                status: "trialing",
                trialEndsAt: "2026-12-30T00:00:00.000Z",
                trialExtendedAt: "2026-12-23T12:00:00.000Z",
              }
            : {
                ...encodedAccount,
                deleteAfter: "2027-01-21T00:00:00.000Z",
                hasProviderCustomer: false,
                hasProviderSubscription: false,
                monthlySendLimit: 10_000,
                organizationReadOnly: true,
                readOnlySince: "2026-12-22T00:00:00.000Z",
                status: "read_only",
                trialEndsAt: "2026-12-22T00:00:00.000Z",
                trialExtendedAt: null,
              },
          billingConfigured: true,
          hosted: true,
          usage: null,
        })
      ),
      http.post(`${BILLING_URL}/extend-trial`, () => {
        extended = true;

        return HttpResponse.json({
          billingAccount: {
            ...encodedAccount,
            deleteAfter: null,
            hasProviderCustomer: false,
            hasProviderSubscription: false,
            monthlySendLimit: 10_000,
            readOnlySince: null,
            status: "trialing",
            trialEndsAt: "2026-12-30T00:00:00.000Z",
            trialExtendedAt: "2026-12-23T12:00:00.000Z",
          },
          billingConfigured: true,
          hosted: true,
          usage: null,
        });
      })
    );

    renderBannerAt("/campaigns");

    await expect(
      screen.findByText("Your 14-day free trial has ended")
    ).resolves.toBeDefined();
    expect({
      choosePlanHref: screen
        .getByRole("link", { name: "Choose a plan" })
        .getAttribute("href"),
      deletionDateShown: screen.queryByText("Jan 21, 2027") !== null,
      exportContactsHref: screen
        .getByRole("link", { name: "export contacts" })
        .getAttribute("href"),
    }).toStrictEqual({
      choosePlanHref: "/billing",
      deletionDateShown: true,
      exportContactsHref: "/contacts",
    });

    fireEvent.click(screen.getByRole("button", { name: "Extend 7 days" }));

    await expect(
      screen.findByText("Trial extended by 7 days")
    ).resolves.toBeDefined();
    expect(screen.queryByText("Your 14-day free trial has ended")).toBeNull();
  });

  it("shows a problem toast when extending the trial returns TrialExtensionNotEligible", async () => {
    server.use(
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: {
            ...encodedAccount,
            deleteAfter: "2027-01-21T00:00:00.000Z",
            hasProviderCustomer: false,
            hasProviderSubscription: false,
            monthlySendLimit: 10_000,
            organizationReadOnly: true,
            readOnlySince: "2026-12-22T00:00:00.000Z",
            status: "read_only",
            trialEndsAt: "2026-12-22T00:00:00.000Z",
          },
          billingConfigured: true,
          hosted: true,
          usage: null,
        })
      ),
      http.post(`${BILLING_URL}/extend-trial`, () =>
        HttpResponse.json(
          {
            _tag: "TrialExtensionNotEligible",
            detail:
              "Trial extensions are only available before your first email is sent.",
          },
          { status: 409 }
        )
      )
    );

    renderBannerAt("/campaigns");

    fireEvent.click(
      await screen.findByRole("button", { name: "Extend 7 days" })
    );

    await expect(
      screen.findByText("Couldn’t extend trial")
    ).resolves.toBeDefined();
    expect(
      screen.getByText(
        "Trial extensions are only available before your first email is sent."
      )
    ).toBeDefined();
  });

  it("shows only Export contacts to members on expired trial-ended read_only banner", async () => {
    server.use(
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: {
            ...encodedAccount,
            deleteAfter: "2027-01-21T00:00:00.000Z",
            hasProviderCustomer: false,
            hasProviderSubscription: false,
            monthlySendLimit: 10_000,
            organizationReadOnly: true,
            readOnlySince: "2026-12-22T00:00:00.000Z",
            status: "read_only",
            trialEndsAt: "2026-12-22T00:00:00.000Z",
          },
          billingConfigured: true,
          hosted: true,
          usage: null,
        })
      )
    );

    renderBannerAt("/campaigns", BOLT_MEMBER_ORG);

    await expect(
      screen.findByText("Your organization’s 14-day free trial has ended")
    ).resolves.toBeDefined();
    expect({
      askOwnerShown:
        screen.queryByText(
          /Ask the billing account owner to choose a plan\./u
        ) !== null,
      choosePlanShown:
        screen.queryByRole("link", { name: "Choose a plan" }) !== null,
      exportContactsShown:
        screen.queryByRole("link", { name: "Export contacts" }) !== null,
      extendShown:
        screen.queryByRole("button", { name: "Extend 7 days" }) !== null,
      extendTextShown: screen.queryByText(/extend the trial/iu) !== null,
    }).toStrictEqual({
      askOwnerShown: true,
      choosePlanShown: false,
      exportContactsShown: true,
      extendShown: false,
      extendTextShown: false,
    });
  });

  it("resolves trial_ending for daysLeft <= 3 and returns null for daysLeft === 4", () => {
    const nowMs = Date.parse("2026-12-20T00:00:00.000Z");

    expect(
      resolveGlobalBillingNotice(
        buildBillingAccount({
          hasProviderCustomer: false,
          hasProviderSubscription: false,
          monthlySendLimit: 10_000,
          status: "trialing",
          trialEndsAt: DateTime.makeUnsafe("2026-12-23T00:00:00.000Z"),
        }),
        null,
        nowMs
      )
    ).toStrictEqual({
      daysLeft: 3,
      kind: "trial_ending",
    });

    expect(
      resolveGlobalBillingNotice(
        buildBillingAccount({
          hasProviderCustomer: false,
          hasProviderSubscription: false,
          monthlySendLimit: 10_000,
          status: "trialing",
          trialEndsAt: DateTime.makeUnsafe("2026-12-24T00:00:00.000Z"),
        }),
        null,
        nowMs
      )
    ).toBeNull();
  });

  it("shows a calm Day-3 trial_ending banner without Extend 7 days and keeps Choose a plan secondary", async () => {
    const threeDaysOut = new Date(
      Date.now() + 3 * 24 * 60 * 60 * 1000
    ).toISOString();

    server.use(
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: {
            ...encodedAccount,
            hasProviderCustomer: false,
            hasProviderSubscription: false,
            monthlySendLimit: 10_000,
            status: "trialing",
            trialEndsAt: threeDaysOut,
          },
          billingConfigured: true,
          hosted: true,
          usage: null,
        })
      )
    );

    renderBannerAt("/campaigns");

    await expect(
      screen.findByText("Your trial ends in 3 days")
    ).resolves.toBeDefined();
    expect(
      screen.getByText("Choose a plan to keep sending after your trial.")
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: "Extend 7 days" })).toBeNull();

    const choosePlanLink = screen.getByRole("link", { name: "Choose a plan" });

    expect(choosePlanLink.className).toContain("bg-kumo-base");
    expect(choosePlanLink.className).not.toContain(
      "bg-(--kumo-button-emphasis-bg)"
    );
  });

  it("shows Extend 7 days beside secondary Choose a plan on Day-2 expiring-soon banner", async () => {
    const twoDaysOut = new Date(
      Date.now() + 2 * 24 * 60 * 60 * 1000
    ).toISOString();

    server.use(
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: {
            ...encodedAccount,
            hasProviderCustomer: false,
            hasProviderSubscription: false,
            monthlySendLimit: 10_000,
            status: "trialing",
            trialEndsAt: twoDaysOut,
          },
          billingConfigured: true,
          hosted: true,
          usage: null,
        })
      )
    );

    renderBannerAt("/campaigns");

    await expect(
      screen.findByText("Your trial ends in 2 days")
    ).resolves.toBeDefined();
    expect(screen.getByRole("button", { name: "Extend 7 days" })).toBeDefined();

    const choosePlanLink = screen.getByRole("link", { name: "Choose a plan" });

    expect(choosePlanLink.className).toContain("bg-kumo-base");
    expect(choosePlanLink.className).not.toContain(
      "bg-(--kumo-button-emphasis-bg)"
    );
  });

  it("shows Extend 7 days on Day-13 expiring-soon banner for eligible 0-send owners and hides it after sending or extending", async () => {
    const soonEnd = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    server.use(
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: {
            ...encodedAccount,
            hasProviderCustomer: false,
            hasProviderSubscription: false,
            monthlySendLimit: 10_000,
            status: "trialing",
            trialEndsAt: soonEnd,
          },
          billingConfigured: true,
          hosted: true,
          usage: null,
        })
      )
    );

    renderBannerAt("/campaigns");

    await expect(
      screen.findByText(/Your trial ends in 1 day/u)
    ).resolves.toBeDefined();
    expect(screen.getByRole("button", { name: "Extend 7 days" })).toBeDefined();

    cleanup();
    server.use(
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: {
            ...encodedAccount,
            firstSendAt: "2026-12-12T00:00:00.000Z",
            hasProviderCustomer: false,
            hasProviderSubscription: false,
            monthlySendLimit: 10_000,
            status: "trialing",
            trialEndsAt: soonEnd,
          },
          billingConfigured: true,
          hosted: true,
          usage: null,
        })
      )
    );

    renderBannerAt("/campaigns");

    await expect(
      screen.findByText(/Your trial ends in 1 day/u)
    ).resolves.toBeDefined();
    expect(screen.queryByRole("button", { name: "Extend 7 days" })).toBeNull();
    expect(screen.getByRole("link", { name: "Choose a plan" })).toBeDefined();
  });

  it("hides owner billing CTAs when an organization owner does not own the shared billing account", async () => {
    const soonEnd = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    server.use(
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: {
            ...encodedAccount,
            hasProviderCustomer: false,
            hasProviderSubscription: false,
            isBillingAccountOwner: false,
            monthlySendLimit: 10_000,
            ownerUserId: null,
            status: "trialing",
            trialEndsAt: soonEnd,
          },
          billingConfigured: true,
          hosted: true,
          usage: null,
        })
      )
    );

    renderBannerAt("/campaigns");

    await expect(
      screen.findByText(/Your trial ends in 1 day/u)
    ).resolves.toBeDefined();
    expect(
      screen.getByText(
        "Ask the billing account owner to choose a plan to keep sending."
      )
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: "Extend 7 days" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Choose a plan" })).toBeNull();
  });

  it("surfaces an over-limit read-only banner when an active Agency account exceeds its organization limit", async () => {
    const overLimit = resolveGlobalBillingNotice(
      buildBillingAccount({
        extraOrganizations: 0,
        organizationCount: 7,
        organizationLimit: 5,
        plan: "agency",
        status: "active",
      })
    );

    expect(overLimit).toStrictEqual({
      excessCount: 2,
      kind: "over_org_limit",
      limit: 5,
    });

    server.use(
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: {
            ...encodedAccount,
            extraOrganizations: 0,
            monthlySendLimit: 10_000_000,
            organizationCount: 7,
            organizationLimit: 5,
            perOrganizationMonthlySendLimit: 1_000_000,
            plan: "agency",
            status: "active",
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
        "2 organizations are over your plan limit and read-only"
      )
    ).resolves.toBeDefined();
    expect(
      screen
        .getByRole("link", { name: "Add extra organizations" })
        .getAttribute("href")
    ).toBe("/billing");
  });

  it("resolves organization_read_only only when an active redacted Agency org is marked read-only", () => {
    expect(
      resolveGlobalBillingNotice(
        buildBillingAccount({
          isBillingAccountOwner: false,
          monthlySendLimit: 1_000_000,
          organizationCount: 1,
          organizationLimit: 1,
          organizationReadOnly: true,
          ownerUserId: null,
          perOrganizationMonthlySendLimit: 1_000_000,
          plan: "agency",
          status: "active",
        })
      )
    ).toStrictEqual({
      kind: "organization_read_only",
    });

    expect(
      resolveGlobalBillingNotice(
        buildBillingAccount({
          isBillingAccountOwner: false,
          monthlySendLimit: 1_000_000,
          organizationCount: 1,
          organizationLimit: 1,
          organizationReadOnly: false,
          ownerUserId: null,
          perOrganizationMonthlySendLimit: 1_000_000,
          plan: "agency",
          status: "active",
        })
      )
    ).toBeNull();
  });

  it("shows a read-only banner without upgrade CTAs to non-owners in an excess Agency organization", async () => {
    server.use(
      http.get("*/api/instance", () => HttpResponse.json(instanceStatus(true))),
      http.get(BILLING_URL, () =>
        HttpResponse.json({
          billingAccount: {
            ...encodedAccount,
            isBillingAccountOwner: false,
            monthlySendLimit: 1_000_000,
            organizationCount: 1,
            organizationLimit: 1,
            organizationReadOnly: true,
            ownerUserId: null,
            perOrganizationMonthlySendLimit: 1_000_000,
            plan: "agency",
            status: "active",
          },
          billingConfigured: true,
          hosted: true,
          usage: null,
        })
      )
    );

    renderBannerAt("/campaigns");

    await expect(
      screen.findByText("This organization is read-only")
    ).resolves.toBeDefined();
    expect(
      screen.getByText(
        "This organization exceeds the billing account’s plan limit. Sending and writes stay paused until the billing account owner updates the plan or removes excess organizations."
      )
    ).toBeDefined();
    expect(
      screen.getByRole("link", { name: "Export contacts" }).getAttribute("href")
    ).toBe("/contacts");
    expect(
      screen.queryByRole("link", { name: /Add extra|Review billing|Choose/u })
    ).toBeNull();
  });
});
